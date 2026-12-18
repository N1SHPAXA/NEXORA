# NEXUS BRAWL — iPhone & iPad Integration

Apple-compliant iOS & iPadOS integration respecting iOS platform sandboxing rules.

## Honest iOS Capability Scope
Unlike Android (`SYSTEM_ALERT_WINDOW`), iOS does **not** permit third-party apps to draw floating interactive overlays directly on top of unrelated native apps (such as the standalone Chess.com iOS app). To deliver a real, compliant experience on iPhone and iPad, this bundle provides:

1. **Safari Web Extension (`SafariWebExtension/`)**:
   - Copies the shared `extension/nexus-brawl/` logic (`content.js`, `content.css`, `background.js`, `popup.html`, `popup.js`) into Safari on iOS/iPadOS.
   - Displays the draggable circular 3D BRAWL orb, 4-control compact panel, and board-locked purple move arrow directly over **Chess.com**, **Lichess**, and **NEXUS** inside Safari.
2. **Built-in BRAWL Chess Browser (`WKWebView` in `ContentView.swift`)**:
   - Lets you open Chess.com or Lichess directly inside the companion app with the floating circular BRAWL orb and 4-control panel active immediately.
3. **ReplayKit Broadcast + Picture-in-Picture Readout (`ReplayKitBroadcastHandler.swift`, `PiPMoveCoordinator.swift`)**:
   - When playing in another iOS app, ReplayKit analyzes screen frames and publishes move recommendations to a Picture-in-Picture readout window.

## Setup in Xcode
1. Create an iOS App target in Xcode (`com.nexus.brawl`), add these Swift sources, and add both a **Safari Web Extension** target and a **Broadcast Upload Extension** target with App Group `group.com.nexus.brawl`.
2. Copy the JS/CSS files from `extension/nexus-brawl/` into `SafariWebExtension/`.
3. Enable the extension on iPhone/iPad via **Settings -> Safari -> Extensions -> NEXUS BRAWL**.
