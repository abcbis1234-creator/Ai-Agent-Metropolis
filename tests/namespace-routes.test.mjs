// Runtime namespace routes + builder-scoped /api/tools listing.
// VILLAGE_RUNTIME must be set before server.mjs module evaluation.
process.env.VILLAGE_RUNTIME = '1';
process.env.REDIS_HOST = 'none'; // in-memory runtime adapter; no Redis needed
process.env.VILLAGE_RUNTIME_MIN_WORKERS = '0'; // don't spawn worker processes in tests
process.env.VILLAGE_HEALTH_PORT = '0'; // ephemeral health port
delete process.env.VILLAGE_API_TOKEN;

import test from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('../server.mjs');

test('namespace CRUD routes are reachable and /api/tools is builder-scoped', async () => {
  const { server, ctx } = await createApp({});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  try {
    const tools = await call('GET', '/api/tools');
    assert.equal(tools.status, 200);
    const names = tools.body.tools.map((t) => t.name);
    assert.ok(names.includes('calculator'));
    assert.ok(names.includes('write_artifact'));
    assert.ok(!names.includes('deep_research'), 'planner-only tools must not be advertised publicly');
    assert.ok(!names.includes('dispatch'));

    const created = await call('POST', '/api/runtime/namespaces', { id: 'ns-routes-test', config: {} });
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const listed = await call('GET', '/api/runtime/namespaces');
    assert.equal(listed.status, 200);
    assert.ok((listed.body.namespaces ?? []).some((n) => n.id === 'ns-routes-test'), 'created namespace listed');

    const detail = await call('GET', '/api/runtime/namespaces/ns-routes-test');
    assert.equal(detail.status, 200);
    assert.equal(detail.body.id, 'ns-routes-test');

    const suspended = await call('POST', '/api/runtime/namespaces/ns-routes-test/suspend', {});
    assert.equal(suspended.status, 200);
    assert.equal(suspended.body.suspended, true);

    const resumed = await call('POST', '/api/runtime/namespaces/ns-routes-test/resume', {});
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.resumed, true);

    const removed = await call('DELETE', '/api/runtime/namespaces/ns-routes-test');
    assert.equal(removed.status, 200);
  } finally {
    // createApp returns no close(); beginDrain is overridden to shut the
    // runtime (health endpoint + cluster) down before closing the server.
    await ctx.beginDrain().catch(() => {});
    server.close();
  }
});
