# Architecture Atlas — contributor intelligence

This milestone adds a deterministic, offline map of the repository's JavaScript dependency edges, inspired by architecture-as-data workflows. It uses Node built-ins and Git, without an external diagram service, new dependencies, model calls, runtime permissions or HTTP endpoints.

## Run

From a Git checkout:

```sh
npm run audit:architecture
npm run --silent audit:architecture -- --json > /tmp/metropolis-atlas.json
npm run --silent audit:architecture -- --mermaid
npm run --silent audit:architecture -- --impact lib/llm.mjs
node --test tests/architecture-atlas.test.mjs
```

The first command reports module counts, area distribution and direct importer hotspots. JSON includes stable repository-relative module IDs, per-file SHA-256, import kinds and source line numbers, unique dependency counts, direct import/importer counts, reachability classes, unresolved relative imports, and strongly connected components. Mermaid depicts grouped module dependencies; edge labels count distinct module-to-module relationships, not calls or execution frequency. Paste the output into a Mermaid-compatible Markdown viewer if desired (no renderer is bundled).

The impact query walks the reverse graph (transitively, including cycles) to identify directly importing files, all importing ancestors, entrypoints and tests. It does not execute any file or modify the checkout. Use it to narrow review, then run all repository checks.

## Scope and trust

- Reads Git-tracked and non-ignored new .mjs/.js/.cjs source files. Rejects symlinks and paths outside the checkout; does not read .env, model weights, media, ignored caches, or credentials. Reports only source IDs, import specifiers in restricted form, graph facts and hashes — not source snippets.
- Lexical ESM import inventory, not a complete parser. Recognizes standard literal static, side-effect and dynamic imports and re-exports; cannot reliably classify every regex/division ambiguity, escaped specifier, computed import, nested template expression, CommonJS require, TypeScript/TSX, import maps, package exports, alias, or runtime-loaded route/worker. Relative resolution matches exact inventoried paths (query/hash stripped); non-JavaScript and extensionless imports can appear unresolved even when valid at runtime.
- Entry roots are explicit: server, user-facing CLI/MCP, browser JS, the forked runtime worker and MCP bridge worker. Scripts/eval/admin are tooling roots and test files are test roots. The reason for each classification is the root set and static graph, not observed execution. A module not reached may be invoked by configuration, a file path or other mechanisms; never delete from this classification alone.
- Existing `check:boundaries` is unchanged and remains the enforcement gate. Atlas findings are diagnostic. Its fixtures run through `npm test` and hence `npm run verify`.
- It does not inspect third-party binaries, reverse engineer remote APIs, grant agents shell access, change routing, or verify paid providers. The approved Git review workflow stays unchanged.

See [Tool admission](TOOL_ADMISSION.md) and [design system](../DESIGN.md).
