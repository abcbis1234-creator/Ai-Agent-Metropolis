// Shot Plan module for "In This City" — maps episode scenes to directed camera
// moves and animation events. Outputs a per-shot plan consumable by the
// Three.js / Remotion renderer.

export const CAMERA_PRESETS = {
  crash_zoom: { distance: 2, fov_change: 1.5, shake: true, duration_factor: 0.6 },
  dolly: { distance: 5, fov_change: 1.0, shake: false, duration_factor: 1.0 },
  static: { distance: 6, fov_change: 1.0, shake: false, duration_factor: 1.2 },
  whip_pan: { distance: 4, fov_change: 0.8, shake: true, duration_factor: 0.5 },
};

export const ANIMATION_EVENTS = {
  shocked: { face_swap: true, body_shake: true, zoom_in: true },
  smug: { face_swap: true, head_tilt: true, zoom_in: false },
  crying: { face_swap: true, body_shake: true, zoom_in: false },
  neutral: { face_swap: false, body_shake: false, zoom_in: false },
  laughing: { face_swap: true, body_shake: true, zoom_in: false },
  angry: { face_swap: true, body_shake: false, zoom_in: true },
};

export function ShotPlan({ scene_id, camera_move, character_expression, duration_frames, location_id, character_id } = {}) {
  if (!scene_id || typeof scene_id !== 'string') throw new Error('scene_id required');
  if (!camera_move) throw new Error('camera_move required');
  if (!character_expression) throw new Error('character_expression required');
  if (!duration_frames || duration_frames <= 0) throw new Error('duration_frames must be > 0');

  const preset = CAMERA_PRESETS[camera_move];
  if (!preset) throw new Error(`unknown camera_move: ${camera_move}`);

  const anim = ANIMATION_EVENTS[character_expression] ?? ANIMATION_EVENTS.neutral;

  return {
    scene_id,
    camera_move,
    character_expression,
    duration_frames,
    location_id,
    character_id,
    camera: {
      distance: preset.distance,
      fov_multiplier: preset.fov_change,
      shake: preset.shake,
    },
    animation: {
      face_swap: anim.face_swap,
      body_shake: anim.body_shake,
      zoom_in: anim.zoom_in,
    },
    estimated_ms: Math.round((duration_frames / 30) * 1000),
  };
}

export function episodeToShotPlan(episode) {
  if (!episode || !Array.isArray(episode.scenes)) throw new Error('valid episode required');

  return episode.scenes.map((s, i) => {
    const char = episode.characters?.[i % episode.characters.length];
    return ShotPlan({
      scene_id: s.scene_id,
      camera_move: s.camera_move,
      character_expression: s.character_expression,
      duration_frames: s.duration_frames,
      location_id: s.location_id,
      character_id: char?.character_id,
    });
  });
}

export function shotPlanDuration(plan) {
  if (!Array.isArray(plan)) throw new Error('plan must be an array');
  return plan.reduce((n, s) => n + (s.duration_frames || 0), 0);
}

export function validateShotPlan(plan) {
  if (!Array.isArray(plan) || plan.length === 0) throw new Error('shot plan must be non-empty array');
  for (const s of plan) {
    if (!s.scene_id) throw new Error('shot missing scene_id');
    if (!s.camera_move) throw new Error('shot missing camera_move');
    if (!s.character_expression) throw new Error('shot missing character_expression');
    if (!Number.isFinite(s.duration_frames) || s.duration_frames <= 0) throw new Error('shot has invalid duration_frames');
  }
  return { valid: true, shot_count: plan.length, total_frames: shotPlanDuration(plan) };
}
