// node --check accepts a single filename; passing a glob silently skips
// everything after the first argument. Enumerate source files and check each.
import { execFileSync, spawnSync } from 'node:child_process';
import { extname, resolve } from 'node:path';

const root = process.cwd();
let files;
try {
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  files = [...new Set(paths.split('\0').filter((file) => ['.js', '.mjs', '.cjs'].includes(extname(file))))].sort();
  if (!files.length) throw new Error('no JavaScript source files found');
} catch (error) {
  console.error(`Lint could not enumerate sources in the Git checkout: ${error.message}`);
  process.exit(1);
}

let failures = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', resolve(root, file)], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0 || result.error) {
    console.error(`Syntax check failed: ${file}${result.error ? ` (${result.error.message})` : ''}`);
    failures += 1;
  }
}
console.log(`Syntax checked ${files.length} JavaScript files: ${files.length - failures} passed, ${failures} failed.`);
process.exitCode = failures ? 1 : 0;
