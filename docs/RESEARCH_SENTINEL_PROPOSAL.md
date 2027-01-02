# Metropolis Sentinel — proposed reliability research

**Status: AI-assisted research proposal for review (2027-01-01).** An isolated [public-development baseline lab](../research/sentinel/README.md) now supports initial simulator experiments. A [second-stage development lab](../research/sentinel/ALLOCATION_STUDY.md) implements a simple risk/reach product, an exact static reference and a local-consistency checker. The product has a concrete counterexample and no measured improvement over risk-only on the public sweep. A [third-stage conditional impact study](../research/sentinel/IMPACT_STUDY.md) replaces structural reach with fixed perturbation forecasts and tests a distinct mechanism stress suite. It fixes the original counterexample but ties risk-only under every local-check condition, at greater arithmetic cost. Two one-case wins occur only under an ideal global oracle. A [fourth-stage decision laboratory](../research/sentinel/decision/README.md) tests when to defer/spend variable verification credits for imperfect checkers and changing warning quality; the adaptive policy shows conditional improvements on the nominal public model but fails to beat stronger baselines under shifts. A [fifth-stage uncertainty lab](../research/sentinel/uncertainty/README.md) compares four model-mixture/regret variants across seven synthetic conditions and three caps. It finds a conditional B=6 advantage, but no aggregate B=2 or B=4 advantage in the declared loss and no consistently helpful online adaptation. No candidate is a production feature. No scientific novelty or generalizable performance claim has been established. Start with the [student protocol](RESEARCH_SENTINEL_STUDENT_PROTOCOL.md), including mentor request and German report scope.

## Problem and research question

A plausible but incorrect intermediate output can be accepted by downstream agents and produce an incorrect final release. Schema checks and signed receipts alone cannot establish semantic correctness. Can a dependency-aware allocation of a fixed number of independent semantic checks, performed before the selected handoffs are consumed, reduce incorrect releases compared to simple equal-budget policies while preserving correct completion?

This is a narrower question than building a general failure detector, adding providers, or inventing graph-based containment. Existing research already addresses these areas.

## Literature to study before implementation

- [MAST: Why Do Multi-Agent LLM Systems Fail? (NeurIPS 2025)](https://papers.nips.cc/paper_files/paper/2025/hash/b1041e52d3be19f0a9bc491657488e4a-Abstract-Datasets_and_Benchmarks_Track.html) and [MAST-Data](https://huggingface.co/datasets/mcemri/MAST-Data).
- [AgentForesight](https://arxiv.org/abs/2605.08715) and [AFTraj](https://huggingface.co/datasets/ZBox008003/AFTraj): prefix-level online auditing and labeled traces.
- [PrefixGuard](https://arxiv.org/abs/2605.06455v2): prefix warning and symbolic diagnosis.
- [From Spark to Fire](https://arxiv.org/abs/2603.04474): **close prior art** on graph-aware error cascades and mitigation.
- [Airlock](https://arxiv.org/abs/2611.06727): **close prior art** on graph-based selective post-alert containment. Review full methods before asserting any differentiation.

- [BRA-Audit](https://arxiv.org/abs/2608.14668) (August 2026 preprint): critical overlap; budget-constrained placement on a changing dependency graph, maximizing marginal reductions in exposure and enabling local recovery. Reviewed the abstract and method excerpts from the [available author-paper mirror](https://www.researchgate.net/publication/412348316_BRA-Audit_Budgeted_Runtime_Auditing_for_LLM_Multi-Agent_Systems_via_Cumulative-Exposure_Audit-Point_Placement); arXiv full text was inaccessible during this review. A graph-aware budgeted checker alone is not a defensible novelty claim.
- [CAVEAT](https://assets-eu.researchsquare.com/files/rs-11035327/v1_covered_383aeb72-0c5b-4fe8-9b95-83de9c32ba9e.pdf?c=1790760428) (2026 research preprint, abstract/method excerpts): uses dependency-weighted, cost-aware selection with verifier reliability and shared-error correlation. Strong adjacent prior art; do not claim novelty for a product of risk/impact/cost.

Prior-art comparison remains an explicit gate. The revised narrow question is whether structural versus semantic impact and locally consistent versus globally corrective verification change the relative success of equal-budget allocations. This is a question for the researcher to refine after reading the complete papers, NOT a proven novel gap. No external package or dataset was installed. The [student protocol](RESEARCH_SENTINEL_STUDENT_PROTOCOL.md) records the competition requirements and public failure anecdote. Dataset cards for MAST-Data and AFTraj identify CC BY 4.0; verify actual revisions, licensing and redistribution constraints before use. Static trace replay can evaluate warnings, not causal prevention. No models or data are downloaded in this proposal.

## Experimental boundary

Use the repository's existing bounded dependency-plan concepts, independent grading patterns and integrity receipts as references. Keep an offline experimental module separate from the server/agent runtime. Do not equate static architecture imports with runtime data provenance, or a signed receipt with semantic correctness.

1. Establish clean and deliberately faulty matched deterministic DAG tasks, with independent intermediate and final answer keys. Compare chain, branching and converging graph families.
2. Enforce the same information boundary, verifier, correction/abstention semantics and check budget for each policy. Check selectors must not see injected fault locations, expected answers or future execution.
3. Compare no checks, check-all (descriptive cost references), random, fixed-position, risk-only and reach-only; then investigate a combined risk/reach policy (first candidate tested without an advantage). Under unit costs cost is not an independent factor. Use development-only calibration and a precommitted, independently held test set.
4. Perform closed-loop execution: corrected handoffs actually change downstream computations. Record incorrect releases, correct completion, incorrect downstream outputs, false alarms, warning lead, attempted checks and resource usage. Do not count blocking every run as success.
5. Freeze a primary equal-budget contrast and outcomes before scoring; quantify uncertainty over independent base tasks. Report failures and negative results.
6. Only later consider authorized recorded model responses or public labeled trace evaluation, clearly distinguishing simulation, observational data and actual model interventions.

## Admission and stop conditions

- No new dependencies, installations, API credentials, accounts, provider calls, spending, or changes to operational permissions in this proposal.
- Literature overlap, test leakage, weak validators, or lack of reproducibility block a production integration. Similar findings in prior work should trigger a narrower experiment rather than a novelty claim.
- The researcher should choose, explain, derive, and test the approach personally; retain dated records of AI support, sources, changes and results.
- First deliverable: a small independently understood baseline study and comparison of the closest literature. Review before writing a production monitor. No main-branch change is implied.

## Tool and research discovery

Monitor public arXiv, major conference publications, Hugging Face model/dataset releases and GitHub code/issues for directly relevant updates. Record exact URLs, revision, license, limits, experimental value and adopt/evaluate/ignore decision. Favor reproducible primary evidence over trends or popularity; never auto-install discovered code.
