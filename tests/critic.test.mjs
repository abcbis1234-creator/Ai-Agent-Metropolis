import test from 'node:test';
import assert from 'node:assert/strict';
import { Critic } from '../lib/critic.mjs';

test('prefers another real provider, but never substitutes mock for live review', () => {
  const c = new Critic({independentProviders:['groq','openrouter','mock']});
  assert.equal(c.pickProvider('groq'), 'openrouter');
  assert.equal(new Critic({}).pickProvider('groq'), 'groq');
  assert.equal(c.pickProvider('mock'), 'mock');
});
test('rejects when any lens fails', async () => {
  const c = new Critic({});
  const v = await c.review({ artifact: '2+2=5', request: 'what is 2+2?', builderProvider: 'openai' });
  assert.equal(v.overall, 'reject');
  assert.ok(Array.isArray(v.findings));
});

test('propagates AbortError instead of treating lenses as low confidence', async () => {
  const c = new Critic({ independentProviders: ['mock'] });
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => c.review({ artifact: 'x', request: 'y', builderProvider: 'mock', signal: ac.signal }),
    (err) => err.name === 'AbortError',
  );
});

test('incomplete critique cannot claim acceptance or high confidence',()=>{
  const verdict=new Critic({})._synthesize([{lens:'steelman',confidence:0.99,actualProvider:'groq',counterSucceeds:false},{lens:'falsification',error:'failure'}],'groq');
  assert.equal(verdict.overall,'reject');
  assert.equal(verdict.confidence,0);
  assert.match(verdict.summary,/incomplete/);
});
