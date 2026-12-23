import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PILOT_SHOTS, PILOT_TOTAL_FRAMES, PILOT_FPS, pilotValidate, pilotTotalFrames, pilotEpisode } from '../lib/studio/pilot-plan.mjs';

test('pilot: 6 shots, 450 frames, contiguous', () => {
  const r = pilotValidate();
  assert.equal(r.ok, true);
  assert.equal(r.totalFrames, PILOT_TOTAL_FRAMES);
  assert.equal(PILOT_SHOTS.length, 6);
});

test('pilot: frame ranges match research §11', () => {
  const expected = [
    { id: 'S01', start: 0, end: 36 },
    { id: 'S02', start: 36, end: 90 },
    { id: 'S03', start: 90, end: 156 },
    { id: 'S04', start: 156, end: 246 },
    { id: 'S05', start: 246, end: 360 },
    { id: 'S06', start: 360, end: 450 },
  ];
  for (let i = 0; i < expected.length; i++) {
    assert.equal(PILOT_SHOTS[i].id, expected[i].id);
    assert.equal(PILOT_SHOTS[i].start_frame, expected[i].start);
    assert.equal(PILOT_SHOTS[i].end_exclusive, expected[i].end);
  }
});

test('pilot: total frames = 450 (15s at 30fps)', () => {
  assert.equal(pilotTotalFrames(), 450);
  assert.equal(PILOT_TOTAL_FRAMES / PILOT_FPS, 15);
});

test('pilot: episode schema v2 valid', () => {
  const ep = pilotEpisode();
  assert.equal(ep.schema, 'episode-v2');
  assert.equal(ep.fps, 30);
  assert.equal(ep.totalFrames, 450);
  assert.deepEqual(ep.canvas, [1080, 1920]);
  assert.equal(ep.scenes.length, 6);
  assert.equal(ep.characters.length, 1);
  assert.equal(ep.review.release, 'blocked');
});

test('pilot: shots have required fields', () => {
  for (const s of PILOT_SHOTS) {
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
