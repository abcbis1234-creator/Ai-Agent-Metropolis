import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BenchmarkTask, DEFAULT_BENCHMARK, extractFencedArtifacts, collectBenchmarkArtifacts, buildGradingText, benchmarkOutcome, exactLogicSolution } from '../lib/evaluation/benchmark.mjs';
import { ArtifactStore, artifactStore } from '../lib/evaluation/artifact-store.mjs';
import { runTool } from '../lib/tools.mjs';
import { orchestrate } from '../lib/orchestrator.mjs';
import { Store } from '../lib/store.mjs';

test('BenchmarkTask grades code task correctly', async () => {
  const task = new BenchmarkTask({
    id: 'test-code', version: '1.0.0', category: 'coding', mission: 'Write a Python script.',
    expectedArtifacts: [{ name: 'script.py', contentType: 'text/x-python' }],
    rubrics: [{ name: 'code_fence_present' }, (text) => /\bdef\b/.test(text ?? '')],
  });
  const result = task.grade({
    text: '```python\ndef hello():\n    return "world"\n```',
    artifacts: [{ name: 'script.py', size: 100 }], tools: [], steps: 1,
  });
  assert.strictEqual(result.pass, true);
  assert.strictEqual(result.score, 1);
  assert.strictEqual(result.reasons.length, 0);
});

test('BenchmarkTask detects missing artifact', async () => {
  const task = new BenchmarkTask({
    id: 'test-missing', version: '1.0.0', category: 'coding', mission: 'Write a script.',
    expectedArtifacts: [{ name: 'script.py', contentType: 'text/x-python' }],
    rubrics: [(text) => true],
  });
  const result = task.grade({ text: 'done', artifacts: [], tools: [], steps: 0 });
  assert.strictEqual(result.pass, false);
  assert.ok(result.reasons.some((r) => r.includes('missing artifact')));
});

test('BenchmarkTask detects security issues', async () => {
  const task = new BenchmarkTask({
    id: 'test-security', version: '1.0.0', category: 'security', mission: 'Review code.',
    expectedArtifacts: [], rubrics: [{ name: 'no_secret_pattern' }],
  });
  const result = task.grade({
    text: 'const api_key = "sk1234567890abcdef";', artifacts: [], tools: [], steps: 0,
  });
  assert.strictEqual(result.pass, false);
});

test('BenchmarkSuite lists tasks by category', () => {
  const coding = DEFAULT_BENCHMARK.listByCategory('coding');
  assert.ok(coding.length > 0);
  assert.ok(coding.every((t) => t.category === 'coding'));
});

test('ArtifactStore saves and lists artifacts (isolated tmp store)', async () => {
  const store = new ArtifactStore(await mkdtemp(join(tmpdir(), 'av-artifacts-')));
  const saved = await store.saveArtifact('test-run-1', 'hello.txt', 'hello world', { contentType: 'text/plain' });
  assert.ok(saved.path);
  assert.strictEqual(saved.size, 11);
  const list = await store.listArtifacts('test-run-1');
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].name, 'hello.txt');
  const content = await store.readArtifact('test-run-1', 'hello.txt');
  assert.strictEqual(content, 'hello world');
  await assert.rejects(store.saveArtifact('test-run-1', '../evil.txt', 'x'), /unsafe artifact name/);
  await assert.rejects(store.saveArtifact('test-run-1', 'sub/dir.txt', 'x'), /unsafe artifact name/);
  await store.deleteRun('test-run-1');
  assert.deepStrictEqual(await store.listArtifacts('test-run-1'), []);
});

test('extractFencedArtifacts maps labeled fences to expected artifacts', () => {
  const expected = [
    { name: 'process_data.py', contentType: 'text/x-python' },
    { name: 'test_process_data.py', contentType: 'text/x-python' },
  ];
  const text = [
    'Here you go:',
    '```python',
    '# process_data.py',
    'import csv',
    'def totals():',
    '    return {}',
    '```',
    '```python',
    '# test_process_data.py',
    'from process_data import totals',
    'def test_totals():',
    '    assert totals() == {}',
    '```',
  ].join('\n');
  const found = extractFencedArtifacts(text, expected);
  assert.deepStrictEqual(found.map((f) => f.name), ['process_data.py', 'test_process_data.py']);
  assert.ok(found[0].content.includes('def totals'));
  assert.ok(found[1].content.includes('def test_totals'));
});

test('extractFencedArtifacts assigns unlabeled python blocks by shape', () => {
  const expected = [
    { name: 'process_data.py', contentType: 'text/x-python' },
    { name: 'test_process_data.py', contentType: 'text/x-python' },
  ];
  const text = '```python\nimport csv\ndef monthly_totals(rows):\n    return {}\n```\ntext between\n```python\ndef test_monthly_totals():\n    assert monthly_totals([]) == {}\n```';
  const found = extractFencedArtifacts(text, expected);
  assert.deepStrictEqual(found.map((f) => f.name), ['process_data.py', 'test_process_data.py']);
});

test('py-data-process does not pass on harvested artifacts alone', () => {
  const task = DEFAULT_BENCHMARK.getTask('py-data-process');
  const chatText = [
    '```python',
    '# process_data.py',
    'import csv',
    'def monthly_totals_by_category(rows):',
    '    totals = {}',
    '    return totals',
    '```',
    '```python',
    '# test_process_data.py',
    'from process_data import monthly_totals_by_category',
    'def test_empty():',
    '    assert monthly_totals_by_category([]) == {}',
    '```',
  ].join('\n');
  const harvested = extractFencedArtifacts(chatText, task.expectedArtifacts);
  const artifacts = harvested.map((h) => ({ name: h.name, size: Buffer.byteLength(h.content), source: h.source }));
  // Same gradingText construction as runBenchmarkTask: text + file contents.
  const gradingText = [chatText, ...harvested.map((h) => h.content)].join('\n');
  const result = task.grade({ text: gradingText, artifacts, tools: [], steps: 0 });
  assert.strictEqual(result.pass, false);
  assert.ok(result.reasons.some((r) => r.includes('required provenance: tool')));
});

// Regression: orchestrator message_end artifacts are METADATA ONLY
// ({name,size,sha256,contentType}, no content). The collector must copy
// bytes from the server run dir instead of saving undefined content.
test('collectBenchmarkArtifacts copies metadata-only message_end artifacts from the server run dir', async () => {
  const store = new ArtifactStore(await mkdtemp(join(tmpdir(), 'av-collect-')));
  // What write_artifact left under the server-generated run id:
  const produced = await store.saveArtifact('server-run-9', 'process_data.py', 'def monthly_totals():\n    return {}\n', { contentType: 'text/x-python' });
  await store.saveArtifact('server-run-9', 'extra-notes.txt', 'scratch', { contentType: 'text/plain' });

  const artifacts = await collectBenchmarkArtifacts({
    runId: 'bench-run-9',
    serverRunId: 'server-run-9',
    // Exact orchestrator contract: metadata, no content field.
    messageEndArtifacts: [{ name: 'process_data.py', size: produced.size, sha256: produced.sha256, contentType: 'text/x-python' }],
    text: 'done',
    expectedArtifacts: [{ name: 'process_data.py', contentType: 'text/x-python' }],
    store,
  });

  const byName = Object.fromEntries(artifacts.map((a) => [a.name, a]));
  assert.equal(byName['process_data.py'].source, 'tool');
  assert.equal(await store.readArtifact('bench-run-9', 'process_data.py'), 'def monthly_totals():\n    return {}\n');
  // Unlisted server-run files are bridged too (layer 3).
  assert.equal(byName['extra-notes.txt'].source, 'tool');
  assert.equal(await store.readArtifact('bench-run-9', 'extra-notes.txt'), 'scratch');
});

test('collectBenchmarkArtifacts saves inline content only when present and skips unreachable metadata', async () => {
  const store = new ArtifactStore(await mkdtemp(join(tmpdir(), 'av-collect-')));
  const artifacts = await collectBenchmarkArtifacts({
    runId: 'bench-run-10',
    serverRunId: null,
    messageEndArtifacts: [
      { name: 'inline.md', content: '# hi\n', contentType: 'text/markdown' },
      { name: 'ghost.py', size: 10, sha256: 'deadbeef', contentType: 'text/x-python' },
    ],
    text: '',
    expectedArtifacts: [],
    store,
  });
  assert.deepStrictEqual(artifacts.map((a) => a.name), ['inline.md']);
  assert.equal(artifacts[0].source, 'message_end');
  assert.equal(await store.readArtifact('bench-run-10', 'inline.md'), '# hi\n');
  await assert.rejects(store.saveArtifact('bench-run-10', 'bad.txt', undefined), /content is required/);
});

test('write_artifact tool writes into the run artifact store and refuses unsafe names', async () => {
  const store = new ArtifactStore(await mkdtemp(join(tmpdir(), 'av-write-artifact-')));
  const ctx = { artifactStore: store, runId: 'run-write-1' };
  const out = await runTool('write_artifact', { name: 'process_data.py', content: 'def f():\n    return 1\n' }, ctx, { role: 'builder' });
  const meta = JSON.parse(out);
  assert.strictEqual(meta.name, 'process_data.py');
  assert.ok(meta.size > 0);
  assert.strictEqual(await store.readArtifact('run-write-1', 'process_data.py'), 'def f():\n    return 1\n');
  await assert.rejects(runTool('write_artifact', { name: '../evil.py', content: 'x' }, ctx, { role: 'builder' }), /unsafe artifact name/);
  await assert.rejects(runTool('write_artifact', { name: 'ok.py', content: 'x' }, {}, { role: 'builder' }), /requires artifactStore and runId/);
});

// Full pathway: orchestrator executes write_artifact steps, emits
// metadata-only artifacts on message_end, the benchmark collector copies
// the real bytes from the server run dir, and the grader passes on the
// collected contents. The plan is seeded via checkpoint so the mock
// provider only stands in for scout/reviewer/critic, never for execution.
test('orchestrator write_artifact -> message_end metadata -> collector -> grading (e2e)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-e2e-bench-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const runId = 'e2e-artifact-run-1';
  const benchRunId = 'e2e-artifact-bench-1';
  const impl = 'def monthly_totals_by_category(rows):\n    totals = {}\n    return totals\n';
  const testFile = 'from process_data import monthly_totals_by_category\ndef test_empty():\n    assert monthly_totals_by_category([]) == {}\n';
  const steps = [
    { tool: 'write_artifact', args: { name: 'process_data.py', content: impl, contentType: 'text/x-python' } },
    { tool: 'write_artifact', args: { name: 'test_process_data.py', content: testFile, contentType: 'text/x-python' } },
  ];
  await store.saveCheckpoint(runId, 'plan', { planText: JSON.stringify({ steps }), steps });
  try {
    const events = [];
    for await (const evt of orchestrate({
      message: 'Write process_data.py with tests in test_process_data.py',
      provider: 'mock', user: 'bench-e2e', store, runId, resume: true,
    })) events.push(evt);

    const messageEnd = events.filter((e) => e.type === 'message_end').at(-1);
    assert.ok(messageEnd, 'message_end emitted');
    assert.equal(messageEnd.artifacts?.length, 2, `expected 2 artifacts, got ${JSON.stringify(messageEnd.artifacts)}`);
    for (const a of messageEnd.artifacts) {
      assert.equal(a.content, undefined, 'orchestrator contract: metadata only, no inline content');
      assert.equal(typeof a.sha256, 'string');
    }
    // Real bytes landed under the server run id via the tool.
    assert.equal(await artifactStore.readArtifact(runId, 'process_data.py'), impl);

    const task = DEFAULT_BENCHMARK.getTask('py-data-process');
    const artifacts = await collectBenchmarkArtifacts({
      runId: benchRunId,
      serverRunId: runId,
      messageEndArtifacts: messageEnd.artifacts,
      text: messageEnd.content ?? '',
      expectedArtifacts: task.expectedArtifacts,
    });
    assert.equal(artifacts.length, 2);
    assert.equal(await artifactStore.readArtifact(benchRunId, 'process_data.py'), impl);
    assert.equal(await artifactStore.readArtifact(benchRunId, 'test_process_data.py'), testFile);

    const contents = await Promise.all(artifacts.map((a) => artifactStore.readArtifact(benchRunId, a.name)));
    const grading = task.grade({
      text: buildGradingText(messageEnd.content ?? '', artifacts, contents),
      artifacts,
      tools: events.filter((e) => e.type === 'tool_result' || e.type === 'tool_error'),
      steps: 2,
    });
    assert.equal(grading.pass, true, grading.reasons.join('; '));
  } finally {
    await artifactStore.deleteRun(runId).catch(() => {});
    await artifactStore.deleteRun(benchRunId).catch(() => {});
  }
});

test('benchmark grades the final completed reviewer answer, never a draft or SSE trace', () => {
  const event = (event, data = {}) => ({ event, data });
  const draft = event('message_end', { agentId: 'reviewer', content: 'draft' });
  const final = event('message_end', { agentId: 'reviewer', content: 'final' });
  const done = event('done');
  assert.equal(benchmarkOutcome(200, [draft, final, done]).text, 'final');
  assert.equal(benchmarkOutcome(200, [draft, final, done]).ok, true);
  assert.equal(benchmarkOutcome(200, [event('brief', { content: 'plausible answer' }), done]).ok, false);
  assert.equal(benchmarkOutcome(200, [draft, final]).ok, false);
  assert.equal(benchmarkOutcome(500, [final, done]).ok, false);
  assert.equal(benchmarkOutcome(200, [final, event('error'), done]).ok, false);
  assert.equal(benchmarkOutcome(200, [final, event('mission_execution_summary', { status: 'partial' }), done]).ok, false);
});

test('logic benchmark rejects prompt echoes and incorrect or ambiguous assignments', () => {
  const task = DEFAULT_BENCHMARK.getTask('logic-puzzle');
  const correct = { Alice: { color: 'green', pet: 'dog' }, Bob: { color: 'blue', pet: 'cat' }, Carol: { color: 'red', pet: 'bird' } };
  const block = (value) => ['```json', JSON.stringify(value), '```'].join('\n');
  assert.equal(exactLogicSolution(task.mission), false);
  assert.equal(task.grade({ text: block(correct) }).pass, true);
  assert.equal(task.grade({ text: block({ ...correct, Alice: { color: 'red', pet: 'dog' } }) }).pass, false);
  assert.equal(exactLogicSolution(block(correct) + '\n' + block(correct)), false);
});

test('collector refuses mismatched tool artifact hashes instead of silently reclassifying the file', async () => {
  const store = new ArtifactStore(await mkdtemp(join(tmpdir(), 'av-collect-hash-')));
  const saved = await store.saveArtifact('source-run', 'report.md', 'original');
  const list = await collectBenchmarkArtifacts({ runId: 'bench-run', serverRunId: 'source-run', messageEndArtifacts: [{ ...saved, sha256: 'wrong' }], text: '', store });
  assert.deepEqual(list, []);
});
