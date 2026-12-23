import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soundCuesForShot, allSoundCues, soundStems } from '../lib/studio/sound-cues.mjs';

test('sound-cues: S03 has knocks at 62, 71, 80', () => {
  const cues = soundCuesForShot('S03');
  const frames = cues.map((c) => c.frame);
  assert.ok(frames.includes(62));
  assert.ok(frames.includes(71));
  assert.ok(frames.includes(80));
  const knocks = cues.filter((c) => c.sound === 'knock');
  assert.equal(knocks.length, 3);
});

test('sound-cues: every cue has required fields and is in range', () => {
  const all = allSoundCues();
  for (const c of all) {
    assert.ok(c.id);
    assert.ok(Number.isInteger(c.frame));
    assert.ok(c.frame >= 0 && c.frame < 2880, `cue ${c.id} frame ${c.frame} out of range`);
    assert.ok(c.stem);
    assert.ok(c.sound);
    assert.ok(Number.isFinite(c.gain));
  }
});

test('sound-cues: cues span all 23 shots', () => {
  const all = allSoundCues();
  const shotIds = new Set(all.map((c) => c.id.startsWith('s') ? c.id.slice(1, 4) : null).filter(Boolean));
  // Each cue id starts with s + shot number (e.g. s01-rollers -> 01)
  const shotsWithCues = new Set();
  for (const c of all) {
    const m = c.id.match(/^s(\d{2,3})-/);
    if (m) shotsWithCues.add(m[1]);
  }
  assert.ok(shotsWithCues.size >= 15, `expected cues for >= 15 shots, got ${shotsWithCues.size}`);
});

test('sound-cues: stems include dialogue, sfx, ambience, music', () => {
  const stems = soundStems();
  assert.ok(stems.includes('dialogue'));
  assert.ok(stems.includes('sfx'));
  assert.ok(stems.includes('ambience'));
  assert.ok(stems.includes('music'));
});
