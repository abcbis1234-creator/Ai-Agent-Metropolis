import test from 'node:test';
import assert from 'node:assert/strict';
import { route, TIERS, estimateCost } from '../lib/routing/free-first.mjs';

test('route picks local tier for simple tasks', () => {
  const r = route({ message: 'what is 2+2?' });
  assert.equal(r.tier, 'local');
  assert.equal(r.cost, 0);
});

test('route picks a higher tier for complex tasks', () => {
  const r = route({ message: 'Design a distributed systems migration plan with tradeoffs, risks, and a phased rollout across 12 services.' });
  assert.ok(['free-api', 'paid'].includes(r.tier), `expected paid/free-api, got ${r.tier}`);
});

test('route honours maxCost budget constraint', () => {
  const r = route({ message: 'complex task '.repeat(20), context: { maxCost: 0 } });
  assert.equal(r.cost, 0);
  assert.equal(r.tier, 'local');
});

test('route honours forceTier override', () => {
  const r = route({ message: 'anything', context: { forceTier: 'paid' } });
  assert.equal(r.tier, 'paid');
});

test('estimateCost returns 0 for local tier', () => {
  assert.equal(estimateCost('local', 1000), 0);
});

test('TIERS are ordered cheapest first', () => {
  assert.equal(TIERS[0].name, 'local');
  assert.ok(TIERS.length >= 2);
});

test('free-api tier no longer contains stale groq/llama-3.3-70b', () => {
  const free = TIERS.find((t) => t.name === 'free-api');
  assert.ok(free);
  assert.ok(!free.models.includes('groq/llama-3.3-70b'), 'stale model removed');
});

test('free-api tier contains new Groq models', () => {
  const free = TIERS.find((t) => t.name === 'free-api');
  assert.ok(free);
  assert.ok(free.models.includes('groq/gpt-oss-120b'));
  assert.ok(free.models.includes('groq/gpt-oss-20b'));
  assert.ok(free.models.includes('groq/qwen3.8-27b'));
});

test('free-api tier contains Google Gemini models', () => {
  const free = TIERS.find((t) => t.name === 'free-api');
  assert.ok(free);
  assert.ok(free.models.includes('google/gemini-2.5-flash'));
  assert.ok(free.models.includes('google/gemini-2.5-flash-lite'));
});

test('free-api tier contains OpenRouter :free variants', () => {
  const free = TIERS.find((t) => t.name === 'free-api');
  assert.ok(free);
  assert.ok(free.models.some((m) => m.includes(':free')));
});

test('free-api tier has per-provider rate limits', () => {
  const free = TIERS.find((t) => t.name === 'free-api');
  assert.ok(free);
  assert.ok(free.rateLimits);
  assert.ok(free.rateLimits.groq);
  assert.ok(free.rateLimits.google);
  assert.ok(free.rateLimits.openrouter);
  assert.ok(free.rateLimits.groq.rpm > 0);
  assert.ok(free.rateLimits.groq.rpd > 0);
  assert.ok(free.rateLimits.groq.tpm > 0);
  assert.ok(free.rateLimits.groq.tpd > 0);
});

test('route still picks local tier for simple tasks', () => {
  const r = route({ message: 'what is 2+2?' });
  assert.equal(r.tier, 'local');
  assert.equal(r.cost, 0);
});

test('route picks free-api tier for routine tasks', () => {
  const r = route({ message: 'summarize '.repeat(250) + 'this article in three sentences' });
  assert.equal(r.tier, 'free-api');
  assert.equal(r.cost, 0);
});

test('route model is first model in free-api tier', () => {
  const free = TIERS.find((t) => t.name === 'free-api');
  const r = route({ message: 'summarize '.repeat(250) + 'this article in three sentences' });
  assert.equal(r.model, free.models[0]);
});