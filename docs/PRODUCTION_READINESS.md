# Production readiness — Lite audit remediation

Maps the deep-research audit (pinned to an older main) to fixes on this branch.

## Persistence
- Atomic saves: tmp file + fsync + rename; last-good backup refreshed after
  every save (`state.json.bak`).
- Corrupt main file: preserved as `state.json.corrupt.*`, last-good backup
  restored automatically with a warning; no valid backup => safe stop
  (`STORE_CORRUPT`), never silent empty start.
- Per-tool durability: orchestrator checkpoints + flushes after each tool
  completes, so a crash resumes without repeating finished work. Tool
  idempotency keys (runId-bound) are persisted in the same snapshot.
- Still future work: SQLite (WAL) / Postgres behind the Store interface,
  retention limits, scheduled backups. The Store API is the seam.

## Protocols (one shared gate)
- MCP (`bin/mcp-server.mjs`): every tool call passes the central
  SecurityReviewer gate; guarded tools fail closed (deny / requires-approval)
  for MCP callers; planner-only tools are not exposed (builder-role registry);
  real per-tool input schemas; structuredContent for object results.
- A2A (`/a2a` + `/.well-known/agent-card.json`): protocolVersion 1.0 card,
  message/send + message/stream + tasks/get + tasks/cancel, task states
  working/completed/failed/canceled, client contextId now honoured (continues
  the same conversation when owned by the caller).
- AG-UI (`/ag-ui/run`): run/thread correlation on every event, streamed
  TEXT_MESSAGE_CONTENT deltas (START once, END without duplicating content),
  TOOL_CALL_START/RESULT/END with stable IDs including on tool errors.
- Conformance + failure-injection tests: `tests/protocol-conformance.test.mjs`
  (AG-UI ordering, A2A card, store recovery, live MCP subprocess gate test).

## Resolved since the audit

- SQLite backend (`node:sqlite`, WAL + FULL sync) via the same Store API;
  JSON snapshot remains the default, `.sqlite` path opts in, and a sibling
  legacy `state.json` is imported once on first open.
- Per-user accounts: scrypt-hashed passwords, register (bootstrap/invite-only),
  password login issuing HttpOnly sessions; shared API token still accepted.
  Bootstrap admin via `VILLAGE_ADMIN_USER` / `VILLAGE_ADMIN_PASSWORD`.
- DAG execution in the standard chat path: `topoLevels` groups planner steps
  by `dependsOn` (indices or tool names), levels execute concurrently,
  results replay in plan order, checkpoint+flush after every level.
- Approval handoff: guarded tools emit `approval_required`, wait for
  `POST /api/runs/:id/approve` (ownership-checked), mint a single-use
  capability token bound to tool/user/resource, and re-gate before execution.
- Budget feasibility: `verifyPlan` rejects steps whose cumulative projected
  toolCalls/tokens exceed caps.
- Hard claim gate: reviewer output is buffered; mechanical failures
  (arithmetic/security/code) block the answer with an explicit abstention,
  factual-only failures stream with an unverified note.
- MIT LICENSE added; README title unified to Agent Metropolis.

## Known remaining gaps (honest)

- Auth is still a single shared-secret trust root plus password accounts —
  no SSO/OAuth or per-user roles beyond account identity.
- Factual claims are flagged, not hard-blocked (by design: memory absence is
  common and abstaining on every factual sentence would break legitimate
  answers; mechanical claims are hard-blocked).
- Real-provider benchmark numbers (pass@1 / cost per success / time-to-PQC)
  still require a locally configured API key in `.env` — never commit keys.
- Remotion MP4 rendering works via the DOM scene; a true Three.js scene
  behind `<Canvas>` remains future work (bundler `node:`-scheme issues).
