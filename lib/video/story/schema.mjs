import {checkPrizeStage} from './prize-stage.mjs';
// Episode schema validation for the Metropolis 3D Story Engine.
// Defines the structure of a "In This City" short: story beats, characters,
// scenes, camera moves, captions, and word-level captions. Validated without
// external dependencies (zero npm runtime policy).

const VALID_CAMERA_MOVES = new Set(['static', 'dolly', 'crash_zoom', 'whip_pan', 'dutch_creep', 'push_in']);
const VALID_EXPRESSIONS = new Set(['neutral', 'shocked', 'smug', 'crying', 'angry', 'joyful', 'fearful']);
const VALID_FRAMINGS = new Set(['wide', 'medium', 'close']);
const VALID_ACTIONS = new Set(['wave', 'reach', 'look_up']);
const VALID_HATS = new Set(['cap', 'phones', 'none']);
const VALID_CARD_POSITIONS = new Set(['top', 'center']);
const VALID_STATUSES = new Set(['draft', 'approved', 'rendering', 'rendered', 'rejected']);

function isString(v) { return typeof v === 'string'; }
function isNumber(v) { return typeof v === 'number' && Number.isFinite(v); }
function isArray(v) { return Array.isArray(v); }
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function validateString(field, value, min = 1) {
  if (!isString(value) || value.length < min) return `${field} must be a non-empty string`;
  return null;
}

function validateEnum(field, value, allowed, name) {
  if (!allowed.has(value)) return `${field} must be one of ${[...allowed].join(', ')}`;
  return null;
}

function validatePositiveInt(field, value) {
  if (!Number.isInteger(value) || value <= 0) return `${field} must be a positive integer`;
  return null;
}

function validateNonNegativeInt(field, value) {
  if (!Number.isInteger(value) || value < 0) return `${field} must be a non-negative integer`;
  return null;
}

// Caption times are SECONDS (floats allowed) — the unit quality.mjs and the
// renderer both consume. Frames stay integers on scenes.
function validateNonNegativeSeconds(field, value) {
  if (!isNumber(value) || value < 0) return `${field} must be a non-negative number (seconds)`;
  return null;
}

function validatePositiveSeconds(field, value) {
  if (!isNumber(value) || value <= 0) return `${field} must be a positive number (seconds)`;
  return null;
}

// Validate a single caption entry.
function validateCaption(caption, index) {
  const errors = [];
  if (!isPlainObject(caption)) return [`caption[${index}] must be an object`];
  const e1 = validateString('caption.word', caption.word);
  if (e1) errors.push(`caption[${index}].${e1}`);
  const e2 = validateNonNegativeSeconds('caption.start_time', caption.start_time);
  if (e2) errors.push(`caption[${index}].${e2}`);
  const e3 = validatePositiveSeconds('caption.end_time', caption.end_time);
  if (e3) errors.push(`caption[${index}].${e3}`);
  if (caption.end_time <= caption.start_time) errors.push(`caption[${index}].end_time must be > start_time`);
  return errors;
}

// Validate a single scene entry.
function validateScene(scene, index) {
  const errors = [];
  if (!isPlainObject(scene)) return [`scene[${index}] must be an object`];
  const e1 = validateString('scene.text', scene.text);
  if (e1) errors.push(`scene[${index}].${e1}`);
  const e2 = validateEnum('scene.camera_move', scene.camera_move, VALID_CAMERA_MOVES, 'camera_move');
  if (e2) errors.push(`scene[${index}].${e2}`);
  const e3 = validateEnum('scene.character_expression', scene.character_expression, VALID_EXPRESSIONS, 'character_expression');
  if (e3) errors.push(`scene[${index}].${e3}`);
  const e4 = validatePositiveInt('scene.duration_frames', scene.duration_frames);
  if (e4) errors.push(`scene[${index}].${e4}`);
  if (scene.location !== undefined && !isString(scene.location)) errors.push(`scene[${index}].location must be a string`);
  if (scene.dialogue !== undefined && !isString(scene.dialogue)) errors.push(`scene[${index}].dialogue must be a string`);
  if (scene.character_id !== undefined && scene.character_id !== null && !isString(scene.character_id)) errors.push(`scene[${index}].character_id must be a string`);
  if (scene.start_frame !== undefined && (!Number.isInteger(scene.start_frame) || scene.start_frame < 0)) errors.push(`scene[${index}].start_frame must be a non-negative integer`);
  if (scene.framing !== undefined && !VALID_FRAMINGS.has(scene.framing)) {
    errors.push(`scene[${index}].framing must be one of ${[...VALID_FRAMINGS].join(', ')}`);
  }
  if (scene.action !== undefined && !VALID_ACTIONS.has(scene.action)) {
    errors.push(`scene[${index}].action must be one of ${[...VALID_ACTIONS].join(', ')}`);
  }
  if (scene.reactions !== undefined) {
    if (!isPlainObject(scene.reactions)) errors.push(`scene[${index}].reactions must be an object`);
    else {
      for (const [id, expression] of Object.entries(scene.reactions)) {
        if (!id.trim()) errors.push(`scene[${index}].reactions contains an empty character id`);
        if (!VALID_EXPRESSIONS.has(expression)) errors.push(`scene[${index}].reactions.${id} must be a known expression`);
      }
    }
  }
  if (scene.card !== undefined) {
    const card = scene.card;
    if (!isPlainObject(card)) errors.push(`scene[${index}].card must be an object`);
    else {
      if (!isString(card.title) || !card.title.trim()) errors.push(`scene[${index}].card.title must be a non-empty string`);
      if (card.subtitle !== undefined && !isString(card.subtitle)) errors.push(`scene[${index}].card.subtitle must be a string`);
      if (card.accent !== undefined && !isString(card.accent)) errors.push(`scene[${index}].card.accent must be a color string`);
      if (card.position !== undefined && !VALID_CARD_POSITIONS.has(card.position)) {
        errors.push(`scene[${index}].card.position must be one of ${[...VALID_CARD_POSITIONS].join(', ')}`);
      }
    }
  }
  return errors;
}

// Validate a single character entry.
function validateCharacter(char, index) {
  const errors = [];
  if (!isPlainObject(char)) return [`character[${index}] must be an object`];
  const e1 = validateString('character.id', char.id);
  if (e1) errors.push(`character[${index}].${e1}`);
  const e2 = validateString('character.color', char.color);
  if (e2) errors.push(`character[${index}].${e2}`);
  const e3 = validateString('character.face_texture', char.face_texture);
  if (e3) errors.push(`character[${index}].${e3}`);
  if (char.hat !== undefined && !VALID_HATS.has(char.hat)) {
    errors.push(`character[${index}].hat must be one of ${[...VALID_HATS].join(', ')}`);
  }
  if (char.skin !== undefined && !isString(char.skin)) errors.push(`character[${index}].skin must be a color string`);
  if (char.voice !== undefined && !isString(char.voice)) errors.push(`character[${index}].voice must be a string`);
  return errors;
}

// Main schema validation.
export function validateEpisode(data) {
  const errors = [];

  if (!isPlainObject(data)) return { valid: false, errors: [{ message: 'episode must be an object', path: [] }] };

  if (data.style === 'prize') errors.push(...checkPrizeStage(data));
  else if (data.style !== undefined && data.style !== 'town') {
    errors.push({message:'Unknown episode style', path:['style']});
  } else if (Array.isArray(data.scenes) && data.scenes.some(s => s?.stage !== undefined)) {
    errors.push({message:'Set style to prize to use stage tracks', path:['style']});
  }
  const e1 = validateString('title', data.title);
  if (e1) errors.push({ message: `title.${e1}`, path: ['title'] });

  const e2 = validateString('audio_script', data.audio_script);
  if (e2) errors.push({ message: `audio_script.${e2}`, path: ['audio_script'] });

  if (!isArray(data.characters)) {
    errors.push({ message: 'characters must be an array', path: ['characters'] });
  } else {
    data.characters.forEach((c, i) => {
      validateCharacter(c, i).forEach(e => errors.push({ message: e, path: ['characters', i] }));
    });
  }

  if (!isArray(data.scenes)) {
    errors.push({ message: 'scenes must be an array', path: ['scenes'] });
  } else {
    data.scenes.forEach((s, i) => {
      validateScene(s, i).forEach(e => errors.push({ message: e, path: ['scenes', i] }));
    });
  }

  if (!isArray(data.captions)) {
    errors.push({ message: 'captions must be an array', path: ['captions'] });
  } else {
    data.captions.forEach((c, i) => {
      validateCaption(c, i).forEach(e => errors.push({ message: e, path: ['captions', i] }));
    });
  }

  if (data.lights !== undefined) {
    if (!Array.isArray(data.lights)) errors.push({message: 'lights must be an array', path: ['lights']});
    else data.lights.forEach((light, i) => {
      if (!isString(light?.color) || !Array.isArray(light.keys) || !light.keys.length) {
        errors.push({message: 'light requires color and keys', path: ['lights', i]});
        return;
      }
      let last = -1;
      light.keys.forEach((k, j) => {
        if (!Number.isSafeInteger(k?.frame) || k.frame <= last || k.scale < 0 ||
            ![k.x, k.y, k.z, k.scale].every(isNumber)) {
          errors.push({message: 'invalid or unordered light key', path: ['lights', i, 'keys', j]});
        }
        last = k?.frame;
      });
    });
  }
  if (data.narration !== undefined) {
    if (!isPlainObject(data.narration)) errors.push({ message: 'narration must be an object', path: ['narration'] });
    else {
      if (!isString(data.narration.audio) || !data.narration.audio.trim()) {
        errors.push({ message: 'narration.audio must be a non-empty path', path: ['narration', 'audio'] });
      }
      if (data.narration.voice !== undefined && !isString(data.narration.voice)) {
        errors.push({ message: 'narration.voice must be a string', path: ['narration', 'voice'] });
      }
      if (data.narration.durationSeconds !== undefined
          && (!isNumber(data.narration.durationSeconds) || data.narration.durationSeconds <= 0)) {
        errors.push({ message: 'narration.durationSeconds must be a positive number', path: ['narration', 'durationSeconds'] });
      }
      if (data.narration.voices !== undefined) {
        if (!isPlainObject(data.narration.voices)) {
          errors.push({ message: 'narration.voices must be an object', path: ['narration', 'voices'] });
        } else {
          for (const [id, voice] of Object.entries(data.narration.voices)) {
            if (!id.trim() || !isString(voice) || !voice.trim()) {
              errors.push({ message: 'narration.voices entries must map a character to a voice name', path: ['narration', 'voices', id] });
            }
          }
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

// Sanitize/normalize an episode, applying defaults where missing.
export function normalizeEpisode(data) {
  const normalized = {
    ...(data.style !== undefined && {style: data.style}),
    title: String(data.title ?? 'In This City'),
    audio_script: String(data.audio_script ?? ''),
    characters: Array.isArray(data.characters) ? data.characters : [],
    scenes: Array.isArray(data.scenes) ? data.scenes : [],
    captions: Array.isArray(data.captions) ? data.captions : [],
    ...(data.lights !== undefined && {lights: data.lights}),
    ...(data.narration !== undefined && {narration: data.narration}),
    created_at: Date.now(),
    version: '1.0.0',
  };
  return normalized;
}

// Check if an episode is render-ready (has scenes, captions, characters).
export function isRenderReady(episode) {
  return Boolean(
    episode &&
    episode.scenes &&
    episode.scenes.length > 0 &&
    episode.captions &&
    episode.captions.length > 0 &&
    episode.characters &&
    episode.characters.length > 0
  );
}

export const EPISODE_SCHEMA = {
  validate: validateEpisode,
  normalize: normalizeEpisode,
  isRenderReady,
  VALID_CAMERA_MOVES: [...VALID_CAMERA_MOVES],
  VALID_EXPRESSIONS: [...VALID_EXPRESSIONS],
  VALID_FRAMINGS: [...VALID_FRAMINGS],
  VALID_ACTIONS: [...VALID_ACTIONS],
  VALID_HATS: [...VALID_HATS],
  VALID_CARD_POSITIONS: [...VALID_CARD_POSITIONS],
};
