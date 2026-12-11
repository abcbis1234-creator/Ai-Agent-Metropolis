import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ReviewCouncil, validateFinding, formatFinding, probeRepository,
  CUSTOMER_PROFILES, REVIEWER_ROLES, CORE_TASKS,
} from '../lib/review-council.mjs';
import { SecurityReviewer } from '../lib/security.mjs';
import { WorktreeManager, assertRunId, branchFor } from '../lib/worktree.mjs';

test('panel shape: 4 customers, 6 reviewers, 7 core tasks', () => {
  assert.equal(CUSTOMER_PROFILES.length, 4);
  assert.equal(REVIEWER_ROLES.length, 6);
  assert.equal(CORE_TASKS.length, 7);
});

test('findings without evidence are rejected', () => {
  const c = new ReviewCouncil();
  const r = c.addFinding({ problem: 'x', observed: 'y', impact: 'z', evidence: [], suggestion: 's', verification: 'v', severity: 'high', confidence: 0.5 });
  assert.equal(r.accepted, false);
  assert.match(r.errors.join(' '), /evidence/);
  assert.equal(c.findings.length, 0);
});

test('structured finding validates and formats with evidence', () => {
  const f = {
    title: 'Onboarding', problem: 'First-time user cannot create a citizen',
    observed: 'README describes registry but no first-use journey', impact: 'Cannot reach first useful result',
    evidence: ['README.md §Quick Start', 'tests/citizens.test.mjs'],
    suggestion: 'Add guided first-citizen workflow', verification: 'Fresh simulated customer completes T3',
    severity: 'high', confidence: 0.85, source: 'customer-a',
  };
  assert.equal(validateFinding(f).ok, true);
  const md = formatFinding(f);
  assert.match(md, /Observed behaviour:/);
  assert.match(md, /Evidence:/);
  assert.match(md, /Verification:/);
});

test('probe is evidence-based against a fixture repo', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'council-'));
  writeFileSync(path.join(root, 'README.md'), '# X\n## Quick Start\nGroq free tier');
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { start: 'node server.mjs' } }));
  const checks = probeRepository(root);
  assert.ok(checks.some((c) => c.id === 'readme-quickstart' && c.ok));
  assert.ok(checks.some((c) => c.id === 'pkg-smoke-test' && !c.ok && c.evidence.length > 0));

  const council = new ReviewCouncil({ root });
  const report = await council.report();
  assert.equal(report.simulated, true);
  assert.match(report.disclaimer, /not proof of actual market demand/);
  assert.ok(report.customers.length === 4);
  assert.ok(report.findings.every((f) => validateFinding(f).ok));
  assert.ok(report.findings.length > 0, 'failing probes produce findings');
});

test('synthesis dedupes and prioritises by severity x confidence', async () => {
  const c = new ReviewCouncil();
  const base = { observed: 'o', impact: 'i', evidence: ['e'], suggestion: 's', verification: 'v' };
  c.addFinding({ ...base, problem: 'Same problem here', severity: 'low', confidence: 0.5 });
  c.addFinding({ ...base, problem: 'same problem here', severity: 'low', confidence: 0.5 });
  c.addFinding({ ...base, problem: 'Worse problem', severity: 'critical', confidence: 0.9 });
  const syn = c.synthesize();
  assert.equal(syn.duplicatesRemoved, 1);
  assert.equal(syn.prioritised[0].problem, 'Worse problem');
});

test('improvement requires measurement', () => {
  const c = new ReviewCouncil();
  const panel = (oks) => [{ tasks: oks.map((ok) => ({ ok })) }];
  const m = c.measureImprovement(panel([true, false]), panel([true, true]));
  assert.equal(m.improved, true);
  assert.equal(m.delta, 0.5);
  const noGain = c.measureImprovement(panel([true]), panel([true]));
  assert.equal(noGain.improved, false);
  assert.match(noGain.note, /do not claim success/);
});

test('capability tokens are HMAC-signed, tamper-evident, expirable', async () => {
  const s = new SecurityReviewer({});
  const tok = s.mintCapability({ tool: 'sd_generate', user: 'alice', resource: 'a cat', issuer: 'test' });
  assert.match(tok, /^v1\./);
  const payload = s.inspectCapability(tok);
  assert.equal(payload.tool, 'sd_generate');
  assert.equal(payload.resource, 'a cat');
  assert.equal(payload.issuer, 'test');
  // Tampered payload fails signature verification.
  const forged = tok.replace(/.$/, tok.endsWith('A') ? 'B' : 'A');
  assert.equal(s.inspectCapability(forged), null);
  const bad = await s.gate({ tool: 'sd_generate', args: { prompt: 'a cat' }, user: 'alice', capabilityToken: forged });
  assert.equal(bad.verdict, 'require_approval');
  // Expired token is rejected.
  const dead = s.mintCapability({ tool: 'sd_generate', ttlMs: 1 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(s.inspectCapability(dead), null);
});

test('worktree sandbox: runId validation and branch naming', () => {
  assert.equal(branchFor('run-001'), 'agent-run/run-001');
  assert.throws(() => assertRunId('../escape'), /invalid runId/);
  assert.throws(() => assertRunId('a/b'), /invalid runId/);
  assert.throws(() => assertRunId(''), /invalid runId/);
  const wm = new WorktreeManager({ repoRoot: process.cwd() });
  assert.match(wm.worktreePath('abc123'), /agent-village-worktrees/);
  assert.throws(() => wm.worktreePath('../x'), /invalid runId/);
});

test('worktree squashMerge refuses without verifier attestation', async () => {
  const wm = new WorktreeManager({ repoRoot: process.cwd() });
  await assert.rejects(() => wm.squashMerge('nope1', {}), /verifiedBy/);
  await assert.rejects(() => wm.squashMerge('nope1', { verifiedBy: '  ' }), /verifiedBy/);
});
