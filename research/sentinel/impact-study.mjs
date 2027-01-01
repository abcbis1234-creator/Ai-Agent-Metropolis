import { createHash } from 'node:crypto';
import { developmentPair, SHAPES } from './fixtures.mjs';
import { stressPair, STRESS_SHAPES } from './impact-fixtures.mjs';
import { runAllocation } from './allocation.mjs';

const POLICIES = Object.freeze(['none','all','random','fixed','risk-only','reach-only','risk-reach','impact-only','risk-impact']);
const metrics = rs => ({
  runs:rs.length,correct:rs.filter(r=>r.correct).length,wrong:rs.filter(r=>r.wrongRelease).length,
  blocked:rs.filter(r=>r.blocked).length,checks:rs.reduce((s,r)=>s+r.checks,0),
  releasedWrongDescendants:rs.reduce((s,r)=>s+r.semanticBlastRadius,0),
  falseAlarms:rs.reduce((s,r)=>s+r.falseAlarms,0),
  forecastCount:rs.reduce((s,r)=>s+r.forecastCount,0),
  operationEvaluations:rs.reduce((s,r)=>s+r.operationEvaluations,0)
});

export function runImpactStudy({ suite='legacy',seed='public-sentinel-dev-v1',tasks=240,budget=2,
  validator='local-consistency',schedule='paced' }={}) {
  if (!['legacy','stress'].includes(suite)) throw new Error('Invalid suite');
  const shapes = suite === 'legacy' ? SHAPES : STRESS_SHAPES;
  if (typeof seed !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(seed) ||
      !Number.isInteger(tasks) || tasks < shapes.length || tasks > 240 || tasks%shapes.length ||
      !Number.isInteger(budget) || budget<1 || budget>3 ||
      !['local-consistency','global-oracle'].includes(validator) ||
      !['paced','unrestricted'].includes(schedule)) throw new Error('Invalid impact study options');
  const policies = schedule === 'unrestricted' ? [...POLICIES,'late'] : [...POLICIES];
  const rows=[];
  for (let i=0;i<tasks;i++) {
    const pair = (suite === 'legacy' ? developmentPair : stressPair)(seed,i);
    const randomSeed=createHash('sha256').update(JSON.stringify(['policy-only',seed,i])).digest('hex');
    for (const [variant,scenario] of Object.entries(pair)) for (const policy of policies) {
      const { events,...result }=runAllocation(scenario,{ policy,budget,validator,schedule,randomSeed,impactView:true });
      rows.push({ variant,...result,selected:events.filter(e=>e.check!=='unchecked').map(e=>e.id) });
    }
  }
  const variants = rs => Object.fromEntries(['clean','faulty'].map(v=>[v,metrics(rs.filter(r=>r.variant===v))]));
  const summary=Object.fromEntries(policies.map(p=>{
    const rs=rows.filter(r=>r.policy===p);
    return [p,{ ...variants(rs),byShape:Object.fromEntries(shapes.map(s=>[s,variants(rs.filter(r=>r.shape===s))])) }];
  }));
  const risk=new Map(rows.filter(r=>r.policy==='risk-only' && r.variant==='faulty').map(r=>[r.caseId,r]));
  const pairedVsRisk=Object.fromEntries(policies.filter(p=>p!=='risk-only').map(p=>{
    const rs=rows.filter(r=>r.policy===p && r.variant==='faulty');
    const fewer=rs.filter(r=>risk.get(r.caseId).wrongRelease && !r.wrongRelease).length;
    const more=rs.filter(r=>!risk.get(r.caseId).wrongRelease && r.wrongRelease).length;
    return [p,{ fewer,more,tied:tasks-fewer-more,selectedDiffer:rs.filter(r=>
      JSON.stringify(r.selected)!==JSON.stringify(risk.get(r.caseId).selected)).length }];
  }));
  return { version:'sentinel-impact-dev/1',status:'public-development-only',suite,seed,tasks,budget,validator,schedule,
    policyRuns:rows.length,summary,pairedVsRisk,rows };
}
