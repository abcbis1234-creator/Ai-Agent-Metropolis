# Allocation lab — milestone 2 development record (2027-01-01)

**AI-assisted experimental scaffold. No novelty, real-agent performance, or held-out result is established.** This extension preserves the v1 runner and default simulator semantics; it does not change the production runtime.

## Candidate and scope

With unit cost, evaluate the simple product

`score(v) = (1 + warningScore(v)) * (1 + distinctDescendantCount(v))`.

Here the first factor is an uncalibrated weight (1–3), NOT an estimated probability. With a calibrated independent error probability, disjoint affected sets, complete propagation and a perfect correction, probability times affected-node count would estimate expected wrong nodes avoided. Those assumptions do not generally hold. This study does not estimate variable cost; the proposed cost divisor is one. Later work could vary actual measured verifier costs, but no latency claim follows from attempt counts.

The selector is only a ranker within the currently available wave. All policies receive the same frozen view; the ranker receives neither the injected fault nor expected answers, future values or outcomes. Ties use stable node IDs. The paced schedule uses the v1 quota. The separate unrestricted schedule allows spending remaining checks on any current candidate. It also permits a strong static late-placement comparator (last B known graph slots, independent of observed outputs). No policy can exceed B; on these generated tasks each budgeted policy uses exactly B. The all/none policies are cost references. A static late strategy is not a reproduction of BRA-Audit or CAVEAT.

## Independent check modes

- Global oracle: uses the true original graph answer regardless of inherited inputs. Useful idealized ceiling, **not a deployable checker**.
- Local consistency: independently recomputes the current operation with BigInt using already released parent results; detects an injected local arithmetic discrepancy, but may confirm an incorrect inherited value. It is perfect for this arithmetic consistency check, not an ordinary noisy LLM judge.
- Unavailability still counts the attempted check and blocks the current wave. No unavailable checks occur in the public sweep; targeted tests cover that path.
- Neither model simulates real LLM sensitivity, specificity, token consumption or judge correlation. Actual semantic truth and local consistency must be reported separately.

## Falsification first: six-node cap example

The graph has two roots. n0=4 feeds n5 directly. n1=4 feeds n2=min(n1,2), then n3=n2+1, n4=n3+1, and n5=n0+n4. The correct result is 8. Inject +1 at n0 in the direct-fault world; the correct answer is still 8, but the unchecked result becomes 9. n0 has one warning, one descendant; n1 has zero warnings, four descendants.

| First-wave node | Warning weight | Distinct descendants | Combined score |
| -- | --: | --: | --: |
| n0 | 2 | 1 | 4 |
| n1 | 1 | 4 | 5 |

At B=1 both paced selectors have one slot. Risk-only checks n0, releases 8; risk-reach checks n1, releases 9. A fault of +1 at n1 is absorbed by the cap regardless of a check. Structural reach alone is not semantic impact. This is an AI-designed teaching example, not the student's independent derivation.

## Exact tiny-graph reference

For a fixed graph with 2–6 nodes, B=1–3, unit costs, and 1–64 public synthetic worlds on that same graph with positive integer weights, enumerate all node subsets of size at most B (at most 64 total). Under paced scheduling, reject subsets exceeding any prefix quota. Evaluate every admissible static plan across the same explicitly weighted worlds with actual closed-loop simulation. Minimize total wrong-release weight, break ties by greater correct-completion weight, then fewer weighted attempts, then canonical IDs. Unavailable worlds are rejected for this reference so blocking cannot win. This is an exact optimum **within the static subset class for this supplied distribution**, not an optimal online adaptive policy or an unseen-data score. No policy receives the realized world's fault label.

In the sample distribution (clean weight 5, n0 fault 3, n1 fault 2; total 10), the optimal B=1 paced local plan is {n0}, wrong weight 0. Checking n1 has wrong weight 3. The weights are illustrative, not empirical probabilities. With unrestricted global-oracle verification, selecting only n5 also has wrong weight 0 and repairs the final value after prior bad handoffs; this exposes the trivial final-output solution. Under local consistency n5 cannot repair the inherited error.

## Public development sweep (do not use as held-out proof)

240 distinct generated base tasks (80 per v1 family); each is run clean and with a matched single fault. One public seed: public-sentinel-dev-v1. The 12 conditions below reuse those SAME 240 tasks. All budgeted policies consume exactly B checks per run; each cell below is the number of wrong final releases out of 240 faulty variants. The late column is not applicable under the paced quota.

| Checker | Schedule | B | None | All | Random | Fixed | Risk | Reach | Product | Late |
| -- | -- | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| Global | paced | 1 | 221 | 0 | 191 | 194 | 183 | 194 | 184 | — |
| Global | paced | 2 | 221 | 0 | 123 | 124 | 116 | 124 | 116 | — |
| Global | paced | 3 | 221 | 0 | 110 | 107 | 89 | 107 | 90 | — |
| Global | unrestricted | 1 | 221 | 0 | 191 | 194 | 183 | 194 | 184 | 0 |
| Global | unrestricted | 2 | 221 | 0 | 162 | 153 | 149 | 153 | 149 | 0 |
| Global | unrestricted | 3 | 221 | 0 | 125 | 129 | 122 | 129 | 122 | 0 |
| Local | paced | 1 | 221 | 0 | 191 | 194 | 183 | 194 | 184 | — |
| Local | paced | 2 | 221 | 0 | 167 | 174 | 157 | 174 | 158 | — |
| Local | paced | 3 | 221 | 0 | 135 | 132 | 109 | 132 | 110 | — |
| Local | unrestricted | 1 | 221 | 0 | 191 | 194 | 183 | 194 | 184 | 187 |
| Local | unrestricted | 2 | 221 | 0 | 162 | 153 | 149 | 153 | 149 | 152 |
| Local | unrestricted | 3 | 221 | 0 | 125 | 129 | 122 | 129 | 122 | 117 |

All clean runs correct, no blocked public runs. 43,200 policy runs across 12 conditions, NOT 43,200 independent observations. Product never beats risk-only here: five ties, seven conditions with one extra wrong result. The public generator has narrow graph choices and artificial warning signals; many scheduled waves provide no meaningful allocation choice. No significance inference or optimization was conducted. The ideal final verifier can win under unrestricted placement; the local checker reveals why a final consistency check is insufficient in general. Early detection and final correctness must be measured independently.

## Reproduction

```sh
node --test tests/sentinel-development.test.mjs tests/sentinel-allocation.test.mjs
node research/sentinel/study-run.mjs --counterexample
node research/sentinel/study-run.mjs --tasks 240 --budget 2 --validator local-consistency --schedule paced
node research/sentinel/study-run.mjs --tasks 240 --budget 2 --validator global-oracle --schedule unrestricted
```

All commands are explicit, offline, stdout-only. The runner reports per-case outcomes, attempted nodes, per-family metrics and paired discordant counts against risk-only for the combined policy. For the table repeat B values 1, 2, 3 and both checker/schedule modes. The v1 runner retains its original interface and report. This scaffold costs zero additional API calls; no dependencies, credentials, web downloads, production connectors or unattended jobs were added.

**Next gate:** student independently derives a distinct hypothesis, additional examples and graph families; reads closest prior work; seeks supervisor/independent reviewer; agrees on an outcome and a strong comparator before freezing an unseen evaluation. The current product candidate is not a winner and must not be deployed or represented as a competition breakthrough.
