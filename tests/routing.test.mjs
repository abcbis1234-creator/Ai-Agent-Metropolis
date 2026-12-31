import test from 'node:test';
import assert from 'node:assert/strict';
import { route, TIERS, estimateCost, listAvailableModels } from '../lib/routing/free-first.mjs';
import { classifyRoutingTask } from '../lib/routing/admission.mjs';
test('legacy route entry delegates to governed runtime and cannot invent paid or local models',()=>{
  const saved=process.env.VILLAGE_OFFLINE;process.env.VILLAGE_OFFLINE='1';
  try {
    assert.equal(route({message:'hello',context:{forceTier:'paid'}}).provider,'mock');
    assert.equal(route({message:'complex architecture',context:{forceProvider:'openai',allowPaid:true}}).provider,null);
    assert.ok(listAvailableModels().some(m=>m.id==='mock'&&m.eligible));
  } finally {if(saved===undefined) delete process.env.VILLAGE_OFFLINE;else process.env.VILLAGE_OFFLINE=saved;}
});
test('classification separates tasks without affecting permission policy',()=>{
  for(const [text,category] of [['debug Python','coding'],['research citations','research'],['aggregate CSV','data'],['schedule tasks','planning'],['calculate 2+2','reasoning'],['write a story','writing'],['hello','generalist']]) assert.equal(classifyRoutingTask(text),category);
});
test('compatibility pricing does not pretend unknown rates are zero',()=>{
  assert.equal(estimateCost('local'),0);assert.equal(estimateCost('paid'),null);assert.equal(estimateCost('free-api'),null);assert.equal(TIERS[0].name,'local');
});
