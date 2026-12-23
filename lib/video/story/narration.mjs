// Inputs are absolute word times on the final narration track, in seconds.
// No inference or external service. Each scene's text selects its spoken words.
import { FPS, shotAtFrame } from './timeline.mjs';
import { validateEpisode } from './schema.mjs';

const canonical = word => word.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');

// Keep each prop on the same beat within its shot. Reject ambiguous source
// tracks and key collisions rather than silently dropping an animation cue.
function timeLights(episode, scenes) {
  const validation = validateEpisode(episode);
  if (!validation.valid) throw new Error(validation.errors.map(e => e.message).join('; '));
  return episode.lights.map(light => ({
    ...light,
    keys: light.keys.map(key => {
      const hit = shotAtFrame(episode.scenes, key.frame);
      if (hit.inGap) throw new Error('Light key outside the source shots');
      const target = scenes[hit.index];
      const phase = hit.localFrame / Math.max(1, hit.shot.duration_frames - 1);
      return {...key, frame: target.start_frame + Math.round(phase * (target.duration_frames - 1))};
    }),
  }));
}

export function timeEpisode(episode, words, durationSeconds) {
  const frames = Math.ceil(durationSeconds * FPS);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || !Number.isSafeInteger(frames)) {
    throw new Error('Provide a positive narration duration in seconds');
  }
  if (!Array.isArray(words) || !words.length || !Array.isArray(episode?.scenes) || !episode.scenes.length) {
    throw new Error('Provide scenes and word timings');
  }
  let previousEnd = 0;
  const captions = words.map((w, index) => {
    const start = w?.start_time ?? w?.start ?? w?.start_ts;
    const end = w?.end_time ?? w?.end ?? w?.end_ts;
    const word = w?.word ?? w?.text;
    if (typeof word !== 'string' || !canonical(word) || !Number.isFinite(start) || !Number.isFinite(end)
        || start < previousEnd || end <= start || end > durationSeconds) {
      throw new Error(`Invalid or overlapping word timing at index ${index}`);
    }
    previousEnd = end;
    return {word: word.trim(), start_time: start, end_time: end};
  });

  // Quantize absolute cut points once. Keep the full precision of the captions.
  let cursor = 0;
  const scenes = episode.scenes.map((scene, i) => {
    const tokens = scene.text.trim().split(/\s+/).map(canonical).filter(Boolean);
    const first = captions[cursor];
    if (!tokens.length || !first) throw new Error(`Missing words for shot ${i+1}`);
    for (const token of tokens) {
      if (!captions[cursor] || canonical(captions[cursor].word) !== token) {
        throw new Error(`Narration mismatch at shot ${i+1}, word ${cursor+1}`);
      }
      cursor++;
    }
    return {...scene, start_frame: i === 0 ? 0 : Math.round(first.start_time * FPS)};
  });
  if (cursor !== captions.length) throw new Error('Extra narration words after final shot');
  for (const [i, scene] of scenes.entries()) {
    scene.duration_frames = (scenes[i+1]?.start_frame ?? frames) - scene.start_frame;
    if (scene.duration_frames < 1) throw new Error(`Shot ${i+1} is shorter than one frame`);
  }
  const timed = {...episode, scenes, captions};
  if (episode.lights !== undefined) timed.lights = timeLights(episode, scenes);
  const validation = validateEpisode(timed);
  if (!validation.valid) throw new Error(validation.errors.map(e => e.message).join('; '));
  return {episode: timed, frames, previewFrames: scenes.map(s => s.start_frame + Math.floor(s.duration_frames / 2))};
}
