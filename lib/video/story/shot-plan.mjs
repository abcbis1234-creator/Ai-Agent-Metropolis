// Shot Planner — turns story beats into directed shots with camera moves,
// character expressions, and durations for the 3D story engine.

import { timeEpisode } from './narration.mjs';
import { EPISODE_SCHEMA } from './schema.mjs';

// Camera move presets with duration frame recommendations.
const CAMERA_PRESETS = {
  static: { frames: 90, description: 'Fixed shot, no camera movement' },
  dolly: { frames: 120, description: 'Smooth camera push toward subject' },
  crash_zoom: { frames: 60, description: 'Rapid zoom for emphasis or shock' },
  whip_pan: { frames: 45, description: 'Fast horizontal camera swipe' },
  dutch_creep: { frames: 105, description: 'Tilted camera, slowly rotating' },
  push_in: { frames: 90, description: 'Gradual camera move closer to subject' },
};

// Expression recommendations based on story beat emotion.
const EXPRESSION_MAP = {
  neutral: 'neutral',
  happy: 'joyful',
  sad: 'crying',
  angry: 'angry',
  surprised: 'shocked',
  smug: 'smug',
  fearful: 'fearful',
  confident: 'smug',
  worried: 'fearful',
};

export class ShotPlanner {
  constructor(worldBible) {
    this.worldBible = worldBible;
  }

  // Convert an audio_script into a shot plan: split into sentences, assign
  // camera moves and expressions based on sentiment keywords.
  planShots(audio_script, characters = [], { location = 'town-square' } = {}) {
    if (!audio_script || typeof audio_script !== 'string') {
      return { shots: [], error: 'audio_script is required' };
    }

    // Split into sentences (naive sentence splitter).
    const sentences = audio_script.split(/[.!?]+/).filter((s) => s.trim().length > 0);

    const shots = [];
    let charIndex = 0;

    for (let i = 0; i < sentences.length; i++) {
      const text = sentences[i].trim();
      const lower = text.toLowerCase();

      // Determine camera move based on position and keywords.
      let cameraMove = 'static';
      if (i === 0) cameraMove = 'static';
      else if (/shock|sudden|unexpected|wait|what/i.test(lower)) cameraMove = 'crash_zoom';
      else if (/meanwhile|later|then|next/i.test(lower)) cameraMove = 'whip_pan';
      else if (/look|see|notice|observe/i.test(lower)) cameraMove = 'dolly';
      else if (/creep|slowly|gradually/i.test(lower)) cameraMove = 'dutch_creep';
      else if (/approach|walk toward|come closer/i.test(lower)) cameraMove = 'push_in';

      // Determine expression based on keywords.
      let expression = 'neutral';
      for (const [keyword, expr] of Object.entries(EXPRESSION_MAP)) {
        if (lower.includes(keyword)) { expression = expr; break; }
      }

      // Assign character (round-robin if multiple).
      const character = characters.length > 0 ? characters[charIndex % characters.length].id : null;
      charIndex++;

      // Duration: base 90 frames + 30 per 10 words.
      const wordCount = text.split(/\s+/).length;
      const frames = 90 + Math.ceil(wordCount / 10) * 30;

      const soundCue = cameraMove === 'crash_zoom' || cameraMove === 'whip_pan'
        ? 'whoosh'
        : expression === 'shocked' ? 'sting' : 'ambience';

      shots.push({
        scene_id: `scene_${i + 1}`,
        text,
        dialogue: text,
        location,
        sound_cue: soundCue,
        camera_move: cameraMove,
        character_expression: expression,
        character_id: character,
        continuity: { mustMatchPrevious: i > 0, character_id: character },
        duration_frames: frames,
        start_frame: shots.length === 0 ? 0 : shots[shots.length - 1].start_frame + shots[shots.length - 1].duration_frames,
      });
    }

    return { shots, sentence_count: sentences.length };
  }

  // Build a full episode from a story premise and audio script.
  buildEpisode({ title, audio_script, characters = [], location = 'town-square', words, durationSeconds }) {
    const shotPlan = this.planShots(audio_script, characters, { location });

    const scenes = shotPlan.shots.map((s) => ({
      scene_id: s.scene_id,
      text: s.text,
      dialogue: s.dialogue,
      location: s.location,
      sound_cue: s.sound_cue,
      camera_move: s.camera_move,
      character_expression: s.character_expression,
      character_id: s.character_id,
      continuity: s.continuity,
      duration_frames: s.duration_frames,
      start_frame: s.start_frame,
    }));

    const captions = shotPlan.shots.flatMap((s, si) => {
      const words = s.text.split(/\s+/);
      const captions = [];
      let frameOffset = s.start_frame;
      const framesPerWord = s.duration_frames / words.length;
      for (let wi = 0; wi < words.length; wi++) {
        // Caption times are SECONDS (schema + quality + renderer all consume seconds).
        const toSec = (f) => Math.round((f / 30) * 1000) / 1000;
        captions.push({
          word: words[wi].replace(/[.,!?]$/, ''),
          start_time: toSec(frameOffset + wi * framesPerWord),
          end_time: toSec(frameOffset + (wi + 1) * framesPerWord),
        });
      }
      return captions;
    });

    const episode = {
      title,
      audio_script,
      characters: characters.map((c) => ({
        id: c.id, color: c.color ?? '#4f8cff', face_texture: c.face_texture ?? 'neutral',
        ...(c.hat !== undefined && {hat: c.hat}),
        ...(c.skin !== undefined && {skin: c.skin}),
      })),
      scenes,
      captions,
    };

    if (words !== undefined || durationSeconds !== undefined) {
      try {
        const timed = timeEpisode(episode, words, durationSeconds);
        return {...timed, episode: EPISODE_SCHEMA.normalize(timed.episode), shots: timed.episode.scenes,
          validation: {valid: true, errors: []}};
      } catch (error) {
        return {episode: null, shots: [], validation: {valid: false, errors: [{message: error.message, path: ['words']}]}};
      }
    }
    const validation = EPISODE_SCHEMA.validate(episode);
    if (!validation.valid) {
      return { episode: null, validation, shots: shotPlan.shots };
    }

    return { episode: EPISODE_SCHEMA.normalize(episode), validation, shots: shotPlan.shots };
  }
}

export function makeShotPlanner(worldBible) {
  return new ShotPlanner(worldBible);
}
