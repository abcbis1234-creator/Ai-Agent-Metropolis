// Story Director for "In This City" shorts.
// Takes a premise and produces a validated Episode following the Goopie format:
// Hook (rule introduction) -> Escalation (consequences) -> Twist -> Payoff.
// Output conforms to schema.mjs EpisodeSchema.

import { normalizeEpisode, defaultEpisode, VALID_LOCATIONS } from './schema.mjs';

const BEAT_STRUCTURE = [
  { name: 'hook', weight: 0.2, description: 'Introduce the absurd city rule' },
  { name: 'escalation', weight: 0.4, description: 'Citizen breaks/follows rule, chaos builds' },
  { name: 'twist', weight: 0.2, description: 'Unexpected reversal or consequence' },
  { name: 'payoff', weight: 0.2, description: 'Punchline or lesson' },
];

const LOCATION_SEQUENCE = ['street', 'school', 'park', 'comment-section', 'haystack', 'moon', 'shark-mouth'];

function distributeFrames(totalFrames, weights) {
  const frames = [];
  let remaining = totalFrames;
  for (let i = 0; i < weights.length - 1; i++) {
    const f = Math.round(totalFrames * weights[i]);
    frames.push(Math.max(30, f));
    remaining -= f;
  }
  frames.push(Math.max(30, remaining));
  return frames;
}

export function directStory({ premise, title = 'In This City', total_frames = 240, characters = null } = {}) {
  if (!premise || typeof premise !== 'string' || !premise.trim()) throw new Error('premise required');

  const charList = characters ?? [
    { character_id: 'alice', body_color: '#FF6B6B', face_texture: 'neutral' },
    { character_id: 'bob', body_color: '#4ECDC4', face_texture: 'shocked' },
  ];

  const weights = BEAT_STRUCTURE.map((b) => b.weight);
  const frameAllocs = distributeFrames(total_frames, weights);

  const scenes = [];
  let frameOffset = 0;

  for (let i = 0; i < BEAT_STRUCTURE.length; i++) {
    const beat = BEAT_STRUCTURE[i];
    const duration = frameAllocs[i];
    const loc = LOCATION_SEQUENCE[i % LOCATION_SEQUENCE.length];
    const charIdx = i % charList.length;
    const char = charList[charIdx];

    const cameraMoves = ['static', 'dolly', 'crash_zoom', 'whip_pan'];
    const expressions = ['neutral', 'shocked', 'smug', 'crying'];

    scenes.push({
      scene_id: `s${i + 1}`,
      text: `${beat.description.charAt(0).toUpperCase() + beat.description.slice(1)}: ${String(premise).slice(0, 120)}`,
      camera_move: cameraMoves[i % cameraMoves.length],
      character_expression: expressions[i % expressions.length],
      duration_frames: duration,
      location_id: loc,
    });

    frameOffset += duration;
  }

  const raw = {
    version: 1,
    title,
    audio_script: premise,
    characters: charList,
    scenes,
    captions: [],
  };

  return normalizeEpisode(raw);
}

export function directFromTemplate({ template = 'skill-proof', total_frames = 240 } = {}) {
  const templates = {
    'skill-proof': `In this city, no citizen can claim a skill without proof. One citizen wanted to become a Python engineer. But the city demanded evidence, not boasts.`,
    'reverse-aging': `In this city, everyone ages backwards. My grandpa turned 80… so I hid under his crib to see what happens at zero.`,
    'comment-section': `In this city, everyone lives in the comment section. I looked inside mine… and found someone looking back.`,
    'word-comes-true': `In this city, everybody can write one word and it comes true. I wrote "chaos".`,
    'body-swap': `In this city, you wake up in a different body every morning. Today I woke up as my own critic.`,
  };

  const premise = templates[template];
  if (!premise) throw new Error(`unknown template: ${template}. Available: ${Object.keys(templates).join(', ')}`);

  return directStory({ premise, title: `In This City — ${template}`, total_frames });
}

export function episodeBeats(episode) {
  if (!episode || !Array.isArray(episode.scenes)) throw new Error('valid episode required');
  return episode.scenes.map((s) => ({
    scene_id: s.scene_id,
    beat: s.text.slice(0, 60),
    camera_move: s.camera_move,
    expression: s.character_expression,
    duration_frames: s.duration_frames,
    location: s.location_id,
  }));
}
