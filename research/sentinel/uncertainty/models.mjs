// Fixed illustrative uncertainty hypotheses. They are NOT calibrated from
// private labels, actual profiles, or the development sweep.
import {NOMINAL,MODES} from '../decision/worlds.mjs';
import {signalDistribution} from '../decision/policy.mjs';

const weakSignals=Object.freeze({
  prior:0.26,evidence:Object.freeze({bad:0.35,good:0.30}),
  retry:Object.freeze({bad:0.23,good:0.20})
});
const weakQuality=Object.freeze({
  quick:Object.freeze({sensitivity:0.60,falseReplacement:0.10,unavailable:0.05}),
  strong:Object.freeze({sensitivity:0.88,falseReplacement:0.025,unavailable:0.02})
});
export const HYPOTHESES=Object.freeze([
  Object.freeze({id:'nominal-hypothesis',model:NOMINAL}),
  Object.freeze({id:'weak-signal-hypothesis',model:Object.freeze({...NOMINAL,...weakSignals})}),
  Object.freeze({id:'weak-checker-hypothesis',model:Object.freeze({...NOMINAL,quality:weakQuality})}),
  Object.freeze({id:'joint-weak-hypothesis',model:Object.freeze({...NOMINAL,...weakSignals,quality:weakQuality})})
]);

export function validateHypotheses(hypotheses){
  if(!Array.isArray(hypotheses)||!hypotheses.length||hypotheses.length>8||
    new Set(hypotheses.map(h=>h?.id)).size!==hypotheses.length)throw new Error('Invalid hypotheses');
  const rate=x=>typeof x==='number'&&Number.isFinite(x)&&x>0&&x<1;
  for(const h of hypotheses){
    const m=h?.model;
    if(typeof h?.id!=='string'||!m||![m.prior,m.evidence?.bad,m.evidence?.good,m.retry?.bad,m.retry?.good,
      ...MODES.flatMap(mode=>[m.quality?.[mode]?.sensitivity,m.quality?.[mode]?.falseReplacement,m.quality?.[mode]?.unavailable])].every(rate))
      throw new Error('Invalid hypothesis rates');
  }
  return hypotheses;
}

export function evidenceState(model,evidence,retry){
  if(typeof evidence!=='boolean'||typeof retry!=='boolean')throw new Error('Invalid flags');
  return signalDistribution(model).find(s=>s.evidence===evidence&&s.retry===retry);
}

export function verdictLikelihood(model,flags,mode,verdict){
  if(!MODES.includes(mode)||!['replaced','confirmed','unavailable'].includes(verdict))
    throw new Error('Invalid verifier observation');
  const p=evidenceState(model,flags.evidence,flags.retry).risk;
  const q=model.quality[mode];
  const replaced=p*q.sensitivity+(1-p)*q.falseReplacement;
  if(verdict==='unavailable')return q.unavailable;
  if(verdict==='replaced')return (1-q.unavailable)*replaced;
  return (1-q.unavailable)*(1-replaced);
}

// Per-run online inference. Flags enter once; later verdict likelihoods
// condition on those flags and the *chosen* mode. Replaced is not a truth label.
export function createBeliefTracker(hypotheses=HYPOTHESES){
  validateHypotheses(hypotheses);
  let weights=Array(hypotheses.length).fill(1/hypotheses.length);
  const known=new Map(),historySeen=new Set();
  let flagUpdates=0,verdictUpdates=0;
  function update(likelihood){
    const unnormalized=weights.map((w,i)=>w*likelihood(hypotheses[i].model));
    const total=unnormalized.reduce((a,b)=>a+b,0);
    if(!(total>0&&Number.isFinite(total)))throw new Error('Invalid belief normalization');
    weights=unnormalized.map(w=>w/total);
  }
  return {
    observe(view){
      for(const row of view.history){
        if(historySeen.has(row.id))continue;
        if(!known.has(row.id))throw new Error('Unexpected history observation');
        historySeen.add(row.id);
        if(row.mode!==null){
          update(m=>verdictLikelihood(m,known.get(row.id),row.mode,row.verdict));
          verdictUpdates++;
        }
      }
      for(const c of view.candidates){
        if(known.has(c.id))throw new Error('Repeated flag observation');
        const flags=Object.freeze({evidence:c.evidence,retry:c.retry});
        // Only these two flags; neither raw output nor gold correctness enters.
        update(m=>evidenceState(m,flags.evidence,flags.retry).probability);
        known.set(c.id,flags);flagUpdates++;
      }
      return Object.freeze([...weights]);
    },
    snapshot(){return {weights:[...weights],flagUpdates,verdictUpdates};}
  };
}

export function mixedRisk(hypotheses,weights,flags){
  return hypotheses.reduce((sum,h,i)=>sum+weights[i]*evidenceState(h.model,flags.evidence,flags.retry).risk,0);
}
