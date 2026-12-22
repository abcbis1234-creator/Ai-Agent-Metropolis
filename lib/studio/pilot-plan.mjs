// Pilot plan — "The Last Knock" opening (Stage B acting test).
// 6 shots, 450 frames, 15 seconds at 30 FPS.
// Frame convention: inclusive start, exclusive end (0..N-1).
// Source: research §11 detailed opening sequence.

export const PILOT_FPS = 30;
export const PILOT_TOTAL_FRAMES = 450;
export const PILOT_DURATION_SEC = 15;

export const PILOT_SHOTS = [
  {
    id: 'S01',
    start_frame: 0,
    end_exclusive: 36,
    cast: ['tavi-v1'],
    set: 'depot-v1',
    camera_move: 'static',
    character_expression: 'neutral',
    take: 'L01',
    sound: 'rollers_start',
    staging: 'Very close. The envelope is halfway inside the slot. Rollers move first. Then the paper moves against them.',
  },
  {
    id: 'S02',
    start_frame: 36,
    end_exclusive: 90,
    cast: ['tavi-v1'],
    set: 'depot-v1',
    camera_move: 'static',
    character_expression: 'shocked',
    take: 'L02',
    sound: 'knocks_39_51_69_motor_stop_75',
    staging: 'Medium. Tavi catches it. Opening line ends. Knocks at frames 39, 51, 69. Eyes turn first. Stop the motor at 75.',
  },
  {
    id: 'S03',
    start_frame: 90,
    end_exclusive: 156,
    cast: ['tavi-v1'],
    set: 'depot-v1',
    camera_move: 'push_in',
    character_expression: 'fearful',
    take: 'L03',
    sound: 'thumb_loosens_letter_flattens',
    staging: 'Tight on the grip. Is there a tiny passenger? Thumb loosens. Letter flattens. Leave room for a breath.',
  },
  {
    id: 'S04',
    start_frame: 156,
    end_exclusive: 246,
    cast: ['tavi-v1'],
    set: 'depot-v1',
    camera_move: 'dolly',
    character_expression: 'neutral',
    take: 'L04',
    sound: 'taps_twice',
    staging: 'Profile. Tavi raises it to the visor and taps twice. Head tilt follows the second tap. No score under the reply.',
  },
  {
    id: 'S05',
    start_frame: 246,
    end_exclusive: 360,
    cast: ['tavi-v1'],
    set: 'depot-v1',
    camera_move: 'whip_pan',
    character_expression: 'shocked',
    take: 'L05',
    sound: 'locker_trembles',
    staging: 'Over the shoulder. A locker trembles behind Tavi. Move sound to locker. Cut on eye shift.',
  },
  {
    id: 'S06',
    start_frame: 360,
    end_exclusive: 450,
    cast: ['tavi-v1'],
    set: 'depot-v1',
    camera_move: 'crash_zoom',
    character_expression: 'smug',
    take: 'L06',
    sound: 'seal_match_emblem',
    staging: 'Insert. The seal matches the photograph. Show emblem at both scales. Turn toward locker 17.',
  },
];

export function pilotTotalFrames() {
  return PILOT_SHOTS.reduce((sum, s) => sum + (s.end_exclusive - s.start_frame), 0);
}

export function pilotValidate() {
  const errors = [];
  let cursor = 0;
  for (const s of PILOT_SHOTS) {
    if (s.start_frame !== cursor) errors.push(`${s.id}: start_frame ${s.start_frame} != expected ${cursor}`);
    if (s.end_exclusive <= s.start_frame) errors.push(`${s.id}: end_exclusive not > start`);
    cursor = s.end_exclusive;
  }
  if (cursor !== PILOT_TOTAL_FRAMES) errors.push(`total ${cursor} != ${PILOT_TOTAL_FRAMES}`);
  return { ok: errors.length === 0, errors, totalFrames: cursor };
}

export function pilotEpisode() {
  return {
    schema: 'episode-v2',
    fps: PILOT_FPS,
    audioHz: 48000,
    canvas: [1080, 1920],
    totalFrames: PILOT_TOTAL_FRAMES,
    title: 'The Last Knock — Opening',
    audio_script: "I shred lost mail. Tonight it knocked back.",
    characters: [
      { id: 'tavi-v1', color: '#4f8cff', face_texture: 'visor', glbSrc: null },
    ],
    scenes: PILOT_SHOTS.map((s) => ({
      id: s.id,
      text: s.staging,
      camera_move: s.camera_move,
      character_expression: s.character_expression,
      duration_frames: s.end_exclusive - s.start_frame,
      start_frame: s.start_frame,
      character_id: s.cast[0],
      location: s.set,
      take: s.take,
      sound: s.sound,
    })),
    captions: [],
    review: { story: 'pending', render: 'pending', release: 'blocked' },
  };
}
