// lib/studio/story-engine.mjs
// Script -> shots.json with explicit frame timings derived from narration length.

export function buildShots({ script, wordsPerSecond = 3.4, fps = 30, beats }) {
  const beatsArr = beats || ["hook", "twist", "mechanismA", "mechanismB", "kicker"];
  const words = String(script || "").split(/\s+/).filter(Boolean);
  const totalSeconds = words.length / wordsPerSecond;
  const totalFrames = Math.round(totalSeconds * fps);
  const perBeat = Math.floor(totalFrames / beatsArr.length);
  let cursor = 0;
  return beatsArr.map((beat, i) => {
    const dur = i === beatsArr.length - 1 ? totalFrames - cursor : perBeat;
    const shot = { beat, startFrame: cursor, durationFrames: dur };
    cursor += dur;
    return shot;
  });
}

export function validateShots(shots) {
  if (!Array.isArray(shots) || shots.length === 0) return { ok: false, reason: "no shots" };
  let sum = 0;
  for (const s of shots) {
    if (typeof s.startFrame !== "number" || typeof s.durationFrames !== "number") return { ok: false, reason: "bad shot fields" };
    sum += s.durationFrames;
  }
  // start frames must be contiguous
  let cursor = 0;
  for (const s of shots) {
    if (s.startFrame !== cursor) return { ok: false, reason: "non-contiguous startFrame" };
    cursor += s.durationFrames;
  }
  return { ok: true, totalFrames: sum };
}
