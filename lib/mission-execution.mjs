// Mission execution integrity: validate the entire graph, bind checkpoints to
// the accepted plan and permission scope, and never retry indeterminate work.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { extractJson } from './json.mjs';

export const MAX_MISSION_STEPS = 8;
export const EXECUTION_SCHEMA = 'metropolis/mission-execution@1';
const READ_ONLY = new Set(['calculator', 'clock', 'recall']);
const TERMINAL = new Set(['succeeded', 'failed', 'denied', 'blocked']);

function fail(message, code = 'MISSION_PLAN_INVALID') {
  throw Object.assign(new Error(message), { code });
}

export function parseMissionPlan(text) {
  const parsed = extractJson(text, { strict: true });
  if (!parsed || !Object.hasOwn(parsed, 'steps') || !Array.isArray(parsed.steps)) {
    fail('planner must deliver a complete JSON object with a steps array');
  }
  if (parsed.steps.length > MAX_MISSION_STEPS) fail(`plan exceeds ${MAX_MISSION_STEPS} steps`);
  return parsed.steps;
}

// Explicit integer dependencies refer to ORIGINAL plan positions, not filtered
// arrays. Legacy tool-name references work only when they identify one step.
export function dependencyGraph(steps) {
  if (!Array.isArray(steps) || steps.length > MAX_MISSION_STEPS) fail('invalid or oversized mission steps');
  const names = new Map();
  steps.forEach((s, i) => {
    if (!s || typeof s !== 'object' || Array.isArray(s) || typeof s.tool !== 'string' || !s.tool.trim()) {
      fail(`step ${i} must name a tool`);
    }
    if (s.args !== undefined && (!s.args || typeof s.args !== 'object' || Array.isArray(s.args))) {
      fail(`step ${i} args must be an object`);
    }
    if (s.dependsOn !== undefined && !Array.isArray(s.dependsOn)) fail(`step ${i} dependsOn must be an array`);
    names.set(s.tool, [...(names.get(s.tool) ?? []), i]);
  });
  const deps = steps.map((step, i) => {
    const indices = (step.dependsOn ?? []).map((ref) => {
      if (Number.isInteger(ref) && ref >= 0 && ref < steps.length && ref !== i) return ref;
      const matches = typeof ref === 'string' ? names.get(ref) : null;
      if (matches?.length === 1 && matches[0] !== i) return matches[0];
      fail(`step ${i} has invalid, self, or ambiguous dependency ${JSON.stringify(ref)}`);
    });
    return [...new Set(indices)].sort((a, b) => a - b);
  });
  const placed = new Set();
  const levels = [];
  while (placed.size < steps.length) {
    const ready = steps.map((_, i) => i).filter((i) => !placed.has(i) && deps[i].every((d) => placed.has(d)));
    if (!ready.length) fail('mission dependency cycle');
    levels.push(ready);
    ready.forEach((i) => placed.add(i));
  }
  return { deps, levels };
}

// Even independent guarded or state-changing calls are serialized. Only known
// read-only operations may share a level. This also keeps same-tool approvals
// from racing each other. Explicit dependencies always take precedence.
export function compileMission(steps, { sequential = false, allowedTools = null } = {}) {
  const graph = dependencyGraph(steps);
  const scope = allowedTools === null ? null : [...new Set(allowedTools)].sort();
  const normalized = steps.map((s, i) => ({ index: i, tool: s.tool, args: s.args ?? {}, dependencies: graph.deps[i] }));
  if (scope && normalized.some((s) => !scope.includes(s.tool))) fail('mission includes a tool outside the permitted scope');
  const hasDependencies = graph.deps.some((d) => d.length);
  const baseLevels = sequential && !hasDependencies ? normalized.map((s) => [s.index]) : graph.levels;
  const levels = baseLevels.flatMap((level) =>
    level.every((i) => READ_ONLY.has(normalized[i].tool)) ? [level] : level.map((i) => [i]));
  const hash = createHash('sha256').update(JSON.stringify({ schema: EXECUTION_SCHEMA, steps: normalized, levels, scope })).digest('hex');
  return { steps: normalized, levels, scope, hash };
}

export function freshExecution(plan) {
  return { schema: EXECUTION_SCHEMA, planHash: plan.hash, nodes: plan.steps.map((s) => ({ index: s.index, status: 'pending', result: null })) };
}

function checkResult(result, step, status) {
  return result && result.tool === step.tool && isDeepStrictEqual(result.args ?? {}, step.args)
    && result.ok === (status === 'succeeded');
}

export function restoreExecution(plan, saved) {
  if (saved == null) return freshExecution(plan);
  // Old checkpoints did not distinguish full from partial execution. Only a
  // complete, position-matching old result list is eligible for replay.
  if (Array.isArray(saved)) {
    const order = plan.levels.flat();
    if (saved.length !== order.length) fail('legacy execution checkpoint is incomplete; manual reconciliation required', 'MISSION_RESUME_UNCERTAIN');
    const state = freshExecution(plan);
    for (const [pos, index] of order.entries()) {
      const result = saved[pos];
      if (typeof result?.ok !== 'boolean') fail('invalid legacy result', 'MISSION_RESUME_UNCERTAIN');
      const status = result.ok ? 'succeeded' : 'failed';
      if (!checkResult(result, plan.steps[index], status)) fail('legacy result does not match the plan', 'MISSION_RESUME_UNCERTAIN');
      state.nodes[index] = { index, status, result: { ...result, stepIndex: index, status } };
    }
    return restoreExecution(plan, state);
  }
  if (saved.schema !== EXECUTION_SCHEMA || saved.planHash !== plan.hash || !Array.isArray(saved.nodes) || saved.nodes.length !== plan.steps.length) {
    fail('execution checkpoint does not match the accepted plan or permission scope', 'MISSION_RESUME_UNCERTAIN');
  }
  for (const [i, node] of saved.nodes.entries()) {
    if (!node || node.index !== i || (node.status !== 'pending' && !TERMINAL.has(node.status) && node.status !== 'running')) {
      fail('invalid execution checkpoint node', 'MISSION_RESUME_UNCERTAIN');
    }
    if (node.status === 'running') fail(`step ${i} may already have executed; manual reconciliation required`, 'MISSION_RESUME_UNCERTAIN');
    if (TERMINAL.has(node.status)) {
      if (!checkResult(node.result, plan.steps[i], node.status) || node.result.stepIndex !== i || node.result.status !== node.status) {
        fail('checkpoint result does not match its node', 'MISSION_RESUME_UNCERTAIN');
      }
    } else if (node.result !== null) fail('pending node has a result', 'MISSION_RESUME_UNCERTAIN');
  }
  // Completed levels must be a prefix of the scheduled graph. A successful
  // dependent cannot have a failed or missing prerequisite.
  let pending = false;
  for (const level of plan.levels) {
    const done = level.every((i) => TERMINAL.has(saved.nodes[i].status));
    const untouched = level.every((i) => saved.nodes[i].status === 'pending');
    if ((!done && !untouched) || (done && pending)) fail('checkpoint contains a partial or out-of-order level', 'MISSION_RESUME_UNCERTAIN');
    if (untouched) pending = true;
    if (done) for (const i of level) {
      const node = saved.nodes[i];
      const failedDependency = plan.steps[i].dependencies.some((d) => saved.nodes[d].status !== 'succeeded');
      if (failedDependency !== (node.status === 'blocked')) fail('checkpoint violates dependency outcomes', 'MISSION_RESUME_UNCERTAIN');
    }
  }
  return structuredClone(saved);
}

export function executionSummary(state) {
  const counts = { pending: 0, running: 0, succeeded: 0, failed: 0, denied: 0, blocked: 0 };
  for (const node of state.nodes) counts[node.status] += 1;
  const total = state.nodes.length;
  const completed = counts.succeeded + counts.failed + counts.denied + counts.blocked;
  return { total, completed, ...counts, status: completed < total ? 'incomplete' : total === 0 ? 'no_tools' : counts.succeeded === total ? 'succeeded' : 'partial' };
}

export function markLevelRunning(state, level) {
  return { ...state, nodes: state.nodes.map((n) => level.includes(n.index) ? { ...n, status: 'running' } : n) };
}

export function completeLevel(state, level, results, plan) {
  const byIndex = new Map(results.map((r) => [r.stepIndex, r]));
  if (byIndex.size !== level.length || results.length !== level.length) fail('execution level lacks one result per node', 'MISSION_EXECUTION_INVALID');
  return { ...state, nodes: state.nodes.map((node) => {
    if (!level.includes(node.index)) return node;
    const result = byIndex.get(node.index);
    if (node.status !== 'running' || !result || !TERMINAL.has(result.status) || !checkResult(result, plan.steps[node.index], result.status)) {
      fail('execution returned an invalid result', 'MISSION_EXECUTION_INVALID');
    }
    return { index: node.index, status: result.status, result };
  }) };
}
