# Proofbound Passport (pbp/v1) — format specification (v1 draft)

A Run Passport is a portable JSON record of one agent run, signed with Ed25519
and verifiable offline. It documents what happened, what supports each claim,
what was authorized, and what outcome was measured. It is **not** a truth
certificate: integrity proves the bytes did not change; semantic support is
reported separately and may require human judgment.

## Fields

| Field | Meaning |
|---|---|
| `passport` | `"pbp/v1"` |
| `runId` | Run identifier this passport attests |
| `rootTask` | The user's root request text |
| `agent` | `{ id, buildHash }` — producing agent + build fingerprint |
| `claims[]` | Atomic claims: `{ id, text, claimType, verifier, status, support[], producedBy, contentHash }` |
| `evidence[]` | Source records: `{ id, uri, retrievedAt, contentHash, quote, locator }` |
| `memories[]` | Beliefs derived during the run: `{ id, proposition, state, derivedFrom[] }` |
| `actions[]` | Authorized actions: `{ id, kind, actor, arguments, argumentsHash, approval }` |
| `events` | `{ root, count, chain[] }` — hash-chained event log root |
| `assurance.outcome` | `{ status, detail }` — measured task outcome |
| `signature` | `{ alg: "ed25519", keyId, publicKey, value }` over canonical manifest bytes |

## Verification (Trust Ladder)

`node scripts/passport.mjs verify <file>` reports five layers independently:

1. **Integrity** — signature valid + evidence content hashes match
2. **Provenance** — every claim `support` ID resolves to an evidence record
3. **Authorization** — action argument hashes match; required approvals present
4. **Semantic support** — per claim: mechanically verified (arithmetic/JSON/code)
   vs inferred (factual/model judgment) vs unverified
5. **Outcome** — recorded pass/fail of the independent outcome check

Revocation: pass `--revoked revoked.txt` (one runId per line); revoked
passports fail integrity with an explicit warning.

## Producer obligations

- Evidence `contentHash` MUST be sha256 of the exact quoted excerpt.
- Claim `contentHash` MUST be sha256 of the claim text.
- Action `argumentsHash` MUST be sha256 of canonical arguments JSON.
- Event chain: `h_i = sha256(h_{i-1} + canonical(event_i core))`, genesis `0^64`.
