import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as exam from '../lib/evaluation/construction-exam.mjs';
import { createExam, examPacket, gradeExam, CONSTRUCTION_EXAM_VERSION, PYTHON_EXAM_VERSION, EXAM_SCHEMA } from '../lib/evaluation/private-exam.mjs';
import { compileProgram } from '../lib/academy/mini-python.mjs';

const NOW = 1700000000000;
const CURRICULUM = 'program-construction';
const body = (...lines) => lines.join('\n');
function solution(topic, v) {
  if (topic === 'build-interval') {
    if (v === 0) return body('if value < low:', '    return low', 'if value > high:', '    return high', 'return value');
    if (v === 1) return body('if value < low:', '    return low - value', 'if value > high:', '    return value - high', 'return 0');
    return body('if value < low or value > high:', '    return 0', 'distance = value - low', 'if high - value < distance:', '    return high - value', 'return distance');
  }
  if (topic === 'build-count') {
    const condition = ['v >= low and v <= high', 'v < low or v > high', 'v >= low and v <= high and v % 3 == 0'][v];
    return body('count = 0', 'for v in values:', '    if ' + condition + ':', '        count = count + 1', 'return count');
  }
  if (topic === 'build-distance') {
    if (v === 0) return body('total = 0', 'for v in values:', '    if v < low:', '        total = total + low', '    else:', '        if v > high:', '            total = total + high', '        else:', '            total = total + v', 'return total');
    if (v === 1) return body('total = 0', 'for v in values:', '    if v < low:', '        total = total + low - v', '    else:', '        total = total + v - low', 'return total');
    return body('total = 0', 'for v in values:', '    if v < low:', '        total = total + low - v', '    else:', '        if v > high:', '            total = total + v - high', 'return total');
  }
  if (topic === 'build-run') {
    if (v === 0) return body('best = 0', 'current = 0', 'for v in values:', '    if v >= low and v <= high:', '        current = current + 1', '        if current > best:', '            best = current', '    else:', '        current = 0', 'return best');
    return body('best = 0', 'current = 0', 'started = False', 'previous = 0', 'for v in values:',
      '    if started and previous ' + (v === 1 ? '>' : '==') + ' v:', '        current = current + 1', '    else:', '        current = 1',
      '    if current > best:', '        best = current', '    started = True', '    previous = v', 'return best');
  }
  throw Error('unknown fixture');
}
function submissionFor(plan, packet) {
  return { schema: EXAM_SCHEMA + '/submission', examId: plan.examId, planHash: packet.planHash,
    results: packet.questions.map((q, i) => ({ id: q.id, promptHash: q.promptHash, answer: JSON.stringify({ body: solution(plan.cases[i].topic, plan.cases[i].input.variant) }) })) };
}

test('independent examiner known edges: interval, signed sums, empty lists and contiguous runs', () => {
  const cases = [
    ['build-interval', 0, { value: -7, low: -4, high: 0 }, -4],
    ['build-interval', 1, { value: 7, low: -4, high: 0 }, 7],
    ['build-interval', 2, { value: -1, low: -4, high: 0 }, 1],
    ['build-count', 1, { values: [-4,-3,0,1,2], low: -3, high: 1 }, 2],
    ['build-count', 2, { values: [-6,-3,-1,0,3,6], low: -3, high: 3 }, 3],
    ['build-distance', 0, { values: [-6,-3,0,8], low: -4, high: 2 }, -5],
    ['build-distance', 1, { values: [-6,-3,0,8], low: -4, high: 2 }, 19],
    ['build-distance', 2, { values: [-6,-3,0,8], low: -4, high: 2 }, 8],
    ['build-run', 0, { values: [0,1,4,0,1,2,4,0], low: 0, high: 2 }, 3],
    ['build-run', 1, { values: [5,4,4,3,2,1,0,9], low: 0, high: 0 }, 5],
    ['build-run', 2, { values: [5,5,4,4,4,0], low: 0, high: 0 }, 3],
    ['build-run', 2, { values: [], low: 0, high: 0 }, 0],
  ];
  for (const [topic, v, input, result] of cases) {
    assert.equal(exam.expected(topic, v, input), result);
    assert.equal(compileProgram(solution(topic, v))(input), result);
  }
});

test('16 fresh exams: 192 distinct program tasks, 1,920 case checks; balanced variants and private packet', () => {
  const hashes = new Set();
  for (let seq = 0; seq < 16; seq++) {
    const plan = createExam('construction-fixture', NOW, CURRICULUM);
    const packet = examPacket(plan);
    assert.equal(plan.version, CONSTRUCTION_EXAM_VERSION);
    assert.equal(packet.questions.length, 12);
    assert(!hashes.has(packet.planHash)); hashes.add(packet.planHash);
    for (const topic of exam.TOPICS) assert.deepEqual(plan.cases.filter(q => q.topic === topic).map(q => q.input.variant).sort(), [0,1,2]);
    assert(Buffer.byteLength(JSON.stringify(plan, null, 2)) < 65536);
    assert(Buffer.byteLength(JSON.stringify(packet, null, 2)) < 65536);
    const packetText = JSON.stringify(packet);
    for (const privateValue of [plan.candidateLabel, plan.privateNonce, 'Guiding question:', '"cases"']) assert(!packetText.includes(privateValue));
    for (let i = 0; i < plan.cases.length; i++) {
      const row = plan.cases[i]; assert.equal(row.input.cases.length, 10);
      for (const hidden of row.input.cases.slice(2)) assert(!packet.questions[i].prompt.includes(JSON.stringify(hidden)));
    }
    const submission = submissionFor(plan, packet);
    const receipt = gradeExam(plan, packet, submission, NOW);
    assert.equal(receipt.passed, 12);
    assert.equal(receipt.total, 12);
    assert.deepEqual(receipt.evaluationCases, { passed: 120, total: 120 });
    assert.equal(receipt.certification, 'not_assessed');
    assert(receipt.results.every(q => q.publicPassed === 2 && q.hiddenPassed === 8));
    assert(!JSON.stringify(receipt).includes('"body"'));
    submission.results[0].answer = JSON.stringify({ body: 'return process.env' });
    submission.results[1].answer = JSON.stringify({ body: 'return 0 // 0' });
    const bad = gradeExam(plan, packet, submission, NOW);
    assert.equal(bad.passed, 10);
    assert.deepEqual(bad.evaluationCases, { passed: 100, total: 120 });
    assert.equal(bad.results[0].reason, 'invalid_program');
    assert.equal(bad.results[1].reason, 'program_runtime_error');
    assert.throws(() => gradeExam(plan, packet, submission, plan.expiresAt+1), /expired/);
    const altered = structuredClone(packet); altered.questions[0].prompt += 'changed';
    assert.throws(() => gradeExam(plan, altered, submission, NOW), /does not match/);
    const wrongVersion = { ...plan, version: PYTHON_EXAM_VERSION };
    assert.throws(() => examPacket(wrongVersion));
    const repeated = structuredClone(plan);
    repeated.cases[0].input.cases[1] = repeated.cases[0].input.cases[0];
    assert.throws(() => examPacket(repeated), /repeated construction exam case/);
    const huge = structuredClone(plan); huge.cases[0].input.cases[0].high = Number.MAX_SAFE_INTEGER;
    assert.throws(() => examPacket(huge), /invalid construction exam case/);
    const duplicateVariant = structuredClone(plan);
    const first = duplicateVariant.cases[0];
    duplicateVariant.cases.find(q => q.topic === first.topic && q.id !== first.id).input.variant = first.input.variant;
    assert.throws(() => examPacket(duplicateVariant), /unbalanced construction exam variants/);
  }
});

test('private construction exam reference solutions cross-check 480 trusted cases on CPython', t => {
  const probe = spawnSync('python3', ['-I', '-c', 'import sys; assert sys.version_info.major == 3'], { timeout: 5000 });
  if (probe.error?.code === 'ENOENT') return t.skip('optional Python 3 interpreter unavailable');
  assert.equal(probe.status, 0, probe.stderr?.toString());
  const rows = [];
  for (let round = 0; round < 4; round++) {
    const plan = createExam('python-control', NOW, CURRICULUM);
    for (const q of plan.cases) {
      const source = solution(q.topic, q.input.variant);
      const run = compileProgram(source);
      for (const input of q.input.cases) rows.push({ source, input, actual: run(input), expected: exam.expected(q.topic, q.input.variant, input) });
    }
  }
  const py = spawnSync('python3', ['-I', '-c', [
    'import json, sys',
    'for row in json.load(sys.stdin):',
    '    params = ", ".join(row["input"].keys())',
    '    code = "def solve(" + params + "):\\n" + "\\n".join("    " + line for line in row["source"].splitlines())',
    '    scope = {}',
    '    exec(code, scope)',
    '    got = scope["solve"](**row["input"])',
    '    if type(got) is not int or got != row["expected"] or got != row["actual"]:',
    '        raise AssertionError((row["input"], got, row["expected"], row["actual"]))',
    'print("ok")',
  ].join('\n')], { input: JSON.stringify(rows), encoding: 'utf8', timeout: 10000, maxBuffer: 65536 });
  assert.equal(rows.length, 480);
  assert.equal(py.status, 0, py.stderr || py.error?.message);
  assert.equal(py.stdout.trim(), 'ok');
});

test('private examiner CLI supports construction with one durable receipt and no raw submitted programs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'construction-exam-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = new URL('../scripts/private-exam.mjs', import.meta.url).pathname;
  const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args], { timeout: 10000 });
  const dir = join(root, 'exam');
  await run('create', dir, 'construction-fixture', CURRICULUM);
  const read = async name => JSON.parse(await readFile(join(dir, name), 'utf8'));
  const plan = await read('private-plan.json');
  const packet = await read('questions.json');
  const path = join(root, 'submission.json');
  await writeFile(path, JSON.stringify(submissionFor(plan, packet)));
  await run('score', dir, path);
  const receipt = await read('receipt.json');
  assert.equal(receipt.version, CONSTRUCTION_EXAM_VERSION);
  assert.equal(receipt.passed, 12);
  assert.equal(receipt.certification, 'not_assessed');
  assert(!JSON.stringify(receipt).includes('"body"'));
  await assert.rejects(run('score', dir, path), /already consumed/);
});
