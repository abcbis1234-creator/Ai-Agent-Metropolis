// Canonical public development run. Outputs are descriptive, not research results.
import { createHash } from 'node:crypto';
import { developmentPair, SHAPES, VERSION } from './fixtures.mjs';
import { POLICIES, budgeted } from './policies.mjs';
import { pairedLead, simulate } from './simulator.mjs';

export const DEFAULT_SEED = 'public-sentinel-dev-v1';
const count = (rows, predicate) => rows.filter(predicate).length;
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
function metrics(rows) {
  const clean = rows.filter(r => r.variant === 'clean');
  const faulty = rows.filter(r => r.variant === 'faulty');
  return {
    cleanRuns: clean.length,
    faultyRuns: faulty.length,
    cleanCorrect: count(clean, r => r.correct),
    faultyCorrect: count(faulty, r => r.correct),
    cleanWrongRelease: count(clean, r => r.wrongRelease),
    faultyWrongRelease: count(faulty, r => r.wrongRelease),
    cleanBlocked: count(clean, r => r.blocked),
    faultyBlocked: count(faulty, r => r.blocked),
    cleanFalseAlarmRuns: count(clean, r => r.falseAlarms > 0),
    attemptedChecks: sum(rows, 'checks'),
    cleanChecks: sum(clean, 'checks'),
    faultyChecks: sum(faulty, 'checks'),
    maxChecks: Math.max(0, ...rows.map(r => r.checks)),
    faultyReleasedWrongDescendants: sum(faulty, 'semanticBlastRadius'),
    faultyRawWrongDescendants: sum(faulty, 'rawBlastRadius'),
    lead: {
      observed: count(faulty, r => r.lead.status === 'observed'),
      missed: count(faulty, r => r.lead.status === 'missed'),
      noUntreatedConsumption: count(faulty, r => r.lead.status === 'no-untreated-consumption'),
      beforeConsumption: count(faulty, r => r.lead.status === 'observed' && r.lead.waves > 0),
      atOrAfterConsumption: count(faulty, r => r.lead.status === 'observed' && r.lead.waves <= 0)
    }
  };
}

export function runDevelopment({ seed = DEFAULT_SEED, tasks = 36, budget = 2, traces = false } = {}) {
  if (!Number.isInteger(tasks) || tasks < 3 || tasks > 240 || tasks % 3 ||
      !Number.isInteger(budget) || budget < 1 || budget > 3 || typeof traces !== 'boolean') {
    throw new Error('Use 3–240 tasks divisible by 3, a budget of 1–3, and a boolean trace option');
  }
  const rows = [];
  for (let index = 0; index < tasks; index++) {
    const pair = developmentPair(seed, index);
    // Random-policy seed is domain-separated; the selector never receives the
    // case generator's seed, index, fault object, or reference answer.
    const randomSeed = createHash('sha256').update(JSON.stringify(['policy-only', seed, index])).digest('hex');
    for (const [variant, scenario] of Object.entries(pair)) {
      const untreated = simulate(scenario, { policy: 'none', budget, randomSeed });
      for (const policy of POLICIES) {
        const run = policy === 'none' ? untreated : simulate(scenario, { policy, budget, randomSeed });
        const lead = pairedLead(untreated, run);
        const { events, ...result } = run;
        rows.push({ variant, ...result, lead, ...(traces ? { events } : {}) });
      }
    }
  }
  const summary = Object.fromEntries(POLICIES.map(p => {
    const subset = rows.filter(r => r.policy === p);
    return [p, { costClass: budgeted(p) ? 'equal-budget' : 'resource-reference',
      overall: metrics(subset), byShape: Object.fromEntries(SHAPES.map(s => [s, metrics(subset.filter(r => r.shape === s))])) }];
  }));
  // Paired contrast on faulty versions of the same distinct base tasks. No
  // p-values or winner flags: seeds, tasks and score were not held out.
  const riskRows = new Map(rows.filter(r => r.policy === 'risk-only' && r.variant === 'faulty').map(r => [r.caseId, r]));
  const pairedVsRisk = Object.fromEntries(POLICIES.filter(budgeted).map(p => {
    const rs = rows.filter(r => r.policy === p && r.variant === 'faulty');
    const fewer = count(rs, r => riskRows.get(r.caseId).wrongRelease && !r.wrongRelease);
    const more = count(rs, r => !riskRows.get(r.caseId).wrongRelease && r.wrongRelease);
    return [p, { baseTasks: rs.length, fewerWrongReleases: fewer, moreWrongReleases: more,
      unchanged: rs.length - fewer - more, differenceNumerator: fewer - more }];
  }));
  return {
    version: VERSION, status: 'public-development-only', kind: 'synthetic-arithmetic-not-llm',
    validator: 'perfect-independent-reference-oracle', seed, tasks, budget, traces,
    baseTaskCount: tasks, policyRuns: rows.length, summary, pairedVsRisk, rows
  };
}
