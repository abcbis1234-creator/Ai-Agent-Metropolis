import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { verifyPlan, topoLevels, waitForApproval, approveToolCall } from '../lib/orchestrator.mjs';

test('verifyPlan enforces budget feasibility when a budget is supplied', () => {
  const security = { policy: { tools: { calculator: { schema: { expression: 'string' } } } } };
  const steps = [
    { tool: 'calculator', args: { expression: '2+2' } },
    { tool: 'calculator', args: { expression: '3+3' } },
  ];
  const noBudget = verifyPlan(steps, security);
  assert.strictEqual(noBudget.accepted.length, 2);

  const budget = { used: { toolCalls: 49, tokens: 0 }, caps: { toolCalls: 50, tokens: 20000 } };
  const withBudget = verifyPlan(steps, security, { budget });
  assert.strictEqual(withBudget.accepted.length, 1);
  assert.strictEqual(withBudget.rejected.length, 1);
  assert.match(withBudget.rejected[0].reason, /budget_exceeded/);
});

test('topoLevels orders dependencies by index and by tool name, tolerates cycles', () => {
  const byIndex = topoLevels([
    { tool: 'deploy' },
    { tool: 'build', dependsOn: [0] },
    { tool: 'test', dependsOn: [1] },
  ]);
  assert.deepStrictEqual(byIndex, [[0], [1], [2]]);

  const byName = topoLevels([
    { tool: 'deploy', dependsOn: ['build'] },
    { tool: 'build' },
  ]);
  assert.deepStrictEqual(byName, [[1], [0]]);

  const independent = topoLevels([{ tool: 'a' }, { tool: 'b' }]);
  assert.deepStrictEqual(independent, [[0, 1]]);

  const cyclic = topoLevels([
    { tool: 'a', dependsOn: [1] },
    { tool: 'b', dependsOn: [0] },
  ]);
  // Cycle degrades to one sequential level instead of throwing.
  assert.deepStrictEqual(cyclic, [[0, 1]]);
});

test('approval handoff: pre-approved tool waits succeed, unapproved time out', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-approve-'));
  try {
    const store = new Store(join(dir, 'state.json'));
    await store.load();
    await approveToolCall(store, 'run-1', 'external_http');
    assert.strictEqual(await waitForApproval(store, 'run-1', 'external_http', { timeoutMs: 1000 }), true);
    assert.strictEqual(await waitForApproval(store, 'run-1', 'sd_generate', { timeoutMs: 300, pollMs: 50 }), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('sqlite-backed store round-trips through WAL persistence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-sqlite-'));
  const path = join(dir, 'state.sqlite');
  try {
    const s1 = new Store(path);
    assert.strictEqual(s1.backend, 'sqlite');
    await s1.load();
    await s1.createConversation({ agentId: 'village', title: 'Durable', user: 'alice' });
    await s1.flush();
    await s1.close();

    const s2 = new Store(path);
    await s2.load();
    assert.strictEqual(s2.listConversations('alice').length, 1);
    assert.strictEqual(s2.listConversations('alice')[0].title, 'Durable');
    await s2.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('auth sessions: login issues a cookie that authenticates API calls', async () => {
  process.env.VILLAGE_API_TOKEN = 'test-secret-hardening-token-32-bytes-long';
  const { createApp } = await import('../server.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'av-auth-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = await createApp({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const noAuth = await fetch(`${base}/api/conversations`);
    assert.strictEqual(noAuth.status, 401);

    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong' }),
    });
    assert.strictEqual(badLogin.status, 401);

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'test-secret-hardening-token-32-bytes-long', user: 'alice' }),
    });
    assert.strictEqual(login.status, 200);
    const cookie = login.headers.get('set-cookie') ?? '';
    assert.match(cookie, /village_session=/);
    assert.match(cookie, /HttpOnly/);

    const withCookie = await fetch(`${base}/api/conversations`, { headers: { Cookie: cookie.split(';')[0] } });
    assert.strictEqual(withCookie.status, 200);

    const logout = await fetch(`${base}/api/auth/logout`, {
      method: 'POST', headers: { Cookie: cookie.split(';')[0] },
    });
    assert.strictEqual(logout.status, 200);
    const afterLogout = await fetch(`${base}/api/conversations`, { headers: { Cookie: cookie.split(';')[0] } });
    assert.strictEqual(afterLogout.status, 401);
  } finally {
    server.close();
    delete process.env.VILLAGE_API_TOKEN;
    await rm(dir, { recursive: true, force: true });
  }
});
