# lib/verify/ — legacy parallel verification stack (frozen)

This directory holds a second verification implementation built by a parallel
agent session (`admissibility.mjs`, `claim-ledger.mjs`, `envelope.mjs`,
`verification-gate.mjs`) with its own APIs and tests (`tests/admissibility`,
`tests/claim-ledger`, `tests/envelope`, `tests/verification-gate` — all green).

The canonical, production-wired stack is `lib/verification/` (claim-gate,
evidence-ledger, admissibility-gate, signed-envelope, hybrid-certificate,
readset-tracker, failure-localizer), used by the orchestrator and server.

Consolidation rule: new code imports from `lib/verification/`. This directory
is frozen — no new features here. When the parallel session lands, pick the
canonical implementation per concept, port the tests, and delete the loser.
The two stacks differ semantically in places (freshness by timestamp vs by
source-tree hash; sync in-memory ledger vs async persistent ledger); a blind
shim would fake equivalence, so consolidation is a deliberate merge, not a
re-export trick.
