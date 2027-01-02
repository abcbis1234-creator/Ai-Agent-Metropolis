import {createHash} from 'node:crypto';
import {validateGraph} from '../fixtures.mjs';
import {simulateDecision} from '../decision/engine.mjs';
import {POLICIES as BASELINES} from '../decision/policy.mjs';
import {HYPOTHESES,evidenceState,mixedRisk,createBeliefTracker} from './models.mjs';
import {ROBUST_POLICIES,createContinuationCache,createUncertaintySelector,workCounters} from './planner.mjs';
import {CONDITIONS,FAMILIES,uncertaintyPair,actualFlags} from './worlds.mjs';

export const POLICIES=Object.freeze([...BASELINES,...ROBUST_POLICIES]);
const WORK=Object.keys(workCounters());
const sum=(rs,key)=>rs.reduce((s,r)=>s+r[key],0);
const measures=rs=>({
  runs:rs.length,correct:rs.filter(r=>r.correct).length,wrong:rs.filter(r=>r.wrongRelease).length,
  blocked:rs.filter(r=>r.blocked).length,credits:sum(rs,'spent'),checks:sum(rs,'attempts'),strong:sum(rs,'strong'),
  falseReplacements:sum(rs,'falseReplacements'),detected:sum(rs,'detected'),
  unavailable:sum(rs,'unavailable'),releasedWrong:sum(rs,'releasedWrong'),loss:sum(rs,'loss'),
  planEvaluations:sum(rs,'planEvaluations'),signalStates:sum(rs,'signalStates'),forecastCount:sum(rs,'forecastCount'),
  operationEvaluations:sum(rs,'operationEvaluations'),flagUpdates:sum(rs,'flagUpdates'),verdictUpdates:sum(rs,'verdictUpdates'),
  ...Object.fromEntries(WORK.map(k=>[k,sum(rs,k)]))
});
const byVariant=rs=>({
  natural:measures(rs.filter(r=>r.variant==='natural')),
  clean:measures(rs.filter(r=>r.variant==='clean')),
  injected:measures(rs.filter(r=>r.variant==='natural'&&r.faultCount>0)),
  noFault:measures(rs.filter(r=>r.variant==='natural'&&r.faultCount===0))
});

function randomSeed(seed,index){
  return createHash('sha256').update(JSON.stringify(['uncertainty-policy-only',seed,index])).digest('hex');
}
export function runUncertaintyCase(s,{policy,budget,seed,cache}){
  if(!POLICIES.includes(policy))throw new Error('Invalid uncertainty policy');
  if(!ROBUST_POLICIES.includes(policy))return {...simulateDecision(s,{policy,budget,randomSeed:seed}),
    uncertainty:null,...workCounters(),flagUpdates:0,verdictUpdates:0};
  const selector=createUncertaintySelector(policy,{cache});
  const result=simulateDecision(s,{policy:'none',budget,randomSeed:seed,selector:selector.select});
  const uncertainty=selector.summarize();
  return {...result,policy,uncertainty,...uncertainty.work,
    flagUpdates:uncertainty.belief.flagUpdates,verdictUpdates:uncertainty.belief.verdictUpdates};
}

// Equal observation stream without interventions, checker feedback or blocking:
// compare risk estimates on all nodes. Labels are only used by the scorer.
function calibrationAccumulator(){
  const bin=()=>({count:0,sumPrediction:0,positives:0});
  const stats=Object.fromEntries(['nominal','static-mixture','signal-adaptive-mixture'].map(k=>[k,{count:0,brier:0,bins:Array.from({length:5},bin)}]));
  function add(name,p,label){
    const s=stats[name];s.count++;s.brier+=(p-Number(label))**2;
    const b=s.bins[Math.min(4,Math.floor(p*5))];b.count++;b.sumPrediction+=p;b.positives+=Number(label);
  }
  return {
    observe(s){
      const tracker=createBeliefTracker(),uniform=Array(HYPOTHESES.length).fill(1/HYPOTHESES.length);
      const {waves}=validateGraph(s.graph);
      for(const wave of waves){
        const observations=wave.map(id=>actualFlags(s,id));
        const visible=observations.map(({fault,...v})=>v);
        const weights=tracker.observe({history:[],candidates:visible});
        for(const [i,flags] of visible.entries()){
          const label=observations[i].fault;
          add('nominal',evidenceState(HYPOTHESES[0].model,flags.evidence,flags.retry).risk,label);
          add('static-mixture',mixedRisk(HYPOTHESES,uniform,flags),label);
          add('signal-adaptive-mixture',mixedRisk(HYPOTHESES,weights,flags),label);
        }
      }
    },
    report(){return Object.fromEntries(Object.entries(stats).map(([name,s])=>[name,{
      count:s.count,brier:s.brier/s.count,bins:s.bins.map((b,i)=>({bin:i,count:b.count,
        meanPrediction:b.count?b.sumPrediction/b.count:null,observedFrequency:b.count?b.positives/b.count:null}))
    }]));}
  };
}

function paired(rows,comparator,tasks){
  const baselines=new Map(rows.filter(r=>r.variant==='natural'&&r.policy===comparator).map(r=>[r.caseId,r]));
  return Object.fromEntries(POLICIES.map(p=>{
    const re=rows.filter(r=>r.variant==='natural'&&r.policy===p).map(r=>[r,baselines.get(r.caseId)]);
    return [p,{
      wrongAvoided:re.filter(([r,b])=>!r.wrongRelease&&b.wrongRelease).length,
      wrongIntroduced:re.filter(([r,b])=>r.wrongRelease&&!b.wrongRelease).length,
      correctGained:re.filter(([r,b])=>r.correct&&!b.correct).length,
      correctLost:re.filter(([r,b])=>!r.correct&&b.correct).length,
      creditDelta:re.reduce((s,[r,b])=>s+r.spent-b.spent,0),
      meanLossDelta:re.reduce((s,[r,b])=>s+r.loss-b.loss,0)/tasks
    }];
  }));
}

export function runUncertaintyStudy({seed='public-sentinel-uncertainty-v1',tasks=192,budget=4,condition='nominal'}={}){
  if(typeof seed!=='string'||!/^[A-Za-z0-9._-]{1,80}$/.test(seed)||!Number.isInteger(tasks)||tasks<4||tasks>240||
    tasks%4||!Number.isInteger(budget)||budget<1||budget>6||!CONDITIONS.includes(condition))
    throw new Error('Invalid uncertainty study options');
  const caches=new Map(ROBUST_POLICIES.map(p=>[p,createContinuationCache()]));
  const rows=[],diagnostic=calibrationAccumulator();
  for(let i=0;i<tasks;i++){
    const pair=uncertaintyPair(seed,i,condition),selectionSeed=randomSeed(seed,i);
    diagnostic.observe(pair.natural);
    for(const [variant,s] of Object.entries(pair))for(const policy of POLICIES){
      const {events,decisions,uncertainty,...r}=runUncertaintyCase(s,{policy,budget,seed:selectionSeed,cache:caches.get(policy)});
      rows.push({variant,...r,selected:events.filter(e=>e.mode).map(e=>[e.id,e.mode]),
        finalBelief:uncertainty?.belief.weights??null});
    }
  }
  const summary=Object.fromEntries(POLICIES.map(p=>{
    const rs=rows.filter(r=>r.policy===p);
    return [p,{...byVariant(rs),byFamily:Object.fromEntries(FAMILIES.map(f=>[f,byVariant(rs.filter(r=>r.family===f))]))}];
  }));
  return {version:'sentinel-uncertainty-dev/1',status:'public-development-only',seed,tasks,budget,condition,
    policyRuns:rows.length,summary,calibration:diagnostic.report(),
    pairedVsReserve:paired(rows,'reserve-impact',tasks),pairedVsRisk:paired(rows,'risk-early',tasks),
    cacheEntries:Object.fromEntries([...caches].map(([p,c])=>[p,c.size()])),rows};
}

export function runUncertaintyGrid({tasks=192,seed='public-sentinel-uncertainty-v1'}={}){
  const conditions=[];
  for(const condition of CONDITIONS)for(const budget of [2,4,6]){
    const {rows,...r}=runUncertaintyStudy({condition,budget,tasks,seed});conditions.push(r);
  }
  // Descriptive empirical regret, separate from the per-action surrogate regret.
  const aggregate=Object.fromEntries([2,4,6].map(budget=>{
    const group=conditions.filter(r=>r.budget===budget);
    const metrics=r=>r.summary;
    const scores=Object.fromEntries(POLICIES.map(p=>{
      const losses=group.map(r=>metrics(r)[p].natural.loss/tasks);
      const regrets=group.map((r,i)=>Math.max(0,losses[i]-Math.min(...POLICIES.map(q=>metrics(r)[q].natural.loss/tasks))));
      return [p,{meanLoss:losses.reduce((s,x)=>s+x,0)/group.length,worstLoss:Math.max(...losses),
        maxEmpiricalRegret:Math.max(...regrets),meanEmpiricalRegret:regrets.reduce((s,x)=>s+x,0)/group.length,
        winsVsReserve:group.filter(r=>r.summary[p].natural.loss<r.summary['reserve-impact'].natural.loss-1e-10).length,
        totalCorrect:group.reduce((s,r)=>s+r.summary[p].natural.correct,0),
        totalWrong:group.reduce((s,r)=>s+r.summary[p].natural.wrong,0),
        totalBlocked:group.reduce((s,r)=>s+r.summary[p].natural.blocked,0),
        totalCredits:group.reduce((s,r)=>s+r.summary[p].natural.credits,0)}];
    }));
    return [budget,scores];
  }));
  return {version:'sentinel-uncertainty-grid/1',status:'public-development-only',tasks,seed,
    policyRuns:conditions.reduce((s,r)=>s+r.policyRuns,0),conditions,aggregate};
}

export function traceCase({seed='public-sentinel-uncertainty-v1',index,condition='nominal',budget=4,variant,policy}){
  if(!['natural','clean'].includes(variant))throw new Error('Invalid trace variant');
  const scenario=uncertaintyPair(seed,index,condition)[variant];
  const result=runUncertaintyCase(scenario,{policy,budget,seed:randomSeed(seed,index)});
  return {status:'post-run-public-development-trace',seed,index,condition,variant,scenario,result};
}
