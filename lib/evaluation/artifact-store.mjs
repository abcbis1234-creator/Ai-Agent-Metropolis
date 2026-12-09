// Artifact capture for evaluation runs.
// Persists task outputs, code artifacts, and evaluation evidence alongside
// run traces so outcomes can be independently reproduced and audited.

import { mkdir, writeFile, readdir, readFile, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS_DIR = join(ROOT, 'data', 'artifacts');

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export class ArtifactStore {
  constructor(baseDir = ARTIFACTS_DIR) {
    this.baseDir = baseDir;
    this._ready = this._init();
  }

  async _init() {
    await mkdir(this.baseDir, { recursive: true });
  }

  async ready() { await this._ready; }

  _runDir(runId) {
    return join(this.baseDir, runId);
  }

  async saveArtifact(runId, name, content, { contentType = 'text/plain' } = {}) {
    await this.ready();
    const dir = this._runDir(runId);
    await mkdir(dir, { recursive: true });
    const path = join(dir, name);
    const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    await writeFile(path, bytes);
    const hash = sha256(typeof content === 'string' ? content : content.toString('utf8'));
    return { path, name, size: bytes.length, contentType, sha256: hash };
  }

  async listArtifacts(runId) {
    await this.ready();
    const dir = this._runDir(runId);
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return []; }
    const results = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const path = join(dir, entry.name);
      const stat = await readFile(path);
      results.push({ name: entry.name, path, size: stat.length, sha256: sha256(stat.toString('utf8')) });
    }
    return results;
  }

  async readArtifact(runId, name) {
    await this.ready();
    const path = join(this._runDir(runId), name);
    return readFile(path, 'utf8');
  }

  async deleteRun(runId) {
    await this.ready();
    try { await rm(this._runDir(runId), { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export const artifactStore = new ArtifactStore();
