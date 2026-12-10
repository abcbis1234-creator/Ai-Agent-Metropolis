// Render script for the Metropolis 3D Story Engine.
// Takes a reel.json (episode definition), validates it, and invokes Remotion
// to render a 1080x1920 MP4. Zero npm runtime deps in the main repo; the
// Three.js/Remotion stack lives in workers/video-three/.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const ROOT = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(ROOT, '..');
const VIDEO_DIR = join(REPO_ROOT, 'workers', 'video-three');
const DEFAULT_OUTPUT = join(REPO_ROOT, 'data', 'renders', 'episode.mp4');

function nowMs() { return Date.now(); }

function log(msg) { console.log(`[${new Date().toISOString()}] ${msg}`); }

function err(msg) { console.error(`[${new Date().toISOString()}] ERROR: ${msg}`); }

export function validateEpisode(episode) {
  const errors = [];
  if (!episode || typeof episode !== 'object') {
    return { valid: false, errors: [{ message: 'episode must be an object', path: [] }] };
  }
  if (!Array.isArray(episode.scenes) || episode.scenes.length === 0) {
    errors.push({ message: 'episode.scenes must be a non-empty array', path: ['scenes'] });
  }
  if (!Array.isArray(episode.captions) || episode.captions.length === 0) {
    errors.push({ message: 'episode.captions must be a non-empty array', path: ['captions'] });
  }
  if (!Array.isArray(episode.characters) || episode.characters.length === 0) {
    errors.push({ message: 'episode.characters must be a non-empty array', path: ['characters'] });
  }
  for (const [i, scene] of (episode.scenes ?? []).entries()) {
    if (!scene.camera_move) errors.push({ message: `scene[${i}] missing camera_move`, path: ['scenes', i, 'camera_move'] });
    if (!scene.character_expression) errors.push({ message: `scene[${i}] missing character_expression`, path: ['scenes', i, 'character_expression'] });
    if (!scene.duration_frames || scene.duration_frames <= 0) {
      errors.push({ message: `scene[${i}] missing valid duration_frames`, path: ['scenes', i, 'duration_frames'] });
    }
  }
  return { valid: errors.length === 0, errors };
}

export async function renderEpisode(episodePath, outputPath = DEFAULT_OUTPUT) {
  log(`Loading episode from ${episodePath}`);
  let raw;
  try {
    raw = await readFile(episodePath, 'utf8');
  } catch (e) {
    throw new Error(`Cannot read episode file: ${episodePath}`);
  }

  let episode;
  try {
    episode = JSON.parse(raw);
  } catch (e) {
    throw new Error(`Invalid JSON in episode file: ${e.message}`);
  }

  const validation = validateEpisode(episode);
  if (!validation.valid) {
    const msg = validation.errors.map((e) => `  - ${e.message} (${e.path.join('.')})`).join('\n');
    throw new Error(`Episode validation failed:\n${msg}`);
  }
  log('Episode validation passed');

  // Write episode as props file for Remotion.
  const propsPath = join(VIDEO_DIR, 'episode.props.json');
  await writeFile(propsPath, JSON.stringify({ episode }, null, 2));
  log(`Wrote Remotion props to ${propsPath}`);

  // Ensure output directory exists.
  const outDir = dirname(outputPath);
  await mkdir(outDir, { recursive: true });

  // Run Remotion render.
  log('Starting Remotion render (this may take a while)...');
  const renderStart = nowMs();
  try {
    execSync(
      `npx remotion render src/index.tsx Video "${outputPath}" --props=./episode.props.json --overwrite`,
      {
        cwd: VIDEO_DIR,
        stdio: 'inherit',
        timeout: 600_000, // 10 minutes max
        env: { ...process.env, NODE_ENV: 'production' },
      }
    );
  } catch (e) {
    throw new Error(`Remotion render failed: ${e.message}`);
  }
  const renderMs = nowMs() - renderStart;
  log(`Render complete in ${renderMs}ms -> ${outputPath}`);

  return { outputPath, renderMs, episode };
}

export default { renderEpisode, validateEpisode };

// CLI entry point.
if (process.argv[1].endsWith('render-video.mjs')) {
  const episodePath = process.argv[2];
  const outputPath = process.argv[3] || DEFAULT_OUTPUT;
  if (!episodePath) {
    console.error('Usage: node scripts/render-video.mjs <episode.json> [output.mp4]');
    process.exit(1);
  }
  renderEpisode(episodePath, outputPath)
    .then((result) => {
      log(`Done: ${result.outputPath}`);
      process.exit(0);
    })
    .catch((e) => {
      err(e.message);
      process.exit(1);
    });
}