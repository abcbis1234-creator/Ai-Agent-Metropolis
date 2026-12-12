// Claim gate — verification-first middleware for agent output.
// Decomposes LLM-generated text into atomic claims, routes each claim to
// the appropriate verifier (calculator for arithmetic, schema validator for
// structured outputs, Archivist retrieval for factual claims), and returns
// only verified claims. Unverifiable claims are flagged, not guessed.
// Zero npm dependencies.
import { runTool } from '../tools.mjs';

// Split text into atomic claims: sentences, then split on conjunctions.
export function splitIntoClaims(text) {
  if (!text || typeof text !== 'string') return [];
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
  const claims = [];
  for (const s of sentences) {
    const trimmed = s.trim();
    const parts = trimmed.split(/\s+(?:and|but|or|so|yet|for|nor|because|since|while|although|though|unless|until|whenever|whereas|wherever)\s+/i);
    for (const p of parts) {
      const pTrimmed = p.trim();
      if (pTrimmed.length > 0) claims.push(pTrimmed);
    }
  }
  return claims;
}

function isArithmeticClaim(claim) {
  return /\d/.test(claim) && /[+\-*/=]/.test(claim) && /(?:is|equals|result|total|sum|answer)\s+(?:is\s+)?(\d+(?:\.\d+)?)(?![\d+\-*/])/gi;
}

function extractArithmeticExpression(claim) {
  const mathMatch = claim.match(/(\d+)\s*([+\-*/])\s*(\d+)/);
  if (mathMatch) return `${mathMatch[1]}${mathMatch[2]}${mathMatch[3]}`;
  const wordMatch = claim.match(/(\d+)\s*(?:plus|add)\s*(\d+)/i);
  if (wordMatch) return `${wordMatch[1]}+${wordMatch[2]}`;
  const wordMatch2 = claim.match(/(\d+)\s*(?:minus|subtract|take away)\s*(\d+)/i);
  if (wordMatch2) return `${wordMatch2[1]}-${wordMatch2[2]}`;
  const wordMatch3 = claim.match(/(\d+)\s*(?:times|multiplied by)\s*(\d+)/i);
  if (wordMatch3) return `${wordMatch3[1]}*${wordMatch3[2]}`;
  const wordMatch4 = claim.match(/(\d+)\s*(?:divided by|over)\s*(\d+)/i);
  if (wordMatch4) return `${wordMatch4[1]}/${wordMatch4[2]}`;
  return null;
}

async function verifyArithmeticClaim(claim) {
  const expr = extractArithmeticExpression(claim);
  if (!expr) return { verified: false, reason: 'no arithmetic expression found', corrected: null };
  try {
    const result = await runTool('calculator', { expression: expr }, {});
    const resultStr = String(result ?? '');
    let claimedAnswer = null;
    {
      // Primary: the FIRST number introduced by equals/= after the expression
      // is the claim's asserted answer (later "result N" mentions are evidence
      // echoes and must not override it). Fallback: last is/result-style match
      // not followed by an operator (which would make it an operand).
      const eqMatches = [...claim.matchAll(/(?:equals|=)\s*(\d+(?:\.\d+)?)(?![\d+\-*/])/gi)];
      if (eqMatches.length) {
        claimedAnswer = Number(eqMatches[0][1]);
      } else {
        const re = /(?:equals|=|:|is|result|total|sum|answer)\s+(?:is\s+)?(\d+(?:\.\d+)?)(?![\d+\-*/])/gi;
        let bestIdx = -1;
        for (const m of claim.matchAll(re)) {
          if (m.index > bestIdx) { bestIdx = m.index; claimedAnswer = Number(m[1]); }
        }
      }
    }
    if (claimedAnswer !== null) {
      const computedAnswer = Number(resultStr);
      if (Math.abs(claimedAnswer - computedAnswer) < 0.001) {
        return { verified: true, reason: `calculator confirms ${expr} = ${resultStr}`, corrected: null };
      }
      return { verified: false, reason: `calculator says ${expr} = ${resultStr}, claim said ${claimedAnswer}`, corrected: `${expr} = ${resultStr}` };
    }
    return { verified: true, reason: `calculator confirms ${expr} = ${resultStr}`, corrected: null };
  } catch (e) {
    return { verified: false, reason: `calculator error: ${e.message}`, corrected: null };
  }
}

async function verifyFactualClaim(claim, archivist) {
  try {
    const results = archivist.retrieve(claim, { k: 3 });
    if (!results || results.length === 0) {
      return { verified: false, reason: 'no supporting evidence in memory', corrected: null };
    }
    const claimWords = claim.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
    for (const result of results) {
      const text = String(result.text ?? result ?? '');
      const textLower = text.toLowerCase();
      const matchCount = claimWords.filter((w) => textLower.includes(w)).length;
      if (matchCount >= Math.max(1, Math.ceil(claimWords.length * 0.6))) {
        return { verified: true, reason: `supported by archivist memory: ${text.slice(0, 80)}...`, corrected: null };
      }
    }
    return { verified: false, reason: 'no archivist memory supports this claim', corrected: null };
  } catch (e) {
    return { verified: false, reason: `archivist error: ${e.message}`, corrected: null };
  }
}

function verifyStructuredClaim(claim) {
  try {
    const parsed = JSON.parse(claim);
    // JSON structure validity is NOT content verification. A parseable object
    // may contain false or unsupported claims. Flag for source-backed review.
    return { verified: false, reason: 'JSON structure valid but content not source-backed — treat as unverified', corrected: null, parsed, needsSourceCheck: true };
  } catch {
    return { verified: false, reason: 'invalid JSON structure', corrected: null };
  }
}

export async function verifyClaim(claim, archivist) {
  const trimmed = claim.trim();
  if (!trimmed) return { verified: false, reason: 'empty claim', corrected: null, claim: trimmed, type: 'empty' };
  if (isArithmeticClaim(trimmed)) {
    const result = await verifyArithmeticClaim(trimmed);
    return { ...result, claim: trimmed, type: 'arithmetic' };
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const result = verifyStructuredClaim(trimmed);
    return { ...result, claim: trimmed, type: 'structured' };
  }
  const result = await verifyFactualClaim(trimmed, archivist);
  return { ...result, claim: trimmed, type: 'factual' };
}

export async function verifyClaims(text, archivist, { ledger = null } = {}) {
  const claims = splitIntoClaims(text);
  const verified = [];
  const unverified = [];
  const suppressed = [];
  const qualified = [];
  const corrected = [];
  for (const claim of claims) {
    const result = await verifyClaim(claim, archivist);
    if (result.verified) {
      // LedgerMind binding: every verified claim cites an active ledger entry.
      if (ledger) {
        try {
          const entry = await ledger.append({
            type: 'claim',
            claim: result.claim,
            evidence: { verifier: result.type, reason: result.reason },
            provenance: { verifier: result.type },
          });
          result.citation = { ledgerId: entry.id, ledgerHash: entry.hash };
        } catch { /* ledger is best-effort provenance, never blocks the gate */ }
      }
      verified.push(result);
    } else {
      // All non-verified claims go into unverified (for reporting/flagging).
      unverified.push(result);
      // Claims with a concrete correction can be qualified (presented with the
      // corrected value). Claims with no correction and no source backing are
      // suppressed (removed from the answer).
      if (result.corrected) {
        qualified.push({ ...result, action: 'qualify' });
      } else {
        suppressed.push({ ...result, action: 'suppress' });
      }
      if (result.corrected) {
        corrected.push({ original: result.claim, corrected: result.corrected, reason: result.reason });
      }
    }
  }
  // answerAction: proceed if all verified, qualify if some can be corrected,
  // suppress if any claim lacks both verification and correction.
  let answerAction = 'proceed';
  if (suppressed.length > 0) answerAction = 'suppress';
  else if (qualified.length > 0) answerAction = 'qualify';

  return {
    verified,
    unverified,
    suppressed,
    qualified,
    corrected,
    allVerified: unverified.length === 0,
    answerAction,
    claimCount: claims.length,
    verifiedCount: verified.length,
    unverifiedCount: unverified.length,
    suppressedCount: suppressed.length,
    qualifiedCount: qualified.length,
  };
}

// Build an answer text that suppresses unverified claims and qualifies
// correctable ones. Returns { text, changed } so the caller can decide whether
// to use the modified answer or the original.
export function qualifyAnswer(text, verificationResult) {
  if (verificationResult.answerAction === 'proceed') return { text, changed: false };
  let result = text;
  let changed = false;
  // Remove suppressed claims from the text.
  for (const s of verificationResult.suppressed) {
    const pattern = new RegExp(escapeRegExp(s.claim), 'i');
    if (pattern.test(result)) {
      result = result.replace(pattern, '[omitted: unverified claim]');
      changed = true;
    }
  }
  // Qualify correctable claims with the corrected value.
  for (const q of verificationResult.qualified) {
    const pattern = new RegExp(escapeRegExp(q.claim), 'i');
    if (pattern.test(result)) {
      result = result.replace(pattern, `${q.claim} [corrected: ${q.corrected}]`);
      changed = true;
    }
  }
  if (verificationResult.answerAction === 'suppress' && verificationResult.suppressed.length === verificationResult.claimCount) {
    return { text: '[answer suppressed: no claims passed verification]', changed: true };
  }
  return { text: result, changed };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export default { verifyClaims, splitIntoClaims, verifyClaim, qualifyAnswer };
