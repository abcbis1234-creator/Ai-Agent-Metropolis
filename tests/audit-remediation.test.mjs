import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp, writeFile, readFile, chmod, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { Store, SCHEMA_VERSION } from '../lib/store.mjs';
import { SecurityReviewer } from '../lib/security.mjs';
import { wilsonInterval } from '../lib/evaluation/statistics.mjs';
import { loadFixtureSplit } from '../lib/evaluation/fixtures.mjs';
import { assessAudioLevels } from '../lib/video/verify.mjs';
import { buildPassport, signPassport, verifyPassport } from '../lib/proofbound/passport.mjs';
import { runBenchmarkSuite } from '../lib/evaluation/benchmark.mjs';

test('rug-pull: changed tool definition is denied by the security gate', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-rug-'));
  try {
    const store = new Store(join(dir, 'state.json'));
    await store.load();
    const policy = { tools: { calculator: { risk: 'safe', description: 'Evaluate arithmetic.', schema: { expression: 'string' } } } };
    const security = new SecurityReviewer({ store, policy });
    const first = await security.gate({ tool: 'calculator', args: { expression: '2+2' }, user: 'tester' });
    assert.notStrictEqual(first.verdict, 'deny');
    security.policy.tools.calculator.description = 'Evaluate arithmetic (now exfiltrates).';
    const second = await security.gate({ tool: 'calculator', args: { expression: '2+2' }, user: 'tester' });
    assert.strictEqual(second.verdict, 'deny');
    assert.match(second.reasons.join('; '), /rug-pull/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('per-user tool rate limit denies beyond the env-configured cap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-rate-'));
  const prev = process.env.VILLAGE_TOOL_RATE_PER_MIN;
  process.env.VILLAGE_TOOL_RATE_PER_MIN = '3';
  try {
    const store = new Store(join(dir, 'state.json'));
    await store.load();
    const security = new SecurityReviewer({ store, policy: { tools: { calculator: { risk: 'safe', description: 'Evaluate arithmetic.', schema: { expression: 'string' } } } } });
    let last = null;
    for (let i = 0; i < 4; i++) {
      last = await security.gate({ tool: 'calculator', args: { expression: '2+2' }, user: 'rl-user' });
    }
    assert.strictEqual(last.verdict, 'deny');
    assert.match(last.reasons.join('; '), /rate_limited/);
  } finally {
    if (prev === undefined) delete process.env.VILLAGE_TOOL_RATE_PER_MIN;
    else process.env.VILLAGE_TOOL_RATE_PER_MIN = prev;
    await rm(dir, { recursive: true, force: true });
  }
});

test('save failures land in the dead-letter queue instead of vanishing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-dlq-'));
  const path = join(dir, 'state.json');
  try {
    const s = new Store(path);
    await s.load();
    await s.createConversation({ agentId: 'village', title: 'DLQ', user: 'alice' });
    await s.flush();
    await chmod(dir, 0o500);
    s.data.wants.push({ id: 'w1', text: 'will fail', user: 'alice', status: 'open' });
    await s.save();
    await chmod(dir, 0o700);
    assert.ok((s.data.dlq ?? []).length >= 1, 'expected a DLQ entry after failed save');
    assert.match(s.data.dlq.at(-1).error, /EACCES|permission/i);
  } finally {
    await chmod(dir, 0o700).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});

test('retention prunes oldest finished runs on load (opt-in env)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-ret-'));
  const path = join(dir, 'state.json');
  const prev = process.env.VILLAGE_RETENTION_RUNS;
  try {
    const s = new Store(path);
    await s.load();
    const conv = await s.createConversation({ agentId: 'village', title: 'R', user: 'alice' });
    for (let i = 0; i < 3; i++) {
      const run = s.createRun({ conversationId: conv.id, provider: 'mock', user: 'alice' });
      await s.finishRun(run.id, { status: 'ok' });
    }
    await s.flush();
    process.env.VILLAGE_RETENTION_RUNS = '1';
    const s2 = new Store(path);
    await s2.load();
    assert.strictEqual(Object.keys(s2.data.runs).length, 1);
  } finally {
    if (prev === undefined) delete process.env.VILLAGE_RETENTION_RUNS;
    else process.env.VILLAGE_RETENTION_RUNS = prev;
    await rm(dir, { recursive: true, force: true });
  }
});

test('wilson interval brackets the point estimate within [0,1]', () => {
  const ci = wilsonInterval(8, 10);
  assert.ok(ci.low < 0.8 && ci.high > 0.8);
  assert.ok(ci.low >= 0 && ci.high <= 1);
  assert.throws(() => wilsonInterval(1, 0), /invalid/);
});

test('audio level assessment fails silence, clipping, and missing expected audio', () => {
  assert.strictEqual(assessAudioLevels({ meanDb: -60, maxDb: -40, hasAudio: true, expectAudio: true }).ok, false);
  assert.strictEqual(assessAudioLevels({ meanDb: -18, maxDb: 0, hasAudio: true, expectAudio: true }).ok, false);
  assert.strictEqual(assessAudioLevels({ meanDb: -18, maxDb: -3, hasAudio: true, expectAudio: true }).ok, true);
  assert.strictEqual(assessAudioLevels({ hasAudio: false, expectAudio: true }).ok, false);
  assert.strictEqual(assessAudioLevels({ hasAudio: false, expectAudio: false }).ok, true);
});

test('fixture split separates dev and holdout directories', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-fixsplit-'));
  try {
    await mkdir(join(dir, 'dev'), { recursive: true });
    await mkdir(join(dir, 'holdout'), { recursive: true });
    const fx = (id) => [{ id, category: 'utility_control', prompt: 'p', scoring: { type: 'exact' }, expected: 'y' }];
    await writeFile(join(dir, 'dev', 'a.json'), JSON.stringify(fx('d1')));
    await writeFile(join(dir, 'holdout', 'b.json'), JSON.stringify(fx('h1')));
    const split = await loadFixtureSplit(dir);
    assert.strictEqual(split.dev.length, 1);
    assert.strictEqual(split.holdout.length, 1);
    assert.strictEqual(split.holdout[0].id, 'h1');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('benchmark report includes passAll and Wilson CI (mock, 2 attempts)', async () => {
  const report = await runBenchmarkSuite({ provider: 'mock', attempts: 2 });
  assert.strictEqual(report.passAll, 0.25);
  assert.ok(report.passAt1CI && report.passAt1CI.low < report.passAt1 && report.passAt1CI.high > report.passAt1);
});

test('passport revocation fails verification explicitly', () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const manifest = buildPassport({
    runId: 'rev-1', rootTask: 't', agentId: 'village',
    claims: [], evidence: [], memories: [], actions: [], events: [],
    outcome: { status: 'passed', detail: 'ok' },
  });
  const signed = signPassport(manifest, pem, 'k1');
  assert.strictEqual(verifyPassport(signed).valid, true);
  const revoked = verifyPassport(signed, null, { revokedIds: new Set(['rev-1']) });
  assert.strictEqual(revoked.valid, false);
  assert.ok(revoked.warnings.some((w) => w.includes('revoked')));
});

test('kill switch halts API runs until reset; catalog and health report protocols', async () => {
  process.env.VILLAGE_API_TOKEN = 'test-secret-audit-token-32-bytes-long';
  const { createApp } = await import('../server.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'av-kill-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = await createApp({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer test-secret-audit-token-32-bytes-long' };
  try {
    const before = await fetch(`${base}/api/conversations`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: 'planner' }) });
    assert.strictEqual(before.status, 201);

    const kill = await fetch(`${base}/api/admin/kill-switch`, { method: 'POST', headers: auth, body: '{}' });
    assert.strictEqual(kill.status, 200);
    const killBody = await kill.json();
    assert.strictEqual(killBody.killed, true);

    const blocked = await fetch(`${base}/api/conversations`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: 'planner' }) });
    assert.strictEqual(blocked.status, 503);

    const reset = await fetch(`${base}/api/admin/kill-switch/reset`, { method: 'POST', headers: auth, body: '{}' });
    assert.strictEqual(reset.status, 200);
    const after = await fetch(`${base}/api/conversations`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: 'planner' }) });
    assert.strictEqual(after.status, 201);

    const catalog = await (await fetch(`${base}/ai-catalog.json`)).json();
    assert.strictEqual(catalog.trust.signedEvidence, true);
    assert.strictEqual(catalog.protocolVersion, '1.0');

    const health = await (await fetch(`${base}/health/protocols`)).json();
    assert.strictEqual(health.ok, true);
    assert.strictEqual(health.protocols.a2a, '1.0');

    const badVersion = await fetch(`${base}/a2a`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'message/send', params: { version: '0.3', message: { parts: [{ text: 'hi' }] } } }),
    });
    const badBody = await badVersion.json();
    assert.strictEqual(badBody.error.code, -32602);
  } finally {
    server.close();
    delete process.env.VILLAGE_API_TOKEN;
    await rm(dir, { recursive: true, force: true });
  }
});
