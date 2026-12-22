// External asset manifest for "The Last Knock" pilot.
// Binary assets (voice, GLB models, music, SFX) come from external tools:
//   Voice: recorded locally (Audacity) or Kokoro on external worker
//   GLBs: Blender export (Tavi, bot) — vetted local files only
//   Music/SFX: CC0 sources (Kenney, Quaternius, Poly Haven) or self-recorded
//
// Rights rule: unknown rights block release (see credits.mjs).

export const EXTERNAL_ASSETS = {
  // ── Voice ──
  'voice-tavi-l01': {
    id: 'voice-tavi-l01',
    kind: 'audio',
    stem: 'dialogue',
    source: 'recorded-local',
    license: 'original-consent',
    version: '1.0.0',
    rights: 'unknown', // must be cleared by human review
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original recording — Tavi voice actor',
    path: 'assets/audio/voice/tavi-l01.wav',
    notes: 'Record two takes; keep one natural, one with longer pause. Dry WAV, 48 kHz, mono.',
  },
  'voice-tavi-l02': {
    id: 'voice-tavi-l02',
    kind: 'audio',
    stem: 'dialogue',
    source: 'recorded-local',
    license: 'original-consent',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original recording — Tavi voice actor',
    path: 'assets/audio/voice/tavi-l02.wav',
    notes: 'Record two takes; keep one natural, one with longer pause. Dry WAV, 48 kHz, mono.',
  },
  'voice-tavi-l03': {
    id: 'voice-tavi-l03',
    kind: 'audio',
    stem: 'dialogue',
    source: 'recorded-local',
    license: 'original-consent',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original recording — Tavi voice actor',
    path: 'assets/audio/voice/tavi-l03.wav',
    notes: 'Record two takes; keep one natural, one with longer pause. Dry WAV, 48 kHz, mono.',
  },
  'voice-bot-l20': {
    id: 'voice-bot-l20',
    kind: 'audio',
    stem: 'dialogue',
    source: 'recorded-local',
    license: 'original-consent',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original recording — repair bot voice actor',
    path: 'assets/audio/voice/bot-l20.wav',
    notes: 'Bot voice: visor character, use gaze/light pulse/posture instead of mouth.',
  },

  // ── 3D models (GLB) ──
  'glb-tavi-v1': {
    id: 'glb-tavi-v1',
    kind: 'model',
    source: 'blender-export',
    license: 'original',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original character — Tavi, night courier',
    path: 'assets/models/tavi-v1.glb',
    notes: 'Rigid pivots, head/hand/shoe/prop anchors separate. Bake constraints to reproducible transforms.',
  },
  'glb-bot-v1': {
    id: 'glb-bot-v1',
    kind: 'model',
    source: 'blender-export',
    license: 'original',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original character — repair bot',
    path: 'assets/models/bot-v1.glb',
    notes: 'Repair bot that unfolds envelope into wiring diagram.',
  },
  'glb-envelope-v1': {
    id: 'glb-envelope-v1',
    kind: 'model',
    source: 'blender-export',
    license: 'original',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original prop — sealed envelope',
    path: 'assets/models/envelope-v1.glb',
    notes: 'Seal matches repair bot badge from team photo.',
  },
  'glb-locker-17-v1': {
    id: 'glb-locker-17-v1',
    kind: 'model',
    source: 'blender-export',
    license: 'original',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original set — locker 17',
    path: 'assets/models/locker-17-v1.glb',
    notes: 'Jammed shut, trembles on knock.',
  },

  // ── SFX (CC0 or self-recorded) ──
  'sfx-rollers-start': {
    id: 'sfx-rollers-start',
    kind: 'audio',
    stem: 'sfx',
    source: 'self-recorded',
    license: 'original',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original SFX — mail intake rollers',
    path: 'assets/audio/sfx/rollers-start.wav',
    notes: 'Record or synthesize. 48 kHz WAV.',
  },
  'sfx-knock': {
    id: 'sfx-knock',
    kind: 'audio',
    stem: 'sfx',
    source: 'self-recorded',
    license: 'original',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original SFX — locker knock',
    path: 'assets/audio/sfx/knock.wav',
    notes: 'Three knocks at frames 62, 71, 80 (S03).',
  },
  'sfx-motor-stop': {
    id: 'sfx-motor-stop',
    kind: 'audio',
    stem: 'sfx',
    source: 'self-recorded',
    license: 'original',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original SFX — motor stop',
    path: 'assets/audio/sfx/motor-stop.wav',
    notes: 'Motor stops at frame 75.',
  },

  // ── Music ──
  'music-ambient-depot': {
    id: 'music-ambient-depot',
    kind: 'audio',
    stem: 'music',
    source: 'self-composed',
    license: 'original',
    version: '1.0.0',
    rights: 'unknown',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Original music — depot ambience',
    path: 'assets/audio/music/ambient-depot.wav',
    notes: 'Muted at first reply; room tone retained. Ducked under dialogue.',
  },
};

export function listAssets() {
  return Object.values(EXTERNAL_ASSETS);
}

export function getAsset(id) {
  return EXTERNAL_ASSETS[id] || null;
}

export function unapprovedAssets() {
  return Object.values(EXTERNAL_ASSETS).filter((a) => a.rights !== 'cleared');
}

export function allCleared() {
  return unapprovedAssets().length === 0;
}

export const ASSET_DIRS = [
  'assets/audio/voice',
  'assets/audio/sfx',
  'assets/audio/music',
  'assets/models',
];
