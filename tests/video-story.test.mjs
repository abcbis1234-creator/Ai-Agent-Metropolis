import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EPISODE_SCHEMA } from '../lib/video/story/schema.mjs';

test('EPISODE_SCHEMA.validate accepts a valid episode', () => {
  const episode = {
    title: 'Test Episode',
    audio_script: 'Hello world. This is a test.',
    characters: [
      { id: 'char_1', color: '#4f8cff', face_texture: 'neutral' },
    ],
    scenes: [
      { text: 'Hello world', camera_move: 'static', character_expression: 'neutral', duration_frames: 90 },
    ],
    captions: [
      { word: 'Hello', start_time: 0, end_time: 30 },
      { word: 'world', start_time: 30, end_time: 60 },
    ],
  };
  const result = EPISODE_SCHEMA.validate(episode);
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
});

test('EPISODE_SCHEMA.validate rejects missing title', () => {
  const episode = {
    audio_script: 'Hello world.',
    characters: [],
    scenes: [],
    captions: [],
  };
  const result = EPISODE_SCHEMA.validate(episode);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path.includes('title')));
});

test('EPISODE_SCHEMA.validate rejects invalid camera_move', () => {
  const episode = {
    title: 'Test',
    audio_script: 'Hello.',
    characters: [{ id: 'c1', color: '#4f8cff', face_texture: 'neutral' }],
    scenes: [
      { text: 'Hello', camera_move: 'invalid_move', character_expression: 'neutral', duration_frames: 90 },
    ],
    captions: [{ word: 'Hello', start_time: 0, end_time: 30 }],
  };
  const result = EPISODE_SCHEMA.validate(episode);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.message.includes('camera_move')));
});

test('EPISODE_SCHEMA.validate rejects end_time before start_time', () => {
  const episode = {
    title: 'Test',
    audio_script: 'Hello.',
    characters: [{ id: 'c1', color: '#4f8cff', face_texture: 'neutral' }],
    scenes: [{ text: 'Hello', camera_move: 'static', character_expression: 'neutral', duration_frames: 90 }],
    captions: [{ word: 'Hello', start_time: 60, end_time: 30 }],
  };
  const result = EPISODE_SCHEMA.validate(episode);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.message.includes('end_time')));
});

test('EPISODE_SCHEMA.normalize applies defaults', () => {
  const raw = { title: 'Only title' };
  const normalized = EPISODE_SCHEMA.normalize(raw);
  assert.equal(normalized.title, 'Only title');
  assert.equal(normalized.audio_script, '');
  assert.equal(normalized.version, '1.0.0');
  assert.equal(normalized.characters.length, 0);
  assert.equal(normalized.scenes.length, 0);
  assert.equal(normalized.captions.length, 0);
});

test('EPISODE_SCHEMA.isRenderReady returns false for empty episode', () => {
  assert.equal(EPISODE_SCHEMA.isRenderReady({}), false);
  assert.equal(EPISODE_SCHEMA.isRenderReady({ scenes: [], captions: [], characters: [] }), false);
});

test('EPISODE_SCHEMA.isRenderReady returns true for complete episode', () => {
  const episode = {
    title: 'Test',
    audio_script: 'Hello.',
    characters: [{ id: 'c1', color: '#4f8cff', face_texture: 'neutral' }],
    scenes: [{ text: 'Hello', camera_move: 'static', character_expression: 'neutral', duration_frames: 90 }],
    captions: [{ word: 'Hello', start_time: 0, end_time: 30 }],
  };
  assert.equal(EPISODE_SCHEMA.isRenderReady(episode), true);
});

test('VALID_CAMERA_MOVES includes expected moves', () => {
  assert.ok(EPISODE_SCHEMA.VALID_CAMERA_MOVES.includes('static'));
  assert.ok(EPISODE_SCHEMA.VALID_CAMERA_MOVES.includes('dolly'));
  assert.ok(EPISODE_SCHEMA.VALID_CAMERA_MOVES.includes('crash_zoom'));
});

test('VALID_EXPRESSIONS includes expected expressions', () => {
  assert.ok(EPISODE_SCHEMA.VALID_EXPRESSIONS.includes('neutral'));
  assert.ok(EPISODE_SCHEMA.VALID_EXPRESSIONS.includes('shocked'));
  assert.ok(EPISODE_SCHEMA.VALID_EXPRESSIONS.includes('smug'));
});
