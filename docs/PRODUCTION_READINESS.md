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

## Known remaining gaps (honest)
- Auth: `x-village-user` is an ownership convention, not authentication;
  `VILLAGE_API_TOKEN` guards /api + protocol routes when set (frontend now
  sends it). Real sessions/accounts are future work.
- Standard chat path still executes planner steps sequentially (the DAG
  module exists but is not the chat path); guarded chat tools still need an
  approval handoff to execute instead of deny.
