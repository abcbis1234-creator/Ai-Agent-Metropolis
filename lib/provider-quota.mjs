// Dashboard view of the same process-local reservations used by every
// managed request. These are local safety ceilings, NOT provider billing.
import { listProviders, providerHealth, breakerFor } from './llm.mjs';
import { admitProvider } from './routing/admission.mjs';
import { operatingState } from './routing/operating-state.mjs';

export function canRequest(id) {
  return admitProvider(id,listProviders()[id]).allowed && operatingState.inspect(id).allowed && breakerFor(id).snapshot().state !== 'open';
}
export function getDashboard() {
  const providers = listProviders(), health = providerHealth();
  return Object.fromEntries(Object.entries(providers).map(([id,info]) => {
    const q = operatingState.inspect(id), admission = admitProvider(id,info);
    const allowed = admission.allowed && q.allowed && health[id]?.state !== 'open';
    const pct = q.limits?.tpd ? Math.min(100, Math.round(100*q.usage.tokens/q.limits.tpd)) : null;
    return [id, { provider:id, tier:info.tier, model:info.model, configured:info.configured,
      canRequest:allowed, percentUsed:{tpd:pct}, remaining:{tokens:q.remaining?.tpd ?? null},
      usage:q.usage, limits:q.limits, localRemaining:q.remaining, reason:!admission.allowed ? admission.reason : health[id]?.state === 'open' ? 'circuit_open' : q.reason,
      scope:'process_local_reserved_estimate_not_billing', ...(health[id] ?? {}) }];
  }));
}
export const providerQuota = {
  canRequest(id) { return { allowed: canRequest(id) }; },
  resetAllUsage() { operatingState.reset(); },
  getDashboard,
};
export default { getDashboard, canRequest };
