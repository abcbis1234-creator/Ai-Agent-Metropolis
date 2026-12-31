// Minimal .env loader (zero dependencies; Node's --env-file errors when the
// file is absent, which would break first-run startup).
//
// Behaviour:
//   - Missing file is a no-op (returns { loaded: [], missing: true }).
//   - Variables already set in the real environment win; .env never
//     overrides them (standard dotenv semantics).
//   - Values are never logged or returned beyond the target env object;
//     loadEnv reports only the key names it set.
//
// Entrypoints (server.mjs, bin/*.mjs) import this module FIRST so that
// variables are in process.env before any other module reads them at
// import time. The auto-load at the bottom runs exactly once.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

// Parse .env text into a plain { KEY: value } object. Supports blank lines,
// `#` comments, an optional `export ` prefix, single/double-quoted values,
// and trailing inline comments on unquoted values. Malformed lines are
// skipped rather than throwing, matching dotenv's tolerant behaviour.
export function parseEnv(content) {
  const out = {};
  for (const rawLine of String(content ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    let value = rawValue.trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1).replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      const commentAt = value.indexOf(' #');
      if (commentAt !== -1) value = value.slice(0, commentAt).trim();
    }
    out[key] = value;
  }
  return out;
}

// Load one .env file into `env` (default process.env) without overriding
// keys that are already set. Returns { path, loaded, skipped, missing }.
export function loadEnv({ path, env = process.env } = {}) {
  const file = resolve(path ?? resolve(process.cwd(), '.env'));
  if (!existsSync(file)) return { path: file, loaded: [], skipped: [], missing: true };
  const parsed = parseEnv(readFileSync(file, 'utf8'));
  const loaded = [];
  const skipped = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (Object.hasOwn(env, key)) { skipped.push(key); continue; }
    env[key] = value;
    loaded.push(key);
  }
  return { path: file, loaded, skipped, missing: false };
}

// Default lookup: ./.env in the working directory first, then the repo-root
// .env (so `node server.mjs` works from any directory). Idempotent.
let defaultLoaded = false;
export function loadDefaultEnv() {
  if (defaultLoaded) return { path: null, loaded: [], skipped: [], missing: true };
  defaultLoaded = true;
  // Explicit process-owned opt-out for isolated evaluation and CI. The flag
  // is checked before reading any dotenv file; a file cannot enable itself.
  if (process.env.VILLAGE_SKIP_DOTENV === '1') return { path: null, loaded: [], skipped: [], missing: true };
  const cwdFile = resolve(process.cwd(), '.env');
  if (existsSync(cwdFile)) return loadEnv({ path: cwdFile });
  return loadEnv({ path: resolve(REPO_ROOT, '.env') });
}

// Auto-load on import. Entrypoints must import this module before any other
// module that reads process.env at import time.
loadDefaultEnv();

// Back-compat alias used by entrypoints (server.mjs, bin/*.mjs, lib/llm.mjs).
// loadEnvSync() is idempotent and never overrides variables already set.
export function loadEnvSync() {
  if (!defaultLoaded) loadDefaultEnv();
}
