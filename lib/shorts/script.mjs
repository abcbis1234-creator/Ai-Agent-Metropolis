// Narration scripting: turn template script lines + word timings into a
// placed, non-overlapping narration track anchored to scene beats.
//
// Pure and deterministic: no I/O, no network. `voice.mjs` supplies real
// Edge TTS word timings (or cache); `silentNarration` is the offline fallback
// that estimates durations so tests and offline renders still work.
//
// Roles and anchors (scene timing):
//   hook       starts at 0.05s (voice from the first frames)
//   run        back-to-back after the hook (fits before the wait line)
//   wait       ends 0.08s before the camera cuts to the close-up
//   reaction   starts as the close-up lands
//   fall       starts once the avatar drops / after reaction, ends before splash
//   end        giant end-card word after black-out
//   endSub     second end-card line
//   cta        call to action; total duration = cta end + 1.0s tail

export const NARRATION_ROLES = ['hook', 'run', 'wait', 'reaction', 'fall', 'end', 'endSub', 'cta'];
export const REQUIRED_ROLES = ['hook', 'wait', 'reaction', 'fall', 'end', 'endSub', 'cta'];
export const CLIP_PAD = 0.12; // trailing silence kept in each synthesized line
export const END_TAIL = 1.0;  // seconds of end card after the CTA clip

const round3 = (n) => +n.toFixed(3);

/** Normalise a word for comparisons: lowercase, letters+digits only. */
export function normalizeWord(text) {
  return String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Strip characters that break ASS override tags; keep normal punctuation. */
export function sanitizeCaption(text) {
  return String(text ?? '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[{}]/g, '')
    .replace(/\\/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Split a caption line into display tokens, keeping punctuation on the word. */
export function tokenize(text) {
  const clean = sanitizeCaption(text);
  if (!clean) return [];
  return clean
    .split(' ')
    .map((t) => t.replace(/^[("']+|[)"']+$/g, ''))
    .filter(Boolean);
}

/** True if token i is emphasised: `stress` holds words and/or 0-based indices. */
export function isStressed(token, index, stress = []) {
  for (const s of stress) {
    if (typeof s === 'number') {
      if (s === index) return true;
    } else {
      const n = normalizeWord(s);
      if (n && n === normalizeWord(token)) return true;
    }
  }
  return false;
}

/** Normalise a template's script lines. `text` is spoken, `display` is shown. */
export function scriptLines(template) {
  return (template.script ?? []).map((l, i) => ({
    id: l.id ?? `${l.role}-${i}`,
    role: l.role,
    text: l.text,
    display: l.display ?? null,
    stress: l.stress ?? [],
  }));
}

function pauseAfter(token) {
  if (/[.!?]$/.test(token)) return 0.16;
  if (/[:,;]$/.test(token)) return 0.08;
  return 0;
}

/**
 * Offline narration plan: no audio files, estimated word timings that roughly
 * match the default Edge TTS rate/pitch. Shape matches loadNarration() so
 * everything downstream is identical.
 */
export function silentNarration(template) {
  const lines = scriptLines(template).map((l) => {
    const spoken = tokenize(l.text);
    let cursor = 0.09;
    const words = spoken.map((w) => {
      const start = round3(cursor);
      const end = round3(cursor + 0.17);
      cursor = end + 0.04 + pauseAfter(w);
      return { text: w, start, end };
    });
    const lastEnd = words.length ? words[words.length - 1].end : 0.17;
    return { ...l, words, duration: round3(Math.max(0.34, lastEnd + CLIP_PAD)) };
  });
  return { mode: 'silent', voice: null, lines };
}

function lineTokens(line) {
  const displayTokens = tokenize(line.display ?? line.text).map((t) => t.toUpperCase());
  const words = line.words ?? [];
  const n = displayTokens.length;
  const t0 = line.start;
  const out = [];

  if (words.length === n && n > 0) {
    // Word-for-word alignment (the normal case; also handles display swaps
    // with the same word count, e.g. "plus" -> "+").
    for (let i = 0; i < n; i++) {
      out.push({
        text: displayTokens[i],
        start: round3(t0 + words[i].start),
        end: round3(t0 + words[i].end),
        stress: isStressed(displayTokens[i], i, line.stress),
      });
    }
    return out;
  }

  // Fallback: spread the display tokens across the spoken span by proportion.
  const spokenEnd = words.length ? words[words.length - 1].end : line.duration;
  const span = Math.max(0.2, spokenEnd);
  const step = span / Math.max(1, n);
  for (let i = 0; i < n; i++) {
    out.push({
      text: displayTokens[i],
      start: round3(t0 + i * step),
      end: round3(t0 + (i + 1) * step),
      stress: isStressed(displayTokens[i], i, line.stress),
    });
  }
  return out;
}

/** Absolute time at which the last spoken word of a placed line ends. */
export function speechEnd(line) {
  if (line.words?.length) return round3(line.start + line.words[line.words.length - 1].end);
  return round3(line.start + Math.max(0.1, line.duration - CLIP_PAD));
}

/**
 * Place narration lines on the video timeline relative to scene beats.
 * @param {Array} lines - script lines with `words` and `duration` (seconds)
 * @param {{closeupStart:number, fallAt:number, blackAt:number, splashAt:number}} timing
 * @param {number} fps
 */
export function placeNarration(lines, timing, fps = 30) {
  const placed = [];
  const ofRole = (role) => lines.filter((l) => l.role === role);
  const push = (line, start, extra = {}) => {
    const p = {
      ...line,
      start: round3(start),
      end: round3(start + line.duration),
      ...extra,
    };
    p.tokens = lineTokens(p);
    placed.push(p);
    return p;
  };

  let cursor = 0.05;
  const hook = ofRole('hook')[0];
  if (hook) { push(hook, 0.05); cursor = placed.at(-1).end + 0.10; }

  for (const r of ofRole('run')) {
    push(r, cursor);
    cursor = placed.at(-1).end + 0.10;
  }

  const wait = ofRole('wait')[0];
  if (wait) {
    const end = timing.closeupStart - 0.08;
    push(wait, end - wait.duration, { maxEnd: round3(timing.closeupStart - 0.02) });
  }

  const reaction = ofRole('reaction')[0];
  const reactionEnd = reaction ? push(reaction, timing.closeupStart + 0.03).end : timing.closeupStart;

  const fall = ofRole('fall')[0];
  let fallEnd = timing.fallAt;
  if (fall) {
    fallEnd = push(fall, Math.max(timing.fallAt + 0.04, reactionEnd + 0.05), {
      maxEnd: round3(timing.splashAt - 0.04),
    }).end;
  }

  const end = ofRole('end')[0];
  const endEnd = end ? push(end, Math.max(timing.blackAt + 0.1, fallEnd + 0.08)).end : timing.blackAt + 0.1;

  const sub = ofRole('endSub')[0];
  const subEnd = sub ? push(sub, endEnd + 0.26).end : endEnd;

  const cta = ofRole('cta')[0];
  const ctaEnd = cta ? push(cta, subEnd + 0.28).end : subEnd;

  const raw = Math.max(ctaEnd + END_TAIL, timing.blackAt + 3.2);
  const duration = Math.ceil(raw * fps) / fps;
  return { placed, duration, ctaEnd };
}

/**
 * Returns a list of human-readable problems; empty = narration track is sound.
 * Checks role completeness, alignment, non-overlap and beat fit (hook early,
 * wait clears the close-up, fall speech ends before the lava splash, Shorts
 * 60s cap).
 */
export function validateNarration(placed, timing) {
  const errors = [];
  if (!placed.length) return ['narration track is empty'];
  const roles = new Set(placed.map((l) => l.role));
  for (const r of REQUIRED_ROLES) {
    if (!roles.has(r)) errors.push(`missing required narration role '${r}'`);
  }
  for (const l of placed) {
    if (!NARRATION_ROLES.includes(l.role)) errors.push(`unknown narration role '${l.role}'`);
    if (!l.tokens?.length) errors.push(`narration '${l.id}' has no caption tokens`);
    if (l.display) {
      const spoken = tokenize(l.text).length;
      const shown = tokenize(l.display).length;
      if (spoken !== shown) {
        errors.push(`narration '${l.id}' display has ${shown} tokens but speech has ${spoken}`);
      }
    }
  }
  const sorted = [...placed].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    if (cur.start < prev.end - 1e-6) {
      errors.push(`narration '${cur.id}' (${cur.start.toFixed(2)}s) overlaps '${prev.id}' (ends ${prev.end.toFixed(2)}s)`);
    }
  }
  const hook = placed.find((l) => l.role === 'hook');
  if (hook && hook.start > 0.2) errors.push(`hook narration starts too late (${hook.start}s)`);

  const wait = placed.find((l) => l.role === 'wait');
  if (wait) {
    const runs = sorted.filter((l) => l.role === 'hook' || l.role === 'run');
    const lastRun = runs.at(-1);
    if (lastRun && lastRun.role === 'run' && wait.start < lastRun.end + 0.04) {
      errors.push(`run narration ends at ${lastRun.end.toFixed(2)}s but 'wait' starts at ${wait.start.toFixed(2)}s (need 0.04s gap) — lower the run speed or shorten the lines`);
    }
    if (wait.end > timing.closeupStart - 0.04) {
      errors.push(`'wait' narration (ends ${wait.end.toFixed(2)}s) runs into the close-up cut (${timing.closeupStart.toFixed(2)}s)`);
    }
    if (speechEnd(wait) > timing.closeupStart - 0.02) {
      errors.push(`'wait' speech (${speechEnd(wait).toFixed(2)}s) runs past the close-up cut (${timing.closeupStart.toFixed(2)}s)`);
    }
  }

  const reaction = placed.find((l) => l.role === 'reaction');
  if (reaction) {
    if (reaction.start < timing.closeupStart - 0.02) {
      errors.push(`'reaction' starts before the close-up cut (${reaction.start.toFixed(2)}s < ${timing.closeupStart.toFixed(2)}s)`);
    }
    if (speechEnd(reaction) > timing.splashAt - 0.05 + 1e-6) {
      errors.push(`'reaction' speech ends at ${speechEnd(reaction).toFixed(2)}s, after the splash (${timing.splashAt.toFixed(2)}s)`);
    }
  }

  const fall = placed.find((l) => l.role === 'fall');
  if (fall) {
    const end = speechEnd(fall);
    if (end > timing.splashAt - 0.04 + 1e-6) {
      errors.push(`'fall' speech ends at ${end.toFixed(2)}s, after the splash (${(timing.splashAt - 0.04).toFixed(2)}s) — shorten the fall line or increase fall time`);
    }
  }

  const last = sorted.at(-1);
  if (last) {
    const minEnd = Math.max(timing.blackAt + 0.5, last.end + 0.5);
    const cta = placed.find((l) => l.role === 'cta');
    if (cta && speechEnd(cta) > last.end) errors.push(`cta speech extends past its clip (${speechEnd(cta)}s > ${last.end}s)`);
    if (timing.duration != null && timing.duration < minEnd) {
      errors.push(`duration ${timing.duration.toFixed(2)}s is too short for the end card`);
    }
  }
  if (timing.duration != null && timing.duration > 60) {
    errors.push(`duration ${timing.duration.toFixed(2)}s exceeds the 60s Shorts cap`);
  }
  return errors;
}
