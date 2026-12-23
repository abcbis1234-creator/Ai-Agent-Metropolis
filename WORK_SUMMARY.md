# Agent Village — Work Summary & Handoff

**Date:** 2026-12-16  
**Session:** session-77nb31  
**Branch:** `feat/autonomous-director`  
**Commit:** `d907204` (pushed to `origin/feat/autonomous-director`)  
**Working tree:** Clean

---

## Repository

`/Users/urushaakhter/Library/Application Support/Kilo Desktop/chats/session-77nb31/repo/`

Git remote: `https://github.com/abcbis1234-creator/Ai-Agent-Metropolis.git`

---

## Wave 1 Completed (Security & Truthfulness)

### Item 1 — Auth/MCP hardening (partial)
**Files:** `server.mjs`
- Removed API-token injection into HTML (`window.__VILLAGE_API_TOKEN__`) — secret no longer leaked to browser
- Added 32-byte minimum length validation for `VILLAGE_API_TOKEN`
- `userOf()` now maps shared-token callers to fixed identity `'shared'` instead of caller-controlled `X-Village-User` header

**Still pending:** verified user identity (OAuth/session), MCP approval flow, central security gate as only tool path

### Item 3 — Authorization audit on object-ID routes
**Files:** `server.mjs`
- A2A `tasks/get` and `tasks/cancel` now enforce run ownership via `ownedRun()` (returns `-32003` for cross-user, `-32001` for not found)
- Video watermark HTTP route passes `authorizationEvidence` from body

**Still pending:** table-driven test proving owner access succeeds and another tenant gets non-disclosing denial for every resource type (runs, conversations, artifacts, video projects, render jobs, memories, wants, credentials, A2A methods)

### Item 4 — ArtifactStore path containment
**Status:** Already committed in `9b37410`
**Files:** `lib/evaluation/artifact-store.mjs`
- Added `isSafeId()` validation for `runId` and `name`
- Added `realpath`-based containment checks on save/list/read/delete
- Symlink escape protection via `realpath()` resolution

### Item 7 — Route remote media fetch through pinned egress
**Status:** Committed in `0b28560`
**Files:** `lib/video/fetch-media.mjs` (new), `lib/video/tools.mjs`, `lib/video/timeline.mjs`, `lib/video/render.mjs`
- `downloadMedia()` resolves URL via `resolveSafeTarget()` from `lib/security.mjs`
- DNS pinned to resolved address (no rebind), redirects rejected
- Content-type validated against allowlist before accepting bytes
- 200 MB byte cap
- FFmpeg reads local cache file, never a raw URL
- Assets stored with `localSrc` and `mediaHash` (sha256)

### Item 8 — Shell injection in video rendering
**Status:** Already fixed (uses `spawnSync` with argument array, not `execSync`)
**Files:** `scripts/render-video.mjs` — already uses `spawnSync`, unique per-job props files, output path containment validation

### Item 9 — Watermark stripping requires authorization evidence
**Files:** `lib/video/sources.mjs`, `lib/video/tools.mjs`, `server.mjs`
- `assertWatermarkConsent()` now requires `authorizationEvidence` (rights document/license ID/proof of authorization, >=8 chars)
- `video_watermark_strip` tool passes `authorizationEvidence`, sets license to `'authorized'`
- `recordWatermarkConsent()` records `authorizationEvidence` in audit log
- Video watermark HTTP route passes `authorizationEvidence` from request body

### Item 10 — Claim verification changes the answer
**Files:** `lib/verification/claim-gate.mjs`
- `verifyStructuredClaim()` no longer auto-verifies parseable JSON (now flagged "content not source-backed")
- `verifyClaims()` returns `suppressed` (remove from answer) and `qualified` (present with correction caveat) arrays plus `answerAction` ('proceed'|'qualify'|'suppress')
- Added `qualifyAnswer()` helper that builds suppressed/qualified answer text
- All non-verified claims go into `unverified` array for reporting/flagging

---

## Test Results
- **695 pass, 0 fail, 1 skipped**
- Lint: clean
- Smoke test: all 7 PASS

---

## Leaked API Keys (MUST REVOKE)

Both keys were leaked in earlier chat history:

| Service | Key | Action |
|---------|-----|--------|
| Groq | `gsk_***REDACTED***` | Revoke in Groq Console |
| HuggingFace | `sk-or-v1-***REDACTED***` | Revoke in HF Console |

---

## Test Tokens Updated

Updated to 32+ bytes in:
- `tests/audit-remediation.test.mjs` → `test-secret-audit-token-32-bytes-long`
- `tests/production-hardening.test.mjs` → `test-secret-hardening-token-32-bytes-long`
- `tests/fix-everything.test.mjs` → `test-secret-fixall-token-32-bytes-long`

---

## Video References Assessment

8 uploaded videos (chat attachments, not on disk):
- Vertical H.264, 512×910, 30 FPS
- Durations: 8.9s – 80.7s
- Formats: AI tool recommendations, screen-recorded tutorials, presenter-led explainers, AI agent demos, 3D/robotics demos

These confirm the TikTok/Shorts portrait format direction (512×910 ≈ 9:16 aspect). Current quality floor in `lib/video/quality.mjs` requires short side ≥ 1080 and long side ≥ 1920, which is consistent with 1080×1920 TikTok preset in `lib/video/export.mjs`.

---

## Pending Wave 1 Items (from 100-point roadmap)

| # | Item | Status | Details |
|---|------|--------|---------|
| 2 | Replace shared bearer with verified user identity | PENDING | Session/OAuth or trusted reverse-proxy; don't let caller choose `X-Village-User` |
| 5 | Central security gate as only tool execution path | PENDING | Standalone `bin/mcp-server.mjs` behind `lib/security.mjs`; remove alternate `runTool()` bypass |
| 6 | Complete MCP approval flow | PENDING | Human approval bound to user/tool/args/expiry/one-time use |
| 11 | `did:key` multicodec encoding | PENDING | `lib/identity.mjs` base58-encodes raw Ed25519; needs proper codec + multibase |
| 12 | Credential/presentation signature verification | PENDING | Check issuer/holder signatures, challenge binding, expiry, audience |
| 13 | Audit-write failures not silently swallowed | PENDING | `lib/security.mjs` treats audit as best-effort; fail closed when audit unavailable |
| 14 | Token scopes, revocation, rotation | PENDING | Read/run/admin/publish permissions; store verifiers not tokens |
| 15 | Trust forwarded headers only from configured proxies | PENDING | Agent card URL from request host + `X-Forwarded-Proto`; validate scheme/host |
| 16 | CSRF and origin controls | PENDING | Future cookie-backed UI |
| 17 | Rate limits by authenticated principal | PENDING | In-process IP map currently; move to shared storage |
| 18 | Bound expensive requests (time, size, concurrency) | PENDING | Request deadlines, body limits, render-duration limits, provider timeouts |
| 19 | Prompt-injection scanning as signal, not auth | PENDING | Deterministic tool permissions independent of model interpretation |
| 20 | Redact secrets/PII from events, traces, logs | PENDING | Field-level redaction, opt-in content capture, retention limits |
| 21 | Validate uploads and generated media | PENDING | Size, duration, dimensions, codecs, safe filenames; inspect content not extensions |
| 22 | Docker Compose private by default | PENDING | Bind to loopback/internal network; no blank token |
| 23 | Docker image installs exact deps + FFmpeg | PENDING | `package.json` declares `msedge-tts` but Dockerfile doesn't install deps; no FFmpeg |
| 24 | Security requirements as CI gates | PENDING | Authorization matrices, dependency audit/SBOM, secret scanning, pinned actions |

---

## Commands

```bash
# Run lint
npm run lint

# Run full test suite
npm test

# Run smoke test
node scripts/smoke-test.mjs

# Git status
git status

# Push
git push origin feat/autonomous-director
```

---

## Next Session Priorities

1. Finish Wave 1 items 2, 5, 6 (verified identity, central security gate, MCP approval)
2. Move to Wave 2 (persistence/runtime): SQLite WAL migration, timer leak fix, readiness 503, namespace enforcement
3. Wave 3 (creator pipeline): portrait quality floor, one authoritative renderer, Remotion 3D staging, frame-accurate timeline
