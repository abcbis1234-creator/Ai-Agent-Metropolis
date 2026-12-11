#!/usr/bin/env node
// Proofbound CLI — export and verify Run Passports.
//
//   node scripts/passport.mjs export <runId> [--out passport.json] [--key ~/.metropolis/evidence-key.pem]
//   node scripts/passport.mjs verify <passport.json> [--pub public.pem]
//
// Export reads the run from the default store (VILLAGE_STATE_PATH or
// data/state.sqlite), builds the passport from its events, and signs it with
// the Ed25519 key at --key (default ~/.metropolis/evidence-key.pem, or env
// CAPABILITY_EVIDENCE_PRIVATE_KEY). The private key is never printed.
// Verify is fully offline: it checks integrity, provenance, authorization,
// semantic support, and outcome, and prints the Trust Ladder.

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { passportFromRun, signPassport, verifyPassport } from '../lib/proofbound/passport.mjs';

const DAFAULT_KEY = join(homedir(), '.metropolis', 'evidence-key.pem');

async function loadPrivateKey(explicit) {
  if (explicit) return readFile(explicit, 'utf8');
  if (process.env.CAPABILITY_EVIDENCE_PRIVATE_KEY) {
    return process.env.CAPABILITY_EVIDENCE_PRIVATE_KEY.replace(/\\n/g, '\n');
  }
  if (existsSync(DAFAULT_KEY)) return readFile(DAFAULT_KEY, 'utf8');
  throw new Error(`no signing key found: pass --key <path>, set CAPABILITY_EVIDENCE_PRIVATE_KEY, or generate one at ${DAFAULT_KEY} (see scripts/genesis-demo.mjs)`);
}

async function main() {
  const [command, target, ...rest] = process.argv.slice(2);
  const flag = (name) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : null;
  };

  if (command === 'export') {
    if (!target) { console.error('Usage: node scripts/passport.mjs export <runId> [--out file] [--key path]'); process.exit(2); }
    const store = new Store(process.env.VILLAGE_STATE_PATH || join(process.cwd(), 'data', 'state.sqlite'));
    await store.load();
    const run = store.getRun?.(target);
    if (!run) { console.error(`run not found: ${target}`); process.exit(1); }
    const events = store.listEvents?.(target) ?? [];
    const manifest = passportFromRun(run, events, { agentId: 'village' });
    const pem = await loadPrivateKey(flag('--key'));
    const signed = signPassport(manifest, pem, process.env.CAPABILITY_EVIDENCE_KEY_ID || 'passport-key-1');
    const out = flag('--out');
    const json = JSON.stringify(signed, null, 2);
    if (out) { await writeFile(out, json); console.log(`Passport written: ${out} (${signed.claims.length} claims, ${signed.evidence.length} evidence, ${signed.actions.length} actions)`); }
    else console.log(json);
    await store.close?.().catch(() => {});
    return;
  }

  if (command === 'verify') {
    if (!target) { console.error('Usage: node scripts/passport.mjs verify <passport.json> [--pub public.pem]'); process.exit(2); }
    const passport = JSON.parse(await readFile(target, 'utf8'));
    const pubPath = flag('--pub');
    const pubPem = pubPath ? await readFile(pubPath, 'utf8') : null;
    const revokedPath = flag('--revoked');
    let revokedIds = null;
    if (revokedPath) {
      const raw = await readFile(revokedPath, 'utf8').catch(() => '');
      revokedIds = new Set(raw.split('\n').map((l) => l.trim()).filter(Boolean));
    }
    const report = verifyPassport(passport, pubPem, { revokedIds });
    const mark = (p) => (p ? '✓' : '✗');
    const a = report.assurance;
    console.log(`Proofbound verification — run ${passport.runId ?? '?'}`);
    console.log(`${mark(a.integrity.passed)} Integrity: ${a.integrity.passed ? 'VERIFIED' : 'FAILED'} (${a.integrity.details.join('; ')})`);
    console.log(`${mark(a.provenance.passed)} Provenance: ${a.provenance.passed ? 'VERIFIED' : 'FAILED'} (${a.provenance.details.join('; ') || 'all claim links resolve'})`);
    console.log(`${mark(a.authorization.passed)} Authorization: ${a.authorization.passed ? 'VERIFIED' : 'FAILED'} (${a.authorization.details.join('; ') || 'approvals bound'})`);
    console.log(`${a.semanticSupport.status === 'verified' ? '✓' : '⚠'} Semantic support: ${a.semanticSupport.status.toUpperCase()} (${a.semanticSupport.perClaim.filter((c) => c.status === 'verified').length}/${a.semanticSupport.perClaim.length} mechanically verified)`);
    console.log(`${mark(a.outcome.passed)} Outcome: ${a.outcome.passed ? 'PASSED' : 'NOT PASSED'} (${a.outcome.details.join('; ')})`);
    for (const w of report.warnings) console.log(`⚠ ${w}`);
    console.log(report.valid ? 'RESULT: VALID' : 'RESULT: INVALID');
    process.exit(report.valid ? 0 : 1);
  }

  console.error('Usage: node scripts/passport.mjs <export|verify> ...');
  process.exit(2);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
