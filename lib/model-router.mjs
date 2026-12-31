// One router for previews and real governed streaming. Provider approval,
// local quota and circuit state are hard gates; transport evidence is not
// evidence of intelligence and public benchmark data cannot promote a model.
import { defaultProvider, providerChain, listProviders, chatStreamWithFallback, breakerFor, managedCandidates } from './llm.mjs';
import { admitProvider, classifyRoutingTask } from './routing/admission.mjs';
import { operatingState } from './routing/operating-state.mjs';

const SELECTION_LOG = [];
function logSelection(entry) {
  SELECTION_LOG.push({ ...entry, ts: Date.now() });
  if (SELECTION_LOG.length > 200) SELECTION_LOG.shift();
}
export const getSelectionLog = (limit = 50) => SELECTION_LOG.slice(-Math.max(1, Math.min(200, Number(limit) || 50)));
export const clearSelectionLog = () => { SELECTION_LOG.length = 0; };

export function explainProvider(id, category = 'generalist', providers = listProviders()) {
  const p = providers[id];
  const admission = admitProvider(id, p);
  const quota = operatingState.inspect(id);
  const health = p ? breakerFor(id).snapshot() : null;
  const reason = !admission.allowed ? admission.reason : !quota.allowed ? quota.reason : health?.state === 'open' ? 'circuit_open' : admission.reason;
  return { provider: id, model: p?.model ?? (id === 'mock' ? 'mock' : null), configured: p?.configured === true,
    tier: p?.tier ?? 'unknown', eligible: admission.allowed && quota.allowed && health?.state !== 'open',
    reason, priceStatus: id === 'mock' ? 'not_applicable' : admission.allowed ? 'operator_confirmed_free' : 'unapproved',
    operationalEvidence: operatingState.evidence(id, p?.model, category), qualityEvidence: 'unverified' };
}
export function routeModel(message, context = {}) {
  context = context && typeof context === 'object' && !Array.isArray(context) ? context : {};
  const category = classifyRoutingTask(message);
  const providers = listProviders();
  const candidates = managedCandidates(category);
  const requested = context.forceProvider;
  // A client cannot invent an adapter/model, approve billing, or override
  // free-only policy. Preview and actual selection refer to the same model.
  if (requested != null || context.forceModel != null) {
    const id = typeof requested === 'string' ? requested : '';
    const p = Object.hasOwn(providers,id) ? providers[id] : null;
    const valid = p && (id === 'mock' || candidates.includes(id)) &&
      (context.forceModel == null || context.forceModel === (id === 'mock' ? 'mock' : p.model));
    if (!valid) return { provider: null, model: null, tier: null, cost: null, category, reason: 'requested_provider_or_model_not_eligible', candidates, qualityEvidence: 'unverified' };
    return selection(id, category, candidates, 'eligible_explicit_selection', providers);
  }
  const id = defaultProvider(category);
  if (id !== 'mock' && !candidates.includes(id)) return { provider: null, model: null, tier: null, cost: null, category, reason: 'approved_providers_temporarily_unavailable', candidates, qualityEvidence: 'unverified' };
  return selection(id, category, candidates, id === 'mock' ? 'offline_test_double_no_live_selection' : 'approved_hosted_provider', providers);
}
function selection(id, category, candidates, reason, providers) {
  const p = providers[id];
  return { provider: id, model: id === 'mock' ? 'mock' : p.model, tier: p.tier, cost: id === 'mock' ? 0 : null,
    category, reason, candidates, simulated: id === 'mock', priceStatus: id === 'mock' ? 'not_applicable' : 'operator_confirmed_free',
    qualityEvidence: 'unverified', operationalEvidence: operatingState.evidence(id,p.model,category) };
}
export function selectModel(category, { forceProvider, forceModel } = {}) {
  // Category-specific selection for callers that already classified a task.
  const providers = listProviders(), candidates = managedCandidates(category);
  const id = forceProvider ?? defaultProvider(category);
  if (!Object.hasOwn(providers,id) || (id !== 'mock' && !candidates.includes(id)) ||
      (forceModel != null && forceModel !== (id === 'mock' ? 'mock' : providers[id].model))) {
    return { provider: null, model: null, category, reason: 'requested_provider_or_model_not_eligible' };
  }
  return selection(id, category, candidates, 'managed_selection', providers);
}
export function fallbackChain(primary, { category = 'generalist', includeMock = true } = {}) {
  return providerChain(primary, { category, includeMock });
}
export async function* chatStreamWithRouter({ category = 'generalist', taskId = 'unknown', providers, ...options } = {}) {
  const picked = selectModel(category, { forceProvider: options.provider, forceModel: options.model });
  if (!picked.provider) throw Error(picked.reason);
  const chain = providers ?? fallbackChain(picked.provider, { category });
  let actual = null;
  for await (const chunk of chatStreamWithFallback({ ...options, providers: chain, category })) {
    if (chunk.done) { actual = { provider: chunk.provider, model: chunk.model, simulated: chunk.simulated };
      logSelection({ category, selected: actual.provider, model: actual.model, simulated: actual.simulated, reason: 'transport_completed' }); }
    yield chunk;
  }
}
export function listRouteableModels(category = 'generalist') {
  const providers = listProviders();
  return Object.keys(providers).map(id => ({
    id, ...explainProvider(id, category, providers), free: id === 'mock' || admitProvider(id, providers[id]).allowed, cost: id === 'mock' ? 0 : null,
  }));
}
export function routerHealth() {
  return { models: listRouteableModels(), selections: getSelectionLog(50), evidenceScope: 'transport_only_no_quality_promotion' };
}
export function logModelSelection(runId, { model, provider, tier, cost, reason }) {
  return { runId, model, provider, tier, cost, reason, ts: Date.now() };
}
export default { selectModel, chatStreamWithRouter, routerHealth, getSelectionLog, clearSelectionLog, routeModel, fallbackChain, logModelSelection, listRouteableModels };
