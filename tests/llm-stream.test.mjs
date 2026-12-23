import test from 'node:test';
import assert from 'node:assert/strict';
import { chatStream } from '../lib/llm.mjs';

// These tests stub globalThis.fetch; give the openai provider a dummy key
// (test-only) so chatStream does not fail fast on the missing credential.
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? 'test-openai-key';

function sseResponse(text) {
  const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
  return {
    ok: true,
    status: 200,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sse));
        controller.close();
      },
    }),
  };
}

async function collect(chunks) {
  let out = '';
  for await (const c of chunks) out += c.delta ?? '';
  return out;
}

test('chatStream omits system message when system is not provided (OpenAI-compatible)', async () => {
  const captured = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    captured.push(JSON.parse(init.body));
    return sseResponse('OK');
  };
  process.env.OPENAI_BASE = 'http://127.0.0.1:1/v1';
  try {
    const out = await collect(chatStream({
      provider: 'openai',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
    }));
    assert.equal(out, 'OK');
    assert.equal(captured.length, 1);
    const roles = captured[0].messages.map((m) => m.role);
    assert.deepEqual(roles, ['user'], 'system must not be injected when system is undefined');
    assert.ok(!captured[0].messages.some((m) => m.role === 'system' && !m.content));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chatStream prepends system message when system is provided (OpenAI-compatible)', async () => {
  const captured = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    captured.push(JSON.parse(init.body));
    return sseResponse('OK');
  };
  process.env.OPENAI_BASE = 'http://127.0.0.1:1/v1';
  try {
    const out = await collect(chatStream({
      provider: 'openai',
      system: 'be nice',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 16,
    }));
    assert.equal(out, 'OK');
    assert.equal(captured[0].messages[0].role, 'system');
    assert.equal(captured[0].messages[0].content, 'be nice');
    assert.equal(captured[0].messages[1].role, 'user');
  } finally {
    globalThis.fetch = originalFetch;
  }
});