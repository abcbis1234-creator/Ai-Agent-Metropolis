// Public mechanism stress cases; deliberately constructed, not a population sample.
import { draw, validateGraph } from './fixtures.mjs';
export const STRESS_SHAPES = Object.freeze(['linear-control','cap','cancellation','zero-gate']);

export function stressPair(seed,index) {
  if (typeof seed !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(seed) ||
      !Number.isInteger(index) || index < 0 || index >= 240) throw new Error('Invalid stress seed/index');
  const d = (...labels) => draw(seed,'impact-stress-v1',index,...labels);
  const shape = STRESS_SHAPES[index % STRESS_SHAPES.length];
  const constant = (id,arg) => ({ id,op:'constant',parents:[],arg });
  const unary = (id,op,parent,arg) => ({ id,op,parents:[parent],arg });
  const sum = (id,...parents) => ({ id,op:'sum',parents,arg:0 });
  const a = d('root-a')%21-10, b = d('root-b')%21-10;
  const offset = d('offset')%9-4;
  const heads = [constant('n0',a),constant('n1',b)];
  const tail = [unary('n5','add','n4',offset),sum('n6','n0','n5')];
  let middle;
  if (shape === 'cancellation') {
    middle = [unary('n2','scale','n1',-1),unary('n3','add','n1',offset),sum('n4','n2','n3')];
  } else {
    const n2 = shape === 'cap' ? unary('n2','cap','n1',b+(d('threshold')%7-3)) :
      unary('n2','scale','n1',shape === 'zero-gate' ? 0 : 1+d('scale')%3);
    middle = [n2,unary('n3','add','n2',offset),unary('n4','scale','n3',1+d('scale4')%3)];
  }
  const graph = { nodes:[...heads,...middle,...tail],output:'n6' };
  validateGraph(graph);
  const observations = Object.fromEntries(graph.nodes.map(n => [n.id,{
    evidenceDraw:d('evidence',n.id)%100,retryDraw:d('retry',n.id)%100
  }]));
  const fault = { id:'n'+d('fault-node')%7,delta:(1+d('magnitude')%4)*(d('sign')%2 ? 1 : -1) };
  const common = { caseId:'stress-'+shape+'-'+index,shape,graph,observations,unavailable:[] };
  return { clean:{ ...structuredClone(common),fault:null },faulty:{ ...structuredClone(common),fault } };
}
