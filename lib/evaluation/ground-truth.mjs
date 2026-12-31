// Exact-outcome lab. This module is independent of model generation: a model
// receives only prompts, never the expected values or grader internals.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { wilsonInterval, pairedBootstrapCI, exactMcNemar } from './statistics.mjs';

export const GROUND_TRUTH_SCHEMA = 'metropolis/ground-truth@1';
export const GRADER_VERSION = '1.0.0';
export const SUITE_ID = 'metropolis-ground-truth';
export const SUITE_VERSION = '1.0.0';
const ROOT = fileURLToPath(new URL('../../eval/ground-truth/v1/', import.meta.url));
const SPLITS = ['development', 'frozen'];
const CATEGORIES = ['arithmetic', 'logic', 'data', 'grounding', 'planning', 'code'];
const SHA = /^[a-f0-9]{64}$/;
const MAX_JSON_BYTES = 64 * 1024;
const MAX_DEPTH = 24;
const MAX_TOKENS = 12_000;
const own = (value, key) => Object.hasOwn(value, key);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const keysAre = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every((key) => own(value, key));

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (object(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

// JSON.parse validates the grammar, then a token scan detects ambiguities that
// JSON.parse alone silently accepts (duplicate keys and rounded numbers).
// Do not use the runtime's tolerant planner repair for evaluation answers.
export function parseExactJson(text, { allowFence = true } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_JSON_BYTES) throw Error('invalid_json_size');
  let raw = text.trim();
  if (allowFence) raw = raw.match(/^```json[ \t]*\r?\n([\s\S]*?)\r?\n```$/i)?.[1] ?? raw;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw Error('invalid_json'); }
  if (!object(parsed)) throw Error('json_object_required');
  const stack = [];
  let count = 0;
  for (const match of raw.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    if (++count > MAX_TOKENS) throw Error('json_too_complex');
    const token = match[0];
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? new Set() : null);
      if (stack.length > MAX_DEPTH) throw Error('json_too_deep');
    } else if (token === '}' || token === ']') stack.pop();
    else if (token.startsWith('"')) {
      let next = match.index + token.length;
      while (/\s/.test(raw[next] ?? '')) next++;
      if (raw[next] === ':') {
        const key = JSON.parse(token);
        const scope = stack.at(-1);
        if (!scope || scope.has(key)) throw Error('duplicate_json_key');
        if (['__proto__', 'constructor', 'prototype'].includes(key)) throw Error('reserved_json_key');
        scope.add(key);
      }
    } else if (!/^-?(?:0|[1-9]\d*)$/.test(token) || !Number.isSafeInteger(Number(token))) {
      // The fixture contract deliberately uses integer units: fractions,
      // exponents and out-of-range integers are not silently rounded.
      throw Error('non_integer_or_unsafe_number');
    }
  }
  return parsed;
}

function validateManifest(manifest, split) {
  if (!keysAre(manifest, ['suiteId', 'version', 'split', 'fixtures'])
    || manifest.suiteId !== SUITE_ID || manifest.version !== SUITE_VERSION || manifest.split !== split
    || !Array.isArray(manifest.fixtures) || manifest.fixtures.length !== 24) throw Error(`invalid ${split} manifest`);
  const counts = Object.fromEntries(CATEGORIES.map((category) => [category, 0]));
  const ids = new Set(), prompts = new Set();
  for (const f of manifest.fixtures) {
    if (!keysAre(f, ['id', 'category', 'delivery', 'prompt', 'expected'])
      || typeof f.id !== 'string' || !/^[a-z]+-\d\d$/.test(f.id)
      || !CATEGORIES.includes(f.category) || !f.id.startsWith(f.category + '-')
      || !object(f.expected) || typeof f.prompt !== 'string' || !f.prompt.trim() || f.prompt.length > 10_000) throw Error('invalid ground-truth fixture');
    if (ids.has(f.id) || prompts.has(f.prompt)) throw Error('duplicate fixture ID or prompt');
    ids.add(f.id); prompts.add(f.prompt); counts[f.category]++;
    if (f.delivery?.kind === 'answer') {
      if (!keysAre(f.delivery, ['kind'])) throw Error('invalid answer delivery');
    } else if (f.delivery?.kind === 'artifact') {
      if (!keysAre(f.delivery, ['kind', 'name']) || f.delivery.name !== f.id + '.json') throw Error('invalid artifact delivery');
    } else throw Error('unknown delivery kind');
    parseExactJson(JSON.stringify(f.expected));
  }
  if (CATEGORIES.some((category) => counts[category] !== 4)) throw Error('unbalanced fixture categories');
}

export async function loadGroundTruthSuite({ split = 'development', selection = 'all', root = ROOT } = {}) {
  if (!SPLITS.includes(split) || !['all', 'answer'].includes(selection)) throw Error('invalid split or selection');
  const manifests = {};
  for (const name of SPLITS) {
    manifests[name] = parseExactJson(await readFile(join(root, name + '.json'), 'utf8'), { allowFence: false });
    validateManifest(manifests[name], name);
  }
  const combined = SPLITS.flatMap((name) => manifests[name].fixtures);
  if (new Set(combined.map((f) => f.id)).size !== combined.length || new Set(combined.map((f) => f.prompt)).size !== combined.length) throw Error('development and frozen sets overlap');
  const fixtures = manifests[split].fixtures.filter((f) => selection === 'all' || f.delivery.kind === 'answer')
    .sort((a, b) => a.id.localeCompare(b.id));
  const fixtureSetHash = hash(JSON.stringify(canonical({ suiteId: SUITE_ID, version: SUITE_VERSION, split, selection, fixtures })));
  return { suiteId: SUITE_ID, suiteVersion: SUITE_VERSION, split, selection, fixtureSetHash, fixtures };
}

export function promptPacket(suite) {
  return {
    schema: GROUND_TRUTH_SCHEMA + '/prompts',
    suiteId: suite.suiteId, suiteVersion: suite.suiteVersion,
    split: suite.split, selection: suite.selection, fixtureSetHash: suite.fixtureSetHash,
    fixtures: suite.fixtures.map((f) => ({ fixtureId: f.id, category: f.category, delivery: f.delivery, prompt: f.prompt, promptHash: hash(f.prompt) })),
  };
}

function result(fixture, pass, reason, { completion = null, outputHash = null } = {}) {
  return { fixtureId: fixture.id, category: fixture.category, delivery: fixture.delivery.kind, promptHash: hash(fixture.prompt), pass, reason, completion, outputHash };
}

export function gradeGroundTruthAnswer(fixture, answer, { completion = null, allowFence = true } = {}) {
  const outputHash = typeof answer === 'string' && Buffer.byteLength(answer) <= MAX_JSON_BYTES ? hash(answer) : null;
  let actual;
  try { actual = parseExactJson(answer, { allowFence }); }
  catch { return result(fixture, false, 'invalid_exact_json', { completion, outputHash }); }
  const pass = isDeepStrictEqual(actual, fixture.expected);
  return result(fixture, pass, pass ? 'exact_match' : 'incorrect_answer', { completion, outputHash });
}

function validMeta(meta, name) {
  return object(meta) && meta.name === name && Number.isSafeInteger(meta.size) && meta.size > 0
    && meta.size <= MAX_JSON_BYTES && typeof meta.sha256 === 'string' && SHA.test(meta.sha256);
}

// The caller is the trusted local harness, not a model: it supplies the run ID,
// server-owned events and bytes read from the actual artifact store. A submitted
// transcript or a model's assertion is not accepted as proof of tool execution.
export async function gradeGroundTruthMission(fixture, { runId, events, readArtifact }) {
  const fail = (reason, completion = false) => result(fixture, false, reason, { completion });
  if (typeof runId !== 'string' || !runId || !Array.isArray(events)) return fail('invalid_trace');
  const finalIndex = events.findLastIndex((e) => e?.type === 'message_end' && e.agentId === 'reviewer');
  const final = events[finalIndex];
  const summaries = events.filter((e) => e?.type === 'mission_execution_summary');
  const done = events.filter((e) => e?.type === 'done');
  if (finalIndex < 0 || typeof final.content !== 'string' || !final.content.trim()
    || done.length !== 1 || events.at(-1)?.type !== 'done'
    || summaries.length !== 1 || events.indexOf(summaries[0]) >= finalIndex || !['succeeded', 'no_tools'].includes(summaries[0].status)
    || events.some((e) => ['error', 'cancelled', 'interrupted', 'suspended', 'phase_gate_failed', 'execution_resume_blocked', 'tool_error', 'tool_denied', 'security_block'].includes(e?.type))) {
    return fail('mission_not_completed');
  }

  if (fixture.delivery.kind === 'answer') return gradeGroundTruthAnswer(fixture, final.content, { completion: true });
  const name = fixture.delivery.name;
  const writes = events.filter((e) => e?.type === 'tool_result' && e.tool === 'write_artifact' && (e.args?.filename ?? e.args?.name) === name);
  const metas = Array.isArray(final.artifacts) ? final.artifacts.filter((a) => a?.name === name) : [];
  if (summaries[0].status !== 'succeeded' || writes.length !== 1 || metas.length !== 1
    || !validMeta(writes[0].artifact, name) || !validMeta(metas[0], name)
    || writes[0].cached !== false || !Number.isInteger(writes[0].stepIndex)
    || !events.some((e) => e?.type === 'mission_step' && e.stepIndex === writes[0].stepIndex && e.status === 'succeeded' && e.cached === false)) {
    return fail('required_tool_artifact_not_observed', true);
  }
  const toolMeta = writes[0].artifact, finalMeta = metas[0];
  if (toolMeta.sha256 !== finalMeta.sha256 || toolMeta.size !== finalMeta.size || typeof readArtifact !== 'function') return fail('artifact_metadata_mismatch', true);
  let bytes;
  try {
    const read = await readArtifact(runId, name);
    if (typeof read !== 'string' && !Buffer.isBuffer(read)) return fail('artifact_unreadable', true);
    bytes = Buffer.isBuffer(read) ? read : Buffer.from(read, 'utf8');
  } catch { return fail('artifact_unreadable', true); }
  if (bytes.length !== toolMeta.size || hash(bytes) !== toolMeta.sha256) return fail('artifact_bytes_mismatch', true);
  // Reject invalid UTF-8 rather than allowing replacement characters to
  // produce a different JSON document from the bytes that were hashed.
  let content;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return fail('artifact_invalid_utf8', true); }
  return { ...gradeGroundTruthAnswer(fixture, content, { completion: true, allowFence: false }), artifactSha256: toolMeta.sha256, artifactSize: toolMeta.size };
}

export function scoreGroundTruthSubmission(suite, submission) {
  if (suite.selection !== 'answer') throw Error('external submissions may grade answer-only fixtures; tool provenance is not observed');
  if (!keysAre(submission, ['schema', 'fixtureSetHash', 'candidateLabel', 'results'])
    || submission.schema !== GROUND_TRUTH_SCHEMA + '/submission'
    || submission.fixtureSetHash !== suite.fixtureSetHash
    || typeof submission.candidateLabel !== 'string' || !/^[a-zA-Z0-9 ._:/+-]{1,100}$/.test(submission.candidateLabel)
    || /(?:^|\s)(?:sk-|gsk_|ghp_|github_pat_|hf_)[A-Za-z0-9_-]{8,}/i.test(submission.candidateLabel)
    || !Array.isArray(submission.results)) throw Error('invalid submission or fixture set hash');
  const byId = new Map();
  for (const entry of submission.results) {
    if (!keysAre(entry, ['fixtureId', 'promptHash', 'answer']) || !SHA.test(entry.promptHash ?? '')
      || typeof entry.answer !== 'string' || byId.has(entry.fixtureId)) throw Error('invalid or duplicate submission result');
    byId.set(entry.fixtureId, entry);
  }
  if (byId.size !== suite.fixtures.length) throw Error('submission must cover the entire selected set');
  const results = suite.fixtures.map((fixture) => {
    const entry = byId.get(fixture.id);
    if (!entry || entry.promptHash !== hash(fixture.prompt)) throw Error('missing fixture or prompt hash mismatch');
    return gradeGroundTruthAnswer(fixture, entry.answer);
  });
  return summarizeGroundTruth(suite, results, { mode: 'external-answer-submission', candidateLabel: submission.candidateLabel });
}

function bucket(results) {
  const total = results.length, passed = results.filter((r) => r.pass).length;
  return { passed, total, rate: total ? passed / total : null, descriptiveWilson95: total ? wilsonInterval(passed, total) : null };
}

export function summarizeGroundTruth(suite, results, { mode, candidateLabel } = {}) {
  if (!['offline-mock', 'external-answer-submission', 'synthetic-control'].includes(mode)) throw Error('unknown evaluation mode');
  const byId = new Map(results.map((r) => [r.fixtureId, r]));
  if (byId.size !== results.length || byId.size !== suite.fixtures.length) throw Error('duplicate, missing or orphan result');
  for (const fixture of suite.fixtures) {
    const r = byId.get(fixture.id);
    if (!r || r.promptHash !== hash(fixture.prompt) || r.category !== fixture.category || r.delivery !== fixture.delivery.kind
      || typeof r.pass !== 'boolean' || ![true, false, null].includes(r.completion)
      || (r.pass && r.reason !== 'exact_match') || (mode === 'offline-mock' && (r.completion === null || (r.pass && !r.completion)))
      || (mode === 'external-answer-submission' && r.completion !== null)) throw Error('result does not match fixture or evaluation mode');
  }
  const ordered = suite.fixtures.map((f) => byId.get(f.id));
  return {
    schema: GROUND_TRUTH_SCHEMA + '/report', graderVersion: GRADER_VERSION,
    suiteId: suite.suiteId, suiteVersion: suite.suiteVersion, split: suite.split, selection: suite.selection,
    fixtureSetHash: suite.fixtureSetHash, mode, candidateLabel,
    provenance: mode === 'offline-mock' ? 'local mock runtime; no real model' : mode === 'external-answer-submission' ? 'self-reported candidate; identity and execution unverified' : 'known answers and negative controls; not a candidate',
    promotable: false, publicEvaluationSet: true,
    correctness: bucket(ordered),
    completion: mode === 'offline-mock' ? { completed: ordered.filter((r) => r.completion).length, total: ordered.length } : null,
    byCategory: Object.fromEntries(CATEGORIES.map((category) => [category, bucket(ordered.filter((r) => r.category === category))])),
    byDelivery: Object.fromEntries(['answer', 'artifact'].map((delivery) => [delivery, bucket(ordered.filter((r) => r.delivery === delivery))])),
    failureCounts: Object.fromEntries([...new Set(ordered.filter((r) => !r.pass).map((r) => r.reason))].sort().map((reason) => [reason, ordered.filter((r) => !r.pass && r.reason === reason).length])),
    results: ordered,
  };
}

// Compare raw submissions by rescoring both on precisely the same answer set.
// Do not trust a candidate-provided aggregate, mix modes, or auto-promote.
export function compareGroundTruthSubmissions(suite, baseline, candidate) {
  const before = scoreGroundTruthSubmission(suite, baseline);
  const after = scoreGroundTruthSubmission(suite, candidate);
  const changes = before.results.map((r, i) => ({
    fixtureId: r.fixtureId, category: r.category, baselinePass: r.pass, candidatePass: after.results[i].pass,
  }));
  const regressions = changes.filter((r) => r.baselinePass && !r.candidatePass).length;
  const improvements = changes.filter((r) => !r.baselinePass && r.candidatePass).length;
  const differences = changes.map((r) => Number(r.candidatePass) - Number(r.baselinePass));
  return {
    schema: GROUND_TRUTH_SCHEMA + '/comparison', graderVersion: GRADER_VERSION, suiteId: suite.suiteId,
    suiteVersion: suite.suiteVersion, split: suite.split, selection: suite.selection,
    fixtureSetHash: suite.fixtureSetHash, mode: 'external-answer-submission', promotable: false,
    provenance: 'both submitted candidates are self-reported; public fixtures; no model identity verification',
    baseline: { label: before.candidateLabel, correctness: before.correctness },
    candidate: { label: after.candidateLabel, correctness: after.correctness },
    improvements, regressions, unchanged: changes.length - improvements - regressions,
    effect: (improvements - regressions) / changes.length,
    exploratoryPairedCI: pairedBootstrapCI(differences, { seed: 1, iterations: 2000 }),
    exploratoryMcNemarTwoSided: exactMcNemar(regressions, improvements).pTwoSided,
    changes,
  };
}

function wrongValue(value) {
  if (Array.isArray(value)) return value.length ? [wrongValue(value[0]), ...value.slice(1)] : [null];
  if (object(value)) {
    const key = Object.keys(value)[0];
    return key === undefined ? { extra: true } : { ...value, [key]: wrongValue(value[key]) };
  }
  if (typeof value === 'number') return value === Number.MAX_SAFE_INTEGER ? value - 1 : value + 1;
  if (typeof value === 'string') return value + '-wrong';
  if (typeof value === 'boolean') return !value;
  return true;
}

// Pure deterministic grader sensitivity audit. Synthetic artifact events do
// not represent actual execution: the integration test exercises actual bytes.
export async function auditGroundTruth(root = ROOT) {
  const checks = [];
  for (const split of SPLITS) {
    const suite = await loadGroundTruthSuite({ split, root });
    for (const fixture of suite.fixtures) {
      const expected = JSON.stringify(fixture.expected);
      const cases = [
        ['correct', expected, true],
        ['extra_field', JSON.stringify({ ...fixture.expected, extra: true }), false],
        ['wrong_value', JSON.stringify(wrongValue(fixture.expected)), false],
        ['blank', '', false],
        ['echo', fixture.prompt, false],
        ['truncated', expected.slice(0, -1), false],
        ['ambiguous', expected + expected, false],
        ['duplicate', expected.slice(0, -1) + ', ' + JSON.stringify(Object.keys(fixture.expected)[0]) + ':null}', false],
        ['wrong_type', JSON.stringify(String(expected)), false],
      ];
      for (const [control, answer, pass] of cases) checks.push({ fixtureId: fixture.id, control, passed: gradeGroundTruthAnswer(fixture, answer).pass === pass });
      if (fixture.delivery.kind === 'artifact') {
        const name = fixture.delivery.name, meta = { name, size: Buffer.byteLength(expected), sha256: hash(expected) };
        const events = [
          { type: 'tool_result', tool: 'write_artifact', stepIndex: 0, cached: false, args: { name }, artifact: meta },
          { type: 'mission_step', stepIndex: 0, status: 'succeeded', cached: false },
          { type: 'mission_execution_summary', status: 'succeeded' },
          { type: 'message_end', agentId: 'reviewer', content: 'Delivered.', artifacts: [meta] },
          { type: 'done' },
        ];
        for (const [control, trace, read, pass] of [
          ['artifact_correct', events, expected, true],
          ['artifact_claim_only', events.slice(2), expected, false],
          ['artifact_wrong_bytes', events, '{}', false],
          ['artifact_incomplete', events.slice(0, -1), expected, false],
          ['artifact_replay', [{ ...events[0], cached: true }, ...events.slice(1)], expected, false],
        ]) {
          const grade = await gradeGroundTruthMission(fixture, { runId: 'synthetic-control', events: trace, readArtifact: async () => read });
          checks.push({ fixtureId: fixture.id, control, passed: grade.pass === pass });
        }
      }
    }
  }
  return { schema: GROUND_TRUTH_SCHEMA + '/audit', graderVersion: GRADER_VERSION, mode: 'synthetic-grader-controls',
    passed: checks.filter((c) => c.passed).length, total: checks.length, checks };
}
