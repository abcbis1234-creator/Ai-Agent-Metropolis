import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Academy } from '../lib/academy/index.mjs';
import { TOPICS, makeQuestion, gradeQuestion, expectedAnswer } from '../lib/academy/binary-search.mjs';
import { Store, SCHEMA_VERSION } from '../lib/store.mjs';
import { createApp } from '../server.mjs';

const OWNER = 'owner-a';
const CID = 'ada';
const TOPIC = 'search-trace';
const citizen = { id: CID, name: 'Ada', role: 'builder', owner: OWNER, skills: {}, status: 'active' };

async function setup(t, backend = 'json') {
  const dir = await mkdtemp(join(tmpdir(), 'academy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'state.' + backend));
  t.after(() => store.close());
  await store.load();
  await store.registerCitizen(citizen);
  return { store, academy: new Academy(store) };
}

// Independent known inputs check the exact evaluator, including edges.
test('binary search rubric handles duplicates, midpoint exclusions and terminal cases', () => {
  const fixtures = [
    ['sorted-input', { values: [1, 2, 2, 4] }, { sorted: true, firstInversion: -1 }],
    ['sorted-input', { values: [1, 5, 3, 2] }, { sorted: false, firstInversion: 1 }],
    ['interval-update', { values: [1, 3, 5, 7], lo: 0, hi: 3, target: 2 }, { mid: 1, nextLo: 0, nextHi: 0 }],
    ['interval-update', { values: [1, 3, 5, 7], lo: 1, hi: 3, target: 6 }, { mid: 2, nextLo: 3, nextHi: 3 }],
    ['lower-bound', { values: [2, 4, 4, 6], target: 4 }, { index: 1 }],
    ['lower-bound', { values: [2, 4, 4, 6], target: 7 }, { index: 4 }],
    ['lower-bound', { values: [2, 4, 4, 6], target: 1 }, { index: 0 }],
    ['search-trace', { values: [1, 3, 5, 7, 9], target: 9 }, { index: 4, visited: [2, 3, 4] }],
    ['search-trace', { values: [1, 3, 5, 7, 9], target: 0 }, { index: -1, visited: [2, 0] }],
    ['search-trace', { values: [1, 3, 5, 7, 9], target: 6 }, { index: -1, visited: [2, 3] }],
    ['search-trace', { values: [4], target: 4 }, { index: 0, visited: [0] }],
  ];
  for (const [topicId, data, expected] of fixtures) {
    const question = { topicId, data };
    assert.deepEqual(expectedAnswer(question), expected);
    assert.deepEqual(gradeQuestion(question, JSON.stringify(expected)), { pass: true, reason: 'exact_match' });
    assert.equal(gradeQuestion(question, JSON.stringify({ ...expected, extra: true })).pass, false);
  }
  const q = { topicId: 'lower-bound', data: { values: [1, 3], target: 2 } };
  for (const raw of ['{"index":1,"index":1}', '{"index":1.0}', '{"index":"1"}', '{"index":0}', '{"index":1,"__proto__":{}}', 'I think it is 1']) {
    assert.equal(gradeQuestion(q, raw).pass, false, raw);
  }
});

test('generated inputs are fresh and valid across every phase and topic', () => {
  for (const { id } of TOPICS) {
    const hashes = new Set();
    for (let seq = 1; seq <= 90; seq++) {
      const phase = ['diagnostic', 'practice', 'transfer'][seq % 3];
      const q = makeQuestion(id, phase, seq);
      assert.equal(hashes.has(q.promptHash), false);
      hashes.add(q.promptHash);
      assert.equal(q.prompt.includes('Guiding question:'), phase === 'practice');
      assert(!Object.hasOwn(q, 'expected'));
      const { values, target } = q.data;
      if (id !== 'sorted-input') assert(values.every((v, i) => i === 0 || v >= values[i - 1]));
      if (id === 'interval-update') assert.notEqual(values[Math.floor((q.data.lo + q.data.hi) / 2)], target);
      if (id === 'search-trace') assert.equal(expectedAnswer(q).index, values.indexOf(target));
      assert.equal(gradeQuestion(q, JSON.stringify(expectedAnswer(q))).pass, true);
    }
  }
});

const answerFor = (store, topic = TOPIC) => JSON.stringify(expectedAnswer(store.getAcademyProgress(CID, topic).pending));

test('wrong diagnostic triggers Socratic practice; transfer failure resets; two fresh successes complete practice only', async t => {
  const { store, academy } = await setup(t);
  const initial = await academy.overview(OWNER, CID);
  assert.equal(initial.topics.length, 4);
  assert(initial.topics.every(x => x.practiceLevel === 0 && x.question === null));
  let p = await academy.start(OWNER, CID, TOPIC);
  assert.equal(p.question.phase, 'diagnostic');
  assert.equal(p.question.prompt.includes('Guiding question:'), false);
  let result = await academy.submit(OWNER, CID, TOPIC, p.question.id, '{}');
  assert.equal(result.progress.practiceLevel, 1);
  assert.match(result.result.feedback, /Track lo/);
  p = await academy.start(OWNER, CID, TOPIC);
  assert.equal(p.question.phase, 'practice');
  assert.match(p.question.prompt, /Guiding question:/);
  result = await academy.submit(OWNER, CID, TOPIC, p.question.id, answerFor(store));
  assert.equal(result.progress.practiceLevel, 2);
  p = await academy.start(OWNER, CID, TOPIC);
  assert.equal(p.question.phase, 'transfer');
  assert(!p.question.prompt.includes('Guiding question:'));
  result = await academy.submit(OWNER, CID, TOPIC, p.question.id, answerFor(store));
  assert.equal(result.progress.practiceLevel, 4);
  p = await academy.start(OWNER, CID, TOPIC);
  result = await academy.submit(OWNER, CID, TOPIC, p.question.id, '{}');
  assert.equal(result.progress.transferStreak, 0);
  assert.equal(result.progress.phase, 'practice');
  for (const level of [2, 4, 5]) {
    p = await academy.start(OWNER, CID, TOPIC);
    result = await academy.submit(OWNER, CID, TOPIC, p.question.id, answerFor(store));
    assert.equal(result.progress.practiceLevel, level);
  }
  assert.equal(result.progress.phase, 'practice_complete');
  assert.equal(result.progress.certification, 'not_assessed');
  assert.equal((await academy.start(OWNER, CID, TOPIC)).question, null);
  assert.deepEqual(store.getCitizen(CID).skills, {});
  assert.deepEqual(store.listCompetenceAssessments(), []);
  assert.equal(store.data.memories.length, 0);
});

for (const backend of ['json', 'sqlite']) {
  test('pending question and answered result persist across reopen: ' + backend, async t => {
    const { store, academy } = await setup(t, backend);
    const started = await academy.start(OWNER, CID, TOPIC);
    const answer = answerFor(store);
    await store.close();
    const reopened = new Store(store.path);
    t.after(() => reopened.close());
    await reopened.load();
    const resumed = new Academy(reopened);
    assert.deepEqual((await resumed.start(OWNER, CID, TOPIC)).question, started.question);
    assert.equal((await resumed.submit(OWNER, CID, TOPIC, started.question.id, answer)).progress.attempts, 1);
    await reopened.close();
    const second = new Store(store.path);
    t.after(() => second.close());
    await second.load();
    const replay = await new Academy(second).submit(OWNER, CID, TOPIC, started.question.id, answer);
    assert.equal(replay.replay, true);
    assert.equal(replay.progress.attempts, 1);
    assert(!JSON.stringify(second.data.academyProgress).includes('"answer":'));
  });
}

test('simultaneous start and submit are serialized and never double-credit an answer', async t => {
  const { store, academy } = await setup(t);
  const [a, b] = await Promise.all([academy.start(OWNER, CID, TOPIC), academy.start(OWNER, CID, TOPIC)]);
  assert.deepEqual(a, b);
  const answer = answerFor(store);
  const results = await Promise.all([
    academy.submit(OWNER, CID, TOPIC, a.question.id, answer),
    academy.submit(OWNER, CID, TOPIC, a.question.id, answer),
  ]);
  assert.deepEqual(results.map(r => r.replay), [false, true]);
  assert(results.every(r => r.progress.attempts === 1));
  await assert.rejects(academy.submit(OWNER, CID, TOPIC, a.question.id, '{}'), { status: 409 });
  await assert.rejects(academy.submit(OWNER, CID, TOPIC, 'stale', answer), { status: 409 });
  assert.equal((await academy.overview(OWNER, CID)).topics.find(t => t.id === TOPIC).attempts, 1);
});

test('ownership, unknown topics and input bounds fail closed', async t => {
  const { academy } = await setup(t);
  await assert.rejects(academy.overview('other-owner', CID), { status: 404 });
  await assert.rejects(academy.start('other-owner', CID, TOPIC), { status: 404 });
  await assert.rejects(academy.start(OWNER, CID, '__proto__'), { status: 404 });
  const a = await academy.start(OWNER, CID, TOPIC);
  await assert.rejects(academy.submit('other-owner', CID, TOPIC, a.question.id, '{}'), { status: 404 });
  await assert.rejects(academy.submit(OWNER, CID, TOPIC, a.question.id, 'x'.repeat(4097)), { status: 422 });
  assert.equal((await academy.start(OWNER, CID, TOPIC)).attempts, 0);
});

test('storage failure fails closed rather than returning successful practice', async t => {
  const { store, academy } = await setup(t);
  const started = await academy.start(OWNER, CID, TOPIC);
  const answer = answerFor(store);
  store.save = async () => { throw Error('simulated disk failure'); };
  await assert.rejects(academy.submit(OWNER, CID, TOPIC, started.question.id, answer), { status: 503 });
  assert.equal(store.getAcademyProgress(CID, TOPIC).attempts, 0);
  await assert.rejects(academy.overview(OWNER, CID), { status: 503 });
});

test('v7 snapshot migrates without changing citizen or signed competence records', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'academy-migration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'state.json');
  const old = { version: 7, citizens: { [CID]: citizen }, competenceAssessments: [{ assessmentId: 'legacy' }] };
  await writeFile(path, JSON.stringify(old));
  const store = new Store(path);
  await store.load();
  assert.equal(store.version, SCHEMA_VERSION);
  assert.deepEqual(store.getCitizen(CID), citizen);
  assert.deepEqual(store.data.competenceAssessments, old.competenceAssessments);
  assert.deepEqual(store.data.academyProgress, {});
});

test('HTTP Academy supports real start, submit, recovery, isolation, and rejects certification fields', async t => {
  const { store } = await setup(t);
  const { server } = await createApp({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = base + '/api/citizens/ada/academy';
  const get = (endpoint, owner = OWNER) => fetch(endpoint, { headers: { 'x-village-user': owner } });
  const post = (action, body, owner = OWNER) => fetch(url + '/' + TOPIC + '/' + action, {
    method: 'POST', headers: { 'x-village-user': owner, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await get(url, 'different-owner')).status, 404);
  assert.equal((await post('start', {}, 'different-owner')).status, 404);
  assert.equal((await post('start', { level: 5 })).status, 422);
  const start = await post('start', {});
  assert.equal(start.status, 200);
  const started = await start.json();
  assert.equal((await get(url)).status, 200);
  const answer = answerFor(store);
  assert.equal((await post('submit', { questionId: started.question.id, answer, certified: true })).status, 422);
  assert.equal((await post('submit', { questionId: started.question.id, answer }, 'different-owner')).status, 404);
  const response = await post('submit', { questionId: started.question.id, answer });
  assert.equal(response.status, 200);
  const progress = (await response.json()).progress;
  assert.equal(progress.practiceLevel, 3);
  assert.equal(progress.certification, 'not_assessed');
  assert.equal((await post('submit', { questionId: started.question.id, answer: '{}' })).status, 409);
  assert.equal((await get(url)).status, 200);
  assert.deepEqual(store.listCompetenceAssessments(), []);
});
