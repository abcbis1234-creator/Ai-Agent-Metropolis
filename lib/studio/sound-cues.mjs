// Sound cues — frame-accurate sound events per shot for the pilot.
// Mixed later in FFmpeg (4 stems: dialogue, SFX, ambience, music).

export const SOUND_CUES = {
  S01: [
    { id: 's01-rollers', frame: 0, stem: 'sfx', sound: 'rollers_start', gain: 0.8 },
    { id: 's01-paper', frame: 10, stem: 'sfx', sound: 'paper_against_rollers', gain: 0.6 },
  ],
  S02: [
    { id: 's02-knock1', frame: 39, stem: 'sfx', sound: 'knock', gain: 0.9 },
    { id: 's02-knock2', frame: 51, stem: 'sfx', sound: 'knock', gain: 0.9 },
    { id: 's02-knock3', frame: 69, stem: 'sfx', sound: 'knock', gain: 0.9 },
    { id: 's02-motor_stop', frame: 75, stem: 'sfx', sound: 'motor_stop', gain: 0.8 },
  ],
  S03: [
    { id: 's03-thumb', frame: 100, stem: 'sfx', sound: 'thumb_loosens', gain: 0.5 },
    { id: 's03-flatten', frame: 120, stem: 'sfx', sound: 'letter_flattens', gain: 0.5 },
    { id: 's03-breath', frame: 140, stem: 'sfx', sound: 'breath', gain: 0.4 },
  ],
  S04: [
    { id: 's04-tap1', frame: 180, stem: 'sfx', sound: 'tap', gain: 0.7 },
    { id: 's04-tap2', frame: 200, stem: 'sfx', sound: 'tap', gain: 0.7 },
    { id: 's04-head_tilt', frame: 210, stem: 'sfx', sound: 'head_tilt', gain: 0.3 },
  ],
  S05: [
    { id: 's05-locker_tremble', frame: 260, stem: 'sfx', sound: 'locker_trembles', gain: 0.8 },
    { id: 's05-eye_shift', frame: 300, stem: 'sfx', sound: 'eye_shift', gain: 0.4 },
  ],
  S06: [
    { id: 's06-seal_match', frame: 380, stem: 'sfx', sound: 'seal_match', gain: 0.7 },
    { id: 's06-emblem', frame: 410, stem: 'sfx', sound: 'emblem_reveal', gain: 0.6 },
  ],
};

export function soundCuesForShot(shotId) {
  return SOUND_CUES[shotId] ?? [];
}

export function allSoundCues() {
  return Object.values(SOUND_CUES).flat();
}

export function soundStems() {
  return ['dialogue', 'sfx', 'ambience', 'music'];
}
