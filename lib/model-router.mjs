// Model Router — automatic free model selection by task category.
// Selects the cheapest capable free provider for a given task, applies a
// failover chain when rate-limited, and logs every selection for transparency.
// Zero npm dependencies; integrates with lib/llm.mjs circuit breakers.

import { defaultProvider, providerChain, listProviders, chatStreamWithFallback, breakerFor } from './llm.mjs';
import { route, TIERS } from './routing/free-first.mjs';
import { providerQuota } from './provider-quota.mjs';

// Task categories mapped to required capabilities and preferred free providers.
const CATEGORY_CAPABILITIES = {
  coding: { tools: true, structured: true, reasoning: true },
  research: { structured: true, reasoning: true },
  reasoning: { reasoning: true },
  planning: { tools: true, structured: true },
  writing: { structured: true },
  security: { structured: true },
  data: { tools: true, structured: true },
  generalist: {},
};

// Preferred free provider order by category. The router picks the first
// configured provider that meets the capability requirements.
// NOTE: Gemini is deliberately NOT auto-routed (project decision: Groq and
// the other providers first; Gemini's registry entry stays for explicit
// operator selection via VILLAGE_PROVIDER=gemini / forceProvider only).
const CATEGORY_PREFERENCE = {
  coding: ['groq', 'openrouter', 'deepseek', 'hf'],
  research: ['groq', 'openrouter', 'deepseek', 'hf'],
  reasoning: ['groq', 'openrouter', 'deepseek', 'hf'],
  planning: ['groq', 'openrouter', 'deepseek', 'hf'],
  writing: ['groq', 'openrouter', 'deepseek', 'hf'],
  security: ['groq', 'openrouter', 'deepseek', 'hf'],
  data: ['groq', 'openrouter', 'deepseek', 'hf'],
  generalist: ['groq', 'openrouter', 'deepseek', 'hf'],
};

// Selection log for observability. Each entry: { taskId, category, selected, model, reason, ts }.
const SELECTION_LOG = [];
const MAX_LOG = 5000;

function logSelection(entry) {
  SELECTION_LOG.push({ ...entry, ts: Date.now() });
  if (SELECTION_LOG.length > MAX_LOG) SELECTION_LOG.shift();
}

export function getSelectionLog(limit = 100) {
  return SELECTION_LOG.slice(-limit);
}

export function clearSelectionLog() {
  SELECTION_LOG.length = 0;
}

// Check whether a provider meets a capability set.
function meetsCapabilities(provider, required) {
  const caps = provider.capabilities ?? {};
  return Object.entries(required).every(([key, need]) => need === false || caps[key] === true);
}

// Select the best configured free provider for a category, with failover.
export function selectModel(category, { taskId = 'unknown', forceProvider = null, forceModel = null } = {}) {
  const configured = listProviders();
  const capabilities = CATEGORY_CAPABILITIES[category] ?? {};
  const preference = CATEGORY_PREFERENCE[category] ?? ['groq', 'openrouter', 'gemini', 'deepseek', 'hf'];

  // Explicit override (e.g., from env or request).
  if (forceProvider && configured[forceProvider] && configured[forceProvider].configured) {
    logSelection({ taskId, category, selected: forceProvider, model: forceModel || configured[forceProvider].model, reason: 'forced override' });
    return { provider: forceProvider, model: forceModel || configured[forceProvider].model, reason: 'forced override' };
  }

  // Preference order: pick first configured free provider that meets capabilities.
  for (const id of preference) {
    const p = configured[id];
    if (!p || !p.configured) continue;
    if (p.tier !== 'free-api' && p.tier !== 'local') continue;
    if (!meetsCapabilities(p, capabilities)) continue;

    logSelection({ taskId, category, selected: id, model: p.model, reason: 'capability match' });
    return { provider: id, model: p.model, reason: 'capability match' };
  }

  // Fallback: any configured provider (free or paid) that meets capabilities.
  for (const id of Object.keys(configured)) {
    const p = configured[id];
    if (!p || !p.configured) continue;
    if (!meetsCapabilities(p, capabilities)) continue;

    logSelection({ taskId, category, selected: id, model: p.model, reason: 'fallback any configured' });
    return { provider: id, model: p.model, reason: 'fallback any configured' };
  }

  // Last resort: mock (offline, deterministic).
  logSelection({ taskId, category, selected: 'mock', model: 'mock', reason: 'no configured provider; offline fallback' });
  return { provider: 'mock', model: 'mock', reason: 'no configured provider; offline fallback' };
}

// Stream a chat with automatic model selection and failover.
export async function* chatStreamWithRouter({ category = 'generalist', taskId = 'unknown', providers: forcedProviders, ...options } = {}) {
  const selection = selectModel(category, { taskId, forceProvider: options.provider, forceModel: options.model });
  const chain = forcedProviders
    ? forcedProviders.filter(Boolean)
    : providerChain(selection.provider, { includeMock: true });

  let lastError = null;
  let used = null;
  for (const id of chain) {
    if (id === selection.provider && used === null) used = id;
    try {
      const breaker = breakerFor(id);
      if (!breaker.canRequest()) continue;
      let emitted = false;
      let totalTokens = 0;
      for await (const chunk of chatStreamWithFallback({ providers: id, ...options })) {
        if (chunk.delta || chunk.reasoning) {
          emitted = true;
          totalTokens += Math.ceil((chunk.delta ?? '').length / 4);
        }
        yield chunk;
      }
      used = used || id;
      breakerFor(id).onSuccess();
      providerQuota.recordUsage(id, { tokens: totalTokens, cost: 0, requests: 1 });
      // Update the log with the actually used provider.
      logSelection({ taskId, category, selected: id, model: listProviders()[id]?.model ?? 'mock', reason: 'fallover success' });
      return;
    } catch (e) {
      lastError = e;
      breakerFor(id).onFailure();
      continue;
    }
  }

  logSelection({ taskId, category, selected: 'none', model: null, reason: `all failed: ${lastError?.message}` });
  throw lastError ?? new Error(`all providers failed for category ${category}`);
}

// Get provider health summary for dashboard.
export function routerHealth() {
  const configured = listProviders();
  return {
    configured,
    selections: getSelectionLog(50),
    breakers: Object.fromEntries([...Object.keys(configured)].map((id) => [id, breakerFor(id).snapshot()])),
  };
}

// Gemini excluded from auto-routing (see CATEGORY_PREFERENCE note).
const FREE_PROVIDER_ORDER = ['groq', 'openrouter', 'hf', 'ollama'];

function providerCost(id) {
  const p = listProviders()[id];
  const tier = p?.tier ?? 'paid';
  if (tier === 'paid') return Infinity;
  return 0;
}

function providerIsHealthy(id) {
  const h = breakerFor(id).snapshot();
  if (h.state === 'open') return false;
  const can = providerQuota.canRequest(id);
  return can.allowed;
}

// Select the best model for a message. Prefers free tiers, then paid tiers.
// Returns { model, provider, tier, cost, reason }.
export function routeModel(message, context = {}) {
  const { forceProvider, forceModel, maxCost, preferLocal = true } = context;

  if (forceProvider && listProviders()[forceProvider]) {
    const p = listProviders()[forceProvider];
    return {
      model: forceModel ?? p?.model ?? null,
      provider: forceProvider,
      tier: p?.tier ?? 'paid',
      cost: providerCost(forceProvider),
      reason: 'client-requested provider',
    };
  }

  const routed = route({ message, context: { maxCost, preferLocal, forceTier: context.forceTier } });
  const tierName = routed.tier;

  const providers = listProviders();
  const candidates = Object.entries(providers)
    .filter(([id, p]) => id !== 'gemini' && p.configured && p.tier === tierName && providerIsHealthy(id))
    .sort(([a], [b]) => providerCost(a) - providerCost(b) || (FREE_PROVIDER_ORDER.indexOf(a) - FREE_PROVIDER_ORDER.indexOf(b)));

  if (candidates.length === 0) {
    const anyConfigured = Object.entries(providers)
      .filter(([id, p]) => id !== 'gemini' && p.configured && providerIsHealthy(id))
      .sort(([a], [b]) => providerCost(a) - providerCost(b));
    if (anyConfigured.length === 0) {
      return { model: null, provider: 'mock', tier: 'local', cost: 0, reason: 'no healthy provider; falling back to mock' };
    }
    const [id, p] = anyConfigured[0];
    return { model: p.model, provider: id, tier: p.tier, cost: providerCost(id), reason: `tier ${tierName} unavailable; using ${id}` };
  }

  const [id, p] = candidates[0];
  return { model: p.model, provider: id, tier: p.tier, cost: providerCost(id), reason: `cheapest healthy ${tierName} provider` };
}

// Build an ordered failover chain for a primary provider. Free providers come
// first (cheapest → most expensive), then paid providers. Tripped providers
// are skipped. Mock is the final safety net unless disabled.
export function fallbackChain(primary, context = {}) {
  const { includeMock = true } = context;
  const providers = listProviders();
  const chain = [];

  if (primary && providers[primary]?.configured && providerIsHealthy(primary)) {
    chain.push(primary);
  }

  for (const id of FREE_PROVIDER_ORDER) {
    if (id === primary) continue;
    if (providers[id]?.configured && providers[id].free && providerIsHealthy(id)) {
      chain.push(id);
    }
  }

  const paid = Object.entries(providers)
    .filter(([id, p]) => p.configured && !p.free && providerIsHealthy(id) && id !== primary)
    .sort(([a], [b]) => providerCost(a) - providerCost(b))
    .map(([id]) => id);
  chain.push(...paid);

  if (includeMock) {
    // Ensure mock is always the final safety net.
    const mockIdx = chain.indexOf('mock');
    if (mockIdx !== -1) chain.splice(mockIdx, 1);
    chain.push('mock');
  }
  return chain;
}

export function logModelSelection(runId, { model, provider, tier, cost, reason }) {
  return { runId, model, provider, tier, cost, reason, ts: Date.now() };
}

export function listRouteableModels() {
  return Object.entries(listProviders()).map(([id, p]) => ({
    id, model: p.model, tier: p.tier, provider: id, free: p.free, cost: providerCost(id), configured: p.configured,
  }));
}

export default {
  selectModel,
  chatStreamWithRouter,
  routerHealth,
  getSelectionLog,
  clearSelectionLog,
  routeModel,
  fallbackChain,
  logModelSelection,
  listRouteableModels,
};
