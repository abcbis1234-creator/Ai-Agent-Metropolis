import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AvatarSpec,
  getAvatar,
  applyFaceExpression,
  createDefaultAvatars,
  listCharacters,
  CHARACTER_REGISTRY,
  VALID_BODY_COLORS,
  VALID_FACE_TEXTURES,
} from '../lib/video/story/avatar.mjs';

test('avatar: AvatarSpec creates valid spec and registers character', () => {
  const spec = AvatarSpec({ character_id: 'test-alice', body_color: '#FF6B6B', face_texture: 'neutral' });
  assert.equal(spec.character_id, 'test-alice');
  assert.equal(spec.body_color, '#FF6B6B');
  assert.equal(spec.face_texture, 'neutral');
  assert.equal(spec.outfit_id, 'default');
  assert.equal(spec.voice_id, 'narrator');
  assert.ok(spec.geometry);
  assert.ok(spec.rig);
  assert.ok(CHARACTER_REGISTRY.has('test-alice'));
});

test('avatar: AvatarSpec rejects invalid body_color', () => {
  assert.throws(() => AvatarSpec({ character_id: 'x', body_color: '#ZZZZZZ', face_texture: 'neutral' }), /invalid body_color/);
});

test('avatar: AvatarSpec rejects invalid face_texture', () => {
  assert.throws(() => AvatarSpec({ character_id: 'x', body_color: '#FF6B6B', face_texture: 'hallucinating' }), /invalid face_texture/);
});

test('avatar: AvatarSpec rejects missing character_id', () => {
  assert.throws(() => AvatarSpec({ body_color: '#FF6B6B', face_texture: 'neutral' }), /character_id required/);
});

test('avatar: getAvatar retrieves registered character', () => {
  AvatarSpec({ character_id: 'get-test', body_color: '#4ECDC4', face_texture: 'smug' });
  const spec = getAvatar('get-test');
  assert.equal(spec.character_id, 'get-test');
  assert.equal(spec.body_color, '#4ECDC4');
  assert.throws(() => getAvatar('nonexistent'), /unknown character/);
});

test('avatar: applyFaceExpression changes face texture', () => {
  AvatarSpec({ character_id: 'face-test', body_color: '#45B7D1', face_texture: 'neutral' });
  const updated = applyFaceExpression('face-test', 'shocked');
  assert.equal(updated.face_texture, 'shocked');
  assert.throws(() => applyFaceExpression('face-test', 'bad-face'), /invalid expression/);
  assert.throws(() => applyFaceExpression('nonexistent', 'neutral'), /unknown character/);
});

test('avatar: createDefaultAvatars creates three characters', () => {
  CHARACTER_REGISTRY.clear();
  const avatars = createDefaultAvatars();
  assert.equal(avatars.length, 3);
  assert.ok(avatars.some((a) => a.character_id === 'alice'));
  assert.ok(avatars.some((a) => a.character_id === 'bob'));
  assert.ok(avatars.some((a) => a.character_id === 'charlie'));
});

test('avatar: listCharacters returns registry entries', () => {
  CHARACTER_REGISTRY.clear();
  AvatarSpec({ character_id: 'list-a', body_color: '#F7DC6F', face_texture: 'laughing' });
  AvatarSpec({ character_id: 'list-b', body_color: '#BB8FCE', face_texture: 'angry' });
  const list = listCharacters();
  assert.equal(list.length, 2);
  assert.ok(list.some((c) => c.character_id === 'list-a'));
  assert.ok(list.some((c) => c.character_id === 'list-b'));
});

test('avatar: VALID_BODY_COLORS and VALID_FACE_TEXTURES are non-empty', () => {
  assert.ok(VALID_BODY_COLORS.size > 0);
  assert.ok(VALID_FACE_TEXTURES.size > 0);
  assert.ok(VALID_BODY_COLORS.has('#FF6B6B'));
  assert.ok(VALID_FACE_TEXTURES.has('neutral'));
  assert.ok(VALID_FACE_TEXTURES.has('shocked'));
});
