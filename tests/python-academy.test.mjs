import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as practice from '../lib/academy/python-fundamentals.mjs';
import * as examiner from '../lib/evaluation/python-exam.mjs';
import { Academy } from '../lib/academy/index.mjs';
import { Store } from '../lib/store.mjs';
import { createApp } from '../server.mjs';
import { createExam, examPacket, gradeExam, EXAM_SCHEMA, EXAM_VERSION, PYTHON_EXAM_VERSION } from '../lib/evaluation/private-exam.mjs';
import { mockManagedGroq, MODEL } from './helpers/mock-managed-groq.mjs';

const OWNER = 'owner-python', CID = 'ada', TOPIC = 'python-variables', CURRICULUM = 'python-fundamentals';
const NOW = 1700000000000;
const reference = (topicId, data) => practice.expectedAnswer({ topicId, data });
const fixture = { base: 23, offset: 4, variant: 1, transfer: true };

async function setup(t, backend = 'json') {
  const dir = await mkdtemp(join(tmpdir(), 'python-academy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'state.' + backend));
  t.after(() => store.close());
  await store.load();
  await store.registerCitizen({ id: CID, name: 'Ada', owner: OWNER, role: 'builder', skills: {} });
  return { store, academy: new Academy(store) };
}

test('Python practice oracles handle negative division, branching, descending loops, calls, aliases and range repairs', () => {
  const cases = [
    ['python-variables', fixture, { q: -6, r: 1, x: -8 }],
    ['python-variables', { ...fixture, variant: 2 }, { q: -6, r: -1, x: -4 }],
    ['python-conditions', fixture, { qualified: true, result: 'other' }],
    ['python-conditions', { ...fixture, offset: 3 }, { qualified: true, result: 'high' }],
    ['python-conditions', { ...fixture, variant: 0 }, { qualified: false, result: 'near' }],
    ['python-loops', fixture, { total: 44, visited: [9, 7, 5] }],
    ['python-functions', fixture, { first: 28, second: 34 }],
    ['python-collections', fixture, { a: [23, 19, 31], b: [23, 27, 31, 35], subset: [27, 31] }],
    ['python-collections', { ...fixture, transfer: false }, { a: [23, 19, 31, 35], b: [23, 19, 31, 35], subset: [23, 19] }],
    ['python-debugging', fixture, { stop: 18, total: 105 }],
    ['python-debugging', { ...fixture, transfer: false }, { stop: 28, total: 125 }],
  ];
  for (const [topicId, data, expected] of cases) {
    assert.deepEqual(reference(topicId, data), expected);
    assert.deepEqual(practice.gradeQuestion({ topicId, data }, JSON.stringify(expected)), { pass: true, reason: 'exact_match' });
    assert.equal(practice.gradeQuestion({ topicId, data }, JSON.stringify({ ...expected, extra: true })).pass, false);
  }
  for (const answer of ['{"q":-6,"r":1,"x":-8,"q":-6}', '{"q":-6.0,"r":1,"x":-8}', '{"q":"-6","r":1,"x":-8}', 'q=-6', '{"q":-6,"r":1,"x":-8,"__proto__":{}}']) {
    assert.equal(practice.gradeQuestion({ topicId: TOPIC, data: fixture }, answer).pass, false);
  }
});

test('each Python topic generates distinct questions, fresh transfer, and no embedded answer object', () => {
  for (const { id } of practice.TOPICS) {
    const hashes = new Set();
    for (let seq = 1; seq <= 90; seq++) {
      const phase = ['diagnostic', 'practice', 'transfer'][seq % 3];
      const q = practice.makeQuestion(id, phase, seq);
      assert(!hashes.has(q.promptHash));
      hashes.add(q.promptHash);
      assert(q.prompt.includes(practice.exercise(id, q.data).code));
      assert.equal(q.prompt.includes('Guiding question:'), phase === 'practice');
      assert.equal(Object.hasOwn(q, 'expected'), false);
      assert.equal(practice.gradeQuestion(q, JSON.stringify(practice.expectedAnswer(q))).pass, true);
    }
  }
  assert.throws(() => practice.makeQuestion(TOPIC, 'practice', 10001));
  assert.throws(() => practice.makeQuestion('bogus', 'practice', 1));
});

// Optional interpreter cross-check, not an application dependency. Only
// repository-authored deterministic templates are run here, never a learner's
// answer or supplied code. One isolated interpreter process validates all cases.
test('fixed Python practice and independent exam templates match actual CPython execution', t => {
  const probe = spawnSync('python3', ['-I', '-c', 'import sys; assert sys.version_info.major == 3'], { timeout: 5000 });
  if (probe.error?.code === 'ENOENT') return t.skip('optional Python 3 interpreter unavailable');
  assert.equal(probe.status, 0, probe.stderr?.toString());
  const rows = [];
  for (const { id } of practice.TOPICS) {
    for (const base of [20, 23, 110, 117]) for (const offset of [2, 3, 8]) for (const variant of [0, 1, 2, 3]) for (const transfer of [false, true]) {
      const data = { base, offset, variant, transfer };
      const target = reference(id, data);
      let { code, keys } = practice.exercise(id, data);
      if (id === 'python-debugging') {
        // Substitute only the intended integer in the trusted fixed template.
        code = code.replace(/range\((-?\d+), -?\d+, (-?\d+)\)/, (_, a, step) => 'range(' + a + ', ' + target.stop + ', ' + step + ')') + '\nstop = ' + target.stop;
      }
      rows.push({ label: id + JSON.stringify(data), code, keys, target });
    }
  }
  for (const topic of examiner.TOPICS) for (const base of [100000, 100001, 100003, 80999999]) for (let variant = 0; variant < 4; variant++) {
    const data = { base, variant };
    const target = examiner.expected(topic, data);
    let { code, keys } = examiner.exercise(topic, data);
    if (topic === 'py-repair') code = code.replace(/range\(\d+, len\(items\)\)/, 'range(' + target.start + ', len(items))') + '\nstart = ' + target.start;
    rows.push({ label: topic + JSON.stringify(data), code, keys, target });
  }
  const py = spawnSync('python3', ['-I', '-c', [
    'import json, sys',
    'for row in json.load(sys.stdin):',
    '    scope = {}',
    '    exec(row["code"], scope)',
    '    result = {key: scope[key] for key in row["keys"]}',
    '    if result != row["target"] or json.dumps(result, sort_keys=True) != json.dumps(row["target"], sort_keys=True):',
    '        raise AssertionError((row["label"], result, row["target"]))',
    'print("ok")',
  ].join('\n')], { input: JSON.stringify(rows), encoding: 'utf8', timeout: 10000, maxBuffer: 65536 });
  assert.equal(rows.length, 672);
  assert.equal(py.status, 0, py.stderr || py.error?.message);
  assert.equal(py.stdout.trim(), 'ok');
});

for (const backend of ['json', 'sqlite']) {
  test('Python practice progresses, reopens, retains earlier binary search progress and isolates tracks: ' + backend, async t => {
    const { store, academy } = await setup(t, backend);
    const binary = await academy.start(OWNER, CID, 'search-trace');
    const initial = await academy.overview(OWNER, CID, 'manual', CURRICULUM);
    assert.equal(initial.topics.length, 6);
    assert.equal(initial.curricula.length, 3);
    assert.equal(initial.curriculumVersion, practice.CURRICULUM_VERSION);
    assert.equal((await academy.overview(OWNER, CID)).topics.length, 4);
    let progress = await academy.start(OWNER, CID, TOPIC);
    assert.equal(progress.question.phase, 'diagnostic');
    const failed = await academy.submit(OWNER, CID, TOPIC, progress.question.id, '{}');
    assert.equal(failed.progress.practiceLevel, 1);
    progress = await academy.start(OWNER, CID, TOPIC);
    assert.match(progress.question.prompt, /Guiding question:/);
    await store.close();
    const reopened = new Store(store.path);
    t.after(() => reopened.close());
    await reopened.load();
    const resumed = new Academy(reopened);
    assert.deepEqual((await resumed.start(OWNER, CID, TOPIC)).question, progress.question);
    assert.deepEqual((await resumed.start(OWNER, CID, 'search-trace')).question, binary.question);
    await assert.rejects(resumed.start('other', CID, TOPIC), { status: 404 });
    await assert.rejects(resumed.submit(OWNER, CID, TOPIC, binary.question.id, '{}'), { status: 409 });
    await assert.rejects(resumed.overview(OWNER, CID, 'manual', '__proto__'), { status: 404 });
    const model = await resumed.start(OWNER, CID, TOPIC, 'model');
    assert.equal(model.practiceLevel, 0);
    assert.notEqual(model.question.id, progress.question.id);
    for (const level of [2, 4, 5]) {
      const q = await resumed.start(OWNER, CID, TOPIC);
      const answer = JSON.stringify(practice.expectedAnswer(reopened.getAcademyProgress(CID, TOPIC).pending));
      const graded = await resumed.submit(OWNER, CID, TOPIC, q.question.id, answer);
      assert.equal(graded.progress.practiceLevel, level);
      assert.equal(graded.progress.certification, 'not_assessed');
      assert.equal(graded.result.graderVersion, practice.GRADER_VERSION);
      assert.equal((await resumed.submit(OWNER, CID, TOPIC, q.question.id, answer)).replay, true);
    }
    assert.equal((await resumed.start(OWNER, CID, TOPIC)).question, null);
    assert.equal((await resumed.start(OWNER, CID, TOPIC, 'model')).attempts, 0);
    assert.deepEqual(reopened.getCitizen(CID).skills, {});
    assert.deepEqual(reopened.listCompetenceAssessments(), []);
    assert.equal(reopened.data.memories.length, 0);
  });
}

test('HTTP selects versioned curricula and model practice uses governed synthetic prompts', async t => {
  const { store } = await setup(t);
  const { server } = await createApp({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/citizens/' + CID + '/academy';
  const realFetch = globalThis.fetch;
  let calls = 0;
  mockManagedGroq(t, (_, init) => {
    calls++;
    const req = JSON.parse(init.body);
    const q = store.getAcademyProgress(CID, TOPIC, 'model').pending;
    assert.equal(req.messages[1].content, q.prompt);
    assert.match(req.messages[0].content, /specified programming concept/);
    assert(!req.messages[0].content.includes('binary search'));
    assert.equal(req.tools, undefined);
    const answer = JSON.stringify(practice.expectedAnswer(q));
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const get = (path, owner = OWNER) => realFetch(url + path, { headers: { 'x-village-user': owner } });
  const post = (path, body, owner = OWNER) => realFetch(url + path, { method: 'POST', headers: { 'x-village-user': owner, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await (await get('')).json()).curriculumId, 'binary-search');
  assert.equal((await (await get('?curriculum=' + CURRICULUM)).json()).topics.length, 6);
  assert.equal((await get('?curriculum=undefined')).status, 404);
  assert.equal((await get('?curriculum=' + CURRICULUM, 'other')).status, 404);
  assert.equal((await (await get('/model?curriculum=' + CURRICULUM)).json()).track, 'model');
  const q = await (await post('/model/' + TOPIC + '/start', {})).json();
  assert.equal(calls, 0);
  assert.equal((await post('/model/' + TOPIC + '/attempt', { questionId: q.question.id, answer: '{}' })).status, 422);
  assert.equal((await post('/model/' + TOPIC + '/attempt', { questionId: q.question.id }, 'other')).status, 404);
  const r = await (await post('/model/' + TOPIC + '/attempt', { questionId: q.question.id })).json();
  assert.equal(r.result.pass, true);
  assert.equal(r.result.graderVersion, practice.GRADER_VERSION);
  assert.equal(r.result.provenance.model, MODEL);
  assert.equal(r.progress.certification, 'not_assessed');
  assert.equal(calls, 1);
  assert.equal((await (await post('/model/' + TOPIC + '/attempt', { questionId: q.question.id })).json()).replay, true);
  assert.equal(calls, 1);
  const manual = await (await post('/' + TOPIC + '/start', {})).json();
  const result = await (await post('/' + TOPIC + '/submit', { questionId: manual.question.id, answer: '{}' })).json();
  assert.equal(result.progress.practiceLevel, 1);
  assert.equal(store.getAcademyProgress(CID, TOPIC, 'model').attempts, 1);
});

function submissionFor(plan, packet) {
  return { schema: EXAM_SCHEMA + '/submission', examId: plan.examId, planHash: packet.planHash,
    results: packet.questions.map((q, i) => ({ id: q.id, promptHash: q.promptHash, answer: JSON.stringify(examiner.expected(plan.cases[i].topic, plan.cases[i].input)) })) };
}

test('private Python exam has 24 independent questions, strict versions, balanced variants, and no certification', () => {
  const hashes = new Set();
  for (let i = 0; i < 32; i++) {
    const plan = createExam('synthetic-python', NOW, CURRICULUM);
    const packet = examPacket(plan);
    assert.equal(plan.version, PYTHON_EXAM_VERSION);
    assert.equal(packet.questions.length, 24);
    assert(!hashes.has(packet.planHash)); hashes.add(packet.planHash);
    assert.equal(new Set(packet.questions.map(q => q.prompt)).size, 24);
    for (const topic of examiner.TOPICS) assert.deepEqual(plan.cases.filter(q => q.topic === topic).map(q => q.input.variant).sort(), [0, 1, 2, 3]);
    const raw = JSON.stringify(packet);
    for (const forbidden of [plan.candidateLabel, plan.privateNonce, 'Guiding question:', '"expected"']) assert(!raw.includes(forbidden));
    const submission = submissionFor(plan, packet);
    const receipt = gradeExam(plan, packet, submission, NOW);
    assert.equal(receipt.version, PYTHON_EXAM_VERSION);
    assert.equal(receipt.passed, 24);
    assert.equal(receipt.total, 24);
    assert.equal(receipt.certification, 'not_assessed');
    assert.equal(receipt.identity, 'externally_supplied_answers_not_attested');
    submission.results[0].answer = '{}';
    submission.results[1].answer = '{"x":1,"x":2}';
    assert.equal(gradeExam(plan, packet, submission, NOW).passed, 22);
    assert.throws(() => gradeExam(plan, packet, submission, plan.expiresAt + 1), /expired/);
    const edited = structuredClone(plan);
    edited.cases[0].input.variant = 4;
    assert.throws(() => examPacket(edited), /invalid Python exam input/);
    const wrongVersion = { ...plan, version: EXAM_VERSION };
    assert.throws(() => examPacket(wrongVersion));
    const mismatched = structuredClone(packet); mismatched.version = EXAM_VERSION;
    assert.throws(() => gradeExam(plan, mismatched, submission, NOW), /does not match/);
    const duplicate = structuredClone(plan);
    const first = duplicate.cases[0];
    const other = duplicate.cases.find(q => q.topic === first.topic && q.id !== first.id);
    other.input.variant = first.input.variant;
    assert.throws(() => examPacket(duplicate), /unbalanced Python exam variants/);
  }
  assert.throws(() => createExam('fixture', NOW, 'unknown'), /unknown private exam curriculum/);
  assert.equal(createExam('fixture', NOW).version, EXAM_VERSION);
});

test('private exam CLI creates and scores Python once with backward-compatible commands', async t => {
  const root = await mkdtemp(join(tmpdir(), 'python-exam-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = new URL('../scripts/private-exam.mjs', import.meta.url).pathname;
  const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args], { timeout: 10000 });
  const dir = join(root, 'exam');
  await run('create', dir, 'python-fixture', CURRICULUM);
  const read = async name => JSON.parse(await readFile(join(dir, name), 'utf8'));
  const plan = await read('private-plan.json');
  const packet = await read('questions.json');
  const path = join(root, 'submission.json');
  await writeFile(path, JSON.stringify(submissionFor(plan, packet)));
  await run('score', dir, path);
  const receipt = await read('receipt.json');
  assert.equal(receipt.passed, 24);
  assert.equal(receipt.version, PYTHON_EXAM_VERSION);
  assert.equal(receipt.certification, 'not_assessed');
  await assert.rejects(run('score', dir, path), /already consumed/);
});
