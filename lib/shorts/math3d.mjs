// Minimal 3D math for the shorts renderer. No dependencies, no allocations in
// the hot path beyond the small objects we return (a frame is ~330 faces, so
// readability wins over micro-optimisation here).

export const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const length = (a) => Math.sqrt(dot(a, a));
export const normalize = (a) => {
  const l = length(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeInCubic = (t) => Math.pow(clamp(t, 0, 1), 3);

// Rotate a vector by Euler angles (radians), applied Z then X then Y.
// The order matches how we pose limbs: pitch about the shoulder/hip (X),
// then the whole body yaw (Y).
export function rotateEuler(v, rot = {}) {
  const { x = 0, y = 0, z = 0 } = rot;
  let { x: px, y: py, z: pz } = v;

  if (z) {
    const c = Math.cos(z), s = Math.sin(z);
    const nx = px * c - py * s;
    const ny = px * s + py * c;
    px = nx; py = ny;
  }
  if (x) {
    const c = Math.cos(x), s = Math.sin(x);
    const ny = py * c - pz * s;
    const nz = py * s + pz * c;
    py = ny; pz = nz;
  }
  if (y) {
    const c = Math.cos(y), s = Math.sin(y);
    const nx = px * c + pz * s;
    const nz = -px * s + pz * c;
    px = nx; pz = nz;
  }
  return { x: px, y: py, z: pz };
}

// Pinhole camera. `project` returns screen coordinates plus camera-space depth
// (used for painter's-algorithm sorting and distance fog). Points behind the
// near plane return null and the caller drops the whole face.
export function createCamera({
  position,
  target,
  up = { x: 0, y: 1, z: 0 },
  fov = 55,
  width,
  height,
}) {
  const forward = normalize(sub(target, position));
  const right = normalize(cross(forward, up));
  const trueUp = cross(right, forward);
  const focal = (height / 2) / Math.tan((fov * Math.PI) / 360);

  return {
    position,
    target,
    forward,
    right,
    up: trueUp,
    fov,
    width,
    height,
    focal,
    project(p) {
      const dx = p.x - position.x;
      const dy = p.y - position.y;
      const dz = p.z - position.z;
      const z = dx * forward.x + dy * forward.y + dz * forward.z;
      if (z < 0.15) return null;
      const x = dx * right.x + dy * right.y + dz * right.z;
      const y = dx * trueUp.x + dy * trueUp.y + dz * trueUp.z;
      return {
        x: width / 2 + (x / z) * focal,
        y: height / 2 - (y / z) * focal,
        z,
      };
    },
  };
}

// Deterministic PRNG (mulberry32). Every generated course must be reproducible
// from its seed: tests hash frames, and a re-render must produce the same cut.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
