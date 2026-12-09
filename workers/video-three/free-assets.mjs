// Free asset providers for "In This City" video pipeline.
// Wraps zero-cost services: Voicebox (TTS), wordcaps/legendaai (captions),
// sfxmint/plinkfx (SFX). All HTTP clients degrade gracefully when services
// are unavailable, returning deterministic placeholder assets.

const VOICEBOX_BASE = process.env.VOICEBOX_BASE ?? 'http://localhost:17493';
const WORDCAPS_BASE = process.env.WORDCAPS_BASE ?? 'http://localhost:8765';
const SFXMINT_BASE = process.env.SFXMINT_BASE ?? 'http://localhost:8080';

const FETCH_TIMEOUT_MS = 8000;

function withTimeout(promise, ms) {
  let timer;
  const race = Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`fetch timeout after ${ms}ms`)), ms);
    }),
  ]);
  return race.finally(() => clearTimeout(timer));
}

async function fetchJson(url, opts = {}) {
  try {
    const res = await withTimeout(fetch(url, opts), FETCH_TIMEOUT_MS);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) return await res.json();
    return { ok: true, status: res.status, body: await res.text() };
  } catch (e) {
    return { ok: false, error: e.message, url };
  }
}

// ---------------------------------------------------------------------------
// Voicebox TTS — free local text-to-speech (MIT, localhost:17493)
// ---------------------------------------------------------------------------

export const VOICEBOX_VOICES = {
  narrator: 'narrator',
  critic: 'critic',
  alice: 'alice',
  bob: 'bob',
  charlie: 'charlie',
};

export async function synthesizeSpeech({ text, voiceId = 'narrator', outputPath } = {}) {
  if (!text || typeof text !== 'string') throw new Error('text required');
  const voice = VOICEBOX_VOICES[voiceId] ?? VOICEBOX_VOICES.narrator;

  const result = await fetchJson(`${VOICEBOX_BASE}/synthesize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice, format: 'wav', sample_rate: 22050 }),
  });

  if (result.ok && result.audio_url) {
    return {
      provider: 'voicebox',
      voice,
      audio_url: result.audio_url,
      duration_ms: result.duration_ms ?? null,
      text,
      output_path: outputPath ?? null,
    };
  }

  // Graceful fallback: deterministic placeholder asset record
  return {
    provider: 'voicebox-fallback',
    voice,
    audio_url: null,
    duration_ms: Math.ceil(text.length / 15) * 500, // ~15 chars/sec at 22kHz
    text,
    output_path: outputPath ?? null,
    error: result.error ?? 'voicebox unavailable',
  };
}

// ---------------------------------------------------------------------------
// wordcaps / legendaai — word-synced caption generation (MIT)
// ---------------------------------------------------------------------------

export async function generateCaptions({ audioUrl, words, language = 'en' } = {}) {
  if (!audioUrl && (!words || !Array.isArray(words) || words.length === 0)) {
    throw new Error('audio_url or words array required');
  }

  const result = await fetchJson(`${WORDCAPS_BASE}/captions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio_url: audioUrl, words, language, format: 'srt' }),
  });

  if (result.ok && Array.isArray(result.captions)) {
    return {
      provider: 'wordcaps',
      captions: result.captions,
      format: 'srt',
      language,
    };
  }

  // Fallback: build captions from provided words with even spacing
  const fallbackCaptions = (words ?? []).map((w, i) => ({
    word: String(w.word ?? w),
    start_frame: w.start_frame ?? i * 30,
    end_frame: w.end_frame ?? (i + 1) * 30,
  }));

  return {
    provider: 'wordcaps-fallback',
    captions: fallbackCaptions,
    format: 'srt',
    language,
    error: result.error ?? 'wordcaps unavailable',
  };
}

// ---------------------------------------------------------------------------
// sfxmint / plinkfx — free sound effects (CC0-1.0 / MIT)
// ---------------------------------------------------------------------------

export const SFX_CATEGORIES = {
  shock: 'shock',
  laugh: 'laugh',
  cry: 'cry',
  step: 'footstep',
  door: 'door',
  ambient: 'ambient-town',
};

export async function fetchSfx({ category = 'ambient', outputPath } = {}) {
  if (!SFX_CATEGORIES[category]) throw new Error(`unknown sfx category: ${category}`);

  const result = await fetchJson(`${SFXMINT_BASE}/sfx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, format: 'wav', sample_rate: 22050 }),
  });

  if (result.ok && result.audio_url) {
    return {
      provider: 'sfxmint',
      category,
      audio_url: result.audio_url,
      output_path: outputPath ?? null,
    };
  }

  return {
    provider: 'sfxmint-fallback',
    category,
    audio_url: null,
    output_path: outputPath ?? null,
    error: result.error ?? 'sfxmint unavailable',
  };
}

// ---------------------------------------------------------------------------
// Asset bundle: combines TTS + captions + SFX for a single scene
// ---------------------------------------------------------------------------

export async function buildSceneAssets({ scene, character, voiceId, outputDir } = {}) {
  if (!scene || !scene.text) throw new Error('scene.text required');

  const [speech, captions, sfx] = await Promise.all([
    synthesizeSpeech({
      text: scene.text,
      voiceId: voiceId ?? character?.voice_id ?? 'narrator',
      outputPath: outputDir ? `${outputDir}/${scene.scene_id}-speech.wav` : null,
    }),
    generateCaptions({
      words: scene.text.split(/\s+/).map((w, i) => ({
        word: w,
        start_frame: i * 5,
        end_frame: (i + 1) * 5,
      })),
    }),
    fetchSfx({
      category: scene.character_expression === 'shocked' ? 'shock' : 'ambient',
      outputPath: outputDir ? `${outputDir}/${scene.scene_id}-sfx.wav` : null,
    }),
  ]);

  return {
    scene_id: scene.scene_id,
    speech,
    captions,
    sfx,
  };
}
