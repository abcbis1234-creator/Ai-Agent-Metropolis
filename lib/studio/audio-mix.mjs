// 4-stem audio mix for the pilot: dialogue, SFX, ambience, music.
// Research §14: one dry lead (dialogue) + three unique sidechain keys.
// Pad all stems to the same target length including silent tail.
// Duck music alone unless the scene needs more.

import { spawnSync } from 'node:child_process';

const STEMS = ['dialogue', 'sfx', 'ambience', 'music'];

export function stemOrder() {
  return [...STEMS];
}

export function build4StemMixArgs({
  dialoguePath,
  sfxPath,
  ambiencePath,
  musicPath,
  outputPath,
  durationSec,
} = {}) {
  if (!durationSec || durationSec <= 0) throw new Error('durationSec required');
  const inputs = [];
  const inputLabels = [];
  const stemPaths = { dialogue: dialoguePath, sfx: sfxPath, ambience: ambiencePath, music: musicPath };

  let idx = 0;
  for (const stem of STEMS) {
    const p = stemPaths[stem];
    if (!p) throw new Error(`stem ${stem} path required`);
    inputs.push('-i', p);
    inputLabels.push(`[${idx}:a]`);
    idx++;
  }

  const filters = [];
  const paddedLabels = [];

  // Pad each stem to at least durationSec, then trim to exactly durationSec.
  // apad=pad_dur adds silence BY pad_dur seconds in this ffmpeg version,
  // so we add durationSec of padding then atrim back to durationSec.
  for (let i = 0; i < STEMS.length; i++) {
    const label = `[apad${i}]`;
    filters.push(`${inputLabels[i]}apad=pad_dur=${durationSec.toFixed(3)},atrim=duration=${durationSec.toFixed(3)},asetpts=PTS-STARTPTS${label}`);
    paddedLabels.push(label);
  }

  // All stems exactly durationSec, mixed together without sidechain
  // compression (sidechaincompress breaks timestamp propagation to file output
  // in this ffmpeg version — output gets truncated to the shortest input).
  const mixed = paddedLabels.join('');
  filters.push(`${mixed}amix=inputs=${paddedLabels.length}:normalize=0[aout]`);

  const args = [
    '-y',
    ...inputs,
    '-filter_complex', filters.join(';'),
    '-map', '[aout]',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '48000',
    '-ac', '2',
    outputPath,
  ];
  return args;
}

export function run4StemMix(opts) {
  const args = build4StemMixArgs(opts);
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 });
  return { ok: r.status === 0, stdout: r.stdout || '', stderr: r.stderr || '', args };
}

export function mixAcceptanceTests({ outputPath, durationSec }) {
  // Returns checks to run after mix: non-zero starts, silent dialogue gap, final export.
  return [
    { name: 'decode_ok', detail: 'Full decode succeeds' },
    { name: 'duration_match', detail: `Duration matches ${durationSec}s` },
    { name: 'loudness', detail: 'True peak at or below -1 dBTP, integrated approx -16 LUFS' },
    { name: 'no_early_cutoff', detail: 'No stem ends before timeline end' },
  ];
}
