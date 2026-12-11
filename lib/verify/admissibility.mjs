// Proof-or-Stop admissibility gate — seven predicates that every piece of
// evidence must pass before it is admitted into the verification pipeline.
// If any predicate fails, the evidence is rejected and the pipeline stops.
//
import { createHash } from 'node:crypto';

const DEFAULT_FRESHNESS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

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

export function computeEvidenceHash(evidence) {
  // Exclude the hash field itself to avoid self-reference.
  const { hash, ...rest } = evidence;
  return sha256(stableStringify(rest));
}

// Admissibility result — each predicate returns { pass, reason? }.
export class AdmissibilityResult {
  constructor({ predicate, pass, reason, evidenceId }) {
    this.predicate = predicate;
    this.pass = pass;
    this.reason = reason ?? null;
    this.evidenceId = evidenceId ?? null;
    this.timestamp = Date.now();
  }
  toJSON() {
    return { predicate: this.predicate, pass: this.pass, reason: this.reason, evidenceId: this.evidenceId, timestamp: this.timestamp };
  }
}

// Admissibility gate outcome.
export class AdmissibilityDecision {
  constructor({ admissible, results, evidenceId }) {
    this.admissible = admissible;
    this.results = results;
    this.evidenceId = evidenceId ?? null;
    this.timestamp = Date.now();
  }
  get failedPredicates() {
    return this.results.filter((r) => !r.pass);
  }
  toJSON() {
    return {
      admissible: this.admissible,
      results: this.results.map((r) => r.toJSON()),
      evidenceId: this.evidenceId,
      timestamp: this.timestamp,
    };
  }
}

// Configuration for the admissibility gate.
export class AdmissibilityConfig {
  constructor({
    freshnessWindowMs = DEFAULT_FRESHNESS_WINDOW_MS,
    authorizedProducers = new Set(),
    requiredFields = ['id', 'claim', 'evidence', 'producer', 'timestamp', 'hash'],
    requireExecutionAttestation = true,
    requireOutcomeAcceptance = true,
  } = {}) {
    this.freshnessWindowMs = freshnessWindowMs;
    this.authorizedProducers = authorizedProducers;
    this.requiredFields = requiredFields;
    this.requireExecutionAttestation = requireExecutionAttestation;
    this.requireOutcomeAcceptance = requireOutcomeAcceptance;
  }
}

// AdmissibilityGate — Proof-or-Stop. Seven predicates, all must pass.
export class AdmissibilityGate {
  constructor(config = new AdmissibilityConfig()) {
    this.config = config;
  }

  // 1. Fresh — evidence timestamp is within the freshness window.
  checkFresh(evidence) {
    const ts = Number(evidence.timestamp ?? 0);
    const now = Date.now();
    if (!ts || ts > now + 60_000) {
      return new AdmissibilityResult({ predicate: 'Fresh', pass: false, reason: 'evidence timestamp is missing or in the future', evidenceId: evidence.id });
    }
    if (now - ts > this.config.freshnessWindowMs) {
      return new AdmissibilityResult({ predicate: 'Fresh', pass: false, reason: `evidence is stale (${Math.floor((now - ts) / 1000)}s old, window ${this.config.freshnessWindowMs}ms)`, evidenceId: evidence.id });
    }
    return new AdmissibilityResult({ predicate: 'Fresh', pass: true, evidenceId: evidence.id });
  }

  // 2. Complete — all required fields are present and non-empty.
  checkComplete(evidence) {
    const missing = [];
    for (const field of this.config.requiredFields) {
      const v = evidence[field];
      if (v === undefined || v === null || v === '') {
        missing.push(field);
      }
    }
    if (missing.length > 0) {
      return new AdmissibilityResult({ predicate: 'Complete', pass: false, reason: `missing required fields: ${missing.join(', ')}`, evidenceId: evidence.id });
    }
    return new AdmissibilityResult({ predicate: 'Complete', pass: true, evidenceId: evidence.id });
  }

  // 3. IntegrityVerified — content hash matches the declared hash.
  checkIntegrityVerified(evidence) {
    const declared = evidence.hash;
    if (!declared) {
      return new AdmissibilityResult({ predicate: 'IntegrityVerified', pass: false, reason: 'no hash declared on evidence', evidenceId: evidence.id });
    }
    const actual = computeEvidenceHash(evidence);
    if (actual !== declared) {
      return new AdmissibilityResult({ predicate: 'IntegrityVerified', pass: false, reason: `hash mismatch: declared ${declared.slice(0, 12)}..., computed ${actual.slice(0, 12)}...`, evidenceId: evidence.id });
    }
    return new AdmissibilityResult({ predicate: 'IntegrityVerified', pass: true, evidenceId: evidence.id });
  }

  // 4. ProducerAuthorized — producer is in the authorized set.
  checkProducerAuthorized(evidence) {
    const producer = evidence.producer;
    if (!producer) {
      return new AdmissibilityResult({ predicate: 'ProducerAuthorized', pass: false, reason: 'no producer on evidence', evidenceId: evidence.id });
    }
    if (this.config.authorizedProducers.size === 0) {
      // No authorization configured — accept any producer.
      return new AdmissibilityResult({ predicate: 'ProducerAuthorized', pass: true, evidenceId: evidence.id });
    }
    if (!this.config.authorizedProducers.has(producer)) {
      return new AdmissibilityResult({ predicate: 'ProducerAuthorized', pass: false, reason: `producer ${producer} not authorized`, evidenceId: evidence.id });
    }
    return new AdmissibilityResult({ predicate: 'ProducerAuthorized', pass: true, evidenceId: evidence.id });
  }

  // 5. ExecutionAttested — execution is attested (has attestation field).
  checkExecutionAttested(evidence) {
    if (!this.config.requireExecutionAttestation) {
      return new AdmissibilityResult({ predicate: 'ExecutionAttested', pass: true, evidenceId: evidence.id });
    }
    if (!evidence.attestation) {
      return new AdmissibilityResult({ predicate: 'ExecutionAttested', pass: false, reason: 'no execution attestation on evidence', evidenceId: evidence.id });
    }
    return new AdmissibilityResult({ predicate: 'ExecutionAttested', pass: true, evidenceId: evidence.id });
  }

  // 6. Supports — evidence supports the claim (claimHash matches if provided).
  checkSupports(evidence) {
    const claim = evidence.claim;
    if (!claim) {
      return new AdmissibilityResult({ predicate: 'Supports', pass: false, reason: 'no claim on evidence', evidenceId: evidence.id });
    }
    // If a claimHash is declared, verify it matches the claim.
    if (evidence.claimHash) {
      const actual = computeEvidenceHash({ claim });
      if (actual !== evidence.claimHash) {
        return new AdmissibilityResult({ predicate: 'Supports', pass: false, reason: 'claimHash does not match claim', evidenceId: evidence.id });
      }
    }
    return new AdmissibilityResult({ predicate: 'Supports', pass: true, evidenceId: evidence.id });
  }

  // 7. OutcomeAccepted — outcome is accepted (not rejected).
  checkOutcomeAccepted(evidence) {
    if (!this.config.requireOutcomeAcceptance) {
      return new AdmissibilityResult({ predicate: 'OutcomeAccepted', pass: true, evidenceId: evidence.id });
    }
    const outcome = evidence.outcome ?? evidence.status ?? 'accepted';
    if (outcome === 'rejected' || outcome === 'denied' || outcome === 'invalid') {
      return new AdmissibilityResult({ predicate: 'OutcomeAccepted', pass: false, reason: `outcome ${outcome} is not accepted`, evidenceId: evidence.id });
    }
    return new AdmissibilityResult({ predicate: 'OutcomeAccepted', pass: true, evidenceId: evidence.id });
  }

  // Evaluate all seven predicates in order. Returns an AdmissibilityDecision.
  evaluate(evidence) {
    const results = [
      this.checkFresh(evidence),
      this.checkComplete(evidence),
      this.checkIntegrityVerified(evidence),
      this.checkProducerAuthorized(evidence),
      this.checkExecutionAttested(evidence),
      this.checkSupports(evidence),
      this.checkOutcomeAccepted(evidence),
    ];
    const admissible = results.every((r) => r.pass);
    return new AdmissibilityDecision({ admissible, results, evidenceId: evidence.id });
  }

  // Evaluate and throw if not admissible (Proof-or-Stop: stop on failure).
  assertAdmissible(evidence) {
    const decision = this.evaluate(evidence);
    if (!decision.admissible) {
      const failed = decision.failedPredicates.map((r) => `${r.predicate}: ${r.reason}`).join('; ');
      const err = new Error(`Proof-or-Stop: evidence ${evidence.id} not admissible — ${failed}`);
      err.code = 'EVIDENCE_INADMISSIBLE';
      err.decision = decision;
      throw err;
    }
    return decision;
  }
}

export function makeAdmissibilityGate(config) {
  return new AdmissibilityGate(config);
}
