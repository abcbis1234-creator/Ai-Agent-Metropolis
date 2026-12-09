// OpenTelemetry GenAI semantic-convention trace export.
// Produces structured spans for agent invocation, tool execution,
// agent-to-agent transfers, skill loading, script execution, errors,
// and execution duration. Aligned with OpenTelemetry GenAI semantic conventions.

import { createHash } from 'node:crypto';
import { ArtifactStore, artifactStore } from './artifact-store.mjs';

function spanId() { return createHash('sha256').update(crypto.randomUUID() + Date.now().toString()).digest('hex').slice(0, 16); }
function traceId() { return createHash('sha256').update(crypto.randomUUID() + Date.now().toString()).digest('hex').slice(0, 32); }
function nowIso() { return new Date().toISOString(); }

const GEN_AI_SYSTEM = 'agent-village';
const GEN_AI_OPERATION_NAME_PREFIX = 'gen_ai';

// Semantic convention attribute keys
const ATTR = {
  genAiSystem: 'gen_ai.system',
  genAiOperationName: 'gen_ai.operation.name',
  genAiRequestModel: 'gen_ai.request.model',
  genAiResponseModel: 'gen_ai.response.model',
  genAiRequestTemperature: 'gen_ai.request.temperature',
  genAiRequestMaxTokens: 'gen_ai.request.max_tokens',
  genAiRequestTopP: 'gen_ai.request.top_p',
  genAiRequestStopSequences: 'gen_ai.request.stop_sequences',
  genAiRequestN: 'gen_ai.request.n',
  genAiResponseId: 'gen_ai.response.id',
  genAiChoiceCount: 'gen_ai.response.choices.length',
  genAiPromptTokens: 'gen_ai.usage.prompt_tokens',
  genAiCompletionTokens: 'gen_ai.usage.completion_tokens',
  genAiTotalTokens: 'gen_ai.usage.total_tokens',
  genAiContentPromptTokens: 'gen_ai.content.prompt_tokens',
  genAiContentCompletionTokens: 'gen_ai.content.completion_tokens',
  llmSystem: 'llm.system',
  llmModelName: 'llm.model.name',
  llmModelVersion: 'llm.model.version',
  llmProviderName: 'llm.provider.name',
  llmInvocationType: 'llm.invocation.type',
  llmInvocationTemperature: 'llm.invocation.temperature',
  llmInvocationMaxTokens: 'llm.invocation.max_tokens',
  llmInvocationTopP: 'llm.invocation.top_p',
  llmPromptTemplate: 'llm.prompt.template',
  llmPromptTemplateVariables: 'llm.prompt.template_variables',
  llmOutputMessages: 'llm.output.messages',
  llmOutputMessageType: 'llm.output.message.type',
  llmOutputMessageContent: 'llm.output.message.content',
  llmTokenCount: 'llm.token_count',
  llmTokenType: 'llm.token_type',
  llmInvocationDuration: 'llm.invocation.duration',
  llmInputContent: 'llm.input.content',
  llmOutputContent: 'llm.output.content',
  llmOutputMessageFinishReason: 'llm.output.message.finish_reason',
};

const EVENT = {
  llmMessageContent: 'llm.message.content',
  llmChoiceContent: 'llm.choice.content',
};

const SPAN_KIND = { client: 'client', internal: 'internal', server: 'server', producer: 'producer', consumer: 'consumer' };

// --- Span ---------------------------------------------------------------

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
    this.attributes = attributes;
    this.events = events;
    this.status = status; // { code: 'ok'|'error'|'unset', message?: string }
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
    this.attributes[key] = value;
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

// --- Tracer -------------------------------------------------------------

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

  runWithSpan(name, fn, { kind = SPAN_KIND.internal, attributes = {} } = {}) {
    const span = this.startSpan(name, { kind, attributes });
    this._activeSpan = span;
    return Promise.resolve().then(() => fn(span)).then((result) => {
      span.end(nowIso(), { code: 'ok' });
      this._activeSpan = span.parentId ? null : span;
      return result;
    }, (err) => {
      span.end(nowIso(), { code: 'error', message: String(err?.message ?? err) });
      this._activeSpan = span.parentId ? null : span;
      throw err;
    });
  }

  get activeSpan() { return this._activeSpan; }
  set activeSpan(span) { this._activeSpan = span; }

  toJSON() {
    return {
      tracer: { name: this.name, version: this.version },
      spans: this.spans.map((s) => s.toJSON()),
    };
  }

  exportOtlpJson() {
    const resource = {
      attributes: {
        'service.name': 'agent-village',
        'service.version': this.version,
        'telemetry.sdk.name': 'agent-village-tracing',
        'telemetry.sdk.language': 'nodejs',
      },
    };
    const scopeSpans = [{
      scope: { name: this.name, version: this.version },
      spans: this.spans.map((s) => {
        const otlpAttrs = Object.entries(s.attributes).map(([key, value]) => ({
          key, value: otlpValue(value),
        }));
        return {
          traceId: s.traceId,
          spanId: s.id,
          parentSpanId: s.parentId ?? undefined,
          name: s.name,
          kind: otlpSpanKind(s.kind),
          startTimeUnixNano: nanos(s.startTime),
          endTimeUnixNano: s.endTime ? nanos(s.endTime) : undefined,
          attributes: otlpAttrs,
          events: s.events.map((e) => ({
            name: e.name,
            timeUnixNano: nanos(e.time),
            attributes: Object.entries(e.attributes).map(([key, value]) => ({ key, value: otlpValue(value) })),
          })),
          status: otlpStatus(s.status),
        };
      }),
    }];
    return { resourceSpans: [{ resource, scopeSpans }] };
  }
}

function otlpValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { intValue: value } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(otlpValue) } };
  if (typeof value === 'object') return { kvlistValue: { values: Object.entries(value).map(([k, v]) => ({ key: k, value: otlpValue(v) })) } };
  return { stringValue: String(value) };
}

function otlpSpanKind(kind) {
  switch (kind) {
    case SPAN_KIND.client: return 2;
    case SPAN_KIND.server: return 3;
    case SPAN_KIND.producer: return 4;
    case SPAN_KIND.consumer: return 5;
    default: return 1; // internal
  }
}

function nanos(iso) { return BigInt(Date.parse(iso)) * 1000000n; }

function otlpStatus(status) {
  if (!status || status.code === 'unset') return undefined;
  return { code: status.code === 'error' ? 2 : 1, message: status.message ?? undefined };
}

// --- GenAI convenience wrappers ----------------------------------------

export class GenAITracer extends Tracer {
  agentInvocation(agentId, taskId, { model, systemPrompt, userPrompt, temperature, maxTokens } = {}) {
    return this.startSpan('agent.invocation', {
      kind: SPAN_KIND.server,
      attributes: {
        [ATTR.genAiSystem]: GEN_AI_SYSTEM,
        [ATTR.genAiOperationName]: 'invocation',
        [ATTR.genAiRequestModel]: model ?? null,
        'agent.id': agentId,
        'task.id': taskId,
        [ATTR.llmPromptTemplate]: systemPrompt ?? null,
        'llm.input.content': userPrompt ?? null,
        'llm.invocation.temperature': temperature ?? null,
        'llm.invocation.max_tokens': maxTokens ?? null,
      },
    });
  }

  toolExecution(toolName, toolArgs, { agentId, taskId } = {}) {
    return this.startSpan('tool.execution', {
      kind: SPAN_KIND.client,
      attributes: {
        [ATTR.genAiSystem]: GEN_AI_SYSTEM,
        [ATTR.genAiOperationName]: 'tool',
        'tool.name': toolName,
        'tool.args': JSON.stringify(toolArgs ?? {}),
        'agent.id': agentId ?? null,
        'task.id': taskId ?? null,
      },
    });
  }

  agentTransfer(fromAgentId, toAgentId, taskId, { reason } = {}) {
    return this.startSpan('agent.transfer', {
      kind: SPAN_KIND.producer,
      attributes: {
        [ATTR.genAiSystem]: GEN_AI_SYSTEM,
        [ATTR.genAiOperationName]: 'transfer',
        'agent.from': fromAgentId,
        'agent.to': toAgentId,
        'task.id': taskId,
        'transfer.reason': reason ?? null,
      },
    });
  }

  skillLoading(skillId, version) {
    return this.startSpan('skill.loading', {
      kind: SPAN_KIND.internal,
      attributes: {
        [ATTR.genAiSystem]: GEN_AI_SYSTEM,
        [ATTR.genAiOperationName]: 'skill',
        'skill.id': skillId,
        'skill.version': version ?? null,
      },
    });
  }

  scriptExecution(scriptPath, { agentId, taskId } = {}) {
    return this.startSpan('script.execution', {
      kind: SPAN_KIND.internal,
      attributes: {
        [ATTR.genAiSystem]: GEN_AI_SYSTEM,
        [ATTR.genAiOperationName]: 'script',
        'script.path': scriptPath,
        'agent.id': agentId ?? null,
        'task.id': taskId ?? null,
      },
    });
  }
}

export const tracer = new GenAITracer();

// --- Trace capture helpers ---------------------------------------------

export async function captureTrace(runId, traces) {
  await artifactStore.ready();
  const traceData = {
    runId,
    exportedAt: new Date().toISOString(),
    spans: traces.map((t) => t.toJSON()),
  };
  const path = join(artifactStore._runDir(runId), 'trace.json');
  await writeFile(path, JSON.stringify(traceData, null, 2));
  return { path, spanCount: traces.length };
}

export function exportTraceJson(traces) {
  const tracer = new GenAITracer();
  for (const trace of traces) {
    tracer.spans.push(...trace.spans.map((s) => new Span(s.traceId, s.id, s.parentId, s.name, s.kind, s.startTime, s.attributes, s.events, s.status)));
  }
  return tracer.exportOtlpJson();
}

export function createTraceContext(runId, agentId, taskId) {
  const trace = tracer.startSpan('run', {
    kind: SPAN_KIND.server,
    attributes: {
      [ATTR.genAiSystem]: GEN_AI_SYSTEM,
      [ATTR.genAiOperationName]: 'run',
      'run.id': runId,
      'agent.id': agentId,
      'task.id': taskId,
    },
  });
  return { trace, tracer };
}
