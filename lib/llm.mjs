import { isRetryable } from './retry.mjs';
import { loadEnvSync } from './env.mjs';
import { admitProvider, canonicalFreeEndpoint, classifyRoutingTask, HOSTED_FREE_ORDER, offline } from './routing/admission.mjs';
import { operatingState, estimateReservation } from './routing/operating-state.mjs';
loadEnvSync();

const PROVIDERS = {
  openai: {
    kind: 'openai',
    base: () => process.env.OPENAI_BASE ?? 'https://api.openai.com/v1',
    key: () => process.env.OPENAI_API_KEY,
    model: () => process.env.OPENAI_MODEL ?? 'gpt-4o-mini',
  },
  ollama: {
    kind: 'ollama',
    base: () => process.env.OLLAMA_BASE ?? 'http://127.0.0.1:11434',
    key: () => null,
    model: () => process.env.OLLAMA_MODEL ?? 'llama3.2',
  },
  anthropic: {
    kind: 'anthropic',
    base: () => process.env.ANTHROPIC_BASE ?? 'https://api.anthropic.com/v1',
    key: () => process.env.ANTHROPIC_API_KEY,
    model: () => process.env.ANTHROPIC_MODEL ?? 'claude-3-5-haiku-latest',
  },
  gemini: {
    kind: 'gemini',
    base: () => process.env.GEMINI_BASE ?? 'https://generativelanguage.googleapis.com/v1beta',
    key: () => process.env.GEMINI_API_KEY,
    model: () => process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
    capabilities: { structured: true, tools: true, reasoning: true, vision: true },
  },
  deepseek: {
    kind: 'openai',
    base: () => process.env.DEEPSEEK_BASE ?? 'https://api.deepseek.com',
    key: () => process.env.DEEPSEEK_API_KEY,
    model: () => process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
    capabilities: { structured: true, tools: true, reasoning: true },
  },
  // GROQ_BASE_URL is an alias for GROQ_BASE (the evaluation provider uses
  // that name); an empty GROQ_BASE falls through to the alias.
  groq: {
    kind: 'openai',
    base: () => (process.env.GROQ_BASE || process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
    key: () => process.env.GROQ_API_KEY,
    model: () => process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    capabilities: { structured: true, tools: true, reasoning: false },
  },
  // OpenRouter: OpenAI-compatible gateway to hundreds of free open-weight
  // models (and paid ones). Free-tier ids end in `:free`.
  openrouter: {
    kind: 'openai',
    base: () => process.env.OPENROUTER_BASE ?? 'https://openrouter.ai/api/v1',
    key: () => process.env.OPENROUTER_API_KEY,
    model: () => process.env.OPENROUTER_MODEL ?? 'meta-llama/llama-3.3-70b-instruct:free',
    capabilities: { structured: true, tools: true, reasoning: true },
  },
  mock: { kind: 'mock' },
  // Hugging Face Inference Providers router (OpenAI-compatible). The old
  // kind:'hf' had no chatStream branch and always threw "unhandled kind";
  // the legacy api-inference.huggingface.io endpoint is deprecated.
  // Token needs the "Make calls to Inference Providers" permission.
  hf: {
    kind: 'openai',
    base: () => process.env.HF_BASE ?? 'https://router.huggingface.co/v1',
    key: () => process.env.HF_API_TOKEN,
    model: () => process.env.HF_MODEL || 'meta-llama/Meta-Llama-3-8B',
    capabilities: { structured: true, tools: false, reasoning: false },
  },
};

// Per-provider circuit breaker (ported in spirit from llm-fallback-router).
// closed → normal; open → instant skip; half_open → one probe at a time.
export class CircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold ?? 0.5;
    this.windowMs = options.windowMs ?? 30_000;
    this.cooldownMs = options.cooldownMs ?? 15_000;
    this.halfOpenSuccesses = options.halfOpenSuccesses ?? 2;
    this.minimumRequests = options.minimumRequests ?? 5;
    this.maxSamples = options.maxSamples ?? 256;
    this.now = options.now ?? Date.now;
    this.outcomes = [];
    this._state = 'closed';
    this.openedAt = 0;
    this.halfOpenOk = 0;
    this.halfOpenInFlight = 0;
  }

  current() {
    if (this._state === 'open' && this.now() - this.openedAt >= this.cooldownMs) {
      this._state = 'half_open';
      this.halfOpenOk = 0;
      this.halfOpenInFlight = 0;
    }
    return this._state;
  }

  canRequest() {
    const s = this.current();
    if (s === 'open') return false;
    if (s === 'half_open') {
      if (this.halfOpenInFlight > 0) return false;
      this.halfOpenInFlight += 1;
      return true;
    }
    return true;
  }

  onSuccess() {
    this._record(true);
    if (this._state === 'half_open') {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
      this.halfOpenOk += 1;
      if (this.halfOpenOk >= this.halfOpenSuccesses) this._close();
    }
  }

  onFailure() {
    this._record(false);
    if (this._state === 'half_open') { this._trip(); return; }
    if (this._state === 'closed' && this.failureRate() >= this.failureThreshold) this._trip();
  }

  // Rate limits (429 / OTPM quota) are recoverable, not outages: record
  // the outcome for observability but never trip on them.
  recordRateLimit() { this._record(false); }

  failureRate() {
    this._prune();
    if (this.outcomes.length < this.minimumRequests) return 0;
    return this.outcomes.reduce((n, o) => n + (o.ok ? 0 : 1), 0) / this.outcomes.length;
  }

  _record(ok) { this.outcomes.push({ t: this.now(), ok }); this._prune(); }

  _prune() {
    const cutoff = this.now() - this.windowMs;
    let i = 0;
    while (i < this.outcomes.length && this.outcomes[i].t < cutoff) i += 1;
    const overflow = this.outcomes.length - i - this.maxSamples;
    if (overflow > 0) i += overflow;
    if (i > 0) this.outcomes.splice(0, i);
  }

  _trip() { this._state = 'open'; this.openedAt = this.now(); this.halfOpenInFlight = 0; }
  _close() { this._state = 'closed'; this.outcomes = []; this.halfOpenOk = 0; this.halfOpenInFlight = 0; }
  // Release a half-open probe slot when a request is cancelled before it can
  // succeed or fail (AbortError / consumer stopped early).
  onAbort() {
    if (this._state === 'half_open') this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
  }
  snapshot() { return { state: this.current(), failureRate: Number(this.failureRate().toFixed(3)), samples: this.outcomes.length }; }
}

const BREAKERS = new Map();
export function breakerFor(id) {
  if (!BREAKERS.has(id)) BREAKERS.set(id, new CircuitBreaker());
  return BREAKERS.get(id);
}
export function resetBreakers() { BREAKERS.clear(); }
export function providerHealth() {
  return Object.fromEntries([...BREAKERS.entries()].map(([id, b]) => [id, b.snapshot()]));
}

export function listProviders() {
  const tierByProvider = {
    mock: 'local', ollama: 'local', groq: 'free-api', gemini: 'unknown',
    openrouter: 'free-api',
    openai: 'paid', anthropic: 'paid', deepseek: 'paid', hf: 'paid',
  };
  return Object.fromEntries(Object.entries(PROVIDERS).map(([id,p]) => {
    const info = {
      id,
      tier: id === 'openrouter' && !p.model().endsWith(':free') ? 'paid' : tierByProvider[id] ?? 'paid',
      canonicalFreeEndpoint: canonicalFreeEndpoint(id, p.base?.()),
      // Configuration does not imply authorization or a healthy provider.
      configured: p.kind === 'mock' ? true : (id === 'ollama' ? Boolean(process.env.OLLAMA_BASE) : Boolean(p.key?.())),
      model: p.model?.() ?? null,
      hasKey: p.kind === 'mock' ? false : Boolean(p.key?.()),
      capabilities: p.capabilities ?? {},
    };
    const admission = admitProvider(id,info);
    return [id,{ ...info, free: admission.allowed, admissionReason: admission.reason }];
  }));
}

// A single admission source for preview, default routing, and actual requests.
export function managedCandidates(category = 'generalist', { tokens = 0 } = {}) {
  const providers = listProviders();
  const candidates = HOSTED_FREE_ORDER.filter(id => admitProvider(id, providers[id]).allowed &&
    breakerFor(id).snapshot().state !== 'open' && operatingState.inspect(id, tokens).allowed);
  return operatingState.order(candidates, providers, category);
}
export function defaultProvider(category = 'generalist') {
  if (offline()) return 'mock';
  const explicit = process.env.VILLAGE_PROVIDER;
  if (explicit === 'mock') return 'mock';
  const candidates = managedCandidates(category);
  // A server-side preference is not a spending authorization.
  if (candidates.includes(explicit)) return explicit;
  if (candidates.length) return candidates[0];
  // If previously approved providers are temporarily exhausted, return a
  // real primary so the managed call fails honestly rather than simulating.
  const approved = HOSTED_FREE_ORDER.filter(id=>admitProvider(id,listProviders()[id]).allowed);
  return approved.includes(explicit) ? explicit : approved[0] ?? 'mock';
}

// An explicit mock run never leaves the offline test double. A real request
// never silently changes to mock. Preserve an explicitly requested primary in
// the chain for diagnostic rejection rather than pretending it was authorized.
export function providerChain(primary, { includeMock = false, category = 'generalist' } = {}) {
  if (primary === 'mock') return ['mock'];
  if (offline()) return primary ? [primary] : (includeMock ? ['mock'] : []);
  const candidates = managedCandidates(category);
  if (!primary) return candidates.length ? candidates : (includeMock ? ['mock'] : []);
  return [...new Set([primary, ...candidates])];
}

function mockResponse({ system, messages }) {
  const last = String(messages[messages.length - 1]?.content ?? '');
  if (/return only json/i.test(system) || /only.*json/i.test(system)) {
    if (/scout/i.test(system)) return '{"intent":"general","domain":"general","ambiguities":[],"suggestedTools":[]}';
    if (/planner/i.test(system)) {
      const m = last.match(/[-\d\s().+*/]{3,}/g)?.find((c) => /\d/.test(c) && /[+\-*/]/.test(c));
      if (m) return JSON.stringify({ steps: [{ tool: 'calculator', args: { expression: m.trim() } }] });
      return '{"steps":[]}';
    }
    if (/falsification/i.test(system)) return '{"fatal":false,"finding":"none found","evidence":"","confidence":0.75}';
    if (/caller verification/i.test(system)) return '{"satisfies":true,"gaps":[],"confidence":0.75}';
    if (/steelman/i.test(system)) return '{"counterCase":"no strong counter","counterSucceeds":false,"confidence":0.75}';
    return '{"steps":[]}';
  }
  if (/archivist/i.test(system) && /synthesize/i.test(last)) {
    return '{"beliefs":[]}';
  }
  return `[mock] reviewed: "${last.slice(0, 160)}"`;
}

async function* streamText(text) {
  const chunks = text.match(/.{1,8}/g) ?? [];
  for (const c of chunks) yield { delta: c, done: false };
  yield { delta: '', done: true, cachedTokens: 0 };
}

async function* sseOpenAI(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let cachedTokens = 0;
  let finishReason;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) !== -1) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of raw.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          const payload = line.slice(6).trim();
          if (payload === '[DONE]') { yield { delta: '', done: true, cachedTokens, ...(finishReason === undefined ? {} : { finishReason }) }; return; }
          try {
            const json = JSON.parse(payload);
            const reason = json.choices?.[0]?.finish_reason;
            if (typeof reason === 'string') finishReason = ['stop', 'length', 'content_filter', 'tool_calls', 'function_call'].includes(reason) ? reason : 'unknown';
            const reasoning = json.choices?.[0]?.delta?.reasoning_content;
            if (reasoning) yield { delta: '', reasoning, done: false };
            const delta = json.choices?.[0]?.delta?.content;
            if (delta) yield { delta, done: false };
            if (json.usage?.cached_tokens) cachedTokens = json.usage.cached_tokens;
          } catch {}
        }
      }
    }
  } finally {
    try { await reader.cancel(); } catch { /* closed or aborted */ }
    reader.releaseLock();
  }
}

async function* sseGemini(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let cachedTokens = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of raw.split('\n')) {
        if (!line.startsWith('data: ')) continue;
        const payload = line.slice(6).trim();
        if (!payload) continue;
        try {
          const json = JSON.parse(payload);
          const parts = json.candidates?.[0]?.content?.parts ?? [];
          for (const part of parts) {
            if (part.thought && part.text) yield { delta: '', reasoning: part.text, done: false };
            else if (part.text) yield { delta: part.text, done: false };
          }
          if (json.candidates?.[0]?.finishReason) {
            const usage = json.usageMetadata ?? {};
            cachedTokens = usage.cachedContentTokenCount ?? 0;
            yield { delta: '', done: true, cachedTokens }; 
            return; 
          }
        } catch {}
      }
    }
  }
}

async function* sseOllama(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const json = JSON.parse(line);
        if (json.message?.content) yield { delta: json.message.content, done: false };
        if (json.done) { yield { delta: '', done: true, cachedTokens: 0 }; return; }
      } catch {}
    }
  }
}

async function* sseAnthropic(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = '';
      const data = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data.push(line.slice(6));
      }
      if (!data.length) continue;
      try {
        const json = JSON.parse(data.join('\n'));
        if (event === 'content_block_delta' && json.delta?.text) yield { delta: json.delta.text, done: false };
        if (event === 'message_stop') { 
          const cachedTokens = json.usage?.cache_read_input_tokens ?? 0;
          yield { delta: '', done: true, cachedTokens }; 
          return; 
        }
      } catch {}
    }
  }
}

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
// Do not mark the circuit healthy for a managed truncated/empty SSE stream.
async function* checkedStream(stream, managed) {
  let terminal = false, content = false;
  for await (const chunk of stream) {
    if (chunk.done) terminal = true;
    if (chunk.delta?.trim()) content = true;
    yield chunk;
  }
  if (managed && (!terminal || !content)) throw Error('incomplete_or_empty_provider_stream');
}


// Explicit transport adapter for controlled provider tests/manual evaluations.
// Application code must use the governed exports below.
export async function* chatStreamTransport({ provider, system, messages, maxTokens = 512, signal, temperature, reasoningEffort, jsonSchema, jsonMode = false, cacheControl = false, managed = false }) {
  const id = provider ?? defaultProvider();
  const p = PROVIDERS[id];
  if (!p) throw new Error(`unknown provider: ${id}`);

  if (p.kind === 'mock') {
    yield* streamText(mockResponse({ system, messages }));
    return;
  }

  // Fail fast on a missing key instead of sending a keyless request and
  // surfacing Google's opaque 403 PERMISSION_DENIED ("Permission denied on
  // the service") — an empty GEMINI_API_KEY= in .env looks exactly like a
  // code bug otherwise. (openai-kind providers already fail fast below.)
  if ((id === 'gemini' || id === 'anthropic') && !p.key()) {
    const err = new Error(`${id}: ${id.toUpperCase()}_API_KEY is not set in .env (empty or missing)`);
    err.code = 'NO_API_KEY';
    throw err;
  }

  const breaker = breakerFor(id);
  if (!breaker.canRequest()) {
    const err = new Error(`provider ${id} is unavailable (circuit open)`);
    err.code = 'PROVIDER_UNAVAILABLE';
    throw err;
  }

  try {
    const lead = system ? [{ role: 'system', content: system }] : [];
    if (p.kind === 'openai') {
      // Fail fast instead of sending `Bearer undefined` and surfacing a raw 401.
      if (!p.key()) {
        const envName = id === 'hf' ? 'HF_API_TOKEN' : `${id.toUpperCase()}_API_KEY`;
        throw new Error(`${id}: ${envName} is not configured`);
      }
      const body = {
        model: p.model(), stream: true, max_tokens: maxTokens,
        messages: [...lead, ...messages],
      };
      if (temperature != null) body.temperature = temperature;
      if (reasoningEffort) body.reasoning_effort = reasoningEffort;
      if (jsonSchema) body.response_format = { type: 'json_schema', json_schema: { name: 'response', schema: jsonSchema, strict: true } };
      else if (jsonMode) body.response_format = { type: 'json_object' };
      if (managed && id === 'openrouter') body.provider = { allow_fallbacks: false, max_price: { prompt: 0, completion: 0 } };
      const res = await fetch(`${p.base()}/chat/completions`, {
        method: 'POST', signal, ...(managed ? { redirect: 'error' } : {}),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key()}`, ...(id === 'openrouter' ? { 'X-Title': 'Agent Metropolis' } : {}) },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw httpError(res.status, `${id} ${res.status}: ${await res.text()}`);
      yield* checkedStream(sseOpenAI(res), managed);
      breaker.onSuccess();
      return;
    }

    if (p.kind === 'gemini') {
const generationConfig = { maxOutputTokens: maxTokens };
      if (temperature != null) generationConfig.temperature = temperature;
      if (jsonSchema) {
        generationConfig.responseMimeType = 'application/json';
        generationConfig.responseSchema = jsonSchema;
      } else if (jsonMode) {
        generationConfig.responseMimeType = 'application/json';
      }
      const body = {
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content ?? '') }] })),
        generationConfig,
      };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      const res = await fetch(`${p.base()}/models/${encodeURIComponent(p.model())}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': p.key() },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw httpError(res.status, `gemini ${res.status}: ${await res.text()}`);
      yield* checkedStream(sseGemini(res), managed);
      breaker.onSuccess();
      return;
    }

    if (p.kind === 'ollama') {
      const res = await fetch(`${p.base()}/api/chat`, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: p.model(), stream: true, options: { num_predict: maxTokens },
          messages: [...lead, ...messages],
        }),
      });
      if (!res.ok) throw httpError(res.status, `ollama ${res.status}: ${await res.text()}`);
      yield* checkedStream(sseOllama(res), managed);
      breaker.onSuccess();
      return;
    }

    if (p.kind === 'anthropic') {
      const headers = {
        'Content-Type': 'application/json',
        'x-api-key': p.key(),
        'anthropic-version': '2023-06-01',
      };
      if (cacheControl) headers['anthropic-beta'] = 'prompt-caching-2024-07-31';
      const systemContent = cacheControl && system
        ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
        : system;
      const res = await fetch(`${p.base()}/messages`, {
        method: 'POST', signal,
        headers,
        body: JSON.stringify({
          model: p.model(), stream: true, max_tokens: maxTokens, system: systemContent,
          messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        }),
      });
      if (!res.ok) throw httpError(res.status, `anthropic ${res.status}: ${await res.text()}`);
      yield* checkedStream(sseAnthropic(res), managed);
      breaker.onSuccess();
      return;
    }

    throw new Error(`unhandled kind: ${p.kind}`);
  } catch (e) {
    // Rate limits (429 / OTPM quota) are recoverable, not outages: don't trip
    // the circuit breaker on them so backoff can retry instead of cascading
    // into a mock fallback.
    const rateLimited = /429|rate limit|quota|too many requests|per minute|too large|otpm/i.test(e?.message ?? '');
    if (e?.name !== 'AbortError') {
      // Rate limits are recoverable: record the outcome for observability,
      // but never trip the breaker on them so backoff can retry instead of
      // cascading into a mock fallback.
      if (rateLimited) breaker.recordRateLimit();
      else breaker.onFailure();
    }
    throw e;
  } finally {
    breaker.onAbort();
  }
}

// Try a priority chain of providers. Each provider is retried on transient
// failures (429/timeout/5xx) before moving to the next; a provider that fails
// before emitting any text is retried/skipped, while a provider that already
// streamed partial output is rethrown (you cannot un-stream a half answer).
export async function* chatStreamWithExplicitProviders({ providers, retries = 5, ...options }) {
  const chain = Array.isArray(providers)
    ? providers.filter(Boolean)
    : [providers ?? options.provider ?? defaultProvider()];
  if (!chain.length) chain.push(defaultProvider());
  // Honour a pre-aborted signal before doing any work.
  if (options.signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
  const errors = [];
  for (const id of chain) {
    let providerExhausted = false;
    for (let attempt = 0; attempt <= retries; attempt++) {
      let hasContent = false;
      try {
        for await (const chunk of chatStreamTransport({ ...options, provider: id })) {
          if (chunk.delta && chunk.delta.trim()) hasContent = true;
          yield chunk;
        }
      } catch (e) {
        errors.push(`${id}${attempt ? ` (retry ${attempt})` : ''}: ${e.message}`);
        if (e?.name === 'AbortError') throw e; // caller cancelled
        if (hasContent) throw e; // partial real output — cannot retry
        // RPD (per-day) limits are not retryable by waiting — fall through to
        // the next provider immediately instead of burning the retry budget.
        const isRpd = /per day|requests per day|RPD/i.test(e?.message ?? '');
        if (!isRetryable(e) || isRpd || attempt >= retries) { providerExhausted = true; break; }
        // Honour a rate-limit "retry after" hint, else exponential/quota backoff, so a
        // transient 429 (e.g. Groq OTPM) recovers instead of failing fast and
        // tripping the circuit breaker into a silent mock fallback.
        const msg = e.message ?? '';
        const hint = /try again in ([\d.]+)s/i.exec(msg);
        const quota = /otpm|per minute|too large|quota|rate limit|too many requests|429/i.test(msg);
        const wait = hint ? Math.min(60000, Math.max(0, parseFloat(hint[1]) * 1000))
          : quota ? Math.min(30000, 5000 * (attempt + 1))
          : Math.min(8000, 1000 * 2 ** attempt);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      if (hasContent) return; // success — streamed non-whitespace content
      // HTTP 200 but no usable content (empty or whitespace-only, transient
      // under load): retry the same provider instead of treating it as success
      // or falling through to mock (which yields junk plans).
      errors.push(`${id}${attempt ? ` (retry ${attempt})` : ''}: empty response`);
      if (attempt >= retries) { providerExhausted = true; break; }
      await new Promise((r) => setTimeout(r, Math.min(8000, 1000 * 2 ** attempt)));
    }
    if (providerExhausted) continue; // try next provider in the chain
  }
  const err = new Error(`all providers failed: ${errors.join(' | ')}`);
  err.code = 'ALL_PROVIDERS_FAILED';
  throw err;
}

// Governed application path. No unapproved provider, local inference or paid
// fallback. Re-check the current model/endpoint and reserve quota before each
// attempted call. No automatic retries after 429 or visible partial output.
export async function* chatStreamWithFallback({ providers, category, onRoute, ...options } = {}) {
  const task = ['coding','research','reasoning','planning','writing','data','generalist','security'].includes(category) ? category : classifyRoutingTask(options.messages?.at(-1)?.content);
  const notify = (id, model, stage, reason) => onRoute?.({ provider: typeof id === 'string' && Object.hasOwn(PROVIDERS,id) ? id : 'unknown', model: typeof model === 'string' && /^[a-zA-Z0-9._:/-]{1,160}$/.test(model) ? model : null, category: task, stage, reason, simulated: id === 'mock', modelIdentity: id === 'mock' ? 'test_double' : 'requested_not_attested' });
  const requested = Array.isArray(providers) ? providers.filter(Boolean) : providers ? [providers] : options.provider ? [options.provider] : [];
  const initial = requested.length ? [...new Set(requested)] : providerChain(defaultProvider(task), { category: task, includeMock: true });
  const explicitlyMock = initial[0] === 'mock';
  const chain = explicitlyMock ? ['mock'] : initial.filter(id => id !== 'mock');
  // Explicit mock-only requests are allowed offline. Explicit live requests
  // in offline mode must not contact a provider or become mock successes.
  if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError');
  const errors = [];
  if (!chain.length) errors.push('no approved provider');
  for (const id of chain) {
    if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const info = listProviders()[id];
    const admission = admitProvider(id, info);
    if (!admission.allowed) { notify(id,info?.model,'skipped',admission.reason); errors.push(admission.reason); continue; }
    if (id !== 'mock' && breakerFor(id).snapshot().state === 'open') { notify(id,info.model,'skipped','circuit_open'); errors.push('circuit_open'); continue; }
    const tokens = id === 'mock' ? 0 : estimateReservation(options);
    const reserved = operatingState.reserve(id, tokens);
    if (!reserved.allowed) { notify(id,info?.model,'skipped',reserved.reason); errors.push(reserved.reason); continue; }
    notify(id,id === 'mock' ? 'mock' : info.model,'attempt','admitted');
    const started = Date.now(), model = id === 'mock' ? 'mock' : info.model;
    let visible = false, content = false, terminal = null, recorded = false;
    const record = outcome => {
      if (!recorded) operatingState.observe(id, model, task, outcome, Date.now() - started);
      recorded = true;
      notify(id,model,'outcome',outcome);
    };
    try {
      for await (const chunk of chatStreamTransport({ ...options, provider: id, managed: true })) {
        if (chunk.done) { terminal = chunk; continue; }
        if (chunk.delta?.trim()) content = true;
        if (chunk.delta || chunk.reasoning) visible = true;
        yield { ...chunk, provider: id, model, simulated: id === 'mock', modelIdentity: id === 'mock' ? 'test_double' : 'requested_not_attested' };
      }
      if (!terminal || !content) throw Error('incomplete_or_empty_provider_stream');
      record('success');
      yield { ...terminal, provider: id, model, simulated: id === 'mock', modelIdentity: id === 'mock' ? 'test_double' : 'requested_not_attested' };
      return;
    } catch (e) {
      if (e?.name === 'AbortError' || options.signal?.aborted) { record('cancelled'); throw new DOMException('aborted', 'AbortError'); }
      const rateLimited = e?.status === 429 || (e?.status === 400 && /quota|rate limit|per minute|otpm/i.test(e.message));
      if (rateLimited) operatingState.cooldown(id);
      record(rateLimited ? 'rate_limited' : 'failure');
      // Don't leak upstream response bodies, prompts or credentials in traces.
      const reason = rateLimited ? 'provider_rate_limited' : 'provider_stream_failed';
      errors.push(reason);
      if (visible) { const interrupted = Error('provider stream interrupted after output'); interrupted.code = 'PARTIAL_PROVIDER_OUTPUT'; throw interrupted; }
    } finally { if (!recorded) record('cancelled'); }
  }
  const err = Error('all providers failed: ' + errors.join(' | ')); err.code = 'ALL_PROVIDERS_FAILED'; throw err;
}

export async function* chatStream(options = {}) {
  yield* chatStreamWithFallback({ ...options, providers: [options.provider ?? defaultProvider()] });
}

export async function probeProvider(id, timeoutMs = 3000) {
  const p = PROVIDERS[id];
  if (!p) return { id, ok: false, error: 'unknown' };
  if (p.kind === 'mock') return { id, ok: true, kind: 'mock', latencyMs: 0 };
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const headers = {};
    if (p.key?.()) {
      if (p.kind === 'gemini') headers['x-goog-api-key'] = p.key();
      else if (p.kind === 'anthropic') { headers['x-api-key'] = p.key(); headers['anthropic-version'] = '2023-06-01'; }
      else headers.Authorization = `Bearer ${p.key()}`;
    }
    const res = await fetch(p.base(), { signal: ac.signal, headers });
    // We only need the status. Cancel the unread body so a keep-alive
    // connection is not held open (and the socket is not left to GC).
    try { await res.body?.cancel(); } catch { /* body already consumed */ }
    return { id, ok: res.ok || res.status === 401 || res.status === 404, status: res.status, latencyMs: Date.now() - t0, kind: p.kind };
  } catch (e) {
    return { id, ok: false, error: e.message, latencyMs: Date.now() - t0, kind: p.kind };
  } finally {
    clearTimeout(timer);
  }
}

// Readiness probes are cheap but not free, and a load balancer may call
// /api/readyz frequently. Cache results briefly; the explicit health endpoint
// can force a fresh probe.
let probeCache = { at: 0, results: null };
export async function probeAllProviders({ force = false, ttlMs = 15_000 } = {}) {
  if (!force && probeCache.results && Date.now() - probeCache.at < ttlMs) return probeCache.results;
  const ids = Object.keys(PROVIDERS);
  const results = await Promise.all(ids.map((id) => probeProvider(id)));
  const byId = Object.fromEntries(results.map((r) => [r.id, r]));
  probeCache = { at: Date.now(), results: byId };
  return byId;
}

