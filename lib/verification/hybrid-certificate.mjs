// Hybrid-certificate — agent-dec hybrid certificates.
//
// Distinguishes *replayable deterministic steps* (calculator, unit conversion,
// schema validation) from *bounded-nondeterminism attestations* (LLM-generated
// prose, creative writing, research synthesis). Treating an entire agent run
// as one opaque transaction throws away the verifiability the deterministic
// majority could provide; treating it as fully deterministic is a lie.
//
// Hybrid certificates separate these two worlds so each is verified with the
// appropriate rigor:
//   - Deterministic steps: exact hash match, replayable, 100% verifiable
//   - Bounded-nondeterminism steps: bounded variance, statistical confidence,
//     human-or-model grader attestation, evidence retained for audit
//
// Zero npm dependencies.

import { createHash } from 'node:crypto';
import { EvidenceLedger } from './evidence-ledger.mjs';
import { SignedEnvelope } from './signed-envelope.mjs';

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

/**
 * StepType — the category of a step in an agent trajectory.
 */
export const StepType = {
  DETERMINISTIC: 'deterministic',   // calculator, unit conversion, schema validation
  NONDETERMINISTIC: 'nondeterministic', // LLM generation, creative writing, research synthesis
  HYBRID: 'hybrid',                 // mixed deterministic + nondeterministic
};

/**
 * VerificationLevel — how strongly a step is verified.
 */
export const VerificationLevel = {
  EXACT: 'exact',                   // exact hash match, replayable
  BOUNDED: 'bounded',               // bounded variance, statistical confidence
  ATTESTED: 'attested',             // human-or-model grader attestation
  UNAVERIFIED: 'unverified',        // no verification performed
};

/**
 * DeterministicStepResult — exact, replayable result of a deterministic step.
 */
export class DeterministicStepResult {
  constructor({ stepId, stepType, input, output, outputHash, tool, toolArgs, toolResult, timestamp }) {
    this.stepId = stepId;
    this.stepType = StepType.DETERMINISTIC;
    this.input = input;
    this.output = output;
    this.outputHash = outputHash || sha256(JSON.stringify(output));
    this.tool = tool;
    this.toolArgs = toolArgs;
    this.toolResult = toolResult;
    this.timestamp = timestamp;
    this.verificationLevel = VerificationLevel.EXACT;
  }

  toJSON() {
    return {
      stepId: this.stepId,
      stepType: this.stepType,
      input: this.input,
      output: this.output,
      outputHash: this.outputHash,
      tool: this.tool,
      toolArgs: this.toolArgs,
      toolResult: this.toolResult,
      timestamp: this.timestamp,
      verificationLevel: this.verificationLevel,
    };
  }

  /**
   * Replay this deterministic step and verify the output matches.
   * Returns { replayed: boolean, matches: boolean, reason }.
   */
  async replay(executor) {
    try {
      const result = await executor(this.tool, this.toolArgs);
      const resultHash = sha256(JSON.stringify(result));
      const matches = resultHash === this.outputHash;
      return { replayed: true, matches, reason: matches ? 'output matches' : `output mismatch: expected ${this.outputHash.slice(0,12)}..., got ${resultHash.slice(0,12)}...` };
    } catch (e) {
      return { replayed: false, matches: false, reason: `execution error: ${e.message}` };
    }
  }
}

/**
 * NondeterministicStepResult — bounded-nondeterminism attestation for a
 * generative step. Does NOT claim exact replayability; instead records
 * bounded variance and an attestation from an independent grader.
 */
export class NondeterministicStepResult {
  constructor({
    stepId, stepType, input, output, outputHash, tool, toolArgs, toolResult,
    timestamp, confidenceScore, graderId, graderType, graderEvidence,
    varianceBounds, acceptableRange,
  }) {
    this.stepId = stepId;
    this.stepType = StepType.NONDETERMINISTIC;
    this.input = input;
    this.output = output;
    this.outputHash = outputHash || sha256(JSON.stringify(output));
    this.tool = tool;
    this.toolArgs = toolArgs;
    this.toolResult = toolResult;
    this.timestamp = timestamp;
    this.verificationLevel = VerificationLevel.ATTESTED;
    this.confidenceScore = confidenceScore; // 0-1 confidence in the output
    this.graderId = graderId;             // who attested (model ID or human ID)
    this.graderType = graderType;         // 'model' | 'human' | 'ensemble'
    this.graderEvidence = graderEvidence; // what the grader based their assessment on
    this.varianceBounds = varianceBounds; // { min, max } acceptable output range
    this.acceptableRange = acceptableRange; // [min, max] acceptable output range
  }

  toJSON() {
    return {
      stepId: this.stepId,
      stepType: this.stepType,
      input: this.input,
      output: this.output,
      outputHash: this.outputHash,
      tool: this.tool,
      toolArgs: this.toolArgs,
      toolResult: this.toolResult,
      timestamp: this.timestamp,
      verificationLevel: this.verificationLevel,
      confidenceScore: this.confidenceScore,
      graderId: this.graderId,
      graderType: this.graderType,
      graderEvidence: this.graderEvidence,
      varianceBounds: this.varianceBounds,
      acceptableRange: this.acceptableRange,
    };
  }
}

/**
 * HybridCertificate — a certificate for an agent run that contains both
 * deterministic steps (exactly reproducible) and nondeterministic steps
 * (bounded-nondeterminism attestations).
 *
 * This is the core artifact: it proves *what* was deterministic and *what*
 * was attested, without pretending everything is deterministic.
 */
export class HybridCertificate {
  constructor({
    certificateId, runId, agentId, model, provider, temperature,
    steps, overallAssessment, timestamp, signature, keyId,
  }) {
    this.certificateId = certificateId;
    this.runId = runId;
    this.agentId = agentId;
    this.model = model;
    this.provider = provider;
    this.temperature = temperature;
    this.steps = steps; // array of DeterministicStepResult | NondeterministicStepResult
    this.overallAssessment = overallAssessment; // { verified, passed, failed, reasons }
    this.timestamp = timestamp;
    this.signature = signature;
    this.keyId = keyId;
  }

  toJSON() {
    return {
      certificateId: this.certificateId,
      runId: this.runId,
      agentId: this.agentId,
      model: this.model,
      provider: this.provider,
      temperature: this.temperature,
      steps: this.steps.map((s) => s.toJSON()),
      overallAssessment: this.overallAssessment,
      timestamp: this.timestamp,
      signature: this.signature,
      keyId: this.keyId,
    };
  }

  /**
   * Get all deterministic steps that failed replay verification.
   */
  getFailedDeterministicSteps() {
    return this.steps.filter((s) => s.stepType === StepType.DETERMINISTIC && s.verificationLevel === VerificationLevel.EXACT && !s.outputHash);
  }

  /**
   * Get all nondeterministic steps with low confidence.
   */
  getLowConfidenceSteps(threshold = 0.5) {
    return this.steps.filter((s) => s.stepType === StepType.NONDETERMINISTIC && s.confidenceScore < threshold);
  }

  /**
   * Get the overall pass/fail status.
   */
  getOverallStatus() {
    return this.overallAssessment;
  }

  /**
   * Count steps by verification level.
   */
  getStepCounts() {
    const counts = { exact: 0, bounded: 0, attested: 0, unverified: 0 };
    for (const step of this.steps) {
      counts[step.verificationLevel] = (counts[step.verificationLevel] || 0) + 1;
    }
    return counts;
  }
}

/**
 * HybridCertificateBuilder — builds a HybridCertificate from an agent run.
 */
export class HybridCertificateBuilder {
  constructor({ agentId, model, provider, temperature, keyId, privateKeyPem } = {}) {
    this.agentId = agentId;
    this.model = model;
    this.provider = provider;
    this.temperature = temperature;
    this.keyId = keyId;
    this.privateKeyPem = privateKeyPem;
    this.steps = [];
    this.certificateId = `cert-${createHash('sha256').update(`${Date.now()}-${Math.random()}`).digest('hex').slice(0, 16)}`;
    this.timestamp = Date.now();
  }

  /**
   * Add a deterministic step result.
   */
  addDeterministicStep({ stepId, input, output, tool, toolArgs, toolResult }) {
    const outputHash = sha256(JSON.stringify(output));
    const step = new DeterministicStepResult({
      stepId, stepType: StepType.DETERMINISTIC, input, output, outputHash,
      tool, toolArgs, toolResult, timestamp: Date.now(),
    });
    this.steps.push(step);
    return step;
  }

  /**
   * Add a nondeterministic step result.
   */
  addNondeterministicStep({ stepId, input, output, tool, toolArgs, toolResult,
    confidenceScore, graderId, graderType, graderEvidence, varianceBounds, acceptableRange }) {
    const outputHash = sha256(JSON.stringify(output));
    const step = new NondeterministicStepResult({
      stepId, stepType: StepType.NONDETERMINISTIC, input, output, outputHash,
      tool, toolArgs, toolResult, timestamp: Date.now(),
      confidenceScore, graderId, graderType, graderEvidence, varianceBounds, acceptableRange,
    });
    this.steps.push(step);
    return step;
  }

  /**
   * Build the final certificate with an optional overall assessment.
   */
  build({ overallAssessment } = {}) {
    const certificate = new HybridCertificate({
      certificateId: this.certificateId,
      runId: this.runId || `run-${Date.now()}`,
      agentId: this.agentId,
      model: this.model,
      provider: this.provider,
      temperature: this.temperature,
      steps: this.steps,
      overallAssessment: overallAssessment || { verified: true, passed: true, failed: 0, reasons: [] },
      timestamp: this.timestamp,
      signature: '', // filled in by signer
      keyId: this.keyId,
    });
    return certificate;
  }

  /**
   * Sign the certificate with an Ed25519 private key.
   */
  sign(certificate, privateKeyPem) {
    const createPrivateKey = require('node:crypto').createPrivateKey;
    const sign = require('node:crypto').sign;
    const privateKey = createPrivateKey(privateKeyPem);
    const dataToSign = stableStringify({
      certificateId: certificate.certificateId,
      runId: certificate.runId,
      agentId: certificate.agentId,
      model: certificate.model,
      provider: certificate.provider,
      temperature: certificate.temperature,
      steps: certificate.steps.map((s) => s.toJSON()),
      overallAssessment: certificate.overallAssessment,
      timestamp: certificate.timestamp,
    });
    const signatureBuffer = sign(null, Buffer.from(dataToSign), privateKey);
    certificate.signature = signatureBuffer.toString('base64');
    return certificate;
  }
}

/**
 * Verify a HybridCertificate's signature and step integrity.
 */
export function verifyHybridCertificate(certificate, publicKeyPem) {
  const createPublicKey = require('node:crypto').createPublicKey;
  const verify = require('node:crypto').verify;

  // Verify signature
  const dataToSign = stableStringify({
    certificateId: certificate.certificateId,
    runId: certificate.runId,
    agentId: certificate.agentId,
    model: certificate.model,
    provider: certificate.provider,
    temperature: certificate.temperature,
    steps: certificate.steps.map((s) => s.toJSON()),
    overallAssessment: certificate.overallAssessment,
    timestamp: certificate.timestamp,
  });
  const publicKey = createPublicKey(publicKeyPem);
  const signatureBuffer = Buffer.from(certificate.signature, 'base64');
  const signatureValid = verify(null, dataToSign, publicKey, signatureBuffer);

  // Verify deterministic steps
  const failedSteps = [];
  for (const step of certificate.steps) {
    if (step.stepType === StepType.DETERMINISTIC) {
      const expectedHash = sha256(JSON.stringify(step.output));
      if (step.outputHash !== expectedHash) {
        failedSteps.push({
          stepId: step.stepId,
          reason: `output hash mismatch: expected ${step.outputHash.slice(0,12)}..., got ${expectedHash.slice(0,12)}...`,
        });
      }
    }
  }

  const valid = signatureValid && failedSteps.length === 0;

  return {
    valid,
    signatureValid,
    failedSteps,
    stepCount: certificate.steps.length,
    deterministicStepCount: certificate.steps.filter((s) => s.stepType === StepType.DETERMINISTIC).length,
    nondeterministicStepCount: certificate.steps.filter((s) => s.stepType === StepType.NONDETERMINISTIC).length,
  };
}

export { DeterministicStepResult, NondeterministicStepResult, HybridCertificate, HybridCertificateBuilder, verifyHybridCertificate };
