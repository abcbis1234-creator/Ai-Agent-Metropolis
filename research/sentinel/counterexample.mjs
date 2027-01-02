// A deliberately hand-calculable AI-authored example for student review.
// n1 has large structural reach, but cap n2 absorbs small faults.
import { exactStaticPlan, runAllocation } from './allocation.mjs';

export function counterexampleWorlds() {
  const graph = { nodes: [
    { id: 'n0', op: 'constant', parents: [], arg: 4 },
    { id: 'n1', op: 'constant', parents: [], arg: 4 },
    { id: 'n2', op: 'cap', parents: ['n1'], arg: 2 },
    { id: 'n3', op: 'add', parents: ['n2'], arg: 1 },
    { id: 'n4', op: 'add', parents: ['n3'], arg: 1 },
    { id: 'n5', op: 'sum', parents: ['n0','n4'], arg: 0 }
  ], output: 'n5' };
  const observations = Object.fromEntries(graph.nodes.map(n => [n.id, { evidenceDraw: 99, retryDraw: 99 }]));
  observations.n0.evidenceDraw = 0; // n0 warning in both clean and faulty worlds
  return [
    { weight: 5, scenario: { caseId:'clean', shape:'tiny-cap', graph, observations, unavailable:[], fault:null } },
    { weight: 3, scenario: { caseId:'direct-fault', shape:'tiny-cap', graph, observations, unavailable:[], fault:{ id:'n0', delta:1 } } },
    { weight: 2, scenario: { caseId:'absorbed-fault', shape:'tiny-cap', graph, observations, unavailable:[], fault:{ id:'n1', delta:1 } } }
  ];
}

export function demonstrateCounterexample() {
  const worlds = counterexampleWorlds();
  const options = { budget:1, validator:'local-consistency', schedule:'paced' };
  const direct = worlds[1].scenario;
  return {
    options, riskOnly: runAllocation(direct, { ...options, policy:'risk-only' }),
    riskReach: runAllocation(direct, { ...options, policy:'risk-reach' }),
    exact: exactStaticPlan(worlds, options),
    globalFinal: exactStaticPlan(worlds, { ...options, validator:'global-oracle', schedule:'unrestricted' })
  };
}
