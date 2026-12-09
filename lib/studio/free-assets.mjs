// Free asset wrappers for the Metropolis 3D Story Engine pipeline.
// Integrates zero-cost tools: paprika3d (character meshes), @three-ws/retarget
// (animation retargeting), Voicebox (local TTS), wordcaps/legendaai (captions).
// All HTTP clients degrade gracefully when services are unavailable.

const VOICEBOX_BASE = process.env.VOICEBOX_BASE ?? 'http://localhost:17493';
const WORDCAPS_BASE = process.env.WORDCAPS_BASE ?? 'http://localhost:8765';
const PAPRIKA3D_BASE = process.env.PAPRIKA3D_BASE ?? 'http://localhost:8081';
const RETARGET_BASE = process.env.RETARGET_BASE ?? 'http://localhost:8082';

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
// paprika3d MCP — character mesh search + pick (CC BY 4.0 / CC0)
// ---------------------------------------------------------------------------

export async function fetchCharacter({ query, license = 'cc0' } = {}) {
  if (!query || typeof query !== 'string') throw new Error('query required');

  const result = await fetchJson(`${PAPRIKA3D_BASE}/asset_search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, license, format: 'glb' }),
  });

  if (result.ok && result.assets && result.assets.length > 0) {
    const pick = await fetchJson(`${PAPRIKA3D_BASE}/pick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ asset_id: result.assets[0].asset_id }),
    });
    if (pick.ok && pick.glb_url) {
      return {
        provider: 'paprika3d',
        query,
        license,
        glb_url: pick.glb_url,
        asset_id: result.assets[0].asset_id,
        character_id: result.assets[0].character_id ?? query.replace(/\s+/g, '-').toLowerCase(),
      };
    }
  }

  return {
    provider: 'paprika3d-fallback',
    query,
    license,
    glb_url: null,
    asset_id: null,
    character_id: query.replace(/\s+/g, '-').toLowerCase(),
    error: result.error ?? 'paprika3d unavailable',
  };
}

// ---------------------------------------------------------------------------
// @three-ws/retarget — Mixamo clip retargeting to any rig
// ---------------------------------------------------------------------------

export async function fetchAnimation({ clipName, targetRig = 'r6', format = 'glb' } = {}) {
  if (!clipName || typeof clipName !== 'string') throw new Error('clipName required');

  const result = await fetchJson(`${RETARGET_BASE}/retarget`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clip_name: clipName, target_rig: targetRig, format }),
  });

  if (result.ok && result.animation_url) {
    return {
      provider: '@three-ws/retarget',
      clip_name: clipName,
      target_rig: targetRig,
      animation_url: result.animation_url,
      format,
    };
  }

  return {
    provider: '@three-ws/retarget-fallback',
    clip_name: clipName,
    target_rig: targetRig,
    animation_url: null,
    format,
    error: result.error ?? 'retarget service unavailable',
  };
}

// ---------------------------------------------------------------------------
// Voicebox — local TTS at localhost:17493
// ---------------------------------------------------------------------------

export const VOICEBOX_VOICES = {
  narrator: 'narrator',
  critic: 'critic',
  alice: 'alice',
  bob: 'bob',
  charlie: 'charlie',
};

export async function generateVoice({ text, voiceId = 'narrator', outputPath } = {}) {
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

  return {
    provider: 'voicebox-fallback',
    voice,
    audio_url: null,
    duration_ms: Math.ceil(text.length / 15) * 500,
    text,
    output_path: outputPath ?? null,
    error: result.error ?? 'voicebox unavailable',
  };
}

// ---------------------------------------------------------------------------
// wordcaps / legendaai — word-level caption timestamps
// ---------------------------------------------------------------------------

export async function generateCaptions({ audioPath, words, language = 'en' } = {}) {
  if (!audioPath && (!words || !Array.isArray(words) || words.length === 0)) {
    throw new Error('audio_path or words array required');
  }

  const result = await fetchJson(`${WORDCAPS_BASE}/captions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio_path: audioPath, words, language, format: 'json' }),
  });

  if (result.ok && Array.isArray(result.captions)) {
    return {
      provider: 'wordcaps',
      captions: result.captions,
      format: 'json',
      language,
    };
  }

  const fallbackCaptions = (words ?? []).map((w, i) => ({
    word: String(w.word ?? w),
    start_frame: w.start_frame ?? i * 30,
    end_frame: w.end_frame ?? (i + 1) * 30,
  }));

  return {
    provider: 'wordcaps-fallback',
    captions: fallbackCaptions,
    format: 'json',
    language,
    error: result.error ?? 'wordcaps unavailable',
  };
}
