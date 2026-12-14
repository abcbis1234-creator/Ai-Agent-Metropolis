import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../workers/deepseek-mcp-bridge/src/index.js';

const ENV = { DEEPSEEK_API_KEY: 'test-deepseek-key', BRIDGE_TOKEN: 'test-bridge-token' };
const AUTH = { Authorization: 'Bearer test-bridge-token', 'Content-Type': 'application/json' };

function mcpRequest(body, headers = AUTH) {
  return new Request('https://bridge.example/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

async function withStubbedUpstream(stub, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try { return await fn(); } finally { globalThis.fetch = original; }
}

test('worker health route is online without auth', async () => {
  const res = await worker.fetch(new Request('https://bridge.example/'), ENV);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'online');
  assert.equal(body.endpoint, '/mcp');
});

test('worker rejects missing/wrong bearer token with 401', async () => {
  const noAuth = await worker.fetch(mcpRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'Content-Type': 'application/json' }), ENV);
  assert.equal(noAuth.status, 401);
  const wrong = await worker.fetch(mcpRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, { ...AUTH, Authorization: 'Bearer nope' }), ENV);
  assert.equal(wrong.status, 401);
});

test('worker handles initialize and tools/list', async () => {
  const init = await worker.fetch(mcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }), ENV);
  const initBody = await init.json();
  assert.equal(initBody.result.serverInfo.name, 'deepseek-mcp-bridge');
  assert.ok(initBody.result.protocolVersion);

  const list = await worker.fetch(mcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), ENV);
  const listBody = await list.json();
  assert.equal(listBody.result.tools[0].name, 'ask_deepseek');
});

test('tools/call forwards to DeepSeek with secret header and default model', async () => {
  let seen = null;
  await withStubbedUpstream(async (url, init) => {
    seen = { url: String(url), init };
    return new Response(JSON.stringify({ choices: [{ message: { content: 'deepseek says hi' } }] }), { status: 200 });
  }, async () => {
    const res = await worker.fetch(mcpRequest({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'ask_deepseek', arguments: { message: 'hello there' } },
    }), ENV);
    const body = await res.json();
    assert.equal(body.result.content[0].text, 'deepseek says hi');
  });
  assert.equal(seen.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(seen.init.headers.Authorization, 'Bearer test-deepseek-key');
  const sent = JSON.parse(seen.init.body);
  assert.equal(sent.model, 'deepseek-chat', 'default model is a real DeepSeek API model id');
  assert.equal(sent.messages[0].content, 'hello there');
});

test('upstream errors surface as isError without leaking the secret; missing secret is 500', async () => {
  await withStubbedUpstream(async () => new Response('unauthorized', { status: 401 }), async () => {
    const res = await worker.fetch(mcpRequest({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'ask_deepseek', arguments: { message: 'hi' } },
    }), ENV);
    const body = await res.json();
    assert.equal(body.result.isError, true);
    assert.match(body.result.content[0].text, /HTTP 401/);
    assert.ok(!JSON.stringify(body).includes('test-deepseek-key'), 'secret never appears in responses');
  });

  const noKey = await worker.fetch(mcpRequest({ jsonrpc: '2.0', id: 5, method: 'ping' }), { BRIDGE_TOKEN: ENV.BRIDGE_TOKEN });
  assert.equal(noKey.status, 500);
});
