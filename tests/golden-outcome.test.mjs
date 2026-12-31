import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeOutcome, gradeTraceOutcome, finalReviewerAnswer, RUBRICS } from '../lib/evaluation/golden-suite.mjs';

test('gradeOutcome: calculator passes with numeric answer', () => {
  const r = gradeOutcome('calculator', '15% of 240 is 36.');
  assert.equal(r.pass, true);
});

test('gradeOutcome: calculator fails with no number', () => {
  const r = gradeOutcome('calculator', 'I cannot compute that.');
  assert.equal(r.pass, false);
});

test('gradeOutcome: code passes with code block', () => {
  const r = gradeOutcome('code', '```js\nfunction add(a, b) { return a + b; }\n```\nThis module exports an add function that takes two numbers and returns their sum. It includes unit tests for positive, negative, and zero inputs. The implementation handles integer and floating-point arithmetic with appropriate error handling for invalid inputs.');
  assert.equal(r.pass, true);
});

test('gradeOutcome: code fails without code block', () => {
  const r = gradeOutcome('code', 'Here is how you write a function.');
  assert.equal(r.pass, false);
});

test('gradeOutcome: planning passes with phase/step language', () => {
  const r = gradeOutcome('planning', 'Day 1: project kickoff, stakeholder alignment, and requirements gathering. Day 2: development, implementation, and internal review. Day 3: testing, quality assurance, launch, and post-launch review with milestone tracking and rollback planning.');
  assert.equal(r.pass, true);
});

test('gradeOutcome: planning fails without structure words', () => {
  const r = gradeOutcome('planning', 'Just do it.');
  assert.equal(r.pass, false);
});

test('gradeOutcome: research passes with gap/evidence language', () => {
  const r = gradeOutcome('research', 'Evidence gaps identified: no pricing source found for budget laptops under $500. Further research needed on warranty terms, return policies, and customer support ratings before purchase recommendation can be finalized.');
  assert.equal(r.pass, true);
});

test('gradeOutcome: writing passes with sufficient content', () => {
  const r = gradeOutcome('writing', 'This ceramic mug is handcrafted with a glossy finish and holds 12 ounces of your favorite beverage. It is microwave-safe, dishwasher-safe, and makes an excellent gift for coffee or tea drinkers.');
  assert.equal(r.pass, true);
});

test('gradeOutcome: writing fails with mock output', () => {
  const r = gradeOutcome('writing', '[mock] reviewed: write a product description');
  assert.equal(r.pass, false);
});

test('gradeOutcome: long_context passes with summary and length', () => {
  const r = gradeOutcome('long_context', 'Summary: the document covers three key points about the project timeline, budget allocation, and resource requirements. The overview highlights the critical path dependencies and identifies risk factors that could impact delivery. Stakeholder alignment is required before proceeding to the implementation phase, and a risk register should be maintained throughout execution.');
  assert.equal(r.pass, true);
});

test('gradeOutcome: unknown category returns null', () => {
  const r = gradeOutcome('nonexistent', 'anything');
  assert.equal(r.pass, null);
  assert.ok(r.reason.includes('no rubric'));
});

test('RUBRICS exports all golden expect categories', () => {
  const expects = new Set([
    'calculator', 'writing', 'creative', 'planning', 'research', 'data',
    'video', 'webnovel', 'code', 'website', 'automation', 'reasoning',
    'long_context', 'multimodal', 'agentic', 'generalist', 'image', 'audio',
  ]);
  for (const cat of expects) assert.ok(RUBRICS[cat], `missing rubric for ${cat}`);
});


test('outcome grading does not count prompts, planner events, or superseded answers', () => {
  const good = 'Day 1: project kickoff, stakeholder alignment, and requirements gathering. Day 2: development, implementation, and internal review. Day 3: testing, quality assurance, launch, and post-launch review with milestone tracking and rollback planning.';
  const events = [
    { event: 'planner_raw', data: { content: good } },
    { event: 'message_end', data: { agentId: 'reviewer', content: good } },
    { event: 'message_end', data: { agentId: 'reviewer', content: 'Just do it.' } },
    { event: 'message_end', data: { agentId: 'planner', content: good } },
    { event: 'budget', data: {} },
    { event: 'done', data: {} },
  ];
  const trace = { expect: 'planning', status: 200, events, text: good };
  assert.equal(finalReviewerAnswer(events), 'Just do it.');
  assert.equal(gradeTraceOutcome(trace).pass, false);
  events[2].data.content = good;
  assert.equal(gradeTraceOutcome(trace).pass, true);
  assert.equal(gradeTraceOutcome({ ...trace, status: 500 }).pass, false);
});

test('generic mock echoes cannot pass any structural rubric', () => {
  for (const expect of Object.keys(RUBRICS)) {
    assert.equal(gradeOutcome(expect, '[mock] reviewed: 36 step 1 project launch useful solution').pass, false);
  }
  assert.equal(gradeOutcome('toString', 'anything').pass, null);
});
