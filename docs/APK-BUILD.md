# Building the Sigma AI APK

The `android-apk` workflow (Actions tab, "Run workflow") builds the app on GitHub's runners.

> **One manual step.** The upgraded workflow described below is in `docs/android.yml.proposed`. The integration that prepared this change cannot write to `.github/workflows/`, so copy that file over `.github/workflows/android.yml` yourself (GitHub web editor or a normal `git push`). Until then the repo keeps running the previous workflow, which builds a debug APK without the extra checks.

## What the upgraded workflow does
1. Installs dependencies, then runs `npm run typecheck` and `npm test`. A failure stops the run before any Gradle work.
2. Builds the web app and syncs it into `android/` (`npm run cap:sync`).
3. Runs Gradle with `-PappVersionCode=<run number>` and `-PappVersionName=<package version>.<run number>`, so every build installs over the previous one.
4. Reads the finished APK with `aapt2 dump badging` and fails if the application id is not `com.jpsigma.ai` or the version code was not applied.
5. Uploads the APK and `SHA256SUMS.txt` as an artifact (kept 30 days). Tick "Attach the APK to a GitHub Release" to also publish it as a release (`apk-<run number>`, marked pre-release for debug builds).

## Debug build (default)
No setup needed. The debug APK is signed with Android's debug key, which is fine for installing on your own devices.

## Signed release build
Add these repository secrets (Settings, Secrets and variables, Actions), then choose `release` in the workflow form:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Your keystore file, base64 encoded (`base64 -w0 release.keystore`) |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

If any is missing, the run stops with a message naming what to add. The release APK is verified with `apksigner verify`.

## Native hardening (already on this branch)
- HTTPS only: `usesCleartextTraffic="false"` plus `res/xml/network_security_config.xml`.
- `allowBackup="false"`, so sign-in state is not copied into device backups.
- Gradle heap raised to 2 GB with build caching on (`android/gradle.properties`).

## Lockfile note
Cloudflare Pages installs from `package-lock.json`. If you add or change an npm dependency, run `npm install` locally and commit the updated lockfile, or the deploy's clean install can fail.
