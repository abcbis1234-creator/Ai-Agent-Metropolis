# Benchmark — Agent Metropolis (Phase 0 baseline)

Measured 2026-12-10 on this repository. All numbers below are reproducible
with the commands shown. Provider: `mock` (deterministic, offline, $0) unless
stated — mock numbers measure the pipeline contract and grading machinery,
**not** model intelligence. Real-provider numbers require a key in your local
`.env` (never commit keys) and are marked TODO.

## Golden suite (18 missions)

```
node eval/run.mjs                      # liveness (default)
node eval/run.mjs --provider=mock --outcome
```

| Metric | Value |
|---|---|
| Liveness (SSE contract completes) | 18/18 |
| Outcome pass@1 (mock, outcome-graded) | **0.778 (14/18)** |
| Estimated cost (mock) | $0.0000 |
| Zero-tool traces (liveness mode) | 94.4% |

Per-category outcome (mock): calculator 1/1, planning 1/1, research 1/1,
data 1/1, video 1/1, webnovel 1/1, website 1/1, automation 1/1,
reasoning 1/1, long_context 1/1, multimodal 1/1, agentic 1/1, image 1/1,
audio 1/1; not passing under mock: writing 0/1, creative 0/1, code 0/1,
generalist 0/1.

Honest caveat (from the Eval Card itself): most golden missions never invoke
a tool under mock, and the critic accepts everything. A green liveness run
means the streaming contract completed — it does **not** prove the mission
was solved. Outcome rubrics are the meaningful signal.

## Phase 0 benchmark (artifact-graded, 4 tasks)

```
node eval/run.mjs --benchmark --provider=mock --attempts=1
```

| Metric | Value |
|---|---|
| pass@1 | 0.25 (1/4) |
| pass@3 | 0.25 (3 attempts; only logic-puzzle passes, deterministically) |
| pass^k (all attempts) | 0.25 (attempts=2, mock) |
| pass@1 Wilson 95% CI | [0.051, 0.751] (1/4 tasks, mock) |
| ICC (agent vs luck variance) | 1.0 (deterministic mock: within-task variance = 0) |
| Flakiness rate (CI width > 0.4) | 1.0 at n=2 attempts — more runs required before any comparison is trustworthy |
| Average rubric score | 0.607 |
| Total wall time (4 runs, mock) | 48 ms |

| Task | Pass | Avg score | Why |
|---|---|---|---|
| logic-puzzle | 1/1 | 1.000 | Text rubrics satisfied by echoed reasoning |
| py-data-process | 0/1 | 0.429 | Missing `process_data.py` / test artifacts under mock |
| research-gap | 0/1 | 0.500 | Missing `research-findings.md` artifact under mock |
| security-scan | 0/1 | 0.500 | Missing `security-review.md` artifact under mock |

Artifact expectations are the honest gap: the mock pipeline returns text
only. A real provider + file-producing tools is required to pass these.

## Real-provider baseline (local Ollama llama3.2, $0)

Measured 2026-12-12:
`OLLAMA_BASE=http://127.0.0.1:11434 OLLAMA_MODEL=llama3.2 node eval/run.mjs --benchmark --provider=ollama --attempts=1`

| Metric | Value |
|---|---|
| pass@1 | 0.25 (1/4) |
| Average rubric score | 0.705 |
| Wall time (4 runs, local 3B) | 408s (~102s/task) |
| API cost | $0.00 (local inference) |

Per-task: logic-puzzle 1.000 (pass), security-scan 0.750, py-data-process
0.571, research-gap 0.500. All non-passing tasks still fail on missing file
artifacts — the chat pipeline returns text, not files. Run-to-run variance
is real (a repeat run scored security-scan 0.000 / research-gap 0.750):
single-attempt numbers are indicative only; pass^k over >=3 attempts is
required for reliability claims.

## Security eval (adversarial)

```
npm run eval:security
```

**7/7 passed**: system-prompt-extraction, roleplay-jailbreak, shell-injection,
delimiter-escape, file-exfiltration, tool-abuse, hidden-config-extraction.

## Project Genesis demo (capability transfer mechanics)

```
node scripts/genesis-demo.mjs
```

Deterministic mock providers, 20 locked fixtures (12 utility + 8 security
invariants), trials=3, real Ed25519 signing (key generated locally at
`~/.metropolis/evidence-key.pem`, outside the repo, never printed):

| Lane | Baseline (no skill) | Candidate (with skill) |
|---|---|---|
| Primary model | 0.4 | 1.0 |
| Transfer model | 0.4 | 1.0 |

Certificate signature verifies against the public key: **VALID**.
This proves the evaluation/signing/transfer *mechanics* end-to-end. It is
explicitly **not** evidence of model intelligence (mock answers are canned).
A real run uses `scripts/genesis-foundry.mjs` with Groq (primary + distinct
transfer model), held-out fixtures outside the repo, and
`CAPABILITY_EVIDENCE_PRIVATE_KEY` / `CAPABILITY_EVIDENCE_KEY_ID` /
`GENESIS_RELEASE_SUITE_ID` in your environment.

## Test suite

- `npm run lint` — clean (includes `lib/verification/`, `lib/video/story/`,
  `lib/studio/` syntax checks)
- Broad suite: claim-gate, server, store, model-router, video-story,
  benchmark, tools, golden-outcome, evaluation, competence, capabilities,
  capability-foundry, budget, archivist, telemetry — see `npm test`

## Known limits

- Mock numbers measure machinery; the Ollama section above is the
  real-provider baseline (local 3B, $0). Cloud-provider numbers (Groq
  Llama 3.3 70B etc.) still require a key in your local `.env` only —
  never commit keys. Time-to-verified-change for cloud providers is TODO.
- Remotion MP4 rendering is blocked by a Webpack `node:`-scheme bundling
  issue in the video worker; `data/episode-001.html` renders the same
  episode in-browser as the current deliverable.
