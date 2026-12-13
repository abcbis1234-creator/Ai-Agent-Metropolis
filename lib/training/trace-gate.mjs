import { createHash } from 'node:crypto';
import { checkContent, CONTEXTS } from '../security.mjs';
import { assertTrainingAllowed } from './license-ledger.mjs';

export const TRACE_GATE_VERSION = 'trace-gate/0.1.0';
const EXECUTION_TYPES = new Set(['tool_result', 'tool_error', 'tool_denied', 'security_block', 'security_decision']);
const MAX_PROSE_CHARS = 20_000;

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function integrity(value) {
  return createHash('sha256').update(JSON.stringify(stable(value)), 'utf8').digest('hex');
}

function text(value, field, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new TypeError(`${field} must be a non-empty string no longer than ${max} characters`);
  }
  return value.trim();
}

function eventArgs(event) {
  if (event.args !== undefined) return event.args;
  if (event.decision?.args !== undefined) return event.decision.args;
  return null;
}

export class TraceGate {
  constructor({ verifier }) {
    if (!verifier || typeof verifier.verify !== 'function') throw new TypeError('verifier.verify is required');
    this.verifier = verifier;
  }

  async gate({ runId, events, teacher, license, askTeacher }) {
    if (typeof runId !== 'string' || !runId.trim()) return { allowed: false, reason: 'runId is required' };
    if (!Array.isArray(events)) return { allowed: false, reason: 'events must be an array' };
    if (!teacher || typeof teacher.provider !== 'string' || typeof teacher.model !== 'string') {
      return { allowed: false, reason: 'teacher provider and model are required' };
    }
    if (typeof askTeacher !== 'function') return { allowed: false, reason: 'askTeacher is required' };

    let receipt;
    try {
      receipt = assertTrainingAllowed(license, { provider: teacher.provider, model: teacher.model });
    } catch (error) {
      return { allowed: false, reason: `license: ${error.message}` };
    }

    const executionRecord = this.extractExecutionRecord(events);
    if (executionRecord.length === 0) return { allowed: false, reason: 'no execution events: nothing to distill' };
    if (executionRecord.some((entry) => entry.args === null)) {
      return { allowed: false, reason: 'execution event is missing validated tool arguments' };
    }

    let verification;
    try {
      verification = await this.verifier.verify({ runId, events, executionRecord });
    } catch (error) {
      return { allowed: false, reason: `verification: ${error.message}` };
    }
    if (!verification || verification.passed !== true) {
      return { allowed: false, reason: `verification: ${verification?.reason ?? 'verification did not pass'}` };
    }

    let teacherProse;
    try {
      teacherProse = await askTeacher({ events, executionRecord });
      teacherProse = text(teacherProse, 'teacherProse', MAX_PROSE_CHARS);
    } catch (error) {
      return { allowed: false, reason: `teacher: ${error.message}` };
    }
    const scan = checkContent(teacherProse, { context: CONTEXTS.DOCUMENT, maxLength: MAX_PROSE_CHARS });
    if (!scan.ok) return { allowed: false, reason: `teacher: content security rejected ${scan.findings.map((finding) => finding.id).join(', ')}` };

    const record = {
      schema: TRACE_GATE_VERSION,
      task: this.extractTask(events),
      executionRecord,
      teacherProse,
      teacher: { provider: teacher.provider, model: teacher.model },
      license: {
        provider: receipt.provider,
        model: receipt.model,
        licenseId: receipt.licenseId,
        sourceUrl: receipt.sourceUrl,
        termsDate: receipt.termsDate,
        namingObligations: receipt.namingObligations,
        receiptHash: receipt.receiptHash,
      },
      verification,
      provenance: {
        runId,
        sourceIds: this.extractSourceIds(events),
        promptVersion: this.extractPromptVersion(events),
        createdAt: Date.now(),
      },
    };
    return { allowed: true, record: { ...record, integrity: integrity(record) } };
  }

  extractExecutionRecord(events) {
    return events.filter((event) => EXECUTION_TYPES.has(event.type)).map((event) => ({
      kind: event.type,
      tool: event.tool ?? event.decision?.tool ?? null,
      args: eventArgs(event),
      cached: event.cached === true,
      outcome: event.type === 'tool_result' ? event.result
        : event.type === 'tool_error' ? event.error
          : event.type === 'tool_denied' ? 'denied'
            : event.type === 'security_decision' ? event.decision?.verdict ?? 'unknown'
              : 'quarantined',
      signature: event.decision?.signature ?? null,
    }));
  }

  extractTask(events) {
    const start = events.find((event) => event.type === 'start');
    return start?.task ?? events.find((event) => event.type === 'mission')?.task ?? null;
  }

  extractSourceIds(events) {
    return events.filter((event) => event.type === 'memory_packet')
      .flatMap((event) => (event.packet ?? []).map((packet) => packet.id).filter(Boolean));
  }

  extractPromptVersion(events) {
    const raw = events.find((event) => event.type === 'planner_raw');
    return raw?.promptVersion ?? raw?.prompt_version ?? null;
  }
}
