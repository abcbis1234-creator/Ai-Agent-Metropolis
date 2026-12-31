import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Academy } from '../lib/academy/index.mjs';
import { expectedAnswer } from '../lib/academy/binary-search.mjs';
import { Store } from '../lib/store.mjs';
import { createApp } from '../server.mjs';
import { mockManagedGroq, MODEL } from './helpers/mock-managed-groq.mjs';

const OWNER = 'owner', CID = 'ada', TOPIC = 'search-trace';
async function setup(t, backend = 'json') {
  const dir = await mkdtemp(join(tmpdir(), 'academy-model-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'state.' + backend));
  t.after(() => store.close());
  await store.load();
  await store.registerCitizen({ id: CID, name: 'Ada', owner: OWNER, role: 'builder', skills: {} });
  return { store, academy: new Academy(store) };
}
const state = store => store.getAcademyProgress(CID, TOPIC, 'model');
const start = academy => academy.start(OWNER, CID, TOPIC, 'model');
const attempt = (academy, id, options) => academy.attemptModel(OWNER, CID, TOPIC, id, options);
function response(answer, reason = 'stop', done = true) {
  return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: reason }] }) + '\n\n' + (done ? 'data: [DONE]\n\n' : ''), { headers: { 'content-type': 'text/event-stream' } });
}

for (const backend of ['json', 'sqlite']) {
  test('model answers pass independently, replay safely, survive reopen; manual lane is isolated: ' + backend, async t => {
    const { store, academy } = await setup(t, backend);
    let count = 0;
    mockManagedGroq(t, (_, init) => {
      count++;
      const body = JSON.parse(init.body);
      const record = state(store);
      assert.equal(record.modelAttempt.status, 'in_flight');
      assert.equal(body.messages.length, 2);
      assert.equal(body.messages[1].content, record.pending.prompt);
      assert.equal(body.max_tokens, 512);
      assert.equal(body.tools, undefined);
      return response(JSON.stringify(expectedAnswer(record.pending)));
    });
    let lastId;
    for (const level of [3, 4, 5]) {
      const q = await start(academy);
      lastId = q.question.id;
      await assert.rejects(academy.submit(OWNER, CID, TOPIC, lastId, '{}'), { status: 409 });
      const result = await attempt(academy, lastId);
      assert.equal(result.progress.practiceLevel, level);
      assert.equal(result.result.provenance.provider, 'groq');
      assert.equal(result.result.provenance.model, MODEL);
      assert.equal(result.result.provenance.modelIdentity, 'requested_not_attested');
      assert.equal(result.progress.certification, 'not_assessed');
      assert.equal((await attempt(academy, lastId)).replay, true);
    }
    assert.equal(count, 3);
    const manual = await academy.overview(OWNER, CID);
    assert.equal(manual.topics.find(x => x.id === TOPIC).attempts, 0);
    assert.deepEqual(store.getCitizen(CID).skills, {});
    assert.deepEqual(store.listCompetenceAssessments(), []);
    assert.equal(store.data.memories.length, 0);
    assert(!JSON.stringify(store.data.academyProgress).includes('"answer":'));
    await store.close();
    const reopened = new Store(store.path);
    t.after(() => reopened.close());
    await reopened.load();
    assert.equal((await attempt(new Academy(reopened), lastId)).replay, true);
    assert.equal(count, 3);
  });
}

test('wrong complete answer is graded; partial, length and unknown terminal are not graded; fresh question after discard', async t => {
  const { store, academy } = await setup(t);
  let mode = 'wrong';
  mockManagedGroq(t, () => {
    if (mode === 'wrong') return response('{}');
    if (mode === 'partial') return response('{"index":', 'stop', false);
    if (mode === 'length') return response('{}', 'length');
    if (mode === 'oversized') return response('x'.repeat(5000));
    return response('{}', null);
  });
  const first = await start(academy);
  const wrong = await attempt(academy, first.question.id);
  assert.equal(wrong.result.pass, false);
  assert.equal(wrong.progress.practiceLevel, 1);
  for (mode of ['partial', 'length', 'unknown', 'oversized']) {
    const p = await start(academy);
    assert.match(p.question.prompt, /Guiding question/);
    const r = await attempt(academy, p.question.id);
    assert.equal(r.result, null);
    assert.equal(r.progress.attempts, 1);
    assert.equal(r.progress.modelAttempt.status, 'failed');
    await assert.rejects(attempt(academy, p.question.id), { status: 409 });
    const sequence = state(store).pending.sequence;
    await academy.discardModel(OWNER, CID, TOPIC, p.question.id);
    assert.equal((await start(academy)).question.id === p.question.id, false);
    assert.equal(state(store).pending.sequence, sequence + 1);
  }
});

test('missing route and pre-aborted request never reserve or call a provider', async t => {
  const { store, academy } = await setup(t);
  mockManagedGroq(t, () => assert.fail('unexpected provider call'));
  process.env.VILLAGE_OFFLINE = '1';
  const p = await start(academy);
  await assert.rejects(attempt(academy, p.question.id), { status: 503 });
  assert.equal(state(store).modelAttempt, null);
  await assert.rejects(attempt(academy, p.question.id, { signal: AbortSignal.abort() }), { status: 503 });
  assert.equal(state(store).attempts, 0);
  process.env.VILLAGE_OFFLINE = '';
  const provider = process.env.VILLAGE_PROVIDER;
  t.after(() => { if (provider === undefined) delete process.env.VILLAGE_PROVIDER; else process.env.VILLAGE_PROVIDER = provider; });
  process.env.VILLAGE_PROVIDER = 'mock';
  await assert.rejects(attempt(academy, p.question.id), { status: 503 });
  assert.equal(state(store).modelAttempt, null);
});

test('duplicate in-flight call and discard are rejected; manual work remains responsive; no cross-owner access', async t => {
  const { store, academy } = await setup(t);
  let release, reached;
  const blocked = new Promise(resolve => { release = resolve; });
  const entered = new Promise(resolve => { reached = resolve; });
  let calls = 0;
  mockManagedGroq(t, async () => {
    calls++; reached(); await blocked;
    return response(JSON.stringify(expectedAnswer(state(store).pending)));
  });
  const p = await start(academy);
  const running = attempt(academy, p.question.id);
  await entered;
  try {
    await assert.rejects(attempt(academy, p.question.id), { status: 409 });
    await assert.rejects(academy.discardModel(OWNER, CID, TOPIC, p.question.id), { status: 409 });
    await assert.rejects(academy.attemptModel('other', CID, TOPIC, p.question.id), { status: 404 });
    assert.equal((await academy.start(OWNER, CID, TOPIC)).track, 'manual');
    assert.equal(calls, 1);
  } finally { release(); await running; }
});

test('uncertain reservation survives restart; explicit discard issues fresh input; storage failure prevents request', async t => {
  const { store, academy } = await setup(t);
  mockManagedGroq(t, () => assert.fail('unexpected provider call'));
  const p = await start(academy);
  const record = state(store);
  record.modelAttempt = { status: 'in_flight', startedAt: Date.now() };
  await store.writeAcademyProgress(record);
  const restarted = new Academy(store);
  await assert.rejects(attempt(restarted, p.question.id), { status: 409 });
  await restarted.discardModel(OWNER, CID, TOPIC, p.question.id);
  const fresh = await start(restarted);
  assert.notEqual(fresh.question.promptHash, p.question.promptHash);
  store.save = async () => { throw Error('disk failure'); };
  await assert.rejects(attempt(restarted, fresh.question.id), { status: 503 });
  assert.equal(state(store).attempts, 0);
});

test('HTTP model practice endpoints isolate tracks, reject caller answers, cancel on kill switch', async t => {
  const { store } = await setup(t);
  const { server, ctx } = await createApp({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = base + '/api/citizens/ada/academy/model';
  const realFetch = globalThis.fetch;
  let entered;
  const requestStarted = new Promise(resolve => { entered = resolve; });
  mockManagedGroq(t, (_, init) => {
    entered();
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    });
  });
  const post = (url, body, owner = OWNER) => realFetch(url, {
    method: 'POST', headers: { 'x-village-user': owner, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const q = await (await post(url + '/' + TOPIC + '/start', {})).json();
  assert.equal(q.track, 'model');
  assert.equal((await post(url + '/' + TOPIC + '/attempt', { questionId: q.question.id, answer: '{}' })).status, 422);
  assert.equal((await post(url + '/' + TOPIC + '/attempt', { questionId: q.question.id }, 'other')).status, 404);
  const running = post(url + '/' + TOPIC + '/attempt', { questionId: q.question.id });
  await requestStarted;
  assert.equal(ctx.aborts.size, 1);
  assert.equal((await post(base + '/api/admin/kill-switch', {})).status, 200);
  const result = await (await running).json();
  assert.equal(result.result, null);
  assert.equal(result.progress.modelAttempt.reason, 'cancelled');
  assert.equal(ctx.aborts.size, 0);
  assert.equal(state(store).attempts, 0);
});
