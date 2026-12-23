import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { askWithFallback, PROVIDERS } from '../workers/mcp-bridge/src/index.mjs';

const ENV = {
  BRIDGE_TOKEN: 'test-token',
  CF_ACCOUNT_ID: 'acct123',
  CF_API_TOKEN: 'cf-token',
  GEMINI_API_KEY: 'gemini-key',
  GROQ_API_KEY: 'groq-key',
};

function rpcReq(method, params, { token = 'test-token', id = 1 } = {}) {
  return new Request('https://bridge.example/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
}

const okJson = (text) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});

test('health lists only configured providers', async () => {
  const res = await worker.fetch(new Request('https://bridge.example/'), ENV);
  const body = await res.json();
  assert.equal(body.name, 'deepseek-mcp-bridge');
  assert.deepEqual(body.configuredProviders, ['cloudflare', 'gemini', 'groq']);
});

test('unauthorized without the bridge token', async () => {
  const res = await worker.fetch(rpcReq('tools/list', {}, { token: 'wrong' }), ENV);
  assert.equal(res.status, 401);
});

test('tools/list exposes ask_ai and list_providers', async () => {
  const res = await worker.fetch(rpcReq('tools/list', {}), ENV);
  const body = await res.json();
  assert.deepEqual(body.result.tools.map((t) => t.name), ['ask_ai', 'list_providers']);
});

test('ask_ai falls back free-first and names the answering provider', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('api.cloudflare.com')) return new Response('boom', { status: 500 });
    return okJson('hello from gemini');
  };
  try {
    const res = await worker.fetch(
      rpcReq('tools/call', { name: 'ask_ai', arguments: { message: 'ping' } }), ENV);
    const body = await res.json();
    const text = body.result.content[0].text;
    assert.match(text, /^\[provider: gemini \| model: gemini-2\.5-flash\]/);
    assert.match(text, /hello from gemini/);
    assert.equal(calls.length, 2, 'cloudflare tried first, then gemini');
  } finally { globalThis.fetch = original; }
});

test('forced provider that is not configured fails explicitly, naming missing secrets', async () => {
  const result = await askWithFallback(ENV, { message: 'ping', providerId: 'deepseek' });
  assert.equal(result.ok, false);
  assert.match(result.text, /not configured.*DEEPSEEK_API_KEY/);
});

test('forced unknown provider is rejected', async () => {
  const result = await askWithFallback(ENV, { message: 'ping', providerId: 'nope' });
  assert.equal(result.ok, false);
  assert.match(result.text, /unknown provider/);
});

test('no configured providers returns actionable guidance', async () => {
  const result = await askWithFallback({ BRIDGE_TOKEN: 'x' }, { message: 'ping' });
  assert.equal(result.ok, false);
  assert.match(result.text, /No providers are configured.*GEMINI_API_KEY/);
});

test('provider table matches documented secret names', () => {
  assert.deepEqual(PROVIDERS.map((p) => p.id),
    ['cloudflare', 'gemini', 'groq', 'openrouter', 'deepseek', 'openai']);
  assert.deepEqual(PROVIDERS[0].secrets, ['CF_ACCOUNT_ID', 'CF_API_TOKEN']);
});
