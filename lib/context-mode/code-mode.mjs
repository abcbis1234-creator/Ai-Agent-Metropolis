// Code Mode sandbox — agents write scripts; only script PRINTED output enters
// context, and the script source + hash are recorded as evidence (replayable).
// Execution is process-isolated: fresh node child, scrubbed environment (no
// API keys inherited), hard timeout, capped output. Network/filesystem
// isolation is NOT provided — the security gate still decides what may run.

import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function scriptHash(source) {
  return sha256(String(source ?? ''));
}

export async function runScript(source, { input = null, timeoutMs = 10_000, maxOutput = 65_536, nodeBin = process.execPath } = {}) {
  const started = Date.now();
  const dir = await mkdtemp(join(tmpdir(), 'av-codemode-'));
  const file = join(dir, 'script.mjs');
  await writeFile(file, String(source ?? ''), 'utf8');
  const result = await new Promise((resolve) => {
    const env = { PATH: process.env.PATH ?? '', AV_INPUT_JSON: JSON.stringify(input ?? {}) };
    const child = spawn(nodeBin, [file], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let truncated = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.on('data', (c) => {
      const s = c.toString();
      if (out.length + s.length > maxOutput) { truncated = true; out = (out + s).slice(0, maxOutput); }
      else out += s;
    });
    child.stderr.resume();
    child.on('error', (e) => { clearTimeout(timer); resolve({ output: out, exitCode: null, timedOut, truncated, error: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ output: out, exitCode: code, timedOut, truncated, error: null }); });
  });
  await rm(dir, { recursive: true, force: true }).catch(() => {});
  return {
    ...result,
    scriptHash: scriptHash(source),
    outputHash: sha256(result.output),
    durationMs: Date.now() - started,
  };
}

export async function executeAndIndex(script, input, evidenceStore, { runId = 'unknown', source = 'code-mode', inlineCap = 2000, ...runOpts } = {}) {
  const r = await runScript(script, { input, ...runOpts });
  if (!evidenceStore || r.output.length <= inlineCap) {
    return { ...r, summary: r.output, evidenceId: null };
  }
  const indexed = await evidenceStore.indexEvidence({ runId, source: `${source}:${r.scriptHash.slice(0, 8)}`, text: r.output });
  return {
    ...r,
    summary: `${r.output.slice(0, 800)}\n… [${r.output.length} chars indexed as ${indexed.id}]`,
    evidenceId: indexed.id,
  };
}
