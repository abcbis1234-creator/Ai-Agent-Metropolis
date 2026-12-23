import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTimeline, timelineDuration } from './timeline.mjs';

// Prefer an explicit override, then the repo-local binary installed by the
// operator, then whatever is on PATH. Keeping the lookup here means every
// caller (API, tools, pipeline) sees the same binary.
const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '../..');
const LOCAL_FFMPEG = resolvePath(REPO_ROOT, 'bin/ffmpeg');
export const FFMPEG_BIN = process.env.FFMPEG_PATH || (existsSync(LOCAL_FFMPEG) ? LOCAL_FFMPEG : 'ffmpeg');

let _available = null;

export async function ffmpegAvailable() {
  if (_available !== null) return _available;
  _available = await new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let child;
    try {
      child = spawn(FFMPEG_BIN, ['-version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return finish(false);
    }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(false); }, 5000);
    child.on('error', () => { clearTimeout(timer); finish(false); });
    child.on('close', (code) => { clearTimeout(timer); finish(code === 0); });
    child.stdout?.resume();
    child.stderr?.resume();
  });
  return _available;
}

function assetInputs(timeline, clips) {
  const order = [];
  const index = new Map();
  for (const c of clips) {
    if (!c.assetId || index.has(c.assetId)) continue;
    const asset = timeline.assets[c.assetId];
    if (!asset) continue;
    index.set(c.assetId, order.length);
    order.push(asset);
  }
  return { order, index };
}

function escapeDrawtext(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%')
    .replace(/\n/g, ' ');
}

function drawtextFilter(fontFile, text, H, extra = '') {
  const y = Math.round(H * 0.85);
  return `drawtext=fontfile='${escapeDrawtext(fontFile)}':text='${escapeDrawtext(text)}':fontcolor=white:fontsize=${Math.round(H / 18)}:box=1:boxcolor=black@0.45:boxborderw=${Math.round(H / 90)}:x=(w-text_w)/2:y=${y}${extra}`;
}

// Timeline-faithful ffmpeg argument builder.
// - Video clips are placed at their timeline `start` offsets: gaps become
//   black segments, overlaps trim the later clip. Sequential concat then
//   preserves absolute timing instead of collapsing gaps to zero.
// - Audio is assembled per track (with silent gaps), then tracks are MIXED
//   with amix — dialogue + music tracks sound together instead of concatenating.
// - Text/caption tracks are composed as timed drawtext overlays on the
//   assembled video; they require a font and are never silently dropped.
export function buildFfmpegArgs(timeline, outputPath, { fontFile = process.env.VILLAGE_VIDEO_FONT } = {}) {
  validateTimeline(timeline);
  const { width: W, height: H, fps: FPS } = timeline;
  const crf = timeline.crf ?? 18;
  const preset = timeline.encoderPreset ?? 'slow';

  const videoTracks = timeline.tracks.filter((t) => t.kind === 'video');
  const audioTracks = timeline.tracks.filter((t) => t.kind === 'audio');
  const textClips = timeline.tracks
    .filter((t) => t.kind === 'text' || t.kind === 'caption')
    .flatMap((t) => t.clips)
    .sort((a, b) => a.start - b.start);
  if (textClips.length > 0 && !fontFile) {
    throw new Error('text/caption tracks require a font (set VILLAGE_VIDEO_FONT) — captions are never silently dropped');
  }

  const videoClips = videoTracks.flatMap((t) => t.clips).sort((a, b) => a.start - b.start);
  const audioClips = audioTracks.flatMap((t) => t.clips).sort((a, b) => a.start - b.start);
  if (videoClips.length === 0) {
    throw new Error('timeline has no video clips to render');
  }

  const vIn = assetInputs(timeline, videoClips);
  const aIn = assetInputs(timeline, audioClips);
  const inputs = [...vIn.order];
  for (const asset of aIn.order) {
    if (!vIn.index.has(asset.id)) inputs.push(asset);
  }
  const inputIndex = new Map();
  inputs.forEach((asset, i) => inputIndex.set(asset.id, i));

  const args = ['-y'];
  for (const asset of inputs) {
    // Prefer the validated local file; never pass a raw URL to FFmpeg.
    const input = asset.localSrc || asset.src;
    if (!input) throw new Error(`asset ${asset.id} has no downloadable source`);
    args.push('-i', input);
  }

  const filters = [];

  // ── Video: sequential placement with explicit gap segments ──
  const vSegLabels = [];
  let vSeg = 0;
  let cursor = 0;
  for (const clip of videoClips) {
    const gapMs = Math.max(0, clip.start - cursor);
    if (gapMs > 0) {
      filters.push(`color=c=black:s=${W}x${H}:r=${FPS}:d=${(gapMs / 1000).toFixed(3)},setsar=1,fps=${FPS}[vseg${vSeg}]`);
      vSegLabels.push(`[vseg${vSeg}]`);
      vSeg++;
    }
    const overlapMs = Math.max(0, cursor - clip.start);
    const effIn = clip.in + overlapMs;
    const segDurMs = clip.out - effIn;
    cursor = clip.start + overlapMs + Math.max(0, segDurMs) + (gapMs > 0 ? 0 : 0);
    if (segDurMs <= 0) continue;
    cursor = Math.max(cursor, clip.start + overlapMs + segDurMs);
    const idx = inputIndex.get(clip.assetId);
    const asset = timeline.assets[clip.assetId];
    const parts = [
      `trim=start=${(effIn / 1000).toFixed(3)}:end=${(clip.out / 1000).toFixed(3)}`,
      'setpts=PTS-STARTPTS',
    ];
    if (asset?.watermarkFilter) parts.push(asset.watermarkFilter);
    parts.push(`scale=${W}:${H}:force_original_aspect_ratio=decrease`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2`, 'setsar=1', `fps=${FPS}`);
    if (fontFile) {
      const caption = clip.text ?? asset?.caption ?? '';
      if (caption) parts.push(drawtextFilter(fontFile, caption, H));
    }
    filters.push(`[${idx}:v]${parts.join(',')}[vseg${vSeg}]`);
    vSegLabels.push(`[vseg${vSeg}]`);
    vSeg++;
  }
  if (vSegLabels.length === 0) throw new Error('timeline has no renderable video segments');
  if (vSegLabels.length === 1) filters.push(`${vSegLabels[0]}null[vpre]`);
  else filters.push(`${vSegLabels.join('')}concat=n=${vSegLabels.length}:v=1:a=0[vpre]`);

  // ── Text/caption overlays on the assembled video ──
  let vPrev = '[vpre]';
  textClips.forEach((clip, i) => {
    const startSec = (clip.start / 1000).toFixed(3);
    const endSec = ((clip.start + clip.duration) / 1000).toFixed(3);
    const label = i === textClips.length - 1 ? '[vout]' : `[vtext${i}]`;
    filters.push(`${vPrev}${drawtextFilter(fontFile, clip.text ?? '', H, `:enable='between(t,${startSec},${endSec})'`)}${label}`);
    vPrev = label;
  });
  if (textClips.length === 0) filters.push('[vpre]null[vout]');

  // ── Audio: per-track assembly with silent gaps, then mix tracks ──
  let aSeg = 0;
  const aTrackLabels = [];
  for (const track of audioTracks) {
    const clips = [...track.clips].sort((a, b) => a.start - b.start);
    if (clips.length === 0) continue;
    const segLabels = [];
    let aCursor = 0;
    for (const clip of clips) {
      const gapMs = Math.max(0, clip.start - aCursor);
      if (gapMs > 0) {
        filters.push(`anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${(gapMs / 1000).toFixed(3)},asetpts=PTS-STARTPTS[aseg${aSeg}]`);
        segLabels.push(`[aseg${aSeg}]`);
        aSeg++;
      }
      const overlapMs = Math.max(0, aCursor - clip.start);
      const effIn = clip.in + overlapMs;
      const segDurMs = clip.out - effIn;
      aCursor = clip.start + overlapMs + Math.max(0, segDurMs);
      if (segDurMs <= 0) continue;
      const idx = inputIndex.get(clip.assetId);
      const vol = Number.isFinite(clip.volume) ? `,volume=${clip.volume}` : '';
      filters.push(`[${idx}:a]atrim=start=${(effIn / 1000).toFixed(3)}:end=${(clip.out / 1000).toFixed(3)},asetpts=PTS-STARTPTS${vol}[aseg${aSeg}]`);
      segLabels.push(`[aseg${aSeg}]`);
      aSeg++;
    }
    if (segLabels.length === 0) continue;
    const trackLabel = `[atrack${aTrackLabels.length}]`;
    if (segLabels.length === 1) filters.push(`${segLabels[0]}anull${trackLabel}`);
    else filters.push(`${segLabels.join('')}concat=n=${segLabels.length}:v=0:a=1${trackLabel}`);
    aTrackLabels.push(trackLabel);
  }
  let aOut = null;
  if (aTrackLabels.length === 1) { filters.push(`${aTrackLabels[0]}anull[aout]`); aOut = '[aout]'; }
  else if (aTrackLabels.length > 1) {
    // Pad every track to the full timeline length with silence so the lead
    // (dialogue) never ends early and cuts off ducked music/sfx mid-timeline.
    const padded = [];
    for (let i = 0; i < aTrackLabels.length; i++) {
      const label = i === aTrackLabels.length - 1 ? `[apad${i}]` : `[apad${i}]`;
      filters.push(`${aTrackLabels[i]}apad=pad_dur=${(timelineDuration(timeline) / 1000).toFixed(3)}${label}`);
      padded.push(label);
    }
    // Duck later tracks under the first track (dialogue) via sidechain
    // compression. Each compressor gets its OWN split key (unique keys) so
    // one shared key signal cannot be consumed by multiple compressors.
    // Lead track passes through (renamed) for the mix; later tracks are
    // ducked under it. Each compressor gets its own split key (unique keys)
    // so one shared key signal cannot be consumed by multiple compressors.
    filters.push(`${padded[0]}anull[amain0]`);
    const ducked = ['[amain0]'];
    for (let i = 1; i < padded.length; i++) {
      const keyLabel = `[akey${i}]`;
      filters.push(`${padded[0]}asplit=2${keyLabel}[unused${i}]`);
      filters.push(`[unused${i}]anull`);
      const outLabel = i === padded.length - 1 ? '[aducked]' : `[aduck${i}]`;
      filters.push(`${padded[i]}${keyLabel}sidechaincompress=threshold=0.02:ratio=8:attack=200:release=1000${outLabel}`);
      ducked.push(outLabel);
    }
    filters.push(`${ducked.join('')}amix=inputs=${ducked.length}:normalize=0[aout]`);
    aOut = '[aout]';
  }

  args.push('-filter_complex', filters.join(';'), '-map', '[vout]');
  if (aOut) args.push('-map', aOut);
  else args.push('-an');

  args.push(
    '-c:v', 'libx264',
    '-preset', preset,
    '-crf', String(crf),
    '-pix_fmt', 'yuv420p',
    '-r', String(FPS),
    '-movflags', '+faststart',
  );
  if (aOut) args.push('-c:a', 'aac', '-b:a', '192k');
  args.push(outputPath);
  return args;
}

function parseProgress(line) {
  const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
  if (!m) return null;
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000;
}

export async function renderTimeline(timeline, { outputPath, onProgress, signal } = {}) {
  validateTimeline(timeline);
  if (!(await ffmpegAvailable())) {
    return { render: 'unsupported', reason: 'ffmpeg binary not found', timeline };
  }
  if (typeof outputPath !== 'string' || !outputPath.trim()) throw new Error('outputPath required');
  const out = resolvePath(outputPath);
  await mkdir(dirname(out), { recursive: true });

  const durationMs = timelineDuration(timeline);
  const args = buildFfmpegArgs(timeline, out);

  return await new Promise((resolvePromise, reject) => {
    let settled = false;
    let stderr = '';
    const child = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), 30 * 60 * 1000);

    const onAbort = () => { try { child.kill('SIGKILL'); } catch {} };
    signal?.addEventListener?.('abort', onAbort, { once: true });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr = (stderr + text).slice(-4000);
      const ms = parseProgress(text);
      if (ms != null && durationMs > 0) {
        onProgress?.({ percent: Math.min(99, Math.round((ms / durationMs) * 100)), timeMs: ms });
      }
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      reject(new Error(`ffmpeg spawn failed: ${err.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      if (code === 0) resolvePromise({ render: 'ok', outputPath: out, durationMs });
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-1500)}`));
    });
  });
}

export function renderCapabilities() {
  return {
    engine: 'ffmpeg',
    binary: FFMPEG_BIN,
    minResolution: 'short side >= 1080, long side >= 1920 (landscape or portrait)',
    presets: ['1080p60', '1080p120', '1440p60', '4k60', '4k120', 'portrait1080', 'portrait1080-60'],
  };
}
