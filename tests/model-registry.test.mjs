import test from 'node:test';
import assert from 'node:assert/strict';
import {
  seedRegistryFromProviders, eligibleForRouting, qualifiedModels, mergeRegistry,
  normalizeOpenRouterModels, normalizeHfModels, discoverModels,
} from '../lib/model-registry.mjs';

test('seed registry mirrors providers with API-only policy flags', () => {
  const entries = seedRegistryFromProviders();
  const byProvider = Object.fromEntries(entries.map((e) => [e.provider, e]));
  assert.ok(byProvider.groq, 'groq seeded');
  assert.equal(byProvider.groq.modelId, 'openai/gpt-oss-120b');
  assert.equal(byProvider.groq.hosting, 'hosted-api');
  assert.equal(byProvider.groq.autoRoute, true);
  assert.equal(byProvider.groq.pricing.freeTier, 'unknown', 'key or tier is not billing authorization');
  assert.equal(byProvider.gemini.autoRoute, false, 'gemini retained but never auto-routed');
  assert.equal(byProvider.ollama.hosting, 'local');
  assert.equal(byProvider.ollama.autoRoute, false, 'local inference excluded under API-only policy');
  assert.equal(byProvider.mock, undefined, 'mock is a test double, not a registry model');
  for (const e of entries) assert.equal(e.verification.status, 'unverified');
});

test('eligibility requires hosted + autoRoute + pricing allowed + qualified', () => {
  const base = {
    id: 'x/model', provider: 'x', modelId: 'model', hosting: 'hosted-api',
    modalities: ['text'], pricing: { freeTier: 'yes' }, autoRoute: true, availability: 'configured',
    verification: { status: 'qualified' },
  };
  assert.equal(eligibleForRouting(base), true);
  assert.equal(eligibleForRouting({ ...base, verification: { status: 'unverified' } }), false);
  assert.equal(eligibleForRouting({ ...base, verification: { status: 'discovered' } }), false);
  assert.equal(eligibleForRouting({ ...base, hosting: 'local' }), false);
  assert.equal(eligibleForRouting({ ...base, autoRoute: false }), false);
  const paid = { ...base, pricing: { freeTier: 'no' } };
  assert.equal(eligibleForRouting(paid), false, 'paid never auto-selected by default');
  assert.equal(eligibleForRouting(paid, { allowPaid: true }), true);
  assert.equal(eligibleForRouting(base, { modalities: ['vision'] }), false);
  assert.deepEqual(qualifiedModels([base, paid]), [base]);
});

test('normalizeOpenRouterModels maps pricing and filters non-text', () => {
  const entries = normalizeOpenRouterModels({
    data: [
      { id: 'meta-llama/llama-3.3-70b-instruct:free', context_length: 131072, architecture: { modality: 'text->text' }, pricing: { prompt: '0', completion: '0' } },
      { id: 'openai/gpt-4o', context_length: 128000, architecture: { modality: 'text->text' }, pricing: { prompt: '0.000005', completion: '0.000015' } },
      { id: 'some/image-model', architecture: { modality: 'text->image' }, pricing: { prompt: '0', completion: '0' } },
    ],
  });
  assert.equal(entries.length, 2, 'image-only entry skipped in text phase');
  const free = entries.find((e) => e.modelId.endsWith(':free'));
  assert.equal(free.pricing.freeTier, 'yes');
  assert.equal(free.contextWindow, 131072);
  const paid = entries.find((e) => e.modelId === 'openai/gpt-4o');
  assert.equal(paid.pricing.freeTier, 'no');
  assert.equal(paid.pricing.inputPerM, 5);
  assert.equal(paid.pricing.outputPerM, 15);
  assert.equal(paid.verification.status, 'discovered');
});

test('normalizeHfModels marks weights-only entries discovered/unknown pricing', () => {
  const entries = normalizeHfModels([{ id: 'Qwen/Qwen3-32B' }, { id: 'meta-llama/Llama-3.3-70B' }]);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].provider, 'huggingface');
  assert.equal(entries[0].pricing.freeTier, 'unknown', 'open weights do not imply a free hosted API');
  assert.equal(entries[0].verification.status, 'discovered');
  assert.equal(eligibleForRouting(entries[0]), false);
});

test('discoverModels isolates per-source failures', async () => {
  const fetchFn = async (url) => {
    if (String(url).includes('openrouter.ai')) {
      return new Response(JSON.stringify({ data: [{ id: 'x/free-model:free', architecture: { modality: 'text->text' }, pricing: { prompt: '0', completion: '0' } }] }), { status: 200 });
    }
    throw new Error('network down');
  };
  const { entries, errors } = await discoverModels({ fetchFn });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].provider, 'openrouter');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].source, 'huggingface');
});

test('mergeRegistry lets seed entries win id conflicts', () => {
  const seed = [{ id: 'groq/openai/gpt-oss-120b', provider: 'groq', availability: 'configured' }];
  const discovered = [
    { id: 'groq/openai/gpt-oss-120b', provider: 'groq', availability: 'discovered' },
    { id: 'openrouter/new-model:free', provider: 'openrouter', availability: 'discovered' },
  ];
  const merged = mergeRegistry(seed, discovered);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((e) => e.id.startsWith('groq/')).availability, 'configured');
});

test('missing/null catalog pricing never masquerades as zero-cost',()=>{
  const models=normalizeOpenRouterModels({data:[{id:'x/a',pricing:{prompt:null,completion:''}},{id:'x/b',pricing:{prompt:'-1',completion:'0'}}]});
  assert.equal(models.length,2);
  for(const entry of models) assert.equal(entry.pricing.freeTier,'unknown');
});
