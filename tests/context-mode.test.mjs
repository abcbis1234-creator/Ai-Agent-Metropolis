import { test } from 'node:test';
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EvidenceStore, boundToolOutput } from '../lib/context-mode/evidence-store.mjs';
import { runScript, executeAndIndex, scriptHash } from '../lib/context-mode/code-mode.mjs';
import { recordDecision, readDecisions, decisionsToCsv } from '../lib/context-mode/decision-log.mjs';
import { buildPassport, stateBlock } from '../lib/proofbound/passport.mjs';

function sha256(v) { return createHash('sha256').update(v).digest('hex'); }

async function tmpEvidenceStore(t) {
  const dir = await mkdtemp(join(tmpdir(), 'av-evidence-'));
  const store = new EvidenceStore(join(dir, 'evidence.sqlite'));
  t.after(async () => { await store.close().catch(() => {}); await rm(dir, { recursive: true, force: true }); });
  return store;
}

test('evidence store chunks at 4KB respecting headings and fences, hashes verify', async (t) => {
  const store = await tmpEvidenceStore(t);
  const text = '# Title\n' + 'x'.repeat(5000) + '\n```js\nconst exactidentifier42 = 1;\n```\nrunning fast sqlite wal mode';
  const indexed = await store.indexEvidence({ runId: 'run-1', source: 'test://doc', text });
  assert.ok(indexed.count >= 2);
  const first = store.getEvidence(indexed.ids[0]);
  assert.strictEqual(first.heading, 'Title');
  assert.strictEqual(first.contentHash, sha256(first.content));
});

test('dual FTS search: porter stemming, trigram substrings, RRF fusion', async (t) => {
  const store = await tmpEvidenceStore(t);
  await store.indexEvidence({ runId: 'run-2', source: 'test://doc', text: '# Notes\nrunning fast on sqlite wal mode exactidentifier42' });
  await store.indexEvidence({ runId: 'run-2', source: 'test://other', text: '# Other\na completely different topic about cooking pasta' });

  const stemHits = await store.searchEvidence('runs sqlite');
  assert.ok(stemHits.length >= 1, 'porter stem search should hit');
  const trigramHits = await store.searchEvidence('actident');
  assert.ok(trigramHits.length >= 1, 'trigram substring search should hit');
  assert.ok(trigramHits[0].score > 0);
});

test('boundToolOutput passes small output through and indexes large output', async (t) => {
  const store = await tmpEvidenceStore(t);
  const small = await boundToolOutput('tiny', { runId: 'r', tool: 'calculator', evidenceStore: store });
  assert.strictEqual(small.truncated, false);
  assert.strictEqual(small.text, 'tiny');

  const big = 'y'.repeat(20_000);
  const bounded = await boundToolOutput(big, { runId: 'r', tool: 'external_http', evidenceStore: store });
  assert.strictEqual(bounded.truncated, true);
  assert.ok(bounded.text.length < big.length);
  assert.ok(bounded.evidenceId);
  const resumed = store.getEvidence(bounded.evidenceId);
  assert.strictEqual(resumed.content.length, 20_000);
});

test('code mode runs scripts in isolation, hashes source, caps output, times out', async () => {
  const script = "const j = JSON.parse(process.env.AV_INPUT_JSON || '{}'); console.log(j.x + 1);";
  const ok = await runScript(script, { input: { x: 41 } });
  assert.strictEqual(ok.output.trim(), '42');
  assert.strictEqual(ok.exitCode, 0);
  assert.strictEqual(ok.scriptHash, scriptHash(script));

  const again = await runScript(script, { input: { x: 1 } });
  assert.strictEqual(again.scriptHash, ok.scriptHash);

  const slow = await runScript('while (true) {}', { timeoutMs: 400 });
  assert.strictEqual(slow.timedOut, true);

  const capped = await runScript("process.stdout.write('x'.repeat(100000));", { maxOutput: 1000 });
  assert.strictEqual(capped.truncated, true);
  assert.ok(capped.output.length <= 1000);
});

test('executeAndIndex returns small outputs inline and indexes large ones', async (t) => {
  const store = await tmpEvidenceStore(t);
  const small = await executeAndIndex("console.log('hi')", null, store, { runId: 'r9' });
  assert.strictEqual(small.evidenceId, null);
  assert.strictEqual(small.summary.trim(), 'hi');

  const large = await executeAndIndex("process.stdout.write('word '.repeat(1000))", null, store, { runId: 'r9' });
  assert.ok(large.evidenceId);
  assert.ok(large.summary.length < 5000);
  const hits = await store.searchEvidence('word');
  assert.ok(hits.length >= 1);
});

test('decision journal records and exports CSV', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'av-journal-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'journal.jsonl');
  await recordDecision({ decision: 'deny', rule: 'L1', tool: 'external_http', program: 'security-gate', project: 'metropolis', session: 'run-7', actor: 'alice', reason: 'ssrf' }, path);
  const rows = await readDecisions(path);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].tool, 'external_http');
  const csv = decisionsToCsv(rows);
  assert.match(csv, /^ts,decision,rule,tool,program,host,project,session,actor,reason/);
  assert.match(csv, /deny,L1,external_http/);
});

test('passport state block is a compact pointer summary', () => {
  const manifest = buildPassport({
    runId: 'run-42', rootTask: '2+2?', agentId: 'village',
    claims: [{ id: 'c1', text: '2+2 equals 4', claimType: 'arithmetic', verifier: 'arithmetic', status: 'supported', support: ['ev-1'] }],
    evidence: [{ id: 'ev-1', uri: 'tool://calculator', contentHash: sha256('4'), quote: '4' }],
    memories: [], actions: [],
    events: [{ seq: 1, type: 'tool_result', tool: 'calculator' }],
    outcome: { status: 'passed', detail: 'ok' },
  });
  const block = stateBlock(manifest);
  assert.strictEqual(block.runId, 'run-42');
  assert.strictEqual(block.outcome, 'passed');
  assert.strictEqual(block.eventCount, 1);
  assert.strictEqual(block.evidenceCount, 1);
  assert.strictEqual(block.claims[0].id, 'c1');
  assert.deepStrictEqual(block.claims[0].support, ['ev-1']);
});

test('code mode permission sandbox blocks filesystem escape and network', async () => {
  const fsEscape = await runScript("import { readFileSync } from 'node:fs'; console.log(readFileSync('/etc/hosts', 'utf8').length)");
  assert.notStrictEqual(fsEscape.exitCode, 0);
  assert.match(fsEscape.stderrTail ?? '', /ERR_ACCESS_DENIED/);
  assert.strictEqual(fsEscape.sandbox, 'permission');

  const net = await runScript("fetch('https://example.com').then(() => console.log('net-ok')).catch((e) => console.log('net-blocked:' + (e.code || e.message)))");
  assert.match(net.output, /net-blocked/);
  assert.ok(!net.output.includes('net-ok'));

  // Raw TCP and node:http must be blocked too (Node 22's permission model
  // does not govern network; the sandbox preload has to cover these).
  const tcp = await runScript("import net from 'node:net'; try { net.connect(443, 'example.com'); console.log('tcp-ok'); } catch (e) { console.log('tcp-blocked:' + (e.code || e.message)); }");
  assert.match(tcp.output, /tcp-blocked/);
  assert.ok(!tcp.output.includes('tcp-ok'));
  const http = await runScript("import http from 'node:http'; try { http.get('http://example.com'); console.log('http-ok'); } catch (e) { console.log('http-blocked:' + (e.code || e.message)); }");
  assert.match(http.output, /http-blocked/);
  assert.ok(!http.output.includes('http-ok'));

  // Named ESM imports must be blocked too: patching a builtin's default
  // export does not update its named exports unless the preload calls
  // syncBuiltinESMExports(), so these are the regression cases for that.
  const namedTcp = await runScript("import { connect } from 'node:net'; try { connect(443, 'example.com'); console.log('named-tcp-ok'); } catch (e) { console.log('named-tcp-blocked:' + (e.code || e.message)); }");
  assert.match(namedTcp.output, /named-tcp-blocked/);
  assert.ok(!namedTcp.output.includes('named-tcp-ok'));
  const namedHttp = await runScript("import { get } from 'node:http'; try { get('http://example.com'); console.log('named-http-ok'); } catch (e) { console.log('named-http-blocked:' + (e.code || e.message)); }");
  assert.match(namedHttp.output, /named-http-blocked/);
  assert.ok(!namedHttp.output.includes('named-http-ok'));
  const namedHttps = await runScript("import { request } from 'node:https'; try { request('https://example.com'); console.log('named-https-ok'); } catch (e) { console.log('named-https-blocked:' + (e.code || e.message)); }");
  assert.match(namedHttps.output, /named-https-blocked/);
  assert.ok(!namedHttps.output.includes('named-https-ok'));

  // Broader preload scope (preserved parallel-session design): WebSocket,
  // child_process and worker creation are blocked too.
  const ws = await runScript("try { new WebSocket('wss://example.com'); console.log('ws-ok'); } catch (e) { console.log('ws-blocked:' + (e.code || e.message)); }");
  assert.match(ws.output, /ws-blocked/);
  assert.ok(!ws.output.includes('ws-ok'));
  const spawnTest = await runScript("import { spawn } from 'node:child_process'; try { spawn('echo', ['hi']); console.log('spawn-ok'); } catch (e) { console.log('spawn-blocked:' + (e.code || e.message)); }");
  assert.match(spawnTest.output, /spawn-blocked/);
  assert.ok(!spawnTest.output.includes('spawn-ok'));
  const worker = await runScript("import { Worker } from 'node:worker_threads'; try { new Worker('const x=1', { eval: true }); console.log('worker-ok'); } catch (e) { console.log('worker-blocked:' + (e.code || e.message)); }");
  assert.match(worker.output, /worker-blocked/);
  assert.ok(!worker.output.includes('worker-ok'));
});
