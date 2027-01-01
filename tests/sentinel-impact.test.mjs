import test from 'node:test';
import assert from 'node:assert/strict';
import { createImpactProjection, HYPOTHESES, impactSelection } from '../research/sentinel/impact.mjs';
import { counterexampleWorlds } from '../research/sentinel/counterexample.mjs';
import { stressPair } from '../research/sentinel/impact-fixtures.mjs';
import { runAllocation } from '../research/sentinel/allocation.mjs';
import { simulate } from '../research/sentinel/simulator.mjs';
import { runStudy } from '../research/sentinel/study.mjs';
import { runImpactStudy } from '../research/sentinel/impact-study.mjs';

const graph = counterexampleWorlds()[0].scenario.graph;
const inputs = [{id:'n0',value:5,warningScore:1},{id:'n1',value:4,warningScore:0}];
const project = (g=graph, candidates=inputs) => createImpactProjection({graph:g,wave:0,released:new Map(),candidates});
const options = {budget:1,validator:'local-consistency',schedule:'paced'};

test('conditional impact repairs the constructed cap counterexample, not all worlds',()=>{
  const forecast = project()();
  assert.deepEqual(forecast.impacts.map(i=>i.changedHypotheses),[8,2]);
  assert.equal(forecast.forecastCount,17);
  assert.equal(forecast.operationEvaluations,68);
  const scenario=counterexampleWorlds()[1].scenario;
  assert.equal(runAllocation(scenario,{...options,policy:'risk-reach'}).wrongRelease,true);
  const result=runAllocation(scenario,{...options,policy:'risk-impact',impactView:true});
  assert.equal(result.correct,true);
  assert.equal(result.output,8);
  assert.equal(result.checks,1);
  assert.equal(result.forecastCount,17);
  assert.equal(result.operationEvaluations,68);
});

test('zero gate and cancellation remove influence despite structural reach; linear control does not',()=>{
  for (const [i,expected] of [[0,8],[2,0],[3,0]]) {
    const {graph:g}=stressPair('test',i).clean;
    const c=g.nodes.filter(n=>!n.parents.length).map(n=>({id:n.id,value:n.arg}));
    const {impacts}=project(g,c)();
    assert.equal(impacts[0].changedHypotheses,8);
    assert.equal(impacts[1].changedHypotheses,expected);
  }
  assert.equal(HYPOTHESES.length,8);
});

test('projection ignores upstream constants, snapshots inputs and downstream spec, freezes output',()=>{
  const g=structuredClone(graph), c=structuredClone(inputs);
  const f=project(g,c);
  g.nodes[0].arg=-20; g.nodes[1].arg=30;
  assert.deepEqual(project(g,c)(),project()());
  g.nodes[2].arg=30; c[1].value=-20;
  const r=f();
  assert.deepEqual(r,project()());
  assert.equal(f(),r);
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.impacts) && Object.isFrozen(r.impacts[0]));
  assert.throws(()=>project(graph,[inputs[0]]),/frontier/);
  assert.throws(()=>project(graph,[inputs[0],{id:'n1',value:NaN}]),/frontier/);
  assert.throws(()=>createImpactProjection({graph,wave:1,released:new Map(),candidates:[{id:'n2',value:2}]}),/frontier/);
  const end=createImpactProjection({graph,wave:4,released:new Map([['n0',4],['n1',4],['n2',2],['n3',3],['n4',4]]),candidates:[{id:'n5',value:8}]})();
  assert.equal(end.operationEvaluations,0);
  assert.equal(end.forecastCount,9);
  assert.equal(end.impacts[0].changedHypotheses,8);
});

test('forecast information is opt-in and lazy; repeated access counted once',()=>{
  const scenario=counterexampleWorlds()[1].scenario;
  const baseline=runAllocation(scenario,{...options,policy:'risk-only',impactView:true});
  assert.equal(baseline.forecastCount,0);
  assert.equal(baseline.operationEvaluations,0);
  assert.throws(()=>runAllocation(scenario,{...options,policy:'risk-impact'}),/forecast view/);
  const r=simulate(scenario,{...options,policy:'fixed',impactView:true,selector:view=>{
    assert.equal(view.projectImpact(),view.projectImpact());
    assert.equal(view.expected,undefined);
    assert.equal(view.fault,undefined);
    return impactSelection(view,true);
  }});
  assert.equal(r.forecastCount,17);
  assert.equal(r.operationEvaluations,68);
});

test('legacy policy rows are identical with the additional research interface',()=>{
  const opt={tasks:12,budget:2,validator:'local-consistency',schedule:'unrestricted'};
  const previous=runStudy(opt);
  const now=runImpactStudy(opt);
  assert.deepEqual(now.rows.filter(r=>!['impact-only','risk-impact'].includes(r.policy))
    .map(({forecastCount,operationEvaluations,...r})=>{
      assert.equal(forecastCount,0); assert.equal(operationEvaluations,0); return r;
    }),previous.rows);
});

test('matched study reproducible, equal attempts, explicit overhead; all four stress families',()=>{
  const opts={suite:'stress',tasks:16,budget:2};
  const r=runImpactStudy(opts);
  assert.deepEqual(r,runImpactStudy(opts));
  assert.equal(r.policyRuns,16*2*9);
  for(const [p,s] of Object.entries(r.summary)){
    assert.equal(s.clean.correct,16);
    assert.equal(s.clean.blocked+s.faulty.blocked,0);
    for(const v of ['clean','faulty']) {
      if(!['none','all'].includes(p)) assert.equal(s[v].checks,32);
      assert.equal(s[v].correct+s[v].wrong,16);
      if(p.includes('impact')) assert.ok(s[v].forecastCount>0);
    }
    assert.equal(Object.keys(s.byShape).length,4);
  }
  for(const p of ['risk-impact','impact-only','risk-reach']) {
    const d=r.pairedVsRisk[p];
    assert.equal(d.fewer+d.more+d.tied,16);
    assert.equal(d.more-d.fewer,r.summary[p].faulty.wrong-r.summary['risk-only'].faulty.wrong);
  }
  assert.throws(()=>runImpactStudy({suite:'stress',tasks:7}),/options/);
  assert.throws(()=>runImpactStudy({suite:'test'}),/suite/);
});
