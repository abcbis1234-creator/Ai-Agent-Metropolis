// Free word-boundary TTS using Microsoft Edge TTS (msedge-tts).
// No API key required. Returns audio buffer + word timestamps for caption sync.

import { Communicate } from 'msedge-tts';

export const EDGE_TTS_VOICES = {
  narrator: 'en-US-AriaNeural',
  critic: 'en-US-GuyNeural',
  alice: 'en-US-JennyNeural',
  bob: 'en-US-DavisNeural',
  charlie: 'en-US-JasonNeural',
};

export interface EdgeTTSResult {
  audioBuffer: Buffer;
  words: Array<{
    text: string;
    start: number; // seconds
    end: number;   // seconds
  }>;
  duration: number; // seconds
  voice: string;
}

export async function synthesizeEdgeTTS({
  text,
  voiceId = 'narrator',
  rate = '+0%',
  volume = '+0%',
  pitch = '+0Hz',
}: {
  text: string;
  voiceId?: keyof typeof EDGE_TTS_VOICES;
  rate?: string;
  volume?: string;
  pitch?: string;
} = {}): Promise<EdgeTTSResult> {
  if (!text || typeof text !== 'string') throw new Error('text required');
  const voice = EDGE_TTS_VOICES[voiceId] ?? EDGE_TTS_VOICES.narrator;

  const communicate = new Communicate(text, voice, {
    rate,
    volume,
    pitch,
  });

  const chunks: Buffer[] = [];
  const wordBoundaries: Array<{ text: string; offset: number; duration: number }> = [];

  for await (const chunk of communicate.stream()) {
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

  // Estimate duration from last word or audio length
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
}: {
  text: string;
  voiceId?: keyof typeof EDGE_TTS_VOICES;
  outputPath: string;
  rate?: string;
  volume?: string;
  pitch?: string;
} = {}): Promise<EdgeTTSResult> {
  const result = await synthesizeEdgeTTS({ text, voiceId, rate, volume, pitch });
  const { writeFile, mkdir } = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, result.audioBuffer);
  return result;
}

export function msToFrames(ms: number, fps = 30): number {
  return Math.round((ms / 1000) * fps);
}

export function wordsToCaptionData(words: EdgeTTSResult['words'], fps = 30) {
  return words.map((w) => ({
    text: w.text,
    startFrame: msToFrames(w.start * 1000, fps),
    endFrame: msToFrames(w.end * 1000, fps),
  }));
}