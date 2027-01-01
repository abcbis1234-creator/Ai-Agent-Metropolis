// Contributor-only, read-only static architecture inventory. No runtime import.
import { execFileSync } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { posix, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SOURCE = /\.(?:mjs|js|cjs)$/;
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sorted = (values) => [...values].sort(order);

// Lightweight lexical inventory, deliberately not a JavaScript parser.
// Skip comments, quoted values, template text and ordinary regex literals.
// Computed imports, escaped specifiers and template interpolation remain unknown.
function tokens(source) {
  const pattern = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/(?:\\[^\n]|\[(?:\\[^\n]|[^\]\\\n])*\]|[^/\\\n\[])+\/[dgimsuvy]*|[A-Za-z_$][\w$]*|[^\s]/g;
  return [...source.matchAll(pattern)]
    .filter(([value]) => !value.startsWith('//') && !value.startsWith('/*'))
    .map((match) => ({ value: match[0], offset: match.index }));
}

function literal(token) {
  const value = token?.value ?? '';
  if (!/^['"]/.test(value) || value.includes('\\')) return null;
  return value.slice(1, -1);
}

export function scanImports(source) {
  const t = tokens(source);
  const imports = [];
  let computed = 0;
  let index = 0, line = 1;
  const add = (i, spec, kind) => {
    // All recorded occurrences are in source order. Never return source snippets.
    line += (source.slice(index, t[i].offset).match(/\n/g) ?? []).length;
    index = t[i].offset;
    imports.push({ spec, kind, line });
  };
  for (let i = 0; i < t.length; i++) {
    const value = t[i].value;
    if (!['import', 'export'].includes(value) || t[i - 1]?.value === '.') continue;
    const next = t[i + 1]?.value;
    if (value === 'import' && next === '(') {
      const spec = literal(t[i + 2]);
      if (spec !== null && [')', ','].includes(t[i + 3]?.value)) add(i, spec, 'dynamic');
      else computed++;
      continue;
    }
    if (value === 'import' && next === '.') continue; // import.meta
    if (value === 'import' && literal(t[i + 1]) !== null) {
      add(i, literal(t[i + 1]), 'side-effect');
      continue;
    }
    if (value === 'export' && !['{', '*'].includes(next)) continue;
    // A named-import/export list, namespace import, or default import.
    // Stop at statement delimiters; do not search into the next statement.
    let j = i + 1;
    if (value === 'import' && /^[A-Za-z_$][\w$]*$/.test(t[j]?.value ?? '')) {
      j++;
      if (t[j]?.value === ',') j++;
    }
    if (t[j]?.value === '{') {
      while (j < t.length && t[j].value !== '}') j++;
      j++;
    } else if (t[j]?.value === '*') {
      j++;
      if (t[j]?.value === 'as') j += 2;
    }
    if (t[j]?.value === 'from') {
      const spec = literal(t[j + 1]);
      if (spec !== null) add(i, spec, value === 'import' ? 'static' : 're-export');
    }
  }
  return { imports, computed };
}

const area = (file) => file.startsWith('lib/') ? file.split('/').slice(0, -1).slice(0, 2).join('/') : file.includes('/') ? file.split('/')[0] : 'root';
const role = (file) =>
  file.startsWith('tests/') || /(?:^|\/)tests?\//.test(file) ? 'test' :
  /^(scripts|eval)\//.test(file) || /\/scripts\//.test(file) || file === 'bin/admin.mjs' ? 'tooling' :
  file === 'server.mjs' || file.startsWith('bin/') || file.startsWith('public/') ||
  file === 'lib/runtime/worker-entry.mjs' || file === 'workers/mcp-bridge/src/index.mjs' ? 'entry' : 'module';

function reachable(roots, edges) {
  const seen = new Set(roots);
  const queue = [...roots];
  for (let i = 0; i < queue.length; i++) {
    for (const to of edges.get(queue[i]) ?? []) {
      if (!seen.has(to)) { seen.add(to); queue.push(to); }
    }
  }
  return seen;
}

// Strongly connected components; report cycles as evidence, not failures.
function cyclesOf(ids, edges, reverse) {
  const seen = new Set(), finished = [];
  function visit(id) {
    if (seen.has(id)) return;
    seen.add(id);
    for (const next of edges.get(id)) visit(next);
    finished.push(id);
  }
  for (const id of ids) visit(id);
  const assigned = new Set(), cycles = [];
  for (const id of finished.reverse()) {
    if (assigned.has(id)) continue;
    const group = [], queue = [id];
    assigned.add(id);
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      group.push(current);
      for (const next of reverse.get(current)) {
        if (!assigned.has(next)) { assigned.add(next); queue.push(next); }
      }
    }
    if (group.length > 1 || edges.get(id).has(id)) cycles.push(sorted(group));
  }
  return cycles.sort((a, b) => order(a[0], b[0]));
}

export function buildAtlas(files) {
  const ids = sorted(Object.keys(files).filter((file) => SOURCE.test(file)));
  const known = new Set(ids), edges = new Map(), reverse = new Map();
  const links = [], unresolved = [], externals = new Map();
  let computedImports = 0;
  for (const id of ids) { edges.set(id, new Set()); reverse.set(id, new Set()); }
  for (const from of ids) {
    const result = scanImports(files[from]);
    computedImports += result.computed;
    for (const { spec, kind, line } of result.imports) {
      if (!spec.startsWith('.')) {
        // Only package/module names, never URLs, absolute paths or query strings.
        const name = /^(?:node:)?(?:@[\w.-]+\/)?[\w.-]+(?:\/[\w.-]+)*$/.test(spec) ? spec : '(other non-relative)';
        externals.set(name, (externals.get(name) ?? 0) + 1);
        continue;
      }
      const target = posix.normalize(posix.join(posix.dirname(from), spec.split(/[?#]/)[0]));
      if (!known.has(target)) {
        unresolved.push({ from, line, kind, target: /^[\w./-]+$/.test(target) ? target : '(nonstandard relative specifier)' });
        continue;
      }
      links.push({ from, to: target, kind, line });
      edges.get(from).add(target);
      reverse.get(target).add(from);
    }
  }
  const roots = (r) => ids.filter((id) => role(id) === r);
  const app = reachable(roots('entry'), edges);
  const tooling = reachable(roots('tooling'), edges);
  const test = reachable(roots('test'), edges);
  const modules = ids.map((id) => ({
    id, area: area(id), role: role(id),
    reach: app.has(id) ? 'entry-reachable' : tooling.has(id) ? 'tooling-only' : test.has(id) ? 'test-only' : 'not-reached',
    imports: edges.get(id).size, importers: reverse.get(id).size,
    sha256: createHash('sha256').update(files[id]).digest('hex'),
  }));
  const regions = new Map();
  for (const module of modules) {
    if (!regions.has(module.area)) regions.set(module.area, { area: module.area, modules: 0, entryReachable: 0 });
    const row = regions.get(module.area);
    row.modules++;
    if (module.reach === 'entry-reachable') row.entryReachable++;
  }
  return {
    version: 1,
    scope: 'Git-enumerated .js/.mjs/.cjs, literal ESM imports; static estimates only',
    summary: {
      modules: ids.length, occurrences: links.length,
      dependencies: [...edges.values()].reduce((sum, targets) => sum + targets.size, 0),
      entryReachable: app.size, toolingOnly: modules.filter((m) => m.reach === 'tooling-only').length,
      testOnly: modules.filter((m) => m.reach === 'test-only').length,
      notReached: modules.filter((m) => m.reach === 'not-reached').length,
      unresolved: unresolved.length, computedImports,
    },
    roots: { entry: roots('entry'), tooling: roots('tooling'), test: roots('test') },
    areas: [...regions.values()].sort((a, b) => order(a.area, b.area)),
    modules, links, unresolved,
    externals: sorted(externals.keys()).map((name) => ({ name, occurrences: externals.get(name) })),
    cycles: cyclesOf(ids, edges, reverse),
  };
}

export function impact(atlas, changed) {
  if (!atlas.modules.some((m) => m.id === changed)) throw new Error('Unknown source path');
  const reverse = new Map(atlas.modules.map((m) => [m.id, new Set()]));
  for (const link of atlas.links) reverse.get(link.to).add(link.from);
  const affected = reachable([changed], reverse);
  affected.delete(changed);
  const modules = atlas.modules.filter((m) => affected.has(m.id));
  return { changed, direct: sorted(reverse.get(changed)), transitive: modules.map((m) => m.id),
    entrypoints: modules.filter((m) => m.role === 'entry').map((m) => m.id),
    tests: modules.filter((m) => m.role === 'test').map((m) => m.id) };
}

export function mermaid(atlas) {
  const regions = atlas.areas.map((a) => a.area);
  const names = new Map(regions.map((name, i) => [name, 'a' + i]));
  const moduleAreas = new Map(atlas.modules.map((m) => [m.id, m.area]));
  const counts = new Map();
  const unique = new Set(atlas.links.map((link) => JSON.stringify([link.from, link.to])));
  for (const pair of unique) {
    const [from, to] = JSON.parse(pair).map((id) => names.get(moduleAreas.get(id)));
    if (from === to) continue;
    const edge = from + ' --> ' + to;
    counts.set(edge, (counts.get(edge) ?? 0) + 1);
  }
  const lines = ['flowchart LR'];
  for (const { area, modules } of atlas.areas) {
    // Sanitize labels; graph IDs are generated, never supplied by source text.
    const label = area.replace(/[^a-zA-Z0-9_/. -]/g, '?');
    lines.push('  ' + names.get(area) + '["' + label + ' (' + modules + ')"]');
  }
  for (const edge of sorted(counts.keys())) {
    const [from, to] = edge.split(' --> ');
    lines.push('  ' + from + ' -->|' + counts.get(edge) + '| ' + to);
  }
  return lines.join('\n') + '\n';
}

async function readSources(root) {
  const canonical = await realpath(root);
  const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: canonical, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  const files = Object.create(null);
  for (const file of sorted(new Set(output.split('\0').filter((name) => SOURCE.test(name))))) {
    const path = resolve(canonical, file);
    const actual = await realpath(path);
    const location = relative(canonical, actual);
    if (location === '..' || location.startsWith('..' + sep) || actual !== path) throw new Error('Source path escapes checkout or uses a symlink');
    files[file] = await readFile(actual, 'utf8');
  }
  if (!Object.keys(files).length) throw new Error('No matching sources in checkout');
  return files;
}

async function main(args) {
  const valid = args.length === 0 || (args.length === 1 && ['--json', '--mermaid'].includes(args[0])) ||
    (args.length === 2 && args[0] === '--impact' && !args[1].startsWith('-'));
  if (!valid) throw new Error('Usage: node scripts/architecture-atlas.mjs [--json | --mermaid | --impact <repository-relative-file>]');
  const atlas = buildAtlas(await readSources(ROOT));
  if (args[0] === '--impact') console.log(JSON.stringify(impact(atlas, args[1]), null, 2));
  else if (args[0] === '--json') console.log(JSON.stringify(atlas, null, 2));
  else if (args[0] === '--mermaid') process.stdout.write(mermaid(atlas));
  else {
    console.log('Metropolis architecture atlas — static ESM inventory');
    console.table(atlas.summary);
    console.table(atlas.areas);
    console.log('Highest direct importer counts:');
    console.table([...atlas.modules].sort((a, b) => b.importers - a.importers || order(a.id, b.id)).slice(0, 10).map(({ id, importers, reach }) => ({ id, importers, reach })));
    console.log(`Cycles: ${atlas.cycles.length}; use --json for paths, edges and limitations. Unresolved edges are diagnostic, not CI failures.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error('Architecture atlas:', error.message); process.exitCode = 1; });
}
