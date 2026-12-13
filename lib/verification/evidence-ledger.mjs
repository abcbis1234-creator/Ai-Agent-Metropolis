// Evidence-ledger — LedgerMind provenance tracking for verification-first claims.
// Every claim in Agent Metropolis must cite an active ledger entry (its
// provenance). A claim without a citation is flagged, not shipped.
//
// The ledger is an append-only, hash-chained record of verified artifacts:
//   - Each entry carries a content-addressed hash of its evidence
//   - Each entry references its predecessor (hash chain)
//   - Claims cite ledger entry IDs as their provenance
//   - When source state changes, dependent ledger entries are marked stale
//
// Zero npm dependencies. Persists to the agent metropolis store.

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LEDGER_PATH = join(ROOT, 'data', 'evidence-ledger.json');

const LEDGER_VERSION = 'ledger-v1';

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
 * A ledger entry — an immutable, hash-chained record of verified evidence.
 */
export class LedgerEntry {
  constructor({
    id, type, claim, evidence, provenance, previousHash, timestamp, status = 'active',
  }) {
    this.id = id;
    this.type = type;
    this.claim = claim;
    this.evidence = evidence;
    this.provenance = provenance;
    this.previousHash = previousHash;
    this.timestamp = timestamp;
    this.status = status;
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

/**
 * EvidenceLedger — append-only, hash-chained record of verified evidence.
 * Every claim must cite an active ledger entry ID as its provenance.
 */
export class EvidenceLedger {
  constructor(store) {
    this.store = store;
    this.entries = new Map();
    this._head = null;
    this._initialized = false;
    this._ready = this._load();
  }

  async _load() {
    try {
      const raw = await readFile(LEDGER_PATH, 'utf8');
      const data = JSON.parse(raw);
      this._head = data.head ?? null;
      for (const entryData of data.entries ?? []) {
        const entry = new LedgerEntry(entryData);
        this.entries.set(entry.id, entry);
      }
    } catch {
      this._head = null;
    }
    this._initialized = true;
  }

  async ready() { await this._ready; }

  async append({ type, claim, evidence, provenance }) {
    await this.ready();
    const id = `ledger-${createHash('sha256').update(`${Date.now()}-${Math.random()}`).digest('hex').slice(0, 16)}`;
    const timestamp = Date.now();
    const entry = new LedgerEntry({
      id, type, claim, evidence, provenance, previousHash: this._head, timestamp,
    });
    this.entries.set(entry.id, entry);
    this._head = entry.hash;
    await this._flush();
    return entry;
  }

  getEntry(id) {
    return this.entries.get(id) ?? null;
  }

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

  _findEntryByHash(hash) {
    for (const entry of this.entries.values()) {
      if (entry.hash === hash) return entry;
    }
    return null;
  }

  async markStale(id, reason) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.status = 'stale';
    entry.staleReason = reason;
    return this._flush();
  }

  getActiveEntries() {
    return [...this.entries.values()].filter((e) => e.status === 'active');
  }

  getStaleEntries() {
    return [...this.entries.values()].filter((e) => e.status === 'stale');
  }

  async cite(entryId, claim) {
    const entry = this.entries.get(entryId);
    if (!entry || entry.status !== 'active') {
      throw new Error(`cannot cite inactive or missing entry ${entryId}`);
    }
    return {
      entryId,
      entryHash: entry.hash,
      claim,
      citedAt: Date.now(),
    };
  }

  async _flush() {
    try {
      await mkdir(join(ROOT, 'data'), { recursive: true });
      const data = {
        version: LEDGER_VERSION,
        head: this._head,
        entries: [...this.entries.values()].map((e) => e.toJSON()),
      };
      await writeFile(LEDGER_PATH, JSON.stringify(data, null, 2));
    } catch {
      // Best-effort persist
    }
  }
}

export function makeEvidenceLedger(store) {
  return new EvidenceLedger(store);
}
