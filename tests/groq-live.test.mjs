// Opt-in LIVE Groq smoke test. Skipped by default; CI never runs it
// (no credentials in GitHub). Groq GPT-OSS 120B is token-priced, so check
// your account quota/budget before enabling.
//
// Run manually with a real key in your local environment (never committed):
//   GROQ_LIVE_SMOKE=1 node --test tests/groq-live.test.mjs
// Optional: GROQ_MODEL=<id> to override the default model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chatStreamTransport as chatStream, resetBreakers } from '../lib/llm.mjs';

const enabled = process.env.GROQ_LIVE_SMOKE === '1';

test('live groq provider streams a short reply', { skip: !enabled }, async () => {
  assert.ok(process.env.GROQ_API_KEY, 'GROQ_LIVE_SMOKE=1 requires GROQ_API_KEY in the environment');
  resetBreakers();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 30_000);
  try {
    let text = '';
    for await (const chunk of chatStream({
      provider: 'groq',
      system: 'Answer briefly.',
      messages: [{ role: 'user', content: 'Reply with exactly: ok' }],
      maxTokens: 16,
      signal: ac.signal,
    })) {
      text += chunk.delta ?? '';
    }
    assert.ok(text.trim().length > 0, 'expected a non-empty live reply from Groq');
  } finally {
    clearTimeout(timer);
  }
});
