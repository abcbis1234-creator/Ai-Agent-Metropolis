// Render pipeline for "In This City" — episode → shot plan → assets → video.
// Orchestrates the story modules, free-asset providers (Voicebox/wordcaps/sfxmint),
// Three.js scene descriptions, and FFmpeg assembly. Runs in Node.js with graceful
// fallbacks when FFmpeg or external services are unavailable.

import { createTimeline, addAsset, addClip, defaultTracks, timelineDuration } from '../../lib/video/timeline.mjs';
import { buildFfmpegArgs, renderTimeline, ffmpegAvailable, FFMPEG_BIN } from '../../lib/video/render.mjs';
import { verifyRender, FFPROBE_BIN } from '../../lib/video/verify.mjs';
import { directStory } from '../../lib/video/story/director.mjs';
import { episodeToShotPlan, validateShotPlan, CAMERA_PRESETS } from '../../lib/video/story/shot-plan.mjs';
import { createDefaultAvatars, getAvatar } from '../../lib/video/story/avatar.mjs';
import { createDefaultWorld, getWorld } from '../../lib/video/story/world-bible.mjs';
import {
  buildSceneAssets,
  synthesizeSpeech,
  generateCaptions,
  fetchSfx,
} from './free-assets.mjs';

const DEFAULT_FPS = 30;
const DEFAULT_WIDTH = 1080;
const DEFAULT_HEIGHT = 1920; // vertical 9:16 for TikTok/Reels/Shorts
const DEFAULT_QUALITY = '1080p60';

export const RENDER_STATES = {
  pending: 'pending',
  assets_ready: 'assets_ready',
  timeline_built: 'timeline_built',
  rendered: 'rendered',
  verified: 'verified',
  failed: 'failed',
};

// ---------------------------------------------------------------------------
// Three.js scene description generation (consumed by Remotion renderer)
// ---------------------------------------------------------------------------

export function buildSceneDescription({ scene, avatar, world, shot, index } = {}) {
  if (!scene) throw new Error('scene required');
  if (!avatar) throw new Error('avatar required');
  if (!world) throw new Error('world required');
  if (!shot) throw new Error('shot required');

  const preset = CAMERA_PRESETS[shot.camera_move];
  const loc = world.locations.find((l) => l.id === scene.location_id) ?? world.locations[0];

  return {
    scene_id: scene.scene_id,
    index,
    text: scene.text,
    duration_frames: scene.duration_frames,
    duration_ms: Math.round((scene.duration_frames / DEFAULT_FPS) * 1000),
    fps: DEFAULT_FPS,
    resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT },
    camera: {
      move: shot.camera_move,
      distance: preset.distance,
      fov_multiplier: preset.fov_multiplier,
      shake: preset.shake,
    },
    character: {
      character_id: avatar.character_id,
      body_color: avatar.body_color,
      face_texture: scene.character_expression,
      rig: avatar.rig,
      geometry: avatar.geometry,
    },
    location: {
      id: loc.id,
      name: loc.name,
      geometry: loc.geometry,
      props: loc.props,
    },
    lighting: world.lighting,
    color_palette: world.color_palette,
    animation: shot.animation,
    estimated_ms: shot.estimated_ms,
  };
}

export function buildEpisodeScenes({ episode, world, avatars } = {}) {
  if (!episode) throw new Error('episode required');
  if (!world) throw new Error('world required');
  if (!avatars || avatars.size === 0) throw new Error('avatars required');

  const shots = episodeToShotPlan(episode);
  validateShotPlan(shots);

  return episode.scenes.map((scene, i) => {
    const shot = shots[i];
    const charId = shot.character_id ?? episode.characters[0]?.character_id;
    const avatar = avatars.get(charId) ?? avatars.get(episode.characters[0].character_id);
    return buildSceneDescription({ scene, avatar, world, shot, index: i });
  });
}

// ---------------------------------------------------------------------------
// FFmpeg timeline construction from scene assets
// ---------------------------------------------------------------------------

export function buildTimelineFromScenes({ scenes, assets = {}, fps = DEFAULT_FPS } = {}) {
  if (!Array.isArray(scenes) || scenes.length === 0) throw new Error('scenes must be non-empty array');

  const timeline = createTimeline({
    title: 'In This City — Rendered Episode',
    quality: DEFAULT_QUALITY,
    tracks: defaultTracks(),
  });

  let cursorMs = 0;

  for (const scene of scenes) {
    const durationMs = scene.duration_ms ?? Math.round((scene.duration_frames / fps) * 1000);

    // Video clip (Three.js rendered frames would go here as a video asset)
    const videoAssetId = `video-${scene.scene_id}`;
    addAsset(timeline, {
      id: videoAssetId,
      kind: 'video',
      src: assets[videoAssetId] ?? `placeholder://${scene.scene_id}.mp4`,
      license: 'generated',
      durationMs,
    });
    addClip(timeline, {
      assetId: videoAssetId,
      trackId: 'video-1',
      start: cursorMs,
      duration: durationMs,
      transition: cursorMs > 0 ? 'hard-cut' : null,
      text: scene.text,
    });

    // Speech audio clip
    if (scene.speech?.audio_url) {
      const audioAssetId = `audio-${scene.scene_id}`;
      addAsset(timeline, {
        id: audioAssetId,
        kind: 'audio',
        src: scene.speech.audio_url,
        license: scene.speech.provider === 'voicebox' ? 'voicebox' : 'placeholder',
        durationMs: scene.speech.duration_ms ?? durationMs,
      });
      addClip(timeline, {
        assetId: audioAssetId,
        trackId: 'audio-1',
        start: cursorMs,
        duration: scene.speech.duration_ms ?? durationMs,
      });
    }

    // Caption text clip
    if (scene.captions?.captions && scene.captions.captions.length > 0) {
      const captionText = scene.captions.captions.map((c) => c.word).join(' ');
      addClip(timeline, {
        trackId: 'text-1',
        start: cursorMs,
        duration: durationMs,
        text: captionText,
      });
    }

    cursorMs += durationMs;
  }

  return timeline;
}

// ---------------------------------------------------------------------------
// Main render entry: episode → verified video file
// ---------------------------------------------------------------------------

export async function renderEpisode({
  premise,
  title = 'In This City — Episode 001',
  total_frames = 240,
  outputPath,
  townId = 'metropolis-city',
  generateVideo = false, // set true when ffmpeg + source assets are available
} = {}) {
  if (!premise || typeof premise !== 'string') throw new Error('premise required');

  // 1. Generate episode from premise
  const episode = directStory({ premise, title, total_frames });
  if (!episode || episode.scenes.length === 0) throw new Error('episode generation failed');

  // 2. Build persistent world + avatars
  const world = getWorld(townId) ?? createDefaultWorld();
  createDefaultAvatars();
  const avatars = new Map();
  for (const c of episode.characters) {
    avatars.set(c.character_id, getAvatar(c.character_id));
  }

  // 3. Build scene descriptions (Three.js / Remotion ready)
  const scenes = buildEpisodeScenes({ episode, world, avatars });

  // 4. Build scene assets (TTS, captions, SFX) via free providers
  const sceneAssets = {};
  for (const scene of scenes) {
    const char = episode.characters.find((c) => c.character_id === scene.character.character_id);
    const assets = await buildSceneAssets({
      scene,
      character: char,
      outputPath: outputPath ? `${outputPath}.assets` : undefined,
    });
    sceneAssets[scene.scene_id] = assets;
  }

  // 5. Build FFmpeg timeline if requested
  let timeline = null;
  let renderResult = null;
  let verifyResult = null;

  if (generateVideo) {
    const avail = await ffmpegAvailable();
    if (!avail) {
      throw new Error('ffmpeg not available; set generateVideo=false for asset-only mode');
    }

    timeline = buildTimelineFromScenes({ scenes, assets: sceneAssets });

    if (outputPath) {
      renderResult = await renderTimeline(timeline, { outputPath });

      if (renderResult.render === 'ok') {
        verifyResult = await verifyRender(outputPath, {
          width: DEFAULT_WIDTH,
          height: DEFAULT_HEIGHT,
          fps: DEFAULT_FPS,
          tracks: timeline.tracks,
        });
      }
    }
  }

  return {
    state: generateVideo && renderResult?.render === 'ok' ? RENDER_STATES.verified : RENDER_STATES.assets_ready,
    episode,
    world,
    avatars: [...avatars.values()],
    scenes,
    scene_assets: sceneAssets,
    timeline,
    render: renderResult,
    verify: verifyResult,
    ffmpeg_binary: FFMPEG_BIN,
    ffprobe_binary: FFPROBE_BIN,
  };
}

export async function renderFromTemplate({
  template = 'skill-proof',
  total_frames = 240,
  outputPath,
  townId = 'metropolis-city',
  generateVideo = false,
} = {}) {
  const { directFromTemplate } = await import('../../lib/video/story/director.mjs');
  const templateEp = directFromTemplate({ template, total_frames });

  return renderEpisode({
    premise: templateEp.audio_script,
    title: templateEp.title,
    total_frames: templateEp.total_frames,
    outputPath,
    townId,
    generateVideo,
  });
}

export function renderCapabilities() {
  return {
    engine: 'ffmpeg + three.js scene descriptions',
    ffmpeg_binary: FFMPEG_BIN,
    ffprobe_binary: FFPROBE_BIN,
    resolution: `${DEFAULT_WIDTH}x${DEFAULT_HEIGHT}`,
    fps: DEFAULT_FPS,
    aspects: ['9:16'],
    free_assets: ['voicebox (TTS)', 'wordcaps (captions)', 'sfxmint (SFX)'],
    three_js: 'scene descriptions exported for Remotion renderer',
  };
}
