// Provider quota dashboard and rate-limit tracking.
// Tracks per-provider request/token usage so the router can fail over before
// hitting free-tier caps. Zero npm dependencies.

import { defaultProvider, listProviders, providerHealth } from './llm.mjs';

// Rolling counters per provider: { [providerId]: { requests: number, tokens: number, lastReset: number } }.
const COUNTERS = new Map();

// Sliding-window quota limits (conservative defaults, requests per day / tokens per day).
const QUOTA_LIMITS = {
  groq: { requests: 1000, tokens: 1_000_000 },
  google: { requests: 1000, tokens: 1_000_000 },
  openai: { requests: 500, tokens: 250_000 },
  anthropic: { requests: 500, tokens: 250_000 },
  deepseek: { requests: 1000, tokens: 1_000_000 },
  ollama: { requests: Infinity, tokens: Infinity },
  hf: { requests: 1000, tokens: 1_000_000 },
  mock: { requests: Infinity, tokens: Infinity },
};

function nowMs() { return Date.now(); }
function dayStartMs() { return new Date().setHours(0, 0, 0, 0); }

function getCounter(id) {
  let c = COUNTERS.get(id);
  const today = dayStartMs();
  if (!c || c.lastReset !== today) {
    c = { requests: 0, tokens: 0, lastReset: today };
    COUNTERS.set(id, c);
  }
  return c;
}

export function recordRequest(id, tokens = 0) {
  const c = getCounter(id);
  c.requests += 1;
  c.tokens += tokens;
}

export function canRequest(id) {
  const c = getCounter(id);
  const limit = QUOTA_LIMITS[id];
  if (!limit) return true;
  return c.requests < limit.requests && c.tokens < limit.tokens;
}

function percentUsed(id) {
  const c = getCounter(id);
  const limit = QUOTA_LIMITS[id];
  if (!limit) return { pct: 0, remaining: Infinity };
  const reqPct = limit.requests === Infinity ? 0 : (c.requests / limit.requests) * 100;
  const tokPct = limit.tokens === Infinity ? 0 : (c.tokens / limit.tokens) * 100;
  const pct = Math.round(Math.max(reqPct, tokPct));
  const remaining = {
    tokens: limit.tokens === Infinity ? Infinity : Math.max(0, limit.tokens - c.tokens),
  };
  return { pct: Math.min(100, pct), remaining };
}

export function getDashboard() {
  const providers = listProviders();
  const dashboard = {};
  for (const [id, info] of Object.entries(providers)) {
    const c = getCounter(id);
    const { pct, remaining } = percentUsed(id);
    dashboard[id] = {
      provider: id,
      tier: info.tier,
      model: info.model,
      configured: info.configured,
      canRequest: canRequest(id),
      percentUsed: { tpd: pct },
      remaining: { tokens: remaining.tokens },
      usage: { requests: c.requests, tokens: c.tokens },
      reason: canRequest(id) ? 'ok' : 'quota_exceeded',
      ...providerHealth()[id],
    };
  }
  return dashboard;
}

// providerQuota object used by model-router.mjs with recordUsage/canRequest.
export const providerQuota = {
  recordUsage(id, { tokens = 0, cost = 0, requests = 1 } = {}) {
    const c = getCounter(id);
    c.requests += requests;
    c.tokens += tokens;
  },
  canRequest(id) {
    return { allowed: canRequest(id) };
  },
  resetAllUsage() {
    COUNTERS.clear();
  },
  getDashboard,
};

export default { getDashboard, recordRequest, canRequest };
