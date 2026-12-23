// Two-pass renderer with independent layers:
//   1. `renderVisual`  — 3D frames -> silent, caption-free H.264 visual.
//   2. `assemble`      — visual + ASS caption burn (libass) + synth/voice audio.
//
// This is the "separate components" workflow from docs/SHORTS_STUDIO.md:
//   - changing audio alone copies the video stream (`captions: false`, <1s);
//   - changing captions re-encodes video from the cached visual (seconds);
//   - changing 3D or narration timing re-renders only the visual.
// The visual is cached next to the output and reused when its sidecar matches
// the rendered scene, output dimensions, frame timing and file size.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Frame } from './raster.mjs';
import { createShort, renderShortFrame } from './scene.mjs';
import { buildAss } from './captions.mjs';
import { TARGET_LUFS } from './audio.mjs';

const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '../..');
const LOCAL_FFMPEG = resolvePath(REPO_ROOT, 'bin/ffmpeg');
const LOCAL_FFPROBE = resolvePath(REPO_ROOT, 'bin/ffprobe');

export function ffmpegBin() {
  // A stale FFMPEG_PATH is worse than none: fall through to the repo-local
  // binary, then PATH, instead of trusting the env var blindly.
  for (const candidate of [process.env.FFMPEG_PATH, LOCAL_FFMPEG]) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return 'ffmpeg';
}

export function ffprobeBin() {
  for (const candidate of [process.env.FFPROBE_PATH, LOCAL_FFPROBE]) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return 'ffprobe';
}

const even = (n) => (n % 2 === 0 ? n : n + 1);
const normScale = (scale) => (Number(scale) > 0 ? Number(scale) : 1);

function dimsFor(short, scale) {
  const s = normScale(scale);
  return {
    width: even(Math.max(2, Math.round(short.width / s))),
    height: even(Math.max(2, Math.round(short.height / s))),
  };
}

// Bump the version if drawing changes without changing the scene inputs.
// Keep audio paths, caption wording and voice settings out of the visual key.
function visualKey(template, short, scale) {
  const { fps, frames, width, height, course, path, timing, avatarColors, palette } = short;
  return createHash('sha256').update(JSON.stringify({
    version: 1, seed: template.seed ?? 1, dimensions: dimsFor(short, scale),
    fps, frames, width, height, course, path, timing, avatarColors, palette,
  })).digest('hex');
}

/** Render the 3D visual only (no captions, no audio). */
export async function renderVisual({ template, narration, outputPath, scale = 1, onProgress, signal }) {
  const short = createShort(template, { narration });
  const { width: W, height: H } = dimsFor(short, scale);
  const out = resolvePath(outputPath);
  await mkdir(dirname(out), { recursive: true });

  const total = Math.round(short.duration * short.fps);
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(short.fps),
    '-i', 'pipe:0',
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out,
  ];

  const frame = new Frame(W, H);
  const child = spawn(ffmpegBin(), args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-4000); });
  child.stdin.on('error', () => {});

  const onAbort = () => { try { child.kill('SIGKILL'); } catch { /* exited */ } };
  signal?.addEventListener?.('abort', onAbort, { once: true });

  const closed = new Promise((resolve, reject) => {
    child.on('error', (err) => reject(new Error(`ffmpeg spawn failed: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg visual exited ${code}: ${stderr.slice(-1500)}`));
    });
  });

  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new Error('render aborted');
      renderShortFrame(frame, short, i / short.fps);
      // Copy: the frame buffer is reused on the next iteration and
      // stream.write may not have consumed the previous chunk yet.
      const buf = Buffer.from(frame.data);
      if (!child.stdin.write(buf)) await once(child.stdin, 'drain');
      if (onProgress && (i % 10 === 0 || i === total - 1)) {
        onProgress({ frame: i + 1, total, percent: Math.round(((i + 1) / total) * 100) });
      }
    }
    child.stdin.end();
    await closed;
  } catch (err) {
    try { child.stdin.destroy(); } catch { /* closed */ }
    try { child.kill('SIGKILL'); } catch { /* exited */ }
    throw err;
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
  }

  await writeFile(`${out}.json`, JSON.stringify({
    templateId: template.id,
    visualKey: visualKey(template, short, scale),
    visualBytes: (await stat(out)).size,
    width: W, height: H, fps: short.fps, frames: total, duration: short.duration,
    scale: normScale(scale),
    narrationMode: short.narration.mode,
  }, null, 2));

  return {
    outputPath: out, width: W, height: H, frames: total, duration: short.duration,
    summary: { outputPath: out, width: W, height: H, frames: total, duration: short.duration },
  };
}

async function readSidecar(filePath) {
  try { return JSON.parse(await readFile(`${filePath}.json`, 'utf8')); } catch { return null; }
}

/**
 * ASS files are read by libass through ffmpeg's filtergraph parser, which has
 * two levels of escaping and rejects quotes/colons/spaces in odd ways. Rather
 * than depend on that, write the captions under a filesystem-safe basename in
 * the output directory and run ffmpeg with that directory as cwd. The visual
 * and output paths stay absolute, so directories with spaces, quotes or
 * colons work.
 */
export function safeAssName(outputPath) {
  const base = basename(outputPath);
  const stem = base.replace(/\.mp4$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '') || 'short';
  const tag = createHash('sha256').update(String(outputPath)).digest('hex').slice(0, 8);
  return `${stem}.${tag}.ass`;
}

/**
 * Combine a rendered visual with ASS captions + audio.
 * `captions: false` copies the video stream (audio-only swap, sub-second).
 */
export async function assemble({
  template, narration, visualPath, outputPath, scale = 1, captions = true, signal,
}) {
  const short = createShort(template, { narration });
  const vis = resolvePath(visualPath);
  const out = resolvePath(outputPath);
  await mkdir(dirname(out), { recursive: true });

  const side = await readSidecar(vis);
  if (side?.duration != null && Math.abs(side.duration - short.duration) > 0.5 / short.fps + 1e-6) {
    throw new Error(`cached visual is ${Number(side.duration).toFixed(2)}s but current narration needs ${short.duration.toFixed(2)}s — re-render the visual (drop --reuse or pass --force)`);
  }
  if (side && (side.visualKey !== visualKey(template, short, side.scale ?? scale)
    || side.visualBytes !== (await stat(vis)).size)) {
    throw new Error('cached visual does not match the scene or is incomplete — re-render the visual');
  }
  const { width: W, height: H } = side?.width && side?.height
    ? { width: side.width, height: side.height }
    : dimsFor(short, scale);

  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', vis];
  for (const input of short.audio.inputs) args.push('-f', 'lavfi', '-i', input.filter);
  for (const v of short.audio.voiceInputs) args.push('-i', v.audioPath);

  let assPath = null;
  if (captions) {
    const assName = safeAssName(out);
    assPath = join(dirname(out), assName);
    await writeFile(assPath, buildAss(short.captions, { title: template.id }));
    const videoChain = `[0:v]ass=filename=${assName}[v]`;
    args.push('-filter_complex', `${videoChain};${short.audio.filter}`);
    args.push('-map', '[v]');
  } else {
    args.push('-filter_complex', short.audio.filter);
    args.push('-map', '0:v:0');
  }
  args.push('-map', '[a]');
  if (captions) {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'copy');
  }
  args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-t', short.duration.toFixed(3), '-movflags', '+faststart', out);

  const started = Date.now();
  await new Promise((resolve, reject) => {
    // libass resolves the ASS basename relative to cwd; absolute input/output
    // paths keep this safe even when output directories contain spaces etc.
    const child = spawn(ffmpegBin(), args, { cwd: dirname(out), stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-4000); });
    const onAbort = () => { try { child.kill('SIGKILL'); } catch { /* exited */ } };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    child.on('error', (err) => { signal?.removeEventListener?.('abort', onAbort); reject(new Error(`ffmpeg spawn failed: ${err.message}`)); });
    child.on('close', (code) => {
      signal?.removeEventListener?.('abort', onAbort);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg assemble exited ${code}: ${stderr.slice(-1500)}`));
    });
  });

  const elapsedMs = Date.now() - started;
  await writeFile(`${out}.json`, JSON.stringify({
    templateId: template.id,
    title: template.title,
    width: W, height: H, fps: short.fps, duration: short.duration, frames: short.frames,
    narrationMode: short.narration.mode,
    voice: short.narration.voice,
    captionCount: captions ? short.captions.length : 0,
    captions: captions ? short.captions.map((c) => ({ role: c.role, text: c.text, start: c.start, end: c.end })) : [],
    ass: captions ? assPath : null,
    audio: {
      targetLufs: TARGET_LUFS,
      hasVoice: short.audio.hasVoice,
      musicGain: short.audio.musicGain,
      beatInputs: short.audio.inputs.length,
      voiceInputs: short.audio.voiceInputs.length,
    },
    visual: vis,
    elapsedMs,
  }, null, 2));

  return {
    outputPath: out, width: W, height: H, duration: short.duration, frames: short.frames,
    captions: captions ? short.captions.length : 0,
    assPath: captions ? assPath : null,
    elapsedMs,
    narrationMode: short.narration.mode,
    audio: short.audio,
    short,
  };
}

/** Render visual (cached) + assemble in one call. */
export async function renderShort({
  template, narration, outputPath, visualPath, scale = 1, captions = true, reuseVisual = true, onProgress, signal,
}) {
  const out = resolvePath(outputPath);
  const vis = visualPath ? resolvePath(visualPath) : out.replace(/\.mp4$/i, '') + '.visual.mp4';
  const short = createShort(template, { narration });
  const s = normScale(scale);
  let reusedVisual = false;
  if (reuseVisual) {
    try {
      const side = await readSidecar(vis);
      const size = (await stat(vis)).size;
      reusedVisual = size > 0 && !!side
        && side.templateId === template.id
        && size === side.visualBytes
        && side.visualKey === visualKey(template, short, s)
        && Number(side.scale) === s
        && Math.abs(Number(side.duration) - short.duration) < 0.5 / short.fps + 1e-6
        && Number(side.frames) === short.frames;
    } catch { reusedVisual = false; }
  }
  if (!reusedVisual) {
    await renderVisual({
      template, narration, outputPath: vis, scale, signal,
      onProgress: (p) => onProgress?.({ stage: 'visual', ...p }),
    });
  }
  const asm = await assemble({
    template, narration, visualPath: vis, outputPath: out, scale, captions, signal,
    onProgress: (p) => onProgress?.({ stage: 'assemble', ...p }),
  });
  return { ...asm, visualPath: vis, reusedVisual };
}

/** Render one 3D-layer frame to PNG (fast look-dev / QA; no captions). */
export async function renderStill({ template, narration, t = 0, outputPath, scale = 1 }) {
  const short = createShort(template, { narration });
  const { width: W, height: H } = dimsFor(short, scale);
  const frame = new Frame(W, H);
  renderShortFrame(frame, short, t);
  const out = resolvePath(outputPath);
  await mkdir(dirname(out), { recursive: true });
  const child = spawn(ffmpegBin(), [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', 'pipe:0',
    '-frames:v', '1', '-update', '1', out,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-2000); });
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg still exited ${code}: ${stderr.slice(-800)}`)));
  });
  child.stdin.end(Buffer.from(frame.data));
  await done;
  return { outputPath: out, width: W, height: H, time: t };
}

/** Probe a rendered file (used by tests and the CLI). */
export async function probeVideo(path) {
  const args = ['-v', 'error', '-show_entries', 'format=duration,size,bit_rate:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels', '-of', 'json', resolvePath(path)];
  return await new Promise((resolve, reject) => {
    const child = spawn(ffprobeBin(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffprobe exited ${code}: ${stderr.slice(-500)}`));
      try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
    });
  });
}
