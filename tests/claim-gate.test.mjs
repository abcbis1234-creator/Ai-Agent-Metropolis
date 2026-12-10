import { test } from 'node:test';
import assert from 'node:assert';
import { verifyClaims, splitIntoClaims } from '../lib/verification/claim-gate.mjs';

function makeMockArchivist(memories = []) {
  return {
    retrieve: (query, { k = 3 } = {}) => {
      const q = query.toLowerCase();
      return memories
        .filter((m) => {
          const text = typeof m === 'string' ? m : String(m.text ?? '');
          return text.toLowerCase().split(/\s+/).some((w) => q.includes(w));
        })
        .slice(0, k);
    },
  };
}

test('splitIntoClaims splits text into atomic claims', () => {
  const claims = splitIntoClaims('2+2 equals 4. The sky is blue.');
  assert.ok(claims.length >= 2);
  assert.ok(claims.some((c) => c.includes('2+2')));
  assert.ok(claims.some((c) => c.includes('sky is blue')));
});

test('verifyClaims verifies arithmetic claim', async () => {
  const result = await verifyClaims('2+2 equals 4.', makeMockArchivist());
  const arithmetic = result.verified.find((c) => c.type === 'arithmetic');
  assert.ok(arithmetic, 'arithmetic claim should be verified');
});

test('verifyClaims flags incorrect arithmetic', async () => {
  const result = await verifyClaims('2+2 equals 5.', makeMockArchivist());
  assert.ok(result.unverified.length > 0, 'incorrect arithmetic should be unverified');
  const arith = result.unverified.find((c) => c.type === 'arithmetic');
  assert.ok(arith, 'arithmetic claim should be in unverified');
});

test('verifyClaims verifies factual claim from archivist', async () => {
  const archivist = makeMockArchivist(['The capital of France is Paris.']);
  const result = await verifyClaims('The capital of France is Paris.', archivist);
  const factual = result.verified.find((c) => c.type === 'factual');
  assert.ok(factual, 'factual claim supported by archivist should be verified');
});

test('verifyClaims flags unsupported factual claim', async () => {
  const archivist = makeMockArchivist(['The capital of France is Paris.']);
  const result = await verifyClaims('The capital of Germany is London.', archivist);
  const factual = result.unverified.find((c) => c.type === 'factual');
  assert.ok(factual, 'unsupported factual claim should be unverified');
});

test('verifyClaims returns correct counts', async () => {
  const result = await verifyClaims('2+2 equals 4. The sky is blue.', makeMockArchivist());
  assert.equal(result.claimCount, result.verified.length + result.unverified.length);
  assert.equal(result.allVerified, result.unverified.length === 0);
});

test('verifyClaims handles empty text', async () => {
  const result = await verifyClaims('', makeMockArchivist());
  assert.equal(result.claimCount, 0);
  assert.equal(result.verifiedCount, 0);
  assert.equal(result.unverifiedCount, 0);
  assert.ok(result.allVerified);
});
