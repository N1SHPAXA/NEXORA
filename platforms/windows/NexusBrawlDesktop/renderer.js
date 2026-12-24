(function () {
  'use strict';

  const api = window.nexusBrawlDesktop;
  const screenVision = window.NexusBrawlScreenVision;
  const fairPlay = window.NexusBrawlDesktopFairPlay;

  const orbEl = document.getElementById('brawl-orb');
  const toastEl = document.getElementById('brawl-toast');
  const panelEl = document.getElementById('brawl-panel');
  const permModalEl = document.getElementById('brawl-permission-modal');
  const overlaySvg = document.getElementById('brawl-overlay-svg');
  const holdCircle = document.getElementById('hold-circle');

  const offscreen = document.createElement('canvas');
  const offCtx = offscreen.getContext('2d', { willReadFrequently: true });

  const ORB_SIZE = 56;
  const HOLD_MS = 5000;
  const HOLD_RING_CIRC = 182.2;
  const DRAG_THRESHOLD = 6;

  const PERSONALITY_OPTIONS = [
    { id: 'balanced', label: 'Balanced' },
    { id: 'aggressive', label: 'Aggressive' },
    { id: 'tactical', label: 'Tactical' },
    { id: 'positional', label: 'Positional' },
    { id: 'defensive', label: 'Defensive' },
    { id: 'endgame_specialist', label: 'Endgame' },
  ];

  const SHORTCUT_OPTIONS = [
    'CommandOrControl+Shift+B',
    'CommandOrControl+Alt+B',
    'Alt+Shift+B',
    'F9',
  ];

  const LOOP_OPTIONS = [
    { ms: 250, label: '0.25s' },
    { ms: 500, label: '0.5s' },
    { ms: 1000, label: '1.0s' },
    { ms: 1500, label: '1.5s' },
    { ms: 2000, label: '2.0s' },
    { ms: 3500, label: '3.5s' },
    { ms: 5000, label: '5.0s' },
  ];

  let botsCatalog = [
    { id: 'bot_rookie_400', name: 'THE ROOKIE', rating: 400, tier: 'Beginner', style: 'Casual' },
    { id: 'bot_strategist_1800', name: 'THE STRATEGIST', rating: 1800, tier: 'Advanced', style: 'Solid' },
    { id: 'bot_grandmaster_2760', name: 'THE GRANDMASTER', rating: 2760, tier: 'Grandmaster', style: 'Solid' },
    { id: 'bot_void_king_3500', name: 'THE VOID KING', rating: 3500, tier: 'FINAL BOSS', style: 'Omniscient' },
    { id: 'bot_infinit', name: '∞ INFINIT', rating: 0, tier: 'ULTIMATE', style: 'Omniscient', isInfinit: true },
  ];

  let engineStatus = { available: false, running: false, binaryType: 'stockfish-17.1-lite' };

  const state = {
    active: true,
    panelOpen: false,
    scanning: false,
    analyzing: false,
    activeTab: 'analysis', // 'analysis' | 'settings'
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
    serverSyncEnabled: false,
    serverUrl: 'http://localhost:3000',
    permissions: {
      screenVisionGranted: false,
      fairPlayAccepted: false,
      grantedAt: null,
    },
    orbPos: { x: Math.max(24, window.innerWidth - 82), y: Math.round(window.innerHeight * 0.56) },
    panelPos: null,
    panelSize: { width: 356, height: 500 },
    manualFenInput: '',
    fenValidationError: null,
    shortcutFeedback: null,
    permissionModalOpen: false,

    // Live recognition + analysis state
    phase: 'standby', // 'standby' | 'scanning' | 'ready' | 'not_found' | 'locked' | 'needs_permission' | 'error'
    statusMessage: 'Click SCAN or Analyze Manual FEN',
    recognitionSource: 'None', // 'Screen Vision' | 'Extension DOM + Vision' | 'Extension DOM' | 'Manual FEN'
    confidence: 0,
    boardRect: null,
    orientation: 'w',
    turn: 'w',
    legalMovesCount: 0,
    currentFen: '',
    lastSig: '',
    suggestion: null,
    bridgeBoard: null,
    bridgeStatus: null,
    lastToastKey: '',
  };

  let scanTimerId = null;
  let toastTimerId = null;
  let scanSeq = 0;
  let captureMouseActive = false;
  let holdTimerId = null;
  let orbDrag = null;
  let panelDrag = null;
  let panelResize = null;
  let holdFeedbackText = '';

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getActiveBot() {
    return botsCatalog.find((b) => b.id === state.botId) || botsCatalog[0];
  }

  function formatRating(bot) {
    if (!bot) return '';
    if (bot.isInfinit || bot.isUnrated || bot.id === 'bot_infinit') return 'UNRATED · ∞';
    return bot.rating + ' ELO';
  }

  function syncMousePassThrough(forceCapture) {
    const shouldCapture = Boolean(forceCapture || orbDrag || panelDrag || panelResize);
    if (captureMouseActive !== shouldCapture) {
      captureMouseActive = shouldCapture;
      api.setIgnoreMouse(!shouldCapture);
    }
  }

  function isTargetInteractive(target) {
    if (!(target instanceof Element)) return false;
    return Boolean(
      orbEl.contains(target) ||
        (state.panelOpen && panelEl.contains(target)) ||
        (toastEl.classList.contains('visible') && toastEl.contains(target)) ||
        (state.permissionModalOpen && permModalEl.contains(target))
    );
  }

  document.addEventListener('mousemove', (e) => {
    syncMousePassThrough(isTargetInteractive(e.target));
  });

  window.addEventListener('blur', () => {
    if (!orbDrag && !panelDrag && !panelResize) {
      syncMousePassThrough(false);
    }
  });

  function clampPositions() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    state.orbPos.x = clamp(Math.round(state.orbPos.x), 8, Math.max(8, vw - ORB_SIZE - 8));
    state.orbPos.y = clamp(Math.round(state.orbPos.y), 8, Math.max(8, vh - ORB_SIZE - 8));
    orbEl.style.transform = `translate3d(${state.orbPos.x}px, ${state.orbPos.y}px, 0)`;

    state.panelSize.width = clamp(state.panelSize.width, 320, Math.min(560, vw - 24));
    state.panelSize.height = clamp(state.panelSize.height, 380, Math.min(780, vh - 24));

    if (!state.panelPos) {
      const sideRight = state.orbPos.x < vw * 0.48;
      state.panelPos = {
        x: sideRight ? state.orbPos.x + ORB_SIZE + 14 : state.orbPos.x - state.panelSize.width - 14,
        y: state.orbPos.y - Math.round(state.panelSize.height * 0.42),
      };
    }
    state.panelPos.x = clamp(Math.round(state.panelPos.x), 12, Math.max(12, vw - state.panelSize.width - 12));
    state.panelPos.y = clamp(Math.round(state.panelPos.y), 12, Math.max(12, vh - state.panelSize.height - 12));

    if (panelEl.classList.contains('open')) {
      panelEl.style.left = state.panelPos.x + 'px';
      panelEl.style.top = state.panelPos.y + 'px';
      panelEl.style.width = state.panelSize.width + 'px';
      panelEl.style.height = state.panelSize.height + 'px';
    }
    positionToast();
  }

  function positionToast() {
    if (!toastEl.classList.contains('visible')) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const onLeft = state.orbPos.x > vw * 0.5;
    const tx = onLeft ? Math.max(12, state.orbPos.x - 196) : Math.min(vw - 208, state.orbPos.x + ORB_SIZE + 10);
    const ty = clamp(state.orbPos.y + 11, 12, vh - 46);
    toastEl.style.left = tx + 'px';
    toastEl.style.top = ty + 'px';
  }

  function showToast(html, durationMs = 2600) {
    if (toastTimerId) {
      clearTimeout(toastTimerId);
      toastTimerId = null;
    }
    toastEl.innerHTML = html;
    toastEl.classList.add('visible');
    positionToast();
    if (durationMs > 0) {
      toastTimerId = setTimeout(() => {
        toastTimerId = null;
        if (!holdFeedbackText) {
          toastEl.classList.remove('visible');
        }
      }, durationMs);
    }
  }

  function hideToast() {
    if (toastTimerId) {
      clearTimeout(toastTimerId);
      toastTimerId = null;
    }
    toastEl.classList.remove('visible');
  }

  function updateOrbVisual() {
    orbEl.classList.toggle('scanning', state.scanning || state.analyzing);
    orbEl.classList.toggle('paused', !state.scanning && !state.analyzing && state.phase !== 'ready');
    orbEl.classList.toggle('locked', state.phase === 'locked');
  }

  function renderBoardOverlay() {
    if (
      !state.active ||
      !state.overlayEnabled ||
      state.phase === 'locked' ||
      !state.boardRect ||
      (!state.scanning && !state.suggestion)
    ) {
      overlaySvg.innerHTML = '';
      return;
    }

    const b = state.boardRect;
    const opacity = clamp(state.overlayOpacity || 0.92, 0.25, 1);

    if (state.scanning && !state.suggestion) {
      let grid = '';
      for (let i = 1; i < 8; i++) {
        const gx = b.left + (b.width * i) / 8;
        const gy = b.top + (b.height * i) / 8;
        grid += `<line x1="${gx}" y1="${b.top}" x2="${gx}" y2="${b.top + b.height}" stroke="rgba(168,85,247,0.28)" stroke-width="1"/>`;
        grid += `<line x1="${b.left}" y1="${gy}" x2="${b.left + b.width}" y2="${gy}" stroke="rgba(56,189,248,0.22)" stroke-width="1"/>`;
      }
      overlaySvg.innerHTML =
        `<rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}" rx="6" fill="rgba(99,102,241,0.06)" stroke="#A855F7" stroke-width="2.5"/>` +
        grid;
      return;
    }

    const mv = state.suggestion;
    if (!mv || !mv.from || !mv.to) {
      overlaySvg.innerHTML = '';
      return;
    }

    const sqW = b.width / 8;
    const sqH = b.height / 8;
    const toBox = (sq) => {
      const f = sq.charCodeAt(0) - 97;
      const r = Number(sq[1]);
      if (f < 0 || f > 7 || r < 1 || r > 8) return null;
      const col = state.orientation === 'b' ? 7 - f : f;
      const row = state.orientation === 'b' ? r - 1 : 8 - r;
      return {
        x: b.left + col * sqW,
        y: b.top + row * sqH,
        cx: b.left + (col + 0.5) * sqW,
        cy: b.top + (row + 0.5) * sqH,
      };
    };

    const fromB = toBox(mv.from);
    const toB = toBox(mv.to);
    if (!fromB || !toB) {
      overlaySvg.innerHTML = '';
      return;
    }

    const dx = toB.cx - fromB.cx;
    const dy = toB.cy - fromB.cy;
    const len = Math.hypot(dx, dy) || 1;
    const tipX = toB.cx - (dx / len) * Math.min(18, sqW * 0.28);
    const tipY = toB.cy - (dy / len) * Math.min(18, sqH * 0.28);
    const cornerLen = Math.min(14, sqW * 0.25);

    overlaySvg.innerHTML = `
      <g opacity="${opacity}">
        <defs>
          <radialGradient id="nx-dest-glow" cx="50%" cy="50%" r="60%">
            <stop offset="0%" stop-color="#F3E8FF" stop-opacity="0.72" />
            <stop offset="55%" stop-color="#A855F7" stop-opacity="0.48" />
            <stop offset="100%" stop-color="#38BDF8" stop-opacity="0.18" />
          </radialGradient>
          <marker id="nx-arrow-head" markerWidth="4.4" markerHeight="4.4" refX="2.4" refY="2.2" orient="auto">
            <path d="M0,0.4 L3.9,2.2 L0,4.0 Z" fill="#F3E8FF" />
          </marker>
        </defs>
        <rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}" rx="6" fill="none" stroke="rgba(168,85,247,0.48)" stroke-width="2" />
        <!-- Layer 1: Light purple animated path -->
        <line x1="${fromB.cx}" y1="${fromB.cy}" x2="${tipX}" y2="${tipY}" stroke="rgba(216,180,254,0.32)" stroke-width="${Math.max(8, sqW * 0.16)}" stroke-linecap="round" />
        <line x1="${fromB.cx}" y1="${fromB.cy}" x2="${tipX}" y2="${tipY}" stroke="#E9D5FF" stroke-width="${Math.max(4, sqW * 0.085)}" stroke-linecap="round" stroke-dasharray="10 8" marker-end="url(#nx-arrow-head)">
          <animate attributeName="stroke-dashoffset" values="36;0" dur="1.1s" repeatCount="indefinite" />
        </line>
        <!-- Layer 2: Dark purple exact origin square + corner reticles -->
        <rect x="${fromB.x + 2}" y="${fromB.y + 2}" width="${sqW - 4}" height="${sqH - 4}" rx="8" fill="rgba(88,28,135,0.56)" stroke="#9333EA" stroke-width="3" />
        <path d="M${fromB.x + 4} ${fromB.y + cornerLen} V${fromB.y + 4} H${fromB.x + cornerLen}
                 M${fromB.x + sqW - cornerLen} ${fromB.y + 4} H${fromB.x + sqW - 4} V${fromB.y + cornerLen}
                 M${fromB.x + 4} ${fromB.y + sqH - cornerLen} V${fromB.y + sqH - 4} H${fromB.x + cornerLen}
                 M${fromB.x + sqW - cornerLen} ${fromB.y + sqH - 4} H${fromB.x + sqW - 4} V${fromB.y + sqH - cornerLen}"
          fill="none" stroke="#38BDF8" stroke-width="2" stroke-linecap="round" />
        <!-- Layer 3: Luminous destination square -->
        <rect x="${toB.x + 1.5}" y="${toB.y + 1.5}" width="${sqW - 3}" height="${sqH - 3}" rx="10" fill="url(#nx-dest-glow)" stroke="#E9D5FF" stroke-width="3">
          <animate attributeName="opacity" values="0.72;1;0.72" dur="1.6s" repeatCount="indefinite" />
        </rect>
      </g>
    `;
  }

  function statusBadgeClass() {
    if (state.phase === 'locked') return 'locked';
    if (state.scanning || state.analyzing) return 'scanning';
    if (state.phase === 'ready') return 'ready';
    return '';
  }

  function statusBadgeLabel() {
    if (state.phase === 'locked') return 'FAIR-PLAY LOCK';
    if (state.analyzing) return 'ANALYZING';
    if (state.scanning && state.phase === 'ready') return 'AUTO-SCAN';
    if (state.scanning && state.phase === 'not_found') return 'SEEKING BOARD';
    if (state.scanning) return 'SCANNING';
    if (state.phase === 'ready') return 'READY';
    return 'STANDBY';
  }

  function renderPermissionModal() {
    if (!state.permissionModalOpen) {
      permModalEl.classList.remove('open');
      permModalEl.innerHTML = '';
      return;
    }
    permModalEl.classList.add('open');
    permModalEl.innerHTML = `
      <div class="perm-card">
        <div class="perm-title">SCREEN VISION &amp; FAIR-PLAY CONSENT</div>
        <p class="perm-desc">
          To detect chessboards outside NEXORA (Chrome, Edge, Chess.com analysis/puzzles, Lichess studies, desktop apps), BRAWL captures only frames on your active display locally in memory. Nothing is uploaded.
        </p>
        <ul class="perm-list">
          <li>• All board recognition &amp; Stockfish 17.1 WASM analysis run 100% locally.</li>
          <li>• Use assistance only in personal analysis, puzzles, studies, and bot/practice games.</li>
          <li>• Live competitive PvP matches are automatically paused when detected.</li>
        </ul>
        <div class="perm-actions">
          <button id="perm-accept-btn" class="btn-primary" style="flex:1;">Grant &amp; Start Scan</button>
          <button id="perm-cancel-btn" class="btn-secondary">Cancel</button>
        </div>
      </div>
    `;
    document.getElementById('perm-accept-btn').onclick = async () => {
      state.permissions = {
        screenVisionGranted: true,
        fairPlayAccepted: true,
        grantedAt: Date.now(),
      };
      state.permissionModalOpen = false;
      await api.saveSettings({ permissions: state.permissions });
      renderPermissionModal();
      startScanningLoop();
    };
    document.getElementById('perm-cancel-btn').onclick = () => {
      state.permissionModalOpen = false;
      renderPermissionModal();
      syncMousePassThrough(isTargetInteractive(permModalEl));
    };
  }

  function renderAnalysisTab() {
    const bot = getActiveBot();
    const s = state.suggestion;

    let heroHtml = '';
    if (state.phase === 'locked') {
      heroHtml = `
        <div class="nx-card warn">
          <div style="font-size:12px;font-weight:800;color:#fde68a;margin-bottom:4px;">LIVE PVP FAIR-PLAY LOCK</div>
          <div style="font-size:11px;color:#fef3c7;line-height:1.45;">${escHtml(state.statusMessage)}</div>
        </div>
      `;
    } else if (s && s.valid && s.bestMoveSan) {
      const wPct = s.wdl ? Math.round((s.wdl.white / Math.max(1, s.wdl.white + s.wdl.draw + s.wdl.black)) * 100) : 45;
      const dPct = s.wdl ? Math.round((s.wdl.draw / Math.max(1, s.wdl.white + s.wdl.draw + s.wdl.black)) * 100) : 15;
      const bPct = Math.max(0, 100 - wPct - dPct);

      const topChips = (s.topMoves || [])
        .slice(0, 3)
        .map(
          (m, idx) => `
          <div class="cand-chip ${idx === 0 ? 'best' : ''}">
            <div class="cand-chip-top">
              <span>${escHtml(m.san)}</span>
              <span class="cand-chip-eval">${escHtml(m.evalLabel)}</span>
            </div>
            <div class="cand-chip-pv">${escHtml((m.pvSan || []).slice(0, 3).join(' '))}</div>
          </div>`
        )
        .join('');

      heroHtml = `
        <div class="nx-card highlight">
          <div class="move-hero">
            <div>
              <span class="move-san">${escHtml(s.bestMoveSan)}</span>
              <span class="move-coords">${escHtml(s.from || '')} → ${escHtml(s.to || '')}</span>
            </div>
            <span class="eval-chip">${escHtml(s.evalLabel || '0.00')}</span>
          </div>
          <div class="wdl-bar" title="Win / Draw / Loss">
            <div class="wdl-w" style="width:${wPct}%"></div>
            <div class="wdl-d" style="width:${dPct}%"></div>
            <div class="wdl-b" style="width:${bPct}%"></div>
          </div>
          <div class="meta-row">
            <span>${escHtml(bot.name)} · ${escHtml(formatRating(bot))} · ${escHtml(state.personality)}</span>
            <span style="font-family:var(--nx-mono);">d${s.depth || 1} · ${s.computeMs || 0}ms</span>
          </div>
          <div class="explanation-text">${escHtml(s.explanation || '')}</div>
          ${s.pvSan && s.pvSan.length ? `<div class="pv-line">PV: ${escHtml(s.pvSan.slice(0, 6).join(' '))}</div>` : ''}
          ${topChips ? `<div class="top-moves-grid">${topChips}</div>` : ''}
        </div>
      `;
    } else if (s && s.gameOver) {
      heroHtml = `
        <div class="nx-card highlight">
          <div style="font-size:13px;font-weight:800;color:#fff;">Game Complete (${escHtml(s.evalLabel || '0.00')})</div>
          <div class="explanation-text">${escHtml(s.explanation || 'No legal moves remain.')}</div>
        </div>
      `;
    } else {
      heroHtml = `
        <div class="nx-card">
          <div style="font-size:12px;font-weight:700;color:#e2e8f0;margin-bottom:3px;">${state.scanning ? 'Scanning Active Display...' : 'Ready for Analysis'}</div>
          <div style="font-size:11px;color:#94a3b8;line-height:1.45;">${escHtml(state.statusMessage)}</div>
        </div>
      `;
    }

    const posBadges = `
      <div class="meta-badges">
        <span class="mini-badge ${state.currentFen ? 'blue' : ''}">${escHtml(state.recognitionSource)}</span>
        <span class="mini-badge violet">${state.turn === 'b' ? 'Black to move' : 'White to move'}</span>
        ${state.legalMovesCount ? `<span class="mini-badge">${state.legalMovesCount} legal</span>` : ''}
        ${state.confidence ? `<span class="mini-badge emerald">${state.confidence}% conf</span>` : ''}
        <span class="mini-badge">${engineStatus.available ? 'Local Stockfish' : 'Heuristic'}</span>
      </div>
    `;

    return `
      <div class="nx-card">
        <div class="meta-row" style="margin-bottom:6px;">
          <span style="font-weight:700;color:#cbd5e1;">RECOGNITION &amp; POSITION</span>
          <span style="font-family:var(--nx-mono);">${state.orientation === 'b' ? 'Black POV' : 'White POV'}</span>
        </div>
        ${posBadges}
      </div>

      ${heroHtml}

      <div>
        <div class="meta-row" style="margin-bottom:4px;">
          <span style="font-weight:700;color:#cbd5e1;">WHICH PLAY?</span>
          <span style="font-family:var(--nx-mono);color:var(--nx-violet-bright);">${state.whichPlay.toUpperCase()}</span>
        </div>
        <div class="seg-3">
          <button class="seg-btn ${state.whichPlay === 'auto' ? 'active' : ''}" data-wp="auto">AUTO</button>
          <button class="seg-btn ${state.whichPlay === 'w' ? 'active' : ''}" data-wp="w">WHITE</button>
          <button class="seg-btn ${state.whichPlay === 'b' ? 'active' : ''}" data-wp="b">BLACK</button>
        </div>
      </div>

      <div class="action-row">
        <button id="act-scan-toggle" class="btn-primary ${state.scanning ? 'stop' : ''}">
          ${state.scanning ? 'STOP SCAN' : 'SCAN SCREEN'}
        </button>
        <button id="act-analyze-once" class="btn-secondary">Analyze Once</button>
      </div>

      <div class="nx-card">
        <div class="meta-row" style="margin-bottom:5px;">
          <span style="font-weight:700;color:#cbd5e1;">POSITION FEN</span>
          ${state.currentFen ? '<button id="act-copy-fen" class="icon-btn" style="width:auto;padding:0 7px;height:20px;font-size:10px;" title="Copy current FEN">Copy</button>' : ''}
        </div>
        <div class="fen-bar">
          <input id="manual-fen-input" class="nx-input mono" type="text" placeholder="Paste FEN or click Scan..." value="${escHtml(state.manualFenInput || state.currentFen)}" />
          <button id="act-eval-fen" class="btn-secondary" style="height:32px;white-space:nowrap;">Run FEN</button>
        </div>
        ${state.fenValidationError ? `<div style="font-size:10.5px;color:#fda4af;margin-top:4px;">${escHtml(state.fenValidationError)}</div>` : ''}
      </div>
    `;
  }

  function renderSettingsTab() {
    const botOpts = botsCatalog
      .map(
        (b) =>
          `<option value="${escHtml(b.id)}" ${b.id === state.botId ? 'selected' : ''}>${escHtml(b.name)} (${escHtml(formatRating(b))})</option>`
      )
      .join('');

    const persOpts = PERSONALITY_OPTIONS.map(
      (p) => `<option value="${p.id}" ${p.id === state.personality ? 'selected' : ''}>${p.label}</option>`
    ).join('');

    const loopOpts = LOOP_OPTIONS.map(
      (l) => `<option value="${l.ms}" ${l.ms === state.timeLoopMs ? 'selected' : ''}>${l.label}</option>`
    ).join('');

    const shortcutOpts = SHORTCUT_OPTIONS.map(
      (sc) => `<option value="${sc}" ${sc === state.globalShortcut ? 'selected' : ''}>${sc}</option>`
    ).join('');

    const permGranted = state.permissions.screenVisionGranted && state.permissions.fairPlayAccepted;

    return `
      <div class="nx-card">
        <div class="setting-row">
          <label class="setting-label"><span>NEXORA BOT PROFILE (25)</span><span style="color:var(--nx-blue);">${escHtml(getActiveBot().style)}</span></label>
          <select id="set-bot" class="nx-select">${botOpts}</select>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div class="setting-row">
            <label class="setting-label"><span>PERSONALITY</span></label>
            <select id="set-personality" class="nx-select">${persOpts}</select>
          </div>
          <div class="setting-row">
            <label class="setting-label"><span>TIME LOOP</span></label>
            <select id="set-timeloop" class="nx-select">${loopOpts}</select>
          </div>
        </div>

        <div class="setting-row" style="margin-bottom:2px;">
          <label class="setting-label"><span>GLOBAL SHORTCUT</span><span style="color:var(--nx-violet-bright);">Scan: Ctrl+Shift+S</span></label>
          <select id="set-shortcut" class="nx-select">${shortcutOpts}</select>
          ${state.shortcutFeedback ? `<span style="font-size:10px;color:#fde68a;">${escHtml(state.shortcutFeedback)}</span>` : ''}
        </div>
      </div>

      <div class="nx-card">
        <div class="setting-row">
          <label class="setting-label"><span>BOARD OVERLAY OPACITY</span><span style="font-family:var(--nx-mono);">${Math.round(state.overlayOpacity * 100)}%</span></label>
          <input id="set-opacity" type="range" min="25" max="100" value="${Math.round(state.overlayOpacity * 100)}" style="width:100%;accent-color:#a855f7;" />
        </div>
        <label class="toggle-line">
          <span>Show Board Move Overlay</span>
          <input id="set-overlay-enabled" type="checkbox" ${state.overlayEnabled ? 'checked' : ''} />
        </label>
        <label class="toggle-line">
          <span>Mini Move Toast When Minimized</span>
          <input id="set-mini-toast" type="checkbox" ${state.showMiniToast ? 'checked' : ''} />
        </label>
        <label class="toggle-line">
          <span>Strict Fair-Play Mode (Extension)</span>
          <input id="set-strict-fairplay" type="checkbox" ${state.strictFairPlay ? 'checked' : ''} />
        </label>
      </div>

      <div class="nx-card">
        <div class="meta-row" style="margin-bottom:6px;">
          <span style="font-weight:700;color:#cbd5e1;">PERMISSIONS &amp; RUNTIME</span>
          <span class="mini-badge ${permGranted ? 'emerald' : ''}">${permGranted ? 'Granted' : 'Prompt Required'}</span>
        </div>
        <div style="font-size:10.5px;color:var(--nx-muted);margin-bottom:8px;">
          Extension Bridge: ${state.bridgeStatus?.extensionActive ? `Connected (${escHtml(state.bridgeStatus.platform)})` : 'Standby on 127.0.0.1:38425'}
        </div>
        <div style="display:flex;gap:6px;">
          <button id="act-toggle-perm" class="btn-secondary" style="flex:1;height:32px;">${permGranted ? 'Revoke Screen Permission' : 'Grant Screen Permission'}</button>
          <button id="act-quit-app" class="btn-secondary" style="height:32px;border-color:rgba(251,113,133,0.45);color:#fecdd3;">Quit App</button>
        </div>
      </div>
    `;
  }

  function renderPanel() {
    if (!state.panelOpen) {
      panelEl.classList.remove('open');
      panelEl.innerHTML = '';
      syncMousePassThrough(false);
      return;
    }

    const activeEl = document.activeElement;
    const preserveFenValue = activeEl && activeEl.id === 'manual-fen-input' ? activeEl.value : null;

    panelEl.classList.add('open');
    clampPositions();

    panelEl.innerHTML = `
      <div class="panel-header" id="brawl-panel-drag">
        <div class="brand-group">
          <span class="brand-dot"></span>
          <span class="brand-title">BRAWL</span>
          <span class="status-pill ${statusBadgeClass()}">${statusBadgeLabel()}</span>
        </div>
        <div class="header-actions">
          <button id="act-minimize" class="icon-btn" title="Minimize to Floating Logo">—</button>
          <button id="act-close-disable" class="icon-btn danger" title="Stop Scan &amp; Disable BRAWL">×</button>
        </div>
      </div>

      <div class="panel-tabs">
        <button class="tab-btn ${state.activeTab === 'analysis' ? 'active' : ''}" data-tab="analysis">Analysis</button>
        <button class="tab-btn ${state.activeTab === 'settings' ? 'active' : ''}" data-tab="settings">Engine &amp; Settings</button>
      </div>

      <div class="panel-body">
        ${state.activeTab === 'analysis' ? renderAnalysisTab() : renderSettingsTab()}
      </div>

      <div class="resize-handle" id="brawl-resize-handle" title="Resize Panel">
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
          <path d="M9 1L1 9M9 5L5 9" stroke="#94A3B8" stroke-width="1.4" stroke-linecap="round"/>
        </svg>
      </div>
    `;

    bindPanelEvents();
    if (preserveFenValue !== null) {
      const fenInput = document.getElementById('manual-fen-input');
      if (fenInput) {
        fenInput.value = preserveFenValue;
        fenInput.focus();
      }
    }
  }

  function bindPanelEvents() {
    const hdr = document.getElementById('brawl-panel-drag');
    if (hdr) {
      hdr.onpointerdown = (e) => {
        if (e.button !== 0 || e.target.closest('button')) return;
        e.preventDefault();
        panelDrag = {
          pointerId: e.pointerId,
          sx: e.clientX,
          sy: e.clientY,
          ox: state.panelPos.x,
          oy: state.panelPos.y,
        };
        syncMousePassThrough(true);
      };
    }

    const resizer = document.getElementById('brawl-resize-handle');
    if (resizer) {
      resizer.onpointerdown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        panelResize = {
          pointerId: e.pointerId,
          sx: e.clientX,
          sy: e.clientY,
          ow: state.panelSize.width,
          oh: state.panelSize.height,
        };
        syncMousePassThrough(true);
      };
    }

    document.getElementById('act-minimize').onclick = () => {
      state.panelOpen = false;
      api.saveSettings({ panelOpen: false });
      renderPanel();
    };

    document.getElementById('act-close-disable').onclick = () => {
      disableAndHideBrawl();
    };

    panelEl.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.onclick = () => {
        state.activeTab = btn.getAttribute('data-tab');
        renderPanel();
      };
    });

    if (state.activeTab === 'analysis') {
      panelEl.querySelectorAll('[data-wp]').forEach((btn) => {
        btn.onclick = () => {
          state.whichPlay = btn.getAttribute('data-wp');
          state.lastSig = '';
          api.saveSettings({ whichPlay: state.whichPlay });
          if (state.currentFen) {
            const parts = state.currentFen.split(/\s+/);
            if (parts.length >= 4 && state.whichPlay !== 'auto') {
              parts[1] = state.whichPlay;
              analyzeValidFen(parts.join(' '), true);
            } else {
              analyzeValidFen(state.currentFen, true);
            }
          } else {
            renderPanel();
          }
        };
      });

      document.getElementById('act-scan-toggle').onclick = () => {
        if (state.scanning) stopScanningLoop();
        else startScanningLoop();
      };

      document.getElementById('act-analyze-once').onclick = async () => {
        if (!ensureConsent()) return;
        await performOneScanCycle(true);
      };

      const copyBtn = document.getElementById('act-copy-fen');
      if (copyBtn) {
        copyBtn.onclick = () => {
          if (state.currentFen && navigator.clipboard) {
            navigator.clipboard.writeText(state.currentFen).catch(() => {});
            showToast('<span class="toast-eval">FEN copied</span>', 1600);
          }
        };
      }

      const fenInput = document.getElementById('manual-fen-input');
      if (fenInput) {
        fenInput.oninput = () => {
          state.manualFenInput = fenInput.value;
          state.fenValidationError = null;
        };
        fenInput.onkeydown = (e) => {
          if (e.key === 'Enter') {
            document.getElementById('act-eval-fen').click();
          }
        };
      }

      document.getElementById('act-eval-fen').onclick = () => {
        const raw = (document.getElementById('manual-fen-input')?.value || '').trim();
        state.manualFenInput = raw;
        const v = api.validateFenSync(raw);
        if (!v.valid) {
          state.fenValidationError = v.reason || 'Invalid FEN string.';
          renderPanel();
          return;
        }
        state.fenValidationError = null;
        state.recognitionSource = 'Manual FEN';
        state.boardRect = null;
        state.confidence = 100;
        state.turn = v.turn;
        state.legalMovesCount = v.legalMovesCount;
        state.currentFen = v.fen;
        analyzeValidFen(v.fen, true);
      };
    } else {
      document.getElementById('set-bot').onchange = (e) => {
        state.botId = e.target.value;
        api.saveSettings({ botId: state.botId });
        if (state.currentFen) analyzeValidFen(state.currentFen, true);
        else renderPanel();
      };

      document.getElementById('set-personality').onchange = (e) => {
        state.personality = e.target.value;
        api.saveSettings({ personality: state.personality });
        if (state.currentFen) analyzeValidFen(state.currentFen, true);
        else renderPanel();
      };

      document.getElementById('set-timeloop').onchange = (e) => {
        state.timeLoopMs = Number(e.target.value) || 1000;
        api.saveSettings({ timeLoopMs: state.timeLoopMs });
        if (state.scanning) {
          scheduleNextScan();
        }
      };

      document.getElementById('set-shortcut').onchange = async (e) => {
        const nextAccel = e.target.value;
        const res = await api.updateGlobalShortcut(nextAccel);
        state.globalShortcut = res.accelerator || nextAccel;
        state.shortcutFeedback = res.ok ? 'Shortcut updated.' : res.error;
        renderPanel();
      };

      document.getElementById('set-opacity').oninput = (e) => {
        state.overlayOpacity = clamp(Number(e.target.value) / 100, 0.25, 1);
        renderBoardOverlay();
      };
      document.getElementById('set-opacity').onchange = () => {
        api.saveSettings({ overlayOpacity: state.overlayOpacity });
        renderPanel();
      };

      document.getElementById('set-overlay-enabled').onchange = (e) => {
        state.overlayEnabled = e.target.checked;
        api.saveSettings({ overlayEnabled: state.overlayEnabled });
        renderBoardOverlay();
      };

      document.getElementById('set-mini-toast').onchange = (e) => {
        state.showMiniToast = e.target.checked;
        api.saveSettings({ showMiniToast: state.showMiniToast });
      };

      document.getElementById('set-strict-fairplay').onchange = (e) => {
        state.strictFairPlay = e.target.checked;
        api.saveSettings({ strictFairPlay: state.strictFairPlay });
      };

      document.getElementById('act-toggle-perm').onclick = () => {
        const hasPerm = state.permissions.screenVisionGranted && state.permissions.fairPlayAccepted;
        if (hasPerm) {
          stopScanningLoop();
          state.permissions = { screenVisionGranted: false, fairPlayAccepted: false, grantedAt: null };
          api.saveSettings({ permissions: state.permissions });
          renderPanel();
        } else {
          state.permissionModalOpen = true;
          renderPermissionModal();
        }
      };

      document.getElementById('act-quit-app').onclick = () => {
        api.quitApp();
      };
    }
  }

  function ensureConsent() {
    if (state.permissions.screenVisionGranted && state.permissions.fairPlayAccepted) {
      return true;
    }
    state.permissionModalOpen = true;
    renderPermissionModal();
    syncMousePassThrough(true);
    return false;
  }

  async function analyzeValidFen(fen, force) {
    const seq = ++scanSeq;
    const fpCheck = fairPlay.evaluateFairPlay({
      permissions:
        state.recognitionSource === 'Manual FEN'
          ? { screenVisionGranted: true, fairPlayAccepted: true }
          : state.permissions,
      bridgeBoard: state.bridgeBoard,
      strictFairPlay: state.strictFairPlay,
    });

    if (fpCheck.locked) {
      state.phase = 'locked';
      state.analyzing = false;
      state.suggestion = null;
      state.statusMessage = fpCheck.reason;
      updateOrbVisual();
      renderBoardOverlay();
      if (state.panelOpen) renderPanel();
      return;
    }

    const sig = `${fen}|${state.botId}|${state.personality}`;
    if (!force && sig === state.lastSig && state.suggestion) return;
    state.lastSig = sig;
    state.analyzing = true;
    updateOrbVisual();
    if (state.panelOpen) renderPanel();

    try {
      const res = await api.analyzeFen({
        fen,
        botId: state.botId,
        personality: state.personality,
        multiPv: state.multiPv,
        movetimeMs: clamp(state.timeLoopMs - 120, 260, 2500),
      });

      if (seq !== scanSeq) return;
      state.analyzing = false;

      if (res && res.valid) {
        state.suggestion = res;
        state.phase = 'ready';
        state.legalMovesCount = res.legalMovesCount ?? state.legalMovesCount;
        state.statusMessage = res.bestMoveSan ? `Best: ${res.bestMoveSan} (${res.evalLabel})` : 'Game finished';

        if (!state.panelOpen && state.showMiniToast && res.bestMoveSan) {
          const toastKey = `${fen}|${res.bestMoveUci}|${state.botId}`;
          if (toastKey !== state.lastToastKey) {
            state.lastToastKey = toastKey;
            showToast(
              `<span class="toast-san">${escHtml(res.bestMoveSan)}</span>` +
                `<span class="toast-sq">${escHtml(res.from || '')}→${escHtml(res.to || '')}</span>` +
                `<span class="toast-eval">${escHtml(res.evalLabel || '0.00')}</span>`,
              2700
            );
          }
        }
      } else if (!res?.cancelled) {
        state.phase = 'error';
        state.statusMessage = res?.error || 'Could not evaluate position.';
      }
    } catch (err) {
      if (seq !== scanSeq) return;
      state.analyzing = false;
      state.phase = 'error';
      state.statusMessage = err?.message || 'Engine error.';
    }

    updateOrbVisual();
    renderBoardOverlay();
    if (state.panelOpen) renderPanel();
  }

  function runScreenDetectionFromCapture(cap) {
    return new Promise((resolve) => {
      if (!cap || !cap.dataUrl) {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const targetW = Math.min(960, img.width);
        const targetH = Math.round((img.height / img.width) * targetW);
        offscreen.width = targetW;
        offscreen.height = targetH;
        offCtx.drawImage(img, 0, 0, targetW, targetH);

        const detected = screenVision.detectBoardFromCanvas(
          offscreen,
          window.innerWidth,
          window.innerHeight,
          {
            whichPlay: state.whichPlay,
            validateChessPosition: api.validateFenSync,
            visualGridToFen: api.visualGridToFen,
          }
        );
        resolve(detected);
      };
      img.onerror = () => resolve(null);
      img.src = cap.dataUrl;
    });
  }

  async function performOneScanCycle(isManualSingleShot) {
    const fpCheck = fairPlay.evaluateFairPlay({
      permissions: state.permissions,
      bridgeBoard: state.bridgeBoard,
      strictFairPlay: state.strictFairPlay,
    });

    if (fpCheck.needsPermission) {
      state.phase = 'needs_permission';
      state.statusMessage = fpCheck.reason;
      stopScanningLoop();
      ensureConsent();
      return;
    }

    if (fpCheck.locked) {
      state.phase = 'locked';
      state.suggestion = null;
      state.statusMessage = fpCheck.reason;
      updateOrbVisual();
      renderBoardOverlay();
      if (state.panelOpen) renderPanel();
      return;
    }

    try {
      const cap = await api.captureScreen();
      const visual = await runScreenDetectionFromCapture(cap);

      // Prefer Extension DOM FEN when present & valid, while pairing with Screen Vision board rect for crisp desktop alignment
      if (state.bridgeBoard && state.bridgeBoard.fen) {
        let fen = state.bridgeBoard.fen;
        const parts = fen.split(/\s+/);
        if (parts.length >= 4 && state.whichPlay !== 'auto') {
          parts[1] = state.whichPlay;
          fen = parts.join(' ');
        }
        const v = api.validateFenSync(fen);
        if (v.valid) {
          state.recognitionSource = visual && visual.found ? 'Extension DOM + Vision' : 'Extension DOM';
          state.boardRect = visual && visual.rect ? visual.rect : null;
          state.orientation = state.bridgeBoard.orientation || 'w';
          state.turn = v.turn;
          state.legalMovesCount = v.legalMovesCount;
          state.confidence = 99;
          state.currentFen = v.fen;
          state.manualFenInput = '';
          renderBoardOverlay();
          await analyzeValidFen(v.fen, isManualSingleShot);
          return;
        }
      }

      if (!visual || !visual.found || !visual.fen) {
        state.boardRect = visual && visual.rect ? visual.rect : null;
        state.phase = 'not_found';
        state.recognitionSource = visual && visual.found ? 'Screen Vision (Uncertain)' : 'Screen Vision';
        state.confidence = visual ? visual.confidence : 0;
        state.suggestion = null;
        state.lastSig = '';
        state.statusMessage = (visual && visual.reason) || 'No unobstructed chessboard found on display.';
        updateOrbVisual();
        renderBoardOverlay();
        if (!state.panelOpen && state.scanning && !holdFeedbackText) {
          showToast('<span class="toast-eval" style="color:#e9d5ff;letter-spacing:0.1em;">BOARD NOT FOUND</span>', 1600);
        }
        if (state.panelOpen) renderPanel();
        return;
      }

      state.recognitionSource = 'Screen Vision';
      state.boardRect = visual.rect;
      state.orientation = visual.orientation;
      state.turn = visual.turn;
      state.legalMovesCount = visual.legalMovesCount;
      state.confidence = visual.confidence;
      state.currentFen = visual.fen;
      state.manualFenInput = '';
      renderBoardOverlay();
      await analyzeValidFen(visual.fen, isManualSingleShot);
    } catch (err) {
      state.phase = 'error';
      state.statusMessage = err?.message || 'Screen scan failed.';
      updateOrbVisual();
      if (state.panelOpen) renderPanel();
    }
  }

  function scheduleNextScan() {
    if (scanTimerId) {
      clearTimeout(scanTimerId);
      scanTimerId = null;
    }
    if (!state.scanning || !state.active) return;
    scanTimerId = setTimeout(async () => {
      if (!state.scanning || !state.active) return;
      await performOneScanCycle(false);
      scheduleNextScan();
    }, state.timeLoopMs);
  }

  function startScanningLoop() {
    if (!ensureConsent()) return;
    if (scanTimerId) {
      clearTimeout(scanTimerId);
      scanTimerId = null;
    }
    state.scanning = true;
    state.phase = 'scanning';
    state.statusMessage = 'Scanning active display for a chessboard...';
    api.saveSettings({ scanning: true });
    updateOrbVisual();
    renderBoardOverlay();
    if (state.panelOpen) renderPanel();

    performOneScanCycle(false).then(() => {
      scheduleNextScan();
    });
  }

  function stopScanningLoop() {
    if (scanTimerId) {
      clearTimeout(scanTimerId);
      scanTimerId = null;
    }
    scanSeq += 1;
    api.stopAnalysis();
    state.scanning = false;
    state.analyzing = false;
    state.lastSig = '';
    if (state.phase === 'scanning' || state.phase === 'not_found') {
      state.phase = state.suggestion ? 'ready' : 'standby';
    }
    api.saveSettings({ scanning: false });
    updateOrbVisual();
    renderBoardOverlay();
    if (state.panelOpen) renderPanel();
  }

  function disableAndHideBrawl() {
    stopScanningLoop();
    state.active = false;
    state.panelOpen = false;
    state.permissionModalOpen = false;
    state.boardRect = null;
    state.suggestion = null;
    hideToast();
    renderBoardOverlay();
    renderPermissionModal();
    renderPanel();
    api.suspendEngine();
    api.deactivateWindow();
  }

  // Orb Drag + Click + 5s Hold-to-Disable
  function cancelHold() {
    if (holdTimerId) {
      clearInterval(holdTimerId);
      holdTimerId = null;
    }
    holdCircle.style.strokeDashoffset = String(HOLD_RING_CIRC);
    if (holdFeedbackText) {
      holdFeedbackText = '';
      hideToast();
    }
  }

  orbEl.oncontextmenu = (e) => e.preventDefault();

  orbEl.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      orbEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    orbDrag = {
      pointerId: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      ox: state.orbPos.x,
      oy: state.orbPos.y,
      moved: false,
      startedAt: Date.now(),
    };
    syncMousePassThrough(true);

    holdTimerId = setInterval(() => {
      if (!orbDrag || orbDrag.moved) return;
      const elapsed = Date.now() - orbDrag.startedAt;
      if (elapsed < 260) return;
      const pct = Math.min(1, elapsed / HOLD_MS);
      holdCircle.style.strokeDashoffset = String(HOLD_RING_CIRC * (1 - pct));
      const secsLeft = Math.max(1, Math.ceil((1 - pct) * 5));
      holdFeedbackText = `Hold to disable (${secsLeft}s)`;
      showToast(`<span style="color:#fda4af;">${escHtml(holdFeedbackText)}</span>`, 0);
      if (pct >= 1) {
        orbDrag = null;
        cancelHold();
        disableAndHideBrawl();
      }
    }, 32);
  };

  window.addEventListener('pointermove', (e) => {
    if (orbDrag && orbDrag.pointerId === e.pointerId) {
      const dx = e.clientX - orbDrag.sx;
      const dy = e.clientY - orbDrag.sy;
      if (!orbDrag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
        orbDrag.moved = true;
        cancelHold();
      }
      if (orbDrag.moved) {
        state.orbPos.x = orbDrag.ox + dx;
        state.orbPos.y = orbDrag.oy + dy;
        clampPositions();
      }
      return;
    }

    if (panelDrag && panelDrag.pointerId === e.pointerId) {
      state.panelPos.x = panelDrag.ox + (e.clientX - panelDrag.sx);
      state.panelPos.y = panelDrag.oy + (e.clientY - panelDrag.sy);
      clampPositions();
      return;
    }

    if (panelResize && panelResize.pointerId === e.pointerId) {
      state.panelSize.width = clamp(panelResize.ow + (e.clientX - panelResize.sx), 320, Math.min(560, window.innerWidth - 24));
      state.panelSize.height = clamp(panelResize.oh + (e.clientY - panelResize.sy), 380, Math.min(780, window.innerHeight - 24));
      clampPositions();
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (orbDrag && orbDrag.pointerId === e.pointerId) {
      const moved = orbDrag.moved;
      orbDrag = null;
      cancelHold();
      if (moved) {
        api.saveSettings({ orbPos: state.orbPos });
      } else {
        state.panelOpen = !state.panelOpen;
        api.saveSettings({ panelOpen: state.panelOpen });
        renderPanel();
      }
      syncMousePassThrough(isTargetInteractive(e.target));
    }

    if (panelDrag && panelDrag.pointerId === e.pointerId) {
      panelDrag = null;
      api.saveSettings({ panelPos: state.panelPos });
      syncMousePassThrough(isTargetInteractive(e.target));
    }

    if (panelResize && panelResize.pointerId === e.pointerId) {
      panelResize = null;
      api.saveSettings({ panelSize: state.panelSize });
      syncMousePassThrough(isTargetInteractive(e.target));
    }
  });

  toastEl.onclick = () => {
    state.panelOpen = true;
    hideToast();
    api.saveSettings({ panelOpen: true });
    renderPanel();
  };

  // Main Process Event Listeners
  api.onRestore((payload) => {
    state.active = true;
    if (payload && payload.openPanel) {
      state.panelOpen = true;
    }
    clampPositions();
    updateOrbVisual();
    renderPanel();
  });

  api.onOpenPanel(() => {
    state.active = true;
    state.panelOpen = !state.panelOpen;
    api.saveSettings({ panelOpen: state.panelOpen });
    renderPanel();
  });

  api.onToggleScan(() => {
    state.active = true;
    if (state.scanning) stopScanningLoop();
    else startScanningLoop();
  });

  api.onShortcutToggleActive(() => {
    if (!state.active) {
      state.active = true;
      state.panelOpen = true;
      api.showWindow();
      renderPanel();
    } else if (!state.panelOpen) {
      state.panelOpen = true;
      api.saveSettings({ panelOpen: true });
      renderPanel();
    } else {
      disableAndHideBrawl();
    }
  });

  api.onDeactivate(() => {
    stopScanningLoop();
    state.active = false;
    state.panelOpen = false;
    state.permissionModalOpen = false;
    hideToast();
    renderBoardOverlay();
    renderPermissionModal();
    renderPanel();
  });

  api.onBridgeUpdate((payload) => {
    state.bridgeBoard = payload?.board || null;
    state.bridgeStatus = payload?.status || null;
    if (state.bridgeBoard && state.bridgeBoard.isLivePvpLocked) {
      state.phase = 'locked';
      state.suggestion = null;
      state.statusMessage = state.bridgeBoard.fairPlayReason || 'Live competitive PvP paused under Fair-Play.';
      updateOrbVisual();
      renderBoardOverlay();
      if (state.panelOpen) renderPanel();
    }
  });

  api.onDisplayChanged(() => {
    clampPositions();
    renderBoardOverlay();
  });

  window.addEventListener('resize', () => {
    clampPositions();
  });

  // Initialize from persistent settings & local Stockfish catalog
  Promise.all([api.loadSettings(), api.getBots(), api.getBridgeState()]).then(
    ([saved, botData, bridgeData]) => {
      if (saved) {
        Object.assign(state, {
          ...saved,
          orbPos: saved.orbPos || state.orbPos,
          panelPos: saved.panelPos || null,
          panelSize: saved.panelSize || state.panelSize,
          permissions: saved.permissions || state.permissions,
        });
      }
      if (botData && Array.isArray(botData.bots) && botData.bots.length > 0) {
        botsCatalog = botData.bots;
        if (!botsCatalog.some((b) => b.id === state.botId)) {
          state.botId = botsCatalog[0].id;
        }
      }
      if (botData && botData.engine) {
        engineStatus = botData.engine;
      }
      if (bridgeData) {
        state.bridgeBoard = bridgeData.board || null;
        state.bridgeStatus = bridgeData.status || null;
      }

      clampPositions();
      updateOrbVisual();
      if (state.panelOpen) renderPanel();
      if (state.scanning && state.permissions.screenVisionGranted && state.permissions.fairPlayAccepted) {
        startScanningLoop();
      } else {
        state.scanning = false;
      }
    }
  );
})();
