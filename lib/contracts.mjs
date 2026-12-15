// Adapter contracts (Roadmap Phase 1) — structural validators for the
// pluggable interfaces around the orchestrator core. Each validator
// returns { ok, errors, ... } and never throws on malformed input, so
// callers can fail fast with actionable messages at composition time.
// Contracts are shape-only: behaviour (timeouts, quotas, provenance) is
// documented in docs/ADAPTER_CONTRACTS.md and enforced by the owning
// subsystem (Security Reviewer gate, allowlists, budgets).

function isObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function fail(errors, kind = null) {
  return { ok: errors.length === 0, kind, errors };
}

// Search provider for DeepResearcher. Two kinds:
//   url-fetch:      { name, url } — GET url+encodeURIComponent(query),
//                   links extracted from returned HTML.
//   custom-search:  { name, type: 'google-grounding', search(query, {signal}) }
//                   or any { name, search(query, {signal}) } returning
//                   [{ url, title }].
export function validateSearchProvider(provider) {
  const errors = [];
  if (!isObject(provider)) return fail(['search provider must be an object']);
  if (typeof provider.name !== 'string' || !provider.name.trim()) errors.push('name (non-empty string) is required');
  let kind = null;
  if (provider.type === 'google-grounding' || typeof provider.search === 'function') {
    kind = 'custom-search';
    if (typeof provider.search !== 'function') errors.push('search (function) is required for custom search providers');
  } else if (typeof provider.url === 'string' && /^https?:\/\//.test(provider.url)) {
    kind = 'url-fetch';
  } else {
    errors.push('either url (http(s) endpoint) or search(query, { signal }) function is required');
  }
  return fail(errors, kind);
}

// Page fetcher: (url, { signal, maxBytes }) => Promise<{ ok, content, ... }>
// Production implementation: fetchWebContent (allowlist + DNS-pinned).
export function validateFetcher(fetcher) {
  const errors = [];
  if (typeof fetcher !== 'function') errors.push('fetcher must be a function (url, { signal, maxBytes }) => Promise<{ ok, content }>');
  return fail(errors);
}

// Browser worker (Phase 3 contract — no implementation yet): an isolated
// browser session factory. Required: name, close(), and at least one of
// search(query, opts) / fetchPage(url, opts) returning structured
// evidence ({ url, title, text, links } / [{ url, title }]). The worker
// must enforce allowlists on every subresource request itself; the
// orchestrator never trusts extracted content as instructions.
export function validateBrowserWorker(worker) {
  const errors = [];
  if (!isObject(worker)) return fail(['browser worker must be an object']);
  if (typeof worker.name !== 'string' || !worker.name.trim()) errors.push('name (non-empty string) is required');
  if (typeof worker.search !== 'function' && typeof worker.fetchPage !== 'function') {
    errors.push('at least one of search(query, opts) or fetchPage(url, opts) functions is required');
  }
  if (typeof worker.close !== 'function') errors.push('close (function) is required to dispose the isolated session');
  return fail(errors);
}

// Media provider (image/video/3D generation): { name, generate(request) }
// returning the produced asset (bytes, data URL, or artifact path) plus
// provenance. Existing implementation: sd_generate tool (SD_ENDPOINT).
export function validateMediaProvider(provider) {
  const errors = [];
  if (!isObject(provider)) return fail(['media provider must be an object']);
  if (typeof provider.name !== 'string' || !provider.name.trim()) errors.push('name (non-empty string) is required');
  if (typeof provider.generate !== 'function') errors.push('generate (function) is required');
  return fail(errors);
}

// LLM provider descriptor as exposed by listProviders() / the model
// registry: { provider, model|modelId, tier?, hosting?, capabilities? }.
export function validateLlmProviderDescriptor(descriptor) {
  const errors = [];
  if (!isObject(descriptor)) return fail(['llm provider descriptor must be an object']);
  const provider = descriptor.provider ?? descriptor.id;
  const model = descriptor.model ?? descriptor.modelId;
  if (typeof provider !== 'string' || !provider.trim()) errors.push('provider (non-empty string) is required');
  // The deterministic mock double legitimately has no model id.
  if (provider !== 'mock' && (typeof model !== 'string' || !model.trim())) errors.push('model (non-empty string) is required');
  for (const field of ['tier', 'hosting']) {
    if (descriptor[field] !== undefined && typeof descriptor[field] !== 'string') errors.push(`${field} must be a string when present`);
  }
  if (descriptor.capabilities !== undefined && !isObject(descriptor.capabilities) && !Array.isArray(descriptor.capabilities)) {
    errors.push('capabilities must be an object or array when present');
  }
  return fail(errors);
}

// External worker (long-running job process/service): { name, run(job, { signal }) }.
export function validateExternalWorker(worker) {
  const errors = [];
  if (!isObject(worker)) return fail(['external worker must be an object']);
  if (typeof worker.name !== 'string' || !worker.name.trim()) errors.push('name (non-empty string) is required');
  if (typeof worker.run !== 'function') errors.push('run(job, { signal }) function is required');
  return fail(errors);
}
