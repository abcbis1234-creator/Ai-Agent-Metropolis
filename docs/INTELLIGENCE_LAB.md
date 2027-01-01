# Metropolis Intelligence Benchmark Lab

**Version:** intelligence-comparison/1.0.0. This is a separate, local examiner for comparing independently collected model answers. It is not a provider connector, model trainer, production router, signed competence assessor, or claim that a real model has already been tested.

## Why a new lab?

The existing [Ground Truth Lab](GROUND_TRUTH_LAB.md) is a public fixed suite. The [private examiner](PRIVATE_EXAM.md) assesses one candidate on fresh programming/algorithm problems. Neither is a preregistered, repeated, matched comparison across several candidates. This lab precommits the candidate roster, version, fresh task seed, suite size and expiry, issues identical questions (different round order) to all candidates, and scores the entire batch once. No repository answers, seeds or per-candidate results are released with the question packets.

| Preset | Distinct questions per candidate | Second round | Total attempts per candidate | Intended use |
| --- | ---: | ---: | ---: | --- |
| pilot | 24 | 24 | 48 | Descriptive initial experiment; never emits review recommendations |
| standard | 48 | 48 | 96 | Larger exploratory paired comparison; may abstain |

Two to four preregistered candidate labels are required. The maximum experiment is 384 attempts (4 x 96), each supplied by an authorized external examiner, not automatically submitted to a service. Six equally represented categories include arithmetic (signed balances, extrema), logic (unique ordering), data (inclusive filtering, group aggregation), planning (parallel dependency scheduling), code-trace (bounded pseudocode), and source-evidence (local fictional record selection with scope/validity/ties). Deliberate variants exercise increasing/decreasing balances, empty groups, chain/branch dependency graphs, divisibility, stale/unverified/wrong-scope evidence and no eligible sources. Code-trace is **not code generation or execution**; source-evidence is **not live web research**. Writing and creative quality are not scored by these exact-answer tasks.

Private cryptographic seeds produce reproducible local tasks, unique IDs and two packet orders. The generator is versioned, public code; freshness does not by itself prove a confidential holdout. The trusted examiner must keep the private seed and grader inaccessible to candidates, and use fresh isolated contexts for each answer. An experiment may be performed only once before its seven-day expiry. This protocol records external assertions, not actual served provider identity or proof that the instructions were followed. A candidate label should be a non-sensitive short identifier for one fixed model and configuration.

## Run the offline lab

Requires the Node runtime already used by Metropolis. It makes no provider requests, probes, downloads, extra installs or automatic expenditure. Use only separately authorized candidate outputs; **do not create new provider accounts, set billing or change model-access rules as part of this lab**. A separate trusted examiner controls the local workspace. The lab CLI is never imported by the application server or agent runtime.

```sh
# In the repository, create a NEW directory outside it, in a trusted parent.
# Generic labels can be mapped to authorized model/config identities privately.
umask 077
LAB="$HOME/metropolis-intelligence-eval-001"
npm run --silent eval:intelligence-lab -- create "$LAB" pilot candidate-a candidate-b

# One template per candidate AND round. Use a private file for each.
npm run --silent eval:intelligence-lab -- template "$LAB" candidate-a 1 > "$LAB/a-r1.json"
npm run --silent eval:intelligence-lab -- template "$LAB" candidate-a 2 > "$LAB/a-r2.json"
npm run --silent eval:intelligence-lab -- template "$LAB" candidate-b 1 > "$LAB/b-r1.json"
npm run --silent eval:intelligence-lab -- template "$LAB" candidate-b 2 > "$LAB/b-r2.json"
```

The only candidate-facing files are `round-1.json` and `round-2.json`, and only one individual question prompt should be presented in a fresh context at a time. Both rounds are the same questions in different orders; round 2 must not receive results, prior prompts/responses or advice from round 1. Do not retry, repair, optimize prompts per model, cherry-pick or reveal expected answers. No candidate should have access to the private plan, templates of other candidates, receipts or reference generator. Collect every first response, including wrong answers and errors. The model must provide the requested JSON answer only; the examiner stores the raw response string without editing. Templates include a null status, which intentionally fails validation until the examiner records an actual outcome. IDs, hashes, candidate, round, and the complete row list must remain unchanged.

An illustrative **single row** (the real template supplies IDs/hashes):

```json
{
  "id": "copy-question-id",
  "promptHash": "copy-question-hash",
  "status": "completed",
  "answer": "{\"final\":3,\"minimum\":-2,\"maximum\":5}",
  "durationMs": null
}
```

Status is one of `completed`, `no_response`, `truncated`, `output_limit`, `rate_limited`, `timeout`, `transport_error`, `cancelled`. A refusal or malformed **complete** response is recorded as `completed` and graded wrong; an incomplete response never passes, even if its visible text happens to be correct. For a non-completion keep the raw partial answer or empty string if none. Each recorded answer is bounded to 1024 UTF-8 bytes as a JSON-encoded string (including quotes and escaped characters); if a response exceeds this limit, record `output_limit` with a bounded prefix. Do not repair it to fit. Retain the original external record privately if an audit is needed; the hash covers only the supplied bounded string. `durationMs` must be a measured integer in [0,300000] or `null` if unknown/out of range, not invented or estimated. All attempt statuses and timings are self-reported.

After all candidates/rounds are recorded:

```sh
npm run --silent eval:intelligence-lab -- score "$LAB" \
  "$LAB/a-r1.json" "$LAB/a-r2.json" "$LAB/b-r1.json" "$LAB/b-r2.json"
```

The trusted directory is mode 0700 and the plan, packets, templates, submissions and report must be private regular files (0600 on POSIX). Input files are bounded to 64 KiB, symlinks/nonregular files are rejected, and storage must be outside the repository. Do not commit any exam files or raw external responses. The initial creation and final `report.json` use exclusive writes and fsync. Concurrent scoring may compute twice, but only one complete report can be accepted. No report is emitted before the full batch validates and its receipt is written; a crash leaving a partial report consumes that experiment, requiring private examiner reconciliation. The local filesystem boundary is not a malicious-operator defense: a human with access to the plan/directory could tamper with files or secretly rerun candidates. The CLI does not sign receipts or attest identity.

## How to interpret report.json

- Exact JSON grader rejects wrong values/types, additional/missing keys, malformed or duplicate keys, unsafe numeric representations, and incomplete statuses. A declared `completed` attempt is distinct from a correct answer. The report retains hashes and outcome codes, not source prompts, expected values, raw answers, private seed, credentials or provider settings. Labels are examiner-provided; do not put sensitive information in them.
- Per candidate: round 1 and round 2 correct totals, completion and failure-type counts, per-category results, repeated successes (correct in both rounds), disagreements, Wilson interval over distinct questions, and median/p95 of externally reported completed response durations with sample count. Missing timings are excluded, never treated as zero. Latency is descriptive, not selection evidence; no usage/billing measurements are inferred.
- For every pair of candidates and each scope (overall + six categories), compare *the same distinct question*, counted as success only when it passes in both rounds. Report paired wins/losses, both/neither successes, absolute effect, exact two-sided McNemar p-value, and Holm adjustment over all pairs and scopes. Two rounds must not be presented as twice as many independent questions. Intervals and p-values are **exploratory for narrow generated tasks**, not evidence of population-level or general intelligence superiority.
- `observedLeader` is only a unique highest repeated-success count on that scope, null for a tie. A `reviewCandidate` is deliberately conservative: only on standard, at least 75% repeated success, disagreement <=12.5%, completion >=87.5%, and at least 25 percentage-point paired advantage with Holm-adjusted p <=0.05 against every other candidate. Otherwise the lab abstains with an explicit reason. These are engineering review thresholds, not claims of formal qualification. With small/heterogeneous samples or several candidates, abstention is expected even with differing observed scores.
- Every report declares `identity: externally_supplied_answers_not_attested`, `certification: not_assessed` and `routingEligibility: none`. The production router, Academy, memory, permission system and provider quotas are unchanged. No result authorizes a live call or automatic promotion. A future reviewed milestone needs identity-bound observed managed-provider attempts across fresh experiments, repeated evidence, and separate authorization/review before correctness affects routing.

## Verification

```sh
VILLAGE_OFFLINE=1 VILLAGE_SKIP_DOTENV=1 node --test tests/intelligence-lab.test.mjs
VILLAGE_OFFLINE=1 VILLAGE_SKIP_DOTENV=1 npm run verify
```

The tests generate 1,536 tasks across 32 deterministic private-seed controls, independently verify all six task families (including brute-force unique order and discrete-time scheduling), exercise exact grading, packet/round/roster tamper checks, expiry, partial responses, missing/duplicate evidence, ties, conservative thresholds, repeatability, latency and failed-attempt accounting, four-candidate comparisons and real one-use filesystem receipt behavior. The perfect and wrong-answer controls are repository-authored synthetic fixtures, **not real model results**. Tests use no network, API credentials or new dependencies. There is intentionally no live-provider acquisition endpoint, automatic benchmark schedule, or production router change.
