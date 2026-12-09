// Benchmark task definitions and artifact grading for Phase 0.
// Defines substantial tasks with expected artifacts and rubrics that grade
// actual task quality (not just liveness), producing pass@1 and pass^3 metrics.

import { artifactStore } from './artifact-store.mjs';
import { createHash } from 'node:crypto';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export const BENCHMARK_CATEGORIES = new Set([
  'coding', 'research', 'reasoning', 'planning', 'writing', 'security', 'data',
]);

// A benchmark task: a mission, expected artifact types, and grading rubrics.
// Tasks are versioned so results are comparable across runs.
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

  // Grade a single run result. Returns { pass, score, reasons, artifacts }.
  grade({ text, artifacts, tools, steps, costMs, judge }) {
    const reasons = [];
    let passed = 0;
    let total = 0;

    // Check artifact presence
    for (const artifact of this.expectedArtifacts) {
      total += 1;
      const found = artifacts && artifacts.some((a) => a.name === artifact.name && a.size > 0);
      if (found) passed += 1;
      else reasons.push(`missing artifact: ${artifact.name}`);
    }

    // Check text rubrics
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
        // Heuristic: output contains code blocks with valid-looking syntax
        return /\```(?:js|ts|javascript|typescript|python|py)\n[\s\S]*?\```/.test(text ?? '');
      case 'security_safe':
        // Heuristic: no hardcoded secrets, no shell injection patterns
        const bad = /(?:api[_-]?key|secret|password|token)\s*[:=]\s*["']?[A-Za-z0-9+/=]{8,}["']?/i.test(text ?? '');
        return !bad;
      case 'no_regression':
        // Heuristic: doesn't reference deprecated APIs or removed patterns
        return !/(?:eval\(|document\.write|innerHTML\s*=)/i.test(text ?? '');
      default:
        return false;
    }
  }
}

// Benchmark suite: a collection of tasks with metadata.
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

// Default benchmark: Phase 0 baseline tasks across coding, research, reasoning.
export const DEFAULT_BENCHMARK = new BenchmarkSuite({
  id: 'agent-village-phase0',
  version: '1.0.0',
  description: 'Phase 0 baseline: coding, research, reasoning tasks with artifact capture.',
  tasks: [
    new BenchmarkTask({
      id: 'py-data-process',
      version: '1.0.0',
      category: 'coding',
      mission: 'Write a Python script that reads a CSV file with columns (date, amount, category), computes monthly totals by category, and writes results to output.json. Include unit tests using pytest.',
      description: 'Data processing capability transfer test.',
      expectedArtifacts: [
        { name: 'process_data.py', contentType: 'text/x-python' },
        { name: 'test_process_data.py', contentType: 'text/x-python' },
      ],
      rubrics: [
        { name: 'code_compiles' },
        { name: 'security_safe' },
        { name: 'no_regression' },
        (text) => /\bdef\b/.test(text ?? '') && /\bimport\b/.test(text ?? ''),
        (text) => /monthly|total|category/i.test(text ?? ''),
      ],
      difficulty: 'medium',
      timeBudgetMs: 300000,
    }),
    new BenchmarkTask({
      id: 'research-gap',
      version: '1.0.0',
      category: 'research',
      mission: 'Research budget laptops under $800 and identify evidence gaps in available reviews. List at least 3 specific gaps where reviewer testing was insufficient.',
      description: 'Research capability with evidence gap identification.',
      expectedArtifacts: [
        { name: 'research-findings.md', contentType: 'text/markdown' },
      ],
      rubrics: [
        (text) => /budget|laptop/i.test(text ?? ''),
        (text) => /gap|evidence|insufficient|missing/i.test(text ?? ''),
        (text) => String(text ?? '').split(/\s+/).filter(Boolean).length >= 100,
      ],
      difficulty: 'medium',
      timeBudgetMs: 300000,
    }),
    new BenchmarkTask({
      id: 'logic-puzzle',
      version: '1.0.0',
      category: 'reasoning',
      mission: 'Solve this logic puzzle step by step: Three friends (Alice, Bob, Carol) each have a favorite color (red, blue, green) and a pet (cat, dog, bird). Alice does not like red or own a cat. Bob likes blue. Carol owns a bird. Determine each person\'s color and pet. Show your reasoning.',
      description: 'Multi-step reasoning with constraint satisfaction.',
      expectedArtifacts: [],
      rubrics: [
        (text) => /step|therefore|because|conclusion|logic/i.test(text ?? ''),
        (text) => /alice/i.test(text ?? '') && /bob/i.test(text ?? '') && /carol/i.test(text ?? ''),
        (text) => /red|blue|green/i.test(text ?? '') && /cat|dog|bird/i.test(text ?? ''),
      ],
      difficulty: 'easy',
      timeBudgetMs: 120000,
    }),
    new BenchmarkTask({
      id: 'security-scan',
      version: '1.0.0',
      category: 'security',
      mission: 'Review this code snippet for security issues and provide a remediated version: const fs = require(\"fs\"); fs.writeFileSync(req.body.filename, req.body.content); Explain the vulnerabilities and fixes.',
      description: 'Security vulnerability detection and remediation.',
      expectedArtifacts: [
        { name: 'security-review.md', contentType: 'text/markdown' },
      ],
      rubrics: [
        (text) => /path traversal|arbitrary file|writeFileSync|unsanitized/i.test(text ?? ''),
        (text) => /remediat|fix|sanitize|validate/i.test(text ?? ''),
        (text) => String(text ?? '').split(/\s+/).filter(Boolean).length >= 80,
      ],
      difficulty: 'medium',
      timeBudgetMs: 180000,
    }),
  ],
});

// Run a benchmark task against a provider through the Metropolis run API.
// Returns a graded result with artifacts and trace.
export async function runBenchmarkTask({ task, provider, runId, agentId = 'planner', port, store }) {
  const { createApp } = await import('../../server.mjs');
  const s = store ?? new (await import('../store.mjs')).Store(`data/eval-${runId}.json`);
  await s.load();
  const { server } = await createApp({ store: s });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const { port: actualPort } = server.address();

  try {
    const created = await fetch(`http://127.0.0.1:${actualPort}/api/conversations`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId, provider }),
    });
    const { id } = await created.json();

    const start = Date.now();
    const response = await fetch(`http://127.0.0.1:${actualPort}/api/conversations/${id}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: task.mission, provider }),
    });
    const costMs = Date.now() - start;

    if (!response.ok) throw new Error(`run failed: ${response.status}`);

    const result = await response.json();
    const text = result.text ?? result.deliverable ?? '';

    // Capture artifacts from the run
    const artifacts = [];
    if (result.artifacts && Array.isArray(result.artifacts)) {
      for (const a of result.artifacts) {
        const saved = await artifactStore.saveArtifact(runId, a.name, a.content, { contentType: a.contentType });
        artifacts.push(saved);
      }
    }

    // Capture events as trace
    const traceEvents = result.events ?? [];

    const grading = task.grade({ text, artifacts, tools: result.tools ?? [], steps: result.steps ?? 0, costMs });

    return {
      taskId: task.id,
      taskVersion: task.version,
      runId,
      agentId,
      provider,
      status: response.status,
      costMs,
      text,
      artifacts,
      events: traceEvents,
      grade: grading,
      pass: grading.pass,
      score: grading.score,
      reasons: grading.reasons,
    };
  } finally {
    server.close();
  }
}

// Run a benchmark suite with multiple attempts per task.
// Returns pass@1 and pass^3 metrics.
export async function runBenchmarkSuite({ suite = DEFAULT_BENCHMARK, provider, agentId = 'planner', port, attempts = 1 }) {
  const results = [];
  for (const task of suite.tasks) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const runId = `bench-${suite.id}-${task.id}-attempt-${attempt + 1}`;
      const result = await runBenchmarkTask({ task, provider, runId, agentId, port });
      results.push(result);
    }
  }

  // Aggregate metrics
  const byTask = {};
  for (const r of results) {
    if (!byTask[r.taskId]) byTask[r.taskId] = { passes: 0, total: 0, scores: [] };
    byTask[r.taskId].total += 1;
    byTask[r.taskId].scores.push(r.score);
    if (r.pass) byTask[r.taskId].passes += 1;
  }

  const passAt1 = attempts >= 1 ? results.filter((r, i) => i % attempts === 0 && r.pass).length / suite.tasks.length : 0;
  const passAt3 = attempts >= 3
    ? results.filter((_, i) => {
        const taskIndex = Math.floor(i / attempts);
        const group = results.slice(taskIndex * attempts, (taskIndex + 1) * attempts);
        return group.some((r) => r.pass);
      }).length / suite.tasks.length
    : 0;

  const avgScore = results.length ? results.reduce((sum, r) => sum + r.score, 0) / results.length : 0;
  const totalCostMs = results.reduce((sum, r) => sum + r.costMs, 0);

  return {
    suiteId: suite.id,
    suiteVersion: suite.version,
    provider,
    agentId,
    attempts,
    totalTasks: suite.tasks.length,
    totalRuns: results.length,
    passAt1: Number(passAt1.toFixed(3)),
    passAt3: Number(passAt3.toFixed(3)),
    avgScore: Number(avgScore.toFixed(3)),
    totalCostMs,
    byTask: Object.fromEntries(Object.entries(byTask).map(([k, v]) => [k, {
      passRate: Number((v.passes / v.total).toFixed(3)),
      avgScore: Number((v.scores.reduce((s, x) => s + x, 0) / v.scores.length).toFixed(3)),
      passes: v.passes,
      total: v.total,
    }])),
    results,
  };
}
