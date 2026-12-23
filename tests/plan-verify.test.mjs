import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyPlan } from '../lib/orchestrator.mjs';
import { SecurityReviewer } from '../lib/security.mjs';

const security = new SecurityReviewer({});

test('verifyPlan accepts valid steps', () => {
  const steps = [
    { tool: 'calculator', args: { expression: '2+2' } },
    { tool: 'clock', args: {} },
  ];
  const r = verifyPlan(steps, security);
  assert.equal(r.accepted.length, 2);
  assert.equal(r.rejected.length, 0);
});

test('verifyPlan rejects unknown tools', () => {
  const r = verifyPlan([{ tool: 'frobnicate', args: {} }], security);
  assert.equal(r.accepted.length, 0);
  assert.equal(r.rejected.length, 1);
  assert.match(r.rejected[0].reason, /unknown tool/);
});

test('verifyPlan rejects missing required args and wrong types', () => {
  const r = verifyPlan([
    { tool: 'calculator', args: {} }, // missing expression
    { tool: 'calculator', args: { expression: 42 } }, // wrong type
    { tool: 'clock', args: { bogus: 1 } }, // unexpected arg
  ], security);
  assert.equal(r.accepted.length, 0);
  assert.equal(r.rejected.length, 3);
  assert.match(r.rejected[0].reason, /missing required arg/);
  assert.match(r.rejected[1].reason, /must be string/);
  assert.match(r.rejected[2].reason, /unexpected arg/);
});

test('verifyPlan rejects planner-only tools for builder role', () => {
  const r = verifyPlan([{ tool: 'dispatch', args: {} }], security, { role: 'builder' });
  assert.equal(r.accepted.length, 0);
  assert.equal(r.rejected.length, 1);
  assert.match(r.rejected[0].reason, /tool_not_in_registry: dispatch/);
});

test('verifyPlan accepts deep_research for planner role, rejects for builder', () => {
  const step = { tool: 'deep_research', args: { topic: 'agent memory' } };
  const planner = verifyPlan([step], security, { role: 'planner' });
  assert.equal(planner.accepted.length, 1);
  assert.equal(planner.rejected.length, 0);
  const builder = verifyPlan([step], security, { role: 'builder' });
  assert.equal(builder.accepted.length, 0);
  assert.match(builder.rejected[0].reason, /tool_not_in_registry: deep_research/);
  const byDefault = verifyPlan([step], security);
  assert.equal(byDefault.accepted.length, 0, 'default role stays builder (restrictive)');
});

test('verifyPlan rejects deep_research without topic', () => {
  const r = verifyPlan([{ tool: 'deep_research', args: {} }], security, { role: 'planner' });
  assert.equal(r.accepted.length, 0);
  assert.match(r.rejected[0].reason, /missing required arg/);
});

test('verifyPlan accepts write_artifact for builder and planner roles', () => {
  const step = { tool: 'write_artifact', args: { name: 'out.py', content: 'x = 1\n' } };
  assert.equal(verifyPlan([step], security, { role: 'planner' }).accepted.length, 1);
  assert.equal(verifyPlan([step], security, { role: 'builder' }).accepted.length, 1);
});