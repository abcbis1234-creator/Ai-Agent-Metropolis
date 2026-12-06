import test from 'node:test';
import assert from 'node:assert/strict';
import { createTimeline, addAsset, addClip } from '../lib/video/timeline.mjs';
import { buildHyperFramesHtml } from '../lib/video/hyperframes.mjs';

test('HyperFrames composition maps the existing timeline to timed local-first HTML', () => {
  const timeline = createTimeline({ title: 'Launch <safe>', quality: '1080p60' });
  const video = addAsset(timeline, {
    kind: 'video', src: 'https://videos.pexels.com/sample.mp4',
    license: 'Pexels', durationMs: 5000,
  });
  const audio = addAsset(timeline, {
    kind: 'audio', src: 'https://cdn.pixabay.com/audio/sample.mp3',
    license: 'Pixabay', durationMs: 5000,
  });
  addClip(timeline, { assetId: video.id, trackId: 'video-1', in: 500, out: 3500, start: 0 });
  addClip(timeline, { assetId: audio.id, trackId: 'audio-1', in: 0, out: 3000, start: 250 });
  addClip(timeline, {
    trackId: 'text-1', duration: 2000, start: 500,
    text: 'Hello <Metropolis> & friends',
  });

  const html = buildHyperFramesHtml(timeline);
  assert.match(html, /data-composition-id="metropolis-timeline"/);
  assert.match(html, /data-width="1920"/);
  assert.match(html, /data-height="1080"/);
  assert.match(html, /data-fps="60"/);
  assert.match(html, /data-no-timeline/);
  assert.match(html, /data-duration="3\.25"/);
  assert.match(html, /<video[^>]+class="clip video-clip"[^>]+data-start="0"[^>]+data-duration="3"[^>]+data-track-index="0"/);
  assert.match(html, /<audio[^>]+class="clip audio-clip"[^>]+data-start="0\.25"[^>]+data-duration="3"[^>]+data-media-start="0"[^>]+data-track-index="1"/);
  assert.match(html, /class="clip text-clip"/);
  assert.match(html, /\.image-clip\{position:absolute/);
  assert.match(html, /data-media-start="0\.5"/);
  assert.match(html, /Hello &lt;Metropolis&gt; &amp; friends/);
  assert.match(html, /sample\.mp4/);
  assert.match(html, /sample\.mp3/);
  assert.doesNotMatch(html, /<script\b|fonts\.googleapis|cdn\.jsdelivr/i);
});


test('HyperFrames composition preserves native 9:16 portrait dimensions', () => {
  const timeline = createTimeline({ title: 'Portrait short', quality: 'vertical1080p60' });
  const video = addAsset(timeline, {
    kind: 'video', src: 'https://videos.pexels.com/portrait.mp4',
    license: 'Pexels', durationMs: 4000,
  });
  addClip(timeline, { assetId: video.id, trackId: 'video-1', in: 0, out: 4000, start: 0 });
  addClip(timeline, {
    trackId: 'text-1', duration: 1800, start: 300,
    text: 'Portrait hook',
  });

  const html = buildHyperFramesHtml(timeline);
  assert.match(html, /data-width="1080"/);
  assert.match(html, /data-height="1920"/);
  assert.match(html, /data-aspect-ratio="0\.5625"/);
  assert.match(html, /font-size:83px/);
  assert.match(html, /Portrait hook/);
});


test('HyperFrames allocates separate lanes for overlapping clips and preserves track stacking', () => {
  const timeline = createTimeline({ title: 'Overlapping layers', quality: '1080p60' });
  const a = addAsset(timeline, { kind: 'video', src: 'https://videos.pexels.com/a.mp4', durationMs: 4000 });
  const b = addAsset(timeline, { kind: 'video', src: 'https://videos.pexels.com/b.mp4', durationMs: 4000 });
  addClip(timeline, { assetId: a.id, trackId: 'video-1', in: 0, out: 3000, start: 0 });
  addClip(timeline, { assetId: b.id, trackId: 'video-1', in: 0, out: 3000, start: 1000 });
  addClip(timeline, { trackId: 'text-1', duration: 1000, start: 1000, text: 'Overlay' });

  const html = buildHyperFramesHtml(timeline);
  const videoLanes = [...html.matchAll(/class="clip video-clip"[^>]+data-track-index="(\\d+)"/g)].map((m) => Number(m[1]));
  const textLane = Number(/class="clip text-clip"[^>]+data-track-index="(\\d+)"/.exec(html)?.[1]);
  assert.deepEqual(videoLanes, [0, 1]);
  assert.equal(textLane, 3);
});

test('HyperFrames composition rejects non-allowlisted media URLs', () => {
  const timeline = createTimeline({});
  const asset = addAsset(timeline, {
    kind: 'video', src: 'https://untrusted.example/clip.mp4', durationMs: 2000,
  });
  addClip(timeline, { assetId: asset.id, trackId: 'video-1', in: 0, out: 2000, start: 0 });
  assert.throws(() => buildHyperFramesHtml(timeline), /not a licensed\/public-domain source/);
});

test('HyperFrames composition requires at least one timed visual', () => {
  const timeline = createTimeline({});
  assert.throws(() => buildHyperFramesHtml(timeline), /at least one timed clip/);
});
