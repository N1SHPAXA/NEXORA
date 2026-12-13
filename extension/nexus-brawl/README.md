# NEXUS BRAWL — Global Floating Chess Assistant (Manifest V3)

Global floating NEXUS Brawl button, side-selection assistant, and transparent purple square highlighter across all websites and browser tabs (Facebook, YouTube, Google, Chess.com, Lichess, and NEXUS).

## Features

- **Global Cross-Tab Floating Button**: Appears across open browser tabs and websites when Brawl is activated in NEXUS or in the extension popup, and disappears everywhere when deactivated.
- **Draggable & Non-Blocking**: Fixed-position Shadow DOM overlay (`z-index: 2147483647`) that never blocks host webpage interactions, with persisted screen coordinates.
- **Side Selection & Turn Awareness**: Choose **White** (system plays Black), **Black** (system plays White), or **Both** (system controls both sides), with Pause/Resume/Stop controls synced directly with NEXUS.
- **Permission-First & Fair-Play Compliant**: Never automates or reveals best moves on live PvP boards; respects explicit permission and browser security boundaries (`chrome://` internal pages).
- **5-Second Continuous Long-Press Dismissal**: Holding the floating NEXUS button for 5 seconds cleanly deactivates Brawl everywhere.
