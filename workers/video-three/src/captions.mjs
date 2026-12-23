// Pure caption chunking + timing helper shared by the Remotion overlay
// (workers/video-three/src/Video.tsx) and root tests. Captions are
// { word, start_time, end_time } in seconds, ordered as spoken.

const SENTENCE_END = /[.!?…]["')\]]*$/;
const DEFAULT_OPTIONS = { maxWords: 4, maxChars: 22, maxGap: 0.08 };

// Group words into short readable caption cards. A card never crosses a
// sentence boundary, a pause (gap > maxGap), or the word/character budget.
export function buildCaptionGroups(captions = [], options = {}) {
  const { maxWords, maxChars, maxGap } = { ...DEFAULT_OPTIONS, ...options };
  const groups = [];
  let current = [];
  let chars = 0;
  const flush = () => {
    if (!current.length) return;
    groups.push({
      words: current,
      from: current[0].start_time,
      to: current[current.length - 1].end_time,
      chars,
    });
    current = [];
    chars = 0;
  };
  for (let i = 0; i < captions.length; i++) {
    const cap = captions[i];
    const word = String(cap?.word ?? '').trim();
    const start = Number(cap?.start_time);
    const end = Number(cap?.end_time);
    if (!word || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    if (current.length) {
      const prev = current[current.length - 1];
      const gap = start - prev.end_time;
      const nextChars = chars + word.length;
      if (gap > maxGap || SENTENCE_END.test(prev.word) || current.length >= maxWords
          || (chars > 0 && nextChars > maxChars)) {
        flush();
      }
    }
    current.push({ word, index: i, start_time: start, end_time: end });
    chars += word.length;
  }
  flush();
  return groups;
}

// Return the card visible at time t (seconds). During short pauses between
// words/cards the previous card holds so captions do not blink off.
export function captionStateAt(captions = [], t, options = {}) {
  const { holdSeconds = 0.4, ...buildOptions } = options;
  const groups = Array.isArray(captions) && captions[0]?.words
    ? captions
    : buildCaptionGroups(captions, buildOptions);
  if (!groups.length || !Number.isFinite(t)) return null;
  let previous = -1;
  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi];
    if (t < group.from) break;
    if (t < group.to) {
      let activeIndex = 0;
      for (let wi = 0; wi < group.words.length; wi++) {
        if (t >= group.words[wi].start_time) activeIndex = wi;
      }
      return { group, groupIndex: gi, activeIndex, holding: false };
    }
    previous = gi;
  }
  if (previous >= 0 && t - groups[previous].to <= holdSeconds) {
    const group = groups[previous];
    return { group, groupIndex: previous, activeIndex: group.words.length - 1, holding: true };
  }
  return null;
}
