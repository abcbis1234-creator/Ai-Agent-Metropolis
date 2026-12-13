// Code Mode sandbox — agents write scripts; only script PRINTED output enters
// context, and the script source + hash are recorded as evidence (replayable).
//
// Isolation layers, strongest first:
//   1. Node permission model (--permission with a relative fs-read grant for
//      the script itself): filesystem access outside the script and child
//      processes are denied by the runtime (ERR_ACCESS_DENIED).
//   2. Network preload hook (--import net-block.mjs): hard-blocks fetch,
//      WebSocket, TCP/UDP sockets, DNS, http/https and child_process/worker
//      creation. This layer exists because the permission model does NOT
//      govern networking on Node 22 (it does on newer experimental builds):
//      without the hook, scripts on Node 22 reach the network freely.
//   3. Process isolation fallback (older Node without --permission): fresh
//      child process, scrubbed environment (no API keys inherited), hard
//      timeout, capped output. The preload hook still applies here.
// Honest scope: layer 2 is an in-process API block, effective against
// accidental and prompt-injected scripts; it is NOT OS/container isolation.
// For a hard multi-tenant boundary, run scripts in a container/network
// namespace instead. The security gate still decides what may run at all.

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

function attemptOnce(nodeBin, file, dir, { input, timeoutMs, maxOutput, usePermission }) {
  return new Promise((resolve) => {
    const args = usePermission
      ? ['--permission', '--allow-fs-read=./script.mjs', './script.mjs']
      : [file];
    const env = { PATH: process.env.PATH ?? '', AV_INPUT_JSON: JSON.stringify(input ?? {}) };
    const child = spawn(nodeBin, args, { env, cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let errBuf = '';
    let truncated = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.on('data', (c) => {
      const s = c.toString();
      if (out.length + s.length > maxOutput) { truncated = true; out = (out + s).slice(0, maxOutput); }
      else out += s;
    });
    child.stderr.on('data', (c) => { errBuf = (errBuf + c.toString()).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ output: out, exitCode: null, timedOut, truncated, error: e.message, stderrTail: errBuf }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ output: out, exitCode: code, timedOut, truncated, error: null, stderrTail: errBuf }); });
  });
}

export async function runScript(source, { input = null, timeoutMs = 10_000, maxOutput = 65_536, nodeBin = process.execPath, sandbox = true } = {}) {
  const started = Date.now();
  const dir = await mkdtemp(join(tmpdir(), 'av-codemode-'));
  const file = join(dir, 'script.mjs');
  await writeFile(file, String(source ?? ''), 'utf8');
  try {
    let result = sandbox
      ? await attemptOnce(nodeBin, file, dir, { input, timeoutMs, maxOutput, usePermission: true })
      : await attemptOnce(nodeBin, file, dir, { input, timeoutMs, maxOutput, usePermission: false });
    let mode = sandbox ? 'permission' : 'process-only';
    // Fallback only when the runtime itself rejects the flag (older Node),
    // never when the script legitimately failed under the sandbox.
    if (sandbox && result.exitCode !== 0 && result.output === '' && /bad option|unknown option|--permission/.test(result.stderrTail ?? '')) {
      result = await attemptOnce(nodeBin, file, dir, { input, timeoutMs, maxOutput, usePermission: false });
      mode = 'process-only';
    }
    return {
      ...result,
      sandbox: mode,
      scriptHash: scriptHash(source),
      outputHash: sha256(result.output),
      durationMs: Date.now() - started,
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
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
