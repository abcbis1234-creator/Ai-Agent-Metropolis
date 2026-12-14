// Architectural boundary gate.
//
// Rules enforced (all path-based, deterministic):
//  A. Every relative import (static or dynamic) in lib/**, server.mjs,
//     bin/*.mjs, scripts/*.mjs resolves to an existing file.
//  B. lib/** never imports server.mjs, bin/, public/, scripts/, tests/,
//     EXCEPT the evaluation harness (benchmark.mjs, golden-suite.mjs),
//     which lazily boots the real app via createApp() to grade outcomes
//     end-to-end. That upward edge is test-harness-only and allowlisted.
//     (lib/evolution importing orchestrator is by design: GEPA evaluates
//     patch candidates by running the pipeline; patch *targets* are
//     restricted in lib/evolution/harness.mjs, not imports.)
//  D. Nothing imports from metropolis/ (stale full-repo copy, gitignored).
//
// Exit 1 on any violation. Wired into `npm run verify`.
// Also WARNS (never fails) about lib/** modules with zero importers across
// lib/, server.mjs, bin/, scripts/ and tests/ — dead duplicate modules are
// a recurring confusion source, but deletion is a human decision, so the
// gate surfaces them instead of blocking.

import { readdir, readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

async function jsFiles(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await jsFiles(p));
    else if (e.isFile() && (e.name.endsWith('.mjs') || e.name.endsWith('.js'))) out.push(p);
  }
  return out;
}

function importSpecs(content) {
  const specs = new Set();
  for (const re of [
    /^\s*import\s+[^'"]*?from\s*['"]([^'"]+)['"]/gm,
    /^\s*export\s+[^'"]*?from\s*['"]([^'"]+)['"]/gm,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]) {
    for (const m of content.matchAll(re)) specs.add(m[1]);
  }
  return [...specs].filter((s) => s.startsWith('.'));
}

function resolves(fromFile, spec) {
  return resolveTarget(fromFile, spec) !== null;
}

function resolveTarget(fromFile, spec) {
  const base = resolve(dirname(fromFile), spec);
  const candidates = [base, `${base}.mjs`, `${base}.js`, join(base, 'index.mjs'), join(base, 'index.js')];
  return candidates.find((c) => existsSync(c)) ?? null;
}

async function main() {
  const files = [
    ...await jsFiles(join(ROOT, 'lib')),
    join(ROOT, 'server.mjs'),
    ...await jsFiles(join(ROOT, 'bin')).catch(() => []),
    ...await jsFiles(join(ROOT, 'scripts')).catch(() => []),
  ].filter((f) => existsSync(f));

  const violations = [];
  const imported = new Set();
  const noteImports = async (file) => {
    const content = await readFile(file, 'utf8');
    for (const spec of importSpecs(content)) {
      const hit = resolveTarget(file, spec);
      if (hit) imported.add(relative(ROOT, hit));
    }
  };
  for (const file of files) await noteImports(file);
  for (const file of await jsFiles(join(ROOT, 'tests'))) await noteImports(file);

  for (const file of files) {
    const rel = relative(ROOT, file);
    const content = await readFile(file, 'utf8');
    for (const spec of importSpecs(content)) {
      const target = relative(ROOT, resolve(dirname(file), spec));
      if (!resolves(file, spec)) {
        violations.push(`${rel}: unresolved import '${spec}'`);
        continue;
      }
      if (target.startsWith('metropolis/')) {
        violations.push(`${rel}: imports stale duplicate tree '${spec}' (rule D)`);
      }
      const evalHarnessAllowlist = new Set(['lib/evaluation/benchmark.mjs', 'lib/evaluation/golden-suite.mjs']);
      if (rel.startsWith('lib/') && /^(server\.mjs|bin\/|public\/|scripts\/|tests\/)/.test(target)
        && !(evalHarnessAllowlist.has(rel) && target === 'server.mjs')) {
        violations.push(`${rel}: lib must not import '${target}' (rule B)`);
      }
    }
  }

  if (violations.length) {
    console.error('ARCHITECTURAL BOUNDARY VIOLATIONS:');
    for (const v of violations) console.error(`  ${v}`);
    process.exit(1);
  }
  console.log(`Architectural boundaries OK (${files.length} files checked)`);

  // Non-blocking dead-code surfacing (see header). Forked worker entries are
  // reached by path string, not import, so they are allowlisted explicitly.
  const entryAllowlist = new Set(['lib/runtime/worker-entry.mjs']);
  const dead = files
    .map((f) => relative(ROOT, f))
    .filter((rel) => rel.startsWith('lib/') && !imported.has(rel) && !entryAllowlist.has(rel));
  if (dead.length) {
    console.log(`WARNING: ${dead.length} lib module(s) with zero importers (delete or wire intentionally):`);
    for (const d of dead) console.log(`  ${d}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
