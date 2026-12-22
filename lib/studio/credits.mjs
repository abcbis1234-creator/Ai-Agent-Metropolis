// Credits / rights ledger for a finished pilot.
// Every asset gets source + license + consent evidence. Unknown rights block release.

import { createHash } from 'node:crypto';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_CREDITS_PATH = join(ROOT, 'data', 'credits.jsonl');

export function sha256File(path) {
  const buf = readFileSync(path);
  return createHash('sha256').update(buf).digest('hex');
}

import { readFileSync } from 'node:fs';

export class CreditsLedger {
  constructor(path = DEFAULT_CREDITS_PATH) {
    this.path = path;
    this.assets = [];
    this.decisions = [];
  }

  addAsset({ id, source, license, version = '1.0.0', evidenceId, permittedUses = [], creditText, url, rights = 'unknown' }) {
    const asset = {
      id,
      source,
      license,
      version,
      evidenceId,
      permittedUses,
      creditText,
      url,
      rights, // 'cleared' | 'unknown' | 'blocked'
      approved: rights === 'cleared',
      registeredAt: new Date().toISOString(),
    };
    this.assets.push(asset);
    return asset;
  }

  unapprovedAssets() {
    return this.assets.filter((a) => !a.approved);
  }

  canRelease() {
    return this.assets.length > 0 && this.unapprovedAssets().length === 0;
  }

  recordDecision({ episodeTitle, masterHash, reviewer, date, audienceClassification, unresolvedIssues, approved }) {
    const decision = {
      episodeTitle,
      masterHash,
      reviewer,
      date: date || new Date().toISOString(),
      audienceClassification,
      unresolvedIssues: unresolvedIssues || [],
      approved: Boolean(approved),
      assets: this.assets.map((a) => ({ id: a.id, rights: a.rights, approved: a.approved })),
      releaseBlocked: !this.canRelease() || !approved,
    };
    this.decisions.push(decision);
    return decision;
  }

  async save() {
    await mkdir(dirname(this.path), { recursive: true });
    const entry = {
      version: 'credits-v1',
      timestamp: new Date().toISOString(),
      assets: this.assets,
      releaseBlocked: !this.canRelease(),
      unapprovedAssets: this.unapprovedAssets().map((a) => a.id),
    };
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

export function makeCreditsLedger(path) {
  return new CreditsLedger(path);
}

export const RIGHTS_BLOCKED = ['hunyuan3d']; // not licensed in EU/UK/South Korea

export function isBlockedSource(source) {
  return RIGHTS_BLOCKED.includes(source);
}
