// R6-style blocky avatar: head, torso, two arms, two legs, flat colours, a
// couple of face quads. This is the recognisable "Roblox look" without using
// any Roblox assets — it is a generic blocky rig built from boxes.
//
// Local space: avatar faces +Z, feet at y=0, height ~5.1 units.

import { box, placeFaces } from './geometry.mjs';
import { rgb } from './raster.mjs';

export const AVATAR_HEIGHT = 5.1;

export const DEFAULT_AVATAR_COLORS = {
  skin: '#F5CD30',
  shirt: '#0B63CE',
  pants: '#1F9D4C',
  face: '#141414',
};

export function avatarPose({ mode = 'idle', phase = 0, t = 0 } = {}) {
  let armL = 0, armR = 0, legL = 0, legR = 0, bob = 0;
  if (mode === 'run') {
    const s = Math.sin(phase);
    legL = s * 0.7;
    legR = -s * 0.7;
    armL = -s * 0.6;
    armR = s * 0.6;
    bob = Math.abs(Math.sin(phase)) * 0.12;
  } else if (mode === 'jump') {
    legL = -0.6;
    legR = 0.4;
    armL = -2.35;
    armR = -2.45;
  } else if (mode === 'fall') {
    legL = 0.3;
    legR = -0.35;
    armL = -2.7;
    armR = -2.6;
  } else {
    armL = 0.08 * Math.sin(t * 2);
    armR = -armL;
  }
  return { armL, armR, legL, legR, bob };
}

/**
 * Build the avatar's local-space faces.
 * @param {{mode?:string, phase?:number, t?:number, colors?:object}} opts
 */
export function avatarLocalFaces({ mode = 'idle', phase = 0, t = 0, colors = {} } = {}) {
  const c = { ...DEFAULT_AVATAR_COLORS, ...colors };
  const skin = rgb(c.skin), shirt = rgb(c.shirt), pants = rgb(c.pants), face = rgb(c.face);
  const pose = avatarPose({ mode, phase, t });
  const faces = [];

  // Torso
  faces.push(...box({ center: { x: 0, y: 2.95, z: 0 }, size: { x: 1.9, y: 1.7, z: 0.95 }, color: shirt }));
  // Head
  faces.push(...box({ center: { x: 0, y: 4.45, z: 0 }, size: { x: 1.3, y: 1.3, z: 1.3 }, color: skin }));
  // Face: two eyes + a stepped blocky smile. Thin boxes pushed in front of
  // the head (local +Z is the face) so painter's depth sorting always draws
  // them after the head's front face, never z-fighting behind it.
  for (const sx of [-1, 1]) {
    faces.push(...box({
      center: { x: sx * 0.27, y: 4.55, z: 0.68 },
      size: { x: 0.18, y: 0.22, z: 0.05 },
      color: face,
      fog: 0,
    }));
  }
  faces.push(...box({ center: { x: 0, y: 4.27, z: 0.68 }, size: { x: 0.26, y: 0.07, z: 0.05 }, color: face, fog: 0 }));
  for (const sx of [-1, 1]) {
    faces.push(...box({ center: { x: sx * 0.19, y: 4.32, z: 0.68 }, size: { x: 0.12, y: 0.07, z: 0.05 }, color: face, fog: 0 }));
  }

  // Arms (pivot at shoulder)
  for (const [sx, angle] of [[1, pose.armL], [-1, pose.armR]]) {
    faces.push(...box({
      pivot: { x: sx * 1.2, y: 3.7, z: 0 },
      center: { x: 0, y: -0.85, z: 0 },
      size: { x: 0.6, y: 1.7, z: 0.6 },
      rot: { x: angle },
      color: skin,
    }));
  }
  // Legs (pivot at hip)
  for (const [sx, angle] of [[1, pose.legL], [-1, pose.legR]]) {
    faces.push(...box({
      pivot: { x: sx * 0.5, y: 2.1, z: 0 },
      center: { x: 0, y: -1.05, z: 0 },
      size: { x: 0.85, y: 2.1, z: 0.85 },
      rot: { x: angle },
      color: pants,
    }));
  }
  return faces;
}

/** Avatar faces in world space. */
export function avatarFaces({ position, yaw = 0, mode = 'idle', phase = 0, t = 0, colors = {} } = {}) {
  const pose = avatarPose({ mode, phase, t });
  const local = avatarLocalFaces({ mode, phase, t, colors });
  return placeFaces(local, { x: position.x, y: position.y + pose.bob, z: position.z }, yaw);
}
