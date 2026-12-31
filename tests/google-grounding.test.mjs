import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleGroundingProvider, parseGroundingLinks } from '../lib/research/google-grounding.mjs';
import { DeepResearcher } from '../lib/research/deep.mjs';
import { providerChain, listProviders, resetBreakers } from '../lib/llm.mjs';
import { routeModel, fallbackChain as routerFallbackChain } from '../lib/model-router.mjs';

const PAGE_CONTENT = [
  '<p>According to a January 15, 2026 study by the research author team, budget laptops',
  'under $800 were measured across battery life, display brightness, keyboard quality,',
  'and thermal performance. The report data shows wide variance between models that',
  'share the same advertised specifications, and several units were retested after',
  'firmware updates changed sustained performance. Written by the lab author, the',
  'published findings include full measurement tables, unit-to-unit variance notes,',
  'and a methodology section describing test repetition counts for every claim made.',
  'Reviewers noted that long-term reliability data remains thin for every brand.</p>',
].join('\n');

const KEYS = ['GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_GROUNDING_MODEL', 'GEMINI_BASE', 'GOOGLE_SEARCH_GROUNDING', 'EXTERNAL_HTTP_ALLOWLIST', 'VILLAGE_OFFLINE', 'VILLAGE_PROVIDER'];

function withEnv(patch, fn) {
  return async () => {
    const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) {
      if (k in patch) { if (patch[k] === undefined) delete process.env[k]; else process.env[k] = patch[k]; }
    }
    resetBreakers();
    try { return await fn(); } finally {
      for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
      resetBreakers();
    }
  };
}

const groundingJson = (links) => ({
  candidates: [{
    groundingMetadata: {
      groundingChunks: links.map(([uri, title]) => ({ web: { uri, title } })),
    },
  }],
});

test('parseGroundingLinks extracts deduped web chunks and tolerates missing fields', () => {
  const links = parseGroundingLinks(groundingJson([
    ['https://www.nasa.gov/laptop-study', 'Laptop Study'],
    ['https://www.nasa.gov/laptop-study', 'Duplicate'],
    ['https://example.com/other', 'Other'],
  ]));
  assert.deepEqual(links, [
    { url: 'https://www.nasa.gov/laptop-study', title: 'Laptop Study' },
    { url: 'https://example.com/other', title: 'Other' },
  ]);
  assert.deepEqual(parseGroundingLinks({}), []);
  assert.deepEqual(parseGroundingLinks(null), []);
  assert.deepEqual(parseGroundingLinks({ candidates: [{ groundingMetadata: { groundingChunks: [{ web: {} }, {}] } }] }), []);
});

test('grounding provider posts a google_search request with the API key header', withEnv(
  { GEMINI_API_KEY: 'test-gemini-key', GEMINI_MODEL: undefined, GEMINI_GROUNDING_MODEL: undefined, GEMINI_BASE: undefined },
  async () => {
    let seenUrl = null;
    let seenInit = null;
    const fetchFn = async (url, init) => {
      seenUrl = url;
      seenInit = init;
      return new Response(JSON.stringify(groundingJson([['https://www.nasa.gov/laptop-study', 'Study']])), { status: 200 });
    };
    const provider = createGoogleGroundingProvider({ fetchFn });
    const links = await provider.search('budget laptops');
    assert.deepEqual(links, [{ url: 'https://www.nasa.gov/laptop-study', title: 'Study' }]);
    assert.ok(seenUrl.endsWith('/models/gemini-2.5-flash:generateContent'), seenUrl);
    assert.equal(seenInit.headers['x-goog-api-key'], 'test-gemini-key');
    assert.deepEqual(JSON.parse(seenInit.body).tools, [{ google_search: {} }]);
  },
));

test('DeepResearcher uses grounding links when opted in, still allowlist-gated', withEnv(
  { GOOGLE_SEARCH_GROUNDING: '1', GEMINI_API_KEY: 'test-gemini-key', EXTERNAL_HTTP_ALLOWLIST: 'nasa.gov', VILLAGE_OFFLINE: '1' },
  async () => {
    let groundingCalls = 0;
    const groundingFetchFn = async () => {
      groundingCalls += 1;
      return new Response(JSON.stringify(groundingJson([
        ['https://www.nasa.gov/laptop-study', 'Laptop Study'],
        ['https://evil.example/phish', 'Not allowlisted'],
      ])), { status: 200 });
    };
    const webUrls = [];
    const fetchFn = async (url) => {
      webUrls.push(url);
      return { url, ok: true, content: PAGE_CONTENT };
    };
    const result = await new DeepResearcher({ fetchFn, groundingFetchFn, searchProviders: [], maxIterations: 1 })
      .research('budget laptops');
    assert.equal(groundingCalls, 1);
    assert.equal(result.findings.length, 1, 'non-allowlisted grounding URL must not be fetched');
    assert.equal(result.findings[0].url, 'https://www.nasa.gov/laptop-study');
    assert.ok(!webUrls.some((u) => /evil\.example/.test(u)));
  },
));

test('grounding stays off by default (no opt-in, no calls)', withEnv(
  { GOOGLE_SEARCH_GROUNDING: undefined, GEMINI_API_KEY: 'test-gemini-key', EXTERNAL_HTTP_ALLOWLIST: 'nasa.gov', VILLAGE_OFFLINE: '1' },
  async () => {
    let groundingCalls = 0;
    const groundingFetchFn = async () => { groundingCalls += 1; return new Response('{}', { status: 200 }); };
    const fetchFn = async (url) => ({ url, ok: true, content: PAGE_CONTENT });
    const result = await new DeepResearcher({ fetchFn, groundingFetchFn, searchProviders: [], maxIterations: 1 })
      .research('budget laptops');
    assert.equal(groundingCalls, 0);
    assert.equal(result.findings.length, 0);
  },
));

test('Gemini is not auto-routed even when configured (explicit primary still works)', withEnv(
  { GEMINI_API_KEY: 'test-gemini-key', VILLAGE_PROVIDER: undefined },
  async () => {
    assert.equal(listProviders().gemini.configured, true, 'registry entry retained');
    assert.ok(!providerChain('groq').includes('gemini'), 'gemini excluded from llm fallback chains');
    assert.equal(providerChain('gemini')[0], 'gemini', 'explicit primary preserved for policy rejection');
    assert.ok(!routerFallbackChain('groq').includes('gemini'), 'gemini excluded from router fallback chain');
    assert.notEqual(routeModel('write a python function').provider, 'gemini');
    assert.notEqual(routeModel('research budget laptops').provider, 'gemini');
  },
));
