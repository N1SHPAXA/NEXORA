# NEXORA — Official Android Application & Automated APK Release

This directory contains the native Android project for **NEXORA** (`com.nexus.brawl`), combining:

- The full live **NEXORA** web platform inside a hardened, HTTPS-enforced Android WebView (`MainActivity.kt`) with persistent sessions, Android back navigation, display-cutout/status-bar inset support, offline detection, automatic reconnection on network restore, and crash recovery (`onRenderProcessGone`).
- The native **NEXORA BRAWL** floating draggable orb (`BrawlOverlayService.kt`), glassmorphism control panel, Fair-Play guard, all 25 official NEXORA bots, and offline **Stockfish 17.1 WASM** + pure Kotlin chess engine fallback.

## Requirements
- **Minimum Android**: Android 8.0 Oreo (API 26)
- **Target Android**: Android 14 (API 34)
- **Package ID**: `com.nexus.brawl`

## Automated Release Pipeline (GitHub Actions)
Releases are built, signed, verified, and published automatically by `.github/workflows/android-release.yml`.

### One-Time Setup
1. Create a permanent release keystore locally (never commit `.jks` files to Git):
   ```bash
   keytool -genkey -v -keystore nexus.jks -keyalg RSA -keysize 2048 -validity 10000 -alias nexus
   ```
2. Add these four secrets in **GitHub Repository → Settings → Secrets and variables → Actions**:
   - `NEXUS_KEYSTORE_BASE64` — Base64-encoded contents of `nexus.jks`
   - `NEXUS_KEYSTORE_PASSWORD` — Keystore password
   - `NEXUS_KEY_ALIAS` — Key alias (e.g. `nexus`)
   - `NEXUS_KEY_PASSWORD` — Key password
3. Open **Actions → Build & Publish NEXORA Android Release APK → Run workflow**.

The workflow:
- Reads `versionName` and `versionCode` dynamically from `app/build.gradle.kts`.
- Syncs offline Stockfish 17.1 WASM assets from `public/stockfish/`.
- Decodes the signing keystore into `$RUNNER_TEMP`, verifies it without printing secrets, and deletes it in an `if: always()` cleanup step.
- Builds the signed release APK (`assembleRelease` with `REQUIRE_RELEASE_SIGNING=true`).
- Verifies v1/v2/v3 signatures with `apksigner` and package metadata with `aapt2`.
- Generates a `.sha256` checksum and `release-metadata.json`.
- Uploads all files as a GitHub Actions artifact AND publishes them to **GitHub Releases**.
- The NEXORA website (`/download` and `/api/brawl/download/nexus-brawl.apk`) automatically serves the latest published signed APK.

## How to Publish Future APK Updates
1. Increment `versionCode` (integer) and update `versionName` (e.g. `"2.4.0"`) in `platforms/android/nexus-brawl/app/build.gradle.kts`.
2. Commit and push to `main` (changes under `platforms/android/nexus-brawl/**` trigger the workflow automatically), OR trigger it manually from **Actions → Build & Publish NEXORA Android Release APK → Run workflow**.
3. Keep using the **same** permanent signing keystore so Android allows users to install updates directly over their previous version without uninstalling.

## Known Platform Notes
- **Google Sign-In inside Android WebView**: Google OAuth blocks sign-in popups inside embedded WebViews on some devices (`disallowed_useragent`). Email/password sign-in works natively inside the app and sessions persist via cookies/localStorage.
- **No ZIP downloads**: Users always download the signed `.apk` directly from the `/download` page or `/api/brawl/download/nexus-brawl.apk`.
- **Network Security**: Production traffic enforces HTTPS via `res/xml/network_security_config.xml`. Cleartext HTTP is restricted strictly to `localhost`, `127.0.0.1`, and `10.0.2.2` for local development.
