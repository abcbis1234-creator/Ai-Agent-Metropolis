// lib/council.mjs — Conformal Social Choice for multi-agent debate.
//
// Research basis: "From Debate to Decision: Conformal Social Choice for Safe
// Multi-Agent Deliberation" (EMNLP 2026, Wang et al., AWS/HSBC).
//
// Key findings:
//   - Agreement is not evidence of correctness; wrong-consensus convergence
//     commits errors to automated action.
//   - Verbalized probability distributions from heterogeneous agents are
//     aggregated via a linear opinion pool, then calibrated with split
//     conformal prediction.
//   - Fixed-round marginal coverage: Pr[correct ∈ set] ≥ 1−α under
//     exchangeability.
//   - Singleton → act autonomously; non-singleton → escalate to human review.
//   - At final round, 81.9% of wrong-consensus cases are flagged by non-singleton
//     sets at α=0.05; singleton accuracy reaches 90.0–96.8%.
//
// Design:
//   council.debate(agents, question, calibrationData) → { decision, set, confidence, action }
//   action: 'act' (singleton) | 'escalate' (non-singleton)
//
// Zero dependencies; deterministic; works with any agent that returns
// { answer, probability } pairs.

import { randomUUID } from 'node:crypto';

// Linear opinion pool: weighted average of probability distributions.
function linearOpinionPool(distributions, weights = null) {
  const w = weights || distributions.map(() => 1 / distributions.length);
  const totalW = w.reduce((a, b) => a + b, 0);
  const pooled = new Map();
  for (const [dist, weight] of distributions.map((d, i) => [d, w[i]])) {
    for (const [answer, prob] of Object.entries(dist)) {
      pooled.set(answer, (pooled.get(answer) ?? 0) + (prob * weight) / totalW);
    }
  }
  return Object.fromEntries([...pooled.entries()].sort((a, b) => b[1] - a[1]));
}

// Split conformal calibration on held-out calibration data.
// Returns the (1-α) quantile of non-conformity scores.
function conformalQuantile(calibrationScores, alpha = 0.05) {
  const scores = [...calibrationScores].sort((a, b) => a - b);
  const n = scores.length;
  const k = Math.ceil((n + 1) * (1 - alpha));
  const idx = Math.min(k - 1, n - 1);
  return scores[idx];
}

// Non-conformity score: 1 − probability of the true answer.
function nonConformityScore(dist, trueAnswer) {
  return 1 - (dist[trueAnswer] ?? 0);
}

export class ConformalCouncil {
  constructor({ alpha = 0.05, calibrationData = [] } = {}) {
    this.alpha = alpha;
    this.calibrationData = calibrationData; // [{ dist: {answer: prob}, trueAnswer }]
    this.quantile = null;
    this.rounds = 0;
    this.escalations = 0;
    this.acts = 0;
    this._calibrate();
  }

  _calibrate() {
    if (this.calibrationData.length === 0) {
      // No calibration data: use a conservative default quantile.
      this.quantile = this.alpha;
      return;
    }
    const scores = this.calibrationData.map((d) => nonConformityScore(d.dist, d.trueAnswer));
    this.quantile = conformalQuantile(scores, this.alpha);
  }

  // Record calibration examples after observing outcomes.
  calibrate(examples) {
    this.calibrationData.push(...examples);
    this._calibrate();
  }

  // Debate: aggregate heterogeneous agent distributions and decide act vs escalate.
  debate({ agents, question, weights = null }) {
    this.rounds += 1;
    const distributions = agents.map((a) => {
      const dist = a.distribute ? a.distribute(question) : a.distribution;
      if (!dist) throw new Error(`agent ${a.id} has no distribution`);
      return dist;
    });

    const pooled = linearOpinionPool(distributions, weights);
    const sorted = Object.entries(pooled).sort((a, b) => b[1] - a[1]);
    const topAnswer = sorted[0];
    const topProb = topAnswer ? topAnswer[1] : 0;

    // Conformal set: all answers whose non-conformity score ≤ quantile,
    // i.e., prob ≥ 1 − quantile.
    const threshold = 1 - this.quantile;
    const set = Object.fromEntries(sorted.filter(([, prob]) => prob >= threshold));
    const isSingleton = Object.keys(set).length === 1;

    const action = isSingleton ? 'act' : 'escalate';
    if (action === 'act') this.acts += 1;
    else this.escalations += 1;

    const confidence = topProb;
    return {
      id: randomUUID(),
      round: this.rounds,
      question,
      pooled,
      set,
      isSingleton,
      action,
      confidence: Number(confidence.toFixed(4)),
      threshold: Number(threshold.toFixed(4)),
      alpha: this.alpha,
      agents: agents.length,
      rationale: isSingleton
        ? `singleton "${topAnswer[0]}" at ${(topProb * 100).toFixed(1)}% — act`
        : `non-singleton set (${Object.keys(set).join(', ')}) — escalate to human review`,
    };
  }

  stats() {
    return {
      rounds: this.rounds,
      acts: this.acts,
      escalations: this.escalations,
      escalationRate: this.rounds ? this.escalations / this.rounds : 0,
      alpha: this.alpha,
      quantile: this.quantile,
      calibrationSize: this.calibrationData.length,
    };
  }
}

export { linearOpinionPool, conformalQuantile, nonConformityScore };
