import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CreditsLedger, makeCreditsLedger, isBlockedSource } from '../lib/studio/credits.mjs';

test('credits: addAsset and canRelease', () => {
  const ledger = new CreditsLedger();
  assert.equal(ledger.canRelease(), false); // no assets
  ledger.addAsset({ id: 'a1', source: 'kenney', license: 'CC0', rights: 'cleared' });
  assert.equal(ledger.canRelease(), true);
  assert.equal(ledger.unapprovedAssets().length, 0);
});

test('credits: unknown rights block release', () => {
  const ledger = new CreditsLedger();
  ledger.addAsset({ id: 'a1', source: 'kenney', license: 'CC0', rights: 'cleared' });
  ledger.addAsset({ id: 'a2', source: 'unknown', license: 'unknown', rights: 'unknown' });
  assert.equal(ledger.canRelease(), false);
  assert.equal(ledger.unapprovedAssets().length, 1);
  assert.equal(ledger.unapprovedAssets()[0].id, 'a2');
});

test('credits: recordDecision', () => {
  const ledger = new CreditsLedger();
  ledger.addAsset({ id: 'a1', source: 'kenney', license: 'CC0', rights: 'cleared' });
  const d = ledger.recordDecision({
    episodeTitle: 'The Last Knock',
    masterHash: 'abc123',
    reviewer: 'tester',
    audienceClassification: 'general',
    approved: true,
  });
  assert.equal(d.approved, true);
  assert.equal(d.releaseBlocked, false);
  assert.equal(d.masterHash, 'abc123');
});

test('credits: blocked source', () => {
  assert.equal(isBlockedSource('hunyuan3d'), true);
  assert.equal(isBlockedSource('kenney'), false);
});

test('credits: makeCreditsLedger', () => {
  const ledger = makeCreditsLedger();
  assert.ok(ledger instanceof CreditsLedger);
});
