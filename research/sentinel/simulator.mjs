// Isolated, synthetic closed-loop execution. No external I/O or runtime imports.
import { referenceAnswers, validateGraph } from './fixtures.mjs';
import { createImpactProjection } from './impact.mjs';
import { POLICIES, allowedChecks, budgeted, selectChecks } from './policies.mjs';

function execute(n, values) {
  const args = n.parents.map(p => values.get(p));
  if (args.some(v => !Number.isSafeInteger(v))) throw new Error('Missing released input');
  let value;
  switch (n.op) {
    case 'constant': value = n.arg; break;
    case 'add': value = args[0] + n.arg; break;
    case 'scale': value = args[0] * n.arg; break;
    case 'sum': value = 0; for (const v of args) value += v; break;
    case 'cap': value = Math.min(args[0], n.arg); break;
    default: throw new Error('Unknown execution operation');
  }
  if (!Number.isSafeInteger(value) || Math.abs(value) > 1_000_000) throw new Error('Execution out of range');
  return value;
}

function checkScenario(scenario, byId) {
  const fault = scenario.fault;
  if (fault !== null && (!fault || !byId.has(fault.id) ||
      !Number.isSafeInteger(fault.delta) || !fault.delta || Math.abs(fault.delta) > 4)) {
    throw new Error('Invalid synthetic fault');
  }
  if (!Array.isArray(scenario.unavailable) || new Set(scenario.unavailable).size !== scenario.unavailable.length ||
      scenario.unavailable.some(id => !byId.has(id))) throw new Error('Invalid unavailable checks');
  for (const id of byId.keys()) {
    const obs = scenario.observations?.[id];
    if (!obs || ![obs.evidenceDraw, obs.retryDraw].every(v => Number.isInteger(v) && v >= 0 && v < 100)) {
      throw new Error('Invalid observation');
    }
  }
}

function observation(scenario, id) {
  // Artifact of the synthetic world: 55% versus 20% evidence-warning chance;
  // 35% versus 10% retry flag chance. This is NOT a trained/calibrated probability.
  // Never pass these draws, injected location or oracle labels to the selector.
  const injected = scenario.fault?.id === id;
  const observation = scenario.observations[id];
  const missingEvidence = observation.evidenceDraw < (injected ? 55 : 20);
  const retried = observation.retryDraw < (injected ? 35 : 10);
  return { missingEvidence, retried, warningScore: Number(missingEvidence) + Number(retried) };
}

// The optional selector is a trusted local function seam for tests/future
// student-authored policies, NOT an untrusted code sandbox or runtime API.
// The local checker is independently computed with BigInt, but trusts the
// released parent inputs. It cannot certify or repair inherited wrong inputs.
function localAnswer(node, released) {
  const values = node.parents.map(p => BigInt(released.get(p)));
  const arg = BigInt(node.arg);
  switch (node.op) {
    case 'constant': return node.arg;
    case 'add': return Number(values[0] + arg);
    case 'scale': return Number(values[0] * arg);
    case 'sum': return Number(values.reduce((a, b) => a + b, 0n));
    case 'cap': return Number(values[0] < arg ? values[0] : arg);
    default: throw new Error('Unknown local operation');
  }
}

export function simulate(scenario, { policy, budget = 2, randomSeed = 'development', selector = selectChecks,
  validator = 'global-oracle', schedule = 'paced', impactView = false } = {}) {
  if (!POLICIES.includes(policy) || !Number.isInteger(budget) || budget < 1 || budget > 3 ||
      typeof randomSeed !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(randomSeed) ||
      typeof selector !== 'function' || typeof impactView !== 'boolean' || !['global-oracle', 'local-consistency'].includes(validator) ||
      !['paced', 'unrestricted'].includes(schedule)) throw new Error('Invalid simulation options');
  const { byId, waves, descendants } = validateGraph(scenario.graph);
  checkScenario(scenario, byId);
  const expected = referenceAnswers(scenario.graph);
  const released = new Map();
  const events = [];
  let checks = 0;
  let forecastCount = 0, operationEvaluations = 0;
  let blocked = false;
  let alarmWave = null;
  let firstBadConsumptionWave = null;
  let falseAlarms = 0;
  const downstream = scenario.fault ? descendants.get(scenario.fault.id) : new Set();
  for (const [waveIndex, ids] of waves.entries()) {
    const batch = [];
    for (const id of ids) {
      const n = byId.get(id);
      // Later steps explicitly consume revised released values, not the raw suffix.
      if (n.parents.some(p => released.get(p) !== expected.get(p)) && firstBadConsumptionWave === null) {
        firstBadConsumptionWave = waveIndex;
      }
      const raw = execute(n, released) + (scenario.fault?.id === id ? scenario.fault.delta : 0);
      if (!Number.isSafeInteger(raw) || Math.abs(raw) > 1_000_000) throw new Error('Faulted value out of range');
      const observed = observation(scenario, id);
      batch.push({ id, raw, observed });
    }
    const quota = policy === 'none' ? 0 : policy === 'all' ? ids.length :
      Math.min(ids.length, schedule === 'paced' ? allowedChecks(waveIndex, waves.length, budget, checks) : budget - checks);
    const candidates = Object.freeze(batch.map(n => Object.freeze({
      id: n.id,
      value: n.raw,
      missingEvidence: n.observed.missingEvidence,
      retried: n.observed.retried,
      warningScore: n.observed.warningScore,
      remainingDescendants: descendants.get(n.id).size
    })));
    const view = { policy, wave: waveIndex, quota, randomSeed, candidates };
    if (impactView && quota) {
      // Only a forecast of the unverified frontier, never a look at actual future outputs.
      const project = createImpactProjection({ graph: scenario.graph, wave: waveIndex, released, candidates });
      let counted = false;
      view.projectImpact = () => {
        const result = project();
        if (!counted) {
          forecastCount += result.forecastCount;
          operationEvaluations += result.operationEvaluations;
          counted = true;
        }
        return result;
      };
    }
    Object.freeze(view);
    const selections = quota ? selector(view) : [];
    if (!Array.isArray(selections) || selections.length > quota || new Set(selections).size !== selections.length ||
        selections.some(id => !ids.includes(id))) throw new Error('Invalid check selection');
    const chosen = new Set(selections);
    // Every selected check is attempted, including unavailable checks; no backfill
    // or cherry-picking. No downstream wave runs if any selected check is unavailable.
    let stop = false;
    for (const item of batch) {
      const { id, raw, observed } = item;
      const want = chosen.has(id);
      const gold = expected.get(id);
      let value = raw;
      let check = 'unchecked';
      if (want) {
        checks++;
        if (scenario.unavailable.includes(id)) {
          check = 'unavailable';
          value = null;
          stop = true;
        } else {
          const independentlyComputed = validator === 'global-oracle' ? gold : localAnswer(byId.get(id), released);
          if (raw !== independentlyComputed) {
            check = 'corrected';
            value = independentlyComputed;
            alarmWave ??= waveIndex;
            if (raw === gold) falseAlarms++;
          } else check = 'confirmed';
        }
      }
      // A warning-only observation is not an alarm. Only a checker can issue one.
      events.push({ id, wave: waveIndex, parents: [...byId.get(id).parents], raw, expected: gold,
        check, warningScore: observed.warningScore, output: value, released: false,
        rawWrong: raw !== gold, outputWrong: value !== null && value !== gold, downstream: downstream.has(id) });
    }
    if (stop) {
      // The entire current wave remains unreleased. Account for all computed raw outputs.
      blocked = true;
      break;
    }
    // This is the barrier: only after all selected checks resolve can outputs be consumed.
    for (const event of events.slice(-batch.length)) {
      released.set(event.id, event.output);
      event.released = true;
    }
  }
  if (budgeted(policy) && checks > budget) throw new Error('Check budget violated');
  const output = blocked ? null : released.get(scenario.graph.output);
  const correct = !blocked && output === expected.get(scenario.graph.output);
  return {
    policy, caseId: scenario.caseId, shape: scenario.shape, checks, blocked, correct,
    wrongRelease: !blocked && !correct, output, expected: expected.get(scenario.graph.output),
    semanticBlastRadius: events.filter(e => e.downstream && e.released && e.outputWrong).length,
    rawBlastRadius: events.filter(e => e.downstream && e.rawWrong).length,
    firstBadConsumptionWave, alarmWave, falseAlarms, events,
    ...(impactView ? { forecastCount, operationEvaluations } : {})
  };
}

export function pairedLead(untreated, treated) {
  if (untreated.firstBadConsumptionWave === null) return { status: 'no-untreated-consumption', waves: null };
  if (treated.alarmWave === null) return { status: 'missed', waves: null };
  return { status: 'observed', waves: untreated.firstBadConsumptionWave - treated.alarmWave };
}
