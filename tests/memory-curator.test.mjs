import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryCurator, CURATION_TYPES } from '../lib/memory-curator.mjs';

function fakeStore(memories = []) {
  return {
    listMemories: (user, opts = {}) => memories.filter((m) => !opts.validateIntegrity || !m.supersededBy),
    save: async () => {},
  };
}

test('detects contradiction between pending and complete', async () => {
  const m1 = {
    id: '1', text: 'vendor migration pending', vec: new Float32Array([1, 0]),
    createdAt: Date.now() - 86400000, lastAccessedAt: Date.now(), accessCount: 1, supersededBy: null,
  };
  const m2 = {
    id: '2', text: 'vendor migration complete', vec: new Float32Array([0.99, 0.01]),
    createdAt: Date.now(), lastAccessedAt: Date.now(), accessCount: 1, supersededBy: null,
  };
  const store = fakeStore([m1, m2]);
  const curator = new MemoryCurator(store, { contradictionThreshold: 0.8 });
  const { findings } = await curator.curate({ user: 'test' });
  const contradictions = findings.filter((f) => f.type === CURATION_TYPES.CONTRADICTION);
  assert.ok(contradictions.length >= 1);
  assert.equal(contradictions[0].severity, 'high');
});

test('detects staleness', async () => {
  const m1 = {
    id: '1', text: 'old fact', vec: new Float32Array([1, 0]),
    createdAt: Date.now() - 60 * 86400000, lastAccessedAt: Date.now() - 60 * 86400000, accessCount: 0, supersededBy: null,
  };
  const store = fakeStore([m1]);
  const curator = new MemoryCurator(store, { stalenessThresholdDays: 30 });
  const { findings } = await curator.curate({ user: 'test' });
  const staleness = findings.filter((f) => f.type === CURATION_TYPES.STALENESS);
  assert.ok(staleness.length >= 1);
  assert.equal(staleness[0].severity, 'low');
});

test('detects near-duplication', async () => {
  const m1 = { id: '1', text: 'the sky is blue on a clear day', vec: new Float32Array([1, 0, 0]), supersededBy: null, createdAt: Date.now(), lastAccessedAt: Date.now(), accessCount: 1 };
  const m2 = { id: '2', text: 'the sky is blue when it is clear', vec: new Float32Array([0.98, 0.01, 0.01]), supersededBy: null, createdAt: Date.now(), lastAccessedAt: Date.now(), accessCount: 1 };
  const store = fakeStore([m1, m2]);
  const curator = new MemoryCurator(store, { similarityThreshold: 0.9 });
  const { findings } = await curator.curate({ user: 'test' });
  const dups = findings.filter((f) => f.type === CURATION_TYPES.DUPLICATION);
  assert.ok(dups.length >= 1);
  assert.equal(dups[0].severity, 'medium');
});

test('detects orphaned provenance', async () => {
  const m1 = { id: '1', text: 'derived from superseded', provenance: ['superseded-id'], vec: new Float32Array([1, 0]), supersededBy: null, createdAt: Date.now(), lastAccessedAt: Date.now(), accessCount: 1 };
  const m2 = { id: 'superseded-id', text: 'old', supersededBy: 'corrected', vec: new Float32Array([0, 1]), createdAt: Date.now(), lastAccessedAt: Date.now(), accessCount: 1 };
  const store = fakeStore([m1, m2]);
  const curator = new MemoryCurator(store);
  const { findings } = await curator.curate({ user: 'test' });
  const orphans = findings.filter((f) => f.type === CURATION_TYPES.ORPHANED);
  assert.ok(orphans.length >= 1);
  assert.equal(orphans[0].severity, 'medium');
});

test('dryRun returns findings without applying', async () => {
  const m1 = { id: '1', text: 'vendor migration pending', vec: new Float32Array([1, 0]), supersededBy: null, createdAt: Date.now() - 86400000, lastAccessedAt: Date.now(), accessCount: 1 };
  const m2 = { id: '2', text: 'vendor migration complete', vec: new Float32Array([0.99, 0.01]), supersededBy: null, createdAt: Date.now(), lastAccessedAt: Date.now(), accessCount: 1 };
  const store = fakeStore([m1, m2]);
  const curator = new MemoryCurator(store, { contradictionThreshold: 0.8 });
  const { findings, synthesized } = await curator.curate({ user: 'test', dryRun: true });
  assert.ok(findings.length >= 1);
  assert.equal(synthesized, null);
});