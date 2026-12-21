// Key times are fractions of one shot. Retiming a take preserves all its blocking.
export function sample(track, progress) {
  const b = track.findIndex((key) => key[0] > progress);
  if (b < 0) return track.at(-1).slice(1);
  if (b === 0) return track[0].slice(1);
  const a = track[b - 1],
    z = track[b];
  const t = (progress - a[0]) / (z[0] - a[0]);
  const smooth = t * t * (3 - 2 * t);
  return a.slice(1).map((v, j) => v + (z[j + 1] - v) * smooth);
}

// Two well-separated poses per shot for contact sheets. Preserve the true
// episode frame so captions, the camera and every actor share the same clock.
export function reviewFrames(scenes) {
  let end = 0;
  return scenes.flatMap((s) => {
    const start = s.start_frame ?? end;
    end = start + s.duration_frames;
    return [0.22, 0.78].map((p) => start + Math.floor(p * s.duration_frames));
  });
}
