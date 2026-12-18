'use strict';

const toggleActiveEl = document.getElementById('toggleActive');
const botSelectEl = document.getElementById('botSelect');
const timeLoopEl = document.getElementById('timeLoopSelect');
const scanStopBtnEl = document.getElementById('scanStopBtn');
const serverOriginEl = document.getElementById('serverOrigin');
const restrictedNoticeEl = document.getElementById('restrictedNotice');
const whichButtons = Array.from(document.querySelectorAll('[data-wp]'));

let state = {};
let officialBots = [];

function formatBotLabel(bot) {
  const elo = bot.isInfinit || bot.isUnrated ? 'UNRATED · ∞' : `${bot.rating} ELO`;
  return `${bot.name} (${elo})`;
}

function renderBotOptions() {
  if (!officialBots.length) return;
  botSelectEl.innerHTML = officialBots
    .map((b) => `<option value="${b.id}">${formatBotLabel(b)}</option>`)
    .join('');
  if (state.botId) botSelectEl.value = state.botId;
}

function renderPopup() {
  const active = Boolean(state.active);
  toggleActiveEl.textContent = active ? 'ACTIVE' : 'OFF';
  toggleActiveEl.className = `toggle-btn ${active ? 'toggle-active' : 'toggle-inactive'}`;

  const wp = state.whichPlay === 'b' ? 'b' : 'w';
  whichButtons.forEach((btn) => {
    btn.className = `choice-btn${btn.getAttribute('data-wp') === wp ? ' active' : ''}`;
  });

  if (state.botId && officialBots.length) {
    botSelectEl.value = state.botId;
  }
  timeLoopEl.value = String(state.timeLoopMs || 1000);
  serverOriginEl.value = state.serverOrigin || 'http://localhost:3000';

  const scanning = Boolean(active && state.scanningEnabled);
  scanStopBtnEl.textContent = scanning ? 'STOP' : 'SCAN';
  scanStopBtnEl.className = scanning ? 'scan-btn stop' : 'scan-btn';
}

function updatePatch(patch) {
  chrome.runtime.sendMessage({ type: 'BRAWL_SET_SETTINGS', patch }, (res) => {
    if (chrome.runtime.lastError) return;
    if (res && res.settings) {
      state = res.settings;
      renderPopup();
    }
  });
}

if (chrome.tabs && chrome.tabs.query) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (chrome.runtime.lastError) return;
    const url = tabs && tabs[0] && tabs[0].url ? tabs[0].url : '';
    const isRestricted =
      url.startsWith('chrome://') ||
      url.startsWith('edge://') ||
      url.startsWith('about:') ||
      url.startsWith('https://chrome.google.com/webstore') ||
      url.startsWith('https://chromewebstore.google.com');
    if (isRestricted) {
      restrictedNoticeEl.style.display = 'block';
      restrictedNoticeEl.textContent =
        'Browser security restricts overlays on internal browser pages. Switch to any website tab to use BRAWL.';
    }
  });
}

chrome.runtime.sendMessage({ type: 'BRAWL_GET_BOTS' }, (res) => {
  if (chrome.runtime.lastError) return;
  if (res && Array.isArray(res.bots)) {
    officialBots = res.bots;
    renderBotOptions();
  }
});

chrome.runtime.sendMessage({ type: 'BRAWL_GET_SETTINGS' }, (res) => {
  if (chrome.runtime.lastError) return;
  state = (res && res.settings) || {};
  renderPopup();
});

toggleActiveEl.addEventListener('click', () => {
  const nextActive = !state.active;
  updatePatch({
    active: nextActive,
    panelOpen: nextActive,
    scanningEnabled: nextActive,
  });
});

whichButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    updatePatch({
      active: true,
      whichPlay: btn.getAttribute('data-wp') === 'b' ? 'b' : 'w',
    });
  });
});

botSelectEl.addEventListener('change', () => {
  updatePatch({ botId: botSelectEl.value });
});

timeLoopEl.addEventListener('change', () => {
  updatePatch({ timeLoopMs: Number(timeLoopEl.value) });
});

scanStopBtnEl.addEventListener('click', () => {
  const scanning = Boolean(state.active && state.scanningEnabled);
  if (scanning) {
    updatePatch({ scanningEnabled: false });
  } else {
    updatePatch({ active: true, panelOpen: true, scanningEnabled: true });
  }
});

serverOriginEl.addEventListener('change', () => {
  updatePatch({ serverOrigin: serverOriginEl.value.trim() || 'http://localhost:3000' });
});
