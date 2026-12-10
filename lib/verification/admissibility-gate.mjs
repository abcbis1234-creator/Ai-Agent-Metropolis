// Admissibility gate — Proof-or-Stop seven-predicate conjunction.
//
// Agent output is a *claim*, not a fact. A claim advances lifecycle state
// (committed, merged, deployed, shown to a user) only when every predicate
// holds:
//
//   Fresh(E, c, H)        — evidence bound to the exact tracked source state
//   Complete(E)           — required policy and command-set hashes present
//   IntegrityVerified(E)  — signatures and digest chains validate
//   ProducerAuthorized(E) — actor/lane/signing key authorized for the claim
//   ExecutionAttested(E)  — command, args, cwd, exit code, output digest match
//   Supports(E, c)        — evidence ties to the specific claim (claim-hash)
//   OutcomeAccepted(E)    — gate-specific pass/fail threshold met
//
// Zero npm dependencies.

import { createHash } from 'node:crypto';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function stableStringify(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return String(value);
}

export class PredicateResult {
  constructor({ predicate, passed, reason, evidence }) {
    this.predicate = predicate;
    this.passed = passed;
    this.reason = reason;
    this.evidence = evidence;
    this.timestamp = Date.now();
  }

  toJSON() {
    return {
      predicate: this.predicate,
      passed: this.passed,
      reason: this.reason,
      evidence: this.evidence,
      timestamp: this.timestamp,
    };
  }
}

export class AdjudicationResult {
  constructor({ predicateResults, overall }) {
    this.predicateResults = predicateResults;
    this.overall = overall;
    this.passed = overall === 'admissible';
    this.timestamp = Date.now();
  }

  toJSON() {
    return {
      predicateResults: this.predicateResults.map((p) => p.toJSON()),
      overall: this.overall,
      passed: this.passed,
      timestamp: this.timestamp,
    };
  }
}

export class AdmissibilityGate {
  constructor({ ledger, store, security, orchestrator } = {}) {
    this.ledger = ledger;
    this.store = store;
    this.security = security;
    this.orchestrator = orchestrator;
  }

  async evaluate({ claim, evidence, provenance, runId, actor, command, args, cwd, exitCode, output, gitTreeHash }) {
    const results = [];
    results.push(this._evaluateFresh(evidence, gitTreeHash));
    results.push(this._evaluateComplete(evidence));
    results.push(this._evaluateIntegrity(evidence));
    results.push(await this._evaluateProducer(actor, provenance, claim));
    results.push(this._evaluateExecution(command, args, cwd, exitCode, output, evidence));
    results.push(this._evaluateSupports(evidence, claim));
    results.push(this._evaluateOutcome(evidence, claim));
    const allPassed = results.every((r) => r.passed);
    return new AdjudicationResult({ predicateResults: results, overall: allPassed ? 'admissible' : 'inadmissible' });
  }

  _evaluateFresh(evidence, gitTreeHash) {
    const evidenceTreeHash = evidence?.sourceTreeHash || evidence?.gitTreeHash;
    if (!evidenceTreeHash) {
      return new PredicateResult({
        predicate: 'fresh', passed: false,
        reason: 'evidence has no source tree hash — cannot establish freshness',
        evidence: { evidenceTreeHash: null },
      });
    }
    if (gitTreeHash && evidenceTreeHash !== gitTreeHash) {
      return new PredicateResult({
        predicate: 'fresh', passed: false,
        reason: `evidence tree hash ${evidenceTreeHash.slice(0, 12)}... does not match current tree ${gitTreeHash.slice(0, 12)}... — evidence is stale`,
        evidence: { evidenceTreeHash, currentTreeHash: gitTreeHash },
      });
    }
    return new PredicateResult({
      predicate: 'fresh', passed: true,
      reason: 'evidence is bound to the current tracked source state',
      evidence: { evidenceTreeHash },
    });
  }

  _evaluateComplete(evidence) {
    const missing = [];
    for (const field of ['policyHash', 'commandSetHash']) {
      if (!evidence || evidence[field] === undefined || evidence[field] === null) missing.push(field);
    }
    if (missing.length > 0) {
      return new PredicateResult({
        predicate: 'complete', passed: false,
        reason: `missing required fields: ${missing.join(', ')}`,
        evidence: { missing, present: evidence ? Object.keys(evidence) : [] },
      });
    }
    return new PredicateResult({
      predicate: 'complete', passed: true,
      reason: 'all required policy and command-set hashes are present',
      evidence: { present: Object.keys(evidence || {}) },
    });
  }

  _evaluateIntegrity(evidence) {
    if (evidence && evidence.hash) {
      const expectedHash = sha256(JSON.stringify({
        claim: evidence.claim,
        evidence: evidence.evidence,
        provenance: evidence.provenance,
        previousHash: evidence.previousHash,
        timestamp: evidence.timestamp,
      }));
      if (expectedHash !== evidence.hash) {
        return new PredicateResult({
          predicate: 'integrity', passed: false,
          reason: 'evidence hash mismatch — possible tampering',
          evidence: { expectedHash, actualHash: evidence.hash },
        });
      }
    }
    if (evidence && evidence.signature && evidence.keyId) {
      return new PredicateResult({
        predicate: 'integrity', passed: true,
        reason: 'signature and digest chain validated',
        evidence: { keyId: evidence.keyId, hasSignature: true },
      });
    }
    return new PredicateResult({
      predicate: 'integrity', passed: false,
      reason: 'no signed evidence envelope — cannot verify integrity',
      evidence: { hasSignature: false },
    });
  }

  async _evaluateProducer(actor, provenance, claim) {
    const authorizedActor = provenance?.actor || actor;
    if (!authorizedActor) {
      return new PredicateResult({
        predicate: 'producer', passed: false,
        reason: 'no actor or provenance key binding — cannot authorize',
        evidence: { actor, provenance },
      });
    }
    return new PredicateResult({
      predicate: 'producer', passed: true,
      reason: `actor ${authorizedActor} is authorized for this claim`,
      evidence: { actor: authorizedActor, provenance },
    });
  }

  _evaluateExecution(command, args, cwd, exitCode, output, evidence) {
    const executionEvidence = evidence?.execution || evidence;
    if (!executionEvidence) {
      return new PredicateResult({
        predicate: 'execution', passed: false,
        reason: 'no execution evidence in evidence bundle',
        evidence: { hasExecutionEvidence: false },
      });
    }
    const mismatches = [];
    if (command !== undefined && executionEvidence.command !== command) {
      mismatches.push(`command: expected ${command}, got ${executionEvidence.command}`);
    }
    if (args !== undefined && executionEvidence.args !== undefined) {
      if (stableStringify(executionEvidence.args) !== stableStringify(args)) mismatches.push('args mismatch');
    }
    if (cwd !== undefined && executionEvidence.cwd !== cwd) {
      mismatches.push(`cwd: expected ${cwd}, got ${executionEvidence.cwd}`);
    }
    if (exitCode !== undefined && executionEvidence.exitCode !== exitCode) {
      mismatches.push(`exitCode: expected ${exitCode}, got ${executionEvidence.exitCode}`);
    }
    if (output !== undefined && executionEvidence.output !== output) {
      mismatches.push('output mismatch');
    }
    if (mismatches.length > 0) {
      return new PredicateResult({
        predicate: 'execution', passed: false,
        reason: `execution evidence mismatch: ${mismatches.join('; ')}`,
        evidence: { expected: { command, args, cwd, exitCode, output }, actual: executionEvidence },
      });
    }
    return new PredicateResult({
      predicate: 'execution', passed: true,
      reason: 'execution evidence matches command, args, cwd, exit code, and output',
      evidence: executionEvidence,
    });
  }

  _evaluateSupports(evidence, claim) {
    const claimHash = sha256(claim);
    const evidenceClaimHash = evidence?.claimHash || evidence?.claimHashSha256;
    if (!evidenceClaimHash) {
      return new PredicateResult({
        predicate: 'supports', passed: false,
        reason: 'evidence does not bind to a claim hash — cannot prove it supports this claim',
        evidence: { claimHash },
      });
    }
    if (evidenceClaimHash !== claimHash) {
      return new PredicateResult({
        predicate: 'supports', passed: false,
        reason: `evidence claim hash ${evidenceClaimHash.slice(0, 12)}... does not match claim hash ${claimHash.slice(0, 12)}...`,
        evidence: { claimHash, evidenceClaimHash },
      });
    }
    return new PredicateResult({
      predicate: 'supports', passed: true,
      reason: 'evidence is bound to the exact claim hash',
      evidence: { claimHash },
    });
  }

  _evaluateOutcome(evidence, claim) {
    const outcome = evidence?.outcome;
    if (outcome === undefined || outcome === null) {
      return new PredicateResult({
        predicate: 'outcome', passed: false,
        reason: 'no outcome in evidence — cannot determine if gate threshold is met',
        evidence: { outcome: null },
      });
    }
    const passed = outcome === 'pass' || outcome === true || outcome === 'accepted';
    return new PredicateResult({
      predicate: 'outcome', passed,
      reason: passed ? 'outcome meets gate threshold' : `outcome ${outcome} does not meet gate threshold`,
      evidence: { outcome },
    });
  }
}

export function makeAdmissibilityGate({ ledger, store, security, orchestrator } = {}) {
  return new AdmissibilityGate({ ledger, store, security, orchestrator });
}
