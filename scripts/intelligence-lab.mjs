#!/usr/bin/env node
// Offline, trusted examiner CLI. Not an application/agent endpoint. A full
// experiment is scored once, only after every preregistered attempt arrives.
import { constants } from 'node:fs';
import { mkdir, open, realpath, lstat } from 'node:fs/promises';
import { dirname, basename, join, relative, resolve, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parseExactJson } from '../lib/evaluation/ground-truth.mjs';
import { createLab, labPackets, scoreLab } from '../lib/evaluation/intelligence-lab.mjs';

const ROOT = await realpath(fileURLToPath(new URL('../',import.meta.url)));
const LIMIT = 64 * 1024;
function outsideRepo(path) {
  const rel=relative(ROOT,path);
  if (!rel || (!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))) throw Error('Lab files must be outside the repository');
}
async function privateDir(path) {
  const dir=await realpath(path); outsideRepo(dir);
  const stat=await lstat(dir);
  if (!stat.isDirectory()||(process.platform!=='win32'&&(stat.mode&0o077))) throw Error('Lab directory must be private (0700)');
  return dir;
}
async function readJson(path) {
  // Refuse symlinks, pipes, devices, huge inputs, and group/world-accessible
  // inputs; resolve and check the parent to avoid reading inside the repo.
  const file=join(await realpath(dirname(resolve(path))),basename(path)); outsideRepo(file);
  const h=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=await h.stat();
    if (!stat.isFile()||stat.size>LIMIT||(process.platform!=='win32'&&(stat.mode&0o077))) throw Error('Lab input must be a private regular JSON file (maximum 64 KiB)');
    const buffer=Buffer.alloc(LIMIT+1); let used=0;
    while (used<buffer.length) { const {bytesRead}=await h.read(buffer,used,buffer.length-used,null); if(!bytesRead)break; used+=bytesRead; }
    if (used>LIMIT) throw Error('Lab input exceeds 64 KiB');
    return parseExactJson(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,used)),{allowFence:false});
  } finally { await h.close(); }
}
async function writeOnce(dir,name,data) {
  const h=await open(join(dir,name),'wx',0o600);
  try { await h.writeFile(JSON.stringify(data,null,2)+'\n','utf8'); await h.sync(); } finally { await h.close(); }
  if (process.platform!=='win32') { const d=await open(dir,'r'); try {await d.sync();} finally {await d.close();} }
}
async function assertUnconsumed(dir) {
  try {await lstat(join(dir,'report.json')); throw Error('Lab already consumed; inspect report privately');}
  catch(e) {if(e.code!=='ENOENT')throw e;}
}
async function create(path,preset,labels) {
  const plan=createLab(labels,preset),packets=labPackets(plan);
  const abs=resolve(path),dir=join(await realpath(dirname(abs)),basename(abs)); outsideRepo(dir);
  await mkdir(dir,{mode:0o700}); await privateDir(dir);
  await writeOnce(dir,'private-plan.json',plan);
  for(const p of packets)await writeOnce(dir,'round-'+p.round+'.json',p);
  console.log(JSON.stringify({labId:plan.labId,planHash:packets[0].planHash,expiresAt:plan.expiresAt,preset,candidates:labels,
    distinctQuestions:packets[0].questions.length,attemptsPerCandidate:packets[0].questions.length*2,
    shareOnly:['round-1.json','round-2.json'],packetHashes:packets.map(p=>p.packetHash)},null,2));
}
async function load(path) {
  const dir=await privateDir(path); await assertUnconsumed(dir);
  const plan=await readJson(join(dir,'private-plan.json'));
  const expected=labPackets(plan);
  const packets=await Promise.all([1,2].map(n=>readJson(join(dir,'round-'+n+'.json'))));
  // The scorer also checks complete structural equality. Templates are only
  // produced for packets derived from the exact trusted plan.
  if (!isDeepStrictEqual(packets,expected)) throw Error('Lab packets do not match private plan');
  return {dir,plan,packets};
}
async function template(path,candidate,roundText) {
  const {plan,packets}=await load(path);
  const round=Number(roundText);
  if (!plan.candidates.includes(candidate)||!['1','2'].includes(roundText)||Date.now()>plan.expiresAt) throw Error('Invalid candidate, round or expired lab');
  const p=packets[round-1];
  // Null status must be replaced with actual first-attempt status. A blank
  // template must not accidentally score as a completed experiment.
  console.log(JSON.stringify({schema:p.submissionSchema,labId:p.labId,planHash:p.planHash,packetHash:p.packetHash,candidate,round,
    results:p.questions.map(q=>({id:q.id,promptHash:q.promptHash,status:null,answer:'',durationMs:null}))},null,2));
}
async function score(path,files) {
  const {dir,plan,packets}=await load(path);
  if(files.length!==plan.candidates.length*2||new Set(files.map(x=>resolve(x))).size!==files.length) throw Error('Supply exactly one submission file for every candidate and round');
  const submissions=[];
  for(const file of files)submissions.push(await readJson(file));
  const report=scoreLab(plan,packets,submissions);
  // The immutable single receipt is accepted before publishing scores. A
  // crash/partial report consumes the lab and requires examiner review.
  await writeOnce(dir,'report.json',report);
  console.log(JSON.stringify({labId:report.labId,report:'report.json',identity:report.identity,routingEligibility:report.routingEligibility,
    distinctQuestions:report.distinctQuestions,totalAttempts:report.totalAttempts,
    candidates:report.candidates.map(c=>({candidate:c.candidate,...c.overall})),decisions:report.decisions},null,2));
}
async function main() {
  const [mode,...args]=process.argv.slice(2);
  if(mode==='--help'||mode==='-h') {console.log('intelligence-lab create <new-private-dir-outside-repo> <pilot|standard> <label-a> <label-b> [label-c] [label-d]\nintelligence-lab template <private-dir> <candidate-label> <1|2>\nintelligence-lab score <private-dir> <all-submission-files...>\nShare only round packets. Offline grading, one report, external identity unattested, no routing promotion.');return;}
  if(mode==='create'&&args.length>=4&&args.length<=6)return create(args[0],args[1],args.slice(2));
  if(mode==='template'&&args.length===3)return template(...args);
  if(mode==='score'&&args.length>=5&&args.length<=9)return score(args[0],args.slice(1));
  throw Error('Invalid arguments; use --help');
}
main().catch(e=>{console.error('Intelligence lab failed: '+(e.code==='EEXIST'?'Lab path or report already exists':e.code?'Filesystem operation failed ('+e.code+')':e.message));process.exitCode=1;});
