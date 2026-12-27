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
  method?: string;
  parityHits?: number;
  validSquares?: number;
  adjacentRatio?: number;
  rgbDiff?: number;
  colorMargin?: number;
  aspectRatio?: number;
  occupiedCount?: number;
  whitePieces?: number;
  blackPieces?: number;
  orientationConfidence?: number;
  detectedPieces?: Array<{ r: number; c: number; color: Color; type: PieceType }>;
}

export interface VisionDetectOptions {
  hintBounds?: { left: number; top: number; width: number; height: number } | null;
  hintOrientation?: Color | null;
  occluderRect?: { left: number; top: number; width: number; height: number } | null;
  sideHint?: Color | 'auto';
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

interface VisionBoardBox {
  x: number;
  y: number;
  w: number;
  h: number;
  edgeX: number;
  edgeY: number;
  rgbDiff: number;
  parityHits: number;
  validSquares: number;
  adjacentRatio: number;
  totalScore: number;
  method: string;
}

interface VisionParityEval {
  rgbDiff: number;
  parityHits: number;
  validSquares: number;
  adjacentRatio: number;
  squareBg: number[][][];
  squareNoise: number[][];
  squareValid: boolean[][];
  evenProto: number[];
  oddProto: number[];
  evenStd: number;
  oddStd: number;
}

interface VisionRangeCandidate {
  pos: number;
  size: number;
  score: number;
}

interface VisionOccupiedSquare {
  r: number;
  c: number;
  coreLum: number;
  interiorLum: number;
  fgR: number;
  fgG: number;
  fgB: number;
  fgSat: number;
  massRatio: number;
  bboxH: number;
  bboxW: number;
  aspect: number;
  crownW: number;
  headW: number;
  neckW: number;
  bodyW: number;
  baseW: number;
  symmetry: number;
  vCentroid: number;
  hollowness: number;
  edgeSharpness: number;
  edgeNorm: number;
  color: Color;
  type: PieceType;
  scoreMargin: number;
}

interface VisionArchetype {
  type: PieceType;
  relMass: number;
  relHeight: number;
  crownW: number;
  headW: number;
  neckW: number;
  bodyW: number;
  baseW: number;
  symmetry: number;
  vCentroid: number;
  relEdge: number;
}

const VISION_ARCHETYPES: VisionArchetype[] = [
  { type: 'p', relMass: 0.56, relHeight: 0.72, crownW: 0.14, headW: 0.34, neckW: 0.28, bodyW: 0.44, baseW: 0.60, symmetry: 0.88, vCentroid: 0.62, relEdge: 0.76 },
  { type: 'n', relMass: 0.86, relHeight: 0.90, crownW: 0.36, headW: 0.64, neckW: 0.54, bodyW: 0.60, baseW: 0.70, symmetry: 0.58, vCentroid: 0.52, relEdge: 1.18 },
  { type: 'b', relMass: 0.78, relHeight: 0.92, crownW: 0.20, headW: 0.44, neckW: 0.32, bodyW: 0.50, baseW: 0.70, symmetry: 0.86, vCentroid: 0.54, relEdge: 0.98 },
  { type: 'r', relMass: 0.94, relHeight: 0.88, crownW: 0.62, headW: 0.58, neckW: 0.46, bodyW: 0.54, baseW: 0.76, symmetry: 0.90, vCentroid: 0.53, relEdge: 0.92 },
  { type: 'q', relMass: 1.00, relHeight: 0.98, crownW: 0.68, headW: 0.62, neckW: 0.48, bodyW: 0.62, baseW: 0.78, symmetry: 0.86, vCentroid: 0.50, relEdge: 1.16 },
  { type: 'k', relMass: 1.02, relHeight: 1.02, crownW: 0.38, headW: 0.60, neckW: 0.46, bodyW: 0.60, baseW: 0.80, symmetry: 0.88, vCentroid: 0.50, relEdge: 1.10 },
];

// 8 perimeter-ring sample points per square (avoids pieces, corner coords, and legal move dots).
const RING_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0.08, 0.35],
  [0.08, 0.65],
  [0.92, 0.35],
  [0.92, 0.65],
  [0.35, 0.08],
  [0.65, 0.08],
  [0.35, 0.92],
  [0.65, 0.92],
];

function vPerceptualRgbDistSq(
  r1: number, g1: number, b1: number,
  r2: number, g2: number, b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return (2 * dr * dr + 4 * dg * dg + 3 * db * db) / 3;
}

function vPerceptualRgbDist(
  r1: number, g1: number, b1: number,
  r2: number, g2: number, b2: number
): number {
  return Math.sqrt(vPerceptualRgbDistSq(r1, g1, b1, r2, g2, b2));
}

function vRgbGrad(img: Uint8ClampedArray, p1: number, p2: number): number {
  const o1 = p1 * 4;
  const o2 = p2 * 4;
  const dr = Math.abs(img[o1] - img[o2]);
  const dg = Math.abs(img[o1 + 1] - img[o2 + 1]);
  const db = Math.abs(img[o1 + 2] - img[o2 + 2]);
  return dr * 0.3 + dg * 0.52 + db * 0.18;
}

function vMedian3(a: number, b: number, c: number): number {
  if ((a >= b && a <= c) || (a >= c && a <= b)) return a;
  if ((b >= a && b <= c) || (b >= c && b <= a)) return b;
  return c;
}

function vSmooth1D(arr: Float32Array): Float32Array {
  const n = arr.length;
  const out = new Float32Array(n);
  for (let i = 1; i < n - 1; i++) {
    out[i] = 0.25 * arr[i - 1] + 0.5 * arr[i] + 0.25 * arr[i + 1];
  }
  return out;
}

function vCombScore(sm: Float32Array, pos: number, size: number): number {
  const sq = size / 8;
  const peakHalf = Math.max(2, Math.floor(sq * 0.045));
  const n = sm.length;
  let internal = 0;
  let valley = 0;
  for (let k = 0; k <= 8; k++) {
    const px = Math.round(pos + k * sq);
    if (px < 0 || px >= n) return -1;
    let pk = 0;
    const pStart = Math.max(0, px - peakHalf);
    const pEnd = Math.min(n - 1, px + peakHalf);
    for (let j = pStart; j <= pEnd; j++) {
      if (sm[j] > pk) pk = sm[j];
    }
    internal += k >= 1 && k <= 7 ? pk : pk * 0.45;
    if (k < 8) {
      const mid = Math.round(pos + (k + 0.5) * sq);
      if (mid >= 0 && mid < n) valley += sm[mid];
    }
  }
  return internal / 7.9 - (valley / 8) * 0.72;
}

function vInsertTopDistinct(
  list: VisionRangeCandidate[],
  cand: VisionRangeCandidate,
  limit: number,
  minSep: number
): void {
  const dupIdx = list.findIndex(
    (it) => Math.abs(it.pos - cand.pos) < minSep && Math.abs(it.size - cand.size) < minSep
  );
  if (dupIdx >= 0) {
    if (cand.score > list[dupIdx].score) list[dupIdx] = cand;
    list.sort((a, b) => b.score - a.score);
    return;
  }
  list.push(cand);
  list.sort((a, b) => b.score - a.score);
  if (list.length > limit) list.pop();
}

function vIsSolidBarRow(img: Uint8ClampedArray, lum: Float32Array, w: number, row: number): boolean {
  const step = Math.max(1, Math.floor(w / 28));
  let minL = 255; let maxL = 0;
  let minR = 255; let maxR = 0;
  let minG = 255; let maxG = 0;
  let minB = 255; let maxB = 0;
  const off = row * w;
  for (let x = 0; x < w; x += step) {
    const l = lum[off + x];
    const p = (off + x) * 4;
    const r = img[p]; const g = img[p + 1]; const b = img[p + 2];
    if (l < minL) minL = l; if (l > maxL) maxL = l;
    if (r < minR) minR = r; if (r > maxR) maxR = r;
    if (g < minG) minG = g; if (g > maxG) maxG = g;
    if (b < minB) minB = b; if (b > maxB) maxB = b;
  }
  return maxL - minL < 7 && maxR - minR < 12 && maxG - minG < 12 && maxB - minB < 12;
}

function vIsSolidBarCol(img: Uint8ClampedArray, lum: Float32Array, w: number, h: number, col: number): boolean {
  const step = Math.max(1, Math.floor(h / 28));
  let minL = 255; let maxL = 0;
  let minR = 255; let maxR = 0;
  let minG = 255; let maxG = 0;
  let minB = 255; let maxB = 0;
  for (let y = 0; y < h; y += step) {
    const idx = y * w + col;
    const l = lum[idx];
    const p = idx * 4;
    const r = img[p]; const g = img[p + 1]; const b = img[p + 2];
    if (l < minL) minL = l; if (l > maxL) maxL = l;
    if (r < minR) minR = r; if (r > maxR) maxR = r;
    if (g < minG) minG = g; if (g > maxG) maxG = g;
    if (b < minB) minB = b; if (b > maxB) maxB = b;
  }
  return maxL - minL < 7 && maxR - minR < 12 && maxG - minG < 12 && maxB - minB < 12;
}

function vTrimmedMedian(arr: number[]): number {
  if (arr.length === 0) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length >= 4 ? (s[m - 1] + s[m]) / 2 : s[m];
}

function vTrimmedRgbMean(samples: number[][]): number[] {
  if (samples.length === 0) return [128, 128, 128];
  const n = samples.length;
  const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
  const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
  const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
  const trim = Math.max(0, Math.min(Math.floor((n - 2) / 2), Math.floor(n * 0.18)));
  let sr = 0; let sg = 0; let sb = 0; let cnt = 0;
  for (let i = trim; i < n - trim; i++) {
    sr += rs[i]; sg += gs[i]; sb += bs[i]; cnt++;
  }
  return cnt > 0 ? [sr / cnt, sg / cnt, sb / cnt] : [rs[Math.floor(n / 2)], gs[Math.floor(n / 2)], bs[Math.floor(n / 2)]];
}

function vColorSpreadStd(samples: number[][], proto: number[]): number {
  if (samples.length < 2) return 0;
  const dists = samples
    .map((s) => vPerceptualRgbDistSq(s[0], s[1], s[2], proto[0], proto[1], proto[2]))
    .sort((a, b) => a - b);
  const keep = Math.max(1, Math.floor(dists.length * 0.8));
  let sum = 0;
  for (let i = 0; i < keep; i++) sum += dists[i];
  return Math.sqrt(sum / keep);
}

function vRectContains(
  rect: { left: number; top: number; width: number; height: number },
  px: number,
  py: number
): boolean {
  return px >= rect.left && px <= rect.left + rect.width && py >= rect.top && py <= rect.top + rect.height;
}

function vRectOverlapFraction(
  ax: number, ay: number, aw: number, ah: number,
  rect: { left: number; top: number; width: number; height: number }
): number {
  const ix0 = Math.max(ax, rect.left);
  const iy0 = Math.max(ay, rect.top);
  const ix1 = Math.min(ax + aw, rect.left + rect.width);
  const iy1 = Math.min(ay + ah, rect.top + rect.height);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  return ((ix1 - ix0) * (iy1 - iy0)) / Math.max(1, aw * ah);
}

function vEvaluateGridParity(
  img: Uint8ClampedArray,
  w: number,
  h: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  occluderRect?: { left: number; top: number; width: number; height: number } | null
): VisionParityEval {
  const sqW = bw / 8;
  const sqH = bh / 8;
  const squareBg: number[][][] = Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => [0, 0, 0])
  );
  const squareNoise: number[][] = Array.from({ length: 8 }, () => Array(8).fill(0));
  const squareValid: boolean[][] = Array.from({ length: 8 }, () => Array(8).fill(true));
  const evenList: number[][] = [];
  const oddList: number[][] = [];
  let validSquares = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const rBuf: number[] = [];
      const gBuf: number[] = [];
      const bBuf: number[] = [];
      for (const [ox, oy] of RING_OFFSETS) {
        const px = Math.max(0, Math.min(w - 1, Math.floor(bx + (c + ox) * sqW)));
        const py = Math.max(0, Math.min(h - 1, Math.floor(by + (r + oy) * sqH)));
        if (occluderRect && vRectContains(occluderRect, px, py)) continue;
        const p = (py * w + px) * 4;
        rBuf.push(img[p]);
        gBuf.push(img[p + 1]);
        bBuf.push(img[p + 2]);
      }
      if (rBuf.length < 3) {
        squareValid[r][c] = false;
        continue;
      }
      validSquares++;
      const mr = vTrimmedMedian(rBuf);
      const mg = vTrimmedMedian(gBuf);
      const mb = vTrimmedMedian(bBuf);
      squareBg[r][c] = [mr, mg, mb];
      let noiseSum = 0;
      for (let i = 0; i < rBuf.length; i++) {
        noiseSum += vPerceptualRgbDistSq(rBuf[i], gBuf[i], bBuf[i], mr, mg, mb);
      }
      squareNoise[r][c] = Math.sqrt(noiseSum / rBuf.length);
      if ((r + c) % 2 === 0) evenList.push([mr, mg, mb]);
      else oddList.push([mr, mg, mb]);
    }
  }

  const evenProto = vTrimmedRgbMean(evenList);
  const oddProto = vTrimmedRgbMean(oddList);
  const evenStd = vColorSpreadStd(evenList, evenProto);
  const oddStd = vColorSpreadStd(oddList, oddProto);
  const rgbDiff = vPerceptualRgbDist(
    evenProto[0], evenProto[1], evenProto[2],
    oddProto[0], oddProto[1], oddProto[2]
  );

  let parityHits = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (!squareValid[r][c]) continue;
      const bg = squareBg[r][c];
      const dEven = vPerceptualRgbDistSq(bg[0], bg[1], bg[2], evenProto[0], evenProto[1], evenProto[2]);
      const dOdd = vPerceptualRgbDistSq(bg[0], bg[1], bg[2], oddProto[0], oddProto[1], oddProto[2]);
      const isEven = (r + c) % 2 === 0;
      if ((isEven && dEven < dOdd) || (!isEven && dOdd < dEven)) parityHits++;
    }
  }

  const axisR = evenProto[0] - oddProto[0];
  const axisG = evenProto[1] - oddProto[1];
  const axisB = evenProto[2] - oddProto[2];
  const axisNormSq = Math.max(1, axisR * axisR + axisG * axisG + axisB * axisB);
  let adjTotal = 0;
  let adjPassed = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (!squareValid[r][c]) continue;
      const a = squareBg[r][c];
      const sign = (r + c) % 2 === 0 ? 1 : -1;
      if (c < 7 && squareValid[r][c + 1]) {
        const b = squareBg[r][c + 1];
        const proj = ((a[0] - b[0]) * axisR + (a[1] - b[1]) * axisG + (a[2] - b[2]) * axisB) / axisNormSq;
        adjTotal++;
        if (proj * sign >= 0.3) adjPassed++;
      }
      if (r < 7 && squareValid[r + 1][c]) {
        const b = squareBg[r + 1][c];
        const proj = ((a[0] - b[0]) * axisR + (a[1] - b[1]) * axisG + (a[2] - b[2]) * axisB) / axisNormSq;
        adjTotal++;
        if (proj * sign >= 0.3) adjPassed++;
      }
    }
  }
  const adjacentRatio = adjTotal > 0 ? adjPassed / adjTotal : 0;

  return {
    rgbDiff,
    parityHits,
    validSquares,
    adjacentRatio,
    squareBg,
    squareNoise,
    squareValid,
    evenProto,
    oddProto,
    evenStd,
    oddStd,
  };
}

function vIsParityStrong(evalRes: VisionParityEval, minRatio: number, minAdj: number, minDiff: number): boolean {
  if (evalRes.validSquares < 40) return false;
  return evalRes.rgbDiff >= minDiff && evalRes.parityHits / evalRes.validSquares >= minRatio && evalRes.adjacentRatio >= minAdj;
}

function vVertGridScore(
  img: Uint8ClampedArray, lum: Float32Array, w: number, h: number,
  bx: number, by: number, bw: number, bh: number
): number {
  const sqW = bw / 8;
  const sqH = bh / 8;
  const step = Math.max(2, Math.floor(sqH / 7));
  let sum = 0; let count = 0;
  for (let line = 0; line <= 8; line++) {
    const wt = line >= 1 && line <= 7 ? 1 : 0.45;
    const gx = Math.round(bx + line * sqW);
    if (gx >= 1 && gx < w - 1) {
      for (let py = by + step; py < by + bh - step; py += step) {
        if (py >= 1 && py < h - 1) {
          const idx = py * w + gx;
          const g = Math.max(Math.abs(lum[idx + 1] - lum[idx - 1]), vRgbGrad(img, idx + 1, idx - 1) * 0.7);
          sum += Math.min(90, g) * wt;
          count++;
        }
      }
    }
  }
  return count > 0 ? sum / count : 0;
}

function vHorizGridScore(
  img: Uint8ClampedArray, lum: Float32Array, w: number, h: number,
  bx: number, by: number, bw: number, bh: number
): number {
  const sqW = bw / 8;
  const sqH = bh / 8;
  const step = Math.max(2, Math.floor(sqW / 7));
  let sum = 0; let count = 0;
  for (let line = 0; line <= 8; line++) {
    const wt = line >= 1 && line <= 7 ? 1 : 0.45;
    const gy = Math.round(by + line * sqH);
    if (gy >= 1 && gy < h - 1) {
      for (let px = bx + step; px < bx + bw - step; px += step) {
        if (px >= 1 && px < w - 1) {
          const idx = gy * w + px;
          const g = Math.max(Math.abs(lum[idx + w] - lum[idx - w]), vRgbGrad(img, idx + w, idx - w) * 0.7);
          sum += Math.min(90, g) * wt;
          count++;
        }
      }
    }
  }
  return count > 0 ? sum / count : 0;
}

function vLocalEdgeScore(
  img: Uint8ClampedArray, lum: Float32Array, w: number, h: number,
  bx: number, by: number, bw: number, bh: number
): number {
  return 0.5 * (vVertGridScore(img, lum, w, h, bx, by, bw, bh) + vHorizGridScore(img, lum, w, h, bx, by, bw, bh));
}

function vRefineBoundsIndependently(
  img: Uint8ClampedArray, lum: Float32Array, w: number, h: number,
  cand: VisionBoardBox, minSide: number, maxSide: number, searchRange: number
): VisionBoardBox {
  let left = cand.x;
  let right = cand.x + cand.w;
  let top = cand.y;
  let bottom = cand.y + cand.h;

  for (let pass = 0; pass < 2; pass++) {
    const step = pass === 0 && searchRange > 6 ? 2 : 1;
    const r = pass === 0 ? searchRange : 4;

    let bestL = left; let bestR = right;
    let bestH = vVertGridScore(img, lum, w, h, left, top, right - left, bottom - top);
    for (let dl = -r; dl <= r; dl += step) {
      const nl = left + dl;
      if (nl < 0) continue;
      for (let dr = -r; dr <= r; dr += step) {
        const nr = right + dr;
        const nw = nr - nl;
        if (nr <= w && nw >= minSide && nw <= maxSide) {
          const asp = nw / Math.max(1, bottom - top);
          if (asp >= 0.86 && asp <= 1.16) {
            const sc = vVertGridScore(img, lum, w, h, nl, top, nw, bottom - top);
            if (sc > bestH) { bestH = sc; bestL = nl; bestR = nr; }
          }
        }
      }
    }
    left = bestL; right = bestR;

    let bestT = top; let bestB = bottom;
    let bestV = vHorizGridScore(img, lum, w, h, left, top, right - left, bottom - top);
    for (let dt = -r; dt <= r; dt += step) {
      const nt = top + dt;
      if (nt < 0) continue;
      for (let db = -r; db <= r; db += step) {
        const nb = bottom + db;
        const nh = nb - nt;
        if (nb <= h && nh >= minSide && nh <= maxSide) {
          const asp = (right - left) / Math.max(1, nh);
          if (asp >= 0.86 && asp <= 1.16) {
            const sc = vHorizGridScore(img, lum, w, h, left, nt, right - left, nh);
            if (sc > bestV) { bestV = sc; bestT = nt; bestB = nb; }
          }
        }
      }
    }
    top = bestT; bottom = bestB;
  }

  return { ...cand, x: left, y: top, w: right - left, h: bottom - top };
}

function vEvaluateCandidateBox(
  img: Uint8ClampedArray, lum: Float32Array, w: number, h: number,
  bx: number, by: number, bw: number, bh: number,
  edgeX: number, edgeY: number, method: string,
  occluderRect?: { left: number; top: number; width: number; height: number } | null
): VisionBoardBox | null {
  if (bx < 0 || by < 0 || bx + bw > w || by + bh > h) return null;
  const asp = bw / Math.max(1, bh);
  if (asp < 0.86 || asp > 1.16) return null;
  const ev = vEvaluateGridParity(img, w, h, bx, by, bw, bh, occluderRect);
  if (!vIsParityStrong(ev, 0.7, 0.62, 10.5)) return null;
  const parityRatio = ev.parityHits / Math.max(1, ev.validSquares);
  const localEdge = vLocalEdgeScore(img, lum, w, h, bx, by, bw, bh);
  const totalScore =
    parityRatio * 120 +
    ev.adjacentRatio * 55 +
    Math.min(ev.rgbDiff, 160) * 0.42 +
    Math.min(localEdge, 80) * 0.55 +
    Math.log2(Math.min(bw, bh)) * 3 -
    (ev.evenStd + ev.oddStd) * 0.16;
  return {
    x: bx, y: by, w: bw, h: bh,
    edgeX, edgeY,
    rgbDiff: ev.rgbDiff,
    parityHits: ev.parityHits,
    validSquares: ev.validSquares,
    adjacentRatio: ev.adjacentRatio,
    totalScore,
    method,
  };
}

function vFindBoardByBandedComb(
  img: Uint8ClampedArray, lum: Float32Array, w: number, h: number,
  roiLeft: number, roiTop: number, roiRight: number, roiBottom: number,
  minSide: number, maxSide: number,
  occluderRect?: { left: number; top: number; width: number; height: number } | null
): VisionBoardBox | null {
  const roiW = roiRight - roiLeft + 1;
  const roiH = roiBottom - roiTop + 1;
  const colStrips = [new Float32Array(w), new Float32Array(w), new Float32Array(w)];
  const rowStrips = [new Float32Array(h), new Float32Array(h), new Float32Array(h)];
  const yStart = Math.max(1, roiTop);
  const yEnd = Math.min(h - 1, roiBottom);
  const xStart = Math.max(1, roiLeft);
  const xEnd = Math.min(w - 1, roiRight);

  for (let y = yStart; y < yEnd; y++) {
    const yBand = Math.max(0, Math.min(2, Math.floor(((y - roiTop) * 3) / Math.max(1, roiH))));
    const rowOff = y * w;
    const prevOff = (y - 1) * w;
    const nextOff = (y + 1) * w;
    let r0 = 0; let r1 = 0; let r2 = 0;
    for (let x = xStart; x < xEnd; x++) {
      const xBand = Math.max(0, Math.min(2, Math.floor(((x - roiLeft) * 3) / Math.max(1, roiW))));
      const gx = vRgbGrad(img, rowOff + x + 1, rowOff + x - 1);
      if (gx > 6) colStrips[yBand][x] += Math.min(gx, 96);
      const gy = vRgbGrad(img, nextOff + x, prevOff + x);
      if (gy > 6) {
        const clamped = Math.min(gy, 96);
        if (xBand === 0) r0 += clamped;
        else if (xBand === 1) r1 += clamped;
        else r2 += clamped;
      }
    }
    rowStrips[0][y] = r0;
    rowStrips[1][y] = r1;
    rowStrips[2][y] = r2;
  }

  const colGrad = new Float32Array(w);
  const rowGrad = new Float32Array(h);
  for (let x = xStart; x < xEnd; x++) {
    const a = colStrips[0][x]; const b = colStrips[1][x]; const c = colStrips[2][x];
    colGrad[x] = 0.55 * vMedian3(a, b, c) + 0.45 * ((a + b + c) / 3);
  }
  for (let y = yStart; y < yEnd; y++) {
    const a = rowStrips[0][y]; const b = rowStrips[1][y]; const c = rowStrips[2][y];
    rowGrad[y] = 0.55 * vMedian3(a, b, c) + 0.45 * ((a + b + c) / 3);
  }

  const cg = vSmooth1D(colGrad);
  const rg = vSmooth1D(rowGrad);
  const sizeStep = Math.max(4, Math.floor((maxSide - minSide) / 48));
  const posStep = Math.max(2, Math.floor(minSide / 60));

  const topX: VisionRangeCandidate[] = [];
  const topY: VisionRangeCandidate[] = [];
  for (let size = minSide; size <= maxSide; size += sizeStep) {
    const minSep = Math.max(14, Math.floor(size / 12));
    for (let x0 = roiLeft; x0 + size <= roiRight + 1; x0 += posStep) {
      const sc = vCombScore(cg, x0, size);
      if (sc > 0) vInsertTopDistinct(topX, { pos: x0, size, score: sc }, 5, minSep);
    }
    for (let y0 = roiTop; y0 + size <= roiBottom + 1; y0 += posStep) {
      const sc = vCombScore(rg, y0, size);
      if (sc > 0) vInsertTopDistinct(topY, { pos: y0, size, score: sc }, 5, minSep);
    }
  }

  let best: VisionBoardBox | null = null;
  const pickBetter = (cand: VisionBoardBox | null) => {
    if (cand && (!best || cand.totalScore > best.totalScore)) best = cand;
  };

  for (const xc of topX) {
    let bestY = roiTop; let bestH = xc.size; let bestYScore = -1;
    const dsRange = Math.max(8, Math.floor(xc.size * 0.09));
    const dsStep = Math.max(2, Math.floor(dsRange / 4));
    for (let ds = -dsRange; ds <= dsRange; ds += dsStep) {
      const bh = Math.max(minSide, Math.min(maxSide, xc.size + ds));
      for (let y0 = roiTop; y0 + bh <= roiBottom + 1; y0 += 2) {
        const sc = vCombScore(rg, y0, bh);
        if (sc > bestYScore) { bestYScore = sc; bestY = y0; bestH = bh; }
      }
    }
    if (bestYScore > 0) {
      pickBetter(vEvaluateCandidateBox(img, lum, w, h, xc.pos, bestY, xc.size, bestH, xc.score, bestYScore, '1D-comb-xy', occluderRect));
    }
  }

  for (const yc of topY) {
    let bestX = roiLeft; let bestW = yc.size; let bestXScore = -1;
    const dsRange = Math.max(8, Math.floor(yc.size * 0.09));
    const dsStep = Math.max(2, Math.floor(dsRange / 4));
    for (let ds = -dsRange; ds <= dsRange; ds += dsStep) {
      const bw = Math.max(minSide, Math.min(maxSide, yc.size + ds));
      for (let x0 = roiLeft; x0 + bw <= roiRight + 1; x0 += 2) {
        const sc = vCombScore(cg, x0, bw);
        if (sc > bestXScore) { bestXScore = sc; bestX = x0; bestW = bw; }
      }
    }
    if (bestXScore > 0) {
      pickBetter(vEvaluateCandidateBox(img, lum, w, h, bestX, yc.pos, bestW, yc.size, bestXScore, yc.score, '1D-comb-yx', occluderRect));
    }
  }

  return best;
}

function vFindBoardBy2DAlternation(
  img: Uint8ClampedArray, lum: Float32Array, w: number, h: number,
  roiLeft: number, roiTop: number, roiRight: number, roiBottom: number,
  minSide: number, maxSide: number,
  occluderRect?: { left: number; top: number; width: number; height: number } | null
): VisionBoardBox | null {
  const sizeSteps = 12;
  let best: VisionBoardBox | null = null;
  for (let sIdx = 0; sIdx <= sizeSteps; sIdx++) {
    const size = Math.floor(minSide + ((maxSide - minSide) * sIdx) / sizeSteps);
    const sq = size / 8;
    const step = Math.max(10, Math.floor(sq * 0.56));
    for (let y = roiTop; y + size <= roiBottom + 1; y += step) {
      for (let x = roiLeft; x + size <= roiRight + 1; x += step) {
        // Ultra-fast 4-square alternating probe rejects uniform/smooth regions before 64-square check
        const p00 = (Math.min(h - 1, Math.floor(y + 0.08 * sq)) * w + Math.min(w - 1, Math.floor(x + 0.5 * sq))) * 4;
        const p01 = (Math.min(h - 1, Math.floor(y + 0.08 * sq)) * w + Math.min(w - 1, Math.floor(x + 1.5 * sq))) * 4;
        const p10 = (Math.min(h - 1, Math.floor(y + 1.08 * sq)) * w + Math.min(w - 1, Math.floor(x + 0.5 * sq))) * 4;
        const p33 = (Math.min(h - 1, Math.floor(y + 3.08 * sq)) * w + Math.min(w - 1, Math.floor(x + 3.5 * sq))) * 4;
        const p34 = (Math.min(h - 1, Math.floor(y + 3.08 * sq)) * w + Math.min(w - 1, Math.floor(x + 4.5 * sq))) * 4;
        const dTop = vPerceptualRgbDist(img[p00], img[p00 + 1], img[p00 + 2], img[p01], img[p01 + 1], img[p01 + 2]);
        const dVert = vPerceptualRgbDist(img[p00], img[p00 + 1], img[p00 + 2], img[p10], img[p10 + 1], img[p10 + 2]);
        const dMid = vPerceptualRgbDist(img[p33], img[p33 + 1], img[p33 + 2], img[p34], img[p34 + 1], img[p34 + 2]);
        if (dTop < 8 && dVert < 8 && dMid < 8) continue;

        const ev = vEvaluateGridParity(img, w, h, x, y, size, size, occluderRect);
        if (vIsParityStrong(ev, 0.72, 0.64, 11.5)) {
          const edge = vLocalEdgeScore(img, lum, w, h, x, y, size, size);
          const parityRatio = ev.parityHits / Math.max(1, ev.validSquares);
          const totalScore =
            parityRatio * 120 +
            ev.adjacentRatio * 55 +
            Math.min(ev.rgbDiff, 160) * 0.42 +
            Math.min(edge, 80) * 0.75 +
            Math.log2(size) * 3 -
            (ev.evenStd + ev.oddStd) * 0.22;
          if (!best || totalScore > best.totalScore) {
            best = {
              x, y, w: size, h: size,
              edgeX: edge, edgeY: edge,
              rgbDiff: ev.rgbDiff,
              parityHits: ev.parityHits,
              validSquares: ev.validSquares,
              adjacentRatio: ev.adjacentRatio,
              totalScore,
              method: '2D-checkerboard',
            };
          }
        }
      }
    }
  }
  return best;
}

function vComputeOtsuThreshold(values: number[]): number {
  if (values.length < 2) return 128;
  const n = values.length;
  let bestVar = -1;
  let bestSum = 0;
  let bestCount = 0;
  for (let th = 18; th <= 238; th += 2) {
    let w1 = 0; let s1 = 0;
    let w2 = 0; let s2 = 0;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v < th) { w1++; s1 += v; } else { w2++; s2 += v; }
    }
    if (w1 > 0 && w2 > 0) {
      const m1 = s1 / w1;
      const m2 = s2 / w2;
      const between = (w1 / n) * (w2 / n) * (m1 - m2) * (m1 - m2);
      if (between > bestVar + 1e-4) {
        bestVar = between; bestSum = th; bestCount = 1;
      } else if (Math.abs(between - bestVar) <= 1e-4) {
        bestSum += th; bestCount++;
      }
    }
  }
  return bestCount > 0 ? bestSum / bestCount : 128;
}

function vClassifyPieceSides(occupied: VisionOccupiedSquare[]): {
  whiteCount: number;
  blackCount: number;
  margin: number;
  method: string;
  ambiguous: boolean;
} {
  const th = vComputeOtsuThreshold(occupied.map((c) => c.coreLum));
  let lowSum = 0; let lowCnt = 0;
  let highSum = 0; let highCnt = 0;
  for (const c of occupied) {
    if (c.coreLum >= th) {
      c.color = 'w'; highSum += c.coreLum; highCnt++;
    } else {
      c.color = 'b'; lowSum += c.coreLum; lowCnt++;
    }
  }
  const lumGap = lowCnt > 0 && highCnt > 0 ? highSum / highCnt - lowSum / lowCnt : 0;
  if (lowCnt > 0 && highCnt > 0 && lumGap >= 22) {
    return { whiteCount: highCnt, blackCount: lowCnt, margin: lumGap, method: 'otsu-lum', ambiguous: false };
  }

  // Chroma 2-means fallback for equal-luminance stylized/colored piece themes
  const feats = occupied.map((p) => [p.coreLum, p.fgR * 0.9, p.fgG * 0.9, p.fgB * 0.9]);
  let minIdx = 0; let maxIdx = 0;
  for (let i = 1; i < occupied.length; i++) {
    if (occupied[i].coreLum < occupied[minIdx].coreLum) minIdx = i;
    if (occupied[i].coreLum > occupied[maxIdx].coreLum) maxIdx = i;
  }
  const c0 = feats[minIdx].slice();
  const c1 = feats[maxIdx].slice();
  const assign = new Array<number>(occupied.length).fill(0);
  const dSq = (a: number[], b: number[]) =>
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 + (a[3] - b[3]) ** 2;

  for (let iter = 0; iter < 8; iter++) {
    for (let i = 0; i < feats.length; i++) assign[i] = dSq(feats[i], c1) < dSq(feats[i], c0) ? 1 : 0;
    const s0 = [0, 0, 0, 0]; const s1 = [0, 0, 0, 0];
    let n0 = 0; let n1 = 0;
    for (let i = 0; i < feats.length; i++) {
      const target = assign[i] === 0 ? s0 : s1;
      for (let k = 0; k < 4; k++) target[k] += feats[i][k];
      if (assign[i] === 0) n0++; else n1++;
    }
    if (n0 === 0 || n1 === 0) break;
    for (let k = 0; k < 4; k++) { c0[k] = s0[k] / n0; c1[k] = s1[k] / n1; }
  }
  const whiteCluster = c1[0] >= c0[0] ? 1 : 0;
  let wc = 0; let bc = 0;
  for (let i = 0; i < occupied.length; i++) {
    if (assign[i] === whiteCluster) { occupied[i].color = 'w'; wc++; }
    else { occupied[i].color = 'b'; bc++; }
  }
  const sepDist = Math.sqrt(dSq(c0, c1));
  const ambiguous = wc === 0 || bc === 0 || (lumGap < 16 && sepDist < 36);
  return { whiteCount: wc, blackCount: bc, margin: Math.max(lumGap, sepDist * 0.55), method: 'chroma-kmeans', ambiguous };
}

function vClassifyPieceType(
  cell: VisionOccupiedSquare,
  refMass: number,
  refHeight: number,
  refEdge: number,
  allowPawn: boolean
): { type: PieceType; margin: number } {
  const relMass = Math.max(0.25, Math.min(1.35, cell.massRatio / refMass));
  const relHeight = Math.max(0.45, Math.min(1.25, cell.bboxH / refHeight));
  const relEdge = Math.max(0.45, Math.min(1.55, cell.edgeNorm / refEdge));

  let bestType: PieceType = allowPawn ? 'p' : 'b';
  let bestScore = -Infinity;
  let secondScore = -Infinity;

  for (const arch of VISION_ARCHETYPES) {
    if (arch.type === 'k') continue;
    if (arch.type === 'p' && !allowPawn) continue;

    let score = -(
      Math.abs(relMass - arch.relMass) * 1.35 +
      Math.abs(relHeight - arch.relHeight) * 1.45 +
      Math.abs(cell.crownW - arch.crownW) * 1.30 +
      Math.abs(cell.headW - arch.headW) * 1.10 +
      Math.abs(cell.neckW - arch.neckW) * 0.65 +
      Math.abs(cell.bodyW - arch.bodyW) * 0.70 +
      Math.abs(cell.baseW - arch.baseW) * 0.60 +
      Math.abs(cell.symmetry - arch.symmetry) * (arch.type === 'n' ? 2.15 : 1.25) +
      Math.abs(cell.vCentroid - arch.vCentroid) * 1.15 +
      Math.abs(relEdge - arch.relEdge) * 0.75
    );

    if (arch.type === 'p' && relHeight < 0.8 && cell.crownW < 0.24) score += 0.35;
    if (arch.type === 'r' && cell.crownW >= 0.45 && cell.symmetry >= 0.76) score += 0.32;
    if (arch.type === 'n' && cell.symmetry < 0.7) score += 0.48;
    if (arch.type === 'q' && relMass >= 0.9 && cell.crownW >= 0.42 && cell.symmetry >= 0.74) score += 0.26;
    if (arch.type === 'b' && relHeight >= 0.82 && cell.crownW < 0.32 && cell.symmetry >= 0.76) score += 0.22;

    if (score > bestScore) { secondScore = bestScore; bestScore = score; bestType = arch.type; }
    else if (score > secondScore) secondScore = score;
  }
  const margin = Number.isFinite(secondScore) ? Math.max(0, bestScore - secondScore) : 0.35;
  return { type: bestType, margin };
}

/**
 * Pure RGBA buffer entrypoint for the universal 10-stage chessboard recognition engine.
 * Can run in both browser canvas workflows and Node.js automated test suites.
 */
export function detectBoardFromImageData(
  img: Uint8ClampedArray,
  w: number,
  h: number,
  viewportW: number,
  viewportH: number,
  options: VisionDetectOptions = {}
): ScreenVisionResult {
  if (w < 160 || h < 160 || img.length < w * h * 4) {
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
      method: 'size-check',
    };
  }

  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = 0.299 * img[p] + 0.587 * img[p + 1] + 0.114 * img[p + 2];
  }

  const occluder = options.occluderRect || null;
  let usedTrackedLock = false;
  let refined: VisionBoardBox | null = null;
  let parityEval: VisionParityEval | null = null;

  // Stage 0: Fast tracked-lock drift re-centering
  if (options.hintBounds) {
    const hb = options.hintBounds;
    const hx = Math.max(0, Math.min(w - 1, Math.round(hb.left)));
    const hy = Math.max(0, Math.min(h - 1, Math.round(hb.top)));
    const hw = Math.round(hb.width);
    const hh = Math.round(hb.height);
    if (Math.min(hw, hh) >= 112 && hx + hw <= w && hy + hh <= h) {
      const baseParity = vEvaluateGridParity(img, w, h, hx, hy, hw, hh, occluder);
      if (vIsParityStrong(baseParity, 0.72, 0.66, 11)) {
        const seed: VisionBoardBox = {
          x: hx, y: hy, w: hw, h: hh, edgeX: 0, edgeY: 0,
          rgbDiff: baseParity.rgbDiff, parityHits: baseParity.parityHits,
          validSquares: baseParity.validSquares, adjacentRatio: baseParity.adjacentRatio,
          totalScore: baseParity.parityHits, method: 'tracked-lock',
        };
        const minST = Math.max(112, Math.floor(Math.min(hw, hh) * 0.85));
        const maxST = Math.min(Math.max(w, h), Math.floor(Math.max(hw, hh) * 1.15));
        const rec = vRefineBoundsIndependently(img, lum, w, h, seed, minST, maxST, 8);
        const recParity = vEvaluateGridParity(img, w, h, rec.x, rec.y, rec.w, rec.h, occluder);
        if (recParity.adjacentRatio >= baseParity.adjacentRatio - 0.02 && recParity.parityHits >= baseParity.parityHits - 1) {
          refined = { ...rec, rgbDiff: recParity.rgbDiff, parityHits: recParity.parityHits, validSquares: recParity.validSquares, adjacentRatio: recParity.adjacentRatio };
          parityEval = recParity;
        } else {
          refined = seed;
          parityEval = baseParity;
        }
        usedTrackedLock = true;
      }
    }
  }

  // Full multi-strategy localization
  let roiTop = 0; let roiBottom = h - 1; let roiLeft = 0; let roiRight = w - 1;
  if (!refined || !parityEval) {
    while (roiTop < h / 4 && vIsSolidBarRow(img, lum, w, roiTop)) roiTop++;
    while (roiBottom > (h * 3) / 4 && vIsSolidBarRow(img, lum, w, roiBottom)) roiBottom--;
    while (roiLeft < w / 4 && vIsSolidBarCol(img, lum, w, h, roiLeft)) roiLeft++;
    while (roiRight > (w * 3) / 4 && vIsSolidBarCol(img, lum, w, h, roiRight)) roiRight--;

    const roiW = roiRight - roiLeft + 1;
    const roiH = roiBottom - roiTop + 1;
    if (roiW < 128 || roiH < 128) {
      return {
        found: false, uncertain: false, confidence: 0, rect: null, fen: null,
        orientation: 'w', turn: 'w', legalMovesCount: 0,
        reason: `Visible frame region is too uniform or narrow (${roiW}x${roiH}).`,
        method: 'roi-trim',
      };
    }

    const minDim = Math.min(roiW, roiH);
    const minSide = Math.max(112, Math.floor(minDim * 0.2));
    const maxSide = Math.floor(minDim * 0.995);

    const combWinner = vFindBoardByBandedComb(img, lum, w, h, roiLeft, roiTop, roiRight, roiBottom, minSide, maxSide, occluder);
    const parityWinner =
      !combWinner || combWinner.adjacentRatio < 0.78 || combWinner.parityHits < 52
        ? vFindBoardBy2DAlternation(img, lum, w, h, roiLeft, roiTop, roiRight, roiBottom, minSide, maxSide, occluder)
        : null;

    const winner =
      combWinner && parityWinner
        ? combWinner.parityHits >= 54 && combWinner.adjacentRatio >= 0.8
          ? combWinner
          : parityWinner.totalScore > combWinner.totalScore + 8
            ? parityWinner
            : combWinner
        : combWinner || parityWinner;

    if (!winner) {
      return {
        found: false, uncertain: false, confidence: 0, rect: null, fen: null,
        orientation: 'w', turn: 'w', legalMovesCount: 0,
        reason: 'No clear 8x8 chessboard geometry detected in the captured frame.',
        method: 'none',
      };
    }

    const refineRange = winner.method.startsWith('2D') ? Math.max(8, Math.floor(Math.min(winner.w, winner.h) / 14)) : 7;
    const candRef = vRefineBoundsIndependently(img, lum, w, h, winner, minSide, maxSide, refineRange);
    const candPar = vEvaluateGridParity(img, w, h, candRef.x, candRef.y, candRef.w, candRef.h, occluder);
    if (candPar.parityHits >= winner.parityHits - 2 && candPar.adjacentRatio >= winner.adjacentRatio - 0.04) {
      refined = { ...candRef, rgbDiff: candPar.rgbDiff, parityHits: candPar.parityHits, validSquares: candPar.validSquares, adjacentRatio: candPar.adjacentRatio };
      parityEval = candPar;
    } else {
      refined = winner;
      parityEval = vEvaluateGridParity(img, w, h, winner.x, winner.y, winner.w, winner.h, occluder);
    }
  }

  const aspect = refined.w / Math.max(1, refined.h);
  const scaledRect = {
    left: Math.round((refined.x / w) * viewportW),
    top: Math.round((refined.y / h) * viewportH),
    width: Math.round((refined.w / w) * viewportW),
    height: Math.round((refined.h / h) * viewportH),
  };
  const minReqParity = Math.max(38, Math.round(parityEval.validSquares * 0.7));

  if (
    parityEval.rgbDiff < 10.5 ||
    parityEval.parityHits < minReqParity ||
    parityEval.adjacentRatio < 0.62 ||
    aspect < 0.84 ||
    aspect > 1.19
  ) {
    return {
      found: false,
      uncertain: false,
      confidence: Math.min(38, Math.round((parityEval.parityHits / Math.max(1, parityEval.validSquares)) * 34)),
      rect: null,
      fen: null,
      orientation: 'w',
      turn: 'w',
      legalMovesCount: 0,
      reason: `Grid candidate rejected (contrast=${parityEval.rgbDiff.toFixed(1)}, parity=${parityEval.parityHits}/${parityEval.validSquares}, alternation=${Math.round(parityEval.adjacentRatio * 100)}%).`,
      method: refined.method,
      parityHits: parityEval.parityHits,
      validSquares: parityEval.validSquares,
      adjacentRatio: parityEval.adjacentRatio,
      rgbDiff: parityEval.rgbDiff,
      aspectRatio: aspect,
    };
  }

  // Stage 5: Per-square local background subtraction & feature extraction
  const sqW = refined.w / 8;
  const sqH = refined.h / 8;
  const themeSpread = Math.max(parityEval.evenStd, parityEval.oddStd);
  // Noise-gate by theme texture spread (NOT rgbDiff) so flat white-on-light and dark-on-dark pieces stay visible.
  const fgDistThreshold = Math.max(10.5, Math.min(20, 10.5 + themeSpread * 0.45));
  const threshSq = fgDistThreshold * fgDistThreshold;
  const contrastNorm = Math.max(10, parityEval.rgbDiff);
  const occupied: VisionOccupiedSquare[] = [];
  let occludedSquares = 0;

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      if (occluder && vRectOverlapFraction(refined.x + col * sqW, refined.y + row * sqH, sqW, sqH, occluder) > 0.45) {
        occludedSquares++;
        continue;
      }
      const localBg = parityEval.squareBg[row][col];
      const localBgLum = 0.299 * localBg[0] + 0.587 * localBg[1] + 0.114 * localBg[2];
      const x0 = Math.max(1, Math.min(w - 2, Math.floor(refined.x + (col + 0.11) * sqW)));
      const x1 = Math.max(x0 + 2, Math.min(w - 1, Math.floor(refined.x + (col + 0.89) * sqW)));
      const y0 = Math.max(1, Math.min(h - 2, Math.floor(refined.y + (row + 0.08) * sqH)));
      const y1 = Math.max(y0 + 2, Math.min(h - 1, Math.floor(refined.y + (row + 0.92) * sqH)));
      const boxW = Math.max(1, x1 - x0);
      const boxH = Math.max(1, y1 - y0);
      const totalCount = boxW * boxH;
      const mask = new Uint8Array(totalCount);

      let fgCount = 0;
      let minFgX = boxW; let maxFgX = -1;
      let minFgY = boxH; let maxFgY = -1;
      let edgeSum = 0;
      let yMassSum = 0;
      const fgLums: number[] = [];
      const fgR: number[] = [];
      const fgG: number[] = [];
      const fgB: number[] = [];
      const fgSats: number[] = [];
      const interiorLums: number[] = [];
      let interiorBgCount = 0;
      let interiorTotCount = 0;
      const intY0 = Math.floor(boxH * 0.50);
      const intY1 = Math.floor(boxH * 0.84);

      for (let ly = 0; ly < boxH; ly++) {
        const py = y0 + ly;
        const rowOff = py * w;
        const maskRow = ly * boxW;
        let rowFirst = -1; let rowLast = -1;
        for (let lx = 0; lx < boxW; lx++) {
          const px = x0 + lx;
          const idx = rowOff + px;
          const p = idx * 4;
          const rv = img[p]; const gv = img[p + 1]; const bv = img[p + 2];
          if (vPerceptualRgbDistSq(rv, gv, bv, localBg[0], localBg[1], localBg[2]) > threshSq) {
            mask[maskRow + lx] = 1;
            fgLums.push(lum[idx]);
            fgR.push(rv); fgG.push(gv); fgB.push(bv);
            const mx = Math.max(rv, gv, bv);
            const mn = Math.min(rv, gv, bv);
            fgSats.push(mx <= 1 ? 0 : (mx - mn) / mx);
            fgCount++;
            yMassSum += ly;
            if (lx < minFgX) minFgX = lx;
            if (lx > maxFgX) maxFgX = lx;
            if (ly < minFgY) minFgY = ly;
            if (ly > maxFgY) maxFgY = ly;
            if (rowFirst < 0) rowFirst = lx;
            rowLast = lx;
          }
          edgeSum += Math.abs(lum[idx + 1] - lum[idx - 1]) + Math.abs(lum[idx + w] - lum[idx - w]);
        }
        if (ly >= intY0 && ly < intY1 && rowFirst >= 0 && rowLast - rowFirst >= 4) {
          const spanInset = Math.max(1, Math.floor((rowLast - rowFirst) * 0.24));
          const coreStart = Math.min(rowLast, rowFirst + spanInset);
          const coreEnd = Math.max(coreStart + 1, rowLast - spanInset);
          for (let ix = coreStart; ix < coreEnd; ix++) {
            interiorTotCount++;
            if (!mask[maskRow + ix]) interiorBgCount++;
            interiorLums.push(lum[rowOff + x0 + ix]);
          }
        }
      }

      const massRatio = fgCount / Math.max(1, totalCount);
      const edgeSharpness = edgeSum / Math.max(1, totalCount);
      const edgeNorm = edgeSharpness / contrastNorm;
      const smoothFlatPiece = parityEval.squareNoise[row][col] < 2.2 && massRatio >= 0.14 && edgeSharpness >= 1.15;
      if (fgCount < 10 || massRatio < 0.085 || (!smoothFlatPiece && (edgeSharpness < 3.2 || edgeNorm < 0.065))) continue;

      const spanW = maxFgX >= minFgX ? (maxFgX - minFgX + 1) / boxW : 0;
      const spanH = maxFgY >= minFgY ? (maxFgY - minFgY + 1) / boxH : 0;
      if (spanH < 0.32 || spanW < 0.22) continue;

      const fgBoxW = Math.max(1, maxFgX - minFgX + 1);
      const fgBoxH = Math.max(1, maxFgY - minFgY + 1);
      const pcAspect = fgBoxH / fgBoxW;
      if (pcAspect < 0.45) continue;

      let symInter = 0; let symUnion = 0;
      const halfW = Math.floor(fgBoxW / 2);
      for (let ly = minFgY; ly <= maxFgY; ly++) {
        const maskRow = ly * boxW;
        for (let d = 0; d < halfW; d++) {
          const a = mask[maskRow + minFgX + d] === 1;
          const b = mask[maskRow + maxFgX - d] === 1;
          if (a && b) symInter++;
          if (a || b) symUnion++;
        }
      }
      const symmetry = symUnion > 0 ? symInter / symUnion : 0.5;

      const bandCounts = [0, 0, 0, 0, 0];
      const bandTotals = [0, 0, 0, 0, 0];
      for (let ly = minFgY; ly <= maxFgY; ly++) {
        const relY = (ly - minFgY) / Math.max(1, fgBoxH);
        const band = relY < 0.2 ? 0 : relY < 0.4 ? 1 : relY < 0.55 ? 2 : relY < 0.78 ? 3 : 4;
        const maskRow = ly * boxW;
        for (let lx = minFgX; lx <= maxFgX; lx++) {
          bandTotals[band]++;
          if (mask[maskRow + lx]) bandCounts[band]++;
        }
      }
      const bandW = (b: number) => {
        const rows = Math.max(1, bandTotals[b] / Math.max(1, fgBoxW));
        return bandCounts[b] / Math.max(1, rows * boxW);
      };

      fgLums.sort((a, b) => a - b);
      const fgCoreLum = fgLums[Math.min(fgLums.length - 1, Math.floor(fgLums.length * 0.55))];
      let coreLum = fgCoreLum;
      let interiorMed = fgCoreLum;
      if (interiorLums.length >= 8) {
        interiorLums.sort((a, b) => a - b);
        interiorMed = interiorLums[Math.min(interiorLums.length - 1, Math.floor(interiorLums.length * 0.58))];
        if (localBgLum >= 120 && interiorMed > 142 && interiorMed - fgCoreLum > 30) {
          coreLum = interiorMed;
        } else if (localBgLum <= 125 && interiorMed < 105 && fgCoreLum - interiorMed > 30) {
          coreLum = interiorMed;
        } else if (interiorMed < fgCoreLum && fgCoreLum > 160 && localBgLum < 120) {
          coreLum = fgCoreLum;
        } else {
          coreLum = fgCoreLum * 0.38 + interiorMed * 0.62;
        }
      }
      fgR.sort((a, b) => a - b);
      fgG.sort((a, b) => a - b);
      fgB.sort((a, b) => a - b);
      fgSats.sort((a, b) => a - b);

      occupied.push({
        r: row,
        c: col,
        coreLum,
        interiorLum: interiorMed,
        fgR: fgR[Math.floor(fgR.length / 2)],
        fgG: fgG[Math.floor(fgG.length / 2)],
        fgB: fgB[Math.floor(fgB.length / 2)],
        fgSat: fgSats[Math.floor(fgSats.length / 2)],
        massRatio,
        bboxH: spanH,
        bboxW: spanW,
        aspect: pcAspect,
        crownW: bandW(0),
        headW: bandW(1),
        neckW: bandW(2),
        bodyW: bandW(3),
        baseW: bandW(4),
        symmetry,
        vCentroid: (yMassSum / fgCount - minFgY) / Math.max(1, fgBoxH),
        hollowness: interiorTotCount > 0 ? interiorBgCount / interiorTotCount : 0,
        edgeSharpness,
        edgeNorm,
        color: 'w',
        type: 'p',
        scoreMargin: 0,
      });
    }
  }

  if (occupied.length < 2) {
    return {
      found: true,
      uncertain: true,
      confidence: 42,
      rect: scaledRect,
      fen: null,
      orientation: 'w',
      turn: 'w',
      legalMovesCount: 0,
      reason: `64 squares detected, but only ${occupied.length} piece(s) could be separated${occludedSquares > 0 ? ` (${occludedSquares} occluded).` : '.'}`,
      method: refined.method,
      parityHits: parityEval.parityHits,
      validSquares: parityEval.validSquares,
      adjacentRatio: parityEval.adjacentRatio,
      rgbDiff: parityEval.rgbDiff,
      aspectRatio: aspect,
      occupiedCount: occupied.length,
    };
  }

  // Stage 6: Universal side-color classification
  const colorSep = vClassifyPieceSides(occupied);
  if (colorSep.whiteCount === 0 || colorSep.blackCount === 0 || colorSep.ambiguous) {
    return {
      found: true,
      uncertain: true,
      confidence: 46,
      rect: scaledRect,
      fen: null,
      orientation: 'w',
      turn: 'w',
      legalMovesCount: 0,
      reason:
        colorSep.whiteCount === 0 || colorSep.blackCount === 0
          ? `Could not separate White vs Black pieces (W:${colorSep.whiteCount}, B:${colorSep.blackCount}).`
          : `Ambiguous piece color separation (${colorSep.margin.toFixed(1)} contrast gap); refusing to guess.`,
      method: refined.method,
      parityHits: parityEval.parityHits,
      validSquares: parityEval.validSquares,
      adjacentRatio: parityEval.adjacentRatio,
      rgbDiff: parityEval.rgbDiff,
      colorMargin: colorSep.margin,
      aspectRatio: aspect,
      occupiedCount: occupied.length,
      whitePieces: colorSep.whiteCount,
      blackPieces: colorSep.blackCount,
    };
  }

  // Stage 8: Multi-signal orientation inference
  const meanRow = (col: Color) => {
    let s = 0; let n = 0;
    for (const c of occupied) if (c.color === col) { s += c.r; n++; }
    return n > 0 ? s / n : 3.5;
  };
  const rowDiff = meanRow('w') - meanRow('b');
  const wRow0 = occupied.filter((c) => c.color === 'w' && c.r <= 1).length;
  const wRow7 = occupied.filter((c) => c.color === 'w' && c.r >= 6).length;
  const bRow0 = occupied.filter((c) => c.color === 'b' && c.r <= 1).length;
  const bRow7 = occupied.filter((c) => c.color === 'b' && c.r >= 6).length;
  const combined = rowDiff + (wRow7 - wRow0 + (bRow0 - bRow7)) * 0.45;
  const orientConf = Math.max(35, Math.min(98, Math.round(Math.abs(combined) * 28)));
  const inferredOrient: Color =
    Math.abs(combined) < 0.25 ? (options.sideHint === 'b' ? 'b' : 'w') : combined < 0 ? 'b' : 'w';
  const orientation: Color =
    usedTrackedLock && options.hintOrientation
      ? options.hintOrientation === 'w' && rowDiff < -1.25 && orientConf >= 70
        ? 'b'
        : options.hintOrientation === 'b' && rowDiff > 1.25 && orientConf >= 70
          ? 'w'
          : options.hintOrientation
      : inferredOrient;
  const turn: Color = options.sideHint === 'w' || options.sideHint === 'b' ? options.sideHint : orientation;

  // Stage 7 & 9: Board-relative normalization + king-constrained legal FEN search
  const sortedMass = occupied.map((c) => c.massRatio).sort((a, b) => a - b);
  const sortedHeight = occupied.map((c) => c.bboxH).sort((a, b) => a - b);
  const sortedEdge = occupied.map((c) => c.edgeNorm).sort((a, b) => a - b);
  const refMass = Math.max(0.18, sortedMass[Math.min(sortedMass.length - 1, Math.floor(sortedMass.length * 0.78))]);
  const refHeight = Math.max(0.45, sortedHeight[Math.min(sortedHeight.length - 1, Math.floor(sortedHeight.length * 0.8))]);
  const refEdge = Math.max(0.18, sortedEdge[Math.min(sortedEdge.length - 1, Math.floor(sortedEdge.length * 0.55))]);

  const whiteBackRow = orientation === 'w' ? 7 : 0;
  const blackBackRow = orientation === 'w' ? 0 : 7;
  const scoreKing = (cell: VisionOccupiedSquare, backRow: number) =>
    (cell.bboxH / refHeight) * 0.48 +
    (cell.massRatio / refMass) * 0.36 +
    cell.symmetry * 0.22 +
    (cell.r === backRow ? 0.16 : 0) +
    (cell.c >= 2 && cell.c <= 6 ? 0.04 : 0);

  const wKings = occupied.filter((c) => c.color === 'w').sort((a, b) => scoreKing(b, whiteBackRow) - scoreKing(a, whiteBackRow)).slice(0, 4);
  const bKings = occupied.filter((c) => c.color === 'b').sort((a, b) => scoreKing(b, blackBackRow) - scoreKing(a, blackBackRow)).slice(0, 4);
  const wList: Array<VisionOccupiedSquare | null> = wKings.length ? wKings : [null];
  const bList: Array<VisionOccupiedSquare | null> = bKings.length ? bKings : [null];

  let bestFen: string | null = null;
  let bestValidated: ReturnType<typeof validateChessPosition> | null = null;
  let bestPieces: Array<{ r: number; c: number; color: Color; type: PieceType }> = [];
  let bestShapeConf = 0;

  outer: for (const wk of wList) {
    for (const bk of bList) {
      if (wk && bk && Math.abs(wk.r - bk.r) <= 1 && Math.abs(wk.c - bk.c) <= 1) continue;
      const trialGrid: (Piece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
      const trialPieces: Array<{ r: number; c: number; color: Color; type: PieceType }> = [];
      let marginSum = 0;
      for (const cell of occupied) {
        let type: PieceType;
        if (cell === wk || cell === bk) {
          type = 'k';
        } else {
          const onBackRank = cell.r === 0 || cell.r === 7;
          const res = vClassifyPieceType(cell, refMass, refHeight, refEdge, !onBackRank);
          type = res.type;
          marginSum += res.margin;
        }
        trialGrid[cell.r][cell.c] = { color: cell.color, type };
        trialPieces.push({ r: cell.r, c: cell.c, color: cell.color, type });
      }
      const trialFen = visualGridToFen(trialGrid, orientation, turn);
      if (!trialFen) continue;
      const val = validateChessPosition(trialFen);
      const meanMargin = occupied.length > 2 ? marginSum / (occupied.length - 2) : 0.5;
      if (!bestFen) {
        bestFen = trialFen;
        bestValidated = val;
        bestPieces = trialPieces;
        bestShapeConf = meanMargin;
      }
      if (val.valid && val.state && val.legalMovesCount > 0) {
        bestFen = trialFen;
        bestValidated = val;
        bestPieces = trialPieces;
        bestShapeConf = meanMargin;
        break outer;
      }
    }
  }

  // Stage 10: Calibrated composite confidence
  const parityRatio = Math.min(1, parityEval.parityHits / Math.max(1, parityEval.validSquares));
  const contrastScore = Math.max(0, Math.min(1, (parityEval.rgbDiff - 10.5) / 55));
  const colorScore = Math.max(0, Math.min(1, (colorSep.margin - 18) / 65));
  const shapeScore = Math.max(0, Math.min(1, bestShapeConf / 0.35));
  const legalityBonus = bestValidated?.valid && bestValidated.legalMovesCount > 0 ? 16 : 0;
  const occPenalty = Math.min(14, occludedSquares * 2.5);
  const confidence = Math.max(
    30,
    Math.min(
      98,
      Math.round(
        18 +
          parityRatio * 22 +
          parityEval.adjacentRatio * 18 +
          contrastScore * 10 +
          colorScore * 10 +
          shapeScore * 6 +
          legalityBonus -
          occPenalty
      )
    )
  );

  const meta = {
    method: refined.method,
    parityHits: parityEval.parityHits,
    validSquares: parityEval.validSquares,
    adjacentRatio: parityEval.adjacentRatio,
    rgbDiff: parityEval.rgbDiff,
    colorMargin: colorSep.margin,
    aspectRatio: aspect,
    occupiedCount: occupied.length,
    whitePieces: colorSep.whiteCount,
    blackPieces: colorSep.blackCount,
    orientationConfidence: orientConf,
    detectedPieces: bestPieces,
  };

  if (!bestFen || !bestValidated || !bestValidated.valid || !bestValidated.state || bestValidated.legalMovesCount <= 0 || confidence < 55) {
    return {
      found: true,
      uncertain: true,
      confidence: Math.min(60, confidence),
      rect: scaledRect,
      fen: null,
      orientation,
      turn,
      legalMovesCount: bestValidated?.legalMovesCount || 0,
      reason:
        bestValidated?.reason ||
        'Position recognition confidence is uncertain. Adjust window framing or request a clearer view.',
      ...meta,
    };
  }

  return {
    found: true,
    uncertain: false,
    confidence,
    rect: scaledRect,
    fen: bestValidated.fen,
    orientation,
    turn: bestValidated.state.turn,
    legalMovesCount: bestValidated.legalMovesCount,
    reason: null,
    ...meta,
  };
}

/**
 * Local Computer Vision Chessboard Detector & 64-Square Piece Classifier
 * operating directly on a captured video frame canvas (for any site/app/tab).
 */
export function detectBoardFromCanvasFrame(
  canvas: HTMLCanvasElement,
  viewportW: number,
  viewportH: number,
  options: VisionDetectOptions = {}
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
  return detectBoardFromImageData(img, w, h, viewportW, viewportH, options);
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
