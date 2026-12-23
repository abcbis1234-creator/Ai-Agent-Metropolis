// Scene assembly + drawing for one short. `createShort(template, { narration })`
// is the single source of truth: it derives the course, runner path, camera
// timeline, placed narration, caption cards and audio graph from a template.
// `renderShortFrame` draws any frame statelessly, which is why the renderer can
// be chunked across workers.

import { createCamera, normalize, clamp, easeOutCubic, smoothstep, rng } from './math3d.mjs';
import { Frame, rgb, shade, mix } from './raster.mjs';
import { box } from './geometry.mjs';
import { avatarFaces } from './rig.mjs';
import { buildCourse, buildBackdrop, DEFAULT_PALETTE } from './world.mjs';
import { buildRunnerPath, samplePath } from './runner.mjs';
import { CARD_STYLES, SAFE_ZONE, buildCaptionCards, validateCards } from './captions.mjs';
import { silentNarration, placeNarration, validateNarration } from './script.mjs';
import { buildAudioGraph } from './audio.mjs';

// Slower than earth-gravity arcade snappiness: gives the troll fall enough
// screen time for the punchline caption and reads as a dramatic drop.
export const GRAVITY = 10;
const LIGHT = normalize({ x: -0.2, y: 0.75, z: -0.6 });

const flatQuad = (x, y, z, w, d, color, fog = 0.5) => ({
  points: [
    { x: x - w / 2, y, z: z - d / 2 },
    { x: x + w / 2, y, z: z - d / 2 },
    { x: x + w / 2, y, z: z + d / 2 },
    { x: x - w / 2, y, z: z + d / 2 },
  ],
  normal: { x: 0, y: 1, z: 0 },
  color,
  fog,
});

function shakeAt(t, amp) {
  return {
    x: Math.sin(t * 37.1) * amp + Math.sin(t * 61.7 + 1.3) * amp * 0.5,
    y: Math.sin(t * 43.3 + 0.7) * amp + Math.sin(t * 71.1) * amp * 0.5,
  };
}

/** Build stud grid + pad data once (deterministic from the course). */
function buildDetails(course, palette, seed) {
  const spacing = 1.05;
  const studSize = 0.34;
  const studH = 0.11;
  const studs = [];
  for (const p of course.platforms) {
    const cols = Math.max(2, Math.floor((p.w - 0.6) / spacing));
    const rows = Math.max(2, Math.floor((p.d - 0.6) / spacing));
    const x0 = p.x - ((cols - 1) * spacing) / 2;
    const z0 = p.z - ((rows - 1) * spacing) / 2;
    for (let iz = 0; iz < rows; iz++) {
      for (let ix = 0; ix < cols; ix++) {
        const x = x0 + ix * spacing;
        const z = z0 + iz * spacing;
        // Keep the spawn pad clear of studs.
        if (p.start && Math.abs(x - p.x) < 1.75 && Math.abs(z - p.z) < 1.75) continue;
        studs.push({ platformId: p.id, x, y: p.y + studH / 2, z, size: studSize, h: studH });
      }
    }
  }
  const rand = rng((seed ^ 0xc0ffee) >>> 0);
  const confettiColors = [
    ...palette.platforms, palette.coin, '#FFFFFF',
  ];
  const confetti = [];
  for (let i = 0; i < 30; i++) {
    confetti.push({
      x: rand(),
      y: rand(),
      speed: 0.035 + rand() * 0.07,
      size: 0.008 + rand() * 0.012,
      sway: 0.5 + rand() * 1.4,
      spin: (rand() * 2 - 1) * 3.2,
      phase: rand() * Math.PI * 2,
      color: rgb(confettiColors[i % confettiColors.length]),
      alpha: 0.55 + rand() * 0.3,
    });
  }
  return { studs, confetti };
}

export function createShort(template, { narration } = {}) {
  const fps = template.fps ?? 30;
  const width = template.width ?? 1080;
  const height = template.height ?? 1920;
  const palette = { ...DEFAULT_PALETTE, ...(template.palette ?? {}) };
  const avatarColors = {
    ...DEFAULT_PALETTE.avatar,
    ...(template.palette?.avatar ?? {}),
    ...(template.avatar ?? {}),
  };

  const course = buildCourse({
    seed: template.seed ?? 1,
    platformCount: template.platformCount ?? 6,
    palette,
    trollIndex: template.trollIndex ?? 4,
  });
  const backdrop = buildBackdrop({ seed: template.seed ?? 1 });
  const path = buildRunnerPath(course, {
    speed: template.speed ?? 6.2,
    stopAtId: course.trollId,
  });
  const details = buildDetails(course, palette, template.seed ?? 1);

  // ── Scene beats ──
  const troll = course.platforms.find((p) => p.id === course.trollId) ?? course.platforms.at(-1);
  const trollLand = path.tEnd;
  const closeupStart = Math.max(1.2, trollLand - 0.42);
  const establishEnd = Math.min(0.95, closeupStart - 0.35);
  const hoverTime = template.hoverTime ?? 0.35;
  const vanishAt = trollLand + hoverTime;
  const fallAt = vanishAt + 0.22;
  const fallTime = Math.sqrt((2 * (troll.y - course.lavaY)) / GRAVITY);
  const splashAt = fallAt + fallTime;
  const blackAt = splashAt + 0.1;

  // ── Narration + captions ──
  const narrationIn = narration ?? silentNarration(template);
  const placeTiming = { closeupStart, fallAt, splashAt, blackAt };
  const placement = placeNarration(narrationIn.lines ?? [], placeTiming, fps);
  const duration = placement.duration;
  const narrationErrors = validateNarration(placement.placed, { ...placeTiming, duration });
  if (narrationErrors.length) throw new Error(`invalid narration: ${narrationErrors.join('; ')}`);

  const cards = buildCaptionCards(placement.placed, { duration });
  const cardErrors = validateCards(cards, { width, height, duration });
  if (cardErrors.length) throw new Error(`invalid caption cards: ${cardErrors.join('; ')}`);

  // ── Audio ──
  const audio = buildAudioGraph({
    duration,
    beatEnd: vanishAt - 0.02,
    resumeAt: blackAt + 0.15,
    boomAt: splashAt - 0.02,
    riserStart: Math.max(0, closeupStart - 0.35),
    riserEnd: vanishAt + 0.05,
    events: { landAt: trollLand, vanishAt, sizzleAt: splashAt },
    voice: placement.placed
      .filter((l) => l.audioPath)
      .map((l) => ({ audioPath: l.audioPath, start: l.start })),
  });

  const runnerAt = (t) => {
    if (t <= path.tEnd) return samplePath(path, t);
    const base = samplePath(path, path.tEnd);
    if (t < fallAt) return { ...base, mode: 'idle', phase: 0, t, done: true };
    const dt = t - fallAt;
    return {
      x: base.x + 0.7 * dt,
      y: base.y - 0.5 * GRAVITY * dt * dt,
      z: base.z + 0.25 * dt,
      yaw: base.yaw + dt * 6.2,
      mode: 'fall',
      phase: 0,
      t,
      platformId: base.platformId,
      done: true,
    };
  };

  const cameraAt = (t) => {
    if (t < establishEnd) {
      const r = runnerAt(t);
      const push = easeOutCubic(t / Math.max(0.001, establishEnd));
      return {
        position: { x: r.x + 4.0, y: r.y + 4.2 + push * 0.3, z: r.z + 13.5 - 2.0 * push },
        target: { x: r.x, y: r.y + 1.8, z: r.z - 6.0 },
        fov: 58,
      };
    }
    if (t < closeupStart) {
      const r = runnerAt(t);
      return {
        position: { x: r.x + 2.6, y: r.y + 4.4, z: r.z + 10.5 },
        target: { x: r.x, y: r.y + 1.8, z: r.z - 2.5 },
        fov: 58,
      };
    }
    if (t < fallAt) {
      const u = clamp((t - closeupStart) / Math.max(0.01, fallAt - closeupStart), 0, 1);
      const push = smoothstep(u);
      const amp = t >= vanishAt ? 0.045 + 0.16 * (t - vanishAt) : 0.012;
      const s = shakeAt(t, amp);
      return {
        position: {
          x: troll.x + 1.3 - 0.2 * push + s.x,
          y: troll.y + 3.3 + 0.1 * push + s.y,
          z: troll.z - 8.0 + 0.6 * push,
        },
        target: { x: troll.x, y: troll.y + 4.1, z: troll.z },
        fov: 44,
      };
    }
    // Fall follow shot: camera sinks part-way with the avatar so the lava
    // rushes up behind them.
    const r = runnerAt(t);
    const prog = clamp((t - fallAt) / Math.max(0.01, fallTime), 0, 1);
    const s = shakeAt(t, 0.03 + 0.2 * prog);
    const drop = troll.y - course.lavaY;
    return {
      position: {
        x: troll.x + 4.2 + s.x,
        y: troll.y + 5.4 - 0.42 * drop * prog + s.y,
        z: troll.z + 5.4 + 0.9 * prog,
      },
      target: { x: r.x, y: r.y + 1.4, z: r.z },
      fov: 62,
    };
  };

  const sceneAt = (t) => {
    if (t >= blackAt) {
      return {
        endCard: true,
        flash: false,
        time: t,
        since: t - blackAt,
        endTop: rgb(palette.endTop),
        endBottom: rgb(palette.endBottom),
        endShade: rgb(palette.endShade),
        halo: rgb(palette.endGlow),
        confetti: details.confetti,
        palette,
      };
    }
    if (t >= splashAt) {
      return { endCard: false, flash: true, time: t, palette };
    }

    const faces = [];

    for (const c of backdrop.clouds) {
      faces.push(...box({
        center: { x: c.x + t * c.drift, y: c.y, z: c.z },
        size: { x: c.w, y: c.h, z: c.d },
        color: rgb(palette.cloud),
        fog: 0.35,
        unlit: true,
      }));
    }
    for (const i of backdrop.islands) {
      faces.push(...box({
        center: { x: i.x, y: i.y - i.h / 2, z: i.z },
        size: { x: i.w, y: i.h, z: i.d },
        color: rgb(palette.islandSide),
      }));
      faces.push(...box({
        center: { x: i.x, y: i.y + 0.15, z: i.z },
        size: { x: i.w * 1.02, y: 0.5, z: i.d * 1.02 },
        color: rgb(palette.islandTop),
      }));
    }
    for (const tile of backdrop.lavaTiles) {
      const k = 0.5 + 0.5 * Math.sin(t * 2.2 + tile.phase);
      faces.push(flatQuad(
        tile.x, course.lavaY - 0.5, tile.z, tile.size, tile.size,
        mix(rgb(palette.lava), rgb(palette.lavaDeep), k * 0.28),
        1,
      ));
    }

    const studColor = rgb(palette.stud ?? '#FFFFFF');
    const alive = new Map();
    for (const p of course.platforms) {
      let s = 1;
      if (p.id === course.trollId && t >= vanishAt) {
        s = 1 - (t - vanishAt) / 0.1;
        if (s <= 0) { alive.set(p.id, false); continue; }
      }
      alive.set(p.id, true);
      const base = rgb(p.color);
      faces.push(...box({
        center: { x: p.x, y: p.y - (p.h * s) / 2, z: p.z },
        size: { x: p.w * s, y: p.h * s, z: p.d * s },
        color: base,
      }));
    }
    // Roblox studs: tiny lighter boxes on top of every platform.
    for (const st of details.studs) {
      if (!alive.get(st.platformId)) continue;
      const p = course.platforms[st.platformId];
      const c = mix(rgb(p.color), studColor, 0.22);
      faces.push(...box({
        center: { x: st.x, y: st.y, z: st.z },
        size: { x: st.size, y: st.h, z: st.size },
        color: c,
        fog: 0.7,
      }));
    }
    // Spawn pad on the start platform + checkpoint pads on checkpoint platforms.
    const start = course.platforms[0];
    faces.push(flatQuad(start.x, start.y + 0.015, start.z, 3.0, 3.0, rgb(palette.spawnPad), 0.3));
    faces.push(flatQuad(start.x, start.y + 0.022, start.z, 1.9, 1.9, rgb(palette.spawnRing), 0.3));
    faces.push(flatQuad(start.x, start.y + 0.03, start.z, 0.75, 0.75, rgb(palette.platforms[0]), 0.3));
    for (const p of course.platforms) {
      if (!p.checkpoint || p.id === 0 || !alive.get(p.id)) continue;
      faces.push(flatQuad(p.x, p.y + 0.018, p.z, 1.9, 1.9, rgb(palette.checkpoint), 0.35));
      faces.push(flatQuad(p.x, p.y + 0.026, p.z, 1.15, 1.15, [250, 250, 255], 0.35));
    }

    const f = course.flag;
    faces.push(...box({
      center: { x: f.x, y: f.y + f.height / 2, z: f.z },
      size: { x: 0.16, y: f.height, z: 0.16 },
      color: rgb(palette.flagPole),
    }));
    faces.push(...box({
      center: { x: f.x + 0.75, y: f.y + f.height - 0.5, z: f.z },
      size: { x: 1.4, y: 0.9, z: 0.1 },
      color: rgb(palette.flag),
    }));
    for (const c of course.coins) {
      faces.push(...box({
        center: { x: c.x, y: c.y + 0.12 * Math.sin(t * 3 + c.phase), z: c.z },
        size: { x: 0.55, y: 0.55, z: 0.12 },
        rot: { y: t * 4 + c.phase },
        color: rgb(palette.coin),
        fog: 0.6,
      }));
    }

    const r = runnerAt(t);
    faces.push(...avatarFaces({
      position: { x: r.x, y: r.y, z: r.z },
      yaw: r.yaw,
      mode: r.mode,
      phase: r.phase,
      t,
      colors: avatarColors,
    }));

    return {
      endCard: false,
      flash: false,
      time: t,
      palette,
      skyTop: rgb(palette.skyTop),
      skyBottom: rgb(palette.skyBottom),
      fog: rgb(palette.fog),
      sun: { fx: 0.78, fy: 0.15, fr: 0.045, color: rgb(palette.sun) },
      camera: { ...cameraAt(t), width, height },
      faces,
    };
  };

  return {
    id: template.id,
    title: template.title,
    fps,
    width,
    height,
    duration,
    frames: Math.round(duration * fps),
    course,
    path,
    timing: {
      establishEnd, closeupStart, trollLand, vanishAt, fallAt, splashAt, blackAt,
      fallTime, duration,
    },
    narration: {
      mode: narrationIn.mode ?? 'silent',
      voice: narrationIn.voice ?? null,
      lines: placement.placed,
    },
    captions: cards,
    captionCards: cards,
    captionsCount: cards.length,
    audio,
    avatarColors,
    palette,
    runnerAt,
    sceneAt,
  };
}

/** Single-polygon rounded pill so translucent fills blend evenly. */
function fillPill(frame, cx, cy, w, h, color, alpha, steps = 12) {
  const r = h / 2;
  const left = cx - w / 2 + r;
  const right = cx + w / 2 - r;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / steps;
    pts.push({ x: right + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / steps;
    pts.push({ x: left + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  frame.polygon(pts, color, alpha);
}

function drawEndCard(frame, scene) {
  frame.gradient(scene.endTop, scene.endBottom);
  const W = frame.width, H = frame.height;

  // Faint Roblox stud texture across the backdrop.
  const studR = W * 0.028;
  const gap = W / 6.5;
  let row = 0;
  for (let y = gap * 0.45; y < H + gap; y += gap, row++) {
    const offset = row % 2 ? gap / 2 : 0;
    for (let x = gap * 0.45 + offset; x < W + gap; x += gap) {
      frame.circle(x, y, studR, scene.halo, 16, 0.028);
    }
  }

  // Soft halo behind the big end-card word: stacked translucent circles fake
  // a radial glow without visible banding. Pulses gently with the drop hit.
  const pulse = 1 + 0.03 * Math.sin(scene.since * 3.2);
  const steps = 24;
  for (let i = 0; i < steps; i++) {
    const k = i / (steps - 1);
    frame.circle(W * 0.5, H * 0.315, H * (0.095 + 0.15 * (1 - k)) * pulse, scene.halo, 40, 0.011);
  }

  // Darker base so the CTA reads above the Shorts UI chrome.
  frame.rect(0, H * 0.62, W, H * 0.38, scene.endShade, 0.45);

  // CTA button: halo rim + dark translucent pill behind the final caption.
  // Width is the caption width budget (68%), which keeps the pill clear of
  // the right action rail as well as the CTA text at its pop peak.
  const ctaY = CARD_STYLES.cta.y * H;
  const ctaW = W * SAFE_ZONE.maxWidth;
  const ctaH = H * 0.08;
  fillPill(frame, W * 0.5, ctaY, ctaW, ctaH, scene.halo, 0.5);
  fillPill(frame, W * 0.5, ctaY, ctaW - 8, ctaH - 8, scene.endShade, 0.72);

  // Drifting confetti blocks (deterministic, time-parameterised).
  for (const c of scene.confetti) {
    const x = ((c.x + Math.sin(scene.time * c.sway + c.phase) * 0.025) % 1 + 1) % 1;
    const y = (c.y + scene.time * c.speed) % 1;
    const px = x * W, py = y * H;
    const s = c.size * W * 1.8;
    const ang = c.phase + scene.time * c.spin;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const pts = [[-s, -s * 0.55], [s, -s * 0.55], [s, s * 0.55], [-s, s * 0.55]]
      .map(([dx, dy]) => ({ x: px + dx * cos - dy * sin, y: py + dx * sin + dy * cos }));
    frame.polygon(pts, c.color, c.alpha);
  }
  // Subtle side rails to frame the central stack.
  frame.rect(0, 0, W * 0.03, H, rgb('#000000'), 0.25);
  frame.rect(W * 0.97, 0, W * 0.03, H, rgb('#000000'), 0.25);
}

/**
 * Draw one scene into an RGBA Frame. Stateless: same frame + scene -> same
 * bytes.
 */
export function drawScene(frame, scene) {
  if (scene.endCard) {
    drawEndCard(frame, scene);
    return;
  }
  if (scene.flash) {
    frame.clear([255, 248, 236]);
    return;
  }

  frame.gradient(scene.skyTop, scene.skyBottom);

  if (scene.sun) {
    const sx = frame.width * scene.sun.fx;
    const sy = frame.height * scene.sun.fy;
    const sr = frame.height * scene.sun.fr;
    frame.circle(sx, sy, sr * 1.9, scene.sun.color, 28, 0.18);
    frame.circle(sx, sy, sr, scene.sun.color, 28, 1);
  }

  const cam = createCamera({
    position: scene.camera.position,
    target: scene.camera.target,
    fov: scene.camera.fov,
    width: frame.width,
    height: frame.height,
  });
  const draw = [];
  for (const f of scene.faces) {
    const [a, b, c, d] = f.points;
    const cx = (a.x + b.x + c.x + d.x) / 4;
    const cy = (a.y + b.y + c.y + d.y) / 4;
    const cz = (a.z + b.z + c.z + d.z) / 4;
    const vx = cam.position.x - cx;
    const vy = cam.position.y - cy;
    const vz = cam.position.z - cz;
    if (f.normal.x * vx + f.normal.y * vy + f.normal.z * vz <= 0) continue;

    const pts = [];
    let depth = 0;
    let visible = true;
    for (const p of f.points) {
      const pr = cam.project(p);
      if (!pr) { visible = false; break; }
      pts.push(pr);
      depth += pr.z;
    }
    if (!visible) continue;
    draw.push({ pts, depth: depth / 4, normal: f.normal, color: f.color, fog: f.fog ?? 1, unlit: f.unlit });
  }
  draw.sort((p, q) => q.depth - p.depth);

  for (const item of draw) {
    const ndl = item.normal.x * LIGHT.x + item.normal.y * LIGHT.y + item.normal.z * LIGHT.z;
    const lit = item.unlit ? 1 : 0.7 + 0.34 * Math.max(0, ndl);
    let col = shade(item.color, lit);
    if (item.fog > 0) {
      const k = clamp((item.depth - 26) / 90, 0, 0.55) * item.fog;
      if (k > 0.01) col = mix(col, scene.fog, k);
    }
    frame.polygon(item.pts, col);
  }
}

export function renderShortFrame(frame, short, t) {
  drawScene(frame, short.sceneAt(t));
  return frame;
}

export { Frame };
