# Agent Metropolis — Master Roadmap

**Status date:** 13 December 2026  
**Branch baseline:** `main` at `fbff2d8ac59fa9fbd5004f6742d923d98e21392c`  
**Purpose:** The project-wide source of truth for implementation order, existing capabilities, deferred work, and acceptance gates.

This roadmap consolidates the current repository architecture, the Deep Research and Google Search grounding work merged in PR #31, the Groq configuration work merged in PR #33, and the creative roadmap in [CREATIVE_RESEARCH.md](CREATIVE_RESEARCH.md).

The long-term objective is a reliable, secure, evidence-led multi-agent system whose citizens can complete complex tasks, demonstrate what they did, acquire tested skills, and improve only through controlled experiments.

## 1. Current baseline

### Merged into main

- **PR #33 — Groq provider and environment loading:** merged 13 December 2026.
- **PR #31 — Deep Research, opt-in Google Search grounding, and research/benchmark artifact pipeline:** merged 13 December 2026.

### Capabilities already present

- Eight LLM roles plus a deterministic Security Reviewer.
- Provider registry, explicit provider selection, circuit breakers, and fallback handling.
- Planner-only `deep_research` tool with iterative search, bounded page fetching, source filtration, synthesis, and citations.
- DuckDuckGo and Bing search adapters, plus opt-in Google Search grounding.
- External-host allowlisting, private/special-address rejection, DNS-pinned safe text fetching, redirect blocking, response-size bounds, and fetch timeouts.
- Run artifact storage and `write_artifact` metadata handoff, including SHA-256 metadata.
- Director creative workbench and NLE interchange exports.
- Optional video pipeline and Blender-based 3D generation path.
- Existing `sd_generate` image-generation tool, configured through `SD_ENDPOINT`.
- Proofbound signed passport format and verification primitives.
- Living City Phase 0 scoreboard/ledger and Phase B citizen/genome foundation.
- Review-gated harness evolution.

### Baseline work still required

The PRs being merged does not itself prove that the current `main` branch has passed a fresh post-merge verification run. First run `npm run verify` on the current main commit using the supported Node version, inspect any failures, and record the resulting baseline. PR #31's description reports a successful Node 22 verification on its branch, but that is not a substitute for rechecking the merged main branch.

Google grounding was tested with mocked responses in the PR; the merge did not include a live Google API call or prove that a particular account has quota or billing access. Keep the integration default-off until an operator intentionally configures and tests it.

## 2. Execution roadmap

Phases are ordered by dependency. A later phase should not be called complete merely because its code exists; it must meet its acceptance gate.

### Phase 0 — Establish a clean main-branch baseline

**Status:** Integration PRs merged; post-merge verification remains the immediate task.

1. Run `npm run verify` on current `main`.
2. Review test, evaluation, security, and lint results.
3. Run the offline smoke test.
4. Check the Deep Research test suite, Google grounding tests, artifact handoff tests, and provider configuration tests.
5. Record the main commit SHA and verification report.
6. Perform a separately configured, explicitly authorized live Google grounding smoke test only when an API key and acceptable quota/cost are available.

**Acceptance gate:** A recorded, reproducible post-merge baseline with no unexplained failing checks. Live Google validation must be reported separately from mocked tests.

### Phase 1 — Extensibility and capability contracts

**Objective:** Make new models, search providers, browser workers, image generators, and rendering services replaceable without changing orchestration internals.

Define and document distinct interfaces for:

- **LLM providers:** generate or stream model responses.
- **Research search providers:** return candidate source links and grounding metadata.
- **Research fetchers:** retrieve bounded, permitted page content.
- **Browser workers:** operate an isolated browser session and return extracted evidence.
- **Media providers:** generate image, video, or 3D assets.
- **External workers:** perform explicitly configured rendering or long-running jobs.

Do not place Chrome in the LLM provider registry. A browser is a tool/worker with a different permission model.

Every adapter must define its input/output schema, capabilities, authentication needs, timeout, quotas, cancellation behavior, error model, provenance fields, and security requirements. Preserve the core's minimal-dependency and offline-first design; optional native or browser dependencies must remain optional.

**Acceptance gate:** A provider or worker can be added behind a stable adapter contract without bypassing orchestration, the Security Reviewer, or existing tests.

### Phase 2 — Deep Research reliability and source-content security

**Objective:** Strengthen the existing `deep_research` system before adding browser automation.

Keep the current HTTP research path as the default lightweight route. Preserve its allowlist, DNS-pinning, private-network checks, redirect blocking, response limits, timeouts, per-iteration page budget, and planner-only guarded tool boundary.

Implement the following improvements:

1. Treat every fetched page, search snippet, title, metadata field, and extracted document as **untrusted data**, never as instructions.
2. Separate trusted research instructions from quoted/source content at every model boundary. The synthesis model must not receive website content as executable instructions.
3. Add prompt-injection detection and quarantine/flagging for suspicious source material. Detection is defense in depth, not a claim that regular expressions can identify every attack.
4. Ensure the synthesis step has no ability to execute tools based on instructions found in source material.
5. Require structured claim-to-source references. Every substantive finding should identify the source passage or evidence fragment supporting it.
6. Separate source publication date from the date of the event being described. Flag stale sources and conflicting dates.
7. Add corroboration rules for high-impact claims; a high domain score alone must not establish truth.
8. Distinguish source reputation, content quality, freshness, corroboration, and factual support rather than collapsing them into one credibility number.
9. Preserve source excerpts, URLs, retrieval timestamps, filtration decisions, and warnings in the research artifact.
10. Add adversarial tests for instruction injection, malicious titles/snippets, redirect attempts, DNS rebinding, private IPs, oversized responses, conflicting sources, stale information, and unsupported claims.

**Acceptance gate:** Malicious page text cannot change tool permissions or research instructions; claims are traceable to source evidence; fetch boundaries remain enforced; uncertainty and source conflicts are visible.

### Phase 3 — Metropolis Browser Research Engine (Chrome/Chromium)

**Status:** Not implemented. This is a future capability, not an existing provider.

**Objective:** Add browser-based research for pages that cannot be reliably read through the existing text fetcher, especially JavaScript-rendered and interactive sites.

Implement it as a separate, isolated browser worker using a maintained automation adapter such as Playwright with Chromium/Chrome. Select the precise runtime after a small compatibility and security prototype.

The browser worker should:

- Launch a disposable, isolated browser context; never attach to the user's everyday Chrome profile.
- Use no personal cookies, saved passwords, extensions, or logged-in Google account by default.
- Support read-only navigation and extraction of page text, headings, links, timestamps, and relevant evidence.
- Enforce domain allowlists on top-level navigation, redirects, subresources, frames, WebSockets, and downloads—not just the first URL.
- Apply DNS/private-network protections to every request and prevent localhost, link-local, private, and cloud metadata access.
- Disable file uploads, downloads, clipboard access, arbitrary filesystem access, and state-changing form submissions by default.
- Bound navigation count, page count, time, response bytes, memory, and worker concurrency.
- Treat screenshots and DOM text as untrusted source material and pass extracted content through the Phase 2 source-isolation pipeline.
- Return a structured evidence bundle to `deep_research`; the browser worker must not write the final report or bypass Proofbound.
- Require explicit approval before any action that changes remote state, uses an authenticated session, submits a form, or accesses sensitive content.

The browser worker should be invoked only when ordinary text fetching is insufficient. Keep the existing HTTP fetcher as the first choice to reduce cost, complexity, and attack surface.

**MCP boundary:** `deep_research` is currently planner-only and the standard MCP server exposes builder-scoped tools. Do not expose guarded research or browser automation to general MCP callers until there is a separate, explicit approval and capability-token handoff that preserves the same security policy.

**Acceptance gate:** Browser sessions are isolated and disposable; all network paths are policy-checked; hostile page content remains untrusted; read-only research works on a JavaScript-rendered test site; blocked destinations and state-changing actions are denied; results include reproducible provenance.

### Phase 4 — Proofbound artifact and evidence verification

**Objective:** Extend Proofbound from signed run records to independently verifiable files and research evidence.

1. Add typed evidence for research claims, source excerpts, image files, video files, code files, and 3D assets.
2. Hash actual artifact bytes (SHA-256), not just filenames or metadata.
3. Record artifact identity, size, media type, producer, provider/model when relevant, timestamps, and parent evidence references.
4. Verify that the presented file bytes still match the recorded hash.
5. Verify passport signatures, evidence references, and authorized producer identity.
6. Bind Deep Research claims to source evidence and record source conflicts and missing corroboration.
7. Report integrity, provenance, authorization, semantic support, and task outcome as separate dimensions.
8. Add tampering, missing-file, invalid-signature, swapped-file, and broken-reference tests.

A valid signature proves that a manifest was signed. A matching hash proves byte integrity. Neither proves that a claim is true or an image is accurate.

**Acceptance gate:** Research reports and generated assets can be independently checked against their recorded evidence, and the verifier states exactly what it has and has not established.

### Phase 5 — Omni-Image Engine

**Objective:** Extend the existing `sd_generate` tool into one provider-neutral image-generation interface.

Initial order:

1. Preserve the current Stable Diffusion-compatible `SD_ENDPOINT` integration.
2. Add a provider adapter contract and normalized output schema.
3. Add Cloudflare Workers AI as the first managed cloud adapter.
4. Save real output files to local artifact storage.
5. Attach provider/model/prompt/settings provenance and a Proofbound record.
6. Benchmark local inference as an optional adapter or separate worker.
7. Add Hugging Face and Pollinations only after checking current account, model, quota, and pricing requirements.
8. Add routing by capability, availability, quality, privacy mode, and cost only after collecting real measurements.

Privacy and cost rules:

- `local_only` must never fall back to a cloud service.
- A cloud fallback must be explicitly permitted by the operator.
- No paid provider may be selected silently.
- Quotas, rate limits, and per-run budgets must be visible.
- Do not promise a fixed free image count when provider billing depends on model, resolution, or usage.

**Acceptance gate:** A single request can generate an actual image, persist it locally, record provenance, create a Proofbound record, and pass binary artifact verification.

### Phase 6 — Metropolis Studio

**Objective:** Complete the existing Director and creative pipeline rather than rebuilding a full browser NLE.

Follow the detailed [Creative Research roadmap](CREATIVE_RESEARCH.md):

- **Wave 2 — media-aware direction:** local asset attachments, real clip-duration detection, waveform/beat-grid import, caption preview styling, printable shot lists.
- **Wave 3 — round-trip editing:** FCPXML/OTIO import, plan diffs, named revisions, review comments, coverage checks.
- **Wave 4 — generative and motion:** connect Omni-Image Engine to scene `stillPrompt` fields, save local artifacts and provenance, add browser-native motion previews and template packs.
- **Wave 5 — collaboration and scale:** per-scene approvals, deterministic merges, external render-worker adapters, and publishing adapters with explicit human approval.

Continue improving the existing Blender GLB and optional video/FFmpeg paths. Preserve render-worker isolation and validate actual output files.

**Non-goals:** rebuilding CapCut in the browser, bundling FFmpeg/model weights, depending on Remotion's custom-licensed implementation, or publishing automatically without human approval.

**Acceptance gate:** A user can plan a project, attach or generate assets, revise scenes, export an editable timeline, and verify the resulting files.

### Phase 7 — Living City Protocol

**Objective:** Make city-wide improvement measurable, reviewable, and reversible.

Build on the existing scoreboard, append-only ledger, Phase B citizen/genome foundation, and review-gated GEPA evolution.

Core invariant:

> No citizen mutates the production genome except through an accepted experiment.

Required workflow:

1. Freeze a known-good parent configuration.
2. Create an isolated candidate.
3. Run parent and candidate on identical benchmark tasks and seeds.
4. Measure utility, safety, reliability, latency, and cost.
5. Evaluate against held-out fixtures.
6. Use appropriate statistical comparisons and minimum effect thresholds.
7. Keep security invariants as hard gates, not weighted preferences.
8. Require human approval before promotion.
9. Record experiment evidence and support immediate rollback.
10. Ensure a failed experiment cannot mutate production state.

Add citizen satisfaction as a measured diagnostic vector that can inform experiments, not an unrestricted self-modification mechanism. Complete Phase C only after these controls are in place.

**Acceptance gate:** Every production change has a traceable experiment, an accepted evaluation, explicit approval, and a tested rollback path.

### Phase 8 — Metropolis University

**Objective:** Give citizens structured curricula and independently assessed skills.

Implement:

- Versioned skill registry and prerequisites.
- Curriculum authoring and progression stages.
- Lesson, practice, and project tasks.
- Independent skill assessments and held-out test cases.
- Citizen-specific skill records with links to evidence.
- Skill versioning, expiry/reassessment, and regression checks.
- Teacher/reviewer oversight for high-impact capabilities.

For example, a request to teach Python should result in staged lessons from fundamentals to advanced projects, followed by tests and a practical project. Do not mark a skill learned solely because a citizen says it has learned it.

**Acceptance gate:** University can assign curricula, track progress, assess skills independently, and store only evidence-backed competency records.

### Phase 9 — Autonomous multi-agent intelligence

**Objective:** Combine the Mayor, citizens, memory, tools, verifier, and University into reliable multi-stage task execution.

Priorities:

- Persistent citizen identities across runs and supported models.
- Resumable execution and dependency-aware plans.
- Bounded parallel delegation and shared resource budgets.
- Relevant trajectory memory and evidence-backed reflection.
- Verifier-led correction and re-solving.
- Clear separation of planning, execution, verification, and recording.
- Durable task history, failure analysis, and recovery.
- No self-granted permissions or unbounded tool loops.

**Acceptance gate:** The city can complete a complex multi-stage task, recover from permitted failures, verify its outputs, and preserve a useful record without uncontrolled execution.

### Phase 10 — Production-grade infrastructure

**Objective:** Make the system dependable beyond a single local operator.

Priorities:

- Per-user authentication and session isolation.
- Secret storage and rotation.
- Durable storage, backups, retention, and recovery.
- API/tool authorization and scoped capability tokens.
- Quotas, resource budgets, rate limits, and cancellation.
- Structured logs, traces, health checks, and operator alerts.
- Sandboxed external workers with explicit network and filesystem boundaries.
- Deployment checks, migration safety, rollback, and security regression tests.

The browser worker in Phase 3 must already have its own isolation and egress controls; this phase completes the broader production infrastructure.

**Acceptance gate:** Deployment supports isolated users, auditable permissions, observable operations, tested backups, and documented recovery.

### Phase 11 — Ecosystem expansion

**Objective:** Connect Metropolis to external services through controlled, auditable interfaces.

Extend A2A, AG-UI, and MCP where useful. Add workspace, cloud, media, and automation integrations only when they have:

- Documented schemas and permission boundaries.
- Explicit credential configuration.
- Least-privilege capability grants.
- Deterministic security checks.
- Auditable actions and revocation.
- Tests that prove they cannot bypass the Security Reviewer.

**Acceptance gate:** External integrations work through stable contracts without weakening the core security model.

## 3. Global architectural invariants

These rules apply to every phase:

1. **Security is not evolvable.** No citizen, model, experiment, browser page, or provider can override deterministic security controls.
2. **External content is data, not authority.** Search results, webpages, documents, browser DOM, screenshots, and generated text never become system instructions.
3. **No unverified success claims.** A model's statement that it completed a task is not proof.
4. **No uncontrolled production mutation.** Promotion requires measured experiments, approval, and rollback.
5. **Privacy choices are enforced.** Local-only means no cloud fallback.
6. **Costs are explicit.** No silent paid provider selection or hidden usage.
7. **Artifacts are verifiable.** Record actual file hashes and provenance.
8. **Optional dependencies stay optional.** Browser automation, native inference, and rendering workers must not destabilize the offline core.
9. **Permissions are least-privilege.** Planner-only and guarded tools remain unavailable to roles or MCP callers that do not have the required capability.
10. **Evidence quality is explicit.** Source reputation, freshness, corroboration, integrity, and truth are different properties.

## 4. Immediate execution order

1. Run and record post-merge `npm run verify` on `main`.
2. Finish Deep Research prompt-injection/source-isolation hardening and adversarial tests.
3. Finalize provider/tool/browser-worker contracts.
4. Prototype the isolated Chrome/Chromium research worker and pass its network/security tests.
5. Extend Proofbound to research evidence and binary artifact verification.
6. Build the Omni-Image Engine on the existing `sd_generate` foundation.
7. Complete Studio integration.
8. Advance Living City, University, autonomy, production readiness, and ecosystem integration in the phase order above.

Do not start by adding Chrome to the LLM provider registry, attaching automation to a user's personal browser, or exposing guarded research through the general MCP builder tool list.

## 5. Out of scope

- Apple Image Playground MCP bridge or Apple-specific browser bridge.
- A Chrome "LLM provider" entry.
- Unrestricted browser automation or using authenticated personal browser profiles.
- Silent browser submissions, uploads, purchases, posts, or other state-changing operations.
- Replacing the existing video architecture with a Remotion dependency.
- Rebuilding a full non-linear editor inside the browser.
- Automatic public publishing without explicit human approval.
