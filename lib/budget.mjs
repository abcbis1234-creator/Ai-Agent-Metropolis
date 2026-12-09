// Per-model pricing: input/output cost per 1M tokens (2026 rates, USD).
// Mock/local models are free; cloud free tiers are effectively $0 but priced
// for transparency so users see what it *would* cost on paid tiers.
const MODEL_PRICING = {
  mock: { input: 0, output: 0 },
  groq_llama_3_3_70b: { input: 0.59, output: 0.79 },
  groq_llama_3_1_8b: { input: 0.05, output: 0.08 },
  gemini_1_5_flash: { input: 0.075, output: 0.30 },
  gemini_1_5_pro: { input: 1.25, output: 5.00 },
  deepseek_chat: { input: 0.14, output: 0.28 },
  ollama_local: { input: 0, output: 0 },
  openrouter_free: { input: 0, output: 0 },
};

function pricingFor(model) {
  const key = String(model ?? 'mock').toLowerCase().replace(/[^a-z0-9]/g, '_');
  return MODEL_PRICING[key] ?? MODEL_PRICING.mock;
}

const DEFAULT_CAPS = {
  tokens: 20_000,
  cost: 5.0,
  latencyMs: 120_000,
  node_starts: 100,
  toolCalls: 50,
  llm_calls: 100,
};

export class Budget {
  constructor(caps = {}, model = 'mock') {
    this.caps = { ...DEFAULT_CAPS, ...caps };
    this.used = { tokens: 0, cost: 0, node_starts: 0, toolCalls: 0, llm_calls: 0 };
    this.model = model;
    this.startedAt = Date.now();
    this.inputTokens = 0;
    this.outputTokens = 0;
  }

  spend(kind, amount = 1) {
    if (kind === 'cost') this.used.cost += amount;
    else if (kind === 'tokens') {
      // Tokens spent are treated as output tokens; cost is calculated below.
      this.outputTokens += amount;
      this.used.tokens += amount;
      const p = pricingFor(this.model);
      this.used.cost += (amount / 1_000_000) * p.output;
    } else {
      this.used[kind] = (this.used[kind] ?? 0) + amount;
    }
    this.check();
  }

  // Record input tokens separately for accurate cost breakdown.
  spendInputTokens(amount) {
    this.inputTokens += amount;
    this.used.tokens += amount;
    const p = pricingFor(this.model);
    this.used.cost += (amount / 1_000_000) * p.input;
    this.check();
  }

  check() {
    const elapsed = Date.now() - this.startedAt;
    if (elapsed > this.caps.latencyMs) throw new Error(`latency budget exceeded`);
    for (const k of ['tokens', 'cost', 'node_starts', 'toolCalls', 'llm_calls']) {
      if (this.used[k] > this.caps[k]) throw new Error(`${k} budget exceeded (${this.used[k]} > ${this.caps[k]})`);
    }
  }

  snapshot() {
    const p = pricingFor(this.model);
    return {
      caps: { ...this.caps },
      used: { ...this.used },
      elapsedMs: Date.now() - this.startedAt,
      model: this.model,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      costPerM: { input: p.input, output: p.output },
      costUsd: Number(this.used.cost.toFixed(6)),
    };
  }
}