import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BenchmarkTask, DEFAULT_BENCHMARK, extractFencedArtifacts, collectBenchmarkArtifacts } from '../lib/evaluation/benchmark.mjs';
import { ArtifactStore } from '../lib/evaluation/artifact-store.mjs';
import { runTool } from '../lib/tools.mjs';

test('BenchmarkTask grades code task correctly', async () => {
  const task = new BenchmarkTask({
    id: 'test-code', version: '1.0.0', category: 'coding', mission: 'Write a Python script.',
    expectedArtifacts: [{ name: 'script.py', contentType: 'text/x-python' }],
    rubrics: [{ name: 'code_compiles' }, (text) => /\bdef\b/.test(text ?? '')],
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
    expectedArtifacts: [], rubrics: [{ name: 'security_safe' }],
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

test('py-data-process passes when graded on harvested artifact contents', () => {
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
  const artifacts = harvested.map((h) => ({ name: h.name, size: Buffer.byteLength(h.content) }));
  // Same gradingText construction as runBenchmarkTask: text + file contents.
  const gradingText = [chatText, ...harvested.map((h) => h.content)].join('\n');
  const result = task.grade({ text: gradingText, artifacts, tools: [], steps: 0 });
  assert.strictEqual(result.pass, true, result.reasons.join('; '));
  assert.strictEqual(result.score, 1);
});

// Regression: orchestrator message_end artifacts are METADATA ONLY
// ({name,size,sha256,contentType}, no content). The collector must copy
// bytes from the server run dir instead of saving undefined content.
test('collectBenchmarkArtifacts copies metadata-only message_end artifacts from the server run dir', async () => {
  const store = new ArtifactStore(await mkdtemp(join(tmpdir(), 'av-collect-')));
  // What write_artifact left under the server-generated run id:
  await store.saveArtifact('server-run-9', 'process_data.py', 'def monthly_totals():\n    return {}\n', { contentType: 'text/x-python' });
  await store.saveArtifact('server-run-9', 'extra-notes.txt', 'scratch', { contentType: 'text/plain' });

  const artifacts = await collectBenchmarkArtifacts({
    runId: 'bench-run-9',
    serverRunId: 'server-run-9',
    // Exact orchestrator contract: metadata, no content field.
    messageEndArtifacts: [{ name: 'process_data.py', size: 36, sha256: 'abc123', contentType: 'text/x-python' }],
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
