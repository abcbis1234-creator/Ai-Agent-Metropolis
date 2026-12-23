#!/usr/bin/env node
// Roblox-style Shorts renderer CLI.
//
//   node scripts/shorts.mjs list
//   node scripts/shorts.mjs plan    <template> [--no-voice]
//   node scripts/shorts.mjs voice   <template> [--refresh-voice]
//   node scripts/shorts.mjs still   <template> --t 3.2
//   node scripts/shorts.mjs visual  <template> [--scale 2] [--force]
//   node scripts/shorts.mjs assemble <template> [--no-captions]
//   node scripts/shorts.mjs render  <template> [--scale 2] [--force] [--no-voice]
//
// `visual` renders only the 3D layer (cached, keyed by narration length).
// `assemble` burns ASS captions + mixes voice/beat onto a cached visual.
// Re-running `render` reuses the cached visual, so copy/caption/audio edits
// are cheap; `--no-captions` copies the video stream (audio-only swap).

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { TEMPLATES, getTemplate } from '../lib/shorts/templates.mjs';
import { createShort } from '../lib/shorts/scene.mjs';
import { loadNarration, clearVoiceCache } from '../lib/shorts/voice.mjs';
import {
  renderVisual, assemble, renderShort, renderStill, probeVideo, ffmpegBin,
} from '../lib/shorts/render.mjs';

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  const booleans = new Set(['force', 'no-captions', 'no-voice', 'refresh-voice', 'help', 'json']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (booleans.has(key)) { flags[key] = true; continue; }
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { flags[key] = next; i++; }
      else flags[key] = true;
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function usage() {
  console.log(`Usage: node scripts/shorts.mjs <command> [args]

Commands:
  list                              list short templates
  plan <template>                   print timing, narration, caption cards + audio plan (JSON)
  voice <template>                  synthesize/cache narration and print word timings
  still <template> --t <sec>        render one 3D-layer PNG frame (look-dev)
  visual <template>                 render 3D layer only (cached .visual.mp4)
  assemble <template>               cached visual + ASS captions + audio -> MP4
  render <template>                 visual + captions + audio -> MP4

Flags:
  --out <path>         output file (default media/shorts/<template>.mp4)
  --scale <n>          divide resolution for previews (e.g. 2 -> 540x960)
  --force              re-render the visual even if cached
  --no-captions        assemble with video stream copy (audio-only change)
  --no-voice           skip Edge TTS; use timed captions without narration audio
  --voice <name>       Edge voice alias (hype/story/narrator/...) or full ShortName
  --rate <n>           Edge TTS rate multiplier (default 1.45)
  --pitch <xHz>        Edge TTS pitch (default +3Hz)
  --refresh-voice      drop cached voice lines for this template first
  --t <sec>            still timestamp
  --visual <path>      assemble: cached visual to use (default <out>.visual.mp4)
  --voice-cache <dir>  override the voice cache directory (default media/shorts/.voice-cache)
`);
}

const progress = (label) => {
  let last = -1;
  return (p) => {
    const pct = p.percent ?? 0;
    if (pct !== last && (pct === 100 || pct % 10 === 0)) {
      last = pct;
      console.log(`  [${label}] ${pct}% (${p.frame ?? '?'}/${p.total ?? '?'})`);
    }
  };
};

function voiceOpts(flags) {
  return {
    enabled: !flags['no-voice'],
    voice: typeof flags.voice === 'string' ? flags.voice : undefined,
    rate: flags.rate != null ? Number(flags.rate) : undefined,
    pitch: flags.pitch != null ? String(flags.pitch) : undefined,
    cacheDir: typeof flags['voice-cache'] === 'string' ? resolve(flags['voice-cache']) : undefined,
    log: (m) => console.error(m),
  };
}

async function resolveNarration(template, flags) {
  if (flags['refresh-voice'] && !flags['no-voice']) {
    await clearVoiceCache(template, {
      cacheDir: voiceOpts(flags).cacheDir,
      voice: typeof flags.voice === 'string' ? flags.voice : undefined,
    });
  }
  const narration = await loadNarration(template, voiceOpts(flags));
  return narration;
}

async function visualFresh(out, template, narration, scale) {
  try {
    const side = JSON.parse(await readFile(`${out}.json`, 'utf8'));
    const short = createShort(template, { narration });
    return Number(side.scale) === scale && side.templateId === template.id
      && Math.abs(Number(side.duration) - short.duration) < 1e-6
      && Number(side.frames) === short.frames;
  } catch {
    return false;
  }
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [command, id] = positional;

  if (!command || command === 'help' || flags.help) { usage(); return; }

  if (command === 'list') {
    for (const t of Object.values(TEMPLATES)) {
      const short = createShort(t);
      const nWords = (t.script ?? []).reduce((n, l) => n + l.text.split(/\s+/).length, 0);
      const speech = short.narration.lines.reduce((n, l) => n + (l.words?.length ?? 0), 0);
      console.log(`${t.id.padEnd(14)} ${short.duration.toFixed(1)}s  ${String(short.frames).padStart(3)} frames  ${String(short.captions.length).padStart(2)} cards  ~${(speech || nWords)} words  ${t.title}`);
    }
    return;
  }

  const template = getTemplate(id);
  const scale = Number(flags.scale ?? 1) || 1;
  const outDefault = resolve('media/shorts', `${template.id}${scale !== 1 ? `@${scale}x` : ''}.mp4`);

  if (command === 'voice') {
    const narration = await resolveNarration(template, flags);
    if (narration.mode === 'voice') {
      console.log(`voice: ${narration.voice} rate=${narration.rate} pitch=${narration.pitch} cache hits=${narration.cache.hits} misses=${narration.cache.misses}`);
      for (const l of narration.lines) {
        console.log(`  ${l.role.padEnd(8)} "${l.text}" dur=${l.duration.toFixed(2)}s words=${l.words.map((w) => `${w.text}@${w.start.toFixed(2)}-${w.end.toFixed(2)}`).join(' ')}`);
        console.log(`           ${l.audioPath}`);
      }
    } else {
      console.log(`voice: silent fallback${narration.fallbackReason ? ` (${narration.fallbackReason})` : ''}${narration.disabled ? ' (disabled)' : ''}`);
    }
    return;
  }

  const narration = await resolveNarration(template, flags);
  const short = createShort(template, { narration });

  if (command === 'plan') {
    console.log(JSON.stringify({
      id: template.id,
      title: template.title,
      width: short.width, height: short.height, fps: short.fps,
      duration: short.duration, frames: short.frames,
      timing: short.timing,
      trollPlatform: short.course.trollId,
      narration: {
        mode: narration.mode,
        voice: narration.voice ?? null,
        rate: narration.rate ?? null,
        pitch: narration.pitch ?? null,
        cache: narration.cache ?? null,
        fallbackReason: narration.fallbackReason ?? null,
        lines: short.narration.lines.map((l) => ({
          id: l.id, role: l.role, text: l.text, start: l.start, end: l.end,
          speechEnd: l.words?.length ? +(l.start + l.words[l.words.length - 1].end).toFixed(3) : null,
          audioPath: l.audioPath ?? null,
        })),
      },
      captions: short.captions.map((c) => ({
        role: c.role, text: c.text, start: c.start, end: c.end, y: c.y, size: c.size,
        stress: c.tokens.filter((t) => t.stress).map((t) => t.text),
      })),
      audio: {
        inputs: short.audio.inputs.length,
        voiceInputs: short.audio.voiceInputs.length,
        hasVoice: short.audio.hasVoice,
        musicGain: short.audio.musicGain,
      },
      ffmpeg: ffmpegBin(),
    }, null, 2));
    return;
  }

  if (command === 'still') {
    const t = Number(flags.t ?? 0);
    const out = flags.out ? resolve(flags.out) : resolve('media/shorts', `${template.id}-${t}s${scale !== 1 ? `@${scale}x` : ''}.png`);
    const r = await renderStill({ template, narration, t, outputPath: out, scale });
    console.log(`still: ${r.outputPath} (${r.width}x${r.height} @ ${t}s)`);
    return;
  }

  if (command === 'visual') {
    const out = flags.out ? resolve(flags.out) : outDefault.replace(/\.mp4$/, '.visual.mp4');
    if (!flags.force && (await visualFresh(out, template, narration, scale))) {
      console.log(`visual cached: ${out} (use --force to re-render)`);
      return;
    }
    console.log(`rendering visual ${template.id} -> ${out} (${narration.mode} narration, ${short.duration.toFixed(2)}s)`);
    const started = Date.now();
    const r = await renderVisual({ template, narration, outputPath: out, scale, onProgress: progress('visual') });
    console.log(`visual done: ${r.width}x${r.height}, ${r.frames} frames, ${r.duration.toFixed(2)}s in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return;
  }

  if (command === 'assemble') {
    const out = flags.out ? resolve(flags.out) : outDefault;
    const vis = resolve(flags.visual ?? out.replace(/\.mp4$/i, '.visual.mp4'));
    if (!existsSync(vis) || !(await visualFresh(vis, template, narration, scale))) {
      console.log(`no fresh cached visual at ${vis}; rendering it first`);
      await renderVisual({ template, narration, outputPath: vis, scale, onProgress: progress('visual') });
    }
    console.log(`assembling ${template.id} -> ${out} (${narration.mode} narration)`);
    const started = Date.now();
    const r = await assemble({
      template, narration, visualPath: vis, outputPath: out, scale,
      captions: !flags['no-captions'],
    });
    console.log(`assembled in ${((Date.now() - started) / 1000).toFixed(2)}s: ${r.outputPath} (${r.width}x${r.height}, captions ${r.captions}, narration ${r.narrationMode})`);
    try {
      const probe = await probeVideo(out);
      const v = (probe.streams ?? []).find((s) => s.codec_type === 'video');
      const a = (probe.streams ?? []).find((s) => s.codec_type === 'audio');
      console.log(`probe: ${v?.width}x${v?.height} video=${v ? 'yes' : 'no'} audio=${a ? 'yes' : 'no'} duration=${Number(probe.format?.duration ?? 0).toFixed(2)}s size=${(Number(probe.format?.size ?? 0) / 1e6).toFixed(2)}MB`);
    } catch (e) {
      console.log(`probe skipped: ${e.message}`);
    }
    return;
  }

  if (command === 'render') {
    const out = flags.out ? resolve(flags.out) : outDefault;
    console.log(`rendering ${template.id} -> ${out} (scale ${scale}x, ${narration.mode} narration, ${short.duration.toFixed(2)}s${flags.force ? ', force visual' : ''})`);
    const started = Date.now();
    const r = await renderShort({
      template, narration, outputPath: out, scale,
      captions: !flags['no-captions'],
      reuseVisual: !flags.force,
      onProgress: (p) => {
        if (p.stage === 'visual') progress('visual')(p);
      },
    });
    console.log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${r.outputPath}`);
    console.log(`visual ${r.reusedVisual ? 'reused' : 'rendered'}: ${r.visualPath}`);
    console.log(`narration: ${r.narrationMode}${narration.voice ? ` (${narration.voice})` : ''}${narration.cache ? `, cache ${narration.cache.hits} hit / ${narration.cache.misses} synth` : ''}; cards: ${r.captions}`);
    try {
      const probe = await probeVideo(out);
      const v = (probe.streams ?? []).find((s) => s.codec_type === 'video');
      const a = (probe.streams ?? []).find((s) => s.codec_type === 'audio');
      console.log(`probe: ${v?.width}x${v?.height} video=${v ? 'yes' : 'no'} audio=${a ? 'yes' : 'no'} duration=${Number(probe.format?.duration ?? 0).toFixed(2)}s size=${(Number(probe.format?.size ?? 0) / 1e6).toFixed(2)}MB`);
    } catch (e) {
      console.log(`probe skipped: ${e.message}`);
    }
    return;
  }

  usage();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
});
