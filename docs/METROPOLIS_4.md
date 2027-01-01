# Metropolis 4.0 — capability through verified execution

## Release slice 1: Mission integrity and evaluation honesty

The goal is an agent city that produces correct, traceable deliverables, not a city that merely runs many agents. This is the first reviewable 4.0 slice, not a declaration that all of 4.0 is ready. Package version remains 3.0.0 until a reviewed release.

### Execution contract

1. The planner must emit complete JSON, or one complete JSON fence, with a `steps` array of at most eight entries. Each entry names a registered tool, has validated arguments, and may reference original zero-based step indices in `dependsOn`. Unique tool names are supported for backwards compatibility. Never repair truncated execution plans or silently drop a step.
2. Reject the entire plan before the first tool call on missing, self, ambiguous, cyclic, unknown-tool, invalid-argument, out-of-scope or over-budget steps. Roles and security decisions retain their existing restrictions. The planner and default benchmark now agree with its existing security schema: artifact steps carry complete content, not a requirement-only request; basenames are checked before execution. The separate tool-level authoring overload is not enabled in the planner contract.
3. Compile the dependency graph before execution. Only known read-only calculator, clock and recall calls can share a parallel level. Serialize state-changing and guarded calls, and expose approval requests before waiting for a decision.
4. Save an execution checkpoint with a fingerprint of the plan, schedule and allowed tool scope, plus each node's state. Persist running markers before calling tools, and persist the level's terminal results before streaming completion. A failed, denied or blocked prerequisite blocks downstream work without attempting it.
5. On resume, replay results from completed levels, verify the fingerprint and execute only pending levels. A running marker (effect may have happened already), incompatible checkpoint, legacy partial result array or inconsistent dependency result stops automatic resume. Do not retry an uncertain side effect by guessing. A new approved mission is a separate run and does not resolve an old effect.
6. Emit per-step status and an execution summary. A valid zero-tool plan has status `no_tools`, not a 100% tool success rate. A completed mission may have failed tools; `mission_execution_summary` is execution evidence, not proof of correct final task delivery.

### Evidence contract

- The bounded calculator grammar consumes every input character, supports decimal arithmetic, parentheses and unary signs, and rejects malformed tokens, unsupported operators, nonfinite results and excessive nesting. Verification recomputes from the original expression rather than checking that the answer is merely a finite number. This uses JavaScript number precision, not arbitrary precision or a symbolic math engine.
- Benchmark suite 2.0.0 grades the terminal reviewer answer after a completed stream, not the initial draft, brief, raw SSE or incomplete run. Partial tool execution is not benchmark success.
- Default tasks that explicitly require `write_artifact` require captured tool files; text reconstructed from a code fence or chat is useful for inspection but not proof that the tool delivered an artifact. Declared file size and SHA-256 are checked against the bytes read from the run directory.
- Coding and security rubrics still use structural heuristics, clearly named as such; they do not compile or execute generated code or guarantee that it is secure. The logic fixture now requires one exact, machine-readable solution rather than matching words in the question. A constant distribution of benchmark failures cannot establish ICC; report null.
- Each benchmark-suite invocation has fresh run identifiers. Skip provider pacing only for explicitly offline mock runs.
- The previous suite and new suite have different criteria; compare only like-for-like versions. The offline mock provider demonstrates pipeline behavior, not intelligence.

### Reproduce

```sh
VILLAGE_OFFLINE=1 npm run audit:mission
VILLAGE_OFFLINE=1 npm run verify
```

The mission audit exercises the real orchestrator, real JSON store, strict disk write errors, invalid plans, blocked dependents, guarded approval denial, checkpoint replay after reopening the store, uncertain resume rejection, arithmetic and benchmark grading. It uses no paid provider or external credentials. CI verifies the full repository on the pinned Node version.

### Known boundaries

- No claim of live model competence, end-to-end video production, arbitrary code execution, or a full 4.0 release. No local model downloads, paid API calls or expanded tool permissions.
- Resume protection is conservative: certain interrupted read-only calls might safely rerun, but the current implementation refuses all ambiguous running markers. The JSON store uses atomic snapshots and file fsync, not a distributed transaction. An external side effect and checkpoint cannot be made atomically exactly-once. Backup recovery and independently executing stores may require manual reconciliation. Budget projection is per execution/resume; cumulative token/cost accounting across interruptions remains a separate milestone.
- The benchmark's exact logic fixture and arithmetic checks are narrow ground truths. Code and research require independent correctness, source and artifact evaluations. The mock provider's all-fail result is expected and cannot be treated as live model quality.
- No new connectors or services, no changes to main, no automatic merge. The separate animated-shorts studio is out of scope.

## Phase 2 implementation checkpoint

The first ground-truth laboratory slice is implemented in [GROUND_TRUTH_LAB.md](GROUND_TRUTH_LAB.md). It adds 48 versioned deterministic tasks across six categories, exact JSON and real file outcome grading, 472 grader controls, a real artifact positive/negative control, a no-credential mock harness, and answer-only external candidate scoring/comparison. The mock completed 48/48 tasks across two splits and solved 0/48; this is a truthful local baseline, not a live model result. Real-provider identity, private held-out tasks and repeatability remain necessary before routing or competence promotion.

## Phase 3 implementation checkpoint

[Adaptive Routing](ADAPTIVE_ROUTING.md) adds fail-closed hosted free-model admission
at selection and request time, governed fallback, local quota reservations and
cooldown, bounded per-model/category transport evidence, and actual selected
endpoint/requested-model traces. Explicit mock is isolated; public benchmark
submissions remain diagnostic, not model qualification. A real private held-out
evaluation and verified provider identity are still needed before promoting
models by task correctness. Legacy automatic Genesis evaluation is deferred to
the manual review path because its direct provider adapter bypassed admission.

## Phase 3 — Intelligence Benchmark Lab

The [Intelligence Benchmark Lab](INTELLIGENCE_LAB.md) adds private seeded tasks,
24/48 distinct questions across six categories, two matched rounds, a fixed
2–4 candidate roster, exact grading and conservative paired comparisons with
explicit abstention. It records externally supplied outcomes/timing without
raw responses or seed in the report. It does not assert provider identity,
make live calls, or promote models. Identity-bound managed evaluation and
regular independent replication are still open before quality-based routing.

## Ordered next release slices

| Slice | Main deliverable | Acceptance evidence |
| --- | --- | --- |
| 2 — Ground truth task lab | Frozen, versioned task fixtures for deterministic reasoning, data transforms, research provenance and read-only analysis; independently scored deliverables; separate held-out fixtures | Exact-answer tests with wrong-answer controls; tool-artifact bytes match expected outcomes; publish failure cases and paired baseline/candidate results |
| 3 — Cost-aware provider selection | Upgrade the existing free-first router on validated performance, availability and documented provider quotas; route only configured authorized providers | Same fixture versions, actual model identity, reproducible scores, fallback trace, no secret exposure, no automatic spending; explicit live-run approval before any chargeable request |
| 4 — Durable learning | Quarantine unverified lessons, revisions with provenance and dependency freshness, per-run budget ledger, explicit interrupted-effect reconciliation | Contradiction and stale-memory tests, replay/duplicate controls, cumulative budget tests, reviewer approval for capability promotion |
| 5 — Metropolis operator console | One mission view with truthful task state, evidence/artifacts, budget, approvals, cancel/resume and reason for each failure | Real browser/API end-to-end tests, no simulated successful task or hidden failure; keyboard/mobile usability |
| 6 — Release gate | Integrate frozen evals, security boundaries, rollback and migration checks; document supported tasks and limits | Green CI on reviewed commit, independently validated examples, versioned release report; human merge |

Work sequentially through dependencies, or split independent fixtures/docs into separately reviewed branches. Use Kilo Code for isolated fixture improvements and Codex for runtime integration/review; never direct both to edit the same files or push to the same branch. Start from the exact reviewed SHA and keep the acceptance results with every PR. Do not grow the agent population or add dependencies unless a measured failure justifies the change.

## Research basis

- [Anthropic — Building effective agents](https://www.anthropic.com/research/building-effective-agents): use composable, bounded workflows when they are sufficient; ground feedback in tool and environment outcomes.
- [Anthropic — Demystifying evals for AI agents](https://www.anthropic.com/research/demystifying-evals-for-ai-agents): evaluate outcomes and traces, not just persuasive final text.
- [OpenAI — A practical guide to building agents](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf): layer guardrails and human oversight; permission boundaries remain independent of model output.

The architecture choices above are adapted to this repository's actual code and offline constraints, not presented as external claims of performance.

## Phase 4 — Academy practice foundation

[Metropolis Academy](ACADEMY.md) provides a bounded, versioned, deterministic practice loop with persistent citizen progress, Socratic feedback and fresh transfer tasks. Its results are explicitly not signed competence evidence and do not authorize any additional tool or model access. The remaining durable-learning roadmap (lesson quarantine, provenance, freshness and cumulative budget reconciliation) remains open.

## Phase 4 — independent examination

[Private examiner](PRIVATE_EXAM.md) adds an offline, one-attempt fresh binary-search transfer examination with a private examiner plan, answer-only question packet and exact independent scoring. It also hardens current signed-competence validity and storage acknowledgement. External submissions remain unattested and cannot certify a citizen or change the model router. A separately trusted examiner and observed real model identity are still required.

## Phase 4 — programming Academy expansion

Python fundamentals now joins binary search as a separate versioned curriculum in the Academy: six code-reading and constrained debugging topics with diagnostic, guided and fresh-transfer stages. Both manual and governed model tracks preserve separate progress by topic and curriculum. The independent Python examiner adds 24 fresh, balanced tasks with distinct templates and oracle, preserving the original private exam protocol. Neither practice nor an exam receipt proves general code-writing skill, identity, model training or signed competence. No provider, dependency, execution permission or automatic model call was added.

## Phase 4 — bounded program construction and examination

The third Academy curriculum moves from exact-output prediction to small function construction: branching, filter/count, conditional totals, and longest contiguous runs. Every solution is checked across 16 inputs inside a strict, operation-bounded Python-style grammar with no access to host code execution, tools, files or network. A separate private exam profile measures 12 different tasks across 120 input evaluations using independent reference oracles. These public curricula and finite external exams do not imply fine-tuning, general programming competence, observed identity, or signed certification. The existing provider route, permissions and earlier exam formats remain unchanged.
