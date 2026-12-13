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

## Resolved since the audit (second pass)

- SQL backups: rotate `.bak -> .bak.1 -> .bak.2` per save; SQLite writes are
  single BEGIN IMMEDIATE transactions; migration backups checkpoint WAL first.
- Save-failure DLQ: failed snapshots are recorded (capped 100) and logged
  loudly instead of vanishing. Retention pruning is opt-in via
  `VILLAGE_RETENTION_RUNS`.
- Rug-pull detection: gate hashes each tool definition on first use; changed
  definitions deny until re-approved. Skill files hash-checked at load;
  changed SKILL.md files are quarantined.
- Per-citizen/tool rate limiting in the gate (`VILLAGE_TOOL_RATE_PER_MIN`).
- Kill switch: `POST /api/admin/kill-switch` aborts all runs + revokes all
  capability tokens; API returns 503 until reset.
- Hard claim gate: reviewer output buffered; arithmetic/security/code
  failures block with an explicit abstention; factual failures stream with
  an unverified note.
- DAG concurrency: topoLevels execute concurrently per level in the standard
  chat path (sequential only when topology analysis says so).
- Reliability stats: pass^k, Wilson CIs, ICC, flakiness rate, variance
  decomposition in benchmark reports; failure corpus taxonomy records every
  gate rejection with its reason category.
- OTel v1.42 span names (invoke_agent / invoke_workflow / plan /
  execute_tool) with content capture OFF by default and redaction when on.

## Known remaining gaps (honest)

- SSO/OAuth: password accounts + shared-token fallback exist; no external IdP.
- User isolation depends on mode: session logins are per-user; bearer-token
  callers share one `shared` identity and the no-token `x-village-user`
  header fallback is spoofable (dev only). See README "Authentication modes"
  (pinned by `tests/auth-model.test.mjs`).
- Factual claims flag rather than hard-block (by design — memory absence is
  common; mechanical claims hard-block).
- Whisper word-timing, Blender asset pipeline, and vision semantic gate are
  not implemented; planner timings + frame checks carry the pilot today.
- Verification stack consolidated: legacy `lib/verify/` deleted (zero
  production importers); `lib/verification/` is the sole stack.
- Real-provider benchmark numbers require a locally configured key in `.env`.
