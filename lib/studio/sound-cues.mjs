// Sound cues — frame-accurate sound events per shot for the full pilot.
// Mixed later in FFmpeg (4 stems: dialogue, SFX, ambience, music).
// Frame numbers are absolute (0..2879) within the 96-second timeline.

export const SOUND_CUES = {
  S01: [
    { id: 's01-rollers', frame: 0, stem: 'sfx', sound: 'rollers_start', gain: 0.8 },
    { id: 's01-paper', frame: 10, stem: 'sfx', sound: 'paper_against_rollers', gain: 0.6 },
  ],
  S02: [
    { id: 's02-envelope_shake', frame: 35, stem: 'sfx', sound: 'envelope_shake', gain: 0.7 },
  ],
  S03: [
    { id: 's03-knock1', frame: 62, stem: 'sfx', sound: 'knock', gain: 0.9 },
    { id: 's03-knock2', frame: 71, stem: 'sfx', sound: 'knock', gain: 0.9 },
    { id: 's03-knock3', frame: 80, stem: 'sfx', sound: 'knock', gain: 0.9 },
  ],
  S04: [
    { id: 's04-tavi_holds', frame: 100, stem: 'sfx', sound: 'tavi_holds_envelope', gain: 0.7 },
  ],
  S05: [
    { id: 's05-locker_knock', frame: 160, stem: 'sfx', sound: 'locker_knock', gain: 0.9 },
  ],
  S06: [
    { id: 's06-locker_tremble', frame: 220, stem: 'sfx', sound: 'locker_trembles', gain: 0.8 },
  ],
  S07: [
    { id: 's07-third_knock', frame: 280, stem: 'sfx', sound: 'third_knock', gain: 0.9 },
  ],
  S08: [
    { id: 's08-locker_jammed', frame: 340, stem: 'sfx', sound: 'locker_17_jammed', gain: 0.7 },
  ],
  S09: [
    { id: 's09-badge_pull', frame: 370, stem: 'sfx', sound: 'badge_pull', gain: 0.8 },
  ],
  S10: [
    { id: 's10-team_photo', frame: 460, stem: 'sfx', sound: 'team_photo', gain: 0.7 },
  ],
  S11: [
    { id: 's11-hesitate', frame: 550, stem: 'sfx', sound: 'hesitate', gain: 0.6 },
  ],
  S12: [
    { id: 's12-exit_locking', frame: 640, stem: 'sfx', sound: 'exit_locking', gain: 0.7 },
  ],
  S13: [
    { id: 's13-decision', frame: 730, stem: 'sfx', sound: 'decision', gain: 0.6 },
  ],
  S14: [
    { id: 's14-mail_slot_try', frame: 760, stem: 'sfx', sound: 'mail_slot_try', gain: 0.7 },
  ],
  S15: [
    { id: 's15-envelope_slips', frame: 850, stem: 'sfx', sound: 'envelope_slips', gain: 0.7 },
  ],
  S16: [
    { id: 's16-empty_hand', frame: 940, stem: 'sfx', sound: 'empty_hand', gain: 0.5 },
  ],
  S17: [
    { id: 's17-faint_tap', frame: 1030, stem: 'sfx', sound: 'faint_tap', gain: 0.6 },
  ],
  S18: [
    { id: 's18-badge_snap', frame: 1120, stem: 'sfx', sound: 'badge_snap', gain: 0.8 },
  ],
  S19: [
    { id: 's19-locker_opens', frame: 1210, stem: 'sfx', sound: 'locker_opens_exit_locks', gain: 0.8 },
  ],
  S20: [
    { id: 's20-bot_unfolds', frame: 1240, stem: 'sfx', sound: 'bot_unfolds', gain: 0.7 },
  ],
  S21: [
    { id: 's21-wiring_reconnect', frame: 1450, stem: 'sfx', sound: 'wiring_reconnect', gain: 0.7 },
  ],
  S22: [
    { id: 's22-leaving', frame: 1750, stem: 'sfx', sound: 'leaving_together', gain: 0.7 },
  ],
  S23: [
    { id: 's23-tap_back', frame: 2170, stem: 'sfx', sound: 'tap_back', gain: 0.7 },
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
