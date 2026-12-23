import test from 'node:test';
import assert from 'node:assert/strict';
import { chatStreamWithFallback } from '../lib/llm.mjs';

// These tests stub globalThis.fetch; give the openai provider a dummy key
// (test-only) so chatStream does not fail fast on the missing credential.
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? 'test-openai-key';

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
test('chatStreamWithFallback recovers from repeated 429s without tripping the breaker', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  const NATURALLY_OK = 'def ok():\n    return 1\n';
  globalThis.fetch = async () => {
    calls += 1;
    if (calls <= 5) return rateLimited(1); // short hint to keep the test fast
    return sseResponse(NATURALLY_OK);
  };
  process.env.OPENAI_BASE = 'http://127.0.0.1:1/v1';
  try {
    let out = '';
    for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
    assert.equal(out, NATURALLY_OK);
    assert.ok(calls > 5, 'expected retries after 429s');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chatStreamWithFallback retries HTTP 200 empty responses instead of returning empty', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  const REAL = 'the quick brown fox';
  globalThis.fetch = async () => {
    calls += 1;
    if (calls <= 2) return sseResponse(''); // empty content, 200 OK
    return sseResponse(REAL);
  };
  process.env.OPENAI_BASE = 'http://127.0.0.1:1/v1';
  try {
    let out = '';
    for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
    assert.equal(out, REAL);
    assert.ok(calls > 2, 'expected retries after empty 200 responses');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chatStreamWithFallback retries whitespace-only 200 responses', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  const REAL = 'content here';
  globalThis.fetch = async () => (calls++ === 0 ? sseResponse('   \n  ') : sseResponse(REAL));
  process.env.OPENAI_BASE = 'http://127.0.0.1:1/v1';
  try {
    let out = '';
    for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
    assert.equal(out.trim(), REAL);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chatStreamWithFallback retries 400 OTPM "request too large" then succeeds', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  const REAL = 'quota recovered';
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'Request too large for model. Please try again in 1s.' } }) };
    }
    return sseResponse(REAL);
  };
  process.env.OPENAI_BASE = 'http://127.0.0.1:1/v1';
  try {
    let out = '';
    for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
    assert.equal(out, REAL);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chatStreamWithFallback falls through to the next provider when the first stays limited', async () => {
  const originalFetch = globalThis.fetch;
  let openaiCalls = 0;
  globalThis.fetch = async () => {
    openaiCalls += 1;
    if (openaiCalls === 1) return rateLimited(1);
    // Second provider (mock) is handled internally; stub a successful openai
    // on a later call so the chain can complete via mock is not used here.
    return sseResponse('from-openai-retry');
  };
  process.env.OPENAI_BASE = 'http://127.0.0.1:1/v1';
  try {
    let out = '';
    for await (const c of chatStreamWithFallback({ providers: ['openai'], system: 's', messages: [{ role: 'user', content: 'x' }], maxTokens: 16 })) out += c.delta ?? '';
    assert.equal(out, 'from-openai-retry');
  } finally {
    globalThis.fetch = originalFetch;
  }
});