'use strict';

const toggleActiveEl = document.getElementById('toggleActive');
const personalityEl = document.getElementById('personalitySelect');
const budgetEl = document.getElementById('budgetSelect');
const opacityEl = document.getElementById('overlayOpacity');
const opacityValEl = document.getElementById('opacityVal');
const serverOriginEl = document.getElementById('serverOrigin');

let state = {};

function renderPopup() {
  const active = Boolean(state.active);
  toggleActiveEl.textContent = active ? 'ACTIVE' : 'INACTIVE';
  toggleActiveEl.className = `toggle-btn ${active ? 'toggle-active' : 'toggle-inactive'}`;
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

chrome.runtime.sendMessage({ type: 'BRAWL_GET_SETTINGS' }, (res) => {
  state = (res && res.settings) || {};
  renderPopup();
});

toggleActiveEl.addEventListener('click', () => {
  updatePatch({ active: !state.active });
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
