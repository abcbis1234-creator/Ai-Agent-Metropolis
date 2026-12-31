import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSse, summarizeGolden, renderEvalCard } from '../lib/evaluation/golden-suite.mjs';

function trace({ steps = 0, tools = 0, review = '[mock] reviewed: "x"', brief = 'Request: x\n\nTools run: none', verdict = 'accept', status = 200, outcome, events = ['done', 'message_end', 'budget'] } = {}) {
  return {
    mission: 'm', expect: 'writing', status, text: '',
    events: events.map((event) => ({ event, data: event === 'message_end' ? { agentId: 'reviewer', content: review } : {} })),
    ...(outcome ? { outcome } : {}),
    stats: { steps, toolCalls: tools, nodeStarts: 0, brief, review, critiqueVerdict: verdict },
  };
}

test('parseSse extracts named events with JSON and text payloads', () => {
  const events = parseSse('event: brief\ndata: {"content":"hi"}\n\nevent: note\ndata: plain\n\n');
  assert.deepEqual(events, [
    { event: 'brief', data: { content: 'hi' } },
    { event: 'note', data: 'plain' },
  ]);
});

test('eval card reports liveness separately from outcome', () => {
  const card = summarizeGolden({ provider: 'mock', traces: [trace(), trace({ steps: 1, tools: 1, brief: 'did work' })] });
  assert.equal(card.verdict, 'LIVENESS_ONLY');
  assert.equal(card.assertions.liveness.passed, 2);
  assert.equal(card.assertions.outcome.checked, false);
  assert.deepEqual(card.evidence, { mode: 'SIMULATED', outcomeMethod: 'NOT_RUN', competenceVerified: false });
  assert.equal(card.assertions.declaredExpectations.checked, 0);
  assert.equal(card.assertions.declaredExpectations.total, 2);
  assert.equal(card.behavior.zeroStepRate, 0.5);
  assert.equal(card.behavior.zeroToolRate, 0.5);
  assert.equal(card.behavior.fallbackBriefRate, 0.5);
  assert.equal(card.behavior.criticAcceptRate, 1);
});

test('eval card marks a broken SSE contract as broken', () => {
  const card = summarizeGolden({ provider: 'mock', traces: [trace(), trace({ events: ['message_end'] })] });
  assert.equal(card.verdict, 'BROKEN');
  assert.equal(card.assertions.liveness.passed, 1);
});

test('eval card rejects an HTTP failure, error event, suspension, or empty suite', () => {
  for (const bad of [
    trace({ status: 500 }),
    trace({ events: ['message_end', 'budget', 'error', 'done'] }),
    trace({ events: ['message_end', 'budget', 'suspended', 'done'] }),
  ]) {
    assert.equal(summarizeGolden({ provider: 'mock', traces: [bad] }).verdict, 'BROKEN');
  }
  assert.equal(summarizeGolden({ provider: 'mock', traces: [] }).verdict, 'BROKEN');
});

test('eval card derives rubric coverage from individual grades, never claimed aggregate counts', () => {
  const claimed = { checked: true, passed: 2, checkedExpectations: 2 };
  const partial = summarizeGolden({
    provider: 'mock',
    traces: [trace({ outcome: { pass: true } }), trace({ outcome: { pass: null } })],
    outcome: claimed,
  });
  assert.equal(partial.verdict, 'LIVENESS_ONLY');
  assert.deepEqual(partial.assertions.outcome, { checked: true, passed: 1, total: 1 });
  assert.equal(partial.assertions.declaredExpectations.checked, 1);
  assert.equal(partial.outcome.byCategory.writing.checked, 1);

  const graded = summarizeGolden({
    provider: 'mock',
    traces: [trace({ outcome: { pass: true } }), trace({ outcome: { pass: false } })],
    outcome: claimed,
  });
  assert.equal(graded.verdict, 'OUTCOME_GRADED');
  assert.deepEqual(graded.assertions.outcome, { checked: true, passed: 1, total: 2 });
  assert.equal(graded.outcome.passAt1, 0.5);
  assert.equal(graded.evidence.competenceVerified, false);
  const markdown = renderEvalCard(graded);
  assert.match(markdown, /Real AI competence verified: \*\*NO\*\*/);
  assert.match(markdown, /structural rubric pass@1: 1\/2/);
});
