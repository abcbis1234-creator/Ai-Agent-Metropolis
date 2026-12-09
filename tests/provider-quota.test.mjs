import test from 'node:test';
import assert from 'node:assert/strict';
import { canRequest, recordUsage, getDashboard, resetUsage, resetAllUsage } from '../lib/provider-quota.mjs';

test('providerQuota: canRequest returns allowed for fresh provider', () => {
  resetAllUsage();
  const r = canRequest('groq');
  assert.equal(r.allowed, true);
  assert.ok(r.reason);
});

test('providerQuota: recordUsage tracks tokens', () => {
  resetAllUsage();
  recordUsage('groq', { tokens: 500, cost: 0.001, requests: 1 });
  const d = getDashboard();
  assert.equal(d.groq.usage.tokens, 500);
  assert.equal(d.groq.usage.requests, 1);
});

test('providerQuota: quota blocks when limits exceeded', () => {
  resetAllUsage();
  // Record 200001 tokens with requests: 0 to avoid hitting rpm limit
  for (let i = 0; i < 200001; i += 5000) {
    recordUsage('groq', { tokens: 5000, cost: 0, requests: 0 });
  }
  const r = canRequest('groq');
  assert.equal(r.allowed, false);
  assert.ok(r.reason.length > 0);
});

test('providerQuota: dashboard returns all known providers', () => {
  resetAllUsage();
  const d = getDashboard();
  assert.ok(d.groq);
  assert.ok(d.google);
  assert.ok(d.openrouter);
  assert.ok(d.mock);
  for (const [id, p] of Object.entries(d)) {
    assert.ok(p.provider);
    assert.ok(p.quota);
    assert.ok(p.usage);
    assert.ok(p.remaining);
    assert.ok(p.percentUsed);
    assert.ok(typeof p.canRequest === 'boolean');
    assert.ok(typeof p.healthy === 'boolean');
  }
});

test('providerQuota: reset clears usage', () => {
  resetAllUsage();
  recordUsage('groq', { tokens: 100, cost: 0.001, requests: 1 });
  resetUsage('groq');
  const d = getDashboard();
  assert.equal(d.groq.usage.tokens, 0);
  assert.equal(d.groq.usage.requests, 0);
});
