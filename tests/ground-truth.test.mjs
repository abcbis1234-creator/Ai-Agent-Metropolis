import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import {
  GROUND_TRUTH_SCHEMA, parseExactJson, loadGroundTruthSuite, promptPacket,
  gradeGroundTruthAnswer, gradeGroundTruthMission, scoreGroundTruthSubmission,
  summarizeGroundTruth, compareGroundTruthSubmissions, auditGroundTruth,
} from '../lib/evaluation/ground-truth.mjs';
import { buildGroundTruthFixtures } from '../scripts/build-ground-truth-fixtures.mjs';

const root = fileURLToPath(new URL('../eval/ground-truth/v1/', import.meta.url));
const cli = fileURLToPath(new URL('../scripts/ground-truth.mjs', import.meta.url));
const exec = promisify(execFile);
const digest = (text) => createHash('sha256').update(text).digest('hex');

test('fixture files are deterministic, versioned, balanced and disjoint', async () => {
  const built = buildGroundTruthFixtures();
  const ids = [], prompts = [];
  for (const split of ['development', 'frozen']) {
    const disk = await readFile(join(root, split + '.json'), 'utf8');
    assert.equal(disk, JSON.stringify(built[split], null, 2) + '\n');
    const all = await loadGroundTruthSuite({ split });
    const answer = await loadGroundTruthSuite({ split, selection: 'answer' });
    assert.equal(all.fixtures.length, 24);
    assert.equal(answer.fixtures.length, 20);
    assert.equal(all.fixtures.filter((f) => f.delivery.kind === 'artifact').length, 4);
    assert.notEqual(all.fixtureSetHash, answer.fixtureSetHash);
    assert.match(all.fixtureSetHash, /^[a-f0-9]{64}$/);
    ids.push(...all.fixtures.map((f) => f.id));
    prompts.push(...all.fixtures.map((f) => f.prompt));
    for (const category of ['arithmetic', 'logic', 'data', 'grounding', 'planning', 'code']) {
      assert.equal(all.fixtures.filter((f) => f.category === category).length, 4);
    }
  }
  assert.equal(new Set(ids).size, 48);
  assert.equal(new Set(prompts).size, 48);
});

test('one known reference answer per category is checked independently of the builder', async () => {
  const suite = await loadGroundTruthSuite();
  const manual = {
    'arithmetic-01': { balance: 82, minimum: 38, maximum: 85 },
    'logic-01': { order: ['Bo', 'Cleo', 'Dara', 'Ari'] },
    'data-01': { rows: [
      { team: 'amber', records: 2, units: 12, cents: 2000 },
      { team: 'cyan', records: 1, units: 6, cents: 1500 },
      { team: 'violet', records: 2, units: 12, cents: 920 },
    ], grandCents: 4420 },
    'grounding-01': { value: 195, sourceId: 'E1-b' },
    'planning-01': { order: ['C', 'D', 'E', 'B', 'F', 'A'], starts: { A: 5, B: 4, C: 0, D: 3, E: 0, F: 4 }, finish: 12 },
    'code-01': { final: 24, history: [22, 13, 17, 16, 24] },
  };
  for (const [id, expected] of Object.entries(manual)) assert.deepEqual(suite.fixtures.find((f) => f.id === id).expected, expected, id);
});

test('fixture hash changes on expected-data revision; overlapping splits fail closed', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ground-truth-fixtures-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const built = buildGroundTruthFixtures();
  const save = async () => {
    for (const split of ['development', 'frozen']) await writeFile(join(dir, split + '.json'), JSON.stringify(built[split]));
  };
  await save();
  const before = await loadGroundTruthSuite({ root: dir });
  built.development.fixtures[0].expected.balance += 1;
  await save();
  assert.notEqual((await loadGroundTruthSuite({ root: dir })).fixtureSetHash, before.fixtureSetHash);
  built.frozen.fixtures[0] = built.development.fixtures[0];
  await save();
  await assert.rejects(loadGroundTruthSuite({ root: dir }), /overlap/);
});

test('strict answer parser accepts valid structured JSON, rejects ambiguity and numeric loss', () => {
  assert.deepEqual(parseExactJson('{"x":1, "list":[-3,0],"s":"x: 2"}'), { x: 1, list: [-3, 0], s: 'x: 2' });
  assert.deepEqual(parseExactJson('```json\n{"x":1}\n```'), { x: 1 });
  assert.throws(() => parseExactJson('```json\n{"x":1}\n```', { allowFence: false }));
  for (const bad of [
    '', 'x {"x":1}', '{"x":1} {"x":2}', '{"x":1', '{"x":1,}', '{"x":1,"x":2}',
    '{"x":1,"\\u0078":2}', '{"v":[{"a":1,"a":2}]}', '{"x":1.0}', '{"x":1e0}', '{"x":9007199254740993}',
    '{"x":1e999}', '{"__proto__":{}}', '["x"]', '{"x":' + '['.repeat(25) + '0' + ']'.repeat(25) + '}',
    '{"x":"' + 'a'.repeat(65536) + '"}',
  ]) assert.throws(() => parseExactJson(bad), bad.slice(0, 100));
});

test('exact grading ignores object key order, not value, type, list order or extra fields', () => {
  const fixture = { id: 'toy', category: 'logic', delivery: { kind: 'answer' }, prompt: 'Return the answer.', expected: { a: 2, b: ['first', 'second'] } };
  assert.equal(gradeGroundTruthAnswer(fixture, '{"b":["first","second"],"a":2}').pass, true);
  for (const wrong of [
    '{"a":3,"b":["first","second"]}', '{"a":"2","b":["first","second"]}',
    '{"a":2,"b":["second","first"]}', '{"a":2,"b":["first","second"],"explanation":"correct"}',
    'Return the answer. {"a":2,"b":["first","second"]}', '{"a":1,"a":2,"b":["first","second"]}',
  ]) assert.equal(gradeGroundTruthAnswer(fixture, wrong).pass, false, wrong);
});

function makeSubmission(suite, label, solve) {
  return {
    schema: GROUND_TRUTH_SCHEMA + '/submission', fixtureSetHash: suite.fixtureSetHash, candidateLabel: label,
    results: suite.fixtures.map((f, index) => ({ fixtureId: f.id, promptHash: digest(f.prompt), answer: solve(f, index) })),
  };
}

test('prompt packets expose neither expected answers nor reference code', async () => {
  const suite = await loadGroundTruthSuite({ selection: 'answer', split: 'frozen' });
  const packet = promptPacket(suite);
  assert.equal(packet.fixtures.length, 20);
  assert.equal(packet.fixtureSetHash, suite.fixtureSetHash);
  assert.ok(packet.fixtures.every((f) => Object.keys(f).sort().join(',') === 'category,delivery,fixtureId,prompt,promptHash'));
  assert.ok(packet.fixtures.every((f) => f.delivery.kind === 'answer' && f.promptHash === digest(f.prompt)));
});

test('external answer scoring requires complete, version-matching, hash-bound submissions', async () => {
  const suite = await loadGroundTruthSuite({ selection: 'answer', split: 'frozen' });
  const valid = makeSubmission(suite, 'synthetic oracle', (f) => JSON.stringify(f.expected));
  const report = scoreGroundTruthSubmission(suite, valid);
  assert.equal(report.correctness.passed, 20);
  assert.equal(report.promotable, false);
  assert.equal(report.completion, null);
  assert.equal(report.byDelivery.artifact.total, 0);
  assert.match(report.provenance, /unverified/);
  const variants = [
    { ...valid, fixtureSetHash: 'invalid' },
    { ...valid, results: valid.results.slice(1) },
    { ...valid, results: [...valid.results.slice(1), valid.results[1]] },
    { ...valid, results: [{ ...valid.results[0], fixtureId: 'orphan' }, ...valid.results.slice(1)] },
    { ...valid, results: [{ ...valid.results[0], promptHash: '0'.repeat(64) }, ...valid.results.slice(1)] },
    { ...valid, results: [{ ...valid.results[0], answer: 42 }, ...valid.results.slice(1)] },
  ];
  for (const bad of variants) assert.throws(() => scoreGroundTruthSubmission(suite, bad));
  const all = await loadGroundTruthSuite({ split: 'frozen' });
  assert.throws(() => scoreGroundTruthSubmission(all, valid), /answer-only/);
});

test('paired comparison regrades both raw submissions and never promotes a candidate', async () => {
  const suite = await loadGroundTruthSuite({ selection: 'answer', split: 'frozen' });
  const before = makeSubmission(suite, 'baseline', (f, i) => i < 10 ? JSON.stringify(f.expected) : '{}');
  const after = makeSubmission(suite, 'candidate', (f, i) => i < 8 || i >= 10 ? JSON.stringify(f.expected) : '{}');
  const comparison = compareGroundTruthSubmissions(suite, before, after);
  assert.deepEqual([comparison.improvements, comparison.regressions, comparison.unchanged], [10, 2, 8]);
  assert.equal(comparison.effect, 0.4);
  assert.equal(comparison.promotable, false);
  assert.throws(() => compareGroundTruthSubmissions(suite, before, { ...after, fixtureSetHash: 'wrong' }));
});

function completedAnswer(answer, before = []) {
  return [...before, { type: 'mission_execution_summary', status: 'no_tools' },
    { type: 'message_end', agentId: 'reviewer', content: answer }, { type: 'done' }];
}

test('mission grader uses only completed final reviewer outputs and rejects draft/partial/error traces', async () => {
  const fixture = (await loadGroundTruthSuite()).fixtures.find((f) => f.delivery.kind === 'answer');
  const correct = JSON.stringify(fixture.expected);
  const grade = (events) => gradeGroundTruthMission(fixture, { runId: 'local-control', events });
  assert.equal((await grade(completedAnswer(correct))).pass, true);
  assert.equal((await grade(completedAnswer('{}', [{ type: 'message_end', agentId: 'reviewer', content: correct }]))).pass, false);
  assert.equal((await grade(completedAnswer(correct).slice(0, -1))).pass, false);
  assert.equal((await grade([{ type: 'message_end', agentId: 'reviewer', content: correct }, { type: 'done' }])).pass, false);
  assert.equal((await grade(completedAnswer(correct, [{ type: 'error' }]))).pass, false);
  assert.equal((await grade(completedAnswer(correct).map((e) => e.type === 'mission_execution_summary' ? { ...e, status: 'partial' } : e))).pass, false);
});

test('summary rejects optimistic completion claims or mismatched fixture results', async () => {
  const suite = await loadGroundTruthSuite({ selection: 'answer' });
  const results = suite.fixtures.map((f) => gradeGroundTruthAnswer(f, JSON.stringify(f.expected), { completion: true }));
  assert.equal(summarizeGroundTruth(suite, results, { mode: 'offline-mock', candidateLabel: 'synthetic' }).correctness.passed, 20);
  assert.throws(() => summarizeGroundTruth(suite, results.slice(1), { mode: 'offline-mock' }));
  assert.throws(() => summarizeGroundTruth(suite, [{ ...results[0], completion: false }, ...results.slice(1)], { mode: 'offline-mock' }));
  assert.throws(() => summarizeGroundTruth(suite, results, { mode: 'external-answer-submission' }));
});

test('all synthetic grader controls classify known positives and wrong answers correctly', async () => {
  const audit = await auditGroundTruth();
  assert.equal(audit.total, 472);
  assert.equal(audit.passed, audit.total);
});

test('isolated real orchestrator writes artifact and detects changed/deleted bytes even with inherited credentials', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ground-truth-isolation-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Fake values only. If .env is loaded or inherited settings are not cleared,
  // the harness must fail its preflight instead of making provider requests.
  await writeFile(join(dir, '.env'), 'OPENAI_API_KEY=fixture-not-a-real-key\nGENESIS_ENABLED=1\n');
  const { stdout } = await exec(process.execPath, [cli, 'runtime-control'], {
    cwd: dir, timeout: 30_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, OPENAI_API_KEY: 'fixture-not-a-real-key', OLLAMA_BASE: 'http://127.0.0.1:9', VILLAGE_SKIP_DOTENV: '0', GENESIS_ENABLED: '1' },
  });
  const report = JSON.parse(stdout);
  assert.equal(report.mode, 'real-runtime-synthetic-control');
  assert.equal(report.promotable, false);
  assert.equal(report.fetchAttempts, 0);
  assert.equal(report.passed, 3);
  assert.equal(report.total, 3);
});
