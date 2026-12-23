import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { createCamera } from '../lib/shorts/math3d.mjs';
import { Frame } from '../lib/shorts/raster.mjs';
import { buildCourse } from '../lib/shorts/world.mjs';
import { buildRunnerPath, samplePath } from '../lib/shorts/runner.mjs';
import { createShort, renderShortFrame, GRAVITY } from '../lib/shorts/scene.mjs';
import {
  CARD_STYLES,
  DESIGN_HEIGHT,
  DESIGN_WIDTH,
  SAFE_ZONE,
  assTime,
  buildAss,
  buildCaptionCards,
  estimateTextWidth,
  groupTokens,
  maxCardWidth,
  sanitizeCaption as sanitizeCardText,
  validateCards,
} from '../lib/shorts/captions.mjs';
import {
  CLIP_PAD,
  END_TAIL,
  REQUIRED_ROLES,
  isStressed,
  normalizeWord,
  placeNarration,
  sanitizeCaption,
  scriptLines,
  silentNarration,
  speechEnd,
  tokenize,
  validateNarration,
} from '../lib/shorts/script.mjs';
import {
  AUDIO_SAMPLE_RATE,
  DEFAULT_VOICE_GAIN,
  MUSIC_GAIN_ONLY,
  MUSIC_GAIN_VOICE,
  TARGET_LUFS,
  buildAudioGraph,
} from '../lib/shorts/audio.mjs';
import {
  DEFAULT_VOICE,
  clearVoiceCache,
  loadNarration,
  voiceCacheKey,
} from '../lib/shorts/voice.mjs';
import { TEMPLATES, getTemplate } from '../lib/shorts/templates.mjs';
import {
  assemble,
  ffmpegBin,
  probeVideo,
  renderShort,
  renderStill,
  renderVisual,
  safeAssName,
} from '../lib/shorts/render.mjs';

function hasFfmpeg() {
  try {
    const r = spawnSync(ffmpegBin(), ['-version'], { stdio: 'ignore' });
    return r.status === 0;
  } catch {
    return false;
  }
}
const FFMPEG = hasFfmpeg();

function makeToneMp3() {
  if (!FFMPEG) return null;
  const r = spawnSync(ffmpegBin(), [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.35',
    '-c:a', 'libmp3lame', '-b:a', '48k', '-ar', '24000', '-ac', '1',
    '-f', 'mp3', 'pipe:1',
  ], { maxBuffer: 8 * 1024 * 1024 });
  return r.status === 0 && r.stdout.length > 0 ? r.stdout : null;
}
const MP3 = makeToneMp3();

function hashFrame(template, t, scale = 8) {
  const short = createShort(template);
  const w = Math.round(short.width / scale);
  const h = Math.round(short.height / scale);
  const f = new Frame(w, h);
  renderShortFrame(f, short, t);
  return createHash('sha256').update(f.data).digest('hex').slice(0, 16);
}

// ── math + camera ──────────────────────────────────────────────────────────

test('camera projects its target to the screen centre', () => {
  const cam = createCamera({
    position: { x: 0, y: 0, z: 10 }, target: { x: 0, y: 0, z: 0 },
    width: 1080, height: 1920, fov: 60,
  });
  const p = cam.project({ x: 0, y: 0, z: 0 });
  assert.ok(Math.abs(p.x - 540) < 1e-6);
  assert.ok(Math.abs(p.y - 960) < 1e-6);
  assert.ok(Math.abs(p.z - 10) < 1e-6);
});

test('perspective halves the offset when distance doubles', () => {
  const cam = createCamera({
    position: { x: 0, y: 0, z: 10 }, target: { x: 0, y: 0, z: 0 },
    width: 1080, height: 1920, fov: 60,
  });
  const near = cam.project({ x: 1, y: 0, z: 0 });
  const far = cam.project({ x: 1, y: 0, z: -10 });
  const ratio = (near.x - 540) / (far.x - 540);
  assert.ok(Math.abs(ratio - 2) < 1e-6);
});

test('points behind the near plane are culled', () => {
  const cam = createCamera({
    position: { x: 0, y: 0, z: 10 }, target: { x: 0, y: 0, z: 0 },
    width: 1080, height: 1920, fov: 60,
  });
  assert.equal(cam.project({ x: 0, y: 0, z: 20 }), null);
});

// ── rasteriser ─────────────────────────────────────────────────────────────

test('frame fills polygons, clips out-of-bounds geometry and blends alpha', () => {
  const f = new Frame(64, 64);
  f.clear([0, 0, 0]);
  f.polygon([{ x: -20, y: -20 }, { x: 40, y: -20 }, { x: 40, y: 40 }, { x: -20, y: 40 }], [255, 0, 0]);
  assert.equal(f.u32[0] & 255, 255, 'top-left pixel filled red');
  assert.equal(f.u32[63] & 255, 0, 'out-of-bounds corner stays clear');

  f.polygon([{ x: 0, y: 0 }, { x: 64, y: 0 }, { x: 64, y: 64 }, { x: 0, y: 64 }], [0, 0, 255], 0.5);
  const px = f.u32[0];
  assert.ok((px & 255) > 120 && ((px >> 16) & 255) > 120, 'alpha blends red and blue');

  f.gradient([0, 0, 0], [255, 255, 255]);
  assert.equal(f.data[0], 0);
  assert.equal(f.data[f.data.length - 4], 255);
});

test('degenerate polygons are ignored', () => {
  const f = new Frame(16, 16);
  f.clear([0, 0, 0]);
  f.polygon([{ x: 1, y: 1 }, { x: 2, y: 2 }], [255, 255, 255]);
  f.polygon([], [255, 255, 255]);
  assert.equal(f.u32[0], 0xff000000);
});

// ── world + runner ─────────────────────────────────────────────────────────

test('course is deterministic from its seed and descends in z', () => {
  const a = buildCourse({ seed: 7, platformCount: 6, trollIndex: 4 });
  const b = buildCourse({ seed: 7, platformCount: 6, trollIndex: 4 });
  assert.deepEqual(a.platforms, b.platforms);
  assert.equal(a.platforms.length, 7);
  for (let i = 1; i < a.platforms.length; i++) {
    assert.ok(a.platforms[i].z < a.platforms[i - 1].z, 'platforms move down the course');
  }
  assert.equal(a.trollId, 4);
  assert.ok(a.coins.length >= 6);
  const c = buildCourse({ seed: 8, platformCount: 6 });
  assert.notDeepEqual(c.platforms, a.platforms, 'different seed -> different course');
  assert.equal(buildCourse({ seed: 7, platformCount: 6, trollIndex: 99 }).trollId, 6, 'troll index clamps');
});

test('runner path follows the course and stops at the troll platform', () => {
  const course = buildCourse({ seed: 7, platformCount: 6, trollIndex: 4 });
  const path = buildRunnerPath(course, { speed: 6.4, stopAtId: 4 });
  assert.ok(path.segments.length > 4);
  for (let i = 1; i < path.segments.length; i++) {
    assert.ok(path.segments[i].t0 >= path.segments[i - 1].t1 - 1e-9, 'segments are chronological');
  }
  assert.ok(path.segments.some((s) => s.type === 'jump'), 'gaps are jumped');
  const end = samplePath(path, path.tEnd);
  assert.equal(end.done, true);
  const troll = course.platforms[4];
  assert.ok(Math.abs(end.x - troll.x) < 1e-6);
  assert.ok(Math.abs(end.z - troll.z) < 1e-6);
  assert.ok(Math.abs(end.y - troll.y) < 1e-6);
});

// ── short structure ────────────────────────────────────────────────────────

test('every template is a valid vertical short with ordered beats and cards', () => {
  assert.ok(Object.keys(TEMPLATES).length >= 3);
  for (const tpl of Object.values(TEMPLATES)) {
    const s = createShort(tpl);
    assert.equal(s.width, 1080);
    assert.equal(s.height, 1920);
    assert.ok(s.width / s.height < 1, 'vertical 9:16');
    assert.ok(s.duration <= 60, 'Shorts safe duration');
    assert.equal(s.timing.duration, s.duration);
    assert.equal(s.frames, Math.round(s.duration * s.fps));
    assert.ok(s.timing.closeupStart < s.timing.trollLand, 'cut to close-up before landing');
    assert.ok(s.timing.trollLand < s.timing.vanishAt, 'platform vanishes after landing');
    assert.ok(s.timing.vanishAt < s.timing.fallAt, 'fall starts after vanish');
    assert.ok(s.timing.splashAt > s.timing.fallAt, 'splash after fall');
    assert.ok(s.duration >= s.timing.blackAt + 3.2 - 1e-6, 'end card has room');
    assert.ok(s.timing.fallTime > 1.25, 'drop is long enough for the fall line');
    assert.equal(s.narration.mode, 'silent');
    assert.equal(s.captions, s.captionCards);
    assert.equal(s.captionsCount, s.captions.length);
    assert.ok(s.captions.length >= 6);
    assert.deepEqual(validateCards(s.captions, { duration: s.duration }), []);
    assert.ok(s.sceneAt(0.1).faces.length > 100, 'scene has geometry');
  }
});

test('troll fall is ballistic at slower gravity and reaches the lava at splashAt', () => {
  const s = createShort(getTemplate('obby-troll'));
  const troll = s.course.platforms.find((p) => p.id === s.course.trollId);
  assert.equal(GRAVITY, 10);
  assert.ok(Math.abs(s.timing.fallTime - Math.sqrt((2 * (troll.y - s.course.lavaY)) / GRAVITY)) < 1e-9);

  const still = s.runnerAt(s.timing.fallAt - 0.01);
  assert.equal(still.mode, 'idle');
  const a = s.runnerAt(s.timing.fallAt + 0.1);
  const b = s.runnerAt(s.timing.fallAt + 0.3);
  assert.equal(a.mode, 'fall');
  assert.ok(b.y < a.y);
  const atSplash = s.runnerAt(s.timing.splashAt);
  assert.ok(Math.abs(atSplash.y - s.course.lavaY) < 0.05, 'hits lava exactly at splashAt');
});

test('sceneAt switches from live camera to flash to end card', () => {
  const s = createShort(getTemplate('obby-troll'));
  const live = s.sceneAt(1.0);
  assert.equal(live.endCard, false);
  assert.equal(live.flash, false);
  assert.ok(live.camera.position && live.camera.target);
  assert.ok(live.faces.length > 100);
  assert.equal(live.sun.color.length, 3);
  assert.equal(live.palette.endGlow, '#FF7AD9');

  const flash = s.sceneAt(s.timing.splashAt + 0.01);
  assert.equal(flash.flash, true);
  assert.equal(flash.endCard, false);

  const end = s.sceneAt(s.timing.blackAt + 0.1);
  assert.equal(end.endCard, true);
  assert.equal(end.flash, false);
  assert.equal(end.confetti.length, 30);
  assert.equal(s.sceneAt(s.duration - 0.01).endCard, true);
});

// ── script + narration placement ──────────────────────────────────────────

test('script sanitisation, tokenisation and stress matching', () => {
  assert.equal(sanitizeCaption('  “Hi” {there}\\  '), '"Hi" there');
  assert.equal(sanitizeCaption('line\nbreak'), 'line break');
  assert.equal(sanitizeCardText('  hello {x}\\  world '), 'HELLO X WORLD');
  assert.deepEqual(tokenize('(Trust) me!'), ['Trust', 'me!']);
  assert.deepEqual(tokenize('“Wait, what?”'), ['Wait,', 'what?']);
  assert.deepEqual(tokenize('   '), []);
  assert.equal(normalizeWord("Don't!"), 'dont');
  assert.equal(isStressed('EASIEST', 2, ['easiest']), true);
  assert.equal(isStressed('NO!', 2, [2]), true);
  assert.equal(isStressed('NO!', 2, [1]), false);

  const tpl = getTemplate('obby-troll');
  const scripted = scriptLines(tpl);
  assert.equal(scripted[0].id, 'hook-0');
  assert.equal(scripted[0].role, 'hook');
  assert.deepEqual(scripted.at(-1), {
    id: 'cta-7', role: 'cta', text: 'Part two soon!', display: 'PART 2 SOON!', stress: [1],
  });
});

test('silent narration is deterministic, required roles are complete and placement fits every template', () => {
  const tpl = getTemplate('obby-troll');
  assert.deepEqual(silentNarration(tpl), silentNarration(tpl));

  for (const template of Object.values(TEMPLATES)) {
    const s = createShort(template);
    const lines = s.narration.lines;
    const roles = new Set(lines.map((l) => l.role));
    for (const role of REQUIRED_ROLES) assert.ok(roles.has(role), `${template.id} has ${role}`);

    for (const l of lines) {
      assert.ok(l.words.length > 0);
      assert.ok(Math.abs(l.end - (l.start + l.duration)) < 1e-9);
      assert.equal(l.tokens.length, tokenize(l.display ?? l.text).length);
      const lastWord = l.words[l.words.length - 1];
      assert.ok(Math.abs(speechEnd(l) - (l.start + lastWord.end)) < 1e-9);
      assert.ok(speechEnd(l) <= l.end + 1e-9);
    }

    const hook = lines.find((l) => l.role === 'hook');
    const wait = lines.find((l) => l.role === 'wait');
    const reaction = lines.find((l) => l.role === 'reaction');
    const cta = lines.find((l) => l.role === 'cta');
    assert.equal(hook.start, 0.05);
    // Placement times are rounded to milliseconds, so allow sub-ms drift.
    assert.ok(Math.abs(wait.end - (s.timing.closeupStart - 0.08)) < 1e-3);
    assert.ok(Math.abs(reaction.start - (s.timing.closeupStart + 0.03)) < 1e-3);
    const raw = Math.max(cta.end + END_TAIL, s.timing.blackAt + 3.2);
    assert.ok(Math.abs(s.duration - Math.ceil(raw * s.fps) / s.fps) < 1e-9);
    assert.deepEqual(validateNarration(lines, { ...s.timing, duration: s.duration }), []);
  }

  // Placement is a pure function: same inputs -> identical output.
  const base = createShort(tpl);
  const a = placeNarration(silentNarration(tpl).lines, base.timing, base.fps);
  const b = placeNarration(silentNarration(tpl).lines, base.timing, base.fps);
  assert.deepEqual(a, b);
  assert.equal(a.duration, base.duration);
});

test('display overrides keep spoken word count and stress tokens map correctly', () => {
  const s = createShort(getTemplate('obby-troll'));
  const line = (role) => s.narration.lines.find((l) => l.role === role);

  const fall = line('fall');
  assert.equal(fall.text, 'L plus ratio!');
  assert.deepEqual(fall.tokens.map((t) => t.text), ['L', '+', 'RATIO!']);
  assert.deepEqual(fall.tokens.map((t) => t.stress), [false, false, true]);

  const reaction = line('reaction');
  assert.deepEqual(reaction.tokens.map((t) => t.text), ['NO,', 'NO,', 'NO!']);
  assert.deepEqual(reaction.tokens.map((t) => t.stress), [false, false, true]);

  const cta = line('cta');
  assert.deepEqual(cta.tokens.map((t) => t.text), ['PART', '2', 'SOON!']);
  assert.deepEqual(cta.tokens.map((t) => t.stress), [false, true, false]);

  const hook = line('hook');
  assert.equal(hook.tokens.find((t) => t.text === 'EASIEST').stress, true);
  assert.equal(hook.tokens.find((t) => t.text === 'OBBY').stress, false);

  assert.equal(CLIP_PAD, 0.12);
  assert.equal(END_TAIL, 1.0);
});

test('narration validator rejects missing roles, overlaps and beat violations', () => {
  const base = createShort(getTemplate('obby-troll'));
  const timing = { ...base.timing };
  const lines = () => structuredClone(base.narration.lines);
  const check = (mutate, pattern, t = timing) => {
    const l = lines();
    const out = mutate(l, t) ?? t;
    const errors = validateNarration(l, out);
    assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern}, got: ${JSON.stringify(errors)}`);
  };
  assert.deepEqual(validateNarration([], timing), ['narration track is empty']);

  check((l) => { l.splice(l.findIndex((x) => x.role === 'endSub'), 1); }, /missing required narration role 'endSub'/);
  check((l) => { l[0].display = `${l[0].text} extra`; }, /display has 7 tokens but speech has 6/);
  check((l) => { const run = l.find((x) => x.role === 'run'); run.start = +l[0].end.toFixed(3) - 0.1; }, /overlaps/);
  check((l) => { l[0].start = 0.5; }, /hook narration starts too late/);
  check((l) => {
    const wait = l.find((x) => x.role === 'wait');
    const lastRun = l.filter((x) => x.role === 'run').at(-1);
    wait.start = +(lastRun.end + 0.02).toFixed(3);
  }, /need 0\.04s gap/);
  check((l, t) => { t.closeupStart = l.find((x) => x.role === 'wait').end - 0.01; }, /runs into the close-up cut/);
  check((l, t) => { t.closeupStart = l.find((x) => x.role === 'reaction').start + 0.05; }, /starts before the close-up cut/);
  check((l, t) => { t.splashAt = +(speechEnd(l.find((x) => x.role === 'reaction')) - 0.01).toFixed(3); }, /'reaction' speech ends/);
  check((l, t) => { t.splashAt = +(speechEnd(l.find((x) => x.role === 'fall')) - 0.01).toFixed(3); }, /'fall' speech ends/);
  check((l, t) => { t.duration = t.blackAt; }, /too short for the end card/);
  check((l, t) => { t.duration = 61; }, /exceeds the 60s Shorts cap/);
});

// ── captions ───────────────────────────────────────────────────────────────

test('width estimator is conservative and depends on glyph class', () => {
  const at = (s, size = 100) => estimateTextWidth(s, size);
  const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-9, `${got} != ${want}`);
  assert.equal(at(''), 0);
  near(at('I'), 36);
  near(at('A'), 50);
  near(at('W'), 72);
  near(at(' '), 30);
  near(at('.'), 28);
  near(at('AB'), 100);
  assert.ok(at('W') > at('A'));
  assert.ok(at('A') > at('I'));
  assert.equal(maxCardWidth(1080), 1080 * SAFE_ZONE.maxWidth);
  assert.equal(maxCardWidth(540), 540 * SAFE_ZONE.maxWidth);
  assert.equal(DESIGN_WIDTH, 1080);
  assert.equal(DESIGN_HEIGHT, 1920);
});

test('card grouping keeps 1-3 word cards, avoids glue endings and respects width', () => {
  const toks = (text) => tokenize(text).map((t) => ({ text: t.toUpperCase() }));
  const style = CARD_STYLES.hook;
  const groups = groupTokens(toks('POV: the easiest obby in Roblox.'), style);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.map((t) => t.text).join(' ')), ['POV: THE EASIEST', 'OBBY IN ROBLOX.']);
  assert.ok(groups.every((g) => g.length >= 1 && g.length <= style.maxWords));
  assert.equal(groups.flat().map((t) => t.text).join(' '), 'POV: THE EASIEST OBBY IN ROBLOX.');
  for (let i = 0; i < groups.length - 1; i++) {
    const last = groups[i].at(-1).text.toLowerCase().replace(/[^a-z']/g, '');
    assert.ok(!['the', 'a', 'in', 'on', 'for', 'to', 'of', 'and'].includes(last), `card ${i} ends on glue word "${last}"`);
  }
  for (const g of groups) {
    assert.ok(estimateTextWidth(g.map((t) => t.text).join(' '), style.size) <= maxCardWidth() + 1e-6);
  }

  const single = groupTokens(toks('GG!'), CARD_STYLES.end);
  assert.equal(single.length, 1);
  assert.equal(single[0].length, 1);
  assert.deepEqual(groupTokens([], style), []);

  const split = groupTokens(toks('OBBY IN ROBLOX.'), { ...CARD_STYLES.run, maxWords: 2 });
  assert.deepEqual(split.map((g) => g.map((t) => t.text).join(' ')), ['OBBY', 'IN ROBLOX.']);

  // Sentence boundary: a line with two sentences becomes separate chunks.
  const two = groupTokens(toks('NO! STOP!'), style);
  assert.deepEqual(two.map((g) => g.map((t) => t.text).join(' ')), ['NO!', 'STOP!']);
});

test('caption cards derive from narration lines and stay within timing and safe zones', () => {
  for (const tpl of Object.values(TEMPLATES)) {
    const s = createShort(tpl);
    assert.ok(s.captions.length >= 6);
    let prevEnd = -1;
    for (const c of s.captions) {
      assert.ok(c.start >= 0 && c.end <= s.duration + 1e-9 && c.end > c.start);
      assert.ok(c.start >= prevEnd - 1e-9, `card "${c.text}" overlaps previous`);
      prevEnd = c.end;
      assert.ok(c.tokens.length >= 1 && c.tokens.length <= 3);
      assert.equal(c.text, c.tokens.map((t) => t.text).join(' '));
      assert.ok(c.tokens.every((t) => typeof t.stress === 'boolean'));
      const style = CARD_STYLES[c.styleName];
      assert.equal(c.y, Math.round(style.y * DESIGN_HEIGHT));
      assert.equal(c.size, style.size);
      assert.equal(c.border, style.border);
      assert.equal(c.shadow, style.shadow);
      assert.equal(c.pop, style.pop);
    }
    assert.deepEqual(validateCards(s.captions, { duration: s.duration }), []);
    // The final CTA card holds until shortly before the video ends.
    assert.ok(s.captions.at(-1).end <= s.duration - 0.2 + 1e-3);

    const stresses = s.captions.flatMap((c) => c.tokens.filter((t) => t.stress).map((t) => t.text));
    assert.ok(stresses.length >= 4, `${tpl.id} has stressed words`);
  }

  const s = createShort(getTemplate('obby-troll'));
  const endCard = s.captions.find((c) => c.role === 'end');
  assert.equal(endCard.styleName, 'end');
  assert.equal(endCard.pop, 'big');
  assert.equal(endCard.text, 'GG!');
  assert.ok(s.captions.findIndex((c) => c.role === 'end') < s.captions.findIndex((c) => c.role === 'endSub'));
  assert.ok(s.captions.some((c) => c.tokens.some((t) => t.text === '+')));
  assert.ok(s.captions.every((c) => c.end <= s.duration));
});

test('caption validator rejects unsafe, overlapping, overlong or malformed cards', () => {
  const okCard = (over = {}) => ({
    role: 'run',
    styleName: 'run',
    text: 'TRUST ME.',
    tokens: [{ text: 'TRUST', stress: true }, { text: 'ME.', stress: false }],
    start: 0,
    end: 1,
    y: Math.round(CARD_STYLES.run.y * DESIGN_HEIGHT),
    size: CARD_STYLES.run.size,
    border: CARD_STYLES.run.border,
    shadow: CARD_STYLES.run.shadow,
    pop: CARD_STYLES.run.pop,
    ...over,
  });
  const errorsOf = (cards, opts = { duration: 5 }) => validateCards(cards, opts);
  assert.deepEqual(errorsOf([okCard()]), []);

  const wide = errorsOf([okCard({ text: 'X'.repeat(40), tokens: [{ text: 'X'.repeat(40), stress: false }] })]);
  assert.ok(wide.some((e) => /too wide/.test(e)));

  // 10 wide M glyphs at 99px = 712.8px: under max width but pushes into the right rail once outline+shadow is added.
  const rail = errorsOf([okCard({
    text: 'MMMMMMMMMM', tokens: [{ text: 'MMMMMMMMMM', stress: false }], size: 99, border: 8, shadow: 4,
  })]);
  assert.ok(rail.some((e) => /under right action rail/.test(e)));

  // Fits at rest (662.4px base, 715.4px at pop peak both <= 734.4) but the
  // outline+shadow halo pushes it under the action rail at the pop peak.
  const peakRail = errorsOf([okCard({
    text: 'MMMMMMMMMM', tokens: [{ text: 'MMMMMMMMMM', stress: false }], size: 92, border: 8, shadow: 4,
  })]);
  assert.ok(peakRail.some((e) => /under right action rail/.test(e)));
  assert.ok(!peakRail.some((e) => /too wide/.test(e)));

  assert.ok(errorsOf([okCard({ y: 40 })]).some((e) => /above top safe zone/.test(e)));
  assert.ok(errorsOf([okCard({ y: 1400 })]).some((e) => /below bottom safe zone/.test(e)));
  assert.ok(errorsOf([okCard({
    text: 'A B C D', tokens: ['A', 'B', 'C', 'D'].map((text) => ({ text, stress: false })),
  })]).some((e) => /more than 3 words/.test(e)));
  assert.ok(errorsOf([okCard({ text: 'A{B}', tokens: [{ text: 'A{B}', stress: false }] })])
    .some((e) => /ASS control character/.test(e)));
  assert.ok(errorsOf([okCard({ tokens: [], text: '' })]).some((e) => /empty/.test(e)));
  assert.ok(errorsOf([okCard({ end: 0 })]).some((e) => /end must be after start/.test(e)));
  assert.ok(errorsOf([okCard({ start: -0.5 })]).some((e) => /starts before 0/.test(e)));
  assert.ok(errorsOf([okCard({ end: 6 })]).some((e) => /ends after duration/.test(e)));
  assert.ok(errorsOf([okCard(), okCard({ start: 0.5, end: 1.5 })]).some((e) => /overlaps previous card/.test(e)));
});

test('ASS builder emits styled dialogue cards with stress colour, pop tags and safe positions', () => {
  const s = createShort(getTemplate('obby-troll'));
  const ass = buildAss(s.captions, { title: 'obby-troll' });
  assert.match(ass, /^\[Script Info\]/);
  assert.match(ass, /PlayResX: 1080\nPlayResY: 1920/);
  assert.match(ass, /Style: Card,Impact,100/);

  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.equal(dialogues.length, s.captions.length);
  const firstCard = s.captions[0];
  assert.ok(dialogues[0].includes(`Dialogue: 0,${assTime(firstCard.start)},${assTime(firstCard.end)},Card,hook,`));
  assert.ok(dialogues[0].includes(`\\an5\\pos(540,${firstCard.y})`));
  assert.ok(dialogues[0].includes('\\fscx82\\fscy82'));
  assert.match(ass, /\\c&H001FD2FF&/);

  const easiest = dialogues.find((l) => l.includes('EASIEST'));
  assert.ok(easiest.includes('{\\c&H001FD2FF&}EASIEST{\\c&H00FFFFFF&}'), 'stressed word is yellow, then white resumes');
  const fall = dialogues.find((l) => l.includes(',Card,fall,'));
  assert.ok(fall.includes('L + {\\c&H001FD2FF&}RATIO!{\\c&H00FFFFFF&}'));
  const end = dialogues.find((l) => l.includes(',Card,end,'));
  assert.ok(end.includes('\\fscx58\\fscy58'), 'end word uses the big pop');
  assert.ok(end.includes('{\\c&H001FD2FF&}GG!'), 'end card base colour is yellow');
  const cta = dialogues.find((l) => l.includes(',Card,cta,'));
  assert.ok(cta.includes('{\\c&H00FFFFFF&}2{\\c&H001FD2FF&}'), 'CTA stress is white on yellow');

  assert.equal(assTime(0), '0:00:00.00');
  assert.equal(assTime(1.234), '0:00:01.23');
  assert.equal(assTime(3661.236), '1:01:01.24');
  assert.ok(buildAss([], { title: 'a\nb' }).includes('Title: a b'));
  assert.equal(buildAss([], { title: 'x' }).split('\n').filter((l) => l.startsWith('Dialogue:')).length, 0);
});

// ── audio graph ────────────────────────────────────────────────────────────

test('audio graph without voice keeps the beat-only gain and final loudness chain', () => {
  const g = buildAudioGraph({
    duration: 9.4, beatEnd: 4.8, resumeAt: 6.2, boomAt: 5.9, riserStart: 3.7, riserEnd: 4.9,
  });
  assert.equal(g.inputs.length, 5);
  for (const input of g.inputs) {
    assert.ok(input.filter.startsWith("aevalsrc='"));
    assert.ok(input.filter.includes('|'), 'two channel expressions -> stereo');
    assert.ok(input.filter.includes(`s=${AUDIO_SAMPLE_RATE}:d=9.400`));
  }
  assert.equal(g.hasVoice, false);
  assert.equal(g.voiceInputs.length, 0);
  assert.equal(g.musicGain, MUSIC_GAIN_ONLY);
  assert.equal(MUSIC_GAIN_ONLY, 0.55);
  assert.equal(TARGET_LUFS, -15);
  assert.equal(AUDIO_SAMPLE_RATE, 44100);
  assert.match(g.filter, /\[1:a\]volume=1\.0\[kick\];/);
  assert.match(g.filter, /amix=inputs=5:normalize=0:duration=longest,volume=0\.55\[music\]/);
  assert.match(g.filter, /\[music\]amix=inputs=1:normalize=0:duration=longest,loudnorm=I=-15:TP=-1\.5:LRA=7,aresample=44100,alimiter=limit=0\.891:level=disabled,afade=t=out:st=8\.950:d=0\.45\[a\]$/);
  assert.ok(!g.filter.includes('[v0]'));
});

test('audio graph adds event SFX layers on visible beats', () => {
  const g = buildAudioGraph({
    duration: 12, beatEnd: 5, resumeAt: 6, boomAt: 5.5, riserStart: 4, riserEnd: 5.2,
    events: { landAt: 4.73, vanishAt: 5.08, sizzleAt: 6.736 },
  });
  assert.equal(g.inputs.length, 8);
  assert.ok(g.inputs[5].filter.includes('between(t,4.730,5.180)'));
  assert.ok(g.inputs[6].filter.includes('between(t,5.080,5.880)'));
  assert.ok(g.inputs[7].filter.includes('between(t,6.736,7.936)'));
  assert.match(g.filter, /\[6:a\]volume=1\.0\[land\]/);
  assert.match(g.filter, /\[7:a\]volume=1\.0\[vanish\]/);
  assert.match(g.filter, /\[8:a\]volume=1\.0\[sizzle\]/);
  assert.match(g.filter, /amix=inputs=8:normalize=0:duration=longest,volume=0\.55\[music\]/);
  assert.match(g.filter, /\[music\]amix=inputs=1:normalize=0:duration=longest,/);
});

test('audio graph mixes delayed voice clips over ducked music', () => {
  const base = { duration: 11, beatEnd: 5, resumeAt: 6, boomAt: 5.5, riserStart: 4, riserEnd: 5.2 };
  const voice = [
    { audioPath: '/tmp/a.mp3', start: 0.05 },
    { audioPath: '/tmp/b.mp3', start: 1.2, gain: 0.9 },
  ];
  const g = buildAudioGraph({ ...base, voice });
  assert.equal(g.hasVoice, true);
  assert.equal(g.musicGain, MUSIC_GAIN_VOICE);
  assert.equal(MUSIC_GAIN_VOICE, 0.22);
  assert.equal(DEFAULT_VOICE_GAIN, 1.25);
  assert.deepEqual(g.voiceInputs, [
    { audioPath: '/tmp/a.mp3', start: 0.05, gain: 1.25 },
    { audioPath: '/tmp/b.mp3', start: 1.2, gain: 0.9 },
  ]);
  assert.match(g.filter, /\[6:a\]aresample=44100,pan=stereo\|c0=c0\|c1=c0,volume=1\.25,adelay=50:all=1\[v0\]/);
  assert.match(g.filter, /\[7:a\]aresample=44100,pan=stereo\|c0=c0\|c1=c0,volume=0\.9,adelay=1200:all=1\[v1\]/);
  assert.match(g.filter, /volume=0\.22\[music\]/);
  assert.match(g.filter, /\[music\]\[v0\]\[v1\]amix=inputs=3:normalize=0:duration=longest,loudnorm=I=-15:TP=-1\.5:LRA=7/);
  assert.match(g.filter, /alimiter=limit=0\.891:level=disabled,afade=t=out:st=10\.550:d=0\.45\[a\]$/);

  // With SFX layers present, voice inputs are numbered after them.
  const withEvents = buildAudioGraph({
    ...base, voice, events: { landAt: 4.73, vanishAt: 5.08, sizzleAt: 6.736 },
  });
  assert.match(withEvents.filter, /\[9:a\]aresample=44100,pan=stereo\|c0=c0\|c1=c0,volume=1\.25,adelay=50:all=1\[v0\]/);
  assert.match(withEvents.filter, /\[10:a\]aresample=44100,pan=stereo\|c0=c0\|c1=c0,volume=0\.9,adelay=1200:all=1\[v1\]/);
  assert.match(withEvents.filter, /amix=inputs=8:normalize=0:duration=longest,volume=0\.22\[music\]/);
  assert.match(withEvents.filter, /\[music\]\[v0\]\[v1\]amix=inputs=3:/);

  assert.throws(() => buildAudioGraph({ ...base, voice: [{ start: 0 }] }), /requires audioPath/);
  assert.throws(() => buildAudioGraph({ ...base, voice: [{ audioPath: '/tmp/x.mp3', start: -1 }] }), /invalid start/);
  assert.throws(() => buildAudioGraph({ ...base, voice: [{ audioPath: '/tmp/x.mp3' }] }), /invalid start/);
});

// ── voice cache (offline, injected synthesis) ─────────────────────────────

test('voice cache keys are stable and sensitive to every prosody field', () => {
  const base = { voice: 'en-US-GuyNeural', rate: 1.45, pitch: '+3Hz', text: 'Trust me.' };
  const key = voiceCacheKey(base);
  assert.match(key, /^[0-9a-f]{24}$/);
  assert.equal(voiceCacheKey({ ...base }), key);
  assert.notEqual(voiceCacheKey({ ...base, text: 'Trust me!' }), key);
  assert.notEqual(voiceCacheKey({ ...base, voice: 'en-US-AndrewNeural' }), key);
  assert.notEqual(voiceCacheKey({ ...base, rate: 1.5 }), key);
  assert.notEqual(voiceCacheKey({ ...base, pitch: '+0Hz' }), key);
  assert.equal(DEFAULT_VOICE.voice, 'hype');
});

test('loadNarration synthesizes once, caches clips + metadata and clears by config', async () => {
  const tpl = getTemplate('obby-troll');
  const dir = await mkdtemp(join(tmpdir(), 'av-voice-'));
  try {
    let calls = 0;
    const seen = [];
    const synth = async (args) => {
      calls++;
      seen.push(args);
      const echo = silentNarration(tpl).lines.find((l) => l.text === args.text);
      return { audioBuffer: Buffer.from(`fake-mp3:${args.text}`), words: echo.words };
    };

    const first = await loadNarration(tpl, { cacheDir: dir, synthesize: synth });
    assert.equal(first.mode, 'voice');
    assert.equal(first.voice, 'en-US-GuyNeural');
    assert.equal(first.rate, DEFAULT_VOICE.rate);
    assert.equal(first.pitch, DEFAULT_VOICE.pitch);
    assert.deepEqual(first.cache, { hits: 0, misses: 8 });
    assert.equal(calls, 8);
    assert.deepEqual(seen[0], {
      text: 'POV: the easiest obby in Roblox.',
      voice: 'en-US-GuyNeural',
      rate: 1.45,
      pitch: '+3Hz',
    });
    for (const line of first.lines) {
      assert.ok(line.audioPath.endsWith('.mp3'));
      assert.ok((await stat(line.audioPath)).size > 0);
      const metaPath = line.audioPath.replace(/\.mp3$/, '.json');
      const meta = JSON.parse(await readFile(metaPath, 'utf8'));
      assert.equal(meta.text, line.text);
      assert.equal(meta.voice, 'en-US-GuyNeural');
      assert.equal(meta.words.length, line.words.length);
      assert.ok(meta.duration > 0.3);
    }

    // The scene consumes cached lines directly: voice + audio graph wired.
    const short = createShort(tpl, { narration: first });
    assert.equal(short.narration.mode, 'voice');
    assert.equal(short.audio.hasVoice, true);
    assert.equal(short.audio.voiceInputs.length, 8);
    assert.equal(short.audio.musicGain, MUSIC_GAIN_VOICE);

    const second = await loadNarration(tpl, {
      cacheDir: dir,
      synthesize: async () => { throw new Error('should not synthesize on a cache hit'); },
    });
    assert.deepEqual(second.cache, { hits: 8, misses: 0 });
    assert.deepEqual(second.lines.map((l) => l.audioPath), first.lines.map((l) => l.audioPath));

    // Changing prosody invalidates every key and passes options to synthesis.
    const otherSeen = [];
    const other = await loadNarration(tpl, {
      cacheDir: dir, voice: 'story', rate: 1.2, pitch: '+0Hz',
      synthesize: async (args) => {
        otherSeen.push(args);
        const echo = silentNarration(tpl).lines.find((l) => l.text === args.text);
        return { audioBuffer: Buffer.from('other'), words: echo.words };
      },
    });
    assert.equal(other.voice, 'en-US-AndrewNeural');
    assert.equal(other.rate, 1.2);
    assert.equal(other.pitch, '+0Hz');
    assert.deepEqual(other.cache, { hits: 0, misses: 8 });
    assert.equal(otherSeen[0].voice, 'en-US-AndrewNeural');
    assert.equal(otherSeen[0].rate, 1.2);
    assert.equal(otherSeen[0].pitch, '+0Hz');

    // Clearing the template's default config removes only those cached clips.
    await clearVoiceCache(tpl, { cacheDir: dir });
    for (const line of first.lines) {
      await assert.rejects(() => stat(line.audioPath), /ENOENT/);
      await assert.rejects(() => stat(line.audioPath.replace(/\.mp3$/, '.json')), /ENOENT/);
    }
    assert.ok((await stat(other.lines[0].audioPath)).size > 0, 'other prosody cache survives');

    const third = await loadNarration(tpl, { cacheDir: dir, synthesize: synth });
    assert.deepEqual(third.cache, { hits: 0, misses: 8 });
    assert.equal(calls, 16);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('narration falls back to silent timing when disabled or when synthesis fails', async () => {
  const tpl = getTemplate('obby-troll');
  const disabled = await loadNarration(tpl, { enabled: false });
  assert.equal(disabled.mode, 'silent');
  assert.equal(disabled.disabled, true);
  assert.ok(disabled.lines.every((l) => l.audioPath === undefined));

  const dir = await mkdtemp(join(tmpdir(), 'av-voice-offline-'));
  try {
    const fallback = await loadNarration(tpl, {
      cacheDir: dir,
      synthesize: async () => { throw new Error('no network'); },
    });
    assert.equal(fallback.mode, 'silent');
    assert.equal(fallback.fallbackReason, 'no network');
    assert.equal(fallback.lines.length, 8);
    assert.ok(fallback.lines.every((l) => l.audioPath === undefined));
    const short = createShort(tpl, { narration: fallback });
    assert.equal(short.narration.mode, 'silent');
    assert.equal(short.audio.hasVoice, false);

    await assert.rejects(
      () => loadNarration(tpl, {
        cacheDir: dir, fallback: false,
        synthesize: async () => { throw new Error('boom'); },
      }),
      /Edge TTS failed for/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ── determinism ────────────────────────────────────────────────────────────

test('frames are deterministic and match recorded hashes', () => {
  const troll = getTemplate('obby-troll');
  const trollShort = createShort(troll);
  assert.equal(hashFrame(troll, 0.4), '75c8b903c3c6a8a7');
  assert.equal(hashFrame(troll, 4.9), 'b22da8ef2b5ed01d');
  assert.equal(hashFrame(troll, trollShort.timing.blackAt + 1.0), '73faf78e2e94b645');
  assert.equal(hashFrame(troll, 0.4), hashFrame(troll, 0.4), 'repeat render is byte-identical');
  assert.notEqual(hashFrame(troll, 0.4), hashFrame(troll, 4.9), 'different frames differ');
  assert.equal(hashFrame(getTemplate('obby-speedrun'), 0.4), '13d35b4cfe0426b1');
  assert.equal(hashFrame(getTemplate('obby-ten-hours'), 0.4), '06c72e5f331090bd');
});

test('unknown templates are rejected', () => {
  assert.throws(() => getTemplate('does-not-exist'), /unknown short template/);
});

// ── end-to-end renders (need ffmpeg) ──────────────────────────────────────

test('preview render builds visual cache, ASS captions, sidecars and copy-mode audio swap', { skip: !FFMPEG }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-shorts-'));
  try {
    const tpl = getTemplate('obby-troll');
    const narration = await loadNarration(tpl, { enabled: false });
    const out = join(dir, 'obby.mp4');
    const r = await renderShort({ template: tpl, narration, outputPath: out, scale: 8 });
    assert.equal(r.reusedVisual, false);
    assert.equal(r.captions, createShort(tpl, { narration }).captions.length);
    assert.equal(r.narrationMode, 'silent');
    assert.ok(r.duration > 5 && r.duration <= 60);
    assert.equal(safeAssName(out), r.assPath.split('/').pop());
    assert.match(safeAssName(out), /^[A-Za-z0-9_-]+\.[0-9a-f]{8}\.ass$/);
    const ass = await readFile(r.assPath, 'utf8');
    assert.match(ass, /PlayResX: 1080/);
    assert.match(ass, /Dialogue: 0,/);

    const p = await probeVideo(out);
    const video = p.streams.find((s) => s.codec_type === 'video');
    const audio = p.streams.find((s) => s.codec_type === 'audio');
    assert.ok(video && audio, 'video and audio streams present');
    assert.equal(video.codec_name, 'h264');
    assert.equal(audio.codec_name, 'aac');
    assert.equal(video.width, 136);
    assert.equal(video.height, 240);
    assert.ok(Math.abs(Number(p.format.duration) - r.duration) < 0.3);

    const side = JSON.parse(await readFile(`${out}.json`, 'utf8'));
    assert.equal(side.templateId, 'obby-troll');
    assert.equal(side.narrationMode, 'silent');
    assert.equal(side.voice, null);
    assert.equal(side.captions.length, r.captions);
    assert.equal(side.ass, r.assPath);
    assert.equal(side.audio.hasVoice, false);
    assert.equal(side.audio.musicGain, MUSIC_GAIN_ONLY);
    assert.equal(side.audio.beatInputs, 8);
    assert.equal(side.audio.voiceInputs, 0);
    assert.equal(side.audio.targetLufs, TARGET_LUFS);

    const vs = JSON.parse(await readFile(`${r.visualPath}.json`, 'utf8'));
    assert.equal(vs.templateId, 'obby-troll');
    assert.equal(vs.scale, 8);
    assert.equal(vs.frames, r.frames);
    assert.ok(Math.abs(vs.duration - r.duration) < 1e-9);
    assert.equal(vs.narrationMode, 'silent');

    // Re-render reuses the cached visual.
    const again = await renderShort({ template: tpl, narration, outputPath: out, scale: 8 });
    assert.equal(again.reusedVisual, true);

    // Audio-only swap: copy the video stream, no captions.
    const noCap = join(dir, 'obby-nocap.mp4');
    const rNo = await assemble({
      template: tpl, narration, visualPath: r.visualPath, outputPath: noCap, scale: 8, captions: false,
    });
    assert.equal(rNo.captions, 0);
    assert.equal(rNo.assPath, null);
    const pNo = await probeVideo(noCap);
    const vNo = pNo.streams.find((s) => s.codec_type === 'video');
    const aNo = pNo.streams.find((s) => s.codec_type === 'audio');
    assert.ok(vNo && aNo);
    assert.equal(vNo.codec_name, 'h264');
    assert.equal(vNo.width, 136);
    assert.equal(aNo.codec_name, 'aac');
    const sideNo = JSON.parse(await readFile(`${noCap}.json`, 'utf8'));
    assert.deepEqual(sideNo.captions, []);
    assert.equal(sideNo.ass, null);

    // Still frame.
    const still = join(dir, 'still.png');
    const st = await renderStill({ template: tpl, narration, t: 0.4, outputPath: still, scale: 8 });
    assert.equal(st.width, 136);
    assert.equal(st.height, 240);
    const png = await readFile(still);
    assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

    // A visual rendered for a shorter narration is rejected instead of silently truncated.
    const slow = structuredClone(narration);
    slow.lines.find((l) => l.role === 'cta').duration += 1.2;
    await assert.rejects(
      () => assemble({ template: tpl, narration: slow, visualPath: r.visualPath, outputPath: join(dir, 'stale.mp4'), scale: 8 }),
      /cached visual is .* but current narration needs/,
    );

    // Same ID, frame count and audio, different avatar. Both paths must reject stale pixels.
    const styled = { ...tpl, avatar: { ...tpl.avatar, shirt: '#fd1188' } };
    const opts = { template: styled, narration, visualPath: r.visualPath, outputPath: out, scale: 8 };
    await assert.rejects(() => assemble(opts), /does not match the scene/);
    const changed = await renderShort(opts);
    assert.equal(changed.frames, r.frames);
    assert.equal(changed.reusedVisual, false);
    assert.equal((await renderShort({ ...opts, captions: false })).reusedVisual, true);
    await truncate(r.visualPath, 64);
    await assert.rejects(() => assemble(opts), /incomplete/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('assemble handles output directories containing spaces, quotes and colons', { skip: !FFMPEG }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "av shorts' : "));
  try {
    const tpl = getTemplate('obby-troll');
    const narration = await loadNarration(tpl, { enabled: false });
    const vis = join(dir, "vis' one: x.visual.mp4");
    await renderVisual({ template: tpl, narration, outputPath: vis, scale: 8 });
    const out = join(dir, "out'put: x.mp4");
    const r = await assemble({ template: tpl, narration, visualPath: vis, outputPath: out, scale: 8 });
    assert.ok(r.captions > 0);
    assert.equal(r.assPath, join(dir, safeAssName(out)));
    assert.ok(r.assPath.endsWith('.ass'));
    const p = await probeVideo(out);
    assert.ok(p.streams.some((s) => s.codec_type === 'video'));
    assert.ok(p.streams.some((s) => s.codec_type === 'audio'));
    assert.ok((await stat(out)).size > 1000);
    const side = JSON.parse(await readFile(`${out}.json`, 'utf8'));
    assert.equal(side.ass, r.assPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('voice narration renders through cached clips and mixes voice over ducked music', { skip: !MP3 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-shorts-voice-'));
  try {
    const tpl = getTemplate('obby-troll');
    const silent = silentNarration(tpl);
    let synthCalls = 0;
    const narration = await loadNarration(tpl, {
      cacheDir: join(dir, 'voice-cache'),
      synthesize: async ({ text }) => {
        synthCalls++;
        const line = silent.lines.find((l) => l.text === text);
        return { audioBuffer: MP3, words: line.words };
      },
    });
    assert.equal(narration.mode, 'voice');
    assert.equal(synthCalls, 8);
    assert.deepEqual(narration.cache, { hits: 0, misses: 8 });

    const out = join(dir, 'voice.mp4');
    const r = await renderShort({ template: tpl, narration, outputPath: out, scale: 8 });
    assert.equal(r.narrationMode, 'voice');
    assert.equal(r.audio.hasVoice, true);
    assert.equal(r.audio.voiceInputs.length, 8);
    const p = await probeVideo(out);
    const video = p.streams.find((s) => s.codec_type === 'video');
    const audio = p.streams.find((s) => s.codec_type === 'audio');
    assert.ok(video && audio);
    assert.equal(audio.codec_name, 'aac');
    assert.ok(Math.abs(Number(p.format.duration) - r.duration) < 0.3);

    const side = JSON.parse(await readFile(`${out}.json`, 'utf8'));
    assert.equal(side.narrationMode, 'voice');
    assert.equal(side.voice, 'en-US-GuyNeural');
    assert.equal(side.audio.hasVoice, true);
    assert.equal(side.audio.musicGain, MUSIC_GAIN_VOICE);
    assert.equal(side.audio.voiceInputs, 8);
    assert.equal(side.audio.beatInputs, 8);
    assert.equal(side.audio.targetLufs, TARGET_LUFS);

    const vol = spawnSync(ffmpegBin(), [
      '-hide_banner', '-nostats', '-i', out, '-af', 'volumedetect', '-f', 'null', '-',
    ], { encoding: 'utf8' });
    const mean = /mean_volume: ([-\d.]+) dB/.exec(vol.stderr ?? '');
    assert.ok(mean && Number(mean[1]) > -40, `expected an audible mix, got mean_volume ${mean?.[1]} dB`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
