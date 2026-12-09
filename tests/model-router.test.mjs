import test from 'node:test';
import assert from 'node:assert/strict';
import { routeModel, fallbackChain, listRouteableModels } from '../lib/model-router.mjs';
import { providerQuota } from '../lib/provider-quota.mjs';

function resetQuota() {
  providerQuota.resetAllUsage();
}

test('routeModel: groq is preferred when configured and healthy', () => {
  resetQuota();
  process.env.GROQ_API_KEY = 'test-key';
  const r = routeModel('summarize '.repeat(250) + 'this article in three sentences', {});
  assert.equal(r.tier, 'free-api');
  assert.equal(r.provider, 'groq');
  assert.ok(r.cost === 0);
  delete process.env.GROQ_API_KEY;
  resetQuota();
});

test('routeModel: falls back to mock when no provider configured', () => {
  resetQuota();
  delete process.env.GROQ_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  const r = routeModel('anything', {});
  assert.equal(r.provider, 'mock');
  assert.equal(r.tier, 'local');
  resetQuota();
});

test('routeModel: forceProvider override', () => {
  resetQuota();
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const r = routeModel('anything', { forceProvider: 'anthropic' });
  assert.equal(r.provider, 'anthropic');
  assert.equal(r.tier, 'paid');
  delete process.env.ANTHROPIC_API_KEY;
  resetQuota();
});

test('fallbackChain: starts with primary if configured', () => {
  resetQuota();
  process.env.GROQ_API_KEY = 'test-key';
  const chain = fallbackChain('groq');
  assert.equal(chain[0], 'groq');
  assert.ok(chain.includes('mock'));
  assert.equal(chain[chain.length - 1], 'mock');
  delete process.env.GROQ_API_KEY;
  resetQuota();
});

test('fallbackChain: mock is last', () => {
  resetQuota();
  // Ensure only mock is configured.
  delete process.env.GROQ_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  const chain = fallbackChain('mock');
  assert.equal(chain[0], 'mock');
  assert.equal(chain[chain.length - 1], 'mock');
  resetQuota();
});

test('listRouteableModels: returns annotated models', () => {
  resetQuota();
  const models = listRouteableModels();
  assert.ok(models.length > 0);
  for (const m of models) {
    assert.ok(m.id);
    assert.ok(m.model === null || typeof m.model === 'string');
    assert.ok(m.tier);
    assert.ok(m.provider);
    assert.ok(typeof m.cost === 'number');
    assert.ok(typeof m.configured === 'boolean');
  }
  resetQuota();
});
