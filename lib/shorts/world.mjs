// Seeded obby course + backdrop. Everything here is deterministic from
// `seed`: same seed -> same platforms -> same frames. That is what makes
// renders reproducible and lets us hash frames in tests.

import { rng, clamp } from './math3d.mjs';

export const LAVA_Y = -6.5;

export const DEFAULT_PALETTE = {
  skyTop: '#2F7BFF',
  skyBottom: '#CFEAFF',
  fog: '#CFEAFF',
  lava: '#FF4A1C',
  lavaDeep: '#B3140B',
  sun: '#FFF3B0',
  cloud: '#FFFFFF',
  islandTop: '#7BC96F',
  islandSide: '#8B5A2B',
  platforms: ['#F2C94C', '#2ECC71', '#EB5757', '#56CCF2', '#BB6BD9', '#F2994A'],
  coin: '#FFD23F',
  flagPole: '#E8E8E8',
  flag: '#EB5757',
  black: '#08080C',
  // World details
  stud: '#FFFFFF',
  spawnPad: '#D9DEE8',
  spawnRing: '#5C6B7A',
  checkpoint: '#59D8FF',
  // End card
  endTop: '#160A3A',
  endBottom: '#3D166E',
  endShade: '#06030E',
  endGlow: '#FF7AD9',
  avatar: { skin: '#F5CD30', shirt: '#0B63CE', pants: '#1F9D4C', face: '#141414' },
};

export function buildCourse({ seed = 1, platformCount = 6, palette = DEFAULT_PALETTE, trollIndex = null } = {}) {
  const rand = rng(seed);
  const platforms = [];
  platforms.push({
    id: 0, x: 0, y: 0, z: 0, w: 7.2, h: 1.2, d: 7.2,
    color: palette.platforms[0], start: true,
  });
  for (let i = 1; i <= platformCount; i++) {
    const prev = platforms[platforms.length - 1];
    const gap = 2.5 + rand() * 1.3;
    const d = 3.4 + rand() * 1.4;
    const w = 3.4 + rand() * 1.4;
    const z = prev.z - prev.d / 2 - gap - d / 2;
    const x = clamp(prev.x + (rand() * 2 - 1) * 2.4, -3.2, 3.2);
    const y = prev.y + (rand() < 0.62 ? 0.8 + rand() * 0.5 : 0);
    platforms.push({
      id: i, x, y, z, w, h: 1.0, d,
      color: palette.platforms[i % palette.platforms.length],
      checkpoint: i % 2 === 0,
    });
  }

  const coins = [];
  for (let i = 2; i < platforms.length; i += 2) {
    const p = platforms[i];
    for (const dx of [-0.9, 0, 0.9]) {
      coins.push({
        id: coins.length,
        x: p.x + dx,
        y: p.y + 2.3 + (dx === 0 ? 0.35 : 0),
        z: p.z,
        phase: coins.length * 0.7,
      });
    }
  }

  const last = platforms[platforms.length - 1];
  const flag = { x: last.x + 1.4, y: last.y, z: last.z - 0.6, height: 2.8 };

  return {
    seed,
    platforms,
    coins,
    flag,
    lavaY: LAVA_Y,
    trollId: trollIndex == null ? null : clamp(Math.round(trollIndex), 1, platformCount),
    end: { x: last.x, y: last.y, z: last.z },
  };
}

export function buildBackdrop({ seed = 1 } = {}) {
  const rand = rng((seed ^ 0x9e3779b9) >>> 0);

  const clouds = [];
  for (let i = 0; i < 7; i++) {
    const s = 2.4 + rand() * 2.2;
    clouds.push({
      x: (rand() * 2 - 1) * 46,
      y: 13 + rand() * 11,
      z: -42 - rand() * 85,
      w: s * 2.8, h: s * 0.65, d: s * 1.2,
      drift: 0.12 + rand() * 0.15,
    });
  }

  const islands = [];
  for (let i = 0; i < 5; i++) {
    islands.push({
      x: (rand() * 2 - 1) * 26,
      y: -2 + rand() * 7,
      z: -55 - rand() * 60,
      w: 6 + rand() * 8, h: 2 + rand() * 2, d: 6 + rand() * 8,
    });
  }

  // Lava is a grid of flat tiles rather than one huge quad: each tile is
  // clipped independently against the near plane, and per-tile colour gives
  // the shimmering lava look for free.
  const lavaTiles = [];
  const size = 16;
  for (let iz = 0; iz < 10; iz++) {
    for (let ix = 0; ix < 7; ix++) {
      lavaTiles.push({
        x: (ix - 3) * size + size / 2,
        z: 12 - iz * size - size / 2,
        size,
        phase: ix * 1.7 + iz * 0.9,
      });
    }
  }
  return { clouds, islands, lavaTiles };
}
