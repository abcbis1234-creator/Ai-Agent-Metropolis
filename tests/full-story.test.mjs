import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FULL_SHOTS, PILOT_TOTAL_FRAMES, PILOT_FPS, fullValidate, fullTotalFrames, fullEpisode } from '../lib/studio/full-story-plan.mjs';

test('full-story: 23 shots, 2880 frames, contiguous', () => {
  const r = fullValidate();
  assert.equal(r.ok, true);
  assert.equal(r.totalFrames, PILOT_TOTAL_FRAMES);
  assert.equal(FULL_SHOTS.length, 23);
});

test('full-story: 96 seconds at 30fps', () => {
  assert.equal(PILOT_TOTAL_FRAMES / PILOT_FPS, 96);
  assert.equal(fullTotalFrames(), 2880);
});

test('full-story: frame ranges match research §10 beats', () => {
  // Beat boundaries from research
  const beats = [
    { id: 'S01', start: 0, end: 30 },
    { id: 'S08', start: 330, end: 360 }, // end of beat 2
    { id: 'S09', start: 360, end: 450 }, // start of beat 3
    { id: 'S13', start: 720, end: 750 }, // end of beat 3
    { id: 'S14', start: 750, end: 840 }, // start of beat 4
    { id: 'S19', start: 1200, end: 1230 }, // end of beat 4
    { id: 'S20', start: 1230, end: 1440 }, // start of beat 5
    { id: 'S23', start: 2160, end: 2880 }, // final shot
  ];
  const byId = new Map(FULL_SHOTS.map((s) => [s.id, s]));
  for (const { id, start, end } of beats) {
    const s = byId.get(id);
    assert.ok(s, id);
    assert.equal(s.start_frame, start, `${id} start`);
    assert.equal(s.end_exclusive, end, `${id} end`);
  }
});

test('full-story: multi-character shots S20, S22, S23 have cast of 2; S21 bot-only', () => {
  const multi = FULL_SHOTS.filter((s) => Array.isArray(s.cast) && s.cast.length === 2);
  const multiIds = multi.map((s) => s.id);
  assert.ok(multiIds.includes('S20'));
  assert.ok(multiIds.includes('S22'));
  assert.ok(multiIds.includes('S23'));
  const s21 = FULL_SHOTS.find((s) => s.id === 'S21');
  assert.deepEqual(s21.cast, ['bot-v1']);
});

test('full-story: all shots have required fields', () => {
  for (const s of FULL_SHOTS) {
    assert.ok(s.id);
    assert.ok(Number.isInteger(s.start_frame));
    assert.ok(Number.isInteger(s.end_exclusive));
    assert.ok(Array.isArray(s.cast) && s.cast.length > 0);
    assert.ok(s.camera_move);
    assert.ok(s.character_expression);
    assert.ok(s.take);
    assert.ok(s.sound);
    assert.ok(s.staging);
  }
});

test('full-story: episode schema v2 valid', () => {
  const ep = fullEpisode();
  assert.equal(ep.schema, 'episode-v2');
  assert.equal(ep.fps, 30);
  assert.equal(ep.totalFrames, 2880);
  assert.deepEqual(ep.canvas, [1080, 1920]);
  assert.equal(ep.scenes.length, 23);
  assert.equal(ep.characters.length, 2);
  assert.equal(ep.review.release, 'blocked');
  // Multi-char shots carry cast array
  const s20 = ep.scenes.find((sc) => sc.id === 'S20');
  assert.ok(Array.isArray(s20.cast) && s20.cast.length === 2);
});
