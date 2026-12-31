// Universal model registry (MUIN Phase 1) + discovery (Level 1 skeleton).
//
// One entry per reachable model via a HOSTED API. Rules encoded here
// (roadmap invariants): API-only by default (local inference recorded but
// never eligible), paid models never auto-selected without explicit
// allowPaid, unverified/discovered models are never production-eligible
// until benchmark-qualified, and Gemini stays out of auto-routing by
// project decision. Seeded from the live provider registry in lib/llm.mjs;
// discovery normalizers turn public catalogs (OpenRouter, Hugging Face)
// into candidate entries with verification.status 'discovered'.
// Registry qualification is future diagnostic evidence, not the current
// caller's authority to enter the managed router. The latter separately
// checks exact model, account approval, endpoint, availability and quota.

import { listProviders } from './llm.mjs';
import { admitProvider } from './routing/admission.mjs';

export const VERIFICATION_STATUSES = ['unverified', 'discovered', 'benchmarked', 'qualified', 'rejected'];

function pricingFromTier(tier) {
  if (tier === 'free-api') return { inputPerM: null, outputPerM: null, freeTier: 'unknown' };
  if (tier === 'local') return { inputPerM: 0, outputPerM: 0, freeTier: 'local' };
  return { inputPerM: null, outputPerM: null, freeTier: 'no' };
}

// Seed entries from configured providers (mock excluded: it is a test
// double, not a model). Availability reflects current env configuration.
export function seedRegistryFromProviders(providers = listProviders()) {
  const entries = [];
  for (const [provider, p] of Object.entries(providers)) {
    if (provider === 'mock') continue;
    const hosting = provider === 'ollama' ? 'local' : 'hosted-api';
    entries.push({
      id: `${provider}/${p.model}`,
      provider,
      modelId: p.model,
      hosting,
      modalities: ['text'],
      capabilities: ['chat'],
      contextWindow: null,
      pricing: admitProvider(provider,p).allowed ? { inputPerM: null, outputPerM: null, freeTier: 'yes' } : pricingFromTier(p.tier),
      availability: p.configured ? 'configured' : 'known',
      verification: { status: 'unverified', lastRunAt: null, scores: {} },
      // Gemini: retained in registry, never auto-routed (project decision).
      // Local: recorded for completeness, excluded by API-only policy.
      autoRoute: ['groq','openrouter'].includes(provider) && hosting === 'hosted-api',
      source: 'provider-registry',
    });
  }
  return entries;
}

// Production eligibility: hosted API, auto-routable, pricing allowed, and
// benchmark-qualified. Discovered/unverified entries never pass.
export function eligibleForRouting(entry, { allowPaid = false, modalities = null } = {}) {
  if (!entry || entry.hosting !== 'hosted-api') return false;
  if (entry.autoRoute === false) return false;
  if (entry.availability !== 'configured') return false;
  if (entry.pricing?.freeTier !== 'yes' && !(allowPaid && entry.pricing?.freeTier === 'no')) return false;
  if (entry.verification?.status !== 'qualified') return false;
  if (modalities?.length && !modalities.every((m) => entry.modalities?.includes(m))) return false;
  return true;
}

export function qualifiedModels(entries, opts = {}) {
  return entries.filter((e) => eligibleForRouting(e, opts));
}

// Merge seed + discovered by id (seed wins: configured providers carry
// authoritative availability/pricing for their ids).
export function mergeRegistry(seed, discovered = []) {
  const byId = new Map();
  for (const e of discovered) if (e?.id && !byId.has(e.id)) byId.set(e.id, e);
  for (const e of seed) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function discoveredEntry(partial) {
  return {
    hosting: 'hosted-api',
    modalities: ['text'],
    capabilities: ['chat'],
    contextWindow: null,
    pricing: { inputPerM: null, outputPerM: null, freeTier: 'unknown' },
    availability: 'discovered',
    verification: { status: 'discovered', lastRunAt: null, scores: {} },
    autoRoute: true,
    source: 'discovery',
    ...partial,
  };
}

// OpenRouter public catalog: GET https://openrouter.ai/api/v1/models
// (no key required). Prices are USD per token as strings.
export function normalizeOpenRouterModels(json) {
  const out = [];
  for (const m of json?.data ?? []) {
    if (!m?.id) continue;
    const modality = String(m.architecture?.modality ?? '');
    // Modality is "input->output" (e.g. text->text, text+image->text,
    // text->image). This phase catalogs text-output models only.
    const [inputMod = '', outputMod = inputMod] = modality.split('->');
    if (modality && !outputMod.includes('text')) continue;
    const modalities = ['text', ...(inputMod.includes('image') ? ['vision'] : [])];
    const parsePrice = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : NaN;
    const prompt = parsePrice(m.pricing?.prompt);
    const completion = parsePrice(m.pricing?.completion);
    const free = Number.isFinite(prompt) && Number.isFinite(completion) && prompt === 0 && completion === 0;
    out.push(discoveredEntry({
      id: `openrouter/${m.id}`,
      provider: 'openrouter',
      modelId: m.id,
      modalities,
      contextWindow: Number.isFinite(Number(m.context_length)) ? Number(m.context_length) : null,
      pricing: free
        ? { inputPerM: 0, outputPerM: 0, freeTier: 'yes' }
        : {
            inputPerM: Number.isFinite(prompt) ? Number((prompt * 1_000_000).toFixed(4)) : null,
            outputPerM: Number.isFinite(completion) ? Number((completion * 1_000_000).toFixed(4)) : null,
            freeTier: Number.isFinite(prompt) && Number.isFinite(completion) ? 'no' : 'unknown',
          },
      source: 'discovery:openrouter',
    }));
  }
  return out;
}

const HF_PIPELINE_MODALITIES = {
  'text-generation': ['text'],
  'conversational': ['text'],
  'text2text-generation': ['text'],
  'image-classification': ['vision'],
  'object-detection': ['vision'],
  'automatic-speech-recognition': ['audio'],
};

// Hugging Face public models API rows (weights catalog). Entry means the
// weights exist publicly — NOT that a free hosted API serves them, hence
// freeTier 'unknown' and verification 'discovered' (never auto-eligible).
export function normalizeHfModels(json, { pipelineTag = 'text-generation' } = {}) {
  const modalities = HF_PIPELINE_MODALITIES[pipelineTag] ?? [];
  const out = [];
  for (const m of Array.isArray(json) ? json : []) {
    if (!m?.id) continue;
    out.push(discoveredEntry({
      id: `huggingface/${m.id}`,
      provider: 'huggingface',
      modelId: m.id,
      modalities,
      capabilities: [pipelineTag],
      source: 'discovery:huggingface',
    }));
  }
  return out;
}

async function fetchJson(fetchFn, url, signal) {
  const res = await fetchFn(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`catalog ${res.status} for ${url}`);
  return res.json();
}

export async function discoverOpenRouterModels({ fetchFn = globalThis.fetch, signal } = {}) {
  return normalizeOpenRouterModels(await fetchJson(fetchFn, 'https://openrouter.ai/api/v1/models', signal));
}

export async function discoverHfModels({ fetchFn = globalThis.fetch, pipelineTag = 'text-generation', limit = 50, signal } = {}) {
  const url = `https://huggingface.co/api/models?pipeline_tag=${encodeURIComponent(pipelineTag)}&limit=${encodeURIComponent(limit)}`;
  return normalizeHfModels(await fetchJson(fetchFn, url, signal), { pipelineTag });
}

// Run all discovery sources; one failing source never breaks the others
// (offline-first: errors are reported, entries just stay seed-only).
export async function discoverModels({ fetchFn = globalThis.fetch, signal, sources = ['openrouter', 'huggingface'] } = {}) {
  const entries = [];
  const errors = [];
  for (const source of sources) {
    try {
      if (source === 'openrouter') entries.push(...await discoverOpenRouterModels({ fetchFn, signal }));
      else if (source === 'huggingface') entries.push(...await discoverHfModels({ fetchFn, signal }));
      else errors.push({ source, message: `unknown discovery source: ${source}` });
    } catch (e) {
      errors.push({ source, message: e.message });
    }
  }
  return { entries, errors };
}
