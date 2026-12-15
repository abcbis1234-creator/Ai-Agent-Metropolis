import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSearchProvider, validateFetcher, validateBrowserWorker,
  validateMediaProvider, validateLlmProviderDescriptor, validateExternalWorker,
} from '../lib/contracts.mjs';
import { listProviders } from '../lib/llm.mjs';
import { DeepResearcher } from '../lib/research/deep.mjs';
import { fetchWebContent } from '../lib/research/web-fetch.mjs';
import { createGoogleGroundingProvider } from '../lib/research/google-grounding.mjs';

test('search provider contract accepts url-fetch and custom-search shapes', () => {
  assert.deepEqual(validateSearchProvider({ name: 'duckduckgo', url: 'https://html.duckduckgo.com/html/?q=' }), { ok: true, kind: 'url-fetch', errors: [] });
  const grounding = createGoogleGroundingProvider({ apiKey: 'test', fetchFn: async () => {} });
  const v = validateSearchProvider(grounding);
  assert.equal(v.ok, true);
  assert.equal(v.kind, 'custom-search');
  assert.equal(validateSearchProvider({ name: 'x', search: async () => [] }).kind, 'custom-search');
});

test('search provider contract rejects malformed providers with reasons', () => {
  assert.equal(validateSearchProvider(null).ok, false);
  assert.equal(validateSearchProvider({}).ok, false);
  assert.match(validateSearchProvider({ name: 'x' }).errors.join(' '), /either url.*or search/);
  assert.match(validateSearchProvider({ url: 'https://example.com' }).errors.join(' '), /name .*required/);
  assert.equal(validateSearchProvider({ name: 'x', url: 'file:///etc/passwd' }).ok, false);
  assert.match(validateSearchProvider({ name: 'g', type: 'google-grounding' }).errors.join(' '), /search \(function\) is required/);
});

test('fetcher contract accepts the production fetcher', () => {
  assert.equal(validateFetcher(fetchWebContent).ok, true);
  assert.equal(validateFetcher('https://example.com').ok, false);
  assert.equal(validateFetcher(null).ok, false);
});

test('browser worker contract requires an evidence method and close()', () => {
  assert.equal(validateBrowserWorker({ name: 'chromium', fetchPage: async () => {}, close: async () => {} }).ok, true);
  const noClose = validateBrowserWorker({ name: 'chromium', search: async () => [] });
  assert.equal(noClose.ok, false);
  assert.match(noClose.errors.join(' '), /close \(function\) is required/);
  const noEvidence = validateBrowserWorker({ name: 'chromium', close: async () => {} });
  assert.match(noEvidence.errors.join(' '), /at least one of search/);
});

test('media and external worker contracts require their entry points', () => {
  assert.equal(validateMediaProvider({ name: 'sd', generate: async () => {} }).ok, true);
  assert.equal(validateMediaProvider({ name: 'sd' }).ok, false);
  assert.equal(validateExternalWorker({ name: 'render', run: async () => {} }).ok, true);
  assert.equal(validateExternalWorker({ name: 'render' }).ok, false);
});

test('llm descriptor contract accepts every live provider entry', () => {
  for (const [provider, desc] of Object.entries(listProviders())) {
    const v = validateLlmProviderDescriptor({ provider, ...desc });
    assert.equal(v.ok, true, `${provider}: ${v.errors.join('; ')}`);
  }
  assert.equal(validateLlmProviderDescriptor({ provider: 'x' }).ok, false);
  assert.equal(validateLlmProviderDescriptor({ model: 'm' }).ok, false);
  assert.equal(validateLlmProviderDescriptor(null).ok, false);
});

test('DeepResearcher fails fast on malformed search provider or fetcher', () => {
  assert.throws(
    () => new DeepResearcher({ searchProviders: [{ name: 'broken' }] }),
    /invalid search provider contract/,
  );
  assert.throws(
    () => new DeepResearcher({ fetchFn: 'not-a-function' }),
    /invalid fetcher contract/,
  );
  // Defaults and grounding shape construct fine.
  assert.ok(new DeepResearcher({}) instanceof DeepResearcher);
});
