import { spawn } from 'node:child_process';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, resolve as resolvePath, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTimeline, timelineDuration } from './timeline.mjs';
import { assertLicensedUrl } from './sources.mjs';
import { verifyRender } from './verify.mjs';

const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '../..');
export const HYPERFRAMES_ROOT = resolvePath(REPO_ROOT, 'media/renders/.hyperframes');
export const HYPERFRAMES_BIN = process.env.HYPERFRAMES_BIN || 'hyperframes';
const MAX_OUTPUT = 12_000;

function html(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function seconds(ms) {
  return (Number(ms) / 1000).toFixed(3).replace(/\.?(0+)$/, '');
}

function clipId(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'clip';
}

// HyperFrames forbids overlapping clips on the same lane. The Metropolis
// timeline permits overlaps, so allocate sub-lanes within each source track,
// then offset each source track to preserve its front-to-back ordering.
function allocateTrackIndices(timeline) {
  const assigned = new Map();
  let base = 0;
  for (const track of timeline.tracks) {
    const clips = [...track.clips].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    const laneEnds = [];
    for (const clip of clips) {
      let lane = laneEnds.findIndex((end) => end <= clip.start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = clip.start + clip.duration;
      assigned.set(clip.id, base + lane);
    }
    base += Math.max(1, laneEnds.length);
  }
  return assigned;
}

/**
 * Build a local HTML composition from the existing timeline.
 * Media URLs are restricted to the same licensed-source allowlist as FFmpeg.
 * No CDN scripts, remote fonts, or cloud rendering are introduced.
 */
export function buildHyperFramesHtml(timeline) {
  validateTimeline(timeline);
  const durationMs = timelineDuration(timeline);
  if (durationMs <= 0) throw new Error('timeline must contain at least one timed clip');

  const { width, height, fps } = timeline;
  const visual = [];
  const audio = [];
  const trackIndices = allocateTrackIndices(timeline);

  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      const start = seconds(clip.start);
      const duration = seconds(clip.duration);
      const id = clipId(clip.id);
      const lane = trackIndices.get(clip.id) ?? 0;
      if (clip.assetId) {
        const asset = timeline.assets[clip.assetId];
        if (!asset) throw new Error(`unknown asset: ${clip.assetId}`);
        assertLicensedUrl(asset.src);
        const src = html(asset.src);
        const mediaStart = seconds(clip.in);
        if (asset.kind === 'video') {
          visual.push(`<video id="${id}" class="clip video-clip" src="${src}" data-start="${start}" data-duration="${duration}" data-media-start="${mediaStart}" data-track-index="${lane}" muted playsinline style="z-index:${lane + 1}"></video>`);
        } else if (asset.kind === 'image') {
          visual.push(`<img id="${id}" class="clip image-clip" src="${src}" data-start="${start}" data-duration="${duration}" data-track-index="${lane}" alt="" style="z-index:${lane + 1}">`);
        } else if (asset.kind === 'audio') {
          audio.push(`<audio id="${id}" class="clip audio-clip" src="${src}" data-start="${start}" data-duration="${duration}" data-media-start="${mediaStart}" data-track-index="${lane}"></audio>`);
        }
      } else if (track.kind === 'text' || track.kind === 'caption') {
        const text = html(clip.text);
        visual.push(`<section id="${id}" class="clip text-clip" data-start="${start}" data-duration="${duration}" data-track-index="${lane}" style="z-index:${lane + 1}"><div>${text}</div></section>`);
      }
    }
  }

  if (!visual.length) throw new Error('timeline needs at least one video, image, or text clip');
  const title = html(timeline.title || 'Metropolis video');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, height=${height}">
<title>${title}</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:#080b12;color:#fff;font-family:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif}
#root{position:relative;width:${width}px;height:${height}px;overflow:hidden;background:radial-gradient(ellipse at 70% 20%,#263d5a 0%,#101827 42%,#080b12 100%)}
video,.image-clip{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.text-clip{position:absolute;inset:0;display:flex;align-items:flex-end;justify-content:center;padding:0 8% 12%;text-align:center;background:linear-gradient(180deg,transparent 45%,rgba(0,0,0,.62) 100%)}
.text-clip div{max-width:84%;font-size:${Math.round(Math.min(width / 13, height / 13))}px;font-weight:800;line-height:1.08;letter-spacing:-.035em;text-wrap:balance;text-shadow:0 3px 24px rgba(0,0,0,.55)}
</style>
</head>
<body>
<div id="root" data-composition-id="metropolis-timeline" data-start="0" data-duration="${seconds(durationMs)}" data-width="${width}" data-height="${height}" data-aspect-ratio="${width / height}" data-fps="${fps}" data-no-timeline>
${visual.join('\n')}
${audio.join('\n')}
</div>
</body>
</html>
`;
}

function run(command, args, { cwd, signal, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('render cancelled'), { name: 'AbortError' }));
    let child;
    try {
      child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], signal });
    } catch (error) {
      return reject(new Error(`HyperFrames could not start: ${error.message}`));
    }
    let stdout = '';
    let stderr = '';
    const append = (current, chunk) => (current + chunk.toString()).slice(-MAX_OUTPUT);
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      if (error.name === 'AbortError') return reject(error);
      reject(new Error(`HyperFrames command failed to start: ${error.message}`));
    });
    child.on('close', (code, signalName) => {
      clearTimeout(timer);
      if (code === 0) return resolve({ stdout, stderr });
      if (timedOut) return reject(new Error(`HyperFrames command timed out after ${timeoutMs}ms: ${(stderr || stdout).slice(-1200)}`));
      reject(new Error(`HyperFrames command failed (exit ${code ?? signalName}): ${(stderr || stdout).slice(-1800)}`));
    });
  });
}

export async function hyperFramesAvailable() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 22) return { available: false, reason: 'HyperFrames requires Node.js 22 or newer', node: process.versions.node };
  try {
    const version = await run(HYPERFRAMES_BIN, ['--version'], { timeoutMs: 8_000 });
    return { available: true, node: process.versions.node, version: (version.stdout || version.stderr).trim().slice(0, 120) };
  } catch (error) {
    return { available: false, node: process.versions.node, reason: error.message };
  }
}

/**
 * Render locally through an already-installed HyperFrames CLI. We deliberately
 * do not invoke npx, install packages, upload projects, or use cloud rendering.
 */
export async function renderWithHyperFrames(timeline, { outputPath, signal } = {}) {
  validateTimeline(timeline);
  const capability = await hyperFramesAvailable();
  if (!capability.available) throw new Error(capability.reason || 'HyperFrames CLI is unavailable');
  if (typeof outputPath !== 'string' || !outputPath.trim()) throw new Error('outputPath required');

  const output = resolvePath(outputPath);
  const root = resolvePath(HYPERFRAMES_ROOT);
  if (!output.startsWith(root.slice(0, root.lastIndexOf(sep)) + sep)) {
    throw new Error('HyperFrames output must stay inside media/renders');
  }
  const projectDir = resolvePath(root, clipId(timeline.id));
  if (!projectDir.startsWith(root + sep)) throw new Error('invalid HyperFrames project directory');

  await mkdir(projectDir, { recursive: true });
  await writeFile(resolvePath(projectDir, 'index.html'), buildHyperFramesHtml(timeline), 'utf8');

  // "check" includes lint plus real browser/runtime/layout/audio inspection.
  // Running lint separately would duplicate the same static pass.
  const checked = await run(HYPERFRAMES_BIN, ['check', '--json', '--strict'], {
    cwd: projectDir, signal, timeoutMs: 5 * 60 * 1000,
  });
  let checkReport;
  try {
    checkReport = JSON.parse(checked.stdout);
  } catch {
    throw new Error(`HyperFrames check did not return valid JSON: ${(checked.stdout || checked.stderr).slice(-1800)}`);
  }
  if (checkReport.browserSkipped || checkReport.ok !== true) {
    throw new Error(`HyperFrames browser check failed: ${JSON.stringify({
      browserSkipped: checkReport.browserSkipped,
      lint: checkReport.lint,
      runtime: checkReport.runtime,
      layout: checkReport.layout,
      audio: checkReport.audio,
    }).slice(0, 1800)}`);
  }
  await mkdir(dirname(output), { recursive: true });
  await run(HYPERFRAMES_BIN, ['render', '--output', output, '--fps', String(timeline.fps), '--quality', 'high'], {
    cwd: projectDir, signal, timeoutMs: 30 * 60 * 1000,
  });

  const file = await stat(output).catch(() => null);
  if (!file?.isFile() || file.size <= 0) throw new Error('HyperFrames completed without producing a non-empty output file');
  const verification = await verifyRender(output, timeline);
  if (!verification.ok) {
    const reason = verification.reasons?.join('; ') || 'ffprobe verification was unavailable';
    throw new Error(`HyperFrames output failed independent verification: ${reason}`);
  }
  const expectsAudio = timeline.tracks.some((track) => track.kind === 'audio' && track.clips.length > 0);
  if (expectsAudio && !verification.probe?.hasAudio) {
    throw new Error('HyperFrames output is missing the audio stream required by the timeline');
  }
  return {
    render: 'ok',
    engine: 'hyperframes',
    outputPath: output,
    durationMs: verification.probe.durationMs,
    bytes: file.size,
    verification,
    projectDir,
  };
}
