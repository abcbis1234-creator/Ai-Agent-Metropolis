import { test } from 'node:test';
import assert from 'node:assert';
import { captionsFromWords, transcribeAudio, whisperCliBackend, whisperCppBackend, parseWhisperCppWords } from '../lib/video/story/transcribe.mjs';
import { buildBlenderScript, assessMeshReport, generateGlb } from '../lib/studio/blender-pipeline.mjs';
import { assessFrames, runVisualGate } from '../lib/video/story/visual-gate.mjs';

test('captionsFromWords normalizes, sorts, and drops invalid timings', () => {
  const caps = captionsFromWords([
    { word: 'there', start_time: 1.0, end_time: 1.4 },
    { word: 'bad', start_time: 2, end_time: 1 },
    { word: 'hi', start_time: 0.5, end_time: 0.9 },
    { word: '', start_time: 0, end_time: 1 },
  ]);
  assert.strictEqual(caps.length, 2);
  assert.strictEqual(caps[0].word, 'hi');
  assert.strictEqual(caps[1].word, 'there');
});

test('transcribeAudio uses the injected backend and rejects empty results', async () => {
  const fake = async () => [{ word: 'hello', start_time: 0, end_time: 0.5 }];
  const caps = await transcribeAudio('/tmp/narration.wav', { backend: fake });
  assert.strictEqual(caps[0].word, 'hello');
  await assert.rejects(() => transcribeAudio('/tmp/narration.wav', { backend: async () => [] }), /no usable word timings/);
});

test('whisper backend fails loudly with WHISPER_UNAVAILABLE when binary is missing', async () => {
  await assert.rejects(
    () => whisperCliBackend('/tmp/narration.wav', { whisperBin: '/nonexistent/whisper-xyz' }),
    (e) => e.code === 'WHISPER_UNAVAILABLE',
  );
});

test('parseWhisperCppWords groups token timings into words', () => {
  const json = {
    transcription: [{
      offsets: { from: 0, to: 1200 },
      text: ' And so, my fellow Americans',
      tokens: [
        { text: '[_BEG_]', offsets: { from: 0, to: 0 } },
        { text: ' And', offsets: { from: 320, to: 320 } },
        { text: ' so', offsets: { from: 330, to: 530 } },
        { text: ',', offsets: { from: 530, to: 540 } },
        { text: ' my', offsets: { from: 600, to: 700 } },
        { text: ' fellow', offsets: { from: 710, to: 1000 } },
        { text: ' Amer', offsets: { from: 1010, to: 1100 } },
        { text: 'icans', offsets: { from: 1100, to: 1200 } },
      ],
    }],
  };
  const words = parseWhisperCppWords(json);
  assert.deepStrictEqual(words.map((w) => w.word), ['And', 'so,', 'my', 'fellow', 'Americans']);
  assert.strictEqual(words[0].start_time, 0.32);
  assert.strictEqual(words[1].end_time, 0.54);
  assert.strictEqual(words[4].end_time, 1.2);
  // Segment-only fallback when tokens are absent.
  const segOnly = parseWhisperCppWords({ transcription: [{ text: 'hello world', offsets: { from: 0, to: 900 } }] });
  assert.deepStrictEqual(segOnly, [{ word: 'hello world', start_time: 0, end_time: 0.9 }]);
  assert.deepStrictEqual(parseWhisperCppWords({}), []);
});

test('whisper-cpp backend fails loudly when binary or model is missing', async () => {
  await assert.rejects(
    () => whisperCppBackend('/tmp/narration.wav', { whisperBin: '/nonexistent/whisper-cli-xyz', model: '/tmp/any-model.bin' }),
    (e) => e.code === 'WHISPER_UNAVAILABLE',
  );
  await assert.rejects(
    () => whisperCppBackend('/tmp/narration.wav', { whisperBin: 'whisper-cli', model: null }),
    (e) => e.code === 'WHISPER_UNAVAILABLE' && /model not found/.test(e.message),
  );
});

test('blender script builds blocky primitives and a GLB export', () => {
  const script = buildBlenderScript({
    outGlb: '/tmp/out.glb',
    buildings: [{ x: 0, z: -4, w: 2, h: 4, color: '#374151' }],
    characters: [{ id: 'metri', color: '#14b8a6' }],
  });
  assert.match(script, /primitive_cube_add/);
  assert.match(script, /export_scene\.gltf/);
  assert.match(script, /GLB/);
  assert.match(script, /char0_torso/);
});

test('mesh assessment flags holes, degenerate faces, and budget overruns', () => {
  assert.strictEqual(assessMeshReport({ watertight: true, degenerateFaces: 0, triangleCount: 100 }).ok, true);
  assert.strictEqual(assessMeshReport({ watertight: false }).ok, false);
  assert.strictEqual(assessMeshReport({ watertight: true, degenerateFaces: 2 }).ok, false);
  assert.strictEqual(assessMeshReport({ watertight: true, triangleCount: 200_000, polyBudget: 100_000 }).ok, false);
});

test('blender generation refuses honestly when the binary is unavailable', async () => {
  const result = await generateGlb({ buildings: [] }, '/tmp/should-not-exist.glb', { blenderBin: '/nonexistent/blender-xyz' });
  assert.strictEqual(result.available, false);
  assert.strictEqual(result.ok, undefined);
});

test('visual gate: no judge means unverified; judge verdicts drive pass/fail', async () => {
  const noJudge = await runVisualGate('/tmp/whatever.mp4', {});
  assert.strictEqual(noJudge.status, 'unverified');

  const bogusFfmpeg = await runVisualGate('/tmp/whatever.mp4', {
    judge: async () => ({ visibleCharacters: true, textReadable: true }),
    ffmpegBin: '/nonexistent/ffmpeg-xyz',
  });
  assert.strictEqual(bogusFfmpeg.status, 'unverified');

  assert.strictEqual(assessFrames([{ visibleCharacters: true, textReadable: true }]).passed, true);
  assert.strictEqual(assessFrames([{ visibleCharacters: false, textReadable: true }]).passed, false);
  assert.strictEqual(assessFrames([]).passed, false);
});
