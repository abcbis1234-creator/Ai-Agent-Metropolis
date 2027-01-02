// Public out-of-assumption development stresses, not an independent holdout.
import {decisionPair,ENVIRONMENTS,environment,FAMILIES} from '../decision/worlds.mjs';
import {draw,validateGraph} from '../fixtures.mjs';

export const CONDITIONS=Object.freeze([...ENVIRONMENTS,'mixed','switching','correlated']);
export {FAMILIES};
export function uncertaintyPair(seed,index,condition){
  if(!CONDITIONS.includes(condition))throw new Error('Invalid uncertainty condition');
  if(ENVIRONMENTS.includes(condition))return decisionPair(seed,index,condition);
  const tag=(...labels)=>draw(seed,'uncertainty-v1',index,...labels);
  const u=(...labels)=>(tag(...labels)%10000)/10000;
  if(condition==='mixed')return decisionPair(seed,index,ENVIRONMENTS[tag('regime')%4]);
  const pair=decisionPair(seed,index,condition==='correlated'?'joint-shift':'nominal');
  const {waves}=validateGraph(pair.natural.graph);
  if(condition==='switching'){
    const shifted=decisionPair(seed,index,'joint-shift');
    const reverse=tag('direction')%2===1,midpoint=Math.ceil(waves.length/2);
    const profile={};
    const faults={};
    for(const [i,wave] of waves.entries())for(const id of wave){
      const useShift=(i>=midpoint)!==reverse;
      profile[id]=useShift?'joint-shift':'nominal';
      const source=useShift?shifted:pair;
      if(Object.hasOwn(source.natural.faults,id))faults[id]=source.natural.faults[id];
    }
    for(const s of Object.values(pair))s.nodeProfiles={...profile};
    pair.natural.faults=faults;
  } else {
    // Faults, evidence and checker availability/detection share uniforms
    // within a wave. Marginal fault rate stays .30, but siblings are correlated.
    pair.natural.faults={};
    for(const [i,wave] of waves.entries()){
      const fault=u('shock',i)<0.30;
      const magnitude=(1+tag('magnitude',i)%4)*(tag('sign',i)%2?1:-1);
      for(const id of wave){
        if(fault)pair.natural.faults[id]=magnitude;
        for(const s of Object.values(pair)){
          s.draws[id].evidence=u('shared-evidence',i);
          s.draws[id].availability=u('shared-availability',i);
          s.draws[id].detection=u('shared-detection',i);
        }
      }
    }
  }
  return pair;
}

// Evaluation-only, not passed to selectors.
export function actualFlags(s,id){
  const fault=Object.hasOwn(s.faults,id),model=environment(s.nodeProfiles?.[id]??s.env);
  return {id,evidence:s.draws[id].evidence<model.evidence[fault?'bad':'good'],
    retry:s.draws[id].retry<model.retry[fault?'bad':'good'],fault};
}
