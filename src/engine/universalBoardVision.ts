import type { Color, Piece, PieceType } from '../../shared/chessRules';
import type { BrawlBoardContext, BrawlPlatformKind, DetectedBoardInfo } from '../types/brawl';
import { validateChessPosition, visualGridToFen } from './fenValidator';

const VALID_CONTEXTS = new Set<BrawlBoardContext>([
  'analysis',
  'practice',
  'bot_game',
  'puzzles',
  'openings',
  'custom_lab',
  'pvp_live',
  'sandbox',
]);

export interface ScreenVisionResult {
  found: boolean;
  uncertain: boolean;
  confidence: number;
  rect: { left: number; top: number; width: number; height: number } | null;
  fen: string | null;
  orientation: Color;
  turn: Color;
  legalMovesCount: number;
  reason: string | null;
}

const PIECE_MAP_CHAR: Record<string, PieceType> = {
  p: 'p',
  n: 'n',
  b: 'b',
  r: 'r',
  q: 'q',
  k: 'k',
};

function detectBoardOrientation(boardEl: HTMLElement): Color {
  if (
    boardEl.dataset.orientation === 'b' ||
    boardEl.classList.contains('flipped') ||
    boardEl.hasAttribute('flipped') ||
    Boolean(boardEl.closest('.orientation-black'))
  ) {
    return 'b';
  }
  const coordRoot = boardEl.shadowRoot || boardEl;
  const firstRankLabel = coordRoot.querySelector<HTMLElement>(
    '.coordinate-light, .coordinate-dark, .coordinates text, coords.ranks coord'
  );
  if (firstRankLabel) {
    const txt = (firstRankLabel.textContent || '').trim();
    const labelRect = firstRankLabel.getBoundingClientRect();
    const boardRect = boardEl.getBoundingClientRect();
    if (boardRect.height > 80 && txt === '1' && labelRect.top < boardRect.top + boardRect.height * 0.25) {
      return 'b';
    }
    if (boardRect.height > 80 && txt === '8' && labelRect.top > boardRect.top + boardRect.height * 0.75) {
      return 'b';
    }
  }
  return 'w';
}

function parseChessComPieceClasses(boardEl: HTMLElement): { fen: string; orientation: Color } | null {
  const queryRoot = boardEl.shadowRoot || boardEl;
  const pieceNodes = queryRoot.querySelectorAll<HTMLElement>('.piece, [data-piece]');
  if (pieceNodes.length < 2) return null;

  const orientation = detectBoardOrientation(boardEl);
  const boardRect = boardEl.getBoundingClientRect();
  const sqW = boardRect.width / 8;
  const sqH = boardRect.height / 8;

  const grid: (Piece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  let matched = 0;

  pieceNodes.forEach((node) => {
    const cls = node.className || '';
    const dataPiece = node.getAttribute('data-piece') || '';
    const bgStyle = node.style?.backgroundImage || '';
    const pieceMatch =
      cls.match(/\b([wb])([pnbrqk])\b/) ||
      dataPiece.match(/^([wb])([pnbrqk])$/i) ||
      bgStyle.match(/\/([wb])([pnbrqk])\.(?:png|svg|webp)/i);
    if (!pieceMatch) return;

    const color = pieceMatch[1].toLowerCase() as Color;
    const type = PIECE_MAP_CHAR[pieceMatch[2].toLowerCase()];
    if (!type) return;

    let file = -1;
    let rank = -1;
    const sqMatch = cls.match(/\bsquare-(\d)(\d)\b/);
    if (sqMatch) {
      file = Number.parseInt(sqMatch[1], 10) - 1;
      rank = Number.parseInt(sqMatch[2], 10) - 1;
    } else if (boardRect.width >= 120 && boardRect.height >= 120) {
      const pRect = node.getBoundingClientRect();
      if (pRect.width > 4 && pRect.height > 4) {
        const cx = pRect.left + pRect.width / 2 - boardRect.left;
        const cy = pRect.top + pRect.height / 2 - boardRect.top;
        const vc = Math.max(0, Math.min(7, Math.floor(cx / sqW)));
        const vr = Math.max(0, Math.min(7, Math.floor(cy / sqH)));
        file = orientation === 'b' ? 7 - vc : vc;
        rank = orientation === 'b' ? vr : 7 - vr;
      }
    }

    if (file < 0 || file > 7 || rank < 0 || rank > 7) return;
    const row = 7 - rank;
    grid[row][file] = { color, type };
    matched += 1;
  });

  if (matched < 2) return null;

  const ranks: string[] = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let rankStr = '';
    for (let c = 0; c < 8; c++) {
      const p = grid[r][c];
      if (!p) {
        empty += 1;
      } else {
        if (empty > 0) {
          rankStr += String(empty);
          empty = 0;
        }
        rankStr += p.color === 'w' ? p.type.toUpperCase() : p.type;
      }
    }
    if (empty > 0) rankStr += String(empty);
    ranks.push(rankStr);
  }
  const fen = `${ranks.join('/')} w - - 0 1`;
  return { fen, orientation };
}

function parseLichessPieceNodes(boardEl: HTMLElement): { fen: string; orientation: Color } | null {
  const rect = boardEl.getBoundingClientRect();
  if (rect.width < 120 || rect.height < 120) return null;
  const sqW = rect.width / 8;
  const sqH = rect.height / 8;
  const orientation: Color = boardEl.closest('.orientation-black') ? 'b' : 'w';

  const pieces = boardEl.querySelectorAll<HTMLElement>('piece');
  if (pieces.length < 2) return null;

  const visualGrid: (Piece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  let matched = 0;

  pieces.forEach((p) => {
    const cls = p.className || '';
    const color: Color | null = /\bwhite\b/.test(cls) ? 'w' : /\bblack\b/.test(cls) ? 'b' : null;
    const type: PieceType | null =
      /\bpawn\b/.test(cls)
        ? 'p'
        : /\bknight\b/.test(cls)
          ? 'n'
          : /\bbishop\b/.test(cls)
            ? 'b'
            : /\brook\b/.test(cls)
              ? 'r'
              : /\bqueen\b/.test(cls)
                ? 'q'
                : /\bking\b/.test(cls)
                  ? 'k'
                  : null;
    if (!color || !type) return;

    const pRect = p.getBoundingClientRect();
    const cx = pRect.left + pRect.width / 2 - rect.left;
    const cy = pRect.top + pRect.height / 2 - rect.top;
    const vc = Math.max(0, Math.min(7, Math.floor(cx / sqW)));
    const vr = Math.max(0, Math.min(7, Math.floor(cy / sqH)));
    visualGrid[vr][vc] = { color, type };
    matched += 1;
  });

  if (matched < 2) return null;
  const fen = visualGridToFen(visualGrid, orientation, 'w');
  if (!fen) return null;
  return { fen, orientation };
}

function classifyHostPlatform(el: HTMLElement): BrawlPlatformKind {
  if (el.dataset.nexusBoard === 'true') return 'nexus';
  if (typeof window !== 'undefined') {
    const h = window.location.hostname.toLowerCase();
    if (h.includes('chess.com')) return 'chesscom';
    if (h.includes('lichess.org')) return 'lichess';
    if (h.includes('facebook.com') || h.includes('fb.com')) return 'facebook';
  }
  if (el.matches('wc-chess-board, chess-board, #board-layout-chessboard .board')) return 'chesscom';
  if (el.matches('cg-board')) return 'lichess';
  return 'web';
}

function parseClockSecondsFromDom(): number | null {
  if (typeof document === 'undefined') return null;
  const clockEl = document.querySelector<HTMLElement>(
    '.clock-bottom .clock-time-monospace, .rclock-bottom .time, [data-player-clock="active"]'
  );
  if (!clockEl) return null;
  const txt = (clockEl.textContent || '').trim();
  const mmss = txt.match(/^(\d+):(\d{2})(?:\.\d+)?$/);
  if (mmss) {
    return Number.parseInt(mmss[1], 10) * 60 + Number.parseInt(mmss[2], 10);
  }
  return null;
}

const detectedBoardElements = new Map<string, HTMLElement>();

export function getDetectedBoardElement(boardId: string | undefined | null): HTMLElement | null {
  if (!boardId) return null;
  const el = detectedBoardElements.get(boardId) || null;
  if (el && !el.isConnected) {
    detectedBoardElements.delete(boardId);
    return null;
  }
  return el;
}

/**
 * Universal DOM chessboard detector supporting NEXORA, Chess.com, Lichess,
 * Facebook embeds, and standard data-fen/ARIA chess boards.
 */
export function detectUniversalDomBoards(preferredBoardId?: string | null): DetectedBoardInfo[] {
  if (typeof document === 'undefined') return [];
  const results: DetectedBoardInfo[] = [];
  const seenElements = new Set<HTMLElement>();
  detectedBoardElements.clear();

  // 1. Explicit NEXORA & attribute-tagged boards
  const selector = [
    '[data-nexus-board="true"]',
    'wc-chess-board',
    'chess-board',
    '#board-layout-chessboard .board',
    'cg-board',
    '[data-chess-board="true"]',
    '[data-fen]',
  ].join(',');

  const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));

  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (seenElements.has(el)) continue;
    if (el.dataset.brawlInternal === 'true' || el.closest('[data-brawl-internal="true"], [data-brawl-panel="true"]')) continue;
    seenElements.add(el);

    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) continue;
    // Skip hidden/invisible boards (visibility:hidden, opacity:0, display:none ancestor)
    if (typeof el.checkVisibility === 'function') {
      try {
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      } catch {
        // fallback below
      }
    }
    let hiddenAncestor = false;
    let visCur: HTMLElement | null = el;
    while (visCur) {
      const cs = window.getComputedStyle(visCur);
      if (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        cs.visibility === 'collapse' ||
        Number.parseFloat(cs.opacity || '1') <= 0.01
      ) {
        hiddenAncestor = true;
        break;
      }
      visCur = visCur.parentElement;
    }
    if (hiddenAncestor) continue;
    // Ensure reasonably square board geometry
    const ratio = rect.width / rect.height;
    if (ratio < 0.72 || ratio > 1.38) continue;

    let fen = el.dataset.fen?.trim() || el.getAttribute('fen')?.trim() || '';
    let orientation: Color = detectBoardOrientation(el);

    if (!fen && el.matches('wc-chess-board, chess-board, #board-layout-chessboard .board')) {
      const parsed = parseChessComPieceClasses(el);
      if (parsed) {
        fen = parsed.fen;
        orientation = parsed.orientation;
      }
    } else if (!fen && el.matches('cg-board')) {
      const parsed = parseLichessPieceNodes(el);
      if (parsed) {
        fen = parsed.fen;
        orientation = parsed.orientation;
      }
    }

    if (!fen) continue;

    const validated = validateChessPosition(fen);
    if (!validated.valid || !validated.state) continue;

    const rawCtx = el.dataset.boardContext as BrawlBoardContext | undefined;
    const context: BrawlBoardContext = rawCtx && VALID_CONTEXTS.has(rawCtx) ? rawCtx : 'analysis';
    const isPvpLive = context === 'pvp_live';
    const platform = classifyHostPlatform(el);
    const id = el.dataset.boardId || `${platform}-board-${i}`;
    const label = el.dataset.boardLabel || (platform === 'chesscom' ? 'Chess.com Board' : platform === 'lichess' ? 'Lichess Board' : platform === 'facebook' ? 'Facebook Chess Board' : 'Chessboard');

    detectedBoardElements.set(id, el);

    results.push({
      id,
      label,
      platform,
      source: el.dataset.manualPick === 'true' ? 'manual_pick' : platform === 'nexus' ? 'nexus_dom' : 'external_dom',
      context,
      fen: validated.fen,
      orientation,
      turn: validated.state.turn,
      legalMovesCount: validated.legalMovesCount,
      confidence: 100,
      clockRemainingSec: parseClockSecondsFromDom(),
      isLivePvpLocked: isPvpLive,
      fairPlayReason: isPvpLive
        ? 'Live PvP match detected. Live move overlays are paused for Fair Play.'
        : null,
      rect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      },
    });
  }

  if (preferredBoardId) {
    const idx = results.findIndex((b) => b.id === preferredBoardId);
    if (idx > 0) {
      const [picked] = results.splice(idx, 1);
      results.unshift(picked);
    }
  } else {
    results.sort((a, b) => {
      const areaA = (a.rect?.width || 0) * (a.rect?.height || 0);
      const areaB = (b.rect?.width || 0) * (b.rect?.height || 0);
      return areaB - areaA;
    });
  }

  return results;
}

/**
 * Local Computer Vision Chessboard Detector & 64-Square Piece Classifier
 * operating directly on a captured video frame canvas (for any site/app/tab).
 */
export function detectBoardFromCanvasFrame(
  canvas: HTMLCanvasElement,
  viewportW: number,
  viewportH: number
): ScreenVisionResult {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const w = canvas.width;
  const h = canvas.height;
  if (!ctx || w < 160 || h < 160) {
    return {
      found: false,
      uncertain: false,
      confidence: 0,
      rect: null,
      fen: null,
      orientation: 'w',
      turn: 'w',
      legalMovesCount: 0,
      reason: 'Screen capture frame too small.',
    };
  }

  const img = ctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = 0.299 * img[p] + 0.587 * img[p + 1] + 0.114 * img[p + 2];
  }

  // Row & column high-gradient edge profiles to find checkerboard grid candidate
  const rowEdge = new Float32Array(h);
  const colEdge = new Float32Array(w);
  for (let y = 1; y < h - 1; y++) {
    let rSum = 0;
    const off = y * w;
    for (let x = 1; x < w - 1; x++) {
      const gx = Math.abs(lum[off + x + 1] - lum[off + x - 1]);
      const gy = Math.abs(lum[(y + 1) * w + x] - lum[(y - 1) * w + x]);
      if (gx > 18) colEdge[x] += 1;
      if (gy > 18) rSum += 1;
    }
    rowEdge[y] = rSum;
  }

  // Evaluate candidate square windows at multi-scale sizes for 8x8 periodicity
  const minSide = Math.max(120, Math.round(Math.min(w, h) * 0.22));
  const maxSide = Math.round(Math.min(w, h) * 0.92);
  let bestScore = -1;
  let bestBox: { x: number; y: number; size: number } | null = null;

  for (let size = minSide; size <= maxSide; size += Math.max(18, Math.round((maxSide - minSide) / 14))) {
    const step = Math.max(14, Math.round(size / 8));
    const sq = size / 8;
    for (let y = 8; y + size < h - 8; y += step) {
      for (let x = 8; x + size < w - 8; x += step) {
        // Sample center luminance of all 64 squares (alternating checkerboard parity check)
        let evenSum = 0;
        let oddSum = 0;
        let evenSq = 0;
        let oddSq = 0;
        for (let r = 0; r < 8; r++) {
          const cy = Math.min(h - 1, Math.round(y + (r + 0.22) * sq));
          for (let c = 0; c < 8; c++) {
            const cx = Math.min(w - 1, Math.round(x + (c + 0.22) * sq));
            const v = lum[cy * w + cx];
            if ((r + c) % 2 === 0) {
              evenSum += v;
              evenSq += v * v;
            } else {
              oddSum += v;
              oddSq += v * v;
            }
          }
        }
        const evenMean = evenSum / 32;
        const oddMean = oddSum / 32;
        const diff = Math.abs(evenMean - oddMean);
        if (diff < 16) continue;

        const evenVar = Math.max(0, evenSq / 32 - evenMean * evenMean);
        const oddVar = Math.max(0, oddSq / 32 - oddMean * oddMean);
        // Penalize noisy photographs; reward crisp uniform alternating light/dark squares
        const score = diff * 2.2 - Math.sqrt(evenVar + oddVar) * 0.45 + Math.log2(size) * 4;
        if (score > bestScore) {
          bestScore = score;
          bestBox = { x, y, size };
        }
      }
    }
  }

  if (!bestBox || bestScore < 28) {
    return {
      found: false,
      uncertain: false,
      confidence: Math.max(0, Math.min(45, Math.round(bestScore))),
      rect: null,
      fen: null,
      orientation: 'w',
      turn: 'w',
      legalMovesCount: 0,
      reason: 'No clear 8x8 chessboard geometry detected in the captured frame.',
    };
  }

  // Refine 64-square analysis inside bestBox
  const sqSize = bestBox.size / 8;
  const lightSamples: number[] = [];
  const darkSamples: number[] = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      // Corner background sample per square (avoids center piece silhouette)
      const sx = Math.min(w - 1, Math.round(bestBox.x + (c + 0.14) * sqSize));
      const sy = Math.min(h - 1, Math.round(bestBox.y + (r + 0.14) * sqSize));
      const v = lum[sy * w + sx];
      if ((r + c) % 2 === 0) lightSamples.push(v);
      else darkSamples.push(v);
    }
  }

  lightSamples.sort((a, b) => a - b);
  darkSamples.sort((a, b) => a - b);
  const bgEven = lightSamples[Math.floor(lightSamples.length / 2)];
  const bgOdd = darkSamples[Math.floor(darkSamples.length / 2)];

  const occupiedCells: Array<{
    r: number;
    c: number;
    color: Color;
    massRatio: number;
    upperFill: number;
    lowerFill: number;
    edgeSharpness: number;
  }> = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const bg = (r + c) % 2 === 0 ? bgEven : bgOdd;
      const x0 = Math.round(bestBox.x + (c + 0.2) * sqSize);
      const x1 = Math.round(bestBox.x + (c + 0.8) * sqSize);
      const y0 = Math.round(bestBox.y + (r + 0.16) * sqSize);
      const y1 = Math.round(bestBox.y + (r + 0.84) * sqSize);
      let fgCount = 0;
      let totalCount = 0;
      let fgLumSum = 0;
      let upperFg = 0;
      let upperTot = 0;
      let lowerFg = 0;
      let lowerTot = 0;
      let edgeSum = 0;
      const midY = (y0 + y1) / 2;

      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          if (px <= 0 || px >= w - 1 || py <= 0 || py >= h - 1) continue;
          const v = lum[py * w + px];
          totalCount += 1;
          if (py < midY) upperTot += 1;
          else lowerTot += 1;
          const dist = Math.abs(v - bg);
          if (dist > 26) {
            fgCount += 1;
            fgLumSum += v;
            if (py < midY) upperFg += 1;
            else lowerFg += 1;
          }
          edgeSum += Math.abs(lum[py * w + px + 1] - lum[py * w + px - 1]);
        }
      }

      const massRatio = totalCount > 0 ? fgCount / totalCount : 0;
      if (massRatio > 0.16 && fgCount > 4) {
        const meanFgLum = fgLumSum / fgCount;
        const pieceColor: Color = meanFgLum >= 128 ? 'w' : 'b';
        occupiedCells.push({
          r,
          c,
          color: pieceColor,
          massRatio,
          upperFill: upperTot > 0 ? upperFg / upperTot : 0,
          lowerFill: lowerTot > 0 ? lowerFg / lowerTot : 0,
          edgeSharpness: totalCount > 0 ? edgeSum / totalCount : 0,
        });
      }
    }
  }

  // Determine orientation by vertical center-of-mass of white vs black pieces
  let whiteRowSum = 0;
  let whiteCount = 0;
  let blackRowSum = 0;
  let blackCount = 0;
  for (const cell of occupiedCells) {
    if (cell.color === 'w') {
      whiteRowSum += cell.r;
      whiteCount += 1;
    } else {
      blackRowSum += cell.r;
      blackCount += 1;
    }
  }
  const orientation: Color =
    whiteCount > 0 && blackCount > 0 && whiteRowSum / whiteCount < blackRowSum / blackCount ? 'b' : 'w';

  // Build candidate visual grid using morphological heuristics
  const visualGrid: (Piece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  // Rank occupied pieces per side by vertical & mass signatures to assign King reliably
  const topMassByColor: Record<Color, Array<(typeof occupiedCells)[number]>> = { w: [], b: [] };
  for (const cell of occupiedCells) topMassByColor[cell.color].push(cell);
  topMassByColor.w.sort((a, b) => b.massRatio - a.massRatio);
  topMassByColor.b.sort((a, b) => b.massRatio - a.massRatio);

  const wKingCell = topMassByColor.w[0] || null;
  const bKingCell = topMassByColor.b[0] || null;

  for (const cell of occupiedCells) {
    let type: PieceType = 'p';
    if (cell === wKingCell || cell === bKingCell) {
      type = 'k';
    } else if (cell.massRatio > 0.48 && cell.upperFill > 0.34) {
      type = 'q';
    } else if (cell.massRatio > 0.40 && cell.lowerFill > cell.upperFill * 1.1) {
      type = 'r';
    } else if (cell.upperFill > 0.28 && cell.edgeSharpness > 15) {
      type = 'n';
    } else if (cell.upperFill > 0.24) {
      type = 'b';
    } else {
      type = 'p';
    }
    visualGrid[cell.r][cell.c] = { color: cell.color, type };
  }

  const candidateFen = visualGridToFen(visualGrid, orientation, 'w');
  const scaledRect = {
    left: Math.round((bestBox.x / w) * viewportW),
    top: Math.round((bestBox.y / h) * viewportH),
    width: Math.round((bestBox.size / w) * viewportW),
    height: Math.round((bestBox.size / h) * viewportH),
  };

  if (!candidateFen) {
    return {
      found: true,
      uncertain: true,
      confidence: 42,
      rect: scaledRect,
      fen: null,
      orientation,
      turn: 'w',
      legalMovesCount: 0,
      reason: 'Board boundary detected, but piece contrast is too low. Please ensure the board is clear and unobstructed.',
    };
  }

  const validated = validateChessPosition(candidateFen);
  const rawConfidence = Math.min(95, Math.max(35, Math.round(bestScore * 1.15)));

  if (!validated.valid || !validated.state || rawConfidence < 55) {
    return {
      found: true,
      uncertain: true,
      confidence: Math.min(54, rawConfidence),
      rect: scaledRect,
      fen: null,
      orientation,
      turn: 'w',
      legalMovesCount: 0,
      reason:
        validated.reason ||
        'Position recognition confidence is uncertain. Adjust window framing or request a clearer view.',
    };
  }

  return {
    found: true,
    uncertain: false,
    confidence: rawConfidence,
    rect: scaledRect,
    fen: validated.fen,
    orientation,
    turn: validated.state.turn,
    legalMovesCount: validated.legalMovesCount,
    reason: null,
  };
}

const BOARD_CONTAINER_SELECTOR =
  '[data-nexus-board="true"], wc-chess-board, chess-board, #board-layout-chessboard .board, cg-board, [data-chess-board="true"], [data-fen]';

function isMutationBoardRelevant(mutation: MutationRecord): boolean {
  const target = mutation.target;
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-brawl-internal="true"], [data-brawl-panel="true"]')) {
    return false;
  }
  if (mutation.type === 'attributes') {
    if (
      mutation.attributeName === 'data-fen' ||
      mutation.attributeName === 'fen' ||
      mutation.attributeName === 'data-orientation' ||
      mutation.attributeName === 'data-board-context' ||
      mutation.attributeName === 'data-nexus-board'
    ) {
      return true;
    }
    return Boolean(target.closest(BOARD_CONTAINER_SELECTOR));
  }
  if (mutation.type === 'childList') {
    if (target.closest(BOARD_CONTAINER_SELECTOR)) return true;
    for (let i = 0; i < mutation.addedNodes.length; i++) {
      const node = mutation.addedNodes[i];
      if (node instanceof Element) {
        if (node.closest('[data-brawl-internal="true"], [data-brawl-panel="true"]')) continue;
        if (node.matches(BOARD_CONTAINER_SELECTOR) || node.querySelector(BOARD_CONTAINER_SELECTOR)) {
          return true;
        }
      }
    }
    for (let i = 0; i < mutation.removedNodes.length; i++) {
      const node = mutation.removedNodes[i];
      if (node instanceof Element) {
        if (node.matches(BOARD_CONTAINER_SELECTOR) || node.querySelector(BOARD_CONTAINER_SELECTOR)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function observeUniversalDomBoards(onChange: () => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => {};
  }
  let rafId: number | null = null;
  const schedule = () => {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      onChange();
    });
  };

  const domObserver = new MutationObserver((mutations) => {
    for (let i = 0; i < mutations.length; i++) {
      if (isMutationBoardRelevant(mutations[i])) {
        schedule();
        break;
      }
    }
  });
  domObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'data-fen',
      'fen',
      'data-orientation',
      'data-board-context',
      'data-nexus-board',
      'class',
      'style',
    ],
  });

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(document.documentElement);
  }

  window.addEventListener('scroll', schedule, { capture: true, passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('orientationchange', schedule, { passive: true });
  window.addEventListener('pagehide', schedule, { passive: true });
  window.visualViewport?.addEventListener('resize', schedule, { passive: true });
  window.visualViewport?.addEventListener('scroll', schedule, { passive: true });

  return () => {
    domObserver.disconnect();
    resizeObserver?.disconnect();
    window.removeEventListener('scroll', schedule, { capture: true });
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', schedule);
    window.removeEventListener('pagehide', schedule);
    window.visualViewport?.removeEventListener('resize', schedule);
    window.visualViewport?.removeEventListener('scroll', schedule);
    if (rafId !== null) window.cancelAnimationFrame(rafId);
  };
}
