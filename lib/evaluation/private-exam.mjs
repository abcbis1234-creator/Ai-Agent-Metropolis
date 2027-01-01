// Independent answer and bounded-construction exams. No model calls, tools, skill grants or
// certification. Keep the examiner's plan in a separate trusted workspace.
import { randomBytes, randomInt, randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseExactJson } from './ground-truth.mjs';
import { canonicalCompetenceBytes } from './competence-evidence.mjs';
import * as pythonExam from './python-exam.mjs';
import * as constructionExam from './construction-exam.mjs';

export const EXAM_VERSION = 'binary-search-exam/1.0.0';
export const EXAM_SCHEMA = 'metropolis/private-exam@1';
export const TOPICS = Object.freeze(['sorted-order', 'interval-step', 'duplicate-range', 'search-trace']);
const CASES_PER_TOPIC = 6;
export const PYTHON_EXAM_VERSION = pythonExam.VERSION;
export const CONSTRUCTION_EXAM_VERSION = constructionExam.VERSION;
const profiles = Object.freeze([
  { id: 'binary-search', version: EXAM_VERSION, topics: TOPICS, count: CASES_PER_TOPIC, makeInput, instruction, validateInput, expected: examExpected },
  { id: 'python-fundamentals', version: pythonExam.VERSION, topics: pythonExam.TOPICS, count: pythonExam.CASES_PER_TOPIC, uniqueVariants: true,
    makeInput: pythonExam.makeInput, instruction: pythonExam.instruction, validateInput: pythonExam.validateInput, expected: pythonExam.expected },
  { id: 'program-construction', version: constructionExam.VERSION, topics: constructionExam.TOPICS, count: constructionExam.CASES_PER_TOPIC, uniqueVariants: true,
    makeInput: constructionExam.makeInput, instruction: constructionExam.instruction, validateInput: constructionExam.validateInput, gradeAnswer: constructionExam.gradeAnswer },
].map(Object.freeze));
const profileForVersion = version => profiles.find(p => p.version === version);
const DURATION_MS = 60 * 60 * 1000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const bytesHash = value => createHash('sha256').update(value).digest('hex');
const digest = value => bytesHash(canonicalCompetenceBytes(value));
const plainObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const keys = (x, list) => plainObject(x) && Object.keys(x).length === list.length && list.every(k => Object.hasOwn(x, k));
const labelValid = x => typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,79}$/.test(x);
const integer = x => Number.isSafeInteger(x) && Math.abs(x) <= 100000000;

function require(condition, msg) { if (!condition) throw Error(msg); }

function compare(a, b, order) { return order === 'ascending' ? a - b : b - a; }

function makeInput(topic, i, band) {
  const order = i % 2 ? 'descending' : 'ascending';
  const n = randomInt(9, 15);
  // Disjoint numeric bands inside an exam; unpredictable base across exams.
  const values = [band + randomInt(10, 100)];
  for (let k = 1; k < n; k++) values.push(values.at(-1) + randomInt(3, 10));
  if (order === 'descending') values.reverse();
  if (topic === 'sorted-order') {
    // Includes ties, valid lists, and inversions at beginning/middle/end.
    if (i === 0 || i === 1) values[2] = values[1];
    if (i >= 3) {
      const k = [0, Math.floor(n / 2), n - 2][i - 3];
      [values[k], values[k + 1]] = [values[k + 1], values[k]];
    }
    return { order, values };
  }
  if (topic === 'interval-step') {
    const lo = i === 0 ? 0 : randomInt(0, n - 1);
    const hi = i === 0 ? 0 : randomInt(lo, n);
    const mid = Math.floor((lo + hi) / 2);
    return { order, values, lo, hi, target: values[mid] + (i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : -1) };
  }
  if (topic === 'duplicate-range') {
    const start = i === 0 ? 0 : i === 1 ? n - 3 : randomInt(1, n - 3);
    const end = start + 2;
    for (let k = start + 1; k <= end; k++) values[k] = values[start];
    const target = i < 3 ? values[start] : i === 3 ? Math.min(values[0], values[1]) + 1 : i === 4 ? Math.min(...values) - 1 : Math.max(...values) + 1;
    return { order, values, target };
  }
  const target = i === 0 ? values[0] : i === 1 ? values.at(-1) : i === 2 ? values[Math.floor(n / 2)]
    : i === 3 ? Math.min(values[0], values[1]) + 1 : i === 4 ? Math.min(...values) - 1 : Math.max(...values) + 1;
  return { order, values, target };
}

function instruction(topic, input) {
  const head = 'All indices are zero-based. The comparison order is explicitly specified in Input. ';
  const rules = {
    'sorted-order': 'Determine whether the list is ordered as specified (ties allowed). Return sorted (boolean) and firstInversion (the left index of the first out-of-order adjacent pair, or -1).',
    'interval-step': 'Use inclusive lo and hi, and mid=floor((lo+hi)/2). Inspect values[mid]. Return mid, found (boolean), nextLo and nextHi. If equal, found=true and bounds unchanged; otherwise discard mid and the impossible half, using the specified order. Bounds may cross.',
    'duplicate-range': 'Return first and last indices equal to target, both -1 if absent. Also return insertion: the first position where target could be inserted before equal values while preserving the specified order (length if after all values).',
    'search-trace': 'Start lo=0, hi=length-1; mid=floor((lo+hi)/2). Stop on equality or lo>hi. Discard mid and the impossible half according to the specified order. Return index (-1 if absent) and visited (all inspected indices in order).',
  };
  return head + rules[topic] + '\nInput: ' + JSON.stringify(input) + '\nReturn exactly one JSON object with only the requested keys.';
}

// This oracle is independent of the practice module; no generated learner
// code is executed. Range search uses full enumeration, not binary search.
export function examExpected(topic, input) {
  const { values, order, target, lo, hi } = input;
  if (topic === 'sorted-order') {
    let bad = -1;
    for (let k = 0; k + 1 < values.length; k++) {
      if (compare(values[k], values[k + 1], order) > 0) { bad = k; break; }
    }
    return { sorted: bad === -1, firstInversion: bad };
  }
  if (topic === 'interval-step') {
    const mid = lo + Math.floor((hi - lo) / 2);
    const cmp = compare(values[mid], target, order);
    return { mid, found: cmp === 0, nextLo: cmp < 0 ? mid + 1 : lo, nextHi: cmp > 0 ? mid - 1 : hi };
  }
  if (topic === 'duplicate-range') {
    const hits = values.flatMap((v, k) => v === target ? [k] : []);
    const insertion = values.filter(v => compare(v, target, order) < 0).length;
    return { first: hits[0] ?? -1, last: hits.at(-1) ?? -1, insertion };
  }
  if (topic === 'search-trace') {
    const visited = [];
    function step(slice, offset) {
      if (!slice.length) return -1;
      const mid = Math.floor((slice.length - 1) / 2);
      visited.push(offset + mid);
      const cmp = compare(slice[mid], target, order);
      if (cmp === 0) return offset + mid;
      return cmp < 0 ? step(slice.slice(mid + 1), offset + mid + 1) : step(slice.slice(0, mid), offset);
    }
    return { index: step(values, 0), visited };
  }
  throw Error('unknown exam topic');
}

function validateInput(topic, input) {
  const extra = topic === 'sorted-order' ? [] : topic === 'interval-step' ? ['lo', 'hi', 'target'] : ['target'];
  require(keys(input, ['order', 'values', ...extra]), 'invalid exam input fields');
  require(['ascending', 'descending'].includes(input.order), 'invalid exam order');
  require(Array.isArray(input.values) && input.values.length >= 9 && input.values.length <= 14 && input.values.every(integer), 'invalid exam values');
  if (topic !== 'sorted-order') {
    require(integer(input.target) && input.values.every((v, k) => !k || compare(input.values[k - 1], v, input.order) <= 0), 'invalid ordered exam input');
  }
  if (topic === 'interval-step') require(Number.isInteger(input.lo) && Number.isInteger(input.hi) && input.lo >= 0 && input.lo <= input.hi && input.hi < input.values.length, 'invalid exam interval');
}

export function createExam(candidateLabel, now = Date.now(), curriculum = 'binary-search') {
  const profile = profiles.find(p => p.id === curriculum);
  require(profile, 'unknown private exam curriculum');
  require(labelValid(candidateLabel), 'candidate label must be a short non-sensitive identifier');
  require(Number.isSafeInteger(now) && now > 0 && now <= Number.MAX_SAFE_INTEGER - DURATION_MS, 'invalid exam time');
  const examId = randomUUID();
  const base = randomInt(100000, 80000000);
  const cases = profile.topics.flatMap((topic, j) => Array.from({ length: profile.count }, (_, i) => {
    const input = profile.makeInput(topic, i, base + 1000 * (j * profile.count + i));
    return { id: randomUUID(), topic, input };
  }));
  // Avoid topic order becoming a hint, while preserving exact category counts.
  for (let i = cases.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cases[i], cases[j]] = [cases[j], cases[i]];
  }
  return {
    schema: EXAM_SCHEMA + '/plan', version: profile.version, examId, candidateLabel,
    createdAt: now, expiresAt: now + DURATION_MS,
    privateNonce: randomBytes(32).toString('hex'), cases,
  };
}

function validatePlan(plan) {
  require(keys(plan, ['schema', 'version', 'examId', 'candidateLabel', 'createdAt', 'expiresAt', 'privateNonce', 'cases']), 'invalid private exam plan');
  const profile = profileForVersion(plan.version);
  require(plan.schema === EXAM_SCHEMA + '/plan' && profile && typeof plan.examId === 'string' && UUID.test(plan.examId) && labelValid(plan.candidateLabel) && typeof plan.privateNonce === 'string' && HEX64.test(plan.privateNonce), 'invalid private exam identity');
  require(Number.isSafeInteger(plan.createdAt) && plan.createdAt > 0 && Number.isSafeInteger(plan.expiresAt) && plan.expiresAt - plan.createdAt === DURATION_MS, 'invalid private exam timing');
  require(Array.isArray(plan.cases) && plan.cases.length === profile.topics.length * profile.count, 'invalid exam case count');
  const ids = new Set(), prompts = new Set();
  for (const q of plan.cases) {
    require(keys(q, ['id', 'topic', 'input']) && typeof q.id === 'string' && UUID.test(q.id) && profile.topics.includes(q.topic) && !ids.has(q.id), 'invalid or repeated exam case');
    profile.validateInput(q.topic, q.input);
    const prompt = profile.instruction(q.topic, q.input);
    require(!prompts.has(prompt), 'repeated exam prompt');
    ids.add(q.id); prompts.add(prompt);
  }
  for (const topic of profile.topics) {
    const rows = plan.cases.filter(q => q.topic === topic);
    require(rows.length === profile.count, 'unbalanced exam topics');
    if (profile.uniqueVariants) require(new Set(rows.map(q => q.input.variant)).size === profile.count, profile.version === PYTHON_EXAM_VERSION ? 'unbalanced Python exam variants' : 'unbalanced construction exam variants');
  }
  return profile;
}

export function examPacket(plan) {
  const profile = validatePlan(plan);
  return {
    schema: EXAM_SCHEMA + '/questions', version: profile.version,
    examId: plan.examId, planHash: digest(plan), expiresAt: plan.expiresAt,
    submissionSchema: EXAM_SCHEMA + '/submission',
    instructions: 'Submit one JSON object with schema (copy submissionSchema), examId, planHash, and results (one row per question: id, promptHash, answer). Answer is the raw response string. Do not edit or omit failed answers.',
    questions: plan.cases.map(q => {
      const prompt = profile.instruction(q.topic, q.input);
      return { id: q.id, topic: q.topic, prompt, promptHash: bytesHash(prompt) };
    }),
  };
}

export function gradeExam(plan, packet, submission, now = Date.now()) {
  require(isDeepStrictEqual(packet, examPacket(plan)), 'question packet does not match examiner plan');
  const profile = profileForVersion(plan.version);
  const total = profile.topics.length * profile.count;
  require(Number.isSafeInteger(now) && now >= plan.createdAt && now <= plan.expiresAt, 'exam expired or not yet issued');
  require(keys(submission, ['schema', 'examId', 'planHash', 'results']) && submission.schema === EXAM_SCHEMA + '/submission'
    && submission.examId === plan.examId && submission.planHash === packet.planHash, 'submission does not match the issued exam');
  require(Array.isArray(submission.results) && submission.results.length === total, 'one answer is required for every issued question');
  const indexed = new Map();
  for (const row of submission.results) {
    require(keys(row, ['id', 'promptHash', 'answer']) && typeof row.id === 'string' && !indexed.has(row.id)
      && typeof row.promptHash === 'string' && typeof row.answer === 'string' && Buffer.byteLength(row.answer) <= 2048, 'invalid or repeated submission row');
    indexed.set(row.id, row);
  }
  const results = plan.cases.map((q, i) => {
    const row = indexed.get(q.id);
    require(row?.promptHash === packet.questions[i].promptHash, 'missing, unknown or mismatched question');
    const metadata = { id: q.id, topic: q.topic, promptHash: row.promptHash, answerHash: bytesHash(row.answer) };
    if (profile.gradeAnswer) return { ...metadata, ...profile.gradeAnswer(q.topic, q.input, row.answer) };
    const expected = profile.expected(q.topic, q.input);
    let pass = false, reason = 'invalid_exact_json';
    try {
      const parsed = parseExactJson(row.answer);
      pass = isDeepStrictEqual(parsed, expected);
      reason = pass ? 'exact_match' : 'incorrect_answer';
    } catch { /* malformed answers count as wrong, not omitted evidence */ }
    return { ...metadata, pass, reason };
  });
  const byTopic = profile.topics.map(topic => {
    const rows = results.filter(r => r.topic === topic);
    return { topic, passed: rows.filter(r => r.pass).length, total: rows.length };
  });
  const passed = results.filter(r => r.pass).length;
  return {
    schema: EXAM_SCHEMA + '/receipt', version: profile.version, examId: plan.examId, planHash: packet.planHash,
    candidateLabel: plan.candidateLabel, evaluatedAt: now, submissionHash: digest(submission),
    passed, total, byTopic, results,
    ...(profile.gradeAnswer ? { evaluationCases: {
      passed: results.reduce((sum, row) => sum + row.publicPassed + row.hiddenPassed, 0),
      total: results.reduce((sum, row) => sum + row.publicTotal + row.hiddenTotal, 0),
    } } : {}),
    outcome: passed === total ? 'all_exercises_passed' : 'exercises_failed',
    identity: 'externally_supplied_answers_not_attested',
    certification: 'not_assessed',
  };
}
