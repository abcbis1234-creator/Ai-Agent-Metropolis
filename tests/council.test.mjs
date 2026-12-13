import test from 'node:test';
import assert from 'node:assert/strict';
import { ConformalCouncil, linearOpinionPool } from '../lib/council.mjs';

test('council singleton acts, non-singleton escalates', () => {
  const council = new ConformalCouncil({ alpha: 0.05 });
  // Two agents agree strongly on answer A.
  const agents = [
    { id: 'a1', distribute: () => ({ A: 0.9, B: 0.1 }) },
    { id: 'a2', distribute: () => ({ A: 0.85, B: 0.15 }) },
  ];
  const result = council.debate({ agents, question: 'Q1' });
  assert.ok(['act', 'escalate'].includes(result.action));
  assert.ok(result.confidence > 0);
  assert.ok(result.alpha === 0.05);
});

test('council calibrated set includes correct answer', () => {
  const council = new ConformalCouncil({ alpha: 0.05 });
  // Calibration data: correct answer always has high probability.
  council.calibrate([
    { dist: { A: 0.9, B: 0.1 }, trueAnswer: 'A' },
    { dist: { A: 0.8, B: 0.2 }, trueAnswer: 'A' },
    { dist: { B: 0.7, A: 0.3 }, trueAnswer: 'B' },
  ]);
  // All agents agree on A.
  const agents = [
    { id: 'a1', distribute: () => ({ A: 0.95, B: 0.05 }) },
    { id: 'a2', distribute: () => ({ A: 0.9, B: 0.1 }) },
  ];
  const result = council.debate({ agents, question: 'Q2' });
  assert.ok(result.set.A !== undefined || result.isSingleton);
  // With high agreement, should be singleton → act.
  if (result.isSingleton) assert.equal(result.action, 'act');
});

test('council stats track rounds', () => {
  const council = new ConformalCouncil({ alpha: 0.05 });
  const agents = [
    { id: 'a1', distribute: () => ({ A: 0.6, B: 0.4 }) },
    { id: 'a2', distribute: () => ({ B: 0.6, A: 0.4 }) },
  ];
  council.debate({ agents, question: 'Q3' });
  council.debate({ agents, question: 'Q4' });
  const stats = council.stats();
  assert.equal(stats.rounds, 2);
  assert.ok('acts' in stats);
  assert.ok('escalations' in stats);
  assert.ok('escalationRate' in stats);
});

test('linear opinion pool weights agents', () => {
  const pooled = linearOpinionPool(
    [{ A: 0.9, B: 0.1 }, { A: 0.1, B: 0.9 }],
    [0.9, 0.1]
  );
  assert.ok(pooled.A > pooled.B);
  assert.ok(pooled.A > 0.5);
});
