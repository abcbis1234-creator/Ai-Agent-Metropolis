// Render script for the Metropolis 3D Story Engine — the single render entrypoint
// used by both `node scripts/render-video.mjs` and the video-three worker's
// `npm run render`.
//
// Validates -> quality-gates -> ensures real narration (Edge TTS + timeEpisode
// if audio is missing) -> renders via Remotion (worker remotion.config.ts,
// swangle GL) -> muxes narration audio with ffmpeg -> verifies the output file
// -> writes a production record. Any gate failure exits non-zero and never
// reports success. Zero npm runtime deps beyond msedge-tts in the main repo;
// the Three.js/Remotion stack lives in workers/video-three/.

import { readFile, writeFile, mkdir, stat, rm, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, isAbsolute, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { validateEpisode as validateSchema } from '../lib/video/story/schema.mjs';
import { QualityChecker } from '../lib/video/story/quality.mjs';
import { ProductionRecord, sha256File } from '../lib/video/story/production-record.mjs';
import { totalFrames } from '../lib/video/story/timeline.mjs';
import { prepareNarration } from '../lib/video/story/narrate.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(ROOT, '..');
const VIDEO_DIR = join(REPO_ROOT, 'workers', 'video-three');
const DEFAULT_OUTPUT = join(REPO_ROOT, 'data', 'renders', 'episode.mp4');
const LOCAL_FFMPEG = join(REPO_ROOT, 'bin', 'ffmpeg');
function resolveBinary(envName, localPath, fallback) {
  const override = process.env[envName];
  if (override && (!override.includes('/') || existsSync(override))) return override;
  return existsSync(localPath) ? localPath : fallback;
}
const FFMPEG_BIN = resolveBinary('FFMPEG_PATH', LOCAL_FFMPEG, 'ffmpeg');
const FFPROBE_BIN = resolveBinary('FFPROBE_PATH', join(REPO_ROOT, 'bin', 'ffprobe'), 'ffprobe');

// Remotion's default 30s delayRender timeout is too tight for software WebGL on
// loaded hosts (the first frame after a browser restart can take much longer).
const REMOTION_TIMEOUT_MS = (() => {
  const n = Number(process.env.REMOTION_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 30_000 ? Math.round(n) : 120_000;
})();
const REMOTION_CONCURRENCY = (() => {
  const n = Number(process.env.REMOTION_CONCURRENCY);
  return Number.isInteger(n) && n > 0 ? n : null;
})();

function log(msg) { console.log(`[${new Date().toISOString()}] ${msg}`); }
function err(msg) { console.error(`[${new Date().toISOString()}] ERROR: ${msg}`); }

export function validateEpisode(episode) {
  const { valid, errors } = validateSchema(episode);
  return { valid, errors: errors.map((e) => ({ message: e.message, path: e.path ?? [] })) };
}

// Episode files may be a bare episode or Remotion props shaped `{episode}`.
export function parseEpisodeProps(raw) {
  let data;
  try { data = JSON.parse(raw); }
  catch (e) { throw new Error(`Invalid JSON in episode file: ${e.message}`); }
  if (data && typeof data === 'object' && !Array.isArray(data) && data.episode && typeof data.episode === 'object') {
    return data.episode;
  }
  return data;
}

function probeDurationSec(absPath) {
  try {
    const out = spawnSync(FFPROBE_BIN, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', absPath], { encoding: 'utf8', timeout: 30_000 });
    if (out.status !== 0 || !out.stdout) return null;
    const n = Number(String(out.stdout).trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch { return null; }
}

function probeAudioCodec(absPath) {
  try {
    const out = spawnSync(FFPROBE_BIN, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', absPath], { encoding: 'utf8', timeout: 30_000 });
    if (out.status !== 0 || !out.stdout) return null;
    const codec = String(out.stdout).trim().split('\n')[0];
    return codec || null;
  } catch { return null; }
}

// ffmpeg args to mux narration onto a rendered silent video without re-encoding
// the video stream. No -shortest: the video timeline (ceil(duration*30) frames)
// defines the output length and audio is never allowed to trim the last frame.
export function narrationMuxArgs({ videoPath, audioPath, outputPath }) {
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', videoPath,
    '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    outputPath,
  ];
}

export function muxNarration({ videoPath, audioPath, outputPath, ffmpegBin = FFMPEG_BIN }) {
  const result = spawnSync(ffmpegBin, narrationMuxArgs({ videoPath, audioPath, outputPath }), {
    encoding: 'utf8', timeout: 600_000,
  });
  if (result.error) {
    if (result.error.code === 'ENOENT') {
      throw new Error('ffmpeg is required to mux narration audio (set FFMPEG_PATH or install ffmpeg), or pass --silent');
    }
    throw new Error(`ffmpeg failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`ffmpeg mux exited with code ${result.status}: ${(result.stderr ?? '').slice(-1200)}`);
  }
  return outputPath;
}

function authoritativeGates(episode, stage) {
  const validation = validateEpisode(episode);
  if (!validation.valid) {
    const msg = validation.errors.map((e) => `  - ${e.message} (${e.path.join('.')})`).join('\n');
    throw new Error(`Episode validation failed ${stage}:\n${msg}`);
  }
  const review = new QualityChecker(null).review(episode);
  if (!review.passed) {
    const msg = review.errors.map((e) => `  - [${e.type}] ${e.message}`).join('\n');
    throw new Error(`Quality gate failed ${stage}:\n${msg}`);
  }
  return review;
}

async function defaultRemotionRender({ args, cwd }) {
  const result = spawnSync('npx', args, {
    cwd, stdio: 'inherit', timeout: 600_000,
    env: { ...process.env, NODE_ENV: 'production' },
  });
  if (result.error) throw new Error(`Remotion render failed to start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`Remotion render exited with code ${result.status}`);
}

export async function renderEpisode(episodePath, outputPath = DEFAULT_OUTPUT, {
  record = new ProductionRecord(),
  assets = [],
  silent = false,
  engine = null,
  voice = null,
  workDir = null,
  remotionGl = process.env.REMOTION_GL || null,
  // Injectable for tests; production uses Remotion + ffmpeg + ffprobe directly.
  renderVideo = defaultRemotionRender,
  muxAudio = muxNarration,
  probeDuration = probeDurationSec,
  probeAudio = probeAudioCodec,
} = {}) {
  log(`Loading episode from ${episodePath}`);
  let raw;
  try { raw = await readFile(episodePath, 'utf8'); }
  catch { throw new Error(`Cannot read episode file: ${episodePath}`); }
  let episode = parseEpisodeProps(raw);

  // Pre-render gate: schema + full quality review. Failure = no render.
  let review = authoritativeGates(episode, 'before render');
  log(`Validation + quality gate passed (${review.summary.passed_checks}/${review.summary.total_checks} checks)`);

  const absOutput = isAbsolute(outputPath) ? outputPath : resolve(REPO_ROOT, outputPath);
  // Validate output stays under the repo's data/ renders tree or the worker's
  // gitignored out.mp4 / out/ directory to prevent path escape.
  const outputRoot = resolve(REPO_ROOT, 'data');
  const resolvedOutput = resolve(absOutput);
  const allowedOutput = resolvedOutput.startsWith(outputRoot + '/')
    || resolvedOutput === resolve(VIDEO_DIR, 'out.mp4')
    || resolvedOutput.startsWith(resolve(VIDEO_DIR, 'out') + '/');
  if (!allowedOutput) {
    throw new Error(`Output path escapes the allowed render root: ${outputPath}`);
  }

  const ownTmp = !workDir;
  const tmpDir = workDir ?? await mkdtemp(join(tmpdir(), 'metropolis-render-'));
  let narration = null;
  let renderTarget = resolvedOutput;
  let renderMs = 0;
  const jobId = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
  const propsName = `episode.${jobId}.props.json`;
  const propsPath = join(VIDEO_DIR, propsName);

  try {
    // Real timed narration: reuse existing audio or synthesize + retime now.
    if (!silent) {
      try {
        const prepared = await prepareNarration(episode, { repoRoot: REPO_ROOT, workDir: tmpDir, engine, voice });
        if (prepared.synthesized) {
          episode = prepared.episode;
          review = authoritativeGates(episode, 'after narration timing');
          log(`Synthesized Edge TTS narration (${prepared.durationSeconds.toFixed(2)}s) and re-timed shots/captions`);
        } else {
          log(`Using existing narration audio: ${prepared.audioPath}`);
        }
        narration = prepared;
        renderTarget = join(tmpDir, 'silent.mp4');
      } catch (error) {
        throw new Error(`Narration failed: ${error.message}\n(pass --silent to render without narration)`);
      }
    } else {
      log('Narration disabled (--silent): rendering silent video');
    }

    // Unique per-job props file so concurrent renders cannot overwrite each other.
    await writeFile(propsPath, JSON.stringify({ episode }, null, 2));
    log(`Wrote Remotion props to ${propsPath}`);
    await mkdir(dirname(resolvedOutput), { recursive: true });

    log('Starting Remotion render (this may take a while)...');
    const renderStart = Date.now();
    const args = ['remotion', 'render', 'src/index.tsx', 'Video', renderTarget, `--props=./${propsName}`, '--overwrite',
      `--timeout=${REMOTION_TIMEOUT_MS}`];
    // GL renderer comes from the worker's remotion.config.ts (swangle) unless overridden.
    if (remotionGl) args.push(`--gl=${remotionGl}`);
    // Optional cap for memory-constrained hosts; Remotion defaults to its own heuristic.
    if (REMOTION_CONCURRENCY) args.push(`--concurrency=${REMOTION_CONCURRENCY}`);
    await renderVideo({ args, cwd: VIDEO_DIR });
    renderMs = Date.now() - renderStart;

    if (narration) {
      log('Muxing narration audio with ffmpeg...');
      await muxAudio({ videoPath: renderTarget, audioPath: narration.audioPath, outputPath: resolvedOutput });
    }
  } finally {
    // Clean up the per-job props file and temp work dir regardless of outcome.
    try { await rm(propsPath, { force: true }); } catch { /* best effort */ }
    if (ownTmp) { try { await rm(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }

  // Post-render verification: the job is NOT complete until the file checks out.
  let info;
  try { info = await stat(resolvedOutput); }
  catch { throw new Error(`Render produced no output file at ${resolvedOutput}`); }
  if (!info.isFile() || info.size === 0) {
    throw new Error(`Render output is empty or not a file: ${resolvedOutput}`);
  }
  const { sha256, bytes } = await sha256File(resolvedOutput);
  const durationSec = await probeDuration(resolvedOutput);
  const frames = totalFrames(episode.scenes ?? []);
  const expectedSec = frames / 30;
  if (durationSec !== null && Math.abs(durationSec - expectedSec) > Math.max(1, expectedSec * 0.1)) {
    throw new Error(`Duration mismatch: probed ${durationSec.toFixed(2)}s, expected ~${expectedSec.toFixed(2)}s (${frames} frames)`);
  }
  let audioCodec = null;
  if (narration) {
    audioCodec = await probeAudio(resolvedOutput);
    if (durationSec !== null && audioCodec === null) {
      throw new Error(`Narration audio track missing from rendered output: ${resolvedOutput}`);
    }
  }
  log(`Render verified: ${bytes} bytes, sha256 ${sha256.slice(0, 12)}..., duration ${durationSec ?? 'unprobed (ffprobe unavailable)'}s${narration ? `, audio ${audioCodec ?? 'muxed'}` : ', silent'}`);

  // Optional visual gate (env VILLAGE_VISUAL_GATE=1): extracts frames and runs
  // the configured judge. Without a judge it records 'unverified', never a pass.
  let visualGate = null;
  if (process.env.VILLAGE_VISUAL_GATE === '1') {
    const { runVisualGate } = await import('../lib/video/story/visual-gate.mjs');
    visualGate = await runVisualGate(resolvedOutput, { durationSec: frames / 30 }).catch((e) => ({ status: 'unverified', reason: e.message }));
    log(`Visual gate: ${visualGate.status}${visualGate.reason ? ` (${visualGate.reason})` : ''}`);
  }

  for (const a of assets) record.registerAsset(a.name, a);
  if (record.listAssets().length === 0) {
    record.registerAsset('episode-script', { source: 'original', license: 'original' });
    record.registerAsset('codebase', { source: 'original', license: 'original' });
  }
  await record.recordRender({
    episodeTitle: episode.title ?? episodePath,
    outputPath: resolvedOutput,
    outputSha256: sha256,
    outputBytes: bytes,
    durationFrames: frames,
    durationSec,
    qualityPassed: review.passed,
    qualityErrors: review.errors.map((e) => e.message),
    visualGate,
  }).catch((e) => err(`production record write failed (render still valid): ${e.message}`));

  log(`Render complete in ${renderMs}ms -> ${resolvedOutput}`);
  return {
    outputPath: resolvedOutput,
    renderMs,
    episode,
    verification: {
      qualityPassed: review.passed,
      outputBytes: bytes,
      outputSha256: sha256,
      durationSec,
      frames,
      hasAudio: Boolean(narration),
      audioCodec,
      narration: narration ? {
        synthesized: narration.synthesized,
        durationSeconds: narration.durationSeconds,
        audioPath: narration.audioPath,
      } : null,
    },
  };
}

export const USAGE = `Usage: node scripts/render-video.mjs <episode.json> [output.mp4] [--silent]

  episode.json  bare episode or Remotion props {"episode": ...} (e.g. workers/video-three/episode.props.json)
  output.mp4    must resolve inside the repo's data/ directory (default: data/renders/episode.mp4)
  --silent      skip Edge TTS narration/audio mux (default: synthesize or reuse real narration)
  --help        show this message

Env: FFMPEG_PATH, FFPROBE_PATH, REMOTION_GL (defaults to worker remotion.config.ts swangle),
     REMOTION_TIMEOUT_MS (default 120000), REMOTION_CONCURRENCY (default Remotion heuristic)`;

export default { renderEpisode, validateEpisode, parseEpisodeProps, muxNarration, narrationMuxArgs, USAGE };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    process.exit(0);
  }
  const silent = args.includes('--silent') || args.includes('--no-narration');
  const positional = args.filter((a) => !a.startsWith('--'));
  const episodePath = positional[0];
  const outputPath = positional[1] || DEFAULT_OUTPUT;
  if (!episodePath) {
    console.error(USAGE);
    process.exit(1);
  }
  renderEpisode(episodePath, outputPath, { silent })
    .then((result) => { log(`Done: ${result.outputPath}`); process.exit(0); })
    .catch((e) => { err(e.message); process.exit(1); });
}
