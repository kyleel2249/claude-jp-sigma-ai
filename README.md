# Sigma AI

Multi-agent AI console routing tasks across Claude, OpenAI, Gemini, Grok, Perplexity and OpenRouter. Provider key pools rotate keys, cool down transient failures and fall back across providers.

## Architecture
- `src/shared`: provider adapters, key pools and Planner / Researcher / Coder / Reviewer agents.
- `functions/api/chat.ts`: Cloudflare Pages API, Firebase ID-token verification, input limits, request throttling and orchestration.
- `functions/api/health.ts`: public configuration/readiness probe (never returns secrets).
- `src/ui`: React web console and Capacitor Android client.
- Firestore stores per-user usage history; rules prevent cross-user access and mutation of usage records.

## Pipeline
Planner -> Researcher -> Coder (for implementation / software tasks) -> Reviewer. Research-only requests avoid unnecessary coding cost. The Reviewer is an independent quality gate. Research prompts prohibit fabricated sources; actual citation verification depends on the selected provider's live-search capability.

## Provider routing
Each agent tries its preferred providers, then every other provider that has a key, then OpenRouter's free router (`openrouter/free`). One working key from any provider is enough to run the whole pipeline.

| Error in the app | Meaning | What to do |
|---|---|---|
| `no keys configured` | No key variable for that provider | Add e.g. `ANTHROPIC_API_KEYS` as a Pages secret and redeploy (harmless if another provider works) |
| `402` | Account has no credit, or the key hit its spending limit | Add credit or raise the limit. A 402 is retried with a smaller output cap, then the free router. A negative OpenRouter balance also blocks free models |
| `401` / `403` | Key rejected | Replace the key |
| `429` | Rate or quota limit | Wait, or add more keys |

Free hosts may log prompts; set `OPENROUTER_FREE_FALLBACK=off` to disable that step. If a stage after the planner fails, finished work is returned with a warning. Upstream error reasons appear in Cloudflare logs as `provider_error` (keys removed).

## Run and validate
```sh
npm ci
cp .env.example .env # set VITE_FIREBASE_* values
npm test
npm run typecheck
npm run build
```

## Deployment
1. Firebase: enable Email/Password Authentication and deploy `firestore.rules`.
2. Cloudflare Pages: build `npm run build`, output `dist`, and configure private `*_API_KEYS` and `FIREBASE_PROJECT_ID` as encrypted secrets. Never use VITE_ for provider secrets.
3. Optional shared throttling: create a Cloudflare KV namespace and bind it as `RATE_LIMIT_KV` in both Pages production and preview environments. The API uses a 20-request / 60-second per-authenticated-user fixed window. KV is eventually consistent and increments are not atomic, so this is best-effort abuse protection, not a strict financial quota. For strict high-scale limits, use a separately deployed Durable Object and bind it to Pages; Pages cannot define and deploy a Durable Object class itself.
4. Cloudflare Pages owns `/api/*`; Firebase Hosting is configured only for SPA fallback and no longer contains an invalid placeholder external rewrite.
5. Android: run `npm run cap:sync`. Production signing requires your own keystore and secrets; the repository does not contain signing credentials.

## Provider resilience and cost controls
Upstream requests have a 90-second timeout, provider errors are sanitized, and invalid/empty JSON responses trigger fallback. Token counts use provider-reported usage when available. Character-based token estimates are approximate and must not be used as billing guarantees. Configure provider-side spending caps; per-user monthly budget enforcement and exact billing reconciliation still require a persistent usage ledger and provider billing integration.

## Branding
`public/favicon.svg` and the PWA manifest carry the Sigma mark. Run `python3 scripts/generate-brand-assets.py` (requires Pillow) to regenerate PNG/ICO and Android launcher/splash resources. Commit generated raster resources when preparing a new APK.

## Verification boundary
CI verifies type safety, unit tests and production build. Live provider calls, deployed Cloudflare bindings, Firebase authentication, Firestore rules and Android release signing require corresponding external accounts and secrets. A successful CI run does not prove those production integrations.
