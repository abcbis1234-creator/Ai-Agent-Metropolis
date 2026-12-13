import { test } from 'node:test';
import assert from 'node:assert';
import { captionsFromWords, transcribeAudio, whisperCliBackend } from '../lib/video/story/transcribe.mjs';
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
