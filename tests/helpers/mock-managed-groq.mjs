import assert from 'node:assert/strict';
import { resetBreakers } from '../../lib/llm.mjs';
import { operatingState } from '../../lib/routing/operating-state.mjs';
export const MODEL = 'openai/gpt-oss-120b';
export function mockManagedGroq(t, respond) {
  const values = { VILLAGE_OFFLINE: '', VILLAGE_FREE_MODELS: 'groq/'+MODEL, VILLAGE_FREE_LIMITS: '', GROQ_API_KEY: 'test-fixture', GROQ_MODEL: MODEL, GROQ_BASE: 'https://api.groq.com/openai/v1', GROQ_BASE_URL: '' };
  const saved = new Map(Object.keys(values).map(k=>[k,process.env[k]])), old = globalThis.fetch;
  Object.assign(process.env,values); resetBreakers(); operatingState.reset();
  t.after(()=>{for(const [k,v] of saved) { if(v===undefined) delete process.env[k]; else process.env[k]=v; } globalThis.fetch=old; resetBreakers();operatingState.reset();});
  globalThis.fetch=async (url,init)=>{
    assert.equal(String(url),'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(init.redirect,'error'); assert.equal(JSON.parse(init.body).model,MODEL);
    return respond(url,init);
  };
}
