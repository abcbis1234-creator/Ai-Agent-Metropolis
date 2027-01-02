# Conditional impact lab — milestone 3 (2027-01-01)

**AI-assisted exploratory engineering, not a held-out result or a validated method.** The previous risk/reach product failed to outperform risk-only. This extension tests a particular error mechanism; it is not a claim of novelty or a production rollout.

## Hypothesis and information boundary

Structural descendants need not be semantically affected. For each eligible node v, compute a conditional output forecast using the actual previously released values and observed (not yet verified) values for the current wave. Re-evaluate only future deterministic operations under a zero-additional-fault assumption. Compute I(v) as the number of eight fixed synthetic perturbations (−4, −3, −2, −1, +1, +2, +3, +4) to that node's current value that change the forecast final value relative to the unperturbed forecast.

Compare `impact-only = I(v)` and `risk-impact = (1 + warningScore(v)) * I(v)` with the old product and other baselines. All ties use ascending ID. The perturbations are the fixture generator's eight possible fault sizes; no calibration or tuning on the sweep. I/8 is a fraction of these hypothetical perturbations, **not an estimated actual fault probability**. Current raw values may themselves be wrong. This score measures conditional sensitivity, not the expected benefit of correcting a known error, and ignores correlated perturbations, recovery interactions and validator errors. A local repair may not fix inherited errors.

The forecast uses known downstream arithmetic and the frozen observed frontier; earlier operations, original inputs, actual future values, reference answers and realized fault labels are not consulted. The forecast baseline is not the true answer, and exact downstream computations are far easier here than for general LLM reasoning. All policies can access the same optional forecast interface; only the two impact rankers call it, on waves with an available check. Results are immutable; repeated calls in a wave are cached. Every downstream operation is performed using BigInt, and forecasts do not modify released values. The test is an information-flow boundary for trusted local functions, not a security sandbox.

Each forecast call count includes one unperturbed forecast and eight per candidate in a wave; operation counts include every future node evaluated. Equal attempted verification budget **does not** mean equal total computational cost. We report forecast count and operation count separately, not estimates of real token use or latency. Setup, validation, sorting, and memory allocations are not fully represented by these counts. This experiment evaluates a known arithmetic program; a complete direct recomputation would be trivial here and this is not a practical replacement for it.

## Counterexample and targeted tests

The [six-node example](ALLOCATION_STUDY.md#falsification-first-six-node-cap-example) yields I(n0)=8 and I(n1)=2 when n0=5 and n1=4. The conditional score selects n0 with 16 rather than n1 with 2. One local check repairs the final output to 8, whereas the old product releases 9. Linear arithmetic, zero multipliers, and converging cancellation respectively preserve or suppress root influence. Regression tests also verify snapshot isolation, exact forecast work counts, frozen output, invalid inputs, zero computations from non-forecast rankers, and unchanged legacy policy outputs. The example motivated the method; it is not independent validation.

## Public development design

- Legacy suite: 240 matched base-case IDs, original chain, fan-out and converging families (80 each).
- Stress suite: 240 new matched base-case IDs, linear-control, cap, cancellation, zero-gate (60 each). Both roots feed the final node structurally, but the longer branch can be suppressed by clipping, a cancelling path or scale zero. Fault location, magnitude, signs and warning draws are generated with a separate namespace. Stress templates are intentionally mechanism-focused; they are not unbiased real usage or a blind generalization test.
- Each base case has a clean and a single-fault variant. Both use the same graph and observation draws. Both suites use the public seed `public-sentinel-dev-v1`; twelve conditions per suite reuse the same base-case IDs.
- Compare local consistency (only checks the current operation given released inputs) and ideal global oracle (knows true intermediate values), paced and unrestricted common budgets B=1,2,3. No/all are descriptive references; static late placement only for unrestricted mode.
- Across all 24 conditions every budgeted policy uses exactly B attempts per run; all clean cases correct; no unavailable/blocked cases. 109,440 policy executions, NOT independent observations. There are 480 generated base-case IDs, from seven templates, not necessarily unique graphs or independent task families. No inference or holdout claim follows from repetitions.

## Results (wrong final releases, out of 240 faulty variants per cell)

The paired comparison columns count cases with newly avoided / newly introduced wrong releases versus risk-only. These are exploratory counts, not significance tests.

| Suite | Checker | Schedule | B | Risk | Risk × reach | Impact | Risk × impact | Avoided / introduced |
| -- | -- | -- | --: | --: | --: | --: | --: | --: |
| legacy | local-consistency | paced | 1 | 183 | 184 | 194 | 183 | 0 / 0 |
| legacy | local-consistency | paced | 2 | 157 | 158 | 174 | 157 | 0 / 0 |
| legacy | local-consistency | paced | 3 | 109 | 110 | 132 | 109 | 0 / 0 |
| legacy | local-consistency | unrestricted | 1 | 183 | 184 | 194 | 183 | 0 / 0 |
| legacy | local-consistency | unrestricted | 2 | 149 | 149 | 153 | 149 | 0 / 0 |
| legacy | local-consistency | unrestricted | 3 | 122 | 122 | 129 | 122 | 0 / 0 |
| legacy | global-oracle | paced | 1 | 183 | 184 | 194 | 183 | 0 / 0 |
| legacy | global-oracle | paced | 2 | 116 | 116 | 124 | 116 | 0 / 0 |
| legacy | global-oracle | paced | 3 | 89 | 90 | 107 | 89 | 0 / 0 |
| legacy | global-oracle | unrestricted | 1 | 183 | 184 | 194 | 183 | 0 / 0 |
| legacy | global-oracle | unrestricted | 2 | 149 | 149 | 153 | 149 | 0 / 0 |
| legacy | global-oracle | unrestricted | 3 | 122 | 122 | 129 | 122 | 0 / 0 |
| stress | local-consistency | paced | 1 | 169 | 193 | 172 | 169 | 1 / 1 |
| stress | local-consistency | paced | 2 | 147 | 171 | 150 | 147 | 1 / 1 |
| stress | local-consistency | paced | 3 | 96 | 120 | 101 | 96 | 1 / 1 |
| stress | local-consistency | unrestricted | 1 | 169 | 193 | 172 | 169 | 1 / 1 |
| stress | local-consistency | unrestricted | 2 | 157 | 157 | 157 | 157 | 0 / 0 |
| stress | local-consistency | unrestricted | 3 | 127 | 127 | 129 | 127 | 0 / 0 |
| stress | global-oracle | paced | 1 | 169 | 193 | 172 | 169 | 1 / 1 |
| stress | global-oracle | paced | 2 | 72 | 105 | 69 | 71 | 1 / 0 |
| stress | global-oracle | paced | 3 | 39 | 72 | 36 | 38 | 1 / 0 |
| stress | global-oracle | unrestricted | 1 | 169 | 193 | 172 | 169 | 1 / 1 |
| stress | global-oracle | unrestricted | 2 | 157 | 157 | 157 | 157 | 0 / 0 |
| stress | global-oracle | unrestricted | 3 | 127 | 127 | 129 | 127 | 0 / 0 |

### Main practical contrast: local check, B=2, paced

**Legacy** (240 faulty runs per policy)

| Policy | Wrong | Correct | Attempts | Forecasts | Future operations |
| -- | --: | --: | --: | --: | --: |
| none | 221 | 19 | 0 | 0 | 0 |
| all | 0 | 240 | 1680 | 0 | 0 |
| random | 167 | 73 | 480 | 0 | 0 |
| fixed | 174 | 66 | 480 | 0 | 0 |
| risk-only | 157 | 83 | 480 | 0 | 0 |
| reach-only | 174 | 66 | 480 | 0 | 0 |
| risk-reach | 158 | 82 | 480 | 0 | 0 |
| impact-only | 174 | 66 | 480 | 5600 | 20400 |
| risk-impact | 157 | 83 | 480 | 5600 | 20400 |

**Stress** (240 faulty runs per policy)

| Policy | Wrong | Correct | Attempts | Forecasts | Future operations |
| -- | --: | --: | --: | --: | --: |
| none | 215 | 25 | 0 | 0 | 0 |
| all | 0 | 240 | 1680 | 0 | 0 |
| random | 167 | 73 | 480 | 0 | 0 |
| fixed | 150 | 90 | 480 | 0 | 0 |
| risk-only | 147 | 93 | 480 | 0 | 0 |
| reach-only | 178 | 62 | 480 | 0 | 0 |
| risk-reach | 171 | 69 | 480 | 0 | 0 |
| impact-only | 150 | 90 | 480 | 6240 | 24720 |
| risk-impact | 147 | 93 | 480 | 6240 | 24720 |

At the target condition, the legacy suite ties risk-only at 157 wrong. On the stress suite, the revised method improves on the old product (171 → 147), but ties risk-only at 147. It prevents one zero-gate wrong release and introduces one cap wrong release; hence the headline tie hides a real trade-off. Stress selection differs from risk-only in 40/240 fault cases while outcomes differ in just two. Forecast work is 6,240 projections and 24,720 future operations on those 240 faulty stress runs. No extra API calls.

**Decision:** risk-impact ties risk-only in all 12 legacy conditions and all six local-consistency stress conditions. The only two wins versus risk-only are one fewer wrong result each in stress B=2 and B=3 with the ideal global oracle and paced schedule; impact-only actually does better in those two cells. Across the 24 conditions there are 22 ties, two tiny ideal-oracle wins and no aggregate losses, but neither practical benefit nor efficiency is established. Do not select or advertise the ideal-only wins as proof of Sentinel's central claim.

The stress result is an improvement over the flawed product, not an improvement over the best simple baseline. In the legacy suite many waves contain only one possible check, and in the stress design the branching choice occurs mainly at the root. A ranker cannot choose different checks when all available nodes fit the quota. Forecasting semantic influence alone may therefore not matter much compared with deciding **when to defer/spend a scarce check**. This motivates a different, student-derived hypothesis rather than another ad hoc multiplier. The evidence does not warrant production integration, heavy models, or another broad system expansion.

## Reproduce

From the repository root:

```sh
node --test tests/sentinel-impact.test.mjs
node research/sentinel/impact-run.mjs --suite legacy --tasks 240 --budget 2 --validator local-consistency --schedule paced
node research/sentinel/impact-run.mjs --suite stress --tasks 240 --budget 2 --validator local-consistency --schedule paced
# Full grid; retain per-case rows, family metrics and projection costs.
for suite in legacy stress; do
  for checker in local-consistency global-oracle; do
    for schedule in paced unrestricted; do
      for b in 1 2 3; do
        node research/sentinel/impact-run.mjs --suite "$suite" --tasks 240 --budget "$b" --validator "$checker" --schedule "$schedule" > "/tmp/sentinel-$suite-$checker-$schedule-$b.json" || exit 1
      done
    done
  done
done
```

All commands are explicit, offline, zero additional dependencies and stdout-only. The runner reports all comparison policies including late where applicable, per-case selected IDs, false alarms, semantic blast radius, correct/blocked/wrong outcomes, costs and paired divergences. Production components and existing v1/v2 report interfaces are unchanged.

**Next scientific gate:** the student reviews the actual traces and draws an original counterexample separating local correctness from final sensitivity. Review full close prior art (including BRA-Audit and CAVEAT) before formulating a novel hypothesis about allocation timing or uncertainty. Design independently varied graphs and a nontrivial, independently checkable domain where forecasts are imperfect/expensive and cannot simply solve the task. Freeze the comparator, attempt and compute costs, outcome, and independently held task families with a reviewer before any confirmatory experiment. Neither this lab nor the previous lab establishes a result suitable for claiming a prize.
