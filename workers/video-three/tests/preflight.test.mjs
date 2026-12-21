import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectEpisode } from '../scripts/preflight.mjs';

function base() {
  return {
    episode: {
      characters: [{ id: 'hero' }, { id: 'friend' }],
      scenes: [
        { start_frame: 0, duration_frames: 900, character_id: 'hero' },
        { start_frame: 900, duration_frames: 1800, character_id: 'friend' },
      ],
      captions: [{ word: 'Hello', start_time: 0, end_time: 0.4 }],
    },
  };
}

test('valid 90-second episode passes', () => {
  const r = inspectEpisode(base());
  assert.equal(r.ok, true);
  assert.equal(r.frames, 2700);
  assert.equal(r.seconds, 90);
  assert.deepEqual(r.warnings, []);
});
test('60-second legacy preview warns but remains renderable', () => {
  const p = base(); p.episode.scenes[1].duration_frames = 900;
  const r = inspectEpisode(p);
  assert.equal(r.ok, true);
  assert.match(r.warnings[0], /outside target/);
});
test('missing or overlapping frames fail', () => {
  for (const start of [899, 901]) {
    const p = base(); p.episode.scenes[1].start_frame = start;
    const r = inspectEpisode(p);
    assert.equal(r.ok, false);
    assert.match(r.errors.join(' '), /gap|overlap/);
  }
});
test('invalid durations fail', () => {
  for (const duration of [0, -1, 0.5, '900', null]) {
    const p = base(); p.episode.scenes[0].duration_frames = duration;
    assert.equal(inspectEpisode(p).ok, false);
  }
});
test('missing character and duplicate characters fail', () => {
  const a = base(); a.episode.scenes[1].character_id = 'missing';
  assert.match(inspectEpisode(a).errors.join(' '), /unknown character/);
  const b = base(); b.episode.characters[1].id = 'hero';
  assert.match(inspectEpisode(b).errors.join(' '), /duplicate character/);
});
test('caption timing beyond endpoint fails', () => {
  const p = base(); p.episode.captions[0].end_time = 92;
  assert.match(inspectEpisode(p).errors.join(' '), /falls outside/);
});
test('empty or invalid episode fails', () => {
  assert.equal(inspectEpisode(null).ok, false);
  assert.equal(inspectEpisode({ scenes: [] }).ok, false);
});
test('200-second episode warns about exceeding target', () => {
  const p = base(); p.episode.scenes[1].duration_frames = 5100;
  const r = inspectEpisode(p);
  assert.equal(r.ok, true);
  assert.match(r.warnings.join(' '), /outside target/);
});
