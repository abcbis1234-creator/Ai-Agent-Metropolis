// Provider quota tracking — rate limits, circuit-breaking, and usage accounting.
// Tracks per-provider request and token quotas so the model router can fail
// over before hitting a 429. Zero npm dependencies; integrates with
// lib/llm.mjs CircuitBreaker.
//
// #56 Free Tier Quota Dashboard: getDashboard() returns a per-provider view
// with percent used, remaining quota, and canRequest status for the UI.

import { breakerFor } from './llm.mjs';

// Per-provider rate limits (requests/minute, requests/day, tokens/minute, tokens/day).
// Conservative defaults: leave headroom so we fail over before hitting the cap.
const RATE_LIMITS = {
  groq: { rpm: 30, rpd: 1000, tpm: 6000, tpd: 200000 },
  google: { rpm: 15, rpd: 500, tpm: 3000, tpd: 100000 },
  openrouter: { rpm: 3, rpd: 50, tpm: 500, tpd: 5000 },
  deepseek: { rpm: 10, rpd: 100, tpm: 2000, tpd: 50000 },
  hf: { rpm: 5, rpd: 50, tpm: 1000, tpd: 10000 },
  ollama: { rpm: Infinity, rpd: Infinity, tpm: Infinity, tpd: Infinity },
  mock: { rpm: Infinity, rpd: Infinity, tpm: Infinity, tpd: Infinity },
};

// Sliding window counters: { provider: { requests: [{t, count}], tokens: [{t, count}] } }.
const WINDOWS = new Map();

function nowMs() { return Date.now(); }
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

// Prune entries older than maxAgeMs from a sorted array of { t, count }.
function prune(entries, maxAgeMs) {
  const cutoff = nowMs() - maxAgeMs;
  let i = 0;
  while (i < entries.length && entries[i].t < cutoff) i += 1;
  if (i > 0) entries.splice(0, i);
  return entries;
}

function sum(entries) { return entries.reduce((s, e) => s + e.count, 0); }

function getWindow(provider) {
  if (!WINDOWS.has(provider)) {
    WINDOWS.set(provider, { requests: [], tokens: [] });
  }
  return WINDOWS.get(provider);
}

// Check whether a provider can accept a request right now.
export function canRequest(id) {
  const limits = RATE_LIMITS[id];
  if (!limits) return { allowed: true, reason: 'no limits configured' };

  const w = getWindow(id);
  prune(w.requests, MINUTE_MS);
  prune(w.tokens, MINUTE_MS);

  const reqsPerMin = sum(w.requests);
  const toksPerMin = sum(w.tokens);

  if (reqsPerMin >= limits.rpm) {
    return { allowed: false, reason: `rpm limit (${reqsPerMin}/${limits.rpm})` };
  }
  if (toksPerMin >= limits.tpm) {
    return { allowed: false, reason: `tpm limit (${toksPerMin}/${limits.tpm})` };
  }

  // Also check daily limits (prune to day window).
  const wDay = getWindow(id);
  prune(wDay.requests, DAY_MS);
  prune(wDay.tokens, DAY_MS);
  if (sum(wDay.requests) >= limits.rpd) {
    return { allowed: false, reason: `rpd limit` };
  }
  if (sum(wDay.tokens) >= limits.tpd) {
    return { allowed: false, reason: `tpd limit` };
  }

  // Circuit breaker check.
  const breaker = breakerFor(id);
  if (breaker.current() === 'open') {
    return { allowed: false, reason: 'circuit breaker open' };
  }

  return { allowed: true, reason: 'ok' };
}

// Record usage after a successful call.
export function recordUsage(id, { tokens = 0, cost = 0, requests = 1 } = {}) {
  const w = getWindow(id);
  w.requests.push({ t: nowMs(), count: requests });
  w.tokens.push({ t: nowMs(), count: tokens });
  prune(w.requests, DAY_MS);
  prune(w.tokens, DAY_MS);
  return { allowed: true, id, tokens, cost, requests, ts: nowMs() };
}

// Get current usage snapshot for a provider.
export function getUsage(id) {
  const w = getWindow(id);
  prune(w.requests, MINUTE_MS);
  prune(w.tokens, MINUTE_MS);
  const limits = RATE_LIMITS[id];
  return {
    id,
    requestsPerMinute: sum(w.requests),
    tokensPerMinute: sum(w.tokens),
    limits,
    breaker: breakerFor(id).snapshot(),
  };
}

// Get usage for all providers.
export function getAllUsage() {
  return Object.keys(RATE_LIMITS).map((id) => getUsage(id));
}

// Reset a provider's usage (for testing or admin action).
export function resetUsage(id) {
  WINDOWS.delete(id);
  breakerFor(id)._close ? breakerFor(id)._close() : null;
}

// Reset all usage.
export function resetAllUsage() {
  WINDOWS.clear();
}

// #56: Get the full dashboard state for all providers.
export function getDashboard() {
  const result = {};
  for (const id of Object.keys(RATE_LIMITS)) {
    const limits = RATE_LIMITS[id];
    const w = getWindow(id);
    prune(w.requests, MINUTE_MS);
    prune(w.tokens, MINUTE_MS);
    const wDay = getWindow(id);
    prune(wDay.requests, DAY_MS);
    prune(wDay.tokens, DAY_MS);

    const reqsPerMin = sum(w.requests);
    const toksPerMin = sum(w.tokens);
    const reqsPerDay = sum(wDay.requests);
    const toksPerDay = sum(wDay.tokens);
    const can = canRequest(id);
    const h = breakerFor(id).snapshot();

    result[id] = {
      provider: id,
      tier: 'free-api',
      quota: {
        rpm: limits.rpm,
        rpd: limits.rpd,
        tpm: limits.tpm,
        tpd: limits.tpd,
      },
      usage: {
        requests: reqsPerDay,
        tokens: toksPerDay,
        requestsThisMinute: reqsPerMin,
        tokensThisMinute: toksPerMin,
      },
      remaining: {
        requests: limits.rpm === Infinity ? Infinity : Math.max(0, limits.rpm - reqsPerMin),
        tokens: limits.tpd === Infinity ? Infinity : Math.max(0, limits.tpd - toksPerDay),
      },
      percentUsed: {
        rpm: limits.rpm === Infinity ? 0 : Math.min(100, Math.round((reqsPerMin / limits.rpm) * 100)),
        tpd: limits.tpd === Infinity ? 0 : Math.min(100, Math.round((toksPerDay / limits.tpd) * 100)),
      },
      canRequest: can.allowed,
      reason: can.reason,
      healthy: h.state !== 'open',
      breakerState: h.state,
    };
  }
  return result;
}

// #56: providerQuota object for convenient destructured imports.
export const providerQuota = {
  canRequest,
  recordUsage,
  getDashboard,
  resetUsage,
  resetAllUsage,
};

export default { canRequest, recordUsage, getUsage, getAllUsage, resetUsage, resetAllUsage };
