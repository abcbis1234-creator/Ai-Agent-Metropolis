// Word-level transcription for narration -> captions (seconds).
// Backend is injectable: production uses the `whisper` CLI when present and
// FAILS LOUDLY (WHISPER_UNAVAILABLE) when it is not — timestamps are never
// fabricated. Tests inject a fake backend. Planner timings remain the
// fallback via captionsFromPlannerTimings (already-validated caption arrays).

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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

export async function transcribeAudio(audioPath, { backend = whisperCliBackend } = {}) {
  const words = await backend(audioPath);
  const captions = captionsFromWords(words);
  if (captions.length === 0) throw new Error(`transcription produced no usable word timings for ${audioPath}`);
  return captions;
}
