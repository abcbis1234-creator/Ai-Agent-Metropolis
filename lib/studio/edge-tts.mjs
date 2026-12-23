// Free word-boundary TTS using Microsoft Edge TTS (msedge-tts 2.x).
// No API key required. Returns the audio plus word timestamps (seconds) that
// the story timeline consumes. Missing boundaries are an error — timings are
// never fabricated.

import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export const EDGE_TTS_VOICES = {
  narrator: 'en-US-AriaNeural',
  critic: 'en-US-GuyNeural',
  alice: 'en-US-JennyNeural',
  bob: 'en-US-DavisNeural',
  charlie: 'en-US-JasonNeural',
};

export const EDGE_OUTPUT_FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3;

/**
 * Parse the metadata stream emitted by msedge-tts 2.x.
 * It is one or more back-to-back JSON documents shaped like:
 *   {"Metadata":[{"Type":"WordBoundary","Data":{"Offset":1000000,
 *     "Duration":5375000,"text":{"Text":"Wait"}}}]}
 * Offsets and durations are in 100-nanosecond ticks (10^7 per second).
 * @param {string} raw
 * @returns {Array<{text: string, start: number, end: number}>}
 */
export function parseEdgeMetadata(raw) {
  const text = String(raw ?? '');
  const docs = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        docs.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  const words = [];
  for (const doc of docs) {
    let parsed;
    try { parsed = JSON.parse(doc); } catch { continue; }
    for (const item of parsed?.Metadata ?? []) {
      if (item?.Type !== 'WordBoundary') continue;
      const d = item.Data ?? {};
      const rawWord = d.text && typeof d.text === 'object' ? d.text.Text : d.text;
      const word = String(rawWord ?? '').trim();
      const offset = Number(d.Offset);
      const dur = Number(d.Duration);
      if (!word || !Number.isFinite(offset) || !Number.isFinite(dur) || offset < 0 || dur <= 0) continue;
      words.push({ text: word, start: offset / 1e7, end: (offset + dur) / 1e7 });
    }
  }
  words.sort((a, b) => a.start - b.start);
  return words;
}

// msedge-tts 2.x ends the audio stream with `end` but destroys the metadata
// stream with `close` (no `end`) once synthesis completes, so settle on either.
function readStream(stream, onChunk) {
  return new Promise((resolve, reject) => {
    if (!stream) { resolve(); return; }
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(); } };
    stream.on('data', onChunk);
    stream.on('error', (e) => { if (!settled) { settled = true; reject(e); } });
    stream.on('end', finish);
    stream.on('close', finish);
  });
}

/**
 * Synthesize speech via Edge TTS.
 * @param {Object} opts
 * @param {string} opts.text
 * @param {keyof typeof EDGE_TTS_VOICES} [opts.voiceId]
 * @param {string} [opts.voice] explicit Edge voice short-name (overrides voiceId)
 * @param {string} [opts.rate]
 * @param {string} [opts.volume]
 * @param {string} [opts.pitch]
 * @param {object} [opts.engine] injectable msedge-tts compatible client (tests)
 * @returns {Promise<{audioBuffer: Buffer, words: Array<{text: string, start: number, end: number}>, duration: number, voice: string}>}
 */
export async function synthesizeEdgeTTS({
  text,
  voiceId = 'narrator',
  voice: explicitVoice = null,
  rate = '+0%',
  volume = '+0%',
  pitch = '+0Hz',
  engine = null,
} = {}) {
  if (!text || typeof text !== 'string' || !text.trim()) throw new Error('text required');
  const voice = explicitVoice || EDGE_TTS_VOICES[voiceId] || EDGE_TTS_VOICES.narrator;
  const tts = engine ?? new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, EDGE_OUTPUT_FORMAT, { wordBoundaryEnabled: true });
    const streams = await tts.toStream(text, { rate, volume, pitch });
    const audioStream = streams?.audioStream;
    const metadataStream = streams?.metadataStream ?? null;
    if (!audioStream) throw new Error('Edge TTS returned no audio stream');
    const audioChunks = [];
    let metadata = '';
    await Promise.all([
      readStream(audioStream, (chunk) => audioChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))),
      readStream(metadataStream, (chunk) => { metadata += chunk.toString(); }),
    ]);
    const audioBuffer = Buffer.concat(audioChunks);
    if (!audioBuffer.length) throw new Error('Edge TTS returned no audio');
    const words = parseEdgeMetadata(metadata);
    if (!words.length) throw new Error('Edge TTS returned no word boundaries; refusing to fabricate timings');
    return { audioBuffer, words, duration: words[words.length - 1].end, voice };
  } finally {
    try { tts.close?.(); } catch { /* already closed */ }
  }
}

export async function synthesizeEdgeTTSToFile({
  text,
  voiceId = 'narrator',
  voice = null,
  outputPath,
  rate = '+0%',
  volume = '+0%',
  pitch = '+0Hz',
  engine = null,
} = {}) {
  if (!outputPath) throw new Error('outputPath required');
  const result = await synthesizeEdgeTTS({ text, voiceId, voice, rate, volume, pitch, engine });
  const { writeFile, mkdir } = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, result.audioBuffer);
  return result;
}

export function msToFrames(ms, fps = 30) {
  return Math.round((ms / 1000) * fps);
}

export function wordsToCaptionData(words, fps = 30) {
  return words.map((w) => ({
    text: w.text,
    startFrame: msToFrames(w.start * 1000, fps),
    endFrame: msToFrames(w.end * 1000, fps),
  }));
}
