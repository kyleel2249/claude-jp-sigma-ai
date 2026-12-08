# Sigma AI

Multi-agent AI console. Every model call goes through [OpenRouter](https://openrouter.ai), the only LLM provider. A key pool rotates keys and cools down failing ones, and models fall back automatically.

## Architecture
- `src/shared`: the OpenRouter client, stream parser, key pool and Planner / Researcher / Coder / Reviewer agents.
- `functions/api/chat.ts`: Cloudflare Pages API, origin and input checks (no sign-in), per-address request throttling and orchestration.
- `functions/api/health.ts`: public configuration/readiness probe (never returns secrets).
- `src/ui`: React web console and Capacitor Android client.
- Usage history is stored in the browser or app (`src/ui/history.ts`), so it does not sync between devices.

## Access
**There is no sign-in.** Anyone who knows the site address can run tasks on your OpenRouter credit. Set a spending limit on the OpenRouter key. The origin check and the per-address rate limit reduce abuse but are not access control. To restrict the site later, put Cloudflare Access in front of it.

## Pipeline
Planner and Researcher run in parallel -> Coder (for implementation / software tasks) -> Reviewer. Research-only requests avoid unnecessary coding cost. The Reviewer is an independent quality gate, and its answer streams to the screen as it is written. Research prompts prohibit fabricated sources; live web search comes from `perplexity/sonar`, and the app warns when another model served research.

## Models and routing

| Agent | Model | Fallback |
|---|---|---|
| Planner | `anthropic/claude-haiku-5.5` | `google/gemini-3.8-flash` |
| Researcher | `perplexity/sonar` | `google/gemini-3.8-flash` |
| Coder | `anthropic/claude-sonnet-5.5` | `openai/gpt-6.1-sol` |
| Reviewer | `anthropic/claude-sonnet-5.5` | `openai/gpt-6.1-sol` |

Each request asks OpenRouter for the lowest-latency host (`provider.sort: "latency"`). If a model ID is rejected, `openrouter/auto` is tried; if paid calls fail, `openrouter/free` is the last resort. Override models with `MODEL_OPENROUTER` or `MODEL_PLANNER` / `MODEL_RESEARCHER` / `MODEL_CODER` / `MODEL_REVIEWER`.

`POST /api/chat` with `"stream": true` returns Server-Sent Events (`stage`, `delta`, `reset`, `done`, `error`). Without it, the reply is a single JSON object.

| Error in the app | Meaning | What to do |
|---|---|---|
| `No OpenRouter key` | No key variable | Add `OPENROUTER_API_KEYS` as a Pages secret and redeploy |
| `402` | Account has no credit, or the key hit its spending limit | Add credit or raise the limit. A 402 is retried with a smaller output cap, then the free router. A negative balance also blocks free models |
| `401` / `403` | Key rejected | Replace the key |
| `429` | Rate or quota limit | Wait, or add more keys |

Free hosts may log prompts; set `OPENROUTER_FREE_FALLBACK=off` to disable that step. If a stage after the planner fails, finished work is returned with a warning. Upstream error reasons appear in Cloudflare logs as `provider_error` (keys removed).

## Run and validate
```sh
npm ci
npm test
npm run typecheck
npm run build
```

## Deployment
1. Cloudflare Pages: build `npm run build`, output `dist`, and configure private `OPENROUTER_API_KEYS` as an encrypted secret. Never use VITE_ for secrets.
2. Optional shared throttling: create a Cloudflare KV namespace and bind it as `RATE_LIMIT_KV` in both Pages production and preview environments. The API uses a 20-request / 60-second per-IP-address fixed window. KV is eventually consistent and increments are not atomic, so this is best-effort abuse protection, not a strict financial quota. For strict high-scale limits, use a separately deployed Durable Object and bind it to Pages; Pages cannot define and deploy a Durable Object class itself.
3. Cloudflare Pages owns `/api/*`; Firebase Hosting is configured only for SPA fallback and no longer contains an invalid placeholder external rewrite.
4. Android: run `npm run cap:sync`. Production signing requires your own keystore and secrets; the repository does not contain signing credentials.

## Resilience and cost controls
Non-streamed requests time out after 90 seconds; streamed ones after 45 seconds of silence or 180 seconds in total. Upstream errors are sanitized, and invalid/empty JSON responses trigger fallback. Token counts use provider-reported usage when available. Character-based token estimates are approximate and must not be used as billing guarantees. Set a spending limit on the OpenRouter key; monthly budget enforcement and exact billing reconciliation still require a persistent usage ledger and OpenRouter billing integration.

## Branding
`public/favicon.svg` and the PWA manifest carry the Sigma mark. Run `python3 scripts/generate-brand-assets.py` (requires Pillow) to regenerate PNG/ICO and Android launcher/splash resources. Commit generated raster resources when preparing a new APK.

## Verification boundary
CI verifies type safety, unit tests and production build. Live OpenRouter calls, deployed Cloudflare bindings, and Android release signing require corresponding external accounts and secrets. A successful CI run does not prove those production integrations.
