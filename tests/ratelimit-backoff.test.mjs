import test from 'node:test';
import assert from 'node:assert/strict';
import { mockOpenAI } from './helpers/mock-openai.mjs';
import { chatStreamWithExplicitProviders as chatStreamWithFallback, providerHealth } from '../lib/llm.mjs';

function sseResponse(text) {
  const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
  return { ok: true, status: 200, body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(sse)); c.close(); } }) };
}
function rateLimited(waitSec) {
  return {
    ok: false,
    status: 429,
    text: async () => JSON.stringify({ error: { message: `Rate limit reached. Please try again in ${waitSec}s.` } }),
  };
}

// Many consecutive 429s would trip the circuit breaker if rate limits counted
// as failures. With the fix, the breaker stays closed and backoff retries until
// the provider recovers — so the call succeeds instead of falling through.
test('chatStreamWithFallback recovers from repeated 429s without tripping the breaker', async (t) => {
  let calls = 0;
  const NATURALLY_OK = 'def ok():\n    return 1\n';
  mockOpenAI(t, async () => {
    calls += 1;
    if (calls <= 5) return rateLimited(0); // zero wait; retry count is the behavior under test
    return sseResponse(NATURALLY_OK);
  });
  let out = '';
  for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
  assert.equal(out, NATURALLY_OK);
  assert.equal(calls, 6, 'expected five retries after 429s');
  assert.equal(providerHealth().openai.state, 'closed');
});

test('chatStreamWithFallback retries HTTP 200 empty responses instead of returning empty', async (t) => {
  let calls = 0;
  const REAL = 'the quick brown fox';
  mockOpenAI(t, async () => {
    calls += 1;
    if (calls <= 2) return sseResponse(''); // empty content, 200 OK
    return sseResponse(REAL);
  });
  let out = '';
  for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
  assert.equal(out, REAL);
  assert.ok(calls > 2, 'expected retries after empty 200 responses');
});

test('chatStreamWithFallback retries whitespace-only 200 responses', async (t) => {
  let calls = 0;
  const REAL = 'content here';
  mockOpenAI(t, async () => (calls++ === 0 ? sseResponse('   \n  ') : sseResponse(REAL)));
  let out = '';
  for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
  assert.equal(out.trim(), REAL);
  assert.equal(calls, 2);
});

test('chatStreamWithFallback retries 400 OTPM "request too large" then succeeds', async (t) => {
  let calls = 0;
  const REAL = 'quota recovered';
  mockOpenAI(t, async () => {
    calls += 1;
    if (calls === 1) {
      return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'Request too large for model. Please try again in 1s.' } }) };
    }
    return sseResponse(REAL);
  });
  let out = '';
  for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
  assert.equal(out, REAL);
  assert.equal(calls, 2);
});


test('chatStreamWithFallback falls through to the next provider when the first stays limited', async (t) => {
  let openaiCalls = 0;
  mockOpenAI(t, async () => {
    openaiCalls += 1;
    return rateLimited(0);
  });
  let out = '';
  for await (const c of chatStreamWithFallback({
    providers: ['openai', 'mock'], retries: 1, system: 's',
    messages: [{ role: 'user', content: 'x' }], maxTokens: 16,
  })) out += c.delta ?? '';
  assert.equal(openaiCalls, 2, 'expected initial attempt and one retry');
  assert.equal(out, '[mock] reviewed: "x"');
  assert.equal(providerHealth().openai.state, 'closed');
});
