// Code Mode sandbox — agents write scripts; only script PRINTED output enters
// context, and the script source + hash are recorded as evidence (replayable).
//
// Isolation layers, strongest first:
//   1. Node permission model (--permission with a relative fs-read grant for
//      the script itself): filesystem access outside the script and child
//      processes are denied by the runtime (ERR_ACCESS_DENIED) on every
//      supported Node. Network is denied by the runtime only on newer Node
//      (the permission model gained --allow-net after Node 22, which CI
//      pins); on Node 22 the runtime does not govern network at all, so a
//      --import preload (block-net.mjs, written next to the script) replaces
//      fetch and the net/http/https/tls/dns/dgram entry points with
//      ERR_ACCESS_DENIED, and also blocks WebSocket construction and
//      child_process/worker creation (already runtime-denied under
//      --permission; the preload covers the process-only fallback), then
//      calls syncBuiltinESMExports() so named ESM
//      imports (import { connect } from 'node:net') see the replacements
//      too instead of the originals. That preload is defence-in-depth
//      against
//      accidental or prompt-injected egress, not an OS boundary: a script
//      that finds an unpatched primitive bypasses it, which is why the
//      security gate still decides what may run at all.
//   2. Process isolation fallback (older Node without --permission): fresh
//      child process, scrubbed environment (no API keys inherited), the same
//      network preload, hard timeout, capped output.
// This isolates accidents and prompt-injected scripts from the host process;
// the security gate still decides what may run at all.

import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Preloaded before the user script (see header). Blocks the common network
// entry points with the same ERR_ACCESS_DENIED code the permission model
// uses, so callers cannot tell (or care) which layer refused.
const BLOCK_NET_SOURCE = `
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import dgram from 'node:dgram';
import tls from 'node:tls';
import childProcess from 'node:child_process';
import workerThreads from 'node:worker_threads';
import module from 'node:module';
const denied = () => { const e = new Error('network access is blocked in the code-mode sandbox'); e.code = 'ERR_ACCESS_DENIED'; return e; };
// Patch each entry point independently: if a Node version ever freezes a
// builtin export, a failed patch must not crash the preload (and the
// sandbox test will fail loudly instead of the script silently passing).
const patch = (fn) => { try { fn(); } catch { /* surfaced by sandbox tests */ } };
patch(() => { globalThis.fetch = () => Promise.reject(denied()); });
patch(() => { net.connect = net.createConnection = () => { throw denied(); }; });
patch(() => { if (net.Socket) net.Socket.prototype.connect = function () { throw denied(); }; });
patch(() => { http.request = http.get = () => { throw denied(); }; });
patch(() => { https.request = https.get = () => { throw denied(); }; });
patch(() => { tls.connect = () => { throw denied(); }; });
patch(() => { dgram.createSocket = () => { throw denied(); }; });
patch(() => {
  dns.lookup = (host, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    if (cb) { queueMicrotask(() => cb(denied())); return; }
    throw denied();
  };
});
patch(() => { globalThis.WebSocket = class { constructor() { throw denied(); } }; });
patch(() => {
  childProcess.spawn = childProcess.spawnSync = childProcess.exec = childProcess.execSync
    = childProcess.execFile = childProcess.execFileSync = childProcess.fork = () => { throw denied(); };
});
patch(() => { workerThreads.Worker = class { constructor() { throw denied(); } }; });
// Mutating a builtin's default-export object does NOT update its named ESM
// exports (import { connect } from 'node:net' would keep the original), so
// re-sync them or named imports bypass every patch above.
patch(() => { module.syncBuiltinESMExports?.(); });
`;

export function scriptHash(source) {
  return sha256(String(source ?? ''));
}

function attemptOnce(nodeBin, file, dir, { input, timeoutMs, maxOutput, usePermission, blockNet }) {
  return new Promise((resolve) => {
    const args = usePermission
      ? ['--permission', '--allow-fs-read=./script.mjs',
         ...(blockNet ? ['--allow-fs-read=./block-net.mjs', '--import', './block-net.mjs'] : []),
         './script.mjs']
      : blockNet
        ? ['--import', join(dir, 'block-net.mjs'), file]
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
  await writeFile(join(dir, 'block-net.mjs'), BLOCK_NET_SOURCE, 'utf8');
  try {
    let result = sandbox
      ? await attemptOnce(nodeBin, file, dir, { input, timeoutMs, maxOutput, usePermission: true, blockNet: true })
      : await attemptOnce(nodeBin, file, dir, { input, timeoutMs, maxOutput, usePermission: false, blockNet: false });
    let mode = sandbox ? 'permission' : 'process-only';
    // Fallback only when the runtime itself rejects the flag (older Node),
    // never when the script legitimately failed under the sandbox.
    if (sandbox && result.exitCode !== 0 && result.output === '' && /bad option|unknown option|--permission/.test(result.stderrTail ?? '')) {
      result = await attemptOnce(nodeBin, file, dir, { input, timeoutMs, maxOutput, usePermission: false, blockNet: true });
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
