import { test } from 'node:test';
import assert from 'node:assert';
import { runCanary, estimateRunCost, checkCeiling } from '../lib/liveness.mjs';

test('runCanary requires injected createApp (boundary Rule B)', async () => {
  await assert.rejects(() => runCanary({ provider: 'mock' }), /injected createApp/);
});

test('runCanary boots the real app and completes a mock canary mission', async () => {
  const { createApp } = await import('../server.mjs');
  const result = await runCanary({ provider: 'mock', timeout: 60_000, createApp });
  assert.strictEqual(result.ok, true);
  assert.ok(Number.isInteger(result.port) && result.port > 0);
});

test('estimateRunCost prices local models at zero and cloud models per rates', () => {
  const local = estimateRunCost({ model: 'llama3.2', estimatedInputTokens: 2000, estimatedOutputTokens: 800, estimatedToolCalls: 3 });
  assert.strictEqual(local.estimatedUSD, 0.003);
  const cloud = estimateRunCost({ model: 'gpt-4o-mini', estimatedInputTokens: 1_000_000, estimatedOutputTokens: 0, estimatedToolCalls: 0 });
  assert.strictEqual(cloud.estimatedUSD, 0.15);
  assert.strictEqual(cloud.breakdown.model, 'gpt-4o-mini');
});

test('checkCeiling reports remaining headroom honestly', () => {
  assert.deepStrictEqual(checkCeiling(0.25, 1), { ok: true, estimatedUSD: 0.25, ceilingUSD: 1, remaining: 0.75 });
  assert.strictEqual(checkCeiling(2, 1).ok, false);
});
