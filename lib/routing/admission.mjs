// Server-only hosted-inference admission. A configured credential is not a
// billing authorization. This module has no network calls or provider imports.
export const HOSTED_FREE_ORDER = Object.freeze(['groq', 'openrouter']);
const ENDPOINTS = { groq: 'https://api.groq.com/openai/v1', openrouter: 'https://openrouter.ai/api/v1' };
export const offline = (env = process.env) => ['1', 'true'].includes(env.VILLAGE_OFFLINE);
export function canonicalFreeEndpoint(id, base) {
  return Object.hasOwn(ENDPOINTS, id) && typeof base === 'string' && base.replace(/\/+$/, '') === ENDPOINTS[id];
}
export function admitProvider(id, info, env = process.env) {
  if (id === 'mock') return { allowed: true, reason: 'offline_test_double' };
  const deny = reason => ({ allowed: false, reason });
  if (offline(env)) return deny('offline_mode');
  if (!info?.configured) return deny('not_configured');
  if (!HOSTED_FREE_ORDER.includes(id)) return deny('not_managed_free_hosted_provider');
  if (!info.canonicalFreeEndpoint) return deny('unreviewed_endpoint');
  if (typeof info.model !== 'string' || !/^[a-zA-Z0-9._:/-]{1,160}$/.test(info.model)) return deny('invalid_model_id');
  // Do not admit OpenRouter's dynamic aliases or chargeable variants.
  if (id === 'openrouter' && !info.model.endsWith(':free')) return deny('not_explicit_free_variant');
  const approved = new Set(String(env.VILLAGE_FREE_MODELS ?? '').split(',').map(s => s.trim()).filter(Boolean));
  if (!approved.has(id + '/' + info.model)) return deny('free_account_model_unconfirmed');
  return { allowed: true, reason: 'operator_confirmed_free_model' };
}
// Heuristic classification only. It never grants permissions or waives limits.
export function classifyRoutingTask(message) {
  const text = String(message ?? '').slice(0, 12000).toLowerCase();
  if (/\b(debug|refactor|programming|typescript|javascript|python|function|coding|code|unit tests?)\b/.test(text)) return 'coding';
  if (/\b(research|sources?|citations?|verify claims?|look up|fact.check)\b/.test(text)) return 'research';
  if (/\b(data|dataset|csv|spreadsheet|aggregate|statistics|table)\b/.test(text)) return 'data';
  if (/\b(plan|schedule|roadmap|workflow|dependencies|critical path)\b/.test(text)) return 'planning';
  if (/\b(calculate|compute|arithmetic|reasoning|logic|math|solve|equation)\b/.test(text)) return 'reasoning';
  if (/\b(story|script|rewrite|draft|write|translate|creative)\b/.test(text)) return 'writing';
  return 'generalist';
}
