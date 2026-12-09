// Episode schema for "In This City" Roblox-style shorts.
// Validated structure: premise -> hook/escalation/twist/payoff scenes -> captions.
// No external dependencies — pure JS schema validation.

export const VALID_CAMERA_MOVES = new Set(['crash_zoom', 'dolly', 'static', 'whip_pan']);
export const VALID_EXPRESSIONS = new Set(['shocked', 'smug', 'crying', 'neutral', 'laughing', 'angry']);
export const VALID_LOCATIONS = new Set(['street', 'kitchen', 'bedroom', 'school', 'park', 'comment-section', 'haystack', 'moon', 'shark-mouth']);

function assertSet(value, allowed, field) {
  if (!allowed.has(value)) throw new Error(`invalid ${field}: "${value}". Allowed: ${[...allowed].join(', ')}`);
}

export function validateEpisode(episode) {
  if (!episode || typeof episode !== 'object') throw new Error('episode must be an object');
  if (typeof episode.title !== 'string' || !episode.title.trim()) throw new Error('episode.title required');
  if (typeof episode.audio_script !== 'string' || !episode.audio_script.trim()) throw new Error('episode.audio_script required');
  if (!Array.isArray(episode.characters) || episode.characters.length === 0) throw new Error('episode.characters must be non-empty array');
  if (!Array.isArray(episode.scenes) || episode.scenes.length === 0) throw new Error('episode.scenes must be non-empty array');

  for (const c of episode.characters) {
    if (typeof c.character_id !== 'string' || !c.character_id.trim()) throw new Error('character.character_id required');
    if (typeof c.body_color !== 'string') throw new Error('character.body_color required');
    if (typeof c.face_texture !== 'string') throw new Error('character.face_texture required');
  }

  for (const s of episode.scenes) {
    if (typeof s.scene_id !== 'string' || !s.scene_id.trim()) throw new Error('scene.scene_id required');
    if (typeof s.text !== 'string' || !s.text.trim()) throw new Error('scene.text required');
    assertSet(s.camera_move, VALID_CAMERA_MOVES, 'scene.camera_move');
    assertSet(s.character_expression, VALID_EXPRESSIONS, 'scene.character_expression');
    if (!Number.isFinite(s.duration_frames) || s.duration_frames <= 0) throw new Error('scene.duration_frames must be > 0');
    if (!VALID_LOCATIONS.has(s.location_id)) throw new Error(`scene.location_id "${s.location_id}" not in allowed locations`);
  }

  if (Array.isArray(episode.captions)) {
    for (const cap of episode.captions) {
      if (typeof cap.word !== 'string') throw new Error('caption.word required');
      if (!Number.isFinite(cap.start_frame) || cap.start_frame < 0) throw new Error('caption.start_frame must be >= 0');
      if (!Number.isFinite(cap.end_frame) || cap.end_frame <= cap.start_frame) throw new Error('caption.end_frame must be > start_frame');
    }
  }

  return { valid: true };
}

export function normalizeEpisode(raw) {
  validateEpisode(raw);

  const scenes = raw.scenes.map((s, i) => ({
    scene_id: String(s.scene_id ?? `scene-${i}`),
    text: String(s.text).slice(0, 200),
    camera_move: s.camera_move,
    character_expression: s.character_expression,
    duration_frames: Math.round(s.duration_frames),
    location_id: s.location_id,
  }));

  const characters = raw.characters.map((c) => ({
    character_id: String(c.character_id),
    body_color: String(c.body_color),
    face_texture: String(c.face_texture),
    outfit_id: String(c.outfit_id ?? 'default'),
    voice_id: String(c.voice_id ?? 'narrator'),
  }));

  const captions = (raw.captions ?? []).map((c) => ({
    word: String(c.word),
    start_frame: Math.round(c.start_frame),
    end_frame: Math.round(c.end_frame),
  }));

  return {
    version: 1,
    title: String(raw.title).slice(0, 100),
    audio_script: String(raw.audio_script),
    characters,
    scenes,
    captions,
    total_frames: scenes.reduce((n, s) => n + s.duration_frames, 0),
  };
}

export function defaultEpisode() {
  return {
    version: 1,
    title: 'In This City — Episode 001',
    audio_script: 'In this city, nobody can lie about their skills. One citizen wanted to become a Python engineer. But the city demanded proof, not claims.',
    characters: [
      { character_id: 'alice', body_color: '#FF6B6B', face_texture: 'neutral', voice_id: 'narrator' },
      { character_id: 'bob', body_color: '#4ECDC4', face_texture: 'shocked', voice_id: 'critic' },
    ],
    scenes: [
      { scene_id: 's1', text: 'Rule one: no lying about skills.', camera_move: 'static', character_expression: 'neutral', duration_frames: 60, location_id: 'street' },
      { scene_id: 's2', text: 'Alice claims she is a Python engineer.', camera_move: 'dolly', character_expression: 'smug', duration_frames: 60, location_id: 'street' },
      { scene_id: 's3', text: 'The city demands proof.', camera_move: 'crash_zoom', character_expression: 'shocked', duration_frames: 60, location_id: 'street' },
      { scene_id: 's4', text: 'She fails. Back to learning.', camera_move: 'whip_pan', character_expression: 'crying', duration_frames: 60, location_id: 'street' },
    ],
    captions: [],
  };
}
