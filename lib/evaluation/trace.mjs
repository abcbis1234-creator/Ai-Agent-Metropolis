// OpenTelemetry GenAI-style trace export for orchestration spans.
// Produces structured spans for agent invocation, tool execution, and LLM calls.
// Zero npm dependencies; aligns with OpenTelemetry GenAI semantic conventions.

import { createHash } from 'node:crypto';

function spanId() { return createHash('sha256').update(crypto.randomUUID() + Date.now().toString()).digest('hex').slice(0, 16); }
function traceId() { return createHash('sha256').update(crypto.randomUUID() + Date.now().toString()).digest('hex').slice(0, 32); }
function nowIso() { return new Date().toISOString(); }

const SPAN_KIND = { client: 'client', internal: 'internal', server: 'server', producer: 'producer', consumer: 'consumer' };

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
