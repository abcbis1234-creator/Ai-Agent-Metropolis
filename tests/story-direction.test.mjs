import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  makeShotPlanner,
  pickSpeaker,
  pickReactions,
  pickCameraMove,
  pickExpression,
  pickFraming,
  pickAction,
  pickCard,
} from '../lib/video/story/shot-plan.mjs';
import {EPISODE_SCHEMA} from '../lib/video/story/schema.mjs';
import {makeQualityChecker} from '../lib/video/story/quality.mjs';
import {buildPilotEpisode, PILOT_SCRIPT} from '../scripts/make-pilot.mjs';

const CAST = [
  {id: 'metri', name: 'Metri', color: '#14b8a6', face_texture: 'neutral', voice: 'en-US-AriaNeural', hat: 'cap', skin: '#ffb98a'},
  {id: 'critic_1', name: 'The Critic', color: '#ef4444', face_texture: 'smug', voice: 'en-US-GuyNeural', hat: 'phones', skin: '#c98b64'},
  {id: 'guide', color: '#8b5cf6', face_texture: 'joyful', voice: 'en-US-JennyNeural', hat: 'none', skin: '#e0ac69'},
];

test('pickSpeaker: explicit mention beats continuity, pronouns and narration keep the speaker, else round-robin', () => {
  // Mention by alias "critic_1" -> "critic" wins even mid-sentence with "me".
  assert.equal(pickSpeaker('Show me your proof said the critic very calmly.', CAST, 'metri', 0), 'critic_1');
  // "He" keeps the previous speaker instead of falling back to index 1.
  assert.equal(pickSpeaker('He wanted everyone to know he was a real engineer.', CAST, 'metri', 1), 'metri');
  // Unnamed action keeps continuity over round-robin fallback index 0.
  assert.equal(pickSpeaker('Silence fell across the square.', CAST, 'critic_1', 0), 'critic_1');
  assert.equal(pickSpeaker('Metri opened the notebook.', CAST, 'critic_1', 0), 'metri');
  // No previous speaker -> round-robin.
  assert.equal(pickSpeaker('Silence fell across the square.', CAST, null, 0), 'metri');
  assert.equal(pickSpeaker('Silence fell across the square.', CAST, null, 1), 'critic_1');
  assert.equal(pickSpeaker('Silence fell across the square.', CAST, null, 2), 'guide');
  assert.equal(pickSpeaker('Anything.', [], null, 0), null);
});

test('pickReactions: non-speakers only, rotated through the speaker reaction table per scene', () => {
  assert.deepEqual(pickReactions(CAST, 'metri', 'smug', 0), {critic_1: 'fearful', guide: 'angry'});
  assert.deepEqual(pickReactions(CAST, 'metri', 'smug', 1), {critic_1: 'angry', guide: 'fearful'});
  assert.deepEqual(pickReactions(CAST, 'critic_1', 'shocked', 0), {metri: 'shocked', guide: 'fearful'});
  assert.deepEqual(pickReactions([CAST[0]], 'metri', 'joyful', 0), {});
  assert.deepEqual(pickReactions(CAST, 'critic_1', 'neutral', 0), {metri: 'neutral', guide: 'smug'});
});

test('planner direction heuristics emit valid camera, framing, action, expression, and cards', () => {
  assert.equal(pickCameraMove('In this city no citizen may call itself an expert.', 0), 'static');
  assert.equal(pickCameraMove('Suddenly the critic raised one hand.', 1), 'crash_zoom');
  assert.equal(pickCameraMove('Meanwhile the square filled with people.', 1), 'whip_pan');
  assert.equal(pickCameraMove('Metri looked at the notebook.', 1), 'dolly');
  assert.equal(pickCameraMove('Slowly the square filled with people.', 1), 'dutch_creep');
  assert.equal(pickCameraMove('Critic opened the notebook.', 1), 'push_in');
  assert.equal(pickExpression('The critic smiled and asked one quiet question.'), 'smug');
  assert.equal(pickExpression('Suddenly silence fell.'), 'shocked');
  assert.equal(pickExpression('She was crying softly.'), 'crying');
  assert.equal(pickExpression('He waited.'), 'neutral');
  assert.equal(pickFraming({text: 'Suddenly the critic raised one hand.', index: 1, total: 3, cameraMove: 'crash_zoom', expression: 'shocked'}), 'close');
  assert.equal(pickFraming({text: 'The square filled with people.', index: 1, total: 3, cameraMove: 'dutch_creep', expression: 'joyful'}), 'wide');
  assert.equal(pickFraming({text: 'Metri walked on.', index: 2, total: 4, cameraMove: 'push_in', expression: 'neutral'}), 'medium');
  assert.equal(pickAction('The critic smiled and waved.', 'smug'), 'wave');
  assert.equal(pickAction('Metri opened the notebook with proof.', 'neutral'), 'reach');
  assert.equal(pickAction('Metri waited.', 'neutral'), 'look_up');
  // Opening card uses the episode title; high-energy moves earn a beat card.
  assert.deepEqual(pickCard({text: 'Something happens.', index: 0, total: 3, cameraMove: 'static', episodeTitle: 'In This City — Pilot 002: Proof'}), {title: 'IN THIS CITY', accent: '#ffb15c', position: 'top'});
  assert.deepEqual(pickCard({text: 'Suddenly the critic raised one hand.', index: 1, total: 3, cameraMove: 'crash_zoom', episodeTitle: 'In This City'}), {title: 'CRITIC RAISED ONE', accent: '#5ee7ff', position: 'top'});
  assert.equal(pickCard({text: 'Metri waited.', index: 1, total: 3, cameraMove: 'static', episodeTitle: 'In This City'}), undefined);
  assert.equal(pickCard({text: 'Metri kept learning.', index: 2, total: 3, cameraMove: 'static', episodeTitle: 'In This City'}).title, 'METRI KEPT LEARNING');
});

test('pilot planner emits per-shot direction, punctuation-keeping captions, cards, and two retimed lights', () => {
  const {episode, shots, frames} = buildPilotEpisode();
  assert.equal(frames % 30, 0);
  assert.ok(frames >= 1800);
  assert.equal(shots.length, 14);
  assert.equal(episode.scenes.length, 14);
  assert.equal(episode.captions.length, 141);
  // Source punctuation is preserved in scene/caption words, so sentence chunks stay readable.
  assert.ok(episode.scenes.every((s) => /[.!?]$/.test(s.text)));
  assert.ok(episode.captions.some((c) => /[.!?]$/.test(c.word)));

  // Direction fields on every scene are schema-valid and populated.
  for (const scene of episode.scenes) {
    assert.ok(['static', 'dolly', 'crash_zoom', 'whip_pan', 'dutch_creep', 'push_in'].includes(scene.camera_move));
    assert.ok(['wide', 'medium', 'close'].includes(scene.framing));
    assert.ok(['wave', 'reach', 'look_up'].includes(scene.action));
    assert.ok(EPISODE_SCHEMA.VALID_EXPRESSIONS.includes(scene.character_expression));
    assert.ok(scene.reactions && typeof scene.reactions === 'object');
    assert.ok(!(scene.character_id in scene.reactions), 'speaker must not react to themself');
    for (const id of Object.keys(scene.reactions)) {
      assert.ok(CAST.some((c) => c.id === id));
      assert.ok(EPISODE_SCHEMA.VALID_EXPRESSIONS.includes(scene.reactions[id]));
    }
  }

  // Specific narrative beats.
  assert.deepEqual(
    {id: episode.scenes[0].character_id, framing: episode.scenes[0].framing, action: episode.scenes[0].action, expression: episode.scenes[0].character_expression},
    {id: 'metri', framing: 'wide', action: 'reach', expression: 'neutral'},
  );
  assert.deepEqual(episode.scenes[0].card, {title: 'IN THIS CITY', accent: '#ffb15c', position: 'top'});
  assert.equal(episode.scenes[1].character_expression, 'joyful');
  assert.equal(episode.scenes[1].action, 'wave');
  // "But the critic was watching..." is attributed by mention.
  assert.equal(episode.scenes[3].character_id, 'critic_1');
  // "The critic smiled and asked one quiet question." -> smug, close, wave, fearful Metri.
  assert.deepEqual(
    {id: episode.scenes[4].character_id, expression: episode.scenes[4].character_expression, framing: episode.scenes[4].framing, action: episode.scenes[4].action, reactions: episode.scenes[4].reactions},
    {id: 'critic_1', expression: 'smug', framing: 'close', action: 'wave', reactions: {metri: 'fearful'}},
  );
  // "Show me your proof said the critic..." mentions critic mid-line.
  assert.equal(episode.scenes[5].character_id, 'critic_1');
  assert.deepEqual(episode.scenes[5].reactions, {metri: 'angry'});
  // "Suddenly the critic raised one hand and silence fell." -> crash zoom + beat card.
  assert.equal(episode.scenes[9].camera_move, 'crash_zoom');
  assert.equal(episode.scenes[9].character_expression, 'shocked');
  assert.equal(episode.scenes[9].framing, 'close');
  assert.equal(episode.scenes[9].action, 'reach');
  assert.deepEqual(episode.scenes[9].reactions, {metri: 'fearful'});
  assert.equal(episode.scenes[9].card.title, 'CRITIC RAISED ONE');
  // Closing card.
  assert.equal(episode.scenes[13].card.title, 'METRI KEPT LEARNING');
  assert.ok(episode.scenes.some((s) => s.camera_move === 'push_in'));
  assert.ok(episode.scenes.some((s) => s.camera_move === 'dutch_creep'));

  // Cast direction survives normalization.
  assert.deepEqual(episode.characters.map((c) => [c.id, c.hat, c.skin, c.voice]), [
    ['metri', 'cap', '#ffb98a', 'en-US-AriaNeural'],
    ['critic_1', 'phones', '#c98b64', 'en-US-GuyNeural'],
  ]);

  // Two neon lanterns keyed at start/mid/end of every shot, strictly ordered and covering the episode.
  assert.equal(episode.lights.length, 2);
  assert.deepEqual(episode.lights.map((l) => l.color), ['#ffb15c', '#5ee7ff']);
  for (const light of episode.lights) {
    const keyFrames = light.keys.map((k) => k.frame);
    assert.equal(keyFrames.length, 14 * 3);
    assert.deepEqual(keyFrames, [...keyFrames].sort((a, b) => a - b));
    assert.equal(new Set(keyFrames).size, keyFrames.length);
    assert.equal(keyFrames[0], 0);
    assert.equal(keyFrames.at(-1), frames - 1);
  }
  assert.equal(makeQualityChecker().review(episode).passed, true);
  assert.equal(PILOT_SCRIPT.split(/\s+/).length, 141);
});

test('planner with words re-times directed scenes and lights without losing direction', () => {
  const script = 'Metri waited. The critic smiled and asked a question.';
  const words = [
    ['Metri', 0.1, 0.4], ['waited.', 0.5, 0.9],
    ['The', 1.5, 1.7], ['critic', 1.8, 2.1], ['smiled', 2.2, 2.5], ['and', 2.6, 2.8],
    ['asked', 2.9, 3.2], ['a', 3.3, 3.4], ['question.', 3.5, 3.9],
  ].map(([word, start_time, end_time]) => ({word, start_time, end_time}));
  const result = makeShotPlanner().buildEpisode({
    title: 'In This City — Timed',
    characters: CAST,
    audio_script: script,
    words,
    durationSeconds: 4.5,
  });
  assert.equal(result.validation.valid, true);
  const {episode} = result;
  assert.equal(episode.scenes.length, 2);
  assert.equal(episode.scenes[1].start_frame, 45);
  assert.equal(episode.scenes[0].duration_frames, 45);
  assert.equal(episode.scenes[1].duration_frames, 90);
  assert.equal(episode.scenes[0].card.title, 'IN THIS CITY');
  assert.equal(episode.scenes[1].character_id, 'critic_1');
  assert.equal(episode.scenes[1].character_expression, 'smug');
  assert.deepEqual(episode.scenes[1].reactions, {metri: 'angry', guide: 'fearful'});
  assert.equal(episode.characters.find((c) => c.id === 'guide').hat, 'none');
  assert.equal(episode.characters.find((c) => c.id === 'metri').voice, 'en-US-AriaNeural');
  assert.deepEqual(episode.lights[0].keys.map((k) => k.frame), [0, 22, 44, 45, 89, 134]);
  assert.equal(makeQualityChecker().review(episode).passed, true);
});

test('schema validates direction, cards, cast attributes, lights, and narration; rejects malformed values', () => {
  const base = () => ({
    title: 'Schema',
    audio_script: 'Metri waited.',
    characters: [{id: 'metri', color: '#14b8a6', face_texture: 'neutral', hat: 'cap', skin: '#ffb98a', voice: 'en-US-AriaNeural'}],
    scenes: [{
      text: 'Metri waited.',
      camera_move: 'static',
      character_expression: 'neutral',
      character_id: 'metri',
      framing: 'medium',
      action: 'look_up',
      reactions: {critic_1: 'smug'},
      card: {title: 'IN THIS CITY', subtitle: 'Pilot 002', accent: '#ffb15c', position: 'top'},
      duration_frames: 90,
      start_frame: 0,
    }],
    captions: [{word: 'Metri', start_time: 0.1, end_time: 0.5}, {word: 'waited.', start_time: 0.5, end_time: 0.9}],
    lights: [{color: '#ffb15c', keys: [{frame: 0, x: 0, y: 2, z: 1, scale: 1}, {frame: 89, x: 0, y: 2, z: 1, scale: 1}]}],
    narration: {audio: 'data/narration/episode.mp3', engine: 'edge-tts', voice: 'per-character', voices: {metri: 'en-US-AriaNeural'}, durationSeconds: 3},
  });
  assert.deepEqual(EPISODE_SCHEMA.validate(base()), {valid: true, errors: []});
  // Center position + minimal card is valid.
  const center = base();
  center.scenes[0].card = {title: 'PROOF', position: 'center'};
  assert.equal(EPISODE_SCHEMA.validate(center).valid, true);

  const invalid = [
    ['framing', (ep) => { ep.scenes[0].framing = 'extreme'; }],
    ['action', (ep) => { ep.scenes[0].action = 'dance'; }],
    ['reactions', (ep) => { ep.scenes[0].reactions = {metri: 'explode'}; }],
    ['reactions', (ep) => { ep.scenes[0].reactions = []; }],
    ['card', (ep) => { ep.scenes[0].card = null; }],
    ['card.title', (ep) => { ep.scenes[0].card = {title: '   '}; }],
    ['card.position', (ep) => { ep.scenes[0].card = {title: 'X', position: 'bottom'}; }],
    ['hat', (ep) => { ep.characters[0].hat = 'crown'; }],
    ['skin', (ep) => { ep.characters[0].skin = 42; }],
    ['voice', (ep) => { ep.characters[0].voice = 42; }],
    ['narration.audio', (ep) => { ep.narration.audio = '  '; }],
    ['narration.voices', (ep) => { ep.narration.voices = {metri: ''}; }],
    ['light requires', (ep) => { ep.lights[0].keys = []; }],
    ['light key', (ep) => { ep.lights[0].keys[1].frame = 0; }],
  ];
  for (const [needle, mutate] of invalid) {
    const ep = base();
    mutate(ep);
    const result = EPISODE_SCHEMA.validate(ep);
    assert.equal(result.valid, false, `expected invalid for ${needle}`);
    assert.ok(result.errors.some((e) => e.message.includes(needle)), `expected error mentioning ${needle}, got ${JSON.stringify(result.errors)}`);
  }

  // Normalization keeps lights/narration and does not crash on malformed light keys.
  const normalized = EPISODE_SCHEMA.normalize(base());
  assert.deepEqual(normalized.lights, base().lights);
  assert.deepEqual(normalized.narration, base().narration);
  const brokenLights = base();
  brokenLights.lights = [{color: '#fff', keys: []}];
  assert.doesNotThrow(() => makeQualityChecker().review(brokenLights));
  assert.equal(makeQualityChecker().review(brokenLights).passed, false);
});
