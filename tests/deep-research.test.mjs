import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeepResearcher } from '../lib/research/deep.mjs';
import { runTool } from '../lib/tools.mjs';
import { SecurityReviewer, VERDICTS } from '../lib/security.mjs';
import { Store } from '../lib/store.mjs';

const PAGE_CONTENT = [
  '<html><head><title>Budget Laptop Study</title></head><body>',
  '<p>According to a January 15, 2026 study by the research author team, budget laptops',
  'under $800 were measured across battery life, display brightness, keyboard quality,',
  'and thermal performance. The report data shows wide variance between models that',
  'share the same advertised specifications, and several units were retested after',
  'firmware updates changed sustained performance. Written by the lab author, the',
  'published findings include full measurement tables, unit-to-unit variance notes,',
  'and a methodology section describing test repetition counts for every claim made.',
  'Reviewers noted that long-term reliability data remains thin for every brand.</p>',
  '</body></html>',
].join('\n');

function stubFetch({ wrapped = false } = {}) {
  const state = { calls: 0, urls: [] };
  const searchHtml = wrapped
    ? '<html><body><a href="https://html.duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.nasa.gov%2Flaptop-study">Budget laptop study</a></body></html>'
    : '<html><body><a href="https://www.nasa.gov/laptop-study">Budget laptop study</a></body></html>';
  const fetchFn = async (url) => {
    state.calls += 1;
    state.urls.push(url);
    if (/duckduckgo\.com|bing\.com/.test(url)) return { url, ok: true, content: searchHtml };
    if (/nasa\.gov/.test(url)) return { url, ok: true, content: PAGE_CONTENT };
    return { url, ok: false, error: 'unexpected url in stub' };
  };
  return { fetchFn, state };
}

function withEnv(patch, fn) {
  return async () => {
    const saved = {};
    for (const [k, v] of Object.entries(patch)) {
      saved[k] = process.env[k];
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    try { return await fn(); } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  };
}

const ALLOW = { EXTERNAL_HTTP_ALLOWLIST: 'nasa.gov,html.duckduckgo.com,www.bing.com', VILLAGE_OFFLINE: '1' };

test('DeepResearcher returns findings through the fetch seam when allowlisted', withEnv(ALLOW, async () => {
  const { fetchFn } = stubFetch();
  const progress = [];
  const result = await new DeepResearcher({ fetchFn }).research('budget laptops', {
    onProgress: (p) => progress.push(p),
    maxIterations: 1,
  });
  assert.ok(result.findings.length >= 1, `expected findings, got ${JSON.stringify(result)}`);
  assert.equal(result.findings[0].url, 'https://www.nasa.gov/laptop-study');
  assert.ok(result.findings[0].title, 'title preserved through filtration merge');
  assert.ok(result.findings[0].content.includes('budget laptops'), 'content preserved through filtration merge');
  assert.equal(typeof result.findings[0].credibility, 'number');
  assert.ok(progress.length >= 1, 'onProgress fired');
  assert.ok(typeof result.synthesis === 'string' && result.synthesis.length > 0);
}));

test('DeepResearcher unwraps DuckDuckGo uddg targets before allowlist checks', withEnv(ALLOW, async () => {
  const { fetchFn, state } = stubFetch({ wrapped: true });
  const result = await new DeepResearcher({ fetchFn }).research('budget laptops', { maxIterations: 1 });
  assert.ok(result.findings.some((f) => f.url === 'https://www.nasa.gov/laptop-study'));
  assert.ok(state.urls.some((u) => /nasa\.gov/.test(u)), 'fetched the unwrapped target');
}));

test('DeepResearcher with empty allowlist fetches nothing and reports the reason', withEnv({ EXTERNAL_HTTP_ALLOWLIST: '', VILLAGE_OFFLINE: '1' }, async () => {
  const { fetchFn, state } = stubFetch();
  const result = await new DeepResearcher({ fetchFn }).research('budget laptops');
  assert.equal(state.calls, 0);
  assert.equal(result.findings.length, 0);
  assert.match(result.error ?? '', /no allowlisted search provider/);
}));

test('page budget is global per iteration and URLs are deduplicated before fetching', withEnv(ALLOW, async () => {
  const links = [1, 2, 3, 4, 5, 6].map((n) => `<a href="https://www.nasa.gov/page-${n}">Page ${n}</a>`).join('');
  let pageFetches = 0;
  const fetchFn = async (url) => {
    if (/duckduckgo\.com|bing\.com/.test(url)) return { url, ok: true, content: `<html><body>${links}</body></html>` };
    if (/nasa\.gov/.test(url)) { pageFetches += 1; return { url, ok: true, content: PAGE_CONTENT }; }
    return { url, ok: false, error: 'unexpected url in stub' };
  };
  // 2 queries x 2 providers all return the same 6 links: without a global
  // budget + dedupe this fetched 6x more pages than the limit of 3.
  const result = await new DeepResearcher({ fetchFn, maxIterations: 1, maxPagesPerIteration: 3 })
    .research('budget laptops', { initialQueries: ['budget laptops', 'laptop reviews'] });
  assert.equal(pageFetches, 3, `expected exactly the global budget of 3 page fetches, got ${pageFetches}`);
  assert.equal(result.findings.length, 3);
  assert.equal(new Set(result.findings.map((f) => f.url)).size, 3, 'findings deduplicated');
}));

test('iteration count reports executed iterations at max completion', withEnv(ALLOW, async () => {
  const { fetchFn } = stubFetch();
  const result = await new DeepResearcher({ fetchFn, maxIterations: 1 }).research('budget laptops');
  assert.ok(result.findings.length >= 1);
  assert.equal(result.iterations, 1);
}));

test('iteration count reports executed iterations on early termination', withEnv(ALLOW, async () => {
  const fetchFn = async (url) => ({ url, ok: true, content: '<html><body>no results here</body></html>' });
  const result = await new DeepResearcher({ fetchFn, maxIterations: 5 }).research('budget laptops');
  assert.equal(result.findings.length, 0);
  assert.equal(result.iterations, 1);
}));

test('runTool deep_research returns a string with synthesis and citations (planner role)', withEnv(ALLOW, async () => {
  const { fetchFn } = stubFetch();
  const out = await runTool('deep_research', { topic: 'budget laptops', maxIterations: 1 }, { fetchFn }, { role: 'planner' });
  assert.equal(typeof out, 'string');
  assert.ok(out.length > 0);
  assert.ok(out.includes('https://www.nasa.gov/laptop-study'), 'citation URL present in returned text');
}));

test('runTool deep_research fails fast without allowlist and is builder-blocked', withEnv({ EXTERNAL_HTTP_ALLOWLIST: '', VILLAGE_OFFLINE: '1' }, async () => {
  const { fetchFn, state } = stubFetch();
  await assert.rejects(
    runTool('deep_research', { topic: 'budget laptops' }, { fetchFn }, { role: 'planner' }),
    /egress denied: no allowlist configured/,
  );
  assert.equal(state.calls, 0);
  await assert.rejects(
    runTool('deep_research', { topic: 'budget laptops' }, { fetchFn }, { role: 'builder' }),
    /tool_not_in_registry: deep_research/,
  );
}));

test('runTool deep_research is idempotent per runId+args', withEnv(ALLOW, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-deep-idem-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { fetchFn, state } = stubFetch();
  const args = { topic: 'budget laptops', maxIterations: 1 };
  const ctx = { store, runId: 'dr-idem-1', fetchFn };
  const first = await runTool('deep_research', args, ctx, { role: 'planner' });
  const callsAfterFirst = state.calls;
  assert.ok(callsAfterFirst > 0);
  const second = await runTool('deep_research', args, ctx, { role: 'planner' });
  assert.equal(second, first);
  assert.equal(state.calls, callsAfterFirst, 'second identical call served from idempotency cache');
}));

test('deep_research capability tokens are bound to the approved topic', async () => {
  const s = new SecurityReviewer({});
  const token = s.mintCapability({ tool: 'deep_research', scope: 'once', user: 'u1', resource: 'topic-a' });
  const wrong = await s.gate({ tool: 'deep_research', args: { topic: 'topic-b' }, user: 'u1', capabilityToken: token });
  assert.notEqual(wrong.verdict, VERDICTS.ALLOW);
  const right = await s.gate({ tool: 'deep_research', args: { topic: 'topic-a' }, user: 'u1', capabilityToken: token });
  assert.equal(right.verdict, VERDICTS.ALLOW_LOGGED);
});

test('deep_research gate enforces the per-tool rate limit', withEnv({ VILLAGE_TOOL_RATE_PER_MIN: '2' }, async () => {
  const s = new SecurityReviewer({});
  const args = { topic: 'budget laptops' };
  const d1 = await s.gate({ tool: 'deep_research', args, user: 'rate-user' });
  const d2 = await s.gate({ tool: 'deep_research', args, user: 'rate-user' });
  const d3 = await s.gate({ tool: 'deep_research', args, user: 'rate-user' });
  assert.notEqual(d1.verdict, VERDICTS.DENY);
  assert.notEqual(d2.verdict, VERDICTS.DENY);
  assert.equal(d3.verdict, VERDICTS.DENY);
  assert.match(d3.reasons.join(' '), /rate_limited: deep_research/);
}));
