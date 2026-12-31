import test from 'node:test';
import assert from 'node:assert/strict';
import { routeModel, fallbackChain, listRouteableModels, chatStreamWithRouter, getSelectionLog, clearSelectionLog } from '../lib/model-router.mjs';
import { listProviders, defaultProvider, providerChain, chatStreamWithFallback, resetBreakers, breakerFor } from '../lib/llm.mjs';
import { operatingState, OperatingState, estimateReservation } from '../lib/routing/operating-state.mjs';
import { providerQuota } from '../lib/provider-quota.mjs';
const GROQ='openai/gpt-oss-120b', OR='vendor/model:free';
const CONFIG={ VILLAGE_OFFLINE:'', VILLAGE_PROVIDER:'', VILLAGE_FREE_MODELS:'groq/'+GROQ+',openrouter/'+OR, VILLAGE_FREE_LIMITS:'',
 GROQ_API_KEY:'fixture',GROQ_MODEL:GROQ,GROQ_BASE:'https://api.groq.com/openai/v1',
 OPENROUTER_API_KEY:'fixture',OPENROUTER_MODEL:OR,OPENROUTER_BASE:'https://openrouter.ai/api/v1',
 OPENAI_API_KEY:'fixture',ANTHROPIC_API_KEY:'fixture',DEEPSEEK_API_KEY:'fixture',GEMINI_API_KEY:'fixture',HF_API_TOKEN:'fixture',OLLAMA_BASE:'http://localhost:11434' };
function config(t, overrides={}) {
  const values={...CONFIG,...overrides}, old=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]])), fetch=globalThis.fetch;
  Object.assign(process.env,values); operatingState.reset();resetBreakers();clearSelectionLog();
  globalThis.fetch=async()=>{throw Error('unexpected network')};
  t.after(()=>{for(const [k,v] of Object.entries(old)) { if(v===undefined) delete process.env[k];else process.env[k]=v; }globalThis.fetch=fetch;operatingState.reset();resetBreakers();});
}
const options={ system:'test', messages:[{role:'user',content:'calculate 2+2'}],maxTokens:32 };
const collect=async gen=>{const chunks=[];for await(const c of gen)chunks.push(c);return chunks};
const sse=(content,terminal=true)=>new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'+(terminal?'data: [DONE]\n\n':''),{status:200});
test('only exact operator-approved canonical free hosted models qualify; key alone never authorizes', t=>{
  config(t);
  assert.equal(defaultProvider(),'groq');
  assert.deepEqual(providerChain('groq'),['groq','openrouter']);
  assert.deepEqual(fallbackChain('mock'),['mock']);
  assert.equal(routeModel('debug python').category,'coding');
  assert.equal(routeModel('debug python').provider,'groq');
  assert.equal(routeModel('debug python').cost,null);
  for(const id of ['openai','anthropic','hf','deepseek','gemini','ollama','unknown','__proto__']) assert.equal(routeModel('x',{forceProvider:id}).provider,null);
  assert.equal(routeModel('x',{forceProvider:'groq',forceModel:'some-other-model'}).provider,null);
  assert.equal(routeModel('x',{forceTier:'paid',allowPaid:true}).provider,'groq');
  process.env.VILLAGE_FREE_MODELS='';
  assert.equal(defaultProvider(),'mock'); assert.equal(routeModel('x',{forceProvider:'groq'}).provider,null);
});
test('paid OpenRouter variant, changed model and custom endpoints cannot enter the chain', t=>{
  config(t,{OPENROUTER_MODEL:'vendor/model',VILLAGE_FREE_MODELS:'groq/'+GROQ+',openrouter/vendor/model'});
  assert.equal(listProviders().openrouter.free,false);
  assert.deepEqual(providerChain('groq'),['groq']);
  process.env.GROQ_BASE='https://unreviewed.invalid/v1';
  assert.equal(defaultProvider(),'mock');
  process.env.GROQ_BASE='https://api.groq.com/openai/v1';
  process.env.GROQ_MODEL='changed';
  assert.equal(defaultProvider(),'mock');
});
test('offline explicit live request is rejected without fetch; explicit mock remains isolated', async t=>{
  config(t,{VILLAGE_OFFLINE:'1'});let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected fetch')};
  assert.equal(defaultProvider(),'mock');
  await assert.rejects(collect(chatStreamWithFallback({...options,providers:providerChain('groq')})),/all providers failed/);
  const c=await collect(chatStreamWithFallback({...options,providers:['mock','groq']}));
  assert.equal(c.at(-1).simulated,true);assert.equal(calls,0);
});
test('429 charges local reservation, releases fallback to approved free model, records actual model and zero max-price', async t=>{
  config(t); const calls=[], trace=[];
  globalThis.fetch=async(url,init)=>{calls.push(String(url));const body=JSON.parse(init.body);assert.equal(init.redirect,'error');
    if(String(url).includes('groq')) {assert.equal(body.model,GROQ);return new Response('fixture provider secret', {status:429});}
    assert.equal(body.model,OR);assert.deepEqual(body.provider,{allow_fallbacks:false,max_price:{prompt:0,completion:0}});return sse('ok')};
  const c=await collect(chatStreamWithFallback({...options,providers:['groq','openai','openrouter','mock'],onRoute:e=>trace.push(e)}));
  assert.equal(c.at(-1).provider,'openrouter');assert.equal(c.at(-1).model,OR);assert.equal(c.at(-1).simulated,false);
  assert.equal(calls.length,2);assert.equal(operatingState.inspect('groq').reason,'provider_cooldown');
  assert.equal(providerQuota.getDashboard().groq.usage.requests,1);
  assert.equal(providerQuota.getDashboard().openrouter.usage.requests,1);
  assert.equal(trace.find(e=>e.provider==='openai').stage,'skipped');
  assert.ok(!JSON.stringify(trace).includes('fixture provider secret'));
  assert.equal(routeModel('calculate 2+2').provider,'openrouter');
});
test('failed live providers cannot become mock successes or expose upstream body',async t=>{
  config(t);let calls=0;globalThis.fetch=async()=>{calls++;return new Response('private key material',{status:401})};
  await assert.rejects(collect(chatStreamWithFallback({...options,providers:['groq','openrouter','mock','openai']})), e=>e.code==='ALL_PROVIDERS_FAILED'&&!e.message.includes('private key material'));
  assert.equal(calls,2);
});
test('partial stream never gets a second provider appended; missing terminal fails',async t=>{
  config(t);let calls=0;globalThis.fetch=async()=>{calls++;return sse('partial',false)};
  await assert.rejects(collect(chatStreamWithFallback({...options,providers:['groq','openrouter']})),e=>e.code==='PARTIAL_PROVIDER_OUTPUT');
  assert.equal(calls,1);assert.equal(operatingState.evidence('groq',GROQ,'reasoning').successes,0);
});
test('empty terminal response falls back without emitting a false done event',async t=>{
  config(t);let calls=0;globalThis.fetch=async()=>++calls===1?sse(''):sse('fine');
  const chunks=await collect(chatStreamWithFallback({...options,providers:['groq','openrouter']}));
  assert.equal(chunks.filter(c=>c.done).length,1);assert.equal(chunks.at(-1).provider,'openrouter');assert.equal(calls,2);
});
test('local quota reserves before fetch, includes failed calls and cannot be raised by config',async t=>{
  config(t,{VILLAGE_FREE_LIMITS:'{"groq":{"rpm":1},"openrouter":{"rpm":0}}'});
  let calls=0;globalThis.fetch=async()=>{calls++;return sse('ok')};
  await collect(chatStreamWithFallback({...options,providers:['groq']}));
  await assert.rejects(collect(chatStreamWithFallback({...options,providers:['groq','openrouter']})),/local_quota_exceeded/);
  assert.equal(calls,1);
  process.env.VILLAGE_FREE_LIMITS='{"groq":{"rpm":999}}';
  assert.equal(operatingState.inspect('groq').reason,'no_valid_local_quota');
});
test('quota uses conservative token reservation and rolling minute across UTC midnight',()=>{
  let now=86_400_000-10;
  const state=new OperatingState({now:()=>now,env:{VILLAGE_FREE_LIMITS:'{"groq":{"rpm":1,"rpd":2,"tpm":100,"tpd":100}}'}});
  assert.equal(state.reserve('groq',101).allowed,false);assert.equal(state.reserve('groq',70).allowed,true);
  now+=20;assert.equal(state.inspect('groq',1).allowed,false); now+=60_000;assert.equal(state.reserve('groq',70).allowed,true);
  assert.ok(estimateReservation(options)>options.maxTokens);
});
test('cancelled request does not fail over or become positive competence evidence',async t=>{
  config(t);const ac=new AbortController();let calls=0;globalThis.fetch=async()=>{calls++;ac.abort();throw new DOMException('aborted','AbortError')};
  await assert.rejects(collect(chatStreamWithFallback({...options,providers:['groq','openrouter'],signal:ac.signal})),e=>e.name==='AbortError');
  assert.equal(calls,1);assert.equal(operatingState.evidence('groq',GROQ,'reasoning').samples,0);
});
test('operational evidence only reorders comparable mature samples, isolated by exact model and category', t=>{
  config(t);
  for(let i=0;i<5;i++){operatingState.observe('groq',GROQ,'coding','failure',20);operatingState.observe('openrouter',OR,'coding','success',10);}
  assert.equal(routeModel('debug python').provider,'openrouter');
  assert.equal(routeModel('write story').provider,'groq');
  const selected=routeModel('debug python');assert.equal(selected.qualityEvidence,'unverified');assert.equal(selected.operationalEvidence.correctness,null);
  process.env.OPENROUTER_MODEL='vendor/new:free';process.env.VILLAGE_FREE_MODELS+=',openrouter/vendor/new:free';assert.equal(routeModel('debug python').provider,'groq');
});
test('router stream and listing identify model actually used and avoid paid fallback',async t=>{
  config(t);globalThis.fetch=async()=>sse('ok');
  const chunks=await collect(chatStreamWithRouter({...options,category:'reasoning'}));assert.equal(chunks.at(-1).provider,'groq');
  assert.equal(getSelectionLog().at(-1).selected,'groq');
  const models=listRouteableModels();assert.equal(models.find(m=>m.id==='openai').eligible,false);assert.equal(models.find(m=>m.id==='groq').eligible,true);
});
test('exhausted approved backends do not downgrade a new live mission into mock',async t=>{
  config(t,{VILLAGE_FREE_LIMITS:'{"groq":{"rpm":0},"openrouter":{"rpm":0}}'});
  assert.equal(defaultProvider(),'groq');
  assert.equal(routeModel('x').provider,null);
  assert.equal(routeModel('x').reason,'approved_providers_temporarily_unavailable');
  await assert.rejects(collect(chatStreamWithFallback(options)),/local_quota_exceeded/);
});

test('provider catalog distinguishes configured credential from managed free admission',t=>{
  config(t,{VILLAGE_FREE_MODELS:''});
  const catalog=listProviders();
  assert.equal(catalog.groq.configured,true);assert.equal(catalog.groq.free,false);
  assert.equal(catalog.groq.admissionReason,'free_account_model_unconfirmed');
  assert.equal(catalog.ollama.free,false);assert.equal(catalog.hf.free,false);
});
test('route preview never acquires the half-open probe lease; only actual inference does',async t=>{
  config(t); const b=breakerFor('groq');
  for(let i=0;i<5;i++)b.onFailure();
  assert.equal(b.snapshot().state,'open');
  b.openedAt=Date.now()-b.cooldownMs-1;
  for(let i=0;i<5;i++)assert.equal(routeModel('x').provider,'groq');
  assert.equal(b.halfOpenInFlight,0);
  globalThis.fetch=async()=>sse('ok');
  await collect(chatStreamWithFallback({...options,providers:['groq']}));
  assert.equal(b.halfOpenInFlight,0);
  assert.equal(b.halfOpenOk,1);
});
test('configured dynamic router alias and nonexact approval cannot authorize inference',t=>{
  config(t,{OPENROUTER_MODEL:'openrouter/free',VILLAGE_FREE_MODELS:'groq/openai/gpt-oss,openrouter/openrouter/free'});
  assert.equal(routeModel('hello').provider,'mock');
  assert.equal(routeModel('hello',{forceProvider:'openrouter'}).provider,null);
});
test('malformed public routing context is not authority and cannot crash preview',t=>{
  config(t);
  assert.equal(routeModel('hello',null).provider,'groq');
  assert.equal(routeModel('hello',{forceProvider:{id:'groq'}}).provider,null);
  assert.equal(routeModel('hello',{forceModel:GROQ}).provider,null);
});
