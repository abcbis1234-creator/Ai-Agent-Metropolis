# Milestone 5 — Sentinel uncertainty laboratory

**AI-authored public development experiment, 2027-01-02. Not a held-out result, production deployment, or claim of novel science.**

Milestone 4's reservation policy assumes one known distribution of warnings and verifier errors. Its losses under signal shift motivate a narrow new question: does allocating verification credits against several plausible reliability models reduce incorrect final releases without sacrificing correct completion? The original allocation study remains intact. This is a separate, zero-provider-cost experiment; no runtime integration.

## What changes

The wave barrier, local check semantics, costs, input graph and independent answer-key executor are those of the [decision laboratory](../decision/README.md). A local verifier can correct only an error in the current operation on released inputs, not an inherited error. False replacements can create an error; an unavailable check blocks the entire wave after charging all attempted checks. Actual outcomes partition into correct release, incorrect release, or blocked. A budget is a hard credit cap, not a requirement to spend exactly the same amount. Compare actual costs as well as caps.

The selector is given current flags and released history, public future slot prices, and a conditional impact projection. The true environment, fault labels, reference outputs and future stochastic draws stay in the evaluator. The current impact proxy is the fraction of eight fixed signed perturbations changing the projected final answer (under a no-further-fault continuation). It is not a calibrated probability. No production-grade isolation claim is made: this public in-process simulator is reproducible and trusted code can reconstruct the worlds from the seed.

### Four fixed candidate hypotheses

The numbers are illustrative assumptions, not estimated from the development sweep or from real agents. Nominal is inherited from M4. A weak-signal hypothesis replaces the prior and both warning likelihoods; a weak-checker hypothesis changes verifier rates; the joint hypothesis changes both. These deliberately do not match the actual shift rates exactly.

| Assumption | Nominal | Weak variant |
| -- | --: | --: |
| Local fault prior | 0.18 | 0.26 |
| Evidence flag given fault / no fault | 0.55 / 0.20 | 0.35 / 0.30 |
| Retry flag given fault / no fault | 0.35 / 0.10 | 0.23 / 0.20 |
| Quick sensitivity / false replacement / unavailability | .80 / .04 / .02 | .60 / .10 / .05 |
| Strong sensitivity / false replacement / unavailability | .96 / .01 / .01 | .88 / .025 / .02 |

Let h be a hypothesis, f the two binary flags, p_h(f) the conditional local-fault probability from Bayes' rule, and q_s, q_f, q_u the selected checker's sensitivity, false-replacement and unavailability probabilities. Under the assumed model,

- P(replaced | f, h, mode) = (1 - q_u) × [p_h(f) × q_s + (1 - p_h(f)) × q_f].
- P(confirmed | f, h, mode) = (1 - q_u) - P(replaced | f, h, mode).
- P(unavailable | f, h, mode) = q_u.

The online tracker starts with uniform hypothesis weights and multiplies by P(f | h) on each newly observed slot, then by the conditional likelihood of each past selected verdict once. It normalizes after each observation. The verdict is not a truth label: a replaced result can be a false replacement, and a confirmed result can be wrong. The chosen check mode is known. Unavailability ends execution, so its verdict enters no subsequent decision in this engine. If the credit cap is exhausted the selector is no longer called; the last logged posterior is not necessarily a full-run posterior.

### Four policies, one common observation interface

Enumerate every feasible current wave assignment of skip/quick/strong. For each hypothesis h and action a compute an additive surrogate V_h(a): current local expected utility plus the previously defined future stochastic budget-reservation value at remaining credit. Future influence is optimistically one; each future table assumes a known fixed h and integrates unobserved warning states. Thus the continuation is **model-specific and optimistic**, not the value of a future robust policy. The procedure does not solve a robust POMDP or an exact causal optimum.

Let r_h(a) = max over feasible a' of V_h(a') - V_h(a). All four use the same current impact estimate, action menu, and tie-break (less current spend then canonical action key).

| Policy | Objective minimized |
| -- | -- |
| ensemble-static | Uniform mean of r_h |
| ensemble-bayes | Posterior-weighted mean of r_h |
| minimax-regret | Maximum r_h across all four hypotheses |
| adaptive-regret | Half maximum plus half posterior-weighted mean regret |

The mean-regret policy is equivalent to maximizing the respective weighted surrogate value because the per-hypothesis ideal terms do not depend on the chosen action. The minimax policy retains every hypothesis, irrespective of how unlikely it appears. A bounded cache of model and public future-slot tables changes only computation, not choices. It does not store observations or labels. Counters separate current action enumerations, model scores, table hits/misses, DP work, and impact projection arithmetic. They are not elapsed time or monetary costs.

## Public stress suite

Use 192 seeded base tasks, 48 per eight-node family (braided, fork-join, cancellation, staggered). Natural cases can contain zero or multiple local errors. Matched clean cases retain all draws and graph but remove local injected faults. The same task ID, graph and draws are shared across policies and budgets for a condition. Seven conditions, three credit caps B=2,4,6, ten existing policies plus four new policies, natural and clean: 192 × 7 × 3 × 14 × 2 = 112,896 simulated executions, **not** independent samples or actual model requests.

| Condition | Actual data generation |
| -- | -- |
| nominal | M4 nominal |
| validator-shift | M4 weak verifier, nominal warning model |
| signal-shift | M4 weak warning model and 0.30 local fault prior, nominal verifier |
| joint-shift | Both M4 shifts |
| mixed | A hidden case-level environment selected among the four |
| switching | Hidden nominal/joint model switches after approximately half the waves, with direction determined by case seed |
| correlated | Joint-shift marginals, wave-shared fault occurrence, error magnitude, evidence, availability and detection uniforms |

Switching intentionally violates the tracker’s persistent-model assumption; correlation intentionally violates its independent-slot likelihood assumption. The optimizer has no special access to these actual profiles. The random baseline uses a distinct policy-only seed namespace in M5; M4 itself is unchanged. The grid's public seed and families are development evidence only.

## Observations

The default loss per run is 1 × incorrect release + 0.65 × blocked + 0.015 × credits spent. These are illustrative values inherited from M4, not measured utility. Lower is better, but no weighted score overrides reporting the three outcome counts. No statistical or generalization claims: conditions share task IDs, and this is not a preregistered independent test. No policy was tuned to the full sweep.

### All 21 condition/cap cells: natural mean loss

Best original is the minimum over the ten original policies *after* observing the grid; it is descriptive, not a frozen comparator.

| Condition | B | Reserve impact | Static | Bayes | Minimax | Adaptive | Best original |
| -- | --: | --: | --: | --: | --: | --: | -- |
| nominal | 2 | 0.5869 | 0.6425 | 0.6417 | 0.6477 | 0.6425 | reserve-impact (0.5869) |
| nominal | 4 | 0.5454 | 0.5815 | 0.5879 | 0.5842 | 0.5897 | reserve-risk (0.5438) |
| nominal | 6 | 0.5168 | 0.5227 | 0.5221 | 0.5286 | 0.5207 | reserve-impact (0.5168) |
| validator-shift | 2 | 0.6627 | 0.6730 | 0.6779 | 0.6782 | 0.6730 | reserve-impact (0.6627) |
| validator-shift | 4 | 0.6411 | 0.6256 | 0.6202 | 0.6465 | 0.6338 | reserve-impact (0.6411) |
| validator-shift | 6 | 0.6132 | 0.5730 | 0.5884 | 0.5955 | 0.5660 | reserve-impact (0.6132) |
| signal-shift | 2 | 0.8323 | 0.8493 | 0.8542 | 0.8441 | 0.8441 | fixed-early (0.8245) |
| signal-shift | 4 | 0.8183 | 0.8694 | 0.8788 | 0.8203 | 0.8620 | fixed-early (0.7628) |
| signal-shift | 6 | 0.8391 | 0.8034 | 0.8388 | 0.8064 | 0.8015 | random-early (0.7533) |
| joint-shift | 2 | 0.8110 | 0.8592 | 0.8641 | 0.8521 | 0.8521 | reserve-impact (0.8110) |
| joint-shift | 4 | 0.7969 | 0.8656 | 0.8679 | 0.8232 | 0.8545 | reserve-impact (0.7969) |
| joint-shift | 6 | 0.8548 | 0.8104 | 0.8217 | 0.7946 | 0.8104 | random-early (0.8335) |
| mixed | 2 | 0.7247 | 0.7586 | 0.7667 | 0.7586 | 0.7586 | reserve-impact (0.7247) |
| mixed | 4 | 0.6899 | 0.7299 | 0.7420 | 0.7053 | 0.7329 | reserve-impact (0.6899) |
| mixed | 6 | 0.7227 | 0.6673 | 0.6869 | 0.6664 | 0.6584 | paced-risk (0.7012) |
| switching | 2 | 0.7310 | 0.7657 | 0.7672 | 0.7709 | 0.7657 | reserve-impact (0.7310) |
| switching | 4 | 0.7196 | 0.7284 | 0.7373 | 0.7155 | 0.7314 | reserve-impact (0.7196) |
| switching | 6 | 0.7220 | 0.6702 | 0.7100 | 0.6749 | 0.6774 | reserve-impact (0.7220) |
| correlated | 2 | 0.7932 | 0.7761 | 0.7844 | 0.7761 | 0.7761 | paced-risk (0.7655) |
| correlated | 4 | 0.7805 | 0.7688 | 0.7860 | 0.7736 | 0.7668 | fixed-late (0.7574) |
| correlated | 6 | 0.7639 | 0.7796 | 0.7580 | 0.7871 | 0.7868 | fixed-late (0.7519) |

### Aggregate outcome trade-off over the seven conditions

Each row has 1,344 natural executions, reuses base tasks across conditions, and uses the fixed cap. Empirical regret is the largest condition-specific difference from the retrospectively lowest loss of the 14 compared policies; it is different from the per-action surrogate regret.

| B | Policy | Correct | Wrong | Blocked | Total credits | Mean loss | Worst-condition loss | Max empirical regret |
| --: | -- | --: | --: | --: | --: | --: | --: | --: |
| 2 | reserve-impact | 352 | 868 | 124 | 2576 | 0.7346 | 0.8323 | 0.0277 |
| 2 | ensemble-static | 347 | 954 | 43 | 2688 | 0.7606 | 0.8592 | 0.0556 |
| 2 | ensemble-bayes | 343 | 966 | 35 | 2642 | 0.7652 | 0.8641 | 0.0548 |
| 2 | minimax-regret | 346 | 954 | 44 | 2688 | 0.7611 | 0.8521 | 0.0608 |
| 2 | adaptive-regret | 349 | 951 | 44 | 2688 | 0.7589 | 0.8521 | 0.0556 |
| 4 | reserve-impact | 398 | 784 | 162 | 4607 | 0.7131 | 0.8183 | 0.0555 |
| 4 | ensemble-static | 397 | 864 | 83 | 4970 | 0.7385 | 0.8694 | 0.1067 |
| 4 | ensemble-bayes | 385 | 876 | 83 | 4819 | 0.7457 | 0.8788 | 0.1160 |
| 4 | minimax-regret | 411 | 836 | 97 | 4941 | 0.7241 | 0.8232 | 0.0576 |
| 4 | adaptive-regret | 393 | 859 | 92 | 4935 | 0.7387 | 0.8620 | 0.0992 |
| 6 | reserve-impact | 427 | 769 | 148 | 6735 | 0.7189 | 0.8548 | 0.0858 |
| 6 | ensemble-static | 499 | 768 | 77 | 7244 | 0.6895 | 0.8104 | 0.0502 |
| 6 | ensemble-bayes | 475 | 790 | 79 | 6961 | 0.7037 | 0.8388 | 0.0855 |
| 6 | minimax-regret | 490 | 768 | 86 | 7198 | 0.6934 | 0.8064 | 0.0532 |
| 6 | adaptive-regret | 498 | 763 | 83 | 7247 | 0.6887 | 0.8104 | 0.0482 |

**Interpretation:** Reserve-impact retains the lowest aggregate default loss among all 14 strategies at B=2 and B=4. At B=6 adaptive-regret has the lowest aggregate default loss (0.6887 vs 0.7189), but spends 512 additional credits. It completes 71 more natural executions correctly, releases six fewer incorrect outputs, and blocks 65 fewer. It beats reserve-impact in five of seven B=6 cells, losing under nominal and correlated conditions. This is modest conditional evidence, not broad safety superiority. Minimax-regret has the lowest worst-condition mean loss at B=6 (0.8064). The static mixture is close to adaptive (0.6895 vs 0.6887); posterior feedback alone is not demonstrated to produce the improvement.

### Check outcome and error-cost trade-offs at B=4

Natural and matched clean counts each have denominator 192. Paired wrong avoided/introduced measure cases crossing the wrong-release boundary, not necessarily incorrect-to-correct transitions.

| Condition | Policy | Correct | Wrong | Blocked | Credits | Clean wrong | Clean blocked | Wrong avoided / introduced vs reserve |
| -- | -- | --: | --: | --: | --: | --: | --: | --: |
| nominal | reserve-impact | 93 | 87 | 12 | 661 | 13 | 11 | 0 / 0 |
| nominal | minimax-regret | 88 | 97 | 7 | 708 | 7 | 6 | 9 / 19 |
| nominal | adaptive-regret | 87 | 98 | 7 | 711 | 5 | 6 | 6 / 17 |
| validator-shift | reserve-impact | 66 | 91 | 35 | 623 | 28 | 33 | 0 / 0 |
| validator-shift | minimax-regret | 71 | 100 | 21 | 698 | 21 | 22 | 13 / 22 |
| validator-shift | adaptive-regret | 73 | 97 | 22 | 693 | 18 | 20 | 13 / 19 |
| signal-shift | reserve-impact | 41 | 139 | 12 | 687 | 11 | 11 | 0 / 0 |
| signal-shift | minimax-regret | 43 | 143 | 6 | 707 | 6 | 5 | 10 / 14 |
| signal-shift | adaptive-regret | 35 | 151 | 6 | 707 | 5 | 5 | 3 / 15 |
| joint-shift | reserve-impact | 35 | 118 | 39 | 644 | 30 | 40 | 0 / 0 |
| joint-shift | minimax-regret | 36 | 132 | 24 | 697 | 20 | 24 | 9 / 23 |
| joint-shift | adaptive-regret | 31 | 140 | 21 | 694 | 15 | 22 | 4 / 26 |
| mixed | reserve-impact | 61 | 107 | 24 | 657 | 18 | 22 | 0 / 0 |
| mixed | minimax-regret | 63 | 117 | 12 | 708 | 13 | 12 | 13 / 23 |
| mixed | adaptive-regret | 58 | 123 | 11 | 704 | 10 | 11 | 7 / 23 |
| switching | reserve-impact | 56 | 114 | 22 | 658 | 25 | 24 | 0 / 0 |
| switching | minimax-regret | 60 | 117 | 15 | 708 | 13 | 15 | 14 / 17 |
| switching | adaptive-regret | 58 | 122 | 12 | 708 | 9 | 13 | 10 / 18 |
| correlated | reserve-impact | 46 | 128 | 18 | 677 | 39 | 19 | 0 / 0 |
| correlated | minimax-regret | 50 | 130 | 12 | 715 | 24 | 14 | 11 / 13 |
| correlated | adaptive-regret | 51 | 128 | 13 | 718 | 20 | 13 | 13 / 13 |

### Sensitivity to evaluation weights

Re-score fixed observed outcomes with the same credit penalty and block weight 1 (no reoptimization). At B=4 minimax becomes better than reserve-impact on aggregate loss even though it releases more wrong results. Always distinguish these outcomes.

| B | Policy | Default loss | Equal penalty for wrong and blocked |
| --: | -- | --: | --: |
| 2 | reserve-impact | 0.7346 | 0.7668 |
| 2 | minimax-regret | 0.7611 | 0.7726 |
| 2 | adaptive-regret | 0.7589 | 0.7703 |
| 4 | reserve-impact | 0.7131 | 0.7553 |
| 4 | minimax-regret | 0.7241 | 0.7493 |
| 4 | adaptive-regret | 0.7387 | 0.7627 |
| 6 | reserve-impact | 0.7189 | 0.7575 |
| 6 | minimax-regret | 0.6934 | 0.7158 |
| 6 | adaptive-regret | 0.6887 | 0.7103 |

### Risk calibration on a common, complete observation stream

For each condition score the nominal, static mixture and online **signal-only** mixture on 1,536 natural node observations (192 × 8). Brier score is the mean squared probability error (lower is better). All policies see the same flags without intervention or early blocking; true fault labels enter the scorer only. These numbers do not evaluate calibration after selected checker feedback. The grid includes five-bin counts, mean predictions and observed frequency.

| Condition | Nominal | Static mixture | Signal-adaptive mixture |
| -- | --: | --: | --: |
| nominal | 0.12706 | 0.13318 | 0.13297 |
| validator-shift | 0.12706 | 0.13318 | 0.13297 |
| signal-shift | 0.24839 | 0.22710 | 0.22735 |
| joint-shift | 0.24839 | 0.22710 | 0.22735 |
| mixed | 0.18706 | 0.17905 | 0.17902 |
| switching | 0.18353 | 0.17834 | 0.17860 |
| correlated | 0.24892 | 0.22785 | 0.22888 |

The mixtures improve scoring in the weak-signal conditions, but adaptation is not consistently better than uniform averaging. Better risk calibration does not imply a better final-result decision policy. Nominal calibration worsens under the mixtures.

### Computation

In the nominal B=4 natural sample, adaptive-regret enumerates 5,675 current plans and 22,700 model scores, with 2,836 continuation-cache hits and 100 misses. Impact projections use 37,763 operation evaluations vs 39,088 for reserve-impact (different stopping/credit use). Cache work counters in each stratum depend on previous clean/natural runs and are not an isolated uncached cost benchmark. There is no measured wall-clock speedup claim.

## Reproduce / review

```sh
node --test tests/sentinel-uncertainty.test.mjs tests/sentinel-decision.test.mjs
node research/sentinel/uncertainty/run.mjs --grid > /tmp/uncertainty-grid.json
node research/sentinel/uncertainty/run.mjs --condition switching --tasks 192 --budget 4 > /tmp/switch-cases.json
node research/sentinel/uncertainty/run.mjs --case 0 --condition switching --variant natural --policy adaptive-regret --budget 4 > /tmp/uncertainty-trace.json
```

The grid stores all 14 policy/condition/family/stratum summaries, paired differences and calibration. The case report stores selected modes and final tracked belief for every case/policy. Trace mode includes private scenario truth **after** execution, visible flags, selected actions, hypothesis weights, per-hypothesis values/regrets of the selected action, checks and outcomes. It is not a hidden holdout.

Tests independently derive a conditional likelihood, exercise regret choices, check cache equivalence to the uncached DP and single-hypothesis equivalence to M4, verify evaluator-only profile changes, require no leakage in indistinguishable observations, and check paired denominators/reproducibility/hard budgets. The complete M4 grid is byte-identical to the preceding implementation with its original seed; two complete M5 grids are also byte-identical. Local full repository verification completed: 1,038 tests, 1,036 passed, two skipped, no failures; all subsequent verification commands passed.

## What must not be concluded

- Finite hypotheses do not cover every real error regime. Persistent independent likelihoods are misspecified in the switching/correlated worlds. DP continuation assumes known h, future influence one, and additive local utility; actual faults can overlap, cancel or resist local correction.
- Zero provider cost refers to this simulator, not a guarantee of affordable real multi-agent checking. Credits are not time, tokens, money or energy. Equal caps are not equal total spend.
- No claimed novelty, generalization, significance, true real-agent performance or competition award. The development worlds and all parameters are public; the cases and conditions are not independent replications, and neither graphs nor validators approximate all possible agent failures.
- The student and mentor should now choose a narrow primary outcome and comparator, independently design tasks and a counterexample, review the closest prior art, and precommit a withheld experiment before making further candidate changes. In particular ask why B=6 gains mainly come from fewer blocks, why a static mixture nearly ties the adaptive one, and why poor signals invalidate the reservation assumptions. The student must derive and explain their own contribution, not adopt AI-authored code and results as independently authored work.

No new dependencies, providers, accounts, API calls, spending, or application-runtime integrations. All experiments are explicitly invoked offline and write to stdout.
