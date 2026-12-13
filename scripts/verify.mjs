#!/usr/bin/env node
// scripts/verify.mjs — Claim gate CLI for Agent Metropolis.
//
// Verifies text (from stdin, a file, or arguments) through the Claim Gate:
// decomposes into atomic claims, routes each to the appropriate verifier
// (calculator, Archivist, security scanner, code executor, JSON validator),
// and reports which claims passed/failed with reasons.
//
// Usage:
//
//   node scripts/verify.mjs "2+2 equals 4"
//   echo "The capital of France is Paris." | node scripts/verify.mjs
//   node scripts/verify.mjs --file some-file.txt
//   node scripts/verify.mjs --json '{"a": 1}'   # validates JSON structure
//
// Exit codes:
//   0   All claims verified
//   1   One or more claims unverified
//   2   Error

import { verifyClaims } from '../lib/verification/claim-gate.mjs';
import { Archivist } from '../lib/archivist.mjs';
import { readFile } from 'node:fs/promises';

function usage() {
  console.log(`
Usage: node scripts/verify.mjs [options] [text...]

Verify text through the Claim Gate. Decomposes input into atomic claims,
routes each to the appropriate verifier (calculator, Archivist, security,
code execution, JSON validator), and reports verified/unverified claims.

Options:
  --file <path>   Read text from a file instead of arguments
  --json          Treat input as JSON and validate structure only
  --help, -h      Show this help

Exit codes:
  0   All claims verified
  1   One or more claims unverified
  2   Error

Examples:
  node scripts/verify.mjs "2+2 equals 4"
  echo "The capital of France is Paris." | node scripts/verify.mjs
  node scripts/verify.mjs --file notes.txt
  node scripts/verify.mjs --json '{"name": "Alice", "age": 30}'
`);
}

async function main() {
  const args = process.argv.slice(2);
  let input = '';
  let filePath = null;
  let jsonOnly = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      usage();
      process.exit(0);
    }
    if (a === '--file') {
      filePath = args[++i];
      if (!filePath) {
        console.error('Error: --file requires a path argument');
        process.exit(2);
      }
    }
    if (a === '--json') {
      jsonOnly = true;
    }
    if (!a.startsWith('-')) {
      input += (input ? ' ' : '') + a;
    }
  }

  if (filePath) {
    try {
      input = await readFile(filePath, 'utf8');
    } catch (e) {
      console.error(`Error reading file ${filePath}: ${e.message}`);
      process.exit(2);
    }
  }

  if (!input.trim()) {
    // If piped stdin, read it
    if (!process.stdin.isTTY) {
      const chunks = [];
      for await (const chunk of process.stdin) {
        chunks.push(chunk);
      }
      input = Buffer.concat(chunks).toString('utf8');
    }
  }

  if (!input.trim()) {
    console.error('Error: No input provided. Pass text as arguments, pipe via stdin, or use --file.');
    usage();
    process.exit(2);
  }

  const archivist = new Archivist();
  const result = await verifyClaims(input, archivist);

  // Output JSON for programmatic use
  console.log(JSON.stringify({
    provider: 'claim-gate',
    input,
    total: result.claimCount,
    verified: result.verifiedCount,
    unverified: result.unverifiedCount,
    allVerified: result.allVerified,
    verified: result.verified.map(c => ({
      claim: c.claim,
      type: c.type,
      reason: c.reason,
    })),
    unverified: result.unverified.map(c => ({
      claim: c.claim,
      type: c.type,
      reason: c.reason,
      corrected: result.corrected.find(c2 => c2.original === c.claim)?.corrected || null,
    })),
    corrected: result.corrected,
  }, null, 2));

  // Human-readable summary
  console.error(`\nClaim Gate Result: ${result.allVerified ? 'ALL VERIFIED' : `${result.unverifiedCount} of ${result.claimCount} claims unverified`}`);

  process.exit(result.allVerified ? 0 : 1);
}

main().catch((e) => {
  console.error(`Error: ${e.message}`);
  process.exit(2);
});