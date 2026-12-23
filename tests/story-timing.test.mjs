import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeShotPlanner} from '../lib/video/story/shot-plan.mjs';
import {totalFrames, shotAtFrame} from '../lib/video/story/timeline.mjs';
import {makeQualityChecker} from '../lib/video/story/quality.mjs';
import {timeEpisode} from '../lib/video/story/narration.mjs';
import {assessFrames} from '../lib/video/story/visual-gate.mjs';

const planner = makeShotPlanner();
const checker = makeQualityChecker();
const brief = {title: 'Light', characters: [{id: 'sol'}], audio_script: 'Wait! Go.'};
const words = [{text: 'Wait', start_ts: .12, end_ts: 1.014}, {word: 'go.', start: 1.014, end: 1.85}];

test('preserves word times, first lead-in, trailing hold and shot metadata', () => {
  const draft = planner.buildEpisode(brief).episode;
  draft.scenes[1].framing = 'close';
  const timed = timeEpisode(draft, words, 2.25);
  assert.equal(timed.frames, 68);
  assert.deepEqual(timed.previewFrames, [15,49]);
  assert.equal(timed.episode.scenes[1].start_frame, 30);
  assert.equal(timed.episode.scenes[1].framing, 'close');
  assert.equal(timed.episode.captions[1].start_time, 1.014);
  assert.equal(draft.scenes[1].start_frame, 120);
  assert.equal(checker.review(timed.episode).passed, true);
});

for (const seconds of [90, 120]) {
  test(`${seconds}s narration maps 50 shots onto exactly ${seconds*30} frames`, () => {
    const script = Array(50).fill('She found one.').join(' ');
    const timings = script.split(' ').map((word,i) => ({
      word, start_time: i*seconds/150, end_time: (i+.9)*seconds/150,
    }));
    const result = planner.buildEpisode({...brief, audio_script: script, words: timings, durationSeconds: seconds});
    assert.equal(result.validation.valid, true);
    assert.equal(result.episode.scenes.length, 50);
    assert.equal(totalFrames(result.shots), seconds*30);
    assert.equal(checker.review(result.episode).passed, true);
    for (let i=0; i<seconds*30; i++) assert.equal(shotAtFrame(result.shots, i).inGap, false);
    assert.equal(shotAtFrame(result.shots, seconds*30).inGap, true);
  });
}

test('bad timings and script mismatches never silently use estimated durations', () => {
  for (const data of [[], words.slice(1), [...words, {word:'extra', start:1.9, end:2}],
    [words[0], {...words[1], start: .5}], [words[0], {...words[1], word:'Stop'}],
    [words[0], {...words[1], end:3}], [words[0], {...words[1], start:null}]]) {
    const result = planner.buildEpisode({...brief, words:data, durationSeconds:2});
    assert.equal(result.episode, null);
    assert.equal(result.validation.valid, false);
  }
  assert.equal(planner.buildEpisode({...brief, words}).episode, null);
});

test('missing shot starts use cumulative timing and gaps fail review', () => {
  const {episode} = planner.buildEpisode(brief);
  delete episode.scenes[1].start_frame;
  assert.equal(checker.review(episode).passed, true);
  episode.scenes[1].start_frame = 121;
  assert.equal(checker.review(episode).passed, false);
});

test('long untimed captions stay within shots and malformed judgments cannot pass', () => {
  const {episode} = planner.buildEpisode({...brief, audio_script:Array(100).fill('Go').join(' ')});
  assert.equal(checker.review(episode).passed, true);
  assert.equal(assessFrames([null]).passed, false);
  assert.equal(assessFrames([{visibleCharacters:'no', textReadable:true}]).passed, false);
});

test('retime prop motion inside its shot without losing the wardrobe', () => {
  const actor = {id: 'sol', hat: 'phones', skin: '#ffac72'};
  const {episode} = planner.buildEpisode({...brief, characters:[actor]});
  assert.equal(episode.characters[0].skin, actor.skin);
  assert.equal(episode.characters[0].hat, actor.hat);
  const key = frame => ({frame, x:1, y:2, z:3, scale:1});
  episode.lights = [{color:'#ffd700', keys:[key(0),key(119),key(120),key(239)]}];
  const result = timeEpisode(episode, words, 2.25).episode;
  assert.deepEqual(result.lights[0].keys.map(k=>k.frame), [0,29,30,67]);
  assert.equal(episode.lights[0].keys[1].frame,119);
  assert.equal(checker.review(result).passed,true);
  episode.lights[0].keys = [key(0),key(1)];
  assert.throws(() => timeEpisode(episode, words, 2.25), /unordered/);
  episode.lights[0].keys = [key(240)];
  assert.throws(() => timeEpisode(episode, words, 2.25), /outside/);
  assert.equal(checker.review(episode).passed,false);
});

test('reject malformed episodes, repeated actors and reactions for missing cast', () => {
  for (const bad of [null, {}, {characters:[], scenes:[null], captions:[]}]) {
    assert.equal(checker.review(bad).passed,false);
  }
  const {episode} = planner.buildEpisode(brief);
  episode.characters.push({...episode.characters[0]});
  assert.equal(checker.review(episode).passed,false);
  episode.characters.pop();
  episode.scenes[0].reactions = {ghost:'joyful'};
  assert.equal(checker.review(episode).passed,false);
});
