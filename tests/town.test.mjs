import test from 'node:test';
import assert from 'node:assert/strict';
import { Town } from '../lib/town.mjs';
import { WantBoard } from '../lib/wants.mjs';

function fakeStore() {
  return { data: { wants: [], world: [], runs: {}, memories: [] }, save: async () => {} };
}

test('tick notices open wants and claims strong matches', () => {
  const s = fakeStore();
  const b = new WantBoard(s);
  const t = new Town(s);
  b.post({ text: 'build me a website' });
  const r = t.tick();
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].action, 'notice');
  assert.equal(s.data.wants[0].status, 'claimed'); // "build" -> builder
});

test('tick increments the tick counter', () => {
  const t = new Town(fakeStore());
  assert.equal(t.tick().tick, 1);
  assert.equal(t.tick().tick, 2);
});

test('stats reflect wants and events', () => {
  const s = fakeStore();
  const b = new WantBoard(s);
  const t = new Town(s);
  b.post({ text: 'find a restaurant' });
  t.tick();
  const stats = t.stats();
  assert.ok(stats.agents > 0);
  assert.equal(stats.wants.total, 1);
  assert.equal(stats.worldEvents, 1);
});

test('batch executor: one failing agent never crashes the tick', () => {
  const s = { data: { wants: [], world: [], runs: {}, memories: [] }, save: async () => {} };
  const t = new Town(s, { maxConcurrentAgents: 10, defaultActiveTickRatio: 1 });
  // "build" -> builder; the builder path does not throw, so inject a failing
  // agent by patching processWant to throw for a specific agent.
  const orig = t.processWant.bind(t);
  t.processWant = (w, agent) => {
    if (agent === 'builder') throw new Error('builder down');
    return orig(w, agent);
  };
  const b = new WantBoard(s);
  b.post({ text: 'build me a website' });
  b.post({ text: 'find a restaurant' });
  const r = t.tick();
  assert.ok(r.events.some((e) => e.action === 'error'), 'error event recorded');
  assert.ok(r.events.some((e) => e.action === 'notice'), 'notice event still recorded');
  assert.equal(s.data.wants.find((w) => w.text === 'find a restaurant').status, 'claimed');
});

test('activity scheduler: default ratio limits active agents per tick', () => {
  const s = { data: { wants: [], world: [], runs: {}, memories: [] }, save: async () => {} };
  const t = new Town(s, { maxConcurrentAgents: 10, defaultActiveTickRatio: 0.25 });
  const wants = [
    { id: 'w1', text: 'build a thing', status: 'open', tags: [], createdAt: Date.now() },
    { id: 'w2', text: 'find a place', status: 'open', tags: [], createdAt: Date.now() },
    { id: 'w3', text: 'check it out', status: 'open', tags: [], createdAt: Date.now() },
  ];
  s.data.wants.push(...wants);
  const r = t.tick();
  // default ratio 0.25 of ~10 agents => at most 3 active; each want maps to
  // one agent, so at most 3 notice events.
  assert.ok(r.events.length <= 3);
});

test('activity scheduler: pending wants bypass the gate', () => {
  const s = { data: { wants: [], world: [], runs: {}, memories: [] }, save: async () => {} };
  const t = new Town(s, { maxConcurrentAgents: 10, defaultActiveTickRatio: 0 });
  // ratio 0 means no active agents unless they have pending wants.
  const w = { id: 'w1', text: 'build a website', status: 'open', tags: [], createdAt: Date.now() };
  s.data.wants.push(w);
  const r = t.tick();
  assert.ok(r.events.some((e) => e.action === 'notice'));
});

test('activity scheduler: cooldown blocks repeat action', () => {
  const s = { data: { wants: [], world: [], runs: {}, memories: [] }, save: async () => {} };
  const t = new Town(s, { maxConcurrentAgents: 10, defaultActiveTickRatio: 1, defaultCooldownTicks: 2 });
  const b = new WantBoard(s);
  b.post({ text: 'build me a website' });
  const r1 = t.tick();
  assert.ok(r1.events.some((e) => e.action === 'notice'));
  const r2 = t.tick();
  assert.equal(r2.events.length, 0); // builder on cooldown
});