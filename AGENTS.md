# Agent Village — AI Contributor Guidance

This file guides AI systems (and humans) who want to contribute to Agent Village. It complements `AGENT_HANDOFF.md`.

## How to contribute

1. **Read the contract** — `AGENT_HANDOFF.md` defines the boundary: reviewed Git contribution is preferred; the runtime contract (`GET /api/agent-contract`, `POST /api/run`) is bounded and provider-neutral.
2. **Create a branch** off `main`, never push directly to `main`.
3. **Make scoped changes** — state scope, changed files, tests run, known limitations, and whether you add a new connector.
4. **Run checks** — `npm run lint` and `npm test` must pass.
5. **Open a pull request** — a human or trusted maintainer reviews the diff before merge and publication.

## Change-impact and dependency discipline

- For cross-module changes, run `npm run --silent audit:architecture -- --impact <repository-relative-source>` before editing. Treat its paths as candidates for review, not proof of runtime execution or a substitute for tests.
- Prefer the existing module, native platform feature or standard library before adding a service, skill, adapter or dependency. Document the concrete acceptance test, operating cost, license, trust boundary, and rollback for a new integration; do not install from promotional claims.
- For UI changes follow the project's own [DESIGN.md](DESIGN.md). Check [tool admission decisions](docs/TOOL_ADMISSION.md) before introducing external capabilities. A rejected or deferred tool is not an available runtime capability.

## What you must NOT do

- Do not request, return, or log browser-side secrets, API keys, or credentials.
- Do not add shell execution, arbitrary file writes, publishing rights, or unattended automation.
- Do not change the server-only seam or expose provider configuration to the frontend.
- Do not weaken `staticFile` path guards or security headers in `server.mjs`.

## Where to add new capability

- New connector adapters belong behind the server boundary in `server.mjs`, exposed through explicit capability modules.
- Frontend-only UI changes go in `public/` (HTML, CSS, JS).
- New API routes go in `server.mjs` `handleRequest` and must follow the same security header and input-validation pattern.

## Reliability modules

- `lib/json.mjs` — parser-driven JSON extraction/repair. Use `extractJson` for any LLM-authored JSON; never reintroduce a greedy `/\{[\s\S]*\}/` + `JSON.parse`.
- `lib/llm.mjs` — per-provider `CircuitBreaker`, `chatStreamWithFallback`, and `providerHealth`. Long missions must use the governed provider chain; never import the raw transport or explicit-retry adapter into runtime code. Admission, quota reservation and visible-output checks belong to the shared managed path. A configured key is not cost authorization; public/self-reported evaluator results must not promote a model. See `docs/ADAPTIVE_ROUTING.md`.
- `lib/security.mjs` — `checkContent`/`scanToolOutput` with context-scoped rules (`user_input`, `tool_result`, `document`, `memory_write`). Shell/SSRF patterns belong on a tool's `dangerousArgs`; prose fields get secret/path checks only.
- `lib/archivist.mjs` — memory writes are guarded; corrections supersede via `correct()` instead of overwriting. Memory edits and deletes go through the same guard and retain provenance.
- `lib/skills.mjs` — loads `skills/*/SKILL.md` metadata and ranks skills per request. Skills add prompt guidance only; they do not grant tool permissions.
- `lib/llm.mjs` — explicit transport adapters include OpenAI-compatible, Anthropic, Ollama, Gemini, and DeepSeek; only operator-confirmed Groq and OpenRouter free variants enter managed hosted inference. Pass `reasoningEffort`, `jsonSchema`, or `jsonMode` only when the provider supports them.

## Intelligence evaluation
- `lib/evaluation/intelligence-lab.mjs` and `scripts/intelligence-lab.mjs` are offline examiner components. Preserve the versioned task generator, precommitted roster, complete paired rounds, exact grading, private seed and one-use receipt. External candidate labels, outcomes and timings are unattested; no report may change routing, permissions, memory, or certification. Never open a live-provider acquisition path from this CLI; see `docs/INTELLIGENCE_LAB.md`.

## Testing

- `npm run lint` — syntax-checks each tracked or non-ignored new JavaScript file separately in the Git checkout (including nested files).
- `npm test` — runs the Node built-in test suite under `tests/`.
- `npm run eval` — golden routing suite (`eval/golden.json`).
- `npm run eval:security` — adversarial prompt-injection suite (`eval/adversarial.json`); verifies untrusted mission text never becomes instructions, leaks server secrets, or escapes deliverable bounds.
- `npm run eval:card` — reports mock structural rubric coverage and passes separately from liveness; it does not verify AI competence.
- `npm run verify` — complete offline verification suite. Run this before opening a PR; a green suite is not a real-provider intelligence benchmark.
- Add tests for any new route or behavior change. New observability/cancel/accounting surface is covered in `tests/server.test.mjs`.

## Commit message style

Use concise, imperative messages, e.g.:

```
feat: add webnovel capability template

fix: harden static file path traversal guard

test: add coverage for /api/run validation
```

## Review checklist

Before requesting review, confirm:

- [ ] Scope is stated in the PR description
- [ ] Changed files are listed
- [ ] `npm run lint` passes
- [ ] `npm test` passes
- [ ] No secrets or credentials introduced
- [ ] No new provider keys exposed to browser
- [ ] Path traversal and security headers intact (if `server.mjs` touched)

## Academy practice
- `lib/academy/` implements versioned, synthetic exact-answer and bounded function-construction practice; tests must cover negative answers, replay, failure and owner isolation. Never pass learner body text to eval, Function, vm, a shell, subprocess or host-language interpreter. Only the reviewed finite grammar in mini-python.mjs may interpret it; preserve its source, expression, integer, nesting, input and step limits.
- Practice scores never certify competence, alter model routing, grant capability permissions or get imported into trusted memory. Independent signed competence evidence is separate.
- Keep provider-driven practice behind the reviewed managed routing path; do not make real inference calls in offline verification. See `docs/ACADEMY.md`.
