(function () {
  'use strict';

  var HOST_ID = 'nexus-brawl-ext-root';
  var LONG_PRESS_MS = 5000;
  var RING_DELAY_MS = 240;
  var RING_R = 23;
  var RING_C = 2 * Math.PI * RING_R;

  var PERSONALITY_CYCLE = [
    { id: 'balanced', label: 'Balanced' },
    { id: 'aggressive', label: 'Aggressive' },
    { id: 'tactical', label: 'Tactical' },
    { id: 'positional', label: 'Positional' },
    { id: 'defensive', label: 'Defensive' },
    { id: 'endgame_specialist', label: 'Endgame Specialist' },
  ];

  var TIME_CLASSES = [
    { id: 'ultrabullet', label: '<30s' },
    { id: 'bullet', label: 'Bullet' },
    { id: 'blitz', label: 'Blitz' },
    { id: 'rapid', label: 'Rapid' },
    { id: 'classical', label: 'Classical' },
  ];

  var BUDGET_PRESETS = [250, 500, 750, 1000, 2000];

  var shadowRoot = null;
  var rootHost = null;
  var currentSettings = {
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

  var scanPhase = 'idle'; // 'idle' | 'discovered' | 'scanning' | 'ready' | 'locked_pvp'
  var confirmedBoardEl = null;
  var dismissedBoardEl = null;
  var lastFen = null;
  var lastSuggestion = null;
  var activeDrawer = 'none'; // 'none' | 'bot' | 'time' | 'settings'
  var analyzing = false;

  var domObserver = null;
  var resizeObserver = null;
  var globalListenersBound = false;
  var dragRef = null;
  var panelDragRef = null;
  var holdRafId = null;
  var holdProgress = 0;
  var scanTimerId = null;
  var renderRafId = null;

  function getShadowStyles() {
    return `
      :host { all: initial; }
      * { box-sizing: border-box; font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif; }
      .nb-btn {
        position: fixed;
        width: 52px;
        height: 52px;
        border-radius: 15px;
        border: 1.5px solid rgba(168, 85, 247, 0.72);
        background: rgba(10, 13, 24, 0.96);
        box-shadow: 0 0 24px -2px rgba(139, 92, 246, 0.72);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: grab;
        pointer-events: auto;
        transition: transform 150ms ease;
      }
      .nb-btn:hover { transform: scale(1.05); }
      .nb-hold-tip {
        position: fixed;
        padding: 5px 10px;
        border-radius: 8px;
        border: 1px solid rgba(251, 113, 133, 0.45);
        background: rgba(10, 13, 24, 0.96);
        color: #fecdd3;
        font-size: 11px;
        font-weight: 600;
        white-space: nowrap;
        pointer-events: none;
      }
      .nb-notice {
        position: fixed;
        width: 264px;
        border-radius: 14px;
        border: 1px solid rgba(168, 85, 247, 0.45);
        background: rgba(10, 13, 24, 0.96);
        color: #f8fafc;
        padding: 12px;
        box-shadow: 0 18px 40px -12px rgba(124, 58, 237, 0.65);
        pointer-events: auto;
        font-size: 12px;
      }
      .nb-panel {
        position: fixed;
        width: 348px;
        border-radius: 16px;
        border: 1px solid rgba(168, 85, 247, 0.42);
        background: rgba(10, 13, 24, 0.96);
        color: #f8fafc;
        box-shadow: 0 20px 54px -14px rgba(124, 58, 237, 0.68);
        pointer-events: auto;
        overflow: hidden;
      }
      .nb-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 9px 12px;
        background: #070a12;
        border-bottom: 1px solid rgba(255,255,255,0.1);
        cursor: move;
        font-size: 12px;
        font-weight: 700;
      }
      .nb-body {
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        max-height: 75vh;
        overflow-y: auto;
      }
      .nb-grid {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 6px;
      }
      .nb-feat-btn {
        border: 1px solid rgba(255,255,255,0.12);
        background: #070a12;
        color: #cbd5e1;
        border-radius: 10px;
        padding: 8px 4px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        text-align: center;
      }
      .nb-feat-btn:hover { border-color: rgba(168,85,247,0.5); color: #fff; }
      .nb-feat-btn.active {
        border-color: #a855f7;
        background: rgba(124, 58, 237, 0.3);
        color: #fff;
      }
      .nb-primary-btn {
        border: 0;
        background: #7c3aed;
        color: #fff;
        border-radius: 9px;
        padding: 7px 11px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
      }
      .nb-primary-btn:hover { background: #6d28d9; }
      .nb-sec-btn {
        border: 1px solid rgba(255,255,255,0.15);
        background: rgba(255,255,255,0.06);
        color: #e2e8f0;
        border-radius: 9px;
        padding: 6px 10px;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
      }
      .nb-sec-btn:hover { border-color: rgba(168,85,247,0.55); color: #fff; }
      .nb-overlay-svg {
        position: fixed;
        pointer-events: none;
        z-index: 2147483644;
      }
      .nb-drawer {
        border-top: 1px solid rgba(255,255,255,0.1);
        padding-top: 9px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .nb-drawer-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 5px;
      }
      .nb-meta {
        font-size: 11px;
        color: #94a3b8;
        display: flex;
        justify-content: space-between;
        gap: 8px;
        font-variant-numeric: tabular-nums;
      }
    `;
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function detectFairPlayState() {
    var hasLiveClock = Boolean(
      document.querySelector('.clock-time-monospace, .rclock-top .time, [data-clock]')
    );
    return window.NexusBrawlFairPlay.classifyPageFairPlay(window.location.href, hasLiveClock);
  }

  function extractBoardElement() {
    var cc = document.querySelector('wc-chess-board, chess-board');
    if (cc) {
      var r1 = cc.getBoundingClientRect();
      if (r1.width >= 120 && r1.height >= 120) return { el: cc, platform: 'chesscom', label: 'Chess.com Board' };
    }
    var cg = document.querySelector('cg-board');
    if (cg) {
      var r2 = cg.getBoundingClientRect();
      if (r2.width >= 120 && r2.height >= 120) return { el: cg, platform: 'lichess', label: 'Lichess Board' };
    }
    var nx = document.querySelector('[data-nexus-board="true"]:not([data-brawl-internal="true"])');
    if (nx) {
      var r3 = nx.getBoundingClientRect();
      if (r3.width >= 120 && r3.height >= 120) return { el: nx, platform: 'nexus', label: 'NEXUS Board' };
    }
    var gen = document.querySelector('[data-chess-board="true"], [data-fen]');
    if (gen) {
      var r4 = gen.getBoundingClientRect();
      if (r4.width >= 120 && r4.height >= 120) return { el: gen, platform: 'web', label: 'Detected Chessboard' };
    }
    return null;
  }

  function parseChessComPieceDom(boardEl) {
    var nodes = boardEl.querySelectorAll('.piece');
    if (!nodes || nodes.length < 2) return null;
    var grid = [];
    for (var r = 0; r < 8; r++) grid.push([null, null, null, null, null, null, null, null]);
    var matched = 0;
    for (var i = 0; i < nodes.length; i++) {
      var cls = nodes[i].className || '';
      var pm = cls.match(/\b([wb])([pnbrqk])\b/);
      var sm = cls.match(/\bsquare-(\d)(\d)\b/);
      if (!pm || !sm) continue;
      var file = parseInt(sm[1], 10) - 1;
      var rank = parseInt(sm[2], 10) - 1;
      if (file < 0 || file > 7 || rank < 0 || rank > 7) continue;
      grid[7 - rank][file] = pm[1] === 'w' ? pm[2].toUpperCase() : pm[2];
      matched++;
    }
    if (matched < 2) return null;
    var ranks = [];
    for (var row = 0; row < 8; row++) {
      var empty = 0;
      var line = '';
      for (var col = 0; col < 8; col++) {
        var cell = grid[row][col];
        if (!cell) empty++;
        else {
          if (empty > 0) {
            line += String(empty);
            empty = 0;
          }
          line += cell;
        }
      }
      if (empty > 0) line += String(empty);
      ranks.push(line);
    }
    return ranks.join('/') + ' ' + inferActiveTurn(boardEl) + ' - - 0 1';
  }

  function inferActiveTurn(boardEl) {
    var orientation = boardEl.classList.contains('flipped') || boardEl.getAttribute('data-orientation') === 'b' ? 'b' : 'w';
    var turnAttr = boardEl.getAttribute('data-turn') || boardEl.getAttribute('turn');
    if (turnAttr === 'w' || turnAttr === 'b') return turnAttr;
    var bottomTurn = document.querySelector('.clock-bottom.clock-player-turn, .rclock-bottom.running');
    if (bottomTurn) return orientation;
    var topTurn = document.querySelector('.clock-top.clock-player-turn, .rclock-top.running');
    if (topTurn) return orientation === 'w' ? 'b' : 'w';
    return orientation;
  }

  function parseBoardPosition(info) {
    if (!info || !info.el) return null;
    var el = info.el;
    var orientation =
      el.classList.contains('flipped') ||
      el.getAttribute('data-orientation') === 'b' ||
      Boolean(el.closest('.orientation-black'))
        ? 'b'
        : 'w';

    var fenAttr = el.getAttribute('fen') || el.getAttribute('data-fen');
    if (fenAttr && fenAttr.split(' ').length >= 4) {
      return { fen: fenAttr.trim(), orientation: orientation };
    }
    if (info.platform === 'chesscom') {
      var ccFen = parseChessComPieceDom(el);
      if (ccFen) return { fen: ccFen, orientation: orientation };
    }
    return null;
  }

  function buildRealBoardOverlaySvg(rect, orientation, phase, uci) {
    if (!rect || rect.width < 120 || rect.height < 120) return '';
    if (!currentSettings.overlayEnabled || !currentSettings.overlayDisplayGranted) return '';

    if (phase === 'discovered') {
      return (
        '<svg class="nb-overlay-svg" viewBox="0 0 800 800" style="left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;">' +
        '<path d="M8 68 V8 H68 M732 8 H792 V68 M8 732 V792 H68 M732 792 H792 V732" fill="none" stroke="#C084FC" stroke-width="8" stroke-linecap="round"/>' +
        '</svg>'
      );
    }

    if (phase === 'scanning') {
      return (
        '<svg class="nb-overlay-svg" viewBox="0 0 800 800" style="left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;">' +
        '<rect x="2" y="2" width="796" height="796" fill="rgba(139,92,246,0.12)" stroke="#C084FC" stroke-width="5"/>' +
        '<rect x="0" y="0" width="800" height="84" fill="rgba(216,180,254,0.35)"><animate attributeName="y" values="-80;780;-80" dur="1.1s" repeatCount="indefinite"/></rect>' +
        '</svg>'
      );
    }

    if (phase !== 'ready' || !uci || uci.length < 4) return '';
    var files = 'abcdefgh';
    var fc = files.indexOf(uci[0]);
    var fr = 8 - Number(uci[1]);
    var tc = files.indexOf(uci[2]);
    var tr = 8 - Number(uci[3]);
    if (fc < 0 || tc < 0 || fr < 0 || fr > 7 || tr < 0 || tr > 7) return '';

    var vx1 = (orientation === 'b' ? 7 - fc : fc) * 100;
    var vy1 = (orientation === 'b' ? 7 - fr : fr) * 100;
    var vx2 = (orientation === 'b' ? 7 - tc : tc) * 100;
    var vy2 = (orientation === 'b' ? 7 - tr : tr) * 100;

    var mode = currentSettings.highlightMode || 'best_move';
    var showDest = mode === 'best_move' || mode === 'analysis';

    return (
      '<svg class="nb-overlay-svg" viewBox="0 0 800 800" style="left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;opacity:' + currentSettings.overlayOpacity + ';">' +
      '<rect x="' + (vx1 + 2) + '" y="' + (vy1 + 2) + '" width="96" height="96" rx="10" fill="rgba(168,85,247,' + (mode === 'which_piece' ? '0.42' : '0.26') + ')" stroke="#E9D5FF" stroke-width="' + (mode === 'which_piece' ? '4.5' : '3') + '" />' +
      (showDest
        ? '<rect x="' + (vx2 + 2) + '" y="' + (vy2 + 2) + '" width="96" height="96" rx="10" fill="rgba(147,51,234,0.44)" stroke="#E9D5FF" stroke-width="4" />'
        : '') +
      (showDest && currentSettings.overlayArrow
        ? '<line x1="' + (vx1 + 50) + '" y1="' + (vy1 + 50) + '" x2="' + (vx2 + 50) + '" y2="' + (vy2 + 50) + '" stroke="#C084FC" stroke-width="12" stroke-linecap="round" opacity="0.88" />'
        : '') +
      '</svg>'
    );
  }

  function cancelHoldTimer() {
    if (holdRafId !== null) {
      cancelAnimationFrame(holdRafId);
      holdRafId = null;
    }
    holdProgress = 0;
  }

  function ensureMounted() {
    if (rootHost && shadowRoot) return;
    rootHost = document.createElement('div');
    rootHost.id = HOST_ID;
    shadowRoot = rootHost.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(rootHost);
    bindGlobalWindowListeners();
  }

  function teardownAll() {
    cancelHoldTimer();
    if (scanTimerId !== null) {
      clearTimeout(scanTimerId);
      scanTimerId = null;
    }
    if (renderRafId !== null) {
      cancelAnimationFrame(renderRafId);
      renderRafId = null;
    }
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    unbindGlobalWindowListeners();
    if (rootHost && rootHost.parentNode) {
      rootHost.parentNode.removeChild(rootHost);
    }
    rootHost = null;
    shadowRoot = null;
    confirmedBoardEl = null;
    dismissedBoardEl = null;
    lastFen = null;
    lastSuggestion = null;
    scanPhase = 'idle';
    analyzing = false;
  }

  function savePatch(patch) {
    currentSettings = { ...currentSettings, ...patch };
    chrome.runtime.sendMessage({ type: 'BRAWL_SET_SETTINGS', patch: patch }, function () {});
  }

  function requestSuggestionForFen(fen) {
    if (!fen) return;
    lastFen = fen;
    analyzing = true;
    chrome.runtime.sendMessage(
      {
        type: 'BRAWL_SUGGEST',
        fen: fen,
        botId: currentSettings.botId,
        personality: currentSettings.personality,
        movetimeMs: currentSettings.responseBudgetMs,
      },
      function (resp) {
        analyzing = false;
        if (resp && resp.ok && resp.data) {
          lastSuggestion = { fen: fen, ...resp.data };
        }
        scheduleRender();
      }
    );
  }

  function scheduleRender() {
    if (renderRafId !== null) return;
    renderRafId = requestAnimationFrame(function () {
      renderRafId = null;
      render();
    });
  }

  function render() {
    if (!currentSettings.active) {
      teardownAll();
      return;
    }
    ensureMounted();
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var btnX = clamp(currentSettings.buttonPos ? currentSettings.buttonPos.x : vw - 76, 12, vw - 64);
    var btnY = clamp(currentSettings.buttonPos ? currentSettings.buttonPos.y : vh - 78, 12, vh - 64);

    var fairPlay = detectFairPlayState();
    var boardMatch = currentSettings.screenReadingGranted ? extractBoardElement() : null;
    var parsed = boardMatch ? parseBoardPosition(boardMatch) : null;

    if (!currentSettings.screenReadingGranted) {
      scanPhase = 'idle';
    } else if (!boardMatch || !parsed) {
      scanPhase = 'idle';
      confirmedBoardEl = null;
    } else if (fairPlay.isLivePvpLocked) {
      scanPhase = 'locked_pvp';
    } else if (confirmedBoardEl === boardMatch.el) {
      if (scanPhase !== 'scanning') scanPhase = 'ready';
      if (parsed.fen !== lastFen) {
        requestSuggestionForFen(parsed.fen);
      }
    } else if (dismissedBoardEl !== boardMatch.el) {
      scanPhase = 'discovered';
    } else {
      scanPhase = 'idle';
    }

    var overlayHtml = '';
    if (boardMatch && !fairPlay.isLivePvpLocked) {
      var rect = boardMatch.el.getBoundingClientRect();
      overlayHtml = buildRealBoardOverlaySvg(
        rect,
        parsed ? parsed.orientation : 'w',
        scanPhase,
        lastSuggestion && parsed && lastSuggestion.fen === parsed.fen ? lastSuggestion.bestMoveUci : null
      );
    }

    var noticeLeft = btnX > vw * 0.45 ? btnX - 276 : btnX + 64;
    var noticeTop = clamp(btnY - 8, 12, vh - 135);
    var noticeHtml = '';

    if (scanPhase === 'discovered' && boardMatch) {
      noticeHtml =
        '<div class="nb-notice" style="left:' + noticeLeft + 'px;top:' + noticeTop + 'px;">' +
        '<div style="font-weight:600;color:#fff;line-height:1.35;">Is this the board we\'re going to crush?</div>' +
        '<div style="color:#94a3b8;font-size:11px;margin-top:4px;">' + boardMatch.label + ' · 64 squares ready</div>' +
        '<div style="display:flex;gap:8px;margin-top:10px;">' +
        '<button id="nb-scan-yes" class="nb-primary-btn" type="button" style="flex:1;">Yes, scan it.</button>' +
        '<button id="nb-scan-no" class="nb-sec-btn" type="button">Not now.</button>' +
        '</div>' +
        '</div>';
    }

    var panelHtml = '';
    if (currentSettings.panelOpen) {
      var px = clamp(currentSettings.panelPos ? currentSettings.panelPos.x : vw - 372, 12, vw - 360);
      var py = clamp(currentSettings.panelPos ? currentSettings.panelPos.y : vh - 390, 12, vh - 340);

      var bodyHtml = '';
      if (!currentSettings.screenReadingGranted) {
        bodyHtml =
          '<div style="font-size:12px;font-weight:600;color:#fff;">Screen-Reading Permission Required</div>' +
          '<div style="font-size:11px;color:#cbd5e1;line-height:1.45;">NEXUS reads only visible chessboard squares locally and renders non-blocking purple highlights. No moves are automated.</div>' +
          '<button id="nb-grant-perm" class="nb-primary-btn" type="button" style="width:100%;padding:9px 12px;">Grant Permission &amp; Detect Board</button>' +
          '<div style="font-size:10px;color:#64748b;text-align:center;">Revoke anytime in Settings or by holding the button for 5s.</div>';
      } else {
        var mode = currentSettings.highlightMode || 'best_move';
        var statusBanner = fairPlay.isLivePvpLocked
          ? '<div style="padding:8px 10px;border-radius:10px;border:1px solid rgba(251,191,36,0.4);background:rgba(245,158,11,0.12);font-size:11px;color:#fde68a;">Live PvP match detected. Highlights paused under Fair-Play policy.</div>'
          : !boardMatch || !parsed
            ? '<div style="padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.12);background:#070a12;font-size:11px;color:#cbd5e1;">No active chessboard detected on this page. <button id="nb-rescan" class="nb-sec-btn" type="button" style="margin-left:6px;">Re-scan</button></div>'
            : '';

        var readoutHtml = '';
        if (boardMatch && parsed && !fairPlay.isLivePvpLocked) {
          if (analyzing && !lastSuggestion) {
            readoutHtml = '<div style="font-size:11px;color:#cbd5e1;">Calculating move...</div>';
          } else if (lastSuggestion && lastSuggestion.bestMoveSan) {
            var headline =
              mode === 'which_piece'
                ? 'Piece on ' + lastSuggestion.bestMoveUci.slice(0, 2)
                : mode === 'hint'
                  ? 'Focus square ' + lastSuggestion.bestMoveUci.slice(0, 2)
                  : lastSuggestion.bestMoveSan + ' (' + lastSuggestion.bestMoveUci.slice(0, 2) + ' → ' + lastSuggestion.bestMoveUci.slice(2, 4) + ')';
            readoutHtml =
              '<div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:8px;">' +
              '<div style="display:flex;justify-content:space-between;align-items:baseline;">' +
              '<strong style="font-size:13px;color:#fff;">' + headline + '</strong>' +
              '<span style="font-family:monospace;font-size:12px;color:#67e8f9;">depth ' + (lastSuggestion.depth || 1) + '</span>' +
              '</div>' +
              '<div style="font-size:11px;color:#cbd5e1;margin-top:3px;">' + (lastSuggestion.explanation || '') + '</div>' +
              (mode === 'analysis' && lastSuggestion.pvSan && lastSuggestion.pvSan.length
                ? '<div style="font-family:monospace;font-size:11px;color:#ddd6fe;margin-top:4px;">Line: ' + lastSuggestion.pvSan.join(' ') + '</div>'
                : '') +
              '<div class="nb-meta" style="margin-top:4px;"><span>' + (lastSuggestion.isProvisional ? 'Provisional (time cap)' : 'Complete') + '</span><span>' + (lastSuggestion.computeMs || 0) + 'ms</span></div>' +
              '</div>';
          }
        }

        var drawerHtml = '';
        if (activeDrawer === 'bot') {
          drawerHtml =
            '<div class="nb-drawer"><div style="font-size:11px;font-weight:600;color:#fff;">Bot Personality</div><div class="nb-drawer-grid">' +
            PERSONALITY_CYCLE.map(function (p) {
              return '<button class="nb-sec-btn nb-pers-btn" data-pers="' + p.id + '" style="' + (currentSettings.personality === p.id ? 'border-color:#a855f7;background:rgba(124,58,237,0.3);color:#fff;' : '') + '">' + p.label + '</button>';
            }).join('') +
            '</div></div>';
        } else if (activeDrawer === 'time') {
          drawerHtml =
            '<div class="nb-drawer"><div style="font-size:11px;font-weight:600;color:#fff;">Time Control &amp; Response Target</div><div style="display:flex;gap:4px;flex-wrap:wrap;">' +
            TIME_CLASSES.map(function (t) {
              return '<button class="nb-sec-btn nb-tc-btn" data-tc="' + t.id + '" style="' + (currentSettings.timeControlClass === t.id ? 'border-color:#a855f7;background:rgba(124,58,237,0.3);color:#fff;' : '') + '">' + t.label + '</button>';
            }).join('') +
            '</div><div style="display:flex;gap:4px;flex-wrap:wrap;">' +
            BUDGET_PRESETS.map(function (ms) {
              return '<button class="nb-sec-btn nb-ms-btn" data-ms="' + ms + '" style="' + (currentSettings.responseBudgetMs === ms ? 'border-color:#a855f7;background:rgba(124,58,237,0.3);color:#fff;' : '') + '">' + (ms >= 1000 ? ms / 1000 + 's' : ms + 'ms') + '</button>';
            }).join('') +
            '</div></div>';
        } else if (activeDrawer === 'settings') {
          drawerHtml =
            '<div class="nb-drawer">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
            '<button id="nb-tog-ov" class="nb-sec-btn" type="button">Highlights: ' + (currentSettings.overlayEnabled ? 'On' : 'Off') + '</button>' +
            '<button id="nb-tog-arr" class="nb-sec-btn" type="button">Arrow: ' + (currentSettings.overlayArrow ? 'On' : 'Off') + '</button>' +
            '<button id="nb-revoke" class="nb-sec-btn" type="button" style="border-color:rgba(251,113,133,0.4);color:#fecdd3;">Revoke Permission</button>' +
            '</div></div>';
        }

        bodyHtml =
          statusBanner +
          '<div class="nb-grid">' +
          '<button class="nb-feat-btn' + (mode === 'which_piece' ? ' active' : '') + '" data-mode="which_piece" type="button">Which Piece?</button>' +
          '<button class="nb-feat-btn' + (mode === 'best_move' ? ' active' : '') + '" data-mode="best_move" type="button">Best Move</button>' +
          '<button class="nb-feat-btn' + (mode === 'hint' ? ' active' : '') + '" data-mode="hint" type="button">Hint</button>' +
          '<button class="nb-feat-btn' + (mode === 'analysis' ? ' active' : '') + '" data-mode="analysis" type="button">Analysis</button>' +
          '<button id="nb-btn-bot" class="nb-feat-btn' + (activeDrawer === 'bot' ? ' active' : '') + '" type="button">Bot</button>' +
          '<button id="nb-btn-switch" class="nb-feat-btn" type="button">Switch Bot</button>' +
          '<button id="nb-btn-time" class="nb-feat-btn' + (activeDrawer === 'time' ? ' active' : '') + '" type="button">Time</button>' +
          '<button id="nb-btn-set" class="nb-feat-btn' + (activeDrawer === 'settings' ? ' active' : '') + '" type="button">Settings</button>' +
          '</div>' +
          readoutHtml +
          drawerHtml;
      }

      panelHtml =
        '<div id="nb-panel" class="nb-panel" style="left:' + px + 'px;top:' + py + 'px;">' +
        '<div id="nb-panel-hdr" class="nb-header">' +
        '<span>NEXUS · ' + (boardMatch ? boardMatch.label : 'Chess Intelligence') + '</span>' +
        '<button id="nb-close" class="nb-sec-btn" type="button">Close</button>' +
        '</div>' +
        '<div class="nb-body">' + bodyHtml + '</div>' +
        '</div>';
    }

    var ringHtml = '';
    var holdTipHtml = '';
    if (holdProgress > 0) {
      var offset = RING_C * (1 - holdProgress);
      ringHtml =
        '<svg viewBox="0 0 52 52" style="position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);pointer-events:none;">' +
        '<circle cx="26" cy="26" r="' + RING_R + '" fill="none" stroke="rgba(251,113,133,0.25)" stroke-width="3"/>' +
        '<circle cx="26" cy="26" r="' + RING_R + '" fill="none" stroke="#FB7185" stroke-width="3" stroke-dasharray="' + RING_C + '" stroke-dashoffset="' + offset + '" stroke-linecap="round"/>' +
        '</svg>';
      holdTipHtml =
        '<div class="nb-hold-tip" style="left:' + (btnX > vw * 0.45 ? btnX - 154 : btnX + 62) + 'px;top:' + (btnY + 12) + 'px;">Hold 5s to deactivate (' + Math.max(1, Math.ceil((1 - holdProgress) * 5)) + 's)</div>';
    }

    shadowRoot.innerHTML =
      '<style>' + getShadowStyles() + '</style>' +
      overlayHtml +
      noticeHtml +
      panelHtml +
      holdTipHtml +
      '<button id="nb-float-btn" class="nb-btn" style="left:' + btnX + 'px;top:' + btnY + 'px;" title="Click for controls · Hold 5s to deactivate">' +
      ringHtml +
      '<svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true">' +
      '<path d="M18 49 V15 L32 33" fill="none" stroke="#818CF8" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M46 15 V49 L32 31" fill="none" stroke="#C084FC" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M13 39 L51 25" fill="none" stroke="#E9D5FF" stroke-width="2.2" stroke-linecap="round"/>' +
      '</svg>' +
      '</button>';

    bindShadowEvents(btnX, btnY, boardMatch, parsed);
  }

  function bindShadowEvents(btnX, btnY, boardMatch, parsed) {
    if (!shadowRoot) return;
    var btn = shadowRoot.getElementById('nb-float-btn');
    if (btn) {
      btn.onpointerdown = function (e) {
        if (e.button !== 0) return;
        e.preventDefault();
        var startedAt = performance.now();
        dragRef = { sx: e.clientX, sy: e.clientY, ox: btnX, oy: btnY, moved: false, startedAt: startedAt, deactivated: false };

        var tickHold = function (now) {
          if (!dragRef || dragRef.moved || dragRef.deactivated) {
            cancelHoldTimer();
            return;
          }
          var elapsed = now - dragRef.startedAt;
          if (elapsed >= LONG_PRESS_MS) {
            dragRef.deactivated = true;
            cancelHoldTimer();
            savePatch({ active: false, panelOpen: false });
            teardownAll();
            return;
          }
          if (elapsed >= RING_DELAY_MS) {
            holdProgress = Math.min(1, elapsed / LONG_PRESS_MS);
            scheduleRender();
          }
          holdRafId = requestAnimationFrame(tickHold);
        };
        holdRafId = requestAnimationFrame(tickHold);
      };
    }

    var yesBtn = shadowRoot.getElementById('nb-scan-yes');
    if (yesBtn && boardMatch) {
      yesBtn.onclick = function () {
        confirmedBoardEl = boardMatch.el;
        dismissedBoardEl = null;
        scanPhase = 'scanning';
        render();
        if (scanTimerId) clearTimeout(scanTimerId);
        scanTimerId = setTimeout(function () {
          scanPhase = 'ready';
          savePatch({ panelOpen: true });
          if (parsed) requestSuggestionForFen(parsed.fen);
          render();
        }, 700);
      };
    }

    var noBtn = shadowRoot.getElementById('nb-scan-no');
    if (noBtn && boardMatch) {
      noBtn.onclick = function () {
        dismissedBoardEl = boardMatch.el;
        scanPhase = 'idle';
        render();
      };
    }

    var grantBtn = shadowRoot.getElementById('nb-grant-perm');
    if (grantBtn) {
      grantBtn.onclick = function () {
        savePatch({ screenReadingGranted: true, overlayDisplayGranted: true });
        render();
      };
    }

    var rescanBtn = shadowRoot.getElementById('nb-rescan');
    if (rescanBtn) {
      rescanBtn.onclick = function () {
        lastFen = null;
        render();
      };
    }

    var closeBtn = shadowRoot.getElementById('nb-close');
    if (closeBtn) {
      closeBtn.onclick = function () {
        savePatch({ panelOpen: false });
        render();
      };
    }

    var featBtns = shadowRoot.querySelectorAll('[data-mode]');
    featBtns.forEach(function (el) {
      el.onclick = function () {
        var mode = el.getAttribute('data-mode');
        savePatch({ highlightMode: mode });
        if (boardMatch && !confirmedBoardEl) confirmedBoardEl = boardMatch.el;
        if (parsed && (!lastSuggestion || lastSuggestion.fen !== parsed.fen)) {
          requestSuggestionForFen(parsed.fen);
        } else {
          render();
        }
      };
    });

    var botBtn = shadowRoot.getElementById('nb-btn-bot');
    if (botBtn) botBtn.onclick = function () { activeDrawer = activeDrawer === 'bot' ? 'none' : 'bot'; render(); };

    var timeBtn = shadowRoot.getElementById('nb-btn-time');
    if (timeBtn) timeBtn.onclick = function () { activeDrawer = activeDrawer === 'time' ? 'none' : 'time'; render(); };

    var setBtn = shadowRoot.getElementById('nb-btn-set');
    if (setBtn) setBtn.onclick = function () { activeDrawer = activeDrawer === 'settings' ? 'none' : 'settings'; render(); };

    var switchBtn = shadowRoot.getElementById('nb-btn-switch');
    if (switchBtn) {
      switchBtn.onclick = function () {
        var idx = PERSONALITY_CYCLE.findIndex(function (p) { return p.id === currentSettings.personality; });
        var next = PERSONALITY_CYCLE[(idx + 1) % PERSONALITY_CYCLE.length];
        savePatch({ personality: next.id });
        if (parsed) requestSuggestionForFen(parsed.fen);
        else render();
      };
    }

    shadowRoot.querySelectorAll('.nb-pers-btn').forEach(function (el) {
      el.onclick = function () {
        savePatch({ personality: el.getAttribute('data-pers') });
        if (parsed) requestSuggestionForFen(parsed.fen);
        else render();
      };
    });

    shadowRoot.querySelectorAll('.nb-tc-btn').forEach(function (el) {
      el.onclick = function () {
        savePatch({ timeControlClass: el.getAttribute('data-tc') });
        if (parsed) requestSuggestionForFen(parsed.fen);
        else render();
      };
    });

    shadowRoot.querySelectorAll('.nb-ms-btn').forEach(function (el) {
      el.onclick = function () {
        savePatch({ responseBudgetMs: Number(el.getAttribute('data-ms')) });
        if (parsed) requestSuggestionForFen(parsed.fen);
        else render();
      };
    });

    var togOv = shadowRoot.getElementById('nb-tog-ov');
    if (togOv) togOv.onclick = function () { savePatch({ overlayEnabled: !currentSettings.overlayEnabled }); render(); };

    var togArr = shadowRoot.getElementById('nb-tog-arr');
    if (togArr) togArr.onclick = function () { savePatch({ overlayArrow: !currentSettings.overlayArrow }); render(); };

    var revokeBtn = shadowRoot.getElementById('nb-revoke');
    if (revokeBtn) {
      revokeBtn.onclick = function () {
        confirmedBoardEl = null;
        lastSuggestion = null;
        savePatch({ screenReadingGranted: false, overlayDisplayGranted: false });
        render();
      };
    }

    var hdr = shadowRoot.getElementById('nb-panel-hdr');
    var pnl = shadowRoot.getElementById('nb-panel');
    if (hdr && pnl) {
      hdr.onpointerdown = function (e) {
        if (e.target.closest('button')) return;
        var rect = pnl.getBoundingClientRect();
        panelDragRef = { sx: e.clientX, sy: e.clientY, ox: rect.left, oy: rect.top };
      };
    }
  }

  function onPointerMoveWindow(e) {
    if (dragRef && !dragRef.deactivated) {
      if (Math.hypot(e.clientX - dragRef.sx, e.clientY - dragRef.sy) > 6) {
        dragRef.moved = true;
        cancelHoldTimer();
      }
      if (dragRef.moved) {
        currentSettings.buttonPos = {
          x: clamp(dragRef.ox + (e.clientX - dragRef.sx), 12, window.innerWidth - 64),
          y: clamp(dragRef.oy + (e.clientY - dragRef.sy), 12, window.innerHeight - 64),
        };
        scheduleRender();
      }
    } else if (panelDragRef) {
      currentSettings.panelPos = {
        x: clamp(panelDragRef.ox + (e.clientX - panelDragRef.sx), 12, window.innerWidth - 360),
        y: clamp(panelDragRef.oy + (e.clientY - panelDragRef.sy), 12, window.innerHeight - 320),
      };
      scheduleRender();
    }
  }

  function onPointerUpWindow() {
    if (dragRef) {
      var moved = dragRef.moved;
      var deactivated = dragRef.deactivated;
      var pos = currentSettings.buttonPos;
      dragRef = null;
      cancelHoldTimer();
      if (!deactivated) {
        if (moved) {
          savePatch({ buttonPos: pos });
        } else {
          savePatch({ panelOpen: !currentSettings.panelOpen });
        }
        render();
      }
    }
    if (panelDragRef) {
      panelDragRef = null;
      savePatch({ panelPos: currentSettings.panelPos });
    }
  }

  function onViewportUpdate() {
    if (currentSettings.active) scheduleRender();
  }

  function bindGlobalWindowListeners() {
    if (globalListenersBound) return;
    globalListenersBound = true;
    window.addEventListener('pointermove', onPointerMoveWindow);
    window.addEventListener('pointerup', onPointerUpWindow);
    window.addEventListener('pointercancel', onPointerUpWindow);
    window.addEventListener('resize', onViewportUpdate, { passive: true });
    window.addEventListener('scroll', onViewportUpdate, { passive: true, capture: true });
  }

  function unbindGlobalWindowListeners() {
    if (!globalListenersBound) return;
    globalListenersBound = false;
    window.removeEventListener('pointermove', onPointerMoveWindow);
    window.removeEventListener('pointerup', onPointerUpWindow);
    window.removeEventListener('pointercancel', onPointerUpWindow);
    window.removeEventListener('resize', onViewportUpdate);
    window.removeEventListener('scroll', onViewportUpdate, { capture: true });
  }

  function startObserver() {
    if (domObserver) domObserver.disconnect();
    domObserver = new MutationObserver(function () {
      if (currentSettings.active) scheduleRender();
    });
    domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['fen', 'data-fen', 'class', 'style'],
    });

    if (typeof ResizeObserver !== 'undefined') {
      if (resizeObserver) resizeObserver.disconnect();
      resizeObserver = new ResizeObserver(function () {
        if (currentSettings.active) scheduleRender();
      });
      if (document.body) resizeObserver.observe(document.body);
    }
  }

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && changes.brawlSettings) {
      currentSettings = { ...currentSettings, ...(changes.brawlSettings.newValue || {}) };
      if (currentSettings.active) {
        startObserver();
        render();
      } else {
        teardownAll();
      }
    }
  });

  chrome.runtime.sendMessage({ type: 'BRAWL_GET_SETTINGS' }, function (res) {
    if (res && res.settings) {
      currentSettings = res.settings;
      if (currentSettings.active) {
        startObserver();
        render();
      }
    }
  });
})();
