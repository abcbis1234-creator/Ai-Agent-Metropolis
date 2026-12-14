// Word-level transcription for narration -> captions (seconds).
// Backend is injectable: production auto-detects the `whisper` Python CLI,
// else whisper.cpp (`whisper-cli` + a ggml model), and FAILS LOUDLY
// (WHISPER_UNAVAILABLE) when neither is present — timestamps are never
// fabricated. Tests inject a fake backend. Planner timings remain the
// fallback via captionsFromPlannerTimings (already-validated caption arrays).

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; reject(err); }
      else resolve({ stdout, stderr });
    });
  });
}

export function captionsFromWords(words = []) {
  const out = [];
  for (const w of words) {
    const start = Number(w.start_time ?? w.start ?? w.startMs / 1000);
    const end = Number(w.end_time ?? w.end ?? w.endMs / 1000);
    const word = String(w.word ?? w.text ?? '').trim();
    if (!word || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    out.push({ word, start_time: Math.round(start * 1000) / 1000, end_time: Math.round(end * 1000) / 1000 });
  }
  out.sort((a, b) => a.start_time - b.start_time);
  return out;
}

// Default backend: OpenAI Whisper CLI (openai-whisper format) when installed.
export async function whisperCliBackend(audioPath, { whisperBin = process.env.WHISPER_BIN || 'whisper', model = 'tiny' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'av-whisper-'));
  try {
    await execFileAsync(whisperBin, [audioPath, '--model', model, '--output_format', 'json', '--output_dir', dir, '--word_timestamps', 'True'], { timeout: 600_000 });
    const data = JSON.parse(await readFile(join(dir, `${audioPath.split('/').pop().replace(/\.[^.]+$/, '')}.json`), 'utf8'));
    const words = [];
    for (const seg of data.segments ?? []) for (const w of seg.words ?? []) words.push(w);
    return words;
  } catch (e) {
    if (e.code === 'ENOENT') {
      const err = new Error(`whisper CLI not found (${whisperBin}); install openai-whisper or inject a backend`);
      err.code = 'WHISPER_UNAVAILABLE';
      throw err;
    }
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Reconstruct words from whisper.cpp -ojf token timings: a token starting
// with a space begins a new word; other tokens (subwords, punctuation)
// extend the current one. Special tokens ([_BEG_] etc.) are skipped.
export function parseWhisperCppWords(json) {
  const words = [];
  let current = null;
  const flush = () => {
    if (current && current.word.trim()) words.push({ word: current.word.trim(), start_time: current.start, end_time: current.end });
    current = null;
  };
  for (const seg of json?.transcription ?? []) {
    const tokens = Array.isArray(seg.tokens) ? seg.tokens : [];
    if (tokens.length === 0) {
      const from = Number(seg.offsets?.from) / 1000;
      const to = Number(seg.offsets?.to) / 1000;
      const text = String(seg.text ?? '').trim();
      if (text && Number.isFinite(from) && Number.isFinite(to) && to > from) words.push({ word: text, start_time: from, end_time: to });
      continue;
    }
    for (const tok of tokens) {
      const raw = String(tok.text ?? '');
      if (!raw || raw.startsWith('[_')) continue;
      const from = Number(tok.offsets?.from);
      if (!Number.isFinite(from)) continue;
      const to = Number(tok.offsets?.to);
      const end = (Number.isFinite(to) ? to : from) / 1000;
      if (raw.startsWith(' ') || !current) {
        flush();
        current = { word: raw, start: from / 1000, end };
      } else {
        current.word += raw;
        current.end = end;
      }
    }
  }
  flush();
  return words;
}

function defaultWhisperCppModel() {
  const candidates = [
    process.env.WHISPER_CPP_MODEL,
    join(homedir(), '.cache', 'whisper', 'ggml-tiny.bin'),
    '/opt/homebrew/share/whisper.cpp/ggml-tiny.bin',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

function whisperUnavailable(message) {
  const err = new Error(message);
  err.code = 'WHISPER_UNAVAILABLE';
  return err;
}

// whisper.cpp backend: `whisper-cli -m <model> -f <audio> -ojf -of <out>`
// writes <out>.json with token-level offsets (see parseWhisperCppWords).
export async function whisperCppBackend(audioPath, {
  whisperBin = process.env.WHISPER_CPP_BIN || 'whisper-cli',
  model = defaultWhisperCppModel(),
} = {}) {
  if (!model) {
    throw whisperUnavailable('whisper-cpp model not found; download ggml-tiny.bin (e.g. to ~/.cache/whisper/) or set WHISPER_CPP_MODEL');
  }
  const dir = await mkdtemp(join(tmpdir(), 'av-whisper-cpp-'));
  try {
    const out = join(dir, 'out');
    await execFileAsync(whisperBin, ['-m', model, '-f', audioPath, '-ojf', '-of', out], { timeout: 600_000 });
    return parseWhisperCppWords(JSON.parse(await readFile(`${out}.json`, 'utf8')));
  } catch (e) {
    if (e.code === 'ENOENT') {
      throw whisperUnavailable(`whisper-cli not found (${whisperBin}); install whisper.cpp (brew install whisper-cpp) or inject a backend`);
    }
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Default production backend: Python whisper CLI first, whisper.cpp second.
async function defaultBackend(audioPath) {
  try {
    return await whisperCliBackend(audioPath);
  } catch (e) {
    if (e.code !== 'WHISPER_UNAVAILABLE') throw e;
    return whisperCppBackend(audioPath);
  }
}

export async function transcribeAudio(audioPath, { backend = defaultBackend } = {}) {
  const words = await backend(audioPath);
  const captions = captionsFromWords(words);
  if (captions.length === 0) throw new Error(`transcription produced no usable word timings for ${audioPath}`);
  return captions;
}
