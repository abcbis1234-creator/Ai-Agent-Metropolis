// Exact finite-world online decision-tree reference for at most four nodes.
// Knows a supplied weighted distribution, never which world is realized.
// The reference is not a deployable policy or an unseen-data score.
import {validateGraph} from '../fixtures.mjs';
import {simulateDecision} from './engine.mjs';
import {MODES} from './worlds.mjs';

const STOP=Symbol('pause at next observable decision');
const empty=()=>({loss:0,spent:0,correct:0,wrong:0,blocked:0,choices:[]});
function aggregate(a,b){
  for(const key of ['loss','spent','correct','wrong','blocked'])a[key]+=b[key];
}
function terminal(r,weight){
  return {loss:r.loss*weight,spent:r.spent*weight,correct:Number(r.correct)*weight,
    wrong:Number(r.wrongRelease)*weight,blocked:Number(r.blocked)*weight};
}
function plans(view){
  const out=[];
  function walk(i,left,plan){
    if(i===view.candidates.length){out.push(plan);return;}
    const c=view.candidates[i];
    walk(i+1,left,plan);
    for(const mode of MODES)if(c.costs[mode]<=left)
      walk(i+1,left-c.costs[mode],[...plan,{id:c.id,mode}]);
  }
  walk(0,view.remaining,[]);return out;
}

export function exactOnlinePlan(worlds,{budget=2}={}){
  if(!Array.isArray(worlds)||!worlds.length||worlds.length>16||
    !Number.isInteger(budget)||budget<1||budget>3)throw new Error('Invalid exact online options');
  const graph=worlds[0]?.scenario?.graph;
  const {byId,waves}=validateGraph(graph);
  if(byId.size>4||waves.some(w=>w.length>3))throw new Error('Exact online reference limited to four nodes');
  const signature=JSON.stringify(graph);
  if(worlds.some(w=>!w||!Number.isInteger(w.weight)||w.weight<1||w.weight>1000||
    JSON.stringify(w.scenario?.graph)!==signature))throw new Error('Invalid weighted worlds or differing graphs');
  const counters={replays:0,informationSets:0,plansEvaluated:0};
  function replay(s,prefix){
    if(++counters.replays>20_000)throw new Error('Exact online replay limit exceeded');
    let index=0,observed;
    try{
      const result=simulateDecision(s,{policy:'none',budget,selector:view=>{
        if(index<prefix.length)return prefix[index++];
        // With a common fixed graph the forecast is determined by these
        // observations, so including it cannot further partition worlds.
        const {projectImpact,...visible}=view;
        observed=visible;throw STOP;
      }});
      if(index!==prefix.length)throw new Error('Impossible decision prefix');
      return {result};
    }catch(error){if(error!==STOP)throw error;return {observed};}
  }
  function solve(group,prefix){
    const total=empty(),partitions=new Map();
    for(const world of group){
      const r=replay(world.scenario,prefix);
      if(r.result){aggregate(total,terminal(r.result,world.weight));continue;}
      const key=JSON.stringify(r.observed);
      if(!partitions.has(key))partitions.set(key,{view:r.observed,worlds:[]});
      partitions.get(key).worlds.push(world);
    }
    for(const {view,worlds:observedWorlds} of partitions.values()){
      counters.informationSets++;
      let best=null,chosen=null,chosenKey='';
      const legal=plans(view);
      for(const plan of legal){
        counters.plansEvaluated++;
        const result=solve(observedWorlds,[...prefix,plan]);
        const key=JSON.stringify(plan);
        if(!best||result.loss<best.loss-1e-10||
          (Math.abs(result.loss-best.loss)<=1e-10&&(result.spent<best.spent||
          (result.spent===best.spent&&key<chosenKey)))){
          best=result;chosen=plan;chosenKey=key;
        }
      }
      aggregate(total,best);
      total.choices.push({observation:view,worldWeight:observedWorlds.reduce((sum,w)=>sum+w.weight,0),
        legalPlans:legal.length,plan:chosen,next:best.choices});
    }
    return total;
  }
  const totalWeight=worlds.reduce((sum,w)=>sum+w.weight,0);
  const optimum=solve(worlds,[]);
  return {kind:'exact-observable-finite-world-reference',budget,totalWeight,...optimum,...counters,
    meanLoss:optimum.loss/totalWeight};
}

export function exactExample(){
  const graph={nodes:[{id:'n0',op:'constant',parents:[],arg:4},{id:'n1',op:'add',parents:['n0'],arg:2}],output:'n1'};
  const draws=Object.fromEntries(graph.nodes.map(n=>[n.id,{evidence:0.99,retry:0.99,
    availability:0.99,detection:0,falseReplacement:0.99,replacementSign:1}]));
  // Equal warning flags: clean and late-fault worlds are indistinguishable
  // at the first decision. The known toy distribution includes root errors.
  const worlds=[{weight:4,scenario:{caseId:'clean',family:'tiny',env:'nominal',graph,draws,faults:{}}},
    {weight:3,scenario:{caseId:'root',family:'tiny',env:'nominal',graph,draws,faults:{n0:1}}},
    {weight:3,scenario:{caseId:'late',family:'tiny',env:'nominal',graph,draws,faults:{n1:1}}}];
  const budget=1;
  const policies=['none','risk-early','fixed-late','greedy-utility','reserve-risk','reserve-impact'];
  const comparisons=Object.fromEntries(policies.map(policy=>{
    const total=empty();
    for(const w of worlds)aggregate(total,terminal(simulateDecision(w.scenario,{policy,budget}),w.weight));
    const {choices,...metrics}=total;return [policy,{...metrics,meanLoss:total.loss/10}];
  }));
  return {exact:exactOnlinePlan(worlds,{budget}),comparisons};
}
