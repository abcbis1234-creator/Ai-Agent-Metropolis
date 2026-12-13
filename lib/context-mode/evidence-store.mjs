// Evidence store — dual FTS5 (Porter + trigram) with BM25 + RRF fusion.
// Full tool outputs are indexed locally (SQLite WAL, BEGIN IMMEDIATE writes)
// so agents receive small summaries with pointers instead of raw payloads.
// Chunking respects 4KB boundaries, markdown headings, and code fences.

import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_EVIDENCE_PATH = join(ROOT, 'data', 'context-evidence.sqlite');

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function chunkText(text, { chunkBytes = 4096 } = {}) {
  const lines = String(text ?? '').split('\n');
  const chunks = [];
  let heading = '';
  let buf = '';
  let inFence = false;
  const flush = () => {
    if (buf.trim()) chunks.push({ heading, content: buf });
    buf = '';
  };
  for (const line of lines) {
    if (line.startsWith('```')) inFence = !inFence;
    if (!inFence && /^#{1,6}\s/.test(line)) {
      flush();
      heading = line.replace(/^#{1,6}\s*/, '').trim();
    }
    buf += (buf ? '\n' : '') + line;
    if (!inFence && buf.length >= chunkBytes) flush();
  }
  flush();
  return chunks.length ? chunks : [{ heading, content: String(text ?? '') }];
}

export class EvidenceStore {
  constructor(path = DEFAULT_EVIDENCE_PATH) {
    this.path = path;
    this._db = null;
  }

  async _open() {
    if (this._db) return this._db;
    const { DatabaseSync } = await import('node:sqlite');
    await mkdir(dirname(this.path), { recursive: true });
    const db = new DatabaseSync(this.path);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, run_id TEXT, source TEXT, heading TEXT, content TEXT, content_hash TEXT, created_at INTEGER);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts_porter USING fts5(title, content, tokenize='porter unicode61');
      CREATE VIRTUAL TABLE IF NOT EXISTS fts_trigram USING fts5(title, content, tokenize='trigram');`);
    this._db = db;
    return db;
  }

  async close() {
    try { this._db?.close(); } catch { /* already closed */ }
    this._db = null;
  }

  async indexEvidence({ runId = 'unknown', source = 'unknown', text = '' } = {}) {
    const db = await this._open();
    const chunks = chunkText(text);
    const ids = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      const insE = db.prepare('INSERT INTO entries (id, run_id, source, heading, content, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const insP = db.prepare("INSERT INTO fts_porter (rowid, title, content) VALUES (?, ?, ?)");
      const insT = db.prepare("INSERT INTO fts_trigram (rowid, title, content) VALUES (?, ?, ?)");
      chunks.forEach((chunk, n) => {
        const hash = sha256(chunk.content);
        const id = `${runId}-${n}-${hash.slice(0, 8)}`;
        const title = chunk.heading || source;
        ids.push(id);
        insE.run(id, runId, source, chunk.heading, chunk.content, hash, Date.now());
        const rid = db.prepare('SELECT rowid AS r FROM entries WHERE id = ?').get(id).r;
        insP.run(rid, title, chunk.content);
        insT.run(rid, title, chunk.content);
      });
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw e;
    }
    return { id: ids[0] ?? null, ids, count: ids.length };
  }

  getEvidence(id) {
    const db = this._db;
    if (!db) return null;
    const row = db.prepare('SELECT id, run_id, source, heading, content, content_hash, created_at FROM entries WHERE id = ?').get(id);
    if (!row) return null;
    return { id: row.id, runId: row.run_id, source: row.source, heading: row.heading, content: row.content, contentHash: row.content_hash, createdAt: row.created_at };
  }

  // Dual-index search fused with Reciprocal Rank Fusion (k=60). Title weight 5.0.
  async searchEvidence(query, { limit = 5 } = {}) {
    const db = await this._open();
    const terms = String(query ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
    if (!terms.length) return [];
    const porterQuery = terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
    const trigramQuery = `"${String(query).replace(/"/g, '')}"`;
    const runTable = (table, match, snippetCol) => {
      try {
        return db.prepare(`SELECT e.id AS id, e.source AS source, e.heading AS heading, snippet(${table}, ${snippetCol}, '', '', '...', 12) AS snippet FROM ${table} JOIN entries e ON e.rowid = ${table}.rowid WHERE ${table} MATCH ? ORDER BY bm25(${table}, 5.0, 1.0) LIMIT ?`).all(match, Math.max(limit * 3, limit));
      } catch { return []; }
    };
    const porterHits = runTable('fts_porter', porterQuery, 1);
    const trigramHits = runTable('fts_trigram', trigramQuery, 1);
    const fused = new Map();
    const fuse = (hits) => hits.forEach((hit, rank) => {
      const cur = fused.get(hit.id) ?? { ...hit, score: 0 };
      cur.score += 1 / (60 + rank + 1);
      fused.set(hit.id, cur);
    });
    fuse(porterHits);
    fuse(trigramHits);
    return [...fused.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

export function makeEvidenceStore(path) {
  return new EvidenceStore(path);
}

// Bound an oversized tool output: index the full text, return a compact
// summary with an evidence pointer (state-block pattern). Small outputs pass through.
export async function boundToolOutput(text, { runId = 'unknown', tool = 'tool', evidenceStore = null, cap = 16384 } = {}) {
  const str = String(text ?? '');
  if (!evidenceStore || str.length <= cap) return { text: str, evidenceId: null, truncated: false };
  const indexed = await evidenceStore.indexEvidence({ runId, source: `tool://${tool}`, text: str });
  const head = str.slice(0, 800);
  const tail = str.slice(-400);
  return {
    text: `[${str.length} chars indexed as ${indexed.id} (${indexed.count} chunks); head: ${head} ... tail: ${tail}]`,
    evidenceId: indexed.id,
    truncated: true,
  };
}
