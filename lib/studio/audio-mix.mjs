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
  duckMusic = true,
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

  // Pad every stem to full duration with silence so no stem cuts off early.
  for (let i = 0; i < STEMS.length; i++) {
    const label = i === STEMS.length - 1 ? `[apad${i}]` : `[apad${i}]`;
    filters.push(`${inputLabels[i]}apad=pad_dur=${durationSec.toFixed(3)}${label}`);
    paddedLabels.push(label);
  }

  // Lead = dialogue, passes through. Later stems ducked under dialogue via
  // sidechain compression — each compressor gets its own split key.
  filters.push(`${paddedLabels[0]}anull[amain0]`);
  const ducked = ['[amain0]'];

  for (let i = 1; i < paddedLabels.length; i++) {
    const keyLabel = `[akey${i}]`;
    filters.push(`${paddedLabels[0]}asplit=2${keyLabel}[unused${i}]`);
    filters.push(`[unused${i}]anull`);
    const outLabel = i === paddedLabels.length - 1 ? '[amixed]' : `[aduck${i}]`;
    const stemName = STEMS[i];
    // Duck music more aggressively; SFX/ambience lighter.
    const ratio = stemName === 'music' && duckMusic ? 12 : 6;
    filters.push(`${paddedLabels[i]}${keyLabel}sidechaincompress=threshold=0.03:ratio=${ratio}:attack=150:release=800${outLabel}`);
    ducked.push(outLabel);
  }

  filters.push(`${ducked.join('')}amix=inputs=${ducked.length}:normalize=0[aout]`);

  const args = [
    ...inputs,
    '-filter_complex', filters.join(';'),
    '-map', '[aout]',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '48000',
    '-ac', '2',
    '-shortest',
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
