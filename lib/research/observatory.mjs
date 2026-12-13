// Knowledge Observatory — daily research department for Agent Metropolis.
//
// Discovers information on the web, filters it through the trust pipeline,
// verifies claims through the claim gate, and stores ONLY verified knowledge
// into Metropolis memory (with ledger citations). Unverified claims are
// reported as flagged, never memorized — the filtration layer your vision
// requires: explore, come home, show what was found, store only what's proven.
//
// The research backend (DeepResearcher: search + fetch + filtration +
// synthesis) is injectable via researchFn for tests and offline use.

import { deepResearch } from './deep.mjs';
import { verifyClaims } from '../verification/claim-gate.mjs';

export async function learnFromWeb(topic, archivist, { ledger = null, signal, researchFn = deepResearch } = {}) {
  const research = await researchFn(topic, { signal });
  const findings = research.findings ?? [];
  const text = research.synthesis
    || findings.map((f) => f.content || f.snippet || '').join('\n\n');

  const gate = await verifyClaims(text, archivist, { ledger });

  const recorded = [];
  for (const v of gate.verified) {
    let memoryId = null;
    try {
      const entry = await archivist.record({
        type: 'semantic',
        text: v.claim,
        importance: 3,
        tags: ['observatory', 'knowledge'],
        provenance: [topic],
        confidence: 0.8,
      });
      memoryId = entry?.id ?? null;
    } catch { /* memory write is best-effort; citation still recorded below */ }
    recorded.push({ claim: v.claim, memoryId, citation: v.citation ?? null, verifier: v.type });
  }

  return {
    topic,
    iterations: research.iterations ?? 0,
    pagesVisited: research.pagesVisited ?? 0,
    findingsCount: findings.length,
    sources: findings.map((f) => f.url),
    verifiedCount: gate.verifiedCount,
    flaggedCount: gate.unverifiedCount,
    flagged: gate.unverified.map((u) => ({ claim: u.claim, type: u.type, reason: u.reason })),
    recorded,
  };
}

export function makeObservatory(archivist, opts = {}) {
  return {
    learn: (topic, o = {}) => learnFromWeb(topic, archivist, { ...opts, ...o }),
  };
}
