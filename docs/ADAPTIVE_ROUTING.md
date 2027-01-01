# Metropolis 4.0 — Adaptive Intelligence Engine (Phase 3, first slice)

The previous router chose fictitious/static model names by complexity and could
silently append billable adapters, a local model, or a mock response to a live
mission. The new managed chat paths share one admission policy.

## Admission

- No key/configured flag is a spend authorization. Only Groq's canonical API and
  OpenRouter's canonical API with an exact `:free` model ID are in the managed
  hosted provider set. HF hosted inference is not assumed free; paid adapters,
  Gemini, unknown aliases and local inference are excluded. Existing adapters
  are retained for controlled explicit transport tests/manual evaluations.
- The operator must independently verify a zero-charge account/plan and exact
  model before setting the server-only `VILLAGE_FREE_MODELS` comma-separated
  list (e.g. `groq/openai/gpt-oss-120b`, if independently confirmed).
  Blank or malformed/unmatched entries do not approve anything. A changed
  model or noncanonical endpoint requires review; custom endpoints are blocked.
- OpenRouter requests use the exact free variant and request zero prompt and
  completion prices with provider fallbacks disabled. No paid add-ons are
  attached. Managed requests reject HTTP redirects. An upstream billing policy
  can change; local checks cannot guarantee invoice amount. Use an account
  without paid access/overage and review actual provider limits.
- Browser/API context cannot approve a provider, switch its model or enable
  paid fallback. `VILLAGE_PROVIDER` is a server-side eligible-model preference,
  not authorization. `VILLAGE_OFFLINE=1` blocks managed live calls.
- With no approved backend, default routing is explicitly simulated mock.
  Explicit mock requests never reach live models. An approved real backend
  that is temporarily unavailable does not silently become mock: the
  preview rejects the unavailable route, and the governed stream fails with
  visible error if no eligible live fallback succeeds.

## Attempt admission and local quotas

Every managed hosted attempt reserves one request and an estimate (UTF-8
input bytes + framing margin + max output tokens). Failed, limited and
cancelled attempts are counted conservatively. This is **not** provider
tokenizer usage or an invoice. No automatic retries consume additional quota
on the managed path; rate-limit responses trigger a 60-second cooldown.
The next eligible approved free endpoint may be tried only before visible
output. Truncated, empty and partially streamed responses cannot be counted
as successful terminal responses or spliced to another model. The adapter's
existing circuit breaker owns probe leases (the router only reads snapshots).

Defaults — these are deliberate **local safety ceilings**, not claims
about advertised or account-specific API quotas:

| Provider | Requests/min | Requests/UTC day | Reserved units/min | Reserved units/UTC day |
| --- | ---: | ---: | ---: | ---: |
| Groq | 10 | 100 | 12,000 | 120,000 |
| OpenRouter | 5 | 40 | 12,000 | 80,000 |

Optional `VILLAGE_FREE_LIMITS` JSON may lower these ceilings, for example
`{"groq":{"rpm":2,"rpd":20}}`. Unknown/invalid limits for that provider fail
closed. They are shared per provider in the process (including model switches),
the minute window rolls across UTC midnight, and the daily counter is UTC.
Restart resets them; separate processes do not share counters. Use real
provider-side free limits as the authoritative last line of defense.

## Adaptive routing and evidence honesty

Classification uses bounded text heuristics (coding, research, reasoning,
planning, data, writing, generalist). It does not grant capabilities or
identify the best model. With no comparable observations, eligible Groq then
OpenRouter is the documented cold-start order, or an eligible explicit
server preference. Exact provider/model/category transport attempts are
observed locally, with no raw prompts/responses or credentials retained.
Only when every eligible candidate has at least five recent observations in
that category does selection use a Wilson lower bound of observed terminal
transport success, then median successful latency. Cancelled requests are
not positive/negative correctness observations. Observations expire after
24 hours and at most 32 per key and 128 keys are retained.

**No correctness promotion.** The public Ground Truth Lab has original,
small synthetic tasks and self-reported candidate labels, not private,
identity-verified provider trials. Its scores never drive production routing.
The [Intelligence Benchmark Lab](INTELLIGENCE_LAB.md) adds fresh, repeated,
matched offline comparisons across a preregistered candidate roster. Its
external-response reports remain unattested, human-review-only evidence;
no report is consumed by the production router.
The route and operational evidence explicitly mark quality as unverified;
the reported model is the requested model ID, not attested served identity.

`GET /api/route` lists actual registered models with eligibility and reasons.
`POST /api/route` previews a selection, and `POST /api/conversations/:id/chat`
uses the same admission logic (including explicit provider validation).
`GET /api/providers/quota` shows local reservations and their scope, not
provider balance; the existing UI labels estimates and unknown quotas.
Scout, planner, reviewer, revision and critic record `provider_route` events
with provider/ requested model, category, attempt/skip/outcome and simulation
flag. Other managed chat paths share admission and quota, but not every
ancillary call is attached to a mission trace. Real reviews do not silently
choose mock; incomplete review is not acceptance.

## Verification

```bash
VILLAGE_OFFLINE=1 npm run audit:routing
VILLAGE_OFFLINE=1 npm run verify
```

Provider fixtures use stubbed fetch, never API credentials or live calls.
The tests cover model and endpoint changes, client overrides, offline isolation,
zero-price OpenRouter configuration, a 429 fallback, local quota exhaustion,
partial responses, cancellation, operational ordering, mock isolation, and
server preview/admission integration.

## Limits / migration

- Existing `VILLAGE_PROVIDER=groq` alone no longer admits live chat. An
  operator must separately approve its exact account/model in
  `VILLAGE_FREE_MODELS` after reviewing pricing. Existing explicit paid,
  local or Gemini client selections are blocked by managed inference.
- Independent scripted evaluation adapters, status probes, Google Search
  grounding, non-chat media, networking tools, and deployment billing are
  separate systems, not covered by this chat inference quota. Do not run
  live evaluations or enable other paid services without separate approval.
  The legacy automatic `GENESIS_ENABLED=1` evaluation is deferred (no model
  calls, no automatic capability promotion) because the direct Groq
  evaluation adapter bypasses managed admission. The reviewed manual
  `genesis:foundry` command remains separate.
- No new dependencies, connector, local model, network discovery job, or
  paid approval path. No persistent cross-process quota or definitive
  billing enforcement. Provider credentials and allowlist config remain
  server-side. Do not interpret descriptive transport reliability as task
  correctness. Real, private holdouts, repeated verified provider outcomes
  and independent operator review are the next milestone.
- Source basis: [OpenRouter free variants](https://openrouter.ai/docs/guides/routing/model-variants/free),
  [provider routing price limits](https://openrouter.ai/docs/guides/routing/provider-selection),
  [Hugging Face pricing](https://huggingface.co/docs/inference-providers/pricing).
  Local ceilings above are repository policy, not provider terms.
