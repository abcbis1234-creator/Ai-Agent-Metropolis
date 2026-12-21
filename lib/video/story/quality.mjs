// Quality checks for the 3D Story Engine — story, continuity, visual, and
// technical validation of rendered episodes. Produces evidence and pass/fail
// gates for the Release Gate pipeline.

import { FPS, shotStartFrame, shotSeconds } from './timeline.mjs';
import { EPISODE_SCHEMA } from './schema.mjs';

export class QualityChecker {
  constructor(worldBible) {
    this.worldBible = worldBible;
  }

  // Validate episode structure against the schema.
  checkStructure(episode) {
    const errors = [];
    const validation = EPISODE_SCHEMA.validate(episode);
    if (!validation.valid) {
      errors.push(...validation.errors.map((e) => ({ type: 'structure', message: e.message, path: e.path })));
    }
    if (!EPISODE_SCHEMA.isRenderReady(episode)) {
      errors.push({ type: 'structure', message: 'episode is not render-ready: missing scenes, captions, or characters', path: [] });
    }
    return { passed: errors.length === 0, errors };
  }

  // Check character consistency across scenes (same character uses same color/face).
  checkCharacterConsistency(episode) {
    const errors = [];
    const seen = new Map();
    for (const char of episode.characters) {
      if (seen.has(char.id)) {
        errors.push({ type: 'consistency', message: `duplicate character ${char.id}`, path: ['characters', char.id] });
        const prev = seen.get(char.id);
        if (prev.color !== char.color) {
          errors.push({ type: 'consistency', message: `character ${char.id} changes color from ${prev.color} to ${char.color}`, path: ['characters', char.id] });
        }
        if (prev.face_texture !== char.face_texture) {
          errors.push({ type: 'consistency', message: `character ${char.id} changes face_texture from ${prev.face_texture} to ${char.face_texture}`, path: ['characters', char.id] });
        }
      } else {
        seen.set(char.id, char);
      }
    }
    // Check all scene characters are defined.
    for (const scene of episode.scenes) {
      for (const id of Object.keys(scene.reactions ?? {})) {
        if (!seen.has(id)) errors.push({type: 'consistency', message: `reaction for undefined character ${id}`, path: ['scenes', scene.scene_id]});
      }
      const charId = scene.character_id;
      if (charId && !seen.has(charId)) {
        errors.push({ type: 'consistency', message: `scene references undefined character ${charId}`, path: ['scenes', scene.scene_id] });
      }
    }
    return { passed: errors.length === 0, errors };
  }

  // Check camera moves are valid and not excessive.
  checkCameraWork(episode) {
    const errors = [];
    let crashZoomCount = 0;
    for (const scene of episode.scenes) {
      if (scene.camera_move === 'crash_zoom') crashZoomCount++;
    }
    if (crashZoomCount > episode.scenes.length * 0.5) {
      errors.push({ type: 'camera', message: `too many crash_zoom shots (${crashZoomCount}/${episode.scenes.length})`, path: [] });
    }
    return { passed: errors.length === 0, errors };
  }

  // Check captions are synchronized with shots.
  checkCaptionSync(episode) {
    const errors = [];
    let next = 0;
    const ranges = episode.scenes.map((scene, i) => {
      const start = shotStartFrame(scene, next);
      if (start !== next) errors.push({ type: 'sync', message: 'shot gap or overlap', path: ['scenes', i] });
      next = start + scene.duration_frames;
      return shotSeconds(scene, start);
    });
    for (const [i, light] of (episode.lights ?? []).entries()) {
      const lastKey = light.keys?.at(-1);
      if (!lastKey || lastKey.frame >= next) {
        errors.push({ type: 'sync', message: 'light key missing or outside episode', path: ['lights', i] });
      }
    }
    let lastEnd = 0;
    for (const cap of episode.captions) {
      if (cap.start_time < lastEnd) errors.push({ type: 'sync', message: 'overlapping captions', path: ['captions', cap.word] });
      lastEnd = cap.end_time;
      if (cap.end_time <= cap.start_time) {
        errors.push({ type: 'sync', message: `caption "${cap.word}" has end_time <= start_time`, path: ['captions', cap.word] });
      }
      // Cuts snap to the nearest frame. Narration uses unrounded seconds.
      const slack = 0.5 / FPS + 1e-9;
      const inShot = ranges.some(({start, end}) =>
        cap.start_time >= start - slack && cap.end_time <= end + slack);
      if (!inShot && episode.scenes.length > 0) {
        errors.push({ type: 'sync', message: `caption "${cap.word}" falls outside all shot boundaries`, path: ['captions', cap.word] });
      }
    }
    return { passed: errors.length === 0, errors };
  }

  // Check no camera is inside objects / no faces hidden (placeholder for
  // future 3D visibility checks).
  checkCameraPlacement(episode) {
    const errors = [];
    // Basic check: ensure every scene has a valid camera move.
    for (const scene of episode.scenes) {
      if (!scene.camera_move) {
        errors.push({ type: 'placement', message: `scene ${scene.scene_id} has no camera_move`, path: ['scenes', scene.scene_id] });
      }
    }
    return { passed: errors.length === 0, errors };
  }

  // Full quality review: run all checks.
  review(episode) {
    const structure = this.checkStructure(episode);
    if (!structure.passed) {
      return {passed: false, errors: structure.errors,
        checks: {structure: {passed: false, error_count: structure.errors.length}},
        summary: {total_errors: structure.errors.length, total_checks: 1, passed_checks: 0}};
    }
    const consistency = this.checkCharacterConsistency(episode);
    const camera = this.checkCameraWork(episode);
    const sync = this.checkCaptionSync(episode);
    const placement = this.checkCameraPlacement(episode);

    const allErrors = [...structure.errors, ...consistency.errors, ...camera.errors, ...sync.errors, ...placement.errors];
    const passed = structure.passed && consistency.passed && camera.passed && sync.passed && placement.passed;

    return {
      passed,
      errors: allErrors,
      checks: {
        structure: { passed: structure.passed, error_count: structure.errors.length },
        consistency: { passed: consistency.passed, error_count: consistency.errors.length },
        camera: { passed: camera.passed, error_count: camera.errors.length },
        sync: { passed: sync.passed, error_count: sync.errors.length },
        placement: { passed: placement.passed, error_count: placement.errors.length },
      },
      summary: {
        total_errors: allErrors.length,
        total_checks: 5,
        passed_checks: [structure, consistency, camera, sync, placement].filter((c) => c.passed).length,
      },
    };
  }
}

export function makeQualityChecker(worldBible) {
  return new QualityChecker(worldBible);
}
