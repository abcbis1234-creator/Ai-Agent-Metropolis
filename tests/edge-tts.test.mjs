import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EDGE_TTS_VOICES,
  msToFrames,
  parseEdgeMetadata,
  resolveEdgeVoice,
  synthesizeEdgeTTS,
  wordsToCaptionData,
} from '../lib/studio/edge-tts.mjs';

// Shape emitted by msedge-tts 2.x metadataStream chunks (verified live):
// { "Metadata": [ { "Type": "WordBoundary", "Data": { "Offset": ticks, "Duration": ticks, "text": { "Text": "..." } } } ] }
const chunk = (entries) => JSON.stringify({ Metadata: entries });
const word = (text, offsetTicks, durationTicks) => ({
  Type: 'WordBoundary',
  Data: { Offset: offsetTicks, Duration: durationTicks, text: { Text: text, Length: text.length, BoundaryType: 'WordBoundary' } },
});

test('parseEdgeMetadata reads word boundaries split across chunks and ignores other events', () => {
  const raw = [
    chunk([word('POV:', 900000, 4600000), { Type: 'SentenceBoundary', Data: { Offset: 0, Duration: 1000 } }]),
    'noise between chunks\n',
    chunk([word('the', 6800000, 700000), word('easiest', 7700000, 3900000)]),
  ].join('');
  assert.deepEqual(parseEdgeMetadata(raw), [
    { text: 'POV:', start: 0.09, end: 0.55 },
    { text: 'the', start: 0.68, end: 0.75 },
    { text: 'easiest', start: 0.77, end: 1.16 },
  ]);
});

test('parseEdgeMetadata tolerates string text, missing fields and malformed JSON', () => {
  const raw = [
    '{not json',
    chunk([
      { Type: 'WordBoundary', Data: { Offset: 10000000, Duration: 2000000, text: 'plain' } },
      { Type: 'WordBoundary', Data: { Offset: 0, Duration: 0, text: { Text: '   ' } } },
      { Type: 'WordBoundary', Data: {} },
    ]),
  ].join('\n');
  assert.deepEqual(parseEdgeMetadata(raw), [{ text: 'plain', start: 1, end: 1.2 }]);
  assert.deepEqual(parseEdgeMetadata(''), []);
});

test('resolveEdgeVoice maps aliases, passes through ShortNames and falls back to narrator', () => {
  assert.equal(EDGE_TTS_VOICES.narrator, 'en-US-AriaNeural');
  assert.equal(EDGE_TTS_VOICES.hype, 'en-US-GuyNeural');
  assert.equal(EDGE_TTS_VOICES.story, 'en-US-AndrewNeural');
  assert.equal(resolveEdgeVoice(), 'en-US-AriaNeural');
  assert.equal(resolveEdgeVoice('narrator'), 'en-US-AriaNeural');
  assert.equal(resolveEdgeVoice('hype'), 'en-US-GuyNeural');
  assert.equal(resolveEdgeVoice('story'), 'en-US-AndrewNeural');
  assert.equal(resolveEdgeVoice('en-US-AriaNeural'), 'en-US-AriaNeural');
  assert.equal(resolveEdgeVoice('en-GB-SoniaNeural'), 'en-GB-SoniaNeural');
  assert.equal(resolveEdgeVoice('not-a-voice'), 'en-US-AriaNeural');
});

test('synthesizeEdgeTTS validates its input before touching the network', async () => {
  await assert.rejects(() => synthesizeEdgeTTS({}), /text required/);
  await assert.rejects(() => synthesizeEdgeTTS({ text: '' }), /text required/);
  await assert.rejects(() => synthesizeEdgeTTS({ text: 42 }), /text required/);
});

test('frame + caption timing helpers convert seconds consistently', () => {
  assert.equal(msToFrames(0, 30), 0);
  assert.equal(msToFrames(90, 30), 3);
  assert.equal(msToFrames(1000, 30), 30);
  assert.equal(msToFrames(550, 30), 17);
  assert.equal(msToFrames(3661.236, 30), 110);
  assert.deepEqual(
    wordsToCaptionData([{ text: 'POV:', start: 0.09, end: 0.55 }, { text: 'Roblox', start: 1.5, end: 1.96 }], 30),
    [
      { text: 'POV:', startFrame: 3, endFrame: 17 },
      { text: 'Roblox', startFrame: 45, endFrame: 59 },
    ],
  );
});

// Live network check; enable with SHORTS_LIVE_TTS=1 (e.g. `SHORTS_LIVE_TTS=1 node --test tests/edge-tts.test.mjs`).
test('live Edge TTS returns audio and word boundaries', { skip: process.env.SHORTS_LIVE_TTS !== '1' }, async () => {
  const result = await synthesizeEdgeTTS({
    text: 'POV: the easiest obby in Roblox.',
    voiceId: 'hype',
    rate: 1.45,
    pitch: '+3Hz',
  });
  assert.equal(result.voice, 'en-US-GuyNeural');
  assert.ok(result.audioBuffer.length > 1000, 'audio payload present');
  assert.ok(result.words.length >= 5, `expected word boundaries, got ${result.words.length}`);
  assert.equal(result.words[0].text.toUpperCase().replace(/[^A-Z]/g, ''), 'POV');
  assert.ok(result.words[0].start >= 0 && result.words[0].end > result.words[0].start);
  for (let i = 1; i < result.words.length; i++) {
    assert.ok(result.words[i].start >= result.words[i - 1].start, 'word starts are ordered');
    assert.ok(result.words[i].end >= result.words[i].start);
  }
  const last = result.words[result.words.length - 1];
  assert.ok(Math.abs(result.duration - last.end) < 1e-6);
  assert.ok(last.end > 0.8 && last.end < 5, `unexpected speech duration ${last.end}s`);
});
