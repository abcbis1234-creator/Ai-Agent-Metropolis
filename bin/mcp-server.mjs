#!/usr/bin/env node
// Minimal MCP server over stdio (JSON-RPC 2.0, newline-delimited).
// Exposes the village CORE tool registry to MCP hosts (Claude Code, Codex, Cursor…)
// without any npm dependency. Every tool call passes through the same central
// SecurityReviewer gate as the HTTP orchestrator — guarded tools are denied /
// require-approval for MCP callers exactly as in the chat path. Planner-only
// tools are not exposed (role-scoped registry).
//
// Usage: node bin/mcp-server.mjs            (VILLAGE_VIDEO=1 to include video tools)
// Load .env into process.env BEFORE any other import reads it (see lib/env.mjs).
import '../lib/env.mjs';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvSync } from '../lib/env.mjs';
loadEnvSync();

import { Store } from '../lib/store.mjs';
import { Archivist } from '../lib/archivist.mjs';
import { runTool, listToolsForRole } from '../lib/tools.mjs';
import { SecurityReviewer, VERDICTS } from '../lib/security.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const SERVER_INFO = { name: 'agent-village', version: '3.1.0' };

const store = new Store(process.env.VILLAGE_STATE_PATH ? resolve(process.env.VILLAGE_STATE_PATH) : join(HERE, 'data', 'state.sqlite'));
await store.load();
const security = new SecurityReviewer({ store });
const memory = new Archivist(store);
const ctx = { store, user: 'mcp', memory };

// Real per-tool argument schemas (MCP tools/list inputSchema).
const ARG_SPECS = {
  calculator: { required: ['expression'], expression: { type: 'string', description: 'Arithmetic expression to evaluate' } },
  clock: { required: [] },
  remember: { required: ['text'], text: { type: 'string', description: 'Fact to save to memory' } },
  recall: { query: { type: 'string', description: 'Search query' }, k: { type: 'number', description: 'Max results' } },
  sd_generate: { required: ['prompt'], prompt: { type: 'string', description: 'Image generation prompt' } },
  storyboard: { brief: { type: 'string', description: 'Creative brief' } },
  external_http: { required: ['url'], url: { type: 'string', format: 'uri', description: 'URL to fetch (allowlist-gated)' } },
};

function schemaFor(tool) {
  const spec = ARG_SPECS[tool.name];
  if (!spec) {
    return { type: 'object', properties: {}, additionalProperties: true, description: `${tool.risk} tool: ${tool.description}` };
  }
  const { required, ...properties } = spec;
  return { type: 'object', properties, ...(required && required.length ? { required } : {}), additionalProperties: true };
}

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: SERVER_INFO } };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') {
    const tools = listToolsForRole('builder').map((t) => ({ name: t.name, description: t.description, inputSchema: schemaFor(t) }));
    return { jsonrpc: '2.0', id, result: { tools } };
  }
  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments ?? {};
    const denied = (text) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } });
    try {
      const decision = await security.gate({ tool: name, args, user: 'mcp', runId: `mcp-${id ?? 'call'}` });
      if (decision.verdict === VERDICTS.DENY) {
        return denied(`denied by security gate: ${(decision.reasons ?? []).join('; ') || decision.verdict}`);
      }
      if (decision.verdict === VERDICTS.REQUIRE_APPROVAL) {
        return denied('requires approval: guarded tools are not executed for MCP callers without an approval handoff');
      }
      const out = await runTool(name, args, { ...ctx, runId: `mcp-${id ?? 'call'}` }, { role: 'builder' });
      const result = { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] };
      if (out !== null && typeof out === 'object') result.structuredContent = out;
      return { jsonrpc: '2.0', id, result };
    } catch (e) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: e.message }], isError: true } };
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const text = line.trim();
  if (!text) return;
  let msg;
  try { msg = JSON.parse(text); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); return; }
  try {
    const res = await handle(msg);
    if (res) process.stdout.write(JSON.stringify(res) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32603, message: e.message } }) + '\n');
  }
});
