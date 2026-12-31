#!/usr/bin/env node
// Explicit CLI only: no auto-execution, live provider, or capability promotion.
import { readFile, stat } from 'node:fs/promises';
import { auditGroundTruth, loadGroundTruthSuite, promptPacket, parseExactJson, scoreGroundTruthSubmission, compareGroundTruthSubmissions } from '../lib/evaluation/ground-truth.mjs';

function usage() {
  console.log([
    'npm run eval:ground-truth -- audit',
    'npm run eval:ground-truth -- mock [--split=development|frozen]',
    'npm run eval:ground-truth -- prompts [--split=development|frozen]',
    'npm run eval:ground-truth -- score <submission.json> [--split=development|frozen]',
    'npm run eval:ground-truth -- compare <baseline.json> <candidate.json> [--split=development|frozen]',
    'npm run eval:ground-truth -- runtime-control',
    'Only mock mode executes the local agent pipeline. Prompts and external scoring are answer-only. No live model calls.',
  ].join('\n'));
}

async function readSubmission(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > 64 * 1024) throw Error('submission must be a regular JSON file up to 64 KiB');
  return parseExactJson(await readFile(path, 'utf8'), { allowFence: false });
}

async function main() {
  const [mode = 'audit', ...args] = process.argv.slice(2);
  if (['--help', '-h'].includes(mode)) { usage(); return; }
  const splitFlags = args.filter((arg) => arg.startsWith('--split='));
  if (splitFlags.length > 1) throw Error('one split flag allowed');
  const split = splitFlags[0]?.slice(8) ?? 'development';
  if (!['development', 'frozen'].includes(split)) throw Error('invalid split');
  const positional = args.filter((arg) => !arg.startsWith('--split='));
  const requiredArgs = mode === 'score' ? 1 : mode === 'compare' ? 2 : 0;
  if (positional.length !== requiredArgs) throw Error('invalid CLI arguments');
  let report;
  if (mode === 'audit') {
    report = await auditGroundTruth();
    if (report.passed !== report.total) process.exitCode = 1;
  } else if (mode === 'mock' || mode === 'runtime-control') {
    const { runIsolatedGroundTruth } = await import('./ground-truth-runtime.mjs');
    report = await runIsolatedGroundTruth({ split, control: mode === 'runtime-control' });
    if (mode === 'runtime-control' && report.passed !== report.total) process.exitCode = 1;
    // A mock score of zero is a measured capability failure, not a software
    // crash. Audit/control failures, malformed inputs and failed isolation
    // are nonzero exits; model correctness is represented in the report.
  } else if (['prompts', 'score', 'compare'].includes(mode)) {
    const suite = await loadGroundTruthSuite({ split, selection: 'answer' });
    if (mode === 'prompts') report = promptPacket(suite);
    else if (mode === 'score') report = scoreGroundTruthSubmission(suite, await readSubmission(positional[0]));
    else report = compareGroundTruthSubmissions(suite, await readSubmission(positional[0]), await readSubmission(positional[1]));
  } else throw Error('unknown mode; use --help');
  console.log(JSON.stringify(report, null, 2));
}
main().catch((error) => { console.error('Ground-truth evaluation failed:', error.message); process.exitCode = 1; });
