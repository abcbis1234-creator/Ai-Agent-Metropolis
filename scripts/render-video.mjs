// scripts/render-video.mjs — Render a Metropolis Story Engine episode via Remotion.
// Takes reel.json, validates against lib/video/story/schema.mjs, then runs
// `npx remotion render` from workers/video-three/ to output a 1080x1920 MP4.

import { readFile } from 'node:fs/promises';
import { normalizeEpisode } from '../lib/video/story/schema.mjs';
import { spawn } from 'node:child_process';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_DIR = resolvePath(REPO_ROOT, 'workers/video-three');

const usage = 'Usage: node scripts/render-video.mjs <reel.json> [output.mp4]';

async function main() {
  const reelPath = process.argv[2];
  const outputPath = process.argv[3];

  if (!reelPath) {
    console.error(usage);
    process.exit(1);
  }

  // 1. Load reel.json
  let raw;
  try {
    const text = await readFile(reelPath, 'utf8');
    raw = JSON.parse(text);
  } catch (e) {
    console.error(`Failed to read reel.json: ${e.message}`);
    process.exit(1);
  }

  // 2. Validate against schema.mjs
  let episode;
  try {
    episode = normalizeEpisode(raw);
  } catch (e) {
    console.error(`Reel validation failed: ${e.message}`);
    process.exit(1);
  }

  console.log(`Reel validated: "${episode.title}" — ${episode.scenes.length} scenes, ${episode.total_frames} frames`);

  // 3. Write episode.json for Remotion to consume
  const fs = await import('node:fs');
  const episodeJson = resolvePath(WORKER_DIR, 'episode.json');
  fs.writeFileSync(episodeJson, JSON.stringify(episode, null, 2));

  // 4. Run npx remotion render
  const comp = 'Video';
  const out = outputPath ?? resolvePath(REPO_ROOT, 'out', 'episode.mp4');
  const args = [
    'npx', 'remotion', 'render',
    'src/Video.tsx',
    comp,
    out,
    '--props', episodeJson,
  ];

  console.log(`Rendering: npx remotion render src/Video.tsx ${comp} ${out}`);

  await new Promise((resolvePromise, reject) => {
    const child = spawn(args[0], args.slice(1), {
      cwd: WORKER_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: true,
    });
    let stderr = '';
    child.stdout.on('data', (d) => process.stdout.write(d));
    child.stderr.on('data', (d) => { stderr += d.toString(); process.stderr.write(d); });
    child.on('error', (e) => reject(new Error(`remotion spawn failed: ${e.message}`)));
    child.on('close', (code) => {
      if (code === 0) {
        console.log(`Render complete: ${out}`);
        resolvePromise();
      } else {
        reject(new Error(`remotion exited ${code}: ${stderr.slice(-1500)}`));
      }
    });
  });
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
