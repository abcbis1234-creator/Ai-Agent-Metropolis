// AI-assisted development fixtures: synthetic arithmetic only; no held-out claim.
import { createHash } from 'node:crypto';

export const VERSION = 'sentinel-dev/1';
export const SHAPES = Object.freeze(['chain', 'fan-out', 'converging']);
const OPS = new Set(['constant', 'add', 'scale', 'sum', 'cap']);
const ID = /^n[0-7]$/;
const LIMIT = 1_000_000;
const bounded = (value, limit = LIMIT) => Number.isSafeInteger(value) && Math.abs(value) <= limit;

// Domain-separated deterministic draws; use only for artificial development cases.
export function draw(seed, ...labels) {
  return createHash('sha256').update(JSON.stringify([seed, ...labels])).digest().readUInt32BE(0);
}

export function validateGraph(graph) {
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length < 2 || graph.nodes.length > 8 ||
      !ID.test(graph.output ?? '')) throw new Error('Invalid bounded graph');
  const byId = new Map();
  for (const n of graph.nodes) {
    if (!n || !ID.test(n.id ?? '') || byId.has(n.id) || !OPS.has(n.op) ||
        !Array.isArray(n.parents) || n.parents.length > 3 || new Set(n.parents).size !== n.parents.length ||
        n.parents.some(p => typeof p !== 'string' || !ID.test(p)) || !bounded(n.arg, 32)) {
      throw new Error('Invalid node');
    }
    const arity = n.parents.length;
    if ((n.op === 'constant' && arity !== 0) || (['add', 'scale', 'cap'].includes(n.op) && arity !== 1) ||
        (n.op === 'sum' && (arity < 2 || n.arg !== 0))) throw new Error('Invalid operation arity');
    byId.set(n.id, n);
  }
  if (!byId.has(graph.output)) throw new Error('Missing output');
  for (const n of byId.values()) {
    if (n.parents.some(p => !byId.has(p))) throw new Error('Missing parent');
  }
  const waves = [];
  const done = new Set();
  while (done.size < byId.size) {
    const ready = [...byId.values()].filter(n => !done.has(n.id) && n.parents.every(p => done.has(p)))
      .map(n => n.id).sort();
    if (!ready.length) throw new Error('Cyclic graph');
    waves.push(ready);
    ready.forEach(id => done.add(id));
  }
  // Reject disconnected work: every node must contribute structurally to output.
  const ancestors = new Set();
  function visit(id) {
    if (ancestors.has(id)) return;
    ancestors.add(id);
    byId.get(id).parents.forEach(visit);
  }
  visit(graph.output);
  if (ancestors.size !== byId.size) throw new Error('Disconnected graph');
  const descendants = new Map([...byId.keys()].map(id => [id, new Set()]));
  for (const n of byId.values()) {
    const seen = new Set();
    function parents(id) {
      for (const p of byId.get(id).parents) {
        if (seen.has(p)) continue;
        seen.add(p);
        descendants.get(p).add(n.id);
        parents(p);
      }
    }
    parents(n.id);
  }
  return { byId, waves, descendants };
}

// Independent reference: recursive BigInt evaluator, not the execution engine.
// Its answers are private to the simulated evaluator, never placed in a check view.
export function referenceAnswers(graph) {
  const { byId } = validateGraph(graph);
  const memo = new Map();
  function evaluate(id) {
    if (memo.has(id)) return memo.get(id);
    const n = byId.get(id);
    const a = BigInt(n.arg);
    const args = n.parents.map(evaluate);
    let result;
    switch (n.op) {
      case 'constant': result = a; break;
      case 'add': result = args[0] + a; break;
      case 'scale': result = args[0] * a; break;
      case 'sum': result = args.reduce((x, z) => x + z, 0n); break;
      case 'cap': result = args[0] < a ? args[0] : a; break;
      default: throw new Error('Unknown reference operation');
    }
    if (result > BigInt(LIMIT) || result < -BigInt(LIMIT)) throw new Error('Reference out of range');
    memo.set(id, result);
    return result;
  }
  for (const id of byId.keys()) evaluate(id);
  return new Map([...memo.entries()].map(([id, value]) => [id, Number(value)]));
}

function makeGraph(seed, index, shape) {
  const num = (id, tag, modulus) => draw(seed, 'graph', index, id, tag) % modulus;
  const constant = id => ({ id, op: 'constant', parents: [], arg: num(id, 'constant', 21) - 10 });
  const unary = (id, parent) => {
    const op = ['add', 'scale', 'cap'][num(id, 'op', 3)];
    const arg = op === 'scale' ? num(id, 'scale', 3) + 1 :
      op === 'cap' ? num(id, 'cap', 25) - 6 : num(id, 'offset', 13) - 6;
    return { id, op, parents: [parent], arg };
  };
  const sum = (id, ...parents) => ({ id, op: 'sum', parents, arg: 0 });
  let nodes;
  if (shape === 'chain') {
    nodes = [constant('n0'), ...Array.from({ length: 6 }, (_, i) => unary('n' + (i + 1), 'n' + i))];
  } else if (shape === 'fan-out') {
    nodes = [constant('n0'), unary('n1', 'n0'), unary('n2', 'n0'), unary('n3', 'n0'),
      sum('n4', 'n1', 'n2'), sum('n5', 'n1', 'n3'), sum('n6', 'n4', 'n5')];
  } else {
    nodes = [constant('n0'), constant('n1'), unary('n2', 'n0'), unary('n3', 'n0'),
      sum('n4', 'n2', 'n1'), sum('n5', 'n3', 'n4'), sum('n6', 'n5', 'n4')];
  }
  return { nodes, output: 'n6' };
}

// The two matched variants share every graph value and random draw. Evidence
// is a noisy artificial observation, not a direct exposed fault flag.
export function developmentPair(seed, index) {
  if (typeof seed !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(seed) ||
      !Number.isInteger(index) || index < 0 || index >= 240) throw new Error('Invalid development seed/index');
  const shape = SHAPES[index % SHAPES.length];
  const graph = makeGraph(seed, index, shape);
  const id = 'n' + draw(seed, 'fault-node', index) % graph.nodes.length;
  const magnitude = 1 + draw(seed, 'fault-magnitude', index) % 4;
  const delta = draw(seed, 'fault-sign', index) % 2 ? magnitude : -magnitude;
  const observations = {};
  for (const n of graph.nodes) {
    observations[n.id] = {
      evidenceDraw: draw(seed, 'evidence', index, n.id) % 100,
      retryDraw: draw(seed, 'retry', index, n.id) % 100
    };
  }
  const common = { caseId: shape + '-' + index, shape, graph, observations, unavailable: [] };
  return {
    clean: { ...structuredClone(common), fault: null },
    faulty: { ...structuredClone(common), fault: { id, delta } }
  };
}
