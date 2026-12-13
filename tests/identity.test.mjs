import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createIdentity, resolveDID, registerDID,
  issueCredential, verifyCredential,
  createPresentation, verifyPresentation,
  registerTrustedIssuer, unregisterTrustedIssuer,
} from '../lib/identity.mjs';

test('createIdentity produces DID doc and key pair', () => {
  const { did, doc, keyPair } = createIdentity({ label: 'scout', capabilities: ['recall'] });
  assert.ok(did.startsWith('did:key:'));
  assert.equal(doc.id, did);
  assert.equal(doc.label, 'scout');
  assert.ok(doc.capabilities.includes('recall'));
  assert.ok(doc.verificationMethod.length > 0);
  assert.ok(keyPair.publicKey && keyPair.privateKey);
});

test('DID document has required W3C fields', () => {
  const { doc } = createIdentity({ label: 'builder', capabilities: ['calculator'] });
  assert.equal(doc['@context'], 'https://www.w3.org/ns/did/v1');
  assert.ok(doc.authentication.length > 0);
  assert.ok(doc.assertionMethod.length > 0);
  assert.ok(doc.capabilityInvocation.length > 0);
  assert.ok(doc.capabilityDelegation.length > 0);
  const vm = doc.verificationMethod[0];
  assert.equal(vm.type, 'Ed25519VerificationKey2020');
  assert.equal(vm.controller, doc.id);
  assert.ok(vm.publicKeyMultibase.startsWith('z'));
});

test('register and resolve DID', () => {
  const registry = {};
  const { doc } = createIdentity({ label: 'critic' });
  registerDID(doc, registry);
  const resolved = resolveDID(doc.id, registry);
  assert.equal(resolved.id, doc.id);
  assert.equal(resolved.label, 'critic');
  assert.equal(resolveDID('did:key:nonexistent', registry), undefined);
});

test('issue and verify credential', () => {
  const { did: issuerDid, doc: issuerDoc, keyPair: issuerKey } = createIdentity({ label: 'issuer' });
  const { did: subjectDid } = createIdentity({ label: 'subject' });
  const registry = {};
  registerDID(issuerDoc, registry);
  registerTrustedIssuer(issuerDid);

  const vc = issueCredential({
    issuerDid, subjectDid,
    claims: { role: 'builder', tool: 'calculator' },
    expiryDays: 30,
    privateKey: issuerKey.privateKey,
    publicKey: issuerKey.publicKey,
  });
  assert.ok(vc.id);
  assert.ok(vc.issuer === issuerDid);
  assert.ok(vc.credentialSubject.id === subjectDid);
  assert.ok(vc.credentialSubject.role === 'builder');
  assert.ok(vc.proof.jws);

  const result = verifyCredential(vc, new Set([issuerDid]));
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);

  unregisterTrustedIssuer(issuerDid);
  const untrusted = verifyCredential(vc); // uses default TRUSTED_ISSUERS (empty after unregister)
  assert.equal(untrusted.valid, false);
  assert.ok(untrusted.errors.includes('untrusted_issuer'));
});

test('expired credential is invalid', () => {
  const { did: issuerDid, keyPair } = createIdentity({ label: 'issuer' });
  const { did: subjectDid } = createIdentity({ label: 'subject' });
  const vc = issueCredential({
    issuerDid, subjectDid,
    claims: { role: 'builder' },
    expiryDays: -1, // already expired
    privateKey: keyPair.privateKey,
  });
  const result = verifyCredential(vc, new Set([issuerDid]));
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes('expired_credential'));
});

test('create and verify presentation', () => {
  const { did: issuerDid, doc: issuerDoc, keyPair: issuerKey } = createIdentity({ label: 'issuer' });
  const { did: holderDid, keyPair: holderKey } = createIdentity({ label: 'holder' });
  const { did: verifierDid, doc: verifierDoc } = createIdentity({ label: 'verifier' });
  const registry = {};
  registerDID(issuerDoc, registry);
  registerDID(verifierDoc, registry);
  registerTrustedIssuer(issuerDid);
  registerTrustedIssuer(verifierDid);

  const vc = issueCredential({
    issuerDid, subjectDid: holderDid,
    claims: { role: 'reviewer' },
    expiryDays: 30,
    privateKey: issuerKey.privateKey,
  });

  const vp = createPresentation({
    holderDid, vc, verifierDid,
    challenge: 'challenge-123',
    privateKey: holderKey.privateKey,
  });
  assert.ok(vp.holder === holderDid);
  assert.ok(vp.challenge === 'challenge-123');
  assert.ok(vp.verifier === verifierDid);
  assert.ok(vp.proof.jws);

  const result = verifyPresentation(vp, new Set([issuerDid, verifierDid]));
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
});

test('presentation with invalid credential is rejected', () => {
  const { did: issuerDid, keyPair } = createIdentity({ label: 'issuer' });
  const { did: holderDid, keyPair: holderKey } = createIdentity({ label: 'holder' });
  const vc = issueCredential({
    issuerDid, subjectDid: holderDid,
    claims: { role: 'builder' },
    expiryDays: -1,
    privateKey: keyPair.privateKey,
  });
  const vp = createPresentation({
    holderDid, vc, verifierDid: 'did:key:verifier',
    privateKey: holderKey.privateKey,
  });
  const result = verifyPresentation(vp, new Set([issuerDid]));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('expired_credential')));
});
