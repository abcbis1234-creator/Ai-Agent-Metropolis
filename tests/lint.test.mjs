import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const lint = fileURLToPath(new URL('../scripts/lint.mjs', import.meta.url));

test('lint checks every source, including nested and new files, but ignores generated output', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'metropolis-lint-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  await mkdir(join(root, 'nested'));
  await mkdir(join(root, 'node_modules'));
  await writeFile(join(root, '.gitignore'), 'node_modules/\n');
  await writeFile(join(root, 'a.mjs'), 'export const ok = true;\n');
  await writeFile(join(root, 'node_modules', 'ignored.js'), 'const = ;\n');
  const bad = join(root, 'nested', 'b bad.mjs');
  await writeFile(bad, 'const = ;\n');
  execFileSync('git', ['add', '--', '.gitignore', 'a.mjs', 'nested/b bad.mjs'], { cwd: root });
  await writeFile(join(root, 'new.cjs'), 'module.exports = true;\n');

  const failed = spawnSync(process.execPath, [lint], { cwd: root, encoding: 'utf8' });
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /Syntax check failed: nested\/b bad\.mjs/);
  assert.match(failed.stdout, /Syntax checked 3 JavaScript files: 2 passed, 1 failed/);

  await writeFile(bad, 'export const fixed = true;\n');
  const passed = spawnSync(process.execPath, [lint], { cwd: root, encoding: 'utf8' });
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /Syntax checked 3 JavaScript files: 3 passed, 0 failed/);
});
