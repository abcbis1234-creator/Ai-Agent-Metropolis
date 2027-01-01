// Explicit, offline, stdout-only.
import {runDecisionStudy} from './study.mjs';
import {exactExample} from './exact.mjs';
import {decisionPair,ENVIRONMENTS} from './worlds.mjs';
import {simulateDecision} from './engine.mjs';
import {createHash} from 'node:crypto';
try{
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--exact-example'){
    process.stdout.write(JSON.stringify(exactExample(),null,2)+'\n');
  } else if(args.length===1&&args[0]==='--grid'){
    const results=[];
    for(const env of ENVIRONMENTS) for(const budget of [2,4,6]){
      const {rows,...r}=runDecisionStudy({env,budget});
      results.push(r);
    }
    process.stdout.write(JSON.stringify(results,null,2)+'\n');
  } else {
    const options={};
    for(let i=0;i<args.length;i+=2){
      const key=args[i].slice(2), value=args[i+1];
      if(!/^--(seed|tasks|budget|env|case|variant|policy)$/.test(args[i])||value===undefined||key in options) throw new Error('Invalid or repeated option');
      if(['tasks','budget','case'].includes(key)&&!/^\d{1,3}$/.test(value)) throw new Error('Invalid numeric option');
      options[key]=['tasks','budget','case'].includes(key)?Number(value):value;
    }
    if(['case','variant','policy'].some(k=>k in options)){
      const {case:index,variant,policy,seed='public-sentinel-decision-v1',env='nominal',budget=4,tasks}=options;
      if(tasks!==undefined||index===undefined||!['natural','clean'].includes(variant)||!policy)
        throw new Error('Trace requires case, variant and policy; omit tasks');
      const s=decisionPair(seed,index,env)[variant];
      const randomSeed=createHash('sha256').update(JSON.stringify(['decision-policy-only',seed,index])).digest('hex');
      process.stdout.write(JSON.stringify({status:'post-run-public-development-trace',seed,index,variant,
        scenario:s,result:simulateDecision(s,{policy,budget,randomSeed})},null,2)+'\n');
    }else process.stdout.write(JSON.stringify(runDecisionStudy(options),null,2)+'\n');
  }
}catch(e){console.error('Sentinel decision study: '+e.message);process.exitCode=1;}
