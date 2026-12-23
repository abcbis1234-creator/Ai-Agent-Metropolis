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

## Legacy parallel stack: removed

A second session formerly built parallel equivalents under `lib/verify/`
(`admissibility.mjs`, `claim-ledger.mjs`, `envelope.mjs`,
`verification-gate.mjs`) with different APIs. It had zero production
importers and was deleted once the canonical stack here landed its own
tests (`tests/verification-stack.test.mjs`, `tests/claim-gate.test.mjs`).
This directory is the sole verification stack: new code imports from
`lib/verification/` only.
