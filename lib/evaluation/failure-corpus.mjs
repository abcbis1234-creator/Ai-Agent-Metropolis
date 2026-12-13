// Failure corpus — taxonomy of gate rejections (the moat: every rejection
// records WHY, building a corpus of agent failure modes no competitor has).
// Append-only JSONL; best-effort recording never fails the caller.

import { appendFile, readFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_CORPUS_PATH = join(ROOT, 'data', 'failure-corpus.jsonl');

export function classifyFailureReason(reason = '') {
  const r = String(reason).toLowerCase();
  if (r.includes('missing artifact')) return 'missing_artifact';
  if (r.includes('budget_exceeded')) return 'budget_exceeded';
  if (r.includes('verification_blocked') || r.includes('failed mechanical verification')) return 'verification_blocked';
  if (r.includes('denied') || r.includes('security')) return 'security_gate';
  if (r.includes('rate') || r.includes('429')) return 'rate_limit';
  if (r.includes('timeout') || r.includes('timed out')) return 'timeout';
  if (r.includes('rubric')) return 'rubric_failed';
  return 'other';
}

export async function recordFailure({ gate, taskId, reason, model }, path = DEFAULT_CORPUS_PATH) {
  const entry = {
    version: 'failure-corpus-v1',
    ts: new Date().toISOString(),
    gate: gate ?? 'unknown',
    taskId: taskId ?? null,
    reason: String(reason ?? ''),
    category: classifyFailureReason(reason),
    model: model ?? null,
  };
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, JSON.stringify(entry) + '\n', 'utf8');
  return entry;
}

export async function summarizeCorpus(path = DEFAULT_CORPUS_PATH) {
  let rows = [];
  try {
    rows = (await readFile(path, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch { rows = []; }
  const byCategory = {};
  const byGate = {};
  for (const r of rows) {
    byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    byGate[r.gate] = (byGate[r.gate] ?? 0) + 1;
  }
  return { total: rows.length, byCategory, byGate };
}
