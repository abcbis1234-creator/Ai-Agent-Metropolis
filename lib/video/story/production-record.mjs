// Production record — rights/provenance ledger for rendered episodes.
// Every verified render appends one JSONL entry: output hash, size,
// quality verdict, and the assets used with source + license. This is the
// auditable record a client or platform can inspect later. It records what
// was actually checked; it does not invent rights that were not granted.

import { createHash } from 'node:crypto';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_RECORD_PATH = join(ROOT, 'data', 'production-record.jsonl');

export async function sha256File(path) {
  const buf = await readFile(path);
  return { sha256: createHash('sha256').update(buf).digest('hex'), bytes: buf.length };
}

export class ProductionRecord {
  constructor(path = DEFAULT_RECORD_PATH) {
    this.path = path;
    this.assets = new Map();
  }

  // Register an asset used by productions: source + license + version.
  // Unknown ownership blocks release: an asset without explicit source/license
  // evidence is recorded as rights='unknown' and unapproved.
  registerAsset(name, { source = null, license = null, version = '1.0.0', rightsEvidence = null } = {}) {
    const approved = Boolean(source && license && rightsEvidence);
    const asset = { name, source: source || 'unknown', license: license || 'unknown', version, rights: approved ? 'cleared' : 'unknown', approved, rightsEvidence };
    this.assets.set(name, asset);
    return asset;
  }

  listAssets() { return [...this.assets.values()]; }

  unapprovedAssets() { return this.listAssets().filter((a) => !a.approved); }

  canRelease() { return this.unapprovedAssets().length === 0 && this.assets.size > 0; }

  async recordRender({ episodeTitle, outputPath, outputSha256 = null, outputBytes = null, durationFrames = null, durationSec = null, qualityPassed, qualityErrors = [], renderer = 'remotion-dom', visualGate = null }) {
    const entry = {
      version: 'production-record-v1',
      timestamp: new Date().toISOString(),
      episodeTitle,
      outputPath,
      outputSha256,
      outputBytes,
      durationFrames,
      durationSec,
      renderer,
      verification: { passed: Boolean(qualityPassed), errors: qualityErrors },
      visualGate,
      assets: this.listAssets(),
      releaseBlocked: !this.canRelease(),
      unapprovedAssets: this.unapprovedAssets().map((a) => a.name),
    };
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, JSON.stringify(entry) + '\n', 'utf8');
    return entry;
  }

  async readAll() {
    try {
      const raw = await readFile(this.path, 'utf8');
      return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch { return []; }
  }
}

export function makeProductionRecord(path) {
  return new ProductionRecord(path);
}
