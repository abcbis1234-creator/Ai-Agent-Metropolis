// Unified verification gate — combines Proof-or-Stop admissibility,
// LedgerMind claim-citation enforcement, and Matrix Scroll signed envelopes
// into a single pre-push verification pipeline.
//
// The gate evaluates evidence in three layers:
//   1. Admissibility — seven predicates must all pass (Proof-or-Stop)
//   2. Claim-Ledger — every claim must cite an active ledger entry
//   3. Envelope — pre-push signed commit envelope must verify
//
// If any layer fails, the evidence is rejected and the pipeline stops.
//
import { AdmissibilityGate, AdmissibilityConfig } from './admissibility.mjs';
import { ClaimLedger } from './claim-ledger.mjs';
import { EnvelopeVerifier } from './envelope.mjs';

// VerificationGate result — combined outcome from all three layers.
export class VerificationResult {
  constructor({ admissible, citationValid, envelopeValid, layerResults, evidenceId }) {
    this.admissible = admissible;
    this.citationValid = citationValid;
    this.envelopeValid = envelopeValid;
    this.layerResults = layerResults;
    this.evidenceId = evidenceId ?? null;
    this.timestamp = Date.now();
    this.passed = admissible && citationValid && envelopeValid;
  }
  get failedLayers() {
    const failed = [];
    if (!this.admissible) failed.push('admissibility');
    if (!this.citationValid) failed.push('citation');
    if (!this.envelopeValid) failed.push('envelope');
    return failed;
  }
  toJSON() {
    return {
      passed: this.passed,
      admissible: this.admissible,
      citationValid: this.citationValid,
      envelopeValid: this.envelopeValid,
      failedLayers: this.failedLayers,
      layerResults: this.layerResults,
      evidenceId: this.evidenceId,
      timestamp: this.timestamp,
    };
  }
}

// VerificationGate — unified pre-push verification gate.
export class VerificationGate {
  constructor({
    admissibilityConfig = new AdmissibilityConfig(),
    claimLedger = null,
    envelopeVerifier = null,
    requireCitation = true,
    requireEnvelope = true,
  } = {}) {
    this.admissibilityGate = new AdmissibilityGate(admissibilityConfig);
    this.claimLedger = claimLedger;
    this.envelopeVerifier = envelopeVerifier;
    this.requireCitation = requireCitation;
    this.requireEnvelope = requireEnvelope;
  }

  // Evaluate evidence through all three layers.
  // evidence: { id, claim, evidence, producer, timestamp, hash, ... }
  // envelope: CommitEnvelope or null
  // claimId: optional ID for claim-citation lookup
  async evaluate({ evidence, envelope, claimId }) {
    const layerResults = {};

    // Layer 1: Admissibility (Proof-or-Stop).
    const admissibilityDecision = this.admissibilityGate.evaluate(evidence);
    layerResults.admissibility = admissibilityDecision.toJSON();
    const admissible = admissibilityDecision.admissible;

    // Layer 2: Claim-Ledger citation check.
    let citationValid = true;
    let citationReason = null;
    if (this.requireCitation && claimId && this.claimLedger) {
      const citationCheck = this.claimLedger.checkCitation(claimId);
      citationValid = citationCheck.valid;
      citationReason = citationCheck.reason;
      layerResults.citation = { valid: citationValid, reason: citationReason };
    } else if (this.requireCitation && !claimId) {
      citationValid = false;
      citationReason = 'no claimId provided for citation check';
      layerResults.citation = { valid: false, reason: citationReason };
    } else {
      layerResults.citation = { valid: true, reason: 'citation check skipped' };
    }

    // Layer 3: Envelope verification (Matrix Scroll).
    let envelopeValid = true;
    let envelopeReason = null;
    if (this.requireEnvelope && envelope) {
      if (this.envelopeVerifier) {
        const envelopeCheck = this.envelopeVerifier.verify(envelope);
        envelopeValid = envelopeCheck.valid;
        envelopeReason = envelopeCheck.reason;
        layerResults.envelope = { valid: envelopeValid, reason: envelopeReason };
      } else {
        envelopeValid = false;
        envelopeReason = 'no envelope verifier configured';
        layerResults.envelope = { valid: false, reason: envelopeReason };
      }
    } else if (this.requireEnvelope && !envelope) {
      envelopeValid = false;
      envelopeReason = 'no envelope provided';
      layerResults.envelope = { valid: false, reason: envelopeReason };
    } else {
      layerResults.envelope = { valid: true, reason: 'envelope check skipped' };
    }

    const passed = admissible && citationValid && envelopeValid;
    return new VerificationResult({
      admissible,
      citationValid,
      envelopeValid,
      layerResults,
      evidenceId: evidence.id,
    });
  }

  // Evaluate and throw if verification fails (Proof-or-Stop).
  async assertVerified({ evidence, envelope, claimId }) {
    const result = await this.evaluate({ evidence, envelope, claimId });
    if (!result.passed) {
      const failed = result.failedLayers.join(', ');
      const details = Object.entries(result.layerResults)
        .map(([layer, res]) => `${layer}: ${res.reason ?? 'failed'}`)
        .join('; ');
      const err = new Error(`Verification gate failed on layer(s): ${failed} — ${details}`);
      err.code = 'VERIFICATION_FAILED';
      err.result = result;
      throw err;
    }
    return result;
  }

  // Decompose a complex claim into atomic claims via the claim ledger.
  decomposeClaim({ claimText, citations, evidenceHash, claimId }) {
    if (!this.claimLedger) {
      throw new Error('no claim ledger configured');
    }
    return this.claimLedger.decompose({ claimText, citations, evidenceHash, claimId });
  }
}

export function makeVerificationGate(options) {
  return new VerificationGate(options);
}
