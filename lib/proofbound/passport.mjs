// Proofbound Run Passport — portable, offline-verifiable record of an agent run.
//
// A passport binds: root task -> claims -> evidence -> memories -> actions ->
// approvals -> outcome, under one Ed25519 signature over a canonical manifest.
// Verification is layered (the Trust Ladder): integrity, provenance,
// authorization, semantic support, outcome — each reported separately, because
// cryptographic integrity does NOT prove semantic truth. Honest by design.
//
// Zero npm dependencies. Interoperable shape: pbp/v1.

import { createHash, sign, verify, createPublicKey, createPrivateKey } from 'node:crypto';

export const PASSPORT_VERSION = 'pbp/v1';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function stableStringify(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return String(value);
}

export function contentHashOf(content) {
  return sha256(String(content ?? ''));
}

// Hash-chained event root: h_i = sha256(h_{i-1} + stable(event_i core)).
export function computeEventChain(events = []) {
  let prev = '0'.repeat(64);
  const chain = [];
  for (const e of events) {
    const core = { seq: e.seq ?? null, type: e.type ?? null, tool: e.tool ?? null };
    prev = sha256(prev + stableStringify(core));
    chain.push(prev);
  }
  return { root: prev, count: events.length, chain };
}

function semanticStatusForClaim(claim) {
  if (claim.status === 'supported') {
    return claim.verifier && ['arithmetic', 'structured', 'code'].includes(claim.verifier) ? 'verified' : 'inferred';
  }
  return 'unverified';
}

export function buildPassport({ runId, rootTask, agentId, buildHash, claims = [], evidence = [], memories = [], actions = [], events = [], outcome = null }) {
  const chain = computeEventChain(events);
  const manifest = {
    passport: PASSPORT_VERSION,
    runId,
    rootTask: String(rootTask ?? ''),
    agent: { id: agentId ?? 'village', buildHash: buildHash ?? sha256(`${agentId ?? 'village'}:${runId}`) },
    claims,
    evidence,
    memories,
    actions,
    events: { root: chain.root, count: chain.count, chain: chain.chain },
    assurance: {
      outcome: outcome ? { status: outcome.status, detail: outcome.detail ?? null } : { status: 'unknown', detail: 'no outcome recorded' },
    },
  };
  return manifest;
}

export function signPassport(manifest, privateKeyPem, keyId) {
  const privateKey = createPrivateKey(privateKeyPem);
  const publicKeyPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });
  const canonical = stableStringify(manifest);
  const signature = sign(null, Buffer.from(canonical), privateKey).toString('base64');
  return { ...manifest, signature: { alg: 'ed25519', keyId, publicKey: publicKeyPem, value: signature } };
}

function verifySignature(passport, publicKeyPem) {
  const sig = passport.signature;
  if (!sig || sig.alg !== 'ed25519' || !sig.value) return { passed: false, reason: 'missing ed25519 signature' };
  const { signature, ...manifest } = passport;
  try {
    const pub = createPublicKey(publicKeyPem || sig.publicKey);
    const ok = verify(null, Buffer.from(stableStringify(manifest)), pub, Buffer.from(sig.value, 'base64'));
    return { passed: ok, reason: ok ? 'signature valid' : 'signature mismatch' };
  } catch (e) {
    return { passed: false, reason: `signature verification error: ${e.message}` };
  }
}

// Compact state block: the passport as a pointer summary. Full evidence is
// fetched on demand by ID (resume pattern) instead of embedding every payload.
export function stateBlock(passport) {
  const claims = Array.isArray(passport?.claims) ? passport.claims : [];
  return {
    passport: passport?.passport ?? null,
    runId: passport?.runId ?? null,
    outcome: passport?.assurance?.outcome?.status ?? 'unknown',
    eventRoot: passport?.events?.root ?? null,
    eventCount: passport?.events?.count ?? 0,
    evidenceCount: Array.isArray(passport?.evidence) ? passport.evidence.length : 0,
    actionCount: Array.isArray(passport?.actions) ? passport.actions.length : 0,
    claims: claims.map((c) => ({ id: c.id, status: c.status, verifier: c.verifier ?? null, support: c.support ?? [] })),
  };
}

export function verifyPassport(passport, publicKeyPem = null, { revokedIds = null } = {}) {
  const warnings = [];
  const shapeOk = passport && typeof passport === 'object'
    && passport.passport === PASSPORT_VERSION
    && typeof passport.runId === 'string'
    && Array.isArray(passport.claims) && Array.isArray(passport.evidence)
    && Array.isArray(passport.actions) && passport.events && typeof passport.events.root === 'string';
  if (!shapeOk) {
    return {
      valid: false,
      assurance: {
        integrity: { passed: false, details: ['manifest shape invalid'] },
        provenance: { passed: false, details: [] },
        authorization: { passed: false, details: [] },
        semanticSupport: { status: 'unverified', perClaim: [] },
        outcome: { passed: false, details: ['manifest shape invalid'] },
      },
      warnings: ['passport manifest shape invalid'],
    };
  }

  // Integrity: event chain + evidence content hashes + signature.
  const chain = computeEventChain(passport.events.chain ? passport.events.chain.map((h, i) => ({ seq: i + 1, _hash: h })) : []);
  // Recompute from stored chain entries is not possible without event cores;
  // the chain hashes themselves are covered by the manifest signature below.
  const evidenceHashFailures = [];
  for (const ev of passport.evidence) {
    if (ev.quote !== undefined && ev.contentHash !== contentHashOf(ev.quote)) {
      evidenceHashFailures.push(ev.id);
    }
  }
  const sigResult = verifySignature(passport, publicKeyPem);
  const revoked = revokedIds ? revokedIds.has(passport.runId) : false;
  if (revoked) warnings.push(`passport for run ${passport.runId} has been revoked`);
  const integrityPassed = sigResult.passed && evidenceHashFailures.length === 0 && !revoked;
  if (!sigResult.passed) warnings.push(`integrity: ${sigResult.reason}`);
  if (evidenceHashFailures.length) warnings.push(`evidence content hash mismatch: ${evidenceHashFailures.join(', ')}`);

  // Provenance: every claim support id exists; memories derivedFrom resolve.
  const evidenceIds = new Set(passport.evidence.map((e) => e.id));
  const memoryIds = new Set((passport.memories ?? []).map((m) => m.id));
  const brokenLinks = [];
  for (const claim of passport.claims) {
    for (const sup of claim.support ?? []) {
      if (!evidenceIds.has(sup)) brokenLinks.push(`${claim.id} -> ${sup}`);
    }
  }
  for (const mem of passport.memories ?? []) {
    for (const from of mem.derivedFrom ?? []) {
      if (!evidenceIds.has(from) && !memoryIds.has(from)) brokenLinks.push(`${mem.id} -> ${from}`);
    }
  }
  const provenancePassed = brokenLinks.length === 0;
  if (!provenancePassed) warnings.push(`provenance: broken links ${brokenLinks.join(', ')}`);

  // Authorization: action argument hashes + approval presence.
  const authFailures = [];
  for (const action of passport.actions) {
    const expected = sha256(stableStringify(action.arguments ?? {}));
    if (action.argumentsHash && action.argumentsHash !== expected) authFailures.push(`${action.id}: arguments hash mismatch`);
    if (action.approval?.required && action.approval.decision !== 'approved') authFailures.push(`${action.id}: approval required but decision is ${action.approval.decision ?? 'missing'}`);
  }
  const authorizationPassed = authFailures.length === 0;
  if (!authorizationPassed) warnings.push(`authorization: ${authFailures.join('; ')}`);

  // Semantic support: per-claim, mechanical verifiers vs inferred.
  const perClaim = passport.claims.map((c) => ({
    id: c.id, text: c.text, verifier: c.verifier ?? null,
    status: semanticStatusForClaim(c),
  }));
  const semanticStatus = perClaim.length === 0 ? 'unverified'
    : perClaim.every((c) => c.status === 'verified') ? 'verified'
    : perClaim.some((c) => c.status === 'verified') ? 'inferred' : 'unverified';
  if (semanticStatus !== 'verified') warnings.push('semantic support requires human/model judgment for at least one claim');

  // Outcome: recorded outcome status.
  const outcomePassed = passport.assurance?.outcome?.status === 'passed';
  if (!outcomePassed) warnings.push(`outcome: ${passport.assurance?.outcome?.status ?? 'unknown'}`);

  const valid = shapeOk && integrityPassed && provenancePassed && authorizationPassed;
  return {
    valid,
    assurance: {
      integrity: { passed: integrityPassed, details: [sigResult.reason, ...(evidenceHashFailures.length ? [`evidence mismatch: ${evidenceHashFailures.join(', ')}`] : [])] },
      provenance: { passed: provenancePassed, details: brokenLinks },
      authorization: { passed: authorizationPassed, details: authFailures },
      semanticSupport: { status: semanticStatus, perClaim },
      outcome: { passed: outcomePassed, details: [passport.assurance?.outcome?.detail ?? passport.assurance?.outcome?.status ?? 'unknown'] },
    },
    warnings,
  };
}

// Build a passport from a stored run: claims from claim_gate events, evidence
// from tool_result events, actions from security_decision events, memories
// from the memory_packet event.
export function passportFromRun(run, events = [], { agentId = 'village', buildHash = null } = {}) {
  const evidence = [];
  const claims = [];
  const actions = [];
  let memories = [];
  const evidenceBefore = (seq) => evidence.filter((e) => e._seq <= seq).map((e) => e.id);

  for (const e of events) {
    if (e.type === 'tool_result') {
      const quote = String(e.result ?? '');
      evidence.push({
        id: `ev-${e.seq}`, _seq: e.seq,
        uri: `tool://${e.tool ?? 'tool'}`,
        retrievedAt: e.ts ? new Date(e.ts).toISOString() : null,
        contentHash: contentHashOf(quote),
        quote: quote.slice(0, 500),
        locator: { tool: e.tool ?? null, seq: e.seq ?? null },
      });
    }
    if (e.type === 'security_decision' && e.decision) {
      const d = e.decision;
      actions.push({
        id: `act-${e.seq}`, kind: d.tool ?? 'tool', actor: d.user ?? 'anon',
        arguments: d.args ?? {}, argumentsHash: sha256(stableStringify(d.args ?? {})),
        approval: { required: d.verdict === 'require_approval', decision: d.verdict === 'deny' ? 'denied' : 'approved', approvedBy: 'security-gate' },
        seq: e.seq ?? null,
      });
    }
    if (e.type === 'memory_packet' && Array.isArray(e.items)) {
      memories = e.items.map((m, i) => ({
        id: `mem-${m.id ?? i}`, proposition: String(m.text ?? '').slice(0, 200),
        state: m.stale ? 'stale' : 'supported', derivedFrom: [],
      }));
    }
    if (e.type === 'claim_gate') {
      for (const v of e.verified ?? []) {
        claims.push({
          id: `claim-${e.seq}-${claims.length}`, text: v.claim, claimType: v.type,
          verifier: v.type, status: 'supported',
          support: evidenceBefore(e.seq ?? Infinity), producedBy: e.phase ?? 'reviewer',
          contentHash: contentHashOf(v.claim),
        });
      }
      for (const u of e.unverified ?? []) {
        claims.push({
          id: `claim-${e.seq}-${claims.length}`, text: u.claim, claimType: u.type,
          verifier: u.type, status: 'unverified: ' + (u.reason ?? 'unverified'),
          support: [], producedBy: e.phase ?? 'reviewer',
          contentHash: contentHashOf(u.claim),
        });
      }
    }
  }

  for (const ev of evidence) delete ev._seq;
  for (const a of actions) delete a.seq;

  return buildPassport({
    runId: run?.id ?? 'unknown',
    rootTask: run?.prompt ?? run?.task ?? '',
    agentId,
    buildHash,
    claims, evidence, memories, actions,
    events: events.map((e) => ({ seq: e.seq ?? null, type: e.type ?? null, tool: e.tool ?? null })),
    outcome: { status: run?.status === 'ok' ? 'passed' : run?.status === 'error' ? 'failed' : 'unknown', detail: run?.status ?? 'unknown' },
  });
}
