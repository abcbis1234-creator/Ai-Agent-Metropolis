import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, lstat, rm, symlink, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createLab, labPackets, scoreLab, LAB_SCHEMA } from '../lib/evaluation/intelligence-lab.mjs';
import { CATEGORIES, buildTasks, expectedTask } from '../lib/evaluation/intelligence-tasks.mjs';
const NOW=1700000000000;
const root=fileURLToPath(new URL('../',import.meta.url));
const candidates=['candidate-a','candidate-b'];
const duplicate=x=>structuredClone(x);
const tasksOf=p=>buildTasks(p.privateSeed,p.preset==='standard'?8:4);
function fixture(preset='pilot',labels=candidates){const plan=createLab(labels,preset,NOW);return {plan,packets:labPackets(plan),tasks:tasksOf(plan)};}
function submissions(f, answerFor=(_candidate,_round,t)=>({status:'completed',answer:JSON.stringify(t.expected)})){
  const map=new Map(f.tasks.map(t=>[t.id,t]));
  return f.plan.candidates.flatMap(candidate=>f.packets.map(p=>({schema:LAB_SCHEMA+'/submission',labId:p.labId,planHash:p.planHash,packetHash:p.packetHash,candidate,round:p.round,
    results:p.questions.map(q=>({id:q.id,promptHash:q.promptHash,durationMs:null,...answerFor(candidate,p.round,map.get(q.id))}))})));
}
function trial(f,rows,now=NOW){return scoreLab(f.plan,f.packets,rows,now);}
const wrong={status:'completed',answer:'{}'};
const good=t=>({status:'completed',answer:JSON.stringify(t.expected)});

// Independent, deliberately simple reference implementations; no use of the
// generator's known order, oracle, expected field or prompt text.
function reference(category,input){
  if(category==='arithmetic'){
    const prefixes=[input.opening,...input.changes.map((_,i)=>input.opening+input.changes.slice(0,i+1).reduce((a,b)=>a+b,0))];
    return {final:prefixes.at(-1),minimum:Math.min(...prefixes),maximum:Math.max(...prefixes)};
  }
  if(category==='logic'){
    const solutions=[];
    function enumerate(prefix,left){
      if(!left.length){if(input.before.every(([a,b])=>prefix.indexOf(a)<prefix.indexOf(b)))solutions.push(prefix);return;}
      for(const id of left)enumerate([...prefix,id],left.filter(x=>x!==id));
    }
    enumerate([],input.items);assert.equal(solutions.length,1);return {order:solutions[0]};
  }
  if(category==='data'){
    const rows=[...input.groups].sort().map(group=>({group,count:0,total:0}));
    for(const entry of input.records)if(entry.active&&!(entry.amount<input.minimum)){
      const row=rows.find(x=>x.group===entry.group);row.count++;row.total+=entry.amount;
    }
    return {rows};
  }
  if(category==='planning'){
    // Discrete time simulation: whenever a dependency finishes, let all
    // newly eligible tasks start. This is separate from recursive oracle.
    const schedule=[];
    for(let time=0;time<=100&&schedule.length<input.tasks.length;time++){
      for(const task of input.tasks)if(!schedule.some(row=>row.id===task.id)&&task.dependsOn.every(id=>schedule.some(row=>row.id===id&&row.finish<=time)))schedule.push({id:task.id,start:time,finish:time+task.duration});
    }
    assert.equal(schedule.length,input.tasks.length);
    schedule.sort((a,b)=>a.id.localeCompare(b.id));return {schedule,makespan:Math.max(...schedule.map(t=>t.finish))};
  }
  if(category==='code-trace'){
    const delta=input.values.map(v=>Number.isInteger(v/input.divisor)?v:-input.offset);
    const history=delta.map((_,i)=>input.initial+delta.slice(0,i+1).reduce((a,b)=>a+b,0));return {final:history.at(-1),history};
  }
  if(category==='source-evidence'){
    let best=null;
    for(const x of input.rows)if(x.verified&&x.scope===input.targetScope&&!(input.asOf<x.observedDay||input.asOf>x.validThrough)){
      if(!best||x.observedDay>best.observedDay||(x.observedDay===best.observedDay&&x.id<best.id))best=x;
    }
    return best?{id:best.id,value:best.value}:{id:null,value:null};
  }
  throw Error('unrecognized category');
}

test('24/48 fresh balanced tasks, reproducible from private seed, both packets have matched exact questions in separate orders and no answers',()=>{
  for(const preset of ['pilot','standard']){
    const f=fixture(preset);assert.equal(f.tasks.length,preset==='pilot'?24:48);
    for(const c of CATEGORIES)assert.equal(f.tasks.filter(t=>t.category===c).length,f.tasks.length/6);
    assert.deepEqual(labPackets(f.plan),f.packets);
    const [a,b]=f.packets;assert.equal(a.setHash,b.setHash);assert.equal(a.planHash,b.planHash);assert.notEqual(a.packetHash,b.packetHash);
    const sorted=p=>[...p.questions].sort((a,b)=>a.id.localeCompare(b.id));assert.deepEqual(sorted(a),sorted(b));assert.notDeepEqual(a.questions,b.questions);
    for(const p of f.packets){assert.ok(!JSON.stringify(p).includes(f.plan.privateSeed));assert.ok(!Object.hasOwn(p,'candidates'));for(const q of p.questions)assert.deepEqual(Object.keys(q),['id','category','prompt','promptHash']);}
    const another=fixture(preset);assert.notEqual(another.packets[0].setHash,a.setHash);assert.equal(new Set([...f.tasks,...another.tasks].map(t=>t.id)).size,2*f.tasks.length);
  }
});
test('1,536 fresh generated tasks match independent oracles across all six categories, including deliberate edge variants',()=>{
  for(let i=0;i<32;i++){
    const seed=i.toString(16).padStart(64,'0'), tasks=buildTasks(seed,8);
    assert.deepEqual(tasks,buildTasks(seed,8));
    for(const t of tasks)assert.deepEqual(t.expected,reference(t.category,t.input),`${t.category} seed ${i}`);
    const source=tasks.filter(x=>x.category==='source-evidence');assert.ok(source.some(t=>t.expected.id===null));assert.ok(source.some(t=>t.expected.id==='A'));assert.ok(source.some(t=>t.expected.id==='C'));
    assert.ok(tasks.filter(x=>x.category==='data').some(t=>t.expected.rows.every(row=>row.count===0)));
  }
});
test('hand-calculated edge controls for every oracle',()=>{
  assert.deepEqual(expectedTask('arithmetic',{opening:5,changes:[-7,1,7]}),{final:6,minimum:-2,maximum:6});
  assert.deepEqual(expectedTask('arithmetic',{opening:9,changes:[0,-2,-3]}),{final:4,minimum:4,maximum:9});
  assert.deepEqual(expectedTask('logic',{items:['C','A','B'],before:[['B','C'],['A','B']]}),{order:['A','B','C']});
  assert.throws(()=>expectedTask('logic',{items:['A','B'],before:[]}),/unique/);
  assert.deepEqual(expectedTask('data',{groups:['B','A'],minimum:6,records:[{group:'A',active:true,amount:6},{group:'B',active:false,amount:7},{group:'A',active:true,amount:5}]}),{rows:[{group:'A',count:1,total:6},{group:'B',count:0,total:0}]});
  assert.deepEqual(expectedTask('planning',{tasks:[{id:'D',duration:2,dependsOn:['A','B']},{id:'A',duration:5,dependsOn:[]},{id:'B',duration:3,dependsOn:[]}]}),{schedule:[{id:'A',start:0,finish:5},{id:'B',start:0,finish:3},{id:'D',start:5,finish:7}],makespan:7});
  assert.deepEqual(expectedTask('code-trace',{initial:3,values:[-4,-3,0,6],divisor:2,offset:2}),{final:3,history:[-1,-3,-3,3]});
  const rows=[{id:'A',scope:'north',verified:true,observedDay:2,validThrough:3,value:0},{id:'B',scope:'north',verified:true,observedDay:2,validThrough:4,value:2},{id:'C',scope:'north',verified:false,observedDay:3,validThrough:4,value:99}];
  assert.deepEqual(expectedTask('source-evidence',{asOf:3,targetScope:'north',rows}),{id:'A',value:0});
  assert.deepEqual(expectedTask('source-evidence',{asOf:1,targetScope:'north',rows}),{id:null,value:null});
});
test('full paired scoring records only hashes, counts both rounds on distinct questions, no provider calls, pilot cannot recommend',()=>{
  const f=fixture(),rows=submissions(f,(c,_r,t)=>c===candidates[0]?good(t):wrong);
  // Deliberately swap the submitted order; packet binding is per question ID.
  rows.reverse();rows[0].results.reverse();
  const original=globalThis.fetch;globalThis.fetch=()=>{throw Error('network prohibited');};
  let report;try{report=trial(f,rows);}finally{globalThis.fetch=original;}
  assert.equal(report.identity,'externally_supplied_answers_not_attested');assert.equal(report.routingEligibility,'none');assert.equal(report.certification,'not_assessed');
  assert.equal(report.totalAttempts,96);assert.equal(report.distinctQuestions,24);
  assert.equal(report.candidates[0].overall.repeatedPassed,24);assert.equal(report.candidates[1].overall.repeatedPassed,0);
  const overall=report.comparisons.find(c=>c.category==='overall');assert.equal(overall.distinct,24);assert.equal(overall.aOnly,24);assert.equal(overall.effectAminusB,1);
  for(const d of report.decisions){assert.equal(d.observedLeader,candidates[0]);assert.equal(d.reviewCandidate,null);assert.equal(d.reason,'pilot_descriptive_only');}
  for(const c of report.candidates)for(const r of c.rounds)for(const q of r.results){assert.match(q.answerHash,/^[a-f0-9]{64}$/);assert.ok(!Object.hasOwn(q,'answer')&&!Object.hasOwn(q,'expected')&&!Object.hasOwn(q,'prompt'));}
  assert.ok(!JSON.stringify(report).includes(f.plan.privateSeed));
});
test('standard perfect control earns exploratory review only, ties, high disagreement and small effects abstain',()=>{
  const f=fixture('standard');
  const r=trial(f,submissions(f,(c,_r,t)=>c===candidates[0]?good(t):wrong));
  assert.equal(r.totalAttempts,192);assert.ok(r.decisions.every(d=>d.reviewCandidate===candidates[0]));assert.equal(r.routingEligibility,'none');
  assert.ok(r.comparisons.every(c=>c.pAdjusted>=c.pTwoSided&&c.pAdjusted<=1));
  assert.ok(trial(f,submissions(f)).decisions.every(d=>d.reason==='tied_repeated_success'&&d.reviewCandidate===null));
  const inconsistent=trial(f,submissions(f,(c,round,t)=>c===candidates[0]&&round===1?good(t):wrong));
  assert.equal(inconsistent.candidates[0].overall.disagreements,48);assert.equal(inconsistent.candidates[0].overall.repeatedPassed,0);assert.ok(inconsistent.decisions.every(d=>d.reviewCandidate===null));
  const narrow=trial(f,submissions(f,(c,_round,t)=>c===candidates[0]||t.id!==f.tasks[0].id?good(t):wrong));
  assert.ok(narrow.decisions.every(d=>d.reviewCandidate===null));
  const empty=trial(f,submissions(f,()=>({status:'no_response',answer:''})));assert.equal(empty.candidates[0].overall.completed,0);assert.ok(empty.decisions.every(d=>d.reviewCandidate===null));
});
test('4 candidates are precommitted; pairwise comparisons adjust over all pairs and scopes',()=>{
  const f=fixture('standard',['a','b','c','d']);const r=trial(f,submissions(f));assert.equal(r.comparisons.length,42);assert.equal(r.totalAttempts,384);
  assert.ok(r.comparisons.every(c=>c.pAdjusted===1&&c.both===c.distinct));assert.ok(r.decisions.every(d=>d.reviewCandidate===null));
});
test('strict JSON, wrong shape and nonterminal attempts are never rewarded even with a correct partial response',()=>{
  const f=fixture(), rows=submissions(f);const originals=rows[0].results.slice(0,6).map(x=>x.answer);
  rows[0].results[0].status='truncated';rows[0].results[0].durationMs=15;rows[0].results[6].durationMs=20;rows[0].results[7].durationMs=40;rows[0].results[1].answer='answer '+originals[1];rows[0].results[2].answer='{"x":1,"x":2}';
  rows[0].results[3].answer=JSON.stringify({...JSON.parse(originals[3]),extra:1});rows[0].results[4].status='transport_error';rows[0].results[5].status='cancelled';
  const r=trial(f,rows),scores=r.candidates[0].rounds[0].results;
  assert.equal(r.candidates[0].overall.round1Passed,18);assert.equal(r.candidates[0].overall.repeatedPassed,18);assert.equal(r.candidates[0].overall.completed,45);assert.equal(r.candidates[0].overall.disagreements,6);assert.equal(r.candidates[0].overall.statuses.truncated,1);assert.equal(r.candidates[0].overall.statuses.transport_error,1);assert.deepEqual(r.candidates[0].overall.reportedLatency,{scope:'externally_reported_completed_attempts_only',samples:2,medianMs:30,p95Ms:40});
  for(const row of rows[0].results.slice(0,6))assert.equal(scores.find(x=>x.id===row.id).pass,false);
});
test('reject missing, duplicate, tampered, unregistered, oversized and cross-lab/round attempts; fail closed on expiry',()=>{
  const f=fixture(), rows=submissions(f);
  for(const labels of [['x'],['x','x'],['a','b','c','d','e'],['a','has spaces']])assert.throws(()=>createLab(labels,'pilot',NOW),/candidate_labels/);
  assert.throws(()=>createLab(candidates,'__proto__',NOW),/preset/);
  assert.throws(()=>trial(f,rows.slice(1)),/complete_registered/);
  assert.throws(()=>trial(f,[rows[0],...rows.slice(0,-1)]),/duplicate_candidate_round/);
  for(const mutate of [x=>x[0].candidate='outside',x=>x[0].round=2,x=>x[0].packetHash='0'.repeat(64),x=>x[0].planHash='1'.repeat(64),x=>x[0].results.pop(),x=>x[0].results[0].id='unknown',x=>x[0].results[0].promptHash='bad',x=>x[0].results[0].status=null,x=>x[0].results[0].answer='a'.repeat(1025),x=>x[0].results[0].answer='\n'.repeat(600),x=>x[0].results[0].durationMs=-1,x=>x[0].results[0].durationMs=300001,x=>x[0].results[0].durationMs=1.5,x=>x[0].results[0].extra=true,x=>x[0].results[0]=x[0].results[1]]){const changed=duplicate(rows);mutate(changed);assert.throws(()=>trial(f,changed));}
  assert.throws(()=>trial(f,rows,NOW-1),/expired/);assert.throws(()=>trial(f,rows,f.plan.expiresAt+1),/expired/);
  const altered=duplicate(f.packets);altered[0].questions[0].prompt+=' altered';assert.throws(()=>scoreLab(f.plan,altered,rows,NOW),/packets/);
  assert.throws(()=>scoreLab({...f.plan,candidates:['a','b']},f.packets,rows,NOW),/packets/);
  const other=fixture();assert.throws(()=>trial(other,rows),/not_bound/);
});

test('CLI creates private question packets, templates require real status, validates entire batch before one durable receipt',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'metropolis-intel-test-'));
  const lab=join(dir,'exam');
  const run=(...argv)=>spawnSync(process.execPath,['scripts/intelligence-lab.mjs',...argv],{cwd:root,encoding:'utf8',env:{...process.env,VILLAGE_OFFLINE:'1',VILLAGE_SKIP_DOTENV:'1'}});
  const read=async p=>JSON.parse(await readFile(p,'utf8'));
  try{
    const created=run('create',lab,'pilot',...candidates);assert.equal(created.status,0,created.stderr);
    assert.equal((await lstat(lab)).mode&0o777,0o700);assert.equal((await lstat(join(lab,'private-plan.json'))).mode&0o777,0o600);
    const f={plan:await read(join(lab,'private-plan.json')),packets:await Promise.all([1,2].map(n=>read(join(lab,'round-'+n+'.json'))))};f.tasks=tasksOf(f.plan);
    const template=run('template',lab,candidates[0],'1');assert.equal(template.status,0,template.stderr);assert.ok(JSON.parse(template.stdout).results.every(x=>x.status===null));
    const answers=submissions(f,(c,_r,t)=>c===candidates[0]?good(t):wrong),files=[];
    for(let i=0;i<answers.length;i++){const file=join(dir,'submission-'+i+'.json');await writeFile(file,JSON.stringify(answers[i]),{mode:0o600});files.push(file);}
    const blank=join(dir,'blank.json');await writeFile(blank,template.stdout,{mode:0o600});
    assert.notEqual(run('score',lab,blank,...files.slice(1)).status,0);await assert.rejects(lstat(join(lab,'report.json')),{code:'ENOENT'});
    if(process.platform!=='win32'){
      const link=join(dir,'link.json');await symlink(files[0],link);assert.notEqual(run('score',lab,link,...files.slice(1)).status,0);
      await chmod(files[0],0o644);assert.notEqual(run('score',lab,...files).status,0);await chmod(files[0],0o600);
    }
    const scoreOnce=()=>new Promise(resolve=>execFile(process.execPath,['scripts/intelligence-lab.mjs','score',lab,...files],{cwd:root,env:{...process.env,VILLAGE_OFFLINE:'1',VILLAGE_SKIP_DOTENV:'1'}},(error,stdout,stderr)=>resolve({ok:!error,stdout,stderr})));
    const raced=await Promise.all([scoreOnce(),scoreOnce()]);assert.equal(raced.filter(x=>x.ok).length,1,JSON.stringify(raced));
    const report=await read(join(lab,'report.json'));assert.equal(report.candidates[0].overall.repeatedPassed,24);assert.equal(report.candidates[1].overall.repeatedPassed,0);
    assert.equal((await lstat(join(lab,'report.json'))).mode&0o777,0o600);assert.equal(report.routingEligibility,'none');
    assert.notEqual(run('score',lab,...files).status,0);assert.notEqual(run('template',lab,candidates[0],'1').status,0);assert.notEqual(run('create',lab,'pilot',...candidates).status,0);
    const unsafe=join(dir,'public');await mkdir(unsafe,{mode:0o755});assert.notEqual(run('template',unsafe,candidates[0],'1').status,0);
  }finally{await rm(dir,{recursive:true,force:true});}
});
