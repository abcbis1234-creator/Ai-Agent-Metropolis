# deepseek-mcp-bridge — free-first MCP bridge on Cloudflare Workers

One stateless MCP endpoint (`POST /mcp`) that asks whichever AI providers
have secrets configured, in this order:

`cloudflare` (Workers AI free tier) → `gemini` → `groq` → `openrouter`
(`:free` models) → `deepseek` (paid) → `openai` (paid)

Tools: `ask_ai` (optional `provider`/`model` args; forced-but-unconfigured
providers fail with the missing secret names), `list_providers`.
Every answer is prefixed `[provider: X | model: Y]` so you can see who
actually answered and whether a paid fallback burned credits.

## Secrets (exact names — case and underscores matter)

Worker → Settings → Variables and Secrets → Add → Secret:

| Secret | Value | Free? |
| --- | --- | --- |
| `BRIDGE_TOKEN` | your own long random string; clients send `Authorization: Bearer <this>` | — |
| `CF_ACCOUNT_ID` | 32-char hex account ID from the dashboard URL | — |
| `CF_API_TOKEN` | API token with **Account → Workers AI → Read** (+ Edit if offered), scoped to your account | — |
| `GEMINI_API_KEY` | https://aistudio.google.com/app/apikey | free tier |
| `GROQ_API_KEY` | https://console.groq.com/keys | free tier |
| `OPENROUTER_API_KEY` | https://openrouter.ai/keys | `:free` models |
| `DEEPSEEK_API_KEY` | prepaid API | **paid** |
| `OPENAI_API_KEY` | pay-as-you-go API | **paid** |

DeepSeek/OpenAI are *not* free: they only run after every free provider
fails. Remove those two secrets if you want a hard free-only guarantee.

Permission for `CF_API_TOKEN`: on the token page use the “Workers AI”
template, or add **Account → Workers AI → Read** (and Edit) with
Account resources = your specific account. No zone/DNS/scripts
permissions needed. The token *name* field is just a label — the secret
name in the Worker must be exactly `CF_API_TOKEN`.

## Verify

```bash
# health: which providers have secrets (presence only, not validity)
curl https://deepseek-mcp-bridge.<account>.workers.dev/

# real call (free chain first; watch the [provider: ...] prefix)
curl -X POST https://deepseek-mcp-bridge.<account>.workers.dev/mcp \
  -H "Authorization: Bearer $BRIDGE_TOKEN" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ask_ai","arguments":{"message":"Say hello in five words."}}}'
```

ChatGPT's connector UI requires OAuth 2.0, not a static Bearer token —
use an MCP client that accepts a bearer header (Claude Code, Cursor, …).

## Deploy

Dashboard Git integration / Workers Builds uses the repo-root
`wrangler.toml` (`name = "deepseek-mcp-bridge"`), or manually:

```bash
npx wrangler deploy -c wrangler.toml
```

Git-connected deploys: Cloudflare Builds runs `npx wrangler deploy` from the
repo-root `wrangler.toml` on `main`, and preview builds (`npx wrangler preview`)
on PR branches. Secrets remain dashboard-side and are preserved across deploys.
