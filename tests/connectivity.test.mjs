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

test('write_artifact gate allows safe content and blocks secret-bearing content', async () => {
  const s = new SecurityReviewer({});
  const ok = await s.gate({ tool: 'write_artifact', args: { name: 'notes.py', content: 'def add(a, b):\n    return a + b\n' } });
  assert.equal(ok.verdict, VERDICTS.ALLOW);
  const bad = await s.gate({ tool: 'write_artifact', args: { name: 'leak.py', content: 'api_key = "sk-live-1234567890abcdef"\n' } });
  assert.notEqual(bad.verdict, VERDICTS.ALLOW);
});

test('secret scanner catches Groq keys and *_API_KEY assignments', async () => {
  const s = new SecurityReviewer({});
  for (const content of [
    'key = "gsk_test1234567890abcdef"\n',
    'GROQ_API_KEY=gsk_test1234567890abcdef\n',
    'GROQ_API_KEY = "plainvalue123456"\n',
    'MY_API_KEY=plainvalue123456\n',
    'SOME_API_KEY: abcdefghijklmnop\n',
  ]) {
    const d = await s.gate({ tool: 'write_artifact', args: { name: 'x.py', content } });
    assert.equal(d.verdict, VERDICTS.DENY, `expected DENY for: ${content.trim()}`);
    assert.match(d.reasons.join(' '), /secret material/);
  }
  const ok = await s.gate({ tool: 'write_artifact', args: { name: 'x.py', content: 'API_KEY = "short"\n' } });
  assert.equal(ok.verdict, VERDICTS.ALLOW);
});

test('ask_human no longer exists: HITL is the guarded-tool approval flow', () => {
  assert.equal(TOOLS.ask_human, undefined);
});

test('deep_research requires approval like other egress tools', async () => {
  const s = new SecurityReviewer({});
  const d = await s.gate({ tool: 'deep_research', args: { topic: 'agent memory' } });
  assert.equal(d.verdict, VERDICTS.REQUIRE_APPROVAL);
});

test('builder role still cannot execute planner-only tools', () => {
  const builder = toolsForRole('builder');
  assert.equal(builder.deep_research, undefined);
  assert.ok(builder.write_artifact, 'write_artifact is a core (builder-usable) tool');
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
