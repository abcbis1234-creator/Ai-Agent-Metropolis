// An approximate stochastic knapsack: exact DP only under the additive surrogate.
// No claimed global optimum for interacting errors, imperfect outcomes or blocking.
import { NOMINAL, MODES } from './worlds.mjs';
import { draw } from '../fixtures.mjs';

export const COST_PENALTY=0.015;
export const BLOCK_PENALTY=0.65;
export const POLICIES=Object.freeze(['none','fixed-early','fixed-late','random-early','risk-early',
  'risk-strong','paced-risk','greedy-utility','reserve-risk','reserve-impact']);
const EPS=1e-12;
const order=(a,b)=>a<b?-1:a>b?1:0;

// Explicit Bayes formula under the declared independent synthetic warning model.
export function signalDistribution(model=NOMINAL) {
  const result=[];
  for(const evidence of [false,true]) for(const retry of [false,true]){
    const likelihood=kind=>(evidence?model.evidence[kind]:1-model.evidence[kind])*
      (retry?model.retry[kind]:1-model.retry[kind]);
    const bad=model.prior*likelihood('bad'), good=(1-model.prior)*likelihood('good');
    result.push({evidence,retry,probability:bad+good,risk:bad+good===0?0:bad/(bad+good)});
  }
  return result;
}
const SIGNALS=signalDistribution();
export function posterior(evidence,retry){
  return SIGNALS.find(s=>s.evidence===evidence && s.retry===retry).risk;
}
// Additive local expected utility: not a calibrated probability of correct final release.
export function utility(risk,influence,mode,cost,model=NOMINAL){
  const q=model.quality[mode];
  return (1-q.unavailable)*influence*(risk*q.sensitivity-(1-risk)*q.falseReplacement)-
    BLOCK_PENALTY*q.unavailable-COST_PENALTY*cost;
}

// Enumerate feasible mode choices (including skip) for an already observed wave.
function waveMenus(wave,budget,score,work,visit){
  function walk(i,cost,value,plan){
    if(i===wave.length){
      work.planEvaluations++; visit(cost,value,plan); return;
    }
    const node=wave[i];
    walk(i+1,cost,value,plan);
    for(const mode of MODES){
      const price=node.costs[mode];
      if(cost+price<=budget) walk(i+1,cost+price,value+score(node,mode),[...plan,{id:node.id,mode}]);
    }
  }
  walk(0,0,0,[]);
}

function bestWave(wave,budget,score,continuation,work){
  let best={value:-Infinity,cost:0,plan:[]};
  waveMenus(wave,budget,score,work,(cost,immediate,plan)=>{
    const value=immediate+continuation[budget-cost];
    // In a tie spend less now; then prefer canonical IDs/modes.
    if(value>best.value+EPS || (Math.abs(value-best.value)<=EPS && (cost<best.cost ||
        (cost===best.cost && order(JSON.stringify(plan),JSON.stringify(best.plan))<0)))){
      best={value,cost,plan};
    }
  });
  return best;
}

// Exact expectation across joint warning states within each future wave, with
// a remaining-budget state. Future signals are integrated, not observed.
// Consequence model is approximate: additive benefits and independent hazards.
export function futureValues(waves,budget,influence=1,work={planEvaluations:0,signalStates:0},model=NOMINAL){
  if(!Number.isInteger(budget)||budget<0||budget>6||!Number.isFinite(influence)||influence<0||influence>1 ||
    !Array.isArray(waves)||waves.length>8||waves.some(w=>!Array.isArray(w)||w.length>3||w.some(n=>
      !n||typeof n.id!=='string'||!n.costs||MODES.some(m=>!Number.isInteger(n.costs[m])||n.costs[m]<1||n.costs[m]>3)))) throw new Error('Invalid reservation problem');
  const ids=waves.flat().map(n=>n.id);
  if(new Set(ids).size!==ids.length)throw new Error('Duplicate reservation slot');
  const signals=model===NOMINAL?SIGNALS:signalDistribution(model);
  let next=Array(budget+1).fill(0);
  for(const wave of [...waves].reverse()){
    const current=Array(budget+1).fill(0);
    function states(i,probability,risks){
      if(i<wave.length){
        for(const signal of signals) states(i+1,probability*signal.probability,[...risks,signal.risk]);
        return;
      }
      work.signalStates++;
      const riskById=new Map(wave.map((n,j)=>[n.id,risks[j]]));
      const score=(n,m)=>utility(riskById.get(n.id),influence,m,n.costs[m],model);
      // Enumerate once up to max budget, then reuse the best immediate value
      // at each exact cost for all remaining-budget states.
      const immediate=Array(budget+1).fill(-Infinity);
      waveMenus(wave,budget,score,work,(cost,value)=>{immediate[cost]=Math.max(immediate[cost],value);});
      for(let b=0;b<=budget;b++){
        let best=0;
        for(let c=0;c<=b;c++) best=Math.max(best,immediate[c]+next[b-c]);
        current[b]+=probability*best;
      }
    }
    states(0,1,[]);
    next=current;
  }
  return next;
}

export function decisionPlan(view,policy,work){
  if(!POLICIES.includes(policy)) throw new Error('Unknown decision policy');
  if(policy==='none'||view.remaining===0) return [];
  let budget=view.remaining;
  let candidates=[...view.candidates];
  if(policy==='fixed-late'){
    // Same public costs/slots, no observations. Reserve for the most recent
    // affordable static quick-check slots, starting at output.
    const all=[...view.future].reverse().flatMap(w=>[...w].sort((a,b)=>order(a.id,b.id)))
      .concat(candidates);
    const chosen=new Set();
    let remaining=budget;
    for(const n of all) if(n.costs.quick<=remaining){chosen.add(n.id);remaining-=n.costs.quick;}
    candidates=candidates.filter(n=>chosen.has(n.id));
  }
  if(policy==='paced-risk') budget=Math.min(budget,Math.max(0,
    Math.ceil((view.wave+1)*view.budget/view.waveCount)-(view.budget-view.remaining)));
  if(['greedy-utility','reserve-risk','reserve-impact'].includes(policy)){
    const withImpact=policy==='reserve-impact';
    const influence=withImpact?new Map(view.projectImpact().impacts.map(n=>[n.id,n.changedHypotheses/n.hypotheses])):null;
    const score=(n,m)=>utility(posterior(n.evidence,n.retry),influence?.get(n.id)??1,m,n.costs[m]);
    // Future influence defaults to 1 in both reservation policies: an optimistic
    // assumption, not calibrated; only the current-wave impact component differs.
    const continuation=policy==='greedy-utility'?Array(budget+1).fill(0):
      futureValues(view.future,budget,1,work);
    return bestWave(candidates,budget,score,continuation,work).plan;
  }
  if(policy==='random-early'){
    candidates.sort((a,b)=>draw(view.randomSeed,'rank',view.wave,a.id)-draw(view.randomSeed,'rank',view.wave,b.id)||order(a.id,b.id));
  } else if(['risk-early','risk-strong','paced-risk'].includes(policy)){
    candidates.sort((a,b)=>posterior(b.evidence,b.retry)-posterior(a.evidence,a.retry)||order(a.id,b.id));
  } else candidates.sort((a,b)=>order(a.id,b.id));
  const mode=policy==='risk-strong'?'strong':'quick',result=[];
  for(const n of candidates) if(n.costs[mode]<=budget){result.push({id:n.id,mode});budget-=n.costs[mode];}
  return result;
}
