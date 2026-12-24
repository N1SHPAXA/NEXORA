# NEXORA BRAWL — iPhone & iPad Integration

Apple-compliant iOS & iPadOS chess assistant combining three native integration paths while strictly respecting Apple platform sandboxing.

## Honest iOS Capability Scope
Unlike Android (`SYSTEM_ALERT_WINDOW`), iOS & iPadOS **do not permit** third-party applications to draw interactive floating windows on top of unrelated third-party native apps (such as the native Chess.com App Store app). To deliver a real, App Store–compliant experience on iPhone and iPad, this project provides:

1. **Safari Web Extension (`SafariWebExtension/`)**:
   - Includes the synchronized `sharedCore.js` (FEN rules/legality validator), `fairPlayGuard.js`, `bots.json` (all 25 NEXORA bot specs), `content.js`, `content.css`, `background.js`, `popup.html`, and `popup.js`.
   - Displays the draggable circular 3D BRAWL orb, 4-control compact panel, and board-locked purple move arrow directly over **Chess.com**, **Lichess**, and **NEXORA** inside Safari.
2. **Built-in BRAWL Chess Browser (`WKWebView` + `BrawlChessCore.swift`)**:
   - Open Chess.com, Lichess, or any analysis board directly inside NEXORA BRAWL with offline Swift alpha-beta chess evaluation (`WKScriptMessageHandler`), `sharedCore.js` FEN verification, Fair-Play PvP lock, and all 25 NEXORA bot profiles.
3. **ReplayKit Broadcast + Live Picture-in-Picture Readout (`ReplayKitBroadcastHandler.swift`, `BrawlBoardVisionIOS.swift`, `PiPMoveCoordinator.swift`)**:
   - Uses `CVPixelBuffer` downscaling (safe within Apple's 50 MB ReplayKit extension memory limit) and checkerboard vision to detect boards outside Safari, validates FENs via `BrawlChessCore`, respects Fair-Play consent & `pvp_live` locks, and renders real-time Best Move cards in a native `AVPictureInPictureController` floating window.

---

## Build & Install Guide (macOS + Xcode 15+)

> **Note:** Native iOS IPA compilation requires a Mac with Xcode installed.

### Option A — Generate Xcode Project Automatically (Recommended)
1. Download the **iOS Companion Bundle** (`nexus-brawl-ios.zip`) from NEXORA and unzip it.
2. Install XcodeGen (if not already installed):
   ```bash
   brew install xcodegen
   ```
3. Inside the unzipped `NEXORA BRAWL-iOS/` folder, generate the Xcode workspace:
   ```bash
   xcodegen generate
   open NEXORA BRAWL.xcodeproj
   ```
4. In Xcode:
   - Select your Apple Developer **Team** in **Signing & Capabilities** for all 3 targets: `NEXORA BRAWL`, `NEXORA BRAWLSafariExtension`, and `NEXORA BRAWLBroadcastUpload`.
   - Confirm App Group **`group.com.nexus.brawl`** is checked on all 3 targets.
5. Connect your iPhone/iPad (note: hardware **Picture-in-Picture** and **ReplayKit Broadcast** require a physical iOS device or PiP-capable iPad simulator). Press **Run (`Cmd+R`)**.

### Option B — Manual Xcode Setup (Without XcodeGen)
1. In Xcode, create **File -> New -> Project -> iOS App** named `NEXORA BRAWL` (`com.nexus.brawl`).
2. Add `NEXORA BRAWLApp.swift`, `ContentView.swift`, `PiPMoveCoordinator.swift`, `BrawlChessCore.swift`, and `Info.plist`.
3. Add a **Safari Extension** target (`com.nexus.brawl.SafariExtension`) with `SafariWebExtensionHandler.swift` and the `SafariWebExtension/` folder.
4. Add a **Broadcast Upload Extension** target (`com.nexus.brawl.BroadcastUpload`) with `ReplayKitBroadcastHandler.swift`, `BrawlBoardVisionIOS.swift`, `BrawlChessCore.swift`, and `SafariWebExtension/bots.json`.
5. Add the **App Groups** capability (`group.com.nexus.brawl`) to all 3 targets and **Background Modes -> Audio, AirPlay, and Picture in Picture** to `NEXORA BRAWL`.

## Activating on iPhone / iPad
1. Open **Settings -> Safari -> Extensions -> NEXORA BRAWL** and switch it **ON** (grant access to `chess.com` and `lichess.org`).
2. Open the **NEXORA BRAWL** app -> **iOS Integration** tab:
   - Toggle **Authorize ReplayKit screen capture** (Fair-Play consent).
   - Choose your NEXORA bot profile and **Start PiP Window**.
   - Tap the **Broadcast** button (`RPSystemBroadcastPickerView`) -> select **NEXORA BRAWL** -> switch to any app to see live best-move cards in the Picture-in-Picture window.
