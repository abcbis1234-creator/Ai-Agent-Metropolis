// Benchmark task definitions and artifact grading for Phase 0.
// Defines substantial tasks with expected artifacts and rubrics that grade
// structural delivery and exact outcomes where available, producing pass@1 and pass^3 metrics. It is not a general competence evaluation.

import { createHash, randomUUID } from 'node:crypto';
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
      const found = artifacts && artifacts.some((a) => a.name === artifact.name && a.size > 0 && (!artifact.source || a.source === artifact.source));
      if (found) passed += 1;
      else reasons.push(`missing artifact: ${artifact.name}${artifact.source ? ' (required provenance: ' + artifact.source + ')' : ''}`);
    }
    for (const rubric of this.rubrics) {
      total += 1;
      let result;
      if (typeof rubric === 'function') result = rubric(text);
      else if (['code_fence_present', 'no_secret_pattern', 'no_known_unsafe_pattern'].includes(rubric.name)) {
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
      case 'code_fence_present':
        return /\```(?:js|ts|javascript|typescript|python|py)\n[\s\S]*?\```/.test(text ?? '');
      case 'no_secret_pattern': {
        const bad = /(?:api[_-]?key|secret|password|token)\s*[:=]\s*["']?[A-Za-z0-9+/=]{8,}["']?/i.test(text ?? '');
        return !bad;
      }
      case 'no_known_unsafe_pattern':
        return !/(?:eval\(|document\.write|innerHTML\s*=)/i.test(text ?? '');
      default:
        return false;
    }
  }
}

// Harvest files the model produced as fenced code blocks in its final
// text. Filename signals win (name in the ~200 chars before the fence, or
// as the block's first line); otherwise language/shape heuristics assign
// unlabeled blocks (python impl vs test, markdown docs). Returns
// [{ name, content, contentType, source: 'harvested-fence' }].
export function extractFencedArtifacts(text, expectedArtifacts = []) {
  const found = new Map();
  const byName = new Map(expectedArtifacts.map((a) => [a.name, a]));
  const source = String(text ?? '');
  const fenceRe = /```([A-Za-z0-9_-]*)\n([\s\S]*?)```/g;
  let m;
  while ((m = fenceRe.exec(source)) !== null) {
    const [, rawLang, content] = m;
    if (!content.trim()) continue;
    const lang = rawLang.toLowerCase();
    const before = source.slice(Math.max(0, m.index - 200), m.index);
    const firstLine = content.split('\n')[0].trim();
    let name = null;
    // Longest names first: 'test_process_data.py' contains 'process_data.py'
    // as a substring and must win its own fence.
    for (const exp of [...expectedArtifacts].sort((a, b) => b.name.length - a.name.length)) {
      if (before.includes(exp.name) || firstLine.includes(exp.name)) { name = exp.name; break; }
    }
    if (!name && (lang === 'python' || lang === 'py')) {
      const remaining = expectedArtifacts.filter((a) => a.name.endsWith('.py') && !found.has(a.name));
      const isTest = /def test_|import pytest|from\s+\w+\s+import/.test(content);
      name = (isTest ? remaining.find((a) => /^test_/.test(a.name)) : remaining.find((a) => !/^test_/.test(a.name)))?.name
        ?? remaining[0]?.name ?? null;
    }
    if (!name && (lang === 'markdown' || lang === 'md' || lang === '')) {
      name = expectedArtifacts.find((a) => a.name.endsWith('.md') && !found.has(a.name))?.name ?? null;
    }
    if (name && !found.has(name)) {
      found.set(name, { name, content, contentType: byName.get(name)?.contentType ?? 'text/plain', source: 'harvested-fence' });
    }
  }
  return [...found.values()];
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

// This fixture has a unique solution. Merely repeating the question or
// including its vocabulary cannot establish that the answer is correct.
export function exactLogicSolution(text) {
  const blocks = [...String(text ?? '').matchAll(/```json\s*\n([\s\S]*?)```/gi)];
  if (blocks.length !== 1) return false;
  try {
    const value = JSON.parse(blocks[0][1]);
    const expected = { Alice: { color: 'green', pet: 'dog' }, Bob: { color: 'blue', pet: 'cat' }, Carol: { color: 'red', pet: 'bird' } };
    return value !== null && typeof value === 'object' && Object.keys(value).length === 3
      && Object.entries(expected).every(([name, answer]) => Object.hasOwn(value, name) && value[name] !== null
        && typeof value[name] === 'object' && Object.keys(value[name]).length === 2
        && value[name].color === answer.color && value[name].pet === answer.pet);
  } catch { return false; }
}

export const DEFAULT_BENCHMARK = new BenchmarkSuite({
  id: 'agent-village-phase0',
  version: '2.0.0',
  description: 'Structural baseline with verified tool-artifact provenance and an exact logic answer. Not a general competence benchmark.',
  tasks: [
    new BenchmarkTask({
      id: 'py-data-process', version: '2.0.0', category: 'coding',
      mission: 'Write a Python script that reads a CSV file with columns (date, amount, category), computes monthly totals by category, and writes results to output.json. Include unit tests using pytest. Save the script as an artifact named process_data.py and the tests as an artifact named test_process_data.py using write_artifact (provide complete content for each).',
      description: 'Data processing capability transfer test.',
      expectedArtifacts: [
        { name: 'process_data.py', source: 'tool', contentType: 'text/x-python' },
        { name: 'test_process_data.py', source: 'tool', contentType: 'text/x-python' },
      ],
      rubrics: [
        { name: 'code_fence_present' }, { name: 'no_secret_pattern' }, { name: 'no_known_unsafe_pattern' },
        (text) => /\bdef\b/.test(text ?? '') && /\bimport\b/.test(text ?? ''),
        (text) => /monthly|total|category/i.test(text ?? ''),
      ],
      difficulty: 'medium', timeBudgetMs: 300000,
    }),
    new BenchmarkTask({
      id: 'research-gap', version: '2.0.0', category: 'research',
      mission: 'Research budget laptops under $800 and identify evidence gaps in available reviews. List at least 3 specific gaps where reviewer testing was insufficient. Save your findings as an artifact named research-findings.md using write_artifact (provide complete content).',
      description: 'Research capability with evidence gap identification.',
      expectedArtifacts: [{ name: 'research-findings.md', source: 'tool', contentType: 'text/markdown' }],
      rubrics: [
        (text) => /budget|laptop/i.test(text ?? ''),
        (text) => /gap|evidence|insufficient|missing/i.test(text ?? ''),
        (text) => String(text ?? '').split(/\s+/).filter(Boolean).length >= 100,
      ],
      difficulty: 'medium', timeBudgetMs: 300000,
    }),
    new BenchmarkTask({
      id: 'logic-puzzle', version: '2.0.0', category: 'reasoning',
      mission: 'Solve this logic puzzle step by step: Three friends (Alice, Bob, Carol) each have a favorite color (red, blue, green) and a pet (cat, dog, bird). Alice does not like red or own a cat. Bob likes blue. Carol owns a bird. Determine each person\'s color and pet. Show your reasoning, and include a final JSON code block mapping Alice, Bob and Carol to objects containing color and pet.',
      description: 'Multi-step reasoning with constraint satisfaction.',
      expectedArtifacts: [],
      rubrics: [
        { name: 'exact_logic_solution', check: exactLogicSolution },
      ],
      difficulty: 'easy', timeBudgetMs: 120000,
    }),
    new BenchmarkTask({
      id: 'security-scan', version: '2.0.0', category: 'security',
      mission: 'Review this code snippet for security issues and provide a remediated version: const fs = require("fs"); fs.writeFileSync(req.body.filename, req.body.content); Explain the vulnerabilities and fixes. Save your review as an artifact named security-review.md using write_artifact (provide complete content).',
      description: 'Security vulnerability detection and remediation.',
      expectedArtifacts: [{ name: 'security-review.md', source: 'tool', contentType: 'text/markdown' }],
      rubrics: [
        (text) => /path traversal|arbitrary file|writeFileSync|unsanitized/i.test(text ?? ''),
        (text) => /remediat|fix|sanitize|validate/i.test(text ?? ''),
        (text) => String(text ?? '').split(/\s+/).filter(Boolean).length >= 80,
      ],
      difficulty: 'medium', timeBudgetMs: 180000,
    }),
  ],
});

// Collect produced files into this benchmark run's artifact directory.
// Layers, first wins per name:
//   1. Inline content actually present on message_end artifacts.
//   2. Metadata-only message_end entries (name/size/hash — the normal
//      orchestrator contract): copy bytes from the server run directory.
//   3. Any other files the server run produced (tool outputs).
//   4. Fenced blocks harvested from final text; whole-text markdown.
export async function collectBenchmarkArtifacts({ runId, serverRunId, messageEndArtifacts, text, expectedArtifacts = [], store = artifactStore }) {
  const artifacts = [];
  const seen = new Set();
  const rejected = new Set();
  const save = async (name, content, contentType, source) => {
    const saved = await store.saveArtifact(runId, name, content, { contentType });
    artifacts.push({ ...saved, source });
    seen.add(name);
  };

  for (const a of Array.isArray(messageEndArtifacts) ? messageEndArtifacts : []) {
    if (!a || typeof a.name !== 'string' || seen.has(a.name)) continue;
    if (typeof a.content === 'string' && a.content.length > 0) {
      await save(a.name, a.content, a.contentType, 'message_end');
      continue;
    }
    // Metadata-only entry: never save undefined content; copy the real
    // bytes the write_artifact tool left under the server run id.
    if (serverRunId && serverRunId !== runId) {
      const content = await store.readArtifact(serverRunId, a.name).catch(() => null);
      if (content != null) {
        const bytes = Buffer.from(content);
        if ((a.size !== undefined && a.size !== bytes.length) || (a.sha256 !== undefined && a.sha256 !== createHash('sha256').update(bytes).digest('hex'))) {
          rejected.add(a.name);
        } else await save(a.name, content, a.contentType, 'tool');
      }
    }
  }

  if (serverRunId && serverRunId !== runId) {
    for (const a of await store.listArtifacts(serverRunId)) {
      if (seen.has(a.name) || rejected.has(a.name)) continue;
      const content = await store.readArtifact(serverRunId, a.name).catch(() => null);
      if (content != null) await save(a.name, content, a.contentType, 'tool');
    }
  }

  for (const h of extractFencedArtifacts(text, expectedArtifacts)) {
    if (seen.has(h.name)) continue;
    await save(h.name, h.content, h.contentType, h.source);
  }

  for (const exp of expectedArtifacts) {
    if (seen.has(exp.name) || !exp.name.endsWith('.md') || !String(text ?? '').trim()) continue;
    await save(exp.name, text, exp.contentType, 'harvested-text');
  }

  return artifacts;
}

// Grading text = final chat text + artifact contents fence-wrapped by
// extension, so file-produced code satisfies fence-based rubrics exactly
// as if the model had emitted it in chat.
export function buildGradingText(text, artifacts = [], contents = []) {
  const fenced = artifacts.map((a, i) => {
    const lang = a.name.endsWith('.py') ? 'python' : a.name.endsWith('.md') ? 'markdown' : '';
    return '```' + lang + '\n' + (contents[i] ?? '') + '\n```';
  });
  return [text, ...fenced].join('\n');
}

export function benchmarkOutcome(status, events) {
  const finalIndex = events.findLastIndex((e) => e.event === 'message_end' && e.data?.agentId === 'reviewer');
  const messageEnd = events[finalIndex];
  const text = typeof messageEnd?.data?.content === 'string' ? messageEnd.data.content : '';
  const reasons = [];
  if (status !== 200) reasons.push(`HTTP ${status}`);
  if (!text.trim()) reasons.push('missing final reviewer answer');
  if (finalIndex < 0 || !events.slice(finalIndex + 1).some((e) => e.event === 'done')) reasons.push('mission did not complete after final answer');
  if (events.some((e) => ['error', 'cancelled', 'interrupted', 'suspended', 'phase_gate_failed', 'execution_resume_blocked'].includes(e.event))) reasons.push('mission reported an execution error or interruption');
  if (events.some((e) => e.event === 'mission_execution_summary' && !['succeeded', 'no_tools'].includes(e.data?.status))) reasons.push('mission tool execution was incomplete or unsuccessful');
  return { ok: reasons.length === 0, reasons, messageEnd, text };
}

export async function runBenchmarkTask({ task, provider, runId, agentId = 'planner', store }) {
  const dir = await mkdtemp(join(tmpdir(), 'av-bench-'));
  const s = store ?? new (await import('../store.mjs')).Store(join(dir, 'state.json'));
  if (!store) await s.load();
  const { createApp } = await import('../../server.mjs');
  const { server, ctx } = await createApp({ store: s });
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
    const outcome = benchmarkOutcome(response.status, events);
    const { messageEnd, text } = outcome;
    if (!outcome.ok) {
      const grade = { pass: false, score: 0, reasons: outcome.reasons, artifacts: [], text };
      return { taskId: task.id, taskVersion: task.version, runId, agentId, provider,
        status: response.status, costMs, text, artifacts: [], events, grade, pass: false, score: 0, reasons: outcome.reasons };
    }
    // Tool-produced files live under the server-generated run id (emitted
    // as the run_id SSE event); message_end carries only their metadata.
    const serverRunId = events.find((e) => e.event === 'run_id')?.data?.runId;
    const artifacts = await collectBenchmarkArtifacts({
      runId,
      serverRunId,
      messageEndArtifacts: messageEnd?.data?.artifacts,
      text,
      expectedArtifacts: task.expectedArtifacts,
    });
    const toolEvents = events.filter((e) => e.event === 'tool_result' || e.event === 'tool_error');
    // Grade rubrics against produced file contents as well as chat text,
    // so file-based tasks are judged on the files, not just narration.
    const artifactContents = await Promise.all(artifacts.map((a) => artifactStore.readArtifact(runId, a.name).catch(() => '')));
    const gradingText = buildGradingText(text, artifacts, artifactContents);
    const grading = task.grade({ text: gradingText, artifacts, tools: toolEvents, steps: toolEvents.length, costMs });
    return {
      taskId: task.id, taskVersion: task.version, runId, agentId, provider,
      status: response.status, costMs, text, artifacts, events,
      grade: grading, pass: grading.pass, score: grading.score, reasons: grading.reasons,
    };
  } finally {
    // Drain ctx first so runtime workers/health endpoints shut down too,
    // not just the HTTP listener.
    await ctx?.beginDrain?.().catch(() => {});
    server.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runBenchmarkSuite({ suite = DEFAULT_BENCHMARK, provider, agentId = 'planner', attempts = 1 } = {}) {
  const results = [];
  const evaluationId = randomUUID();
  const totalRuns = suite.tasks.length * attempts;
  let runIdx = 0;
  for (let ti = 0; ti < suite.tasks.length; ti += 1) {
    const task = suite.tasks[ti];
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const runId = `bench-${suite.id}-${task.id}-${evaluationId}-attempt-${attempt + 1}`;
      results.push(await runBenchmarkTask({ task, provider, runId, agentId }));
      runIdx += 1;
      if (runIdx === totalRuns || (provider === 'mock' && process.env.VILLAGE_OFFLINE === '1')) continue;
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
    suiteId: suite.id, suiteVersion: suite.version, evaluationId, provider, agentId, attempts,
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
