// Evaluation runner: golden suite + Phase 0 benchmark.
// Usage:
//   node eval/run.mjs                              # golden suite, mock provider
//   node eval/run.mjs --provider=groq --outcome    # golden suite, real provider, outcome-graded
//   node eval/run.mjs --benchmark                  # Phase 0 benchmark, mock provider
//   node eval/run.mjs --benchmark --provider=groq --attempts 3 --artifacts --trace
//                                                # Phase 0 benchmark, real provider, 3 attempts, artifacts + traces

// Load .env into process.env BEFORE any other import reads it (see lib/env.mjs).
import '../lib/env.mjs';
import { runGoldenSuite, summarizeGolden, renderEvalCard } from '../lib/evaluation/golden-suite.mjs';
import { runBenchmarkSuite, DEFAULT_BENCHMARK } from '../lib/evaluation/benchmark.mjs';
import { recordFailure } from '../lib/evaluation/failure-corpus.mjs';
import { artifactStore } from '../lib/evaluation/artifact-store.mjs';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const args = process.argv.slice(2);
let provider = 'mock';
let outcome = false;
let benchmark = false;
let attempts = 3;
let artifacts = false;
let trace = false;
let outDir = null;

for (const arg of args) {
  if (arg.startsWith('--provider=')) provider = arg.slice('--provider='.length);
  else if (arg === '--outcome') outcome = true;
  else if (arg === '--benchmark') benchmark = true;
  else if (arg.startsWith('--attempts=')) attempts = Math.max(1, Math.min(5, parseInt(arg.slice('--attempts='.length), 10) || 1));
  else if (arg === '--artifacts') artifacts = true;
  else if (arg === '--trace') trace = true;
  else if (arg.startsWith('--out=')) outDir = arg.slice('--out='.length);
  else if (arg === '--help' || arg === '-h') {
    console.log('Usage: node eval/run.mjs [--provider=<id>] [--outcome] [--benchmark] [--attempts=N] [--artifacts] [--trace] [--out=<dir>]');
    process.exit(0);
  }
}

async function main() {
  if (benchmark) {
    const report = await runBenchmarkSuite({ suite: DEFAULT_BENCHMARK, provider, attempts });
    try {
      // Record a failure per task only if EVERY attempt failed (honest pass@k:
      // a task solved on any attempt is not a failure).
      const byTask = new Map();
      for (const r of report.results ?? []) {
        if (!byTask.has(r.taskId)) byTask.set(r.taskId, []);
        byTask.get(r.taskId).push(r);
      }
      for (const [taskId, rs] of byTask) {
        if (!rs.some((r) => r.pass)) await recordFailure({ gate: 'benchmark', taskId, reason: (rs[0]?.reasons ?? []).join('; ') || 'benchmark failed (all attempts)', model: provider });
      }
    } catch { /* corpus recording is best-effort, never fails the eval */ }

    console.log(`\n# Benchmark Report — ${report.suiteId} v${report.suiteVersion}`);
    console.log(`Provider: ${report.provider} | Agent: ${report.agentId} | Attempts: ${report.attempts}`);
    console.log(`Total tasks: ${report.totalTasks} | Total runs: ${report.totalRuns}`);
    console.log(`pass@1: ${report.passAt1} | pass@3: ${report.passAt3}`);
    console.log(`Avg score: ${report.avgScore} | Total cost ms: ${report.totalCostMs}`);
    console.log('\nBy task:');
    for (const [taskId, stats] of Object.entries(report.byTask)) {
      console.log(`  ${taskId}: pass=${stats.passRate} (${stats.passes}/${stats.total}) avgScore=${stats.avgScore}`);
    }

    if (artifacts || trace) {
      const targetDir = outDir ?? 'data/eval-out';
      await mkdir(targetDir, { recursive: true });
      const outReport = report;
      if (artifacts) {
        // Embed artifact contents so the report is self-contained evidence
        // (names/sizes/hashes are also on each artifact entry by default).
        for (const r of outReport.results ?? []) {
          for (const a of r.artifacts ?? []) {
            a.content = await artifactStore.readArtifact(r.runId, a.name).catch(() => null);
          }
        }
      }
      if (trace) {
        // Per-run event traces, distinct from the summary report. (Span
        // traces via captureTrace are not attributed per run yet.)
        await mkdir(join(targetDir, 'traces'), { recursive: true });
        for (const r of outReport.results ?? []) {
          await writeFile(join(targetDir, 'traces', `${r.runId}.json`), JSON.stringify(r.events ?? [], null, 2));
        }
      }
      const reportPath = join(targetDir, `benchmark-${report.suiteId}-${Date.now()}.json`);
      await writeFile(reportPath, JSON.stringify(outReport, null, 2));
      console.log(`\nReport written to: ${reportPath}`);
    }

    const gatePass = attempts >= 3 ? report.passAt3 : report.passAt1;
    process.exit(gatePass < 0.5 ? 1 : 0);
  }

  const { traces, outcome: ranOutcome } = await runGoldenSuite({ provider, outcome });
  try {
    for (const r of ranOutcome?.results ?? []) {
      if (r && !r.pass) await recordFailure({ gate: 'golden-outcome', taskId: r.id ?? r.taskId ?? null, reason: (r.reasons ?? []).join('; ') || r.reason || 'outcome failed', model: provider });
    }
  } catch { /* best-effort */ }

  let totalCost = 0;
  for (const trace of traces) {
    const budgets = trace.events
      .filter((item) => item.event === 'budget')
      .map((item) => item.data?.snapshot?.used ?? {});
    for (const used of budgets) {
      totalCost += Number(used.cost ?? 0);
    }
  }

const card = summarizeGolden({
  provider,
  traces,
  outcome: ranOutcome.checked
    ? {
        checked: true,
        passed: ranOutcome.passed,
        total: ranOutcome.total,
        checkedExpectations: ranOutcome.total,
      }
    : null,
});

  console.log(renderEvalCard(card));

  if (ranOutcome && ranOutcome.checked) {
    console.log(`\npass@1: ${ranOutcome.passAt1} (${ranOutcome.passed}/${ranOutcome.total} missions graded)`);
    if (ranOutcome.byCategory) {
      console.log('\nBy category:');
      for (const [cat, result] of Object.entries(ranOutcome.byCategory)) {
        const pct = result.checked ? Number((result.passed / result.checked * 100).toFixed(1)) : 0;
        console.log(`  ${cat}: ${result.passed}/${result.checked} (${pct}%)`);
      }
    }
  }
  console.log(`\nTotal estimated cost: $${totalCost.toFixed(4)}`);
  console.log(`\n${card.fixtureCount} golden missions — ${card.verdict}`);

  process.exit(card.verdict === 'BROKEN' ? 1 : 0);
}

main().catch((err) => {
  console.error('Eval runner failed:', err);
  process.exit(1);
});
