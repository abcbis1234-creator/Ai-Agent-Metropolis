import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, SCHEMA_VERSION } from '../lib/store.mjs';

test('sqlite store imports a sibling legacy JSON snapshot on first open', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-sqlite-import-'));
  try {
    const jsonPath = join(dir, 'state.json');
    await writeFile(jsonPath, JSON.stringify({
      version: SCHEMA_VERSION - 1,
      conversations: { c1: { id: 'c1', agentId: 'village', user: 'alice', title: 'Legacy', createdAt: 1, messages: [] } },
      memories: [], runs: {}, events: {}, checkpoints: {}, capabilities: [], wants: [], world: [], audit: [],
    }));
    const s = new Store(join(dir, 'state.sqlite'));
    assert.strictEqual(s.backend, 'sqlite');
    await s.load();
    assert.strictEqual(s.version, SCHEMA_VERSION);
    assert.strictEqual(s.listConversations('alice').length, 1);
    await s.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('user accounts hash passwords with scrypt and verify credentials', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-users-'));
  try {
    const s = new Store(join(dir, 'state.json'));
    await s.load();
    const created = await s.createUser('alice', 'correct-horse-9');
    assert.strictEqual(created.username, 'alice');
    assert.strictEqual(s.verifyUserPassword('alice', 'correct-horse-9'), true);
    assert.strictEqual(s.verifyUserPassword('alice', 'wrong-password'), false);
    assert.strictEqual(s.verifyUserPassword('ghost', 'correct-horse-9'), false);
    assert.strictEqual(JSON.stringify(s.data.users).includes('correct-horse-9'), false);
    await assert.rejects(() => s.createUser('alice', 'another-password-1'), /already exists/);
    const ensured = await s.ensureUser('alice', 'correct-horse-9');
    assert.strictEqual(ensured.username, 'alice');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('auth: bootstrap registration, password login session, token login still works', async () => {
  process.env.VILLAGE_API_TOKEN = 'test-secret-fixall-token-32-bytes-long';
  const { createApp } = await import('../server.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'av-auth2-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = await createApp({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, headers = {}) => fetch(`${base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  try {
    const reg = await post('/api/auth/register', { username: 'alice', password: 'correct-horse-9' });
    assert.strictEqual(reg.status, 201);

    const second = await post('/api/auth/register', { username: 'bob', password: 'correct-horse-9' });
    assert.strictEqual(second.status, 403);

    const bad = await post('/api/auth/login', { username: 'alice', password: 'nope-nope-nope' });
    assert.strictEqual(bad.status, 401);

    const login = await post('/api/auth/login', { username: 'alice', password: 'correct-horse-9' });
    assert.strictEqual(login.status, 200);
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    assert.match(cookie, /village_session=/);

    const withCookie = await fetch(`${base}/api/conversations`, { headers: { Cookie: cookie } });
    assert.strictEqual(withCookie.status, 200);

    const withBearer = await fetch(`${base}/api/conversations`, { headers: { Authorization: 'Bearer test-secret-fixall-token-32-bytes-long' } });
    assert.strictEqual(withBearer.status, 200);
  } finally {
    server.close();
    delete process.env.VILLAGE_API_TOKEN;
    await rm(dir, { recursive: true, force: true });
  }
});

test('hard claim gate blocks a wrong arithmetic answer instead of shipping it', async () => {
  const { createApp } = await import('../server.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'av-hardgate-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = await createApp({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const created = await fetch(`${base}/api/conversations`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-secret-fixall-token-32-bytes-long' },
      body: JSON.stringify({ agentId: 'planner', provider: 'mock' }),
    });
    const { id } = await created.json();
    const res = await fetch(`${base}/api/conversations/${id}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-secret-fixall-token-32-bytes-long' },
      body: JSON.stringify({ message: 'Please confirm this claim: 2+2 equals 5', provider: 'mock' }),
    });
    const raw = await res.text();
    const events = [];
    for (const line of raw.split('\n')) {
      if (!line.startsWith('data: ')) continue;
      try { events.push(JSON.parse(line.slice(6))); } catch { /* ignore */ }
    }
    assert.ok(events.some((e) => e.type === 'verification_blocked'), `expected verification_blocked, got: ${events.map((e) => e.type).join(',')}`);
    const end = events.find((e) => e.type === 'message_end');
    assert.ok(end, 'message_end expected');
    assert.ok(String(end.content).startsWith('I cannot confidently answer'), `unexpected final content: ${end.content}`);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
