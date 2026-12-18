# NEXUS BRAWL — Standalone Android Floating Assistant

Complete Android Kotlin project providing the floating circular 3D **BRAWL** orb, responsive glassmorphism control panel, on-device Stockfish 17.1 WASM + pure Kotlin chess engine, 25 official NEXUS bots, and Fair-Play enforcement across Android phones and tablets.

## Implemented Capabilities
- **System-Wide Floating Orb (`SYSTEM_ALERT_WINDOW`)**: Draggable 56dp orb saved with percentage coordinates so portrait ↔ landscape rotation and tablet split-screen preserve placement. Hold for 5 seconds to disable.
- **Responsive Glassmorphism Control Panel**: Deep black translucent panel with electric blue & violet accents, draggable header, corner resize grip, Minimize (`—`), Close/Disable (`×`), Analysis tab (best move, WDL bar, top-3 moves, explanation, manual FEN entry with soft-keyboard focus management), and Settings tab (all 25 NEXUS bots, personality, time loop, overlay opacity, Strict Fair-Play toggle).
- **On-Device Chess Recognition & Legality Validation**: `BrawlBoardVision.kt` detects 8×8 boards across themes using RGB color distance + adaptive piece separation, verified by `BrawlChessCore.validateFen(...)` before engine evaluation.
- **Offline Stockfish 17.1 WASM + Native Kotlin Engine**: Uses `BrawlStockfishBridge.kt` (`WebViewAssetLoader` + `assets/brawl/engine.html` + `sharedCore.js` + `stockfish-17.1-lite-single-03e3232.{js,wasm}`) with pure Kotlin alpha-beta fallback (`BrawlChessCore.evaluateLocally`) and optional NEXUS server fallback.
- **Battery & Privacy Hygiene**: Scales capture buffers to <=960px, suspends WebView Stockfish automatically on `ACTION_SCREEN_OFF`, `onTrimMemory`, or when scanning stops, and requires explicit Fair-Play consent before `MediaProjection`.

## Build & Install (Android Studio)
1. Download `/api/brawl/android-bundle.zip` from NEXUS (contains this Kotlin project plus `sharedCore.js`, `bots.json`, and Stockfish 17.1 WASM assets in `app/src/main/assets/brawl/`).
2. Extract `nexus-brawl-android.zip` and open the folder in **Android Studio (Ladybug / Jellyfish or newer)**.
3. Allow Gradle sync to download `androidx.webkit:webkit:1.11.0`, `appcompat`, and Material dependencies.
4. Connect an Android 8.0+ (API 26+) phone/tablet (or start an Emulator) and click **Run (`▶`)**, or build an APK via **Build -> Build Bundle(s) / APK(s) -> Build APK(s)**.
5. Inside the app:
   - Accept the **Screen Vision & Fair-Play** consent checkbox.
   - Tap **1. Allow Display Over Other Apps** and enable BRAWL.
   - Tap **2. Activate BRAWL + Screen Vision** (or **Launch Floating Orb (Manual FEN Only)**).
