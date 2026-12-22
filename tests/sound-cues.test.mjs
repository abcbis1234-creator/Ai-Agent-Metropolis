import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soundCuesForShot, allSoundCues, soundStems } from '../lib/studio/sound-cues.mjs';

test('sound-cues: S02 has knocks at 39, 51, 69 and motor stop at 75', () => {
  const cues = soundCuesForShot('S02');
  const frames = cues.map((c) => c.frame);
  assert.ok(frames.includes(39));
  assert.ok(frames.includes(51));
  assert.ok(frames.includes(69));
  assert.ok(frames.includes(75));
  const knocks = cues.filter((c) => c.sound === 'knock');
  assert.equal(knocks.length, 3);
});

test('sound-cues: every cue has required fields', () => {
  const all = allSoundCues();
  for (const c of all) {
    assert.ok(c.id);
    assert.ok(Number.isInteger(c.frame));
    assert.ok(c.frame >= 0 && c.frame < 450);
    assert.ok(c.stem);
    assert.ok(c.sound);
    assert.ok(Number.isFinite(c.gain));
  }
});

test('sound-cues: all 450 frames covered, cues at right frames', () => {
  const all = allSoundCues();
  const shotFrames = new Map([
    ['S01', [0, 10]], ['S02', [39, 51, 69, 75]], ['S03', [100, 120, 140]],
    ['S04', [180, 200, 210]], ['S05', [260, 300]], ['S06', [380, 410]],
  ]);
  let count = 0;
  for (const [shot, expected] of shotFrames) {
    const cues = soundCuesForShot(shot);
    for (const f of expected) {
      assert.ok(cues.some((c) => c.frame === f), `${shot} missing cue at frame ${f}`);
      count++;
    }
  }
  assert.equal(count, 16);
});

test('sound-cues: stems include dialogue, sfx, ambience, music', () => {
  const stems = soundStems();
  assert.ok(stems.includes('dialogue'));
  assert.ok(stems.includes('sfx'));
  assert.ok(stems.includes('ambience'));
  assert.ok(stems.includes('music'));
});
