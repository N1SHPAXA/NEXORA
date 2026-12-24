'use strict';

const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  desktopCapturer,
  screen,
  nativeImage,
  globalShortcut,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const sharedCore = require('./core/sharedCore.cjs');
const { LocalStockfishEngine } = require('./engine/localStockfishEngine');
const { LocalExtensionBridge } = require('./engine/localExtensionBridge');

const SETTINGS_FILE = path.join(app.getPath('userData'), 'nexus-brawl-settings.json');

const DEFAULT_SETTINGS = {
  active: true,
  panelOpen: false,
  scanning: false,
  whichPlay: 'auto',
  botId: 'bot_strategist_1800',
  personality: 'balanced',
  timeLoopMs: 1000,
  multiPv: 3,
  overlayEnabled: true,
  overlayOpacity: 0.92,
  showMiniToast: true,
  strictFairPlay: false,
  globalShortcut: 'CommandOrControl+Shift+B',
  orbPos: null,
  panelPos: null,
  panelSize: { width: 356, height: 500 },
  permissions: {
    screenVisionGranted: false,
    fairPlayAccepted: false,
    grantedAt: null,
  },
  serverSyncEnabled: false,
  serverUrl: process.env.NEXUS_SERVER_URL || 'http://localhost:3000',
};

let overlayWindow = null;
let tray = null;
let stockfishEngine = null;
let extensionBridge = null;
let registeredPrimaryShortcut = null;
let isQuitting = false;

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

function sanitizeSettings(raw) {
  const merged = {
    ...DEFAULT_SETTINGS,
    ...(raw || {}),
    permissions: {
      ...DEFAULT_SETTINGS.permissions,
      ...((raw && raw.permissions) || {}),
    },
    panelSize: {
      ...DEFAULT_SETTINGS.panelSize,
      ...((raw && raw.panelSize) || {}),
    },
  };
  merged.whichPlay = merged.whichPlay === 'w' || merged.whichPlay === 'b' ? merged.whichPlay : 'auto';
  merged.timeLoopMs = Math.max(250, Math.min(5000, Math.round(Number(merged.timeLoopMs) || 1000)));
  merged.multiPv = Math.max(1, Math.min(3, Math.round(Number(merged.multiPv) || 3)));
  merged.overlayOpacity = Math.max(0.25, Math.min(1, Number(merged.overlayOpacity) || 0.92));
  merged.panelSize = {
    width: Math.max(320, Math.min(560, Math.round(Number(merged.panelSize.width) || 356))),
    height: Math.max(380, Math.min(780, Math.round(Number(merged.panelSize.height) || 500))),
  };
  return merged;
}

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      return sanitizeSettings(JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')));
    }
  } catch {
    // fallback to defaults
  }
  return sanitizeSettings({});
}

function saveSettings(patch) {
  const next = sanitizeSettings({ ...loadSettings(), ...(patch || {}) });
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // non-fatal disk error
  }
  return next;
}

function getTargetDisplay() {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    const b = overlayWindow.getBounds();
    return screen.getDisplayMatching(b);
  }
  const settings = loadSettings();
  if (settings.orbPos && typeof settings.orbPos.x === 'number' && typeof settings.orbPos.y === 'number') {
    return screen.getDisplayNearestPoint({ x: Math.round(settings.orbPos.x), y: Math.round(settings.orbPos.y) });
  }
  return screen.getPrimaryDisplay();
}

function syncWindowToDisplay() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const display = getTargetDisplay();
  const { x, y, width, height } = display.workArea;
  overlayWindow.setBounds({ x, y, width, height });
  overlayWindow.webContents.send('brawl:display-changed', {
    workArea: display.workArea,
    scaleFactor: display.scaleFactor || 1,
    displayId: String(display.id),
  });
}

function safeSend(channel, payload) {
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.webContents) {
    overlayWindow.webContents.send(channel, payload);
  }
}

function restoreOverlayWindow(openPanel = false) {
  saveSettings({ active: true });
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    createOverlayWindow();
    overlayWindow.webContents.once('did-finish-load', () => {
      safeSend('brawl:restore', { openPanel });
    });
    return;
  }
  overlayWindow.showInactive();
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  safeSend('brawl:restore', { openPanel });
}

function deactivateOverlayWindow() {
  saveSettings({ active: false, scanning: false, panelOpen: false });
  if (stockfishEngine) stockfishEngine.suspend();
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    safeSend('brawl:deactivate', {});
    overlayWindow.setIgnoreMouseEvents(true, { forward: true });
    overlayWindow.hide();
  }
}

function registerShortcuts(primaryAccel) {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // ignore
  }

  const target =
    typeof primaryAccel === 'string' && primaryAccel.trim()
      ? primaryAccel.trim()
      : loadSettings().globalShortcut || 'CommandOrControl+Shift+B';

  let primaryOk = false;
  try {
    primaryOk = globalShortcut.register(target, () => {
      const settings = loadSettings();
      if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible() || !settings.active) {
        restoreOverlayWindow(false);
      } else {
        safeSend('brawl:shortcut-toggle-active', {});
      }
    });
    if (primaryOk) {
      registeredPrimaryShortcut = target;
    }
  } catch {
    primaryOk = false;
  }

  try {
    globalShortcut.register('CommandOrControl+Shift+S', () => {
      if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) {
        restoreOverlayWindow(false);
      }
      safeSend('brawl:toggle-scan', {});
    });
    globalShortcut.register('CommandOrControl+Shift+O', () => {
      if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) {
        restoreOverlayWindow(true);
        return;
      }
      safeSend('brawl:open-panel', {});
    });
  } catch {
    // secondary shortcuts optional
  }

  return {
    ok: primaryOk,
    accelerator: registeredPrimaryShortcut || target,
    error: primaryOk ? null : `Unable to bind "${target}". Another app may already use this shortcut.`,
  };
}

function createOverlayWindow() {
  const display = getTargetDisplay();
  const { x, y, width, height } = display.workArea;

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Click-through everywhere outside interactive orb / panel / modal
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });

  overlayWindow.loadFile(path.join(__dirname, 'overlay.html'));

  overlayWindow.once('ready-to-show', () => {
    const settings = loadSettings();
    if (settings.active !== false && overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.showInactive();
      overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    }
  });

  overlayWindow.webContents.on('render-process-gone', () => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setIgnoreMouseEvents(true, { forward: true });
      overlayWindow.reload();
    }
  });

  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });
}

function createTray() {
  const packagedIconPath = path.join(__dirname, 'build', 'icon.png');
  let trayIcon = fs.existsSync(packagedIconPath)
    ? nativeImage.createFromPath(packagedIconPath)
    : nativeImage.createEmpty();

  if (trayIcon.isEmpty()) {
    const iconSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#a855f7"/>' +
      '</linearGradient></defs>' +
      '<circle cx="16" cy="16" r="14" fill="#070812" stroke="url(#g)" stroke-width="2.5"/>' +
      '<path d="M9.5 23V9L16 16.5L22.5 9V23" fill="none" stroke="#f8fafc" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>';

    trayIcon = nativeImage.createFromDataURL(
      'data:image/svg+xml;base64,' + Buffer.from(iconSvg).toString('base64')
    );
  } else {
    trayIcon = trayIcon.resize({ width: 32, height: 32 });
  }

  tray = new Tray(trayIcon);
  tray.setToolTip('NEXORA BRAWL — Independent Chess Assistant');

  const menu = Menu.buildFromTemplate([
    {
      label: 'Show / Restore Floating Logo',
      click: () => restoreOverlayWindow(false),
    },
    {
      label: 'Open BRAWL Control Panel',
      click: () => restoreOverlayWindow(true),
    },
    {
      label: 'Toggle Board Scan (Ctrl+Shift+S)',
      click: () => {
        restoreOverlayWindow(false);
        safeSend('brawl:toggle-scan', {});
      },
    },
    { type: 'separator' },
    {
      label: 'Disable & Hide BRAWL',
      click: () => deactivateOverlayWindow(),
    },
    {
      label: 'Quit NEXORA BRAWL',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('click', () => restoreOverlayWindow(false));
}

function registerIpcHandlers() {
  ipcMain.on('brawl:set-ignore-mouse', (_event, ignore) => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    overlayWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
  });

  ipcMain.on('brawl:show-window', () => {
    restoreOverlayWindow(false);
  });

  ipcMain.on('brawl:deactivate-window', () => {
    deactivateOverlayWindow();
  });

  ipcMain.on('brawl:quit-app', () => {
    isQuitting = true;
    app.quit();
  });

  ipcMain.handle('brawl:load-settings', () => loadSettings());

  ipcMain.handle('brawl:save-settings', (_event, patch) => {
    const saved = saveSettings(patch);
    if (patch && typeof patch.globalShortcut === 'string') {
      registerShortcuts(saved.globalShortcut);
    }
    return saved;
  });

  ipcMain.handle('brawl:update-shortcut', (_event, shortcut) => {
    const res = registerShortcuts(shortcut);
    if (res.ok) {
      saveSettings({ globalShortcut: res.accelerator });
    }
    return res;
  });

  ipcMain.handle('brawl:get-bots', () => ({
    bots: stockfishEngine ? stockfishEngine.getBots() : [],
    engine: stockfishEngine ? stockfishEngine.getStatus() : { available: false, running: false },
  }));

  ipcMain.handle('brawl:get-engine-status', () =>
    stockfishEngine ? stockfishEngine.getStatus() : { available: false, running: false }
  );

  ipcMain.handle('brawl:validate-fen', (_event, fen) => {
    const res = sharedCore.validateChessPosition(typeof fen === 'string' ? fen : '');
    return {
      valid: Boolean(res.valid),
      fen: res.fen || null,
      reason: res.reason || null,
      legalMovesCount: res.legalMovesCount || 0,
      turn: res.state ? res.state.turn : 'w',
    };
  });

  ipcMain.handle('brawl:analyze-fen', async (_event, params) => {
    if (!stockfishEngine) {
      return { valid: false, error: 'Local engine is not initialized.' };
    }
    return stockfishEngine.analyzePosition(params || {});
  });

  ipcMain.handle('brawl:stop-analysis', () => {
    if (stockfishEngine) stockfishEngine.stopSearch();
    return { ok: true };
  });

  ipcMain.handle('brawl:suspend-engine', () => {
    if (stockfishEngine) stockfishEngine.suspend();
    return { ok: true };
  });

  ipcMain.handle('brawl:get-bridge-state', () => ({
    status: extensionBridge ? extensionBridge.getStatus() : null,
    board: extensionBridge ? extensionBridge.getActiveBoard() : null,
  }));

  ipcMain.handle('brawl:capture-screen', async () => {
    const display = getTargetDisplay();
    const scale = display.scaleFactor || 1;
    const maxCapW = 1440;
    const ratio = display.workAreaSize.width > 0 ? Math.min(1, maxCapW / display.workAreaSize.width) : 1;
    const thumbWidth = Math.max(640, Math.round(display.workAreaSize.width * ratio));
    const thumbHeight = Math.max(360, Math.round(display.workAreaSize.height * ratio));

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: thumbWidth, height: thumbHeight },
    });

    if (!sources || sources.length === 0) return null;
    const targetId = String(display.id);
    const matched = sources.find((s) => String(s.display_id) === targetId) || sources[0];
    return {
      dataUrl: matched.thumbnail.toDataURL('image/png'),
      workArea: display.workArea,
      scale,
      captureWidth: thumbWidth,
      captureHeight: thumbHeight,
    };
  });
}

if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    restoreOverlayWindow(true);
  });

  app.whenReady().then(() => {
    stockfishEngine = new LocalStockfishEngine();
    extensionBridge = new LocalExtensionBridge();
    extensionBridge.on('board', (board) => {
      safeSend('brawl:bridge-update', {
        board,
        status: extensionBridge.getStatus(),
      });
    });
    extensionBridge.on('status', (status) => {
      safeSend('brawl:bridge-update', {
        board: extensionBridge.getActiveBoard(),
        status,
      });
    });
    extensionBridge.start();

    registerIpcHandlers();
    createOverlayWindow();
    createTray();
    registerShortcuts(loadSettings().globalShortcut);

    screen.on('display-metrics-changed', syncWindowToDisplay);
    screen.on('display-added', syncWindowToDisplay);
    screen.on('display-removed', syncWindowToDisplay);
  });

  app.on('window-all-closed', (e) => {
    if (!isQuitting) e.preventDefault();
  });

  app.on('will-quit', () => {
    try {
      globalShortcut.unregisterAll();
    } catch {
      // ignore
    }
    if (stockfishEngine) {
      stockfishEngine.shutdown();
      stockfishEngine = null;
    }
    if (extensionBridge) {
      extensionBridge.stop();
      extensionBridge = null;
    }
  });
}
