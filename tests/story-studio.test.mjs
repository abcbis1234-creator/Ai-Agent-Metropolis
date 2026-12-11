import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shotAtFrame, totalFrames, captionAtTime, captionsInShot, cameraTransform } from '../lib/video/story/timeline.mjs';
import { ProductionRecord } from '../lib/video/story/production-record.mjs';
import { QualityChecker } from '../lib/video/story/quality.mjs';
import { buildPilotEpisode } from '../scripts/make-pilot.mjs';

test('shotAtFrame honors gaps before first shot and between shots', () => {
  const scenes = [
    { start_frame: 30, duration_frames: 60 },
    { start_frame: 120, duration_frames: 60 },
  ];
  assert.strictEqual(shotAtFrame(scenes, 10).inGap, true);
  assert.strictEqual(shotAtFrame(scenes, 30).inGap, false);
  assert.strictEqual(shotAtFrame(scenes, 89).shot, scenes[0]);
  assert.strictEqual(shotAtFrame(scenes, 100).inGap, true);
  assert.strictEqual(shotAtFrame(scenes, 120).shot, scenes[1]);
  assert.strictEqual(totalFrames(scenes), 180);
});

test('shotAtFrame resolves cumulative starts when start_frame absent', () => {
  const scenes = [{ duration_frames: 90 }, { duration_frames: 90 }];
  assert.strictEqual(shotAtFrame(scenes, 100).index, 1);
  assert.strictEqual(shotAtFrame(scenes, 100).localFrame, 10);
  assert.strictEqual(totalFrames(scenes), 180);
});

test('captionAtTime uses [start,end) seconds and captionsInShot windows correctly', () => {
  const captions = [
    { word: 'a', start_time: 0, end_time: 1 },
    { word: 'b', start_time: 1, end_time: 2 },
  ];
  assert.strictEqual(captionAtTime(captions, 0.5).word, 'a');
  assert.strictEqual(captionAtTime(captions, 1).word, 'b');
  assert.strictEqual(captionAtTime(captions, 2), null);
  const scenes = [{ duration_frames: 30 }, { duration_frames: 30 }];
  assert.strictEqual(captionsInShot(captions, scenes, 0).length, 1);
  assert.strictEqual(captionsInShot(captions, scenes, 1).length, 1);
});

test('cameraTransform crash_zoom exceeds dolly exceeds push_in at t=1', () => {
  assert.ok(cameraTransform('crash_zoom', 1).scale > cameraTransform('dolly', 1).scale);
  assert.ok(cameraTransform('dolly', 1).scale > cameraTransform('push_in', 1).scale);
  assert.strictEqual(cameraTransform('static', 0.5).scale, 1);
  assert.ok(cameraTransform('dutch_creep', 1).rotate > 0);
});

test('production record appends verifiable render entries', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-prod-'));
  try {
    const rec = new ProductionRecord(join(dir, 'record.jsonl'));
    rec.registerAsset('metri-rig', { source: 'original', license: 'original', version: '1.0.0' });
    const entry = await rec.recordRender({
      episodeTitle: 'Test', outputPath: '/tmp/out.mp4', outputSha256: 'abc123',
      outputBytes: 1234, durationFrames: 1800, durationSec: 60, qualityPassed: true,
    });
    assert.strictEqual(entry.verification.passed, true);
    assert.strictEqual(entry.assets[0].name, 'metri-rig');
    const all = await rec.readAll();
    assert.strictEqual(all.length, 1);
    assert.strictEqual(all[0].outputSha256, 'abc123');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('pilot episode is 60s+, two characters, passes quality review', () => {
  const { episode, frames } = buildPilotEpisode();
  assert.ok(frames >= 1800, `expected >=1800 frames (60s), got ${frames}`);
  assert.strictEqual(episode.characters.length, 2);
  assert.ok(episode.scenes.length >= 12);
  const review = new QualityChecker(null).review(episode);
  assert.strictEqual(review.passed, true, JSON.stringify(review.errors));
});

test('quality review rejects scenes referencing undefined characters', () => {
  const episode = {
    title: 'Bad', audio_script: 'Hello.',
    characters: [{ id: 'metri', color: '#14b8a6', face_texture: 'neutral' }],
    scenes: [{ text: 'Hi', camera_move: 'static', character_expression: 'neutral', character_id: 'ghost', duration_frames: 90, start_frame: 0 }],
    captions: [{ word: 'Hi', start_time: 0, end_time: 1 }],
  };
  const review = new QualityChecker(null).review(episode);
  assert.strictEqual(review.passed, false);
  assert.ok(review.errors.some((e) => e.message.includes('ghost')));
});
