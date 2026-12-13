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
  highlightMode: 'best_move',
  screenReadingGranted: false,
  overlayDisplayGranted: false,
  overlayEnabled: true,
  overlayOpacity: 0.9,
  overlayArrow: true,
  serverOrigin: 'http://localhost:3000',
};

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
      sendResponse({ settings: { ...DEFAULT_EXT_SETTINGS, ...(res.brawlSettings || {}) } });
    });
    return true;
  }

  if (msg.type === 'BRAWL_SET_SETTINGS') {
    chrome.storage.local.get(['brawlSettings'], (res) => {
      const next = { ...DEFAULT_EXT_SETTINGS, ...(res.brawlSettings || {}), ...(msg.patch || {}) };
      if (!next.active) next.panelOpen = false;
      chrome.storage.local.set({ brawlSettings: next }, () => {
        sendResponse({ settings: next });
      });
    });
    return true;
  }

  if (msg.type === 'BRAWL_SUGGEST') {
    chrome.storage.local.get(['brawlSettings'], async (res) => {
      const cfg = { ...DEFAULT_EXT_SETTINGS, ...(res.brawlSettings || {}) };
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
