import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listAssets, getAsset, unapprovedAssets, allCleared, ASSET_DIRS } from '../lib/studio/asset-manifest.mjs';

test('asset-manifest: lists pilot assets', () => {
  const assets = listAssets();
  assert.ok(assets.length >= 12);
  assert.ok(assets.some((a) => a.id === 'voice-tavi-l01'));
  assert.ok(assets.some((a) => a.id === 'glb-tavi-v1'));
  assert.ok(assets.some((a) => a.id === 'glb-bot-v1'));
  assert.ok(assets.some((a) => a.id === 'sfx-knock'));
  assert.ok(assets.some((a) => a.id === 'music-ambient-depot'));
});

test('asset-manifest: getAsset returns entry', () => {
  const a = getAsset('voice-tavi-l01');
  assert.equal(a.id, 'voice-tavi-l01');
  assert.equal(a.stem, 'dialogue');
  assert.equal(a.source, 'recorded-local');
  assert.equal(a.license, 'original-consent');
  assert.equal(a.rights, 'unknown');
});

test('asset-manifest: getAsset unknown returns null', () => {
  assert.equal(getAsset('nope'), null);
});

test('asset-manifest: all assets start unapproved (rights unknown)', () => {
  const unapproved = unapprovedAssets();
  assert.ok(unapproved.length > 0);
  assert.equal(allCleared(), false);
  // Every asset should be unapproved initially
  for (const a of listAssets()) {
    assert.equal(a.rights, 'unknown');
  }
});

test('asset-manifest: asset dirs defined', () => {
  assert.ok(Array.isArray(ASSET_DIRS));
  assert.ok(ASSET_DIRS.includes('assets/audio/voice'));
  assert.ok(ASSET_DIRS.includes('assets/models'));
});

test('asset-manifest: hunyuan3d not in manifest (blocked)', () => {
  const ids = listAssets().map((a) => a.id);
  assert.ok(!ids.some((id) => id.includes('hunyuan')));
});
