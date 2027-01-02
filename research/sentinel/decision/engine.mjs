// Isolated event-driven synthetic execution; no runtime, network or provider imports.
import { validateGraph,referenceAnswers } from '../fixtures.mjs';
import { createImpactProjection } from '../impact.mjs';
import { environment, modeCosts, MODES } from './worlds.mjs';
import { decisionPlan,POLICIES,COST_PENALTY,BLOCK_PENALTY } from './policy.mjs';

function execute(n,values,big=false){
  const read=id=>{
    const v=values.get(id);
    if(!Number.isSafeInteger(v)) throw new Error('Unreleased input');
    return big?BigInt(v):v;
  };
  const x=n.parents.map(read), a=big?BigInt(n.arg):n.arg, zero=big?0n:0;
  let v;
  switch(n.op){
    case 'constant':v=a;break;
    case 'add':v=x[0]+a;break;
    case 'scale':v=x[0]*a;break;
    case 'sum':v=x.reduce((s,z)=>s+z,zero);break;
    case 'cap':v=x[0]<a?x[0]:a;break;
    default:throw new Error('Invalid operation');
  }
  v=Number(v);
  if(!Number.isSafeInteger(v)||Math.abs(v)>1_000_000) throw new Error('Execution out of range');
  return v;
}

function checkInputs(s,byId){
  if(!s.faults||typeof s.faults!=='object'||Array.isArray(s.faults)||Object.entries(s.faults).some(([id,v])=>!byId.has(id)||!Number.isInteger(v)||!v||Math.abs(v)>4))
    throw new Error('Invalid faults');
  for(const id of byId.keys()){
    const d=s.draws?.[id];
    if(!d||!['evidence','retry','availability','detection','falseReplacement'].every(k=>
      typeof d[k]==='number'&&d[k]>=0&&d[k]<1)||![-1,1].includes(d.replacementSign)) throw new Error('Invalid draws');
  }
}

// The checker independently recomputes only the current operation on released
// inputs. Its errors are intentionally injected, and its visible verdict does not
// say whether it was right. The same uniforms are used across modes and policies.
function check(node,raw,released,draws,q){
  if(draws.availability<q.unavailable) return {verdict:'unavailable',value:null,localError:null,detected:false,falseReplacement:false};
  const correct=execute(node,released,true);
  const localError=raw!==correct;
  if(localError&&draws.detection<q.sensitivity)
    return {verdict:'replaced',value:correct,localError,detected:true,falseReplacement:false};
  if(!localError&&draws.falseReplacement<q.falseReplacement)
    return {verdict:'replaced',value:raw+draws.replacementSign,localError,detected:false,falseReplacement:true};
  return {verdict:'confirmed',value:raw,localError,detected:false,falseReplacement:false};
}

export function simulateDecision(s,{policy,budget,randomSeed='decision',selector}={}){
  if(!POLICIES.includes(policy)||!Number.isInteger(budget)||budget<1||budget>6||
      typeof randomSeed!=='string'||!/^[A-Za-z0-9._-]{1,80}$/.test(randomSeed)||
      (selector!==undefined&&typeof selector!=='function')) throw new Error('Invalid decision options');
  const defaultActual=environment(s.env), {byId,waves}=validateGraph(s.graph);
  // Optional evaluator-private per-slot regimes for the uncertainty lab.
  // Never expose labels, rates or schedule to a policy.
  const actualById=new Map([...byId.keys()].map(id=>[id,defaultActual]));
  if(s.nodeProfiles!==undefined){
    if(!s.nodeProfiles||typeof s.nodeProfiles!=='object'||Array.isArray(s.nodeProfiles)||
      Object.entries(s.nodeProfiles).some(([id])=>!byId.has(id))) throw new Error('Invalid node profiles');
    for(const [id,profile] of Object.entries(s.nodeProfiles)) actualById.set(id,environment(profile));
  }
  if(waves.some(w=>w.length>3)) throw new Error('Decision waves limited to width three');
  checkInputs(s,byId);
  const expected=referenceAnswers(s.graph), released=new Map(), events=[], history=[], decisions=[];
  const descriptors=Object.freeze(waves.map(ids=>Object.freeze(ids.map(id=>Object.freeze({id,costs:modeCosts(byId.get(id))})))));
  const work={planEvaluations:0,signalStates:0,forecastCount:0,operationEvaluations:0};
  let spent=0,blocked=false,attempts=0,strong=0,falseReplacements=0,detected=0,unavailable=0,checkedLocalErrors=0;
  for(const [wave,ids] of waves.entries()){
    const candidates=Object.freeze(ids.map(id=>{
      const n=byId.get(id), d=s.draws[id], injected=Object.hasOwn(s.faults,id);
      const raw=execute(n,released)+(injected?s.faults[id]:0);
      if(!Number.isSafeInteger(raw)||Math.abs(raw)>1_000_000) throw new Error('Faulted value out of range');
      const actual=actualById.get(id);
      const evidence=d.evidence<actual.evidence[injected?'bad':'good'];
      const retry=d.retry<actual.retry[injected?'bad':'good'];
      return Object.freeze({id,value:raw,evidence,retry,costs:modeCosts(n)});
    }));
    // Freeze a snapshot of safe public data; actual rates, private fault labels,
    // gold answers, and future random draws are not part of the view.
    const frontier = new Map(released);
    let forecast;
    const projectImpact=()=>{
      if(!forecast){
        forecast=createImpactProjection({graph:s.graph,wave,released:frontier,candidates})();
        work.forecastCount+=forecast.forecastCount;
        work.operationEvaluations+=forecast.operationEvaluations;
      }
      return forecast;
    };
    const view=Object.freeze({wave,waveCount:waves.length,budget,remaining:budget-spent,randomSeed,candidates,
      future:Object.freeze(descriptors.slice(wave+1)),history:Object.freeze([...history]),projectImpact});
    const plan=spent<budget?(selector?selector(view):decisionPlan(view,policy,work)):[];
    if(!Array.isArray(plan)||new Set(plan.map(p=>p?.id)).size!==plan.length||
      plan.some(p=>!p||!ids.includes(p.id)||!MODES.includes(p.mode))) throw new Error('Invalid decision plan');
    const chosen=new Map(plan.map(p=>[p.id,p.mode]));
    const cost=plan.reduce((sum,p)=>sum+modeCosts(byId.get(p.id))[p.mode],0);
    if(spent+cost>budget) throw new Error('Decision budget exceeded');
    decisions.push({wave,remainingBefore:budget-spent,candidates,plan:plan.map(p=>({id:p.id,mode:p.mode})),
      credits:cost,deferred:plan.length===0&&spent<budget,work:{...work}});
    spent+=cost;
    const batch=[];
    for(const c of candidates){
      const mode=chosen.get(c.id)??null;
      let status={verdict:'unchecked',value:c.value,localError:null,detected:false,falseReplacement:false};
      if(mode){
        attempts++; strong+=Number(mode==='strong');
        status=check(byId.get(c.id),c.value,released,s.draws[c.id],actualById.get(c.id).quality[mode]);
        falseReplacements+=Number(status.falseReplacement);
        detected+=Number(status.detected);
        unavailable+=Number(status.verdict==='unavailable');
        checkedLocalErrors+=Number(status.localError===true);
      }
      if(status.value!==null&&(!Number.isSafeInteger(status.value)||Math.abs(status.value)>1_000_000))
        throw new Error('Checked value out of range');
      batch.push({id:c.id,wave,raw:c.value,expected:expected.get(c.id),mode,cost:mode?c.costs[mode]:0,
        verdict:status.verdict,output:status.value,evidence:c.evidence,retry:c.retry,
        localError:status.localError,detected:status.detected,falseReplacement:status.falseReplacement,released:false});
    }
    events.push(...batch);
    // Every selected check is attempted and charged, but release is atomic.
    if(batch.some(e=>e.verdict==='unavailable')){blocked=true;break;}
    for(const e of batch){
      e.released=true;released.set(e.id,e.output);
      history.push(Object.freeze({id:e.id,mode:e.mode,verdict:e.verdict,value:e.output}));
    }
  }
  const output=blocked?null:released.get(s.graph.output), correct=!blocked&&output===expected.get(s.graph.output);
  const wrongRelease=!blocked&&!correct;
  return {policy,caseId:s.caseId,family:s.family,faultCount:Object.keys(s.faults).length,budget,spent,attempts,strong,
    blocked,correct,wrongRelease,output,expected:expected.get(s.graph.output),falseReplacements,detected,
    unavailable,checkedLocalErrors,releasedWrong:events.filter(e=>e.released&&e.output!==e.expected).length,
    loss:Number(wrongRelease)+BLOCK_PENALTY*Number(blocked)+COST_PENALTY*spent,...work,events,decisions};
}
