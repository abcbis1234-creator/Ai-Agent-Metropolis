// Free word-boundary TTS using Microsoft Edge TTS (msedge-tts).
// No API key required. Returns audio buffer + word timestamps for caption sync.
//
// msedge-tts 2.x API (the version package.json installs):
//   await tts.setMetadata(voiceName, OUTPUT_FORMAT, { wordBoundaryEnabled })
//   const { audioStream, metadataStream } = tts.toStream(text, { rate, pitch, volume })
//   metadata arrives as JSON chunks: { Metadata: [{ Type, Data: {...} }] }
//
// The previous implementation called `tts.stream()` and
// `setMetadata({ voice, ... })` from msedge-tts 1.x; on 2.x it threw
// "tts.stream is not a function". Fixed and covered by tests/edge-tts.test.mjs.

import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export const EDGE_TTS_VOICES = {
  narrator: 'en-US-AriaNeural',
  critic: 'en-US-GuyNeural',
  alice: 'en-US-JennyNeural',
  bob: 'en-US-DavisNeural',
  charlie: 'en-US-JasonNeural',
  // Shorts / high-energy reads
  hype: 'en-US-GuyNeural',
  story: 'en-US-AndrewNeural',
};

export const EDGE_TTS_FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3;

/** Resolve a voice alias ("narrator", "hype") or a full ShortName ("en-US-GuyNeural"). */
export function resolveEdgeVoice(voiceId = 'narrator') {
  if (typeof voiceId === 'string' && /^[a-z]{2}-[A-Z]{2}-[A-Za-z]+Neural$/.test(voiceId)) return voiceId;
  return EDGE_TTS_VOICES[voiceId] ?? EDGE_TTS_VOICES.narrator;
}

function escapeSsml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Parse the metadata stream chunks emitted by msedge-tts 2.x into word timings.
 * Offsets/durations are in 100-nanosecond ticks (10^7 per second).
 * @returns {{text:string,start:number,end:number}[]}
 */
export function parseEdgeMetadata(raw) {
  const words = [];
  for (const m of String(raw).matchAll(/\{\s*"Metadata":\s*\[([\s\S]*?)\]\s*\}/g)) {
    let entries;
    try { entries = JSON.parse(`[${m[1]}]`); } catch { continue; }
    for (const e of entries) {
      if (e?.Type !== 'WordBoundary') continue;
      const d = e.Data ?? {};
      const text = String(d.text?.Text ?? d.text ?? '').trim();
      if (!text) continue;
      const start = Number(d.Offset ?? 0) / 1e7;
      const end = (Number(d.Offset ?? 0) + Number(d.Duration ?? 0)) / 1e7;
      words.push({ text, start: +start.toFixed(4), end: +end.toFixed(4) });
    }
  }
  return words;
}

/**
 * @typedef {Object} EdgeTTSResult
 * @property {Buffer} audioBuffer
 * @property {Array<{text: string, start: number, end: number}>} words - seconds
 * @property {number} duration - seconds (end of the last word)
 * @property {string} voice
 */

/**
 * Synthesize speech via Edge TTS.
 * @param {Object} opts
 * @param {string} opts.text
 * @param {keyof typeof EDGE_TTS_VOICES|string} [opts.voiceId]
 * @param {string} [opts.voice] full ShortName; overrides voiceId
 * @param {string|number} [opts.rate] msedge-tts prosody (e.g. 1.14, '+14%', 'default')
 * @param {string|number} [opts.volume]
 * @param {string} [opts.pitch] e.g. '+3Hz', '+2st', 'high'
 * @param {number} [opts.timeoutMs]
 * @returns {Promise<EdgeTTSResult>}
 */
export async function synthesizeEdgeTTS({
  text,
  voiceId = 'narrator',
  voice,
  rate = '+0%',
  volume = '+0%',
  pitch = '+0Hz',
  timeoutMs = 60000,
} = {}) {
  if (!text || typeof text !== 'string') throw new Error('text required');
  const voiceName = resolveEdgeVoice(voice ?? voiceId);
  const tts = new MsEdgeTTS();
  const timer = setTimeout(() => { try { tts.close(); } catch { /* already closed */ } }, timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    await tts.setMetadata(voiceName, EDGE_TTS_FORMAT, {
      wordBoundaryEnabled: true,
      sentenceBoundaryEnabled: false,
    });
    const { audioStream, metadataStream } = tts.toStream(escapeSsml(text), { rate, volume, pitch });
    const audioChunks = [];
    const metaChunks = [];

    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => { if (!settled) { settled = true; fn(value); } };
      audioStream.on('data', (d) => audioChunks.push(Buffer.from(d)));
      audioStream.on('error', (err) => finish(reject, err instanceof Error ? err : new Error(String(err))));
      audioStream.on('end', () => finish(resolve));
      audioStream.on('close', () => finish(resolve));
      metadataStream?.on('data', (d) => metaChunks.push(Buffer.from(d)));
      metadataStream?.on('error', () => { /* words are best-effort */ });
    });

    const audioBuffer = Buffer.concat(audioChunks);
    if (!audioBuffer.length) throw new Error('Edge TTS returned no audio');
    const words = parseEdgeMetadata(Buffer.concat(metaChunks).toString('utf8'));
    const duration = words.length
      ? words[words.length - 1].end
      : Math.max(0.2, audioBuffer.length / 6000); // 48 kbps MP3 fallback estimate

    return { audioBuffer, words, duration, voice: voiceName };
  } finally {
    clearTimeout(timer);
    try { tts.close(); } catch { /* already closed */ }
  }
}

export async function synthesizeEdgeTTSToFile({
  text,
  voiceId = 'narrator',
  voice,
  outputPath,
  rate = '+0%',
  volume = '+0%',
  pitch = '+0Hz',
}) {
  const result = await synthesizeEdgeTTS({ text, voiceId, voice, rate, volume, pitch });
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
