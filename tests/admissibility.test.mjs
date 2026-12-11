// Tests for the Proof-or-Stop admissibility gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AdmissibilityGate, AdmissibilityConfig, computeEvidenceHash } from '../lib/verify/admissibility.mjs';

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

test('admissibility gate accepts valid evidence (all 7 predicates pass)', () => {
  const gate = new AdmissibilityGate();
  const evidence = validEvidence();
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, true);
  assert.equal(decision.failedPredicates.length, 0);
});

test('admissibility gate rejects stale evidence (Fresh predicate)', () => {
  const gate = new AdmissibilityGate(new AdmissibilityConfig({ freshnessWindowMs: 1000 }));
  const evidence = validEvidence({ timestamp: Date.now() - 2000 });
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, false);
  assert.ok(decision.failedPredicates.some((p) => p.predicate === 'Fresh'));
});

test('admissibility gate rejects evidence with missing fields (Complete predicate)', () => {
  const gate = new AdmissibilityGate();
  const evidence = validEvidence();
  delete evidence.producer;
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, false);
  assert.ok(decision.failedPredicates.some((p) => p.predicate === 'Complete'));
});

test('admissibility gate rejects tampered hash (IntegrityVerified predicate)', () => {
  const gate = new AdmissibilityGate();
  const evidence = validEvidence();
  evidence.hash = 'tampered-hash-value';
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, false);
  assert.ok(decision.failedPredicates.some((p) => p.predicate === 'IntegrityVerified'));
});

test('admissibility gate rejects unauthorized producer (ProducerAuthorized predicate)', () => {
  const gate = new AdmissibilityGate(new AdmissibilityConfig({ authorizedProducers: new Set(['authorized_agent']) }));
  const evidence = validEvidence({ producer: 'unauthorized_agent' });
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, false);
  assert.ok(decision.failedPredicates.some((p) => p.predicate === 'ProducerAuthorized'));
});

test('admissibility gate accepts any producer when no authorization configured', () => {
  const gate = new AdmissibilityGate(new AdmissibilityConfig({ authorizedProducers: new Set() }));
  const evidence = validEvidence({ producer: 'any_agent' });
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, true);
});

test('admissibility gate rejects missing execution attestation (ExecutionAttested predicate)', () => {
  const gate = new AdmissibilityGate(new AdmissibilityConfig({ requireExecutionAttestation: true }));
  const evidence = validEvidence();
  delete evidence.attestation;
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, false);
  assert.ok(decision.failedPredicates.some((p) => p.predicate === 'ExecutionAttested'));
});

test('admissibility gate skips execution attestation when not required', () => {
  const gate = new AdmissibilityGate(new AdmissibilityConfig({ requireExecutionAttestation: false }));
  const evidence = validEvidence();
  delete evidence.attestation;
  evidence.hash = computeEvidenceHash(evidence);
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, true);
});

test('admissibility gate rejects mismatched claimHash (Supports predicate)', () => {
  const gate = new AdmissibilityGate();
  const evidence = validEvidence({ claimHash: 'wrong-hash' });
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, false);
  assert.ok(decision.failedPredicates.some((p) => p.predicate === 'Supports'));
});

test('admissibility gate rejects rejected outcome (OutcomeAccepted predicate)', () => {
  const gate = new AdmissibilityGate(new AdmissibilityConfig({ requireOutcomeAcceptance: true }));
  const evidence = validEvidence({ outcome: 'rejected' });
  const decision = gate.evaluate(evidence);
  assert.equal(decision.admissible, false);
  assert.ok(decision.failedPredicates.some((p) => p.predicate === 'OutcomeAccepted'));
});

test('admissibility gate assertAdmissible throws on failure', () => {
  const gate = new AdmissibilityGate(new AdmissibilityConfig({ freshnessWindowMs: 1000 }));
  const evidence = validEvidence({ timestamp: Date.now() - 2000 });
  assert.throws(() => gate.assertAdmissible(evidence), { code: 'EVIDENCE_INADMISSIBLE' });
});

test('admissibility gate assertAdmissible returns decision on success', () => {
  const gate = new AdmissibilityGate();
  const evidence = validEvidence();
  const decision = gate.assertAdmissible(evidence);
  assert.equal(decision.admissible, true);
});

test('computeEvidenceHash is deterministic', () => {
  const h1 = computeEvidenceHash({ a: 1, b: 2 });
  const h2 = computeEvidenceHash({ b: 2, a: 1 });
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
});
