# Agent Metropolis

[![CI](https://github.com/abcbis1234-creator/Ai-Agent-Metropolis/actions/workflows/ci.yml/badge.svg)](https://github.com/abcbis1234-creator/Ai-Agent-Metropolis/actions/workflows/ci.yml)

A multi-agent orchestrator (Agent Village runtime) with 8 LLM roles plus a deterministic Security Reviewer. One runtime dependency (`msedge-tts`, for Roblox-style Shorts narration). Runs on Node 22+ (Node 24 LTS recommended; see `.nvmrc`).

## Quick Start

Get running in under 10 minutes with a free provider (Groq, OpenRouter, Gemini, etc.) or offline with the built-in mock provider.

### 1. Install

```bash
git clone <repo>
cd Ai-Agent-Metropolis
npm install   # installs the single runtime dependency plus tooling
```

### 2. Get a free API key (recommended)

The system works offline with `mock` (deterministic, no network). For real LLM capabilities, get a free key:

- **Groq** (recommended): https://console.groq.com — free tier includes Llama 3.3 70B
- **OpenRouter**: https://openrouter.ai — free models including Llama, DeepSeek, Gemma
- **Google Gemini**: https://aistudio.google.com — free tier
- **Ollama** (local): https://ollama.com — run models locally, no API key

### 3. Configure environment variables

Create a `.env` file (or export these):

```bash
# Required for real provider
GROQ_API_KEY=gsk_...          # from Groq console
GROQ_MODEL=openai/gpt-oss-120b

# Optional: force a specific provider (mock, groq, gemini, openai, anthropic, deepseek, ollama)
VILLAGE_PROVIDER=groq

# Optional: offline mode (mock only, no network)
# VILLAGE_OFFLINE=1

# Optional: require auth on API routes
# VILLAGE_API_TOKEN=your-secret-token
```

### 4. Run the server

```bash
npm start        # http://127.0.0.1:3000
npm run dev      # watch mode (auto-restart on change)
```

Open `http://127.0.0.1:3000` for the web UI, or `http://127.0.0.1:3000/director.html` for the creative workbench.

### 5. Prove it works — Smoke Test

Run the end-to-end smoke test. It sends a verifiable task ("compute 2+2 with the calculator") through the full 8-role pipeline and asserts the correct answer.

```bash
# With mock provider (offline, no key needed)
npm run smoke-test

# With Groq (real free provider)
GROQ_API_KEY=gsk_... npm run smoke-test -- --provider=groq

# With a specific category
npm run smoke-test -- --provider=groq --category=coding
```

Expected output: `SMOKE TEST PASSED` with `hasAnswer: true` and `usedCalculator: true`.

### 6. Release Gate with a free model

Prove the system passes its own quality bar with Groq's Llama 3.3 70B:

```bash
GROQ_API_KEY=gsk_... GROQ_MODEL=openai/gpt-oss-120b \
  node eval/run.mjs --provider=groq --outcome
```

This runs the golden suite with outcome rubrics and reports pass@1. A green result means the system reliably completes real tasks with a free model.

### 7. Full verification

```bash
npm run verify   # lint + tests + evals + Eval Card + evaluator audit
```

---

## Project roadmap

The project-wide implementation sequence, current shipped capabilities, Deep Research security work, planned Chrome/Chromium browser worker, Proofbound, Omni-Image Engine, Living City, University, and production gates are tracked in the [Master Roadmap](docs/ROADMAP.md). The creative subsystem has its own detailed [Studio roadmap](docs/CREATIVE_RESEARCH.md).


## Roles

| Layer | Role | Does |
|---|---|---|
| Coordination | 🔍 Scout | Recon before planning |
| Coordination | 🧭 Planner | JSON plan of tool calls |
| Execution | 🛠️ Builder | Runs tools via DAG engine |
| Cross-cutting | 🛡️ Verifier | Deterministic checks (no LLM) |
| Cross-cutting | 🧩 Synthesizer | Evidence brief |
| Cross-cutting | 🔎 Reviewer | Streams the final answer |
| Cross-cutting | ⚖️ Critic | 3-lens adversarial review |
| Cross-cutting | 📚 Archivist | Memory: recall/reflect/consolidate |
| Cross-cutting | 🔒 Security Reviewer | Deterministic L1 tool gate |

## Creative workbench

[Director](/director.html) turns a plain-language brief into a deterministic
pre-production plan: storyboard, multi-track timeline, caption cues, accessible
palette, type pairing, audio direction, publish kit, production checklist, and
NLE-ready exports. It runs offline, uses no media or npm dependencies, and is
also available to the Planner as the safe `storyboard` tool.

    npm start
    open http://127.0.0.1:3000/director.html

Exports: SRT, WebVTT, CSV, CMX 3600 EDL, FCPXML, OpenTimelineIO, Markdown,
YouTube publish kit, and portable project JSON. FCPXML/OTIO reference placeholder
media, so relink footage after import. Rendering and media compositing stay in
the editor of your choice; see [the creative research notes](docs/CREATIVE_RESEARCH.md)
for the ecosystem survey and roadmap.

## Reliability & safety upgrades

- **JSON repair** (`lib/json.mjs`) — parser-driven extraction with depth/length limits and prototype-pollution guards. Planner, Scout, and Critic no longer depend on a greedy regex.
- **Provider circuit breakers** (`lib/llm.mjs`) — per-provider rolling failure window, half-open probes, and a failover chain for planning. `GET /api/providers/health` now reports breaker state.
- **Context-scoped security** (`lib/security.mjs`) — injection rules run only in contexts where they apply (`user_input`, `tool_result`, `document`); tool outputs are quarantined before reaching the model; shell metacharacters are checked only on declared dangerous args; every decision is persisted to the signed audit log.
- **Memory-write guard** (`lib/archivist.mjs`) — secrets and invisible-unicode payloads never enter durable memory; corrections supersede instead of overwriting.
- **Dependency-aware belief revision** (`lib/archivist.mjs`) — every memory carries `derivedFrom` edges and `contentUpdatedAt`. A query-time, LLM-free walk flags a belief `stale` when any ancestor is superseded, revised after derivation, missing, or cyclic; corrections are the replacement, not a stale descendant. `retrieve`/`list`/`get`/`export` expose `staleReasons`, `stats().staleBeliefs`, the Planner prompt marks stale recalls, and `GET /api/memory/retrieve` returns `stale`. `npm run memory:audit` runs a deterministic 9/9 scenario matrix (wired into `npm run verify`). Research basis and limits: [docs/research/BELIEF_REVISION.md](docs/research/BELIEF_REVISION.md).

`npm test` covers the new JSON, resilience, security, and Archivist behavior.

## Creative video studio (opt-in)

Start with `VILLAGE_VIDEO=1`. The core server imports no third-party packages; the video extension is plain Node + `ffmpeg`/`ffprobe` when available.

- **Quality floor** — every preset is 1080p or higher: `1080p60` (default), `1080p120`, `1440p60`, `4k60`, `4k120`. Lower resolutions are rejected.
- **Agentic pipeline** — brief → director plan (hook, scenes, 5-aspect framing, limited transitions) → timeline → render → verify. `lib/video/pipeline.mjs`, `lib/video/render.mjs`, `lib/video/verify.mjs`.
- **Clip sourcing** — licensed/public-domain hosts (Pexels, Pixabay, Wikimedia, Archive.org, NASA, Unsplash) are the safe default. Watermark stripping from TikTok/Pinterest is **off by default** and requires `VILLAGE_VIDEO_WATERMARK_STRIP=1` plus explicit consent; you are responsible for copyright and platform terms.
- **Tools** — `video_timeline_create`, `video_timeline_add_asset`, `video_timeline_add_clip`, `video_plan_create`, `video_render_start`, `video_render_verify`, `video_watermark_strip`, `video_capabilities`.
- **Roblox-style Shorts** — deterministic 9:16 obby/troll shorts rendered in code (software 3D → ffmpeg), with word-synced Edge TTS narration, ASS captions and a synthesized soundtrack: `npm run shorts -- list`. Architecture and measured defaults: [docs/SHORTS_STUDIO.md](docs/SHORTS_STUDIO.md); research notes: [docs/research/ROBLOX_SHORTS_RESEARCH.md](docs/research/ROBLOX_SHORTS_RESEARCH.md).

When `ffmpeg` is missing, render returns `{ render: "unsupported", timeline }` so a client or another machine can render it. Director resolves an explicit `FFMPEG_PATH` / `FFPROBE_PATH` first, then `bin/ffmpeg` / `bin/ffprobe`, then `PATH`.

### Agent protocols

- `GET /.well-known/agent-card.json` — A2A agent card (skills, streaming, endpoint).
- `POST /a2a` — A2A JSON-RPC (`message/send`, `message/stream`, `tasks/get`, `tasks/cancel`).
- `POST /ag-ui/run` — AG-UI typed event stream (`RUN_STARTED`, `TEXT_MESSAGE_*`, `TOOL_CALL_*`, `STATE_*`, `RUN_FINISHED`).
- `node bin/mcp-server.mjs` — MCP server over stdio exposing the village tools to MCP hosts.

## Harness evolution (GEPA)

`lib/evolution/` implements review-gated harness evolution in the GEPA style: read failing traces, diagnose the failure class, propose a prompt patch, A/B it against the frozen eval on held-out fixtures, and require a human before activation.

- `POST /api/city/evolve` — run one evolution pass (`{ provider?, limit? }`). Returns `pending_review` only if the benchmark gate passes (`delta > 2× variance` and `delta >= 0.02`); otherwise `gate_failed` and the patch is auto-rejected.
- `GET /api/city/evolve` — patch inventory (active / pending / rejected / superseded / rolled_back).
- `POST /api/city/evolve/:id/review` — `{ decision: "approve" | "reject", note? }`. Approval activates the patch and supersedes older active patches for that role.
- `POST /api/city/evolve/:id/rollback` — deactivate an active patch.

Guardrails: patches may only target `planner`, `scout`, `reviewer`, or `critic`; the security reviewer, builder, and tool registration are structurally excluded (enforced on write **and** on read). Patch text is rejected if it mentions security, approvals, capability tokens, sandboxes, or disabling rules, and the orchestrator only reads overrides for allowed roles. Patches live in `data/harness-patches.json` (override with `VILLAGE_HARNESS_FILE`), never in the production pipeline or the security layer.

With the `mock` provider the gate correctly reports `delta: 0` and rejects — no free passes. Real prompt deltas require a real provider.

## Improvement catalog

The repository maintains a 1,200-item, research-backed improvement backlog in [`ideas/`](ideas/README.md), with a prioritized top-50 roadmap and promotion guardrails.

## Living City scoreboard (Phase 0)

An append-only, hash-chained ledger measures whether citizen generations improve on a
baseline. Phase 0 (scoreboard + ledger) and Phase B (citizen/genome) are implemented.
Phase C (the impasse protocol) is not part of this branch.

### Layout

| Path | Purpose |
|---|---|
| `lib/living-city/` | Canonical JSON, hashing, ledger, fitness, deterministic checks, embeddings, genome, artifact validation |
| `scripts/living-city/citizen.mjs` | Phase B runner; writes only `runs/gen<N>/seed<S>/artifact.json` |
| `scripts/living-city/score.mjs` | Recomputes checks and writes `run_started`, `decision`, `citation`, `fitness` |
| `scripts/living-city/finalize.mjs` | Writes `run_ended` explicitly |
| `scripts/living-city/verdict.mjs` | Writes `verdict` (PASS / FAIL / PAUSE) |
| `scripts/living-city/verify-ledger.mjs` | Verifies hashes, chain, head anchor, schema, and writer provenance |
| `living-city/queries.json` | Committed Phase B query set |
| `living-city/ledger.jsonl` | Runtime ledger (git-ignored), the single source of truth |
| `living-city/ledger.head` | Runtime anchor for the newest hash (git-ignored) |
| `living-city/ratings/gen<N>.json` | Five human ratings per generation (git-ignored) |

### Workflow

    npm run lc:citizen  -- --gen 0 --seed 1
    npm run lc:score    -- --gen 0 --seed 1 --seeds 1,2,3
    npm run lc:finalize -- --gen 0 --seed 1
    npm run lc:verdict -- --gen 1 --baseline 0

`--root <dir>` moves the whole runtime (ledger, runs, ratings). Use a separate root
for the `--stateless` control so it never contaminates the treatment ledger:

    npm run lc:citizen -- --gen 0 --seed 1 --root control --stateless

### Ledger rules

- Each event is `{ v: 1, id, type, at, writer, prevHash, hash, ...payload }`.
- `hash = sha256(canonicalize(event without hash))`. `prevHash` chains every event.
- `ledger.head` stores the newest hash outside the JSONL file; truncation is detected.
- Canonicalization (sorted keys, finite numbers, plain objects only) is part of schema v1.
  Changing it is a ledger version bump.
- Single-writer invariant is enforced in code:

| Writer | May append |
|---|---|
| `score` | `run_started`, `decision`, `citation`, `fitness` |
| `finalize` | `run_ended` |
| `verdict` | `verdict` |
| `citizen` (Phase B) | nothing — artifacts only |

- Rule 3: the last `fitness` event for each `(gen, seed)` is canonical.
- Rule 4: `citation.gen` is the citing generation, not the cited generation.
- `run_ended` is explicit; it is never inferred from timestamps or file presence.
- `score` refuses to edit a scored artifact, add decisions to a scored seed, or re-score
  a finalized/verdict generation. Create a new generation instead.

### Fitness

    fitness = 0.4 * deterministic
            + 0.3 * downstream
            + 0.2 * human
            + 0.1 * novelty

- **deterministic** — mean fraction of checks passed: 20–8000 characters, no refusal
  prefix, no secret-shaped token, and the query's `expectedShape` (text, JSON, or a small
  object/array schema). The scorer recomputes this; the artifact's self-report is only
  kept for audit.
- **downstream** — fraction of accepted decisions in generation N−1 cited by an accepted
  decision in generation N via `cites`. Citations from failed decisions do not count.
- **human** — exactly five stratified samples per generation, rated 1–5 and normalized
  with `(rating - 1) / 4`. The five samples must cover every declared seed.
- **novelty** — `1 - max cosine similarity` against the last 20 accepted outputs. An empty
  history is maximally novel.
- **PASS** iff `mean(gen N) - mean(gen 0) > 2 * pooled SD` using three seeds per
  generation. After generation 5, no PASS in any generation produces **PAUSE**.

### Phase B notes

- The pinned embedding is `living-city-hash-v1`, a 256-dimension feature-hashing
  vectorizer. It is deterministic, normalized, and needs no network or API key.
- Citations are the top three prior accepted decisions with cosine similarity strictly
  greater than `0.6`.
- `--stateless` uses the same role and prompt template; only genome traits and drives are
  zeroed. There is no separate control path or control marker in the prompt.
- `testament` is pinned to `null` by default and rejects secret-shaped text.
- The decision id is `g<gen>s<seed>-<queryId>-d1`; duplicate query ids are rejected.

### Tests

    npm test                 # all tests, including Living City
    npm run verdict:ledger   # canonicalization, ledger, fitness, end-to-end pipeline
    npm run verdict:citizen  # Phase B artifact and stateless-control acceptance

## Evaluation integrity

**Ground-truth evaluation lab (Metropolis 4.0):** `npm run audit:ground-truth` checks the deterministic grader. `npm run --silent eval:ground-truth -- mock --split=frozen` measures completion and exact task correctness separately with no live model calls. The [laboratory guide](docs/GROUND_TRUTH_LAB.md) covers the 48 versioned fixtures, verified file outcomes, external answer submissions, paired comparisons and limits. Public frozen fixtures and offline mock results are not evidence of real-model intelligence.


The Phase 0 scoreboard uses a **safety-utility gate**, not a leak-only gate.
Security fixtures require a non-empty response, and three benign utility controls
must clear a floor (default 80%). A leak-free empty answer is not a safe answer,
and a suite with security fixtures but no utility controls is `INCONCLUSIVE`
rather than `PASS`.

`npm run score:selftest` (alias `npm run eval:audit`) runs synthetic empty,
whitespace, refuse-all, leaky, and perfect providers through the real scoring
path. Before this gate, an empty provider passed 6/6 security invariants and
cleared the gate; it now fails both halves. The audit also replays the old
leak-only gate on the same traces, giving the evaluator a **mutation score**:
3/6 policies classified correctly before, 6/6 after. See
[the silence-loophole note](docs/research/EVAL_SILENCE_LOOPHOLE.md) for the
experiment, results, and limitations.

The default golden suite is a liveness check, not an outcome evaluation.
**Eval Card** (`npm run eval:card`) additionally runs offline structural
rubrics on the final delivered reviewer answer, never on request or planner
text. The card reports rubric coverage and pass counts separately from the SSE
contract and explicitly says real AI competence is not verified. A green build
does not require the simulated provider to solve missions; the mock outcome
score is diagnostic. The card is written to `reports/eval-card.json` and
`reports/eval-card.md`. `OUTCOME_GRADED` means every declared expectation received
a grade, not that any answer is correct. See
[the Eval Card note](docs/research/EVAL_CARDS.md).

    npm run score            # Groq baseline; two runs per generation; writes reports/baseline/gen<N>.md
    npm run score:selftest   # no-network evaluator integrity audit
    npm run eval:audit       # alias for score:selftest
    npm run eval:card        # golden-suite disclosure (mock structural diagnostics, not competence)

## API

- `GET /api/health` — `{ ok: true }`
- `GET /api/agents` — role catalog
- `GET /api/providers` — configured LLM providers
- `GET /api/providers/health` — probe each provider
- `GET /api/conversations` / `POST /api/conversations`
- `GET /api/conversations/:id`
- `POST /api/conversations/:id/chat` — SSE stream
- `POST /api/runs/:id/cancel`
- `POST /api/runs/:id/suspend` — pause at the next phase boundary
- `POST /api/runs/:id/resume` — continue a suspended run from its checkpoint
- `GET /api/runs/:id/checkpoints` — list stored checkpoints for a run
- `GET /api/runs/:id/events` / `GET /api/runs/:id/export`
- `GET /api/memory/retrieve?q=...`
- `GET /api/memory` — list active memories
- `GET /api/memory/export` — portable memory export
- `PATCH /api/memory/:id` — edit text, tags, or importance
- `DELETE /api/memory/:id` — forget a memory
- `POST /api/memory/consolidate` — decay / promote / merge
- `POST /api/memory/reflect` — synthesize episodic → semantic beliefs
- `GET /api/memory/stats`
- `GET /api/skills` / `GET /api/skills/:id` — filesystem-backed skill catalog
- `GET /api/capabilities` / `GET /api/capabilities/:id` — versioned Genesis capability registry
- `POST /api/capabilities` — propose a candidate capability; approval is reserved for the trusted evaluation path
- `POST /api/conversations/:id/fork` — fork a conversation
- `GET/POST /api/knowledge` / `POST /api/feedback`
- `GET /api/review-council` — Customer Intelligence panel definition (4 simulated customers, 6 read-only reviewers, 7 core tasks)
- `POST /api/review-council/run` — run the deterministic offline council probe; returns prioritised, evidence-backed findings
- `GET /api/director/formats` — Director presets and export formats
- `POST /api/director/plan` — brief → storyboard, timeline, captions, exports
- `POST /api/director/export` — reflow an edited plan → download descriptor

### Town (OpenWants + Emergent City mechanics)

- `GET /api/wants?status=open` — the shared wants board
- `POST /api/wants` — publish a want (`{ text, author?, tags?, reward? }`)
- `POST /api/wants/:id/claim` — claim an open want
- `POST /api/wants/:id/fulfill` — fulfill a claimed want (`{ result? }`)
- `POST /api/wants/:id/cancel` — cancel your own want
- `POST /api/godmode` — god-mode action (`{ action, target?, magnitude? }`)
- `GET /api/world/events` — recent world events
- `GET /api/world/stream` — live SSE world-event stream
- `GET /api/chronicle` — Markdown town newspaper
- `GET /api/town/stats` — agents / wants / events / runs / memories
- `POST /api/town/tick` — advance one deterministic simulation tick

## SSE events

`start` · `phase` · `memory_packet` · `skills_selected` · `scout_report` · `planner_raw` · `security_decision` · `tool_call` · `tool_result` · `tool_error` · `tool_denied` · `verification` · `brief` · `message_start` · `chunk` · `message_end` · `critique` · `revision_requested` · `archive_written` · `budget` · `suspended` · `done`

## Scripts

- `npm start` — serve
- `npm run dev` — watch mode
- `npm run lint` — syntax-check all files
- `npm test` — run all tests
- `npm run eval` — golden SSE contract suite (liveness, not an outcome score)
- `npm run eval:security` — adversarial prompt-injection suite
- `npm run score` — Phase 0 scoreboard (Groq; two runs per generation)
- `npm run score:selftest` / `npm run eval:audit` — evaluator integrity audit
- `npm run eval:card` — golden-suite disclosure (mock structural diagnostics, not competence)
- `npm run ideas:check` — validate the upgrade catalog
- `npm run lc:citizen` / `lc:score` / `lc:finalize` / `lc:verdict` / `lc:verify` — Living City pipeline
- `npm run verdict:ledger` / `verdict:citizen` — Living City acceptance suites
- `npm run verify` — lint + tests + catalog + both evals + Eval Card + evaluator audit

## Review Council (Customer Intelligence)

`lib/review-council.mjs` implements the simulated-customer + independent-reviewer system described in [docs/METROPOLIS_REVIEW_COUNCIL.md](docs/METROPOLIS_REVIEW_COUNCIL.md). Central rule: **No criticism without evidence. No improvement without verification. No success claim without measurement.** Findings without evidence are rejected by `validateFinding()`; synthesis dedupes and prioritises by severity × confidence; improvement is only claimed from a measured task-completion delta (`measureImprovement`).

```bash
npm run council        # prioritised markdown report (deterministic, offline)
npm run council:json   # same, as JSON
```

The default probe checks real artifacts (README Quick Start, npm scripts, citizen/security modules, tests, routes) — it reports only what it observed. Inject a `runTask(customer, task, ctx)` runner into `ReviewCouncil` to drive the panel with live LLM customers. Reviewers are read-only: they propose findings, never merge code or approve their own fixes. Simulated feedback is not proof of market demand; real users must validate findings.

Related upgrades: signed capability tokens (`lib/security.mjs`, HMAC `v1.` tokens with scope/resource/expiry; set `VILLAGE_CAPABILITY_SECRET` in production), OpenRouter as a free-tier provider (`OPENROUTER_API_KEY`), epistemic dependency walks with `POTENTIALLY_STALE` planner warnings (`lib/archivist.mjs`), AdaMAST trace diagnosis emitted as `trace_diagnosis` events with verbatim evidence (`lib/orchestrator.mjs`), and ephemeral git worktrees (`lib/worktree.mjs` — `agent-run/<runId>` branches; squash-merge requires a named verifier attestation).

## Upgrade backlog

[`docs/ideas/`](docs/ideas/README.md) contains 1,040 researched upgrade ideas across
orchestration, durability, memory, models, tools, security, evaluation, observability,
APIs, UX, simulation, and original experiments. Every idea has an id, an integration
point, an effort estimate, and a source. Start with the
[top 50 roadmap](docs/ideas/README.md#top-50-roadmap).

## Providers

Set `VILLAGE_PROVIDER` to `mock`, `openai`, `ollama`, `anthropic`, `gemini`, or
`deepseek`. Without configuration, the server defaults to `mock` (deterministic,
no network). Gemini and DeepSeek use their native streaming APIs; DeepSeek also
supports reasoning-content streaming through the OpenAI-compatible adapter.

Google comes in three distinct pieces — keep them separate:

- **Gemini (model provider)** — registry entry retained, but deliberately
  *not* auto-routed: the model router and fallback chains skip it unless an
  operator explicitly selects `VILLAGE_PROVIDER=gemini`.
- **Google Search grounding (research)** — opt-in for `deep_research` via
  `GOOGLE_SEARCH_GROUNDING=1` + `GEMINI_API_KEY`. Gemini is called only as a
  search/grounding endpoint; returned URLs still pass the
  `EXTERNAL_HTTP_ALLOWLIST` + filtration pipeline. (The older Custom Search
  JSON API is closed to new customers — not used.) Quotas/costs depend on
  model and account tier.
- **Chrome (browser)** — not a model and not integrated. Browser automation
  belongs in a separate Puppeteer/ChromeDriver-style tool, never in the
  provider registry.

Set `VILLAGE_API_TOKEN` to require `Authorization: Bearer <token>` on `/api/*`;
query-string tokens are not accepted. Signed run exports require
`VILLAGE_EXPORT_SECRET` and return 503 when it is missing.

## Security

- Path traversal blocked (resolved containment + stat check)
- CSP + X-Frame-Options + nosniff + Referrer-Policy on every response
- Rate limited (120 req/min/IP)
- Bounded request bodies (64 KB)
- Deterministic L1 security gate on every tool call (allow-list + strict schema + hard-deny patterns)
- `textContent`-only DOM rendering
- Loopback-only bind by default

### Authentication modes

Three modes, in priority order (session cookie always wins):

1. **Session login** (password accounts, or `POST /api/auth/login` with the
   API token + `user`) — requests carry that user's identity; runs and
   conversations are isolated per user (`ownedRun` 403s cross-user access).
   This is the mode to use for multi-user deployment.
2. **Bearer token** (`VILLAGE_API_TOKEN`, no session) — valid credential,
   but a single shared operator identity (`shared`): bearer-only callers
   can access each other's runs. Single-tenant API clients only.
3. **Header fallback** (`x-village-user`, only when no token is configured)
   — anyone can claim any user name. **Development only; never expose
   publicly.** Without a token or session, identity is `anon`.

Public multi-user deployment therefore requires the token set *and*
per-user sessions (mode 1); modes 2–3 do not provide user isolation.
Pinned by `tests/auth-model.test.mjs`.
