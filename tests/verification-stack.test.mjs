import { test } from 'node:test';
import assert from 'node:assert';
import { createHash, generateKeyPairSync, createPublicKey } from 'node:crypto';
import { EvidenceLedger } from '../lib/verification/evidence-ledger.mjs';
import { AdmissibilityGate } from '../lib/verification/admissibility-gate.mjs';
import { SignedEnvelopeStore } from '../lib/verification/signed-envelope.mjs';
import { HybridCertificateBuilder, verifyHybridCertificate } from '../lib/verification/hybrid-certificate.mjs';
import { ReadSetTracker } from '../lib/verification/readset-tracker.mjs';
import { FailureLocalizer, ConstraintFactory } from '../lib/verification/failure-localizer.mjs';
import { learnFromWeb } from '../lib/research/observatory.mjs';
import { verifyClaims } from '../lib/verification/claim-gate.mjs';

function sha256(v) { return createHash('sha256').update(v).digest('hex'); }

test('evidence ledger appends and verifies entries, detects tampering and staleness', async () => {
  const ledger = new EvidenceLedger(null);
  await ledger.ready();
  const entry = await ledger.append({
    type: 'claim', claim: '2+2 equals 4',
    evidence: { verifier: 'arithmetic' }, provenance: { verifier: 'arithmetic' },
  });
  assert.ok(entry.id);
  const ok = ledger.verifyEntry(entry.id);
  assert.strictEqual(ok.valid, true);

  entry.claim = '2+2 equals 5';
  const tampered = ledger.verifyEntry(entry.id);
  assert.strictEqual(tampered.valid, false);
});

test('admissibility gate passes a complete fresh bundle and rejects stale evidence', async () => {
  const gate = new AdmissibilityGate({});
  const claim = '2+2 equals 4';
  const evidence = {
    sourceTreeHash: 'tree1', policyHash: 'p1', commandSetHash: 'c1',
    signature: 'sig', keyId: 'k1', claimHash: sha256(claim), outcome: 'pass',
    execution: { command: 'calc', args: { expression: '2+2' }, cwd: '/repo', exitCode: 0, output: '4' },
  };
  const base = {
    claim, evidence, provenance: { actor: 'tester' }, actor: 'tester',
    command: 'calc', args: { expression: '2+2' }, cwd: '/repo', exitCode: 0, output: '4',
  };
  const fresh = await gate.evaluate({ ...base, gitTreeHash: 'tree1' });
  assert.strictEqual(fresh.overall, 'admissible');
  const stale = await gate.evaluate({ ...base, gitTreeHash: 'tree2' });
  assert.strictEqual(stale.overall, 'inadmissible');
  const freshPred = stale.predicateResults.find((p) => p.predicate === 'fresh');
  assert.strictEqual(freshPred.passed, false);
});

test('signed envelope signs and verifies, detects tampering', async () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const store = new SignedEnvelopeStore(null);
  await store.ready();
  const env = await store.signAndStore({
    actorId: 'citizen-1', keyId: 'k1', privateKeyPem: pem,
    tool: 'calculator', scope: { allowed: ['calculator'] },
    commitHash: 'abc123', metadata: {},
  });
  assert.strictEqual(env.verify().valid, true);
  env.commitHash = 'tampered';
  assert.strictEqual(env.verify().valid, false);
});

test('hybrid certificate signs deterministic + nondeterministic steps and verifies', async () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });
  const builder = new HybridCertificateBuilder({ agentId: 'a1', model: 'm1', provider: 'mock', temperature: 0, keyId: 'k1' });
  builder.addDeterministicStep({ stepId: 's1', input: '2+2', output: '4', tool: 'calculator', toolArgs: { expression: '2+2' }, toolResult: '4' });
  builder.addNondeterministicStep({ stepId: 's2', input: 'write', output: 'hello world', tool: 'llm', toolArgs: {}, toolResult: 'hello world', confidenceScore: 0.9, graderId: 'grader-1', graderType: 'model', graderEvidence: 'reads well' });
  const cert = builder.build();
  builder.sign(cert, pem);
  const result = verifyHybridCertificate(cert, publicPem);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.deterministicStepCount, 1);
  assert.strictEqual(result.nondeterministicStepCount, 1);
  cert.steps[0].output = '5';
  const tampered = verifyHybridCertificate(cert, publicPem);
  assert.strictEqual(tampered.valid, false);
});

test('readset tracker detects changed files and re-verifies', async () => {
  const tracker = new ReadSetTracker(null);
  await tracker.ready();
  await tracker.registerReadSet({ artifactId: 'art1', filePaths: ['a.txt'], fileContents: { 'a.txt': 'hello' } });
  const same = await tracker.checkStaleness({ 'a.txt': sha256('hello') });
  assert.strictEqual(same.staleArtifacts.length, 0);
  const changed = await tracker.checkStaleness({ 'a.txt': sha256('changed') });
  assert.strictEqual(changed.staleArtifacts.length, 1);
  assert.deepStrictEqual(changed.staleArtifacts[0].changedFiles, ['a.txt']);
  await tracker.markReVerified('art1', { 'a.txt': sha256('changed') });
  const again = await tracker.checkStaleness({ 'a.txt': sha256('changed') });
  assert.strictEqual(again.staleArtifacts.length, 0);
});

test('failure localizer pinpoints the critical failing step', () => {
  const localizer = new FailureLocalizer({
    constraints: [ConstraintFactory.outputNotEmpty('s1'), ConstraintFactory.noError('s2')],
  });
  const { failureEvents, criticalStep } = localizer.evaluateTrajectory([
    { stepId: 's1', output: '', timestamp: 1 },
    { stepId: 's2', output: 'x', error: 'boom', timestamp: 2 },
  ]);
  assert.strictEqual(failureEvents.length, 2);
  assert.strictEqual(criticalStep, 's1');
});

test('observatory records only verified claims and flags the rest', async () => {
  const recorded = [];
  const archivist = {
    retrieve: () => [],
    record: async (e) => { recorded.push(e); return { id: `mem-${recorded.length}`, ...e }; },
  };
  const ledger = { append: async () => ({ id: 'ledger-test-1', hash: 'hash123' }) };
  const researchFn = async () => ({
    synthesis: '2+2 equals 4. The sky is purple.',
    findings: [{ url: 'https://example.com/a' }],
    iterations: 1,
    pagesVisited: 2,
  });
  const out = await learnFromWeb('test topic', archivist, { ledger, researchFn });
  assert.strictEqual(out.recorded.length, 1);
  assert.strictEqual(out.recorded[0].citation.ledgerId, 'ledger-test-1');
  assert.strictEqual(out.flaggedCount, 1);
  assert.strictEqual(recorded[0].type, 'semantic');
});

test('claim gate attaches ledger citations to verified claims', async () => {
  const archivist = { retrieve: () => [] };
  const ledger = { append: async (e) => ({ id: 'ledger-42', hash: sha256(e.claim) }) };
  const result = await verifyClaims('2+2 equals 4.', archivist, { ledger });
  assert.strictEqual(result.verifiedCount, 1);
  assert.strictEqual(result.verified[0].citation.ledgerId, 'ledger-42');
});
