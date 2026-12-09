// Voice Timeline — synchronizes narration audio with animation events and
// word-level captions for the 3D story engine. The voice is the clock: every
// visual event is timed to spoken words.

import { validateEpisode } from './schema.mjs';

export class VoiceTimeline {
  constructor() {
    this.wordTimestamps = []; // { word, start_time, end_time }
    this.audioDuration = 0;
    this.sampleRate = 44100;
  }

  // Load word-level timestamps from a TTS provider (e.g., faster-whisper,
  // Voicebox, or OpenAI TTS with word timestamps).
  setWordTimestamps(timestamps) {
    if (!Array.isArray(timestamps)) {
      throw new Error('word timestamps must be an array');
    }
    this.wordTimestamps = timestamps.map((t, i) => ({
      word: String(t.word ?? ''),
      start_time: Number(t.start_time ?? 0),
      end_time: Number(t.end_time ?? 0),
      index: i,
    }));
    // Compute audio duration from last word end.
    if (this.wordTimestamps.length > 0) {
      const last = this.wordTimestamps[this.wordTimestamps.length - 1];
      this.audioDuration = last.end_time;
    }
    return this;
  }

  // Get the word active at a given frame (frame number, fps assumed 30).
  wordAtFrame(frame, fps = 30) {
    const time = frame / fps;
    for (const w of this.wordTimestamps) {
      if (time >= w.start_time && time < w.end_time) return w;
    }
    return null;
  }

  // Get all words active during a shot's frame range.
  wordsInShot(shot, fps = 30) {
    const startTime = shot.start_frame / fps;
    const endTime = (shot.start_frame + shot.duration_frames) / fps;
    return this.wordTimestamps.filter((w) => w.start_time < endTime && w.end_time > startTime);
  }

  // Synchronize caption timing with shot durations. Adjusts caption
  // start/end times to fit within shot boundaries.
  syncCaptionsToShots(shots, fps = 30) {
    const synced = [];
    for (const shot of shots) {
      const words = this.wordsInShot(shot, fps);
      const shotStart = shot.start_frame / fps;
      const shotEnd = (shot.start_frame + shot.duration_frames) / fps;
      for (const w of words) {
        synced.push({
          word: w.word,
          start_time: Math.max(w.start_time, shotStart),
          end_time: Math.min(w.end_time, shotEnd),
          shot_id: shot.scene_id,
        });
      }
    }
    return synced;
  }

  // Get total audio duration in seconds.
  getDuration() { return this.audioDuration; }

  // Get total frames needed for the audio at given fps.
  totalFrames(fps = 30) { return Math.ceil(this.audioDuration * fps); }

  // Check if timeline covers all episode captions.
  coversCaptions(captions) {
    if (!Array.isArray(captions) || captions.length === 0) return { covered: false, missing: [] };
    const missing = [];
    for (const cap of captions) {
      const found = this.wordTimestamps.some(
        (w) => w.word.toLowerCase() === cap.word.toLowerCase() &&
               w.start_time <= cap.start_time + 0.5 &&
               w.end_time >= cap.end_time - 0.5
      );
      if (!found) missing.push(cap.word);
    }
    return { covered: missing.length === 0, missing };
  }
}

export function makeVoiceTimeline() {
  return new VoiceTimeline();
}
