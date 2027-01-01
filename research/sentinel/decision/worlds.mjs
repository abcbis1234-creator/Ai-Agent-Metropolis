// Fixed public development model; never estimate real-agent error rates from these choices.
import { draw, validateGraph } from '../fixtures.mjs';

export const FAMILIES = Object.freeze(['braided','fork-join','cancellation','staggered']);
export const ENVIRONMENTS = Object.freeze(['nominal','validator-shift','signal-shift','joint-shift']);
export const MODES = Object.freeze(['quick','strong']);

const freeze = x => Object.freeze(Object.fromEntries(Object.entries(x).map(([k,v])=>[k,v && typeof v==='object' ? freeze(v) : v])));
export const NOMINAL = freeze({
  prior:0.18, evidence:{ bad:0.55,good:0.20 }, retry:{ bad:0.35,good:0.10 },
  quality:{ quick:{ sensitivity:0.80,falseReplacement:0.04,unavailable:0.02 },
    strong:{ sensitivity:0.96,falseReplacement:0.01,unavailable:0.01 } }
});
const SHIFT_QUALITY = freeze({
  quick:{ sensitivity:0.56,falseReplacement:0.12,unavailable:0.06 },
  strong:{ sensitivity:0.84,falseReplacement:0.035,unavailable:0.025 }
});
const SHIFT_SIGNALS = freeze({ prior:0.30,evidence:{bad:0.32,good:0.28},retry:{bad:0.20,good:0.18} });
export function environment(name) {
  if (!ENVIRONMENTS.includes(name)) throw new Error('Unknown decision environment');
  return freeze({ ...NOMINAL, ...(name.includes('signal') || name==='joint-shift' ? SHIFT_SIGNALS : {}),
    ...(name.includes('validator') || name==='joint-shift' ? {quality:SHIFT_QUALITY} : {}) });
}

// Public prices vary with checker tier and input arity, not the hidden fault.
export function modeCosts(node) {
  const surcharge = Number(node.parents.length>1);
  return Object.freeze({quick:1+surcharge,strong:2+surcharge});
}

export function decisionPair(seed,index,env) {
  if (typeof seed!=='string' || !/^[A-Za-z0-9._-]{1,80}$/.test(seed) ||
      !Number.isInteger(index) || index<0 || index>=240) throw new Error('Invalid decision seed/index');
  const actual=environment(env);
  // Same public base graph and uniforms across every environment, policy and budget.
  const d=(...labels)=>draw(seed,'decision-v1',index,...labels);
  const u=(...labels)=>(d(...labels)%10000)/10000;
  const family=FAMILIES[index%FAMILIES.length];
  const constant=id=>({id,op:'constant',parents:[],arg:d('root',id)%21-10});
  const unary=(id,op,parent,arg)=>({id,op,parents:[parent],arg});
  const addition=(id,parent)=>unary(id,'add',parent,d('add',id)%9-4);
  const scale=(id,parent)=>unary(id,'scale',parent,1+d('scale',id)%3);
  const sum=(id,...parents)=>({id,op:'sum',parents,arg:0});
  let nodes;
  if(family==='braided') {
    nodes=[constant('n0'),constant('n1'),constant('n2'),addition('n3','n0'),sum('n4','n1','n2'),
      sum('n5','n3','n4'),scale('n6','n5'),sum('n7','n6','n2')];
  } else if(family==='fork-join') {
    nodes=[constant('n0'),addition('n1','n0'),scale('n2','n0'),addition('n3','n0'),
      sum('n4','n1','n2'),sum('n5','n2','n3'),sum('n6','n4','n5'),unary('n7','cap','n6',d('cap')%31-15)];
  } else if(family==='cancellation') {
    nodes=[constant('n0'),constant('n1'),constant('n2'),unary('n3','scale','n1',-1),addition('n4','n1'),
      sum('n5','n3','n4'),sum('n6','n0','n2','n5'),addition('n7','n6')];
  } else {
    nodes=[constant('n0'),constant('n1'),unary('n2','cap','n0',d('cap')%21-10),addition('n3','n1'),
      scale('n4','n2'),sum('n5','n3','n4'),addition('n6','n5'),sum('n7','n6','n4')];
  }
  const graph={nodes,output:'n7'};
  validateGraph(graph);
  const faults={}, draws={};
  for(const n of nodes){
    if(u('fault',n.id)<actual.prior) faults[n.id]=(1+d('magnitude',n.id)%4)*(d('sign',n.id)%2?1:-1);
    draws[n.id]={evidence:u('evidence',n.id),retry:u('retry',n.id),availability:u('availability',n.id),
      detection:u('detection',n.id),falseReplacement:u('replacement',n.id),replacementSign:d('replace-sign',n.id)%2?1:-1};
  }
  const common={caseId:family+'-'+index,family,graph,draws,env};
  return {natural:{...structuredClone(common),faults},clean:{...structuredClone(common),faults:{}}};
}
