// Tests for the Matrix Scroll signed envelope.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateEnvelopeKeypair,
  EnvelopeKeypair,
  EnvelopeVerifier,
  CommitEnvelope,
  signCommitEnvelope,
  verifyCommitEnvelope,
  makeEnvelopeVerifier,
} from '../lib/verify/envelope.mjs';

test('generateEnvelopeKeypair produces valid Ed25519 keypair', () => {
  const keypair = generateEnvelopeKeypair();
  assert.ok(keypair.publicKey.startsWith('-----BEGIN PUBLIC KEY-----'));
  assert.ok(keypair.privateKey.startsWith('-----BEGIN PRIVATE KEY-----'));
});

test('EnvelopeKeypair sign and verify round-trip', () => {
  const keypair = generateEnvelopeKeypair();
  const envelope = keypair.sign({
    actor: 'alice',
    ref: 'refs/heads/main',
    payload: { commit: 'abc123', message: 'feat: add verification' },
    timestamp: Date.now(),
  });
  assert.equal(envelope.actor, 'alice');
  assert.equal(envelope.ref, 'refs/heads/main');
  assert.ok(envelope.signature);
  assert.equal(envelope.schema, 'matrix-scroll/v1');

  const result = keypair.verify(envelope);
  assert.equal(result.valid, true);
  assert.equal(result.reason, 'valid');
});

test('EnvelopeKeypair.verify rejects tampered signature', () => {
  const keypair = generateEnvelopeKeypair();
  const envelope = keypair.sign({
    actor: 'alice',
    ref: 'refs/heads/main',
    payload: { commit: 'abc123' },
  });
  envelope.signature = 'tampered-signature';
  const result = keypair.verify(envelope);
  assert.equal(result.valid, false);
});

test('EnvelopeKeypair.verify rejects tampered payload', () => {
  const keypair = generateEnvelopeKeypair();
  const envelope = keypair.sign({
    actor: 'alice',
    ref: 'refs/heads/main',
    payload: { commit: 'abc123' },
  });
  envelope.payload = { commit: 'tampered' };
  const result = keypair.verify(envelope);
  assert.equal(result.valid, false);
});

test('EnvelopeKeypair.computeContentHash is deterministic', () => {
  const keypair = generateEnvelopeKeypair();
  const e1 = keypair.sign({ actor: 'a', ref: 'r', payload: { x: 1 }, timestamp: 1000 });
  const e2 = keypair.sign({ actor: 'a', ref: 'r', payload: { x: 1 }, timestamp: 1000 });
  assert.equal(e1.computeContentHash(), e2.computeContentHash());
});

test('EnvelopeVerifier verifies envelope with registered key', () => {
  const keypair = generateEnvelopeKeypair();
  const verifier = new EnvelopeVerifier();
  verifier.registerKey('alice', keypair.publicKey);

  const envelope = keypair.sign({
    actor: 'alice',
    ref: 'refs/heads/main',
    payload: { commit: 'abc123' },
  });

  const result = verifier.verify(envelope);
  assert.equal(result.valid, true);
});

test('EnvelopeVerifier rejects envelope with unknown actor', () => {
  const keypair = generateEnvelopeKeypair();
  const verifier = new EnvelopeVerifier();
  verifier.registerKey('alice', keypair.publicKey);

  const envelope = keypair.sign({
    actor: 'bob',
    ref: 'refs/heads/main',
    payload: { commit: 'abc123' },
  });

  const result = verifier.verify(envelope);
  assert.equal(result.valid, false);
  assert.ok(result.reason.includes('no public key registered'));
});

test('EnvelopeVerifier rejects envelope with mismatched public key', () => {
  const keypair1 = generateEnvelopeKeypair();
  const keypair2 = generateEnvelopeKeypair();
  const verifier = new EnvelopeVerifier();
  verifier.registerKey('alice', keypair1.publicKey);

  const envelope = keypair2.sign({
    actor: 'alice',
    ref: 'refs/heads/main',
    payload: { commit: 'abc123' },
  });
  // Override publicKey to match registered actor but use different key's signature
  envelope.publicKey = keypair1.publicKey;

  const result = verifier.verify(envelope);
  assert.equal(result.valid, false);
});

test('EnvelopeVerifier verifies multiple envelopes', () => {
  const keypair = generateEnvelopeKeypair();
  const verifier = new EnvelopeVerifier();
  verifier.registerKey('alice', keypair.publicKey);

  const e1 = keypair.sign({ actor: 'alice', ref: 'refs/heads/main', payload: { n: 1 } });
  const e2 = keypair.sign({ actor: 'alice', ref: 'refs/heads/main', payload: { n: 2 } });

  const result = verifier.verifyAll([e1, e2]);
  assert.equal(result.allValid, true);
  assert.equal(result.results.length, 2);
});

test('signCommitEnvelope helper creates signed envelope', () => {
  const keypair = generateEnvelopeKeypair();
  const envelope = signCommitEnvelope({
    actor: 'bob',
    ref: 'refs/heads/develop',
    payload: { commit: 'def456' },
    keypair,
  });
  assert.equal(envelope.actor, 'bob');
  assert.equal(envelope.ref, 'refs/heads/develop');
});

test('verifyCommitEnvelope helper verifies envelope', () => {
  const keypair = generateEnvelopeKeypair();
  const verifier = makeEnvelopeVerifier({ alice: keypair.publicKey });
  const envelope = keypair.sign({ actor: 'alice', ref: 'refs/heads/main', payload: {} });
  const result = verifyCommitEnvelope(envelope, verifier);
  assert.equal(result.valid, true);
});

test('CommitEnvelope.toJSON includes schema and all fields', () => {
  const keypair = generateEnvelopeKeypair();
  const envelope = keypair.sign({ actor: 'a', ref: 'r', payload: { x: 1 } });
  const json = envelope.toJSON();
  assert.equal(json.schema, 'matrix-scroll/v1');
  assert.equal(json.actor, 'a');
  assert.equal(json.ref, 'r');
  assert.ok(json.signature);
  assert.ok(json.publicKey);
  assert.ok(json.timestamp);
});
