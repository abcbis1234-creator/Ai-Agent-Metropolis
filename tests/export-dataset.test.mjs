import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { TraceGate } from '../lib/training/trace-gate.mjs';
import { createLicenseReceipt } from '../lib/training/license-ledger.mjs';
import { exportDataset } from '../scripts/export-dataset.mjs';

const teacher = { provider: 'ollama', model: 'qwen3-4b' };
const license = createLicenseReceipt({
  provider: teacher.provider, model: teacher.model, licenseId: 'apache-2.0',
  sourceUrl: 'https://example.test/license', termsDate: '2026-12-06',
  trainingAllowed: 'approved', conclusion: 'Approved for synthetic specialist training.',
  reviewedAt: '2026-12-06', reviewedBy: 'test-reviewer', namingObligations: [],
});

function run(id, { valid = true } = {}) {
  return {
    id,
    mission: `Compute ${id}.`,
    teacher,
    licenseReceipt: valid ? license : undefined,
    teacherProse: valid ? `The execution for ${id} was reviewed.` : undefined,
  };
}

function events(id, { valid = true } = {}) {
  return valid ? [
    { type: 'start', task: `Compute ${id}.` },
    { type: 'tool_result', tool: 'calculator', args: { expression: '2+2' }, cached: false, result: '4' },
    { type: 'verification', passed: true, checks: ['arithmetic'] },
  ] : [{ type: 'start', task: `Compute ${id}.` }];
}

function isHoldout(id, holdout) {
  const first = Number.parseInt(createHash('sha256').update(id).digest('hex')[0], 16);
  return first < holdout * 16;
}

function findId(wantHoldout, holdout = 0.5) {
  for (let index = 0; index < 100; index++) {
    const id = `run-${wantHoldout ? 'holdout' : 'train'}-${index}`;
    if (isHoldout(id, holdout) === wantHoldout) return id;
  }
  throw new Error('could not find deterministic split fixture');
}

test('exports eligible records and deterministically splits train and holdout files', async () => {
  const trainId = findId(false);
  const holdoutId = findId(true);
  const rejectedId = 'run-rejected';
  const runs = [run(trainId), run(holdoutId), run(rejectedId, { valid: false })];
  const store = {
    listRuns: () => runs,
    listEvents: (id) => events(id, { valid: id !== rejectedId }),
  };
  const outputDir = await mkdtemp(join(tmpdir(), 'agent-metropolis-dataset-'));
  const errors = [];
  try {
    const summary = await exportDataset({
      store,
      gate: new TraceGate({ verifier: { verify: async () => ({ passed: true, checks: ['test'] }) } }),
      holdout: 0.5,
      outputDir,
      logger: { error: (message) => errors.push(message) },
    });
    assert.deepEqual({ total: summary.total, exported: summary.exported, rejected: summary.rejected, train: summary.train, holdout: summary.holdout }, {
      total: 3, exported: 2, rejected: 1, train: 1, holdout: 1,
    });
    const trainRecords = (await readFile(join(outputDir, 'train.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    const holdoutRecords = (await readFile(join(outputDir, 'holdout.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(trainRecords.map((record) => record.provenance.runId), [trainId]);
    assert.deepEqual(holdoutRecords.map((record) => record.provenance.runId), [holdoutId]);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /run-rejected/);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

test('exporter fails closed for a gate rejection and still creates empty output files', async () => {
  const outputDir = await mkdtemp(join(tmpdir(), 'agent-metropolis-dataset-empty-'));
  try {
    const summary = await exportDataset({
      store: { listRuns: () => [run('run-no-license', { valid: false })], listEvents: () => events('run-no-license', { valid: false }) },
      gate: { gate: async () => ({ allowed: false, reason: 'license: missing receipt' }) },
      holdout: 0.2,
      outputDir,
      logger: { error: () => {} },
    });
    assert.equal(summary.exported, 0);
    assert.equal(summary.rejected, 1);
    assert.equal(await readFile(join(outputDir, 'train.jsonl'), 'utf8'), '');
    assert.equal(await readFile(join(outputDir, 'holdout.jsonl'), 'utf8'), '');
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});
