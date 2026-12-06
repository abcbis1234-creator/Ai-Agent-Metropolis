#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store } from '../lib/store.mjs';
import { TraceGate } from '../lib/training/trace-gate.mjs';
import { verify as verifyToolResults } from '../lib/verifier.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_STATE_FILE = join(ROOT, 'data', 'state.json');
const DEFAULT_DATASET_DIR = join(ROOT, 'data', 'dataset');

function parseHoldout(value) {
  const holdout = Number(value ?? 0.2);
  if (!Number.isFinite(holdout) || holdout < 0 || holdout > 1) {
    throw new TypeError('--holdout must be a number between 0 and 1');
  }
  return holdout;
}

function parseArgs(argv) {
  const options = { holdout: 0.2, stateFile: process.env.DATA_STATE_FILE || DEFAULT_STATE_FILE, outputDir: DEFAULT_DATASET_DIR };
  for (const arg of argv) {
    if (arg.startsWith('--holdout=')) options.holdout = parseHoldout(arg.slice('--holdout='.length));
    else if (arg.startsWith('--state=')) options.stateFile = resolve(arg.slice('--state='.length));
    else if (arg.startsWith('--output=')) options.outputDir = resolve(arg.slice('--output='.length));
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new TypeError(`unknown argument: ${arg}`);
  }
  options.holdout = parseHoldout(options.holdout);
  return options;
}

function usage() {
  return 'Usage: node scripts/export-dataset.mjs [--holdout=0.2] [--state=data/state.json] [--output=data/dataset]';
}

function eventValue(events, types, key) {
  const event = events.find((item) => types.has(item.type));
  return event?.[key] ?? event?.payload?.[key] ?? null;
}

function verifierFor(run, events) {
  return {
    verify: async ({ runId, executionRecord }) => {
      const persistedPassed = run.verification?.passed === true
        || eventValue(events, new Set(['verification', 'verify_result']), 'passed') === true;
      const start = events.find((event) => event.type === 'start');
      const toolResults = executionRecord.map((entry) => ({
        tool: entry.tool,
        args: entry.args,
        ok: entry.kind === 'tool_result',
        result: entry.kind === 'tool_result' ? entry.outcome : undefined,
        error: entry.kind === 'tool_result' ? undefined : entry.outcome,
      }));
      const verification = verifyToolResults({ message: start?.task ?? run.mission ?? '', toolResults });
      const passed = persistedPassed && verification.severity !== 'fail';
      return passed
        ? {
            passed: true,
            checks: ['orchestration-verifier', ...(run.verification?.checks ?? [])],
            verifierVersion: 'orchestration-verifier/1',
            severity: verification.severity,
            findings: verification.findings,
          }
        : {
            passed: false,
            reason: !persistedPassed
              ? `run ${runId} has no explicit passed verifier evidence`
              : `orchestration verifier severity: ${verification.severity}`,
            severity: verification.severity,
            findings: verification.findings,
          };
    },
  };
}

function gateInputFor(run, events) {
  const teacher = run.teacher ?? { provider: run.teacherProvider, model: run.teacherModel };
  const license = run.licenseReceipt ?? run.license;
  const teacherProse = run.teacherProse
    ?? eventValue(events, new Set(['teacher_prose', 'teacherProse']), 'content')
    ?? eventValue(events, new Set(['teacher_prose', 'teacherProse']), 'text');
  return { teacher, license, teacherProse };
}

function isHoldout(runId, holdout) {
  if (holdout <= 0) return false;
  if (holdout >= 1) return true;
  const hex = createHash('sha256').update(runId).digest('hex');
  return Number.parseInt(hex[0], 16) < holdout * 16;
}

/**
 * Export eligible persisted runs through TraceGate.
 * No teacher inference occurs here: teacher prose must already be persisted.
 */
export async function exportDataset({
  store,
  gate = null,
  holdout = 0.2,
  outputDir = DEFAULT_DATASET_DIR,
  logger = console,
} = {}) {
  const normalizedHoldout = parseHoldout(holdout);
  if (!store || typeof store.listRuns !== 'function' || typeof store.listEvents !== 'function') {
    throw new TypeError('store.listRuns and store.listEvents are required');
  }
  const traceGate = gate ?? null;
  if (traceGate && typeof traceGate.gate !== 'function') throw new TypeError('gate.gate is required');

  await mkdir(outputDir, { recursive: true });
  const trainPath = join(outputDir, 'train.jsonl');
  const holdoutPath = join(outputDir, 'holdout.jsonl');
  const train = [];
  const holdoutRecords = [];
  let rejected = 0;
  const runs = store.listRuns();

  for (const run of runs) {
    const runId = typeof run?.id === 'string' ? run.id : null;
    if (!runId) {
      rejected++;
      logger.error?.('Rejected run without an id');
      continue;
    }
    const events = store.listEvents(runId);
    const input = gateInputFor(run, events);
    const runGate = traceGate ?? new TraceGate({ verifier: verifierFor(run, events) });
    const result = await runGate.gate({
      runId,
      events,
      teacher: input.teacher,
      license: input.license,
      askTeacher: async () => input.teacherProse ?? '',
    });
    if (!result.allowed) {
      rejected++;
      logger.error?.(`Rejected ${runId}: ${result.reason}`);
      continue;
    }
    if (isHoldout(runId, normalizedHoldout)) holdoutRecords.push(result.record);
    else train.push(result.record);
  }

  await writeFile(trainPath, train.map((record) => JSON.stringify(record)).join('\n') + (train.length ? '\n' : ''), 'utf8');
  await writeFile(holdoutPath, holdoutRecords.map((record) => JSON.stringify(record)).join('\n') + (holdoutRecords.length ? '\n' : ''), 'utf8');
  return {
    total: runs.length,
    exported: train.length + holdoutRecords.length,
    rejected,
    train: train.length,
    holdout: holdoutRecords.length,
    trainPath,
    holdoutPath,
  };
}

export function formatSummary(summary) {
  return [
    `Total runs: ${summary.total}`,
    `Exported: ${summary.exported}`,
    `Rejected: ${summary.rejected}`,
    `Train: ${summary.train}`,
    `Holdout: ${summary.holdout}`,
  ].join('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }
  const store = await new Store(options.stateFile).load();
  const summary = await exportDataset({ store, holdout: options.holdout, outputDir: options.outputDir });
  console.log(formatSummary(summary));
  if (summary.rejected > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    console.error(usage());
    process.exitCode = 1;
  });
}
