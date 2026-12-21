// Shot Planner — turns story beats into directed shots with camera moves,
// framing, speaker-focused blocking, actions, reactions, 2D cards, prop light
// cues, character expressions, and durations for the 3D story engine.

import { timeEpisode } from './narration.mjs';
import { EPISODE_SCHEMA } from './schema.mjs';

// Camera move presets with duration frame recommendations.
const CAMERA_PRESETS = {
  static: { frames: 90, description: 'Fixed shot, no camera movement' },
  dolly: { frames: 120, description: 'Smooth camera push toward subject' },
  crash_zoom: { frames: 60, description: 'Rapid zoom for emphasis or shock' },
  whip_pan: { frames: 45, description: 'Fast horizontal camera swipe' },
  dutch_creep: { frames: 105, description: 'Tilted camera, slowly rotating' },
  push_in: { frames: 90, description: 'Gradual camera move closer to subject' },
};

// Expression keyword rules, checked in order. Beat emotion drives the speaker's
// face and every other character's reaction.
const EXPRESSION_RULES = [
  ['shocked', /\b(shock(?:ed|ing)?|surpris(?:e|ed|ing)|sudden(?:ly)?|unexpected|wait|what|silence fell)\b/i],
  ['smug', /\b(smug|smile[sd]?|grin(?:ned)?|nod(?:ded)?|calm(?:ly)?|confident)\b/i],
  ['joyful', /\b(happy|joy(?:ful)?|delight(?:ed)?|celebrat\w*|dream|filled with people)\b/i],
  ['angry', /\b(angry|furious|rage|shout(?:ed)?|yell(?:ed)?|demand(?:ed)?)\b/i],
  ['fearful', /\b(afraid|scared|fear(?:ful)?|worried|nervous|anxious)\b/i],
  ['crying', /\b(sad|cry(?:ing)?|tears?|wept|sobbed)\b/i],
];

// How the rest of the cast reacts to the speaker's expression. Different
// characters in the same shot take different beats.
const REACTIONS_BY_SPEAKER = {
  smug: ['fearful', 'angry'],
  angry: ['fearful', 'shocked'],
  shocked: ['shocked', 'fearful'],
  joyful: ['joyful', 'smug'],
  fearful: ['fearful', 'shocked'],
  crying: ['crying', 'fearful'],
  neutral: ['neutral', 'smug'],
};

const CARD_LEADING_FILLERS = new Set([
  'and', 'but', 'so', 'because', 'suddenly', 'slowly', 'then', 'meanwhile', 'next', 'now',
  'also', 'still', 'just', 'from', 'that', 'this', 'the', 'a', 'an', 'in', 'of', 'on', 'at', 'to', 'for', 'with',
]);
const PRONOUN_RE = /\b(he|him|his|she|her|hers|they|them|their|it|its)\b/i;
const CARD_ACCENTS = ['#ffb15c', '#5ee7ff', '#ff5fa2', '#ffd447'];

const round = (n) => Math.round(n * 1000) / 1000;
const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Split a script into sentences while keeping terminal punctuation.
function splitSentences(audioScript) {
  return (String(audioScript).match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) ?? [])
    .map((s) => s.trim())
    .filter(Boolean);
}

function characterAliases(character) {
  const aliases = new Set();
  const add = (value) => {
    if (typeof value !== 'string') return;
    const alias = value.trim().toLowerCase();
    if (alias.length >= 3) aliases.add(alias);
  };
  add(character.name);
  add(character.id);
  add(String(character.id ?? '').replace(/_\d+$/, ''));
  for (const part of String(character.id ?? '').split(/[_\-.\s]+/)) {
    if (!/^\d+$/.test(part)) add(part);
  }
  // Longest alias first so "critic_1" wins over "critic" at the same index.
  return [...aliases].sort((a, b) => b.length - a.length);
}

function mentionedCharacter(text, characters) {
  let best = null;
  for (const character of characters) {
    for (const alias of characterAliases(character)) {
      const match = new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'i').exec(text);
      if (!match) continue;
      if (!best || match.index < best.index || (match.index === best.index && alias.length > best.aliasLength)) {
        best = { id: character.id, index: match.index, aliasLength: alias.length };
      }
    }
  }
  return best?.id ?? null;
}

// Speaker-focused blocking: explicit mentions win, pronouns stay with the
// current speaker, and neutral narration keeps the previous speaker on screen.
export function pickSpeaker(text, characters = [], previousId = null, fallbackIndex = 0) {
  if (!characters.length) return null;
  const mention = mentionedCharacter(text, characters);
  if (mention) return mention;
  if (previousId && PRONOUN_RE.test(text)) return previousId;
  if (previousId && characters.some((c) => c.id === previousId)) return previousId;
  return characters[fallbackIndex % characters.length]?.id ?? null;
}

export function pickCameraMove(text, index = 0) {
  const lower = String(text).toLowerCase();
  if (index === 0) return 'static';
  if (/shock|sudden|unexpected|wait|what/i.test(lower)) return 'crash_zoom';
  if (/meanwhile|later|then|next/i.test(lower)) return 'whip_pan';
  if (/look|see|notice|observe/i.test(lower)) return 'dolly';
  if (/creep|slowly|gradually/i.test(lower)) return 'dutch_creep';
  if (/approach|walk toward|come closer|open(?:ed)?\b|kept/i.test(lower)) return 'push_in';
  return 'static';
}

export function pickExpression(text) {
  const lower = String(text).toLowerCase();
  for (const [expression, pattern] of EXPRESSION_RULES) {
    if (pattern.test(lower)) return expression;
  }
  return 'neutral';
}

export function pickFraming({ text, index, total, cameraMove, expression }) {
  const lower = String(text).toLowerCase();
  if (index === 0) return 'wide';
  if (cameraMove === 'crash_zoom') return 'close';
  if (/city|square|town|street|filled with people|crowd/i.test(lower)) return 'wide';
  if (cameraMove === 'whip_pan' || cameraMove === 'dutch_creep') return 'medium';
  if (index === total - 1) return 'close';
  if (/proof|question|smile|stamp|certificate|silence|titles|expert|wait|sudden|verif/i.test(lower) || expression !== 'neutral') {
    return 'close';
  }
  return index % 2 === 0 ? 'medium' : 'close';
}

export function pickAction(text, expression = 'neutral') {
  const lower = String(text).toLowerCase();
  if (/\b(hello|welcome|wave[sd]?|smile[sd]?|grin(?:ned)?|nod(?:ded)?|greet(?:ed|ing)?)\b/i.test(lower) || expression === 'joyful') {
    return 'wave';
  }
  if (/\b(open(?:ed)?|rais(?:e|ed)|stamp(?:ed)?|solv(?:e|ed|ing)|show(?:ed)?|hand|proof|notebook|challenge|ask(?:ed)?)\b/i.test(lower)) {
    return 'reach';
  }
  return 'look_up';
}

export function pickReactions(characters = [], speakerId, expression, sceneIndex = 0) {
  const reactions = {};
  const options = REACTIONS_BY_SPEAKER[expression] ?? ['neutral'];
  const others = characters.filter((c) => c.id !== speakerId);
  others.forEach((character, i) => {
    reactions[character.id] = options[(i + sceneIndex) % options.length];
  });
  return reactions;
}

function cardTitleFromText(text) {
  const words = String(text).replace(/[.!?,;:'"()[\]{}—–]/g, '').split(/\s+/).filter(Boolean);
  let start = 0;
  while (start < words.length - 1 && CARD_LEADING_FILLERS.has(words[start].toLowerCase())) start++;
  const chosen = words.slice(start, start + 3).map((w) => w.toUpperCase());
  return chosen.join(' ') || 'IN THIS CITY';
}

function cardTitleFromTitle(title) {
  const head = String(title ?? '').split(/[—–:|-]/)[0].trim() || 'In This City';
  return head.split(/\s+/).slice(0, 4).join(' ').toUpperCase();
}

// Optional 2D card overlay for the opening, closing, and high-energy beats.
export function pickCard({ text, index, total, cameraMove, episodeTitle }) {
  const accent = CARD_ACCENTS[index % CARD_ACCENTS.length];
  if (index === 0) {
    return { title: cardTitleFromTitle(episodeTitle), accent: '#ffb15c', position: 'top' };
  }
  if (index === total - 1) {
    return { title: cardTitleFromText(text), accent, position: 'top' };
  }
  if (cameraMove === 'crash_zoom' || cameraMove === 'dutch_creep' || cameraMove === 'whip_pan') {
    return { title: cardTitleFromText(text), accent, position: 'top' };
  }
  return undefined;
}

export class ShotPlanner {
  constructor(worldBible) {
    this.worldBible = worldBible;
  }

  // Convert an audio_script into a shot plan: split into sentences, assign
  // speaker, camera move, framing, action, expression, reactions, and card.
  planShots(audio_script, characters = [], { location = 'town-square', title = 'In This City' } = {}) {
    if (!audio_script || typeof audio_script !== 'string') {
      return { shots: [], error: 'audio_script is required' };
    }

    const sentences = splitSentences(audio_script);
    const shots = [];
    let previousId = null;

    for (let i = 0; i < sentences.length; i++) {
      const text = sentences[i].trim();
      const cameraMove = pickCameraMove(text, i);
      const expression = pickExpression(text);
      const framing = pickFraming({ text, index: i, total: sentences.length, cameraMove, expression });
      const action = pickAction(text, expression);

      // Assign speaker (explicit mention > pronoun continuity > round-robin first).
      const character = pickSpeaker(text, characters, previousId, i);
      if (character) previousId = character;
      const reactions = pickReactions(characters, character, expression, i);

      // Duration: base 90 frames + 30 per 10 words.
      const wordCount = text.split(/\s+/).length;
      const frames = 90 + Math.ceil(wordCount / 10) * 30;

      const soundCue = cameraMove === 'crash_zoom' || cameraMove === 'whip_pan'
        ? 'whoosh'
        : expression === 'shocked' ? 'sting' : 'ambience';

      const card = pickCard({ text, index: i, total: sentences.length, cameraMove, episodeTitle: title });

      shots.push({
        scene_id: `scene_${i + 1}`,
        text,
        dialogue: text,
        location,
        sound_cue: soundCue,
        camera_move: cameraMove,
        framing,
        action,
        character_expression: expression,
        reactions,
        ...(card && { card }),
        character_id: character,
        continuity: { mustMatchPrevious: i > 0, character_id: character },
        duration_frames: frames,
        start_frame: shots.length === 0 ? 0 : shots[shots.length - 1].start_frame + shots[shots.length - 1].duration_frames,
      });
    }

    return { shots, sentence_count: sentences.length };
  }

  // Floating prop light cues (two neon lanterns flank the active speaker),
  // keyed in the draft shot timeline so timeEpisode can retime them.
  buildLights(shots, characters = []) {
    if (!shots.length) return undefined;
    const count = characters.length;
    // Mirrors CAST_SPACING in workers/video-three/src/Scene.tsx.
    const position = (i) => (i - (count - 1) / 2) * 2.2;
    const colors = ['#ffb15c', '#5ee7ff'];
    const lights = colors.map((color) => ({ color, keys: [] }));
    for (const shot of shots) {
      const speakerIndex = characters.findIndex((c) => c.id === shot.character_id);
      const x = speakerIndex >= 0 ? position(speakerIndex) : 0;
      const start = shot.start_frame;
      const end = start + shot.duration_frames - 1;
      const mid = start + Math.floor((shot.duration_frames - 1) / 2);
      lights.forEach((light, li) => {
        const side = li === 0 ? -1 : 1;
        // Float beside the speaker's head, clear of faces and never centered on them.
        const baseX = x + side * 0.95;
        const baseY = li === 0 ? 2.82 : 3.02;
        const baseZ = li === 0 ? 0.45 : 0.35;
        light.keys.push({ frame: start, x: baseX, y: baseY, z: baseZ, scale: 0.78 });
        if (mid > start && mid < end) {
          light.keys.push({
            frame: mid,
            x: baseX + side * 0.1,
            y: baseY + 0.16,
            z: baseZ + 0.06,
            scale: 0.94,
          });
        }
        if (end > start) {
          light.keys.push({ frame: end, x: baseX - side * 0.05, y: baseY - 0.06, z: baseZ, scale: 0.78 });
        }
      });
    }
    return lights;
  }

  // Build a full episode from a story premise and audio script.
  buildEpisode({ title, audio_script, characters = [], location = 'town-square', words, durationSeconds }) {
    const shotPlan = this.planShots(audio_script, characters, { location, title });

    const scenes = shotPlan.shots.map((s) => ({
      scene_id: s.scene_id,
      text: s.text,
      dialogue: s.dialogue,
      location: s.location,
      sound_cue: s.sound_cue,
      camera_move: s.camera_move,
      framing: s.framing,
      action: s.action,
      character_expression: s.character_expression,
      reactions: s.reactions,
      ...(s.card && { card: s.card }),
      character_id: s.character_id,
      continuity: s.continuity,
      duration_frames: s.duration_frames,
      start_frame: s.start_frame,
    }));

    const captions = shotPlan.shots.flatMap((s) => {
      const words = s.text.split(/\s+/);
      const captions = [];
      let frameOffset = s.start_frame;
      const framesPerWord = s.duration_frames / words.length;
      for (let wi = 0; wi < words.length; wi++) {
        // Caption times are SECONDS (schema + quality + renderer all consume seconds).
        const toSec = (f) => round(f / 30);
        captions.push({
          word: words[wi],
          start_time: toSec(frameOffset + wi * framesPerWord),
          end_time: toSec(frameOffset + (wi + 1) * framesPerWord),
        });
      }
      return captions;
    });

    const episode = {
      title,
      audio_script,
      characters: characters.map((c) => ({
        id: c.id, color: c.color ?? '#4f8cff', face_texture: c.face_texture ?? 'neutral',
        ...(c.voice !== undefined && {voice: c.voice}),
        ...(c.hat !== undefined && {hat: c.hat}),
        ...(c.skin !== undefined && {skin: c.skin}),
      })),
      scenes,
      captions,
    };
    const lights = this.buildLights(shotPlan.shots, characters);
    if (lights) episode.lights = lights;

    if (words !== undefined || durationSeconds !== undefined) {
      try {
        const timed = timeEpisode(episode, words, durationSeconds);
        return {...timed, episode: EPISODE_SCHEMA.normalize(timed.episode), shots: timed.episode.scenes,
          validation: {valid: true, errors: []}};
      } catch (error) {
        return {episode: null, shots: [], validation: {valid: false, errors: [{message: error.message, path: ['words']}]}};
      }
    }
    const validation = EPISODE_SCHEMA.validate(episode);
    if (!validation.valid) {
      return { episode: null, validation, shots: shotPlan.shots };
    }

    return { episode: EPISODE_SCHEMA.normalize(episode), validation, shots: shotPlan.shots };
  }
}

export function makeShotPlanner(worldBible) {
  return new ShotPlanner(worldBible);
}
