import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildCaptionGroups, captionStateAt } from '../workers/video-three/src/captions.mjs';

const cap = (word, start, end) => ({ word, start_time: start, end_time: end });

test('caption groups break on sentence ends, pauses, word and character budgets', () => {
  const captions = [
    cap('In', 0, 0.2), cap('this', 0.2, 0.4), cap('city', 0.4, 0.6), cap('no', 0.6, 0.8),
    cap('citizen', 0.8, 1.1), cap('may', 1.1, 1.3), cap('call', 1.3, 1.5), cap('itself', 1.5, 1.8),
    cap('an', 1.8, 2.0), cap('expert', 2.0, 2.4), cap('without', 2.4, 2.8), cap('proof.', 2.8, 3.2),
    cap('Wait!', 3.6, 4.0), cap('Go.', 4.0, 4.4),
  ];
  const groups = buildCaptionGroups(captions, { maxWords: 4, maxChars: 22 });
  assert.deepEqual(groups.map((g) => g.words.map((w) => w.word).join(' ')), [
    'In this city no',
    'citizen may call itself',
    'an expert without proof.',
    'Wait!',
    'Go.',
  ]);
  assert.equal(groups[2].to, 3.2);
  assert.equal(groups[3].from, 3.6);
  // Group indexes stay aligned to the original caption positions.
  assert.equal(groups[2].words[2].index, 10);
  assert.deepEqual(buildCaptionGroups([]), []);
  assert.deepEqual(buildCaptionGroups([cap('', 0, 1), cap('x', 2, 1)]), []);
});

test('captionStateAt highlights the spoken word and holds through short gaps', () => {
  const captions = [
    cap('Wait', 0.1, 0.5), cap('go', 0.5, 0.9),
    cap('Now', 1.05, 1.4),
  ];
  assert.equal(captionStateAt(captions, 0.05), null);
  let state = captionStateAt(captions, 0.2);
  assert.equal(state.group.words[state.activeIndex].word, 'Wait');
  assert.equal(state.holding, false);
  state = captionStateAt(captions, 0.5);
  assert.equal(state.group.words[state.activeIndex].word, 'go');
  // 0.9..1.05 is a 0.15s gap: keep the previous card instead of blinking off.
  state = captionStateAt(captions, 0.95);
  assert.equal(state.group.words.map((w) => w.word).join(' '), 'Wait go');
  assert.equal(state.activeIndex, 1);
  assert.equal(state.holding, true);
  state = captionStateAt(captions, 1.05);
  assert.equal(state.group.words.map((w) => w.word).join(' '), 'Now');
  assert.equal(state.holding, false);
  // After the hold window the caption disappears.
  assert.equal(captionStateAt(captions, 1.81, { holdSeconds: 0.4 }), null);
  // Long pauses hold at most holdSeconds.
  assert.equal(captionStateAt(captions, 1.01, { holdSeconds: 0.1 }), null);
  assert.equal(captionStateAt(captions, 1.01).holding, true);
});

test('captionStateAt accepts prebuilt groups and rejects bad time input', () => {
  const groups = buildCaptionGroups([cap('One', 0, 1), cap('two', 1, 2)]);
  assert.equal(captionStateAt(groups, 1.5).activeIndex, 1);
  assert.equal(captionStateAt(groups, Number.NaN), null);
  assert.equal(captionStateAt([], 0), null);
});

test('checked-in pilot captions stay readable: every chunk respects limits and no gaps flicker', async () => {
  const episode = JSON.parse(await readFile(new URL('../data/episode-002.json', import.meta.url), 'utf8'));
  const captions = episode.captions;
  assert.ok(captions.length >= 130, `expected a real narrated pilot, got ${captions.length} words`);
  const groups = buildCaptionGroups(captions);
  assert.ok(groups.length > 30);
  for (const group of groups) {
    assert.ok(group.words.length >= 1 && group.words.length <= 4);
    assert.ok(group.chars <= 22 || group.words.length === 1);
    for (let i = 0; i < group.words.length - 1; i++) {
      assert.ok(group.words[i + 1].start_time - group.words[i].end_time <= 0.08 + 1e-9);
      assert.ok(!/[.!?…]["')\]]*$/.test(group.words[i].word));
    }
  }
  // Every word is the active/highlighted word at its midpoint.
  for (const word of captions) {
    const state = captionStateAt(groups, (word.start_time + word.end_time) / 2);
    assert.ok(state, `no caption at ${word.word}`);
    assert.equal(state.group.words[state.activeIndex].word, word.word);
  }
  // Captions are visible on every frame between the first and last word.
  const fps = 30;
  const end = captions[captions.length - 1].end_time;
  let hidden = 0;
  for (let frame = Math.ceil(captions[0].start_time * fps); frame < Math.floor(end * fps); frame++) {
    if (!captionStateAt(groups, frame / fps)) hidden++;
  }
  assert.equal(hidden, 0);
});
