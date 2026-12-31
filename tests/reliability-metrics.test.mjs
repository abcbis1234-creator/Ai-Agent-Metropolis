import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { iccFromGroups, flakinessRate, varianceDecomposition, wilsonInterval } from '../lib/evaluation/statistics.mjs';
import { analyzeTopology } from '../lib/orchestrator.mjs';
import { Span, setTraceContentCapture } from '../lib/evaluation/trace.mjs';
import { loadSkills } from '../lib/skills.mjs';
import { recordFailure, summarizeCorpus, classifyFailureReason } from '../lib/evaluation/failure-corpus.mjs';
import { runBenchmarkSuite } from '../lib/evaluation/benchmark.mjs';

test('ICC is ~1 for deterministic per-task outcomes and low for mixed luck', () => {
  const deterministic = [[1,1,1],[0,0,0],[1,1,1],[0,0,0]];
  assert.ok(iccFromGroups(deterministic) > 0.9);
  const mixed = [[1,0,1],[0,1,0]];
  assert.ok(iccFromGroups(mixed) < 0.2);
  assert.strictEqual(iccFromGroups([[1,1]]), null);
});

test('flakiness flags tasks whose Wilson CI is wider than 0.4', () => {
  const rate = flakinessRate({ a: [1,0], b: Array(20).fill(1), c: Array(20).fill(0) });
  assert.strictEqual(rate, 1/3);
  const vd = varianceDecomposition({ a: [1,1,1], b: [0,0,0] });
  assert.ok(vd.between > vd.within);
});

test('topology analyzer classifies sequential, parallel, dag, and single-step tasks', () => {
  assert.strictEqual(analyzeTopology('First do X, then do Y', [{tool:'a'},{tool:'b'}]).mode, 'sequential');
  assert.strictEqual(analyzeTopology('Compare A and also B at the same time', [{tool:'a'},{tool:'b'},{tool:'c'}]).mode, 'parallel');
  assert.strictEqual(analyzeTopology('anything', [{tool:'a', dependsOn:[1]},{tool:'b'}]).mode, 'dag');
  assert.strictEqual(analyzeTopology('hello', [{tool:'a'}]).mode, 'sequential');
});

test('trace content capture is off by default and redacts when enabled', () => {
  const secret = 'sk-proj-1234567890abcdef';
  setTraceContentCapture(false);
  const off = new Span('t','s',null,'n','internal',new Date().toISOString(), { 'llm.output.content': `hello ${secret}`, 'gen_ai.usage.completion_tokens': 42 });
  assert.strictEqual(off.attributes['llm.output.content'], undefined);
  assert.strictEqual(typeof off.attributes['llm.output.content.length'], 'number');
  assert.strictEqual(off.attributes['gen_ai.usage.completion_tokens'], 42);

  setTraceContentCapture(true);
  try {
    const on = new Span('t','s',null,'n','internal',new Date().toISOString(), {});
    on.setAttribute('llm.output.content', `hello ${secret}`);
    assert.strictEqual(String(on.attributes['llm.output.content']).includes(secret), false);
  } finally {
    setTraceContentCapture(false);
  }
});

test('skill load-time hash quarantines changed SKILL.md files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-skills-'));
  try {
    await mkdir(join(dir, 'demo-skill'), { recursive: true });
    const skillPath = join(dir, 'demo-skill', 'SKILL.md');
    const content = '---\nname: Demo\ndescription: demo skill\nwhenToUse: testing\n---\nBody v1';
    await writeFile(skillPath, content);
    const store = new Store(join(dir, 'state.json'));
    await store.load();
    const first = await loadSkills(dir, { store });
    assert.strictEqual(first.length, 1);
    await writeFile(skillPath, content.replace('Body v1', 'Body v2 tampered'));
    const second = await loadSkills(dir, { store });
    assert.strictEqual(second.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('failure corpus classifies and summarizes rejections', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-corpus-'));
  try {
    const path = join(dir, 'corpus.jsonl');
    await recordFailure({ gate: 'benchmark', taskId: 't1', reason: 'missing artifact: out.py', model: 'mock' }, path);
    await recordFailure({ gate: 'benchmark', taskId: 't2', reason: 'rubric failed: x', model: 'mock' }, path);
    const summary = await summarizeCorpus(path);
    assert.strictEqual(summary.total, 2);
    assert.strictEqual(summary.byCategory.missing_artifact, 1);
    assert.strictEqual(summary.byCategory.rubric_failed, 1);
    assert.strictEqual(classifyFailureReason('budget_exceeded: tokens'), 'budget_exceeded');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('benchmark report carries passAll, Wilson CI, and reliability metrics (mock)', async () => {
  const report = await runBenchmarkSuite({ provider: 'mock', attempts: 2 });
  assert.strictEqual(report.passAll, 0);
  assert.ok(report.passAt1CI.low <= report.passAt1 && report.passAt1CI.high > report.passAt1);
  assert.strictEqual(report.reliability.icc, null); // constant failures contain no variance
  // At n=2 attempts every Wilson CI is wider than 0.4 — all tasks are flaky by the width rule.
  assert.strictEqual(report.reliability.flakinessRate, 1);
  assert.deepEqual(report.reliability.variance, { between: 0, within: 0 });
});
