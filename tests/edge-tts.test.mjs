import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EDGE_OUTPUT_FORMAT,
  parseEdgeMetadata,
  synthesizeEdgeTTS,
  synthesizeEdgeTTSToFile,
} from '../lib/studio/edge-tts.mjs';

const doc = (items) => JSON.stringify({ Metadata: items });
const boundary = (text, offset, duration) => ({
  Type: 'WordBoundary',
  Data: { Offset: offset, Duration: duration, text: { Text: text, Length: text.length, BoundaryType: 'WordBoundary' } },
});

test('parseEdgeMetadata reads back-to-back metadata documents into second timings', () => {
  const raw = [
    doc([boundary('Wait', 1000000, 5000000)]),
    doc([
      { Type: 'SentenceBoundary', Data: { Offset: 0, Duration: 10000000, text: { Text: 'Wait go.' } } },
      boundary('go.', 6000000, 4000000),
    ]),
    '{"Metadata":[{"Type":"WordBoundary","Data":{"Offset":10000000,"Duration":2500000,"text":{"Text":"ready"}}}]}',
  ].join('\n');
  const words = parseEdgeMetadata(raw);
  assert.deepEqual(words, [
    { text: 'Wait', start: 0.1, end: 0.6 },
    { text: 'go.', start: 0.6, end: 1.0 },
    { text: 'ready', start: 1.0, end: 1.25 },
  ]);
});

test('parseEdgeMetadata tolerates truncated or malformed documents and missing fields', () => {
  const raw = [
    doc([boundary('Hi', 0, 2000000)]),
    '{"Metadata":[{"Type":"WordBoundary",', // truncated stream tail
    doc([
      { Type: 'WordBoundary', Data: { Offset: 3000000, Duration: 0, text: { Text: 'zero' } } },
      { Type: 'WordBoundary', Data: { Offset: 'nope', Duration: 100, text: { Text: 'bad' } } },
      { Type: 'WordBoundary', Data: { Offset: 4000000, Duration: 1000000, text: { Text: '  ' } } },
    ]),
  ].join('');
  assert.deepEqual(parseEdgeMetadata(raw), [{ text: 'Hi', start: 0, end: 0.2 }]);
  assert.deepEqual(parseEdgeMetadata(''), []);
  assert.deepEqual(parseEdgeMetadata(null), []);
});

class FakeEngine {
  constructor({ audio = [Buffer.from([1, 2, 3])], metadata = '' } = {}) {
    this.audio = audio;
    this.metadata = metadata;
    this.calls = [];
    this.closed = false;
  }
  async setMetadata(...args) { this.calls.push(['setMetadata', ...args]); }
  async toStream(text, options) {
    this.calls.push(['toStream', text, options]);
    const chunks = [];
    for (let i = 0; i < this.metadata.length; i += 37) chunks.push(Buffer.from(this.metadata.slice(i, i + 37)));
    return { audioStream: Readable.from(this.audio), metadataStream: Readable.from(chunks) };
  }
  close() { this.closed = true; }
}

test('synthesizeEdgeTTS uses the msedge-tts 2.x API and returns word-boundary words', async () => {
  const metadata = [
    doc([boundary('Wait', 1000000, 5000000)]),
    doc([boundary('go', 6000000, 4000000)]),
  ].join('');
  const engine = new FakeEngine({ audio: [Buffer.from([1, 2]), Buffer.from([3])], metadata });
  const result = await synthesizeEdgeTTS({ text: 'Wait go', voiceId: 'critic', rate: '+5%', engine });
  assert.equal(result.voice, 'en-US-GuyNeural');
  assert.deepEqual(result.audioBuffer, Buffer.from([1, 2, 3]));
  assert.deepEqual(result.words, [
    { text: 'Wait', start: 0.1, end: 0.6 },
    { text: 'go', start: 0.6, end: 1.0 },
  ]);
  assert.equal(result.duration, 1.0);
  assert.equal(engine.closed, true);
  const [set] = engine.calls;
  assert.equal(set[0], 'setMetadata');
  assert.equal(set[1], 'en-US-GuyNeural');
  assert.equal(set[2], EDGE_OUTPUT_FORMAT);
  assert.deepEqual(set[3], { wordBoundaryEnabled: true });
  assert.deepEqual(engine.calls[1], ['toStream', 'Wait go', { rate: '+5%', volume: '+0%', pitch: '+0Hz' }]);
});

test('synthesizeEdgeTTS refuses audio without word boundaries or empty audio', async () => {
  await assert.rejects(
    () => synthesizeEdgeTTS({ text: 'Wait', engine: new FakeEngine({ metadata: '' }) }),
    /no word boundaries/,
  );
  await assert.rejects(
    () => synthesizeEdgeTTS({ text: 'Wait', engine: new FakeEngine({ audio: [], metadata: doc([boundary('Wait', 0, 100)]) }) }),
    /no audio/,
  );
  await assert.rejects(() => synthesizeEdgeTTS({ text: '   ' }), /text required/);
});

test('synthesizeEdgeTTS settles when the metadata stream is destroyed with close (msedge-tts 2.x)', async () => {
  // msedge-tts 2.x destroys metadataStream after audio completes; it emits
  // 'close' and never 'end'. Reading must not hang.
  class CloseOnlyMetadataEngine extends FakeEngine {
    async toStream(text, options) {
      this.calls.push(['toStream', text, options]);
      const audioStream = new Readable({ read() {} });
      const metadataStream = new Readable({ read() {} });
      setTimeout(() => {
        metadataStream.push(this.metadata);
        audioStream.push(Buffer.from('mp3'));
        audioStream.push(null);
        // audioStream close normally destroys metadataStream
        audioStream.once('close', () => metadataStream.destroy());
      }, 0);
      return { audioStream, metadataStream };
    }
  }
  const metadata = doc([boundary('Wait', 1000000, 5000000)]);
  const engine = new CloseOnlyMetadataEngine({ metadata });
  const result = await synthesizeEdgeTTS({ text: 'Wait', engine });
  assert.equal(result.audioBuffer.toString(), 'mp3');
  assert.deepEqual(result.words, [{ text: 'Wait', start: 0.1, end: 0.6 }]);
  assert.equal(engine.closed, true);
});

test('synthesizeEdgeTTSToFile writes the synthesized buffer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'edge-tts-'));
  try {
    const outputPath = join(dir, 'nested', 'voice.mp3');
    const engine = new FakeEngine({
      audio: [Buffer.from('mp3-bytes')],
      metadata: doc([boundary('Hello', 0, 5000000)]),
    });
    const result = await synthesizeEdgeTTSToFile({ text: 'Hello', outputPath, engine });
    assert.equal(result.voice, 'en-US-AriaNeural');
    assert.equal(await readFile(outputPath, 'utf8'), 'mp3-bytes');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
