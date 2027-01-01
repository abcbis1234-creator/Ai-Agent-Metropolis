import test from 'node:test';
import assert from 'node:assert/strict';
import { developmentPair, referenceAnswers, validateGraph } from '../research/sentinel/fixtures.mjs';
import { simulate, pairedLead } from '../research/sentinel/simulator.mjs';
import { selectChecks, POLICIES, budgeted } from '../research/sentinel/policies.mjs';
import { runDevelopment } from '../research/sentinel/development.mjs';

const graph = { nodes: [
  { id: 'n0', op: 'constant', parents: [], arg: 4 },
  { id: 'n1', op: 'add', parents: ['n0'], arg: 2 },
  { id: 'n2', op: 'scale', parents: ['n1'], arg: 3 },
  { id: 'n3', op: 'sum', parents: ['n1', 'n2'], arg: 0 }
], output: 'n3' };
const scenario = (fault = null, unavailable = []) => ({
  caseId: 'manual', shape: 'manual', graph: structuredClone(graph),
  fault, unavailable, observations: Object.fromEntries(graph.nodes.map(n => [n.id, { evidenceDraw: 99, retryDraw: 99 }]))
});

test('manual answer keys are independently calculable', () => {
  assert.deepEqual([...referenceAnswers(graph)], [['n0', 4], ['n1', 6], ['n2', 18], ['n3', 24]]);
  for (const policy of POLICIES) assert.equal(simulate(scenario(), { policy }).output, 24);
});

test('an unchecked fault actually propagates, a corrected handoff changes downstream execution', () => {
  const bad = scenario({ id: 'n0', delta: 1 });
  const control = simulate(bad, { policy: 'none' });
  assert.equal(control.output, 28);
  assert.equal(control.semanticBlastRadius, 3);
  assert.equal(control.firstBadConsumptionWave, 1);
  const fixed = simulate(bad, { policy: 'fixed', budget: 1 });
  assert.equal(fixed.output, 24);
  assert.equal(fixed.checks, 1);
  assert.equal(fixed.semanticBlastRadius, 0);
  assert.equal(fixed.events[1].raw, 6);
  assert.deepEqual(pairedLead(control, fixed), { status: 'observed', waves: 1 });
  assert.deepEqual(pairedLead(control, control), { status: 'missed', waves: null });
});

test('a later check cannot erase earlier wrong semantic outputs or harm already consumed', () => {
  const run = simulate(scenario({ id: 'n0', delta: 1 }), {
    policy: 'fixed', budget: 2, selector: v => v.wave === 0 ? [] : v.candidates.slice(0, 1).map(n => n.id)
  });
  assert.equal(run.firstBadConsumptionWave, 1);
  assert.equal(run.alarmWave, 1);
  assert.equal(run.correct, true);
  assert.equal(run.rawBlastRadius, 1);
  assert.equal(run.semanticBlastRadius, 0);
  assert.deepEqual(pairedLead(simulate(scenario({ id: 'n0', delta: 1 }), { policy: 'none' }), run),
    { status: 'observed', waves: 0 });
});

test('a wrong final result can have no downstream consumption', () => {
  const s = scenario({ id: 'n3', delta: 1 });
  const u = simulate(s, { policy: 'none' });
  assert.equal(u.wrongRelease, true);
  assert.equal(u.semanticBlastRadius, 0);
  assert.deepEqual(pairedLead(u, simulate(s, { policy: 'all' })), { status: 'no-untreated-consumption', waves: null });
});

test('unavailable check is counted and blocks release, never scores as success', () => {
  const s = scenario(null, ['n0']);
  const run = simulate(s, { policy: 'fixed', budget: 1 });
  assert.equal(run.checks, 1);
  assert.equal(run.blocked, true);
  assert.equal(run.correct, false);
  assert.equal(run.wrongRelease, false);
  assert.equal(run.output, null);
  assert.equal(run.events.length, 1);
  assert.equal(run.events[0].released, false);
});

test('one unavailable check blocks entire concurrent wave and counts all selected attempts', () => {
  const s = developmentPair('unit', 2).clean; // converging: two constant sources
  s.unavailable = ['n1'];
  const run = simulate(s, { policy: 'all' });
  assert.equal(run.blocked, true);
  assert.equal(run.checks, 2);
  assert.equal(run.correct, false);
  assert.ok(run.events.every(e => !e.released));
});

test('selectors only receive frozen current candidates and computed public reach', () => {
  const s = scenario({ id: 'n1', delta: -2 });
  let calls = 0;
  simulate(s, { policy: 'fixed', budget: 2, selector: view => {
    calls++;
    assert.deepEqual(Object.keys(view).sort(), ['candidates', 'policy', 'quota', 'randomSeed', 'wave']);
    assert.ok(Object.isFrozen(view) && Object.isFrozen(view.candidates));
    for (const candidate of view.candidates) {
      assert.deepEqual(Object.keys(candidate).sort(), ['id','missingEvidence','remainingDescendants','retried','value','warningScore']);
      assert.ok(Object.isFrozen(candidate));
    }
    if (view.wave === 0) {
      assert.equal(view.candidates[0].id, 'n0');
      assert.equal(view.candidates[0].remainingDescendants, 3);
    }
    return selectChecks(view);
  } });
  assert.ok(calls > 0);
});

test('duplicate, unknown and excess selections fail closed', () => {
  for (const selection of [['n0','n0'], ['n1'], ['n0','n1'], null]) {
    assert.throws(() => simulate(scenario(), { policy: 'fixed', budget: 1, selector: () => selection }), /Invalid check selection/);
  }
});

test('risk and reach rank different visible evidence and ties are stable', () => {
  const candidates = [
    { id: 'n1', warningScore: 2, remainingDescendants: 1 },
    { id: 'n0', warningScore: 0, remainingDescendants: 3 }
  ];
  const view = { candidates, quota: 1, wave: 0, randomSeed: 'seed' };
  assert.deepEqual(selectChecks({ ...view, policy: 'risk-only' }), ['n1']);
  assert.deepEqual(selectChecks({ ...view, policy: 'reach-only' }), ['n0']);
  assert.deepEqual(selectChecks({ ...view, policy: 'fixed' }), ['n0']);
  assert.deepEqual(selectChecks({ ...view, policy: 'random' }),
    selectChecks({ ...view, candidates: candidates.toReversed(), policy: 'random' }));
});

test('graph validation rejects cycles, unknown parents, duplicates, malformed ops and disconnected nodes', () => {
  const mutations = [
    g => { g.nodes[0] = { id:'n0', op:'add', parents:['n3'], arg:1 }; },
    g => { g.nodes[2].parents = ['n7']; },
    g => { g.nodes.push(g.nodes[0]); },
    g => { g.nodes[2].op = 'execute'; },
    g => { g.nodes.push({ id:'n4', op:'constant', parents:[], arg:1 }); },
    g => { g.nodes[2].arg = Infinity; }
  ];
  for (const mutate of mutations) {
    const g = structuredClone(graph); mutate(g);
    assert.throws(() => validateGraph(g));
  }
});

test('generated graphs contain distinct descendants, stable waves and no duplicates', () => {
  const s = developmentPair('unit', 1).clean;
  const { waves, descendants } = validateGraph(s.graph);
  assert.deepEqual(waves, [['n0'], ['n1','n2','n3'], ['n4','n5'], ['n6']]);
  assert.equal(descendants.get('n0').size, 6);
  assert.equal(descendants.get('n1').size, 3);
  assert.equal(descendants.get('n2').size, 2);
  assert.equal(descendants.get('n6').size, 0);
  assert.deepEqual(validateGraph({ ...s.graph, nodes: s.graph.nodes.toReversed() }).waves, waves);
});

test('paired cases share graph and noisy observations, not the injected label', () => {
  const pair = developmentPair('unit', 1);
  assert.deepEqual(pair.clean.graph, pair.faulty.graph);
  assert.deepEqual(pair.clean.observations, pair.faulty.observations);
  assert.equal(pair.clean.fault, null);
  assert.ok(pair.faulty.fault.delta);
  assert.deepEqual(developmentPair('unit', 1), pair);
});

test('all generated matched tasks respect equal budgets and independent answers', () => {
  for (const budget of [1,2,3]) {
    const benchmark = runDevelopment({ seed: 'test-fixtures-v1', tasks: 60, budget });
    for (const row of benchmark.rows) {
      if (budgeted(row.policy)) assert.equal(row.checks, budget);
      if (row.policy === 'all') assert.ok(row.correct && row.checks === 7);
      if (row.variant === 'clean') assert.equal(row.correct, true);
      assert.equal(Number(row.correct) + Number(row.wrongRelease) + Number(row.blocked), 1);
    }
    assert.equal(benchmark.policyRuns, 720);
    assert.ok(benchmark.summary.none.overall.faultyWrongRelease > 0);
    assert.equal(benchmark.summary.all.overall.faultyWrongRelease, 0);
    assert.equal(benchmark.summary['risk-only'].overall.maxChecks, budget);
  }
});

test('blocked/failed inputs and options are rejected, rather than silently coerced', () => {
  assert.throws(() => simulate(scenario({ id:'n7', delta:1 }), { policy:'none' }), /Invalid synthetic fault/);
  assert.throws(() => simulate(scenario({ id:'n0', delta:0 }), { policy:'none' }), /Invalid synthetic fault/);
  assert.throws(() => simulate(scenario(), { policy:'fixed', budget:0 }), /Invalid simulation options/);
  assert.throws(() => runDevelopment({ tasks:4 }), /divisible by 3/);
  assert.throws(() => runDevelopment({ tasks:243 }));
  assert.throws(() => developmentPair('wrong seed!', 0));
});

test('development output and traces are deterministic and explicitly non-held-out', () => {
  const run = runDevelopment({ tasks: 6, budget: 2, traces: true });
  assert.deepEqual(run, runDevelopment({ tasks: 6, budget: 2, traces: true }));
  assert.equal(run.status, 'public-development-only');
  assert.equal(run.kind, 'synthetic-arithmetic-not-llm');
  assert.equal(run.baseTaskCount, 6);
  assert.equal(run.policyRuns, 72);
  for (const p of POLICIES) {
    const m = run.summary[p].overall;
    assert.equal(m.faultyCorrect + m.faultyWrongRelease + m.faultyBlocked, 6);
    assert.equal(m.lead.observed + m.lead.missed + m.lead.noUntreatedConsumption, 6);
  }
  assert.ok(run.rows[0].events.length);
  assert.ok(!('events' in runDevelopment({ tasks: 3 }).rows[0]));
  assert.deepEqual(run.pairedVsRisk['risk-only'], {
    baseTasks: 6, fewerWrongReleases: 0, moreWrongReleases: 0, unchanged: 6, differenceNumerator: 0
  });
});
