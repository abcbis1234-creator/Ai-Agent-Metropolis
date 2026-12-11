import { test } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { toAgUiEvents, runError } from '../lib/protocol/ag-ui.mjs';
import { agentCard } from '../lib/protocol/agent-card.mjs';

// ── AG-UI conformance ──────────────────────────────────────────────────────

test('AG-UI chunk streaming emits START once, CONTENT deltas, END without duplication', () => {
  const state = {};
  const opts = { messageId: 'msg-1', runId: 'run-1', threadId: 'thread-1', state };
  const first = toAgUiEvents({ type: 'chunk', content: 'Hel' }, opts);
  assert.strictEqual(first[0].type, 'TEXT_MESSAGE_START');
  assert.strictEqual(first[0].runId, 'run-1');
  assert.strictEqual(first[0].threadId, 'thread-1');
  assert.strictEqual(first[1].type, 'TEXT_MESSAGE_CONTENT');
  assert.strictEqual(first[1].delta, 'Hel');

  const second = toAgUiEvents({ type: 'chunk', content: 'lo' }, opts);
  assert.strictEqual(second.length, 1);
  assert.strictEqual(second[0].type, 'TEXT_MESSAGE_CONTENT');

  const end = toAgUiEvents({ type: 'message_end', content: 'Hello' }, opts);
  assert.strictEqual(end.length, 1);
  assert.strictEqual(end[0].type, 'TEXT_MESSAGE_END');
});

test('AG-UI tool_error emits START+END pair with stable toolCallId', () => {
  const events = toAgUiEvents({ type: 'tool_error', tool: 'calculator', error: 'boom', seq: 7 }, {});
  assert.strictEqual(events[0].type, 'TOOL_CALL_START');
  assert.strictEqual(events[1].type, 'TOOL_CALL_END');
  assert.strictEqual(events[0].toolCallId, events[1].toolCallId);
  assert.strictEqual(events[1].error, 'boom');
});

test('AG-UI runError carries run and thread correlation', () => {
  const e = runError('failed', 'run-9', 'thread-9');
  assert.strictEqual(e.type, 'RUN_ERROR');
  assert.strictEqual(e.runId, 'run-9');
  assert.strictEqual(e.threadId, 'thread-9');
});

// ── A2A agent card ─────────────────────────────────────────────────────────

test('A2A agent card advertises protocol 1.0, streaming, and skills', () => {
  const card = agentCard({ baseUrl: 'http://127.0.0.1:3000' });
  assert.strictEqual(card.protocolVersion, '1.0');
  assert.strictEqual(card.capabilities.streaming, true);
  assert.ok(Array.isArray(card.skills) && card.skills.length >= 3);
  assert.ok(card.url.endsWith('/a2a'));
  for (const s of card.skills) {
    assert.ok(typeof s.id === 'string' && typeof s.name === 'string');
  }
});

// ── Store durability ───────────────────────────────────────────────────────

async function tmpStorePath() {
  const dir = await mkdtemp(join(tmpdir(), 'av-store-'));
  return { dir, path: join(dir, 'state.json') };
}

test('store recovers last-good backup after main file corruption', async () => {
  const { dir, path } = await tmpStorePath();
  try {
    const s = new Store(path);
    await s.load();
    await s.createConversation({ agentId: 'village', title: 'Durable', user: 'alice' });
    await s.flush();
    // Second save: the pre-overwrite backup now holds the first state.
    await s.createConversation({ agentId: 'village', title: 'Later', user: 'alice' });
    await s.flush();
    await writeFile(path, '{ corrupt');
    const s2 = new Store(path);
    await s2.load();
    assert.strictEqual(s2.recoveredFromBackup, true);
    assert.strictEqual(s2.listConversations('alice').length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('store refuses to start when main and backup are both corrupt', async () => {
  const { dir, path } = await tmpStorePath();
  try {
    await writeFile(path, '{ corrupt');
    const s = new Store(path);
    await assert.rejects(() => s.load(), (e) => e.code === 'STORE_CORRUPT');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ── MCP conformance + security gate (subprocess over stdio) ───────────────

function mcpSession() {
  const proc = spawn(process.execPath, ['bin/mcp-server.mjs'], { cwd: process.cwd() });
  const pending = new Map();
  let buf = '';
  proc.stdout.on('data', (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      } catch { /* ignore non-JSON noise */ }
    }
  });
  const call = (id, method, params) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 20_000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  return { proc, call, close: () => { try { proc.kill(); } catch {} } };
}

test('MCP server gates guarded tools, hides planner tools, executes safe tools', async () => {
  const { proc, call, close } = mcpSession();
  try {
    const init = await call(1, 'initialize', {});
    assert.strictEqual(init.result.protocolVersion, '2024-11-05');

    const list = await call(2, 'tools/list', {});
    const names = list.result.tools.map((t) => t.name);
    assert.ok(names.includes('calculator'));
    assert.ok(!names.includes('dispatch'), 'planner-only tools must not be exposed over MCP');
    const calc = list.result.tools.find((t) => t.name === 'calculator');
    assert.ok(calc.inputSchema.properties.expression, 'calculator must advertise a real input schema');

    const calcCall = await call(3, 'tools/call', { name: 'calculator', arguments: { expression: '2+2' } });
    assert.strictEqual(calcCall.result.content[0].text, '4');
    assert.notStrictEqual(calcCall.result.isError, true);

    const guarded = await call(4, 'tools/call', { name: 'external_http', arguments: { url: 'https://example.com' } });
    assert.strictEqual(guarded.result.isError, true);
    assert.match(guarded.result.content[0].text, /denied|requires approval|denied by security gate/i);

    const plannerTool = await call(5, 'tools/call', { name: 'dispatch', arguments: {} });
    assert.strictEqual(plannerTool.result.isError, true);
  } finally {
    close();
    await new Promise((r) => setTimeout(r, 200));
    void proc;
  }
});
