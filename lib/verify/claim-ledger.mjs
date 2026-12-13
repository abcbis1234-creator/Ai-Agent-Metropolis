// Claim-Ledger — LedgerMind pattern for verification-first claims.
// Every claim in Agent Metropolis must cite an active ledger entry as its
// provenance. A claim without a valid citation is flagged, not shipped.
//
// The ledger is an append-only, hash-chained record of verified artifacts.
// Claims decompose into atomic claims, each citing its ledger entry ID.
//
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

export function computeClaimHash(claim) {
  return sha256(stableStringify(claim));
}

// A ledger entry — immutable, hash-chained record of verified evidence.
export class LedgerEntry {
  constructor({ id, type, claim, evidence, provenance, previousHash, timestamp, status = 'active' }) {
    this.id = id;
    this.type = type; // 'claim', 'verification', 'correction', 'stale'
    this.claim = claim;
    this.evidence = evidence;
    this.provenance = provenance;
    this.previousHash = previousHash;
    this.timestamp = timestamp;
    this.status = status; // 'active', 'stale', 'superseded'
    this.hash = this.computeHash();
  }

  computeHash() {
    return sha256(JSON.stringify({
      id: this.id,
      type: this.type,
      claim: this.claim,
      evidence: this.evidence,
      provenance: this.provenance,
      previousHash: this.previousHash,
      timestamp: this.timestamp,
    }));
  }

  toJSON() {
    return {
      id: this.id,
      type: this.type,
      claim: this.claim,
      evidence: this.evidence,
      provenance: this.provenance,
      previousHash: this.previousHash,
      timestamp: this.timestamp,
      hash: this.hash,
      status: this.status,
    };
  }
}

// Claim citation — a reference to a ledger entry that a claim cites as provenance.
export class ClaimCitation {
  constructor({ entryId, entryHash, claim, citedAt }) {
    this.entryId = entryId;
    this.entryHash = entryHash;
    this.claim = claim;
    this.citedAt = citedAt ?? Date.now();
  }
  toJSON() {
    return { entryId: this.entryId, entryHash: this.entryHash, claim: this.claim, citedAt: this.citedAt };
  }
}

// Decomposed claim — an atomic claim with its ledger citation.
export class AtomicClaim {
  constructor({ id, claim, citation, evidenceHash, status = 'active' }) {
    this.id = id;
    this.claim = claim;
    this.citation = citation; // ClaimCitation
    this.evidenceHash = evidenceHash;
    this.status = status; // 'active', 'stale', 'uncited', 'rejected'
    this.timestamp = Date.now();
  }
  toJSON() {
    return {
      id: this.id,
      claim: this.claim,
      citation: this.citation?.toJSON(),
      evidenceHash: this.evidenceHash,
      status: this.status,
      timestamp: this.timestamp,
    };
  }
}

// ClaimLedger — append-only, hash-chained ledger with claim decomposition.
// Every claim must cite an active ledger entry ID as its provenance.
export class ClaimLedger {
  constructor() {
    this.entries = new Map(); // id -> LedgerEntry
    this._head = null; // hash of the latest entry
    this.claims = new Map(); // id -> AtomicClaim
  }

  // Append a new entry to the ledger. Returns the new entry.
  append({ type, claim, evidence, provenance }) {
    const id = `ledger-${sha256(`${Date.now()}-${Math.random()}`).slice(0, 16)}`;
    const timestamp = Date.now();
    const entry = new LedgerEntry({
      id, type, claim, evidence, provenance, previousHash: this._head, timestamp,
    });
    this.entries.set(entry.id, entry);
    this._head = entry.hash;
    return entry;
  }

  // Get an entry by ID.
  getEntry(id) {
    return this.entries.get(id) ?? null;
  }

  // Verify that an entry exists, is active, and its hash is intact.
  // Returns { valid, entry, reason }.
  verifyEntry(id) {
    const entry = this.entries.get(id);
    if (!entry) {
      return { valid: false, entry: null, reason: `entry ${id} not found in ledger` };
    }
    if (entry.status !== 'active') {
      return { valid: false, entry, reason: `entry ${id} is ${entry.status}, not active` };
    }
    const expectedHash = entry.computeHash();
    if (expectedHash !== entry.hash) {
      return { valid: false, entry, reason: `entry ${id} hash mismatch (tampered)` };
    }
    if (entry.previousHash) {
      const parent = this._findEntryByHash(entry.previousHash);
      if (!parent) {
        return { valid: false, entry, reason: `entry ${id} parent ${entry.previousHash} not found` };
      }
    }
    return { valid: true, entry, reason: 'valid' };
  }

  // Find an entry by its hash.
  _findEntryByHash(hash) {
    for (const entry of this.entries.values()) {
      if (entry.hash === hash) return entry;
    }
    return null;
  }

  // Mark an entry as stale.
  markStale(id, reason) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.status = 'stale';
    entry.staleReason = reason;
    return true;
  }

  // Get all active entries.
  getActiveEntries() {
    return [...this.entries.values()].filter((e) => e.status === 'active');
  }

  // Decompose a complex claim into atomic claims, each citing a ledger entry.
  // Returns { atomicClaims, uncited } where uncited claims lack valid citations.
  decompose({ claimText, citations, evidenceHash, claimId }) {
    const id = claimId ?? `claim-${sha256(`${claimText}-${Date.now()}`).slice(0, 16)}`;
    const atomicClaims = [];
    const uncited = [];

    // Split on sentence boundaries for atomic decomposition.
    const sentences = String(claimText).split(/[.!?]+/).filter((s) => s.trim().length > 0);

    for (let i = 0; i < sentences.length; i++) {
      const sentence = sentences[i].trim();
      const claimIdAtomic = `${id}-${i}`;
      const citationList = Array.isArray(citations) ? citations : [];
      // Find a citation that covers this atomic claim (by index or by claim match).
      const citation = citationList.find((c) => c.claimId === claimIdAtomic || c.claimId === id || c.claim === sentence) ?? citationList[0];

      if (citation) {
        const verification = this.verifyEntry(citation.entryId);
        if (verification.valid) {
          const atomicClaim = new AtomicClaim({
            id: claimIdAtomic,
            claim: sentence,
            citation: new ClaimCitation({
              entryId: citation.entryId,
              entryHash: verification.entry.hash,
              claim: sentence,
              citedAt: Date.now(),
            }),
            evidenceHash,
          });
          atomicClaims.push(atomicClaim);
          this.claims.set(claimIdAtomic, atomicClaim);
        } else {
          uncited.push({ id: claimIdAtomic, claim: sentence, reason: verification.reason });
        }
      } else {
        uncited.push({ id: claimIdAtomic, claim: sentence, reason: 'no citation provided' });
      }
    }

    return { atomicClaims, uncited };
  }

  // Register a claim citation — verify the ledger entry is active and return a citation.
  async cite(entryId, claim) {
    const verification = this.verifyEntry(entryId);
    if (!verification.valid) {
      throw new Error(`cannot cite inactive or missing entry ${entryId}: ${verification.reason}`);
    }
    const citation = new ClaimCitation({
      entryId,
      entryHash: verification.entry.hash,
      claim,
      citedAt: Date.now(),
    });
    return citation;
  }

  // Check if a claim has a valid citation to an active ledger entry.
  checkCitation(claimId) {
    const claim = this.claims.get(claimId);
    if (!claim) {
      return { valid: false, reason: `claim ${claimId} not found` };
    }
    if (!claim.citation) {
      return { valid: false, reason: `claim ${claimId} has no citation` };
    }
    const verification = this.verifyEntry(claim.citation.entryId);
    if (!verification.valid) {
      return { valid: false, reason: `cited entry ${claim.citation.entryId} is not valid: ${verification.reason}` };
    }
    return { valid: true, claim, entry: verification.entry };
  }

  // Get all uncited claims (claims without valid citations).
  getUncitedClaims() {
    return [...this.claims.values()].filter((c) => !c.citation || c.status === 'uncited');
  }

  // Get all active claims.
  getActiveClaims() {
    return [...this.claims.values()].filter((c) => c.status === 'active');
  }

  // Get the ledger head hash.
  getHead() {
    return this._head;
  }
}

export function makeClaimLedger() {
  return new ClaimLedger();
}
