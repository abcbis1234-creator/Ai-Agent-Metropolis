// Conservative PROCESS-LOCAL admission counters, not provider billing data.
// All admitted attempts (including failures/cancellation) consume their full
// reservation. Quotas are fixed local ceilings, not advertised provider limits.
const DAY = 86_400_000, MINUTE = 60_000;
// Fairly small defaults. Operators can lower but not raise these ceilings.
const LIMITS = Object.freeze({
  groq: Object.freeze({ rpm: 10, rpd: 100, tpm: 12000, tpd: 120000 }),
  openrouter: Object.freeze({ rpm: 5, rpd: 40, tpm: 12000, tpd: 80000 }),
});
const LIMIT_KEYS = ['rpm','rpd','tpm','tpd'];
function limitsFor(id, env) {
  const base = LIMITS[id]; if (!base) return null;
  let overrides;
  try { overrides = JSON.parse(env.VILLAGE_FREE_LIMITS || '{}'); } catch { return null; }
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return null;
  const entry = overrides[id];
  if (entry === undefined) return base;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      Object.keys(entry).some(k => !LIMIT_KEYS.includes(k) || !Number.isSafeInteger(entry[k]) || entry[k] < 0 || entry[k] > base[k])) return null;
  return { ...base, ...entry };
}
export function estimateReservation({ system = '', messages = [], maxTokens = 512 } = {}) {
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 12000 || !Array.isArray(messages)) throw Error('invalid_token_reservation');
  // UTF-8 bytes + framing margin, not provider tokenizer usage or a proven upper bound.
  return Buffer.byteLength(JSON.stringify([system, messages])) + 64 + maxTokens;
}
export class OperatingState {
  constructor({ now = Date.now, env = process.env } = {}) {
    this.now = now; this.env = env; this.usage = new Map(); this.observations = new Map();
  }
  reset() { this.usage.clear(); this.observations.clear(); }
  _bucket(id) {
    const now = this.now(), day = Math.floor(now / DAY);
    let b = this.usage.get(id);
    if (!b || b.day !== day) {
      // Preserve rolling minute and cooldown across UTC midnight.
      b = { day, requests: 0, tokens: 0, minute: b?.minute ?? [], cooldownUntil: b?.cooldownUntil ?? 0 };
      this.usage.set(id, b);
    }
    b.minute = b.minute.filter(e => e.at > now - MINUTE);
    return b;
  }
  inspect(id, tokens = 0) {
    if (id === 'mock') return { allowed: true, reason: 'offline', usage: { requests: 0, tokens: 0 }, remaining: null, limits: null };
    const limits = limitsFor(id, this.env);
    if (!limits) return { allowed: false, reason: 'no_valid_local_quota', usage: { requests: 0, tokens: 0 }, remaining: null, limits: null };
    if (!Number.isSafeInteger(tokens) || tokens < 0) throw Error('invalid_token_reservation');
    const b = this._bucket(id);
    const minuteTokens = b.minute.reduce((sum, e) => sum + e.tokens, 0);
    const remaining = { rpm: Math.max(0, limits.rpm - b.minute.length), rpd: Math.max(0, limits.rpd - b.requests),
      tpm: Math.max(0, limits.tpm - minuteTokens), tpd: Math.max(0, limits.tpd - b.tokens) };
    const reason = b.cooldownUntil > this.now() ? 'provider_cooldown'
      : remaining.rpm < 1 || remaining.rpd < 1 || remaining.tpm < Math.max(1, tokens) || remaining.tpd < Math.max(1, tokens) ? 'local_quota_exceeded' : 'ok';
    return { allowed: reason === 'ok', reason, usage: { requests: b.requests, tokens: b.tokens },
      remaining, limits, cooldownUntil: b.cooldownUntil };
  }
  reserve(id, tokens) {
    const check = this.inspect(id, tokens);
    if (!check.allowed || id === 'mock') return check;
    const b = this._bucket(id);
    b.requests++; b.tokens += tokens; b.minute.push({ at: this.now(), tokens });
    return check;
  }
  cooldown(id, seconds = 60) {
    if (!LIMITS[id]) return;
    const b = this._bucket(id);
    b.cooldownUntil = Math.max(b.cooldownUntil, this.now() + Math.max(1, Math.min(300, seconds)) * 1000);
  }
  // Bounded, model-specific transport observations. Never competence scores.
  observe(id, model, category, outcome, durationMs) {
    if (!LIMITS[id] || !['success','failure','rate_limited','cancelled'].includes(outcome)) return;
    const key = JSON.stringify([id, model, category]);
    if (this.observations.size >= 128 && !this.observations.has(key)) this.observations.delete(this.observations.keys().next().value);
    const rows = this.observations.get(key) ?? [];
    rows.push({ outcome, durationMs: Math.max(0, Math.round(durationMs)), at: this.now() });
    this.observations.set(key, rows.slice(-32));
  }
  evidence(id, model, category) {
    const rows = (this.observations.get(JSON.stringify([id,model,category])) ?? [])
      .filter(e => e.at > this.now() - DAY && e.outcome !== 'cancelled');
    const n = rows.length, success = rows.filter(e => e.outcome === 'success').length;
    // Wilson lower bound from observed transport completions, not correctness.
    const z = 1.96, p = n ? success / n : 0;
    const lower = n ? Math.max(0, (p+z*z/(2*n)-z*Math.sqrt((p*(1-p)+z*z/(4*n))/n))/(1+z*z/n)) : null;
    const durations = rows.filter(e => e.outcome === 'success').map(e => e.durationMs).sort((a,b)=>a-b);
    return { samples: n, successes: success, lower95: lower, medianLatencyMs: durations.length ? durations[Math.floor((durations.length-1)/2)] : null,
      scope: 'process_local_transport_only', correctness: null };
  }
  order(ids, providers, category) {
    const rows = ids.map(id => ({ id, e: this.evidence(id, providers[id].model, category) }));
    // No penalty for new/untested models; only use operational evidence if
    // every remaining candidate has observations in the same category.
    if (!rows.length || rows.some(r => r.e.samples < 5)) return ids;
    return rows.sort((a,b)=>b.e.lower95-a.e.lower95 || (a.e.medianLatencyMs ?? Infinity)-(b.e.medianLatencyMs ?? Infinity) || ids.indexOf(a.id)-ids.indexOf(b.id)).map(r=>r.id);
  }
}
export const operatingState = new OperatingState();
