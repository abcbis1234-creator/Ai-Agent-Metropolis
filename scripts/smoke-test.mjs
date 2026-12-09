// Smoke test — end-to-end verification with a free provider.
// Runs a verifiable task through the full 8-role pipeline.
// Default mode (liveness): checks the SSE contract completed.
// --outcome mode: checks the actual answer is correct.
// Exits non-zero on failure so it can be used in CI.

import http from 'node:http';
import { Store } from '../lib/store.mjs';
import { selectModel } from '../lib/model-router.mjs';

const PORT = 0;
let server;
let port;

function parseSse(text) {
  const events = [];
  for (const match of String(text ?? '').matchAll(/event: ([^\n]+)\ndata: ([^\n]*)/g)) {
    let data = null;
    try { data = JSON.parse(match[2]); } catch { data = match[2]; }
    events.push({ event: match[1], data });
  }
  return events;
}

function postJson(path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path,
      headers: { 'Content-Type': 'application/json' },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

async function startServer() {
  const store = new Store(`data/smoke-test-${Date.now()}.json`);
  await store.load();
  const { createApp } = await import('../server.mjs');
  const { server: srv } = await createApp({ store });
  await new Promise((ready) => srv.listen(0, '127.0.0.1', ready));
  server = srv;
  port = srv.address().port;
  return store;
}

async function runSmokeTest(provider, category = 'coding', outcome = false) {
  const store = await startServer();
  try {
    // Create a conversation
    const created = await postJson('/api/conversations', { agentId: 'planner', provider });
    const { id } = JSON.parse(created.body);

    // Send the smoke test mission (returns SSE)
    const mission = outcome
      ? 'Use the calculator tool to compute 2+2 and report only the number 4.'
      : 'Use the calculator tool to compute 2+2 and confirm the system is working.';
    const response = await postJson(`/api/conversations/${id}/chat`, { message: mission, provider });
    const events = parseSse(response.body);

    const messageEnd = events.find((e) => e.event === 'message_end');
    const brief = events.find((e) => e.event === 'brief');
    const text = (messageEnd?.data?.content ?? brief?.data?.content ?? response.body).toString();

    // Liveness checks: pipeline completed, SSE contract honored
    const hasDone = events.some((e) => e.event === 'done');
    const hasMessageEnd = Boolean(messageEnd);
    const hasBudget = events.some((e) => e.event === 'budget');
    const pipelineComplete = hasDone && hasMessageEnd && hasBudget;

    // Outcome checks: actual answer correctness
    let hasAnswer = null;
    let usedCalculator = null;
    if (outcome) {
      hasAnswer = /\b4\b/.test(text);
      usedCalculator = /calculator/i.test(text) || /2\+2/i.test(text);
    }

    // Verify model router selection
    const selection = selectModel(category, { taskId: 'smoke-test' });

    const pass = pipelineComplete && (outcome ? (hasAnswer && usedCalculator) : true);

    const result = {
      provider,
      category,
      mode: outcome ? 'outcome' : 'liveness',
      status: response.status,
      pipelineComplete,
      hasDone,
      hasMessageEnd,
      hasBudget,
      ...(outcome ? { hasAnswer, usedCalculator } : {}),
      selectedModel: selection.provider,
      selectedModelName: selection.model,
      selectionReason: selection.reason,
      pass,
      outputSnippet: text.slice(0, 200),
      eventCount: events.length,
    };

    if (!result.pass) {
      console.error('SMOKE TEST FAILED');
      console.error(JSON.stringify(result, null, 2));
      process.exit(1);
    }

    console.log('SMOKE TEST PASSED');
    console.log(JSON.stringify(result, null, 2));
  } finally {
    if (server) server.close();
    try { await store.flush(); } catch {}
  }
}

const args = process.argv.slice(2);
const provider = args.find((a) => a.startsWith('--provider='))?.slice('--provider='.length) || 'mock';
const category = args.find((a) => a.startsWith('--category='))?.slice('--category='.length) || 'coding';
const outcome = args.includes('--outcome');

runSmokeTest(provider, category, outcome).catch((err) => {
  console.error('SMOKE TEST ERROR:', err.message);
  process.exit(1);
});
