// Real narration pipeline for the 3D Story Engine.
//
// Each shot is synthesized with Edge TTS (msedge-tts returns audio + word
// boundaries), the MP3 segments are concatenated, and shots/captions/lights
// are re-timed to the spoken word boundaries through timeEpisode. No timings
// are fabricated: missing word boundaries or undecodable audio throw.

import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { synthesizeEdgeTTS, EDGE_TTS_VOICES } from '../../studio/edge-tts.mjs';
import { timeEpisode } from './narration.mjs';
import { validateEpisode } from './schema.mjs';

// Trailing hold after the last spoken word so the final frame is not cut off.
export const NARRATION_TAIL_SECONDS = 0.5;

const V1_L3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const V2_L3_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const SAMPLE_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/**
 * Duration of an MPEG Layer III buffer in seconds, computed from its frame
 * headers. msedge-tts emits 24 kHz mono MPEG-2 Layer III (576 samples per
 * frame). Returns 0 when the buffer contains no decodable frames.
 * @param {Buffer|Uint8Array} buffer
 * @returns {number}
 */
export function mp3DurationSeconds(buffer) {
  if (!buffer || typeof buffer.length !== 'number' || buffer.length < 4) return 0;
  let i = 0;
  // Skip an ID3v2 tag if present.
  if (buffer.length >= 10 && buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) {
    const size = ((buffer[6] & 0x7f) << 21) | ((buffer[7] & 0x7f) << 14) | ((buffer[8] & 0x7f) << 7) | (buffer[9] & 0x7f);
    i = 10 + size;
  }
  let seconds = 0;
  while (i + 4 <= buffer.length) {
    if (buffer[i] !== 0xff || (buffer[i + 1] & 0xe0) !== 0xe0) { i++; continue; }
    const version = (buffer[i + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    const layer = (buffer[i + 1] >> 1) & 3; // 1 = Layer III
    const bitrateIdx = (buffer[i + 2] >> 4) & 15;
    const rateIdx = (buffer[i + 2] >> 2) & 3;
    const pad = (buffer[i + 2] >> 1) & 1;
    if (version === 1 || layer !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || rateIdx === 3) { i++; continue; }
    const bitrate = (version === 3 ? V1_L3_BITRATES : V2_L3_BITRATES)[bitrateIdx] * 1000;
    const sampleRate = SAMPLE_RATES[version][rateIdx];
    const frameLen = Math.floor((version === 3 ? 144 : 72) * bitrate / sampleRate) + pad;
    if (frameLen < 24 || i + frameLen > buffer.length) { i++; continue; }
    seconds += (version === 3 ? 1152 : 576) / sampleRate;
    i += frameLen;
  }
  return seconds;
}

// Voice for a shot: explicit override, else the speaking character's voice,
// else the default narrator voice.
export function voiceForScene(scene, episode, { voice = null } = {}) {
  if (voice) return voice;
  const actor = (episode.characters ?? []).find((c) => c.id === scene?.character_id);
  return actor?.voice || EDGE_TTS_VOICES.narrator;
}

const round = (n) => Math.round(n * 1000) / 1000;

/**
 * Synthesize real narration for an episode and re-time it to the spoken words.
 * @param {object} opts
 * @param {object} opts.episode draft episode (scenes in spoken order)
 * @param {object} [opts.engine] injectable msedge-tts compatible client (tests)
 * @param {string} [opts.voice] force one voice for every shot
 * @param {string} [opts.audio] audio path stored in episode.narration.audio
 * @param {number} [opts.tailSeconds] trailing hold after the last word
 * @param {object} [opts.prosody] Edge TTS prosody overrides (rate/volume/pitch)
 * @returns {Promise<{episode: object, words: object[], segments: object[], audioBuffer: Buffer, durationSeconds: number, frames: number}>}
 */
export async function narrateEpisode({
  episode,
  engine = null,
  voice = null,
  audio = 'narration.mp3',
  tailSeconds = NARRATION_TAIL_SECONDS,
  prosody = {},
} = {}) {
  const validation = validateEpisode(episode);
  if (!validation.valid) {
    throw new Error(`Episode validation failed before narration: ${validation.errors.map((e) => e.message).join('; ')}`);
  }
  if (typeof audio !== 'string' || !audio.trim()) throw new Error('narration audio path required');
  if (!Number.isFinite(tailSeconds) || tailSeconds < 0) throw new Error('tailSeconds must be a non-negative number');
  const scenes = episode.scenes ?? [];
  if (!scenes.length) throw new Error('episode has no scenes to narrate');

  const audioChunks = [];
  const words = [];
  const segments = [];
  const voices = {};
  let offset = 0;

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const text = String(scene.dialogue ?? scene.text ?? '').trim();
    if (!text) throw new Error(`shot ${i + 1} has no narration text`);
    const sceneVoice = voiceForScene(scene, episode, { voice });
    const spoken = await synthesizeEdgeTTS({ text, voice: sceneVoice, engine, ...prosody });
    const segmentSeconds = mp3DurationSeconds(spoken.audioBuffer);
    if (!(segmentSeconds > 0)) {
      throw new Error(`Edge TTS audio for shot ${i + 1} has no decodable MP3 frames`);
    }
    for (const w of spoken.words) {
      const start = offset + w.start;
      const end = offset + w.end;
      if (start < 0 || end <= start || end > offset + segmentSeconds + 1e-6) {
        throw new Error(`Edge TTS word "${w.text}" for shot ${i + 1} falls outside its audio`);
      }
      words.push({ word: w.text, start_time: round(start), end_time: round(end) });
    }
    if (scene.character_id) voices[scene.character_id] = sceneVoice;
    segments.push({
      scene_id: scene.scene_id ?? `scene_${i + 1}`,
      start: round(offset),
      duration: round(segmentSeconds),
      voice: sceneVoice,
      words: spoken.words.length,
    });
    audioChunks.push(spoken.audioBuffer);
    offset += segmentSeconds;
  }

  const durationSeconds = offset + tailSeconds;
  const timed = timeEpisode(episode, words, durationSeconds);

  // Edge word boundaries strip punctuation ("proof.", "Wait!"). Restore the
  // original tokens from the script so caption sentence boundaries survive.
  const sourceTokens = scenes.flatMap((s) => String(s.text ?? s.dialogue ?? '').trim().split(/\s+/).filter(Boolean));
  const captions = sourceTokens.length === timed.episode.captions.length
    ? timed.episode.captions.map((cap, i) => ({ ...cap, word: sourceTokens[i] }))
    : timed.episode.captions;

  const narrated = {
    ...timed.episode,
    captions,
    narration: {
      audio: audio.trim(),
      engine: 'edge-tts',
      voice: voice ?? (Object.keys(voices).length > 1 ? 'per-character' : voiceForScene(scenes[0], episode, {})),
      voices,
      durationSeconds: round(durationSeconds),
    },
  };
  const check = validateEpisode(narrated);
  if (!check.valid) throw new Error(`Narrated episode failed validation: ${check.errors.map((e) => e.message).join('; ')}`);

  return {
    episode: narrated,
    words,
    segments,
    audioBuffer: Buffer.concat(audioChunks),
    durationSeconds: round(durationSeconds),
    frames: timed.frames,
  };
}

// Write synthesized narration audio, creating parent directories.
export async function writeNarrationAudio(audioPath, audioBuffer) {
  await mkdir(dirname(audioPath), { recursive: true });
  await writeFile(audioPath, audioBuffer);
  return audioPath;
}

// Resolve episode.narration.audio relative to the repository root.
export function resolveNarrationAudio(repoRoot, audio) {
  if (typeof audio !== 'string' || !audio.trim()) return null;
  const trimmed = audio.trim();
  return isAbsolute(trimmed) ? trimmed : resolve(repoRoot, trimmed);
}

/**
 * Ensure a render has real narration audio.
 * - If episode.narration.audio points at a non-empty file, reuse it untouched.
 * - Otherwise synthesize narration for the episode, re-time it, and write the
 *   audio into workDir (the episode metadata keeps its declared path).
 * @param {object} episode
 * @param {object} opts
 * @param {string} opts.repoRoot
 * @param {string} opts.workDir
 * @param {object} [opts.engine]
 * @param {string} [opts.voice]
 * @param {boolean} [opts.force] ignore existing audio and re-synthesize
 * @returns {Promise<{episode: object, audioPath: string, synthesized: boolean, durationSeconds: number}>}
 */
export async function prepareNarration(episode, {
  repoRoot,
  workDir,
  engine = null,
  voice = null,
  force = false,
  audioName = 'narration.mp3',
  tailSeconds = NARRATION_TAIL_SECONDS,
} = {}) {
  if (!workDir) throw new Error('workDir required');
  const declared = episode?.narration?.audio;
  if (!force && declared) {
    const existing = resolveNarrationAudio(repoRoot ?? process.cwd(), declared);
    try {
      const info = await stat(existing);
      if (info.isFile() && info.size > 0) {
        return {
          episode,
          audioPath: existing,
          synthesized: false,
          durationSeconds: episode.narration.durationSeconds ?? null,
        };
      }
    } catch { /* missing audio: fall through to synthesis */ }
  }
  const result = await narrateEpisode({
    episode,
    engine,
    voice,
    audio: declared || join('data', 'narration', audioName),
    tailSeconds,
  });
  const audioPath = join(workDir, audioName);
  await writeNarrationAudio(audioPath, result.audioBuffer);
  return {
    episode: result.episode,
    audioPath,
    synthesized: true,
    durationSeconds: result.durationSeconds,
  };
}
