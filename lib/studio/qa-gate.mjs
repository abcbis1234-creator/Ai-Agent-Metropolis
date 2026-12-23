// lib/studio/qa-gate.mjs
// Quality gate: FFmpeg-based technical checks for rendered shorts.
// Returns { pass, checks: [{name, pass, detail}] }.

import { spawnSync } from "node:child_process";

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 50 * 1024 * 1024 });
  return { code: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}

export function probeVideo(filePath) {
  const r = run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,duration", "-of", "json", filePath]);
  if (r.code !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

export function checkResolution(filePath, { width = 1080, height = 1920 } = {}) {
  const info = probeVideo(filePath);
  const stream = info?.streams?.[0];
  if (!stream) return { name: "resolution", pass: false, detail: "no video stream" };
  const ok = stream.width === width && stream.height === height;
  return { name: "resolution", pass: ok, detail: `${stream.width}x${stream.height} (want ${width}x${height})` };
}

export function checkFps(filePath, { fps = 30 } = {}) {
  const info = probeVideo(filePath);
  const stream = info?.streams?.[0];
  if (!stream) return { name: "fps", pass: false, detail: "no video stream" };
  const [n, d] = String(stream.r_frame_rate).split("/").map(Number);
  const actual = d ? n / d : n;
  const ok = Math.abs(actual - fps) < 0.5;
  return { name: "fps", pass: ok, detail: `${actual.toFixed(2)} (want ${fps})` };
}

export function checkDuration(filePath, { targetSeconds, tolerance = 5 } = {}) {
  const info = probeVideo(filePath);
  const stream = info?.streams?.[0];
  const dur = Number(stream?.duration);
  if (!Number.isFinite(dur)) return { name: "duration", pass: false, detail: "unknown duration" };
  if (targetSeconds == null) return { name: "duration", pass: true, detail: `${dur.toFixed(2)}s` };
  const ok = Math.abs(dur - targetSeconds) <= tolerance;
  return { name: "duration", pass: ok, detail: `${dur.toFixed(2)}s (target ${targetSeconds}s ±${tolerance})` };
}

export function checkBlackFrames(filePath) {
  const r = run("ffmpeg", ["-i", filePath, "-vf", "blackdetect=d=0.1:pix_th=0.1", "-an", "-f", "null", "-"]);
  if (r.error || r.status !== 0) return { name: "black-frames", pass: false, detail: "ffmpeg could not analyze file" };
  const matches = (r.stderr.match(/black_start/g) || []).length;
  return { name: "black-frames", pass: matches === 0, detail: `${matches} black segments` };
}

export function checkFrozenFrames(filePath) {
  const r = run("ffmpeg", ["-i", filePath, "-vf", "freezedetect=n=0.001:d=1", "-an", "-f", "null", "-"]);
  if (r.error || r.status !== 0) return { name: "frozen-frames", pass: false, detail: "ffmpeg could not analyze file" };
  const matches = (r.stderr.match(/freeze_start/g) || []).length;
  return { name: "frozen-frames", pass: matches === 0, detail: `${matches} frozen segments` };
}

export function checkLoudness(filePath, { target = -14, tolerance = 1 } = {}) {
  const r = run("ffmpeg", ["-i", filePath, "-af", "loudnorm=print_format=json", "-f", "null", "-"]);
  const m = r.stderr.match(/"input_i"\s*:\s*"(-?[\d.]+)"/);
  const i = m ? Number(m[1]) : NaN;
  if (!Number.isFinite(i)) return { name: "loudness", pass: false, detail: "could not measure" };
  const ok = Math.abs(i - target) <= tolerance;
  return { name: "loudness", pass: ok, detail: `${i.toFixed(1)} LUFS (target ${target} ±${tolerance})` };
}

export function runQaGate(filePath, opts = {}) {
  const checks = [
    checkResolution(filePath, opts),
    checkFps(filePath, opts),
    checkDuration(filePath, opts),
    checkBlackFrames(filePath),
    checkFrozenFrames(filePath),
    checkLoudness(filePath, opts),
  ];
  return { pass: checks.every((c) => c.pass), checks };
}
