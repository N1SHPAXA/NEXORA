# NEXORA BRAWL — Independent Windows Desktop Chess Assistant

**NEXORA BRAWL Desktop** is a standalone, transparent always-on-top Windows assistant (`Electron` + local `Stockfish 17.1 WASM` + modular Screen Vision + optional Browser Extension bridge). It runs completely independently of the NEXORA website—remaining visible over Chrome, Edge, File Explorer, Chess.com, Lichess, or other desktop apps even when NEXORA is closed or minimized.

---

## Core Capabilities

- **System-Wide Transparent Floating Logo**: Compact `56×56` always-on-top orb with zero window frame, zero background box, and click-through everywhere outside the orb, panel, and dialogs. Smooth drag positioning saved persistently across sessions.
- **Resizable Glassmorphism Control Panel**: Deep black translucent glass with electric blue and violet accents, draggable header, corner resize handle (`320×380` to `560×780`), **Minimize (`—`)** back to the orb, and **Close/Disable (`×`)**.
- **100% Local Stockfish 17.1 WASM Engine**: Evaluates positions locally without requiring the NEXORA web server to be open. Includes all **25 NEXORA bot profiles**, personality tuning (`Balanced`, `Aggressive`, `Tactical`, `Positional`, `Defensive`, `Endgame`), WDL bars, top-3 candidate moves, principal variation (`PV`), and move explanations.
- **Modular Chessboard Recognition**:
  - **Screen Vision (`recognition/screenBoardVision.js`)**: Multi-scale RGB 8×8 checkerboard and piece detector validating legal FEN strings against the shared NEXORA chess rules core (`core/sharedCore.cjs`).
  - **Manual FEN Input**: Paste and evaluate any valid FEN immediately.
  - **Optional Browser Extension Bridge (`127.0.0.1:38425`)**: Automatically receives exact DOM FEN and Fair-Play match state from the `extension/nexus-brawl` Chrome/Edge extension when open.
- **Explicit Permissions & Fair-Play Policy**: Prompts for Screen Vision consent before capturing frames and enforces automatic Fair-Play locks on live competitive PvP games detected by the extension. Intended only for personal analysis boards, puzzles, studies, and bot/practice games.

---

## Global Keyboard Shortcuts & Controls

| Shortcut / Gesture | Action |
|---|---|
| `Ctrl+Shift+B` (customizable in Settings) | Activate / Toggle BRAWL Desktop Panel or Disable |
| `Ctrl+Shift+S` | Start / Stop continuous Screen Vision scan |
| `Ctrl+Shift+O` | Open / Minimize Control Panel |
| **Click Floating Orb** | Open / Collapse Control Panel |
| **Drag Floating Orb** | Reposition anywhere on screen (persisted) |
| **Hold Orb for 5 Seconds** | Stop scanning & hide to System Tray |
| **Tray Icon Menu** | Restore Logo, Open Panel, Toggle Scan, Disable, Quit |

---

## Standalone Installation & Launch (Windows)

```bash
cd platforms/windows/NEXORA BRAWLDesktop
npm install
npm start
```

> If developing inside the full NEXORA monorepo and modifying `shared/chessRules.ts`, `shared/chessBotCatalog.ts`, or `src/engine/fenValidator.ts`, rebuild the shared CJS bundle from the repository root with:
> ```bash
> npm run build:brawl-core
> ```
