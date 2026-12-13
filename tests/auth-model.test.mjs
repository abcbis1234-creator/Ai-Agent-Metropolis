// Pins the authentication model documented in README "Authentication modes":
//  1. Session cookie identity always wins (per-user run ownership), in
//     token and no-token modes alike.
//  2. With VILLAGE_API_TOKEN set, bearer-only callers share 'shared'.
//  3. x-village-user header fallback is dev-only (no-token mode; covered by
//     tests/server.test.mjs owner tests).
// VILLAGE_API_TOKEN must be set before server.mjs module evaluation.
process.env.VILLAGE_API_TOKEN = 'test-secret-auth-model-32-bytes-long';

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { createApp } = await import('../server.mjs');
const { Store } = await import('../lib/store.mjs');

const TOKEN = 'test-secret-auth-model-32-bytes-long';

async function start() {
  const dir = await mkdtemp(join(tmpdir(), 'av-auth-model-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server, ctx } = await createApp({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, store, ctx, base, dir };
}

async function login(base, user) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: TOKEN, user }),
  });
  assert.equal(res.status, 200);
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
  assert.match(cookie, /^village_session=/);
  return cookie;
}

const cancel = (base, runId, headers) => fetch(`${base}/api/runs/${runId}/cancel`, { method: 'POST', headers });

test('session identity owns runs in token mode (cross-user cancel is 403)', async () => {
  const { server, store, ctx, base, dir } = await start();
  try {
    const aliceCookie = await login(base, 'alice');
    const bobCookie = await login(base, 'bob');
    const run = store.createRun({ conversationId: 'conv-auth-1', provider: 'mock', user: 'alice' });
    ctx.aborts.set(run.id, new AbortController());

    const bobAttempt = await cancel(base, run.id, { Cookie: bobCookie });
    assert.equal(bobAttempt.status, 403, 'bob session must not cancel alice-owned run');

    const aliceAttempt = await cancel(base, run.id, { Cookie: aliceCookie });
    assert.equal(aliceAttempt.status, 200, 'alice session cancels her own run');

    // Session identity also wins over a bearer header from another caller:
    // alice cookie + bearer token still acts as alice, not 'shared' (a
    // 'shared' interpretation would 403 this alice-owned run).
    const mixed = await cancel(base, run.id, { Cookie: aliceCookie, Authorization: `Bearer ${TOKEN}` });
    assert.equal(mixed.status, 200, 'session identity recognised over bearer');
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('bearer-only callers share the single shared identity in token mode', async () => {
  const { server, store, ctx, base, dir } = await start();
  try {
    const aliceCookie = await login(base, 'alice');
    const sharedRun = store.createRun({ conversationId: 'conv-auth-2', provider: 'mock', user: 'shared' });
    ctx.aborts.set(sharedRun.id, new AbortController());

    const aliceAttempt = await cancel(base, sharedRun.id, { Cookie: aliceCookie });
    assert.equal(aliceAttempt.status, 403, 'session user is not the shared bearer identity');

    const bearerAttempt = await cancel(base, sharedRun.id, { Authorization: `Bearer ${TOKEN}` });
    assert.equal(bearerAttempt.status, 200, 'bearer caller owns shared runs');

    const noAuth = await cancel(base, sharedRun.id, {});
    assert.equal(noAuth.status, 401, 'unauthenticated requests are rejected before ownership');
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
