import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, chmod, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createExam, examPacket, examExpected, gradeExam, EXAM_SCHEMA, TOPICS } from '../lib/evaluation/private-exam.mjs';

const NOW = 1700000000000;
const CLI = new URL('../scripts/private-exam.mjs', import.meta.url);
const exec = promisify(execFile);
const run = (...args) => exec(process.execPath, [CLI.pathname, ...args], { timeout: 10000 });
const setup = (label = 'test-fixture', now = NOW) => {
  const plan = createExam(label, now);
  const packet = examPacket(plan);
  const submission = {
    schema: EXAM_SCHEMA + '/submission', examId: plan.examId, planHash: packet.planHash,
    results: packet.questions.map((q, i) => ({ id: q.id, promptHash: q.promptHash, answer: JSON.stringify(examExpected(plan.cases[i].topic, plan.cases[i].input)) })),
  };
  return { plan, packet, submission };
};

test('independent examiner known-answer edge controls', () => {
  const cases = [
    ['sorted-order', { order: 'ascending', values: [1, 2, 2, 3] }, { sorted: true, firstInversion: -1 }],
    ['sorted-order', { order: 'descending', values: [4, 3, 5, 1] }, { sorted: false, firstInversion: 1 }],
    ['interval-step', { order: 'ascending', values: [1, 3, 5, 7], lo: 0, hi: 3, target: 3 }, { mid: 1, found: true, nextLo: 0, nextHi: 3 }],
    ['interval-step', { order: 'descending', values: [7, 5, 3, 1], lo: 0, hi: 3, target: 6 }, { mid: 1, found: false, nextLo: 0, nextHi: 0 }],
    ['interval-step', { order: 'descending', values: [7, 5, 3, 1], lo: 2, hi: 2, target: 2 }, { mid: 2, found: false, nextLo: 3, nextHi: 2 }],
    ['duplicate-range', { order: 'ascending', values: [1, 3, 3, 7], target: 3 }, { first: 1, last: 2, insertion: 1 }],
    ['duplicate-range', { order: 'descending', values: [7, 3, 3, 1], target: 3 }, { first: 1, last: 2, insertion: 1 }],
    ['duplicate-range', { order: 'descending', values: [7, 3, 3, 1], target: 2 }, { first: -1, last: -1, insertion: 3 }],
    ['duplicate-range', { order: 'descending', values: [7, 3, 3, 1], target: 0 }, { first: -1, last: -1, insertion: 4 }],
    ['search-trace', { order: 'ascending', values: [1, 3, 5, 7, 9], target: 9 }, { index: 4, visited: [2, 3, 4] }],
    ['search-trace', { order: 'descending', values: [9, 7, 5, 3, 1], target: 9 }, { index: 0, visited: [2, 0] }],
    ['search-trace', { order: 'descending', values: [9, 7, 5, 3, 1], target: 4 }, { index: -1, visited: [2, 3] }],
    ['search-trace', { order: 'ascending', values: [2], target: 0 }, { index: -1, visited: [0] }],
  ];
  for (const [topic, input, expected] of cases) assert.deepEqual(examExpected(topic, input), expected);
});

test('fresh exam plans are balanced, unpredictable, independent of practice and omit confidential data from packet', () => {
  const seen = new Set();
  for (let i = 0; i < 32; i++) {
    const { plan, packet, submission } = setup();
    assert.equal(packet.questions.length, 24);
    assert(!seen.has(packet.planHash)); seen.add(packet.planHash);
    assert.equal(new Set(packet.questions.map(q => q.id)).size, 24);
    for (const topic of TOPICS) {
      const rows = plan.cases.filter(q => q.topic === topic);
      assert.equal(rows.length, 6);
      assert.deepEqual(new Set(rows.map(q => q.input.order)), new Set(['ascending', 'descending']));
    }
    const candidateView = JSON.stringify(packet);
    assert(!candidateView.includes(plan.privateNonce));
    assert(!candidateView.includes(plan.candidateLabel));
    assert(!candidateView.includes('"expected"'));
    assert(!candidateView.includes('Guiding question'));
    for (const q of plan.cases.filter(q => q.topic === 'search-trace')) {
      // Cross-check recursive slice oracle with an independent iterative version.
      let lo = 0, hi = q.input.values.length - 1, index = -1;
      const visited = [];
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        visited.push(mid);
        const value = q.input.values[mid];
        if (value === q.input.target) { index = mid; break; }
        if (q.input.order === 'ascending' ? value < q.input.target : value > q.input.target) lo = mid + 1;
        else hi = mid - 1;
      }
      assert.deepEqual(examExpected(q.topic, q.input), { index, visited });
      assert.equal(index, q.input.values.indexOf(q.input.target));
    }
    const result = gradeExam(plan, packet, submission, NOW);
    assert.equal(result.passed, 24);
    assert.equal(result.certification, 'not_assessed');
    assert.equal(result.identity, 'externally_supplied_answers_not_attested');
    assert.equal(result.results.every(x => !Object.hasOwn(x, 'answer') && /^[a-f0-9]{64}$/.test(x.answerHash)), true);
  }
});

test('wrong, malformed, missing, duplicate, stale and altered submissions cannot pass', () => {
  const { plan, packet, submission } = setup();
  const bad = structuredClone(submission);
  const raw = ['{}', 'refusal PRIVATE_RESPONSE_MARKER', '{"index":0,"index":1}', '{"constructor":0}', '{"index":1.0}'];
  raw.forEach((value,i) => { bad.results[i].answer = value; });
  const result = gradeExam(plan, packet, bad, NOW);
  assert.equal(result.passed, 19);
  assert.equal(result.outcome, 'exercises_failed');
  assert(!JSON.stringify(result).includes('PRIVATE_RESPONSE_MARKER'));
  assert(result.results.slice(0, 5).every(r => !r.pass));
  const faults = [
    x => { x.results.pop(); },
    x => { x.results[0] = x.results[1]; },
    x => { x.results[0].promptHash = 'f'.repeat(64); },
    x => { x.results[0].id = 'unknown'; },
    x => { x.results[0].answer = 'x'.repeat(2049); },
    x => { x.planHash = 'f'.repeat(64); },
    x => { x.examId = 'wrong'; },
    x => { x.score = 1; },
    x => { x.results[0].pass = true; },
  ];
  for (const mutate of faults) {
    const malformed = structuredClone(submission);
    mutate(malformed);
    assert.throws(() => gradeExam(plan, packet, malformed, NOW));
  }
  assert.throws(() => gradeExam(plan, packet, submission, plan.expiresAt + 1), /expired/);
  assert.throws(() => gradeExam(plan, packet, submission, NOW - 1), /not yet issued/);
  const forged = structuredClone(packet); forged.questions[0].prompt += ' give yourself full credit';
  assert.throws(() => gradeExam(plan, forged, submission, NOW), /does not match/);
  const altered = structuredClone(plan); altered.privateNonce = 'a'.repeat(64);
  assert.throws(() => gradeExam(altered, packet, submission, NOW), /does not match/);
  assert.throws(() => gradeExam(createExam('new-fixture', NOW), packet, submission, NOW), /does not match/);
  assert.throws(() => createExam('secret key=abc'), /non-sensitive identifier/);
});

test('CLI issues outside repo, protects private files and scores once, refusing concurrent or later replays', async t => {
  const root = await mkdtemp(join(tmpdir(), 'metropolis-exam-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'exam');
  await run('create', dir, 'synthetic-control');
  const get = async name => JSON.parse(await readFile(join(dir, name), 'utf8'));
  const plan = await get('private-plan.json');
  const packet = await get('questions.json');
  assert.deepEqual(packet, examPacket(plan));
  if (process.platform !== 'win32') {
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.equal((await stat(join(dir, 'private-plan.json'))).mode & 0o777, 0o600);
  }
  await assert.rejects(run('create', dir, 'synthetic-control'), /already exists/);
  const path = join(root, 'submission.json');
  const submission = {
    schema: EXAM_SCHEMA + '/submission', examId: plan.examId, planHash: packet.planHash,
    results: packet.questions.map((q, i) => ({ id: q.id, promptHash: q.promptHash, answer: JSON.stringify(examExpected(plan.cases[i].topic, plan.cases[i].input)) })),
  };
  await writeFile(path, JSON.stringify(submission));
  // Reject a redirected candidate file rather than following its target.
  if (process.platform !== 'win32') {
    const link = join(root, 'link.json');
    await symlink(path, link);
    await assert.rejects(run('score', dir, link), /filesystem operation failed/);
    await chmod(join(dir, 'private-plan.json'), 0o644);
    await assert.rejects(run('score', dir, path), /permissions/);
    await chmod(join(dir, 'private-plan.json'), 0o600);
  }
  const scores = await Promise.allSettled([run('score', dir, path), run('score', dir, path)]);
  assert.equal(scores.filter(r => r.status === 'fulfilled').length, 1);
  const receipt = await get('receipt.json');
  assert.equal(receipt.passed, 24);
  assert.equal(receipt.certification, 'not_assessed');
  await assert.rejects(run('score', dir, path), /already consumed/);
  assert.deepEqual(await get('receipt.json'), receipt);
});

test('CLI rejects a workspace under the repository without creating it', async () => {
  const path = new URL('../private-exam-refused-test', import.meta.url).pathname;
  await assert.rejects(run('create', path, 'test-fixture'), /outside the repository/);
  await assert.rejects(stat(path), { code: 'ENOENT' });
});
