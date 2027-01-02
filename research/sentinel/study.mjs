import { createHash } from 'node:crypto';
import { developmentPair, SHAPES } from './fixtures.mjs';
import { runAllocation } from './allocation.mjs';
import { demonstrateCounterexample } from './counterexample.mjs';

const POLICIES = Object.freeze(['none','all','random','fixed','risk-only','reach-only','risk-reach']);
export function runStudy({ seed = 'public-sentinel-dev-v1', tasks = 36, budget = 2,
  validator = 'local-consistency', schedule = 'paced' } = {}) {
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(seed) || typeof seed !== 'string' ||
      !Number.isInteger(tasks) || tasks < 3 || tasks > 240 || tasks % 3 ||
      !Number.isInteger(budget) || budget < 1 || budget > 3 ||
      !['local-consistency','global-oracle'].includes(validator) ||
      !['paced','unrestricted'].includes(schedule)) throw new Error('Invalid study options');
  const policies = schedule === 'unrestricted' ? [...POLICIES,'late'] : [...POLICIES];
  const rows = [];
  for (let i = 0; i < tasks; i++) {
    const pair = developmentPair(seed, i);
    const randomSeed = createHash('sha256').update(JSON.stringify(['policy-only', seed, i])).digest('hex');
    for (const [variant, scenario] of Object.entries(pair)) for (const policy of policies) {
      const { events, ...result } = runAllocation(scenario, { policy, budget, validator, schedule, randomSeed });
      rows.push({ variant, ...result, selected: events.filter(e => e.check !== 'unchecked').map(e => e.id) });
    }
  }
  const metrics = subset => ({
    runs: subset.length, correct: subset.filter(r => r.correct).length,
    wrong: subset.filter(r => r.wrongRelease).length, blocked: subset.filter(r => r.blocked).length,
    checks: subset.reduce((s,r) => s+r.checks,0),
    releasedWrongDescendants: subset.reduce((s,r) => s+r.semanticBlastRadius,0),
    falseAlarms: subset.reduce((s,r) => s+r.falseAlarms,0)
  });
  const summary = Object.fromEntries(policies.map(p => {
    const selected = rows.filter(r => r.policy === p);
    const byVariant = rs => Object.fromEntries(['clean','faulty'].map(v => [v,metrics(rs.filter(r => r.variant === v))]));
    return [p, { ...byVariant(selected), byShape: Object.fromEntries(SHAPES.map(s => [s, byVariant(selected.filter(r => r.shape === s))])) }];
  }));
  const risk = new Map(rows.filter(r => r.policy === 'risk-only' && r.variant === 'faulty').map(r => [r.caseId,r]));
  const candidate = rows.filter(r => r.policy === 'risk-reach' && r.variant === 'faulty');
  const fewer = candidate.filter(r => risk.get(r.caseId).wrongRelease && !r.wrongRelease).length;
  const more = candidate.filter(r => !risk.get(r.caseId).wrongRelease && r.wrongRelease).length;
  return { version:'sentinel-allocation-dev/1', status:'public-development-only', seed,tasks,budget,validator,schedule,
    policyRuns:rows.length, summary, pairedVsRisk:{ fewer,more,tied:tasks-fewer-more }, rows };
}

export { demonstrateCounterexample };
