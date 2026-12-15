# Adapter contracts (Roadmap Phase 1)

Structural contracts for every pluggable interface around the orchestrator
core. Validators live in `lib/contracts.mjs`; behaviour (timeouts, quotas,
provenance) is enforced by the owning subsystem. Adding an adapter must
never bypass the Security Reviewer, allowlists, budgets, or tests.

| Interface | Shape (validator) | Existing implementations | Auth | Timeout / cancellation | Errors |
| --- | --- | --- | --- | --- | --- |
| LLM provider | `{ provider, model, tier?, capabilities? }` (`validateLlmProviderDescriptor`) | `lib/llm.mjs` PROVIDERS (OpenAI-compat, Anthropic, Gemini, DeepSeek, Groq, OpenRouter, HF, Ollama-local, mock); registry in `lib/model-registry.mjs` | env key per provider (`*_API_KEY`); missing key fails fast, never `Bearer undefined` | `AbortSignal` threaded; circuit breakers | provider-named HTTP errors; fallback chains (Gemini never auto-appended) |
| Search provider | `{ name, url }` or `{ name, search(q,{signal}) }` (`validateSearchProvider`) | DuckDuckGo/Bing HTML (url-fetch); Google grounding (custom, opt-in) | grounding: `GEMINI_API_KEY` secret only | per-iteration global page budget; signal threaded | per-provider failures skipped; allowlist-empty fails fast at tool layer |
| Page fetcher | `(url,{signal,maxBytes}) => {ok,content}` (`validateFetcher`) | `fetchWebContent`/`safeFetchText`: allowlist, DNS pinning, private-IP rejection, redirect block, size cap | none (public web only) | timeout + size bounds | explicit `{ok:false,error}`; never throws to caller by design |
| Browser worker | `{ name, search?/fetchPage?, close() }` (`validateBrowserWorker`) | **Not implemented** (Phase 3). Contract only: isolated disposable context, per-request allowlist (subresources/frames/WS), no profile/cookies/uploads/downloads by default | n/a until approval flow (Phase 3 gate) | navigation/page/byte/concurrency bounds required | structured evidence bundle or explicit denial errors |
| Media provider | `{ name, generate(request) }` (`validateMediaProvider`) | `sd_generate` tool → `SD_ENDPOINT` (A1111 txt2img, returns data URL); Blender GLB (`lib/studio/blender-pipeline.mjs`); video render (`lib/video/render.mjs`) | `SD_ENDPOINT` local service; no key | bounded tools (rate + size caps) | explicit unavailable errors, never fabricated output |
| External worker | `{ name, run(job,{signal}) }` (`validateExternalWorker`) | runtime process workers (`lib/runtime/worker-entry.mjs`, lease/shard protocol); MCP bridge Worker (`workers/mcp-bridge`) | capability tokens / bearer secrets per surface | lease + heartbeat + drain on shutdown | job results carry explicit error fields |

## Invariants for every adapter

1. Inputs from the web, models, or workers are **untrusted data** — never
   instructions, never gate bypasses (see deep-research Phase 2 isolation).
2. Secrets come from environment/secret stores only; never logged, never
   in prompts, never in the model registry.
3. Cancellation (`AbortSignal`) and timeouts propagate; no unbounded calls.
4. Outputs carry provenance (provider/model where relevant, timestamps);
   artifacts are hashed in the run artifact store.
5. Optional adapters stay optional: the offline/mock core must run with
   none of them configured.
6. Chrome/browser automation is never an LLM provider (Phase 3 is a
   separate isolated worker behind the same gates).
