# Eval Cards: 18/18 green, 0/18 graded

**Status:** disclosed on `research/meta-eval`  
**Scope:** golden suite (`eval/run.mjs`, `eval/golden.json`, `lib/evaluation/golden-suite.mjs`)  
**Reproduce:** `npm run eval:card`

## Abstract

The golden suite reported **18/18 missions produced valid bounded results**. It
was telling the truth about a narrower thing than the sentence implied. The
suite asserted three SSE events (`done`, `message_end`, `budget`) and never read
the `expect` capability label on any mission. Running the suite while recording
what the agent actually did gives:

| Measure | Result |
|---|---:|
| Missions passing the suite | 18/18 |
| Missions with zero planner steps | 17/18 (94.4%) |
| Missions with zero tool calls | 17/18 (94.4%) |
| Missions with zero executed nodes | 18/18 (100%) |
| Generic `[mock] reviewed:` outputs | 18/18 (100%) |
| Critic verdicts of `accept` | 18/18 (100%) |
| Fallback briefs (`Tools run: none`) | 17/18 (94.4%) |
| Declared expectations actually checked | 0/18 (0%) |

A green suite and a working system are different claims. The suite was a
**liveness check**: it proved the SSE pipeline starts, emits phases, and closes.
It could not detect a planner that planned nothing, a critic that accepted
everything, or an answer that solved nothing.

## Why this happens

Two design choices compound:

1. **Envelope assertions.** The pass condition is the presence of events, not a
   property of the output. An empty plan still produces `planner_raw`, `brief`,
   `critique`, and `done`, so the envelope is intact.
2. **Dead expectations.** `eval/golden.json` carries an `expect` label
   (`calculator`, `writing`, `planning`, ...) for every mission. Nothing reads
   it. The labels look like a capability matrix but function as comments.

The mock provider makes the gap visible rather than causing it. It is a
transport stub: it returns `{"steps":[]}` for most planner prompts and
`[mock] reviewed: "..."` for reviews. That is a reasonable stub for a smoke
test. It is not a capability baseline, and the suite should not imply one.

## The Eval Card

An **Eval Card** is a machine-readable disclosure derived from the same traces
the eval runs. It separates what was asserted from what the candidate did:

```json
{
  "schema": "agent-village/eval-card@1",
  "suite": "golden",
  "provider": "mock",
  "fixtureCount": 18,
  "assertions": {
    "liveness": { "checked": true, "passed": 18, "total": 18 },
    "outcome": {
      "checked": false,
      "reason": "golden.json \"expect\" labels are not asserted; no output rubric is applied"
    },
    "declaredExpectations": { "checked": 0, "total": 18 }
  },
  "behavior": {
    "zeroStepRate": 0.944,
    "zeroToolRate": 0.944,
    "genericReviewRate": 1,
    "criticAcceptRate": 1,
    "fallbackBriefRate": 0.944
  },
  "verdict": "LIVENESS_ONLY"
}
```

### Mainline verification recovery (December 2026)

The JSON above is a historical liveness-only sample, not the current report.
`npm run eval:card` now writes the offline structural diagnostic to
`reports/eval-card.json` and `reports/eval-card.md`. The default `npm run eval`
still checks liveness; `node eval/run.mjs --outcome` explicitly requests
structural rubric grading.

- Only the final delivered reviewer message is graded, not the full SSE body,
  original request, planner events, or superseded revision.
- Generic mock echoes and empty answers fail the applied structural rubric.
- Actual per-trace boolean grades determine graded counts. Unknown categories
  remain ungraded; caller-supplied aggregate counts cannot inflate coverage.
- HTTP errors, explicit SSE errors/interruption/suspension, missing completion
  events, and empty suites produce `BROKEN`.
- `OUTCOME_GRADED` means all declared expectations have grades, not that the
  grades passed. Mock diagnostics are deliberately non-gating for the build.
- The evidence fields distinguish simulated runs from requested-provider runs;
  neither proves actual model execution or competence. These keyword/length
  rubrics are not semantic, factual, or execution validators.

## What this does not prove

A real outcome evaluation needs independently checked correct answers,
executable artifacts, citations/evidence, and trace/provider provenance.
The current rubrics measure limited answer structure only. Real-provider
quality and cost must be measured separately, with explicit budget and
permission, rather than inferred from offline CI.

## Files

- `lib/evaluation/golden-suite.mjs` — trace parser, suite runner, Eval Card.
- `scripts/eval-card.mjs` — writes and prints the card.
- `eval/run.mjs` — uses the shared runner and stops overclaiming.
- `tests/eval-card.test.mjs` — parser, card rates, broken-contract verdict.
- `docs/research/EVAL_SILENCE_LOOPHOLE.md` — the companion finding in the
  safety scoreboard.
