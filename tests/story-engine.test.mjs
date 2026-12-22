import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ShotPlanner, makeShotPlanner } from '../lib/video/story/shot-plan.mjs';
import { WorldBible, makeWorldBible } from '../lib/video/story/world-bible.mjs';
import { AnimationEvents, makeAnimationEvents } from '../lib/video/story/animation-events.mjs';
import { VoiceTimeline, makeVoiceTimeline } from '../lib/video/story/voice-timeline.mjs';
import { captionsFromWords, transcribeAudio } from '../lib/video/story/transcribe.mjs';
import { runVisualGate, assessFrames } from '../lib/video/story/visual-gate.mjs';
import { ProductionRecord, makeProductionRecord, sha256File } from '../lib/video/story/production-record.mjs';
import { EPISODE_SCHEMA } from '../lib/video/story/schema.mjs';
import { episodeToProps, writeEpisodeProps } from '../lib/video/story/episode-to-props.mjs';

// ── ShotPlanner ──────────────────────────────────────────────────────────────

test('ShotPlanner.planShots returns empty for empty script', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const result = planner.planShots('', []);
  assert.deepEqual(result.shots, []);
  assert.match(result.error, /required/);
});

test('ShotPlanner.planShots splits sentences into shots', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const result = planner.planShots('Hello world. This is a test.', []);
  assert.ok(result.shots.length >= 2);
  assert.equal(result.sentence_count, 2);
  assert.ok(result.shots[0].duration_frames > 0);
  assert.equal(result.shots[0].start_frame, 0);
  assert.equal(result.shots[1].start_frame, result.shots[0].duration_frames);
});

test('ShotPlanner.planShots assigns crash_zoom for shock keywords', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const result = planner.planShots('Hello. Suddenly everything changed!', []);
  const second = result.shots[1];
  assert.equal(second.camera_move, 'crash_zoom');
  assert.equal(second.sound_cue, 'whoosh');
});

test('ShotPlanner.planShots assigns dutch_creep for slowly keywords', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const result = planner.planShots('Hello. Slowly the scene shifted.', []);
  const second = result.shots[1];
  assert.equal(second.camera_move, 'dutch_creep');
});

test('ShotPlanner.planShots round-robin assigns characters', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const chars = [{ id: 'a', color: '#ff0000' }, { id: 'b', color: '#00ff00' }];
  const result = planner.planShots('First sentence. Second sentence. Third sentence.', chars);
  assert.equal(result.shots[0].character_id, 'a');
  assert.equal(result.shots[1].character_id, 'b');
  assert.equal(result.shots[2].character_id, 'a');
});

test('ShotPlanner.buildEpisode produces valid episode', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const chars = [{ id: 'metri', color: '#14b8a6', face_texture: 'neutral' }];
  const result = planner.buildEpisode({ title: 'Test', audio_script: 'Hello world. This is a test.', characters: chars });
  assert.ok(result.episode);
  assert.equal(result.validation.valid, true);
  assert.ok(result.episode.scenes.length >= 2);
  assert.ok(result.episode.captions.length > 0);
  assert.equal(result.episode.title, 'Test');
});

test('ShotPlanner.buildEpisode validates episode', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const result = planner.buildEpisode({ title: 'Test', audio_script: 'Hello world. This is a test.', characters: [] });
  assert.ok(result.episode);
  assert.equal(result.validation.valid, true);
});

// ── WorldBible ───────────────────────────────────────────────────────────────

test('WorldBible upsertTown creates town', () => {
  const bible = makeWorldBible();
  const town = bible.upsertTown('town-1', { name: 'Metropolis' });
  assert.equal(town.id, 'town-1');
  assert.equal(town.name, 'Metropolis');
  assert.equal(bible.getTown('town-1'), town);
});

test('WorldBible upsertCharacter merges updates', () => {
  const bible = makeWorldBible();
  bible.upsertCharacter('metri', { color: '#14b8a6' });
  const updated = bible.upsertCharacter('metri', { color: '#ff0000' });
  assert.equal(updated.color, '#ff0000');
  assert.equal(bible.listCharacters().length, 1);
});

test('WorldBible upsertProp creates prop', () => {
  const bible = makeWorldBible();
  const prop = bible.upsertProp('lamp', { type: 'light', color: '#ffdd00' });
  assert.equal(prop.id, 'lamp');
  assert.equal(prop.type, 'light');
});

test('WorldBible upsertLocation creates location', () => {
  const bible = makeWorldBible();
  const loc = bible.upsertLocation('square', { name: 'Town Square' });
  assert.equal(loc.id, 'square');
  assert.equal(loc.name, 'Town Square');
});

test('WorldBible validateEpisodeCharacters finds missing', () => {
  const bible = makeWorldBible();
  bible.upsertCharacter('metri', { color: '#14b8a6' });
  const episode = { characters: [{ id: 'metri' }, { id: 'ghost' }] };
  const result = bible.validateEpisodeCharacters(episode);
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes('ghost'));
});

test('WorldBible toJSON/fromJSON round-trips', () => {
  const bible = makeWorldBible();
  bible.upsertTown('t1', { name: 'Town' });
  bible.upsertCharacter('c1', { color: '#ff0000' });
  const json = bible.toJSON();
  const restored = WorldBible.fromJSON(json);
  assert.equal(restored.getTown('t1').name, 'Town');
  assert.equal(restored.getCharacter('c1').color, '#ff0000');
});

// ── AnimationEvents ──────────────────────────────────────────────────────────

test('AnimationEvents.shotToEvents generates events for a shot', () => {
  const bible = makeWorldBible();
  const ae = makeAnimationEvents(bible);
  const shot = { scene_id: 'scene_1', text: 'Hello world', character_id: 'metri', character_expression: 'neutral', camera_move: 'static', duration_frames: 90, start_frame: 0 };
  const events = ae.shotToEvents(shot);
  assert.ok(events.length > 0);
  assert.ok(events.some((e) => e.type === 'camera_move'));
  assert.ok(events.some((e) => e.type === 'expression_change'));
  assert.ok(events.some((e) => e.type === 'talk'));
});

test('AnimationEvents.episodeToEvents sorts by start_frame', () => {
  const bible = makeWorldBible();
  const ae = makeAnimationEvents(bible);
  const episode = { scenes: [
    { scene_id: 's1', text: 'First', character_id: 'metri', character_expression: 'neutral', camera_move: 'static', duration_frames: 90, start_frame: 0 },
    { scene_id: 's2', text: 'Second', character_id: 'metri', character_expression: 'neutral', camera_move: 'static', duration_frames: 90, start_frame: 90 },
  ] };
  const events = ae.episodeToEvents(episode);
  for (let i = 1; i < events.length; i++) {
    assert.ok(events[i].start_frame >= events[i - 1].start_frame);
  }
});

test('AnimationEvents.eventsAtFrame filters active events', () => {
  const bible = makeWorldBible();
  const ae = makeAnimationEvents(bible);
  const events = [
    { type: 'talk', start_frame: 0, end_frame: 45 },
    { type: 'camera_move', start_frame: 45, end_frame: 90 },
  ];
  const active = ae.eventsAtFrame(events, 10);
  assert.equal(active.length, 1);
  assert.equal(active[0].type, 'talk');
});

test('AnimationEvents.interpolate uses easing', () => {
  const bible = makeWorldBible();
  const ae = makeAnimationEvents(bible);
  assert.equal(ae.interpolate(0, 10, 0.5, 'linear'), 5);
  assert.equal(ae.interpolate(0, 10, 0, 'linear'), 0);
  assert.equal(ae.interpolate(0, 10, 1, 'linear'), 10);
});

test('AnimationEvents.totalFrames returns max end frame', () => {
  const bible = makeWorldBible();
  const ae = makeAnimationEvents(bible);
  const episode = { scenes: [
    { duration_frames: 90, start_frame: 0 },
    { duration_frames: 60, start_frame: 90 },
  ] };
  assert.equal(ae.totalFrames(episode), 150);
});

// ── VoiceTimeline ────────────────────────────────────────────────────────────

test('VoiceTimeline.setWordTimestamps sets timestamps', () => {
  const vt = makeVoiceTimeline();
  vt.setWordTimestamps([
    { word: 'Hello', start_time: 0, end_time: 0.5 },
    { word: 'world', start_time: 0.5, end_time: 1.0 },
  ]);
  assert.equal(vt.wordTimestamps.length, 2);
  assert.equal(vt.getDuration(), 1.0);
});

test('VoiceTimeline.wordAtFrame finds active word', () => {
  const vt = makeVoiceTimeline();
  vt.setWordTimestamps([
    { word: 'Hello', start_time: 0, end_time: 0.5 },
    { word: 'world', start_time: 0.5, end_time: 1.0 },
  ]);
  const word = vt.wordAtFrame(10); // 0.33s -> Hello
  assert.equal(word.word, 'Hello');
});

test('VoiceTimeline.wordsInShot filters by shot range', () => {
  const vt = makeVoiceTimeline();
  vt.setWordTimestamps([
    { word: 'Hello', start_time: 0, end_time: 0.5 },
    { word: 'world', start_time: 0.5, end_time: 1.0 },
    { word: 'foo', start_time: 2.0, end_time: 2.5 },
  ]);
  const shot = { start_frame: 0, duration_frames: 60 }; // 0-2s
  const words = vt.wordsInShot(shot);
  assert.equal(words.length, 2);
});

test('VoiceTimeline.syncCaptionsToShots syncs captions', () => {
  const vt = makeVoiceTimeline();
  vt.setWordTimestamps([
    { word: 'Hello', start_time: 0, end_time: 0.5 },
    { word: 'world', start_time: 0.5, end_time: 1.0 },
  ]);
  const shots = [{ scene_id: 's1', start_frame: 0, duration_frames: 60 }];
  const synced = vt.syncCaptionsToShots(shots);
  assert.equal(synced.length, 2);
  assert.equal(synced[0].shot_id, 's1');
});

test('VoiceTimeline.coversCaptions checks coverage', () => {
  const vt = makeVoiceTimeline();
  vt.setWordTimestamps([
    { word: 'Hello', start_time: 0, end_time: 0.5 },
  ]);
  const result = vt.coversCaptions([{ word: 'Hello', start_time: 0, end_time: 0.5 }]);
  assert.equal(result.covered, true);
  assert.equal(result.missing.length, 0);
});

test('VoiceTimeline.totalFrames computes frames from duration', () => {
  const vt = makeVoiceTimeline();
  vt.setWordTimestamps([{ word: 'Hello', start_time: 0, end_time: 1.5 }]);
  assert.equal(vt.totalFrames(30), 45);
});

// ── Transcribe ───────────────────────────────────────────────────────────────

test('captionsFromWords parses word timestamps', () => {
  const captions = captionsFromWords([
    { word: 'Hello', start_time: 0, end_time: 0.5 },
    { word: 'world.', start_time: 0.5, end_time: 1.0 },
  ]);
  assert.equal(captions.length, 2);
  assert.equal(captions[0].word, 'Hello');
  assert.equal(captions[1].word, 'world.');
});

test('captionsFromWords skips invalid entries', () => {
  const captions = captionsFromWords([
    { word: '', start_time: 0, end_time: 0.5 },
    { word: 'valid', start_time: 0, end_time: 0.5 },
    { word: 'bad', start_time: 1, end_time: 1 },
  ]);
  assert.equal(captions.length, 1);
  assert.equal(captions[0].word, 'valid');
});

test('captionsFromWords handles startMs/endMs', () => {
  const captions = captionsFromWords([
    { text: 'Hello', startMs: 0, endMs: 500 },
  ]);
  assert.equal(captions.length, 1);
  assert.equal(captions[0].start_time, 0);
  assert.equal(captions[0].end_time, 0.5);
});

test('transcribeAudio throws on empty backend', async () => {
  await assert.rejects(() => transcribeAudio('/tmp/nonexistent.mp3', { backend: async () => [] }), /no usable word timings/);
});

// ── VisualGate ───────────────────────────────────────────────────────────────

test('assessFrames passes when all judgments pass', () => {
  const result = assessFrames([
    { visibleCharacters: true, textReadable: true },
    { visibleCharacters: true, textReadable: true },
  ]);
  assert.equal(result.passed, true);
  assert.equal(result.reasons.length, 0);
});

test('assessFrames fails when no judgments', () => {
  const result = assessFrames([]);
  assert.equal(result.passed, false);
});

test('assessFrames fails when characters not visible', () => {
  const result = assessFrames([
    { visibleCharacters: false, textReadable: true },
  ]);
  assert.equal(result.passed, false);
  assert.ok(result.reasons.some((r) => /characters/.test(r)));
});

test('runVisualGate returns unverified without judge', async () => {
  const result = await runVisualGate('/tmp/fake.mp4');
  assert.equal(result.status, 'unverified');
  assert.match(result.reason, /judge/);
});

// ── ProductionRecord ─────────────────────────────────────────────────────────

test('ProductionRecord records a render entry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-prod-'));
  const path = join(dir, 'record.jsonl');
  const record = makeProductionRecord(path);
  await record.recordRender({ episodeTitle: 'Test', outputPath: '/tmp/test.mp4', qualityPassed: true, renderer: 'remotion-3d' });
  const entries = await record.readAll();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].episodeTitle, 'Test');
  assert.equal(entries[0].renderer, 'remotion-3d');
  assert.equal(entries[0].verification.passed, true);
  await rm(dir, { recursive: true, force: true });
});

test('ProductionRecord registers assets', () => {
  const record = makeProductionRecord('/tmp/test.jsonl');
  record.registerAsset('char_1', { source: 'original', license: 'original' });
  const assets = record.listAssets();
  assert.equal(assets.length, 1);
  assert.equal(assets[0].name, 'char_1');
});

test('sha256File computes hash', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-sha-'));
  const path = join(dir, 'test.txt');
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path, 'hello');
  const result = await sha256File(path);
  assert.ok(result.sha256.length === 64);
  assert.equal(result.bytes, 5);
  await rm(dir, { recursive: true, force: true });
});

// ── Episode-to-props ─────────────────────────────────────────────────────────

test('episodeToProps converts ShotPlanner episode to props format', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const chars = [{ id: 'metri', color: '#14b8a6', face_texture: 'neutral' }];
  const result = planner.buildEpisode({ title: 'Test', audio_script: 'Hello world. Test sentence.', characters: chars });
  const props = episodeToProps(result.episode);
  assert.ok(props.episode);
  assert.equal(props.renderReady, true);
  assert.ok(props.totalFrames > 0);
  assert.ok(props.durationSec > 0);
  assert.equal(props.episode.title, 'Test');
  assert.ok(Array.isArray(props.episode.characters));
  assert.ok(Array.isArray(props.episode.scenes));
  assert.ok(Array.isArray(props.episode.captions));
  assert.equal(props.episode.version, '1.0.0');
  assert.ok(props.episode.world);
});

test('episodeToProps rejects invalid episode', () => {
  const props = episodeToProps({ title: '' });
  assert.equal(props.episode, null);
  assert.equal(props.validation.valid, false);
});

test('writeEpisodeProps writes JSON file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-props-'));
  const path = join(dir, 'episode.props.json');
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const chars = [{ id: 'metri', color: '#14b8a6', face_texture: 'neutral' }];
  const result = planner.buildEpisode({ title: 'Test', audio_script: 'Hello world.', characters: chars });
  const props = episodeToProps(result.episode);
  await writeEpisodeProps(props.episode, path);
  const content = await readFile(path, 'utf8');
  const parsed = JSON.parse(content);
  assert.ok(parsed.episode);
  assert.equal(parsed.episode.title, 'Test');
  await rm(dir, { recursive: true, force: true });
});

// ── ShotPlanner + EPISODE_SCHEMA integration ─────────────────────────────────

test('ShotPlanner episode passes EPISODE_SCHEMA validation', () => {
  const bible = makeWorldBible();
  const planner = makeShotPlanner(bible);
  const chars = [
    { id: 'metri', color: '#14b8a6', face_texture: 'neutral' },
    { id: 'critic_1', color: '#ef4444', face_texture: 'smug' },
  ];
  const result = planner.buildEpisode({ title: 'Integration Test', audio_script: 'Hello world. This is a test. Another sentence.', characters: chars });
  const validation = EPISODE_SCHEMA.validate(result.episode);
  assert.equal(validation.valid, true);
  assert.equal(EPISODE_SCHEMA.isRenderReady(result.episode), true);
});
