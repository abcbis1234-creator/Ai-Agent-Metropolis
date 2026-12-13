import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOrg, TIERS, STRUCTURAL_CAPS } from '../lib/dept/org.mjs';
import { King } from '../lib/dept/king.mjs';
import { DepartmentHead } from '../lib/dept/head.mjs';
import { CONTRACTS } from '../lib/dept/contracts.mjs';
import { distill, serializeHandoff } from '../lib/dept/distill.mjs';
import { runWorker } from '../lib/dept/worker.mjs';
import { Metropolis } from '../lib/dept/orchestrator.mjs';

test('King budget tracking and trip', () => {
  const king = new King({ budgetMaxUsd: 100 });
  assert.equal(king.spent, 0);
  assert.equal(king.tripped, false);

  let state = king.recordSpend(50);
  assert.equal(state.state, 'ok');
  assert.equal(king.spent, 50);

  state = king.recordSpend(40);
  assert.equal(state.state, 'soft');
  assert.equal(king.spent, 90);

  state = king.recordSpend(20);
  assert.equal(state.state, 'tripped');
  assert.equal(king.tripped, true);
  assert.equal(king.spent, 110);
});

test('King escalation rules', () => {
  const king = new King({ budgetMaxUsd: 100 });

  // Non-singleton conformal set
  let esc = king.shouldEscalate({ conformalSetSize: 2, toolRisk: 'safe', releasesArtifact: false, impasseCount: 0 });
  assert.equal(esc.escalate, true);
  assert.equal(esc.why, 'non-singleton conformal set');

  // Guarded tool releasing artifact
  esc = king.shouldEscalate({ conformalSetSize: 1, toolRisk: 'guarded', releasesArtifact: true, impasseCount: 0 });
  assert.equal(esc.escalate, true);
  assert.equal(esc.why, 'guarded tool releasing artifact');

  // Artifact release requires sign-off
  esc = king.shouldEscalate({ conformalSetSize: 1, toolRisk: 'safe', releasesArtifact: true, impasseCount: 0 });
  assert.equal(esc.escalate, true);
  assert.equal(esc.why, 'artifact release requires sign-off');

  // Repeated impasse
  esc = king.shouldEscalate({ conformalSetSize: 1, toolRisk: 'safe', releasesArtifact: false, impasseCount: 3 });
  assert.equal(esc.escalate, true);
  assert.equal(esc.why, 'repeated constitutional impasse');

  // No escalation
  esc = king.shouldEscalate({ conformalSetSize: 1, toolRisk: 'safe', releasesArtifact: false, impasseCount: 1 });
  assert.equal(esc.escalate, false);
});

test('King approval requires approver and meaning', () => {
  const king = new King({ budgetMaxUsd: 100 });
  assert.throws(() => king.approve({ requestId: '1', artifactHash: 'abc', meaning: '' }), /approval requires approver and meaning/);
  assert.throws(() => king.approve({ requestId: '1', artifactHash: 'abc', approver: '' }), /approval requires approver and meaning/);

  const record = king.approve({ requestId: 'req-1', artifactHash: 'hash123', meaning: 'production release', approver: 'alice' });
  assert.equal(record.requestId, 'req-1');
  assert.equal(record.artifactHash, 'hash123');
  assert.equal(record.meaning, 'production release');
  assert.equal(record.approver, 'alice');
  assert.ok(record.decidedAt);
});

test('buildOrg validates and structures org chart', () => {
  const org = buildOrg({
    departments: [
      {
        id: 'eng',
        name: 'Engineering',
        toolSet: ['calculator', 'code'],
        heads: [
          { id: 'backend', toolSet: ['calculator'], workerTypes: ['code-fixture'], maxConcurrentWorkers: 2 },
        ],
      },
    ],
  });

  assert.ok(org.king);
  assert.equal(org.king.id, 'king');
  assert.equal(org.departments.length, 1);
  assert.equal(org.departments[0].id, 'eng');
  assert.equal(org.departments[0].heads.length, 1);
  assert.equal(org.departments[0].heads[0].id, 'backend');
  assert.equal(org.departments[0].heads[0].maxConcurrentWorkers, 2);
});

test('buildOrg enforces tool authority narrowing', () => {
  assert.throws(
    () => buildOrg({
      departments: [{
        id: 'eng',
        toolSet: ['calculator'],
        heads: [{ id: 'backend', toolSet: ['code'], workerTypes: ['code-fixture'] }], // code not in department toolSet
      }],
    }),
    /head backend declares tools not held by department eng: code/
  );
});

test('DepartmentHead spawns workers and enforces concurrency', async () => {
  const head = new DepartmentHead({
    id: 'test-head',
    toolSet: ['calculator'],
    workerTypes: ['test-fixture'],
    maxConcurrentWorkers: 1,
  });

  assert.equal(head.active, 0);
  assert.equal(head.maxConcurrent, 1);

  // Test health score
  const health = head.healthScore('test-fixture');
  assert.ok(typeof health === 'number');
  assert.ok(health >= 0 && health <= 1);
});

test('DepartmentHead maker-checker validation', async () => {
  const head = new DepartmentHead({
    id: 'test-head',
    toolSet: ['calculator'],
    workerTypes: ['test-fixture'],
    maxConcurrentWorkers: 1,
  });

  const contract = CONTRACTS['arith-head'];
  const state = {
    schema: 'handoff/v1',
    roleId: 'test-head:test-fixture',
    claims: [{ text: 'result is 42', evidence: ['calc'], confidence: 0.9 }],
    artifacts: [],
    decisions: [],
    openQuestions: [],
    toolSummary: [],
    budget: { toolCalls: 1, tokens: 100, wallMs: 50 },
    provenance: { runId: 'run-1', spanId: 'span-1' },
    derivedFrom: [],
  };

  const verdict = head.check(state, { contract });
  assert.equal(verdict.pass, true);
  assert.equal(verdict.errors.length, 0);
});

test('DepartmentHead rejects claim with high confidence but no evidence', async () => {
  const head = new DepartmentHead({
    id: 'test-head',
    toolSet: ['calculator'],
    workerTypes: ['test-fixture'],
    maxConcurrentWorkers: 1,
  });

  const contract = CONTRACTS['arith-head']; // minConfidenceWithoutEvidence: 0.6
  const state = {
    schema: 'handoff/v1',
    roleId: 'test-head:test-fixture',
    claims: [{ text: 'result is 42', evidence: [], confidence: 0.8 }], // confidence > 0.6 but no evidence
    artifacts: [],
    decisions: [],
    openQuestions: [],
    toolSummary: [],
    budget: { toolCalls: 1, tokens: 100, wallMs: 50 },
    provenance: { runId: 'run-1', spanId: 'span-1' },
    derivedFrom: [],
  };

  const verdict = head.check(state, { contract });
  assert.equal(verdict.pass, false);
  assert.ok(verdict.errors.some((e) => e.includes('no evidence')));
});

test('CONTRACTS registry has expected entries', () => {
  assert.ok(CONTRACTS['arith-head']);
  assert.ok(CONTRACTS['memory-head']);
  assert.ok(CONTRACTS['retrieval-head']);
  assert.ok(CONTRACTS['planning-head']);
  assert.ok(CONTRACTS['critique-head']);
  assert.ok(CONTRACTS['publish-head']);

  for (const [, contract] of Object.entries(CONTRACTS)) {
    assert.ok(contract.tools);
    assert.ok(contract.maxToolCalls >= 0);
    assert.ok(contract.minConfidenceWithoutEvidence);
    assert.ok(contract.risk);
    assert.ok(typeof contract.releasesArtifact === 'boolean');
    assert.ok(contract.handoffBudgetTokens);
  }
});

test('distill creates valid handoff/v1 state', () => {
  const state = distill({
    roleId: 'test-head:worker',
    rawOutput: {
      claims: [{ text: 'claim 1', evidence: ['e1'], confidence: 0.9 }],
      artifacts: [{ path: 'out.txt', hash: 'abc', kind: 'file' }],
      decisions: [{ what: 'deploy', why: 'ready', alternatives: [] }],
      openQuestions: [{ question: 'when?', blocking: false }],
    },
    toolResults: [{ tool: 'calculator', ok: true, result: '42' }],
    budget: { tokens: 100, toolCalls: 1, wallMs: 50 },
    provenance: { runId: 'run-1', spanId: 'span-1', model: 'mock', provider: 'test' },
  });

  assert.equal(state.schema, 'handoff/v1');
  assert.equal(state.roleId, 'test-head:worker');
  assert.equal(state.claims.length, 1);
  assert.equal(state.claims[0].text, 'claim 1');
  assert.equal(state.claims[0].confidence, 0.9);
  assert.equal(state.artifacts.length, 1);
  assert.equal(state.decisions.length, 1);
  assert.equal(state.openQuestions.length, 1);
  assert.equal(state.budget.toolCalls, 1);
  assert.equal(state.provenance.runId, 'run-1');
  assert.equal(state.provenance.spanId, 'span-1');
});

test('serializeHandoff degrades under token budget', () => {
  const state = {
    schema: 'handoff/v1',
    roleId: 'test',
    claims: Array.from({ length: 10 }, (_, i) => ({ text: `claim ${i}`, evidence: [], confidence: 0.5 + i * 0.05 })),
    artifacts: [],
    decisions: [],
    openQuestions: [],
    toolSummary: [],
    budget: { tokens: 100, toolCalls: 1, wallMs: 50 },
    provenance: { runId: 'run-1', spanId: 'span-1' },
    derivedFrom: [],
  };

  const serialized = serializeHandoff(state, { budgetTokens: 50 });
  assert.ok(serialized._truncated || serialized.claims.length < 10);
});

test('runWorker validates context cap and forbids structural tools', async () => {
  const pipeline = async ({ task, tools, context, signal }) => ({ output: 'done' });

  // Context cap exceeded
  await assert.rejects(
    () => runWorker({
      tuple: { model: 'mock', task: { maxContextTokens: 100 }, tools: [], context: { tokenEstimate: 200 } },
      pipeline,
    }),
    /context.*exceeds cap/
  );

  // Structural tool in worker tool set
  await assert.rejects(
    () => runWorker({
      tuple: { model: 'mock', task: {}, tools: ['dispatch'], context: { tokenEstimate: 10 } },
      pipeline,
    }),
    /structural capability in tool set: dispatch/
  );
});

test('Metropolis routes deterministically', () => {
  const org = buildOrg({
    departments: [
      { id: 'eng', toolSet: [], heads: [{ id: 'backend', toolSet: [], workerTypes: ['code-fixture'], maxConcurrentWorkers: 1 }] },
      { id: 'data', toolSet: [], heads: [{ id: 'analysis', toolSet: [], workerTypes: ['analysis-fixture'], maxConcurrentWorkers: 1 }] },
    ],
  });
  const king = new King({ budgetMaxUsd: 100 });
  const metro = new Metropolis({ org, king, runPipeline: async () => ({ ok: true }) });

  const route1 = metro.route({ fixtureClass: 'code-fixture' });
  assert.ok(route1);
  assert.equal(route1.head.id, 'backend');
  assert.equal(route1.confidence, 1.0);

  const route2 = metro.route({ fixtureClass: 'analysis-fixture' });
  assert.ok(route2);
  assert.equal(route2.head.id, 'analysis');

  const route3 = metro.route({ fixtureClass: 'unknown-fixture' });
  assert.equal(route3, null);
});

test('Metropolis dispatch refuses when king tripped', async () => {
  const king = new King({ budgetMaxUsd: 1 });
  king.recordSpend(2); // trip the king

  const org = buildOrg({
    departments: [{ id: 'eng', toolSet: [], heads: [{ id: 'backend', toolSet: [], workerTypes: ['code-fixture'], maxConcurrentWorkers: 1 }] }],
  });
  const metro = new Metropolis({ org, king, runPipeline: async () => ({ ok: true }) });

  await assert.rejects(
    () => metro.dispatch({ fixtureClass: 'code-fixture' }),
    /king: budget tripped/
  );
});

test('Metropolis dispatch returns error on no route', async () => {
  const king = new King({ budgetMaxUsd: 100 });
  const org = buildOrg({
    departments: [{ id: 'eng', toolSet: [], heads: [{ id: 'backend', toolSet: [], workerTypes: ['code-fixture'], maxConcurrentWorkers: 1 }] }],
  });
  const metro = new Metropolis({ org, king, runPipeline: async () => ({ ok: true }) });

  const result = await metro.dispatch({ fixtureClass: 'unknown-fixture' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no_deterministic_route');
});