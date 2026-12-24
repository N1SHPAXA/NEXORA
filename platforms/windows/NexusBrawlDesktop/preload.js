'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const sharedCore = require('./core/sharedCore.cjs');

function subscribe(channel, cb) {
  if (typeof cb !== 'function') return () => {};
  const listener = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('nexusBrawlDesktop', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('brawl:set-ignore-mouse', Boolean(ignore)),
  showWindow: () => ipcRenderer.send('brawl:show-window'),
  deactivateWindow: () => ipcRenderer.send('brawl:deactivate-window'),
  quitApp: () => ipcRenderer.send('brawl:quit-app'),

  loadSettings: () => ipcRenderer.invoke('brawl:load-settings'),
  saveSettings: (patch) => ipcRenderer.invoke('brawl:save-settings', patch || {}),
  updateGlobalShortcut: (shortcut) => ipcRenderer.invoke('brawl:update-shortcut', shortcut),

  getBots: () => ipcRenderer.invoke('brawl:get-bots'),
  getEngineStatus: () => ipcRenderer.invoke('brawl:get-engine-status'),
  validateFen: (fen) => ipcRenderer.invoke('brawl:validate-fen', fen),
  analyzeFen: (params) => ipcRenderer.invoke('brawl:analyze-fen', params),
  stopAnalysis: () => ipcRenderer.invoke('brawl:stop-analysis'),
  suspendEngine: () => ipcRenderer.invoke('brawl:suspend-engine'),

  captureScreen: () => ipcRenderer.invoke('brawl:capture-screen'),
  getBridgeState: () => ipcRenderer.invoke('brawl:get-bridge-state'),

  // Synchronous chess validator & grid-to-FEN converter from bundled NEXORA shared core
  validateFenSync: (fen) => {
    const res = sharedCore.validateChessPosition(typeof fen === 'string' ? fen : '');
    return {
      valid: Boolean(res.valid),
      fen: res.fen || null,
      reason: res.reason || null,
      legalMovesCount: res.legalMovesCount || 0,
      turn: res.state ? res.state.turn : 'w',
    };
  },
  visualGridToFen: (grid, orientation, turn) =>
    sharedCore.visualGridToFen(grid, orientation, turn),

  onDeactivate: (cb) => subscribe('brawl:deactivate', cb),
  onRestore: (cb) => subscribe('brawl:restore', cb),
  onOpenPanel: (cb) => subscribe('brawl:open-panel', cb),
  onToggleScan: (cb) => subscribe('brawl:toggle-scan', cb),
  onShortcutToggleActive: (cb) => subscribe('brawl:shortcut-toggle-active', cb),
  onBridgeUpdate: (cb) => subscribe('brawl:bridge-update', cb),
  onDisplayChanged: (cb) => subscribe('brawl:display-changed', cb),
});
