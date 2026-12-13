// AG-UI event translation (spec 1.0 families):
// run lifecycle (with run/thread correlation), streamed text deltas,
// tool calls with stable IDs and correct ordering, state snapshots, custom events.
// The translator is stateful via opts.state: the first text chunk emits
// TEXT_MESSAGE_START, message_end closes the message without duplicating
// already-streamed content.

export function textOfParts(parts = []) {
  return parts.filter((p) => p && typeof p.text === 'string').map((p) => p.text).join('\n').trim();
}

export function runStarted(runId, threadId) {
  return { type: 'RUN_STARTED', runId, threadId, timestamp: Date.now() };
}

export function runFinished(runId, threadId) {
  return { type: 'RUN_FINISHED', runId, threadId, timestamp: Date.now() };
}

export function runError(message, runId, threadId) {
  return { type: 'RUN_ERROR', ...(runId ? { runId } : {}), ...(threadId ? { threadId } : {}), message, timestamp: Date.now() };
}

export function toAgUiEvents(evt, { messageId, runId, threadId, state } = {}) {
  if (!evt || typeof evt.type !== 'string') return [];
  const ts = Date.now();
  const withIds = (e) => ({ ...(runId ? { runId } : {}), ...(threadId ? { threadId } : {}), ...e });
  switch (evt.type) {
    case 'phase':
      return [withIds({ type: 'STEP_STARTED', stepName: `${evt.phase}:${evt.agentId ?? 'agent'}`, timestamp: ts })];
    case 'chunk': {
      const id = messageId ?? `msg-${evt.seq ?? ts}`;
      const events = [];
      if (state && !state.textStarted) {
        events.push(withIds({ type: 'TEXT_MESSAGE_START', messageId: id, role: 'assistant', timestamp: ts }));
        state.textStarted = true;
      }
      if (state) state.chunks = (state.chunks ?? 0) + 1;
      events.push(withIds({ type: 'TEXT_MESSAGE_CONTENT', messageId: id, delta: String(evt.content ?? ''), timestamp: ts }));
      return events;
    }
    case 'message_end': {
      const id = messageId ?? `msg-${evt.seq ?? ts}`;
      if (state?.textStarted) {
        return [withIds({ type: 'TEXT_MESSAGE_END', messageId: id, timestamp: ts })];
      }
      return [
        withIds({ type: 'TEXT_MESSAGE_START', messageId: id, role: 'assistant', timestamp: ts }),
        withIds({ type: 'TEXT_MESSAGE_CONTENT', messageId: id, delta: String(evt.content ?? ''), timestamp: ts }),
        withIds({ type: 'TEXT_MESSAGE_END', messageId: id, timestamp: ts }),
      ];
    }
    case 'tool_result': {
      const toolCallId = evt.toolCallId ?? `tool-${evt.seq ?? ts}`;
      return [
        withIds({ type: 'TOOL_CALL_START', toolCallId, toolCallName: evt.tool, timestamp: ts }),
        withIds({ type: 'TOOL_CALL_RESULT', toolCallId, content: String(evt.result ?? ''), timestamp: ts }),
        withIds({ type: 'TOOL_CALL_END', toolCallId, timestamp: ts }),
      ];
    }
    case 'tool_error': {
      const toolCallId = evt.toolCallId ?? `tool-${evt.seq ?? ts}`;
      return [
        withIds({ type: 'TOOL_CALL_START', toolCallId, toolCallName: evt.tool, timestamp: ts }),
        withIds({ type: 'TOOL_CALL_END', toolCallId, error: String(evt.error ?? ''), timestamp: ts }),
      ];
    }
    case 'plan_verification':
      return [withIds({ type: 'STATE_SNAPSHOT', snapshot: { planVerification: evt }, timestamp: ts })];
    case 'orchestration_metrics':
      return [withIds({ type: 'STATE_DELTA', delta: [{ op: 'add', path: '/metrics', value: evt.metrics }], timestamp: ts })];
    case 'video_plan':
    case 'video_timeline':
    case 'video_render_progress':
    case 'video_done':
      return [withIds({ type: 'CUSTOM', name: evt.type, value: evt, timestamp: ts })];
    case 'error':
      return [runError(String(evt.message ?? 'run failed'), runId, threadId)];
    default:
      return [withIds({ type: 'CUSTOM', name: evt.type, value: evt, timestamp: ts })];
  }
}

export function sseFrame(event) {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
