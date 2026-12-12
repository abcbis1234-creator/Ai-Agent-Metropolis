import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SecurityReviewer, VERDICTS } from '../lib/security.mjs';
import { TOOLS, CORE_TOOLS, toolsForRole } from '../lib/tools.mjs';
import { createExecuteHandler, buildWorkerMetropolis, WORKER_ORG } from '../lib/runtime/worker-entry.mjs';

test('every registered tool except dispatch has a security policy entry', async () => {
  const s = new SecurityReviewer({});
  for (const name of Object.keys(TOOLS)) {
    if (name === 'dispatch') continue; // planner-only signal tool; run() always throws by design
    assert.ok(s.policy.tools[name], `policy missing for tool: ${name}`);
  }
});

test('ask_human gate decision is explicit, not unknown-tool deny', async () => {
  const s = new SecurityReviewer({});
  const d = await s.gate({ tool: 'ask_human', args: { question: 'Proceed?', options: ['approve', 'reject'] } });
  assert.notEqual(d.verdict, VERDICTS.DENY);
  assert.doesNotMatch(d.reasons.join(' '), /unknown tool/);
});

test('deep_research requires approval like other egress tools', async () => {
  const s = new SecurityReviewer({});
  const d = await s.gate({ tool: 'deep_research', args: { topic: 'agent memory' } });
  assert.equal(d.verdict, VERDICTS.REQUIRE_APPROVAL);
});

test('builder role still cannot execute planner-only tools', () => {
  const builder = toolsForRole('builder');
  assert.equal(builder.ask_human, undefined);
  assert.equal(builder.deep_research, undefined);
  assert.ok(CORE_TOOLS.calculator);
});

test('worker execute handler maps payload to dispatch task', async () => {
  let seen = null;
  const fake = { dispatch: async (task) => { seen = task; return { ok: true, task }; } };
  const handler = createExecuteHandler({ metropolisFactory: async () => fake });
  const r = await handler({ runId: 'r1', input: { message: 'compute 2+2' }, fixtureClass: 'arithmetic' }, {});
  assert.equal(r.success, true);
  assert.equal(seen.fixtureClass, 'arithmetic');
  assert.equal(seen.message, 'compute 2+2');
  assert.equal(seen.runId, 'r1');
});

test('worker execute handler reports dispatch failure as success:false', async () => {
  const fake = { dispatch: async () => { throw new Error('no route'); } };
  const handler = createExecuteHandler({ metropolisFactory: async () => fake });
  const r = await handler({ runId: 'r2', input: { message: 'x' } }, {});
  assert.equal(r.success, false);
  assert.match(r.error, /no route/);
});

test('buildWorkerMetropolis constructs a routable Metropolis', () => {
  const metro = buildWorkerMetropolis({ store: {}, provider: 'mock' });
  const route = metro.route({ fixtureClass: 'arithmetic' });
  assert.equal(route.head.id, 'arith-head');
  assert.ok(WORKER_ORG.length >= 4);
});
