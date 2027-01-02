import {createHash} from 'node:crypto';
import {decisionPair,FAMILIES,ENVIRONMENTS} from './worlds.mjs';
import {simulateDecision} from './engine.mjs';
import {POLICIES} from './policy.mjs';

const sum=(rs,key)=>rs.reduce((s,r)=>s+r[key],0);
const measures=rs=>({
  runs:rs.length,correct:rs.filter(r=>r.correct).length,wrong:rs.filter(r=>r.wrongRelease).length,
  blocked:rs.filter(r=>r.blocked).length,spent:sum(rs,'spent'),checks:sum(rs,'attempts'),strong:sum(rs,'strong'),
  falseReplacements:sum(rs,'falseReplacements'),detected:sum(rs,'detected'),
  checkedLocalErrors:sum(rs,'checkedLocalErrors'),unavailable:sum(rs,'unavailable'),
  releasedWrong:sum(rs,'releasedWrong'),loss:sum(rs,'loss'),planEvaluations:sum(rs,'planEvaluations'),
  signalStates:sum(rs,'signalStates'),forecastCount:sum(rs,'forecastCount'),operationEvaluations:sum(rs,'operationEvaluations')
});
function subsets(rs){
  return {
    natural:measures(rs.filter(r=>r.variant==='natural')),
    injected:measures(rs.filter(r=>r.variant==='natural'&&r.faultCount>0)),
    noFault:measures(rs.filter(r=>r.variant==='natural'&&!r.faultCount)),
    clean:measures(rs.filter(r=>r.variant==='clean'))
  };
}
export function runDecisionStudy({seed='public-sentinel-decision-v1',tasks=192,budget=4,env='nominal'}={}){
  if(typeof seed!=='string'||!/^[A-Za-z0-9._-]{1,80}$/.test(seed)||!Number.isInteger(tasks)||tasks<4||tasks>240||
      tasks%4||!Number.isInteger(budget)||budget<1||budget>6||!ENVIRONMENTS.includes(env)) throw new Error('Invalid decision study options');
  const rows=[];
  for(let i=0;i<tasks;i++){
    const pair=decisionPair(seed,i,env);
    const randomSeed=createHash('sha256').update(JSON.stringify(['decision-policy-only',seed,i])).digest('hex');
    for(const [variant,s] of Object.entries(pair)) for(const policy of POLICIES){
      const {events,decisions,...r}=simulateDecision(s,{policy,budget,randomSeed});
      rows.push({variant,...r,selected:events.filter(e=>e.mode).map(e=>[e.id,e.mode])});
    }
  }
  const summary=Object.fromEntries(POLICIES.map(p=>{
    const rs=rows.filter(r=>r.policy===p);
    return [p,{...subsets(rs),byFamily:Object.fromEntries(FAMILIES.map(f=>[f,subsets(rs.filter(r=>r.family===f))]))}];
  }));
  function pairedAgainst(comparator){
    const baseline=new Map(rows.filter(r=>r.variant==='natural'&&r.policy===comparator).map(r=>[r.caseId,r]));
    const pairs={};
    for(const policy of POLICIES){
      const re=rows.filter(r=>r.variant==='natural'&&r.policy===policy).map(r=>[r,baseline.get(r.caseId)]);
      const delta=re.map(([r,b])=>r.loss-b.loss);
      const mean=delta.reduce((a,b)=>a+b,0)/tasks;
      pairs[policy]={wrongAvoided:re.filter(([r,b])=>!r.wrongRelease&&b.wrongRelease).length,
        wrongIntroduced:re.filter(([r,b])=>r.wrongRelease&&!b.wrongRelease).length,
        correctGained:re.filter(([r,b])=>r.correct&&!b.correct).length,
        correctLost:re.filter(([r,b])=>!r.correct&&b.correct).length,
        meanLossDelta:mean,
        // Descriptive paired sample SD, not a population confidence interval.
        pairedLossSD:Math.sqrt(delta.map(v=>(v-mean)**2).reduce((a,b)=>a+b,0)/(tasks-1)),
        spentDelta:re.reduce((s,[r,b])=>s+r.spent-b.spent,0)};
    }
    return pairs;
  }
  return {version:'sentinel-decision-dev/1',status:'public-development-only',seed,tasks,budget,env,policyRuns:rows.length,
    summary,pairedVsGreedy:pairedAgainst('greedy-utility'),pairedVsRiskReserve:pairedAgainst('reserve-risk'),
    pairedVsRiskEarly:pairedAgainst('risk-early'),rows};
}
