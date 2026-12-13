// Timeline helpers — single source of truth for shot/caption timing.
// Captions use SECONDS. Shots use FRAMES (30fps default). Gaps between
// shots (frame before first start, or between end and next start) are
// explicit: shotAtFrame reports inGap instead of silently clamping.

export const FPS = 30;

export function shotStartFrame(shot, cumulative = 0) {
  return Number.isInteger(shot.start_frame) ? shot.start_frame : cumulative;
}

export function totalFrames(scenes = []) {
  let end = 0;
  let cumulative = 0;
  for (const s of scenes) {
    const start = shotStartFrame(s, cumulative);
    end = Math.max(end, start + (s.duration_frames ?? 0));
    cumulative = start + (s.duration_frames ?? 0);
  }
  return end;
}

// Find the shot active at a frame. Returns { shot, index, localFrame, inGap }.
// inGap=true when the frame falls before the first shot or in a gap between shots.
export function shotAtFrame(scenes = [], frame = 0) {
  let cumulative = 0;
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const start = shotStartFrame(s, cumulative);
    const end = start + (s.duration_frames ?? 0);
    if (frame >= start && frame < end) {
      return { shot: s, index: i, localFrame: frame - start, inGap: false };
    }
    cumulative = end;
  }
  return { shot: null, index: -1, localFrame: 0, inGap: true };
}

export function shotSeconds(shot, startFrame, fps = FPS) {
  return { start: startFrame / fps, end: (startFrame + (shot.duration_frames ?? 0)) / fps };
}

export function captionAtTime(captions = [], seconds = 0) {
  return captions.find((c) => seconds >= c.start_time && seconds < c.end_time) ?? null;
}

// Captions overlapping a shot's [start,end) in seconds. Shot start resolved cumulatively.
export function captionsInShot(captions = [], scenes = [], shotIndex = 0, fps = FPS) {
  let cumulative = 0;
  let target = null;
  let targetStart = 0;
  for (let i = 0; i < scenes.length; i++) {
    const start = shotStartFrame(scenes[i], cumulative);
    if (i === shotIndex) { target = scenes[i]; targetStart = start; break; }
    cumulative = start + (scenes[i].duration_frames ?? 0);
  }
  if (!target) return [];
  const { start, end } = shotSeconds(target, targetStart, fps);
  return captions.filter((c) => c.start_time < end && c.end_time > start);
}

// Camera transform for a move at progress t (0..1 within the shot).
// Returns CSS-friendly { scale, x, y, rotate } (x/y in percent of frame).
export function cameraTransform(move = 'static', t = 0) {
  const x = Math.min(1, Math.max(0, t));
  switch (move) {
    case 'dolly': return { scale: 1 + 0.25 * x, x: 0, y: 0, rotate: 0 };
    case 'crash_zoom': return { scale: 1 + 0.8 * x * x, x: 0, y: 0, rotate: 0 };
    case 'push_in': return { scale: 1 + 0.15 * x, x: 0, y: 0, rotate: 0 };
    case 'whip_pan': return { scale: 1.1, x: (x - 0.5) * -30, y: 0, rotate: 0 };
    case 'dutch_creep': return { scale: 1.05, x: 0, y: 0, rotate: -3 + 6 * x };
    default: return { scale: 1, x: 0, y: 0, rotate: 0 };
  }
}
