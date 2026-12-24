'use strict';

const OFFICIAL_BOTS_FALLBACK = [
  { id: 'bot_rookie_400', name: 'THE ROOKIE', rating: 400, tier: 'Beginner', style: 'Casual' },
  { id: 'bot_brie_520', name: 'Brie Spark', rating: 520, tier: 'Beginner', style: 'Aggressive' },
  { id: 'bot_milo_620', name: 'Milo Drift', rating: 620, tier: 'Beginner', style: 'Tactical' },
  { id: 'bot_tara_700', name: 'Tara Bloom', rating: 700, tier: 'Beginner', style: 'Solid' },
  { id: 'bot_oscar_800', name: 'Oscar Shield', rating: 800, tier: 'Casual', style: 'Solid' },
  { id: 'bot_nyx_900', name: 'Nyx Ember', rating: 900, tier: 'Casual', style: 'Gambiteer' },
  { id: 'bot_knox_1000', name: 'Knox Bastion', rating: 1000, tier: 'Casual', style: 'Positional' },
  { id: 'bot_tactician_1150', name: 'THE TACTICIAN', rating: 1150, tier: 'Intermediate', style: 'Tactical' },
  { id: 'bot_vera_1280', name: 'Vera Vale', rating: 1280, tier: 'Intermediate', style: 'Endgame Mastery' },
  { id: 'bot_ryder_1400', name: 'Ryder Storm', rating: 1400, tier: 'Intermediate', style: 'Aggressive' },
  { id: 'bot_iris_1520', name: 'Iris Solis', rating: 1520, tier: 'Advanced', style: 'Positional' },
  { id: 'bot_dante_1660', name: 'Dante Vex', rating: 1660, tier: 'Advanced', style: 'Gambiteer' },
  { id: 'bot_strategist_1800', name: 'THE STRATEGIST', rating: 1800, tier: 'Advanced', style: 'Solid' },
  { id: 'bot_hunter_1950', name: 'THE HUNTER', rating: 1950, tier: 'Expert', style: 'Aggressive' },
  { id: 'bot_orion_2060', name: 'Orion Flux', rating: 2060, tier: 'Expert', style: 'Hypermodern' },
  { id: 'bot_korsakov_2200', name: 'V. Korsakov', rating: 2200, tier: 'Expert', style: 'Positional' },
  { id: 'bot_aria_2340', name: 'Aria Chen', rating: 2340, tier: 'Master', style: 'Tactical' },
  { id: 'bot_viktor_2460', name: 'Viktor Novak', rating: 2460, tier: 'Master', style: 'Aggressive' },
  { id: 'bot_elena_2600', name: 'Elena Vance', rating: 2600, tier: 'Master', style: 'Endgame Mastery' },
  { id: 'bot_grandmaster_2760', name: 'THE GRANDMASTER', rating: 2760, tier: 'Grandmaster', style: 'Solid' },
  { id: 'bot_chronos_2950', name: 'Chronos Engine', rating: 2950, tier: 'Grandmaster', style: 'Tactical' },
  { id: 'bot_aegis_3120', name: 'Aegis Sentinel', rating: 3120, tier: 'Elite', style: 'Solid' },
  { id: 'bot_nexus_prime_3200', name: 'NEXORA PRIME', rating: 3200, tier: 'Elite', style: 'Hypermodern' },
  { id: 'bot_void_king_3500', name: 'THE VOID KING', rating: 3500, tier: 'FINAL BOSS', style: 'Omniscient' },
  { id: 'bot_infinit', name: '∞ INFINIT', rating: 0, tier: 'ULTIMATE', style: 'Omniscient', isInfinit: true, isUnrated: true },
];

const DEFAULT_EXT_SETTINGS = {
  active: false,
  panelOpen: false,
  scanningEnabled: false,
  whichPlay: 'w',
  timeLoopMs: 1000,
  buttonPos: null,
  panelPos: null,
  botId: 'bot_strategist_1800',
  overlayEnabled: true,
  overlayOpacity: 0.92,
  serverOrigin: 'http://localhost:3000',
};

function sanitizeSettings(raw) {
  const merged = { ...DEFAULT_EXT_SETTINGS, ...(raw || {}) };
  merged.active = Boolean(merged.active);
  merged.whichPlay = merged.whichPlay === 'b' ? 'b' : 'w';
  merged.timeLoopMs = Math.max(250, Math.min(10000, Math.round(Number(merged.timeLoopMs) || 1000)));
  if (!merged.active) {
    merged.panelOpen = false;
    merged.scanningEnabled = false;
  } else {
    merged.scanningEnabled = Boolean(merged.scanningEnabled);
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

  if (msg.type === 'BRAWL_GET_BOTS') {
    chrome.storage.local.get(['brawlSettings'], async (res) => {
      const cfg = sanitizeSettings(res.brawlSettings);
      const origin = String(cfg.serverOrigin || 'http://localhost:3000').replace(/\/+$/, '');
      try {
        const resp = await fetch(`${origin}/api/chess/brawl/bots`);
        if (resp.ok) {
          const data = await resp.json();
          if (Array.isArray(data.bots) && data.bots.length > 0) {
            sendResponse({ ok: true, bots: data.bots });
            return;
          }
        }
      } catch (_err) {
        // try packaged bots.json below
      }
      try {
        const bundledResp = await fetch(chrome.runtime.getURL('bots.json'));
        if (bundledResp.ok) {
          const bundled = await bundledResp.json();
          if (Array.isArray(bundled.bots) && bundled.bots.length > 0) {
            sendResponse({ ok: true, bots: bundled.bots });
            return;
          }
        }
      } catch (_err) {
        // fallback below
      }
      sendResponse({ ok: true, bots: OFFICIAL_BOTS_FALLBACK });
    });
    return true;
  }

  if (msg.type === 'BRAWL_SUGGEST') {
    chrome.storage.local.get(['brawlSettings'], async (res) => {
      const cfg = sanitizeSettings(res.brawlSettings);
      const origin = String(cfg.serverOrigin || 'http://localhost:3000').replace(/\/+$/, '');
      const budgetMs = Math.max(250, Math.min(2800, Number(msg.movetimeMs || cfg.timeLoopMs - 100 || 650)));
      const ctrl = new AbortController();
      const timeoutId = setTimeout(() => ctrl.abort(), budgetMs + 600);

      try {
        const resp = await fetch(`${origin}/api/chess/brawl/suggest`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            fen: msg.fen,
            botId: msg.botId || cfg.botId,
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
        sendResponse({ ok: false, error: err && err.message ? err.message : 'NEXORA server unreachable' });
      }
    });
    return true;
  }

  if (msg.type === 'BRAWL_DESKTOP_SYNC') {
    const ctrl = new AbortController();
    const timeoutId = setTimeout(() => ctrl.abort(), 450);
    fetch('http://127.0.0.1:38425/bridge/board', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify(msg.payload || { clear: true }),
    })
      .then(() => {
        clearTimeout(timeoutId);
        sendResponse({ ok: true });
      })
      .catch(() => {
        clearTimeout(timeoutId);
        sendResponse({ ok: false });
      });
    return true;
  }

  return false;
});
