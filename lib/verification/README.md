# lib/verification — canonical verification stack

This directory is the canonical verification layer wired into the orchestrator
and server. New code imports from here.

| Module | Role |
|---|---|
| `claim-gate.mjs` | Decompose output into atomic claims; verify arithmetic (calculator), factual (Archivist), structured (JSON), security, code; ledger citations |
| `evidence-ledger.mjs` | Append-only hash-chained provenance ledger (LedgerMind) |
| `admissibility-gate.mjs` | Proof-or-Stop seven-predicate conjunction |
| `signed-envelope.mjs` | Pre-push Ed25519 signed commit envelopes (Matrix Scroll style), store-backed |
| `hybrid-certificate.mjs` | Deterministic (replayable) vs nondeterministic (attested) step certificates |
| `readset-tracker.mjs` | Read-set staleness tracking (Weft) |
| `failure-localizer.mjs` | Step-level failure localization (AgentRx) |

## Legacy parallel stack: `lib/verify/`

A second session built parallel equivalents (`admissibility.mjs`,
`claim-ledger.mjs`, `envelope.mjs`, `verification-gate.mjs`) with different
APIs. Both stacks are tested and green, but only `lib/verification/` is wired
into the orchestrator/server. Consolidation rule: new code imports from
`lib/verification/`; `lib/verify/` is frozen legacy until its session lands,
then per-concept winners are picked and the loser is deleted (tests ported).
Do not import both stacks in one feature.
