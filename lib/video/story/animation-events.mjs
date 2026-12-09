// Animation Events — declarative animation and camera event system for the
// 3D story engine. Converts shot plans into frame-accurate animation events
// that Remotion can render.

// Animation event types.
const EVENT_TYPES = new Set([
  'walk', 'look', 'talk', 'gesture', 'react', 'idle',
  'camera_move', 'camera_rotate', 'expression_change',
]);

// Default easing curves.
const EASING = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t,
  bounce: (t) => {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  },
};

export class AnimationEvents {
  constructor(worldBible) {
    this.worldBible = worldBible;
  }

  // Convert a shot into a sequence of animation events with frame timestamps.
  shotToEvents(shot, characterMap = new Map()) {
    const events = [];
    let frame = shot.start_frame ?? 0;
    const duration = shot.duration_frames;

    // Character enters / walks to position.
    if (shot.character_id) {
      const char = characterMap.get(shot.character_id) || this.worldBible.getCharacter(shot.character_id);
      if (char) {
        events.push({
          type: 'walk',
          character_id: shot.character_id,
          start_frame: frame,
          end_frame: frame + Math.floor(duration * 0.3),
          from: { x: 0, y: 0, z: 0 },
          to: { x: 2, y: 0, z: -5 },
          easing: 'easeInOut',
        });
        frame += Math.floor(duration * 0.3);
      }

      // Character talks / gestures during the shot.
      events.push({
        type: 'talk',
        character_id: shot.character_id,
        start_frame: frame,
        end_frame: frame + Math.floor(duration * 0.5),
        text: shot.text,
        easing: 'linear',
      });
      frame += Math.floor(duration * 0.5);

      // Character reacts at end.
      events.push({
        type: 'react',
        character_id: shot.character_id,
        start_frame: frame,
        end_frame: shot.start_frame + duration,
        expression: shot.character_expression,
        easing: 'easeOut',
      });
    }

    // Camera move event.
    events.push({
      type: 'camera_move',
      start_frame: shot.start_frame ?? 0,
      end_frame: (shot.start_frame ?? 0) + duration,
      camera_move: shot.camera_move,
      easing: 'easeInOut',
    });

    // Expression change.
    events.push({
      type: 'expression_change',
      character_id: shot.character_id,
      start_frame: shot.start_frame ?? 0,
      end_frame: (shot.start_frame ?? 0) + duration,
      expression: shot.character_expression,
    });

    return events;
  }

  // Convert all shots in an episode to a flat event timeline.
  episodeToEvents(episode, characterMap = new Map()) {
    const allEvents = [];
    for (const shot of episode.scenes) {
      const shotEvents = this.shotToEvents(shot, characterMap);
      allEvents.push(...shotEvents);
    }
    // Sort by start_frame.
    allEvents.sort((a, b) => a.start_frame - b.start_frame);
    return allEvents;
  }

  // Get total frame count for an episode.
  totalFrames(episode) {
    if (!episode.scenes || episode.scenes.length === 0) return 0;
    let max = 0;
    for (const shot of episode.scenes) {
      const end = (shot.start_frame ?? 0) + shot.duration_frames;
      if (end > max) max = end;
    }
    return max;
  }

  // Get events at a specific frame.
  eventsAtFrame(allEvents, frame) {
    return allEvents.filter((e) => frame >= e.start_frame && frame < e.end_frame);
  }

  // Interpolate a value between two points using an easing function.
  interpolate(start, end, t, easingName = 'linear') {
    const ease = EASING[easingName] ?? EASING.linear;
    const et = ease(clamp01(t));
    return start + (end - start) * et;
  }
}

function clamp01(t) { return Math.min(1, Math.max(0, t)); }

export function makeAnimationEvents(worldBible) {
  return new AnimationEvents(worldBible);
}
