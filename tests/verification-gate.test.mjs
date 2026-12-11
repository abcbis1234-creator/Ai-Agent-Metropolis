// Tests for the unified VerificationGate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VerificationGate, makeVerificationGate } from '../lib/verify/verification-gate.mjs';
import { AdmissibilityConfig } from '../lib/verify/admissibility.mjs';
import { ClaimLedger } from '../lib/verify/claim-ledger.mjs';
import { generateEnvelopeKeypair, EnvelopeVerifier } from '../lib/verify/envelope.mjs';
import { computeEvidenceHash } from '../lib/verify/admissibility.mjs';

function validEvidence(overrides = {}) {
  const base = {
    id: 'ev-1',
    claim: 'The city budget was approved on Tuesday',
    evidence: { source: 'city-council', document: 'budget-2024.pdf' },
    producer: 'test_agent',
    timestamp: Date.now(),
    attestation: { executor: 'runner-1', status: 'ok' },
    hash: '',
    ...overrides,
  };
  base.hash = computeEvidenceHash(base);
  return base;
}

test('verification gate passes when all three layers succeed', async () => {
  const keypair = generateEnvelopeKeypair();
  const verifier = new EnvelopeVerifier();
  verifier.registerKey('test_agent', keypair.publicKey);

  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig(),
    claimLedger: new ClaimLedger(),
    envelopeVerifier: verifier,
    requireCitation: false,
    requireEnvelope: true,
  });

  const envelope = keypair.sign({ actor: 'test_agent', ref: 'refs/heads/main', payload: { commit: 'abc' } });
  const evidence = validEvidence();

  const result = await gate.evaluate({ evidence, envelope });
  assert.equal(result.passed, true);
  assert.equal(result.admissible, true);
  assert.equal(result.envelopeValid, true);
});

test('verification gate fails when admissibility fails', async () => {
  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig({ freshnessWindowMs: 1000 }),
    requireCitation: false,
    requireEnvelope: false,
  });

  const evidence = validEvidence({ timestamp: Date.now() - 2000 });
  const result = await gate.evaluate({ evidence });
  assert.equal(result.passed, false);
  assert.equal(result.admissible, false);
  assert.ok(result.failedLayers.includes('admissibility'));
});

test('verification gate fails when envelope is missing and required', async () => {
  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig(),
    requireCitation: false,
    requireEnvelope: true,
  });

  const evidence = validEvidence();
  const result = await gate.evaluate({ evidence });
  assert.equal(result.passed, false);
  assert.ok(result.failedLayers.includes('envelope'));
});

test('verification gate assertVerified throws on failure', async () => {
  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig({ freshnessWindowMs: 1000 }),
    requireCitation: false,
    requireEnvelope: false,
  });

  const evidence = validEvidence({ timestamp: Date.now() - 2000 });
  await assert.rejects(
    () => gate.assertVerified({ evidence }),
    { code: 'VERIFICATION_FAILED' }
  );
});

test('verification gate assertVerified returns result on success', async () => {
  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig(),
    requireCitation: false,
    requireEnvelope: false,
  });

  const evidence = validEvidence();
  const result = await gate.assertVerified({ evidence });
  assert.equal(result.passed, true);
});

test('verification gate citation check fails when no claimId provided', async () => {
  const ledger = new ClaimLedger();
  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig(),
    claimLedger: ledger,
    requireCitation: true,
    requireEnvelope: false,
  });

  const evidence = validEvidence();
  const result = await gate.evaluate({ evidence });
  assert.equal(result.passed, false);
  assert.ok(result.failedLayers.includes('citation'));
});

test('verification gate citation check passes with valid citation', async () => {
  const ledger = new ClaimLedger();
  const entry = ledger.append({ type: 'claim', claim: 'Premise', evidence: 'e', provenance: [] });
  await ledger.cite(entry.id, 'Premise');

  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig(),
    claimLedger: ledger,
    requireCitation: true,
    requireEnvelope: false,
  });

  const { atomicClaims } = ledger.decompose({
    claimText: 'Premise is established.',
    citations: [{ entryId: entry.id, claimId: 'ac-0', claim: 'Premise is established' }],
    evidenceHash: 'hash',
    claimId: 'ac-0',
  });

  const evidence = validEvidence();
  const result = await gate.evaluate({ evidence, claimId: atomicClaims[0].id });
  assert.equal(result.passed, true);
  assert.equal(result.citationValid, true);
});

test('verification gate decomposeClaim delegates to claim ledger', () => {
  const ledger = new ClaimLedger();
  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig(),
    claimLedger: ledger,
    requireCitation: false,
    requireEnvelope: false,
  });

  const { atomicClaims } = gate.decomposeClaim({
    claimText: 'Alpha is true. Beta is true.',
    citations: [],
    evidenceHash: 'hash',
    claimId: 'dc-0',
  });

  assert.ok(Array.isArray(atomicClaims));
});

test('verification gate decomposeClaim throws without claim ledger', () => {
  const gate = new VerificationGate({
    admissibilityConfig: new AdmissibilityConfig(),
    requireCitation: false,
    requireEnvelope: false,
  });
  assert.throws(() => gate.decomposeClaim({ claimText: 'test', citations: [], evidenceHash: 'h', claimId: 'x' }), /no claim ledger/);
});

test('makeVerificationGate creates a functional gate', () => {
  const gate = makeVerificationGate({
    admissibilityConfig: new AdmissibilityConfig(),
    requireCitation: false,
    requireEnvelope: false,
  });
  assert.ok(gate instanceof VerificationGate);
  assert.ok(typeof gate.evaluate === 'function');
  assert.ok(typeof gate.assertVerified === 'function');
});
