// Free word-boundary TTS using Microsoft Edge TTS (msedge-tts).
// No API key required. Returns audio buffer + word timestamps for caption sync.

import { MsEdgeTTS } from 'msedge-tts';

export const EDGE_TTS_VOICES = {
  narrator: 'en-US-AriaNeural',
  critic: 'en-US-GuyNeural',
  alice: 'en-US-JennyNeural',
  bob: 'en-US-DavisNeural',
  charlie: 'en-US-JasonNeural',
};

/**
 * @typedef {Object} EdgeTTSResult
 * @property {Buffer} audioBuffer
 * @property {Array<{text: string, start: number, end: number}>} words - seconds
 * @property {number} duration - seconds
 * @property {string} voice
 */

/**
 * Synthesize speech via Edge TTS.
 * @param {Object} opts
 * @param {string} opts.text
 * @param {keyof typeof EDGE_TTS_VOICES} [opts.voiceId]
 * @param {string} [opts.rate]
 * @param {string} [opts.volume]
 * @param {string} [opts.pitch]
 * @returns {Promise<EdgeTTSResult>}
 */
export async function synthesizeEdgeTTS({
  text,
  voiceId = 'narrator',
  rate = '+0%',
  volume = '+0%',
  pitch = '+0Hz',
} = {}) {
  if (!text || typeof text !== 'string') throw new Error('text required');
  const voice = EDGE_TTS_VOICES[voiceId] ?? EDGE_TTS_VOICES.narrator;

  const tts = new MsEdgeTTS();
  tts.setMetadata({ voice, rate, volume, pitch });

  const chunks = [];
  const wordBoundaries = [];

  const { audioStream } = tts.stream(text);
  for await (const chunk of audioStream) {
    if (chunk.type === 'audio') {
      chunks.push(chunk.data);
    } else if (chunk.type === 'WordBoundary') {
      // offset/duration in 100-nanosecond ticks (10^7 per second)
      wordBoundaries.push({
        text: chunk.data.text,
        offset: chunk.data.offset,
        duration: chunk.data.duration,
      });
    }
  }

  const audioBuffer = Buffer.concat(chunks);
  const words = wordBoundaries.map((w) => ({
    text: w.text.trim(),
    start: w.offset / 1e7,
    end: (w.offset + w.duration) / 1e7,
  }));

  const duration = words.length > 0
    ? words[words.length - 1].end
    : audioBuffer.length / 32000; // rough fallback

  return { audioBuffer, words, duration, voice };
}

export async function synthesizeEdgeTTSToFile({
  text,
  voiceId = 'narrator',
  outputPath,
  rate = '+0%',
  volume = '+0%',
  pitch = '+0Hz',
} = {}) {
  const result = await synthesizeEdgeTTS({ text, voiceId, rate, volume, pitch });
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
