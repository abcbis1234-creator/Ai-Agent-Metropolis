// Episode-to-props adapter — converts a ShotPlanner episode into the
// Remotion worker episode.props.json format consumed by the 3D renderer.
// Bridges the lib/video story engine and workers/video-three so a brief can
// flow end-to-end: ShotPlanner.buildEpisode() -> episode props -> Remotion render.
import { EPISODE_SCHEMA } from './schema.mjs';
import { FPS } from './timeline.mjs';

const DEFAULT_WORLD = { town: 'metropolis', location: 'town-square' };

// Map a story-engine scene to a Remotion renderer scene. Renderer fields match
// the story schema exactly (camera_move, character_expression, character_id,
// duration_frames, start_frame) — only world/location metadata is added.
function sceneToPropsScene(scene, index) {
  return {
    ...scene,
    scene_id: scene.scene_id ?? `scene_${index + 1}`,
    text: String(scene.text ?? '').trim(),
    dialogue: String(scene.dialogue ?? scene.text ?? '').trim(),
    location: String(scene.location ?? 'town-square').trim(),
    sound_cue: String(scene.sound_cue ?? 'ambience').trim(),
    camera_move: scene.camera_move ?? 'static',
    character_expression: scene.character_expression ?? 'neutral',
    character_id: scene.character_id ?? null,
    continuity: scene.continuity ?? { mustMatchPrevious: index > 0, character_id: scene.character_id ?? null },
    duration_frames: Number.isInteger(scene.duration_frames) && scene.duration_frames > 0 ? scene.duration_frames : 90,
    start_frame: Number.isInteger(scene.start_frame) && scene.start_frame >= 0 ? scene.start_frame : 0,
  };
}

// Map a story-engine character to a Remotion renderer character.
function characterToPropsCharacter(char) {
  return {
    ...char,
    id: String(char.id ?? 'char-unknown'),
    color: String(char.color ?? '#4f8cff'),
    face_texture: String(char.face_texture ?? 'neutral'),
  };
}

// Convert a ShotPlanner episode (or raw episode object) into Remotion props.
// Returns { episode, validation } where validation reports schema errors.
// The returned episode is schema-normalized and render-ready.
export function episodeToProps(raw, { world = DEFAULT_WORLD, version = '1.0.0' } = {}) {
  const validation = EPISODE_SCHEMA.validate(raw);
  if (!validation.valid) {
    return { episode: null, validation };
  }

  const normalized = EPISODE_SCHEMA.normalize(raw);

  const characters = Array.isArray(normalized.characters) ? normalized.characters.map(characterToPropsCharacter) : [];
  const scenes = Array.isArray(normalized.scenes) ? normalized.scenes.map(sceneToPropsScene) : [];
  const captions = Array.isArray(normalized.captions) ? normalized.captions : [];

  const totalFrames = scenes.reduce((max, s) => Math.max(max, (s.start_frame ?? 0) + (s.duration_frames ?? 0)), 0);

  const episode = {
    title: String(normalized.title ?? 'In This City'),
    audio_script: String(normalized.audio_script ?? ''),
    characters,
    scenes,
    captions,
    created_at: Date.now(),
    version,
    world: { ...DEFAULT_WORLD, ...world },
  };

  const episodeValidation = EPISODE_SCHEMA.validate(episode);
  if (!episodeValidation.valid) {
    return { episode: null, validation: episodeValidation };
  }

  const normalizedEpisode = EPISODE_SCHEMA.normalize(episode);
  // Preserve world metadata (not part of the base schema).
  normalizedEpisode.world = { ...DEFAULT_WORLD, ...world };

  return {
    episode: normalizedEpisode,
    validation: { valid: true, errors: [] },
    totalFrames,
    durationSec: totalFrames / FPS,
    renderReady: EPISODE_SCHEMA.isRenderReady(episode),
  };
}

// Write episode props to a .props.json file for the Remotion worker CLI.
export async function writeEpisodeProps(episode, propsPath) {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  const props = { episode };
  await mkdir(dirname(propsPath), { recursive: true });
  await writeFile(propsPath, JSON.stringify(props, null, 2), 'utf8');
  return propsPath;
}
