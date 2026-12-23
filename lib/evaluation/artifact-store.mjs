// Artifact capture for evaluation runs.
// Persists task outputs, code artifacts, and evaluation evidence alongside
// run traces so outcomes can be independently reproduced and audited.

import { mkdir, writeFile, readdir, readFile, rm, realpath } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS_DIR = join(ROOT, 'data', 'artifacts');

const INVALID_ID_CHARS = /[/\\]|^\.\.?$/;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function isSafeId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 255 && !INVALID_ID_CHARS.test(id) && !id.includes('..');
}

export class ArtifactStore {
  constructor(baseDir = ARTIFACTS_DIR) {
    this.baseDir = resolve(baseDir);
    this._ready = this._init();
  }

  async _init() {
    await mkdir(this.baseDir, { recursive: true });
    this.baseDirReal = await realpath(this.baseDir).catch(() => this.baseDir);
  }

  async ready() { await this._ready; }

  _runDir(runId) {
    if (!isSafeId(runId)) throw new Error(`unsafe runId: ${JSON.stringify(runId)}`);
    return join(this.baseDir, runId);
  }

  async _resolvedUnderBase(targetPath) {
    const resolved = resolve(targetPath);
    // The target may not exist yet (saveArtifact checks before mkdir):
    // realpath the nearest existing ancestor and re-append the remainder,
    // so symlinked bases (/var -> /private/var on macOS) compare correctly.
    let candidate = resolved;
    const suffix = [];
    for (;;) {
      try {
        const real = await realpath(candidate);
        candidate = suffix.length ? join(real, ...suffix) : real;
        break;
      } catch {
        const parent = dirname(candidate);
        if (parent === candidate) { candidate = resolved; break; }
        suffix.unshift(candidate.slice(parent.length + 1));
        candidate = parent;
      }
    }
    const base = this.baseDirReal ?? this.baseDir;
    return candidate.startsWith(base + '/') || candidate === base;
  }

  async saveArtifact(runId, name, content, { contentType = 'text/plain' } = {}) {
    await this.ready();
    if (content == null) throw new TypeError('artifact content is required');
    if (!isSafeId(runId)) throw new Error(`unsafe runId: ${JSON.stringify(runId)}`);
    if (!isSafeId(name)) throw new Error(`unsafe artifact name: ${JSON.stringify(name)}`);
    const dir = this._runDir(runId);
    await mkdir(dir, { recursive: true });
    const path = join(dir, name);
    if (!(await this._resolvedUnderBase(path))) throw new Error(`artifact path escapes store: ${path}`);
    const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    await writeFile(path, bytes);
    const hash = sha256(typeof content === 'string' ? content : content.toString('utf8'));
    return { path, name, size: bytes.length, contentType, sha256: hash };
  }

  async listArtifacts(runId) {
    await this.ready();
    if (!isSafeId(runId)) throw new Error(`unsafe runId: ${JSON.stringify(runId)}`);
    const dir = this._runDir(runId);
    if (!(await this._resolvedUnderBase(dir))) throw new Error(`run directory escapes store: ${dir}`);
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return []; }
    const results = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const path = join(dir, entry.name);
      if (!(await this._resolvedUnderBase(path))) continue;
      const buf = await readFile(path);
      results.push({ name: entry.name, path, size: buf.length, sha256: sha256(buf.toString('utf8')) });
    }
    return results;
  }

  async readArtifact(runId, name) {
    await this.ready();
    if (!isSafeId(runId)) throw new Error(`unsafe runId: ${JSON.stringify(runId)}`);
    if (!isSafeId(name)) throw new Error(`unsafe artifact name: ${JSON.stringify(name)}`);
    const path = join(this._runDir(runId), name);
    if (!(await this._resolvedUnderBase(path))) throw new Error(`artifact path escapes store: ${path}`);
    return readFile(path, 'utf8');
  }

  async deleteRun(runId) {
    await this.ready();
    if (!isSafeId(runId)) throw new Error(`unsafe runId: ${JSON.stringify(runId)}`);
    const dir = this._runDir(runId);
    if (!(await this._resolvedUnderBase(dir))) throw new Error(`run directory escapes store: ${dir}`);
    try { await rm(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export const artifactStore = new ArtifactStore();
