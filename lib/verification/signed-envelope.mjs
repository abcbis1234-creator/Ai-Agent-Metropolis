// Signed-envelope — Matrix Scroll pre-push signed envelope.
//
// Signs each agent commit with actor identity, tool used, bounded scope,
// producing a cryptographically verifiable envelope that can be checked
// offline, in CI, or in the browser — without trusting the editor session.
// Unlike Sigstore (which answers "what was built in CI?"), Matrix Scroll
// answers "who signed this commit before push?"
//
// Zero npm dependencies. Uses Node's built-in Ed25519 signing.

import { createHash, sign, verify as cryptoVerify, createPublicKey, createPrivateKey } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENVELOPE_STORE_PATH = join(ROOT, 'data', 'envelopes.json');

const ENVELOPE_VERSION = 'envelope-v1';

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
 * SignedEnvelope — a pre-push signed envelope that binds an actor identity,
 * tool, and bounded scope to a commit hash.
 *
 * Each envelope is:
 *   - Signed with Ed25519 (EdDSA)
 *   - Bound to a specific commit hash
 *   * Bound to a specific actor/key
 *   * Bound to a bounded scope (what the agent was allowed to do)
 *   * Tamper-evident — any change invalidates the signature
 */
export class SignedEnvelope {
  constructor({
    id, envelopeVersion, actorId, keyId, tool, scope, commitHash,
    timestamp, signature, publicKey, previousEnvelopeHash, metadata = {},
  }) {
    this.id = id;
    this.envelopeVersion = envelopeVersion;
    this.actorId = actorId;
    this.keyId = keyId;
    this.tool = tool;
    this.scope = scope;
    this.commitHash = commitHash;
    this.timestamp = timestamp;
    this.signature = signature;
    this.publicKey = publicKey;
    this.previousEnvelopeHash = previousEnvelopeHash;
    this.metadata = metadata;
  }

  toJSON() {
    return {
      id: this.id,
      envelopeVersion: this.envelopeVersion,
      actorId: this.actorId,
      keyId: this.keyId,
      tool: this.tool,
      scope: this.scope,
      commitHash: this.commitHash,
      timestamp: this.timestamp,
      signature: this.signature,
      publicKey: this.publicKey,
      previousEnvelopeHash: this.previousEnvelopeHash,
      metadata: this.metadata,
    };
  }

  static fromJSON(obj) {
    return new SignedEnvelope(obj);
  }

  verify() {
    try {
      const publicKey = createPublicKey(this.publicKey);
      const dataToVerify = this._canonicalData();
      const signatureBuffer = Buffer.from(this.signature, 'base64');
      const isValid = cryptoVerify(null, dataToVerify, publicKey, signatureBuffer);
      if (!isValid) {
        return { valid: false, reason: 'signature verification failed' };
      }
      return { valid: true, reason: 'signature valid' };
    } catch (e) {
      return { valid: false, reason: `signature verification error: ${e.message}` };
    }
  }

  _canonicalData() {
    return stableStringify({
      id: this.id,
      envelopeVersion: this.envelopeVersion,
      actorId: this.actorId,
      keyId: this.keyId,
      tool: this.tool,
      scope: this.scope,
      commitHash: this.commitHash,
      timestamp: this.timestamp,
      previousEnvelopeHash: this.previousEnvelopeHash,
      metadata: this.metadata,
    });
  }
}

export class SignedEnvelopeStore {
  constructor(store) {
    this.store = store;
    this.envelopes = new Map();
    this._head = null;
    this._ready = this._load();
  }

  async _load() {
    try {
      const raw = await readFile(ENVELOPE_STORE_PATH, 'utf8');
      const data = JSON.parse(raw);
      this._head = data.head ?? null;
      for (const envData of data.envelopes ?? []) {
        const env = SignedEnvelope.fromJSON(envData);
        this.envelopes.set(env.id, env);
      }
    } catch {
      this._head = null;
    }
    this._initialized = true;
  }

  async ready() { await this._ready; }

  async signAndStore({
    actorId, keyId, privateKeyPem, tool, scope, commitHash, metadata = {},
  } = {}) {
    const id = `env-${createHash('sha256').update(`${Date.now()}-${Math.random()}`).digest('hex').slice(0, 16)}`;
    const timestamp = Date.now();
    const previousEnvelopeHash = this._head;

    const canonicalData = stableStringify({
      id, envelopeVersion: ENVELOPE_VERSION, actorId, keyId, tool, scope,
      commitHash, timestamp, previousEnvelopeHash, metadata,
    });

    const privateKey = createPrivateKey(privateKeyPem);
    const signatureBuffer = sign(null, Buffer.from(canonicalData), privateKey);
    const signature = signatureBuffer.toString('base64');

    const publicKeyPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });

    const envelope = new SignedEnvelope({
      id, envelopeVersion: ENVELOPE_VERSION, actorId, keyId, tool, scope,
      commitHash, timestamp, signature, publicKey: publicKeyPem,
      previousEnvelopeHash, metadata,
    });

    this.envelopes.set(envelope.id, envelope);
    this._head = envelope.hash();
    await this._flush();
    return envelope;
  }

  verifyEnvelope(id) {
    const envelope = this.envelopes.get(id);
    if (!envelope) {
      return { valid: false, reason: `envelope ${id} not found` };
    }
    return envelope.verify();
  }

  verifyChain() {
    const results = [];
    let previousHash = null;
    for (const [id, envelope] of this.envelopes) {
      const sigResult = envelope.verify();
      if (!sigResult.valid) {
        results.push({ id, valid: false, reason: sigResult.reason });
        continue;
      }
      if (previousHash && envelope.previousEnvelopeHash !== previousHash) {
        results.push({ id, valid: false, reason: `chain broken: expected previousHash ${previousHash}, got ${envelope.previousEnvelopeHash}` });
        continue;
      }
      results.push({ id, valid: true, reason: 'valid' });
      previousHash = envelope.hash();
    }
    return { valid: results.every((r) => r.valid), results };
  }

  getEnvelopesForActor(actorId) {
    return [...this.envelopes.values()].filter((e) => e.actorId === actorId);
  }

  getEnvelopesForCommit(commitHash) {
    return [...this.envelopes.values()].filter((e) => e.commitHash === commitHash);
  }

  async _flush() {
    try {
      await mkdir(join(ROOT, 'data'), { recursive: true });
      const data = {
        version: ENVELOPE_VERSION,
        head: this._head,
        envelopes: [...this.envelopes.values()].map((e) => e.toJSON()),
      };
      await writeFile(ENVELOPE_STORE_PATH, JSON.stringify(data, null, 2));
    } catch {
      // Best-effort persistence
    }
  }
}

function computeEnvelopeHash(envelope) {
  return sha256(envelope._canonicalData());
}

SignedEnvelope.prototype.hash = function() {
  return sha256(this._canonicalData());
};

export async function signEnvelope({
  actorId, keyId, privateKeyPem, tool, scope, commitHash, metadata = {},
  store,
}) {
  const storeInstance = store ? new SignedEnvelopeStore(store) : null;
  if (!storeInstance) {
    throw new Error('store is required for signed envelope');
  }
  await storeInstance.ready();
  return await storeInstance.signAndStore({
    actorId, keyId, privateKeyPem, tool, scope, commitHash, metadata,
  });
}

export function verifyEnvelope(envelope) {
  if (envelope instanceof SignedEnvelope) {
    return envelope.verify();
  }
  try {
    const env = SignedEnvelope.fromJSON(envelope);
    return env.verify();
  } catch (e) {
    return { valid: false, reason: `invalid envelope: ${e.message}` };
  }
}

