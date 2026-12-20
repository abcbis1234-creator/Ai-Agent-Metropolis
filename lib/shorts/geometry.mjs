// Axis-aligned boxes are the entire visual vocabulary of a Roblox scene:
// avatars, platforms, coins, clouds and islands are all boxes. A face is a
// convex quad with a world-space normal and a flat colour; the renderer does
// the lighting and fog.

import { rotateEuler } from './math3d.mjs';

const CORNERS = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];

// Outward normals; order of indices is irrelevant for culling because we cull
// by normal · view, not by winding.
const FACES = [
  { idx: [4, 5, 6, 7], n: { x: 0, y: 0, z: 1 } },
  { idx: [1, 0, 3, 2], n: { x: 0, y: 0, z: -1 } },
  { idx: [5, 1, 2, 6], n: { x: 1, y: 0, z: 0 } },
  { idx: [0, 4, 7, 3], n: { x: -1, y: 0, z: 0 } },
  { idx: [7, 6, 2, 3], n: { x: 0, y: 1, z: 0 } },
  { idx: [0, 1, 5, 4], n: { x: 0, y: -1, z: 0 } },
];

export function box({ center, size, color, rot = null, pivot = null, fog = 1, unlit = false }) {
  const hx = size.x / 2, hy = size.y / 2, hz = size.z / 2;
  const verts = CORNERS.map(([cx, cy, cz]) => {
    const x = cx * hx, y = cy * hy, z = cz * hz;
    if (pivot) {
      let local = { x: center.x + x, y: center.y + y, z: center.z + z };
      if (rot) local = rotateEuler(local, rot);
      return { x: pivot.x + local.x, y: pivot.y + local.y, z: pivot.z + local.z };
    }
    let local = { x: center.x + x, y: center.y + y, z: center.z + z };
    if (rot) local = rotateEuler(local, rot);
    return local;
  });

  const out = [];
  for (const f of FACES) {
    const normal = rot ? rotateEuler(f.n, rot) : { ...f.n };
    out.push({
      points: f.idx.map((i) => verts[i]),
      normal,
      color,
      fog,
      unlit,
    });
  }
  return out;
}

// Transform a face list (built in avatar-local space) into world space: yaw
// about Y, then translate. Used for the whole avatar so limbs pose locally.
export function placeFaces(faces, position, yaw = 0) {
  const rot = { y: yaw };
  return faces.map((f) => ({
    ...f,
    points: f.points.map((p) => {
      const r = rotateEuler(p, rot);
      return { x: r.x + position.x, y: r.y + position.y, z: r.z + position.z };
    }),
    normal: rotateEuler(f.normal, rot),
  }));
}
