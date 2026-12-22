// lib/video/story/episode-schema-v2.mjs
// Episode v2 schema with the frame convention from the 3D shorts research:
// frames 0..N-1 for an N-frame shot; start/endExclusive boundaries.

export function validateEpisodeV2(data) {
  const errors = [];
  if (!data || typeof data !== "object") return { valid: false, errors: ["episode must be an object"] };
  if (data.schema !== "episode-v2") errors.push("schema must be 'episode-v2'");
  if (!Number.isInteger(data.fps) || data.fps <= 0) errors.push("fps must be a positive integer");
  if (!Number.isInteger(data.audioHz) || data.audioHz <= 0) errors.push("audioHz must be a positive integer");
  if (!Array.isArray(data.canvas) || data.canvas.length !== 2) errors.push("canvas must be [width,height]");
  if (!Number.isInteger(data.totalFrames) || data.totalFrames <= 0) errors.push("totalFrames must be a positive integer");

  const shot = data.shot;
  if (!shot || typeof shot !== "object") errors.push("shot required");
  else {
    if (!Number.isInteger(shot.start) || shot.start < 0) errors.push("shot.start must be non-negative integer");
    if (!Number.isInteger(shot.endExclusive) || shot.endExclusive <= shot.start) errors.push("shot.endExclusive must be > start");
    if (shot.endExclusive > data.totalFrames) errors.push("shot.endExclusive exceeds totalFrames");
  }
  return { valid: errors.length === 0, errors };
}

export function shotFrameRange(shot) {
  // inclusive frames for rendering
  const frames = [];
  for (let f = shot.start; f < shot.endExclusive; f++) frames.push(f);
  return frames;
}

export function frameToSample(frame, fps, audioHz) {
  return Math.round((frame / fps) * audioHz);
}
