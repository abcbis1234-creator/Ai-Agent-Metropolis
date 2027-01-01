# Metropolis Sentinel — proposed reliability research

**Status: AI-assisted research proposal for review (2027-01-01).** An isolated [public-development baseline lab](../research/sentinel/README.md) now supports initial simulator experiments. The proposed Sentinel policy is not implemented or validated and is not a production feature. No scientific novelty or performance claim has been established.

## Problem and research question

A plausible but incorrect intermediate output can be accepted by downstream agents and produce an incorrect final release. Schema checks and signed receipts alone cannot establish semantic correctness. Can a dependency-aware allocation of a fixed number of independent semantic checks, performed before the selected handoffs are consumed, reduce incorrect releases compared to simple equal-budget policies while preserving correct completion?

This is a narrower question than building a general failure detector, adding providers, or inventing graph-based containment. Existing research already addresses these areas.

## Literature to study before implementation

- [MAST: Why Do Multi-Agent LLM Systems Fail? (NeurIPS 2025)](https://papers.nips.cc/paper_files/paper/2025/hash/b1041e52d3be19f0a9bc491657488e4a-Abstract-Datasets_and_Benchmarks_Track.html) and [MAST-Data](https://huggingface.co/datasets/mcemri/MAST-Data).
- [AgentForesight](https://arxiv.org/abs/2605.08715) and [AFTraj](https://huggingface.co/datasets/ZBox008003/AFTraj): prefix-level online auditing and labeled traces.
- [PrefixGuard](https://arxiv.org/abs/2605.06455v2): prefix warning and symbolic diagnosis.
- [From Spark to Fire](https://arxiv.org/abs/2603.04474): **close prior art** on graph-aware error cascades and mitigation.
- [Airlock](https://arxiv.org/abs/2611.06727): **close prior art** on graph-based selective post-alert containment. Review full methods before asserting any differentiation.

Prior-art comparison remains an explicit gate. Dataset cards for MAST-Data and AFTraj identify CC BY 4.0; verify actual revisions, licensing and redistribution constraints before use. Static trace replay can evaluate warnings, not causal prevention. No models or data are downloaded in this proposal.

## Experimental boundary

Use the repository's existing bounded dependency-plan concepts, independent grading patterns and integrity receipts as references. Keep an offline experimental module separate from the server/agent runtime. Do not equate static architecture imports with runtime data provenance, or a signed receipt with semantic correctness.

1. Establish clean and deliberately faulty matched deterministic DAG tasks, with independent intermediate and final answer keys. Compare chain, branching and converging graph families.
2. Enforce the same information boundary, verifier, correction/abstention semantics and check budget for each policy. Check selectors must not see injected fault locations, expected answers or future execution.
3. Compare no checks, check-all (descriptive cost references), random, fixed-position, risk-only and reach-only; then investigate a combined risk/reach/cost policy. Use development-only calibration and a precommitted, independently held test set.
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
