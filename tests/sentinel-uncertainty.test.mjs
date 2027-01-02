import test from 'node:test';
import assert from 'node:assert/strict';
import {HYPOTHESES,createBeliefTracker,evidenceState,verdictLikelihood,mixedRisk,validateHypotheses} from '../research/sentinel/uncertainty/models.mjs';
import {chooseAction,createContinuationCache,createUncertaintySelector,enumeratePlans,workCounters,ROBUST_POLICIES} from '../research/sentinel/uncertainty/planner.mjs';
import {uncertaintyPair,actualFlags,CONDITIONS} from '../research/sentinel/uncertainty/worlds.mjs';
import {runUncertaintyStudy,runUncertaintyCase,traceCase,POLICIES} from '../research/sentinel/uncertainty/study.mjs';
import {futureValues} from '../research/sentinel/decision/policy.mjs';
import {simulateDecision} from '../research/sentinel/decision/engine.mjs';
import {decisionPair} from '../research/sentinel/decision/worlds.mjs';
import {validateGraph} from '../research/sentinel/fixtures.mjs';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
const normalize=xs=>xs.map(x=>x/xs.reduce((a,b)=>a+b,0));
const c=(id,evidence,retry=false)=>({id,evidence,retry,costs:{quick:1,strong:2}});
test('conditional feedback likelihood uses the observed flags and selected mode, not the hidden correctness label',()=>{
  const hs=[HYPOTHESES[0],HYPOTHESES[3]],tracker=createBeliefTracker(hs);
  const a=c('a',true),b=c('b',false);
  function likelihood(m,f){
    const l=k=>(f.evidence?m.evidence[k]:1-m.evidence[k])*(f.retry?m.retry[k]:1-m.retry[k]);
    const bad=m.prior*l('bad'),good=(1-m.prior)*l('good');
    return [bad+good,bad/(bad+good)];
  }
  const first=tracker.observe({history:[],candidates:[a]});
  const expected=normalize(hs.map(h=>likelihood(h.model,a)[0]));
  first.forEach((v,i)=>near(v,expected[i]));
  const history=[{id:'a',mode:'quick',verdict:'replaced',value:42}];
  const second=tracker.observe({history,candidates:[b]});
  const next=normalize(hs.map((h,i)=>{
    const q=h.model.quality.quick,p=likelihood(h.model,a)[1];
    return expected[i]*(1-q.unavailable)*(p*q.sensitivity+(1-p)*q.falseReplacement)*likelihood(h.model,b)[0];
  }));
  second.forEach((v,i)=>near(v,next[i]));
  const third=tracker.observe({history,candidates:[c('c',true,true)]});
  const last=normalize(hs.map((h,i)=>next[i]*likelihood(h.model,c('c',true,true))[0]));
  third.forEach((v,i)=>near(v,last[i]));
  assert.equal(tracker.snapshot().verdictUpdates,1);assert.equal(tracker.snapshot().flagUpdates,3);
  assert.throws(()=>tracker.observe({history,candidates:[a]}),/Repeated/);
  for(const h of HYPOTHESES){
    assert.ok(Object.isFrozen(h.model.quality.quick));
    for(const mode of ['quick','strong']){
      const ls=['replaced','confirmed','unavailable'].map(v=>verdictLikelihood(h.model,a,mode,v));
      near(ls.reduce((x,y)=>x+y,0),1);assert.ok(ls.every(v=>v>0));
    }
  }
  near(mixedRisk(hs,first,a),hs.reduce((s,h,i)=>s+first[i]*evidenceState(h.model,true,false).risk,0));
  assert.throws(()=>validateHypotheses([hs[0],hs[0]]),/Invalid/);
});

test('regret matrix exposes a genuine trade-off; ties prefer the cheaper feasible action',()=>{
  const rows=[
    {plan:[{id:'a',mode:'quick'}],cost:1,values:[.9,.2]},
    {plan:[{id:'b',mode:'strong'}],cost:2,values:[.65,.65]},
    {plan:[{id:'c',mode:'quick'}],cost:1,values:[.2,.9]}
  ];
  const weights=[.9,.1];
  assert.equal(chooseAction(rows,weights,'ensemble-bayes').plan[0].id,'a');
  for(const policy of ['minimax-regret','adaptive-regret']){
    const r=chooseAction(rows,weights,policy);
    assert.equal(r.plan[0].id,'b');near(r.worstRegret,.25);
    assert.deepEqual(r.ideals,[.9,.9]);
  }
  assert.equal(chooseAction(rows,[.5,.5],'ensemble-static').plan[0].id,'b');
  assert.equal(chooseAction([{plan:[],cost:0,values:[1]},{plan:[{id:'a',mode:'quick'}],cost:1,values:[1]}],[1],'minimax-regret').cost,0);
  const plans=enumeratePlans([c('a',true),c('b',false)],2);
  assert.equal(plans.length,6);
  assert.ok(plans.every(p=>p.cost<=2&&new Set(p.plan.map(x=>x.id)).size===p.plan.length));
  assert.throws(()=>enumeratePlans([c('a',true),c('a',false)],2),/Invalid/);
});

test('bounded continuation cache is exact for each stated surrogate and tracks work separately',()=>{
  const waves=[[c('a',false),c('b',true)],[c('c',true)]],cache=createContinuationCache();
  const work=workCounters();
  for(let i=0;i<HYPOTHESES.length;i++){
    const table=cache.get(i,waves,3,work);
    const direct=futureValues(waves,3,1,{planEvaluations:0,signalStates:0},HYPOTHESES[i].model);
    assert.deepEqual(table,direct);assert.equal(cache.get(i,waves,3,work),table);
    assert.ok(Object.isFrozen(table));
  }
  assert.equal(work.dpMisses,4);assert.equal(work.dpHits,4);
  assert.ok(work.dpStates>0&&work.dpPlans>0);
  assert.throws(()=>createUncertaintySelector('ensemble-bayes',{hypotheses:[HYPOTHESES[0]],cache}),/mismatch/);
});

test('single-model decision exactly reproduces the previous reservation strategy',()=>{
  const hs=[HYPOTHESES[0]],cache=createContinuationCache(hs);
  for(let i=0;i<12;i++){
    const scenario=decisionPair('one-model',i,'nominal').natural;
    for(const budget of [2,4,6]){
      const old=simulateDecision(scenario,{policy:'reserve-impact',budget});
      const selector=createUncertaintySelector('ensemble-bayes',{hypotheses:hs,cache});
      const next=simulateDecision(scenario,{policy:'none',budget,selector:selector.select});
      assert.deepEqual(next.events,old.events);assert.equal(next.loss,old.loss);
    }
  }
});

test('switches and correlated waves really alter evaluator regimes; pairs retain identical draws',()=>{
  for(let i=0;i<8;i++){
    for(const condition of CONDITIONS){
      const pair=uncertaintyPair('world',i,condition),{natural,clean}=pair;
      assert.deepEqual(natural.draws,clean.draws);assert.deepEqual(natural.graph,clean.graph);assert.deepEqual(clean.faults,{});
      const {waves}=validateGraph(natural.graph);
      if(condition==='switching'){
        assert.equal(new Set(Object.values(natural.nodeProfiles)).size,2);
        assert.deepEqual(natural.nodeProfiles,clean.nodeProfiles);
      }
      if(condition==='correlated')for(const wave of waves){
        assert.equal(new Set(wave.map(id=>Object.hasOwn(natural.faults,id))).size,1);
        assert.equal(new Set(wave.map(id=>natural.draws[id].detection)).size,1);
        assert.equal(new Set(wave.map(id=>natural.draws[id].availability)).size,1);
      }
      const result=simulateDecision(natural,{policy:'none',budget:2});
      for(const row of result.events){
        const flags=actualFlags(natural,row.id);
        assert.equal(row.evidence,flags.evidence);assert.equal(row.retry,flags.retry);
      }
    }
  }
  const s=uncertaintyPair('world',0,'switching').natural;
  s.nodeProfiles.fake='nominal';
  assert.throws(()=>simulateDecision(s,{policy:'none',budget:2}),/node profiles/);
});

test('different evaluator profiles and truths with identical candidate observations cannot alter the policy',()=>{
  const a=decisionPair('leak',0,'nominal').clean,b=structuredClone(a);
  for(const id of Object.keys(a.draws)){
    a.draws[id].evidence=b.draws[id].evidence=.99;
    a.draws[id].retry=b.draws[id].retry=.99;
  }
  b.nodeProfiles=Object.fromEntries(Object.keys(b.draws).map(id=>[id,'joint-shift']));
  const id=a.graph.nodes[0].id;
  b.graph.nodes[0].arg-=1;b.faults[id]=1;
  function first(s){
    const sel=createUncertaintySelector('adaptive-regret');
    simulateDecision(s,{policy:'none',budget:2,selector:view=>{
      for(const k of ['nodeProfiles','env','faults','expected','draws'])assert.equal(view[k],undefined);
      return view.wave===0?sel.select(view):[];
    }});
    return sel.summarize();
  }
  assert.deepEqual(first(a),first(b));
});

test('public small study is reproducible with paired credit accounting and calibration on equal streams',()=>{
  const options={tasks:8,budget:4,condition:'switching'};
  const a=runUncertaintyStudy(options),b=runUncertaintyStudy(options);
  assert.deepEqual(a,b);assert.equal(a.policyRuns,8*2*POLICIES.length);
  for(const row of a.rows){
    assert.ok(row.spent<=4);
    assert.equal(Number(row.correct)+Number(row.wrongRelease)+Number(row.blocked),1);
    if(ROBUST_POLICIES.includes(row.policy)){
      assert.ok(row.currentPlans>0);near(row.finalBelief.reduce((s,w)=>s+w,0),1);
    }
  }
  for(const p of POLICIES){
    assert.equal(a.summary[p].natural.runs,8);
    assert.equal(a.summary[p].clean.runs,8);
    const delta=a.pairedVsReserve[p];
    assert.equal(delta.wrongIntroduced-delta.wrongAvoided,a.summary[p].natural.wrong-a.summary['reserve-impact'].natural.wrong);
    near(delta.meanLossDelta,(a.summary[p].natural.loss-a.summary['reserve-impact'].natural.loss)/8);
  }
  for(const report of Object.values(a.calibration)){
    assert.equal(report.count,64);assert.ok(report.brier>=0&&report.brier<=1);
    assert.equal(report.bins.reduce((s,b)=>s+b.count,0),64);
  }
  const trace=traceCase({index:0,condition:'switching',budget:4,variant:'natural',policy:'adaptive-regret'});
  assert.equal(trace.status,'post-run-public-development-trace');
  assert.ok(trace.result.uncertainty.trace.length>0&&trace.scenario.nodeProfiles);
  assert.throws(()=>runUncertaintyStudy({tasks:7}),/options/);
  assert.throws(()=>runUncertaintyCase(trace.scenario,{policy:'fake',budget:2,seed:'test'}),/policy/);
});
