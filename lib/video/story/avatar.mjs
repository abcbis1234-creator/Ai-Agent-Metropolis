// Avatar system for "In This City" Roblox-style shorts.
// Builds blocky R6-style avatars as spec data consumable by Three.js / Remotion.
// Each avatar persists in CHARACTER_REGISTRY so appearance is consistent across scenes.

export const VALID_BODY_COLORS = new Set([
  '#FF6B6B', '#4ECDC4', '#45B7D1', '#FFA07A', '#98D8C8', '#F7DC6F', '#BB8FCE', '#5DADE2',
]);

export const VALID_FACE_TEXTURES = new Set([
  'neutral', 'shocked', 'smug', 'crying', 'laughing', 'angry',
]);

export const DEFAULT_OUTFIT = 'default';
export const DEFAULT_VOICE = 'narrator';

export const CHARACTER_REGISTRY = new Map();

export function AvatarSpec({ character_id, body_color, face_texture, outfit_id = DEFAULT_OUTFIT, voice_id = DEFAULT_VOICE, animation_library = [] } = {}) {
  if (!character_id || typeof character_id !== 'string') throw new Error('character_id required');
  if (!VALID_BODY_COLORS.has(body_color)) throw new Error(`invalid body_color: ${body_color}`);
  if (!VALID_FACE_TEXTURES.has(face_texture)) throw new Error(`invalid face_texture: ${face_texture}`);

  const spec = {
    character_id,
    body_color,
    face_texture,
    outfit_id,
    voice_id,
    animation_library: Array.isArray(animation_library) ? animation_library : [],
    created_at: new Date().toISOString(),
    // Three.js geometry hints for the renderer
    geometry: {
      head: { size: 1, segments: 8 },
      torso: { width: 1, height: 1.5, depth: 0.8, segments: 8 },
      left_arm: { width: 0.4, height: 1.2, depth: 0.4 },
      right_arm: { width: 0.4, height: 1.2, depth: 0.4 },
      left_leg: { width: 0.4, height: 1.2, depth: 0.4 },
      right_leg: { width: 0.4, height: 1.2, depth: 0.4 },
    },
    // Rig joints for animation
    rig: {
      neck: { x: 0, y: 0.75, z: 0 },
      waist: { x: 0, y: 0, z: 0 },
      left_shoulder: { x: 0.5, y: 0.5, z: 0 },
      right_shoulder: { x: -0.5, y: 0.5, z: 0 },
      left_hip: { x: 0.2, y: -0.75, z: 0 },
      right_hip: { x: -0.2, y: -0.75, z: 0 },
    },
  };

  CHARACTER_REGISTRY.set(character_id, spec);
  return spec;
}

export function getAvatar(character_id) {
  const spec = CHARACTER_REGISTRY.get(character_id);
  if (!spec) throw new Error(`unknown character: ${character_id}`);
  return spec;
}

export function applyFaceExpression(character_id, expression) {
  if (!VALID_FACE_TEXTURES.has(expression)) throw new Error(`invalid expression: ${expression}`);
  const spec = getAvatar(character_id);
  spec.face_texture = expression;
  return spec;
}

export function createDefaultAvatars() {
  return [
    AvatarSpec({ character_id: 'alice', body_color: '#FF6B6B', face_texture: 'neutral' }),
    AvatarSpec({ character_id: 'bob', body_color: '#4ECDC4', face_texture: 'shocked' }),
    AvatarSpec({ character_id: 'charlie', body_color: '#F7DC6F', face_texture: 'neutral' }),
  ];
}

export function listCharacters() {
  return [...CHARACTER_REGISTRY.entries()].map(([id, spec]) => ({
    character_id: id,
    body_color: spec.body_color,
    face_texture: spec.face_texture,
    voice_id: spec.voice_id,
  }));
}
