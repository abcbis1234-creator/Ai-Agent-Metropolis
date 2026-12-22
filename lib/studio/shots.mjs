// Shot-range worker + cache.
// Validates shot ranges (0..N-1 inclusive, endExclusive boundary) and caches
// rendered shot output by content hash (rig, scene, camera, light, timeline
// segment, renderer version, frame range).

import { createHash } from 'node:crypto';

export function validateShotRange(shot, totalFrames) {
  const errors = [];
  if (!Number.isInteger(shot.start) || shot.start < 0) errors.push(`shot.start must be a non-negative integer, got ${shot.start}`);
  if (!Number.isInteger(shot.endExclusive) || shot.endExclusive <= shot.start) errors.push(`shot.endExclusive must be > start, got ${shot.endExclusive}`);
  if (shot.endExclusive > totalFrames) errors.push(`shot.endExclusive (${shot.endExclusive}) exceeds totalFrames (${totalFrames})`);
  if (shot.start >= totalFrames) errors.push(`shot.start (${shot.start}) exceeds totalFrames (${totalFrames})`);
  return { ok: errors.length === 0, errors, frameCount: shot.endExclusive - shot.start };
}

export function shotFrameRange(shot) {
  const frames = [];
  for (let f = shot.start; f < shot.endExclusive; f++) frames.push(f);
  return frames;
}

export function frameToSample(frame, fps, audioHz) {
  return Math.round((frame / fps) * audioHz);
}

export function shotHash({ rigId, sceneId, cameraId, lightSettings, timelineSegment, rendererVersion, frameRange }) {
  const payload = JSON.stringify({
    rig: rigId, scene: sceneId, camera: cameraId, light: lightSettings,
    segment: timelineSegment, renderer: rendererVersion, frames: frameRange,
  });
  return createHash('sha256').update(payload).digest('hex');
}

export class ShotCache {
  constructor() {
    this.cache = new Map();
  }

  get(hash) {
    return this.cache.get(hash);
  }

  set(hash, entry) {
    this.cache.set(hash, { ...entry, cachedAt: Date.now() });
    return entry;
  }

  has(hash) {
    return this.cache.has(hash);
  }

  size() {
    return this.cache.size;
  }

  clear() {
    this.cache.clear();
  }
}

export const shotCache = new ShotCache();
