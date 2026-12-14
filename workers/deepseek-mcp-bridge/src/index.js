// DeepSeek MCP Bridge — Cloudflare Worker (stateless, API-only).
//
// Exposes one MCP tool `ask_deepseek` over streamable HTTP JSON-RPC at
// POST /mcp, authenticated by a bearer BRIDGE_TOKEN secret, forwarding to
// the DeepSeek API using the DEEPSEEK_API_KEY secret. No local installs;
// the key never leaves Cloudflare secrets and is never logged.
//
// Secrets (Cloudflare dashboard → Settings → Variables and Secrets):
//   DEEPSEEK_API_KEY  (required) DeepSeek platform API key
//   BRIDGE_TOKEN      (required) long random bearer token for /mcp callers
// Vars (optional):
//   DEEPSEEK_MODEL    default "deepseek-chat"

const PROTOCOL_VERSION = '2025-03-26';
const MAX_BODY_BYTES = 20_000;
const MAX_MESSAGE_CHARS = 12_000;
const UPSTREAM_TIMEOUT_MS = 30_000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function rpc(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

async function tokenMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !given || !expected) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  if (a.length !== b.length) return false;
  try {
    if (crypto.subtle?.timingSafeEqual) return await crypto.subtle.timingSafeEqual(a, b);
  } catch { /* fall through to manual compare */ }
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function handleToolCall(id, params, env) {
  if (params?.name !== 'ask_deepseek') {
    return json(rpcError(id, -32602, 'Unknown tool'));
  }
  const message = params.arguments?.message;
  if (typeof message !== 'string' || !message.trim() || message.length > MAX_MESSAGE_CHARS) {
    return json(rpcError(id, -32602, `Provide a message between 1 and ${MAX_MESSAGE_CHARS} characters.`));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(env.DEEPSEEK_BASE || 'https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: env.DEEPSEEK_MODEL || 'deepseek-chat',
        messages: [{ role: 'user', content: message }],
        stream: false,
      }),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return json(rpc(id, {
        isError: true,
        content: [{
          type: 'text',
          text: `DeepSeek API returned HTTP ${upstream.status}. Check your API account and configuration.`,
        }],
      }));
    }

    const data = await upstream.json().catch(() => null);
    const answer = data?.choices?.[0]?.message?.content;
    return json(rpc(id, {
      content: [{
        type: 'text',
        text: typeof answer === 'string' && answer ? answer : 'DeepSeek returned an empty response.',
      }],
    }));
  } catch {
    return json(rpc(id, {
      isError: true,
      content: [{ type: 'text', text: 'Unable to contact DeepSeek. Please try again.' }],
    }));
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/' && request.method === 'GET') {
      return json({ name: 'DeepSeek MCP Bridge', status: 'online', endpoint: '/mcp' });
    }

    if (url.pathname !== '/mcp' || request.method !== 'POST') {
      return json({ error: 'Not found' }, 404);
    }

    const auth = request.headers.get('Authorization') || '';
    const expected = env.BRIDGE_TOKEN ? `Bearer ${env.BRIDGE_TOKEN}` : '';
    if (!expected || !(await tokenMatches(auth, expected))) {
      return json({ error: 'Unauthorized' }, 401);
    }
    if (!env.DEEPSEEK_API_KEY) {
      return json({ error: 'DeepSeek API secret is missing' }, 500);
    }

    const declared = Number(request.headers.get('Content-Length') || 0);
    if (declared > MAX_BODY_BYTES) {
      return json({ error: 'Request too large' }, 413);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Invalid JSON' }, 400);
    }
    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return json({ error: 'Invalid JSON-RPC request' }, 400);
    }

    const { id, method } = body;

    // Notifications carry no id and never get a JSON-RPC response.
    if (id === undefined) return new Response(null, { status: 202 });

    switch (method) {
      case 'initialize':
        return json(rpc(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'deepseek-mcp-bridge', version: '1.0.0' },
        }));
      case 'ping':
        return json(rpc(id, {}));
      case 'tools/list':
        return json(rpc(id, {
          tools: [{
            name: 'ask_deepseek',
            description: 'Send a question to the DeepSeek AI model and return its answer.',
            inputSchema: {
              type: 'object',
              properties: {
                message: {
                  type: 'string',
                  description: 'The question or prompt for DeepSeek.',
                },
              },
              required: ['message'],
              additionalProperties: false,
            },
          }],
        }));
      case 'tools/call':
        return handleToolCall(id, body.params, env);
      default:
        return json(rpcError(id, -32601, 'Method not found'));
    }
  },
};
