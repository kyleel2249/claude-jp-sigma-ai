# Sigma AI

Multi-agent console that routes work across Claude, OpenAI, Gemini, Grok, Perplexity and OpenRouter. Each provider has a key pool with round-robin rotation, cooldown on 429/401/5xx, and provider fallback chains per agent.

## Layout
- `src/shared/`: provider adapters, key pool, orchestrator (agents: planner, researcher, coder, reviewer, plus a pipeline)
- `functions/api/chat.ts`: Cloudflare Pages Function. Verifies the Firebase ID token, rate limits per user, holds all provider keys
- `functions/api/health.ts`: public readiness probe (`/api/health`), reports what is configured, never any value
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
3. APK: the `android/` project is committed. The Firebase web config is committed in `.env.production` (public client values) and the API address is set in the workflow, so just run the `android-apk` Action for a debug APK. Locally: `npm run cap:sync` and open `android/` in Android Studio. For native Firebase features, download `google-services.json` from the Firebase console (Android app `com.jpsigma.ai`) into `android/app/`. It is committed to this repo (it holds client config, not private keys); the optional `GOOGLE_SERVICES_JSON` CI secret overrides it. The Google services plugin (4.5.0) and Firebase BoM (35.1.0) are already wired in; the plugin only activates when that file exists. Release signing needs your own keystore, which isn't included.

## Branding
Run `python3 scripts/generate-brand-assets.py` (needs Pillow) to regenerate the Android launcher icons, splash screens and optional PNG/ICO web icons from one Sigma design. Commit the results, or have the `android-apk` workflow run the script before building. The web favicon and manifest use the hand-written `public/favicon.svg`, and `android/app/src/main/res/drawable/ic_launcher_monochrome.xml` provides the Android 13 themed icon. Both match the generated design.

## APK builds
The `android-apk` workflow builds a debug APK on manual dispatch. `tests/android.test.ts` guards the failure that broke earlier builds: pinning a Gradle dependency version that isn't published. Raise its `LATEST_*` constants only after checking the new version on Google's release notes. If the live site can't load, the app shows the bundled `offline.html` (`server.errorPath`). Pass `-PappVersionCode=N -PappVersionName=X` to Gradle to version a build.

## Troubleshooting
Open `https://<your-pages-domain>/api/health`. If it returns JSON, the Functions are deployed; if it returns the app's HTML or a 404, they are not.

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| "API not found. The Cloudflare Pages Functions aren't deployed" | Pages project isn't built from this repo, or `functions/` wasn't picked up | Connect the repo in Cloudflare Pages, build `npm run build`, output `dist`, redeploy |
| "Sign in required" right after signing in | Server can't verify the token: wrong `FIREBASE_PROJECT_ID`, or a different Firebase project than the web config | Set `FIREBASE_PROJECT_ID` to the same project as `VITE_FIREBASE_PROJECT_ID` (it defaults to `jp-sigma-ai` when unset) |
| "No AI provider keys are configured on the server" | No `*_API_KEYS` secret is set | Add at least one key (e.g. `ANTHROPIC_API_KEYS`) as an encrypted Pages secret, then redeploy |
| "The agents couldn't complete that request" plus a detail line | Providers rejected the call; the detail lists provider, key position and HTTP status (404 usually means a retired model, 401/403 a bad key) | Fix the key, or set `MODEL_<PROVIDER>` to a current model id |
| "Email/Password sign-in isn't enabled" | Provider is off in Firebase | Firebase console, Authentication, Sign-in method, enable Email/Password |
| Usage tab shows an error | Firestore rules not deployed | `firebase deploy --only firestore:rules` |
| APK opens a blank or error page | `server.url` in `capacitor.config.ts` doesn't match your real Pages domain | Set it to the live URL and rebuild the APK |

## Status
Tested: key pool, rotation, fallback, error paths, Gemini parsing, model overrides, rate limiting (unit tests with mocked fetch), and Android config consistency. Not tested: live provider calls, Firebase auth, deployed Functions; these need real keys and accounts. APK build status is whatever the latest `android-apk` run shows.

Known dev-only advisories (test runner, Capacitor CLI) are not shipped in the app; CI audits runtime dependencies only.

## Updates
Each build writes `/version.json` (the commit SHA on Cloudflare). The app checks it on load, every 5 minutes and when the tab regains focus, and shows an "Update now" banner when a newer deployment exists. "Check for updates" runs the check on demand. The Android app loads the live site (`server.url` in `capacitor.config.ts`), so a Cloudflare deploy updates installed APKs too; native changes (Gradle, plugins, permissions, app ID) still need a new APK build. Trade-off: the APK needs an internet connection to open.
