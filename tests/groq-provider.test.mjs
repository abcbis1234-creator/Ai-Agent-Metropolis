import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatStream, listProviders, providerChain, providerHealth, resetBreakers } from '../lib/llm.mjs';
import { loadEnv, parseEnv } from '../lib/env.mjs';
import { createGroqProvider } from '../lib/evaluation/providers/groq.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const GROQ_KEYS = ['GROQ_API_KEY', 'GROQ_MODEL', 'GROQ_BASE', 'GROQ_BASE_URL'];

function saveGroqEnv() {
  return Object.fromEntries(GROQ_KEYS.map((k) => [k, process.env[k]]));
}

function restoreGroqEnv(saved) {
  for (const k of GROQ_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  resetBreakers();
}

async function collect(gen) {
  const chunks = [];
  for await (const chunk of gen) chunks.push(chunk);
  return chunks;
}

// Minimal OpenAI-compatible SSE response, as Groq returns it.
function sseResponse(chunks) {
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

test('groq is registered as a free-api OpenAI-compatible provider, unconfigured without a key', () => {
  const saved = saveGroqEnv();
  try {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_MODEL;
    delete process.env.GROQ_BASE;
    delete process.env.GROQ_BASE_URL;
    const groq = listProviders().groq;
    assert.ok(groq, 'groq provider listed');
    assert.equal(groq.tier, 'free-api');
    assert.equal(groq.free, true);
    assert.equal(groq.configured, false);
    assert.equal(groq.hasKey, false);
    assert.equal(groq.model, 'openai/gpt-oss-120b');
    assert.equal(groq.capabilities.tools, true);
    assert.ok(!providerChain('groq').includes('groq') || providerChain('groq')[0] === 'groq');
  } finally {
    restoreGroqEnv(saved);
  }
});

test('groq reports configured once GROQ_API_KEY is set, and leads its fallback chain', () => {
  const saved = saveGroqEnv();
  try {
    process.env.GROQ_API_KEY = 'test-key-not-real';
    const groq = listProviders().groq;
    assert.equal(groq.configured, true);
    assert.equal(groq.hasKey, true);
    assert.equal(providerChain('groq')[0], 'groq');
    assert.ok(providerChain('openai').includes('groq'), 'configured groq joins other chains');
  } finally {
    restoreGroqEnv(saved);
  }
});

test('chatStream posts an OpenAI-compatible request to Groq and streams chunks', async () => {
  const saved = saveGroqEnv();
  const originalFetch = globalThis.fetch;
  try {
    resetBreakers();
    let seenUrl = null;
    let seenInit = null;
    globalThis.fetch = async (url, init) => {
      seenUrl = url;
      seenInit = init;
      return sseResponse([
        { choices: [{ delta: { content: 'hello ' } }] },
        { choices: [{ delta: { content: 'world' } }] },
      ]);
    };
    process.env.GROQ_API_KEY = 'test-key-not-real';
    delete process.env.GROQ_MODEL;
    delete process.env.GROQ_BASE;
    delete process.env.GROQ_BASE_URL;
    const chunks = await collect(chatStream({
      provider: 'groq',
      system: 'be brief',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0,
    }));
    assert.equal(chunks.map((c) => c.delta).join(''), 'hello world');
    assert.equal(chunks.at(-1).done, true);
    assert.equal(seenUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(seenInit.method, 'POST');
    assert.equal(seenInit.headers.Authorization, 'Bearer test-key-not-real');
    const body = JSON.parse(seenInit.body);
    assert.equal(body.model, 'openai/gpt-oss-120b');
    assert.equal(body.stream, true);
    assert.equal(body.temperature, 0);
    assert.deepEqual(body.messages, [
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hi' },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    restoreGroqEnv(saved);
  }
});

test('groq honours GROQ_MODEL and the GROQ_BASE_URL alias (trailing slash trimmed)', async () => {
  const saved = saveGroqEnv();
  const originalFetch = globalThis.fetch;
  try {
    resetBreakers();
    let seenUrl = null;
    let seenBody = null;
    globalThis.fetch = async (url, init) => {
      seenUrl = url;
      seenBody = JSON.parse(init.body);
      return sseResponse([{ choices: [{ delta: { content: 'ok' } }] }]);
    };
    process.env.GROQ_API_KEY = 'test-key-not-real';
    process.env.GROQ_MODEL = 'custom-model-1';
    process.env.GROQ_BASE = '';
    process.env.GROQ_BASE_URL = 'https://example.invalid/v1/';
    await collect(chatStream({ provider: 'groq', system: 's', messages: [{ role: 'user', content: 'hi' }] }));
    assert.equal(seenUrl, 'https://example.invalid/v1/chat/completions');
    assert.equal(seenBody.model, 'custom-model-1');
  } finally {
    globalThis.fetch = originalFetch;
    restoreGroqEnv(saved);
  }
});

test('groq fails fast when GROQ_API_KEY is missing, without calling fetch', async () => {
  const saved = saveGroqEnv();
  const originalFetch = globalThis.fetch;
  try {
    resetBreakers();
    let fetchCalls = 0;
    globalThis.fetch = async () => { fetchCalls += 1; throw new Error('must not be called'); };
    delete process.env.GROQ_API_KEY;
    await assert.rejects(
      collect(chatStream({ provider: 'groq', system: 's', messages: [{ role: 'user', content: 'hi' }] })),
      /groq: GROQ_API_KEY is not configured/,
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreGroqEnv(saved);
  }
});

test('groq HTTP failures surface the provider name/status and trip the breaker record', async () => {
  const saved = saveGroqEnv();
  const originalFetch = globalThis.fetch;
  try {
    resetBreakers();
    globalThis.fetch = async () => new Response('rate limited', { status: 429 });
    process.env.GROQ_API_KEY = 'test-key-not-real';
    await assert.rejects(
      collect(chatStream({ provider: 'groq', system: 's', messages: [{ role: 'user', content: 'hi' }] })),
      /groq 429: rate limited/,
    );
    const health = providerHealth().groq;
    assert.ok(health, 'breaker recorded for groq');
    assert.ok(health.samples >= 1, 'failure recorded');
  } finally {
    globalThis.fetch = originalFetch;
    restoreGroqEnv(saved);
  }
});

test('.env.example groq defaults match the registered provider defaults', async () => {
  const saved = saveGroqEnv();
  try {
    delete process.env.GROQ_MODEL;
    delete process.env.GROQ_BASE;
    delete process.env.GROQ_BASE_URL;
    const example = parseEnv(await readFile(join(ROOT, '.env.example'), 'utf8'));
    assert.equal(example.GROQ_MODEL, listProviders().groq.model);
    assert.equal(example.GROQ_BASE, 'https://api.groq.com/openai/v1');
    assert.equal(example.GROQ_BASE_URL, example.GROQ_BASE);
    assert.ok('GROQ_API_KEY' in example, 'key slot documented (empty in the example)');
    assert.equal(example.GROQ_API_KEY, '');
  } finally {
    restoreGroqEnv(saved);
  }
});

// Regression guard: the retired default (llama-3.3-70b-versatile, Groq
// shutdown 2026-08-16) and the wrong-namespaced id (groq/gpt-oss-120b)
// must never silently return. App registry, evaluation provider, and
// .env.example must all default to the one documented Groq model ID.
test('groq default model IDs agree across llm registry, evaluation provider and .env.example', async () => {
  const saved = saveGroqEnv();
  try {
    delete process.env.GROQ_MODEL;
    delete process.env.GROQ_BASE;
    delete process.env.GROQ_BASE_URL;
    process.env.GROQ_API_KEY = 'test-key-not-real';
    const appModel = listProviders().groq.model;
    const evalModel = createGroqProvider().meta().model;
    const example = parseEnv(await readFile(join(ROOT, '.env.example'), 'utf8'));
    assert.equal(appModel, 'openai/gpt-oss-120b');
    assert.equal(evalModel, appModel, 'evaluation provider default drifted from llm registry');
    assert.equal(example.GROQ_MODEL, appModel, '.env.example default drifted from llm registry');
    assert.notEqual(appModel, 'llama-3.3-70b-versatile');
    assert.notEqual(appModel, 'groq/gpt-oss-120b');
  } finally {
    restoreGroqEnv(saved);
  }
});

test('parseEnv handles comments, export prefix, quotes and inline comments', () => {
  const parsed = parseEnv([
    '# a comment',
    '',
    'PLAIN=value',
    'export EXPORTED=1',
    'DOUBLE="a\\nb"',
    "SINGLE='a\\nb'",
    'INLINE=value # trailing comment',
    'EMPTY=',
    'not a valid line',
    'SPACED =  spaced value  ',
  ].join('\n'));
  assert.deepEqual(parsed, {
    PLAIN: 'value',
    EXPORTED: '1',
    DOUBLE: 'a\nb',
    SINGLE: 'a\\nb',
    INLINE: 'value',
    EMPTY: '',
    SPACED: 'spaced value',
  });
});

test('loadEnv sets missing keys, never overrides the real environment, and tolerates a missing file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'groq-env-'));
  const file = join(dir, '.env');
  await writeFile(file, 'FROM_FILE=file-value\nPRESET=file-should-not-win\n');
  const env = { PRESET: 'real-env-value' };
  const result = loadEnv({ path: file, env });
  assert.equal(result.missing, false);
  assert.deepEqual(result.loaded, ['FROM_FILE']);
  assert.deepEqual(result.skipped, ['PRESET']);
  assert.equal(env.FROM_FILE, 'file-value');
  assert.equal(env.PRESET, 'real-env-value');
  assert.ok(!JSON.stringify(result).includes('file-value'), 'values never leak into the result/report');

  const missing = loadEnv({ path: join(dir, 'does-not-exist.env'), env: {} });
  assert.equal(missing.missing, true);
  assert.deepEqual(missing.loaded, []);
});
