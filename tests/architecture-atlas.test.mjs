import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAtlas, scanImports, impact, mermaid } from '../scripts/architecture-atlas.mjs';

test('literal ESM imports include multiline, side-effect, namespace, re-export and dynamic occurrences', () => {
  const source = [
    '// import fake from "./ignored.mjs";',
    '/* export * from "./ignored2.mjs"; */',
    'import defaultValue, {',
    '  one as two',
    '} from "./a.mjs";',
    "import './setup.mjs';",
    'export * as all from "./b.mjs";',
    'export { two };',
    'const promise = import("./c.mjs");',
    'const unknown = import(name);',
    'const text = "import(\'./fake.mjs\')";',
    'const re = /import\("fake"\)/;',
    'const tmpl = `import("./fake.mjs")`;',
    'const url = import.meta.url;',
    'x.import("./method.mjs");',
    'import * as ns from "node:fs";',
    'export { a as b } from "./d.mjs";',
  ].join('\n');
  assert.deepEqual(scanImports(source), { computed: 1, imports: [
    { spec: './a.mjs', kind: 'static', line: 3 },
    { spec: './setup.mjs', kind: 'side-effect', line: 6 },
    { spec: './b.mjs', kind: 're-export', line: 7 },
    { spec: './c.mjs', kind: 'dynamic', line: 9 },
    { spec: 'node:fs', kind: 'static', line: 16 },
    { spec: './d.mjs', kind: 're-export', line: 17 },
  ] });
});

const fixture = {
  'server.mjs': 'import "./lib/a.mjs"; import "./lib/a.mjs";',
  'lib/a.mjs': 'import "./b.mjs"; import "node:path";',
  'lib/b.mjs': 'export * from "./a.mjs";',
  'lib/self.mjs': 'import "./self.mjs";',
  'scripts/tool.mjs': 'import "../lib/tool.mjs";',
  'lib/tool.mjs': '',
  'tests/a.test.mjs': 'import "../lib/b.mjs"; import "../lib/only-test.mjs";',
  'lib/only-test.mjs': 'import "./missing.mjs";',
  'lib/orphan.mjs': '',
  'lib/other.mjs': 'import "https://example.invalid/anything?token=hidden";',
  'docs/ignored.md': 'import "./example.mjs";',
};

test('architecture inventory gives exact unique edges, all occurrences, categories and cycles', () => {
  const out = buildAtlas(fixture);
  assert.deepEqual(out.summary, { modules: 10, occurrences: 8, dependencies: 7,
    entryReachable: 3, toolingOnly: 2, testOnly: 2, notReached: 3, unresolved: 1, computedImports: 0 });
  assert.deepEqual(out.cycles, [['lib/a.mjs', 'lib/b.mjs'], ['lib/self.mjs']]);
  assert.deepEqual(out.unresolved, [{ from: 'lib/only-test.mjs', line: 1, kind: 'side-effect', target: 'lib/missing.mjs' }]);
  assert.equal(out.modules.find((m) => m.id === 'lib/only-test.mjs').reach, 'test-only');
  assert.equal(out.modules.find((m) => m.id === 'lib/a.mjs').importers, 2);
  assert.equal(out.modules.find((m) => m.id === 'lib/orphan.mjs').reach, 'not-reached');
  assert.equal(out.modules.find((m) => m.id === 'lib/a.mjs').sha256.length, 64);
  assert.ok(!JSON.stringify(out).includes('token=hidden'));
  assert.deepEqual(out, buildAtlas(Object.fromEntries(Object.entries(fixture).reverse())));
});

test('reverse-impact includes direct and transitive paths and terminates on cycles', () => {
  const out = buildAtlas(fixture);
  assert.deepEqual(impact(out, 'lib/a.mjs'), {
    changed: 'lib/a.mjs', direct: ['lib/b.mjs', 'server.mjs'],
    transitive: ['lib/b.mjs', 'server.mjs', 'tests/a.test.mjs'],
    entrypoints: ['server.mjs'], tests: ['tests/a.test.mjs'],
  });
  assert.deepEqual(impact(out, 'lib/self.mjs').transitive, []);
  assert.throws(() => impact(out, '../outside.mjs'), /Unknown source path/);
});

test('Mermaid area map is deterministic and counts distinct module pairs', () => {
  const out = buildAtlas(fixture);
  const diagram = mermaid(out);
  assert.ok(diagram.startsWith('flowchart LR\n'));
  assert.ok(diagram.includes('["root (1)"]'));
  assert.ok(diagram.includes('a1 -->|1| a0')); // root → lib, duplicate occurrence counted once
  assert.ok(!diagram.includes('token=hidden'));
  assert.equal(diagram, mermaid(buildAtlas(Object.fromEntries(Object.entries(fixture).reverse()))));
});
