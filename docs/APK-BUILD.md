# Building the Sigma AI APK

The `android-apk` workflow builds the app on GitHub's runners. It starts automatically after every successful `ci` run on `main`; you can also start it by hand (Actions tab, "Run workflow").

**Download:** Actions tab, `android-apk`, open the latest run, then take `sigma-debug-apk` (or `sigma-release-apk`) under Artifacts. It is a zip containing the APK, and you must be signed in to GitHub.

## What the workflow does
1. Installs dependencies, then runs `npm run typecheck` and `npm test`. A failure stops the run before any Gradle work.
2. Builds the web app and syncs it into `android/` (`npm run cap:sync`).
3. Runs Gradle with `-PappVersionCode=<run number>` and `-PappVersionName=<package version>.<run number>`, so every build installs over the previous one.
4. Reads the finished APK with `aapt2 dump badging` and fails if the application id is not `com.jpsigma.ai` or the version code was not applied.
5. Uploads the APK and `SHA256SUMS.txt` as an artifact (kept 30 days). Tick "Attach the APK to a GitHub Release" to also publish it as a release (`apk-<run number>`, marked pre-release for debug builds).

## Debug build (used until signing secrets exist)
No setup needed. The debug key is kept in the Actions cache so each build installs over the last. GitHub drops caches unused for 7 days; after that a new key is made and you must uninstall the app once before installing. An APK built before this change also has a different key. Use a signed release to avoid this.

## Signed release build
Add these repository secrets (Settings, Secrets and variables, Actions), after which builds are signed releases automatically:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Your keystore file, base64 encoded (`base64 -w0 release.keystore`) |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

If any is missing, the run stops with a message naming what to add. The release APK is verified with `apksigner verify`.

## Native hardening (already on this branch)
- HTTPS only: `usesCleartextTraffic="false"` plus `res/xml/network_security_config.xml`.
- `allowBackup="false"`, so on-device usage history is not copied into device backups.
- Gradle heap raised to 2 GB with build caching on (`android/gradle.properties`).

## Lockfile note
Cloudflare Pages installs from `package-lock.json`. If you add or change an npm dependency, run `npm install` locally and commit the updated lockfile, or the deploy's clean install can fail.
