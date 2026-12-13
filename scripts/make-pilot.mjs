#!/usr/bin/env node
// Build the 60-90s pilot episode (episode-002) from the continuity bible + shot planner.
// One town square, two recurring characters, 14 shots. Captions in seconds.

import { writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeWorldBible } from '../lib/video/story/world-bible.mjs';
import { makeShotPlanner } from '../lib/video/story/shot-plan.mjs';
import { totalFrames } from '../lib/video/story/timeline.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_PATH = join(ROOT, 'data', 'episode-002.json');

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

export function buildPilotEpisode() {
  const bible = makeWorldBible();
  bible.upsertTown('metropolis', { name: 'Metropolis', theme: 'blocky-day' });
  bible.upsertLocation('town-square', { name: 'Town Square', layout: 'square', props: ['lamp-post', 'bench', 'fountain'], sky: 'day' });
  bible.upsertCharacter('metri', {
    color: '#14b8a6', face_texture: 'neutral', outfit: 'teal hoodie',
    voice: 'en-US-AriaNeural', personality: 'curious',
    relationships: { critic_1: 'checker rival' },
    canonical_facts: ['Metri never claims a skill without proof.'],
  });
  bible.upsertCharacter('critic_1', {
    color: '#ef4444', face_texture: 'smug', outfit: 'red coat',
    voice: 'en-US-GuyNeural', personality: 'calm checker',
    relationships: { metri: 'verifies Metri' },
    canonical_facts: ['The critic only stamps certificates after hidden tests pass.'],
  });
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

if (process.argv[1].endsWith('make-pilot.mjs')) {
  const { episode, frames } = buildPilotEpisode();
  await writeFile(OUT_PATH, JSON.stringify(episode, null, 2));
  console.log(`Pilot written: ${OUT_PATH} — ${episode.scenes.length} shots, ${frames} frames (${(frames / 30).toFixed(1)}s), ${episode.captions.length} captions`);
}
