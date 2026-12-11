// Matrix Scroll envelope — pre-push signed commit envelopes for
// offline-verifiable authentication. Each envelope carries an Ed25519
// signature over the commit payload, verifiable without network access.
//
// The envelope binds a commit payload to an actor identity and a git ref,
// providing tamper-evidence before anything is pushed to origin.
//
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';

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

// Commit envelope — signed payload binding actor, ref, and content.
export class CommitEnvelope {
  constructor({ actor, ref, payload, signature, publicKey, timestamp, envelopeId }) {
    this.actor = actor;
    this.ref = ref;
    this.payload = payload;
    this.signature = signature; // base64-encoded Ed25519 signature
    this.publicKey = publicKey; // PEM-encoded public key
    this.timestamp = timestamp ?? Date.now();
    this.envelopeId = envelopeId ?? `env-${sha256(`${actor}-${ref}-${this.timestamp}`).slice(0, 16)}`;
    this.schema = 'matrix-scroll/v1';
  }

  // Compute the canonical hash of the envelope content (excluding signature).
  computeContentHash() {
    return sha256(stableStringify({
      actor: this.actor,
      ref: this.ref,
      payload: this.payload,
      timestamp: this.timestamp,
      envelopeId: this.envelopeId,
    }));
  }

  toJSON() {
    return {
      schema: this.schema,
      envelopeId: this.envelopeId,
      actor: this.actor,
      ref: this.ref,
      payload: this.payload,
      signature: this.signature,
      publicKey: this.publicKey,
      timestamp: this.timestamp,
    };
  }
}

// EnvelopeKeypair — Ed25519 key pair for signing commit envelopes.
export class EnvelopeKeypair {
  constructor({ publicKey, privateKey }) {
    this.publicKey = publicKey; // PEM-encoded
    this.privateKey = privateKey; // PEM-encoded
  }

  // Sign a payload and return a CommitEnvelope.
  sign({ actor, ref, payload, timestamp }) {
    const contentHash = sha256(stableStringify({
      actor, ref, payload, timestamp: timestamp ?? Date.now(),
      envelopeId: `env-${sha256(`${actor}-${ref}-${timestamp ?? Date.now()}`).slice(0, 16)}`,
    }));
    const signature = sign(null, Buffer.from(contentHash), this.privateKey).toString('base64');
    return new CommitEnvelope({
      actor,
      ref,
      payload,
      signature,
      publicKey: this.publicKey,
      timestamp: timestamp ?? Date.now(),
    });
  }

  // Verify a CommitEnvelope's signature.
  verify(envelope) {
    try {
      const contentHash = envelope.computeContentHash();
      const result = verify(null, Buffer.from(contentHash), this.publicKey, Buffer.from(envelope.signature, 'base64'));
      return { valid: result, reason: result ? 'valid' : 'signature verification failed' };
    } catch (err) {
      return { valid: false, reason: err.message };
    }
  }

  toJSON() {
    return { publicKey: this.publicKey };
  }
}

// Generate a new Ed25519 keypair for envelope signing.
export function generateEnvelopeKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return new EnvelopeKeypair({
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  });
}

// EnvelopeVerifier — verifies commit envelopes against known public keys.
export class EnvelopeVerifier {
  constructor({ publicKeys = new Map() } = {}) {
    // publicKeys: Map<actorId, PEM public key>
    this.publicKeys = publicKeys;
  }

  // Register a public key for an actor.
  registerKey(actor, publicKey) {
    this.publicKeys.set(actor, publicKey);
  }

  // Verify a CommitEnvelope. Returns { valid, envelope, reason }.
  verify(envelope) {
    const publicKey = this.publicKeys.get(envelope.actor);
    if (!publicKey) {
      return { valid: false, envelope, reason: `no public key registered for actor ${envelope.actor}` };
    }

    // Verify schema.
    if (envelope.schema !== 'matrix-scroll/v1') {
      return { valid: false, envelope, reason: `unknown schema ${envelope.schema}` };
    }

    // Verify required fields.
    if (!envelope.actor || !envelope.ref || !envelope.payload || !envelope.signature || !envelope.publicKey) {
      return { valid: false, envelope, reason: 'envelope missing required fields' };
    }

    // Verify the public key matches the registered one.
    if (envelope.publicKey !== publicKey) {
      return { valid: false, envelope, reason: 'envelope public key does not match registered key' };
    }

    // Verify the signature.
    const keypair = new EnvelopeKeypair({ publicKey, privateKey: null });
    return keypair.verify(envelope);
  }

  // Verify multiple envelopes. Returns { allValid, results }.
  verifyAll(envelopes) {
    const results = envelopes.map((e) => ({ envelope: e, ...this.verify(e) }));
    return { allValid: results.every((r) => r.valid), results };
  }
}

// Create a signed commit envelope from a payload.
export function signCommitEnvelope({ actor, ref, payload, keypair, timestamp }) {
  return keypair.sign({ actor, ref, payload, timestamp });
}

// Verify a signed commit envelope.
export function verifyCommitEnvelope(envelope, verifier) {
  return verifier.verify(envelope);
}

export function makeEnvelopeVerifier(publicKeys) {
  return new EnvelopeVerifier({ publicKeys: new Map(Object.entries(publicKeys ?? {})) });
}
