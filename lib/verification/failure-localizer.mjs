// Failure-localizer — AgentRx failure localization.
//
// Localizes the critical failure step in a failed trajectory by synthesizing
// constraints and evaluating them step-by-step, producing an auditable
// validation log of constraint violations with evidence. Improves step
// localization over prior work by pinpointing *which step* failed and *why*,
// rather than just reporting that the final answer was poor.
//
// Zero npm dependencies.

import { createHash } from 'node:crypto';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function stableStringify(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return String(value);
}

/**
 * A failure constraint — a condition that must hold at a given step.
 */
export class FailureConstraint {
  constructor({ id, stepId, description, evaluate, severity = 'error' }) {
    this.id = id;
    this.stepId = stepId;
    this.description = description;
    this.evaluate = evaluate; // function(state) => { passed: boolean, reason?: string, evidence?: any }
    this.severity = severity; // 'error' | 'warning' | 'info'
  }

  toJSON() {
    return {
      id: this.id,
      stepId: this.stepId,
      description: this.description,
      severity: this.severity,
    };
  }
}

/**
 * A failure event — a constraint violation at a specific step.
 */
export class FailureEvent {
  constructor({ stepId, constraintId, description, evidence, severity, timestamp }) {
    this.stepId = stepId;
    this.constraintId = constraintId;
    this.description = description;
    this.evidence = evidence;
    this.severity = severity;
    this.timestamp = timestamp;
  }

  toJSON() {
    return {
      stepId: this.stepId,
      constraintId: this.constraintId,
      description: this.description,
      evidence: this.evidence,
      severity: this.severity,
      timestamp: this.timestamp,
    };
  }
}

/**
 * FailureLocalizer — localizes the critical failure step in a failed
 * trajectory by synthesizing constraints and evaluating them step-by-step.
 *
 * Produces an auditable validation log of constraint violations with evidence.
 * Improves step localization by identifying *which step* failed and *why*,
 * rather than just reporting that the final answer was poor.
 */
export class FailureLocalizer {
  constructor({ constraints = [] } = {}) {
    this.constraints = new Map();
    for (const c of constraints) {
      this.constraints.set(c.id, c);
    }
    this.events = [];
  }

  /**
   * Register a constraint that must hold at a specific step.
   */
  addConstraint(constraint) {
    this.constraints.set(constraint.id, constraint);
  }

  /**
   * Evaluate a trajectory step-by-step, producing failure events for each
   * violated constraint.
   *
   * trajectory: array of { stepId, state, output, error, timestamp }
   * Returns { failureEvents, criticalStep, summary }.
   */
  evaluateTrajectory(trajectory) {
    this.events = [];

    for (const step of trajectory) {
      const stepEvents = this._evaluateStep(step);
      this.events.push(...stepEvents);
    }

    const criticalStep = this._findCriticalStep(this.events);
    const summary = this._summarize(this.events, criticalStep);

    return {
      failureEvents: this.events.map((e) => e.toJSON()),
      criticalStep: criticalStep ? criticalStep.stepId : null,
      summary,
    };
  }

  /**
   * Evaluate a single step against all applicable constraints.
   */
  _evaluateStep(step) {
    const events = [];
    const stepId = step.stepId;
    const state = step.state || {};
    const output = step.output;
    const error = step.error;

    for (const [constraintId, constraint] of this.constraints) {
      // Only evaluate constraints that apply to this step
      if (constraint.stepId && constraint.stepId !== stepId) continue;

      try {
        const result = constraint.evaluate({ stepId, state, output, error, step });
        if (!result.passed) {
          events.push(new FailureEvent({
            stepId,
            constraintId: constraint.id,
            description: constraint.description,
            evidence: result.evidence || { expected: constraint.description, actual: result.reason },
            severity: constraint.severity,
            timestamp: step.timestamp || Date.now(),
          }));
        }
      } catch (e) {
        events.push(new FailureEvent({
          stepId,
          constraintId: constraint.id,
          description: `Constraint evaluation error: ${e.message}`,
          evidence: { error: e.message, constraint: constraint.description },
          severity: 'error',
          timestamp: step.timestamp || Date.now(),
        }));
      }
    }

    return events;
  }

  /**
   * Find the critical (first) failure step.
   */
  _findCriticalStep(events) {
    if (events.length === 0) return null;
    // Return the first (earliest) failure event
    return events[0];
  }

  /**
   * Summarize the failure events.
   */
  _summarize(events, criticalStep) {
    const bySeverity = { error: 0, warning: 0, info: 0 };
    const byStep = {};

    for (const event of events) {
      bySeverity[event.severity] = (bySeverity[event.severity] || 0) + 1;
      byStep[event.stepId] = (byStep[event.stepId] || 0) + 1;
    }

    return {
      totalEvents: events.length,
      criticalStep: criticalStep ? criticalStep.stepId : null,
      bySeverity,
      byStep,
      firstFailureStep: events[0] ? events[0].stepId : null,
    };
  }

  /**
   * Get all failure events for a specific step.
   */
  getEventsForStep(stepId) {
    return this.events.filter((e) => e.stepId === stepId);
  }

  /**
   * Get all failure events for a specific constraint.
   */
  getEventsForConstraint(constraintId) {
    return this.events.filter((e) => e.constraintId === constraintId);
  }
}

export function makeFailureLocalizer({ constraints = [] } = {}) {
  return new FailureLocalizer({ constraints });
}

/**
 * Pre-built constraint factories for common failure patterns.
 */
export const ConstraintFactory = {
  /**
   * Create a constraint that checks if a step's output is non-empty.
   */
  outputNotEmpty(stepId, description = 'step output is non-empty') {
    return new FailureConstraint({
      id: `output-not-empty-${stepId}`,
      stepId,
      description,
      evaluate: ({ output }) => ({
        passed: output !== undefined && output !== null && output !== '',
        evidence: { output },
      }),
      severity: 'error',
    });
  },

  /**
   * Create a constraint that checks if a step has no error.
   */
  noError(stepId, description = 'step has no error') {
    return new FailureConstraint({
      id: `no-error-${stepId}`,
      stepId,
      description,
      evaluate: ({ error }) => ({
        passed: !error,
        evidence: { error },
      }),
      severity: 'error',
    });
  },

  /**
   * Create a constraint that checks if output matches expected value.
   */
  outputEquals(stepId, expectedOutput, description = 'step output matches expected') {
    return new FailureConstraint({
      id: `output-equals-${stepId}`,
      stepId,
      description,
      evaluate: ({ output }) => ({
        passed: output === expectedOutput,
        evidence: { expected: expectedOutput, actual: output },
      }),
      severity: 'error',
    });
  },

  /**
   * Create a constraint that checks if output contains a substring.
   */
  outputContains(stepId, substring, description = 'step output contains substring') {
    return new FailureConstraint({
      id: `output-contains-${stepId}`,
      stepId,
      description,
      evaluate: ({ output }) => ({
        passed: output !== undefined && output !== null && output.includes(substring),
        evidence: { expected: substring, actual: output },
      }),
      severity: 'error',
    });
  },

  /**
   * Create a constraint that checks if JSON output parses successfully.
   */
  outputIsValidJson(stepId, description = 'step output is valid JSON') {
    return new FailureConstraint({
      id: `output-is-valid-json-${stepId}`,
      stepId,
      description,
      evaluate: ({ output }) => {
        try {
          JSON.parse(output);
          return { passed: true, evidence: { output } };
        } catch (e) {
          return { passed: false, evidence: { output, error: e.message } };
        }
      },
      severity: 'error',
    });
  },
}
