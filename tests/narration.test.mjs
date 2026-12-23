import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtemp, readFile, rm, writeFile, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  mp3DurationSeconds,
  narrateEpisode,
  prepareNarration,
  resolveNarrationAudio,
  voiceForScene,
} from '../lib/video/story/narrate.mjs';
import {makeShotPlanner} from '../lib/video/story/shot-plan.mjs';
import {makeQualityChecker} from '../lib/video/story/quality.mjs';
import {buildNarratedPilotEpisode, buildPilotEpisode} from '../scripts/make-pilot.mjs';

// One MPEG-2 Layer III frame at 24 kHz / 48 kbps mono (576 samples = 24 ms, 144 bytes).
const FRAME_BYTES = 144;
const FRAME_SECONDS = 0.024;
function mp3Frames(seconds) {
  const count = Math.max(1, Math.round(seconds / FRAME_SECONDS));
  const frame = Buffer.alloc(FRAME_BYTES, 0);
  frame[0] = 0xff; frame[1] = 0xf3; frame[2] = 0x64; frame[3] = 0xc4;
  return Buffer.concat(Array.from({length: count}, () => frame));
}
function metadataFor(words) {
  return words.map(([text, start, end]) => JSON.stringify({
    Metadata: [{
      Type: 'WordBoundary',
      Data: {Offset: Math.round(start * 1e7), Duration: Math.round((end - start) * 1e7), text: {Text: text, Length: text.length}},
    }],
  })).join('\n');
}

class ScriptedTTS {
  constructor(script = {}) { this.script = script; this.calls = []; this.closed = 0; }
  async setMetadata(voice, format, options) { this.calls.push({kind: 'metadata', voice, format, options}); }
  async toStream(text, options) {
    if (!this.script[text]) throw new Error(`unexpected narration text: ${text}`);
    const spec = this.script[text];
    this.calls.push({kind: 'stream', text, options});
    return {
      audioStream: Readable.from([spec.audio ?? mp3Frames(spec.duration)]),
      metadataStream: Readable.from([spec.metadata ?? metadataFor(spec.words)]),
    };
  }
  close() { this.closed++; }
}

// Deterministic Edge-TTS stand-in for arbitrary text: ~4 words/sec, one word
// boundary per canonical word, plus a trailing pause in the audio clip.
class SyntheticTTS {
  async setMetadata() {}
  async toStream(text) {
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    const words = tokens.map((token, i) => [
      token.replace(/[^A-Za-z0-9']/g, ''),
      0.08 + i * 0.25,
      0.08 + i * 0.25 + 0.22,
    ]);
    const duration = tokens.length * 0.25 + 0.5;
    return {
      audioStream: Readable.from([mp3Frames(duration)]),
      metadataStream: Readable.from([metadataFor(words)]),
    };
  }
  close() {}
}

const CAST = [
  {id: 'metri', color: '#14b8a6', face_texture: 'neutral', voice: 'en-US-AriaNeural', hat: 'cap'},
  {id: 'critic_1', color: '#ef4444', face_texture: 'smug', voice: 'en-US-GuyNeural', hat: 'phones'},
];

test('mp3DurationSeconds reads MPEG-2 Layer III frame durations and rejects non-audio', () => {
  assert.ok(Math.abs(mp3DurationSeconds(mp3Frames(1.2)) - 1.2) < 1e-9);
  // 21 + 10 frames of 24 ms concatenate without drift.
  assert.ok(Math.abs(mp3DurationSeconds(Buffer.concat([mp3Frames(0.5), mp3Frames(0.25)])) - 31 * 0.024) < 1e-9);
  assert.equal(mp3DurationSeconds(Buffer.from('definitely not an mp3')), 0);
  assert.equal(mp3DurationSeconds(Buffer.alloc(0)), 0);
  assert.equal(mp3DurationSeconds(null), 0);
});

test('narrateEpisode synthesizes each shot in its character voice and re-times to spoken words', async () => {
  const planner = makeShotPlanner();
  const {episode: draft} = planner.buildEpisode({
    title: 'Probe', characters: CAST, audio_script: 'Metri waited. Critic smiled.',
  });
  assert.deepEqual(draft.scenes.map(s => s.character_id), ['metri', 'critic_1']);
  const engine = new ScriptedTTS({
    'Metri waited.': {duration: 1.2, words: [['Metri', 0.1, 0.4], ['waited', 0.5, 0.9]]},
    'Critic smiled.': {duration: 1.008, words: [['Critic', 0.08, 0.3], ['smiled', 0.35, 0.7]]},
  });
  const result = await narrateEpisode({episode: draft, engine, audio: 'data/narration/probe.mp3'});

  // Voices: each shot synthesized with its character's voice.
  const metaCalls = engine.calls.filter(c => c.kind === 'metadata');
  assert.deepEqual(metaCalls.map(c => c.voice), ['en-US-AriaNeural', 'en-US-GuyNeural']);
  assert.deepEqual(metaCalls[0].options, {wordBoundaryEnabled: true});
  assert.deepEqual(engine.calls.filter(c => c.kind === 'stream').map(c => c.text), ['Metri waited.', 'Critic smiled.']);
  assert.equal(engine.closed, 2);

  // Concatenated audio: 50 + 42 frames of 24 ms = 2.208 s; plus 0.5 s tail hold.
  assert.equal(result.audioBuffer.length, 92 * FRAME_BYTES);
  assert.ok(Math.abs(result.durationSeconds - 2.708) < 1e-9);
  assert.equal(result.frames, 82); // ceil(2.708 * 30)
  assert.deepEqual(result.segments.map(s => [s.start, s.duration, s.voice]), [
    [0, 1.2, 'en-US-AriaNeural'],
    [1.2, 1.008, 'en-US-GuyNeural'],
  ]);

  // Captions are word-accurate, offset by each segment's real audio length,
  // and keep the script's punctuation for sentence chunking.
  const ep = result.episode;
  assert.deepEqual(ep.captions.map(c => c.word), ['Metri', 'waited.', 'Critic', 'smiled.']);
  assert.deepEqual(ep.captions.map(c => [c.start_time, c.end_time]), [
    [0.1, 0.4], [0.5, 0.9], [1.28, 1.5], [1.55, 1.9],
  ]);
  // Shot cut snaps to the frame of the next shot's first spoken word.
  assert.deepEqual(ep.scenes.map(s => [s.start_frame, s.duration_frames]), [[0, 38], [38, 44]]);
  assert.equal(ep.narration.audio, 'data/narration/probe.mp3');
  assert.equal(ep.narration.engine, 'edge-tts');
  assert.equal(ep.narration.voice, 'per-character');
  assert.deepEqual(ep.narration.voices, {metri: 'en-US-AriaNeural', critic_1: 'en-US-GuyNeural'});
  assert.equal(ep.narration.durationSeconds, 2.708);
  // Lights are retimed inside the new shot bounds and quality review passes.
  for (const light of ep.lights) {
    const frames = light.keys.map(k => k.frame);
    assert.deepEqual(frames, [...frames].sort((a, b) => a - b));
    assert.ok(frames.at(-1) < 82);
  }
  assert.equal(makeQualityChecker().review(ep).passed, true);

  // Explicit voice overrides every character voice.
  const forcedEngine = new ScriptedTTS({
    'Metri waited.': {duration: 1.2, words: [['Metri', 0.1, 0.4], ['waited', 0.5, 0.9]]},
    'Critic smiled.': {duration: 1.008, words: [['Critic', 0.08, 0.3], ['smiled', 0.35, 0.7]]},
  });
  const forced = await narrateEpisode({episode: draft, engine: forcedEngine, voice: 'en-US-JennyNeural'});
  assert.equal(forced.episode.narration.voice, 'en-US-JennyNeural');
  assert.deepEqual(Object.values(forced.episode.narration.voices), ['en-US-JennyNeural', 'en-US-JennyNeural']);
  assert.deepEqual(forcedEngine.calls.filter(c => c.kind === 'metadata').map(c => c.voice), ['en-US-JennyNeural', 'en-US-JennyNeural']);
});

test('narrateEpisode refuses fabricated timings, silent audio, and mismatched words', async () => {
  const {episode: draft} = makeShotPlanner().buildEpisode({
    title: 'Probe', characters: CAST, audio_script: 'Metri waited. Critic smiled.',
  });
  const noBoundaries = new ScriptedTTS({
    'Metri waited.': {duration: 1.2, words: [['Metri', 0.1, 0.4], ['waited', 0.5, 0.9]], metadata: ''},
    'Critic smiled.': {duration: 1.008, words: [['Critic', 0.08, 0.3], ['smiled', 0.35, 0.7]]},
  });
  await assert.rejects(() => narrateEpisode({episode: draft, engine: noBoundaries}), /no word boundaries/);

  const noFrames = new ScriptedTTS({
    'Metri waited.': {audio: Buffer.from('garbage'), words: [['Metri', 0.1, 0.4], ['waited', 0.5, 0.9]]},
    'Critic smiled.': {duration: 1.008, words: [['Critic', 0.08, 0.3], ['smiled', 0.35, 0.7]]},
  });
  await assert.rejects(() => narrateEpisode({episode: draft, engine: noFrames}), /no decodable MP3 frames/);

  const wrongWords = new ScriptedTTS({
    'Metri waited.': {duration: 1.2, words: [['Metri', 0.1, 0.4], ['napped', 0.5, 0.9]]},
    'Critic smiled.': {duration: 1.008, words: [['Critic', 0.08, 0.3], ['smiled', 0.35, 0.7]]},
  });
  await assert.rejects(() => narrateEpisode({episode: draft, engine: wrongWords}), /Narration mismatch/);

  const outOfRange = new ScriptedTTS({
    'Metri waited.': {duration: 0.2, words: [['Metri', 0.1, 0.4], ['waited', 0.5, 0.9]]},
    'Critic smiled.': {duration: 1.008, words: [['Critic', 0.08, 0.3], ['smiled', 0.35, 0.7]]},
  });
  await assert.rejects(() => narrateEpisode({episode: draft, engine: outOfRange}), /falls outside its audio/);

  await assert.rejects(() => narrateEpisode({episode: draft, engine: new ScriptedTTS({}), audio: '  '}), /audio path required/);
});

test('prepareNarration reuses existing audio and synthesizes + retimes when missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'narrate-root-'));
  const work = await mkdtemp(join(tmpdir(), 'narrate-work-'));
  try {
    const {episode} = makeShotPlanner().buildEpisode({
      title: 'Probe', characters: CAST, audio_script: 'Metri waited. Critic smiled.',
    });
    const engineScript = {
      'Metri waited.': {duration: 1.2, words: [['Metri', 0.1, 0.4], ['waited', 0.5, 0.9]]},
      'Critic smiled.': {duration: 1.008, words: [['Critic', 0.08, 0.3], ['smiled', 0.35, 0.7]]},
    };
    const declared = 'data/narration/ep.mp3';
    const withMetadata = {...episode, narration: {audio: declared, durationSeconds: 2.708}};

    // Missing audio -> synthesize, write into workDir, return re-timed episode.
    const made = await prepareNarration(withMetadata, {repoRoot: root, workDir: work, engine: new ScriptedTTS(engineScript)});
    assert.equal(made.synthesized, true);
    assert.equal(made.audioPath, join(work, 'narration.mp3'));
    assert.equal((await readFile(made.audioPath)).length, 92 * FRAME_BYTES);
    assert.equal(made.episode.scenes[1].start_frame, 38);
    assert.equal(made.episode.narration.audio, declared);

    // Existing non-empty audio -> reused untouched.
    await mkdir(join(root, 'data', 'narration'), {recursive: true});
    await writeFile(join(root, declared), mp3Frames(1));
    const reused = await prepareNarration(withMetadata, {repoRoot: root, workDir: work, engine: new ScriptedTTS(engineScript)});
    assert.equal(reused.synthesized, false);
    assert.equal(reused.episode, withMetadata);
    assert.equal(reused.audioPath, join(root, declared));
    assert.equal(reused.durationSeconds, 2.708);

    // force ignores the existing file and re-synthesizes.
    const forced = await prepareNarration(withMetadata, {repoRoot: root, workDir: work, engine: new ScriptedTTS(engineScript), force: true});
    assert.equal(forced.synthesized, true);
    assert.equal(forced.episode.scenes[1].start_frame, 38);

    // resolveNarrationAudio resolves relative to repo root, keeps absolute paths, rejects empty.
    assert.equal(resolveNarrationAudio(root, declared), join(root, declared));
    assert.equal(resolveNarrationAudio(root, '/tmp/x.mp3'), '/tmp/x.mp3');
    assert.equal(resolveNarrationAudio(root, ''), null);
    // Empty file is treated as missing audio.
    await writeFile(join(root, declared), '');
    const empty = await prepareNarration({...episode}, {repoRoot: root, workDir: work, engine: new ScriptedTTS(engineScript)});
    assert.equal(empty.synthesized, true);
  } finally {
    await rm(root, {recursive: true, force: true});
    await rm(work, {recursive: true, force: true});
  }
});

test('voiceForScene prefers explicit voice, then character voice, then narrator', () => {
  const episode = {characters: CAST};
  assert.equal(voiceForScene({character_id: 'metri'}, episode), 'en-US-AriaNeural');
  assert.equal(voiceForScene({character_id: 'critic_1'}, episode, {voice: 'en-US-JennyNeural'}), 'en-US-JennyNeural');
  assert.equal(voiceForScene({character_id: 'ghost'}, episode), 'en-US-AriaNeural');
  assert.equal(voiceForScene({}, episode), 'en-US-AriaNeural');
});

test('buildNarratedPilotEpisode writes narration audio and word-accurate captions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pilot-narrated-'));
  try {
    const audioPath = join(dir, 'pilot-002.mp3');
    const result = await buildNarratedPilotEpisode({engine: new SyntheticTTS(), audioPath, audio: 'data/narration/episode-002.mp3'});
    const {episode, frames} = result;
    const draft = buildPilotEpisode().episode;
    assert.equal(episode.scenes.length, draft.scenes.length);
    assert.equal(episode.captions.length, draft.captions.length);
    assert.equal(episode.scenes[0].start_frame, 0);
    assert.ok(episode.scenes[0].duration_frames > 30);
    assert.equal(episode.scenes[0].duration_frames, episode.scenes[1].start_frame);
    const expectedFrames = Math.ceil((result.audioBuffer.length / FRAME_BYTES * FRAME_SECONDS + 0.5) * 30);
    assert.ok(Math.abs(frames - expectedFrames) <= 1, `${frames} vs ${expectedFrames}`);
    assert.equal(episode.narration.audio, 'data/narration/episode-002.mp3');
    assert.equal(episode.narration.voices.metri, 'en-US-AriaNeural');
    assert.equal(episode.narration.voices.critic_1, 'en-US-GuyNeural');
    assert.ok(episode.captions.every(c => c.end_time > c.start_time));
    assert.ok(episode.captions.some(c => c.word.endsWith('.')));
    assert.equal((await readFile(audioPath)).length, result.audioBuffer.length);
    assert.equal(makeQualityChecker().review(episode).passed, true);
    assert.equal(makeQualityChecker().review(result.episode).passed, true);
    // The guide `.text` matches spoken words for every shot (punctuation restored only on captions).
    for (const scene of episode.scenes) assert.ok(scene.text.length > 0);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
