// Runner path: derived from the generated course, not hand-animated. The
// avatar walks to each platform edge, jumps the gap on a parabola, lands, and
// repeats. When the path stops early (the troll platform) the runner stands
// at that platform's centre.
//
// One `samplePath(path, t)` call is enough to pose the avatar for any frame,
// which keeps rendering stateless and parallel-friendly.

import { clamp, lerp } from './math3d.mjs';

const STRIDE = 3.2; // world units per full run cycle

export function buildRunnerPath(course, { speed = 6.2, stopAtId = null } = {}) {
  const platforms = course.platforms;
  const targetId = stopAtId ?? platforms[platforms.length - 1].id;
  const segments = [];
  let t = 0;
  let dist = 0;

  const addWalk = (from, to, platformId) => {
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    const dur = Math.max(0.1, d / speed);
    segments.push({ type: 'walk', t0: t, t1: t + dur, from, to, d0: dist, dist: d, platformId });
    t += dur;
    dist += d;
  };
  const addJump = (from, to, platformId) => {
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    const dur = clamp(0.36 + d * 0.035, 0.4, 0.62);
    const apex = 1.15 + Math.max(0, to.y - from.y) * 0.4;
    segments.push({ type: 'jump', t0: t, t1: t + dur, from, to, apex, d0: dist, dist: d * 1.25, platformId });
    t += dur;
    dist += d * 1.25;
  };

  const start = platforms[0];
  let cur = { x: start.x, y: start.y, z: start.z + start.d / 2 - 0.9 };
  addWalk(cur, { x: start.x, y: start.y, z: start.z - start.d / 2 + 0.4 }, 0);
  cur = segments[segments.length - 1].to;

  for (const p of platforms) {
    if (p.id === 0) continue;
    const land = { x: p.x, y: p.y, z: p.z + p.d / 2 - 0.7 };
    addJump(cur, land, p.id);
    cur = land;
    if (p.id === targetId) {
      addWalk(cur, { x: p.x, y: p.y, z: p.z }, p.id);
      cur = segments[segments.length - 1].to;
      break;
    }
    addWalk(cur, { x: p.x, y: p.y, z: p.z - p.d / 2 + 0.4 }, p.id);
    cur = segments[segments.length - 1].to;
  }

  return { segments, tEnd: t, targetId, end: cur };
}

function segmentYaw(seg) {
  return Math.atan2(seg.to.x - seg.from.x, seg.to.z - seg.from.z);
}

export function samplePath(path, time) {
  const segs = path.segments;
  if (!segs.length) return { x: 0, y: 0, z: 0, yaw: Math.PI, mode: 'idle', phase: 0, platformId: 0, done: true };

  if (time >= path.tEnd) {
    const last = segs[segs.length - 1];
    return {
      x: last.to.x,
      y: last.to.y,
      z: last.to.z,
      yaw: segmentYaw(last),
      mode: 'idle',
      phase: 0,
      platformId: last.platformId,
      done: true,
    };
  }

  let seg = segs[0];
  for (const s of segs) {
    if (time <= s.t1) { seg = s; break; }
  }
  const tt = Math.max(0, time - seg.t0);
  const u = clamp(tt / Math.max(1e-6, seg.t1 - seg.t0), 0, 1);
  const x = lerp(seg.from.x, seg.to.x, u);
  const z = lerp(seg.from.z, seg.to.z, u);
  let y = lerp(seg.from.y, seg.to.y, u);
  if (seg.type === 'jump') y += seg.apex * 4 * u * (1 - u);
  const phase = ((seg.d0 + seg.dist * u) / STRIDE) * Math.PI * 2;
  return {
    x, y, z,
    yaw: segmentYaw(seg),
    mode: seg.type === 'jump' ? 'jump' : 'run',
    phase,
    platformId: seg.platformId,
    done: false,
  };
}
