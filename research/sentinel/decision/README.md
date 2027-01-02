# Sentinel milestone 4 — adaptive verification decision laboratory (2027-01-01)

**AI-assisted engineering scaffold / public exploratory experiments.** No claim of novelty, real-agent performance, blind generalization, or production readiness. Milestones 1–3 remain intact, including their negative results. The new lab is independent of the runtime and existing experiment interfaces.

## Fundamental change: decide whether, when, and how to verify

Previously the rankers were mostly forced to spend a fixed number of identical checks. Now each wave presents an online decision: skip/defer, spend on a quick check, or spend more on a stronger check. Choose no more than one check per candidate, subject to the remaining credit budget. Multiple faults, imperfect validators, variable prices, inherited errors, and abstention are modeled explicitly. This is a new artificial experimental setting, **not** a direct continuation of the earlier equal-attempt numerical scores.

Research question for review: does an online budget-reservation policy improve correct completion and reduce wrong releases compared with greedy, paced, and fixed strategies when check reliability and evidence are uncertain? Does the answer change under miscalibration? Existing work on budgeted auditing, verification allocation and uncertainty is close prior art (see [proposal](../../../docs/RESEARCH_SENTINEL_PROPOSAL.md)); do not claim this is a new scientific method without a full literature comparison.

### Public scenario protocol (fixed before the sweep)

Seed `public-sentinel-decision-v1`, 192 base-case IDs (48 each: braided, fork-join, cancellation, staggered), eight nodes, one output, maximum wave width three. Each natural case independently injects a bounded ±1–4 error per node under the environment's fault probability. Natural cases can contain zero, one or multiple faults; the forced-clean partner shares its graph and **all** uniforms, but removes every fault. Forced-clean cases measure collateral damage; they are not added into the natural population to calculate accuracy. Same graph and draws across policies, budgets and environments. These are only four synthetic template families, not a population sample or unseen tasks. Actual draws are private to the engine; publicly available source/seeds make this study reproducible, not confidential.

Warning flags are independent conditional on current injected fault, with probabilities below. In the shifted-signal environment both the fault prevalence and warning quality change. Policy assumptions stay nominal even under the two shifts; they are not informed of the actual environment name or rates.

| Quantity | Nominal | Shifted signals |
| -- | --: | --: |
| Per-node injection probability | .18 | .30 |
| Evidence flag given local error / no local error | .55 / .20 | .32 / .28 |
| Retry flag given local error / no local error | .35 / .10 | .20 / .18 |

| Checker | Nominal detect / false replacement / unavailable | Shifted verifier detect / false replacement / unavailable | Price, unary or root / merge |
| -- | -- | -- | -- |
| Quick | .80 / .04 / .02 | .56 / .12 / .06 | 1 / 2 |
| Strong | .96 / .01 / .01 | .84 / .035 / .025 | 2 / 3 |

These are intentionally chosen simulator parameters, not measured LLM rates or financial prices. Detection and false replacement probabilities are conditional on availability. A check computes the current operation with BigInt using already released inputs; a detected local discrepancy is replaced by that local answer, while a false replacement changes a locally valid value by ±1. Verification may confirm a wrong inherited value, miss a new fault, produce a wrong result, or be unavailable. The same uniforms are used across modes, so the modes' outcomes are correlated by construction. The reference answer is computed independently by the previous recursive evaluator; the checker shares the operational definition of arithmetic and is not an independent LLM or human judge. No check can see the gold answer.

Every chosen check is attempted and charged, including unavailable checks; no action is selected after a budget is exhausted. If any selected checker is unavailable, the whole wave is withheld and the run blocks. There is no backfill or retry. Downstream operations consume only released values. Output is correct, wrong, or blocked. All outcomes are reported, even incorrect clean runs. Credits are a hard cap, not necessarily equal realized cost; forecasts, reservation computations, and verifier credit prices are separate quantities.

### Shared observation and action contract

The selector receives immutable observed values, warning flags, current prices, remaining credits, prior released observations and verdicts, and known future wave slots/prices. It does not get true fault labels, gold answers, actual verifier outcomes before checking, or future observations. A lazy conditional forecast from milestone 3 is available to every selector; only the forecast ablation invokes it. Selectors are trusted offline functions, NOT a sandbox. The engine validates all plans, disallows duplicate IDs or unavailable modes, rejects overspending, and commits current-wave releases atomically after checks. Detailed post-run traces expose private labels for scientific inspection; do not use them as a policy interface or independent held-out evidence.

## Methods and comparators

- No checking (descriptive zero-cost reference); fixed early/late, seeded random early, Bayesian-risk early (quick or strong), and paced Bayesian-risk (quick). For paced checks the unlocked credit quota is the previous ceiling schedule, but variable prices can leave unused credit. Late reserve selects the latest affordable quick-check slots using public topology.
- Greedy-utility: choose the best subset of current-wave modes with nonnegative immediate modeled utility, ignoring future opportunities.
- Reserve-risk: same utility, but optimize immediate choice plus a dynamic-programming value of remaining budget across future waves.
- Reserve-impact: same reservation algorithm and assumptions, with conditional impact I/8 replacing 1 for **currently observed** nodes only. Future influence remains 1 in both reservation policies; no tuning of forecast strength after observing results.

For the four warning states, compute P(local discrepancy | flags) from the nominal prior and conditional likelihoods by Bayes' rule. Let p denote that posterior, i current conditional influence, s sensitivity, f false-replacement rate, u unavailability, and c credit cost. The additive surrogate score is

```
U(p,i,m,c) = (1-u) * i * (p*s - (1-p)*f) - 0.65*u - 0.015*c
V(t,b) = E_over_joint_flags[ max_feasible_plan (sum U + V(t+1,b-cost(plan))) ]
V(T,b) = 0
```

At the current observed wave maximize the same expression with the actual observed flags instead of integrating them. Skip is always an option. Enumerate at most 3^3 mode plans per wave and 4^3 possible joint signal vectors per future wave. Compute a remaining-budget table (0–6 credits) from the last wave backward. Work is counted as enumerated feasible plan evaluations and joint signal states; forecast computations separately counted. No API calls. Equal resource cap **does not** equate total compute.

This recurrence is exact only for an invented **additive surrogate** with independent synthetic flags/future benefits; it is not exact expected final correctness. It ignores correlated consequences, interactions between repairs, survival dependence after a block, hidden fault timing, and more. Influence is a fixed perturbation fraction, not expected avoided errors. In particular a miscalibrated nominal posterior can cause poor deferral decisions. The simple greedy ablation isolates the value of reservation under that modeled utility, and reserve-risk isolates the incremental effect of forecasting. Exactness for the surrogate is verified against a separate brute-force recursive enumeration on a tiny problem.

**Measured decision loss** = 1 for wrong final release, 0.65 for blocked, 0 for correct, plus 0.015 per actually spent credit. The weights are illustrative, not empirically justified; cost, correct completion, wrong and blocked are always reported separately. An alternative blocked penalty of 1 tests the stricter interpretation. Do not equate reducing loss with eliminating error or silently count blockage as correctness.

## Exact observable-information reference

The separate finite-world planner knows only a **supplied weighted model** for a common fixed graph of at most four nodes, at most 16 worlds, budgets 1–3. Replay each world with an agreed decision prefix; partition worlds by exactly the observations available at the next decision (including released history and remaining budget), never by hidden labels. Enumerate every feasible plan for each indistinguishable group; recursively minimize weighted terminal loss, then spent credit, then canonical plan order. After the budget is spent, replay to the terminal result. The public graph is fixed, so the conditional forecast is determined by the observed frontier. Replay count capped at 20,000; exceedance fails rather than returning an unproved optimum.

This is exact for this finite model, objective, and action class, **not** a real-world or general optimal policy. It is stronger than the heuristic in distribution knowledge; on a fixed graph observed numerical values can identify specific artificial faults. It never knows which supplied world is realized. It is an informative upper-reference/lower-loss benchmark, not a fair held-out comparison.

Hand example: two nodes, n0=4, n1=n0+2. Clean world weight 4; root +1 world weight 3; final +1 world weight 3. Identical warning flags, no check errors, B=1. Clean and late-fault worlds are observationally identical at the root, so one common action (defer) is optimal for both. The root-fault world presents raw 5 and is checked immediately. At n1, check only the observed late error. Exact decision tree: 10/10 weighted correct, 6 credits, mean loss .009. Fixed risk-early, fixed late, greedy, and both reservation policies achieve 7/10 weighted correct, 10 credits and mean loss .315 on this toy distribution. Thus even the new adaptive score is **not optimal**. No weights are empirical. The test verifies the manual optimum and shared observation partitions.

## Public experimental results

46,080 policy executions = 192 base case IDs × 2 variants × 10 policies × 12 conditions. Reuse across conditions and clean partners is intentional; **not 46,080 independent samples**. Four environments (nominal, only quality shift, only signal shift, both shifts), B=2,4,6. The suite uses actual independent node injections conditional on the specified artificial environment; report natural workload results including no-fault cases. The full grid is reproducible with the CLI. This is exploratory; no formal preregistration, confidence interval or blinded test. Tables describe the whole condition grid rather than selecting a favorable cell.

### Nominal model, four-credit cap (illustrative main comparison)

Each row contains 192 natural cases (160 injected, 32 with no injected fault), plus a separate 192 forced-clean cases.

| Policy | Correct | Wrong | Blocked | Credits | Checks | Strong | False replacements | Mean loss | Clean correct |
| -- | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| none | 55 | 137 | 0 | 0 | 0 | 0 | 0 | 0.714 | 192 |
| fixed-early | 77 | 99 | 16 | 755 | 755 | 0 | 27 | 0.629 | 153 |
| fixed-late | 74 | 105 | 13 | 744 | 560 | 0 | 24 | 0.649 | 152 |
| random-early | 76 | 97 | 19 | 755 | 755 | 0 | 25 | 0.629 | 153 |
| risk-early | 79 | 95 | 18 | 755 | 755 | 0 | 25 | 0.615 | 153 |
| risk-strong | 77 | 110 | 5 | 766 | 383 | 383 | 1 | 0.650 | 185 |
| paced-risk | 83 | 95 | 14 | 647 | 558 | 0 | 17 | 0.593 | 161 |
| greedy-utility | 76 | 111 | 5 | 766 | 404 | 362 | 1 | 0.655 | 185 |
| reserve-risk | 95 | 84 | 13 | 708 | 507 | 100 | 11 | 0.537 | 170 |
| reserve-impact | 98 | 80 | 14 | 662 | 449 | 121 | 9 | 0.516 | 169 |

Against risk-early: reserve-impact changes correct 79→98, wrong 95→80, blocked 18→14, credits 755→662. This is +19 correct (9.90 percentage points), −15 wrong (7.81 points), and −93 credits (12.32% fewer). Paired movements: newly correct 38, lost correct 19; wrong avoided 37, introduced 22. Versus stronger paced-risk: 83→98 correct, 95→80 wrong, 14→14 blocked, 647→662 credits (**more** credits). Versus reserve-risk: 95→98 correct, 84→80 wrong, 13→14 blocked, credits 708→662. Most improvement over greedy comes from reservation itself, not the forecast alone.

Reserve-impact additionally evaluates 125,255 feasible plans, 13,980 joint signal states, 11,819 forecasts and 39,007 future arithmetic operations on these 192 natural runs. This overhead is substantial; credit reductions are not total cost reductions. Forced-clean control: 169 correct, 9 wrong, 14 blocked. These failures are deliberate consequences of the imperfect check model, not claims about actual model behavior.

### All conditions: measured mean loss (lower is better)

The lowest non-reservation comparator is shown per condition for descriptive analysis only; choosing a baseline retrospectively is not a preregistered comparison.

| Environment | B | Risk early | Greedy utility | Reserve risk | Reserve impact | Best non-reservation comparator (loss) |
| -- | --: | --: | --: | --: | --: | -- |
| nominal | 2 | 0.659 | 0.670 | 0.588 | 0.568 | paced-risk (0.619) |
| nominal | 4 | 0.615 | 0.655 | 0.537 | 0.516 | paced-risk (0.593) |
| nominal | 6 | 0.610 | 0.615 | 0.517 | 0.518 | paced-risk (0.595) |
| validator-shift | 2 | 0.700 | 0.687 | 0.668 | 0.656 | risk-strong (0.686) |
| validator-shift | 4 | 0.726 | 0.675 | 0.620 | 0.598 | greedy-utility (0.675) |
| validator-shift | 6 | 0.759 | 0.651 | 0.614 | 0.601 | risk-strong (0.651) |
| signal-shift | 2 | 0.802 | 0.823 | 0.803 | 0.782 | fixed-late (0.793) |
| signal-shift | 4 | 0.776 | 0.811 | 0.809 | 0.791 | fixed-early (0.764) |
| signal-shift | 6 | 0.746 | 0.808 | 0.817 | 0.810 | fixed-early (0.740) |
| joint-shift | 2 | 0.821 | 0.819 | 0.791 | 0.770 | fixed-late (0.800) |
| joint-shift | 4 | 0.815 | 0.823 | 0.825 | 0.803 | fixed-late (0.790) |
| joint-shift | 6 | 0.832 | 0.814 | 0.820 | 0.809 | fixed-late (0.794) |

### All conditions: reserve-impact versus risk-early (natural outcomes)

| Environment | B | Δ correct | Δ wrong | Δ blocked | Δ credits |
| -- | --: | --: | --: | --: | --: |
| nominal | 2 | +16 | -20 | +4 | -15 |
| nominal | 4 | +19 | -15 | -4 | -93 |
| nominal | 6 | +19 | -9 | -10 | -145 |
| validator-shift | 2 | +6 | -12 | +6 | -21 |
| validator-shift | 4 | +30 | -11 | -19 | -91 |
| validator-shift | 6 | +42 | -5 | -37 | -86 |
| signal-shift | 2 | +2 | -7 | +5 | -3 |
| signal-shift | 4 | -3 | +6 | -3 | -76 |
| signal-shift | 6 | -10 | +22 | -12 | -129 |
| joint-shift | 2 | +7 | -15 | +8 | -8 |
| joint-shift | 4 | +5 | +6 | -11 | -81 |
| joint-shift | 6 | +16 | +20 | -36 | -63 |

Reserve-impact beats risk-early in mean loss in 10/12 settings, and the descriptively best non-reservation comparator in 8/12. It loses to risk-early under signal shift at B=4 and B=6; it loses to better fixed comparators under joint shift at B=4 and B=6. It is worse than reserve-risk at nominal B=6 by a small amount. Under joint shift at B=6 it produces **more wrong releases** than risk-early despite increasing correct completion, because fewer cases block. The wrong-release metric and correct-completion metric cannot be collapsed into a claim of superiority.

### Loss sensitivity (fixed observed policies, no reoptimization)

Changing the evaluation weights, not rerunning/tuning policies, gives the following 12-cell win/tie/loss counts for reserve-impact vs risk-early. The perturbation is an illustration of decision dependence on values, not a statistical analysis.

| Block weight | Credit weight | Wins / ties / losses |
| --: | --: | --: |
| 0.65 | 0.015 | 10 / 0 / 2 |
| 1 | 0 | 10 / 0 / 2 |
| 1 | 0.015 | 10 / 0 / 2 |
| 1 | 0.05 | 11 / 0 / 1 |
| 0.65 | 0 | 10 / 0 / 2 |
| 0.65 | 0.05 | 10 / 0 / 2 |

**Decision:** there is now a measurable conditional development improvement, not a robust superiority or readiness claim. Reservation under a well-specified nominal model can help, but poorer signal calibration removes the advantage. Costs in an actual model workflow, correlated judges, graph inference, external validity, and independently held families are untested. The next research hypothesis should be student-derived: e.g. robust allocation under uncertain evidence quality, using preregistered uncertainty sets and strong alternatives rather than adjusting this lab to win its own public grid. Do not tune against the four public conditions and call them validation. A teacher/reviewer should hold independent tasks. Review relevant prior work; move to an independently checkable domain where direct full recomputation is not trivial before making claims about AI agents.

## Reproduce / inspect

```sh
node --test tests/sentinel-decision.test.mjs
node research/sentinel/decision/run.mjs --grid > /tmp/decision-grid.json
node research/sentinel/decision/run.mjs --env nominal --tasks 192 --budget 4 > /tmp/decision-cases.json
node research/sentinel/decision/run.mjs --exact-example > /tmp/decision-exact.json
node research/sentinel/decision/run.mjs --case 0 --variant natural --policy reserve-impact --budget 4 > /tmp/decision-trace.json
```

The grid contains condition/family/case-stratum aggregate metrics and paired losses. A single-condition report includes all policy rows and attempted choices. A trace contains exact decisions (including deferral, credits, and accumulated work), checker events and post-run references for hand review. The exact-example CLI returns the complete selected observation tree and comparisons. All commands are explicit, offline, stdout-only; no provider credentials, external data, dependencies, unattended jobs or production changes. The two consecutive complete grid executions were byte-identical.
