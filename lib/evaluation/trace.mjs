// OpenTelemetry GenAI-style trace export — nine-span architecture.
//
// Produces structured spans for agent invocation, tool execution, agent-to-agent
// transfers, skill loading, script execution, errors, execution duration,
// planning, and reasoning. Aligned with OpenTelemetry GenAI semantic conventions
// and the AgentTelemetry nine-span taxonomy.
//
// Zero npm dependencies; aligns with OpenTelemetry GenAI semantic conventions.

import { createHash } from 'node:crypto';
import { redact } from '../redact.mjs';

// Content capture is OPT-IN (OTel GenAI v1.42 security guidance): prompts,
// completions, and tool payloads are dropped by default so a trace store
// never becomes a PII/secret store. Enable only in trusted local debugging.
let CAPTURE_CONTENT = false;
export function setTraceContentCapture(enabled) { CAPTURE_CONTENT = Boolean(enabled); }
export function traceContentCaptureEnabled() { return CAPTURE_CONTENT; }

function isContentKey(key) {
  return /content|prompt|completion/i.test(key) && !/token/i.test(key);
}

function gateAttr(key, value) {
  if (!isContentKey(key)) return [key, value];
  if (!CAPTURE_CONTENT) return [`${key}.length`, typeof value === 'string' ? value.length : null];
  return [key, typeof value === 'string' ? redact(value) : value];
}

function spanId() { return createHash('sha256').update(crypto.randomUUID() + Date.now().toString()).digest('hex').slice(0, 16); }
function traceId() { return createHash('sha256').update(crypto.randomUUID() + Date.now().toString()).digest('hex').slice(0, 32); }
function nowIso() { return new Date().toISOString(); }

const SPAN_KIND = { client: 'client', internal: 'internal', server: 'server', producer: 'producer', consumer: 'consumer' };

// The nine span kinds from AgentTelemetry — covers the full agent lifecycle:
// planning, reasoning, invocation, tool execution, transfers, skill loading,
// script execution, errors, and execution duration.
export const SPAN_TYPES = {
  PLANNING: 'plan',
  REASONING: 'reasoning',
  INVOCATION: 'invoke_agent',
  WORKFLOW: 'invoke_workflow',
  TOOL_EXECUTION: 'execute_tool',
  AGENT_TRANSFER: 'agent_transfer',
  SKILL_LOADING: 'skill_loading',
  SCRIPT_EXECUTION: 'script_execution',
  ERROR: 'error',
  EXECUTION_DURATION: 'execution_duration',
};

export class Span {
  constructor(traceId, id, parentId, name, kind, startTime, attributes = {}, events = [], status = {}) {
    this.traceId = traceId;
    this.id = id;
    this.parentId = parentId ?? null;
    this.name = name;
    this.kind = kind;
    this.startTime = startTime ?? nowIso();
    this.endTime = null;
    this.durationMs = null;
    this.attributes = {};
    for (const [k, v] of Object.entries(attributes ?? {})) {
      const gated = gateAttr(k, v);
      if (gated) this.attributes[gated[0]] = gated[1];
    }
    this.events = events;
    this.status = status;
  }

  end(endTime, status) {
    this.endTime = endTime ?? nowIso();
    this.durationMs = this.endTime ? Date.parse(this.endTime) - Date.parse(this.startTime) : null;
    if (status) this.status = status;
    return this;
  }

  addEvent(name, attributes = {}) {
    this.events.push({ name, time: nowIso(), attributes });
    return this;
  }

  setAttribute(key, value) {
    const gated = gateAttr(key, value);
    if (gated) this.attributes[gated[0]] = gated[1];
    return this;
  }

  toJSON() {
    return {
      traceId: this.traceId,
      spanId: this.id,
      parentSpanId: this.parentId,
      name: this.name,
      kind: this.kind,
      startTime: this.startTime,
      endTime: this.endTime,
      durationMs: this.durationMs,
      attributes: this.attributes,
      events: this.events,
      status: this.status,
    };
  }
}

export class Tracer {
  constructor(name = 'agent-village', version = '1.0.0') {
    this.name = name;
    this.version = version;
    this.spans = [];
    this._activeSpan = null;
  }

  startSpan(name, { kind = SPAN_KIND.internal, parent, attributes = {} } = {}) {
    const parentSpan = parent ?? this._activeSpan;
    const tid = parentSpan ? parentSpan.traceId : traceId();
    const id = spanId();
    const span = new Span(tid, id, parentSpan ? parentSpan.id : null, name, kind, nowIso(), attributes);
    this.spans.push(span);
    return span;
  }

  get activeSpan() { return this._activeSpan; }
  set activeSpan(span) { this._activeSpan = span; }

  toJSON() {
    return {
      tracer: { name: this.name, version: this.version },
      spans: this.spans.map((s) => s.toJSON()),
    };
  }
}

export const tracer = new Tracer();

// Export traces (Tracer instances or span arrays) as plain JSON.
export function exportTraceJson(traces) {
  const spans = [];
  for (const t of traces ?? []) {
    if (Array.isArray(t)) spans.push(...t.map((s) => s.toJSON()));
    else if (t && Array.isArray(t.spans)) spans.push(...t.spans.map((s) => s.toJSON()));
  }
  return { spans, exportedAt: new Date().toISOString() };
}

// Persist traces for a run via the artifact store.
export async function captureTrace(runId, traces) {
  const { artifactStore } = await import('./artifact-store.mjs');
  await artifactStore.ready();
  const data = { runId, exportedAt: new Date().toISOString(), ...exportTraceJson(traces) };
  const saved = await artifactStore.saveArtifact(runId, 'trace.json', JSON.stringify(data, null, 2), { contentType: 'application/json' });
  return { path: saved.path, spanCount: data.spans.length };
}

/**
 * Nine-span OTel trace builder — creates a complete trace with all nine span types
 * for an agent run.
 */
export class TraceBuilder {
  constructor({ runId, agentId, taskId, tracer } = {}) {
    this.runId = runId;
    this.agentId = agentId;
    this.taskId = taskId;
    this.tracer = tracer || new Tracer();
    this.spans = [];
    this._activeSpan = null;
  }

  startSpan(name, { kind = SPAN_KIND.internal, parent, attributes = {} } = {}) {
    const parentSpan = parent ?? this._activeSpan;
    const tid = parentSpan ? parentSpan.traceId : traceId();
    const id = spanId();
    const span = new Span(tid, id, parentSpan ? parentSpan.id : null, name, kind, nowIso(), attributes);
    this.spans.push(span);
    this.tracer.spans.push(span);
    return span;
  }

  /**
   * Start a planning span — represents the planning phase of an agent run.
   */
  startPlanningSpan({ attributes = {} } = {}) {
    return this.startSpan('plan', {
      kind: SPAN_KIND.internal,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'plan',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start a reasoning span — represents reasoning/thinking steps.
   */
  startReasoningSpan({ attributes = {} } = {}) {
    return this.startSpan('reasoning', {
      kind: SPAN_KIND.internal,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'reasoning',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start an invocation span — represents an LLM invocation.
   */
  startInvocationSpan({ attributes = {} } = {}) {
    return this.startSpan('invoke_agent', {
      kind: SPAN_KIND.client,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.request.model': attributes.model || 'unknown',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start a tool execution span — represents a tool call.
   */
  startToolExecutionSpan({ attributes = {} } = {}) {
    return this.startSpan('execute_tool', {
      kind: SPAN_KIND.client,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'execute_tool',
        'tool.name': attributes.tool || 'unknown',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start an agent transfer span — represents agent-to-agent delegation.
   */
  startAgentTransferSpan({ attributes = {} } = {}) {
    return this.startSpan('agent_transfer', {
      kind: SPAN_KIND.producer,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'agent_transfer',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start a skill loading span — represents skill loading.
   */
  startSkillLoadingSpan({ attributes = {} } = {}) {
    return this.startSpan('skill_loading', {
      kind: SPAN_KIND.internal,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'skill_loading',
        'skill.id': attributes.skillId || 'unknown',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start a script execution span — represents script execution.
   */
  startScriptExecutionSpan({ attributes = {} } = {}) {
    return this.startSpan('script_execution', {
      kind: SPAN_KIND.internal,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'script_execution',
        'script.path': attributes.scriptPath || 'unknown',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start an error span — represents an error event.
   */
  startErrorSpan({ attributes = {} } = {}) {
    return this.startSpan('error', {
      kind: SPAN_KIND.internal,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'error',
        'error.type': attributes.errorType || 'unknown',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start an execution duration span — represents execution duration tracking.
   */
  startExecutionDurationSpan({ attributes = {} } = {}) {
    return this.startSpan('execution_duration', {
      kind: SPAN_KIND.internal,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'execution_duration',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Start a workflow span — the multi-agent orchestration envelope (v1.42).
   */
  startWorkflowSpan({ attributes = {} } = {}) {
    return this.startSpan('invoke_workflow', {
      kind: SPAN_KIND.server,
      attributes: {
        'gen_ai.system': 'agent-village',
        'gen_ai.operation.name': 'invoke_workflow',
        'agent.id': this.agentId,
        'task.id': this.taskId,
        ...attributes,
      },
    });
  }

  /**
   * Finalize and return all spans.
   */
  getSpans() {
    return this.spans;
  }

  /**
   * Convert all spans to JSON.
   */
  toJSON() {
    return {
      tracer: { name: this.tracer.name, version: this.tracer.version },
      spans: this.spans.map((s) => s.toJSON()),
    };
  }
}

/**
 * Create a complete trace builder for a new agent run.
 */
export function createTraceBuilder({ runId, agentId, taskId } = {}) {
  return new TraceBuilder({ runId, agentId, taskId });
}
