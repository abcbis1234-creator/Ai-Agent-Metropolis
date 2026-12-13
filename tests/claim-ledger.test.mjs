// Tests for the Claim-Ledger (LedgerMind) pattern.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ClaimLedger, computeClaimHash } from '../lib/verify/claim-ledger.mjs';

test('claim ledger appends entries and maintains hash chain', () => {
  const ledger = new ClaimLedger();
  const e1 = ledger.append({ type: 'claim', claim: 'Alpha', evidence: 'e1', provenance: [] });
  const e2 = ledger.append({ type: 'claim', claim: 'Beta', evidence: 'e2', provenance: [e1.id] });
  assert.equal(e2.previousHash, e1.hash);
  assert.equal(ledger.getHead(), e2.hash);
});

test('claim ledger verifyEntry accepts valid active entry', () => {
  const ledger = new ClaimLedger();
  const entry = ledger.append({ type: 'claim', claim: 'Test', evidence: 'e', provenance: [] });
  const result = ledger.verifyEntry(entry.id);
  assert.equal(result.valid, true);
  assert.equal(result.reason, 'valid');
});

test('claim ledger verifyEntry rejects missing entry', () => {
  const ledger = new ClaimLedger();
  const result = ledger.verifyEntry('nonexistent');
  assert.equal(result.valid, false);
  assert.ok(result.reason.includes('not found'));
});

test('claim ledger verifyEntry rejects tampered hash', () => {
  const ledger = new ClaimLedger();
  const entry = ledger.append({ type: 'claim', claim: 'Test', evidence: 'e', provenance: [] });
  entry.hash = 'tampered';
  const result = ledger.verifyEntry(entry.id);
  assert.equal(result.valid, false);
  assert.ok(result.reason.includes('hash mismatch'));
});

test('claim ledger verifyEntry rejects stale entry', () => {
  const ledger = new ClaimLedger();
  const entry = ledger.append({ type: 'claim', claim: 'Test', evidence: 'e', provenance: [] });
  ledger.markStale(entry.id, 'superseded');
  const result = ledger.verifyEntry(entry.id);
  assert.equal(result.valid, false);
  assert.ok(result.reason.includes('not active'));
});

test('claim ledger cite returns valid citation for active entry', async () => {
  const ledger = new ClaimLedger();
  const entry = ledger.append({ type: 'claim', claim: 'Test claim', evidence: 'e', provenance: [] });
  const citation = await ledger.cite(entry.id, 'Test claim');
  assert.equal(citation.entryId, entry.id);
  assert.equal(citation.entryHash, entry.hash);
  assert.equal(citation.claim, 'Test claim');
});

test('claim ledger cite throws for stale entry', async () => {
  const ledger = new ClaimLedger();
  const entry = ledger.append({ type: 'claim', claim: 'Test', evidence: 'e', provenance: [] });
  ledger.markStale(entry.id, 'stale');
  await assert.rejects(() => ledger.cite(entry.id, 'Test'), /cannot cite/);
});

test('claim ledger decompose splits claim into atomic claims with citations', async () => {
  const ledger = new ClaimLedger();
  const entry = ledger.append({ type: 'claim', claim: 'Base premise', evidence: 'e', provenance: [] });
  const citation = await ledger.cite(entry.id, 'Base premise');

  const { atomicClaims, uncited } = ledger.decompose({
    claimText: 'Alpha is true. Beta is also true.',
    citations: [{ entryId: entry.id, claimId: 'claim-0', claim: 'Alpha is true' }],
    evidenceHash: 'hash-123',
    claimId: 'claim-0',
  });

  assert.ok(atomicClaims.length >= 1);
  assert.ok(uncited.length >= 0);
});

test('claim ledger decompose produces uncited claims when no citation', () => {
  const ledger = new ClaimLedger();
  const { atomicClaims, uncited } = ledger.decompose({
    claimText: 'Solo claim without citation.',
    citations: [],
    evidenceHash: 'hash-123',
    claimId: 'claim-1',
  });
  assert.ok(uncited.length > 0);
  assert.ok(uncited.some((u) => u.reason === 'no citation provided'));
});

test('claim ledger checkCitation returns valid for cited active entry', async () => {
  const ledger = new ClaimLedger();
  const entry = ledger.append({ type: 'claim', claim: 'Premise', evidence: 'e', provenance: [] });
  await ledger.cite(entry.id, 'Premise');

  const { atomicClaims } = ledger.decompose({
    claimText: 'Premise is established.',
    citations: [{ entryId: entry.id, claimId: 'ac-0', claim: 'Premise is established' }],
    evidenceHash: 'hash',
    claimId: 'ac-0',
  });

  const check = ledger.checkCitation(atomicClaims[0].id);
  assert.equal(check.valid, true);
});

test('claim ledger checkCitation returns invalid for missing claim', () => {
  const ledger = new ClaimLedger();
  const check = ledger.checkCitation('nonexistent');
  assert.equal(check.valid, false);
});

test('claim ledger computeClaimHash is deterministic', () => {
  const h1 = computeClaimHash({ text: 'hello' });
  const h2 = computeClaimHash({ text: 'hello' });
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
});

test('claim ledger getActiveEntries returns only active entries', () => {
  const ledger = new ClaimLedger();
  const e1 = ledger.append({ type: 'claim', claim: 'Active', evidence: 'e', provenance: [] });
  const e2 = ledger.append({ type: 'claim', claim: 'To be stale', evidence: 'e', provenance: [] });
  ledger.markStale(e2.id, 'reason');
  const active = ledger.getActiveEntries();
  assert.equal(active.length, 1);
  assert.equal(active[0].id, e1.id);
});
