import assert from 'node:assert/strict';
import { resetBreakers } from '../../lib/llm.mjs';

const BASE = 'http://127.0.0.1:1/v1';
const KEY = 'non-secret-test-fixture';

// Call only from non-concurrent tests. Each test owns its environment,
// fetch stub and breaker state; there is never a real provider request.
export function mockOpenAI(t, respond, { configured = true } = {}) {
  const names = ['OPENAI_BASE', 'OPENAI_API_KEY'];
  const saved = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetBreakers();
  });

  resetBreakers();
  process.env.OPENAI_BASE = BASE;
  if (configured) process.env.OPENAI_API_KEY = KEY;
  else delete process.env.OPENAI_API_KEY;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), `${BASE}/chat/completions`, 'unexpected provider request');
    assert.equal(init?.headers?.Authorization, `Bearer ${KEY}`, 'expected only the fixture credential');
    return respond(url, init);
  };
}
