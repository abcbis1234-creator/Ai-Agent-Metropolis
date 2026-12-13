// Decision journal — append-only log of security/governance decisions.
// Every gate decision (allow/deny/quarantine/approval) is recorded with its
// rule, tool, actor, and session. Exportable as JSONL or CSV for auditors.
// Best-effort by design: journaling never blocks the gate it records.

import { appendFile, readFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_JOURNAL_PATH = join(ROOT, 'data', 'decision-journal.jsonl');

export async function recordDecision(entry, path = DEFAULT_JOURNAL_PATH) {
  const row = {
    ts: new Date().toISOString(),
    decision: entry.decision ?? null,
    rule: entry.rule ?? null,
    tool: entry.tool ?? null,
    program: entry.program ?? 'security-gate',
    host: entry.host ?? 'local',
    project: entry.project ?? 'metropolis',
    session: entry.session ?? entry.runId ?? null,
    actor: entry.actor ?? null,
    reason: entry.reason ?? null,
  };
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, JSON.stringify(row) + '\n', 'utf8');
  return row;
}

export async function readDecisions(path = DEFAULT_JOURNAL_PATH) {
  try {
    const raw = await readFile(path, 'utf8');
    return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch { return []; }
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function decisionsToCsv(rows = []) {
  const header = 'ts,decision,rule,tool,program,host,project,session,actor,reason';
  const lines = rows.map((r) => [r.ts, r.decision, r.rule, r.tool, r.program, r.host, r.project, r.session, r.actor, r.reason].map(csvCell).join(','));
  return [header, ...lines].join('\n') + '\n';
}
