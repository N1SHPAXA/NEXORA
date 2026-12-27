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

export interface SquareCoordNormalized {
  r: number;
  c: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
}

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
  squareCoords?: SquareCoordNormalized[];
  uncertainSquares?: Array<{ r: number; c: number; color: Color; predicted: PieceType; runnerUp: PieceType; confidence: number }>;
  detectedPieces?: Array<{ r: number; c: number; color: Color; type: PieceType; confidence?: number }>;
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
  squareRingSpread: number[][];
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
  fgP10: number;
  fgP50: number;
  fgP90: number;
  fgMidRange: number;
  localBgLum: number;
  fgR: number;
  fgG: number;
  fgB: number;
  intR: number;
  intG: number;
  intB: number;
  hasInteriorRgb: boolean;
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
  crownPeaks: number;
  symmetry: number;
  vCentroid: number;
  hollowness: number;
  edgeSharpness: number;
  edgeNorm: number;
  color: Color;
  type: PieceType;
  scoreMargin: number;
  secondType: PieceType;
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
  crownPeaks: number;
  symmetry: number;
  vCentroid: number;
}

const VISION_ARCHETYPES: VisionArchetype[] = [
  { type: 'p', relMass: 0.52, relHeight: 0.77, crownW: 0.29, headW: 0.28, neckW: 0.30, bodyW: 0.51, baseW: 0.69, crownPeaks: 1.00, symmetry: 0.96, vCentroid: 0.59 },
  { type: 'n', relMass: 0.85, relHeight: 0.93, crownW: 0.32, headW: 0.61, neckW: 0.63, bodyW: 0.53, baseW: 0.78, crownPeaks: 1.05, symmetry: 0.76, vCentroid: 0.56 },
  { type: 'b', relMass: 0.72, relHeight: 0.93, crownW: 0.30, headW: 0.46, neckW: 0.35, bodyW: 0.50, baseW: 0.74, crownPeaks: 1.00, symmetry: 0.96, vCentroid: 0.58 },
  { type: 'r', relMass: 0.92, relHeight: 0.89, crownW: 0.60, headW: 0.55, neckW: 0.56, bodyW: 0.64, baseW: 0.85, crownPeaks: 1.80, symmetry: 0.96, vCentroid: 0.53 },
  { type: 'q', relMass: 1.02, relHeight: 0.98, crownW: 0.51, headW: 0.61, neckW: 0.56, bodyW: 0.68, baseW: 0.89, crownPeaks: 2.65, symmetry: 0.95, vCentroid: 0.54 },
  { type: 'k', relMass: 0.98, relHeight: 1.00, crownW: 0.29, headW: 0.67, neckW: 0.48, bodyW: 0.63, baseW: 0.88, crownPeaks: 1.05, symmetry: 0.96, vCentroid: 0.57 },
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
  const squareRingSpread: number[][] = Array.from({ length: 8 }, () => Array(8).fill(0));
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
      const sampleDists: number[] = [];
      for (let i = 0; i < rBuf.length; i++) {
        sampleDists.push(vPerceptualRgbDist(rBuf[i], gBuf[i], bBuf[i], mr, mg, mb));
      }
      sampleDists.sort((a, b) => a - b);
      // Trim top 2 perimeter samples so corner coordinates/dots/shadows do not inflate square texture noise.
      const keepNoise = Math.max(1, sampleDists.length - 2);
      let noiseSqSum = 0;
      for (let i = 0; i < keepNoise; i++) noiseSqSum += sampleDists[i] * sampleDists[i];
      squareNoise[r][c] = Math.sqrt(noiseSqSum / keepNoise);
      // Un-trimmed max-ish spread (second largest) detects global wave/grain textures cleanly across 64 squares.
      squareRingSpread[r][c] = sampleDists[Math.max(0, sampleDists.length - 2)];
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
    squareRingSpread,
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
  minSide: number, maxSideX: number, maxSideY: number,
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
  const maxAnySide = Math.max(maxSideX, maxSideY);
  const sizeStep = Math.max(4, Math.floor((maxAnySide - minSide) / 48));
  const posStep = Math.max(2, Math.floor(minSide / 60));

  const topX: VisionRangeCandidate[] = [];
  const topY: VisionRangeCandidate[] = [];
  for (let size = minSide; size <= maxSideX; size += sizeStep) {
    const minSep = Math.max(14, Math.floor(size / 12));
    for (let x0 = roiLeft; x0 + size <= roiRight + 1; x0 += posStep) {
      const sc = vCombScore(cg, x0, size);
      if (sc > 0) vInsertTopDistinct(topX, { pos: x0, size, score: sc }, 5, minSep);
    }
  }
  for (let size = minSide; size <= maxSideY; size += sizeStep) {
    const minSep = Math.max(14, Math.floor(size / 12));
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
    const dsRange = Math.max(12, Math.floor(xc.size * 0.14));
    const dsStep = Math.max(2, Math.floor(dsRange / 8));
    for (let ds = -dsRange; ds <= dsRange; ds += dsStep) {
      const bh = Math.max(minSide, Math.min(maxSideY, xc.size + ds));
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
    const dsRange = Math.max(12, Math.floor(yc.size * 0.14));
    const dsStep = Math.max(2, Math.floor(dsRange / 8));
    for (let ds = -dsRange; ds <= dsRange; ds += dsStep) {
      const bw = Math.max(minSide, Math.min(maxSideX, yc.size + ds));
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
            Math.min(edge, 80) * 0.55 +
            Math.log2(size) * 3 -
            (ev.evenStd + ev.oddStd) * 0.16;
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

function vOtsuStats(values: number[]): { threshold: number; gap: number; eta2: number; lowCnt: number; highCnt: number } {
  const n = values.length;
  if (n < 2) return { threshold: 128, gap: 0, eta2: 0, lowCnt: 0, highCnt: 0 };
  let meanAll = 0;
  for (let i = 0; i < n; i++) meanAll += values[i];
  meanAll /= n;
  let totalVar = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - meanAll;
    totalVar += d * d;
  }
  totalVar /= n;
  if (totalVar < 1e-3) return { threshold: meanAll, gap: 0, eta2: 0, lowCnt: 0, highCnt: n };

  const minV = Math.floor(Math.min(...values));
  const maxV = Math.ceil(Math.max(...values));
  let bestVar = -1;
  let bestSum = 0;
  let bestCount = 0;
  let bestLow = 0;
  let bestHigh = 0;
  let bestGap = 0;
  for (let th = minV + 1; th <= maxV; th += 2) {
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
        bestLow = w1; bestHigh = w2; bestGap = m2 - m1;
      } else if (Math.abs(between - bestVar) <= 1e-4) {
        bestSum += th; bestCount++;
      }
    }
  }
  const threshold = bestCount > 0 ? bestSum / bestCount : meanAll;
  const eta2 = bestVar > 0 ? Math.min(1, bestVar / totalVar) : 0;
  return { threshold, gap: bestGap, eta2, lowCnt: bestLow, highCnt: bestHigh };
}

function vClassifyPieceSides(occupied: VisionOccupiedSquare[]): {
  whiteCount: number;
  blackCount: number;
  margin: number;
  method: string;
  ambiguous: boolean;
} {
  // Compare 1D Otsu Fisher separability (eta^2 = between-class / total variance) across:
  //   - coreLum: best for solid flat/3D/synthetic outlined pieces
  //   - fgMidRange = (fgP10 + fgP90) / 2: immune to semi-transparent/double-outlined gradient skirts
  //   - fgP90: best for highlight-separated glossy/outlined sets on contrasting squares
  const coreVals = occupied.map((c) => c.coreLum);
  const midVals = occupied.map((c) => c.fgMidRange);
  const p90Vals = occupied.map((c) => c.fgP90);

  const coreStats = vOtsuStats(coreVals);
  const midStats = vOtsuStats(midVals);
  const p90Stats = vOtsuStats(p90Vals);

  // Measure square-background bleed correlation on coreLum:
  // If coreLum correlates strongly with localBgLum inside a putative side cluster,
  // double-outlined/translucent pieces are being shifted by the square color.
  const sqBgLeak = (vals: number[], th: number): number => {
    const lowX: number[] = []; const lowY: number[] = [];
    const hiX: number[] = []; const hiY: number[] = [];
    for (let i = 0; i < occupied.length; i++) {
      if (vals[i] < th) { lowX.push(occupied[i].localBgLum); lowY.push(vals[i]); }
      else { hiX.push(occupied[i].localBgLum); hiY.push(vals[i]); }
    }
    const maxAbsCorr = (xs: number[], ys: number[]) => {
      if (xs.length < 4) return 0;
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const my = ys.reduce((a, b) => a + b, 0) / ys.length;
      let num = 0; let dx = 0; let dy = 0;
      for (let i = 0; i < xs.length; i++) {
        const a = xs[i] - mx; const b = ys[i] - my;
        num += a * b; dx += a * a; dy += b * b;
      }
      const den = Math.sqrt(dx * dy);
      return den < 1 ? 0 : Math.abs(num / den);
    };
    return Math.max(maxAbsCorr(lowX, lowY), maxAbsCorr(hiX, hiY));
  };

  // Fisher criterion adjusted slightly for balance and square-background independence.
  // When coreLum suffers hollow/double-outlined outlier flips (low eta^2 < 0.91) while
  // fgMidRange or fgP90 achieves clean bimodal separation (eta^2 >= 0.95, boundaryGap >= 20),
  // prefer the cleaner feature rather than letting outline halo correlation override it.
  const scoreFeature = (
    vals: number[],
    st: ReturnType<typeof vOtsuStats>,
    minGap: number,
    prefer: number,
    isCore: boolean
  ): number => {
    if (st.lowCnt === 0 || st.highCnt === 0 || st.gap < minGap) return -1;
    const leak = sqBgLeak(vals, st.threshold);
    // Compute exact normalized margin between closest pair across the threshold
    let maxLow = -Infinity; let minHigh = Infinity;
    for (const v of vals) {
      if (v < st.threshold) { if (v > maxLow) maxLow = v; }
      else { if (v < minHigh) minHigh = v; }
    }
    const boundaryGap = Math.max(0, minHigh - maxLow);
    const cleanSepBonus = boundaryGap >= 16 ? 0.16 : boundaryGap >= 8 ? 0.12 : boundaryGap >= 3 ? 0.05 : -0.10;
    const outlierPenalty = isCore && st.eta2 < 0.91 ? -0.14 : 0;
    const effectiveLeak = !isCore && st.eta2 >= 0.95 && boundaryGap >= 20 ? Math.min(leak, 0.25) : leak;
    return st.eta2 + cleanSepBonus + prefer + outlierPenalty - effectiveLeak * 0.18;
  };

  const candidates = [
    { name: 'otsu-core', vals: coreVals, st: coreStats, score: scoreFeature(coreVals, coreStats, 22, 0.04, true) },
    { name: 'otsu-midrange', vals: midVals, st: midStats, score: scoreFeature(midVals, midStats, 18, 0.0, false) },
    { name: 'otsu-p90', vals: p90Vals, st: p90Stats, score: scoreFeature(p90Vals, p90Stats, 24, -0.02, false) },
  ].sort((a, b) => b.score - a.score);

  const best = candidates[0];
  if (best && best.score > 0.35) {
    let lowSum = 0; let lowCnt = 0;
    let highSum = 0; let highCnt = 0;
    for (let i = 0; i < occupied.length; i++) {
      const v = best.vals[i];
      if (v >= best.st.threshold) {
        occupied[i].color = 'w'; highSum += v; highCnt++;
      } else {
        occupied[i].color = 'b'; lowSum += v; lowCnt++;
      }
    }
    const gap = lowCnt > 0 && highCnt > 0 ? highSum / highCnt - lowSum / lowCnt : 0;
    if (lowCnt > 0 && highCnt > 0 && gap >= 18) {
      return { whiteCount: highCnt, blackCount: lowCnt, margin: gap, method: best.name, ambiguous: false };
    }
  }

  // Chroma 2-means fallback for equal-luminance stylized/colored piece themes.
  const feats = occupied.map((p) => {
    const r = p.hasInteriorRgb ? p.intR : p.fgR;
    const g = p.hasInteriorRgb ? p.intG : p.fgG;
    const b = p.hasInteriorRgb ? p.intB : p.fgB;
    const bodyLum = 0.299 * r + 0.587 * g + 0.114 * b;
    return [bodyLum, r * 0.9, g * 0.9, b * 0.9];
  });
  let minIdx = 0; let maxIdx = 0;
  for (let i = 1; i < occupied.length; i++) {
    if (feats[i][0] < feats[minIdx][0]) minIdx = i;
    if (feats[i][0] > feats[maxIdx][0]) maxIdx = i;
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
  const ambiguous = wc === 0 || bc === 0 || (coreStats.gap < 16 && sepDist < 36);
  return { whiteCount: wc, blackCount: bc, margin: Math.max(coreStats.gap, sepDist * 0.55), method: 'chroma-kmeans', ambiguous };
}

function vClassifyPieceType(
  cell: VisionOccupiedSquare,
  refMass: number,
  refHeight: number,
  allowPawn: boolean
): { type: PieceType; margin: number; secondType: PieceType } {
  const relMass = Math.max(0.25, Math.min(1.30, cell.massRatio / refMass));
  const relHeight = Math.max(0.45, Math.min(1.20, cell.bboxH / refHeight));
  const headNeckRatio = cell.headW / Math.max(0.08, cell.neckW);
  const crownHeadRatio = cell.crownW / Math.max(0.08, cell.headW);
  const crownBodyRatio = cell.crownW / Math.max(0.08, cell.bodyW);
  const neckBodyRatio = cell.neckW / Math.max(0.08, cell.bodyW);

  let bestType: PieceType = allowPawn ? 'p' : 'b';
  let secondType: PieceType = bestType === 'p' ? 'b' : 'r';
  let bestScore = -Infinity;
  let secondScore = -Infinity;

  for (const arch of VISION_ARCHETYPES) {
    if (arch.type === 'k') continue;
    if (arch.type === 'p' && !allowPawn) continue;

    let score = -(
      Math.abs(relMass - arch.relMass) * 1.90 +
      Math.abs(relHeight - arch.relHeight) * 1.40 +
      Math.abs(cell.crownW - arch.crownW) * 1.35 +
      Math.abs(cell.headW - arch.headW) * 1.35 +
      Math.abs(cell.neckW - arch.neckW) * 1.15 +
      Math.abs(cell.bodyW - arch.bodyW) * 0.90 +
      Math.abs(cell.baseW - arch.baseW) * 0.55 +
      Math.abs(cell.crownPeaks - arch.crownPeaks) * 0.50 +
      Math.abs(cell.symmetry - arch.symmetry) * (arch.type === 'n' ? 2.5 : 1.5) +
      Math.abs(cell.vCentroid - arch.vCentroid) * 0.90
    );

    // Smooth, scale-invariant structural priors valid for both slim synthetic silhouettes
    // and real-world Staunton / cartoon / fantasy / double-outlined piece sets:
    if (arch.type === 'p') {
      // Pawns are compact in mass (never heavy back-rank pieces) and have rounded ball heads
      // (higher crownW/headW ratio than pointed bishops).
      if (relMass <= 0.64) score += 0.54;
      else if (relMass <= 0.68) score += 0.16;
      else score -= (relMass - 0.68) * 2.8;
      if (relHeight <= 0.86) score += 0.42;
      else if (relHeight >= 0.96) score -= (relHeight - 0.96) * 3.0;
      if (cell.headW <= 0.46 && cell.crownW <= 0.36) score += 0.24;
      if (cell.bodyW <= 0.66 && cell.symmetry >= 0.86 && relHeight <= 0.87 && relMass <= 0.66) score += 0.18;
      if (cell.crownPeaks <= 1.35) score += 0.12;
      if (cell.crownW >= 0.48 && cell.headW <= 0.46 && relMass <= 0.84) score += 0.24;
      // Rounded pawn head vs pointed bishop mitre: pawns keep wide top relative to head width.
      if (allowPawn && relMass <= 0.75 && cell.headW <= 0.48 && cell.crownW >= 0.28 && crownHeadRatio >= 0.64 && relHeight <= 0.945) score += 0.72;
      if (allowPawn && relMass <= 0.65 && relHeight <= 0.94 && cell.headW <= 0.46 && cell.crownPeaks <= 1.35) score += 0.46;
      if (allowPawn && relMass <= 0.58 && cell.headW <= 0.42 && cell.neckW <= 0.48) score += 0.70;
      // Small compact pawn with noisy shadow still has small height & low symmetry compared to a knight/rook.
      if (allowPawn && relHeight <= 0.86 && relMass <= 0.68 && cell.symmetry < 0.82 && cell.bodyW <= 0.52) score += 0.64;
    }
    if (arch.type === 'b') {
      // Bishops are tall, symmetric, with a narrow pointed mitre tip (low crownW/headW) & sloped head.
      if (cell.crownW <= 0.28 && crownHeadRatio <= 0.72) score += 0.34;
      if (relHeight >= 0.88 && cell.symmetry >= 0.84) score += 0.28;
      if (relMass >= 0.58 && relMass <= 0.82) score += 0.18;
      if (cell.vCentroid >= 0.56) score += 0.14;
      if (allowPawn && relMass <= 0.64 && relHeight <= 0.86) score -= 0.52;
      if (allowPawn && relHeight <= 0.84) score -= 0.42;
      if (allowPawn && relMass <= 0.58 && cell.headW <= 0.42 && cell.neckW <= 0.48) score -= 0.62;
      if (allowPawn && relMass <= 0.75 && cell.headW <= 0.48 && cell.crownW >= 0.28 && crownHeadRatio >= 0.64 && relHeight <= 0.945) score -= 0.62;
      if (allowPawn && relMass <= 0.65 && relHeight <= 0.94 && cell.headW <= 0.46 && cell.crownPeaks <= 1.35) score -= 0.42;
      if (cell.headW >= 0.62 && cell.neckW >= 0.72) score -= 0.36;
      // Narrow pointed mitre profile still indicates a bishop even if a base shadow or crack lowers symmetry/adds a tip notch.
      if (
        !allowPawn &&
        cell.crownW <= 0.25 &&
        cell.headW <= 0.51 &&
        cell.neckW <= 0.67 &&
        relHeight >= 0.90 &&
        cell.vCentroid >= 0.52 &&
        (cell.crownPeaks <= 1.25 || (cell.crownW <= 0.22 && cell.headW <= 0.46 && cell.crownPeaks <= 2.15))
      ) {
        score += 0.58;
      }
    }
    if (arch.type === 'n') {
      // Knights are wide through the neck/head AND asymmetric (horse profile).
      // Guard against bishops whose side shadow/stone crack lowers symmetry, and compact shadowed pawns.
      const looksPointedBishop =
        cell.crownW <= 0.25 &&
        cell.headW <= 0.51 &&
        cell.neckW <= 0.67 &&
        cell.vCentroid >= 0.52 &&
        (cell.crownPeaks <= 1.25 || (cell.crownW <= 0.22 && cell.headW <= 0.46 && cell.crownPeaks <= 2.15));
      const narrowPawnLike = allowPawn && ((cell.headW <= 0.47 && relMass <= 0.76 && relHeight <= 0.94) || (relHeight <= 0.86 && relMass <= 0.68 && cell.bodyW <= 0.52));
      const flatBoxyRook = !allowPawn && cell.crownW >= 0.50 && crownHeadRatio >= 0.74 && cell.neckW <= 0.62 && cell.vCentroid <= 0.54;
      if (cell.symmetry < 0.86 && !looksPointedBishop && !narrowPawnLike && !flatBoxyRook) score += 0.60;
      if (cell.headW >= 0.55 && cell.neckW >= 0.55) score += 0.34;
      if (cell.symmetry < 0.86 && cell.neckW >= 0.50 && cell.headW >= 0.48 && !looksPointedBishop && !flatBoxyRook) score += 0.18;
      if (cell.crownW <= 0.42 && cell.crownPeaks <= 1.85 && cell.headW >= 0.48) score += 0.10;
      if (cell.symmetry >= 0.91 && cell.headW < 0.58) score -= 0.55;
      if (looksPointedBishop) score -= 0.58;
      if (narrowPawnLike) score -= 0.56;
      if (flatBoxyRook) score -= 0.52;
      if (relMass <= 0.54 && allowPawn) score -= 0.35;
    }
    if (arch.type === 'r') {
      // Both real (3-crenellation) and thick cartoon/synthetic rooks are compact in HEIGHT
      // (relHeight <= 0.955) with flat boxy tops (crownW/headW >= 0.74), solid headW >= 0.47,
      // and straight vertical walls (neckW <= 0.66). Very flat boxy towers remain rooks even
      // if a corner coordinate shadow lowers mirror symmetry slightly (e.g. a1/h1/h8).
      const flaredQueen = cell.headW >= 0.80 && cell.neckW >= 0.75 && crownHeadRatio <= 0.78;
      const flatBoxyTop = !allowPawn && cell.crownW >= 0.50 && crownHeadRatio >= 0.74 && cell.neckW <= 0.62 && cell.vCentroid <= 0.54;
      const compactHeight = relHeight <= 0.955 && !flaredQueen && (cell.symmetry >= 0.82 || flatBoxyTop);
      if (compactHeight && cell.crownW >= 0.44 && cell.headW >= 0.47 && crownHeadRatio >= 0.74) score += 0.64;
      if (compactHeight && crownBodyRatio >= 0.78 && cell.headW >= 0.47) score += 0.28;
      if (compactHeight && cell.crownPeaks >= 1.45 && cell.crownPeaks <= 3.35 && cell.crownW >= 0.44 && cell.headW >= 0.47) score += 0.34;
      if (compactHeight && cell.vCentroid <= 0.56 && cell.headW >= 0.47) score += 0.26;
      if (compactHeight && cell.neckW <= 0.66 && cell.headW >= 0.47 && cell.headW <= 0.70) score += 0.20;
      if (compactHeight && cell.symmetry >= 0.86) score += 0.08;
      if (flatBoxyTop && relHeight <= 0.955) score += 0.32;
      // Tall pieces, flared-collar queens, asymmetric blobs, and low-res pawns with pin-thin heads are NOT rooks.
      if (relHeight >= 0.96) score -= 0.62;
      if (flaredQueen) score -= 0.62;
      if (cell.crownW - cell.headW > 0.16 && cell.headW < 0.47) score -= 0.55;
      if (crownHeadRatio < 0.68 && cell.headW >= 0.60) score -= 0.34;
      if (allowPawn && relMass <= 0.68 && cell.symmetry < 0.82) score -= 0.45;
      if (allowPawn && relMass <= 0.76 && cell.headW <= 0.48 && cell.symmetry < 0.82 && cell.vCentroid >= 0.54) score -= 0.45;
    }
    if (arch.type === 'q') {
      // Queens are taller than rooks (relHeight >= 0.955) OR have wide flared crowns/shoulders
      // (headW >= 0.80, neckW >= 0.75, crownW/headW <= 0.78) or 4-point crowns.
      const flaredQueen = cell.headW >= 0.80 && cell.neckW >= 0.75 && crownHeadRatio <= 0.78;
      if (relHeight >= 0.955 && relMass >= 0.82) score += 0.58;
      if (cell.crownPeaks >= 1.95 && (relHeight >= 0.95 || cell.headW >= 0.68 || cell.neckW >= 0.70)) score += 0.54;
      if (cell.crownPeaks >= 3.0 && relHeight >= 0.94) score += 0.50;
      if (cell.crownW >= 0.36 && cell.headW >= 0.62 && crownHeadRatio <= 0.86) score += 0.30;
      if (flaredQueen && relMass >= 0.90) score += 0.62;
      if (cell.neckW >= 0.68 && cell.bodyW >= 0.60 && relHeight >= 0.95) score += 0.28;
      if (cell.crownPeaks < 1.25 && !flaredQueen) score -= 0.42;
      // Penalize compact flat-topped cylindrical/cartoon towers (rooks!).
      if (relHeight <= 0.945 && crownHeadRatio >= 0.80 && cell.crownW >= 0.48 && !flaredQueen) score -= 0.66;
      if (neckBodyRatio <= 0.95 && relHeight <= 0.93 && cell.headW <= 0.64 && !flaredQueen) score -= 0.24;
      if (relMass <= 0.64 && allowPawn) score -= 0.45;
      // Asymmetric narrow-bodied noise-merged pawns are not queens.
      if (allowPawn && cell.symmetry < 0.72 && cell.bodyW <= 0.56) score -= 0.48;
    }

    if (score > bestScore) {
      secondScore = bestScore;
      secondType = bestType;
      bestScore = score;
      bestType = arch.type;
    } else if (score > secondScore) {
      secondScore = score;
      secondType = arch.type;
    }
  }
  const margin = Number.isFinite(secondScore) ? Math.max(0, bestScore - secondScore) : 0.35;
  return { type: bestType, margin, secondType };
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

  // Stage -1: Fast FLAG_SECURE / all-black & smooth-gradient early exits
  const sampleStepX = Math.max(1, Math.floor(w / 40));
  const sampleStepY = Math.max(1, Math.floor(h / 40));
  let blackHits = 0;
  let totalProbed = 0;
  let maxLumProbe = 0;
  let maxEdgeProbe = 0;
  for (let y = sampleStepY; y < h - sampleStepY; y += sampleStepY) {
    const off = y * w;
    for (let x = sampleStepX; x < w - sampleStepX; x += sampleStepX) {
      const idx = off + x;
      const l = lum[idx];
      totalProbed++;
      if (l < 6) blackHits++;
      if (l > maxLumProbe) maxLumProbe = l;
      const g = Math.max(
        Math.abs(l - lum[idx - sampleStepX]),
        Math.abs(l - lum[idx - sampleStepY * w])
      );
      if (g > maxEdgeProbe) maxEdgeProbe = g;
    }
  }
  if (totalProbed > 0 && blackHits / totalProbed >= 0.98 && maxLumProbe < 12) {
    return {
      found: false,
      uncertain: false,
      confidence: 0,
      rect: null,
      fen: null,
      orientation: 'w',
      turn: 'w',
      legalMovesCount: 0,
      reason: 'Captured frame is completely black (screen protection / FLAG_SECURE may be active). Switch to an unprotected board view.',
      method: 'flag-secure-black',
    };
  }
  if (maxEdgeProbe < 10.5 && !options.hintBounds) {
    return {
      found: false,
      uncertain: false,
      confidence: 0,
      rect: null,
      fen: null,
      orientation: 'w',
      turn: 'w',
      legalMovesCount: 0,
      reason: 'No clear 8x8 chessboard geometry detected in the captured frame.',
      method: 'low-edge-energy',
    };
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

  // Full multi-strategy localization with adaptive pyramid downsampling for high-res frames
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

    const fullMinDim = Math.min(roiW, roiH);
    const fullMinSide = Math.max(112, Math.floor(fullMinDim * 0.2));
    const fullMaxSide = Math.min(Math.max(roiW, roiH), Math.floor(fullMinDim * 1.16));

    let locImg = img;
    let locLum = lum;
    let locW = w;
    let locH = h;
    let lLeft = roiLeft; let lTop = roiTop; let lRight = roiRight; let lBottom = roiBottom;
    let locOcc = occluder;
    let pyrScale = 1;
    const maxDim = Math.max(w, h);
    if (maxDim > 1200) {
      pyrScale = maxDim / 1024;
      locW = Math.max(200, Math.round(w / pyrScale));
      locH = Math.max(200, Math.round(h / pyrScale));
      locImg = new Uint8ClampedArray(locW * locH * 4);
      locLum = new Float32Array(locW * locH);
      // 2x2 box-averaged downsampling prevents aliasing thin board borders & square lines
      for (let dy = 0; dy < locH; dy++) {
        const sy0 = Math.min(h - 1, Math.floor((dy * h) / locH));
        const sy1 = Math.min(h - 1, sy0 + Math.max(1, Math.floor(pyrScale * 0.5)));
        for (let dx = 0; dx < locW; dx++) {
          const sx0 = Math.min(w - 1, Math.floor((dx * w) / locW));
          const sx1 = Math.min(w - 1, sx0 + Math.max(1, Math.floor(pyrScale * 0.5)));
          const p00 = (sy0 * w + sx0) * 4;
          const p10 = (sy0 * w + sx1) * 4;
          const p01 = (sy1 * w + sx0) * 4;
          const p11 = (sy1 * w + sx1) * 4;
          const rv = (img[p00] + img[p10] + img[p01] + img[p11]) >> 2;
          const gv = (img[p00 + 1] + img[p10 + 1] + img[p01 + 1] + img[p11 + 1]) >> 2;
          const bv = (img[p00 + 2] + img[p10 + 2] + img[p01 + 2] + img[p11 + 2]) >> 2;
          const dp = (dy * locW + dx) * 4;
          locImg[dp] = rv;
          locImg[dp + 1] = gv;
          locImg[dp + 2] = bv;
          locImg[dp + 3] = 255;
          locLum[dy * locW + dx] = 0.299 * rv + 0.587 * gv + 0.114 * bv;
        }
      }
      lLeft = Math.max(0, Math.floor(roiLeft / pyrScale));
      lTop = Math.max(0, Math.floor(roiTop / pyrScale));
      lRight = Math.min(locW - 1, Math.ceil(roiRight / pyrScale));
      lBottom = Math.min(locH - 1, Math.ceil(roiBottom / pyrScale));
      if (occluder) {
        locOcc = {
          left: occluder.left / pyrScale,
          top: occluder.top / pyrScale,
          width: occluder.width / pyrScale,
          height: occluder.height / pyrScale,
        };
      }
    }

    const lRoiW = lRight - lLeft + 1;
    const lRoiH = lBottom - lTop + 1;
    const lMinDim = Math.min(lRoiW, lRoiH);
    const minSide = Math.max(Math.round(112 / pyrScale), Math.floor(lMinDim * 0.2));
    const maxSideSq = Math.floor(lMinDim * 0.995);
    const maxSideX = Math.min(lRoiW, Math.floor(lMinDim * 1.16));
    const maxSideY = Math.min(lRoiH, Math.floor(lMinDim * 1.16));

    const combWinner = vFindBoardByBandedComb(locImg, locLum, locW, locH, lLeft, lTop, lRight, lBottom, minSide, maxSideX, maxSideY, locOcc);
    const parityWinner =
      !combWinner || combWinner.adjacentRatio < 0.78 || combWinner.parityHits < 52
        ? vFindBoardBy2DAlternation(locImg, locLum, locW, locH, lLeft, lTop, lRight, lBottom, minSide, maxSideSq, locOcc)
        : null;

    let winner =
      combWinner && parityWinner
        ? combWinner.parityHits >= 52 && combWinner.adjacentRatio >= 0.78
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

    if (pyrScale > 1) {
      const sx = Math.max(0, Math.min(w - 1, Math.round(winner.x * (w / locW))));
      const sy = Math.max(0, Math.min(h - 1, Math.round(winner.y * (h / locH))));
      const sw = Math.max(fullMinSide, Math.min(w - sx, Math.round(winner.w * (w / locW))));
      const sh = Math.max(fullMinSide, Math.min(h - sy, Math.round(winner.h * (h / locH))));
      winner = { ...winner, x: sx, y: sy, w: sw, h: sh };
    }

    const refineRange = winner.method.startsWith('2D')
      ? Math.max(10, Math.floor(Math.min(winner.w, winner.h) / 14))
      : pyrScale > 1 ? Math.max(10, Math.round(7 * pyrScale)) : 10;
    const candRef = vRefineBoundsIndependently(img, lum, w, h, winner, fullMinSide, fullMaxSide, refineRange);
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
  const allSqNoises: number[] = [];
  const allRingSpreads: number[] = [];
  for (let nr = 0; nr < 8; nr++) {
    for (let nc = 0; nc < 8; nc++) {
      if (parityEval.squareValid[nr][nc]) {
        allSqNoises.push(parityEval.squareNoise[nr][nc]);
        allRingSpreads.push(parityEval.squareRingSpread[nr][nc]);
      }
    }
  }
  const boardMedianNoise = vTrimmedMedian(allSqNoises);
  const boardMedianRingSpread = vTrimmedMedian(allRingSpreads);
  // Textured themes (wood grain, stone/canvas noise, cyan/blue patterned squares) raise the floor
  // uniformly across all 64 squares while leaving flat/clean themes untouched.
  const isTexturedBoard = boardMedianNoise >= 3.5 || boardMedianRingSpread >= 6.0;
  const texturedFloor = isTexturedBoard
    ? Math.max(16, Math.min(34, Math.max(boardMedianNoise * 2.1 + 8.0, boardMedianRingSpread * 1.15 + 6.5)))
    : 10.5;
  const fgDistThreshold = Math.max(texturedFloor, Math.min(isTexturedBoard ? 34 : 21, 10.5 + themeSpread * 0.45));
  const contrastNorm = Math.max(10, parityEval.rgbDiff);
  const occupied: VisionOccupiedSquare[] = [];
  let occludedSquares = 0;

  // Board-wide inner-corner parity background (0.14 / 0.86 inside square bevel frames)
  // and per-square inner-ring samples prevent BOTH beveled outer frames (Green Fantasy)
  // AND marbled square-to-square shading drift (Blue Ice / Stone) from corrupting localBg.
  const icLR: number[] = []; const icLG: number[] = []; const icLB: number[] = [];
  const icDR: number[] = []; const icDG: number[] = []; const icDB: number[] = [];
  const innerCorners: Array<[number, number]> = [[0.14, 0.14], [0.86, 0.14], [0.14, 0.86], [0.86, 0.86]];
  const innerRingPts: Array<[number, number]> = [
    [0.14, 0.14], [0.86, 0.14], [0.14, 0.86], [0.86, 0.86],
    [0.12, 0.36], [0.12, 0.64], [0.88, 0.36], [0.88, 0.64],
  ];
  const sqInnerBg: Array<Array<[number, number, number]>> = Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => [0, 0, 0] as [number, number, number])
  );
  const sqInnerSpread: number[][] = Array.from({ length: 8 }, () => Array(8).fill(0));
  for (let nr = 0; nr < 8; nr++) {
    for (let nc = 0; nc < 8; nc++) {
      const sR: number[] = []; const sG: number[] = []; const sB: number[] = [];
      for (const [ox, oy] of innerRingPts) {
        const px = Math.max(0, Math.min(w - 1, Math.floor(refined.x + (nc + ox) * sqW)));
        const py = Math.max(0, Math.min(h - 1, Math.floor(refined.y + (nr + oy) * sqH)));
        const p = (py * w + px) * 4;
        sR.push(img[p]); sG.push(img[p + 1]); sB.push(img[p + 2]);
      }
      const mr = vTrimmedMedian(sR);
      const mg = vTrimmedMedian(sG);
      const mb = vTrimmedMedian(sB);
      sqInnerBg[nr][nc] = [mr, mg, mb];
      const dists = sR.map((rv, i) => vPerceptualRgbDist(rv, sG[i], sB[i], mr, mg, mb));
      sqInnerSpread[nr][nc] = vTrimmedMedian(dists);

      for (const [ox, oy] of innerCorners) {
        const px = Math.max(0, Math.min(w - 1, Math.floor(refined.x + (nc + ox) * sqW)));
        const py = Math.max(0, Math.min(h - 1, Math.floor(refined.y + (nr + oy) * sqH)));
        const p = (py * w + px) * 4;
        if ((nr + nc) % 2 === 0) { icLR.push(img[p]); icLG.push(img[p + 1]); icLB.push(img[p + 2]); }
        else { icDR.push(img[p]); icDG.push(img[p + 1]); icDB.push(img[p + 2]); }
      }
    }
  }
  const parityInnerBg: [number, number, number][] = [
    [vTrimmedMedian(icLR), vTrimmedMedian(icLG), vTrimmedMedian(icLB)],
    [vTrimmedMedian(icDR), vTrimmedMedian(icDG), vTrimmedMedian(icDB)],
  ];
  const innerParityDiff = vPerceptualRgbDist(
    parityInnerBg[0][0], parityInnerBg[0][1], parityInnerBg[0][2],
    parityInnerBg[1][0], parityInnerBg[1][1], parityInnerBg[1][2]
  );
  const allInnerSpreads: number[] = [];
  for (let nr = 0; nr < 8; nr++) for (let nc = 0; nc < 8; nc++) allInnerSpreads.push(sqInnerSpread[nr][nc]);
  const medianInnerSpread = vTrimmedMedian(allInnerSpreads);

  // Build normalized 0..1 coordinates for all 64 squares (Stage A output)
  const squareCoords: SquareCoordNormalized[] = [];
  for (let sr = 0; sr < 8; sr++) {
    for (let sc = 0; sc < 8; sc++) {
      const x0n = (refined.x + sc * sqW) / w;
      const y0n = (refined.y + sr * sqH) / h;
      const x1n = (refined.x + (sc + 1) * sqW) / w;
      const y1n = (refined.y + (sr + 1) * sqH) / h;
      squareCoords.push({
        r: sr,
        c: sc,
        x0: Number(x0n.toFixed(4)),
        y0: Number(y0n.toFixed(4)),
        x1: Number(x1n.toFixed(4)),
        y1: Number(y1n.toFixed(4)),
        cx: Number(((x0n + x1n) * 0.5).toFixed(4)),
        cy: Number(((y0n + y1n) * 0.5).toFixed(4)),
      });
    }
  }

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      if (occluder && vRectOverlapFraction(refined.x + col * sqW, refined.y + row * sqH, sqW, sqH, occluder) > 0.45) {
        occludedSquares++;
        continue;
      }
      const ringBg = parityEval.squareBg[row][col];
      const ownInner = sqInnerBg[row][col];
      const pInner = parityInnerBg[(row + col) % 2];
      // For marbled/textured boards, keep the square's OWN inner-ring background (avoids both
      // outer bevel frames AND global-average drift across icy/wood/stone squares).
      // Only fall back to board-wide parityInnerBg when a square's ring was hit by a highlight/bevel.
      const ownVsParity = innerParityDiff >= 12
        ? vPerceptualRgbDist(ownInner[0], ownInner[1], ownInner[2], pInner[0], pInner[1], pInner[2])
        : 0;
      const ringVsInner = innerParityDiff >= 12
        ? vPerceptualRgbDist(ringBg[0], ringBg[1], ringBg[2], pInner[0], pInner[1], pInner[2])
        : 0;
      const localBg: [number, number, number] =
        boardMedianRingSpread >= 14 && ownVsParity <= 42
          ? ownInner
          : ringVsInner > 9
            ? pInner
            : [ringBg[0], ringBg[1], ringBg[2]];
      const localBgLum = 0.299 * localBg[0] + 0.587 * localBg[1] + 0.114 * localBg[2];
      const x0 = Math.max(1, Math.min(w - 2, Math.floor(refined.x + (col + 0.11) * sqW)));
      const x1 = Math.max(x0 + 2, Math.min(w - 1, Math.floor(refined.x + (col + 0.89) * sqW)));
      const y0 = Math.max(1, Math.min(h - 2, Math.floor(refined.y + (row + 0.08) * sqH)));
      const y1 = Math.max(y0 + 2, Math.min(h - 1, Math.floor(refined.y + (row + 0.92) * sqH)));
      const boxW = Math.max(1, x1 - x0);
      const boxH = Math.max(1, y1 - y0);
      const totalCount = boxW * boxH;
      const mask = new Uint8Array(totalCount);

      const sqNoise = parityEval.squareNoise[row][col];
      const sqSpread = Math.max(sqInnerSpread[row][col], medianInnerSpread * 0.85);
      // On marbled/textured boards, scale threshold with local inner-ring marbling spread so
      // natural stone/ice blotches never merge into empty squares or real pieces.
      const marblingFloor = boardMedianRingSpread >= 14
        ? Math.max(24, Math.min(52, sqSpread * 2.15 + 10))
        : 0;
      const sqThresh = Math.max(fgDistThreshold, marblingFloor, Math.min(isTexturedBoard ? 40 : 21.5, sqNoise * 1.15 + 7.5));
      const sqThreshSq = sqThresh * sqThresh;

      let fgCount = 0;
      let edgeSum = 0;
      const fgLums: number[] = [];
      const fgR: number[] = [];
      const fgG: number[] = [];
      const fgB: number[] = [];
      const intR: number[] = [];
      const intG: number[] = [];
      const intB: number[] = [];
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
          if (vPerceptualRgbDistSq(rv, gv, bv, localBg[0], localBg[1], localBg[2]) > sqThreshSq) {
            mask[maskRow + lx] = 1;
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
            const ip = (rowOff + x0 + ix) * 4;
            interiorLums.push(lum[rowOff + x0 + ix]);
            intR.push(img[ip]);
            intG.push(img[ip + 1]);
            intB.push(img[ip + 2]);
          }
        }
      }

      // 3x3 despeckle pass removes isolated wood-grain/marble/ice noise pixels before bounding box & crown extraction
      const doDespeckle = sqNoise >= 3.0 || boardMedianRingSpread >= 12;
      const minNeighbors = sqNoise >= 8.0 || boardMedianRingSpread >= 20 ? 3 : 2;
      const cleanMask = doDespeckle ? new Uint8Array(totalCount) : mask;
      if (doDespeckle) {
        for (let ly = 0; ly < boxH; ly++) {
          const maskRow = ly * boxW;
          for (let lx = 0; lx < boxW; lx++) {
            const mi = maskRow + lx;
            if (!mask[mi]) continue;
            let nb = 0;
            for (let dy = -1; dy <= 1; dy++) {
              const ny = ly + dy;
              if (ny < 0 || ny >= boxH) continue;
              const nrow = ny * boxW;
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = lx + dx;
                if (nx >= 0 && nx < boxW && mask[nrow + nx]) nb++;
              }
            }
            if (nb >= minNeighbors) cleanMask[mi] = 1;
          }
        }
      }

      // Suppress corner coordinate glyphs (e.g. rank '1'-'8' top-left, file 'a'-'h' bottom-right)
      // even when a soft drop shadow weakly bridges them to the piece silhouette.
      // Top-left corner is cleared whenever the upper-center band is empty (no centered piece head there),
      // or when the inner corner edge only has a thin shadow bridge.
      if (boxW >= 36 && boxH >= 36) {
        const tlX = Math.floor(boxW * 0.25);
        const tlY = Math.floor(boxH * 0.26);
        let tlBridge = 0;
        for (let ly = 0; ly < tlY; ly++) {
          if (cleanMask[ly * boxW + tlX]) tlBridge++;
        }
        let topCenterFg = 0;
        const tcX0 = Math.floor(boxW * 0.30);
        const tcX1 = Math.ceil(boxW * 0.70);
        const tcY1 = Math.floor(boxH * 0.16);
        for (let ly = 0; ly < tcY1; ly++) {
          const mr = ly * boxW;
          for (let lx = tcX0; lx < tcX1; lx++) {
            if (cleanMask[mr + lx]) topCenterFg++;
          }
        }
        const topCenterEmpty = topCenterFg <= Math.max(2, Math.floor((tcX1 - tcX0) * tcY1 * 0.08));
        if (topCenterEmpty || tlBridge <= Math.max(3, Math.floor(tlY * 0.28))) {
          for (let ly = 0; ly < tlY; ly++) {
            const mr = ly * boxW;
            for (let lx = 0; lx < tlX; lx++) cleanMask[mr + lx] = 0;
          }
        }
        // Symmetric check for upper-right outer corner marble blotches / border shadows separated by a vertical gap.
        // Restricted to textured boards so clean outlined/minimalist queens/rooks keep full corner spikes.
        if (isTexturedBoard) {
          const trX = Math.floor(boxW * 0.79);
          const trY = Math.floor(boxH * 0.26);
          let trSepGapRows = 0;
          for (let ly = 0; ly < trY; ly++) {
            const mr = ly * boxW;
            let hasGap = false;
            for (let lx = trX - 3; lx <= trX + 1; lx++) {
              if (lx >= 0 && lx < boxW && !cleanMask[mr + lx]) { hasGap = true; break; }
            }
            if (hasGap) trSepGapRows++;
          }
          let trRightFg = 0;
          for (let ly = 0; ly < trY; ly++) {
            const mr = ly * boxW;
            for (let lx = trX + 2; lx < boxW; lx++) {
              if (cleanMask[mr + lx]) trRightFg++;
            }
          }
          if (trRightFg > 0 && trSepGapRows >= Math.floor(trY * 0.82)) {
            for (let ly = 0; ly < trY; ly++) {
              const mr = ly * boxW;
              for (let lx = trX + 1; lx < boxW; lx++) cleanMask[mr + lx] = 0;
            }
          }
        }
        const brX = Math.floor(boxW * 0.78);
        const brY = Math.floor(boxH * 0.78);
        let brAnyTop = 0;
        for (let lx = brX; lx < boxW; lx++) {
          if (cleanMask[brY * boxW + lx]) brAnyTop++;
        }
        let brLeftBridge = 0;
        for (let ly = brY; ly < boxH; ly++) {
          if (cleanMask[ly * boxW + brX]) brLeftBridge++;
        }
        if (brAnyTop <= Math.max(2, Math.floor((boxW - brX) * 0.25)) && brLeftBridge <= Math.max(3, Math.floor((boxH - brY) * 0.55))) {
          for (let ly = brY; ly < boxH; ly++) {
            const mr = ly * boxW;
            for (let lx = brX; lx < boxW; lx++) cleanMask[mr + lx] = 0;
          }
        }
      }

      const keepComp = new Uint8Array(totalCount);
      const queue = new Int32Array(totalCount);
      let qHead = 0; let qTail = 0;
      const seedX0 = Math.floor(boxW * 0.24);
      const seedX1 = Math.ceil(boxW * 0.76);
      const seedY0 = Math.floor(boxH * 0.14);
      const seedY1 = Math.ceil(boxH * 0.88);
      for (let ly = seedY0; ly < seedY1; ly++) {
        const mr = ly * boxW;
        for (let lx = seedX0; lx < seedX1; lx++) {
          const mi = mr + lx;
          if (cleanMask[mi] && !keepComp[mi]) {
            keepComp[mi] = 1;
            queue[qTail++] = mi;
          }
        }
      }
      while (qHead < qTail) {
        const cur = queue[qHead++];
        const cx = cur % boxW;
        const cy = (cur - cx) / boxW;
        if (cx > 0 && cleanMask[cur - 1] && !keepComp[cur - 1]) { keepComp[cur - 1] = 1; queue[qTail++] = cur - 1; }
        if (cx + 1 < boxW && cleanMask[cur + 1] && !keepComp[cur + 1]) { keepComp[cur + 1] = 1; queue[qTail++] = cur + 1; }
        if (cy > 0 && cleanMask[cur - boxW] && !keepComp[cur - boxW]) { keepComp[cur - boxW] = 1; queue[qTail++] = cur - boxW; }
        if (cy + 1 < boxH && cleanMask[cur + boxW] && !keepComp[cur + boxW]) { keepComp[cur + boxW] = 1; queue[qTail++] = cur + boxW; }
      }
      const mainMask = qTail >= 12 ? keepComp : cleanMask;

      // Exterior-border flood-fill hole filler: restores solid silhouettes for hollow thick-outlined
      // pieces on matching squares and dark-on-dark textured pieces whose inner shading matches the square.
      // Guarded against closed beveled square frames filling an entire empty square.
      let rawMainCount = 0;
      for (let mi = 0; mi < totalCount; mi++) if (mainMask[mi]) rawMainCount++;
      let borderFg = 0;
      const borderTotal = Math.max(1, 2 * boxW + 2 * Math.max(0, boxH - 2));
      for (let lx = 0; lx < boxW; lx++) {
        borderFg += mainMask[lx] + mainMask[(boxH - 1) * boxW + lx];
      }
      for (let ly = 1; ly < boxH - 1; ly++) {
        const li = ly * boxW;
        borderFg += mainMask[li] + mainMask[li + boxW - 1];
      }
      const borderTouchRatio = borderFg / borderTotal;
      const preEdgeSharpness = edgeSum / Math.max(1, totalCount);

      // On high-threshold textured boards (e.g. dark piece on dark stone where sqThresh >= 32),
      // 1px gaps in the outer outline can break the flood barrier. Temporarily dilate by 1px
      // ONLY to build the flood barrier (and only when the square has a strong, reasonably centered
      // piece outline), then keep the true un-dilated silhouette + filled interior holes.
      const sealMask =
        isTexturedBoard &&
        sqThresh >= 32 &&
        preEdgeSharpness >= 26 &&
        boxW >= 40 &&
        rawMainCount >= totalCount * 0.16 &&
        rawMainCount <= totalCount * 0.55
          ? (() => {
              const sm = new Uint8Array(totalCount);
              for (let ly = 0; ly < boxH; ly++) {
                const mr = ly * boxW;
                for (let lx = 0; lx < boxW; lx++) {
                  if (mainMask[mr + lx]) {
                    for (let dy = -1; dy <= 1; dy++) {
                      const ny = ly + dy;
                      if (ny < 0 || ny >= boxH) continue;
                      const nr = ny * boxW;
                      for (let dx = -1; dx <= 1; dx++) {
                        const nx = lx + dx;
                        if (nx >= 0 && nx < boxW) sm[nr + nx] = 1;
                      }
                    }
                  }
                }
              }
              return sm;
            })()
          : mainMask;

      const extBg = new Uint8Array(totalCount);
      qHead = 0; qTail = 0;
      for (let lx = 0; lx < boxW; lx++) {
        if (!sealMask[lx] && !extBg[lx]) { extBg[lx] = 1; queue[qTail++] = lx; }
        const bot = (boxH - 1) * boxW + lx;
        if (!sealMask[bot] && !extBg[bot]) { extBg[bot] = 1; queue[qTail++] = bot; }
      }
      for (let ly = 1; ly < boxH - 1; ly++) {
        const leftIdx = ly * boxW;
        if (!sealMask[leftIdx] && !extBg[leftIdx]) { extBg[leftIdx] = 1; queue[qTail++] = leftIdx; }
        const rightIdx = leftIdx + boxW - 1;
        if (!sealMask[rightIdx] && !extBg[rightIdx]) { extBg[rightIdx] = 1; queue[qTail++] = rightIdx; }
      }
      while (qHead < qTail) {
        const cur = queue[qHead++];
        const cx = cur % boxW;
        const cy = (cur - cx) / boxW;
        if (cx > 0 && !sealMask[cur - 1] && !extBg[cur - 1]) { extBg[cur - 1] = 1; queue[qTail++] = cur - 1; }
        if (cx + 1 < boxW && !sealMask[cur + 1] && !extBg[cur + 1]) { extBg[cur + 1] = 1; queue[qTail++] = cur + 1; }
        if (cy > 0 && !sealMask[cur - boxW] && !extBg[cur - boxW]) { extBg[cur - boxW] = 1; queue[qTail++] = cur - boxW; }
        if (cy + 1 < boxH && !sealMask[cur + boxW] && !extBg[cur + boxW]) { extBg[cur + boxW] = 1; queue[qTail++] = cur + boxW; }
      }
      let holeCount = 0;
      for (let mi = 0; mi < totalCount; mi++) {
        if (!mainMask[mi] && !extBg[mi]) holeCount++;
      }
      let filledHoles = 0;
      const minRawForFill = isTexturedBoard ? totalCount * 0.06 : totalCount * 0.035;
      // Never fill a closed square-border frame or faint ice/marble veins masquerading as a piece.
      if (
        borderTouchRatio < 0.50 &&
        rawMainCount >= minRawForFill &&
        holeCount <= Math.min(totalCount * 0.52, rawMainCount * 3.5) &&
        (rawMainCount + holeCount) <= totalCount * 0.84 &&
        (!isTexturedBoard || preEdgeSharpness >= 12.5)
      ) {
        for (let mi = 0; mi < totalCount; mi++) {
          if (!mainMask[mi] && !extBg[mi]) {
            mainMask[mi] = 1;
            filledHoles++;
          }
        }
      }

      // Compute tight foreground bounding box ignoring 1-2px noise whiskers/stone cracks.
      const minRowFg = boxW >= 40 ? 3 : 2;
      let minFgX = boxW; let maxFgX = -1;
      let minFgY = boxH; let maxFgY = -1;
      let rawMinX = boxW; let rawMaxX = -1;
      let rawMinY = boxH; let rawMaxY = -1;
      let yMassSum = 0;
      let fgDistMax = 0;
      const colCounts = new Int32Array(boxW);
      for (let ly = 0; ly < boxH; ly++) {
        const maskRow = ly * boxW;
        const py = y0 + ly;
        const rowOff = py * w;
        let rowCnt = 0;
        for (let lx = 0; lx < boxW; lx++) {
          const mi = maskRow + lx;
          if (!mainMask[mi]) continue;
          rowCnt++;
          colCounts[lx]++;
          const idx = rowOff + x0 + lx;
          const p = idx * 4;
          const rv = img[p]; const gv = img[p + 1]; const bv = img[p + 2];
          const dBg = vPerceptualRgbDist(rv, gv, bv, localBg[0], localBg[1], localBg[2]);
          if (dBg > fgDistMax) fgDistMax = dBg;
          fgLums.push(lum[idx]);
          fgR.push(rv); fgG.push(gv); fgB.push(bv);
          const mx = Math.max(rv, gv, bv);
          const mn = Math.min(rv, gv, bv);
          fgSats.push(mx <= 1 ? 0 : (mx - mn) / mx);
          fgCount++;
          yMassSum += ly;
          if (lx < rawMinX) rawMinX = lx;
          if (lx > rawMaxX) rawMaxX = lx;
          if (ly < rawMinY) rawMinY = ly;
          if (ly > rawMaxY) rawMaxY = ly;
        }
        if (rowCnt >= minRowFg) {
          if (ly < minFgY) minFgY = ly;
          if (ly > maxFgY) maxFgY = ly;
        }
      }
      for (let lx = 0; lx < boxW; lx++) {
        if (colCounts[lx] >= minRowFg) {
          if (lx < minFgX) minFgX = lx;
          if (lx > maxFgX) maxFgX = lx;
        }
      }
      if (maxFgY < minFgY) { minFgY = rawMinY; maxFgY = rawMaxY; }
      if (maxFgX < minFgX) { minFgX = rawMinX; maxFgX = rawMaxX; }

      // Reject pure texture/grain/vein false positives on empty squares.
      if (isTexturedBoard && fgDistMax < 42 && filledHoles < 20) continue;
      if (isTexturedBoard && boardMedianRingSpread >= 14 && preEdgeSharpness < 14.5 && fgDistMax < 60) continue;

      const massRatio = fgCount / Math.max(1, totalCount);
      if (massRatio > 0.84) continue;
      const edgeSharpness = preEdgeSharpness;
      const edgeNorm = edgeSharpness / contrastNorm;
      const smoothFlatPiece = sqNoise < 2.8 && massRatio >= 0.11 && edgeSharpness >= 0.65;
      if (fgCount < 10 || massRatio < (isTexturedBoard ? 0.135 : 0.085) || (!smoothFlatPiece && (edgeSharpness < 3.2 || edgeNorm < 0.065))) continue;

      const spanW = maxFgX >= minFgX ? (maxFgX - minFgX + 1) / boxW : 0;
      const spanH = maxFgY >= minFgY ? (maxFgY - minFgY + 1) / boxH : 0;
      if (spanH < 0.32 || spanW < 0.24) continue;
      // Reject thin UI edge handles / scrollbars hugging the far left or right border of a square (e.g. a5/a6)
      const cxNorm = ((minFgX + maxFgX) * 0.5) / Math.max(1, boxW);
      if (cxNorm < 0.25 || cxNorm > 0.75) continue;

      const fgBoxW = Math.max(1, maxFgX - minFgX + 1);
      const fgBoxH = Math.max(1, maxFgY - minFgY + 1);
      const pcAspect = fgBoxH / fgBoxW;
      if (pcAspect < 0.45) continue;

      // Exact integer/half-integer horizontal mirror symmetry (lxMirror = cx2 - lx)
      // Eliminates Math.round(.5) bias that shifted even-width symmetric bishops/rooks by 1px.
      let symmetry = 0.5;
      const baseCx2 = minFgX + maxFgX;
      for (let s = -2; s <= 2; s++) {
        const cx2 = baseCx2 + s;
        let symInter = 0; let symUnion = 0;
        for (let ly = minFgY; ly <= maxFgY; ly++) {
          const maskRow = ly * boxW;
          for (let lx = minFgX; lx <= maxFgX; lx++) {
            const a = mainMask[maskRow + lx] === 1;
            const mx = cx2 - lx;
            const b = mx >= minFgX && mx <= maxFgX && mainMask[maskRow + mx] === 1;
            if (a && b) symInter++;
            if (a || b) symUnion++;
          }
        }
        const score = symUnion > 0 ? symInter / symUnion : 0.5;
        if (score > symmetry) symmetry = score;
      }
      // Reject asymmetric scattered marble/crack blobs on empty squares (real pieces including knights >= 0.60)
      if (isTexturedBoard && symmetry < 0.55 && massRatio < 0.28) continue;

      const bandCounts = [0, 0, 0, 0, 0];
      const bandTotals = [0, 0, 0, 0, 0];
      let topRunsSum = 0;
      let topRunsRows = 0;
      const minRunW = Math.max(2, Math.floor(fgBoxW * 0.055));
      const minGapW = Math.max(2, Math.floor(fgBoxW * 0.045));
      for (let ly = minFgY; ly <= maxFgY; ly++) {
        const relY = (ly - minFgY) / Math.max(1, fgBoxH);
        const band = relY < 0.2 ? 0 : relY < 0.4 ? 1 : relY < 0.55 ? 2 : relY < 0.78 ? 3 : 4;
        const maskRow = ly * boxW;
        for (let lx = minFgX; lx <= maxFgX; lx++) {
          bandTotals[band]++;
          if (mainMask[maskRow + lx]) bandCounts[band]++;
        }
        // Run-length-filtered peak counter rejects 1px crack/speck notches on rounded heads
        // while preserving true rook crenellations (2-3) and queen crown points (3-5).
        if (relY >= 0.03 && relY <= 0.16) {
          let runs = 0;
          let runLen = 0;
          let gapLen = minGapW;
          for (let lx = minFgX; lx <= maxFgX; lx++) {
            if (mainMask[maskRow + lx]) {
              if (runLen === 0 && gapLen < minGapW && runs > 0) {
                // Bridge tiny 1px notch inside a solid crown/head
                runLen = 1;
              } else {
                runLen++;
              }
              gapLen = 0;
            } else {
              if (runLen >= minRunW) runs++;
              runLen = 0;
              gapLen++;
            }
          }
          if (runLen >= minRunW) runs++;
          if (runs > 0) { topRunsSum += runs; topRunsRows++; }
        }
      }
      const bandW = (b: number) => {
        const rows = Math.max(1, bandTotals[b] / Math.max(1, fgBoxW));
        return bandCounts[b] / Math.max(1, rows * boxW);
      };
      const crownPeaks = topRunsRows > 0 ? topRunsSum / topRunsRows : 1.0;

      // Eroded interior core luminance & RGB (2-3px inside filled silhouette, excluding outer strokes/halos)
      const erodeR = boxW >= 44 ? 3 : boxW >= 24 ? 2 : 1;
      const eLums: number[] = [];
      const eR: number[] = [];
      const eG: number[] = [];
      const eB: number[] = [];
      const ey0 = Math.max(erodeR, Math.floor(minFgY + fgBoxH * 0.20));
      const ey1 = Math.min(boxH - erodeR, Math.ceil(minFgY + fgBoxH * 0.88));
      const ex0 = Math.max(erodeR, minFgX + erodeR);
      const ex1 = Math.min(boxW - erodeR, maxFgX - erodeR + 1);
      for (let ly = ey0; ly < ey1; ly++) {
        const mr = ly * boxW;
        const rowOff = (y0 + ly) * w;
        for (let lx = ex0; lx < ex1; lx++) {
          if (
            mainMask[mr + lx] &&
            mainMask[mr - erodeR * boxW + lx] &&
            mainMask[mr + erodeR * boxW + lx] &&
            mainMask[mr + lx - erodeR] &&
            mainMask[mr + lx + erodeR]
          ) {
            const idx = rowOff + x0 + lx;
            const ip = idx * 4;
            eLums.push(lum[idx]);
            eR.push(img[ip]);
            eG.push(img[ip + 1]);
            eB.push(img[ip + 2]);
          }
        }
      }
      // On textured boards, a true chess piece always has a solid eroded interior
      if (isTexturedBoard && boxW >= 44 && eLums.length < 18 && massRatio < 0.22) continue;

      fgLums.sort((a, b) => a - b);
      const qLum = (f: number) => fgLums[Math.min(fgLums.length - 1, Math.floor(fgLums.length * f))];
      const fgP10 = qLum(0.10);
      const fgP50 = qLum(0.50);
      const fgP90 = qLum(0.90);
      const fgMidRange = (fgP10 + fgP90) * 0.5;
      const fgCoreLum = qLum(0.55);
      let coreLum = fgCoreLum;
      let interiorMed = fgCoreLum;
      const hasErodedCore = eLums.length >= 16;
      const hasInteriorRgb = hasErodedCore || intR.length >= 8;
      if (hasErodedCore) {
        eLums.sort((a, b) => a - b);
        eR.sort((a, b) => a - b);
        eG.sort((a, b) => a - b);
        eB.sort((a, b) => a - b);
        interiorMed = eLums[Math.floor(eLums.length * 0.5)];
        coreLum = interiorMed;
      } else if (interiorLums.length >= 8) {
        interiorLums.sort((a, b) => a - b);
        interiorMed = interiorLums[Math.min(interiorLums.length - 1, Math.floor(interiorLums.length * 0.55))];
        coreLum = interiorMed;
      }
      fgR.sort((a, b) => a - b);
      fgG.sort((a, b) => a - b);
      fgB.sort((a, b) => a - b);
      if (!hasErodedCore) {
        intR.sort((a, b) => a - b);
        intG.sort((a, b) => a - b);
        intB.sort((a, b) => a - b);
      }
      fgSats.sort((a, b) => a - b);

      occupied.push({
        r: row,
        c: col,
        coreLum,
        interiorLum: interiorMed,
        fgP10,
        fgP50,
        fgP90,
        fgMidRange,
        localBgLum,
        fgR: fgR[Math.floor(fgR.length / 2)],
        fgG: fgG[Math.floor(fgG.length / 2)],
        fgB: fgB[Math.floor(fgB.length / 2)],
        intR: hasErodedCore ? eR[Math.floor(eR.length / 2)] : hasInteriorRgb ? intR[Math.floor(intR.length / 2)] : fgR[Math.floor(fgR.length / 2)],
        intG: hasErodedCore ? eG[Math.floor(eG.length / 2)] : hasInteriorRgb ? intG[Math.floor(intG.length / 2)] : fgG[Math.floor(fgG.length / 2)],
        intB: hasErodedCore ? eB[Math.floor(eB.length / 2)] : hasInteriorRgb ? intB[Math.floor(intB.length / 2)] : fgB[Math.floor(fgB.length / 2)],
        hasInteriorRgb,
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
        crownPeaks,
        symmetry,
        vCentroid: (yMassSum / fgCount - minFgY) / Math.max(1, fgBoxH),
        hollowness: interiorTotCount > 0 ? interiorBgCount / interiorTotCount : 0,
        edgeSharpness,
        edgeNorm,
        color: 'w',
        type: 'p',
        scoreMargin: 0,
        secondType: 'p',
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
      squareCoords,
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

  // Stage 7 & 9: Top-cluster reference normalization + king-constrained legal FEN search
  // Anchor refHeight & refMass to the tallest piece cluster (NOT p80) so pawn-majority
  // positions never compress pawn relHeight into Bishop/Queen territory.
  const descMass = occupied.map((c) => c.massRatio).sort((a, b) => b - a);
  const descHeight = occupied.map((c) => c.bboxH).sort((a, b) => b - a);
  const topK = Math.min(4, Math.max(1, Math.round(occupied.length * 0.12)));
  const topMean = (arr: number[], k: number) => {
    const cnt = Math.min(arr.length, k);
    let s = 0;
    for (let i = 0; i < cnt; i++) s += arr[i];
    return cnt > 0 ? s / cnt : 0.5;
  };
  const refMass = Math.max(0.24, topMean(descMass, Math.min(topK, 3)));
  const refHeight = Math.max(0.58, topMean(descHeight, topK));

  const whiteBackRow = orientation === 'w' ? 7 : 0;
  const blackBackRow = orientation === 'w' ? 0 : 7;
  const scoreKing = (cell: VisionOccupiedSquare, backRow: number) => {
    const relM = cell.massRatio / refMass;
    // Only full-sized heads (bishops have headW <= 0.55 and relMass <= 0.74) get the narrow-crown cross bonus.
    const crownNarrowBonus = cell.crownW <= 0.40 && cell.headW >= 0.60 && relM >= 0.78 && cell.symmetry >= 0.85 ? 0.38 : 0;
    const wideCrownPenalty = cell.crownW >= 0.55 ? -0.28 : 0;
    const multiPeakPenalty = cell.crownPeaks >= 1.35 ? -0.45 : 0;
    const asymPenalty = cell.symmetry < 0.82 ? -0.45 : 0;
    return (
      (cell.bboxH / refHeight) * 0.48 +
      relM * 0.28 +
      cell.symmetry * 0.26 +
      (cell.r === backRow ? 0.14 : 0) +
      (cell.c >= 2 && cell.c <= 6 ? 0.04 : 0) +
      crownNarrowBonus +
      wideCrownPenalty +
      multiPeakPenalty +
      asymPenalty
    );
  };

  const wKings = occupied.filter((c) => c.color === 'w').sort((a, b) => scoreKing(b, whiteBackRow) - scoreKing(a, whiteBackRow)).slice(0, 4);
  const bKings = occupied.filter((c) => c.color === 'b').sort((a, b) => scoreKing(b, blackBackRow) - scoreKing(a, blackBackRow)).slice(0, 4);
  const wList: Array<VisionOccupiedSquare | null> = wKings.length ? wKings : [null];
  const bList: Array<VisionOccupiedSquare | null> = bKings.length ? bKings : [null];

  let bestFen: string | null = null;
  let bestValidated: ReturnType<typeof validateChessPosition> | null = null;
  let bestPieces: Array<{ r: number; c: number; color: Color; type: PieceType; confidence?: number }> = [];
  let bestUncertainSquares: Array<{ r: number; c: number; color: Color; predicted: PieceType; runnerUp: PieceType; confidence: number }> = [];
  let bestShapeConf = 0;

  outer: for (const wk of wList) {
    for (const bk of bList) {
      if (wk && bk && Math.abs(wk.r - bk.r) <= 1 && Math.abs(wk.c - bk.c) <= 1) continue;
      const trialGrid: (Piece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
      const trialPieces: Array<{ r: number; c: number; color: Color; type: PieceType; confidence?: number }> = [];
      const trialUncertain: Array<{ r: number; c: number; color: Color; predicted: PieceType; runnerUp: PieceType; confidence: number }> = [];
      let marginSum = 0;
      for (const cell of occupied) {
        let type: PieceType;
        let pcConf = 96;
        if (cell === wk || cell === bk) {
          type = 'k';
          cell.scoreMargin = 0.5;
          cell.secondType = 'q';
          pcConf = 95;
        } else {
          const onBackRank = cell.r === 0 || cell.r === 7;
          const res = vClassifyPieceType(cell, refMass, refHeight, !onBackRank);
          type = res.type;
          cell.scoreMargin = res.margin;
          cell.secondType = res.secondType;
          marginSum += res.margin;
          pcConf = Math.max(35, Math.min(99, Math.round(52 + res.margin * 68)));
          if (res.margin < 0.14) {
            trialUncertain.push({
              r: cell.r,
              c: cell.c,
              color: cell.color,
              predicted: type,
              runnerUp: res.secondType,
              confidence: pcConf,
            });
          }
        }
        trialGrid[cell.r][cell.c] = { color: cell.color, type };
        trialPieces.push({ r: cell.r, c: cell.c, color: cell.color, type, confidence: pcConf });
      }
      const trialFen = visualGridToFen(trialGrid, orientation, turn);
      if (!trialFen) continue;
      const val = validateChessPosition(trialFen);
      const meanMargin = occupied.length > 2 ? marginSum / (occupied.length - 2) : 0.5;
      if (!bestFen) {
        bestFen = trialFen;
        bestValidated = val;
        bestPieces = trialPieces;
        bestUncertainSquares = trialUncertain;
        bestShapeConf = meanMargin;
      }
      if (val.valid && val.state && val.legalMovesCount > 0) {
        bestFen = trialFen;
        bestValidated = val;
        bestPieces = trialPieces;
        bestUncertainSquares = trialUncertain;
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
    squareCoords,
    uncertainSquares: bestUncertainSquares,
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
