'use strict';

const DEFAULT_EXT_SETTINGS = {
  active: false,
  panelOpen: false,
  buttonPos: null,
  panelPos: null,
  botId: 'bot_strategist_1800',
  personality: 'balanced',
  timeControlClass: 'blitz',
  responseBudgetMs: 500,
  highlightMode: 'none',
  sideSelection: null,
  autoPlayStatus: 'idle',
  screenReadingGranted: false,
  overlayDisplayGranted: false,
  overlayEnabled: true,
  overlayOpacity: 0.9,
  overlayArrow: true,
  serverOrigin: 'http://localhost:3000',
};

function sanitizeSettings(raw) {
  const merged = { ...DEFAULT_EXT_SETTINGS, ...(raw || {}) };
  merged.active = Boolean(merged.active);
  if (!merged.active) {
    merged.panelOpen = false;
    merged.sideSelection = null;
    merged.autoPlayStatus = 'idle';
  }
  if (
    merged.sideSelection !== 'white' &&
    merged.sideSelection !== 'black' &&
    merged.sideSelection !== 'both'
  ) {
    merged.sideSelection = null;
    merged.autoPlayStatus = 'idle';
  }
  return merged;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['brawlSettings'], (res) => {
    if (!res.brawlSettings) {
      chrome.storage.local.set({ brawlSettings: DEFAULT_EXT_SETTINGS });
    }
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'BRAWL_GET_SETTINGS') {
    chrome.storage.local.get(['brawlSettings'], (res) => {
      sendResponse({ settings: sanitizeSettings(res.brawlSettings) });
    });
    return true;
  }

  if (msg.type === 'BRAWL_SET_SETTINGS') {
    chrome.storage.local.get(['brawlSettings'], (res) => {
      const next = sanitizeSettings({ ...(res.brawlSettings || {}), ...(msg.patch || {}) });
      chrome.storage.local.set({ brawlSettings: next }, () => {
        sendResponse({ settings: next });
      });
    });
    return true;
  }

  if (msg.type === 'BRAWL_OPEN_NEXUS') {
    chrome.storage.local.get(['brawlSettings'], (res) => {
      const cfg = sanitizeSettings(res.brawlSettings);
      const origin = String(cfg.serverOrigin || 'http://localhost:3000').replace(/\/+$/, '');
      const targetUrl = `${origin}/chess-void`;
      chrome.tabs.create({ url: targetUrl }, () => {
        sendResponse({ ok: true, url: targetUrl });
      });
    });
    return true;
  }

  if (msg.type === 'BRAWL_SUGGEST') {
    chrome.storage.local.get(['brawlSettings'], async (res) => {
      const cfg = sanitizeSettings(res.brawlSettings);
      const origin = String(cfg.serverOrigin || 'http://localhost:3000').replace(/\/+$/, '');
      const budgetMs = Math.max(250, Math.min(4000, Number(msg.movetimeMs || cfg.responseBudgetMs || 500)));
      const ctrl = new AbortController();
      const timeoutId = setTimeout(() => ctrl.abort(), budgetMs + 450);

      try {
        const resp = await fetch(`${origin}/api/chess/brawl/suggest`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            fen: msg.fen,
            botId: msg.botId || cfg.botId,
            personality: msg.personality || cfg.personality,
            movetimeMs: budgetMs,
            speed: budgetMs >= 900 ? 'deep' : 'fast',
          }),
        });
        clearTimeout(timeoutId);
        if (!resp.ok) {
          sendResponse({ ok: false, error: `Server returned ${resp.status}` });
          return;
        }
        const data = await resp.json();
        sendResponse({ ok: true, data });
      } catch (err) {
        clearTimeout(timeoutId);
        sendResponse({ ok: false, error: err && err.message ? err.message : 'NEXUS server unreachable' });
      }
    });
    return true;
  }

  return false;
});
