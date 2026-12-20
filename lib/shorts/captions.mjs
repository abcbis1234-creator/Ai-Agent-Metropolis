// Caption cards -> ASS subtitle file, burned by ffmpeg's libass `ass` filter.
//
// Why ASS instead of drawtext:
// - one styled layer with pop-in scale animation, outline + hard shadow;
// - per-word colour (stressed words in yellow) inside a card;
// - the captions file is plain text, so it is easy to validate, diff, test,
//   and cache independently of the 3D render.
//
// Cards follow the measured Roblox-shorts baseline (docs/SHORTS_STUDIO.md):
// 2-3 words per card, UPPERCASE Impact, white with black outline, stressed
// word in yellow, held in the vertical safe zone clear of the Shorts UI
// (top 8%, bottom 25%, right 16% action buttons).

import { rgb } from './raster.mjs';

// Sizes / y positions are authored at 1080x1920 design space. ASS uses a
// fixed PlayRes of 1080x1920 and libass scales to the output frame, so the
// same captions file works at any render scale.
// y is the centre of the text (ASS \an5); size is the font size in px.
// Sizes leave room for the pop peak (×1.08 / ×1.12) and the outline+shadow
// halo inside the 68% width budget, so the right action rail stays clear.
export const CARD_STYLES = {
  hook:     { y: 0.180, size: 88,  color: '#FFFFFF', stressColor: '#FFD21F', border: 9,  shadow: 4, maxWords: 3, pop: 'pop' },
  run:      { y: 0.695, size: 94,  color: '#FFFFFF', stressColor: '#FFD21F', border: 8,  shadow: 4, maxWords: 3, pop: 'pop' },
  wait:     { y: 0.695, size: 88,  color: '#FFFFFF', stressColor: '#FFD21F', border: 9,  shadow: 4, maxWords: 3, pop: 'pop' },
  reaction: { y: 0.270, size: 118, color: '#FFFFFF', stressColor: '#FFD21F', border: 12, shadow: 5, maxWords: 3, pop: 'pop' },
  fall:     { y: 0.700, size: 112, color: '#FFFFFF', stressColor: '#FFD21F', border: 10, shadow: 5, maxWords: 3, pop: 'pop' },
  end:      { y: 0.315, size: 260, color: '#FFD21F', stressColor: '#FFFFFF', border: 20, shadow: 10, maxWords: 2, pop: 'big' },
  endSub:   { y: 0.480, size: 94,  color: '#FFFFFF', stressColor: '#FFD21F', border: 9,  shadow: 4, maxWords: 3, pop: 'pop' },
  cta:      { y: 0.660, size: 68,  color: '#FFD21F', stressColor: '#FFFFFF', border: 8,  shadow: 4, maxWords: 3, pop: 'pop' },
};

// Fractional safe zone for 9:16 Shorts/TikTok overlays:
//  top 8% chrome, bottom 25% title/nav, right 16% action rail, left 4%.
export const SAFE_ZONE = { top: 0.08, bottom: 0.25, right: 0.16, left: 0.04, maxWidth: 0.68 };
export const DESIGN_WIDTH = 1080;
export const DESIGN_HEIGHT = 1920;

const POP_TAGS = {
  pop: '\\fscx82\\fscy82\\t(0,70,\\fscx108\\fscy108)\\t(70,140,\\fscx100\\fscy100)',
  big: '\\fscx58\\fscy58\\t(0,100,\\fscx112\\fscy112)\\t(100,190,\\fscx100\\fscy100)',
  none: '',
};

// Peak scale reached by the pop animation above. Safe-zone checks use the
// peak, not the resting size, so a card never crosses the Shorts UI while it
// pops in (the captions research checks ink at the pop peak).
const POP_SCALE = { pop: 1.08, big: 1.12, none: 1 };
const popScale = (style) => POP_SCALE[style.pop] ?? 1;

const GLUE = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'with', 'at', 'by', 'from',
  'is', 'are', 'was', 'were', 'be', 'it', 'its', 'my', 'your', 'his', 'her',
  'and', 'or', 'but', 'that', 'this', 'as', 'so', 'if', 'not',
]);

export function sanitizeCaption(text) {
  return String(text ?? '')
    .replace(/[{}]/g, '')
    .replace(/\\/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/**
 * Conservative Impact width estimate: 0.5em per glyph, 0.3em per space,
 * narrow punctuation/letters cheaper, M/W wider. Deliberately slightly
 * conservative so cards stay inside the action-rail safe zone.
 */
export function estimateTextWidth(text, fontSize) {
  let em = 0;
  for (const ch of String(text)) {
    if (ch === ' ') em += 0.3;
    else if ('.,:;!\'|'.includes(ch)) em += 0.28;
    else if ('IL1'.includes(ch)) em += 0.36;
    else if ('MW'.includes(ch)) em += 0.72;
    else em += 0.5;
  }
  return em * fontSize;
}

export function maxCardWidth(width = DESIGN_WIDTH) {
  return width * SAFE_ZONE.maxWidth;
}

function isGlue(token) {
  const n = token.text.toLowerCase().replace(/[^a-z']/g, '');
  return GLUE.has(n);
}

function fitsOnCard(tokens, style) {
  if (tokens.length > (style.maxWords ?? 3)) return false;
  // Include the pop peak and the outline/shadow halo: the card is centred, so
  // the right action rail is the binding constraint.
  const ink = estimateTextWidth(tokens.map((t) => t.text).join(' '), style.size) * popScale(style);
  return ink <= maxCardWidth() - 2 * (style.border + style.shadow);
}

/**
 * Split one line into sentence chunks (break after . ! ? …) and partition each
 * chunk into 1-3 word cards via a tiny DP:
 *  - cards must fit the style's max words and the safe-zone width;
 *  - cards never end on a glue word ("OBBY IN" is rejected; "IN ROBLOX." ok);
 *  - single-word cards are penalised unless the chunk is one word;
 *  - balanced sizes are preferred (a 4-word line becomes 2+2, not 3+1).
 */
export function groupTokens(tokens, style) {
  if (!tokens.length) return [];
  const chunks = [];
  let cur = [];
  for (const tok of tokens) {
    cur.push(tok);
    if (/[.!?…]$/.test(tok.text)) { chunks.push(cur); cur = []; }
  }
  if (cur.length) chunks.push(cur);

  const groups = [];
  for (const chunk of chunks) {
    const n = chunk.length;
    // best[i] = { cost, cuts } for partitioning chunk[i..n)
    const best = new Array(n + 1).fill(null);
    best[n] = { cost: 0, cuts: [] };
    for (let i = n - 1; i >= 0; i--) {
      let chosen = null;
      for (let len = 1; len <= Math.min(style.maxWords ?? 3, n - i); len++) {
        const card = chunk.slice(i, i + len);
        if (!fitsOnCard(card, style)) break;
        const rest = best[i + len];
        if (!rest) continue;
        const isLast = i + len === n;
        let cost = 1 + 0.5 * (len - 2.5) ** 2;
        if (!isLast && isGlue(card[len - 1])) cost += 10;
        if (!isLast && len === 1 && n > 1) cost += 6;
        cost += rest.cost;
        if (!chosen || cost <= chosen.cost + 1e-9) chosen = { cost, cuts: [len, ...rest.cuts] };
      }
      // A single token that cannot fit any card (should not happen) still
      // becomes its own card so the validator can report the overflow.
      best[i] = chosen ?? (i === n - 1 ? { cost: 1, cuts: [1] } : null);
    }
    if (!best[0]) { groups.push(chunk); continue; }
    let at = 0;
    for (const len of best[0].cuts) { groups.push(chunk.slice(at, at + len)); at += len; }
  }
  return groups;
}

/**
 * Build timed caption cards from placed narration lines (see script.mjs).
 * Each card: { role, lineId, styleName, text, tokens:[{text, stress}], start,
 * end, y, size, border, shadow, pop } in 1080x1920 design space.
 */
export function buildCaptionCards(placed, { duration = Infinity } = {}) {
  const cards = [];
  const nextStart = (i) => placed[i + 1]?.start ?? Infinity;

  placed.forEach((line, li) => {
    const styleName = line.role;
    const style = CARD_STYLES[styleName] ?? CARD_STYLES.run;
    const tokens = line.tokens ?? [];
    if (!tokens.length) return;

    const groups = groupTokens(tokens, style);
    const holds = ['end', 'endSub', 'cta'].includes(line.role);
    const maxEnd = line.maxEnd ?? Infinity;
    const lineHold = holds
      ? Math.min(nextStart(li) - 0.05, duration - 0.2, maxEnd)
      : Math.min(line.end + 0.22, nextStart(li) - 0.04, maxEnd);

    groups.forEach((g, gi) => {
      const isLast = gi === groups.length - 1;
      const start = g[0].start;
      // Cards inside a line hold until the next card starts (no flicker gaps);
      // the last card holds ~0.22s after speech, capped by the next line, the
      // scene beat (maxEnd) and the video end.
      const rawEnd = isLast ? lineHold : groups[gi + 1][0].start;
      const end = Math.max(start + 0.05, rawEnd - (isLast ? 0 : 0.01));
      cards.push({
        role: line.role,
        lineId: line.id,
        styleName,
        text: g.map((t) => t.text).join(' '),
        tokens: g.map((t) => ({ text: t.text, stress: !!t.stress })),
        start: +start.toFixed(3),
        end: +Math.min(end, duration).toFixed(3),
        y: Math.round(style.y * DESIGN_HEIGHT),
        size: style.size,
        border: style.border,
        shadow: style.shadow,
        pop: style.pop,
      });
    });
  });

  cards.sort((a, b) => a.start - b.start || a.end - b.end);
  return cards;
}

/**
 * Validate cards against Shorts safe zones and timing (design space).
 */
export function validateCards(cards, { width = DESIGN_WIDTH, height = DESIGN_HEIGHT, duration = Infinity } = {}) {
  const errors = [];
  const top = SAFE_ZONE.top * height;
  const bottom = height * (1 - SAFE_ZONE.bottom);
  const left = SAFE_ZONE.left * width;
  const right = width * (1 - SAFE_ZONE.right);
  const maxW = maxCardWidth(width);
  let prevEnd = -1;

  for (const [i, c] of cards.entries()) {
    const label = `card ${i} "${c.text}"`;
    if (!(c.end > c.start)) errors.push(`${label}: end must be after start`);
    if (c.start < -1e-6) errors.push(`${label}: starts before 0`);
    if (c.end > duration + 1e-6) errors.push(`${label}: ends after duration`);
    if (c.start < prevEnd - 1e-6) errors.push(`${label}: overlaps previous card (${prevEnd.toFixed(3)}s)`);
    prevEnd = Math.max(prevEnd, c.end);
    if (!c.tokens?.length) { errors.push(`${label}: empty`); continue; }
    for (const tok of c.tokens) {
      if (/[{}]/.test(tok.text)) errors.push(`${label}: token "${tok.text}" has an ASS control character`);
    }
    if (c.tokens.length > 3) errors.push(`${label}: more than 3 words`);
    const scale = popScale(c);
    const w = estimateTextWidth(c.text, c.size) * scale;
    if (w > maxW + 1e-6) errors.push(`${label}: too wide (${Math.round(w)}px > ${Math.round(maxW)}px)`);
    const halo = c.border + c.shadow;
    const h = c.size * scale;
    const x0 = width / 2 - w / 2 - halo;
    const x1 = width / 2 + w / 2 + halo;
    const y0 = c.y - h / 2 - halo;
    const y1 = c.y + h / 2 + halo;
    if (y0 < top) errors.push(`${label}: above top safe zone (${Math.round(y0)}px < ${Math.round(top)}px)`);
    if (y1 > bottom) errors.push(`${label}: below bottom safe zone (${Math.round(y1)}px > ${Math.round(bottom)}px)`);
    if (x1 > right) errors.push(`${label}: under right action rail (${Math.round(x1)}px > ${Math.round(right)}px)`);
    if (x0 < left) errors.push(`${label}: left of left margin (${Math.round(x0)}px < ${Math.round(left)}px)`);
  }
  return errors;
}

function assColor(hex, alpha = 0) {
  const [r, g, b] = rgb(hex);
  const h = (n) => n.toString(16).padStart(2, '0').toUpperCase();
  return `&H${h(alpha)}${h(b)}${h(g)}${h(r)}&`;
}

export function assTime(sec) {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

function cardText(card, style) {
  const base = assColor(style.color);
  const stress = assColor(style.stressColor);
  const whiteBase = style.color.toUpperCase() === '#FFFFFF';
  let s = whiteBase ? '' : `{\\c${base}}`;
  card.tokens.forEach((tok, i) => {
    if (i) s += ' ';
    if (tok.stress) s += `{\\c${stress}}${tok.text}{\\c${base}}`;
    else s += tok.text;
  });
  return s;
}

/**
 * ASS script for a card track. Uses a fixed 1080x1920 PlayRes so the same
 * captions file works at any render scale (libass scales to the frame).
 */
export function buildAss(cards, { title = 'short', styleName = 'Card' } = {}) {
  const lines = [];
  lines.push('[Script Info]');
  lines.push(`Title: ${String(title).replace(/[\r\n]/g, ' ')}`);
  lines.push('ScriptType: v4.00+');
  lines.push('PlayResX: 1080');
  lines.push('PlayResY: 1920');
  lines.push('WrapStyle: 2');
  lines.push('ScaledBorderAndShadow: yes');
  lines.push('YCbCr Matrix: None');
  lines.push('');
  lines.push('[V4+ Styles]');
  lines.push('Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding');
  lines.push(`Style: ${styleName},Impact,100,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,8,4,5,0,0,0,1`);
  lines.push('');
  lines.push('[Events]');
  lines.push('Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');

  for (const c of cards) {
    const style = CARD_STYLES[c.styleName] ?? CARD_STYLES.run;
    const start = c.start;
    const end = Math.max(c.end, start + 0.05);
    const tags = [
      '\\an5',
      `\\pos(${Math.round(DESIGN_WIDTH / 2)},${Math.round(c.y)})`,
      `\\fs${Number(c.size.toFixed(2))}`,
      `\\bord${Number(c.border.toFixed(2))}`,
      `\\shad${Number(c.shadow.toFixed(2))}`,
      '\\3c&H000000&',
      '\\4c&H000000&',
      POP_TAGS[c.pop] ?? POP_TAGS.pop,
    ].join('');
    lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},${styleName},${c.role},0,0,0,,{${tags}}${cardText(c, style)}`);
  }
  lines.push('');
  return lines.join('\n');
}
