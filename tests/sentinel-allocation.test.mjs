import test from 'node:test';
import assert from 'node:assert/strict';
import { counterexampleWorlds, demonstrateCounterexample } from '../research/sentinel/counterexample.mjs';
import { exactStaticPlan, combinedScore, combinedSelection, runAllocation } from '../research/sentinel/allocation.mjs';
import { runStudy } from '../research/sentinel/study.mjs';
import { developmentPair } from '../research/sentinel/fixtures.mjs';

test('strict risk/reach counterexample: reach prioritizes harmless branch', () => {
  const d = demonstrateCounterexample();
  const a = d.riskOnly, b = d.riskReach;
  assert.equal(a.expected,8);
  assert.equal(a.checks,1);
  assert.equal(b.checks,1);
  assert.equal(a.events[0].check,'corrected');
  assert.equal(b.events[1].check,'confirmed');
  assert.equal(a.output,8);
  assert.equal(b.output,9);
  assert.ok(a.correct && b.wrongRelease);
  assert.equal(combinedScore({ warningScore:1, remainingDescendants:1 }),4);
  assert.equal(combinedScore({ warningScore:0, remainingDescendants:4 }),5);
});

test('direct-only local verification cannot correct an internally consistent inherited error', () => {
  const scenario = counterexampleWorlds()[1].scenario;
  const opts = { policy:'late', budget:1, schedule:'unrestricted' };
  const local = runAllocation(scenario, { ...opts, validator:'local-consistency' });
  const global = runAllocation(scenario, { ...opts, validator:'global-oracle' });
  assert.equal(local.events.at(-1).check,'confirmed');
  assert.equal(local.output,9);
  assert.equal(global.events.at(-1).check,'corrected');
  assert.equal(global.output,8);
  assert.equal(local.checks,global.checks);
});

test('exact fixed plan enumerates all feasible subsets with weighted expected outcomes', () => {
  const worlds = counterexampleWorlds();
  const result = exactStaticPlan(worlds,{ budget:1 });
  assert.equal(result.subsetsEvaluated,7);
  assert.equal(result.totalWeight,10);
  assert.deepEqual(result.best,{ plan:['n0'], wrongWeight:0, correctWeight:10, blockedWeight:0, checkWeight:10 });
  assert.equal(result.ranking.find(r=>r.plan[0]==='n1').wrongWeight,3);
  assert.equal(result.ranking.find(r=>r.plan.length===0).wrongWeight,3);
  for (const r of result.ranking) assert.equal(r.wrongWeight+r.correctWeight+r.blockedWeight,10);
});

test('exact search respects paced prefix quota, unrestricted includes every size <= B subset', () => {
  const worlds = counterexampleWorlds();
  const paced = exactStaticPlan(worlds,{budget:2});
  const free = exactStaticPlan(worlds,{budget:2,schedule:'unrestricted'});
  assert.equal(free.subsetsEvaluated,22);
  assert.ok(paced.subsetsEvaluated < free.subsetsEvaluated);
  assert.ok(!paced.ranking.some(r=>r.plan.join(',')==='n0,n1'));
  assert.ok(free.ranking.some(r=>r.plan.join(',')==='n0,n1'));
});

test('exact search rejects seven-node graphs, mixed graph worlds, invalid weights and blocking worlds', () => {
  const worlds = counterexampleWorlds();
  assert.throws(()=>exactStaticPlan([{ scenario:developmentPair('test',0).faulty,weight:1 }]),/six nodes/);
  const a = structuredClone(worlds); a[1].scenario.graph = structuredClone(a[1].scenario.graph); a[1].scenario.graph.nodes[0].arg++;
  assert.throws(()=>exactStaticPlan(a),/weighted worlds/);
  const b = structuredClone(worlds); b[0].weight = 0;
  assert.throws(()=>exactStaticPlan(b),/weighted worlds/);
  const c = structuredClone(worlds); c[0].scenario.unavailable=['n0'];
  assert.throws(()=>exactStaticPlan(c),/weighted worlds/);
});

test('global-oracle final check is a degenerate perfect solution with unrestricted placement', () => {
  const d = demonstrateCounterexample();
  const final = d.globalFinal.ranking.find(r=>r.plan.join(',')==='n5');
  assert.equal(final.wrongWeight,0);
  assert.equal(final.correctWeight,10);
});

test('combined rank deterministic and depends only on current visible fields', () => {
  const candidates = [
    {id:'n1',warningScore:0,remainingDescendants:4},
    {id:'n0',warningScore:1,remainingDescendants:1},
    {id:'n2',warningScore:4,remainingDescendants:0}
  ];
  assert.deepEqual(combinedSelection({candidates,quota:2}),['n1','n2']);
  assert.deepEqual(combinedSelection({candidates:candidates.toReversed(),quota:2}),['n1','n2']);
});

test('paired allocation study fully accounts for every run and matches spend', () => {
  for (const validator of ['global-oracle','local-consistency']) for (const schedule of ['paced','unrestricted'])
    for (const budget of [1,2,3]) {
      const r=runStudy({tasks:18,budget,validator,schedule});
      for (const row of r.rows) {
        assert.equal(Number(row.correct)+Number(row.wrongRelease)+Number(row.blocked),1);
        assert.equal(row.checks,row.selected.length);
        assert.equal(row.checks,row.policy==='all'?7:row.policy==='none'?0:budget);
        if (row.variant==='clean') assert.ok(row.correct);
      }
      assert.equal(r.pairedVsRisk.fewer+r.pairedVsRisk.more+r.pairedVsRisk.tied,18);
      assert.equal(r.status,'public-development-only');
      if (validator==='global-oracle' && schedule==='unrestricted') assert.equal(r.summary.late.faulty.wrong,0);
    }
});

test('determinism, constraints and unavailable check cost hold across new paths', () => {
  assert.deepEqual(runStudy({tasks:6}),runStudy({tasks:6}));
  for (const options of [{validator:'mock'},{schedule:'any'},{tasks:4},{budget:4}]) assert.throws(()=>runStudy(options));
  const scenario = counterexampleWorlds()[0].scenario;
  assert.throws(()=>runAllocation(scenario,{policy:'late',budget:1,schedule:'paced'}),/unrestricted/);
  scenario.unavailable=['n1'];
  const b=runAllocation(scenario,{policy:'risk-reach',budget:1,validator:'local-consistency',schedule:'paced'});
  assert.ok(b.blocked && !b.correct && b.checks===1);
});
