import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEpisode, defaultEpisode, VALID_CAMERA_MOVES, VALID_EXPRESSIONS } from '../lib/video/story/schema.mjs';
import { directStory, directFromTemplate, episodeBeats } from '../lib/video/story/director.mjs';
import { ShotPlan, episodeToShotPlan, validateShotPlan, CAMERA_PRESETS } from '../lib/video/story/shot-plan.mjs';

test('story: defaultEpisode returns a valid normalized episode', () => {
  const ep = defaultEpisode();
  assert.ok(ep.title);
  assert.ok(ep.audio_script);
  assert.ok(Array.isArray(ep.characters) && ep.characters.length > 0);
  assert.ok(Array.isArray(ep.scenes) && ep.scenes.length > 0);
  assert.equal(ep.version, 1);
});

test('story: normalizeEpisode validates required fields', () => {
  assert.throws(() => normalizeEpisode(null), /episode must be an object/);
  assert.throws(() => normalizeEpisode({}), /episode\.title required/);
  assert.throws(() => normalizeEpisode({ title: 'x' }), /episode\.audio_script required/);
  assert.throws(() => normalizeEpisode({ title: 'x', audio_script: 'y' }), /episode\.characters must be non-empty/);
  assert.throws(() => normalizeEpisode({ title: 'x', audio_script: 'y', characters: [] }), /episode\.characters must be non-empty/);
  assert.throws(() => normalizeEpisode({ title: 'x', audio_script: 'y', characters: [{ character_id: 'a', body_color: '#FF6B6B', face_texture: 'neutral' }] }), /episode\.scenes must be non-empty/);
});

test('story: normalizeEpisode rejects invalid camera_move and expression', () => {
  const bad = {
    title: 't',
    audio_script: 's',
    characters: [{ character_id: 'a', body_color: '#FF6B6B', face_texture: 'neutral' }],
    scenes: [{ scene_id: 's1', text: 'hello', camera_move: 'fly', character_expression: 'neutral', duration_frames: 30, location_id: 'street' }],
  };
  assert.throws(() => normalizeEpisode(bad), /scene\.camera_move/);

  bad.scenes[0].camera_move = 'static';
  bad.scenes[0].character_expression = 'hallucinating';
  assert.throws(() => normalizeEpisode(bad), /scene\.character_expression/);
});

test('story: normalizeEpisode rejects invalid location_id', () => {
  const bad = {
    title: 't',
    audio_script: 's',
    characters: [{ character_id: 'a', body_color: '#FF6B6B', face_texture: 'neutral' }],
    scenes: [{ scene_id: 's1', text: 'hello', camera_move: 'static', character_expression: 'neutral', duration_frames: 30, location_id: 'mars' }],
  };
  assert.throws(() => normalizeEpisode(bad), /scene\.location_id/);
});

test('story: normalizeEpisode rejects bad captions', () => {
  const bad = {
    title: 't',
    audio_script: 's',
    characters: [{ character_id: 'a', body_color: '#FF6B6B', face_texture: 'neutral' }],
    scenes: [{ scene_id: 's1', text: 'hello', camera_move: 'static', character_expression: 'neutral', duration_frames: 30, location_id: 'street' }],
    captions: [{ word: 'hi', start_frame: 10, end_frame: 5 }],
  };
  assert.throws(() => normalizeEpisode(bad), /caption\.end_frame/);
});

test('story: directStory produces valid episode with hook/escalation/twist/payoff', () => {
  const ep = directStory({ premise: 'In this city, everyone tells lies.', total_frames: 120 });
  assert.equal(ep.scenes.length, 4);
  assert.ok(ep.total_frames >= 120, `expected >= 120, got ${ep.total_frames}`);
  assert.ok(ep.characters.length >= 2);
  // Each scene should have valid camera_move and expression
  for (const s of ep.scenes) {
    assert.ok(VALID_CAMERA_MOVES.has(s.camera_move));
    assert.ok(VALID_EXPRESSIONS.has(s.character_expression));
    assert.ok(s.duration_frames > 0);
  }
});

test('story: directFromTemplate returns known templates', () => {
  const ep = directFromTemplate({ template: 'skill-proof' });
  assert.ok(ep.audio_script.includes('Python'));
  assert.ok(ep.audio_script.includes('proof'));
});

test('story: directFromTemplate rejects unknown template', () => {
  assert.throws(() => directFromTemplate({ template: 'nonexistent' }), /unknown template/);
});

test('story: episodeBeats returns per-scene breakdown', () => {
  const ep = directStory({ premise: 'test premise', total_frames: 60 });
  const beats = episodeBeats(ep);
  assert.equal(beats.length, ep.scenes.length);
  for (const b of beats) {
    assert.ok(b.scene_id);
    assert.ok(b.beat);
    assert.ok(b.camera_move);
    assert.ok(b.expression);
    assert.ok(b.duration_frames > 0);
    assert.ok(b.location);
  }
});

test('story: ShotPlan creates valid shot', () => {
  const shot = ShotPlan({
    scene_id: 's1',
    camera_move: 'crash_zoom',
    character_expression: 'shocked',
    duration_frames: 60,
    location_id: 'street',
    character_id: 'alice',
  });
  assert.equal(shot.scene_id, 's1');
  assert.equal(shot.camera_move, 'crash_zoom');
  assert.equal(shot.character_expression, 'shocked');
  assert.equal(shot.duration_frames, 60);
  assert.ok(shot.camera.distance > 0);
  assert.ok(shot.animation.face_swap === true);
  assert.ok(shot.estimated_ms > 0);
});

test('story: ShotPlan rejects invalid inputs', () => {
  assert.throws(() => ShotPlan({}), /scene_id required/);
  assert.throws(() => ShotPlan({ scene_id: 's1' }), /camera_move required/);
  assert.throws(() => ShotPlan({ scene_id: 's1', camera_move: 'static' }), /character_expression required/);
  assert.throws(() => ShotPlan({ scene_id: 's1', camera_move: 'static', character_expression: 'neutral', duration_frames: 0 }), /duration_frames/);
});

test('story: episodeToShotPlan maps all scenes', () => {
  const ep = directStory({ premise: 'test', total_frames: 120 });
  const plan = episodeToShotPlan(ep);
  assert.equal(plan.length, ep.scenes.length);
  for (const shot of plan) {
    assert.ok(shot.scene_id);
    assert.ok(shot.camera_move);
    assert.ok(shot.duration_frames > 0);
  }
});

test('story: validateShotPlan accepts valid plan and rejects empty', () => {
  const ep = directStory({ premise: 'test', total_frames: 60 });
  const plan = episodeToShotPlan(ep);
  const result = validateShotPlan(plan);
  assert.equal(result.valid, true);
  assert.ok(result.shot_count > 0);
  assert.throws(() => validateShotPlan([]), /non-empty/);
});

test('story: CAMERA_PRESETS covers all valid moves', () => {
  for (const move of VALID_CAMERA_MOVES) {
    assert.ok(CAMERA_PRESETS[move], `missing preset for ${move}`);
    assert.ok(CAMERA_PRESETS[move].distance > 0);
  }
});
