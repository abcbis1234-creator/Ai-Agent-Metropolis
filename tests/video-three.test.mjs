import test from 'node:test';
import assert from 'node:assert/strict';
import {
  synthesizeSpeech,
  generateCaptions,
  fetchSfx,
  buildSceneAssets,
  VOICEBOX_VOICES,
  SFX_CATEGORIES,
} from '../workers/video-three/free-assets.mjs';
import {
  buildSceneDescription,
  buildEpisodeScenes,
  buildTimelineFromScenes,
  renderEpisode,
  renderFromTemplate,
  renderCapabilities,
  RENDER_STATES,
} from '../workers/video-three/render-video.mjs';
import { createTimeline, addAsset, addClip, defaultTracks, timelineDuration } from '../lib/video/timeline.mjs';
import { createDefaultAvatars, getAvatar } from '../lib/video/story/avatar.mjs';
import { createDefaultWorld, getWorld } from '../lib/video/story/world-bible.mjs';
import { directStory } from '../lib/video/story/director.mjs';

test('video-three: synthesizeSpeech returns valid fallback when Voicebox unavailable', async () => {
  const result = await synthesizeSpeech({ text: 'Hello world', voiceId: 'narrator' });
  assert.equal(result.provider, 'voicebox-fallback');
  assert.equal(result.voice, 'narrator');
  assert.ok(result.duration_ms > 0);
  assert.equal(result.text, 'Hello world');
  assert.ok(result.error);
});

test('video-three: synthesizeSpeech rejects missing text', async () => {
  await assert.rejects(() => synthesizeSpeech({}), /text required/);
});

test('video-three: VOICEBOX_VOICES includes narrator and critic', () => {
  assert.ok(VOICEBOX_VOICES.narrator);
  assert.ok(VOICEBOX_VOICES.critic);
  assert.ok(VOICEBOX_VOICES.alice);
  assert.ok(VOICEBOX_VOICES.bob);
});

test('video-three: generateCaptions returns fallback captions from words', async () => {
  const result = await generateCaptions({
    words: [{ word: 'hello', start_frame: 0, end_frame: 30 }, { word: 'world', start_frame: 30, end_frame: 60 }],
  });
  assert.equal(result.provider, 'wordcaps-fallback');
  assert.equal(result.captions.length, 2);
  assert.equal(result.captions[0].word, 'hello');
  assert.equal(result.captions[1].word, 'world');
  assert.ok(result.error);
});

test('video-three: generateCaptions rejects missing audio_url and words', async () => {
  await assert.rejects(() => generateCaptions({}), /audio_url or words array required/);
});

test('video-three: fetchSfx returns fallback when service unavailable', async () => {
  const result = await fetchSfx({ category: 'shock' });
  assert.equal(result.provider, 'sfxmint-fallback');
  assert.equal(result.category, 'shock');
  assert.ok(result.error);
});

test('video-three: fetchSfx rejects unknown category', async () => {
  await assert.rejects(() => fetchSfx({ category: 'nonexistent' }), /unknown sfx category/);
});

test('video-three: SFX_CATEGORIES includes shock, laugh, cry, ambient', () => {
  assert.ok(SFX_CATEGORIES.shock);
  assert.ok(SFX_CATEGORIES.laugh);
  assert.ok(SFX_CATEGORIES.cry);
  assert.ok(SFX_CATEGORIES.ambient);
});

test('video-three: buildSceneAssets combines speech, captions, sfx', async () => {
  const result = await buildSceneAssets({
    scene: { scene_id: 's1', text: 'Hello world test', character_expression: 'neutral' },
    character: { voice_id: 'narrator' },
  });
  assert.equal(result.scene_id, 's1');
  assert.ok(result.speech);
  assert.ok(result.captions);
  assert.ok(result.sfx);
  assert.equal(result.captions.captions.length, 3); // "Hello", "world", "test"
});

test('video-three: buildSceneAssets rejects missing scene.text', async () => {
  await assert.rejects(() => buildSceneAssets({ scene: { scene_id: 's1' } }), /scene\.text required/);
});

test('video-three: buildSceneDescription creates valid Three.js scene', () => {
  createDefaultAvatars();
  const world = createDefaultWorld();
  const avatar = getAvatar('alice');
  const shot = {
    scene_id: 's1',
    camera_move: 'crash_zoom',
    character_expression: 'shocked',
    duration_frames: 60,
    location_id: 'street',
    character_id: 'alice',
    camera: { distance: 2, fov_multiplier: 1.5, shake: true },
    animation: { face_swap: true, body_shake: true, zoom_in: true },
    estimated_ms: 2000,
  };

  const desc = buildSceneDescription({
    scene: {
      scene_id: 's1',
      text: 'Test scene',
      character_expression: 'shocked',
      duration_frames: 60,
      location_id: 'street',
    },
    avatar,
    world,
    shot,
    index: 0,
  });

  assert.equal(desc.scene_id, 's1');
  assert.equal(desc.text, 'Test scene');
  assert.equal(desc.duration_frames, 60);
  assert.equal(desc.fps, 30);
  assert.equal(desc.resolution.width, 1080);
  assert.equal(desc.resolution.height, 1920);
  assert.equal(desc.camera.move, 'crash_zoom');
  assert.equal(desc.character.character_id, 'alice');
  assert.equal(desc.character.face_texture, 'shocked');
  assert.equal(desc.location.id, 'street');
  assert.ok(desc.animation.face_swap === true);
});

test('video-three: buildSceneDescription rejects missing args', () => {
  assert.throws(() => buildSceneDescription({}), /scene required/);
  assert.throws(() => buildSceneDescription({ scene: {} }), /avatar required/);
});

test('video-three: buildEpisodeScenes maps all scenes', () => {
  const episode = directStory({ premise: 'test premise', total_frames: 120 });
  const world = createDefaultWorld();
  createDefaultAvatars();
  const avatars = new Map();
  for (const c of episode.characters) {
    avatars.set(c.character_id, getAvatar(c.character_id));
  }

  const scenes = buildEpisodeScenes({ episode, world, avatars });
  assert.equal(scenes.length, episode.scenes.length);
  for (const s of scenes) {
    assert.ok(s.scene_id);
    assert.ok(s.text);
    assert.ok(s.duration_ms > 0);
    assert.ok(s.camera.move);
    assert.ok(s.character.character_id);
  }
});

test('video-three: buildTimelineFromScenes creates valid timeline', () => {
  const episode = directStory({ premise: 'test', total_frames: 90 });
  const world = createDefaultWorld();
  createDefaultAvatars();
  const avatars = new Map();
  for (const c of episode.characters) {
    avatars.set(c.character_id, getAvatar(c.character_id));
  }
  const scenes = buildEpisodeScenes({ episode, world, avatars });

  const timeline = buildTimelineFromScenes({ scenes });
  assert.ok(timeline.id);
  assert.equal(timeline.width, 1920);
  assert.equal(timeline.height, 1080);
  assert.equal(timeline.fps, 60);
  assert.ok(timeline.tracks.length >= 2);
  assert.ok(timelineDuration(timeline) > 0);
});

test('video-three: renderEpisode returns assets_ready state without ffmpeg', async () => {
  const result = await renderEpisode({
    premise: 'In this city, nobody can lie about their skills.',
    total_frames: 90,
    generateVideo: false,
  });
  assert.equal(result.state, RENDER_STATES.assets_ready);
  assert.ok(result.episode);
  assert.ok(result.episode.scenes.length > 0);
  assert.ok(result.world);
  assert.ok(result.avatars.length > 0);
  assert.ok(result.scenes.length > 0);
  assert.ok(result.scene_assets);
  assert.ok(result.ffmpeg_binary);
  assert.ok(result.ffprobe_binary);
});

test('video-three: renderCapabilities returns expected structure', () => {
  const caps = renderCapabilities();
  assert.ok(caps.engine);
  assert.ok(caps.ffmpeg_binary);
  assert.ok(caps.resolution);
  assert.equal(caps.fps, 30);
  assert.ok(Array.isArray(caps.free_assets));
  assert.ok(caps.free_assets.length > 0);
});

test('video-three: renderFromTemplate produces valid output', async () => {
  const result = await renderFromTemplate({
    template: 'skill-proof',
    total_frames: 60,
    generateVideo: false,
  });
  assert.equal(result.state, RENDER_STATES.assets_ready);
  assert.ok(result.episode.audio_script.includes('Python'));
  assert.ok(result.scenes.length === 4); // hook/escalation/twist/payoff
});

test('video-three: renderEpisode rejects missing premise', async () => {
  await assert.rejects(() => renderEpisode({}), /premise required/);
});
