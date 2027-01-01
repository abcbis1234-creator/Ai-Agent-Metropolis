// AI-assisted public development candidates, not claimed novel methods.
import { validateGraph } from './fixtures.mjs';
import { selectChecks } from './policies.mjs';
import { impactSelection } from './impact.mjs';
import { simulate } from './simulator.mjs';

const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
// An uncalibrated fixed weight, NOT a measured probability. Unit cost.
export const riskWeight = candidate => 1 + candidate.warningScore;
export const combinedScore = candidate => riskWeight(candidate) * (1 + candidate.remainingDescendants);
export function combinedSelection(view) {
  return [...view.candidates].sort((a, b) => combinedScore(b) - combinedScore(a) ||
    order(a.id, b.id)).slice(0, view.quota).map(c => c.id);
}

// A third independent baseline: spend the last B static slots (ties by ID).
// Only admissible under unrestricted scheduling; no future output is exposed.
export function lateSelector(graph, budget) {
  const { waves } = validateGraph(graph);
  const planned = new Set(waves.toReversed().flatMap(ids => ids).slice(0, budget));
  return view => view.candidates.filter(n => planned.has(n.id)).slice(0, view.quota).map(n => n.id);
}

export function runAllocation(scenario, { policy, budget, validator, schedule, randomSeed, impactView = false }) {
  if (policy === 'late' && schedule !== 'unrestricted') throw new Error('Late requires unrestricted schedule');
  const projected = ['impact-only','risk-impact'].includes(policy);
  if (projected && !impactView) throw new Error('Impact policy requires forecast view');
  const selector = projected ? view => impactSelection(view, policy === 'risk-impact') : policy === 'risk-reach' ? combinedSelection :
    policy === 'late' ? lateSelector(scenario.graph, budget) : selectChecks;
  const result = simulate(scenario, { policy: ['risk-reach', 'late', 'impact-only', 'risk-impact'].includes(policy) ? 'fixed' : policy,
    budget, validator, schedule, randomSeed, selector, impactView });
  return { ...result, policy };
}

// Fixed subset benchmark, never a per-case clairvoyant optimizer. All worlds
// have the SAME known graph; positive integer weights define a public toy
// distribution. Unavailable checks are excluded here so a blocked run
// cannot appear optimal. Enumerates at most 64 subsets and minimizes wrong-release
// weight, then maximizes correct completion, then minimizes attempted cost.
export function exactStaticPlan(worlds, { budget = 2, validator = 'local-consistency', schedule = 'paced' } = {}) {
  if (!Array.isArray(worlds) || !worlds.length || worlds.length > 64 ||
      !Number.isInteger(budget) || budget < 1 || budget > 3 ||
      !['global-oracle', 'local-consistency'].includes(validator) ||
      !['paced', 'unrestricted'].includes(schedule)) throw new Error('Invalid exact-plan options');
  const graph = worlds[0]?.scenario?.graph;
  const { waves, byId } = validateGraph(graph);
  if (byId.size > 6) throw new Error('Exact static planner is limited to six nodes');
  const signature = JSON.stringify(graph);
  if (worlds.some(w => !w || !Number.isInteger(w.weight) || w.weight < 1 || w.weight > 10000 ||
      JSON.stringify(w.scenario?.graph) !== signature || !Array.isArray(w.scenario.unavailable) || w.scenario.unavailable.length)) throw new Error('Invalid weighted worlds or differing graphs');
  const ids = [...byId.keys()].sort(order);
  const totalWeight = worlds.reduce((n, w) => n + w.weight, 0);
  const ranking = [];
  for (let mask = 0; mask < 2 ** ids.length; mask++) {
    const plan = ids.filter((_, i) => mask & (1 << i));
    if (plan.length > budget) continue;
    const set = new Set(plan);
    let used = 0;
    if (schedule === 'paced' && waves.some((wave, i) => {
      used += wave.filter(id => set.has(id)).length;
      return used > Math.ceil((i + 1) * budget / waves.length);
    })) continue;
    let wrongWeight = 0, correctWeight = 0, blockedWeight = 0, checkWeight = 0;
    for (const { scenario, weight } of worlds) {
      const result = simulate(scenario, { policy: 'fixed', budget, validator, schedule,
        selector: view => view.candidates.filter(n => set.has(n.id)).map(n => n.id) });
      wrongWeight += weight * Number(result.wrongRelease);
      correctWeight += weight * Number(result.correct);
      blockedWeight += weight * Number(result.blocked);
      checkWeight += weight * result.checks;
    }
    ranking.push({ plan, wrongWeight, correctWeight, blockedWeight, checkWeight });
  }
  ranking.sort((a, b) => a.wrongWeight - b.wrongWeight || b.correctWeight - a.correctWeight ||
    a.checkWeight - b.checkWeight || order(a.plan.join(','), b.plan.join(',')));
  return { kind: 'exact-static-plan-not-adaptive-oracle', budget, validator, schedule, totalWeight,
    subsetsEvaluated: ranking.length, best: ranking[0], ranking };
}
