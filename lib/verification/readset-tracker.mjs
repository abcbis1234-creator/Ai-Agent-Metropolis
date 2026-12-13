// Read-set tracker — Weft-style read-set staleness tracking.
//
// Tracks which source files each artifact depends on (its "read-set").
// When any file in the read-set changes, the artifact is marked potentially
// stale until re-verified. This detects *semantically stale work* whose
// textual footprint does not conflict — a failure class three-way merge cannot
// observe.
//
// Zero npm dependencies. Persists to the agent metropolis store.

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const READSET_PATH = join(ROOT, 'data', 'readset-tracker.json');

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
 * A read-set entry — tracks which source files an artifact depends on,
 * along with the hash of each file at the time of the read.
 */
export class ReadSetEntry {
  constructor({ artifactId, filePaths, fileHashes, readAt, status = 'active' }) {
    this.artifactId = artifactId;
    this.filePaths = filePaths; // array of file paths
    this.fileHashes = fileHashes; // map of filePath -> sha256 hash at read time
    this.readAt = readAt;
    this.status = status; // 'active', 'stale', 're-verified'
    this.staleReason = null;
  }

  /**
   * Check if any file in the read-set has changed.
   * Returns { stale: boolean, changedFiles: string[] }.
   */
  checkStaleness(currentFileHashes) {
    const changedFiles = [];
    for (const filePath of this.filePaths) {
      const currentHash = currentFileHashes[filePath];
      const recordedHash = this.fileHashes[filePath];
      if (currentHash !== undefined && recordedHash !== currentHash) {
        changedFiles.push(filePath);
      }
    }
    return { stale: changedFiles.length > 0, changedFiles };
  }

  toJSON() {
    return {
      artifactId: this.artifactId,
      filePaths: this.filePaths,
      fileHashes: this.fileHashes,
      readAt: this.readAt,
      status: this.status,
      staleReason: this.staleReason,
    };
  }

  static fromJSON(obj) {
    const entry = new ReadSetEntry({
      artifactId: obj.artifactId,
      filePaths: obj.filePaths,
      fileHashes: obj.fileHashes,
      readAt: obj.readAt,
      status: obj.status,
    });
    entry.staleReason = obj.staleReason;
    return entry;
  }
}

/**
 * ReadSetTracker — tracks read-sets for artifacts and detects staleness
 * when source files change.
 */
export class ReadSetTracker {
  constructor(store) {
    this.store = store;
    this.readSets = new Map(); // artifactId -> ReadSetEntry
    this.fileHashCache = new Map(); // filePath -> current hash
    this._ready = this._load();
  }

  async _load() {
    try {
      const raw = await readFile(READSET_PATH, 'utf8');
      const data = JSON.parse(raw);
      for (const entryData of data.entries ?? []) {
        const entry = ReadSetEntry.fromJSON(entryData);
        this.readSets.set(entry.artifactId, entry);
      }
    } catch {
      // No read-set tracker yet — start fresh
      this.readSets = new Map();
    }
    this._initialized = true;
  }

  async ready() { await this._ready; }

  /**
   * Register a read-set for an artifact — records which files the artifact
   * depends on and their hashes at read time.
   */
  async registerReadSet({ artifactId, filePaths, fileContents }) {
    await this.ready();
    const fileHashes = {};
    for (const filePath of filePaths) {
      fileHashes[filePath] = fileContents[filePath] !== undefined
        ? sha256(fileContents[filePath])
        : null;
    }
    const entry = new ReadSetEntry({ artifactId, filePaths, fileHashes, readAt: Date.now() });
    this.readSets.set(artifactId, entry);
    await this._flush();
    return entry;
  }

  /**
   * Check which artifacts are stale due to file changes.
   * Returns { staleArtifacts: [{ artifactId, entry, changedFiles }], allArtifacts }.
   */
  async checkStaleness(currentFileHashes) {
    await this.ready();
    const staleArtifacts = [];
    const allArtifacts = [];

    for (const [artifactId, entry] of this.readSets) {
      const { stale, changedFiles } = entry.checkStaleness(currentFileHashes);
      allArtifacts.push({ artifactId, entry, stale: stale, changedFiles });
      if (stale) {
        staleArtifacts.push({ artifactId, entry, changedFiles });
      }
    }

    return { staleArtifacts, allArtifacts };
  }

  /**
   * Mark an artifact as stale (e.g., after a file it depends on changed).
   */
  markStale(artifactId, reason) {
    const entry = this.readSets.get(artifactId);
    if (!entry) return false;
    entry.status = 'stale';
    entry.staleReason = reason;
    return this._flush();
  }

  /**
   * Mark an artifact as re-verified (clears staleness).
   */
  markReVerified(artifactId, newFileHashes) {
    const entry = this.readSets.get(artifactId);
    if (!entry) return false;
    // Update the file hashes to current
    for (const filePath of entry.filePaths) {
      entry.fileHashes[filePath] = newFileHashes[filePath] ?? entry.fileHashes[filePath];
    }
    entry.status = 'active';
    entry.staleReason = null;
    entry.readAt = Date.now();
    return this._flush();
  }

  /**
   * Get all stale entries.
   */
  getStaleEntries() {
    return [...this.readSets.values()].filter((e) => e.status === 'stale');
  }

  /**
   * Get all active entries.
   */
  getActiveEntries() {
    return [...this.readSets.values()].filter((e) => e.status === 'active');
  }

  async _flush() {
    try {
      await mkdir(join(ROOT, 'data'), { recursive: true });
      const data = {
        entries: [...this.readSets.values()].map((e) => e.toJSON()),
      };
      await writeFile(READSET_PATH, JSON.stringify(data, null, 2));
    } catch {
      // Best-effort persistence
    }
  }
}

export function makeReadSetTracker(store) {
  return new ReadSetTracker(store);
}
