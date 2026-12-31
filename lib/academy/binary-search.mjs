import { randomInt, randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseExactJson } from '../evaluation/ground-truth.mjs';

export const CURRICULUM_VERSION = 'binary-search@1.0.0';
export const GRADER_VERSION = 'academy-binary-search/1.0.0';
const topics = [
  { id: 'sorted-input', title: 'Sorted input', goal: 'Recognize the ascending-order precondition, including equal elements.',
    hint: 'Compare each adjacent pair. At which index does a value first exceed the value immediately after it?' },
  { id: 'interval-update', title: 'Interval and midpoint', goal: 'Update inclusive search bounds without keeping the inspected midpoint.',
    hint: 'Which half can be ruled out after comparing the target with the midpoint? Does the midpoint remain in the interval?' },
  { id: 'lower-bound', title: 'Lower bound and duplicates', goal: 'Find the leftmost value at least as large as the target.',
    hint: 'If a value equals the target, could an earlier equal value exist? What insertion position is valid when every value is smaller?' },
  { id: 'search-trace', title: 'Termination and edge cases', goal: 'Trace binary search to a found index or an exhausted interval.',
    hint: 'Track lo, hi and mid after every comparison. When lo exceeds hi, what must the returned index be?' },
];
export const TOPICS = Object.freeze(topics.map(Object.freeze));
export const topicFor = (id) => TOPICS.find((topic) => topic.id === id);
const digest = text => createHash('sha256').update(text).digest('hex');

function sortedValues(sequence, n, duplicates) {
  // A disjoint numeric band for each attempt ensures a fresh concrete
  // exercise even when the randomized structure happens to be the same.
  const values = [sequence * 1000 + randomInt(1, 50)];
  while (values.length < n) values.push(values.at(-1) + randomInt(duplicates ? 0 : 2, 10));
  return values;
}

export function makeQuestion(topicId, phase, sequence) {
  const topic = topicFor(topicId);
  if (!topic || !['diagnostic', 'practice', 'transfer'].includes(phase)
      || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > 10000) throw new TypeError('invalid exercise request');
  const transfer = phase === 'transfer';
  const n = randomInt(transfer ? 9 : 5, transfer ? 13 : 8);
  const values = sortedValues(sequence, n, topicId === 'lower-bound' || topicId === 'sorted-input');
  let data, instruction;
  if (topicId === 'sorted-input') {
    // At least some cases include ties; an inversion is a strict decrease.
    if (randomInt(2)) {
      const i = randomInt(n - 1);
      values[i] = values[i + 1] + 1;
    }
    data = { values };
    instruction = 'Does the list satisfy the nondecreasing-order requirement for ascending binary search? Return sorted (boolean) and firstInversion (the zero-based left index of the first strictly decreasing adjacent pair, or -1).';
  } else if (topicId === 'interval-update') {
    const lo = randomInt(0, n - 2), hi = randomInt(lo + 1, n);
    const mid = Math.floor((lo + hi) / 2);
    const target = values[mid] + (randomInt(2) ? 1 : -1);
    data = { values, lo, hi, target };
    instruction = 'Perform one step of ascending binary search with inclusive lo and hi: mid = floor((lo + hi)/2). Target differs from values[mid]. Return mid, nextLo and nextHi after excluding the inspected midpoint and impossible half.';
  } else if (topicId === 'lower-bound') {
    // Force a duplicate pair; vary exact match, insertion and out-of-range.
    const i = randomInt(n - 1);
    values[i + 1] = values[i];
    const choice = randomInt(4);
    const target = choice === 0 ? values[i] : choice === 1 ? values[0] - 1 : choice === 2 ? values.at(-1) + 1 : values[randomInt(n)] + 1;
    data = { values, target };
    instruction = 'Return index: the first zero-based position whose value is greater than or equal to target. If all values are smaller, return the length of the list. Equal values are allowed.';
  } else {
    const choice = randomInt(4);
    const target = choice === 0 ? values[randomInt(n)] : choice === 1 ? values[0] - 1 : choice === 2 ? values.at(-1) + 1 : values[randomInt(n - 1)] + 1;
    data = { values, target };
    instruction = 'Trace ascending binary search using inclusive lo=0, hi=length-1, floor midpoint, stopping on equality or lo>hi. On a smaller target set hi=mid-1; on a larger target set lo=mid+1. Return index (-1 if not found) and visited (the sequence of inspected zero-based mid indices, including the final inspection).';
  }
  const prompt = instruction + '\nInput: ' + JSON.stringify(data) + '\nRespond with exactly one JSON object containing only the requested keys.'
    + (phase === 'practice' ? '\nGuiding question: ' + topic.hint : '');
  return { id: randomUUID(), topicId, phase, sequence, data, prompt, promptHash: digest(prompt) };
}

// Independently computed from structured inputs, never from a learner's
// explanation, self-reported score or the topic generator's example format.
export function expectedAnswer(question) {
  const { values, lo, hi, target } = question.data;
  switch (question.topicId) {
    case 'sorted-input': {
      const firstInversion = values.findIndex((value, i) => i + 1 < values.length && value > values[i + 1]);
      return { sorted: firstInversion === -1, firstInversion };
    }
    case 'interval-update': {
      const mid = Math.floor((lo + hi) / 2);
      return target < values[mid] ? { mid, nextLo: lo, nextHi: mid - 1 } : { mid, nextLo: mid + 1, nextHi: hi };
    }
    case 'lower-bound': {
      const i = values.findIndex(value => value >= target);
      return { index: i === -1 ? values.length : i };
    }
    case 'search-trace': {
      let left = 0, right = values.length - 1;
      const visited = [];
      while (left <= right) {
        const mid = Math.floor((left + right) / 2);
        visited.push(mid);
        if (values[mid] === target) return { index: mid, visited };
        if (values[mid] > target) right = mid - 1;
        else left = mid + 1;
      }
      return { index: -1, visited };
    }
    default: throw new TypeError('unknown exercise topic');
  }
}

export function gradeQuestion(question, answer) {
  let parsed;
  try { parsed = parseExactJson(answer); }
  catch { return { pass: false, reason: 'invalid_exact_json' }; }
  const pass = isDeepStrictEqual(parsed, expectedAnswer(question));
  return { pass, reason: pass ? 'exact_match' : 'incorrect_answer' };
}
