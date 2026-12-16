#!/usr/bin/env node

import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../lib/store.mjs';
import { createLicenseReceipt } from '../lib/training/license-ledger.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const stateFile = process.env.DATA_STATE_FILE || join(ROOT, 'data', 'state.json');

const teacher = { provider: 'mock', model: 'mock-teacher' };
const licenseReceipt = createLicenseReceipt({
  provider: teacher.provider,
  model: teacher.model,
  licenseId: 'agent-metropolis-test-fixture',
  sourceUrl: 'https://example.test/agent-metropolis-test-fixture-terms',
  termsDate: '2026-12-06',
  trainingAllowed: 'approved',
  conclusion: 'Approved only for the local synthetic development fixture.',
  reviewedAt: '2026-12-06',
  reviewedBy: 'agent-metropolis-test-fixture',
  namingObligations: [],
});

const store = await new Store(stateFile).load();
const run = store.createRun({
  conversationId: 'seed-conversation',
  provider: 'mock',
  user: 'seed-fixture',
  mission: 'Compute 2 + 2 for the dataset exporter fixture.',
});
run.teacher = teacher;
run.licenseReceipt = licenseReceipt;
run.teacherProse = 'The mock agent used the calculator execution record and produced the verified result.';
run.verification = {
  passed: true,
  verifierVersion: 'seed-run/1',
  checks: ['execution-record', 'arithmetic', 'license-receipt'],
};

store.appendEvent(run.id, {
  type: 'start',
  task: run.mission,
});
store.appendEvent(run.id, {
  type: 'planner_raw',
  promptVersion: 'seed-run/1',
  steps: [{ tool: 'calculator', args: { expression: '2+2' } }],
});
store.appendEvent(run.id, {
  type: 'tool_result',
  tool: 'calculator',
  args: { expression: '2+2' },
  cached: false,
  result: '4',
});
store.appendEvent(run.id, {
  type: 'license_receipt',
  teacher,
  licenseReceipt,
});
store.appendEvent(run.id, {
  type: 'teacher_prose',
  content: run.teacherProse,
});
store.appendEvent(run.id, {
  type: 'verification',
  ...run.verification,
});
await store.finishRun(run.id, { status: 'ok' });

console.log(`Seeded run: ${run.id}`);
console.log(`State file: ${stateFile}`);
