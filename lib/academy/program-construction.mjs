import { randomInt, randomUUID, createHash } from 'node:crypto';
import { PROGRAM_LANGUAGE, gradeProgramCases } from './program-grader.mjs';

export const CURRICULUM_VERSION = 'program-construction@1.0.0';
export const GRADER_VERSION = 'academy-program-construction/1.0.0';
export const TOPICS = Object.freeze([
  { id: 'program-branch', title: 'Decision functions', goal: 'Write a function that returns different integer results at and around a boundary.',
    lesson: 'Use if and else with a return for each branch. Check equality at the boundary, not just values above and below it.',
    hint: 'Handle values below the limit, then the boundary and values above it.' },
  { id: 'program-count', title: 'Filter and count', goal: 'Write a loop that counts matching elements without counting nonmatching ones.',
    lesson: 'Initialize count to zero, iterate over values, and increment only when the condition is true. An empty list should return zero.',
    hint: 'Check the filter before incrementing; the count must not depend on the magnitude of an element.' },
  { id: 'program-total', title: 'Conditional accumulators', goal: 'Write an accumulator that computes the required result for each input list.',
    lesson: 'Initialize total before the loop. Each iteration updates total using the rule for that element, then return after the loop.',
    hint: 'Trace an empty list and a mixed list. Does every element contribute exactly as specified?' },
  { id: 'program-longest', title: 'Longest contiguous run', goal: 'Track current and best run lengths across interruptions.',
    lesson: 'Keep two variables: the current contiguous run and the best run seen. Reset current when a value fails the condition, and update best after every extension.',
    hint: 'Counting all matches is not enough. Reset the current run on a nonmatching element; remember the maximum.' },
].map(topic => Object.freeze({ ...topic, submissionFormat: 'program_body' })));
export const topicFor = id => TOPICS.find(topic => topic.id === id);
const PUBLIC_CASES = 2;
const CASES = 16;


function specification(topicId, transfer) {
  switch (topicId) {
    case 'program-branch': return {
      params: 'value, limit, bonus',
      rule: transfer
        ? 'If value is below limit, return limit - value. Otherwise, when value is even return value + bonus; when value is odd return value - bonus.'
        : 'If value is at least limit, return value + bonus. Otherwise return limit - value.',
    };
    case 'program-count': return {
      params: 'values, threshold',
      rule: 'Return the number of elements greater than or equal to threshold' + (transfer ? ' AND odd (including negative odd integers)' : '') + '. Empty lists return 0.',
    };
    case 'program-total': return {
      params: 'values, threshold',
      rule: transfer
        ? 'Start total at zero. For every element at least threshold, add twice that element to total. For every other element, subtract 1. Return total; empty lists return 0.'
        : 'Return the sum of all elements greater than or equal to threshold. A list with no matching elements returns 0.',
    };
    case 'program-longest': return {
      params: 'values, threshold',
      rule: 'Return the length of the longest contiguous run of elements greater than or equal to threshold' + (transfer ? ' AND even' : '') + '. A nonmatching element breaks a run. Return 0 for an empty list or no match.',
    };
    default: throw new TypeError('unknown program topic');
  }
}

// Independent mathematical references; not implemented through the interpreter.
export function expectedOutput(topicId, transfer, input) {
  if (topicId === 'program-branch') {
    const { value, limit, bonus } = input;
    return value < limit ? limit - value : value + (transfer && value % 2 !== 0 ? -bonus : bonus);
  }
  const { values, threshold } = input;
  if (topicId === 'program-count') return values.filter(v => v >= threshold && (!transfer || v % 2 !== 0)).length;
  if (topicId === 'program-total') return values.reduce((n, v) => n + (v >= threshold ? v * (transfer ? 2 : 1) : transfer ? -1 : 0), 0);
  if (topicId === 'program-longest') {
    // Enumerate all contiguous subarrays rather than copying the learner algorithm.
    let best = 0;
    for (let start = 0; start < values.length; start++) {
      for (let end = start + 1; end <= values.length; end++) {
        if (values.slice(start, end).every(v => v >= threshold && (!transfer || v % 2 === 0))) best = Math.max(best, end - start);
      }
    }
    return best;
  }
  throw new TypeError('unknown program topic');
}

function branchCases(anchor) {
  const cases = [{ value: anchor, limit: anchor, bonus: 7 }, { value: -5, limit: 1, bonus: 3 }];
  for (const [value, limit, bonus] of [[0,0,0],[-1,-1,4],[-2,-3,8],[6,7,2],[9,9,0],[10,9,5],[-10,1,6],[-9,-10,2]]) {
    cases.push({ value, limit, bonus });
  }
  // Randomized evaluations beyond fixed boundary cases. Distinct limits per row.
  for (let i = cases.length; i < CASES; i++) {
    const limit = anchor + i * 31 + randomInt(-10, 11);
    cases.push({ value: limit + randomInt(-10, 11), limit, bonus: randomInt(1, 21) });
  }
  return cases;
}

function listCases(anchor) {
  const cases = [
    { values: [anchor - 2, anchor, anchor + 1, anchor + 2], threshold: anchor },
    { values: [-3, -2, 0, 3, 5, -1, 4], threshold: 0 },
    { values: [], threshold: 0 },
    { values: [1], threshold: 1 },
    { values: [-3], threshold: -2 },
    { values: [2, 4, 6, 8], threshold: 0 },
    { values: [-9, -7, -5, -3], threshold: -10 },
    { values: [1, 3, 5, 7], threshold: 8 },
    { values: [2, 4, -1, 6, 8, 10], threshold: 0 },
    { values: [1, 2, 1, 2, 1, 2], threshold: 1 },
  ];
  for (let i = cases.length; i < CASES; i++) {
    const threshold = -anchor - i * 31 + randomInt(-10, 11);
    const values = Array.from({ length: randomInt(5, 17) }, () => threshold + randomInt(-12, 13));
    cases.push({ values, threshold });
  }
  return cases;
}

export function makeQuestion(topicId, phase, sequence) {
  const topic = topicFor(topicId);
  if (!topic || !['diagnostic', 'practice', 'transfer'].includes(phase)
      || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > 10000) throw new TypeError('invalid exercise request');
  const transfer = phase === 'transfer';
  const anchor = sequence * 100 + randomInt(10, 41);
  const cases = topicId === 'program-branch' ? branchCases(anchor) : listCases(anchor);
  const { params, rule } = specification(topicId, transfer);
  const examples = cases.slice(0, PUBLIC_CASES).map(input => ({ input, output: expectedOutput(topicId, transfer, input) }));
  const prompt = 'Implement solve(' + params + ').\n' + rule + '\n\nExamples:\n' + examples.map(example => JSON.stringify(example)).join('\n')
    + '\nYour solution will be checked against the examples and 14 additional server-side cases, including boundary and randomized inputs.\n\n'
    + PROGRAM_LANGUAGE + (phase === 'practice' ? '\nGuiding question: ' + topic.hint : '');
  return { id: randomUUID(), topicId, phase, sequence, data: { transfer, cases }, prompt,
    promptHash: createHash('sha256').update(prompt).digest('hex') };
}

export function gradeQuestion(question, answer) {
  return gradeProgramCases(answer, question.data.cases, PUBLIC_CASES, input => expectedOutput(question.topicId, question.data.transfer, input));
}

export function feedback(verdict, level, topicId) {
  if (verdict.pass) return 'All 16 case outputs matched. ' + (level === 5 ? 'Practice complete, not certified.' : 'The next exercise uses fresh inputs.');
  const summary = verdict.publicPassed + '/' + verdict.publicTotal + ' examples and ' + verdict.hiddenPassed + '/' + verdict.hiddenTotal + ' additional cases passed. ';
  const problem = verdict.reason === 'invalid_exact_json' ? 'Provide exactly a JSON body string. '
    : verdict.programError ? 'Program rejected: ' + verdict.programError + '. ' : '';
  return summary + problem + topicFor(topicId).hint;
}
