// Lightweight .env loader (no npm dependency).
// Reads .env from the project root and sets process.env defaults without
// overwriting variables already present in the environment.
// Safe to import multiple times; idempotent.

import { readFile, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let loaded = false;
let loadPromise;

function parseEnv(text) {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key) continue;
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2) {
      if ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export async function loadEnv(envPath = resolve(process.cwd(), '.env')) {
  if (loaded) return;
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        parseEnv(await readFile(envPath, 'utf8'));
      } catch {
        // .env absent or unreadable — env vars must come from the shell.
      }
      loaded = true;
    })();
  }
  await loadPromise;
}

export function loadEnvSync(envPath = resolve(process.cwd(), '.env')) {
  if (loaded) return;
  try {
    parseEnv(readFileSync(envPath, 'utf8'));
  } catch {
    // .env absent or unreadable.
  }
  loaded = true;
}
