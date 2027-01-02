// Explicit, offline, stdout-only.
import {runUncertaintyStudy,runUncertaintyGrid,traceCase} from './study.mjs';
try{
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--grid')process.stdout.write(JSON.stringify(runUncertaintyGrid(),null,2)+'\n');
  else{
    const options={};
    for(let i=0;i<args.length;i+=2){
      const key=args[i].slice(2),value=args[i+1];
      if(!/^--(seed|tasks|budget|condition|case|variant|policy)$/.test(args[i])||value===undefined||key in options)
        throw new Error('Invalid or repeated option');
      if(['tasks','budget','case'].includes(key)&&!/^\d{1,3}$/.test(value))throw new Error('Invalid number');
      options[key]=['tasks','budget','case'].includes(key)?Number(value):value;
    }
    if(['case','variant','policy'].some(k=>k in options)){
      const {case:index,variant,policy,tasks,...rest}=options;
      if(tasks!==undefined||index===undefined||!variant||!policy)throw new Error('Trace requires case, variant and policy');
      process.stdout.write(JSON.stringify(traceCase({index,variant,policy,...rest}),null,2)+'\n');
    }else process.stdout.write(JSON.stringify(runUncertaintyStudy(options),null,2)+'\n');
  }
}catch(e){console.error('Sentinel uncertainty study: '+e.message);process.exitCode=1;}
