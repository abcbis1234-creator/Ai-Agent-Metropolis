// deepseek-mcp-bridge — free-first multi-provider MCP bridge (Cloudflare Worker).
//
// One stateless MCP endpoint (POST /mcp, JSON-RPC 2.0) with two tools:
//   ask_ai         ask the configured providers; falls back free → paid
//   list_providers which providers have secrets set (names only, never values)
//
// Provider order (first configured wins; failures fall through to the next):
//   cloudflare (Workers AI free tier) → gemini → groq → openrouter (:free)
//   → deepseek (paid) → openai (paid)
// A provider with no secret set is skipped silently in fallback mode, but a
// *forced* provider that is not configured returns an explicit error naming
// the missing secret(s) — no keyless request is ever sent.
//
// Auth: every /mcp POST needs `Authorization: Bearer <BRIDGE_TOKEN>` compared
// in constant time. GET / is a public health probe (provider ids only).
// Secrets (Worker → Settings → Variables and Secrets), exact names:
//   BRIDGE_TOKEN, CF_ACCOUNT_ID, CF_API_TOKEN, GEMINI_API_KEY,
//   GROQ_API_KEY, OPENROUTER_API_KEY, DEEPSEEK_API_KEY, OPENAI_API_KEY
// Cloudflare API token permission: Account → Workers AI → Read (+ Edit).
// See workers/mcp-bridge/README.md.

const MCP_VERSION = '2025-03-26';
const MAX_BODY_BYTES = 20_000;
const MAX_MESSAGE_CHARS = 12_000;
const MAX_TOKENS = 2_000;
const FETCH_TIMEOUT_MS = 30_000;

export const PROVIDERS = [
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI (free)',
    secrets: ['CF_ACCOUNT_ID', 'CF_API_TOKEN'],
    isConfigured: (env) => Boolean(env.CF_ACCOUNT_ID && env.CF_API_TOKEN),
    url: (env) => `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/v1/chat/completions`,
    key: (env) => env.CF_API_TOKEN,
    defaultModel: '@cf/openai/gpt-oss-120b',
  },
  {
    id: 'gemini',
    label: 'Google Gemini (free tier)',
    secrets: ['GEMINI_API_KEY'],
    isConfigured: (env) => Boolean(env.GEMINI_API_KEY),
    url: () => 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    key: (env) => env.GEMINI_API_KEY,
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'groq',
    label: 'Groq (free tier)',
    secrets: ['GROQ_API_KEY'],
    isConfigured: (env) => Boolean(env.GROQ_API_KEY),
    url: () => 'https://api.groq.com/openai/v1/chat/completions',
    key: (env) => env.GROQ_API_KEY,
    defaultModel: 'openai/gpt-oss-120b',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (free models)',
    secrets: ['OPENROUTER_API_KEY'],
    isConfigured: (env) => Boolean(env.OPENROUTER_API_KEY),
    url: () => 'https://openrouter.ai/api/v1/chat/completions',
    key: (env) => env.OPENROUTER_API_KEY,
    defaultModel: 'qwen/qwen3-coder:free',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek (paid)',
    secrets: ['DEEPSEEK_API_KEY'],
    isConfigured: (env) => Boolean(env.DEEPSEEK_API_KEY),
    url: () => 'https://api.deepseek.com/chat/completions',
    key: (env) => env.DEEPSEEK_API_KEY,
    defaultModel: 'deepseek-flash',
  },
  {
    id: 'openai',
    label: 'OpenAI (paid)',
    secrets: ['OPENAI_API_KEY'],
    isConfigured: (env) => Boolean(env.OPENAI_API_KEY),
    url: () => 'https://api.openai.com/v1/chat/completions',
    key: (env) => env.OPENAI_API_KEY,
    defaultModel: 'gpt-4o-mini',
  },
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const enc = new TextEncoder();
  const A = enc.encode(a); const B = enc.encode(b);
  if (A.length !== B.length) return false;
  let diff = 0;
  for (let i = 0; i < A.length; i++) diff |= A[i] ^ B[i];
  return diff === 0;
}

async function readCapped(request, maxBytes) {
  if (!request.body) return { ok: false, reason: 'empty' };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* already gone */ }
      return { ok: false, reason: 'too_large' };
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return { ok: true, bytes: out };
}

async function callProvider(provider, env, { message, model, maxTokens }) {
  const res = await fetch(provider.url(env), {
    method: 'POST',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${provider.key(env)}`,
      'Content-Type': 'application/json',
      ...(provider.id === 'openrouter' ? { 'X-Title': 'deepseek-mcp-bridge' } : {}),
    },
    body: JSON.stringify({
      model: model || provider.defaultModel,
      messages: [{ role: 'user', content: message }],
      stream: false,
      max_tokens: maxTokens || MAX_TOKENS,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('empty response');
  return text;
}

export async function askWithFallback(env, { message, providerId, model } = {}) {
  if (providerId) {
    const provider = PROVIDERS.find((p) => p.id === providerId);
    if (!provider) {
      return { ok: false, text: `unknown provider: ${providerId} (known: ${PROVIDERS.map((p) => p.id).join(', ')})` };
    }
    if (!provider.isConfigured(env)) {
      return {
        ok: false,
        text: `provider ${provider.id} is not configured — missing secret(s): ${provider.secrets.join(', ')}`,
      };
    }
    try {
      const text = await callProvider(provider, env, { message, model, maxTokens: MAX_TOKENS });
      return { ok: true, text, providerId: provider.id, model: model || provider.defaultModel };
    } catch (err) {
      return { ok: false, text: `provider ${provider.id} failed: ${err.message}` };
    }
  }

  const candidates = PROVIDERS.filter((p) => p.isConfigured(env));
  if (candidates.length === 0) {
    return {
      ok: false,
      text: `No providers are configured. Add at least one free secret, e.g. GEMINI_API_KEY or CF_ACCOUNT_ID + CF_API_TOKEN (see workers/mcp-bridge/README.md).`,
    };
  }

  const failures = [];
  for (const p of candidates) {
    try {
      const text = await callProvider(p, env, { message, model, maxTokens: MAX_TOKENS });
      return { ok: true, text, providerId: p.id, model: model || p.defaultModel };
    } catch (err) {
      failures.push(`${p.id}: ${err.message}`);
    }
  }
  return { ok: false, text: `All providers failed:\n${failures.join('\n')}` };
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });

    if (url.pathname === '/' && request.method === 'GET') {
      return json({
        name: 'deepseek-mcp-bridge',
        status: 'online',
        configuredProviders: PROVIDERS.filter((p) => p.isConfigured(env)).map((p) => p.id),
      });
    }

    if (url.pathname !== '/mcp' || request.method !== 'POST') {
      return json({ error: 'not_found' }, 404);
    }

    if (!env.BRIDGE_TOKEN) return json({ error: 'server_misconfigured' }, 500);
    if (!safeEqual(request.headers.get('Authorization') || '', `Bearer ${env.BRIDGE_TOKEN}`)) {
      return json({ error: 'unauthorized' }, 401);
    }

    const read = await readCapped(request, MAX_BODY_BYTES);
    if (!read.ok) return json({ error: read.reason }, read.reason === 'too_large' ? 413 : 400);

    let body;
    try { body = JSON.parse(new TextDecoder().decode(read.bytes)); } catch { return json({ error: 'invalid_json' }, 400); }
    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return json({ error: 'invalid_jsonrpc' }, 400);
    }

    const id = body.id;
    if (id === undefined) return new Response(null, { status: 202 }); // notification

    if (body.method === 'initialize') {
      return json(rpc(id, {
        protocolVersion: MCP_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'deepseek-mcp-bridge', version: '2.0.0' },
      }));
    }
    if (body.method === 'ping') return json(rpc(id, {}));
    if (body.method === 'tools/list') {
      return json(rpc(id, {
        tools: [
          {
            name: 'ask_ai',
            description: 'Ask the configured AI providers. Automatically falls back across free providers, then paid ones. A [provider: ...] prefix names who answered.',
            inputSchema: {
              type: 'object',
              properties: {
                message: { type: 'string', description: 'The question or prompt.' },
                provider: { type: 'string', description: `Optional provider id: ${PROVIDERS.map((p) => p.id).join(' | ')}` },
                model: { type: 'string', description: 'Optional model override.' },
              },
              required: ['message'],
              additionalProperties: false,
            },
          },
          {
            name: 'list_providers',
            description: 'List which providers are configured and which secrets each still needs (names only, never values).',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          },
        ],
      }));
    }
    if (body.method === 'tools/call') {
      const params = body.params || {};
      if (params.name === 'list_providers') {
        return json(rpc(id, {
          content: [{
            type: 'text',
            text: JSON.stringify(PROVIDERS.map((p) => ({
              id: p.id,
              label: p.label,
              configured: p.isConfigured(env),
              defaultModel: p.defaultModel,
              missingSecrets: p.secrets.filter((s) => !env[s]),
            })), null, 2),
          }],
        }));
      }
      if (params.name !== 'ask_ai') return json(rpcError(id, -32602, 'Unknown tool'));

      const args = params.arguments || {};
      const message = args.message;
      if (typeof message !== 'string' || !message.trim() || message.length > MAX_MESSAGE_CHARS) {
        return json(rpcError(id, -32602, `message must be 1..${MAX_MESSAGE_CHARS} chars`));
      }

      const result = await askWithFallback(env, {
        message,
        providerId: typeof args.provider === 'string' ? args.provider : undefined,
        model: typeof args.model === 'string' ? args.model : undefined,
      });
      if (!result.ok) {
        return json(rpc(id, { isError: true, content: [{ type: 'text', text: result.text }] }));
      }
      return json(rpc(id, {
        content: [{ type: 'text', text: `[provider: ${result.providerId} | model: ${result.model}]\n\n${result.text}` }],
      }));
    }

    return json(rpcError(id, -32601, 'Method not found'));
  },
};
