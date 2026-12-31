import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { orchestrate, analyzeTopology } from '../lib/orchestrator.mjs';
import { parseMissionPlan, compileMission, freshExecution, restoreExecution, markLevelRunning, completeLevel, executionSummary } from '../lib/mission-execution.mjs';
import { evaluateArithmetic } from '../lib/arithmetic.mjs';
import { verify } from '../lib/verifier.mjs';

const calc = (expression, dependsOn = []) => ({ tool: 'calculator', args: { expression }, dependsOn });
const message = 'Compute these arithmetic results.';
function compiled(steps, allowedTools = null) {
  return compileMission(steps, { sequential: analyzeTopology(message, steps).mode === 'sequential', allowedTools });
}

async function fixture(t, steps, { raw = JSON.stringify({ steps }), saved = undefined } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'mission-integrity-'));
  const path = join(dir, 'state.json');
  let store = new Store(path);
  await store.load();
  const run = store.createRun({ conversationId: 'c1', provider: 'mock', user: 'anon' });
  await store.saveCheckpoint(run.id, 'plan', { planText: raw, steps }, { strict: true });
  if (saved !== undefined) await store.saveCheckpoint(run.id, 'execute', saved, { strict: true });
  t.after(async () => { await store.flush(); await store.close(); await rm(dir, { recursive: true, force: true }); });
  const events = [];
  return {
    run, events,
    get store() { return store; },
    async reopen() { await store.flush(); await store.close(); store = new Store(path); await store.load(); },
    async execute(options = {}) {
      for await (const event of orchestrate({ message, provider: 'mock', store, conversationId: 'c1', runId: run.id, resume: true, ...options })) events.push(event);
    },
  };
}

test('complete plan JSON only, never repaired or silently truncated', () => {
  const steps = [calc('2+2')];
  const raw = JSON.stringify({ steps });
  assert.deepEqual(parseMissionPlan(raw), steps);
  assert.deepEqual(parseMissionPlan(['```json', raw, '```'].join('\n')), steps);
  for (const invalid of [raw.slice(0, -1), 'Here is the plan: ' + raw, raw + raw, '{"steps":[]} trailing', '{steps:[]}', '{}', JSON.stringify({ steps: Array(9).fill(steps[0]) })]) {
    assert.throws(() => parseMissionPlan(invalid), { code: 'MISSION_PLAN_INVALID' });
  }
});

test('graph indices stay original; only read-only independent steps share a level', () => {
  const plan = compiled([calc('2+2'), calc('3+3'), { tool: 'remember', args: { text: 'result' } }, calc('8+8', [0, 1, 2])]);
  assert.deepEqual(plan.levels, [[0], [1], [2], [3]]);
  assert.deepEqual(compiled([calc('2+2'), calc('3+3'), calc('8+8', [0, 1])]).levels, [[0, 1], [2]]);
  assert.deepEqual(compiled([calc('2', [1]), calc('3')]).levels, [[1], [0]]);
  assert.deepEqual(compiled([{ tool: 'clock' }, calc('3', ['clock'])]).steps[1].dependencies, [0]);
});

test('invalid plans and unpermitted tools fail before any execution', async (t) => {
  const cases = [
    { steps: [calc('1', [1]), calc('2', [0])] },
    { steps: [calc('1', [99])] },
    { steps: [calc('1', [0])] },
    { steps: [calc('1'), calc('2'), calc('3', ['calculator'])] },
    { steps: [calc('1'), null] },
    { steps: [calc('1'), { tool: 'not_registered' }] },
    { steps: [calc('1'), { tool: 'calculator', args: {} }] },
    { steps: [calc('1'), { tool: 'write_artifact', args: { name: '../escape.txt', content: 'fixture' } }] },
    { steps: [calc('1'), { tool: 'write_artifact', args: { content: 'fixture' } }] },
    { steps: [calc('1'), { tool: 'remember', args: { text: 'disallowed' } }], allowedTools: ['calculator'] },
    { steps: [calc('1')], raw: '{"steps":[]}' },
  ];
  for (const [index, example] of cases.entries()) {
    await t.test('reject case ' + index, async (t) => {
      const f = await fixture(t, example.steps, { raw: example.raw });
      await assert.rejects(f.execute({ allowedTools: example.allowedTools }));
      assert.ok(f.events.some((e) => e.type === 'plan_verification' && !e.ok));
      assert.ok(!f.events.some((e) => ['tool_result', 'tool_error', 'security_decision', 'done'].includes(e.type)));
      assert.equal(f.store.getCheckpoint(f.run.id, 'execute'), null);
    });
  }
});

test('failed prerequisite blocks state-changing dependent; independent work succeeds', async (t) => {
  const steps = [calc('1/0'), { tool: 'remember', args: { text: 'blocked sentinel 73f4c' }, dependsOn: [0] }, calc('7*6')];
  const f = await fixture(t, steps);
  await f.execute();
  const result = f.events.find((e) => e.type === 'mission_execution_summary');
  assert.equal(result.status, 'partial');
  assert.deepEqual([result.succeeded, result.failed, result.blocked], [1, 1, 1]);
  assert.equal(f.events.find((e) => e.type === 'tool_result' && e.stepIndex === 2).result, '42');
  assert.ok(!f.events.some((e) => e.type === 'security_decision' && e.stepIndex === 1));
  assert.ok(!f.store.data.memories.some((m) => m.text === steps[1].args.text));
  const saved = f.store.getCheckpoint(f.run.id, 'execute').data;
  assert.deepEqual(saved.nodes.map((n) => n.status), ['failed', 'blocked', 'succeeded']);
  assert.deepEqual(restoreExecution(compiled(steps), saved), saved);
});

test('resume after reopening a persisted partial run replays only the completed level', async (t) => {
  const steps = [calc('2+2'), calc('3*4', [0])];
  const plan = compiled(steps);
  const started = markLevelRunning(freshExecution(plan), [0]);
  const partial = completeLevel(started, [0], [{ stepIndex: 0, tool: 'calculator', args: steps[0].args, ok: true, status: 'succeeded', result: '4' }], plan);
  const f = await fixture(t, steps, { saved: partial });
  await f.reopen();
  await f.execute();
  const results = f.events.filter((e) => e.type === 'tool_result');
  assert.deepEqual(results.map((e) => [e.stepIndex, e.result, e.cached]), [[0, '4', true], [1, '12', false]]);
  assert.equal(f.events.find((e) => e.type === 'mission_execution_summary').succeeded, 2);
});

test('running, mismatched and legacy partial checkpoints never trigger automatic replay', async (t) => {
  const steps = [calc('2+2'), calc('3*4', [0])];
  const plan = compiled(steps);
  for (const [i, saved] of [markLevelRunning(freshExecution(plan), [0]), { ...freshExecution(plan), planHash: 'invalid' }, [{ tool: 'calculator', args: steps[0].args, ok: true, result: '4' }]].entries()) {
    await t.test('uncertain checkpoint ' + i, async (t) => {
      const f = await fixture(t, steps, { saved });
      await f.reopen();
      await assert.rejects(f.execute(), { code: 'MISSION_RESUME_UNCERTAIN' });
      assert.ok(f.events.some((e) => e.type === 'execution_resume_blocked'));
      assert.ok(!f.events.some((e) => e.type === 'tool_result' || e.type === 'security_decision'));
    });
  }
  assert.throws(() => restoreExecution(compiled(steps, ['calculator']), freshExecution(plan)), { code: 'MISSION_RESUME_UNCERTAIN' });
});

test('legacy complete positional checkpoint stays compatible', () => {
  const steps = [calc('2+2'), calc('3*4', [0])];
  const plan = compiled(steps);
  const saved = steps.map((step, i) => ({ tool: step.tool, args: step.args, ok: true, result: i ? '12' : '4' }));
  assert.equal(executionSummary(restoreExecution(plan, saved)).status, 'succeeded');
});

test('persistence failure aborts before calling any tool', async (t) => {
  const f = await fixture(t, [calc('2+2')]);
  const save = f.store.saveCheckpoint.bind(f.store);
  f.store.saveCheckpoint = async (id, phase, data, options) => {
    if (phase === 'execute') {
      assert.equal(options.strict, true);
      throw new Error('simulated persistence failure');
    }
    return save(id, phase, data, options);
  };
  await assert.rejects(f.execute(), /simulated persistence failure/);
  assert.ok(!f.events.some((e) => e.type === 'security_decision' || e.type === 'tool_result'));
});

test('real Store strict checkpoint rejects a filesystem write failure', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'mission-integrity-write-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'not-a-dir');
  await writeFile(file, 'fixture');
  const store = new Store(join(file, 'state.json'));
  await assert.rejects(store.saveCheckpoint('run', 'execute', { test: true }, { strict: true }));
  await store.flush();
  assert.equal(store.data.dlq.length, 1);
});

test('zero tools is not claimed to be a tool execution success', async (t) => {
  const f = await fixture(t, []);
  await f.execute();
  assert.equal(f.events.find((e) => e.type === 'mission_execution_summary').status, 'no_tools');
  assert.equal(f.events.find((e) => e.type === 'orchestration_metrics').metrics.nodeSuccessRate, null);
});

test('calculator consumes full grammar and verifier recomputes the original expression', () => {
  for (const [expression, expected] of [['2+3*4', 14], ['(2+3)*4', 20], ['-.5 + 2.5', 2], ['8/-2', -4]]) {
    assert.equal(evaluateArithmetic(expression), expected);
    assert.equal(verify({ toolResults: [{ tool: 'calculator', args: { expression }, ok: true, result: String(expected) }] }).severity, 'ok');
  }
  for (const expression of ['2abc+3', '2^3', '2 3', '1/0', '2+(', '2+3)', '1e3', '('.repeat(40) + '1' + ')'.repeat(40)]) assert.throws(() => evaluateArithmetic(expression));
  assert.equal(verify({ toolResults: [{ tool: 'calculator', args: { expression: '2+2' }, ok: true, result: '42' }] }).severity, 'fail');
  assert.equal(verify({ toolResults: [{ tool: 'calculator', ok: true, result: '4' }] }).severity, 'fail');
});

test('guarded operation requests approval before waiting; denial blocks dependents', async (t) => {
  const steps = [{ tool: 'deep_research', args: { topic: 'fixture only' } }, calc('4+4', [0])];
  const f = await fixture(t, steps);
  const old = process.env.VILLAGE_APPROVAL_TIMEOUT_MS;
  process.env.VILLAGE_APPROVAL_TIMEOUT_MS = '50';
  t.after(() => { if (old === undefined) delete process.env.VILLAGE_APPROVAL_TIMEOUT_MS; else process.env.VILLAGE_APPROVAL_TIMEOUT_MS = old; });
  let sawApproval = false;
  for await (const event of orchestrate({ message, provider: 'mock', store: f.store, conversationId: 'c1', runId: f.run.id, resume: true })) {
    f.events.push(event);
    if (event.type === 'approval_required') {
      sawApproval = true;
      assert.equal(f.store.getCheckpoint(f.run.id, 'execute').data.nodes[0].status, 'running');
      assert.ok(!f.store.listEvents(f.run.id).some((e) => e.type === 'mission_step'));
    }
  }
  assert.ok(sawApproval);
  assert.deepEqual(f.store.getCheckpoint(f.run.id, 'execute').data.nodes.map((n) => n.status), ['denied', 'blocked']);
  assert.ok(!f.events.some((e) => e.type === 'tool_result'));
});
