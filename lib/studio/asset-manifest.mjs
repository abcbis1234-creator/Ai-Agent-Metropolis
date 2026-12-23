// External asset manifest for "The Last Knock" pilot.
// Binary assets (voice, GLB models, music, SFX) come from external tools:
//   Voice: recorded locally (Audacity) or Kokoro on external worker
//   GLBs: Blender export (Tavi, bot) — vetted local files only
//   Music/SFX: CC0 sources (Kenney, Quaternius, Poly Haven) or self-recorded
//
// Rights rule: unknown rights block release (see credits.mjs).
// These are synthesized placeholders for end-to-end testing. Replace with
// real recorded assets before release.

export const EXTERNAL_ASSETS = {
  // ── Voice ──
  'voice-tavi-l01': {
    id: 'voice-tavi-l01',
    kind: 'audio',
    stem: 'dialogue',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder voice — Tavi line 1 (replace with recorded asset)',
    path: 'assets/audio/voice/tavi-l01.wav',
    notes: 'Placeholder: synthesized tone. Record two takes before release.',
  },
  'voice-tavi-l02': {
    id: 'voice-tavi-l02',
    kind: 'audio',
    stem: 'dialogue',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder voice — Tavi line 2 (replace with recorded asset)',
    path: 'assets/audio/voice/tavi-l02.wav',
    notes: 'Placeholder: synthesized tone. Record two takes before release.',
  },
  'voice-tavi-l03': {
    id: 'voice-tavi-l03',
    kind: 'audio',
    stem: 'dialogue',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder voice — Tavi line 3 (replace with recorded asset)',
    path: 'assets/audio/voice/tavi-l03.wav',
    notes: 'Placeholder: synthesized tone. Record two takes before release.',
  },
  'voice-bot-l20': {
    id: 'voice-bot-l20',
    kind: 'audio',
    stem: 'dialogue',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder voice — bot line (replace with recorded asset)',
    path: 'assets/audio/voice/bot-l20.wav',
    notes: 'Placeholder: synthesized tone. Bot voice: visor character, use gaze/light pulse/posture.',
  },

  // ── 3D models (GLB) ──
  'glb-tavi-v1': {
    id: 'glb-tavi-v1',
    kind: 'model',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder model — Tavi courier (replace with Blender GLB)',
    path: 'assets/models/tavi-v1.glb',
    notes: 'Placeholder: minimal box GLB. Author real rigged character in Blender.',
  },
  'glb-bot-v1': {
    id: 'glb-bot-v1',
    kind: 'model',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder model — repair bot (replace with Blender GLB)',
    path: 'assets/models/bot-v1.glb',
    notes: 'Placeholder: minimal box GLB. Author real rigged character in Blender.',
  },
  'glb-envelope-v1': {
    id: 'glb-envelope-v1',
    kind: 'model',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder model — sealed envelope (replace with Blender GLB)',
    path: 'assets/models/envelope-v1.glb',
    notes: 'Placeholder: minimal box GLB.',
  },
  'glb-locker-17-v1': {
    id: 'glb-locker-17-v1',
    kind: 'model',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder model — locker 17 (replace with Blender GLB)',
    path: 'assets/models/locker-17-v1.glb',
    notes: 'Placeholder: minimal box GLB.',
  },

  // ── SFX (CC0 or self-recorded) ──
  'sfx-rollers-start': {
    id: 'sfx-rollers-start',
    kind: 'audio',
    stem: 'sfx',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder SFX — mail intake rollers',
    path: 'assets/audio/sfx/rollers-start.wav',
    notes: 'Placeholder: synthesized tone.',
  },
  'sfx-knock': {
    id: 'sfx-knock',
    kind: 'audio',
    stem: 'sfx',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder SFX — locker knock',
    path: 'assets/audio/sfx/knock.wav',
    notes: 'Placeholder: synthesized tone.',
  },
  'sfx-motor-stop': {
    id: 'sfx-motor-stop',
    kind: 'audio',
    stem: 'sfx',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder SFX — motor stop',
    path: 'assets/audio/sfx/motor-stop.wav',
    notes: 'Placeholder: synthesized tone.',
  },

  // ── Music ──
  'music-ambient-depot': {
    id: 'music-ambient-depot',
    kind: 'audio',
    stem: 'music',
    source: 'self-created-placeholder',
    license: 'original',
    version: '1.0.0',
    rights: 'cleared',
    evidenceId: null,
    permittedUses: ['pilot', 'shorts'],
    creditText: 'Placeholder music — depot ambience',
    path: 'assets/audio/music/ambient-depot.wav',
    notes: 'Placeholder: synthesized tone.',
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
