import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchCharacter,
  fetchAnimation,
  generateVoice,
  generateCaptions,
  VOICEBOX_VOICES,
} from '../lib/studio/free-assets.mjs';

test('free-assets: fetchCharacter rejects missing query', async () => {
  await assert.rejects(() => fetchCharacter({ query: undefined }), /query required/);
});

test('free-assets: fetchCharacter returns fallback when paprika3d unavailable', async () => {
  const result = await fetchCharacter({ query: 'humanoid knight', license: 'cc0' });
  assert.equal(result.provider, 'paprika3d-fallback');
  assert.equal(result.query, 'humanoid knight');
  assert.equal(result.license, 'cc0');
  assert.equal(result.glb_url, null);
  assert.equal(result.character_id, 'humanoid-knight');
  assert.ok(result.error);
});

test('free-assets: fetchAnimation rejects missing clipName', async () => {
  await assert.rejects(() => fetchAnimation({ clipName: undefined }), /clipName required/);
});

test('free-assets: fetchAnimation returns fallback when retarget unavailable', async () => {
  const result = await fetchAnimation({ clipName: 'idle', targetRig: 'r6' });
  assert.equal(result.provider, '@three-ws/retarget-fallback');
  assert.equal(result.clip_name, 'idle');
  assert.equal(result.target_rig, 'r6');
  assert.equal(result.animation_url, null);
  assert.ok(result.error);
});

test('free-assets: generateVoice rejects missing text', async () => {
  await assert.rejects(() => generateVoice({}), /text required/);
});

test('free-assets: generateVoice returns fallback when Voicebox unavailable', async () => {
  const result = await generateVoice({ text: 'Hello world', voiceId: 'narrator' });
  assert.equal(result.provider, 'voicebox-fallback');
  assert.equal(result.voice, 'narrator');
  assert.equal(result.audio_url, null);
  assert.equal(result.text, 'Hello world');
  assert.ok(result.duration_ms > 0);
  assert.ok(result.error);
});

test('free-assets: generateVoice maps known voice IDs', async () => {
  const result = await generateVoice({ text: 'test', voiceId: 'critic' });
  assert.equal(result.voice, 'critic');
  const result2 = await generateVoice({ text: 'test', voiceId: 'alice' });
  assert.equal(result2.voice, 'alice');
});

test('free-assets: VOICEBOX_VOICES includes narrator, critic, alice, bob, charlie', () => {
  assert.ok(VOICEBOX_VOICES.narrator);
  assert.ok(VOICEBOX_VOICES.critic);
  assert.ok(VOICEBOX_VOICES.alice);
  assert.ok(VOICEBOX_VOICES.bob);
  assert.ok(VOICEBOX_VOICES.charlie);
});

test('free-assets: generateCaptions rejects missing audio_path and words', async () => {
  await assert.rejects(() => generateCaptions({}), /audio_path or words array required/);
});

test('free-assets: generateCaptions returns fallback when wordcaps unavailable', async () => {
  const result = await generateCaptions({
    words: [{ word: 'hello', start_frame: 0, end_frame: 30 }],
  });
  assert.equal(result.provider, 'wordcaps-fallback');
  assert.equal(result.captions.length, 1);
  assert.equal(result.captions[0].word, 'hello');
  assert.ok(result.error);
});

test('free-assets: generateCaptions with audio_path returns fallback when service unavailable', async () => {
  const result = await generateCaptions({ audioPath: '/tmp/test.wav' });
  assert.equal(result.provider, 'wordcaps-fallback');
  assert.equal(result.captions.length, 0);
  assert.ok(result.error);
});
