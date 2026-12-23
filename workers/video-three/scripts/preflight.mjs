#!/usr/bin/env node
/** Offline validation for a Remotion/Three.js episode before expensive rendering. */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const isRecord = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const finite = (n) => typeof n === 'number' && Number.isFinite(n);

export function inspectEpisode(value, { minSeconds = 90, maxSeconds = 120, fps = 30 } = {}) {
  const errors = [];
  const warnings = [];
  const episode = isRecord(value?.episode) ? value.episode : value;
  if (!isRecord(episode)) {
    return { ok: false, frames: 0, seconds: 0, errors: ['episode must be an object'], warnings };
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) {
    return { ok: false, frames: 0, seconds: 0, errors: ['fps must be an integer from 1 to 120'], warnings };
  }
  const scenes = episode.scenes;
  if (!Array.isArray(scenes) || !scenes.length) {
    errors.push('episode.scenes must contain at least one shot');
  }
  const characters = episode.characters ?? [];
  if (!Array.isArray(characters)) errors.push('episode.characters must be an array');
  const ids = new Set();
  if (Array.isArray(characters)) {
    characters.forEach((c, i) => {
      if (!isRecord(c) || typeof c.id !== 'string' || !c.id.trim()) {
        errors.push('characters[' + i + '] requires a nonempty id');
      } else if (ids.has(c.id)) {
        errors.push('duplicate character id: ' + c.id);
      } else ids.add(c.id);
    });
  }

  let cursor = 0;
  if (Array.isArray(scenes)) scenes.forEach((scene, i) => {
    if (!isRecord(scene)) {
      errors.push('scenes[' + i + '] must be an object');
      return;
    }
    const start = scene.start_frame;
    const duration = scene.duration_frames;
    if (!Number.isSafeInteger(start) || start < 0) {
      errors.push('scenes[' + i + '].start_frame must be a nonnegative integer');
    } else if (start !== cursor) {
      errors.push('scenes[' + i + '] ' + (start > cursor ? 'gap' : 'overlap') + ': expected start_frame ' + cursor + ', got ' + start);
    }
    if (!Number.isSafeInteger(duration) || duration <= 0) {
      errors.push('scenes[' + i + '].duration_frames must be a positive integer');
    }
    if (typeof scene.character_id === 'string' && scene.character_id && !ids.has(scene.character_id)) {
      errors.push('scenes[' + i + '] references unknown character ' + scene.character_id);
    }
    if (Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(duration) && duration > 0) {
      if (!Number.isSafeInteger(start + duration)) errors.push('scenes[' + i + '] frame end exceeds safe integer range');
      else cursor = start + duration;
    }
  });

  const seconds = cursor / fps;
  if (cursor && (seconds < minSeconds || seconds > maxSeconds)) {
    warnings.push('duration ' + seconds.toFixed(2) + 's is outside target ' + minSeconds + '–' + maxSeconds + 's');
  }

  if (episode.captions !== undefined) {
    if (!Array.isArray(episode.captions)) errors.push('episode.captions must be an array');
    else episode.captions.forEach((caption, i) => {
      if (!isRecord(caption)) {
        errors.push('captions[' + i + '] must be an object'); return;
      }
      if (typeof caption.word !== 'string' || !caption.word.trim()) {
        errors.push('captions[' + i + '].word must be nonempty');
      }
      const a = caption.start_time, b = caption.end_time;
      if (!finite(a) || !finite(b) || a < 0 || b <= a || b > seconds + 1 / fps) {
        errors.push('captions[' + i + '] has invalid timing or falls outside the video');
      }
    });
  }
  return { ok: errors.length === 0, frames: cursor, seconds, errors, warnings };
}

export async function inspectFile(path) {
  const data = JSON.parse(await readFile(path, 'utf8'));
  return inspectEpisode(data);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2] ?? 'episode.props.json';
  try {
    const result = await inspectFile(path);
    for (const w of result.warnings) console.warn('warning: ' + w);
    for (const e of result.errors) console.error('error: ' + e);
    if (!result.ok) process.exitCode = 1;
    else console.log('episode preflight passed: ' + result.frames + ' frames, ' + result.seconds.toFixed(2) + 's');
  } catch (e) {
    console.error('episode preflight failed: ' + e.message);
    process.exitCode = 1;
  }
}
