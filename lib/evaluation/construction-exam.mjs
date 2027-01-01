// Independent function-construction exam: separate problems, generated cases
// and reference oracles. Shares only the bounded interpreter/case scorer.
import { randomInt } from 'node:crypto';
import { PROGRAM_LANGUAGE, gradeProgramCases } from '../academy/program-grader.mjs';

export const VERSION = 'program-construction-exam/1.0.0';
export const TOPICS = Object.freeze(['build-interval', 'build-count', 'build-distance', 'build-run']);
export const CASES_PER_TOPIC = 3;
export const PUBLIC_CASES = 2;
export const EVALUATIONS = 10;

const rules = {
  'build-interval': [
    'Return value clamped to the inclusive interval [low, high]: low below the interval, high above it, value inside.',
    'Return the nonnegative distance from value to the interval [low, high]; return zero inside the interval.',
    'Return zero outside [low, high]. Inside, return the distance to the closer endpoint (the smaller of value-low and high-value).',
  ],
  'build-count': [
    'Count elements within [low, high], inclusive.',
    'Count elements outside [low, high] (strictly below low or above high).',
    'Count elements within [low, high], inclusive, that are divisible by 3.',
  ],
  'build-distance': [
    'Return the sum of each element clamped to [low, high].',
    'Return the sum of absolute distances of every element from low (ignore high).',
    'Return the sum of the distance of each element from [low, high]; elements inside contribute zero.',
  ],
  'build-run': [
    'Return the length of the longest contiguous run of elements within [low, high], inclusive.',
    'Return the length of the longest contiguous strictly decreasing run. Equal adjacent elements break a run; ignore low and high.',
    'Return the length of the longest contiguous run of equal elements; ignore low and high.',
  ],
};

export function expected(topic, variant, input) {
  const { low, high, value, values } = input;
  const distance = n => Math.max(low - n, n - high, 0);
  const inside = n => n >= low && n <= high;
  if (topic === 'build-interval') return [
    Math.min(Math.max(value, low), high), distance(value), inside(value) ? Math.min(value - low, high - value) : 0,
  ][variant];
  if (topic === 'build-count') return values.reduce((n, v) => n + Number([
    inside(v), !inside(v), inside(v) && v % 3 === 0,
  ][variant]), 0);
  if (topic === 'build-distance') return values.reduce((n, v) => n + [
    Math.min(Math.max(v, low), high), Math.abs(v - low), distance(v),
  ][variant], 0);
  if (topic === 'build-run') {
    // Enumerate subarrays; independent of a learner's one-pass implementation.
    let best = 0;
    for (let left = 0; left < values.length; left++) for (let right = left + 1; right <= values.length; right++) {
      const slice = values.slice(left, right);
      const valid = variant === 0 ? slice.every(inside)
        : slice.every((v, i) => i === 0 || (variant === 1 ? slice[i - 1] > v : slice[i - 1] === v));
      if (valid) best = Math.max(best, slice.length);
    }
    return best;
  }
  throw Error('unknown construction exam topic');
}

export function makeInput(topic, variant, band) {
  const anchor = band % 10000 + randomInt(10, 100);
  let cases;
  if (topic === 'build-interval') {
    cases = [
      { value: anchor + 2, low: anchor, high: anchor + 7 }, { value: -4, low: -2, high: 3 },
      { value: 0, low: 0, high: 0 }, { value: 1, low: 0, high: 0 }, { value: -1, low: 0, high: 0 },
      { value: -8, low: -8, high: -2 }, { value: 3, low: -2, high: 3 },
    ];
    for (let i = cases.length; i < EVALUATIONS; i++) {
      const low = -anchor - i * 31 + randomInt(-10, 11), high = low + randomInt(1, 21);
      cases.push({ value: low + randomInt(-10, 31), low, high });
    }
  } else {
    cases = [
      { values: [anchor-1,anchor,anchor+3,anchor+8], low: anchor, high: anchor+7 },
      { values: [-4,-2,-2,0,3,-1,3], low: -2, high: 3 },
      { values: [], low: 0, high: 0 }, { values: [0], low: 0, high: 0 },
      { values: [9,7,5,3,1,1,0,-1], low: 1, high: 7 },
      { values: [1,1,0,2,2,2,0,3,3], low: 1, high: 2 },
      { values: [-9,-7,-5,-3], low: -8, high: -4 },
    ];
    for (let i = cases.length; i < EVALUATIONS; i++) {
      const low = -anchor - i * 31 + randomInt(-10, 11), high = low + randomInt(1, 13);
      const values = Array.from({ length: randomInt(6, 17) }, () => low + randomInt(-3, 16));
      cases.push({ values, low, high });
    }
  }
  return { variant, cases };
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, wanted) => object(value) && Object.keys(value).length === wanted.length && wanted.every(key => Object.hasOwn(value, key));
const integer = value => Number.isSafeInteger(value) && Math.abs(value) <= 1000000;
export function validateInput(topic, input) {
  if (!TOPICS.includes(topic) || !keys(input, ['variant', 'cases']) || !Number.isInteger(input.variant) || input.variant < 0 || input.variant >= CASES_PER_TOPIC
    || !Array.isArray(input.cases) || input.cases.length !== EVALUATIONS) throw Error('invalid construction exam input');
  const seen = new Set();
  for (const row of input.cases) {
    if (!keys(row, topic === 'build-interval' ? ['value','low','high'] : ['values','low','high'])
      || !integer(row.low) || !integer(row.high) || row.low > row.high
      || (topic === 'build-interval' ? !integer(row.value)
        : !Array.isArray(row.values) || row.values.length > 16 || !row.values.every(integer))) throw Error('invalid construction exam case');
    const key = JSON.stringify([row.value ?? row.values, row.low, row.high]);
    if (seen.has(key)) throw Error('repeated construction exam case');
    seen.add(key);
  }
}

export function instruction(topic, input) {
  const params = topic === 'build-interval' ? 'value, low, high' : 'values, low, high';
  const examples = input.cases.slice(0, PUBLIC_CASES).map(row => ({ input: row, output: expected(topic, input.variant, row) }));
  return 'Implement solve(' + params + ').\n' + rules[topic][input.variant]
    + (topic !== 'build-interval' ? ' Empty lists return zero.' : '') + '\n\nExamples:\n'
    + examples.map(example => JSON.stringify(example)).join('\n')
    + '\nThe examples and 8 additional examiner-only cases must all pass.\n\n' + PROGRAM_LANGUAGE;
}

export function gradeAnswer(topic, input, raw) {
  return gradeProgramCases(raw, input.cases, PUBLIC_CASES, row => expected(topic, input.variant, row));
}
