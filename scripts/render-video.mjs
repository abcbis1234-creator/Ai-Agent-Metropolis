// Render script for the Metropolis 3D Story Engine.
// Validates -> quality-gates -> renders via Remotion -> verifies the output
// file -> writes a production record. Any gate failure exits non-zero and
// never reports success. Zero npm runtime deps in the main repo; the
// Three.js/Remotion stack lives in workers/video-three/.

import { readFile, writeFile, mkdir, stat, rm } from 'node:fs/promises';
import { join, dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { validateEpisode as validateSchema } from '../lib/video/story/schema.mjs';
import { QualityChecker } from '../lib/video/story/quality.mjs';
import { ProductionRecord, sha256File } from '../lib/video/story/production-record.mjs';
import { totalFrames } from '../lib/video/story/timeline.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(ROOT, '..');
const VIDEO_DIR = join(REPO_ROOT, 'workers', 'video-three');
const DEFAULT_OUTPUT = join(REPO_ROOT, 'data', 'renders', 'episode.mp4');

function log(msg) { console.log(`[${new Date().toISOString()}] ${msg}`); }
function err(msg) { console.error(`[${new Date().toISOString()}] ERROR: ${msg}`); }

export function validateEpisode(episode) {
  const { valid, errors } = validateSchema(episode);
  return { valid, errors: errors.map((e) => ({ message: e.message, path: e.path ?? [] })) };
}

function probeDurationSec(absPath) {
  try {
    const out = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', absPath], { encoding: 'utf8', timeout: 30_000 });
    if (out.status !== 0 || !out.stdout) return null;
    const n = Number(String(out.stdout).trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch { return null; }
}

export async function renderEpisode(episodePath, outputPath = DEFAULT_OUTPUT, { record = new ProductionRecord(), assets = [] } = {}) {
  log(`Loading episode from ${episodePath}`);
  let raw;
  try { raw = await readFile(episodePath, 'utf8'); }
  catch { throw new Error(`Cannot read episode file: ${episodePath}`); }
  let episode;
  try { episode = JSON.parse(raw); }
  catch (e) { throw new Error(`Invalid JSON in episode file: ${e.message}`); }

  // Pre-render gate: schema + full quality review. Failure = no render.
  const validation = validateEpisode(episode);
  if (!validation.valid) {
    const msg = validation.errors.map((e) => `  - ${e.message} (${e.path.join('.')})`).join('\n');
    throw new Error(`Episode validation failed:\n${msg}`);
  }
  const review = new QualityChecker(null).review(episode);
  if (!review.passed) {
    const msg = review.errors.map((e) => `  - [${e.type}] ${e.message}`).join('\n');
    throw new Error(`Quality gate failed before render:\n${msg}`);
  }
  log(`Validation + quality gate passed (${review.summary.passed_checks}/${review.summary.total_checks} checks)`);

  const absOutput = isAbsolute(outputPath) ? outputPath : resolve(REPO_ROOT, outputPath);
  // Validate output stays under the repo renders/data tree to prevent path escape.
  const outputRoot = resolve(REPO_ROOT, 'data');
  const resolvedOutput = resolve(absOutput);
  if (!resolvedOutput.startsWith(outputRoot + '/') && resolvedOutput !== outputRoot) {
    throw new Error(`Output path escapes the allowed render root: ${outputPath}`);
  }
  // Unique per-job props file so concurrent renders cannot overwrite each other.
  const jobId = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
  const propsPath = join(VIDEO_DIR, `episode.${jobId}.props.json`);
  await writeFile(propsPath, JSON.stringify({ episode }, null, 2));
  log(`Wrote Remotion props to ${propsPath}`);
  await mkdir(dirname(resolvedOutput), { recursive: true });

  log('Starting Remotion render (this may take a while)...');
  const renderStart = Date.now();
  try {
    const result = spawnSync(
      'npx',
      ['remotion', 'render', 'src/index.tsx', 'Video', resolvedOutput, `--props=./episode.${jobId}.props.json`, '--overwrite', '--gl=angle'],
      { cwd: VIDEO_DIR, stdio: 'inherit', timeout: 600_000, env: { ...process.env, NODE_ENV: 'production' } },
    );
    if (result.status !== 0) {
      throw new Error(`Remotion render exited with code ${result.status}`);
    }
  } finally {
    // Clean up the per-job props file regardless of outcome.
    try { await writeFile(propsPath, ''); } catch { /* best effort */ }
    try { await rm(propsPath); } catch { /* best effort */ }
  }
  const renderMs = Date.now() - renderStart;

  // Post-render verification: the job is NOT complete until the file checks out.
  let info;
  try { info = await stat(absOutput); }
  catch { throw new Error(`Render produced no output file at ${absOutput}`); }
  if (!info.isFile() || info.size === 0) {
    throw new Error(`Render output is empty or not a file: ${absOutput}`);
  }
  const { sha256, bytes } = await sha256File(absOutput);
  const durationSec = probeDurationSec(absOutput);
  const frames = totalFrames(episode.scenes ?? []);
  const expectedSec = frames / 30;
  if (durationSec !== null && Math.abs(durationSec - expectedSec) > Math.max(1, expectedSec * 0.1)) {
    throw new Error(`Duration mismatch: probed ${durationSec.toFixed(2)}s, expected ~${expectedSec.toFixed(2)}s (${frames} frames)`);
  }
  log(`Render verified: ${bytes} bytes, sha256 ${sha256.slice(0, 12)}..., duration ${durationSec ?? 'unprobed (ffprobe unavailable)'}s`);

  // Optional visual gate (env VILLAGE_VISUAL_GATE=1): extracts frames and runs
  // the configured judge. Without a judge it records 'unverified', never a pass.
  let visualGate = null;
  if (process.env.VILLAGE_VISUAL_GATE === '1') {
    const { runVisualGate } = await import('../lib/video/story/visual-gate.mjs');
    visualGate = await runVisualGate(absOutput, { durationSec: frames / 30 }).catch((e) => ({ status: 'unverified', reason: e.message }));
    log(`Visual gate: ${visualGate.status}${visualGate.reason ? ` (${visualGate.reason})` : ''}`);
  }

  for (const a of assets) record.registerAsset(a.name, a);
  if (record.listAssets().length === 0) {
    record.registerAsset('episode-script', { source: 'original', license: 'original' });
    record.registerAsset('codebase', { source: 'original', license: 'original' });
  }
  await record.recordRender({
    episodeTitle: episode.title ?? episodePath,
    outputPath: absOutput,
    outputSha256: sha256,
    outputBytes: bytes,
    durationFrames: frames,
    durationSec,
    qualityPassed: review.passed,
    qualityErrors: review.errors.map((e) => e.message),
    visualGate,
  }).catch((e) => err(`production record write failed (render still valid): ${e.message}`));

  log(`Render complete in ${renderMs}ms -> ${absOutput}`);
  return { outputPath: absOutput, renderMs, episode, verification: { qualityPassed: review.passed, outputBytes: bytes, outputSha256: sha256, durationSec, frames } };
}

export default { renderEpisode, validateEpisode };

if (process.argv[1].endsWith('render-video.mjs')) {
  const episodePath = process.argv[2];
  const outputPath = process.argv[3] || DEFAULT_OUTPUT;
  if (!episodePath) {
    console.error('Usage: node scripts/render-video.mjs <episode.json> [output.mp4]');
    process.exit(1);
  }
  renderEpisode(episodePath, outputPath)
    .then((result) => { log(`Done: ${result.outputPath}`); process.exit(0); })
    .catch((e) => { err(e.message); process.exit(1); });
}
