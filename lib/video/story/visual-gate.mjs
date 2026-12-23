// Visual quality gate — extract frames from a render and judge them.
// The judge is injectable (vision model in production, fake in tests).
// Without a judge or ffmpeg the gate reports 'unverified' — it never
// claims a visual pass it did not perform.

import { spawn } from 'node:child_process';
import { probeMedia } from '../verify.mjs';
import { mkdir, mkdtemp, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../..');
export const FFMPEG_BIN = process.env.FFMPEG_PATH
  || (existsSync(resolvePath(REPO_ROOT, 'bin/ffmpeg')) ? resolvePath(REPO_ROOT, 'bin/ffmpeg') : 'ffmpeg');

function run(cmd, args, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { resolve({ spawned: false, error: e.message }); return; }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.resume(); child.stderr.resume();
    child.on('error', (e) => { clearTimeout(timer); resolve({ spawned: false, error: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ spawned: true, exitCode: code }); });
  });
}

export async function extractFrames(mp4Path, outDir, { times = [0.25, 0.5, 0.75], durationSec = null, ffmpegBin = FFMPEG_BIN } = {}) {
  await mkdir(outDir, { recursive: true });
  const frames = [];
  let duration = durationSec;
  if (duration === null) {
    try { duration = (await probeMedia(mp4Path)).durationMs / 1000; }
    catch (error) { return { available: false, frames, reason: error.message }; }
  }
  if (!Number.isFinite(duration) || duration <= 0 || !times.length ||
      times.some(t => !Number.isFinite(t) || t < 0 || t >= 1)) {
    return { available: true, frames, reason: 'invalid duration or sample times' };
  }
  // An old image must never count as a successful extraction on a later run.
  const dir = await mkdtemp(resolvePath(outDir, 'review-'));
  for (let i = 0; i < times.length; i++) {
    const at = duration * times[i];
    const out = `${dir}/frame-${i}.png`;
    const r = await run(ffmpegBin, ['-y', '-ss', String(at), '-i', mp4Path, '-frames:v', '1', out]);
    if (!r.spawned) return { available: false, frames: [], reason: `ffmpeg unavailable: ${r.error}` };
    if (r.exitCode !== 0) return { available: true, frames, reason: `frame extract failed at ${at}s (exit ${r.exitCode})` };
    const info = await stat(out).catch(() => null);
    if (!info?.isFile() || !info.size) return { available: true, frames, reason: `no image at ${at}s` };
    frames.push(out);
  }
  return { available: true, frames };
}

// Pure assessment over judge verdicts: every frame must show characters and readable text.
export function assessFrames(judgments = []) {
  const reasons = [];
  judgments.forEach((j, i) => {
    if (j?.visibleCharacters !== true) reasons.push(`frame ${i}: no 3D characters visible`);
    if (j?.textReadable !== true) reasons.push(`frame ${i}: captions/text not readable`);
  });
  return { passed: judgments.length > 0 && reasons.length === 0, reasons };
}

export async function runVisualGate(mp4Path, { judge = null, ffmpegBin = FFMPEG_BIN, durationSec = null, workDir = null } = {}) {
  if (!judge) return { status: 'unverified', reason: 'no vision judge configured (set judge via VILLAGE_VISION_PROVIDER wiring)', frames: [] };
  const dir = workDir ?? `${mp4Path}.frames`;
  const ext = await extractFrames(mp4Path, dir, { ffmpegBin, durationSec });
  if (!ext.available) return { status: 'unverified', reason: ext.reason, frames: [] };
  if (ext.reason) return { status: 'failed', reason: ext.reason, frames: ext.frames };
  if (ext.frames.length === 0) return { status: 'failed', reason: 'no frames could be extracted', frames: [] };
  const judgments = [];
  for (const frame of ext.frames) {
    judgments.push(await judge(frame));
  }
  const assessed = assessFrames(judgments);
  return {
    status: assessed.passed ? 'passed' : 'failed',
    reason: assessed.reasons.join('; ') || null,
    frames: ext.frames,
    judgments,
  };
}
