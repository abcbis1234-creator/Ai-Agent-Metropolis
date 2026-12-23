// Full pilot story plan — "The Last Knock" (Stage C, finished pilot).
// 23 shots, 2,880 frames, 96 seconds at 30 FPS.
// Frame convention: inclusive start, exclusive end (0..N-1).
// Source: research §10 "The Last Knock" full story structure.

export const PILOT_FPS = 30;
export const PILOT_TOTAL_FRAMES = 2880;
export const PILOT_DURATION_SEC = 96;

export const FULL_SHOTS = [
  // Beat 1: 0–3 s — What made that sound? Envelope shakes in intake slot.
  { id: 'S01', start_frame: 0, end_exclusive: 30, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L01', sound: 'rollers_start', staging: 'Very close. Envelope halfway inside slot. Rollers move first, then paper against them.' },
  { id: 'S02', start_frame: 30, end_exclusive: 60, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L02', sound: 'envelope_shakes', staging: 'Envelope shakes against intake. Motor stops mid-note.' },
  { id: 'S03', start_frame: 60, end_exclusive: 90, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'shocked', take: 'L03', sound: 'first_knock', staging: 'Three knocks interrupt the motor. Tavi turns toward sound.' },

  // Beat 2: 3–12 s — Is something inside? Locker knock.
  { id: 'S04', start_frame: 90, end_exclusive: 150, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'dolly', character_expression: 'fearful', take: 'L04', sound: 'tavi_holds_envelope', staging: 'Tavi holds envelope to visor. Second knock from abandoned locker.' },
  { id: 'S05', start_frame: 150, end_exclusive: 210, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'whip_pan', character_expression: 'shocked', take: 'L05', sound: 'locker_knock', staging: 'Camera pans to abandoned locker behind Tavi. Locker trembles.' },
  { id: 'S06', start_frame: 210, end_exclusive: 270, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'fearful', take: 'L06', sound: 'locker_trembles', staging: 'Locker 17 trembles. Tavi hesitates.' },
  { id: 'S07', start_frame: 270, end_exclusive: 330, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'push_in', character_expression: 'fearful', take: 'L07', sound: 'third_knock', staging: 'Third knock from behind wall. Tavi moves toward locker 17.' },
  { id: 'S08', start_frame: 330, end_exclusive: 360, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L08', sound: 'locker_17_jammed', staging: 'Locker 17 is jammed shut.' },

  // Beat 3: 12–25 s — Who is missing? Badge match.
  { id: 'S09', start_frame: 360, end_exclusive: 450, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'dutch_creep', character_expression: 'shocked', take: 'L09', sound: 'badge_pull', staging: 'Seal matches badge of small repair bot in old team photo.' },
  { id: 'S10', start_frame: 450, end_exclusive: 540, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'crash_zoom', character_expression: 'shocked', take: 'L10', sound: 'team_photo', staging: 'Old team photo shown. Repair bot badge matches envelope seal.' },
  { id: 'S11', start_frame: 540, end_exclusive: 630, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'fearful', take: 'L11', sound: 'hesitate', staging: 'Tavi hesitates. Emergency release will destroy access badge.' },
  { id: 'S12', start_frame: 630, end_exclusive: 720, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'fearful', take: 'L12', sound: 'exit_locking', staging: 'Sign shows exit locking. Time pressure.' },
  { id: 'S13', start_frame: 720, end_exclusive: 750, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L13', sound: 'decision', staging: 'Tavi decides to try mail slot.' },

  // Beat 4: 25–41 s — Is there another way? Mail slot.
  { id: 'S14', start_frame: 750, end_exclusive: 840, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'push_in', character_expression: 'fearful', take: 'L14', sound: 'mail_slot_try', staging: 'Tavi tries mail slot. Envelope slips through.' },
  { id: 'S15', start_frame: 840, end_exclusive: 930, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L15', sound: 'envelope_slips', staging: 'Envelope slips through mail slot. Knocking stops.' },
  { id: 'S16', start_frame: 930, end_exclusive: 1020, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L16', sound: 'empty_hand', staging: 'Hold the empty hand after failed attempt.' },
  { id: 'S17', start_frame: 1020, end_exclusive: 1110, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L17', sound: 'faint_tap', staging: 'Faint tap returns. Tavi considers.' },
  { id: 'S18', start_frame: 1110, end_exclusive: 1200, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'dolly', character_expression: 'smug', take: 'L18', sound: 'badge_snap', staging: 'Tavi snaps badge into release.' },
  { id: 'S19', start_frame: 1200, end_exclusive: 1230, cast: ['tavi-v1'], set: 'depot-v1', camera_move: 'crash_zoom', character_expression: 'shocked', take: 'L19', sound: 'locker_opens_exit_locks', staging: 'Locker opens. Exit locks behind.' },

  // Beat 5: 41–58 s — What would you give up? / Who rescues whom?
  { id: 'S20', start_frame: 1230, end_exclusive: 1440, cast: ['tavi-v1', 'bot-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L20', sound: 'bot_unfolds', staging: 'Repair bot unfolds envelope into wiring diagram.' },
  { id: 'S21', start_frame: 1440, end_exclusive: 1740, cast: ['bot-v1'], set: 'depot-v1', camera_move: 'push_in', character_expression: 'neutral', take: 'L21', sound: 'wiring_reconnect', staging: 'Bot reconnects exit with wiring diagram. Exit reopens.' },
  { id: 'S22', start_frame: 1740, end_exclusive: 2160, cast: ['tavi-v1', 'bot-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'joyful', take: 'L22', sound: 'leaving_together', staging: 'Tavi and bot leave together.' },
  { id: 'S23', start_frame: 2160, end_exclusive: 2880, cast: ['tavi-v1', 'bot-v1'], set: 'depot-v1', camera_move: 'static', character_expression: 'neutral', take: 'L23', sound: 'tap_back', staging: 'Bot taps three times on Tavi hand. Tavi taps back.' },
];

export function fullTotalFrames() {
  return FULL_SHOTS.reduce((sum, s) => sum + (s.end_exclusive - s.start_frame), 0);
}

export function fullValidate() {
  const errors = [];
  let cursor = 0;
  for (const s of FULL_SHOTS) {
    if (s.start_frame !== cursor) errors.push(`${s.id}: start_frame ${s.start_frame} != expected ${cursor}`);
    if (s.end_exclusive <= s.start_frame) errors.push(`${s.id}: end_exclusive not > start`);
    cursor = s.end_exclusive;
  }
  if (cursor !== PILOT_TOTAL_FRAMES) errors.push(`total ${cursor} != ${PILOT_TOTAL_FRAMES}`);
  return { ok: errors.length === 0, errors, totalFrames: cursor };
}

export function fullEpisode() {
  return {
    schema: 'episode-v2',
    fps: PILOT_FPS,
    audioHz: 48000,
    canvas: [1080, 1920],
    totalFrames: PILOT_TOTAL_FRAMES,
    title: 'The Last Knock',
    audio_script: "I shred lost mail. Tonight it knocked back.",
    characters: [
      { id: 'tavi-v1', color: '#4f8cff', face_texture: 'visor', glbSrc: null },
      { id: 'bot-v1', color: '#ffdbac', face_texture: 'screen', glbSrc: null },
    ],
    scenes: FULL_SHOTS.map((s) => ({
      id: s.id,
      text: s.staging,
      camera_move: s.camera_move,
      character_expression: s.character_expression,
      duration_frames: s.end_exclusive - s.start_frame,
      start_frame: s.start_frame,
      character_id: s.cast[0],
      cast: s.cast,
      location: s.set,
      take: s.take,
      sound: s.sound,
    })),
    captions: [],
    review: { story: 'pending', render: 'pending', release: 'blocked' },
  };
}
