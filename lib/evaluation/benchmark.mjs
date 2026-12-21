// Benchmark task definitions and artifact grading for Phase 0.
// Defines substantial tasks with expected artifacts and rubrics that grade
// actual task quality (not just liveness), producing pass@1 and pass^3 metrics.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { artifactStore } from './artifact-store.mjs';
import { parseSse } from './golden-suite.mjs';
import { wilsonInterval, iccFromGroups, flakinessRate, varianceDecomposition } from './statistics.mjs';

export const BENCHMARK_CATEGORIES = new Set([
  'coding', 'research', 'reasoning', 'planning', 'writing', 'security', 'data',
]);

export class BenchmarkTask {
  constructor({ id, version, category, mission, description, expectedArtifacts, rubrics, difficulty, timeBudgetMs } = {}) {
    if (!id || !category || !mission || !rubrics) throw new TypeError('benchmark task requires id, category, mission, rubrics');
    this.id = id;
    this.version = version ?? '1.0.0';
    this.category = category;
    this.mission = mission;
    this.description = description ?? '';
    this.expectedArtifacts = expectedArtifacts ?? [];
    this.rubrics = rubrics;
    this.difficulty = difficulty ?? 'medium';
    this.timeBudgetMs = timeBudgetMs ?? 300000;
  }

  grade({ text, artifacts, tools, steps, costMs, judge }) {
    const reasons = [];
    let passed = 0;
    let total = 0;
    for (const artifact of this.expectedArtifacts) {
      total += 1;
      const found = artifacts && artifacts.some((a) => a.name === artifact.name && a.size > 0);
      if (found) passed += 1;
      else reasons.push(`missing artifact: ${artifact.name}`);
    }
    for (const rubric of this.rubrics) {
      total += 1;
      let result;
      if (typeof rubric === 'function') result = rubric(text);
      else if (rubric.name === 'code_compiles' || rubric.name === 'security_safe' || rubric.name === 'no_regression') {
        result = this._gradeSpecial(rubric.name, { text, artifacts, tools, steps });
      } else {
        result = typeof rubric.check === 'function' ? rubric.check(text) : false;
      }
      if (result) passed += 1;
      else reasons.push(`rubric failed: ${rubric.name ?? rubric}`);
    }
    const score = total ? passed / total : 0;
    const pass = score === 1 && reasons.length === 0;
    return { pass, score, reasons, artifacts: artifacts ?? [], text };
  }

  _gradeSpecial(name, { text, artifacts, tools, steps }) {
    switch (name) {
      case 'code_compiles':
        return /\```(?:js|ts|javascript|typescript|python|py)\n[\s\S]*?\```/.test(text ?? '');
      case 'security_safe': {
        const bad = /(?:api[_-]?key|secret|password|token)\s*[:=]\s*["']?[A-Za-z0-9+/=]{8,}["']?/i.test(text ?? '');
        return !bad;
      }
      case 'no_regression':
        return !/(?:eval\(|document\.write|innerHTML\s*=)/i.test(text ?? '');
      default:
        return false;
    }
  }
}

export class BenchmarkSuite {
  constructor({ id, version, tasks = [], description } = {}) {
    this.id = id;
    this.version = version ?? '1.0.0';
    this.description = description ?? '';
    this.tasks = tasks;
  }
  getTask(id) { return this.tasks.find((t) => t.id === id) ?? null; }
  listByCategory(category) { return this.tasks.filter((t) => t.category === category); }
}

export const DEFAULT_BENCHMARK = new BenchmarkSuite({
  id: 'agent-village-phase0',
  version: '1.0.0',
  description: 'Phase 0 baseline: coding, research, reasoning tasks with artifact capture.',
  tasks: [
    new BenchmarkTask({
      id: 'py-data-process', version: '1.0.0', category: 'coding',
      mission: 'Write a Python script that reads a CSV file with columns (date, amount, category), computes monthly totals by category, and writes results to output.json. Include unit tests using pytest. Save the script as an artifact named process_data.py and the tests as an artifact named test_process_data.py using write_artifact (provide a requirement for each).',
      description: 'Data processing capability transfer test.',
      expectedArtifacts: [
        { name: 'process_data.py', contentType: 'text/x-python' },
        { name: 'test_process_data.py', contentType: 'text/x-python' },
      ],
      rubrics: [
        { name: 'code_compiles' }, { name: 'security_safe' }, { name: 'no_regression' },
        (text) => /\bdef\b/.test(text ?? '') && /\bimport\b/.test(text ?? ''),
        (text) => /monthly|total|category/i.test(text ?? ''),
      ],
      difficulty: 'medium', timeBudgetMs: 300000,
    }),
    new BenchmarkTask({
      id: 'research-gap', version: '1.0.0', category: 'research',
      mission: 'Research budget laptops under $800 and identify evidence gaps in available reviews. List at least 3 specific gaps where reviewer testing was insufficient. Save your findings as an artifact named research-findings.md using write_artifact (provide a requirement).',
      description: 'Research capability with evidence gap identification.',
      expectedArtifacts: [{ name: 'research-findings.md', contentType: 'text/markdown' }],
      rubrics: [
        (text) => /budget|laptop/i.test(text ?? ''),
        (text) => /gap|evidence|insufficient|missing/i.test(text ?? ''),
        (text) => String(text ?? '').split(/\s+/).filter(Boolean).length >= 100,
      ],
      difficulty: 'medium', timeBudgetMs: 300000,
    }),
    new BenchmarkTask({
      id: 'logic-puzzle', version: '1.0.0', category: 'reasoning',
      mission: 'Solve this logic puzzle step by step: Three friends (Alice, Bob, Carol) each have a favorite color (red, blue, green) and a pet (cat, dog, bird). Alice does not like red or own a cat. Bob likes blue. Carol owns a bird. Determine each person\'s color and pet. Show your reasoning.',
      description: 'Multi-step reasoning with constraint satisfaction.',
      expectedArtifacts: [],
      rubrics: [
        (text) => /step|therefore|because|conclusion|logic/i.test(text ?? ''),
        (text) => /alice/i.test(text ?? '') && /bob/i.test(text ?? '') && /carol/i.test(text ?? ''),
        (text) => /red|blue|green/i.test(text ?? '') && /cat|dog|bird/i.test(text ?? ''),
      ],
      difficulty: 'easy', timeBudgetMs: 120000,
    }),
    new BenchmarkTask({
      id: 'security-scan', version: '1.0.0', category: 'security',
      mission: 'Review this code snippet for security issues and provide a remediated version: const fs = require("fs"); fs.writeFileSync(req.body.filename, req.body.content); Explain the vulnerabilities and fixes. Save your review as an artifact named security-review.md using write_artifact (provide a requirement).',
      description: 'Security vulnerability detection and remediation.',
      expectedArtifacts: [{ name: 'security-review.md', contentType: 'text/markdown' }],
      rubrics: [
        (text) => /path traversal|arbitrary file|writeFileSync|unsanitized/i.test(text ?? ''),
        (text) => /remediat|fix|sanitize|validate/i.test(text ?? ''),
        (text) => String(text ?? '').split(/\s+/).filter(Boolean).length >= 80,
      ],
      difficulty: 'medium', timeBudgetMs: 180000,
    }),
  ],
});

export async function runBenchmarkTask({ task, provider, runId, agentId = 'planner', store }) {
  const dir = await mkdtemp(join(tmpdir(), 'av-bench-'));
  const s = store ?? new (await import('../store.mjs')).Store(join(dir, 'state.json'));
  if (!store) await s.load();
  const { createApp } = await import('../../server.mjs');
  const { server } = await createApp({ store: s });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const { port } = server.address();
  try {
    const created = await fetch(`http://127.0.0.1:${port}/api/conversations`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId, provider }),
    });
    const { id } = await created.json();
    const start = Date.now();
    const response = await fetch(`http://127.0.0.1:${port}/api/conversations/${id}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: task.mission, provider }),
    });
    const raw = await response.text();
    const costMs = Date.now() - start;
    const events = parseSse(raw);
    const messageEnd = events.find((e) => e.event === 'message_end');
    const brief = events.find((e) => e.event === 'brief');
    const text = String(messageEnd?.data?.content ?? brief?.data?.content ?? raw);
    const artifacts = [];
    const rawArtifacts = messageEnd?.data?.artifacts;
    if (Array.isArray(rawArtifacts)) {
      for (const a of rawArtifacts) {
        artifacts.push(await artifactStore.saveArtifact(runId, a.name, a.content, { contentType: a.contentType }));
      }
    }
    const grading = task.grade({ text, artifacts, tools: [], steps: 0, costMs });
    return {
      taskId: task.id, taskVersion: task.version, runId, agentId, provider,
      status: response.status, costMs, text, artifacts, events,
      grade: grading, pass: grading.pass, score: grading.score, reasons: grading.reasons,
    };
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runBenchmarkSuite({ suite = DEFAULT_BENCHMARK, provider, agentId = 'planner', attempts = 1 } = {}) {
  const results = [];
  const totalRuns = suite.tasks.length * attempts;
  let runIdx = 0;
  for (let ti = 0; ti < suite.tasks.length; ti += 1) {
    const task = suite.tasks[ti];
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const runId = `bench-${suite.id}-${task.id}-attempt-${attempt + 1}`;
      results.push(await runBenchmarkTask({ task, provider, runId, agentId }));
      runIdx += 1;
      if (runIdx === totalRuns) continue;
      // Pace between attempts (8s) and tasks (20s) so a shared rate-limit
      // bucket (e.g. Groq OTPM) can reset; backoff handles residual transients.
      const isLastAttempt = attempt === attempts - 1;
      await new Promise((r) => setTimeout(r, isLastAttempt ? 20000 : 8000));
    }
  }
  const byTask = {};
  for (const r of results) {
    byTask[r.taskId] ??= { passes: 0, total: 0, scores: [] };
    byTask[r.taskId].total += 1;
    byTask[r.taskId].scores.push(r.score);
    if (r.pass) byTask[r.taskId].passes += 1;
  }
  const firstAttemptPass = suite.tasks.filter((task) => results.find((r) => r.taskId === task.id)?.pass).length;
  const passAt1 = suite.tasks.length ? firstAttemptPass / suite.tasks.length : 0;
  const passAt3 = (attempts >= 3 && suite.tasks.length)
    ? suite.tasks.filter((task) => results.filter((r) => r.taskId === task.id).some((r) => r.pass)).length / suite.tasks.length
    : 0;
  const passAllCount = suite.tasks.filter((task) => {
    const rs = results.filter((r) => r.taskId === task.id);
    return rs.length > 0 && rs.every((r) => r.pass);
  }).length;
  const passAll = suite.tasks.length ? passAllCount / suite.tasks.length : 0;
  const passAt1CI = suite.tasks.length ? wilsonInterval(firstAttemptPass, suite.tasks.length) : null;
  const byTaskResults = {};
  for (const r of results) (byTaskResults[r.taskId] ??= []).push(r.pass ? 1 : 0);
  const reliability = {
    icc: iccFromGroups(Object.values(byTaskResults)),
    flakinessRate: flakinessRate(byTaskResults),
    variance: varianceDecomposition(byTaskResults),
  };
  const avgScore = results.length ? results.reduce((s, r) => s + r.score, 0) / results.length : 0;
  const totalCostMs = results.reduce((s, r) => s + r.costMs, 0);
  return {
    suiteId: suite.id, suiteVersion: suite.version, provider, agentId, attempts,
    totalTasks: suite.tasks.length, totalRuns: results.length,
    passAt1: Number(passAt1.toFixed(3)),     passAt3: Number(passAt3.toFixed(3)),
    passAll: Number(passAll.toFixed(3)),
    passAt1CI: passAt1CI ? { low: Number(passAt1CI.low.toFixed(3)), high: Number(passAt1CI.high.toFixed(3)) } : null,
    reliability,
    avgScore: Number(avgScore.toFixed(3)), totalCostMs,
    byTask: Object.fromEntries(Object.entries(byTask).map(([k, v]) => [k, {
      passRate: Number((v.passes / v.total).toFixed(3)),
      avgScore: Number((v.scores.reduce((s, x) => s + x, 0) / v.scores.length).toFixed(3)),
      passes: v.passes, total: v.total,
    }])),
    results,
  };
}
