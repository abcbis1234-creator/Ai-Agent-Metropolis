import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { checkPrize } from '../scripts/check-prize.mjs';
import { validateEpisode, normalizeEpisode } from '../lib/video/story/schema.mjs';
import { timeEpisode } from '../lib/video/story/narration.mjs';
import { reviewFrames, sample } from '../workers/video-three/src/arcade/motion.mjs';

const original = JSON.parse(
  await readFile(new URL('../workers/video-three/prize.props.json', import.meta.url), 'utf8'),
).episode;
const copy = () => structuredClone(original);

test('the offline prize fixture passes preflight and keeps its style and cast', () => {
  const ep = normalizeEpisode(copy());
  assert.equal(ep.style, 'prize');
  assert.equal(ep.characters[0].hair, 'buns');
  const report = checkPrize({ episode: ep });
  assert.equal(report.frames, 91);
  assert.deepEqual(report.previewFrames, [11, 39, 59, 81]);
  assert.equal(report.warnings.length, 1);
});

test('legacy town rendering remains available and missing prize styles are rejected', () => {
  const ep = copy();
  delete ep.style;
  assert.equal(validateEpisode(ep).valid, false);
  ep.scenes.forEach((s) => delete s.stage);
  assert.equal(validateEpisode(ep).valid, true);
  assert.throws(() => checkPrize(ep), /Expected/);
});

test('shot preview does not step beyond one-frame shots or cumulative starts', () => {
  assert.deepEqual(
    reviewFrames([{ duration_frames: 1 }, { duration_frames: 5 }, { start_frame: 10, duration_frames: 2 }]),
    [0, 0, 2, 4, 10, 11],
  );
});

test('normalized curves interpolate smoothly, clamp and hold without mutating keys', () => {
  const path = [
    [0, 1, -2],
    [0.5, 9, 10],
    [0.8, 20, 12],
  ];
  assert.deepEqual(sample(path, -1), [1, -2]);
  assert.deepEqual(sample(path, 0.25), [5, 4]);
  assert.deepEqual(sample(path, 0.5), [9, 10]);
  const held = sample(path, 1);
  assert.deepEqual(held, [20, 12]);
  held[0] = 0;
  assert.equal(path[2][1], 20);
  assert.equal(sample(path, 0.125)[0], 2.25);
});

test('retiming narration moves the cut while preserving all blocking and actor IDs', () => {
  const ep = copy();
  const words = ep.captions.map((c, i) => ({ word: c.word, start: i * 0.7, end: i * 0.7 + 0.4 }));
  const timed = timeEpisode(ep, words, 4.2).episode;
  assert.equal(timed.style, 'prize');
  assert.equal(timed.scenes[1].start_frame, 63);
  assert.deepEqual(timed.scenes[1].stage, ep.scenes[1].stage);
  assert.equal(checkPrize(timed).frames, 126);
});

for (const [label, mutate] of [
  ['missing camera', (s) => delete s.camera],
  ['duplicate keys', (s) => (s.camera[1][0] = 0)],
  ['key after end', (s) => (s.camera[1][0] = 1.01)],
  ['invalid camera target', (s) => (s.camera[0][3] = s.camera[0][6])],
  ['unbounded prop coordinates', (s) => (s.claw[0][2] = Infinity)],
  ['unknown cast ID', (s) => (s.poses.ghost = s.poses.Mia)],
  ['offscreen speaker', (s) => (s.speaker = 'Leo')],
  ['bad joint range', (s) => (s.poses.Mia[0][7] = 3)],
  ['unnamed set', (s) => (s.set = 'desk')],
  [
    'empty frame',
    (s) => {
      delete s.claw;
      s.poses = {};
    },
  ],
  ['invalid coin size', (s) => (s.coin = [[0, 0, 0, 0, 0, 0]])],
  ['missing second magnet', (s) => (s.link = 1)],
  ['invalid puppy track', (s) => (s.puppy = [[0, 0]])],
  ['invalid claw angle', (s) => (s.claw[0][4] = 2)],
])
  test('preflight rejects ' + label, () => {
    const ep = copy();
    mutate(ep.scenes[0].stage);
    assert.equal(validateEpisode(ep).valid, false);
    assert.throws(() => checkPrize(ep));
  });

test('duplicate or malformed actors cannot reach rendering', () => {
  for (const patch of [{ id: 'Mia' }, { color: 'bad' }, { hair: 'invented' }, { skin: '#gg22ff' }]) {
    const ep = copy();
    Object.assign(ep.characters[1], patch);
    assert.throws(() => checkPrize(ep));
  }
});
test('unknown style cannot silently drop a custom rig', () => {
  const ep = copy();
  ep.style = 'prizes';
  assert.equal(validateEpisode(ep).valid, false);
});
test('an insert shot can omit characters and keep the coin or puppy in view', () => {
  const ep = copy();
  const stage = ep.scenes[0].stage;
  stage.poses = {};
  delete stage.claw;
  stage.coin = [[0, 0, 1, 1, 0, 1]];
  assert.doesNotThrow(() => checkPrize(ep));
  delete stage.coin;
  stage.puppy = [[0, 0, 0, 0, 0]];
  assert.doesNotThrow(() => checkPrize(ep));
});

import { directPrize, pose, camera } from '../lib/video/story/prize-director.mjs';

const makePlan = () => ({
  title: 'Test sequence',
  characters: copy().characters,
  shots: [
    {
      text: 'Wait. Where is he?',
      frames: 45,
      expression: 'shocked',
      stage: {
        speaker: 'Mia',
        poses: { Mia: [pose(), pose({ t: 1, gaze: 1, reach: 0.8 })] },
        camera: [camera(), camera({ t: 1, z: 7 })],
      },
    },
    {
      text: 'Right here.',
      frames: 36,
      stage: { speaker: 'Leo', poses: { Leo: [pose()] }, camera: [camera()] },
    },
  ],
});

test('direct a new cut from named poses and shots, without modifying inputs', () => {
  const plan = makePlan();
  const { episode } = directPrize(plan);
  assert.equal(episode.scenes[1].start_frame, 45);
  assert.equal(episode.scenes[1].character_id, 'Leo');
  assert.equal(episode.audio_script, 'Wait. Where is he? Right here.');
  assert.equal(checkPrize(episode).frames, 81);
  assert.deepEqual(episode.scenes[0].stage.poses.Mia[1], [1, 0, 0, 0, 0, 0, 0, 0.8, 0, 1, 0]);
  plan.shots[0].stage.camera.pop();
  assert.equal(episode.scenes[0].stage.camera.length, 2);
});
test('director honours narrow shot boundaries and rejects overfilled shots', () => {
  const plan = makePlan();
  plan.shots[0].frames = 4;
  const { episode } = directPrize(plan);
  assert.equal(episode.captions[3].end_time, 4 / 30);
  assert.equal(episode.captions[0].start_time, 0);
  plan.shots[0].frames = 3;
  assert.throws(() => directPrize(plan), /frames per word/);
});
test('director checks malformed input before producing props', () => {
  const plan = makePlan();
  plan.shots[0].stage.speaker = 'Unknown';
  assert.throws(() => directPrize(plan), /talking figure/);
  assert.throws(() => directPrize({ ...plan, shots: [] }), /at least one shot/);
});
