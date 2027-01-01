import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileProgram, ProgramError } from '../lib/academy/mini-python.mjs';
import * as curriculum from '../lib/academy/program-construction.mjs';
import { Academy } from '../lib/academy/index.mjs';
import { Store } from '../lib/store.mjs';
import { createApp } from '../server.mjs';
import { mockManagedGroq, MODEL } from './helpers/mock-managed-groq.mjs';

const OWNER = 'program-owner', CID = 'builder', CURRICULUM = 'program-construction';
const answer = body => JSON.stringify({ body });
function solution(topic, transfer) {
  const predicate = 'v >= threshold';
  if (topic === 'program-branch') return [
    'if value < limit:', '    return limit - value',
    ...(transfer ? ['if value % 2 != 0:', '    return value - bonus'] : []),
    'return value + bonus',
  ].join('\n');
  if (topic === 'program-count') return [
    'count = 0', 'for v in values:', '    if ' + predicate + (transfer ? ' and v % 2 != 0' : '') + ':',
    '        count = count + 1', 'return count',
  ].join('\n');
  if (topic === 'program-total') return [
    'total = 0', 'for v in values:', '    if ' + predicate + ':',
    '        total = total + ' + (transfer ? '2 * v' : 'v'),
    ...(transfer ? ['    else:', '        total = total - 1'] : []), 'return total',
  ].join('\n');
  if (topic === 'program-longest') return [
    'best = 0', 'current = 0', 'for v in values:', '    if ' + predicate + (transfer ? ' and v % 2 == 0' : '') + ':',
    '        current = current + 1', '        if current > best:', '            best = current',
    '    else:', '        current = 0', 'return best',
  ].join('\n');
  throw Error('unknown fixture');
}

async function setup(t, backend = 'json') {
  const dir = await mkdtemp(join(tmpdir(), 'program-construction-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'state.' + backend));
  t.after(() => store.close());
  await store.load();
  await store.registerCitizen({ id: CID, name: 'Ada', owner: OWNER, role: 'builder', skills: {} });
  return { store, academy: new Academy(store) };
}

test('interpreter handles Python integer semantics, precedence, boolean short circuit and nested control flow', () => {
  const fixtures = [
    ['return 2 + 3 * 4', {}, 14],
    ['return (2 + 3) * 4', {}, 20],
    ['return -7 // 3', {}, -3],
    ['return -7 % 3', {}, 2],
    ['return 7 % -3', {}, -2],
    ['return -9 // -2', {}, 4],
    ['return -0', {}, 0],
    ['if not 2 < 3 or True and 3 == 3:\n    return 7\nelse:\n    return 1', {}, 7],
    ['if False and 1 // 0 == 0:\n    return 2\nreturn 1', {}, 1],
    ['if True or missing == 0:\n    return 3\nreturn 1', {}, 3],
    ['if len(values) == 0:\n    return 0\nfor v in values:\n    if v < 0:\n        return v\nreturn 5', { values: [9,-2,-5] }, -2],
    ['if len(values) == 0:\n    return 0\nreturn 5', { values: [] }, 0],
    ['total = 0\nfor v in values:\n    if v >= threshold:\n        total = total + v\nreturn total', { values: [0,-5,3], threshold: -1 }, 3],
  ];
  for (const [body, inputs, expected] of fixtures) assert.equal(compileProgram(body)(inputs), expected, body);
  const input = { values: [1,2,3], threshold: 1 };
  const clean = compileProgram('total = 0\nfor v in values:\n    total = total + v\nreturn total');
  assert.equal(clean(input), 6);
  assert.equal(clean(input), 6);
  assert.deepEqual(input.values, [1,2,3]);
});

test('entire source is parsed before execution; every route to host access or unsupported syntax is rejected', () => {
  const invalid = [
    'import os\nreturn 0', 'return __import__("os")', 'return process.env', 'return values[0]',
    'return len(values).__class__', 'return eval(1)', 'return fetch(1)', 'return new Function(1)',
    'return 1; return 2', 'return 1 # comment', 'return "secret"', 'return 2 / 3',
    'return 1 < 2 < 3', 'return 01', 'return 1000000001', 'return 1e2',
    'return 1\nwhile True:\n    return 0', 'if False:\n    import os\nreturn 0',
    'if True:\n\treturn 1', 'if True:\n  return 1', 'if True:\nreturn 0',
    'else:\n    return 1', 'return 1\n    return 2', 'def f():\n    return 1',
    'a = 1\nif True:\n    else:\n        return 2', 'return len(values, values)', 'return a.__proto__',
    'return 1\u0000', 'return \uff11', 'return 1\n' + 'x = 0\n'.repeat(32),
    'x = ' + '1 + '.repeat(60) + '1\nreturn 0', ' '.repeat(1601) + 'return 0',
    'for v in values:\n    for w in values:\n        for x in values:\n            if True:\n                return 1',
  ];
  for (const body of invalid) assert.throws(() => compileProgram(body), ProgramError, body);
});

test('typed execution fails closed on invalid values, missing returns, unsafe magnitudes and exhausted step budgets', () => {
  const faulty = [
    ['return missing', {}, 'undefined_variable'],
    ['return True', {}, 'integer_limit_or_type'],
    ['return len(1)', {}, 'list_required'],
    ['if 1:\n    return 0\nreturn 2', {}, 'boolean_required'],
    ['return 0 // 0', {}, 'division_by_zero'],
    ['return 3 % 0', {}, 'division_by_zero'],
    ['return 1000000000 * 1000000000', {}, 'integer_limit_or_type'],
    ['return 1000000000 + 1', {}, 'integer_limit_or_type'],
    ['return 1 + True', {}, 'integer_limit_or_type'],
    ['return values', { values: [1] }, 'integer_limit_or_type'],
    ['if False:\n    return 1', {}, 'missing_return'],
    ['for v in 1:\n    return v', {}, 'list_required'],
    ['for v in values:\n    for w in values:\n        for x in values:\n            total = 1\nreturn 0', { values: Array(16).fill(1) }, 'step_limit'],
    ['return len(values)', { values: Array(17).fill(1) }, 'invalid_input'],
    ['return 0', { values: [NaN] }, 'integer_limit_or_type'],
  ];
  for (const [body, inputs, code] of faulty) assert.throws(() => compileProgram(body)(inputs), { code }, body);
});

test('all four construction topics grade correct programs across 1,536 generated case evaluations; no hard-coded output can pass', () => {
  for (const { id } of curriculum.TOPICS) {
    const hashes = new Set();
    for (let seq = 1; seq <= 24; seq++) {
      const phase = ['diagnostic', 'practice', 'transfer'][seq % 3];
      const q = curriculum.makeQuestion(id, phase, seq);
      assert.equal(q.data.cases.length, 16);
      assert.equal(new Set(q.data.cases.map(JSON.stringify)).size, 16);
      assert(!hashes.has(q.promptHash)); hashes.add(q.promptHash);
      assert.equal(q.prompt.includes('Guiding question:'), phase === 'practice');
      for (const hidden of q.data.cases.slice(2)) assert(!q.prompt.includes(JSON.stringify(hidden)));
      const verdict = curriculum.gradeQuestion(q, answer(solution(id, phase === 'transfer')));
      assert.deepEqual(verdict, { pass: true, reason: 'all_cases_passed', publicPassed: 2, publicTotal: 2, hiddenPassed: 14, hiddenTotal: 14 });
      const publicOnly = 'return ' + curriculum.expectedOutput(id, q.data.transfer, q.data.cases[0]);
      const failed = curriculum.gradeQuestion(q, answer(publicOnly));
      assert.equal(failed.pass, false);
      assert(failed.hiddenPassed < 14 || failed.publicPassed < 2);
    }
  }
});

test('multiple equivalent source implementations pass, shortcuts and malformed program answers fail', () => {
  const q = curriculum.makeQuestion('program-branch', 'diagnostic', 1);
  const alternative = 'result = limit - value\nif value >= limit:\n    result = value + bonus\nreturn result';
  assert.equal(curriculum.gradeQuestion(q, answer(alternative)).pass, true);
  const longest = curriculum.makeQuestion('program-longest', 'diagnostic', 1);
  assert.equal(curriculum.gradeQuestion(longest, answer(solution('program-count', false))).pass, false);
  for (const raw of ['{}', '{"body":3}', '{"body":"return 0","score":16}', '{"body":"return 0","body":"return 1"}']) {
    assert.equal(curriculum.gradeQuestion(q, raw).reason, 'invalid_exact_json');
  }
  assert.equal(curriculum.gradeQuestion(q, answer('return process.env')).reason, 'invalid_program');
  assert.equal(curriculum.gradeQuestion(q, answer('return 0 // 0')).reason, 'program_runtime_error');
  assert.equal(curriculum.gradeQuestion(q, answer('return 100')).reason, 'incorrect_output');
  assert.equal(curriculum.expectedOutput('program-longest', true, { values: [2,4,1,6,8,10,1,2], threshold: 0 }), 3);
  assert.equal(curriculum.expectedOutput('program-count', true, { values: [-5,-4,-3,0,1], threshold: -4 }), 2);
  assert.equal(curriculum.expectedOutput('program-total', true, { values: [-5,-2,0,3], threshold: -2 }), 1);
});

test('optional CPython cross-check of repository-authored solution programs (not learner code)', t => {
  const probe = spawnSync('python3', ['-I', '-c', 'import sys; assert sys.version_info.major == 3'], { timeout: 5000 });
  if (probe.error?.code === 'ENOENT') return t.skip('optional Python 3 interpreter unavailable');
  assert.equal(probe.status, 0, probe.stderr?.toString());
  const rows = [];
  for (const { id } of curriculum.TOPICS) for (const phase of ['diagnostic', 'transfer']) for (let seq = 1; seq <= 6; seq++) {
    const q = curriculum.makeQuestion(id, phase, seq);
    const body = solution(id, phase === 'transfer');
    const run = compileProgram(body);
    for (const input of q.data.cases) {
      rows.push({ body, input, output: run(input), expected: curriculum.expectedOutput(id, q.data.transfer, input) });
    }
  }
  const py = spawnSync('python3', ['-I', '-c', [
    'import json, sys',
    'for row in json.load(sys.stdin):',
    '    params = ", ".join(row["input"].keys())',
    '    code = "def solve(" + params + "):\\n" + "\\n".join("    " + line for line in row["body"].splitlines())',
    '    namespace = {}',
    '    exec(code, namespace)',
    '    actual = namespace["solve"](**row["input"])',
    '    if type(actual) is not int or actual != row["expected"] or actual != row["output"]:',
    '        raise AssertionError((row["input"], actual, row["output"], row["expected"]))',
    'print("ok")',
  ].join('\n')], { input: JSON.stringify(rows), encoding: 'utf8', timeout: 10000, maxBuffer: 65536 });
  assert.equal(rows.length, 768);
  assert.equal(py.status, 0, py.stderr || py.error?.message);
  assert.equal(py.stdout.trim(), 'ok');
});

for (const backend of ['json', 'sqlite']) {
  test('construction persists, adapts, resumes and isolates earlier curricula and model track: ' + backend, async t => {
    const { store, academy } = await setup(t, backend);
    const older = await academy.start(OWNER, CID, 'python-variables');
    const overview = await academy.overview(OWNER, CID, 'manual', CURRICULUM);
    const TOPIC = 'program-total';
    assert.equal(overview.topics.length, 4);
    assert(overview.topics.every(x => x.submissionFormat === 'program_body'));
    const first = await academy.start(OWNER, CID, TOPIC);
    assert(!Object.hasOwn(first.question, 'data'));
    assert.equal((await academy.submit(OWNER, CID, TOPIC, first.question.id, answer('return 0'))).progress.practiceLevel, 1);
    const next = await academy.start(OWNER, CID, TOPIC);
    assert.match(next.question.prompt, /Guiding question:/);
    await store.close();
    const reopened = new Store(store.path);
    t.after(() => reopened.close());
    await reopened.load();
    const resumed = new Academy(reopened);
    assert.deepEqual((await resumed.start(OWNER, CID, TOPIC)).question, next.question);
    assert.deepEqual((await resumed.start(OWNER, CID, 'python-variables')).question, older.question);
    const otherTrack = await resumed.start(OWNER, CID, TOPIC, 'model');
    assert.equal(otherTrack.attempts, 0);
    await assert.rejects(resumed.start('other', CID, TOPIC), { status: 404 });
    await assert.rejects(resumed.submit(OWNER, CID, TOPIC, older.question.id, answer('return 0')), { status: 409 });
    for (const level of [2,4,5]) {
      const q = await resumed.start(OWNER, CID, TOPIC);
      const raw = answer(solution(TOPIC, q.question.phase === 'transfer'));
      const r = await resumed.submit(OWNER, CID, TOPIC, q.question.id, raw);
      assert.equal(r.result.hiddenPassed, 14);
      assert.equal(r.result.graderVersion, curriculum.GRADER_VERSION);
      assert.equal(r.progress.practiceLevel, level);
      assert.equal(r.progress.certification, 'not_assessed');
      assert.equal((await resumed.submit(OWNER, CID, TOPIC, q.question.id, raw)).replay, true);
    }
    const progress = await resumed.start(OWNER, CID, TOPIC);
    assert.equal(progress.question, null);
    assert.equal(progress.phase, 'practice_complete');
    assert.equal((await resumed.start(OWNER, CID, TOPIC, 'model')).attempts, 0);
    assert(!JSON.stringify(reopened.getAcademyProgress(CID, TOPIC)).includes('"body":'));
    assert.deepEqual(reopened.getCitizen(CID).skills, {});
    assert.deepEqual(reopened.listCompetenceAssessments(), []);
  });
}

test('HTTP and governed model track submit real JSON program body; unpublished cases remain server-side', async t => {
  const { store } = await setup(t);
  const { server } = await createApp({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = base + '/api/citizens/' + CID + '/academy';
  const fetchReal = globalThis.fetch;
  const TOPIC = 'program-count';
  let calls = 0;
  mockManagedGroq(t, (_, init) => {
    calls++;
    const req = JSON.parse(init.body);
    const q = store.getAcademyProgress(CID, TOPIC, 'model').pending;
    assert.equal(req.messages[1].content, q.prompt);
    assert.equal(req.tools, undefined);
    for (const hidden of q.data.cases.slice(2)) assert(!JSON.stringify(req.messages).includes(JSON.stringify(hidden)));
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: answer(solution(TOPIC, false)) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const get = path => fetchReal(url + path, { headers: { 'x-village-user': OWNER } });
  const post = (path, body, owner = OWNER) => fetchReal(url + path, { method: 'POST', headers: { 'x-village-user': owner, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const html = await (await fetchReal(base + '/academy.html')).text();
  assert.match(html, /value="program-construction"/);
  assert.match(html, /id="answer-label"/);
  assert.equal((await (await get('?curriculum=' + CURRICULUM)).json()).topics.length, 4);
  const q = await (await post('/model/' + TOPIC + '/start', {})).json();
  assert(!Object.hasOwn(q.question, 'data'));
  assert.equal(calls, 0);
  assert.equal((await post('/model/' + TOPIC + '/attempt', { questionId: q.question.id }, 'other')).status, 404);
  assert.equal((await post('/model/' + TOPIC + '/attempt', { questionId: q.question.id, body: 'return 0' })).status, 422);
  const result = await (await post('/model/' + TOPIC + '/attempt', { questionId: q.question.id })).json();
  assert.equal(result.result.pass, true);
  assert.equal(result.result.hiddenPassed, 14);
  assert.equal(result.result.provenance.model, MODEL);
  assert.equal(result.progress.certification, 'not_assessed');
  assert.equal((await (await post('/model/' + TOPIC + '/attempt', { questionId: q.question.id })).json()).replay, true);
  assert.equal(calls, 1);
  const manual = await (await post('/' + TOPIC + '/start', {})).json();
  const grade = await (await post('/' + TOPIC + '/submit', { questionId: manual.question.id, answer: answer('return process.env') })).json();
  assert.equal(grade.result.reason, 'invalid_program');
  assert.equal(grade.progress.practiceLevel, 1);
  assert.equal(store.getAcademyProgress(CID, TOPIC, 'model').attempts, 1);
});
