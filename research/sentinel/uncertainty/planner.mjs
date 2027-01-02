// Model-conditional approximate action values and regret. This is NOT a
// globally optimal robust POMDP or a proof of real-system performance.
import {futureValues,utility} from '../decision/policy.mjs';
import {MODES} from '../decision/worlds.mjs';
import {HYPOTHESES,validateHypotheses,evidenceState,createBeliefTracker,mixedRisk} from './models.mjs';

export const ROBUST_POLICIES=Object.freeze(['ensemble-static','ensemble-bayes','minimax-regret','adaptive-regret']);
const EPS=1e-12;
export const workCounters=()=>({currentPlans:0,modelScores:0,dpHits:0,dpMisses:0,dpPlans:0,dpStates:0});

export function enumeratePlans(candidates,budget){
  if(!Array.isArray(candidates)||candidates.length>3||!Number.isInteger(budget)||budget<0||budget>6||
    new Set(candidates.map(c=>c?.id)).size!==candidates.length||candidates.some(c=>
      typeof c?.id!=='string'||MODES.some(m=>!Number.isInteger(c.costs?.[m])||c.costs[m]<1||c.costs[m]>3)))
    throw new Error('Invalid current action menu');
  const plans=[];
  function walk(i,cost,plan){
    if(i===candidates.length){plans.push({cost,plan});return;}
    const c=candidates[i];walk(i+1,cost,plan);
    for(const mode of MODES)if(cost+c.costs[mode]<=budget)
      walk(i+1,cost+c.costs[mode],[...plan,{id:c.id,mode}]);
  }
  walk(0,0,[]);return plans;
}

// Per-study, per-policy bounded cache. Only model assumptions and public
// future slot prices are keys. No scenario, observations or labels stored.
export function createContinuationCache(hypotheses=HYPOTHESES){
  validateHypotheses(hypotheses);
  const tables=new Map(),signature=JSON.stringify(hypotheses);
  return {
    get(index,future,budget,work){
      if(!Number.isInteger(index)||index<0||index>=hypotheses.length)throw new Error('Unknown cache hypothesis');
      // Exact IDs included for validation; same IDs/prices allow safe reuse.
      const key=JSON.stringify([index,budget,future]);
      if(tables.has(key)){work.dpHits++;return tables.get(key);}
      const w={planEvaluations:0,signalStates:0};
      const table=Object.freeze(futureValues(future,budget,1,w,hypotheses[index].model));
      work.dpMisses++;work.dpPlans+=w.planEvaluations;work.dpStates+=w.signalStates;
      if(tables.size<1024)tables.set(key,table);
      return table;
    },
    size(){return tables.size;},
    compatible(hs){return JSON.stringify(hs)===signature;}
  };
}

// A reusable exact selector over an explicit matrix (rows feasible actions,
// columns hypotheses), not an exact solution of the actual causal system.
export function chooseAction(rows,weights,policy){
  if(!ROBUST_POLICIES.includes(policy)||!Array.isArray(rows)||!rows.length||
    !Array.isArray(weights)||!weights.length||weights.some(w=>!Number.isFinite(w)||w<0)||
    Math.abs(weights.reduce((a,b)=>a+b,0)-1)>1e-9||
    rows.some(r=>!Array.isArray(r.values)||r.values.length!==weights.length||r.values.some(v=>!Number.isFinite(v))||
      !Number.isInteger(r.cost)||r.cost<0||!Array.isArray(r.plan)))throw new Error('Invalid action matrix');
  const ideals=weights.map((_,i)=>Math.max(...rows.map(r=>r.values[i])));
  const evaluated=rows.map(r=>{
    const regrets=r.values.map((v,i)=>Math.max(0,ideals[i]-v));
    const expectedRegret=regrets.reduce((sum,v,i)=>sum+v*weights[i],0),worstRegret=Math.max(...regrets);
    const objective=policy==='minimax-regret'?worstRegret:policy==='adaptive-regret'?
      (worstRegret+expectedRegret)/2:expectedRegret;
    return {...r,regrets,worstRegret,expectedRegret,objective};
  });
  const rank=(a,b)=>Math.abs(a.objective-b.objective)>EPS?a.objective-b.objective:
    a.cost-b.cost||(JSON.stringify(a.plan)<JSON.stringify(b.plan)?-1:JSON.stringify(a.plan)>JSON.stringify(b.plan)?1:0);
  return {...evaluated.sort(rank)[0],ideals};
}

export function createUncertaintySelector(policy,{hypotheses=HYPOTHESES,cache=createContinuationCache(hypotheses)}={}){
  if(!ROBUST_POLICIES.includes(policy))throw new Error('Invalid uncertainty policy');
  validateHypotheses(hypotheses);
  if(!cache.compatible(hypotheses))throw new Error('Hypothesis cache mismatch');
  const tracker=createBeliefTracker(hypotheses),uniform=Array(hypotheses.length).fill(1/hypotheses.length);
  const work=workCounters(),trace=[];
  return {
    select(view){
      const inferred=tracker.observe(view);
      // Fixed-weight ablation and pure minimax ignore posterior weighting.
      const weights=['ensemble-bayes','adaptive-regret'].includes(policy)?inferred:uniform;
      const impact=new Map(view.projectImpact().impacts.map(n=>[n.id,n.changedHypotheses/n.hypotheses]));
      const plans=enumeratePlans(view.candidates,view.remaining);
      const tables=hypotheses.map((_,i)=>cache.get(i,view.future,view.remaining,work));
      const candidates=new Map(view.candidates.map(c=>[c.id,c]));
      const matrix=plans.map(p=>({...p,values:hypotheses.map((h,i)=>{
        work.modelScores++;
        return p.plan.reduce((sum,action)=>{
          const c=candidates.get(action.id);
          const risk=evidenceState(h.model,c.evidence,c.retry).risk;
          return sum+utility(risk,impact.get(c.id),action.mode,c.costs[action.mode],h.model);
        },tables[i][view.remaining-p.cost]);
      })}));
      work.currentPlans+=plans.length;
      const selected=chooseAction(matrix,weights,policy);
      trace.push({wave:view.wave,remaining:view.remaining,weights:[...weights],inferred:[...inferred],
        predictions:view.candidates.map(c=>({id:c.id,risk:mixedRisk(hypotheses,weights,c)})),
        plan:selected.plan,cost:selected.cost,values:selected.values,regrets:selected.regrets,
        worstRegret:selected.worstRegret,expectedRegret:selected.expectedRegret,objective:selected.objective,
        feasiblePlans:plans.length});
      return selected.plan;
    },
    summarize(){return {work:{...work},belief:tracker.snapshot(),trace:structuredClone(trace)};}
  };
}
