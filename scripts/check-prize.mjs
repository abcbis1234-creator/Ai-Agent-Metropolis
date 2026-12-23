// Pure structural preflight. There is intentionally no synthesis or render here.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeQualityChecker } from '../lib/video/story/quality.mjs';
import { totalFrames, FPS } from '../lib/video/story/timeline.mjs';
import { reviewFrames } from '../workers/video-three/src/arcade/motion.mjs';

export function checkPrize(input) {
  const episode = input?.episode ?? input;
  if (episode?.style !== 'prize') throw new Error('Expected an episode with style prize');
  const review = makeQualityChecker().review(episode);
  if (!review.passed)
    throw new Error(review.errors.map((e) => e.path.join('.') + ' ' + e.message).join('\n'));
  const frames = totalFrames(episode.scenes);
  const words = episode.scenes
    .map((s) => s.text)
    .join(' ')
    .trim()
    .split(/\s+/);
  const seconds = frames / FPS;
  const warnings = [];
  if (seconds < 90 || seconds > 120) warnings.push('Outside the 90–120 second production target');
  if (episode.scenes[0].duration_frames > 3 * FPS) warnings.push('Check the opening at three seconds');
  const fast = episode.scenes.filter((s) => s.text.trim().split(/\s+/).length * FPS > 4 * s.duration_frames);
  if (fast.length) warnings.push(`Check reading speed on ${fast.length} shots above four words per second`);
  if (episode.scenes.some((s) => s.duration_frames > 5 * FPS))
    warnings.push('Review holds longer than five seconds');
  return {
    frames,
    seconds,
    words: words.length,
    shots: episode.scenes.length,
    previewFrames: reviewFrames(episode.scenes),
    warnings,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const path = process.argv[2] ?? new URL('../workers/video-three/prize.props.json', import.meta.url);
    const input = JSON.parse(await readFile(path, 'utf8'));
    console.log(JSON.stringify(checkPrize(input), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
