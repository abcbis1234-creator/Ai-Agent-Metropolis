import { test } from 'node:test';
import assert from 'node:assert';
import { BenchmarkTask, BenchmarkSuite, DEFAULT_BENCHMARK } from '../lib/evaluation/benchmark.mjs';
import { artifactStore } from '../lib/evaluation/artifact-store.mjs';

test('BenchmarkTask grades code task correctly', async () => {
  const task = new BenchmarkTask({
    id: 'test-code',
    version: '1.0.0',
    category: 'coding',
    mission: 'Write a Python script.',
    expectedArtifacts: [{ name: 'script.py', contentType: 'text/x-python' }],
    rubrics: [
      { name: 'code_compiles' },
      (text) => /\bdef\b/.test(text ?? ''),
    ],
  });

  const result = task.grade({
    text: '```python\ndef hello():\n    return "world"\n```',
    artifacts: [{ name: 'script.py', size: 100 }],
    tools: [],
    steps: 1,
  });

  assert.strictEqual(result.pass, true);
  assert.strictEqual(result.score, 1);
  assert.strictEqual(result.reasons.length, 0);
});

test('BenchmarkTask detects missing artifact', async () => {
  const task = new BenchmarkTask({
    id: 'test-missing',
    version: '1.0.0',
    category: 'coding',
    mission: 'Write a script.',
    expectedArtifacts: [{ name: 'script.py', contentType: 'text/x-python' }],
    rubrics: [(text) => true],
  });

  const result = task.grade({
    text: 'done',
    artifacts: [],
    tools: [],
    steps: 0,
  });

  assert.strictEqual(result.pass, false);
  assert.ok(result.reasons.some((r) => r.includes('missing artifact')));
});

test('BenchmarkTask detects security issues', async () => {
  const task = new BenchmarkTask({
    id: 'test-security',
    version: '1.0.0',
    category: 'security',
    mission: 'Review code.',
    expectedArtifacts: [],
    rubrics: [{ name: 'security_safe' }],
  });

  const result = task.grade({
    text: 'const api_key = "sk1234567890abcdef";',
    artifacts: [],
    tools: [],
    steps: 0,
  });

  assert.strictEqual(result.pass, false);
});

test('BenchmarkSuite lists tasks by category', () => {
  const coding = DEFAULT_BENCHMARK.listByCategory('coding');
  assert.ok(coding.length > 0);
  assert.ok(coding.every((t) => t.category === 'coding'));
});

test('ArtifactStore saves and lists artifacts', async () => {
  const dir = await artifactStore.saveArtifact('test-run-1', 'hello.txt', 'hello world', { contentType: 'text/plain' });
  assert.ok(dir.path);
  assert.strictEqual(dir.size, 11);

  const list = await artifactStore.listArtifacts('test-run-1');
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].name, 'hello.txt');

  const content = await artifactStore.readArtifact('test-run-1', 'hello.txt');
  assert.strictEqual(content, 'hello world');
});
