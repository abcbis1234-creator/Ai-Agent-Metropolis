import { test } from 'node:test';
import assert from 'node:assert';
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { passportFromRun, signPassport, verifyPassport } from '../lib/proofbound/passport.mjs';

async function seedRun() {
  const dir = await mkdtemp(join(tmpdir(), 'av-passport-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const conversation = await store.createConversation({ agentId: 'village', title: 'Passport test', user: 'alice' });
  const run = store.createRun({ conversationId: conversation.id, provider: 'mock', user: 'alice' });
  store.appendEvent(run.id, { type: 'tool_result', tool: 'calculator', result: '4' });
  store.appendEvent(run.id, { type: 'security_decision', decision: { tool: 'calculator', args: { expression: '2+2' }, user: 'alice', verdict: 'allow', reasons: [] } });
  store.appendEvent(run.id, {
    type: 'claim_gate', phase: 'reviewer',
    verified: [{ claim: '2+2 equals 4', type: 'arithmetic', verified: true, reason: 'calculator confirms 2+2 = 4' }],
    unverified: [{ claim: 'The sky is purple', type: 'factual', verified: false, reason: 'no supporting evidence in memory' }],
  });
  store.appendEvent(run.id, { type: 'message_end', agentId: 'reviewer', content: '2+2 equals 4' });
  await store.finishRun(run.id, { status: 'ok' });
  return { dir, store, run };
}

function makeKeypair() {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    pub: createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }),
  };
}

test('passport exported from a real run verifies with a layered assurance report', async () => {
  const { dir, store, run } = await seedRun();
  try {
    const { pem, pub } = makeKeypair();
    const manifest = passportFromRun(run, store.listEvents(run.id), { agentId: 'village' });
    assert.strictEqual(manifest.passport, 'pbp/v1');
    assert.strictEqual(manifest.claims.length, 2);
    assert.strictEqual(manifest.evidence.length, 1);
    assert.strictEqual(manifest.actions.length, 1);

    const signed = signPassport(manifest, pem, 'test-key');
    const report = verifyPassport(signed, pub);
    assert.strictEqual(report.valid, true, JSON.stringify(report.warnings));
    assert.strictEqual(report.assurance.integrity.passed, true);
    assert.strictEqual(report.assurance.provenance.passed, true);
    assert.strictEqual(report.assurance.authorization.passed, true);
    assert.strictEqual(report.assurance.outcome.passed, true);
    // Arithmetic claim mechanically verified; factual claim inferred-only.
    assert.strictEqual(report.assurance.semanticSupport.status, 'inferred');
    assert.strictEqual(report.assurance.semanticSupport.perClaim.find((c) => c.verifier === 'arithmetic').status, 'verified');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('tampering with evidence breaks integrity and provenance', async () => {
  const { dir, store, run } = await seedRun();
  try {
    const { pem, pub } = makeKeypair();
    const signed = signPassport(passportFromRun(run, store.listEvents(run.id), { agentId: 'village' }), pem, 'test-key');
    const tampered = structuredClone(signed);
    tampered.evidence[0].quote = '999';
    const report = verifyPassport(tampered, pub);
    assert.strictEqual(report.valid, false);
    assert.strictEqual(report.assurance.integrity.passed, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('missing evidence link breaks provenance', async () => {
  const { dir, store, run } = await seedRun();
  try {
    const { pem, pub } = makeKeypair();
    const signed = signPassport(passportFromRun(run, store.listEvents(run.id), { agentId: 'village' }), pem, 'test-key');
    const broken = structuredClone(signed);
    broken.evidence = [];
    // Re-sign so only provenance fails, not the signature.
    const resigned = signPassport(broken, pem, 'test-key');
    const report = verifyPassport(resigned, pub);
    assert.strictEqual(report.assurance.provenance.passed, false);
    assert.strictEqual(report.valid, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
