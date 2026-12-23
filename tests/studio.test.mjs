import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSpeechChoice, voiceStatus, resolveVoice, voiceCacheKey } from '../lib/studio/voice-engine.mjs';
import { validateShotRange, shotFrameRange, frameToSample, shotHash, shotCache } from '../lib/studio/shots.mjs';

test('voice-engine: validateSpeechChoice', () => {
  for (const c of ['none', 'recorded', 'edge-tts', 'kokoro']) assert.equal(validateSpeechChoice(c), c);
  assert.throws(() => validateSpeechChoice('auto'), /invalid speech choice/);
  assert.throws(() => validateSpeechChoice(null), /invalid speech choice/);
});

test('voice-engine: voiceStatus none = draft marker', () => {
  const s = voiceStatus('none');
  assert.equal(s.enabled, false);
  assert.equal(s.draftMarker, 'silent-draft');
  const s2 = voiceStatus('recorded');
  assert.equal(s2.enabled, true);
  assert.equal(s2.draftMarker, null);
});

test('voice-engine: resolveVoice none', async () => {
  const r = await resolveVoice({ choice: 'none' });
  assert.equal(r.choice, 'none');
  assert.equal(r.audioPath, null);
  assert.equal(r.draftMarker, 'silent-draft');
});

test('voice-engine: resolveVoice edge-tts requires text', async () => {
  await assert.rejects(() => resolveVoice({ choice: 'edge-tts' }), /requires text/);
});

test('voice-engine: resolveVoice edge-tts validates choice first', async () => {
  await assert.rejects(() => resolveVoice({ choice: 'bad', text: 'x' }), /invalid speech choice/);
});

test('voice-engine: resolveVoice recorded missing file throws', async () => {
  await assert.rejects(() => resolveVoice({ choice: 'recorded', audioPath: '/tmp/no-such-file.wav' }), /not found/);
});

test('voice-engine: resolveVoice kokoro throws', async () => {
  await assert.rejects(() => resolveVoice({ choice: 'kokoro' }), /external worker/);
});

test('voice-engine: voiceCacheKey deterministic', () => {
  const k1 = voiceCacheKey({ text: 'hi', voiceId: 'narrator', choice: 'edge-tts' });
  const k2 = voiceCacheKey({ text: 'hi', voiceId: 'narrator', choice: 'edge-tts' });
  assert.equal(k1, k2);
  assert.notEqual(k1, voiceCacheKey({ text: 'bye', voiceId: 'narrator', choice: 'edge-tts' }));
});

test('shots: validateShotRange valid', () => {
  const r = validateShotRange({ start: 0, endExclusive: 90 }, 2880);
  assert.equal(r.ok, true);
  assert.equal(r.frameCount, 90);
});

test('shots: validateShotRange invalid', () => {
  const r = validateShotRange({ start: 100, endExclusive: 50 }, 2880);
  assert.equal(r.ok, false);
  assert.ok(r.errors.length > 0);
  const r2 = validateShotRange({ start: 0, endExclusive: 3000 }, 2880);
  assert.equal(r2.ok, false);
});

test('shots: shotFrameRange inclusive start, exclusive end', () => {
  const frames = shotFrameRange({ start: 156, endExclusive: 246 });
  assert.equal(frames.length, 90);
  assert.equal(frames[0], 156);
  assert.equal(frames[89], 245);
});

test('shots: frameToSample', () => {
  // frame 156 at 30fps, 48000Hz => sample 249600
  assert.equal(frameToSample(156, 30, 48000), 249600);
});

test('shots: shotHash deterministic', () => {
  const h1 = shotHash({ rigId: 'tavi-v1', frameRange: [0, 90] });
  const h2 = shotHash({ rigId: 'tavi-v1', frameRange: [0, 90] });
  assert.equal(h1, h2);
  assert.notEqual(h1, shotHash({ rigId: 'tavi-v2', frameRange: [0, 90] }));
});

test('shots: shotCache set/get/has', () => {
  shotCache.clear();
  assert.equal(shotCache.size(), 0);
  shotCache.set('abc', { frame: 0 });
  assert.equal(shotCache.has('abc'), true);
  assert.equal(shotCache.get('abc').frame, 0);
  assert.equal(shotCache.size(), 1);
  shotCache.clear();
  assert.equal(shotCache.size(), 0);
});
