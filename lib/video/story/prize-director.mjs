// Plan a silent, caption-led cut without a voice service. Each word gets
// at least one frame. The rest of the shot is weighted by word length.
import { FPS } from './timeline.mjs';
import { makeQualityChecker } from './quality.mjs';

export function pose({
  t = 0,
  x = 0,
  y = 0,
  z = 0,
  yaw = 0,
  tilt = 0,
  nod = 0,
  reach = 0,
  stride = 0,
  gaze = 0,
  hug = 0,
} = {}) {
  return [t, x, y, z, yaw, tilt, nod, reach, stride, gaze, hug];
}

export function camera({ t = 0, x = 0, y = 2, z = 9, targetX = 0, targetY = 2, targetZ = 0, roll = 0 } = {}) {
  return [t, x, y, z, targetX, targetY, targetZ, roll];
}

export function directPrize({ title, characters, shots }) {
  if (!Array.isArray(shots) || !shots.length) throw new Error('Provide at least one shot');
  const captions = [];
  let start = 0;
  const scenes = shots.map((shot, index) => {
    const { text, stage, frames, reactions = {}, expression = 'neutral' } = shot;
    if (typeof text !== 'string' || !text.trim()) throw new Error('Missing text at shot ' + (index + 1));
    const words = text.trim().split(/\s+/u);
    if (!Number.isSafeInteger(frames) || frames < words.length)
      throw new Error('Allow one or more frames per word at shot ' + (index + 1));
    const room = frames - words.length;
    const lead = Math.min(2, Math.floor(room / 3));
    const tail = Math.min(4, Math.floor(room / 3));
    const free = room - lead - tail;
    const weights = words.map((w) => 10 + w.length);
    const total = weights.reduce((a, b) => a + b, 0);
    let spent = 0;
    for (const [i, word] of words.entries()) {
      const first = start + lead + i + Math.round((free * spent) / total);
      spent += weights[i];
      const last = start + lead + i + 1 + Math.round((free * spent) / total);
      captions.push({ word, start_time: first / FPS, end_time: last / FPS });
    }
    const id = stage?.speaker ?? shot.focus ?? Object.keys(stage?.poses ?? {})[0] ?? characters?.[0]?.id;
    const scene = {
      scene_id: 'p' + (index + 1),
      text: words.join(' '),
      stage: structuredClone(stage),
      character_id: id,
      character_expression: expression,
      reactions: { ...reactions },
      camera_move: 'dolly',
      start_frame: start,
      duration_frames: frames,
    };
    start += frames;
    return scene;
  });
  const episode = {
    style: 'prize',
    title,
    characters: structuredClone(characters),
    scenes,
    captions,
    audio_script: scenes.map((s) => s.text).join(' '),
  };
  const result = makeQualityChecker().review(episode);
  if (!result.passed)
    throw new Error(result.errors.map((e) => e.path.join('.') + ' ' + e.message).join('\n'));
  return { episode };
}
