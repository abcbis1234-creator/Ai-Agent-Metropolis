import { verifySignedCompetenceEvidence } from './evaluation/competence-evidence.mjs';

function cleanOwner(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new TypeError('owner must be a non-empty identifier');
  }
  return value;
}

export class CompetenceRegistry {
  constructor(store, capabilities, {
    trustedKeys = {},
    suites = {},
    minHeldOutCases = 10,
    minScore = 0.9,
    now = Date.now,
    maxAgeMs,
  } = {}) {
    if (!store || typeof store.appendCompetenceAssessment !== 'function'
      || typeof store.listCompetenceAssessments !== 'function') {
      throw new TypeError('CompetenceRegistry requires a compatible store');
    }
    if (!capabilities || typeof capabilities.get !== 'function') {
      throw new TypeError('CompetenceRegistry requires a capability registry');
    }
    this.store = store;
    this.capabilities = capabilities;
    this.trustedKeys = trustedKeys;
    this.suites = suites;
    this.minHeldOutCases = minHeldOutCases;
    this.minScore = minScore;
    this.now = now;
    this.maxAgeMs = maxAgeMs;
    this.pendingWrites = 0;
    this.storageUncertain = false;
  }

  history({ owner, citizenId, capabilityId, capabilityVersion } = {}) {
    owner = cleanOwner(owner);
    return this.store.listCompetenceAssessments({ owner, citizenId, capabilityId, capabilityVersion });
  }

  get({ owner, citizenId, capabilityId } = {}) {
    owner = cleanOwner(owner);
    if (typeof citizenId !== 'string' || !citizenId.trim()) throw new TypeError('citizenId is required');
    if (typeof capabilityId !== 'string' || !capabilityId.trim()) throw new TypeError('capabilityId is required');

    const citizen = this.store.getCitizen(citizenId);
    if (!citizen || citizen.owner !== owner) return { status: 'not_found', latest: null, history: [] };
    const assignment = citizen.skills?.[capabilityId];
    if (!assignment) return { status: 'unassigned', latest: null, history: [] };

    const capability = this.capabilities.get(capabilityId);
    const history = this.history({
      owner, citizenId, capabilityId, capabilityVersion: assignment.version,
    });
    // Issuance time comes from the signed statement, not ingestion order.
    // A delayed older pass must not hide a newer failure.
    const ordered = [...history].sort((a, b) => (b.statement?.issuedAt ?? 0) - (a.statement?.issuedAt ?? 0));
    const latest = ordered[0] ?? null;

    // Competence never carries forward to a different capability version.
    if (!capability || capability.status !== 'approved'
      || assignment.version !== capability.version || assignment.skillId !== capability.skillId) {
      return { status: 'needs_reassessment', latest, history };
    }

    if (this.storageUncertain || this.pendingWrites) return { status: 'needs_reassessment', latest, history };
    if (!latest) return { status: 'assigned', latest, history };
    // Two distinct statements issued at the same time have no reliable
    // temporal order. Require a fresh assessment instead of guessing.
    if (ordered[1]?.statement?.issuedAt === latest.statement?.issuedAt) {
      return { status: 'needs_reassessment', latest, history };
    }
    const suite = Object.hasOwn(this.suites, capabilityId) ? this.suites[capabilityId] : null;
    const keyId = latest.keyId;
    const publicKey = typeof keyId === 'string' && Object.hasOwn(this.trustedKeys, keyId) ? this.trustedKeys[keyId] : null;
    if (!suite || !publicKey) return { status: 'needs_reassessment', latest, history };
    let verification;
    try {
      // Re-evaluate the exact signed bytes against current trust, manifest,
      // suite, expiry and thresholds. Never use a cached claimed outcome.
      verification = verifySignedCompetenceEvidence({
        statement: latest.statement, signature: latest.signature, keyId,
      }, {
        publicKey, expectedKeyId: keyId,
        expectedSubject: {
          ownerId: owner, citizenId, capabilityId, capabilityVersion: capability.version,
          manifestHash: capability.manifestHash, suiteId: suite.suiteId, suiteHash: suite.suiteHash,
        },
        now: this.now(), maxAgeMs: this.maxAgeMs, minHeldOutCases: this.minHeldOutCases, minScore: this.minScore,
      });
      if (verification.statementDigest !== latest.statementDigest || verification.assessmentId !== latest.assessmentId
        || verification.outcome !== latest.outcome || verification.issuedAt !== latest.issuedAt) {
        return { status: 'needs_reassessment', latest, history };
      }
    } catch { return { status: 'needs_reassessment', latest, history }; }
    const status = verification.outcome === 'pass' ? 'competent'
      : verification.outcome === 'fail' ? 'not_competent' : 'inconclusive';
    return { status, latest, history };
  }

  async recordAssessment(citizenId, capabilityId, envelope, { owner = 'anon' } = {}) {
    owner = cleanOwner(owner);
    if (this.storageUncertain) throw Error('Competence storage requires reconciliation');
    if (typeof citizenId !== 'string' || !citizenId.trim()) throw new TypeError('citizenId is required');
    if (typeof capabilityId !== 'string' || !capabilityId.trim()) throw new TypeError('capabilityId is required');

    const citizen = this.store.getCitizen(citizenId);
    if (!citizen || citizen.owner !== owner) {
      const error = new Error('citizen not found');
      error.code = 'CITIZEN_NOT_FOUND';
      throw error;
    }
    const assignment = citizen.skills?.[capabilityId];
    if (!assignment || !['assigned', 'competent'].includes(assignment.status)) {
      const error = new Error('capability must be assigned to this citizen before assessment');
      error.code = 'CAPABILITY_NOT_ASSIGNED';
      throw error;
    }
    const capability = this.capabilities.get(capabilityId);
    if (!capability || capability.status !== 'approved') {
      const error = new Error('only an approved capability can be assessed');
      error.code = 'CAPABILITY_NOT_APPROVED';
      throw error;
    }
    if (assignment.version !== capability.version || assignment.skillId !== capability.skillId) {
      throw new Error('citizen assignment does not match the approved capability version');
    }
    if (typeof capability.manifestHash !== 'string' || !/^[a-f0-9]{64}$/.test(capability.manifestHash)) {
      throw new Error('approved capability manifest hash is invalid');
    }

    const suite = Object.hasOwn(this.suites, capabilityId) ? this.suites[capabilityId] : null;
    if (!suite || typeof suite.suiteId !== 'string' || !suite.suiteId.trim()
      || !/^[a-f0-9]{64}$/.test(suite.suiteHash ?? '')) {
      throw new Error('trusted assessment suite is not configured for this capability version');
    }
    const keyId = envelope?.keyId;
    const publicKey = typeof keyId === 'string' && Object.hasOwn(this.trustedKeys, keyId) ? this.trustedKeys[keyId] : null;
    if (!publicKey) throw new Error('competence evidence signer is not trusted');

    const expectedSubject = {
      ownerId: owner,
      citizenId,
      capabilityId,
      capabilityVersion: capability.version,
      manifestHash: capability.manifestHash,
      suiteId: suite.suiteId,
      suiteHash: suite.suiteHash,
    };
    const verification = verifySignedCompetenceEvidence(envelope, {
      publicKey,
      expectedSubject,
      expectedKeyId: keyId,
      now: this.now(),
      maxAgeMs: this.maxAgeMs,
      minHeldOutCases: this.minHeldOutCases,
      minScore: this.minScore,
    });

    const record = {
      assessmentId: verification.assessmentId,
      owner,
      citizenId,
      capabilityId,
      capabilityVersion: capability.version,
      outcome: verification.outcome,
      reason: verification.reason,
      statementDigest: verification.statementDigest,
      keyId: verification.keyId,
      evaluatorVersion: verification.evaluatorVersion,
      issuedAt: verification.issuedAt,
      verifiedAt: this.now(),
      suiteId: suite.suiteId,
      suiteHash: suite.suiteHash,
      manifestHash: capability.manifestHash,
      heldOut: verification.heldOut,
      candidateScore: verification.candidateScore,
      gates: verification.gates,
      statement: envelope.statement,
      signature: envelope.signature,
    };
    this.pendingWrites++;
    try { return await this.store.appendCompetenceAssessment(record); }
    catch (error) {
      if (error.code !== 'ASSESSMENT_ALREADY_RECORDED') this.storageUncertain = true;
      throw error;
    } finally { this.pendingWrites--; }
  }
}
