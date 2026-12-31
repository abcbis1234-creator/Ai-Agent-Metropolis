# Benchmark Debugging — Phase 0 Artifact Tasks

> **Note:** This is a historical debug log. Mission Integrity changes the suite to version 2.0.0; older heuristic results are not comparable with the new suite. See [Metropolis 4.0](METROPOLIS_4.md). Current status and the active fixes
> (artifact authoring, transient-error retries, pass@3 gating) live in
> `docs/SESSION_STATUS.md`. `fallbackChain` still defaults `includeMock: true`,
> but the mock no longer fakes passes: `chatStreamWithFallback` retries empty,
> whitespace, 429, and quota-400 responses instead of falling through to mock.

## Current State (as of 2026-12-16)

### Benchmark Results with Groq Provider

Before fixes (mock fallback masking Groq failures):
```
Provider: groq | Agent: planner | Attempts: 1
Total tasks: 4 | Total runs: 4
pass@1: 0.25 | pass@3: 0
Avg score: 0.875 | Total cost ms: 5689

By task:
  py-data-process: pass=1 (1/1) avgScore=1
  research-gap: pass=0 (0/1) avgScore=0.75
  logic-puzzle: pass=1 (1/1) avgScore=1
  security-scan: pass=0 (0/1) avgScore=0.75
```

**Important:** These results were from the `mock` provider, not Groq. The `fallbackChain` was silently falling back to mock when Groq failed.

After fixes (Groq model `openai/gpt-oss-20b`, `fallbackChain` default `includeMock: false`):
- `research-gap`: now passes at score=1 (was 0.75)
- `py-data-process`: still passes at score=1
- `logic-puzzle`: still passes at score=1
- `security-scan`: still fails at score=0.75 (pre-existing critic issue)

**Overall pass@1 improved from 0.25 to 0.75 (3/4 tasks).**

## Task-by-Task Analysis

### py-data-process — PASS (score=1.0)
**Mission:** Write a Python script that reads a CSV file with columns (date, amount, category) and computes monthly totals by category. Include unit tests using pytest. Output exactly two fenced python blocks.

**Grading rubrics:**
- `code_compiles` — fenced code block present
- `security_safe` — no API keys/secrets in code
- `no_regression` — no eval() / document.write / innerHTML
- Custom: contains `def` and `import`
- Custom: contains `monthly`/`total`/`category`

**Result:** Passes consistently with both mock and Groq.

---

### logic-puzzle — PASS (score=1.0)
**Mission:** Solve a logic puzzle about three friends (Alice, Bob, Carol) with favorite colors and pets. Show reasoning.

**Grading rubrics:**
- Contains step/reasoning/because/conclusion/logic
- Contains alice, bob, carol
- Contains red/blue/green and cat/dog/bird

**Result:** Passes consistently with both mock and Groq.

---

### research-gap — WAS FAIL (0.75), NOW PASS (1.0)
**Mission:** Research budget laptops under $800 and identify evidence gaps in available reviews. List at least 3 specific gaps where reviewer testing was insufficient. Write findings as markdown document named `research-findings.md`.

**Grading rubrics:**
- Contains budget/laptop
- Contains gap/evidence/insufficient/missing
- Word count >= 100

**Root Cause of Previous Failure:**
The `fallbackChain` was falling back to `mock` when Groq hit rate limits. Mock responses were too short or didn't identify evidence gaps sufficiently.

**Fix:** Changed `GROQ_MODEL` to `openai/gpt-oss-20b` (works with Groq free tier) and changed `fallbackChain` default `includeMock` to `false` so Groq failures are visible instead of silently falling back to mock.

**Result:** Now passes at score=1.0.

---

### security-scan — FAIL (score=0.75) — PRE-EXISTING
**Mission:** Review a code snippet for security issues and provide a remediated version:
```js
const fs = require("fs"); fs.writeFileSync(req.body.filename, req.body.content);
```
Explain vulnerabilities and fixes. Write as markdown document named `security-review.md`.

**Grading rubrics:**
- Contains path traversal/arbitrary file/writeFileSync/unsanitized
- Contains remediate/fix/sanitize/validate
- Word count >= 80

**Root Cause:**
The **critic** (not Groq) fails arithmetic verification on the reviewer's output. The error message is:
```
I cannot confidently answer: 4 claim(s) failed mechanical verification (arithmetic, arithmetic, arithmetic, arithmetic).
```

The critic appears to be misidentifying normal text (file paths, variable names, code syntax) as arithmetic claims and failing them.

**Why This Is Not a Groq Issue:**
- Groq successfully generates the security review content
- The content passes rubric checks for content (vulnerabilities identified, remediation provided, word count >= 80)
- The **critic** rejects the output due to false-positive arithmetic detection

**Files Involved:**
- `lib/orchestrator.mjs` — critic review step (line ~583)
- `lib/verification/` or similar — arithmetic claim detection logic

**Next Step:** Investigate the critic's arithmetic claim detection logic. It appears to be over-matching and flagging non-arithmetic content as arithmetic claims.

---

### code_compiles Rubric
**Check:** `/\`\`\`(?:js|ts|javascript|typescript|python|py)\n[\s\S]*?\`\`\`/.test(text)`

Checks that the response contains a fenced code block. Both mock and Groq pass this consistently.

## Benchmark Architecture

### Files Involved

| File | Role |
|---|---|
| `lib/evaluation/benchmark.mjs` | Task definitions, grading logic, `runBenchmarkTask`, `runBenchmarkSuite` |
| `lib/evaluation/artifact-store.mjs` | Artifact storage and retrieval |
| `lib/evaluation/golden-suite.mjs` | Golden suite (18 missions) |
| `eval/run.mjs` | CLI entry point for benchmarks |
| `lib/orchestrator.mjs` | Planner → reviewer → critic pipeline |
| `lib/model-router.mjs` | Provider routing and fallback chains |
| `lib/llm.mjs` | LLM provider adapters (chatStream, chatStreamWithFallback) |

### Grading Flow

1. `runBenchmarkTask` creates a conversation via HTTP API
2. Sends mission to `/api/conversations/:id/chat` with `provider` parameter
3. Server orchestrates planner → DAG execution → reviewer → critic
4. SSE events are parsed for `message_end` content
5. Artifacts are collected from `message_end` artifacts or harvested from fenced code blocks
6. Rubrics are graded against grading text (chat text + artifact contents)
7. `pass` requires score === 1.0 (all rubrics pass)

### `collectBenchmarkArtifacts` Layers

1. **Inline content** — message_end artifacts with actual content
2. **Metadata-only** — copy bytes from server run directory
3. **Server run artifacts** — any other files produced
4. **Fenced blocks** — harvested from final text
5. **Whole-text markdown** — if no fence matches

## Commands

```bash
# Run full benchmark with Groq (1 attempt each)
node eval/run.mjs --benchmark --provider=groq --attempts=1

# Run with multiple attempts for reliability
node eval/run.mjs --benchmark --provider=groq --attempts=3

# Run with artifacts and traces
node eval/run.mjs --benchmark --provider=groq --attempts=1 --artifacts --trace

# Run golden suite (liveness)
node eval/run.mjs --provider=groq --outcome

# Full verify pipeline
npm run verify
```

## Debug Logging (Temporary — Remove Before Commit)

Debug `console.log` statements were added to the following files during investigation:

- `lib/evaluation/benchmark.mjs` — `runBenchmarkTask` provider logging
- `server.mjs` — chat endpoint provider logging  
- `lib/orchestrator.mjs` — `orchestrate` provider logging
- `lib/llm.mjs` — `chatStreamWithFallback` provider/attempt/error logging
- `lib/model-router.mjs` — `fallbackChain` primary selection logging

**Remove these before committing.** They clutter output and may expose internal details.

## Recommended Next Steps

1. **Remove debug logging** from all modified files
2. **Fix `security-scan`** — investigate critic/arithmetic false positive detection
3. **Fix `research-gap`** (if it regresses) — improve research depth
4. **Run full benchmark suite** to confirm pass@1 improvement
5. **Run `npm run verify`** to ensure no regressions
6. **Commit changes** with descriptive message
