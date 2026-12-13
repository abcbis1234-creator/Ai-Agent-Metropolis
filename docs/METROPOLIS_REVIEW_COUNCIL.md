# Metropolis Review Council

**Central rule:** No criticism without evidence. No improvement without verification. No success claim without measurement. Every finding carries a structured block below.

> *AI-generated customer feedback is simulated evidence, not proof of actual market demand. Real human users must validate findings eventually.*

---

## 1. Customer Panel — Four Simulated Customers

Each customer receives a different profile and objective. All four receive the same core task set; profiles shape expectations.

### Customer A — Independent Developer
- **Objective:** "I want an AI agent that can complete programming tasks without constantly needing my help."
- **Profile:** Solo dev, low overhead tolerance, values speed and correctness over polish.

### Customer B — Small Software Team
- **Objective:** "I want several AI agents to collaborate reliably and share verified capabilities."
- **Profile:** Multi-user, expects shared state, permission boundaries, and auditable results.

### Customer C — Technical Decision-Maker
- **Objective:** "Why should my organisation trust Metropolis instead of using existing agent platforms?"
- **Profile:** Evaluates differentiation, security, evidence, practical value vs. incumbents.

### Customer D — AI Researcher
- **Objective:** "Can this system actually demonstrate that its agents learn and improve?"
- **Profile:** Wants learning architecture, evaluation traces, and measurable progress signals.

#### Core Task: Install Metropolis and get an AI citizen to complete a small Python programming task
*(applies to A–D)*

| # | Question | Answer (expected) |
|---|---|---|
| A1 | Understand the instructions? | Clear README + guided first-citizen workflow. |
| A2 | Start the application? | `npm start` → http://127.0.0.1:3000 opens UI; citizen spawns. |
| A3 | Does the citizen complete the task? | Citizen runs a sandboxed python task (e.g., compute 2+2 via calculator or simple script); task flagged done when result matches expected. |
| A4 | Is the result correct? | Expected answer asserted; mismatch reported as error. |
| A5 | Can they understand the evidence? | Evidence = exact README sections, source location, reproducible test (`citizens.test.mjs`). |
| A6 | Where do they go confused? | Usually around "create a citizen" step (missing first-use journey) or secret-token requirement. |
| A7 | What makes them abandon? | Frustration with setup friction, inability to see results, prompt-injection attempts, or silent failures. |

**Observed-behavior record template**

- **Understand instructions?** Yes/No — why.
- **Start app?** Success/fail — log exit code.
- **Citizen completes task?** Yes/No — trace tool calls, budget tokens.
- **Result correct?** Pass/Fail — compare expected vs. actual.
- **Evidence understood?** Yes/No — can reproduce README section?
- **Confusion points:** list.
- **Abandonment triggers:** list.

---

## 2. Independent Technical Reviewers (Five Agents, Different Model Families)

Reviewers are **read-only initially**: they propose changes and create findings, but cannot merge production code, modify capabilities, or approve their own improvements.

| Role | Agent ID | Model Family | Why not self-review | Responsibility |
|---|---|---|---|---|
| Architecture Auditor | `arch-auditor` | DeepSeek-R1 (local Ollama) | Separate reasoning path; avoids circularity | Design flaws, unnecessary complexity |
| Security Auditor | `sec-auditor` | Anthropic Claude Haiku (cloud) | Independent lens on permissions, secrets, injection | Vulnerabilities, unsafe permissions, SSRF, path traversal |
| Reliability Tester | `rel-tester` | GPT-4o-mini (free tier) | Fast, many executions; catches flaky bugs | Bugs, failures, concurrency, race conditions |
| Performance Engineer | `perf-eng` | OpenAI o3-large (local Ollama) | Heavy inference profiling; latency/memory costs | Latency, memory, inference costs, cost accounting |
| Documentation Reviewer | `doc-rev` | Meta-Llama 3.1 (cloud) | Distinct voice; checks clarity, tone, completeness | Missing instructions, confusing explanations |
| Competitor Analyst | `comp-analy` | Groq Llama 3.3-70b-versatile (free) | Market positioning; capability gaps vs. existing platforms | Missing capabilities, differentiation |

*Note:* One model does not review its own work. Each reviewer uses a dedicated session id and temperature tuned to depth (critic 0.2, reviewer 0.7, planner 0.0, etc.).

---

## 3. Structured Findings — Template (Every Finding Must Have This Block)

```
Critical usability issue — <label>

Problem: <what goes wrong?>
Observed behaviour: <exact what the user sees>
Impact: <consequence for the user>
Evidence: <exact README section, source location, reproducible test>
Suggested improvement: <action>
Verification: <repeat with fresh simulated customer, confirm successful completion>
```

### Example (from Customer A task 1)
- **Critical usability issue — First-citizen onboarding**
- Problem: Instructions describe the citizen registry but omit the complete first-use journey.
- Observed behaviour: User reads README about citizens, sees registry API, never gets a live citizen created; no guided flow.
- Impact: Cannot reach the first useful result; feels stuck.
- Evidence: `repo/lib/citizens.mjs` lines 40–28 (registerCitizen), `README.md` §4 Quick Start, `tests/citizens.test.mjs`.
- Suggested improvement: Create a guided first-citizen workflow (step-by-step creation, verify).
- Verification: Run `npm run lc:citizen -- --gen 0 --seed 1` then register citizen manually; repeat task with fresh customer → citizen completes.

(Repeat for every critical issue.)

---

## 4. Turning Reviewers into a Continuous Improvement System

The **Improvement Cycle** (7 steps):

1. **AI customers independently test** the latest version (run tasks A–D, observe).
2. **Technical reviewers investigate** findings (each role writes findings in the structured format above).
3. **Synthesis agent** (`synthesizer`) removes duplicates, merges overlapping issues, and **prioritises** them (see Section 7).
4. **Metropolis developers implement** proposed fixes (PRs via branch off `main`).
5. **Automated tests** (`npm test`, living-city pipeline, eval suites) check existing functionality still works.
6. **New simulated customers repeat original tasks** to confirm regression absence.
7. **System records whether experience improved** (living-city ledger `runs/gen<N>/artifact.json`, verdict PASS/PAUSE/FAIL).

**Read-only initial stance:** Reviewers may propose changes and create findings but **may not** independently merge code, modify production capabilities, or approve their own improvements. The orchestrator squash-merges results back to `main` only after Verifier and Critic pass strict schema and validation.

---

## 5. METROPOLIS — CUSTOMER INTELLIGENCE

**Mission:** Continuously discover why users struggle, what they need, and where the product falls short. Simulated customer testing, independent code reviews, usability evaluation, competitive analysis, regression detection, evidence-backed improvement proposals.

**Responsibilities:**
- Simulate customer testing (Customers A–D).
- Independent code reviews (Architecture auditor, Security auditor, Reliability tester, Performance engineer, Documentation reviewer, Competitor analyst).
- Usability evaluation (evidence brief, confusion mapping).
- Competitive capability analysis (why Metropolis beats existing platforms).
- Regression detection (does latest version break prior behavior?).
- Evidence-backed improvement proposals (structured findings → synthesis → PR).

**Primary success metric:** *Are customers able to accomplish more useful work, more reliably, with less effort?*

**Limitation:** AI-generated customer feedback is simulated evidence, not proof of real market demand. Eventually, real human users must validate the findings.

---

## 6. Architectural Upgrades Embedded in Metropolis

These elements bridge "works locally" → "survives complex multi-agent execution":

- **Epistemic Memory with Cascading Staleness Walks** — every memory record carries `derivedFrom: string[]` lineage metadata. On retrieval, a lightweight recursive closure walk flags any child whose ancestor is marked `superseded` → child gets `POTENTIALLY_STALE` and a freshness warning is bubbled to the Planner.
- **Automated Trace Failure-Cataloging (AdaMAST-style)** — at end of each run, a local evaluator matches execution traces against known failure codes with verbatim evidence quotes, feeding structured failure reasons into the agent's memory for self-correction.
- **Least-Privilege Capability Token Gates (IAM for Agents)** — deterministic runtime middleware presents a cryptographically signed capability token (scope limits, resource IDs, expiry). Injected payloads breaking out of scope are intercepted synchronously before execution.
- **Unified Model-Router & Auto-Fallback Fabric** — OpenAI-compatible routing layer supporting hundreds of free open-weight models via OpenRouter, Groq, local Ollama. Automatic priority queue silently fails over to secondary providers within milliseconds when rate-limited (429).
- **Git-Native Ephemeral Worktrees** — every agent run isolated in `agent-run/<runId>` ephemeral Git worktree/branch. Modifications happen exclusively inside the sandbox; only Verifier and Critic pass strict schema/validations before the orchestrator squash-merges results back to main.

---

## 7. Prioritised Report Against Current Metropolis Version (v3.0.0)

Ranked by impact × measurability. Each item cites the relevant existing module/location.

| Rank | Issue | Severity | Module | Why first |
|---|---|---|---|
| **P0** | Memory staleness (up to 73.5% under-invalidation) — no `derivedFrom` cascade walk | Critical | `lib/memory.mjs`, `lib/archivist.mjs` | Agents build on superseded premises; recall events carry `stale: true` but no automated flagging. Fix adds `derivedFrom` edges + recursive stale-walk. |
| **P0** | Trace failure cataloging missing (no AdaMAST loop at run end) | High | `lib/evaluation/trace.mjs`, `orchestrator.mjs` | Raw logs missed subtle structural failures (receiver fracture, silent exceptions, plan drift). Add post-run matcher feeding structured failure reasons into memory. |
| **P1** | Single provider / no auto-fallback queue (rate-limit 429 crashes) | High | `lib/llm.mjs`, `bin/cli.mjs` | Instant crash on 429 during multi-step runs; no millisecond failover. Implement priority queue + retry policy. |
| **P1** | Prompt-injection / destructive command gate missing (agents told "never execute destructive commands") | High | `security.mjs`, `security_reviewer.mjs` | Prompt injection fails instantly; no runtime interception. Add signed capability tokens. |
| **P2** | No cryptographic capability tokens (IAM middleware) | Medium | `security.mjs` | Deterministic runtime middleware intercepts every call before execution. |
| **P2** | No ephemeral git worktrees for agent runs (workspace corruption risk) | Medium | `lib/orchestrator.mjs`, `git` | Direct mutations in working directory risk races. Isolate in `agent-run/<runId>`. |
| **P3** | Citizen registry concurrency edge cases (skill assignment lost on concurrent writes) | Medium | `lib/citizens.mjs` | Serialization guard prevents data loss; currently relies on lock map. Verify. |
| **P4** | Memory-write guard incomplete (secret payloads entering durable memory) | Medium | `lib/memory.mjs` | `VectorMemory.add` throws UNSAFE_MEMORY for critical/high guards; cross-check `checkContent`. |
| **P5** | Memory decay / provenance chaining (lost history, cyclic refs) | Low | `lib/graph-memory.mjs`, `lib/memory-curator.mjs` | Decay rules and cycle detection needed. |

**Bottom line:** The five architectural upgrades (memory lineage, trace cataloging, IAM tokens, unified gateway, ephemeral worktrees) form the foundation; the customer panel and continuous-improvement loop turn Metropolis into a self-evolving lab.

---

## 8. Next Steps (Run Against Current Metropolis v3.0.0)

1. Extend `ConformalCouncil.debate(...)` with customer-specific questions (Q1–Q4) and feed citizen task results into `verdict.mjs`.
2. Wire `citizen.create` → citizen task harness (Python task via `external_http` or built-in calculator).
3. Enable `CAPABILITY_EVIDENCE_PRIVATE_KEY` + `CAPABILITY_EVIDENCE_KEY_ID` env vars for GENESIS capability registration.
4. Deploy `agent-run/<runId>` ephemeral worktrees via `POST /api/conversations/:id/fork` or git worktree isolation.
5. Smoke-test: `npm run smoke-test` (expect `SMOKE TEST PASSED`), then `npm run verify`.
