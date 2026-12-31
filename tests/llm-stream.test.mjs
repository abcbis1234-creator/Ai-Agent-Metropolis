import test from 'node:test';
import assert from 'node:assert/strict';
import { mockOpenAI } from './helpers/mock-openai.mjs';
import { chatStreamTransport as chatStream } from '../lib/llm.mjs';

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

test('chatStream omits system message when system is not provided (OpenAI-compatible)', async (t) => {
  const captured = [];
  mockOpenAI(t, async (url, init) => {
    captured.push(JSON.parse(init.body));
    return sseResponse('OK');
  });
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
});

test('chatStream prepends system message when system is provided (OpenAI-compatible)', async (t) => {
  const captured = [];
  mockOpenAI(t, async (url, init) => {
    captured.push(JSON.parse(init.body));
    return sseResponse('OK');
  });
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
});

test('chatStream rejects missing OpenAI key before fetch', async (t) => {
  let calls = 0;
  mockOpenAI(t, async () => { calls += 1; return sseResponse('unexpected'); }, { configured: false });
  await assert.rejects(collect(chatStream({
    provider: 'openai',
    messages: [{ role: 'user', content: 'hi' }],
  })), /OPENAI_API_KEY is not configured/);
  assert.equal(calls, 0);
});
