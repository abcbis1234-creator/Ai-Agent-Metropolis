# Post-merge baseline (Roadmap Phase 0)

Recorded 2026-12-14 on `main` @ `fece95098641fc0622cbf17827ca69110d320bac`
(after PR #24 Autonomous Director, PR #33 Groq, PR #31 Deep Research merges;
PR #35 sandbox broadening also included).

## Verification (Node 22.24.0, local)

`npm run verify` (lint + test + ideas:check + eval + eval:security +
eval:card + eval:audit + memory:audit + council + check:boundaries):

- Exit code: 0
- Tests: 702 pass / 0 fail / 2 skipped
  (skipped: opt-in live Groq smoke, director-teaser HTTP render in this
  shell's environment)
- Architectural boundaries: OK
- Golden eval verdict: LIVENESS_ONLY (18 missions, mock provider)

## Notes

- This baseline predates the whisper.cpp backend branch
  (`feat/whisper-cpp-backend`, merged separately) and the Phase 2
  deep-research hardening branch (`feat/deep-research-hardening`).
- Live Google grounding and live Groq calls remain unproven until an
  operator configures keys locally and runs the opt-in smoke tests;
  mocked tests do not substitute for that.
- The Cloudflare Workers Builds check (`deepseek-mcp-bridge`) reported
  failure on every PR because the dashboard Git integration expected a
  Worker that was not in this repo. Fixed in-repo: bridge source now lives
  at `workers/mcp-bridge/src/index.mjs` with a repo-root `wrangler.toml`
  (name `deepseek-mcp-bridge`); secrets stay dashboard-side. Verified
  2026-12-14: production deploy from `main` succeeds and the live worker
  answers. Remaining known issue: PR *preview* builds
  (`npx wrangler preview`) fail dashboard-side (preview base config /
  preview secrets not configured) while GitHub `verify` passes — either
  configure the preview base config in the dashboard or turn Preview
  builds off; production deploys are unaffected.
