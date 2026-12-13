// lib/review-council.mjs — Metropolis Review Council (Customer Intelligence).
//
// Central rule: No criticism without evidence. No improvement without
// verification. No success claim without measurement.
//
// Four simulated customers (A: independent developer, B: small team,
// C: technical decision-maker, D: AI researcher) attempt real tasks against
// the repository. Six read-only technical reviewers investigate. A synthesis
// step dedupes and prioritises. Every finding must pass validateFinding():
// problem, observed behaviour, impact, evidence, suggested improvement,
// verification, severity, confidence. Findings without evidence are rejected,
// never reported.
//
// The default probe is deterministic and offline: it checks real artifacts
// (README sections, package scripts, source files, tests) and reports only
// what it observed. Inject `runTask(customer, task, ctx)` to drive the panel
// with live LLM customers instead — observations must still be evidence-backed.
//
// AI-generated customer feedback is simulated evidence, not proof of market
// demand. Real human users must validate findings eventually.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const SEVERITIES = ['critical', 'high', 'medium', 'low'];
export const CUSTOMER_PROFILES = [
  { id: 'A', role: 'Independent developer', objective: 'I want an AI agent that can complete programming tasks without constantly needing my help.', focus: 'onboarding, developer experience, task completion' },
  { id: 'B', role: 'Small software team', objective: 'I want several AI agents to collaborate reliably and share verified capabilities.', focus: 'collaboration, permissions, reliability' },
  { id: 'C', role: 'Technical decision-maker', objective: 'Why should my organisation trust Metropolis instead of using existing agent platforms?', focus: 'differentiation, security, evidence, practical value' },
  { id: 'D', role: 'AI researcher', objective: 'Can this system actually demonstrate that its agents learn and improve?', focus: 'learning architecture, evaluation evidence' },
];

export const REVIEWER_ROLES = [
  { id: 'arch-auditor', role: 'Architecture auditor', focus: 'design flaws and unnecessary complexity' },
  { id: 'sec-auditor', role: 'Security auditor', focus: 'vulnerabilities and unsafe permissions' },
  { id: 'rel-tester', role: 'Reliability tester', focus: 'bugs, failures and concurrency' },
  { id: 'perf-eng', role: 'Performance engineer', focus: 'latency, memory and inference costs' },
  { id: 'doc-rev', role: 'Documentation reviewer', focus: 'missing instructions and confusing explanations' },
  { id: 'comp-analy', role: 'Competitor analyst', focus: 'missing capabilities and differentiation' },
];

export const CORE_TASKS = [
  { id: 'T1', name: 'Understand the instructions', question: 'Could the customer understand the instructions?' },
  { id: 'T2', name: 'Start the application', question: 'Could they start the application?' },
  { id: 'T3', name: 'Citizen completes a small programming task', question: 'Did the citizen complete the task?' },
  { id: 'T4', name: 'Result is correct', question: 'Was the result correct?' },
  { id: 'T5', name: 'Evidence is understandable', question: 'Could they understand the evidence?' },
  { id: 'T6', name: 'Confusion points', question: 'Where did they become confused?' },
  { id: 'T7', name: 'Abandonment triggers', question: 'What would make them abandon the product?' },
];

// --- finding validation: no criticism without evidence -----------------------

export function validateFinding(f = {}) {
  const errors = [];
  if (!f.problem?.trim()) errors.push('problem is required');
  if (!f.observed?.trim()) errors.push('observed behaviour is required');
  if (!f.impact?.trim()) errors.push('impact is required');
  if (!Array.isArray(f.evidence) || f.evidence.length === 0 || f.evidence.some((e) => !String(e).trim())) {
    errors.push('evidence is required (exact file/section/test — no unsupported claims)');
  }
  if (!f.suggestion?.trim()) errors.push('suggested improvement is required');
  if (!f.verification?.trim()) errors.push('verification step is required');
  if (!SEVERITIES.includes(f.severity)) errors.push(`severity must be one of ${SEVERITIES.join('|')}`);
  if (typeof f.confidence !== 'number' || f.confidence < 0 || f.confidence > 1) errors.push('confidence must be a number in [0,1]');
  return { ok: errors.length === 0, errors };
}

export function formatFinding(f) {
  const label = f.severity === 'critical' ? 'Critical usability issue' : `${f.severity} issue`;
  return [
    `**${label} — ${f.title ?? f.problem}**`,
    ``,
    `**Problem:** ${f.problem}`,
    `**Observed behaviour:** ${f.observed}`,
    `**Impact:** ${f.impact}`,
    `**Evidence:** ${(f.evidence ?? []).join('; ')}`,
    `**Suggested improvement:** ${f.suggestion}`,
    `**Verification:** ${f.verification}`,
    `**Confidence:** ${f.confidence} · **Source:** ${f.source ?? 'review-council'}`,
  ].join('\n');
}

// --- deterministic offline probe --------------------------------------------
// Checks real artifacts only. Each check yields an observed pass/fail with a
// file-level evidence pointer; failures become findings, passes become
// task-completion evidence. No scores are invented.

function readPkg(root) {
  try { return JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return null; }
}

export function probeRepository(root = process.cwd()) {
  const checks = [];
  const check = (id, taskId, ok, evidence, detail) => checks.push({ id, taskId, ok, evidence, detail });
  const read = (rel) => { try { return readFileSync(path.join(root, rel), 'utf8'); } catch { return null; } };

  const readme = read('README.md');
  check('readme-quickstart', 'T1', !!readme && /quick start/i.test(readme), ['README.md §Quick Start'], 'README has a Quick Start section');
  check('readme-free-provider', 'T1', !!readme && /groq|openrouter|ollama|gemini/i.test(readme), ['README.md §Get a free API key'], 'README documents a free/local provider path');
  const pkg = readPkg(root);
  check('pkg-start-script', 'T2', !!pkg?.scripts?.start, ['package.json scripts.start'], 'package.json defines a start script');
  check('pkg-smoke-test', 'T3', !!pkg?.scripts?.['smoke-test'], ['package.json scripts.smoke-test'], 'end-to-end smoke test exists');
  check('pkg-test-script', 'T4', !!pkg?.scripts?.test, ['package.json scripts.test'], 'test suite is wired');
  check('citizens-module', 'T3', existsSync(path.join(root, 'lib/citizens.mjs')), ['lib/citizens.mjs'], 'citizen registry module exists');
  check('citizens-test', 'T5', existsSync(path.join(root, 'tests/citizens.test.mjs')), ['tests/citizens.test.mjs'], 'citizen behaviour is test-covered');
  check('security-module', 'T7', existsSync(path.join(root, 'lib/security.mjs')), ['lib/security.mjs'], 'deterministic security gate exists');
  const serverSrc = read('server.mjs') ?? '';
  check('provider-health-route', 'T5', /parts\[1\] === 'providers' && parts\[2\] === 'health'/.test(serverSrc) || serverSrc.includes('/api/providers/health'), ['server.mjs GET /api/providers/health'], 'provider health endpoint exists');
  const councilDoc = read('docs/METROPOLIS_REVIEW_COUNCIL.md');
  check('council-doc', 'T5', !!councilDoc && /No criticism without evidence/.test(councilDoc), ['docs/METROPOLIS_REVIEW_COUNCIL.md'], 'Review Council mandate is documented');
  return checks;
}

// --- the council --------------------------------------------------------------

export class ReviewCouncil {
  constructor({ root = process.cwd(), runTask = null } = {}) {
    this.root = root;
    this.runTask = runTask; // async (customer, task, ctx) => ({ok, observed, evidence[]})
    this.findings = [];
    this.observations = [];
  }

  addFinding(f) {
    const v = validateFinding(f);
    if (!v.ok) return { accepted: false, errors: v.errors };
    this.findings.push(f);
    return { accepted: true };
  }

  // Run every simulated customer against every core task. With no injected
  // runner, observations come from the deterministic repository probe.
  async runCustomerPanel() {
    const probe = probeRepository(this.root);
    const byTask = new Map();
    for (const c of probe) {
      if (!byTask.has(c.taskId)) byTask.set(c.taskId, []);
      byTask.get(c.taskId).push(c);
    }
    for (const customer of CUSTOMER_PROFILES) {
      const tasks = [];
      for (const task of CORE_TASKS) {
        let obs;
        if (this.runTask) {
          obs = await this.runTask(customer, task, { root: this.root });
        } else {
          const related = byTask.get(task.id) ?? [];
          obs = related.length
            ? { ok: related.every((c) => c.ok), probed: true, observed: related.map((c) => `${c.ok ? 'PASS' : 'FAIL'}: ${c.detail}`).join('; '), evidence: related.flatMap((c) => c.evidence) }
            : { ok: false, probed: false, observed: 'not probed offline (needs a live customer runner)', evidence: ['lib/review-council.mjs CORE_TASKS'] };
        }
        tasks.push({ taskId: task.id, question: task.question, ...obs });
        this.observations.push({ customer: customer.id, ...obs, taskId: task.id });
        // Unprobed tasks are probe gaps, not product findings — no criticism
        // without evidence, and no finding manufactured from absence of a probe.
        if (!obs.ok && obs.probed !== false) {
          this.addFinding({
            title: `${task.name} — Customer ${customer.id} (${customer.role})`,
            problem: `Simulated customer could not complete: ${task.name}`,
            observed: `${customer.role}: "${customer.objective}" — ${obs.observed}`,
            impact: `Customer ${customer.id}'s objective (${customer.focus}) is blocked at "${task.name}".`,
            evidence: obs.evidence?.length ? obs.evidence : ['(no evidence supplied — finding would be rejected)'],
            suggestion: `Fix the failing probe(s) for ${task.id} and re-run this panel; document the first-use journey in README if onboarding is the blocker.`,
            verification: 'Repeat the task with a fresh simulated customer (new ReviewCouncil run) and confirm the probe passes.',
            severity: task.id === 'T1' || task.id === 'T2' ? 'high' : 'medium',
            confidence: 0.9,
            source: `customer-${customer.id.toLowerCase()}`,
          });
        }
      }
      customer._lastRun = tasks;
    }
    return CUSTOMER_PROFILES.map((c) => ({ id: c.id, role: c.role, objective: c.objective, focus: c.focus, tasks: c._lastRun }));
  }

  // Synthesis: dedupe by normalised problem, prioritise severity × confidence.
  // Read-only: synthesis never mutates code, capabilities, or approvals.
  synthesize() {
    const sevRank = { critical: 4, high: 3, medium: 2, low: 1 };
    const seen = new Map();
    let duplicatesRemoved = 0;
    for (const f of this.findings) {
      const key = f.problem.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120);
      if (seen.has(key)) { duplicatesRemoved++; continue; }
      seen.set(key, { ...f, score: sevRank[f.severity] * f.confidence });
    }
    const prioritised = [...seen.values()].sort((a, b) => b.score - a.score);
    return { prioritised, duplicatesRemoved, totalFindings: this.findings.length };
  }

  // Improvement-cycle measurement: compare task completion before/after a fix.
  // Success claims require this delta — there is no other way to claim improvement.
  measureImprovement(before, after) {
    const rate = (panel) => {
      const all = panel.flatMap((c) => c.tasks ?? []).filter((t) => t.probed !== false);
      return all.length ? all.filter((t) => t.ok).length / all.length : 0;
    };
    const b = rate(before); const a = rate(after);
    return {
      before: Number(b.toFixed(4)), after: Number(a.toFixed(4)),
      delta: Number((a - b).toFixed(4)),
      improved: a > b,
      note: a > b ? 'task completion improved under measurement' : 'no measured improvement — do not claim success',
    };
  }

  async report() {
    const customers = await this.runCustomerPanel();
    const { prioritised, duplicatesRemoved } = this.synthesize();
    const all = customers.flatMap((c) => c.tasks).filter((t) => t.probed !== false);
    return {
      generatedAt: new Date().toISOString(),
      simulated: true,
      disclaimer: 'AI-generated customer feedback is simulated evidence, not proof of actual market demand. Real human users must validate findings.',
      rule: 'No criticism without evidence. No improvement without verification. No success claim without measurement.',
      customers,
      reviewers: REVIEWER_ROLES,
      findings: prioritised,
      duplicatesRemoved,
      metrics: {
        taskCompletionRate: all.length ? Number((all.filter((t) => t.ok).length / all.length).toFixed(4)) : 0,
        tasksAttempted: all.length,
        findingsAccepted: prioritised.length,
        findingsRejected: this.findings.length - prioritised.length - duplicatesRemoved,
      },
      markdown: prioritised.map(formatFinding).join('\n\n'),
    };
  }
}

export default ReviewCouncil;
