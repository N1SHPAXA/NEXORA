'use strict';

const toggleActiveEl = document.getElementById('toggleActive');
const personalityEl = document.getElementById('personalitySelect');
const budgetEl = document.getElementById('budgetSelect');
const opacityEl = document.getElementById('overlayOpacity');
const opacityValEl = document.getElementById('opacityVal');
const serverOriginEl = document.getElementById('serverOrigin');
const sideSummaryEl = document.getElementById('sideSummary');
const autoPlayRowEl = document.getElementById('autoPlayRow');
const pauseResumeBtnEl = document.getElementById('pauseResumeBtn');
const stopAutoBtnEl = document.getElementById('stopAutoBtn');
const restrictedNoticeEl = document.getElementById('restrictedNotice');
const sideButtons = Array.from(document.querySelectorAll('[data-side]'));

let state = {};

function formatSide(side) {
  if (side === 'white') return 'You: White (Sys: Black)';
  if (side === 'black') return 'You: Black (Sys: White)';
  if (side === 'both') return 'System: Both';
  return 'No side selected';
}

function renderPopup() {
  const active = Boolean(state.active);
  toggleActiveEl.textContent = active ? 'ACTIVE' : 'INACTIVE';
  toggleActiveEl.className = `toggle-btn ${active ? 'toggle-active' : 'toggle-inactive'}`;

  sideSummaryEl.textContent = formatSide(state.sideSelection || null);
  sideButtons.forEach((btn) => {
    const isSel = state.sideSelection === btn.getAttribute('data-side');
    btn.className = `side-btn${isSel ? ' active' : ''}`;
  });
  if (state.sideSelection) {
    autoPlayRowEl.style.display = 'flex';
    pauseResumeBtnEl.textContent = state.autoPlayStatus === 'running' ? 'Pause' : 'Resume';
  } else {
    autoPlayRowEl.style.display = 'none';
  }

  personalityEl.value = state.personality || 'balanced';
  budgetEl.value = String(state.responseBudgetMs || 500);
  const op = Number(state.overlayOpacity ?? 0.9);
  opacityEl.value = String(op);
  opacityValEl.textContent = `${Math.round(op * 100)}%`;
  serverOriginEl.value = state.serverOrigin || 'http://localhost:3000';
}

function updatePatch(patch) {
  chrome.runtime.sendMessage({ type: 'BRAWL_SET_SETTINGS', patch }, (res) => {
    if (res && res.settings) {
      state = res.settings;
      renderPopup();
    }
  });
}

if (chrome.tabs && chrome.tabs.query) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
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
        'Browser security restricts overlays on internal browser pages. Switch to any website tab (e.g. YouTube, Facebook, Google) to view the floating button.';
    }
  });
}

chrome.runtime.sendMessage({ type: 'BRAWL_GET_SETTINGS' }, (res) => {
  state = (res && res.settings) || {};
  renderPopup();
});

toggleActiveEl.addEventListener('click', () => {
  const nextActive = !state.active;
  updatePatch({
    active: nextActive,
    panelOpen: nextActive,
    ...(nextActive ? {} : { sideSelection: null, autoPlayStatus: 'idle' }),
  });
});

sideButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    updatePatch({
      active: true,
      sideSelection: btn.getAttribute('data-side'),
      autoPlayStatus: 'running',
    });
  });
});

pauseResumeBtnEl.addEventListener('click', () => {
  updatePatch({
    autoPlayStatus: state.autoPlayStatus === 'running' ? 'paused' : 'running',
  });
});

stopAutoBtnEl.addEventListener('click', () => {
  updatePatch({
    sideSelection: null,
    autoPlayStatus: 'stopped',
  });
});

personalityEl.addEventListener('change', () => {
  updatePatch({ personality: personalityEl.value });
});

budgetEl.addEventListener('change', () => {
  updatePatch({ responseBudgetMs: Number(budgetEl.value) });
});

opacityEl.addEventListener('input', () => {
  const val = Number(opacityEl.value);
  opacityValEl.textContent = `${Math.round(val * 100)}%`;
  updatePatch({ overlayOpacity: val });
});

serverOriginEl.addEventListener('change', () => {
  updatePatch({ serverOrigin: serverOriginEl.value.trim() || 'http://localhost:3000' });
});
