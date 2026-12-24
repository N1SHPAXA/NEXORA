(function () {
  'use strict';

  var EXT_VERSION = '2.2.0';
  var HOST_ID = 'nexus-brawl-ext-root';
  var BUTTON_SIZE = 56;
  var LONG_PRESS_MS = 5000;
  var RING_DELAY_MS = 260;
  var RING_R = 25;
  var RING_C = 2 * Math.PI * RING_R;
  var DRAG_THRESHOLD_PX = 7;

  var TIME_LOOP_OPTIONS = [
    { ms: 250, label: '0.25s', desc: 'Instant' },
    { ms: 500, label: '0.5s', desc: 'Rapid' },
    { ms: 1000, label: '1.0s', desc: 'Balanced' },
    { ms: 2000, label: '2.0s', desc: 'Steady' },
    { ms: 3500, label: '3.5s', desc: 'Deep' },
    { ms: 5000, label: '5.0s', desc: 'Relaxed' },
  ];

  var officialBots = [
    { id: 'bot_rookie_400', name: 'THE ROOKIE', rating: 400, tier: 'Beginner', style: 'Casual' },
    { id: 'bot_strategist_1800', name: 'THE STRATEGIST', rating: 1800, tier: 'Advanced', style: 'Solid' },
    { id: 'bot_void_king_3500', name: 'THE VOID KING', rating: 3500, tier: 'FINAL BOSS', style: 'Omniscient' },
    { id: 'bot_infinit', name: '∞ INFINIT', rating: 0, tier: 'ULTIMATE', style: 'Omniscient', isInfinit: true, isUnrated: true },
  ];

  var BOARD_SELECTOR =
    'wc-chess-board, chess-board, #board-layout-chessboard .board, cg-board, [data-nexus-board="true"], [data-chess-board="true"], [data-fen]';

  var shadowRoot = null;
  var rootHost = null;
  var overlayLayerEl = null;
  var panelLayerEl = null;
  var btnLayerEl = null;

  var isNexusWebHost = false;
  var currentSettings = {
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

  var scanPhase = 'idle'; // 'idle' | 'scanning' | 'ready' | 'not_found' | 'locked_pvp'
  var activeDrawer = 'none'; // 'none' | 'switch' | 'timeloop'
  var lastBoardMatch = null;
  var trackedBoardEl = null;
  var lastParsed = null;
  var lastSuggestion = null;
  var lastSignature = '';
  var lastNotifiedKey = '';
  var miniNotice = null;
  var analyzing = false;
  var deactivating = false;
  var analysisToken = 0;

  var lastOverlayKey = '';
  var lastPanelKey = '';
  var lastBtnKey = '';

  var domObserver = null;
  var boardResizeObserver = null;
  var boardAttrObserver = null;
  var loopTimerId = null;
  var scanTimerId = null;
  var deactivateTimerId = null;
  var miniNoticeTimerId = null;
  var scanTickRafId = null;
  var overlaySyncRafId = null;
  var overlaySyncBurstUntil = 0;
  var globalListenersBound = false;
  var dragRef = null;
  var panelDragRef = null;
  var holdRafId = null;
  var holdProgress = 0;
  var renderRafId = null;

  function detectNexusHost() {
    isNexusWebHost = document.documentElement.dataset.nexusBrawlWebHost === 'true';
    return isNexusWebHost;
  }

  function postToNexusHost(type, extra) {
    try {
      window.postMessage(
        Object.assign({ source: 'nexus-brawl-ext', type: type }, extra || {}),
        window.location.origin
      );
    } catch (_err) {
      // ignore cross-origin restriction
    }
  }

  function bindNexusWebBridge() {
    window.addEventListener('message', function (event) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      var data = event.data;
      if (!data || data.source !== 'nexus-brawl-web') return;

      if (data.type === 'NEXUS_BRAWL_WEB_HELLO') {
        isNexusWebHost = true;
        postToNexusHost('NEXUS_BRAWL_EXT_HELLO', { version: EXT_VERSION });
        if (data.payload && typeof data.payload === 'object') {
          savePatch(Object.assign({}, data.payload, { serverOrigin: window.location.origin }), true);
        }
        return;
      }

      if (data.type === 'NEXUS_BRAWL_WEB_SYNC' && data.payload && typeof data.payload === 'object') {
        isNexusWebHost = true;
        savePatch(Object.assign({}, data.payload, { serverOrigin: window.location.origin }), true);
      }
    });

    if (detectNexusHost()) {
      postToNexusHost('NEXUS_BRAWL_EXT_HELLO', { version: EXT_VERSION });
    }
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function formatRating(bot) {
    if (!bot) return '';
    if (bot.isInfinit || bot.isUnrated || bot.id === 'bot_infinit') return 'UNRATED · ∞';
    return bot.rating + ' ELO';
  }

  function getActiveBot() {
    for (var i = 0; i < officialBots.length; i++) {
      if (officialBots[i].id === currentSettings.botId) return officialBots[i];
    }
    return officialBots[1] || officialBots[0];
  }

  function formatLoopLabel(ms) {
    if (ms < 1000) return ms + 'ms';
    var sec = ms / 1000;
    return Number.isInteger(sec) ? sec + '.0s' : sec.toFixed(1) + 's';
  }

  function resolveLifecycleLabel() {
    if (!currentSettings.active) return 'Disabled';
    if (!currentSettings.scanningEnabled) return 'Paused';
    if (scanPhase === 'scanning' || scanPhase === 'not_found') return 'Scanning';
    if (analyzing) return 'Analyzing';
    if (!currentSettings.panelOpen) return 'Minimized';
    return 'Auto-Scan';
  }

  function detectFairPlayState() {
    var hasLiveClock = Boolean(
      document.querySelector('.clock-time-monospace, .rclock-top .time, [data-clock]')
    );
    return window.NexusBrawlFairPlay.classifyPageFairPlay(window.location.href, hasLiveClock);
  }

  function detectBoardOrientation(el) {
    if (
      el.classList.contains('flipped') ||
      el.hasAttribute('flipped') ||
      el.getAttribute('data-orientation') === 'b' ||
      Boolean(el.closest('.orientation-black'))
    ) {
      return 'b';
    }
    var coordRoot = el.shadowRoot || el;
    var labelEl = coordRoot.querySelector('.coordinate-light, .coordinate-dark, .coordinates text, coords.ranks coord');
    if (labelEl) {
      var txt = (labelEl.textContent || '').trim();
      var lr = labelEl.getBoundingClientRect();
      var br = el.getBoundingClientRect();
      if (br.height > 80 && txt === '1' && lr.top < br.top + br.height * 0.25) return 'b';
      if (br.height > 80 && txt === '8' && lr.top > br.top + br.height * 0.75) return 'b';
    }
    return 'w';
  }

  function extractBoardElement() {
    var cc = document.querySelector('wc-chess-board, chess-board, #board-layout-chessboard .board');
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
      if (r3.width >= 120 && r3.height >= 120) return { el: nx, platform: 'nexus', label: 'NEXORA Board' };
    }
    var gen = document.querySelector('[data-chess-board="true"]:not([data-brawl-internal="true"]), [data-fen]:not([data-brawl-internal="true"])');
    if (gen && !gen.closest('[data-brawl-internal="true"]')) {
      var r4 = gen.getBoundingClientRect();
      if (r4.width >= 120 && r4.height >= 120) return { el: gen, platform: 'web', label: 'Detected Chessboard' };
    }
    return null;
  }

  function parseChessComPieceDom(boardEl, whichPlay) {
    var queryRoot = boardEl.shadowRoot || boardEl;
    var nodes = queryRoot.querySelectorAll('.piece, [data-piece]');
    if (!nodes || nodes.length < 2) return null;
    var orientation = detectBoardOrientation(boardEl);
    var boardRect = boardEl.getBoundingClientRect();
    var sqW = boardRect.width / 8;
    var sqH = boardRect.height / 8;

    var grid = [];
    for (var r = 0; r < 8; r++) grid.push([null, null, null, null, null, null, null, null]);
    var matched = 0;
    for (var i = 0; i < nodes.length; i++) {
      var cls = nodes[i].className || '';
      var dp = nodes[i].getAttribute('data-piece') || '';
      var bg = nodes[i].style ? nodes[i].style.backgroundImage || '' : '';
      var pm = cls.match(/\b([wb])([pnbrqk])\b/) || dp.match(/^([wb])([pnbrqk])$/i) || bg.match(/\/([wb])([pnbrqk])\.(?:png|svg|webp)/i);
      if (!pm) continue;

      var file = -1;
      var rank = -1;
      var sm = cls.match(/\bsquare-(\d)(\d)\b/);
      if (sm) {
        file = parseInt(sm[1], 10) - 1;
        rank = parseInt(sm[2], 10) - 1;
      } else if (boardRect.width >= 120 && boardRect.height >= 120) {
        var pr = nodes[i].getBoundingClientRect();
        if (pr.width > 4 && pr.height > 4) {
          var cx = pr.left + pr.width / 2 - boardRect.left;
          var cy = pr.top + pr.height / 2 - boardRect.top;
          var vc = Math.max(0, Math.min(7, Math.floor(cx / sqW)));
          var vr = Math.max(0, Math.min(7, Math.floor(cy / sqH)));
          file = orientation === 'b' ? 7 - vc : vc;
          rank = orientation === 'b' ? vr : 7 - vr;
        }
      }
      if (file < 0 || file > 7 || rank < 0 || rank > 7) continue;
      var c = pm[1].toLowerCase();
      var t = pm[2].toLowerCase();
      grid[7 - rank][file] = c === 'w' ? t.toUpperCase() : t;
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
    return ranks.join('/') + ' ' + whichPlay + ' - - 0 1';
  }

  function parseLichessPieceDom(boardEl, whichPlay) {
    var rect = boardEl.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) return null;
    var sqW = rect.width / 8;
    var sqH = rect.height / 8;
    var orientation = boardEl.closest('.orientation-black') ? 'b' : 'w';
    var pieces = boardEl.querySelectorAll('piece');
    if (!pieces || pieces.length < 2) return null;

    var visualGrid = [];
    for (var r = 0; r < 8; r++) visualGrid.push([null, null, null, null, null, null, null, null]);
    var matched = 0;

    pieces.forEach(function (p) {
      var cls = p.className || '';
      var color = /\bwhite\b/.test(cls) ? 'w' : /\bblack\b/.test(cls) ? 'b' : null;
      var type =
        /\bpawn\b/.test(cls) ? 'p' :
        /\bknight\b/.test(cls) ? 'n' :
        /\bbishop\b/.test(cls) ? 'b' :
        /\brook\b/.test(cls) ? 'r' :
        /\bqueen\b/.test(cls) ? 'q' :
        /\bking\b/.test(cls) ? 'k' : null;
      if (!color || !type) return;
      var pr = p.getBoundingClientRect();
      var cx = pr.left + pr.width / 2 - rect.left;
      var cy = pr.top + pr.height / 2 - rect.top;
      var vc = Math.max(0, Math.min(7, Math.floor(cx / sqW)));
      var vr = Math.max(0, Math.min(7, Math.floor(cy / sqH)));
      visualGrid[vr][vc] = color === 'w' ? type.toUpperCase() : type;
      matched++;
    });
    if (matched < 2) return null;

    var whiteGrid = [];
    for (var wr = 0; wr < 8; wr++) {
      whiteGrid.push([null, null, null, null, null, null, null, null]);
      for (var wc = 0; wc < 8; wc++) {
        var sr = orientation === 'w' ? wr : 7 - wr;
        var sc = orientation === 'w' ? wc : 7 - wc;
        whiteGrid[wr][wc] = visualGrid[sr][sc];
      }
    }
    var ranks = [];
    for (var row = 0; row < 8; row++) {
      var empty = 0;
      var line = '';
      for (var col = 0; col < 8; col++) {
        var c = whiteGrid[row][col];
        if (!c) empty++;
        else {
          if (empty > 0) { line += String(empty); empty = 0; }
          line += c;
        }
      }
      if (empty > 0) line += String(empty);
      ranks.push(line);
    }
    return ranks.join('/') + ' ' + whichPlay + ' - - 0 1';
  }

  function parseBoardPosition(info) {
    if (!info || !info.el) return null;
    var el = info.el;
    var orientation = detectBoardOrientation(el);
    var sharedCore = window.NexusBrawlSharedCore;

    function normalizeAndValidate(rawFen) {
      if (!rawFen) return null;
      if (sharedCore && typeof sharedCore.validateChessPosition === 'function') {
        var check = sharedCore.validateChessPosition(rawFen);
        if (!check || !check.valid) return null;
        return check.fen || rawFen;
      }
      return rawFen;
    }

    var fenAttr = el.getAttribute('fen') || el.getAttribute('data-fen');
    if (fenAttr && fenAttr.split(' ').length >= 4) {
      var parts = fenAttr.trim().split(/\s+/);
      parts[1] = currentSettings.whichPlay;
      var checkedAttrFen = normalizeAndValidate(parts.join(' '));
      if (checkedAttrFen) return { fen: checkedAttrFen, orientation: orientation };
    }
    if (info.platform === 'chesscom') {
      var ccFen = normalizeAndValidate(parseChessComPieceDom(el, currentSettings.whichPlay));
      if (ccFen) return { fen: ccFen, orientation: orientation };
    }
    if (info.platform === 'lichess') {
      var liFen = normalizeAndValidate(parseLichessPieceDom(el, currentSettings.whichPlay));
      if (liFen) return { fen: liFen, orientation: orientation };
    }
    return null;
  }

  function getPieceTypeFromFen(fen, row, col) {
    if (!fen || row < 0 || row > 7 || col < 0 || col > 7) return null;
    var placement = String(fen).trim().split(/\s+/)[0] || '';
    var ranks = placement.split('/');
    if (ranks.length !== 8) return null;
    var str = ranks[row];
    var curCol = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      if (ch >= '1' && ch <= '8') {
        curCol += Number(ch);
      } else {
        if (curCol === col) return ch.toLowerCase();
        curCol += 1;
      }
      if (curCol > col) return null;
    }
    return null;
  }

  function build3LayerPurpleOverlaySvg(orientation, phase, uci, fen) {
    if (!currentSettings.scanningEnabled || deactivating) return '';

    if (phase === 'scanning') {
      var gridLines = '';
      for (var g = 1; g < 8; g++) {
        gridLines += '<line x1="' + g * 100 + '" y1="0" x2="' + g * 100 + '" y2="800" stroke="rgba(192,132,252,0.3)" stroke-width="1.5"/>';
        gridLines += '<line x1="0" y1="' + g * 100 + '" x2="800" y2="' + g * 100 + '" stroke="rgba(192,132,252,0.3)" stroke-width="1.5"/>';
      }
      return (
        '<svg class="nb-overlay-svg" viewBox="0 0 800 800" preserveAspectRatio="none">' +
        '<defs><linearGradient id="nb-scan-beam" x1="0%" y1="0%" x2="0%" y2="100%">' +
        '<stop offset="0%" stop-color="#7C3AED" stop-opacity="0"/>' +
        '<stop offset="50%" stop-color="#F3E8FF" stop-opacity="0.88"/>' +
        '<stop offset="100%" stop-color="#7C3AED" stop-opacity="0"/></linearGradient></defs>' +
        '<rect x="2" y="2" width="796" height="796" fill="rgba(124,58,237,0.1)" stroke="#A855F7" stroke-width="4.5"/>' +
        gridLines +
        '<path d="M10 74 V10 H74 M726 10 H790 V74 M10 726 V790 H74 M726 790 H790 V726" fill="none" stroke="#E9D5FF" stroke-width="6.5" stroke-linecap="round"/>' +
        '<rect x="0" y="0" width="800" height="92" fill="url(#nb-scan-beam)"><animate attributeName="y" values="-92;784;-92" dur="1.15s" repeatCount="indefinite"/></rect>' +
        '</svg>'
      );
    }

    if (phase !== 'ready' || !uci || uci.length < 4) return '';
    var files = 'abcdefgh';
    var fc = files.indexOf(uci[0].toLowerCase());
    var fr = 8 - Number(uci[1]);
    var tc = files.indexOf(uci[2].toLowerCase());
    var tr = 8 - Number(uci[3]);
    if (fc < 0 || tc < 0 || fr < 0 || fr > 7 || tr < 0 || tr > 7) return '';
    if (fr === tr && fc === tc) return '';

    function toVis(r, c) {
      return {
        vx: (orientation === 'b' ? 7 - c : c) * 100,
        vy: (orientation === 'b' ? 7 - r : r) * 100,
      };
    }

    var pieceType = getPieceTypeFromFen(fen, fr, fc);
    var dr = tr - fr;
    var dc = tc - fc;
    var absR = Math.abs(dr);
    var absC = Math.abs(dc);
    var isKnight = pieceType === 'n' && ((absR === 2 && absC === 1) || (absR === 1 && absC === 2));
    var isCastle = pieceType === 'k' && dr === 0 && absC === 2;

    var traversed = [];
    var rookExtra = [];
    if (isKnight) {
      // Knight jumps over intervening pieces — NEVER highlight jumped-over squares.
    } else if (isCastle) {
      var stepC = dc > 0 ? 1 : -1;
      traversed.push({ r: fr, c: fc + stepC });
      var rkFromC = dc > 0 ? 7 : 0;
      var rkToC = dc > 0 ? 5 : 3;
      var rkStep = rkToC > rkFromC ? 1 : -1;
      rookExtra.push({ r: fr, c: rkFromC });
      for (var rc = rkFromC + rkStep; rc !== rkToC; rc += rkStep) {
        if (rc !== fc && rc !== tc && rc !== fc + stepC) {
          rookExtra.push({ r: fr, c: rc });
        }
      }
    } else if (pieceType === 'p' && dc === 0 && absR === 2) {
      traversed.push({ r: fr + dr / 2, c: fc });
    } else if (
      (pieceType === 'r' && (dr === 0 || dc === 0)) ||
      (pieceType === 'b' && absR === absC) ||
      (pieceType === 'q' && (dr === 0 || dc === 0 || absR === absC))
    ) {
      var stepR = dr === 0 ? 0 : (dr > 0 ? 1 : -1);
      var sC = dc === 0 ? 0 : (dc > 0 ? 1 : -1);
      var steps = Math.max(absR, absC);
      for (var s = 1; s < steps; s++) {
        traversed.push({ r: fr + stepR * s, c: fc + sC * s });
      }
    }

    var p1 = toVis(fr, fc);
    var p2 = toVis(tr, tc);
    var traversedSvg = '';
    for (var ti = 0; ti < traversed.length; ti++) {
      var tv = toVis(traversed[ti].r, traversed[ti].c);
      traversedSvg +=
        '<rect x="' + (tv.vx + 2) + '" y="' + (tv.vy + 2) + '" width="96" height="96" rx="6" ' +
        'fill="#D8B4FE" fill-opacity="0.30" stroke="#E9D5FF" stroke-opacity="0.54" stroke-width="2.5"/>';
    }
    var rookSvg = '';
    for (var ri = 0; ri < rookExtra.length; ri++) {
      var rv = toVis(rookExtra[ri].r, rookExtra[ri].c);
      rookSvg +=
        '<rect x="' + (rv.vx + 4) + '" y="' + (rv.vy + 4) + '" width="92" height="92" rx="6" ' +
        'fill="#E9D5FF" fill-opacity="0.16" stroke="#D8B4FE" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="8 6"/>';
    }

    var ox = p1.vx + 50;
    var oy = p1.vy + 50;
    var ex = p2.vx + 50;
    var ey = p2.vy + 50;
    var connectorSvg = '';
    if (isKnight) {
      var knee = absR === 2 ? toVis(tr, fc) : toVis(fr, tc);
      var kx = knee.vx + 50;
      var ky = knee.vy + 50;
      var rad = 20;
      var l1 = Math.hypot(ox - kx, oy - ky) || 1;
      var l2 = Math.hypot(ex - kx, ey - ky) || 1;
      var q1x = kx + ((ox - kx) / l1) * rad;
      var q1y = ky + ((oy - ky) / l1) * rad;
      var q2x = kx + ((ex - kx) / l2) * rad;
      var q2y = ky + ((ey - ky) / l2) * rad;
      connectorSvg =
        '<path d="M ' + ox + ' ' + oy + ' L ' + q1x + ' ' + q1y + ' Q ' + kx + ' ' + ky + ' ' + q2x + ' ' + q2y + ' L ' + ex + ' ' + ey + '" ' +
        'fill="none" stroke="#E9D5FF" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="12 9" opacity="0.62"/>';
    } else if (traversed.length > 0) {
      connectorSvg =
        '<line x1="' + ox + '" y1="' + oy + '" x2="' + ex + '" y2="' + ey + '" ' +
        'stroke="#D8B4FE" stroke-width="6" stroke-linecap="round" opacity="0.54"/>';
    }

    return (
      '<svg class="nb-overlay-svg" viewBox="0 0 800 800" preserveAspectRatio="none" style="opacity:' + currentSettings.overlayOpacity + ';">' +
      '<defs>' +
      '<radialGradient id="nb-src-glow" cx="50%" cy="50%" r="54%">' +
      '<stop offset="0%" stop-color="#F5F3FF" stop-opacity="0.34"/>' +
      '<stop offset="46%" stop-color="#C084FC" stop-opacity="0.46"/>' +
      '<stop offset="100%" stop-color="#7C3AED" stop-opacity="0.16"/></radialGradient>' +
      '<radialGradient id="nb-dst-dark" cx="50%" cy="50%" r="64%">' +
      '<stop offset="0%" stop-color="#581C87" stop-opacity="0.58"/>' +
      '<stop offset="70%" stop-color="#3B0764" stop-opacity="0.66"/>' +
      '<stop offset="100%" stop-color="#2E1065" stop-opacity="0.72"/></radialGradient>' +
      '</defs>' +
      /* LAYER 1: LIGHT PURPLE TRAVERSED SQUARES */
      traversedSvg +
      rookSvg +
      connectorSvg +
      /* LAYER 2: DARKER PURPLE DESTINATION SQUARE */
      '<rect x="' + (p2.vx + 1.5) + '" y="' + (p2.vy + 1.5) + '" width="97" height="97" rx="8" fill="url(#nb-dst-dark)" stroke="#A855F7" stroke-width="5"/>' +
      '<rect x="' + (p2.vx + 6) + '" y="' + (p2.vy + 6) + '" width="88" height="88" rx="6" fill="none" stroke="#E9D5FF" stroke-opacity="0.6" stroke-width="1.8"/>' +
      /* LAYER 3: BRIGHT PURPLE GLOW SOURCE PIECE */
      '<rect x="' + (p1.vx + 1.5) + '" y="' + (p1.vy + 1.5) + '" width="97" height="97" rx="10" fill="url(#nb-src-glow)" stroke="#F3E8FF" stroke-width="4.5">' +
      '<animate attributeName="opacity" values="0.80;1;0.80" dur="2.1s" repeatCount="indefinite"/></rect>' +
      '</svg>'
    );
  }

  function getShadowStyles() {
    return `
      :host { all: initial; }
      * { box-sizing: border-box; font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif; }
      @keyframes nbOrbit { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      @keyframes nbCorePulse {
        0%, 100% { opacity: 0.45; transform: scale(0.9); }
        50% { opacity: 0.92; transform: scale(1.08); }
      }
      @keyframes nbDeactivateOut {
        0% { opacity: 1; transform: scale(1); box-shadow: 0 0 28px 2px rgba(244, 63, 94, 0.72); }
        40% { opacity: 1; transform: scale(1.1); box-shadow: 0 0 38px 6px rgba(168, 85, 247, 0.85); }
        100% { opacity: 0; transform: scale(0.55); box-shadow: 0 0 0 0 rgba(168, 85, 247, 0); }
      }
      .nb-orbit { animation: nbOrbit 1.4s linear infinite; transform-origin: center; }
      .nb-core-glow {
        position: absolute;
        width: 28px;
        height: 28px;
        border-radius: 9999px;
        background: rgba(168, 85, 247, 0.45);
        filter: blur(5px);
        pointer-events: none;
        animation: nbCorePulse 2.6s ease-in-out infinite;
      }
      .nb-overlay-host {
        position: fixed;
        left: 0;
        top: 0;
        pointer-events: none;
        z-index: 2147483644;
        will-change: transform;
      }
      .nb-overlay-svg { width: 100%; height: 100%; display: block; pointer-events: none; }
      .nb-btn {
        position: fixed;
        left: 0;
        top: 0;
        width: 56px;
        height: 56px;
        border-radius: 9999px;
        border: 2px solid rgba(192, 132, 252, 0.72);
        background: radial-gradient(circle at 30% 22%, #2A1459 0%, #0E091E 50%, #04040A 100%);
        box-shadow: inset 0 2px 4px rgba(233, 213, 255, 0.24), inset 0 -6px 12px rgba(3, 2, 8, 0.92), 0 12px 28px -6px rgba(124, 58, 237, 0.68);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: grab;
        pointer-events: auto;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        overflow: hidden;
        padding: 0;
        z-index: 2147483647;
      }
      .nb-btn.paused {
        border-color: rgba(167, 139, 250, 0.4);
        background: radial-gradient(circle at 30% 22%, #1B1235 0%, #090713 54%, #040409 100%);
        box-shadow: inset 0 1.5px 3px rgba(233, 213, 255, 0.16), inset 0 -6px 12px rgba(0, 0, 0, 0.92), 0 10px 24px -6px rgba(0, 0, 0, 0.88);
      }
      .nb-btn.scanning {
        border-color: rgba(216, 180, 254, 0.92);
        background: radial-gradient(circle at 30% 22%, #3B1B78 0%, #120A26 48%, #05040B 100%);
        box-shadow: inset 0 2px 4px rgba(243, 232, 255, 0.34), inset 0 -6px 12px rgba(4, 2, 10, 0.92), 0 14px 34px -6px rgba(168, 85, 247, 0.82);
      }
      .nb-btn.deactivating {
        border-color: rgba(251, 113, 133, 0.78);
        background: rgba(18, 9, 30, 0.96);
        pointer-events: none;
        animation: nbDeactivateOut 420ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      .nb-hold-tip, .nb-notfound-tip, .nb-mini-tip {
        position: fixed;
        padding: 6px 11px;
        border-radius: 12px;
        border: 1px solid rgba(168, 85, 247, 0.38);
        background: rgba(6, 6, 14, 0.95);
        color: #e9d5ff;
        font-size: 11px;
        font-weight: 600;
        white-space: nowrap;
        pointer-events: none;
        z-index: 2147483647;
        box-shadow: 0 14px 32px -8px rgba(88, 28, 135, 0.65);
      }
      .nb-notfound-tip { font-weight: 700; letter-spacing: 0.1em; }
      .nb-hold-tip { border-color: rgba(251, 113, 133, 0.45); color: #fecdd3; }
      .nb-panel {
        position: fixed;
        width: min(344px, calc(100vw - 24px));
        border-radius: 16px;
        border: 1px solid rgba(167, 139, 250, 0.25);
        background: rgba(5, 5, 11, 0.96);
        backdrop-filter: blur(20px);
        color: #f8fafc;
        box-shadow: inset 0 1px 0 0 rgba(233, 213, 255, 0.12), 0 28px 72px -16px rgba(59, 7, 100, 0.72);
        pointer-events: auto;
        overflow: hidden;
        z-index: 2147483646;
      }
      .nb-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 11px 14px;
        background: linear-gradient(90deg, #090612, #0c081b, #080b19);
        border-bottom: 1px solid rgba(167, 139, 250, 0.15);
        cursor: move;
        touch-action: none;
      }
      .nb-body { padding: 13px; display: flex; flex-direction: column; gap: 11px; max-height: 72vh; overflow-y: auto; }
      .nb-card { border: 1px solid rgba(167, 139, 250, 0.2); background: linear-gradient(180deg, rgba(12, 9, 25, 0.95), rgba(7, 6, 16, 0.95)); border-radius: 12px; padding: 10px 11px; }
      .nb-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 4px; border-radius: 12px; border: 1px solid rgba(255, 255, 255, 0.07); background: #090713; }
      .nb-row3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
      .nb-ctrl-btn {
        min-height: 44px;
        border: 1px solid rgba(255, 255, 255, 0.08);
        background: #0a0815;
        color: #e2e8f0;
        border-radius: 12px;
        padding: 9px 6px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        text-align: center;
      }
      .nb-row2 .nb-ctrl-btn { border-color: transparent; background: transparent; border-radius: 8px; padding: 8px 8px; color: #94a3b8; }
      .nb-ctrl-btn.active { border-color: rgba(192, 132, 252, 0.65); background: linear-gradient(90deg, rgba(124, 58, 237, 0.34), rgba(79, 70, 229, 0.24)); color: #fff; }
      .nb-ctrl-btn.scan { border-color: rgba(168, 85, 247, 0.55); background: linear-gradient(135deg, #7c3aed, #4f46e5); color: #fff; }
      .nb-ctrl-btn.stop { border-color: rgba(251, 113, 133, 0.45); background: rgba(244, 63, 94, 0.16); color: #fecdd3; }
      .nb-sec-btn {
        min-height: 44px;
        border: 1px solid rgba(255, 255, 255, 0.08);
        background: #0b0916;
        color: #e2e8f0;
        border-radius: 8px;
        padding: 6px 9px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
    `;
  }

  function ensureMounted() {
    if (rootHost && shadowRoot && overlayLayerEl && panelLayerEl && btnLayerEl) {
      if (!rootHost.isConnected && document.documentElement) {
        document.documentElement.appendChild(rootHost);
      }
      return;
    }
    rootHost = document.createElement('div');
    rootHost.id = HOST_ID;
    rootHost.setAttribute('data-brawl-internal', 'true');
    shadowRoot = rootHost.attachShadow({ mode: 'open' });

    var styleEl = document.createElement('style');
    styleEl.textContent = getShadowStyles();

    overlayLayerEl = document.createElement('div');
    overlayLayerEl.id = 'nb-overlay-layer';
    overlayLayerEl.className = 'nb-overlay-host';

    panelLayerEl = document.createElement('div');
    panelLayerEl.id = 'nb-panel-layer';

    btnLayerEl = document.createElement('div');
    btnLayerEl.id = 'nb-btn-layer';

    shadowRoot.appendChild(styleEl);
    shadowRoot.appendChild(overlayLayerEl);
    shadowRoot.appendChild(panelLayerEl);
    shadowRoot.appendChild(btnLayerEl);

    (document.documentElement || document.body).appendChild(rootHost);
    bindGlobalWindowListeners();
  }

  function attachBoardObservers(boardEl) {
    if (trackedBoardEl === boardEl) return;
    trackedBoardEl = boardEl;
    if (boardResizeObserver) {
      boardResizeObserver.disconnect();
      boardResizeObserver = null;
    }
    if (boardAttrObserver) {
      boardAttrObserver.disconnect();
      boardAttrObserver = null;
    }
    if (!boardEl || !boardEl.isConnected) return;

    if (typeof ResizeObserver !== 'undefined') {
      boardResizeObserver = new ResizeObserver(function () {
        scheduleOverlaySync(120);
      });
      boardResizeObserver.observe(boardEl);
      boardResizeObserver.observe(document.documentElement);
    }
    if (typeof MutationObserver !== 'undefined') {
      boardAttrObserver = new MutationObserver(function () {
        scheduleOverlaySync(100);
      });
      boardAttrObserver.observe(boardEl, {
        attributes: true,
        attributeFilter: ['style', 'class'],
      });
    }
  }

  function isExtElementStrictlyVisible(el) {
    if (!el || !el.isConnected) return false;
    if (typeof el.checkVisibility === 'function') {
      try {
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      } catch (_err) {
        // fallback below
      }
    }
    var cur = el;
    while (cur && cur.nodeType === 1) {
      var cs = window.getComputedStyle(cur);
      if (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        cs.visibility === 'collapse' ||
        parseFloat(cs.opacity || '1') <= 0.01
      ) {
        return false;
      }
      cur = cur.parentElement;
    }
    return true;
  }

  function syncOverlayPosition() {
    if (!overlayLayerEl) return;
    if (
      deactivating ||
      document.visibilityState === 'hidden' ||
      !currentSettings.active ||
      !currentSettings.scanningEnabled ||
      !lastBoardMatch ||
      !lastBoardMatch.el ||
      !isExtElementStrictlyVisible(lastBoardMatch.el) ||
      scanPhase === 'locked_pvp'
    ) {
      overlayLayerEl.style.opacity = '0';
      overlayLayerEl.style.visibility = 'hidden';
      return;
    }

    var el = lastBoardMatch.el;
    var rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) {
      overlayLayerEl.style.opacity = '0';
      overlayLayerEl.style.visibility = 'hidden';
      return;
    }

    var style = window.getComputedStyle(el);
    var bl = parseFloat(style.borderLeftWidth) || 0;
    var br = parseFloat(style.borderRightWidth) || 0;
    var bt = parseFloat(style.borderTopWidth) || 0;
    var bb = parseFloat(style.borderBottomWidth) || 0;
    var pl = parseFloat(style.paddingLeft) || 0;
    var pr = parseFloat(style.paddingRight) || 0;
    var pt = parseFloat(style.paddingTop) || 0;
    var pb = parseFloat(style.paddingBottom) || 0;
    var scaleX = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
    var scaleY = el.offsetHeight > 0 ? rect.height / el.offsetHeight : 1;

    var left = rect.left + (bl + pl) * scaleX;
    var top = rect.top + (bt + pt) * scaleY;
    var right = rect.right - (br + pr) * scaleX;
    var bottom = rect.bottom - (bb + pb) * scaleY;
    var width = right - left;
    var height = bottom - top;

    if (width < 40 || height < 40) {
      overlayLayerEl.style.opacity = '0';
      overlayLayerEl.style.visibility = 'hidden';
      return;
    }

    var vv = window.visualViewport;
    var visLeft = vv ? vv.offsetLeft : 0;
    var visTop = vv ? vv.offsetTop : 0;
    var visRight = vv ? vv.offsetLeft + vv.width : window.innerWidth;
    var visBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;

    var parent = el.parentElement;
    while (parent && parent !== document.documentElement) {
      var ps = window.getComputedStyle(parent);
      var clipsX = ps.overflowX === 'hidden' || ps.overflowX === 'auto' || ps.overflowX === 'scroll' || ps.overflowX === 'clip';
      var clipsY = ps.overflowY === 'hidden' || ps.overflowY === 'auto' || ps.overflowY === 'scroll' || ps.overflowY === 'clip';
      if (clipsX || clipsY) {
        var prct = parent.getBoundingClientRect();
        if (clipsX) {
          visLeft = Math.max(visLeft, prct.left);
          visRight = Math.min(visRight, prct.right);
        }
        if (clipsY) {
          visTop = Math.max(visTop, prct.top);
          visBottom = Math.min(visBottom, prct.bottom);
        }
      }
      parent = parent.parentElement;
    }

    var iLeft = Math.max(left, visLeft);
    var iTop = Math.max(top, visTop);
    var iRight = Math.min(right, visRight);
    var iBottom = Math.min(bottom, visBottom);
    if (iRight - iLeft < 4 || iBottom - iTop < 4) {
      overlayLayerEl.style.opacity = '0';
      overlayLayerEl.style.visibility = 'hidden';
      return;
    }

    var ct = Math.max(0, iTop - top);
    var cr = Math.max(0, right - iRight);
    var cb = Math.max(0, bottom - iBottom);
    var cl = Math.max(0, iLeft - left);

    overlayLayerEl.style.transform = 'translate3d(' + left + 'px, ' + top + 'px, 0)';
    overlayLayerEl.style.width = width + 'px';
    overlayLayerEl.style.height = height + 'px';
    overlayLayerEl.style.clipPath =
      ct > 0 || cr > 0 || cb > 0 || cl > 0
        ? 'inset(' + ct + 'px ' + cr + 'px ' + cb + 'px ' + cl + 'px)'
        : 'none';
    overlayLayerEl.style.visibility = 'visible';
    overlayLayerEl.style.opacity = '1';
  }

  function scheduleOverlaySync(_burstMs) {
    if (overlaySyncRafId !== null) return;
    var tick = function () {
      overlaySyncRafId = null;
      syncOverlayPosition();
      if (
        currentSettings.active &&
        currentSettings.scanningEnabled &&
        !deactivating &&
        lastBoardMatch &&
        lastBoardMatch.el &&
        lastBoardMatch.el.isConnected
      ) {
        overlaySyncRafId = requestAnimationFrame(tick);
      }
    };
    overlaySyncRafId = requestAnimationFrame(tick);
  }

  function cancelHoldTimer() {
    if (holdRafId !== null) {
      cancelAnimationFrame(holdRafId);
      holdRafId = null;
    }
    holdProgress = 0;
  }

  function clearMiniNotice() {
    if (miniNoticeTimerId) {
      clearTimeout(miniNoticeTimerId);
      miniNoticeTimerId = null;
    }
    if (miniNotice) {
      miniNotice = null;
      scheduleRender();
    }
  }

  function showMiniNoticeIfMinimized(suggestion, fen) {
    if (!suggestion || !suggestion.bestMoveSan) return;
    if (!currentSettings.active || currentSettings.panelOpen || !currentSettings.scanningEnabled) return;
    var key = fen + '|' + suggestion.bestMoveUci + '|' + currentSettings.botId;
    if (key === lastNotifiedKey) return;
    lastNotifiedKey = key;

    if (miniNoticeTimerId) clearTimeout(miniNoticeTimerId);
    var u = suggestion.bestMoveUci || '';
    miniNotice = {
      san: suggestion.bestMoveSan,
      fromSquare: u.slice(0, 2),
      toSquare: u.slice(2, 4),
      evalLabel: suggestion.evalLabel || '0.00',
    };
    scheduleRender();
    miniNoticeTimerId = setTimeout(function () {
      miniNoticeTimerId = null;
      miniNotice = null;
      scheduleRender();
    }, 2500);
  }

  var lastDesktopBridgeSentAt = 0;

  function syncDesktopBridge(payload) {
    var now = Date.now();
    if (!payload || payload.clear) {
      lastDesktopBridgeSentAt = 0;
    } else if (now - lastDesktopBridgeSentAt < 350) {
      return;
    } else {
      lastDesktopBridgeSentAt = now;
    }
    try {
      chrome.runtime.sendMessage({ type: 'BRAWL_DESKTOP_SYNC', payload: payload || { clear: true } }, function () {
        void chrome.runtime.lastError;
      });
    } catch (_err) {
      // ignore if extension context invalidated
    }
  }

  function stopLoopAndTimers() {
    if (scanTimerId) { clearTimeout(scanTimerId); scanTimerId = null; }
    if (loopTimerId) { clearInterval(loopTimerId); loopTimerId = null; }
  }

  function teardownAll() {
    cancelHoldTimer();
    stopLoopAndTimers();
    clearMiniNotice();
    analysisToken += 1;
    if (deactivateTimerId) { clearTimeout(deactivateTimerId); deactivateTimerId = null; }
    if (scanTickRafId !== null) { cancelAnimationFrame(scanTickRafId); scanTickRafId = null; }
    if (overlaySyncRafId !== null) { cancelAnimationFrame(overlaySyncRafId); overlaySyncRafId = null; }
    if (renderRafId !== null) { cancelAnimationFrame(renderRafId); renderRafId = null; }
    if (domObserver) { domObserver.disconnect(); domObserver = null; }
    if (boardResizeObserver) { boardResizeObserver.disconnect(); boardResizeObserver = null; }
    if (boardAttrObserver) { boardAttrObserver.disconnect(); boardAttrObserver = null; }
    unbindGlobalWindowListeners();
    if (rootHost && rootHost.parentNode) rootHost.parentNode.removeChild(rootHost);
    rootHost = null;
    shadowRoot = null;
    overlayLayerEl = null;
    panelLayerEl = null;
    btnLayerEl = null;
    lastOverlayKey = '';
    lastPanelKey = '';
    lastBtnKey = '';
    lastBoardMatch = null;
    trackedBoardEl = null;
    lastParsed = null;
    lastSuggestion = null;
    lastSignature = '';
    lastNotifiedKey = '';
    scanPhase = 'idle';
    analyzing = false;
    deactivating = false;
  }

  function triggerHoldDeactivate() {
    if (deactivating) return;
    deactivating = true;
    analysisToken += 1;
    stopLoopAndTimers();
    clearMiniNotice();
    lastSuggestion = null;
    lastSignature = '';
    scanPhase = 'idle';
    analyzing = false;
    currentSettings.panelOpen = false;
    currentSettings.scanningEnabled = false;
    render();

    deactivateTimerId = setTimeout(function () {
      deactivateTimerId = null;
      deactivating = false;
      savePatch({ active: false, panelOpen: false, scanningEnabled: false });
      teardownAll();
    }, 420);
  }

  function savePatch(patch, skipNotifyWeb) {
    var prevScanning = currentSettings.scanningEnabled;
    currentSettings = { ...currentSettings, ...patch };
    if (currentSettings.active === false) {
      currentSettings.panelOpen = false;
      currentSettings.scanningEnabled = false;
    }
    if (currentSettings.panelOpen || !currentSettings.scanningEnabled) {
      clearMiniNotice();
    }
    chrome.runtime.sendMessage({ type: 'BRAWL_SET_SETTINGS', patch: patch }, function () {
      void chrome.runtime.lastError;
    });
    if (!skipNotifyWeb && isNexusWebHost) {
      postToNexusHost('NEXUS_BRAWL_EXT_SYNC', { settings: currentSettings });
    }
    if (currentSettings.active && currentSettings.scanningEnabled && !prevScanning) {
      startVisualScan();
    } else if (currentSettings.active && !currentSettings.scanningEnabled) {
      analysisToken += 1;
      stopLoopAndTimers();
      lastSuggestion = null;
      lastSignature = '';
      scanPhase = 'idle';
      analyzing = false;
      scheduleRender();
    } else if (currentSettings.active && currentSettings.scanningEnabled && (patch.whichPlay || patch.botId || patch.timeLoopMs)) {
      if (patch.timeLoopMs) restartTimeLoop();
      if (scanPhase === 'ready' && lastParsed) analyzeIfNeeded(lastParsed.fen, true);
    }
  }

  function analyzeIfNeeded(fen, force) {
    if (!fen || !currentSettings.active || !currentSettings.scanningEnabled || deactivating) return;
    var sig = fen + '|' + currentSettings.whichPlay + '|' + currentSettings.botId;
    if (!force && sig === lastSignature) return;
    lastSignature = sig;
    var myToken = ++analysisToken;
    analyzing = true;
    scheduleRender();
    chrome.runtime.sendMessage(
      {
        type: 'BRAWL_SUGGEST',
        fen: fen,
        botId: currentSettings.botId,
        movetimeMs: Math.max(250, Math.min(2500, currentSettings.timeLoopMs - 100)),
      },
      function (resp) {
        if (chrome.runtime.lastError || myToken !== analysisToken) return;
        analyzing = false;
        if (resp && resp.ok && resp.data && currentSettings.scanningEnabled && !deactivating) {
          lastSuggestion = { fen: fen, ...resp.data };
          showMiniNoticeIfMinimized(lastSuggestion, fen);
        }
        scheduleRender();
      }
    );
  }

  function performScanTick() {
    if (!currentSettings.active || !currentSettings.scanningEnabled || deactivating || detectNexusHost()) return;
    var fairPlay = detectFairPlayState();
    var boardMatch = extractBoardElement();
    var parsed = boardMatch ? parseBoardPosition(boardMatch) : null;
    lastBoardMatch = boardMatch;
    attachBoardObservers(boardMatch ? boardMatch.el : null);

    if (!boardMatch || !parsed) {
      if (scanPhase !== 'not_found' || lastParsed !== null) {
        analysisToken += 1;
        lastParsed = null;
        lastSuggestion = null;
        lastSignature = '';
        analyzing = false;
        scanPhase = 'not_found';
        syncDesktopBridge({ clear: true });
        scheduleRender();
      }
      syncOverlayPosition();
      return;
    }

    if (fairPlay.isLivePvpLocked) {
      syncDesktopBridge({
        fen: parsed.fen,
        platform: boardMatch.platform || 'web',
        context: fairPlay.context || 'pvp_live',
        label: boardMatch.label || 'Browser Board',
        orientation: parsed.orientation,
        isLivePvpLocked: true,
        fairPlayReason: fairPlay.reason || 'Live competitive PvP match detected.',
        pageTitle: document.title || '',
        pageUrl: window.location.href || '',
      });
      if (scanPhase !== 'locked_pvp') {
        analysisToken += 1;
        lastParsed = parsed;
        lastSuggestion = null;
        lastSignature = '';
        analyzing = false;
        scanPhase = 'locked_pvp';
        scheduleRender();
      }
      syncOverlayPosition();
      return;
    }

    var boardChanged =
      !lastParsed ||
      lastParsed.fen !== parsed.fen ||
      lastParsed.orientation !== parsed.orientation ||
      scanPhase !== 'ready';

    lastParsed = parsed;
    scanPhase = 'ready';
    syncDesktopBridge({
      fen: parsed.fen,
      platform: boardMatch.platform || 'web',
      context: fairPlay.context || 'analysis',
      label: boardMatch.label || 'Browser Board',
      orientation: parsed.orientation,
      isLivePvpLocked: false,
      fairPlayReason: fairPlay.reason || null,
      pageTitle: document.title || '',
      pageUrl: window.location.href || '',
    });
    analyzeIfNeeded(parsed.fen, false);
    if (boardChanged) {
      scheduleRender();
    } else {
      syncOverlayPosition();
    }
  }

  function restartTimeLoop() {
    if (loopTimerId) clearInterval(loopTimerId);
    if (!currentSettings.active || !currentSettings.scanningEnabled) return;
    loopTimerId = setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      if (scanPhase !== 'scanning') performScanTick();
    }, currentSettings.timeLoopMs || 1000);
  }

  function startVisualScan() {
    if (!currentSettings.active || deactivating || detectNexusHost()) return;
    analysisToken += 1;
    stopLoopAndTimers();
    lastSuggestion = null;
    lastSignature = '';
    scanPhase = 'scanning';
    lastBoardMatch = extractBoardElement();
    attachBoardObservers(lastBoardMatch ? lastBoardMatch.el : null);
    lastParsed = lastBoardMatch ? parseBoardPosition(lastBoardMatch) : null;
    scheduleRender();

    scanTimerId = setTimeout(function () {
      scanTimerId = null;
      performScanTick();
      restartTimeLoop();
    }, 560);
  }

  function scheduleRender() {
    if (renderRafId !== null) return;
    renderRafId = requestAnimationFrame(function () {
      renderRafId = null;
      render();
    });
  }

  function getViewportBox() {
    var vv = window.visualViewport;
    return {
      w: vv ? vv.width : window.innerWidth,
      h: vv ? vv.height : window.innerHeight,
      ox: vv ? vv.offsetLeft : 0,
      oy: vv ? vv.offsetTop : 0,
    };
  }

  function render() {
    if (!currentSettings.active || detectNexusHost()) {
      teardownAll();
      return;
    }
    ensureMounted();
    var vp = getViewportBox();
    var vw = vp.w;
    var vh = vp.h;
    var btnX = clamp(
      currentSettings.buttonPos ? currentSettings.buttonPos.x : vp.ox + vw - BUTTON_SIZE - 18,
      vp.ox + 12,
      Math.max(vp.ox + 12, vp.ox + vw - BUTTON_SIZE - 12)
    );
    var btnY = clamp(
      currentSettings.buttonPos ? currentSettings.buttonPos.y : vp.oy + vh - BUTTON_SIZE - 24,
      vp.oy + 12,
      Math.max(vp.oy + 12, vp.oy + vh - BUTTON_SIZE - 12)
    );

    // 1. Update SVG Overlay Layer ONLY when move/phase/orientation changes (zero SVG flicker!)
    var activeUci =
      !deactivating &&
      lastSuggestion &&
      lastParsed &&
      lastSuggestion.fen === lastParsed.fen
        ? lastSuggestion.bestMoveUci
        : '';
    var nextOverlayKey =
      deactivating || !currentSettings.scanningEnabled || !lastBoardMatch || scanPhase === 'locked_pvp'
        ? 'NONE'
        : [
            scanPhase,
            lastParsed ? lastParsed.orientation : 'w',
            activeUci,
            currentSettings.overlayOpacity,
          ].join('|');

    if (nextOverlayKey !== lastOverlayKey) {
      lastOverlayKey = nextOverlayKey;
      overlayLayerEl.innerHTML =
        nextOverlayKey === 'NONE'
          ? ''
          : build3LayerPurpleOverlaySvg(
              lastParsed ? lastParsed.orientation : 'w',
              scanPhase,
              activeUci,
              lastParsed ? lastParsed.fen : ''
            );
    }
    syncOverlayPosition();
    if (nextOverlayKey !== 'NONE') {
      scheduleOverlaySync();
    }

    // 2. Update Panel Layer ONLY when panel state changes (skip while dragging panel for 60fps!)
    var bot = getActiveBot();
    var panelW = Math.min(344, Math.max(272, vw - 24));
    var defaultPx = vw < 540 ? Math.round(vp.ox + (vw - panelW) / 2) : vp.ox + vw - panelW - 22;
    var defaultPy = vw < 540 ? Math.max(vp.oy + 64, vp.oy + vh - 396) : vp.oy + vh - 432;
    var px = clamp(
      currentSettings.panelPos ? currentSettings.panelPos.x : defaultPx,
      vp.ox + 12,
      Math.max(vp.ox + 12, vp.ox + vw - panelW - 12)
    );
    var py = clamp(
      currentSettings.panelPos ? currentSettings.panelPos.y : defaultPy,
      vp.oy + 12,
      Math.max(vp.oy + 12, vp.oy + vh - 360)
    );

    var nextPanelKey =
      !currentSettings.panelOpen || deactivating
        ? 'CLOSED'
        : [
            scanPhase,
            currentSettings.scanningEnabled,
            currentSettings.whichPlay,
            currentSettings.botId,
            currentSettings.timeLoopMs,
            activeDrawer,
            analyzing,
            lastParsed ? lastParsed.orientation : 'w',
            lastSuggestion ? lastSuggestion.bestMoveSan + ':' + lastSuggestion.bestMoveUci + ':' + lastSuggestion.evalLabel : '',
          ].join('|');

    if (panelDragRef) {
      var dragPanel = shadowRoot.getElementById('nb-panel');
      if (dragPanel) {
        dragPanel.style.left = px + 'px';
        dragPanel.style.top = py + 'px';
      }
    } else if (nextPanelKey !== lastPanelKey) {
      lastPanelKey = nextPanelKey;
      if (nextPanelKey === 'CLOSED') {
        panelLayerEl.innerHTML = '';
      } else {
        var statusCard = '';
        if (scanPhase === 'scanning') {
          statusCard = '<div class="nb-card" style="color:#ddd6fe;font-size:12px;font-weight:600;">Scanning board geometry &amp; pieces...</div>';
        } else if (scanPhase === 'not_found') {
          statusCard = '<div class="nb-card" style="text-align:center;"><div style="font-size:13px;font-weight:700;letter-spacing:0.14em;color:#e9d5ff;">BOARD NOT FOUND</div><div style="font-size:11px;color:#94a3b8;margin-top:4px;">Open a supported chessboard on this page.</div></div>';
        } else if (scanPhase === 'locked_pvp') {
          statusCard = '<div class="nb-card" style="color:#fde68a;font-size:11px;">Live PvP Fair-Play Lock · Overlays paused.</div>';
        } else if (!currentSettings.scanningEnabled) {
          statusCard = '<div class="nb-card" style="color:#94a3b8;font-size:12px;">Auto-scan paused. Overlays cleared.</div>';
        } else if (analyzing && !lastSuggestion) {
          statusCard = '<div class="nb-card" style="color:#ddd6fe;font-size:12px;">Evaluating with ' + bot.name + '...</div>';
        } else if (lastSuggestion && lastSuggestion.bestMoveSan) {
          var u = lastSuggestion.bestMoveUci || '';
          statusCard =
            '<div class="nb-card">' +
            '<div style="display:flex;justify-content:space-between;align-items:baseline;">' +
            '<div><strong style="font-size:17px;color:#fff;">' + lastSuggestion.bestMoveSan + '</strong> <span style="font-family:monospace;font-size:12px;color:#d8b4fe;margin-left:6px;">' + u.slice(0, 2) + ' → ' + u.slice(2, 4) + '</span></div>' +
            '<span style="font-family:monospace;font-size:12px;font-weight:700;color:#a5b4fc;">' + (lastSuggestion.evalLabel || '0.00') + '</span>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;font-size:11px;color:#94a3b8;margin-top:4px;">' +
            '<span>' + bot.name + ' · ' + formatRating(bot) + '</span>' +
            '<span style="font-family:monospace;">d' + (lastSuggestion.depth || 1) + '</span>' +
            '</div></div>';
        } else {
          statusCard = '<div class="nb-card" style="color:#94a3b8;font-size:12px;">Press Scan to start continuous monitoring.</div>';
        }

        var drawerHtml = '';
        if (activeDrawer === 'switch') {
          drawerHtml =
            '<div class="nb-card" style="max-height:190px;overflow-y:auto;display:flex;flex-direction:column;gap:5px;">' +
            officialBots.map(function (b) {
              var sel = b.id === currentSettings.botId;
              return '<button class="nb-sec-btn nb-bot-opt" data-bot="' + b.id + '" style="display:flex;justify-content:space-between;text-align:left;padding:7px 9px;' + (sel ? 'border-color:#a855f7;background:rgba(147,51,234,0.28);color:#fff;' : '') + '"><span>' + b.name + '</span><span style="font-family:monospace;color:#d8b4fe;">' + formatRating(b) + '</span></button>';
            }).join('') +
            '</div>';
        } else if (activeDrawer === 'timeloop') {
          drawerHtml =
            '<div class="nb-card"><div class="nb-row3">' +
            TIME_LOOP_OPTIONS.map(function (opt) {
              var sel = opt.ms === currentSettings.timeLoopMs;
              return '<button class="nb-sec-btn nb-loop-opt" data-ms="' + opt.ms + '" style="padding:7px 4px;' + (sel ? 'border-color:#818cf8;background:rgba(99,102,241,0.22);color:#fff;' : '') + '">' + opt.label + '</button>';
            }).join('') +
            '</div></div>';
        }

        panelLayerEl.innerHTML =
          '<div id="nb-panel" class="nb-panel" style="left:' + px + 'px;top:' + py + 'px;">' +
          '<div id="nb-panel-hdr" class="nb-header">' +
          '<div><span style="font-size:12px;font-weight:700;letter-spacing:0.14em;">BRAWL</span> <span style="font-size:11px;color:#c4b5fd;margin-left:6px;">· ' + (lastParsed && lastParsed.orientation === 'b' ? 'Black POV' : 'White POV') + '</span></div>' +
          '<span style="font-family:monospace;font-size:10px;font-weight:600;color:' + (currentSettings.scanningEnabled ? '#d8b4fe' : '#64748b') + ';text-transform:uppercase;">' + resolveLifecycleLabel() + '</span>' +
          '</div>' +
          '<div class="nb-body">' +
          statusCard +
          '<div>' +
          '<div style="display:flex;justify-content:space-between;font-size:11px;font-weight:600;color:#cbd5e1;margin-bottom:6px;"><span>Which Play?</span><span style="font-family:monospace;color:#d8b4fe;">' + (currentSettings.whichPlay === 'w' ? 'White' : 'Black') + '</span></div>' +
          '<div class="nb-row2">' +
          '<button class="nb-ctrl-btn' + (currentSettings.whichPlay === 'w' ? ' active' : '') + '" data-wp="w" type="button">WHITE</button>' +
          '<button class="nb-ctrl-btn' + (currentSettings.whichPlay === 'b' ? ' active' : '') + '" data-wp="b" type="button">BLACK</button>' +
          '</div></div>' +
          '<div class="nb-row3">' +
          '<button id="nb-btn-switch" class="nb-ctrl-btn' + (activeDrawer === 'switch' ? ' active' : '') + '" type="button"><div>SWITCH</div><div style="font-size:10px;color:#94a3b8;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + bot.name + '</div></button>' +
          '<button id="nb-btn-loop" class="nb-ctrl-btn' + (activeDrawer === 'timeloop' ? ' active' : '') + '" type="button"><div>TIME LOOP</div><div style="font-size:10px;color:#a5b4fc;font-family:monospace;margin-top:2px;">' + formatLoopLabel(currentSettings.timeLoopMs) + '</div></button>' +
          '<button id="nb-btn-scanstop" class="nb-ctrl-btn ' + (currentSettings.scanningEnabled ? 'stop' : 'scan') + '" type="button"><div>' + (currentSettings.scanningEnabled ? 'STOP' : 'SCAN') + '</div><div style="font-size:10px;opacity:0.85;margin-top:2px;">Auto-Scan</div></button>' +
          '</div>' +
          drawerHtml +
          '</div></div>';

        bindPanelEvents();
      }
    } else if (currentSettings.panelOpen && !deactivating) {
      var existingPanel = shadowRoot.getElementById('nb-panel');
      if (existingPanel) {
        existingPanel.style.left = px + 'px';
        existingPanel.style.top = py + 'px';
      }
    }

    // 3. Update Floating Button Layer
    var isScanVisual = !deactivating && (scanPhase === 'scanning' || (currentSettings.scanningEnabled && analyzing));
    var nextBtnKey = [
      deactivating,
      isScanVisual,
      currentSettings.scanningEnabled,
      currentSettings.panelOpen,
      scanPhase,
      holdProgress > 0 ? Math.round(holdProgress * 100) : 0,
      miniNotice ? miniNotice.san + ':' + miniNotice.evalLabel : '',
      btnX > vw * 0.45 ? 'L' : 'R',
    ].join('|');

    if (dragRef && dragRef.moved) {
      var liveBtn = shadowRoot.getElementById('nb-float-btn');
      if (liveBtn) {
        liveBtn.style.transform = 'translate3d(' + btnX + 'px, ' + btnY + 'px, 0)';
      }
    } else if (nextBtnKey !== lastBtnKey) {
      lastBtnKey = nextBtnKey;
      var notFoundTip =
        !deactivating && !currentSettings.panelOpen && currentSettings.scanningEnabled && scanPhase === 'not_found' && holdProgress === 0
          ? '<div class="nb-notfound-tip" style="left:' + (btnX > vw * 0.45 ? btnX - 152 : btnX + 64) + 'px;top:' + (btnY + 12) + 'px;">BOARD NOT FOUND</div>'
          : '';

      var miniTipHtml =
        !deactivating && !currentSettings.panelOpen && miniNotice && scanPhase === 'ready' && holdProgress === 0
          ? '<div class="nb-mini-tip" style="left:' + (btnX > vw * 0.45 ? btnX - 168 : btnX + 64) + 'px;top:' + (btnY + 10) + 'px;"><strong style="color:#fff;">' + miniNotice.san + '</strong> <span style="font-family:monospace;color:#d8b4fe;margin-left:4px;">' + miniNotice.fromSquare + '→' + miniNotice.toSquare + '</span> <span style="font-family:monospace;color:#a5b4fc;margin-left:4px;">' + miniNotice.evalLabel + '</span></div>'
          : '';

      var deactivateTip =
        deactivating
          ? '<div class="nb-notfound-tip" style="left:' + (btnX > vw * 0.45 ? btnX - 134 : btnX + 64) + 'px;top:' + (btnY + 12) + 'px;">BRAWL Disabled</div>'
          : '';

      var ringHtml = '';
      var holdTipHtml = '';
      if (!deactivating && holdProgress > 0) {
        var offset = RING_C * (1 - holdProgress);
        ringHtml =
          '<svg viewBox="0 0 56 56" style="position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);pointer-events:none;">' +
          '<circle cx="28" cy="28" r="' + RING_R + '" fill="none" stroke="rgba(251,113,133,0.24)" stroke-width="3"/>' +
          '<circle cx="28" cy="28" r="' + RING_R + '" fill="none" stroke="#FB7185" stroke-width="3" stroke-dasharray="' + RING_C + '" stroke-dashoffset="' + offset + '" stroke-linecap="round"/>' +
          '</svg>';
        holdTipHtml =
          '<div class="nb-hold-tip" style="left:' + (btnX > vp.ox + vw * 0.45 ? btnX - 156 : btnX + 64) + 'px;top:' + (btnY + 12) + 'px;">Hold to disable (' + Math.max(1, Math.ceil((1 - holdProgress) * 5)) + 's)</div>';
      }

      var orbitHtml =
        isScanVisual && holdProgress === 0
          ? '<svg class="nb-orbit" viewBox="0 0 56 56" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;"><circle cx="28" cy="28" r="25" fill="none" stroke="#D8B4FE" stroke-width="2.2" stroke-dasharray="38 119" stroke-linecap="round"/></svg>'
          : '';

      var btnClass = 'nb-btn' + (deactivating ? ' deactivating' : isScanVisual ? ' scanning' : !currentSettings.scanningEnabled ? ' paused' : '');
      btnLayerEl.innerHTML =
        notFoundTip +
        miniTipHtml +
        deactivateTip +
        holdTipHtml +
        '<button id="nb-float-btn" class="' + btnClass + '" style="transform:translate3d(' + btnX + 'px,' + btnY + 'px,0);" title="Tap to open BRAWL · Drag anywhere · Hold 5s to disable">' +
        '<span class="nb-core-glow" aria-hidden="true"></span>' +
        orbitHtml +
        ringHtml +
        '<svg viewBox="0 0 64 64" width="30" height="30" style="position:relative;z-index:2;" aria-hidden="true">' +
        '<path d="M19 48 V16 L32 33" fill="none" stroke="#A5B4FC" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M45 16 V48 L32 31" fill="none" stroke="#C084FC" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M14 39 L50 25" fill="none" stroke="#F3E8FF" stroke-width="2.1" stroke-linecap="round"/>' +
        '</svg></button>';

      bindButtonEvents(btnX, btnY);
    } else {
      var idleBtn = shadowRoot.getElementById('nb-float-btn');
      if (idleBtn) {
        idleBtn.style.transform = 'translate3d(' + btnX + 'px,' + btnY + 'px,0)';
      }
    }
  }

  function bindButtonEvents(btnX, btnY) {
    if (!shadowRoot) return;
    var btn = shadowRoot.getElementById('nb-float-btn');
    if (btn) {
      btn.oncontextmenu = function (e) { e.preventDefault(); };
      btn.onpointerdown = function (e) {
        if ((e.pointerType === 'mouse' && e.button !== 0) || deactivating) return;
        e.preventDefault();
        try { btn.setPointerCapture(e.pointerId); } catch (_err) {}
        var startedAt = performance.now();
        dragRef = { pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, ox: btnX, oy: btnY, moved: false, startedAt: startedAt, deactivated: false };
        var tickHold = function (now) {
          if (!dragRef || dragRef.moved || dragRef.deactivated) {
            cancelHoldTimer();
            return;
          }
          var elapsed = now - dragRef.startedAt;
          if (elapsed >= LONG_PRESS_MS) {
            dragRef.deactivated = true;
            cancelHoldTimer();
            triggerHoldDeactivate();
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
  }

  function bindPanelEvents() {
    if (!shadowRoot) return;
    shadowRoot.querySelectorAll('[data-wp]').forEach(function (el) {
      el.onclick = function () {
        savePatch({ whichPlay: el.getAttribute('data-wp') === 'b' ? 'b' : 'w' });
        render();
      };
    });

    var swBtn = shadowRoot.getElementById('nb-btn-switch');
    if (swBtn) swBtn.onclick = function () { activeDrawer = activeDrawer === 'switch' ? 'none' : 'switch'; render(); };

    var loopBtn = shadowRoot.getElementById('nb-btn-loop');
    if (loopBtn) loopBtn.onclick = function () { activeDrawer = activeDrawer === 'timeloop' ? 'none' : 'timeloop'; render(); };

    var ssBtn = shadowRoot.getElementById('nb-btn-scanstop');
    if (ssBtn) {
      ssBtn.onclick = function () {
        if (currentSettings.scanningEnabled) savePatch({ scanningEnabled: false });
        else savePatch({ scanningEnabled: true });
      };
    }

    shadowRoot.querySelectorAll('.nb-bot-opt').forEach(function (el) {
      el.onclick = function () {
        activeDrawer = 'none';
        savePatch({ botId: el.getAttribute('data-bot') });
        render();
      };
    });

    shadowRoot.querySelectorAll('.nb-loop-opt').forEach(function (el) {
      el.onclick = function () {
        activeDrawer = 'none';
        savePatch({ timeLoopMs: Number(el.getAttribute('data-ms')) });
        render();
      };
    });

    var hdr = shadowRoot.getElementById('nb-panel-hdr');
    var pnl = shadowRoot.getElementById('nb-panel');
    if (hdr && pnl) {
      hdr.onpointerdown = function (e) {
        if ((e.pointerType === 'mouse' && e.button !== 0) || e.target.closest('button')) return;
        e.preventDefault();
        var rect = pnl.getBoundingClientRect();
        panelDragRef = { pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, ox: rect.left, oy: rect.top, w: rect.width || 344, h: pnl.offsetHeight || 372 };
      };
    }
  }

  function onOutsidePointerDown(e) {
    if (!currentSettings.active || !currentSettings.panelOpen || deactivating || !shadowRoot) return;
    var path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    var pnl = shadowRoot.getElementById('nb-panel');
    var btn = shadowRoot.getElementById('nb-float-btn');
    if ((pnl && path.indexOf(pnl) !== -1) || (btn && path.indexOf(btn) !== -1)) {
      return;
    }
    savePatch({ panelOpen: false });
    render();
  }

  function onPointerMoveWindow(e) {
    var vp = getViewportBox();
    if (dragRef && dragRef.pointerId === e.pointerId && !dragRef.deactivated) {
      if (Math.hypot(e.clientX - dragRef.sx, e.clientY - dragRef.sy) > DRAG_THRESHOLD_PX) {
        dragRef.moved = true;
        cancelHoldTimer();
      }
      if (dragRef.moved) {
        currentSettings.buttonPos = {
          x: clamp(dragRef.ox + (e.clientX - dragRef.sx), vp.ox + 12, Math.max(vp.ox + 12, vp.ox + vp.w - BUTTON_SIZE - 12)),
          y: clamp(dragRef.oy + (e.clientY - dragRef.sy), vp.oy + 12, Math.max(vp.oy + 12, vp.oy + vp.h - BUTTON_SIZE - 12)),
        };
        scheduleRender();
      }
    } else if (panelDragRef && panelDragRef.pointerId === e.pointerId) {
      currentSettings.panelPos = {
        x: clamp(panelDragRef.ox + (e.clientX - panelDragRef.sx), vp.ox + 12, Math.max(vp.ox + 12, vp.ox + vp.w - (panelDragRef.w || 344) - 12)),
        y: clamp(panelDragRef.oy + (e.clientY - panelDragRef.sy), vp.oy + 12, Math.max(vp.oy + 12, vp.oy + vp.h - (panelDragRef.h || 372) - 12)),
      };
      scheduleRender();
    }
  }

  function onPointerUpWindow(e) {
    if (dragRef && dragRef.pointerId === e.pointerId) {
      var moved = dragRef.moved;
      var deactivated = dragRef.deactivated;
      var pos = currentSettings.buttonPos;
      var wasCancelled = e.type === 'pointercancel';
      dragRef = null;
      cancelHoldTimer();
      if (!deactivated && !deactivating) {
        if (moved) {
          savePatch({ buttonPos: pos });
        } else if (!wasCancelled) {
          if (!currentSettings.panelOpen) {
            if (currentSettings.scanningEnabled) {
              savePatch({ panelOpen: true });
            } else {
              savePatch({ panelOpen: true, scanningEnabled: true });
            }
          } else if (!currentSettings.scanningEnabled) {
            savePatch({ scanningEnabled: true });
          } else {
            savePatch({ panelOpen: false });
          }
        }
        render();
      }
    }
    if (panelDragRef && panelDragRef.pointerId === e.pointerId) {
      panelDragRef = null;
      savePatch({ panelPos: currentSettings.panelPos });
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible' && currentSettings.active && currentSettings.scanningEnabled && !deactivating && !detectNexusHost()) {
      if (scanPhase !== 'scanning') performScanTick();
    }
  }

  function onViewportChange() {
    if (!currentSettings.active || deactivating || detectNexusHost()) return;
    scheduleOverlaySync(180);
    if (!dragRef && !panelDragRef) {
      scheduleRender();
    }
  }

  function scheduleScanTick() {
    if (scanTickRafId !== null) return;
    scanTickRafId = requestAnimationFrame(function () {
      scanTickRafId = null;
      if (currentSettings.active && !deactivating && !detectNexusHost()) {
        if (currentSettings.scanningEnabled && scanPhase !== 'scanning') performScanTick();
        else syncOverlayPosition();
      }
    });
  }

  function bindGlobalWindowListeners() {
    if (globalListenersBound) return;
    globalListenersBound = true;
    window.addEventListener('pointerdown', onOutsidePointerDown, true);
    window.addEventListener('pointermove', onPointerMoveWindow);
    window.addEventListener('pointerup', onPointerUpWindow);
    window.addEventListener('pointercancel', onPointerUpWindow);
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onViewportChange, { passive: true });
      window.visualViewport.addEventListener('scroll', onViewportChange, { passive: true });
    }
  }

  function unbindGlobalWindowListeners() {
    if (!globalListenersBound) return;
    globalListenersBound = false;
    window.removeEventListener('pointerdown', onOutsidePointerDown, true);
    window.removeEventListener('pointermove', onPointerMoveWindow);
    window.removeEventListener('pointerup', onPointerUpWindow);
    window.removeEventListener('pointercancel', onPointerUpWindow);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, { capture: true });
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', onViewportChange);
      window.visualViewport.removeEventListener('scroll', onViewportChange);
    }
  }

  function isMutationBoardRelevant(mutation) {
    var target = mutation.target;
    if (!(target instanceof Element)) return false;
    if (target.id === HOST_ID || target.closest('[data-brawl-internal="true"]')) return false;
    if (mutation.type === 'attributes') {
      if (
        mutation.attributeName === 'data-fen' ||
        mutation.attributeName === 'fen' ||
        mutation.attributeName === 'data-orientation' ||
        mutation.attributeName === 'data-nexus-board'
      ) {
        return true;
      }
      return Boolean(target.closest(BOARD_SELECTOR));
    }
    if (mutation.type === 'childList') {
      if (target.closest(BOARD_SELECTOR)) return true;
      for (var i = 0; i < mutation.addedNodes.length; i++) {
        var added = mutation.addedNodes[i];
        if (added instanceof Element && (added.matches(BOARD_SELECTOR) || added.querySelector(BOARD_SELECTOR))) {
          return true;
        }
      }
      for (var j = 0; j < mutation.removedNodes.length; j++) {
        var rem = mutation.removedNodes[j];
        if (rem instanceof Element && (rem.matches(BOARD_SELECTOR) || rem.querySelector(BOARD_SELECTOR))) {
          return true;
        }
      }
    }
    return false;
  }

  function startObserver() {
    if (detectNexusHost()) return;
    if (domObserver) domObserver.disconnect();
    domObserver = new MutationObserver(function (mutations) {
      if (!currentSettings.active || !currentSettings.scanningEnabled || scanPhase === 'scanning' || deactivating || detectNexusHost()) {
        return;
      }
      for (var i = 0; i < mutations.length; i++) {
        if (isMutationBoardRelevant(mutations[i])) {
          scheduleScanTick();
          break;
        }
      }
    });
    domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['fen', 'data-fen', 'data-orientation', 'class', 'style'],
    });
  }

  bindNexusWebBridge();

  chrome.runtime.sendMessage({ type: 'BRAWL_GET_BOTS' }, function (resp) {
    if (chrome.runtime.lastError) return;
    if (resp && Array.isArray(resp.bots) && resp.bots.length > 0) {
      officialBots = resp.bots;
      lastPanelKey = '';
      scheduleRender();
    }
  });

  chrome.runtime.sendMessage({ type: 'BRAWL_GET_SETTINGS' }, function (resp) {
    if (chrome.runtime.lastError) return;
    if (resp && resp.settings) {
      currentSettings = { ...currentSettings, ...resp.settings };
      if (currentSettings.active && !detectNexusHost()) {
        startObserver();
        if (currentSettings.scanningEnabled) startVisualScan();
        else render();
      }
    }
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && changes.brawlSettings && changes.brawlSettings.newValue) {
      var next = changes.brawlSettings.newValue;
      var prevScan = currentSettings.scanningEnabled;
      currentSettings = { ...currentSettings, ...next };
      if (!currentSettings.active || detectNexusHost()) {
        teardownAll();
      } else {
        startObserver();
        if (currentSettings.scanningEnabled && !prevScan) startVisualScan();
        else if (!currentSettings.scanningEnabled) {
          analysisToken += 1;
          stopLoopAndTimers();
          scanPhase = 'idle';
          lastSuggestion = null;
          lastSignature = '';
          render();
        } else {
          restartTimeLoop();
          if (scanPhase === 'ready') performScanTick();
          else render();
        }
      }
    }
  });
})();
