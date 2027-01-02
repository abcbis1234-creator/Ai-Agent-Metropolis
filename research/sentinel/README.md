# Sentinel development lab — milestone 1 (preserved baseline)

**AI-assisted engineering scaffold, not a finished scientific contribution.** This is a deterministic artificial arithmetic experiment. It does not evaluate real LLM agents, provide a validated Sentinel algorithm, reproduce the cited papers, certify competence, or change the runtime. No external data or models are loaded.

## Reproduce

From the repository root, using the existing Node.js installation:

```sh
node --test tests/sentinel-development.test.mjs
node research/sentinel/run.mjs --tasks 36 --budget 2 > /tmp/sentinel-development.json
node research/sentinel/run.mjs --tasks 36 --budget 1 > /tmp/sentinel-b1.json
node research/sentinel/run.mjs --tasks 36 --budget 3 > /tmp/sentinel-b3.json
node research/sentinel/run.mjs --tasks 3 --budget 2 --traces > /tmp/sentinel-traces.json
```

All commands are explicit, local and stdout-only. The CLI accepts `--seed` (1–80 alphanumeric/dot/underscore/hyphen characters), `--tasks` (3–240, divisible by three), `--budget` (1–3), and optional `--traces`. Invalid arguments fail. The default seed is public: **public-sentinel-dev-v1**. The report records version, seed, budget, task count, aggregate and graph-specific counts, paired comparisons, and each individual outcome. Trace mode exposes the post-run reference values for inspection, never to the selector. The optional selector function is a trusted *local code* seam, not a sandbox or plugin execution interface.

## What is actually tested

Each generated task has seven nodes, one output, and a chain, fan-out or converging directed acyclic graph. Each task is evaluated clean and with one bounded, schema-valid numerical perturbation at a chosen node. The same task, perturbation and draws are shared across policies. The Number-based executor consumes released parent outputs; a recursive BigInt reference independently computes each expected intermediate and final answer.

There are six baseline policies:

- `none` and `all`: no checks and every handoff checked, respectively. **Not equal-budget competitors.**
- `random`: seeded deterministic random ranking within an eligible wave.
- `fixed`: stable ascending node ID within each wave.
- `risk-only`: number of observed retry and missing-evidence flags (0–2). This is a toy warning score, not a calibrated probability.
- `reach-only`: number of distinct structural descendants (shared descendants count once).

The finite-budget policies share the wave quota `ceil((wave + 1) * B / totalWaves) - used`, capped at the number of eligible nodes. Quota unused in earlier waves is carried forward. The same check cost is one attempted check, including unavailable checks. Comparisons are meaningful only within this schedule and validator. Chain barriers contain a single candidate; rankings cannot differ there. The schedule can also limit variation in short graphs; improving task diversity and testing alternative **shared** schedules is a research opportunity.

The simulated observations use seeded draws with explicitly chosen probabilities (missing evidence: 55% at an injected node vs 20% otherwise; retry: 35% vs 10%). This synthetic correlation is deliberately transparent, not learned from traces. The immutable selector view includes current candidate IDs, observed value, two flags, score and potential descendant count, current wave, quota and a domain-separated selection seed. It excludes hidden fault labels, reference answers and future outputs. A trusted local operator with access to source code and public seeds can reconstruct the whole study; this is **not** confidential holdout isolation.

The selected semantic verifier uses an ideal, independent reference: it can perfectly detect and correct a faulty value even when an ancestor is wrong. A simulated unavailable verifier counts as an attempt and blocks the wave rather than releasing an unverified result. The current public generated scenarios have no unavailable verifiers; targeted fixtures test that path. The ideal verifier cannot issue a false alarm by construction, so zero measured clean checker false alarms is **not** evidence of real-world specificity. No model or service is called.

At the wave barrier, a corrected value is released and actually consumed by later computations. If any selected verifier is unavailable, the wave remains unreleased. The final result is correct, wrong-release, or blocked; blocked outcomes do not count as correct. The semantic blast radius counts **released** wrong descendant outputs; the raw radius also counts incorrect computations that were corrected or not released. Lead is untreated first bad downstream consumption wave minus treated first correction-alarm wave; missed and no-consumption cases are separate. A cap operation can naturally absorb an error. A faulty scenario is not necessarily a wrong final result, so the overall denominators remain all faulty runs.

## Initial development observation (not a competition result)

Reproduced with 36 public base tasks (12 per graph family), 36 clean and 36 faulty variants per policy, 432 policy runs in each budget setting. At B=2:

| Policy | Wrong releases / 36 faulty runs | Correct / 36 faulty runs | Correct / 36 clean runs | Attempted checks across 72 runs |
| --- | ---: | ---: | ---: | ---: |
| none | 35 | 1 | 36 | 0 |
| all | 0 | 36 | 36 | 504 |
| random | 22 | 14 | 36 | 144 |
| fixed | 20 | 16 | 36 | 144 |
| risk-only | 20 | 16 | 36 | 144 |
| reach-only | 20 | 16 | 36 | 144 |

These numbers confirm that the lab can measure different outcomes and equal spend; they **do not** establish significance, generalization, or superiority of any new policy. The three equal-count baselines at B=2 demonstrate why selecting a convenient benchmark or only one aggregate metric would be misleading. The public development suite is useful for discovering weaknesses, not final evaluation. This baseline runner deliberately has no combined algorithm, confidence interval, winner, or deployment eligibility. See the [milestone 2 allocation study](ALLOCATION_STUDY.md) for the later candidate, exact reference and negative results.

## Milestone 3 — conditional impact

The [impact study](IMPACT_STUDY.md) tests conditional perturbation forecasts and adds cap, cancellation, zero-gate, and linear-control stress cases. It fixes the small product-rule counterexample but **does not beat risk-only with the local checker** in any tested condition. The additional compute is measured separately; no held-out claim or deployment.

## Milestone 4 — adaptive decision laboratory

The [decision laboratory](decision/README.md) introduces variable-credit imperfect verification, multi-fault worlds, a dynamic-programming reservation score, exact finite-world observation-tree reference, four shift conditions and complete replay traces. Under the nominal public model it improves correct completion and cost relative to risk-early; signal shifts expose losses, and no held-out or production readiness claim is made. Earlier study interfaces remain unchanged.

## Milestone 5 — robust decisions under uncertainty

The [uncertainty laboratory](uncertainty/README.md) compares four model-mixture and regret policies against all ten M4 baselines using seven stress conditions, including hidden switches and correlated faults. The B=6 aggregate loss improves, but B=2 and B=4 do not; high-budget gains require additional actual credits. No policy promotion or independent validation.

## Next experimental gates (researcher-led)

1. Read the closest methods in the [research proposal](../../docs/RESEARCH_SENTINEL_PROPOSAL.md); review whether the precise pre-handoff check allocation question is genuinely distinct.
2. Independently derive additional task families and a more informative risk signal, add hand-calculable difficult fixtures (overlap, cancellation, recovery, false alarms, unavailable checks).
3. Derive and explain candidate policies; preserve the same observable information and check budget. Consider a small exhaustive optimal selection on tiny graphs as a separate oracle bound. Avoid tuning on final test data.
4. Freeze the comparator, semantic validator, scope, primary contrast, sample plan, costs and analysis before holding out teacher-controlled independent task families. Evaluate realistic imperfect validators as well as this oracle.
5. Keep exact versions, experiment logs, support disclosure and negative results. Never present public development outputs as blind or real-agent data.

No external dependencies/accounts, provider connections or compute expense were added. No server, router, tool permissions, memory, or production integrations have been changed. The research lab is not imported by the runtime. The entire change is removable without affecting production behavior.
