// Voice engine — explicit speech choice, no automatic TTS by default.
// From the research: recorded voice is first choice; TTS only when explicitly
// requested. Default behavior is silence with a visible draft marker.

import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { synthesizeEdgeTTS } from './edge-tts.mjs';
import { generateMouthCues, cuesToFrames } from './lipsync.mjs';

const SPEECH_CHOICES = new Set(['none', 'recorded', 'edge-tts', 'kokoro']);

export function validateSpeechChoice(choice) {
  if (!SPEECH_CHOICES.has(choice)) throw new Error(`invalid speech choice: ${choice}`);
  return choice;
}

export function voiceStatus(choice) {
  return {
    choice,
    enabled: choice !== 'none',
    requiresNetwork: choice === 'edge-tts' || choice === 'kokoro',
    draftMarker: choice === 'none' ? 'silent-draft' : null,
  };
}

// Resolve voice audio for a line. Returns { audioPath, words, duration, choice }.
// - 'none': no audio, draft marker
// - 'recorded': uses existing local file (must exist)
// - 'edge-tts': synthesizes via Edge TTS (network, local model)
// - 'kokoro': not implemented locally; requires external worker
export async function resolveVoice({ choice, text, audioPath, voiceId = 'narrator', rhubarbBin } = {}) {
  validateSpeechChoice(choice);

  if (choice === 'none') {
    return { choice, audioPath: null, words: [], duration: 0, draftMarker: 'silent-draft' };
  }

  if (choice === 'recorded') {
    if (!audioPath || !existsSync(audioPath)) {
      throw new Error(`recorded voice audio not found: ${audioPath}`);
    }
    let words = [];
    if (rhubarbBin && text) {
      const cues = generateMouthCues({ audioPath, dialogText: text, rhubarbBin });
      if (cues.ok) words = cuesToFrames(cues.cues, 30);
    }
    return { choice, audioPath, words, duration: 0, draftMarker: null };
  }

  if (choice === 'edge-tts') {
    if (!text) throw new Error('edge-tts requires text');
    const result = await synthesizeEdgeTTS({ text, voiceId });
    return { choice, audioPath: null, words: result.words, duration: result.duration, draftMarker: null, audioBuffer: result.audioBuffer };
  }

  if (choice === 'kokoro') {
    // Kokoro runs on an external worker only — not on the MacBook.
    throw new Error('kokoro requires an external worker; not available locally');
  }

  throw new Error(`unhandled speech choice: ${choice}`);
}

export function voiceCacheKey({ text, voiceId, choice, audioPath }) {
  const payload = JSON.stringify({ text, voiceId, choice, audioPath });
  return createHash('sha256').update(payload).digest('hex');
}
