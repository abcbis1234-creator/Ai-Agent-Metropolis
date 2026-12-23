#!/usr/bin/env node
// Build the pilot episode (episode-002) from the continuity bible + shot planner.
// One town square, two recurring characters, 14 directed shots, captions in seconds.
//
// Default: deterministic offline draft (no network) written to
// data/episode-002.json and workers/video-three/episode.props.json.
// --narrate: synthesize real Edge TTS narration (each character's voice),
// re-time shots/captions/lights to the spoken words via timeEpisode, and save
// the audio under data/narration/episode-002.mp3 (gitignored).

import { writeFile } from 'node:fs/promises';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeWorldBible } from '../lib/video/story/world-bible.mjs';
import { makeShotPlanner } from '../lib/video/story/shot-plan.mjs';
import { totalFrames } from '../lib/video/story/timeline.mjs';
import { narrateEpisode, writeNarrationAudio } from '../lib/video/story/narrate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_PATH = join(ROOT, 'data', 'episode-002.json');
export const WORKER_PROPS_PATH = join(ROOT, 'workers', 'video-three', 'episode.props.json');
export const NARRATION_AUDIO_PATH = join(ROOT, 'data', 'narration', 'episode-002.mp3');
export const NARRATION_AUDIO = relative(ROOT, NARRATION_AUDIO_PATH);

export const PILOT_SCRIPT = [
  'In this city no citizen may call itself an expert without proof.',
  'Metri arrived in the square with one small dream and a notebook.',
  'He wanted everyone to know he was a real Python engineer.',
  'But the critic was watching from beside the fountain.',
  'The critic smiled and asked one quiet question.',
  'Show me your proof said the critic very calmly.',
  'So Metri opened his notebook and solved challenge after challenge.',
  'Each answer was checked before it entered the town memory.',
  'Slowly the square filled with people who came to watch.',
  'Suddenly the critic raised one hand and silence fell.',
  'The critic nodded and stamped the certificate with a smile.',
  'From that day nobody in town asked Metri for titles.',
  'Because here skill is not claimed it is earned every day.',
  'And Metri kept learning one verified step at a time.',
].join(' ');

function makePilotBible() {
  const bible = makeWorldBible();
  bible.upsertTown('metropolis', { name: 'Metropolis', theme: 'neon-night' });
  bible.upsertLocation('town-square', { name: 'Town Square', layout: 'square', props: ['lamp-post', 'bench', 'fountain'], sky: 'night' });
  bible.upsertCharacter('metri', {
    name: 'Metri',
    color: '#14b8a6', face_texture: 'neutral', outfit: 'teal hoodie',
    hat: 'cap', skin: '#ffb98a',
    voice: 'en-US-AriaNeural', personality: 'curious',
    relationships: { critic_1: 'checker rival' },
    canonical_facts: ['Metri never claims a skill without proof.'],
  });
  bible.upsertCharacter('critic_1', {
    name: 'The Critic',
    color: '#ef4444', face_texture: 'smug', outfit: 'red coat',
    hat: 'phones', skin: '#c98b64',
    voice: 'en-US-GuyNeural', personality: 'calm checker',
    relationships: { metri: 'verifies Metri' },
    canonical_facts: ['The critic only stamps certificates after hidden tests pass.'],
  });
  return bible;
}

export function buildPilotEpisode() {
  const bible = makePilotBible();
  const characters = [bible.getCharacter('metri'), bible.getCharacter('critic_1')];
  const planner = makeShotPlanner(bible);
  const { episode, validation, shots } = planner.buildEpisode({
    title: 'In This City — Pilot 002: Proof',
    audio_script: PILOT_SCRIPT,
    characters,
    location: 'town-square',
  });
  if (!episode) throw new Error(`pilot build failed validation: ${validation.errors.map((e) => e.message).join('; ')}`);
  episode.world = { town: 'metropolis', location: 'town-square' };
  return { episode, shots, frames: totalFrames(episode.scenes), bible };
}

// Real narrated pilot: Edge TTS for every shot (character voices), word-accurate
// timing via timeEpisode, and the concatenated MP3 written to disk.
export async function buildNarratedPilotEpisode({
  engine = null,
  voice = null,
  audioPath = NARRATION_AUDIO_PATH,
  audio = NARRATION_AUDIO,
} = {}) {
  const { episode: draft } = buildPilotEpisode();
  const result = await narrateEpisode({ episode: draft, engine, voice, audio });
  if (audioPath) await writeNarrationAudio(audioPath, result.audioBuffer);
  return {
    episode: result.episode,
    frames: result.frames,
    durationSeconds: result.durationSeconds,
    audioPath,
    words: result.words,
    segments: result.segments,
    audioBuffer: result.audioBuffer,
  };
}

// Write both the canonical episode JSON and the worker's Remotion props file.
export async function writePilotFiles(episode, outPath = OUT_PATH, workerPropsPath = WORKER_PROPS_PATH) {
  await writeFile(outPath, JSON.stringify(episode, null, 2));
  await writeFile(workerPropsPath, JSON.stringify({ episode }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const narrate = process.argv.includes('--narrate');
  const result = narrate ? await buildNarratedPilotEpisode() : buildPilotEpisode();
  const { episode, frames } = result;
  await writePilotFiles(episode);
  const seconds = (frames / 30).toFixed(1);
  const narration = narrate ? `, real narration ${result.audioBuffer.length} bytes -> ${NARRATION_AUDIO}` : ' (draft; pass --narrate for Edge TTS audio + word-accurate timing)';
  console.log(`Pilot written: ${OUT_PATH} + ${WORKER_PROPS_PATH} — ${episode.scenes.length} shots, ${frames} frames (${seconds}s), ${episode.captions.length} captions${narration}`);
}
