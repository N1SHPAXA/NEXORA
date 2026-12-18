# NEXUS BRAWL — Windows Desktop Floating Overlay

Standalone Windows transparent, always-on-top, click-through overlay application using Electron `desktopCapturer` so **BRAWL** floats over desktop browsers (Chrome, Edge, Firefox), Chess.com, Lichess, and desktop chess clients.

## Features
- **Click-Through Transparent Window**: Desktop clicks pass right through to your active window while the 56×56 circular 3D orb and compact 4-control panel remain interactive on hover.
- **Screen-Wide Chess Vision**: Scans the active desktop display at your selected `TIME LOOP` interval and locks the 3-layer purple move arrow onto the detected board.
- **System Tray & Hold-5s Exit**: Press and hold the orb for 5 seconds—or right-click the system tray icon—to stop scanning and hide/quit BRAWL cleanly.

## Run on Windows
1. Extract this folder and ensure Node.js 18+ is installed.
2. Run `npm install` inside `NexusBrawlDesktop`.
3. Optionally set `NEXUS_SERVER_URL=https://your-nexus-host` (defaults to `http://localhost:3000`).
4. Run `npm start`.
