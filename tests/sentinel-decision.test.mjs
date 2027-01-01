import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionPair,environment,NOMINAL,MODES,modeCosts} from '../research/sentinel/decision/worlds.mjs';
import {simulateDecision} from '../research/sentinel/decision/engine.mjs';
import {decisionPlan,futureValues,signalDistribution,posterior,utility,POLICIES} from '../research/sentinel/decision/policy.mjs';
import {runDecisionStudy} from '../research/sentinel/decision/study.mjs';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
const work=()=>({planEvaluations:0,signalStates:0});
const fixture=()=>({caseId:'tiny',family:'tiny',env:'nominal',
  graph:{nodes:[{id:'n0',op:'constant',parents:[],arg:4},{id:'n1',op:'add',parents:['n0'],arg:2}],output:'n1'},
  faults:{},draws:Object.fromEntries(['n0','n1'].map(id=>[id,{evidence:0.99,retry:0.99,availability:0.99,
    detection:0.99,falseReplacement:0.99,replacementSign:1}]))});

test('four synthetic signal states form a normalized prior and Bayes posterior',()=>{
  const signals=signalDistribution();
  near(signals.reduce((a,s)=>a+s.probability,0),1);
  near(signals.reduce((a,s)=>a+s.probability*s.risk,0),NOMINAL.prior);
  assert.ok(posterior(true,true)>posterior(true,false));
  assert.ok(posterior(true,false)>posterior(false,false));
  near(posterior(true,true),0.18*0.55*0.35/(0.18*0.55*0.35+0.82*0.20*0.10));
});

// Deliberately separate tiny recursive enumeration without the DP memo/table.
function brute(waves,budget){
  if(!waves.length)return 0;
  let expectation=0;
  const [wave,...rest]=waves;
  function states(i,p,risks){
    if(i<wave.length){for(const s of signalDistribution()) states(i+1,p*s.probability,[...risks,s.risk]);return;}
    let best=-Infinity;
    function actions(j,left,value){
      if(j===wave.length){best=Math.max(best,value+brute(rest,left));return;}
      actions(j+1,left,value);
      for(const m of MODES) if(wave[j].costs[m]<=left)
        actions(j+1,left-wave[j].costs[m],value+utility(risks[j],1,m,wave[j].costs[m]));
    }
    actions(0,budget,0);expectation+=p*best;
  }
  states(0,1,[]);return expectation;
}
test('reservation table equals exhaustive enumeration in a tiny joint-observation surrogate',()=>{
  const n=(id,quick,strong)=>({id,costs:{quick,strong}});
  const waves=[[n('a',1,2),n('b',2,3)],[n('c',1,2)]];
  const w=work(), table=futureValues(waves,3,1,w);
  for(let b=0;b<=3;b++)near(table[b],brute(waves,b));
  assert.equal(w.signalStates,20);
  assert.ok(w.planEvaluations>0);
  assert.ok(table.every((v,i)=>!i||v>=table[i-1]-1e-10));
  assert.throws(()=>futureValues(waves,7),/reservation/);
});

test('reservation policy can decline a positive current utility to preserve a scarce future choice',()=>{
  const candidate={id:'n0',evidence:true,retry:false,costs:{quick:1,strong:2}};
  const future=[[{id:'n1',costs:{quick:1,strong:2}}],[{id:'n2',costs:{quick:1,strong:2}}],
    [{id:'n3',costs:{quick:1,strong:2}}],[{id:'n4',costs:{quick:1,strong:2}}],
    [{id:'n5',costs:{quick:1,strong:2}}],[{id:'n6',costs:{quick:1,strong:2}}],
    [{id:'n7',costs:{quick:1,strong:2}}]];
  const view={candidates:[candidate],future,budget:1,remaining:1,wave:0,waveCount:8};
  assert.ok(utility(posterior(true,false),1,'quick',1)>0);
  assert.deepEqual(decisionPlan(view,'greedy-utility',work()),[{id:'n0',mode:'quick'}]);
  assert.deepEqual(decisionPlan(view,'reserve-risk',work()),[]);
});

test('checkers can miss or detect local faults, and false replacements can harm a clean run',()=>{
  const missed=fixture();missed.faults.n0=1;
  const opt={policy:'fixed-early',budget:1};
  const r=simulateDecision(missed,opt);
  assert.equal(r.wrongRelease,true);
  assert.equal(r.checkedLocalErrors,1);assert.equal(r.detected,0);
  missed.draws.n0.detection=0;
  const repaired=simulateDecision(missed,opt);
  assert.equal(repaired.correct,true);assert.equal(repaired.detected,1);
  const clean=fixture();clean.draws.n0.falseReplacement=0;
  const harmed=simulateDecision(clean,opt);
  assert.equal(harmed.falseReplacements,1);assert.equal(harmed.wrongRelease,true);
  assert.equal(harmed.spent,1);
  assert.equal(simulateDecision(clean,{policy:'none',budget:1}).correct,true);
});

test('strong checker handles a common draw missed by quick; local check cannot undo inherited error',()=>{
  const s=fixture();s.faults.n0=1;s.draws.n0.detection=0.90;
  assert.equal(simulateDecision(s,{policy:'fixed-early',budget:1}).wrongRelease,true);
  const strong=simulateDecision(s,{policy:'risk-strong',budget:2});
  assert.equal(strong.correct,true);assert.equal(strong.spent,2);
  const late=simulateDecision(s,{policy:'fixed-late',budget:1});
  assert.equal(late.wrongRelease,true);assert.equal(late.events.at(-1).verdict,'confirmed');
  assert.equal(late.checkedLocalErrors,0);
});

test('unavailable wave is atomic; every selected check is charged',()=>{
  const s=fixture();
  s.graph.nodes.splice(1,0,{id:'n2',op:'constant',parents:[],arg:3});
  s.graph.nodes[2]={id:'n1',op:'sum',parents:['n0','n2'],arg:0};
  s.draws.n2={...s.draws.n0};s.draws.n0.availability=0;
  const r=simulateDecision(s,{policy:'fixed-early',budget:2});
  assert.equal(r.blocked,true);assert.equal(r.correct,false);assert.equal(r.wrongRelease,false);
  assert.equal(r.spent,2);assert.equal(r.attempts,2);assert.equal(r.events.length,2);
  assert.ok(r.events.every(e=>!e.released));
});

test('invalid plans and over-budget strong checks rejected; different checker cost on merge',()=>{
  const s=fixture();
  assert.throws(()=>simulateDecision(s,{policy:'fixed-early',budget:1,selector:()=>[{id:'n0',mode:'strong'}]}),/budget/);
  assert.throws(()=>simulateDecision(s,{policy:'fixed-early',budget:2,selector:()=>[{id:'n0',mode:'quick'},{id:'n0',mode:'quick'}]}),/plan/);
  assert.throws(()=>simulateDecision(s,{policy:'fixed-early',budget:2,selector:()=>[{id:'n1',mode:'strong'}]}),/plan/);
  assert.throws(()=>simulateDecision(s,{policy:'fixed-early',budget:2,selector:()=>[{id:'n0',mode:'oracle'}]}),/plan/);
  assert.deepEqual(modeCosts({parents:['a','b']}),{quick:2,strong:3});
});

test('policy view is frozen and leaks neither hidden truth nor later random observations',()=>{
  const a=fixture(),b=fixture();b.graph.nodes[0].arg=3;b.faults.n0=1;
  function observe(s){
    let snapshot;
    const r=simulateDecision(s,{policy:'fixed-early',budget:1,selector:v=>{
      if(v.wave===0){
        assert.ok(Object.isFrozen(v)&&Object.isFrozen(v.candidates[0])&&Object.isFrozen(v.future[0][0].costs));
        for(const key of ['faults','expected','env','draws','graph'])assert.equal(v[key],undefined);
        const {projectImpact,...visible}=v;
        snapshot={visible,impact:projectImpact()};
        assert.equal(projectImpact(),projectImpact());
      }
      return [];
    }});
    return {snapshot,r};
  }
  const first=observe(a),second=observe(b);
  assert.deepEqual(first.snapshot,second.snapshot);
  assert.equal(first.r.correct,true);assert.equal(second.r.wrongRelease,true);
  assert.equal(first.r.forecastCount,9);
  assert.equal(first.r.operationEvaluations,9);
});

test('paired worlds share graph, draws; fault plurality and shifted signals are genuine',()=>{
  let multi=0;
  for(let i=0;i<48;i++){
    const a=decisionPair('pair',i,'nominal'),b=decisionPair('pair',i,'joint-shift');
    assert.deepEqual(a.natural.graph,b.natural.graph);
    assert.deepEqual(a.natural.draws,b.natural.draws);
    assert.deepEqual(a.natural.draws,a.clean.draws);
    assert.deepEqual(a.clean.faults,{});
    for(const id of Object.keys(a.natural.faults)) assert.equal(a.natural.faults[id],b.natural.faults[id]);
    multi+=Number(Object.keys(a.natural.faults).length>1);
  }
  assert.ok(multi>0);
  assert.ok(environment('joint-shift').quality.quick.sensitivity<NOMINAL.quality.quick.sensitivity);
});

test('full study has complete paired denominators, hard credit limits and reproducible cost/quality accounting',()=>{
  const options={tasks:12,budget:4,env:'joint-shift'};
  const r=runDecisionStudy(options);
  assert.deepEqual(r,runDecisionStudy(options));
  assert.equal(r.policyRuns,12*2*POLICIES.length);
  for(const row of r.rows){
    assert.ok(row.spent<=4);
    assert.equal(Number(row.correct)+Number(row.wrongRelease)+Number(row.blocked),1);
    assert.ok(row.spent>=row.attempts&&row.attempts>=row.strong);
    assert.ok(row.detected<=row.checkedLocalErrors);
    if(row.policy!=='reserve-impact')assert.equal(row.forecastCount,0);
  }
  for(const p of POLICIES){
    const summary=r.summary[p];
    assert.equal(summary.natural.runs,12);assert.equal(summary.clean.runs,12);
    assert.equal(summary.injected.runs+summary.noFault.runs,12);
    assert.equal(summary.natural.correct+summary.natural.wrong+summary.natural.blocked,12);
    assert.equal(r.pairedVsGreedy[p].wrongIntroduced-r.pairedVsGreedy[p].wrongAvoided,summary.natural.wrong-r.summary['greedy-utility'].natural.wrong);
  }
  assert.throws(()=>runDecisionStudy({tasks:7}),/options/);
  assert.throws(()=>runDecisionStudy({env:'other'}),/options/);
});

test('exact online bound shares indistinguishable worlds and matches a hand-derived optimum',async()=>{
  const {exactExample,exactOnlinePlan}=await import('../research/sentinel/decision/exact.mjs');
  const {exact,comparisons}=exactExample();
  assert.equal(exact.totalWeight,10);
  assert.equal(exact.correct,10);
  assert.equal(exact.wrong,0);assert.equal(exact.blocked,0);
  assert.equal(exact.spent,6);near(exact.meanLoss,0.009);
  assert.equal(exact.choices.length,2);
  const ambiguous=exact.choices.find(c=>c.worldWeight===7);
  assert.deepEqual(ambiguous.plan,[]);
  assert.equal(ambiguous.next.length,2);
  const root=exact.choices.find(c=>c.worldWeight===3);
  assert.deepEqual(root.plan,[{id:'n0',mode:'quick'}]);
  for(const r of Object.values(comparisons)) assert.ok(r.meanLoss>=exact.meanLoss-1e-10);
  assert.deepEqual(exactExample(),{exact,comparisons});
  assert.throws(()=>exactOnlinePlan([{weight:1,scenario:decisionPair('pair',0,'nominal').clean}]),/four nodes/);
  const s=fixture();s.draws.n0.falseReplacement=0;s.draws.n1.falseReplacement=0;
  const clean=exactOnlinePlan([{weight:1,scenario:s}],{budget:1});
  assert.equal(clean.spent,0);assert.equal(clean.correct,1);
});

test('decision trace exposes deferred spend and exact per-wave accounting after execution',()=>{
  const s=fixture();
  const r=simulateDecision(s,{policy:'none',budget:1,selector:view=>view.wave===0?[]:[{id:'n1',mode:'quick'}]});
  assert.equal(r.decisions.length,2);
  assert.equal(r.decisions[0].deferred,true);
  assert.equal(r.decisions[0].remainingBefore,1);
  assert.equal(r.decisions[1].credits,1);
  assert.equal(r.decisions[1].deferred,false);
  assert.equal(r.decisions.reduce((sum,d)=>sum+d.credits,0),r.spent);
  assert.throws(()=>futureValues([[{id:'a',costs:{quick:1,strong:2}},{id:'a',costs:{quick:1,strong:2}}]],2),/Duplicate/);
});
