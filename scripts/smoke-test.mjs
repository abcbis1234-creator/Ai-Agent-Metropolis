// Smoke test — verifies core service startup and a minimal chat round-trip.
// Exits non-zero on any failure so CI can gate on it.

import { createServer } from 'node:http';
import { createApp } from '../server.mjs';

let failures = 0;

function assert(condition, msg) {
  if (!condition) {
    failures++;
    console.error(`FAIL: ${msg}`);
  } else {
    console.log(`PASS: ${msg}`);
  }
}

async function main() {
  const { server, close } = await createApp({});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  async function fetchJson(path, init = {}) {
    const res = await fetch(`${base}${path}`, init);
    return { status: res.status, body: await res.json().catch(() => ({})), headers: res.headers };
  }

  // 1. Health endpoint responds
  const h = await fetchJson('/api/healthz');
  assert(h.status === 200, 'healthz returns 200');

  // 2. Readiness endpoint responds (200 or 503, both acceptable at startup)
  const r = await fetchJson('/api/readyz');
  assert(r.status === 200 || r.status === 503, `readyz responds (${r.status})`);

  // 3. Tools catalog lists video tools
  const t = await fetchJson('/api/tools');
  assert(Array.isArray(t.body.tools), 'tools catalog returns a tools array');

  // 4. Agent card is served
  const c = await fetchJson('/.well-known/agent-card.json');
  assert(c.body.name === 'Agent Village', 'agent card advertises Agent Village');

  // 5. Minimal chat run returns a response (SSE stream)
  const conv = await fetchJson('/api/conversations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert(conv.status === 201, 'conversation creation returns 201');
  const chatRes = await fetch(`${base}/api/conversations/${conv.body.id}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Say hello in one word', provider: 'mock' }),
  });
  assert(chatRes.status === 200, 'chat run returns 200');
  const chatText = await chatRes.text();
  assert(chatText.includes('event: done'), 'chat stream reaches done event');

  await server.close();

  if (failures > 0) {
    console.error(`\n${failures} smoke test(s) failed`);
    process.exit(1);
  }
  console.log('\nAll smoke tests passed');
  process.exit(0);
}

main().catch((e) => {
  console.error(`Smoke test crashed: ${e.message}`);
  process.exit(1);
});
