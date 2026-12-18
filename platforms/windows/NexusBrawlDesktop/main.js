const { app, BrowserWindow, Tray, Menu, ipcMain, desktopCapturer, screen, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const SETTINGS_FILE = path.join(app.getPath('userData'), 'nexus-brawl-settings.json');

let overlayWindow = null;
let tray = null;

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    }
  } catch {
    // fallback defaults
  }
  return {
    serverUrl: process.env.NEXUS_SERVER_URL || 'http://localhost:3000',
    whichPlay: 'auto',
    botId: 'nexus-balanced',
    timeLoopMs: 1000,
    scanning: false,
    orbPos: null
  };
}

function saveSettings(next) {
  try {
    const merged = { ...loadSettings(), ...next };
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8');
    return merged;
  } catch {
    return next;
  }
}

function createOverlayWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { x, y, width, height } = primaryDisplay.workArea;

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Start click-through so underlying desktop windows stay interactive; renderer enables mouse when hovering orb/panel
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });

  overlayWindow.loadFile(path.join(__dirname, 'overlay.html'));
  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });
}

function createTray() {
  const iconSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
    '<circle cx="16" cy="16" r="14" fill="#12091f" stroke="#a855f7" stroke-width="2.5"/>' +
    '<path d="M9 23V9L23 23V9" fill="none" stroke="#f5f3ff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';
  const trayIcon = nativeImage.createFromDataURL(
    'data:image/svg+xml;base64,' + Buffer.from(iconSvg).toString('base64')
  );

  tray = new Tray(trayIcon);
  tray.setToolTip('NEXUS BRAWL Floating Assistant');
  const menu = Menu.buildFromTemplate([
    {
      label: 'Show / Restore BRAWL Orb',
      click: () => {
        if (!overlayWindow) createOverlayWindow();
        else {
          overlayWindow.show();
          overlayWindow.webContents.send('brawl:restore');
        }
      }
    },
    {
      label: 'Stop Scanning & Hide BRAWL',
      click: () => {
        if (overlayWindow) {
          overlayWindow.webContents.send('brawl:deactivate');
          overlayWindow.hide();
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Quit NEXUS BRAWL',
      click: () => app.quit()
    }
  ]);
  tray.setContextMenu(menu);
}

ipcMain.on('brawl:set-ignore-mouse', (_event, ignore) => {
  if (!overlayWindow) return;
  overlayWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
});

ipcMain.on('brawl:deactivate-window', () => {
  if (overlayWindow) {
    overlayWindow.hide();
  }
});

ipcMain.handle('brawl:load-settings', () => loadSettings());
ipcMain.handle('brawl:save-settings', (_event, patch) => saveSettings(patch));

ipcMain.handle('brawl:capture-screen', async () => {
  const primary = screen.getPrimaryDisplay();
  const scale = primary.scaleFactor || 1;
  const thumbWidth = Math.max(640, Math.round(primary.workAreaSize.width * 0.5));
  const thumbHeight = Math.max(360, Math.round(primary.workAreaSize.height * 0.5));

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: thumbWidth, height: thumbHeight }
  });
  const first = sources[0];
  if (!first) return null;
  return {
    dataUrl: first.thumbnail.toDataURL(),
    workArea: primary.workArea,
    scale
  };
});

app.whenReady().then(() => {
  createOverlayWindow();
  createTray();
});

app.on('window-all-closed', (e) => {
  e.preventDefault();
});
