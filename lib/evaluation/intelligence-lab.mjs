// Precommitted offline model comparison. No network, provider credentials,
// runtime routing changes, signing, or certification. All candidate labels
// and transport outcomes supplied by an external examiner are UNATTESTED.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { canonicalCompetenceBytes } from './competence-evidence.mjs';
import { parseExactJson } from './ground-truth.mjs';
import { exactMcNemar, wilsonInterval } from './statistics.mjs';
import { CATEGORIES, buildTasks, taskOrder } from './intelligence-tasks.mjs';

export const LAB_SCHEMA = 'metropolis/intelligence-lab@1';
export const LAB_VERSION = 'intelligence-comparison/1.0.0';
const COUNTS = Object.freeze({ pilot: 4, standard: 8 });
const WINDOW_MS = 7 * 86400000;
const LABEL = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,59}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const HEX = /^[a-f0-9]{64}$/;
const ROUNDS = Object.freeze([1, 2]);
const STATUSES = Object.freeze(['completed', 'no_response', 'truncated', 'output_limit', 'rate_limited', 'timeout', 'transport_error', 'cancelled']);
const PROTOCOL = 'Use the exact prompt for each question in a separate fresh context with the same model/settings and no tools, earlier answers, or examiner code. Record the first response as-is; do not retry, repair, omit or select among answers. Repeat in a fresh session for round 2. Record failures with status and the raw partial answer, or an empty string if none. If an answer exceeds 1024 UTF-8 bytes as a JSON-encoded string, mark output_limit and retain a bounded prefix. Report measured durationMs (0–300000 integer) or null if unavailable. Candidate identity and status are not attested by this lab.';
const hash = data => createHash('sha256').update(data).digest('hex');
const digest = value => hash(canonicalCompetenceBytes(value));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, names) => object(value) && Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value,k));
const assert = (ok, code) => { if (!ok) throw Error(code); };
const shortLabel = x => typeof x === 'string' && LABEL.test(x);
const validRoster = a => Array.isArray(a) && a.length >= 2 && a.length <= 4 && a.every(shortLabel) && new Set(a).size === a.length;
const nowValid = n => Number.isSafeInteger(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER - WINDOW_MS;

export function createLab(candidates, preset = 'pilot', now = Date.now()) {
  assert(validRoster(candidates), 'require_two_to_four_unique_candidate_labels');
  assert(typeof preset === 'string' && Object.hasOwn(COUNTS,preset) && nowValid(now), 'invalid_lab_preset_or_time');
  const plan = { schema: LAB_SCHEMA + '/plan', version: LAB_VERSION, labId: randomUUID(), preset,
    candidates: [...candidates], createdAt: now, expiresAt: now + WINDOW_MS, privateSeed: randomBytes(32).toString('hex') };
  // Refuse to issue an invalid dataset; regenerate only via a new lab ID.
  labPackets(plan);
  return plan;
}
function validatePlan(plan) {
  assert(keys(plan, ['schema','version','labId','preset','candidates','createdAt','expiresAt','privateSeed']) &&
    plan.schema === LAB_SCHEMA + '/plan' && plan.version === LAB_VERSION && typeof plan.labId === 'string' && UUID.test(plan.labId) &&
    typeof plan.privateSeed === 'string' && HEX.test(plan.privateSeed) && typeof plan.preset === 'string' && Object.hasOwn(COUNTS,plan.preset) && validRoster(plan.candidates) &&
    nowValid(plan.createdAt) && plan.expiresAt === plan.createdAt + WINDOW_MS, 'invalid_lab_plan');
  return buildTasks(plan.privateSeed, COUNTS[plan.preset]);
}
function packetsFrom(plan, tasks) {
  const planHash = digest(plan);
  const setHash = digest(tasks.map(({id,category,prompt}) => ({id,category,promptHash:hash(prompt)})));
  return ROUNDS.map(round => {
    const packet = { schema: LAB_SCHEMA + '/questions', version: LAB_VERSION, labId: plan.labId, planHash, setHash, round, expiresAt: plan.expiresAt,
      submissionSchema: LAB_SCHEMA + '/submission', protocol: PROTOCOL,
      questions: taskOrder(tasks, plan.privateSeed, round).map(({id,category,prompt}) => ({id,category,prompt,promptHash:hash(prompt)})) };
    return { ...packet, packetHash: digest(packet) };
  });
}
export function labPackets(plan) { return packetsFrom(plan, validatePlan(plan)); }

function scoreSubmission(plan, packet, tasks, submission) {
  assert(keys(submission,['schema','labId','planHash','packetHash','candidate','round','results']) &&
    submission.schema === LAB_SCHEMA + '/submission' && submission.labId === plan.labId && submission.planHash === packet.planHash &&
    submission.packetHash === packet.packetHash && submission.round === packet.round && plan.candidates.includes(submission.candidate), 'submission_not_bound_to_lab');
  assert(Array.isArray(submission.results) && submission.results.length === tasks.length, 'all_question_attempts_required');
  const indexed = new Map();
  for (const row of submission.results) {
    assert(keys(row,['id','promptHash','status','answer','durationMs']) && typeof row.id === 'string' && !indexed.has(row.id) &&
      typeof row.promptHash === 'string' && STATUSES.includes(row.status) && typeof row.answer === 'string' && Buffer.byteLength(JSON.stringify(row.answer)) <= 1024 &&
      (row.durationMs === null || (Number.isSafeInteger(row.durationMs) && row.durationMs >= 0 && row.durationMs <= 300000)),
      'invalid_or_duplicate_attempt');
    indexed.set(row.id,row);
  }
  const results = tasks.map(task => {
    const row = indexed.get(task.id), promptHash = hash(task.prompt);
    assert(row?.promptHash === promptHash, 'unknown_or_mismatched_question');
    let pass = false, reason = 'incomplete_attempt';
    if (row.status === 'completed') {
      try { pass = isDeepStrictEqual(parseExactJson(row.answer), task.expected); reason = pass ? 'exact_match' : 'incorrect_answer'; }
      catch { reason = 'invalid_exact_json'; }
    }
    return { id: task.id, category: task.category, promptHash, answerHash: hash(row.answer), status: row.status, durationMs: row.durationMs, pass, reason };
  });
  return { candidate: submission.candidate, round: submission.round, packetHash: packet.packetHash, submissionHash: digest(submission), results };
}

// Unit of comparison = one distinct question, successful only if both
// rounds pass. The repeats are NOT counted as independent extra samples.
function summary(rows) {
  const distinct = rows.length, repeatedPassed = rows.filter(r => r.both).length;
  const attempts = rows.flatMap(r => r.attemptRows);
  const statuses = Object.fromEntries(STATUSES.map(s => [s,attempts.filter(r=>r.status===s).length]));
  const durations = attempts.filter(r=>r.status==='completed' && r.durationMs!==null).map(r=>r.durationMs).sort((a,b)=>a-b);
  return { distinct, attempts: distinct * 2, completed: rows.reduce((s,r)=>s+r.completed,0),
    round1Passed: rows.filter(r=>r.a).length, round2Passed: rows.filter(r=>r.b).length,
    repeatedPassed, disagreements: rows.filter(r=>r.a!==r.b).length, statuses,
    reportedLatency: {scope:'externally_reported_completed_attempts_only', samples:durations.length, medianMs:durations.length?(durations[Math.floor((durations.length-1)/2)]+durations[Math.floor(durations.length/2)])/2:null, p95Ms:durations.length?durations[Math.ceil(.95*durations.length)-1]:null},
    repeatSuccessInterval: wilsonInterval(repeatedPassed, distinct) };
}
function comparison(a,b,category,arows,brows) {
  let aOnly=0, bOnly=0, both=0, neither=0;
  for (let i=0;i<arows.length;i++) {
    const x=arows[i].both,y=brows[i].both;
    if (x && y) both++; else if (x) aOnly++; else if (y) bOnly++; else neither++;
  }
  return { a,b,category,distinct:arows.length,aOnly,bOnly,both,neither,effectAminusB:(aOnly-bOnly)/arows.length,
    pTwoSided:exactMcNemar(aOnly,bOnly).pTwoSided };
}
// Holm family-wise adjustment across ALL pairs and reported scopes. The
// tests/intervals are exploratory for these generated correlated questions,
// not evidence of population-level/general model superiority.
function adjustComparisons(comparisons) {
  const sorted = [...comparisons].sort((a,b)=>a.pTwoSided-b.pTwoSided);
  let maximum=0;
  for (let i=0;i<sorted.length;i++) {
    maximum=Math.max(maximum,Math.min(1,sorted[i].pTwoSided*(sorted.length-i)));
    sorted[i].pAdjusted=maximum;
  }
}
function decision(category, candidates, comparisons, plan) {
  const metrics = c => category === 'overall' ? c.overall : c.byCategory.find(x=>x.category===category);
  const ordered=[...candidates].sort((a,b)=>metrics(b).repeatedPassed-metrics(a).repeatedPassed);
  const leader=ordered[0], row=metrics(leader);
  const observedLeader = row.repeatedPassed>metrics(ordered[1]).repeatedPassed ? leader.candidate : null;
  const base={category, observedLeader, reviewCandidate:null, scope:'offline_human_review_only'};
  if (!observedLeader) return {...base,reason:'tied_repeated_success'};
  if (plan.preset !== 'standard') return {...base,reason:'pilot_descriptive_only'};
  if (row.repeatedPassed/row.distinct < .75 || row.disagreements/row.distinct > .125 || row.completed/row.attempts < .875) return {...base,reason:'accuracy_completion_or_repeatability_floor'};
  const relevant=comparisons.filter(c=>c.category===category&&(c.a===observedLeader||c.b===observedLeader));
  if (relevant.length!==candidates.length-1||relevant.some(c=>c.pAdjusted>.05 || (c.a===observedLeader?c.effectAminusB:-c.effectAminusB)<.25)) return {...base,reason:'insufficient_paired_evidence'};
  return {...base,reviewCandidate:observedLeader,reason:'met_exploratory_review_thresholds_identity_unattested'};
}

export function scoreLab(plan, packets, submissions, now = Date.now()) {
  const tasks=validatePlan(plan), expectedPackets=packetsFrom(plan,tasks);
  assert(isDeepStrictEqual(packets,expectedPackets),'packets_do_not_match_private_plan');
  assert(Number.isSafeInteger(now)&&now>=plan.createdAt&&now<=plan.expiresAt,'lab_expired_or_not_issued');
  assert(Array.isArray(submissions)&&submissions.length===plan.candidates.length*ROUNDS.length,'complete_registered_roster_and_rounds_required');
  const indexed = new Map();
  for (const submission of submissions) {
    assert(object(submission)&&plan.candidates.includes(submission.candidate)&&ROUNDS.includes(submission.round),'unregistered_candidate_or_round');
    const key=JSON.stringify([submission.candidate,submission.round]);
    assert(!indexed.has(key),'duplicate_candidate_round');
    indexed.set(key,scoreSubmission(plan,packets[submission.round-1],tasks,submission));
  }
  const byCandidate = new Map();
  const candidates = plan.candidates.map(candidate => {
    const rounds=ROUNDS.map(round=>indexed.get(JSON.stringify([candidate,round])));
    assert(rounds.every(Boolean),'missing_registered_candidate_round');
    const joined=tasks.map((task,i)=>{
      const a=rounds[0].results[i], b=rounds[1].results[i];
      return {id:task.id,category:task.category,a:a.pass,b:b.pass,both:a.pass&&b.pass,attemptRows:[a,b],completed:Number(a.status==='completed')+Number(b.status==='completed')};
    });
    byCandidate.set(candidate,joined);
    return {candidate,overall:summary(joined),byCategory:CATEGORIES.map(category=>({category,...summary(joined.filter(r=>r.category===category))})),rounds};
  });
  const scopes=['overall',...CATEGORIES], comparisons=[];
  for (let i=0;i<candidates.length;i++) for (let j=i+1;j<candidates.length;j++) {
    const a=candidates[i].candidate,b=candidates[j].candidate;
    for (const category of scopes) {
      const select=label=>byCandidate.get(label).filter(r=>category==='overall'||r.category===category);
      comparisons.push(comparison(a,b,category,select(a),select(b)));
    }
  }
  adjustComparisons(comparisons);
  return {schema:LAB_SCHEMA+'/report',version:LAB_VERSION,labId:plan.labId,planHash:packets[0].planHash,setHash:packets[0].setHash,
    preset:plan.preset,evaluatedAt:now,distinctQuestions:tasks.length,rounds:2,totalAttempts:tasks.length*2*candidates.length,
    identity:'externally_supplied_answers_not_attested',execution:'offline_grading_no_provider_calls',certification:'not_assessed',routingEligibility:'none',
    comparisonMethod:'both_rounds_pass_per_question_paired_exact_mcnemar_holm_all_pairs_scopes',
    candidates,comparisons,decisions:scopes.map(category=>decision(category,candidates,comparisons,plan)),
    limitations:['Candidate identity, settings, first-attempt protocol, transport statuses and latency are externally supplied and not verified.',
      'Fresh synthetic tasks are not proof of confidential holdout, arbitrary code execution, live research, creative quality or general competence.',
      'Repeated attempts share a question; intervals and adjusted p-values describe exploratory comparisons on these narrow generated tasks.',
      'No result changes production routing, permissions, memory or certification.']};
}
