# Sigma AI

Multi-agent console that routes work across Claude, OpenAI, Gemini, Grok, Perplexity and OpenRouter. Each provider has a key pool with round-robin rotation, cooldown on 429/401/5xx, and provider fallback chains per agent.

## Layout
- `src/shared/`: provider adapters, key pool, orchestrator (agents: planner, researcher, coder, reviewer, plus a pipeline)
- `functions/api/chat.ts`: Cloudflare Pages Function. Verifies the Firebase ID token, rate limits per user, holds all provider keys
- `src/ui/`: React web app (also packaged as an APK via Capacitor)
- `firestore.rules`, `firebase.json`: Firebase config (auth and rules; hosting rewrites `/api` to Pages)

## Run
```
npm install && cp .env.example .env   # fill VITE_FIREBASE_* values
npm test && npm run build
```

## Deploy (needs your accounts)
1. Firebase: create a project, enable Email/Password auth, `firebase deploy --only firestore:rules`. Replace `YOUR-PAGES-DOMAIN` in `firebase.json`.
2. Cloudflare Pages: connect this repo, build `npm run build`, output `dist`. Add the PRIVATE variables from `.env.example` as encrypted secrets.
3. APK: the `android/` project is committed. The Firebase web config is committed in `.env.production` (public client values) and the API address is set in the workflow, so just run the `android-apk` Action for a debug APK. Locally: `npm run cap:sync` and open `android/` in Android Studio. For native Firebase features, download `google-services.json` from the Firebase console (Android app `com.jpsigma.ai`) into `android/app/`. It is committed to this repo (it holds client config, not private keys); the optional `GOOGLE_SERVICES_JSON` CI secret overrides it. The Google services plugin (4.6.0) and Firebase BoM (35.2.0) are already wired in; the plugin only activates when that file exists. Release signing needs your own keystore, which isn't included.

## Status
Tested: key pool, rotation, fallback, error paths, Gemini parsing (unit tests with mocked fetch). Not tested: live provider calls, Firebase auth, deployed Functions, APK build. These need real keys and accounts.

Known dev-only advisories (test runner, Capacitor CLI) are not shipped in the app; CI audits runtime dependencies only.

## Updates
Each build writes `/version.json` (the commit SHA on Cloudflare). The app checks it on load, every 5 minutes and when the tab regains focus, and shows an "Update now" banner when a newer deployment exists. "Check for updates" runs the check on demand. The Android app loads the live site (`server.url` in `capacitor.config.ts`), so a Cloudflare deploy updates installed APKs too; native changes (Gradle, plugins, permissions, app ID) still need a new APK build. Trade-off: the APK needs an internet connection to open.
