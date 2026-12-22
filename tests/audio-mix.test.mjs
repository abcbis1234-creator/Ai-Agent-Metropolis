import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build4StemMixArgs, stemOrder } from '../lib/studio/audio-mix.mjs';

test('audio-mix: stem order', () => {
  assert.deepEqual(stemOrder(), ['dialogue', 'sfx', 'ambience', 'music']);
});

test('audio-mix: build args include apad padding and atrim', () => {
  const args = build4StemMixArgs({
    dialoguePath: '/tmp/d.wav',
    sfxPath: '/tmp/sfx.wav',
    ambiencePath: '/tmp/amb.wav',
    musicPath: '/tmp/music.wav',
    outputPath: '/tmp/out.m4a',
    durationSec: 96,
  });
  const s = args.join(' ');
  // All 4 stems padded to 96s then trimmed to exactly 96s
  assert.match(s, /apad=pad_dur=96\.000/);
  assert.match(s, /atrim=duration=96\.000/);
  assert.match(s, /asetpts=PTS-STARTPTS/);
  // amix mixes 4 inputs
  assert.match(s, /amix=inputs=4/);
  assert.equal(args.at(-1), '/tmp/out.m4a');
  assert.equal(args[0], '-y');
});

test('audio-mix: missing stem throws', () => {
  assert.throws(() => build4StemMixArgs({
    dialoguePath: '/tmp/d.wav',
    sfxPath: '/tmp/sfx.wav',
    ambiencePath: '/tmp/amb.wav',
    outputPath: '/tmp/out.m4a',
    durationSec: 96,
  }), /stem music path required/);
});

test('audio-mix: zero duration throws', () => {
  assert.throws(() => build4StemMixArgs({
    dialoguePath: '/tmp/d.wav',
    sfxPath: '/tmp/sfx.wav',
    ambiencePath: '/tmp/amb.wav',
    musicPath: '/tmp/music.wav',
    outputPath: '/tmp/out.m4a',
    durationSec: 0,
  }), /durationSec required/);
});
