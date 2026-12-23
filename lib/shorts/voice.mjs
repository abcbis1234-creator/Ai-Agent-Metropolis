// Narration voice layer: real Edge TTS reads with word-boundary timings,
// cached on disk by content hash so re-renders and caption/audio edits work
// offline. Falls back to deterministic estimated timing (`silentNarration`)
// when the network or Edge TTS is unavailable, so the pipeline never breaks.
//
// Cache layout (gitignored, under media/shorts/.voice-cache):
//   <key>.mp3   — mono 24kHz 48kbps MP3 from Edge TTS
//   <key>.json  — { text, voice, rate, pitch, duration, words, bytes }

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { synthesizeEdgeTTS, resolveEdgeVoice } from '../studio/edge-tts.mjs';
import { scriptLines, silentNarration, tokenize, CLIP_PAD } from './script.mjs';

const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_VOICE_CACHE_DIR = resolvePath(REPO_ROOT, 'media/shorts/.voice-cache');

export const DEFAULT_VOICE = {
  voice: 'hype',   // en-US-GuyNeural — energetic Shorts read
  rate: 1.45,      // +45% — lands speech at ~3.7-4.3 words/s (research target 3.5-4.7)
  pitch: '+3Hz',   // slight lift for energy
};

/** Stable cache key for one synthesized line. */
export function voiceCacheKey({ voice, rate, pitch, text }) {
  return createHash('sha256')
    .update(JSON.stringify([String(voice), String(rate), String(pitch), String(text)]))
    .digest('hex')
    .slice(0, 24);
}

async function readCachedLine(cacheDir, key, line, voiceName) {
  const metaPath = join(cacheDir, `${key}.json`);
  const audioPath = join(cacheDir, `${key}.mp3`);
  try {
    const [metaRaw, info] = await Promise.all([readFile(metaPath, 'utf8'), stat(audioPath)]);
    if (!(info.size > 0)) return null;
    const meta = JSON.parse(metaRaw);
    if (meta.text !== line.text || meta.voice !== voiceName) return null;
    if (!Array.isArray(meta.words) || !(meta.duration > 0)) return null;
    return { meta, audioPath };
  } catch {
    return null;
  }
}

async function writeCachedLine(cacheDir, key, meta, audioBuffer) {
  await mkdir(cacheDir, { recursive: true });
  const audioPath = join(cacheDir, `${key}.mp3`);
  const metaPath = join(cacheDir, `${key}.json`);
  const tmpAudio = `${audioPath}.${process.pid}.tmp`;
  const tmpMeta = `${metaPath}.${process.pid}.tmp`;
  await writeFile(tmpAudio, audioBuffer);
  await writeFile(tmpMeta, JSON.stringify(meta, null, 2));
  await rename(tmpAudio, audioPath);
  await rename(tmpMeta, metaPath);
  return audioPath;
}

function lineDuration(words, fallbackSeconds) {
  const last = words?.length ? words[words.length - 1].end : fallbackSeconds;
  return +(last + CLIP_PAD).toFixed(3);
}

/**
 * Resolve a template's narration script to timed lines with audio.
 *
 * @param {object} template
 * @param {object} [opts]
 * @param {string} [opts.voice]      voice alias (EDGE_TTS_VOICES) or full ShortName
 * @param {number|string} [opts.rate]
 * @param {string} [opts.pitch]
 * @param {string} [opts.cacheDir]
 * @param {boolean} [opts.enabled]   false -> silent estimated narration
 * @param {boolean} [opts.fallback]  silent fallback if synthesis fails
 * @param {Function} [opts.synthesize] injection point (tests)
 * @param {(msg:string)=>void} [opts.log]
 * @returns {Promise<{mode:'voice'|'silent', voice:string|null, rate?:any, pitch?:string,
 *   lines:Array, cache?:{hits:number,misses:number}, fallbackReason?:string}>}
 */
export async function loadNarration(template, opts = {}) {
  const defined = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined));
  const cfg = { ...DEFAULT_VOICE, ...(template.narration ?? {}), ...defined };
  const {
    cacheDir = DEFAULT_VOICE_CACHE_DIR,
    enabled = true,
    fallback = true,
    synthesize = synthesizeEdgeTTS,
    log,
  } = cfg;

  if (!enabled) {
    return { ...silentNarration(template), disabled: true };
  }

  const voiceName = resolveEdgeVoice(cfg.voice);
  const rate = cfg.rate;
  const pitch = cfg.pitch;
  const cache = { hits: 0, misses: 0 };
  const lines = [];
  const scripted = scriptLines(template);

  for (const line of scripted) {
    const key = voiceCacheKey({ voice: voiceName, rate, pitch, text: line.text });
    const hit = await readCachedLine(cacheDir, key, line, voiceName);
    if (hit) {
      cache.hits++;
      lines.push({
        ...line,
        words: hit.meta.words,
        duration: hit.meta.duration,
        audioPath: hit.audioPath,
        cacheKey: key,
      });
      continue;
    }

    try {
      const result = await synthesize({ text: line.text, voice: voiceName, rate, pitch });
      const audioBuffer = result?.audioBuffer;
      if (!audioBuffer?.length) throw new Error('synthesizer returned no audio');
      const words = (result.words ?? []).map((w) => ({ text: w.text, start: w.start, end: w.end }));
      if (!words.length) throw new Error('synthesizer returned no word timings');
      const fallbackSeconds = Math.max(0.2, tokenize(line.text).length * 0.24);
      const duration = lineDuration(words, fallbackSeconds);
      const meta = {
        text: line.text,
        voice: voiceName,
        rate: String(rate),
        pitch: String(pitch),
        duration,
        words,
        bytes: audioBuffer.length,
      };
      const audioPath = await writeCachedLine(cacheDir, key, meta, audioBuffer);
      cache.misses++;
      lines.push({ ...line, words, duration, audioPath, cacheKey: key });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (!fallback) throw new Error(`Edge TTS failed for "${line.text}": ${reason}`);
      log?.(`[shorts/voice] Edge TTS unavailable (${reason}); falling back to silent timed narration`);
      return { ...silentNarration(template), fallbackReason: reason, cache };
    }
  }

  return { mode: 'voice', voice: voiceName, rate, pitch, lines, cache };
}

/** Remove cached voice files for a template (used by --refresh-voice). */
export async function clearVoiceCache(template, { cacheDir = DEFAULT_VOICE_CACHE_DIR, ...overrides } = {}) {
  const picked = Object.fromEntries(Object.entries({ ...(template.narration ?? {}), ...overrides }).filter(([, v]) => v !== undefined));
  const cfg = { ...DEFAULT_VOICE, ...picked };
  const voiceName = resolveEdgeVoice(cfg.voice);
  for (const line of scriptLines(template)) {
    const key = voiceCacheKey({ voice: voiceName, rate: cfg.rate, pitch: cfg.pitch, text: line.text });
    for (const ext of ['json', 'mp3']) {
      const p = join(cacheDir, `${key}.${ext}`);
      if (existsSync(p)) await rm(p, { force: true });
    }
  }
}
