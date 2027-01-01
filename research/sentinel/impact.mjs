// Conditional arithmetic forecasts, not independent validation or ground truth.
import { validateGraph } from './fixtures.mjs';

export const HYPOTHESES = Object.freeze([-4,-3,-2,-1,1,2,3,4]);
const order = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const validValue = v => Number.isSafeInteger(v) && Math.abs(v) <= 1_000_000;

function evaluate(node, values) {
  const a = BigInt(node.arg);
  const x = node.parents.map(p => values.get(p));
  if (x.some(v => typeof v !== 'bigint')) throw new Error('Missing forecast input');
  switch (node.op) {
    case 'add': return x[0] + a;
    case 'scale': return x[0] * a;
    case 'sum': return x.reduce((s,v) => s+v,0n);
    case 'cap': return x[0] < a ? x[0] : a;
    default: throw new Error('Unexpected downstream operation');
  }
}

// Freeze a frontier snapshot. This function sees neither fault labels nor reference
// values. Earlier nodes (including constant inputs) are never re-executed.
export function createImpactProjection({ graph, wave, released, candidates }) {
  const { waves, byId } = validateGraph(graph);
  if (!Number.isInteger(wave) || wave < 0 || wave >= waves.length ||
      !(released instanceof Map) || !Array.isArray(candidates)) throw new Error('Invalid forecast frontier');
  const past = waves.slice(0,wave).flat();
  const current = waves[wave];
  if (released.size !== past.length || past.some(id => !validValue(released.get(id))) ||
      candidates.length !== current.length || new Set(candidates.map(c => c.id)).size !== current.length ||
      candidates.some(c => !current.includes(c.id) || !validValue(c.value))) throw new Error('Incomplete forecast frontier');
  const inputs = new Map([...released, ...candidates.map(c => [c.id,c.value])].map(([id,v]) => [id,BigInt(v)]));
  const later = waves.slice(wave+1).flat().map(id => structuredClone(byId.get(id)));
  const output = graph.output;
  let cached;
  return () => {
    if (cached) return cached;
    let forecastCount = 0, operationEvaluations = 0;
    function forecast(id, delta = 0) {
      forecastCount++;
      const values = new Map(inputs);
      if (id !== undefined) values.set(id, values.get(id) + BigInt(delta));
      for (const node of later) {
        values.set(node.id,evaluate(node,values));
        operationEvaluations++;
      }
      return values.get(output);
    }
    const baseline = forecast();
    const impacts = Object.freeze(current.map(id => Object.freeze({
      id, changedHypotheses: HYPOTHESES.filter(delta => forecast(id,delta) !== baseline).length,
      hypotheses: HYPOTHESES.length
    })));
    cached = Object.freeze({ impacts, forecastCount, operationEvaluations });
    return cached;
  };
}

export function impactSelection(view, useRisk) {
  const { impacts } = view.projectImpact();
  const changes = new Map(impacts.map(i => [i.id,i.changedHypotheses]));
  const score = c => changes.get(c.id) * (useRisk ? 1+c.warningScore : 1);
  return [...view.candidates].sort((a,b) => score(b)-score(a) || order(a.id,b.id))
    .slice(0,view.quota).map(c => c.id);
}
