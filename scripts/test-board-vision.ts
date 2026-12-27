/**
 * Automated Universal Chess Board Detection Benchmark & Regression Suite.
 *
 * Generates deterministic synthetic RGBA screen captures directly in Node.js (zero external deps)
 * covering varied themes, piece styles, board sizes, screen positions, orientations,
 * coordinates, borders, rounded corners, highlights, wood grain, UI chrome, orb occlusion,
 * slight non-square aspect ratios, tracked-lock drift, and negative false-positive scenes.
 *
 * Run with: npx tsx scripts/test-board-vision.ts
 */

import { detectBoardFromImageData, type ScreenVisionResult } from '../src/engine/universalBoardVision';

type PieceChar = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
type PieceStyle = 'staunton' | 'flat' | 'outlined' | 'shaded3d' | 'colored' | 'chunky' | 'neoclassical';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface BoardTheme {
  name: string;
  light: Rgb;
  dark: Rgb;
  border?: Rgb;
  grain?: number;
  highlight?: Rgb;
}

interface TestCase {
  name: string;
  kind: 'positive' | 'negative';
  width: number;
  height: number;
  board?: {
    x: number;
    y: number;
    w: number;
    h: number;
    theme: BoardTheme;
    pieceStyle: PieceStyle;
    orientation: 'w' | 'b';
    fenPlacement: string;
    coords?: boolean;
    borderPx?: number;
    rounded?: boolean;
    lastMove?: Array<[number, number]>; // visual [row, col]
    moveDots?: Array<[number, number]>;
    uiChrome?: boolean;
    letterbox?: Rgb;
    orb?: { x: number; y: number; size: number; passOccluder?: boolean };
    hintBounds?: { left: number; top: number; width: number; height: number };
    hintOrientation?: 'w' | 'b';
  };
  negativeKind?: 'blank_dark' | 'flag_secure_black' | 'gradient_video' | 'calendar_grid' | 'grid_4x4' | 'grid_6x6' | 'keyboard_like';
}

const THEMES: Record<string, BoardTheme> = {
  nexora: { name: 'NEXORA Dark Slate/Purple', light: { r: 78, g: 82, b: 112 }, dark: { r: 34, g: 36, b: 56 }, border: { r: 96, g: 64, b: 168 }, highlight: { r: 124, g: 58, b: 237 } },
  green: { name: 'Classic Green/Cream', light: { r: 235, g: 236, b: 208 }, dark: { r: 119, g: 149, b: 86 }, border: { r: 50, g: 62, b: 36 }, highlight: { r: 246, g: 246, b: 105 } },
  wood: { name: 'Wooden Grain/Soft', light: { r: 214, g: 184, b: 140 }, dark: { r: 148, g: 98, b: 56 }, grain: 9, highlight: { r: 232, g: 204, b: 92 } },
  blue: { name: 'Blue/Ice', light: { r: 222, g: 234, b: 245 }, dark: { r: 86, g: 128, b: 168 }, border: { r: 44, g: 66, b: 92 } },
  purple: { name: 'Purple/Lavender', light: { r: 224, g: 212, b: 242 }, dark: { r: 118, g: 82, b: 168 } },
  grey: { name: 'Low-Contrast Grey/Slate', light: { r: 176, g: 180, b: 186 }, dark: { r: 132, g: 138, b: 146 } },
  mono: { name: 'High-Contrast B/W', light: { r: 242, g: 242, b: 242 }, dark: { r: 48, g: 48, b: 48 } },
  equalLum: { name: 'Equal-Lum Teal/Rose', light: { r: 120, g: 142, b: 146 }, dark: { r: 166, g: 116, b: 128 } },
};

const START_POS = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const MIDDLE_POS = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R';
const ENDGAME_POS = '4k3/4p3/8/8/3KP3/8/8/6R1';
const PAWN_MAJORITY_POS = '4k3/ppp2ppp/8/3p4/3P4/8/PPP2PPP/4K3';

function hash2d(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >> 13)) >>> 0;
  return (Math.imul(n, 1274126177) >>> 0) / 4294967295;
}

function fillRect(
  buf: Uint8ClampedArray, w: number, h: number,
  x0: number, y0: number, x1: number, y1: number,
  c: Rgb, alpha = 1
): void {
  const lx = Math.max(0, Math.floor(x0));
  const rx = Math.min(w, Math.ceil(x1));
  const ty = Math.max(0, Math.floor(y0));
  const by = Math.min(h, Math.ceil(y1));
  for (let y = ty; y < by; y++) {
    for (let x = lx; x < rx; x++) {
      const p = (y * w + x) * 4;
      if (alpha >= 0.999) {
        buf[p] = c.r; buf[p + 1] = c.g; buf[p + 2] = c.b; buf[p + 3] = 255;
      } else {
        buf[p] = Math.round(buf[p] * (1 - alpha) + c.r * alpha);
        buf[p + 1] = Math.round(buf[p + 1] * (1 - alpha) + c.g * alpha);
        buf[p + 2] = Math.round(buf[p + 2] * (1 - alpha) + c.b * alpha);
        buf[p + 3] = 255;
      }
    }
  }
}

function parsePlacement(placement: string): Array<Array<{ color: 'w' | 'b'; type: PieceChar } | null>> {
  const grid: Array<Array<{ color: 'w' | 'b'; type: PieceChar } | null>> = Array.from({ length: 8 }, () => Array(8).fill(null));
  const ranks = placement.split('/');
  for (let r = 0; r < 8; r++) {
    let c = 0;
    for (const ch of ranks[r] || '') {
      if (ch >= '1' && ch <= '8') {
        c += Number(ch);
      } else {
        grid[r][c] = { color: ch === ch.toUpperCase() ? 'w' : 'b', type: ch.toLowerCase() as PieceChar };
        c++;
      }
    }
  }
  return grid;
}

// Crisp normalized silhouettes [0..1]x[0..1] matching genuine chess pieces
function pieceMaskAt(type: PieceChar, style: PieceStyle, nx: number, ny: number): boolean {
  const dx = Math.abs(nx - 0.5);
  const scale = style === 'flat' ? 0.94 : 1.0;
  const sx = dx / scale;

  if (type === 'p') {
    if (style === 'chunky') {
      // Modern chunky rounded pawn (classic pawn-vs-bishop failure mode)
      if (ny < 0.24 || ny > 0.90) return false;
      if (ny < 0.48) return Math.hypot(sx, ny - 0.37) < 0.145;
      if (ny < 0.57) return sx < 0.135;
      if (ny < 0.78) return sx < 0.135 + (ny - 0.57) * 0.78;
      return sx < 0.30;
    }
    if (style === 'neoclassical') {
      if (ny < 0.27 || ny > 0.91) return false;
      if (ny < 0.47) return Math.hypot(sx, ny - 0.37) < 0.11;
      if (ny < 0.59) return sx < 0.085;
      if (ny < 0.80) return sx < 0.085 + (ny - 0.59) * 0.72;
      return sx < 0.25;
    }
    if (ny < 0.28 || ny > 0.90) return false;
    if (ny < 0.48) return Math.hypot(sx, ny - 0.39) < 0.12;
    if (ny < 0.58) return sx < 0.10;
    if (ny < 0.78) return sx < 0.10 + (ny - 0.58) * 0.75;
    return sx < 0.26;
  }
  if (type === 'r') {
    if (ny < 0.17 || ny > 0.91) return false;
    if (ny < 0.28) {
      // Crenellations
      const inGap = (nx > 0.34 && nx < 0.42) || (nx > 0.58 && nx < 0.66);
      return sx < 0.28 && !(ny < 0.23 && inGap);
    }
    if (ny < 0.40) return sx < 0.26 - (ny - 0.28) * 0.5;
    if (ny < 0.74) return sx < 0.20 + (ny - 0.40) * 0.14;
    return sx < 0.32;
  }
  if (type === 'n') {
    // Distinctly asymmetric horse head facing left
    if (ny < 0.14 || ny > 0.91) return false;
    if (ny >= 0.76) return Math.abs(nx - 0.5) < 0.31;
    if (ny >= 0.56) return nx > 0.33 && nx < 0.74;
    if (ny >= 0.34) return nx > 0.20 && nx < 0.74 - (0.56 - ny) * 0.2;
    if (ny >= 0.22) return nx > 0.27 && nx < 0.64;
    return nx > 0.42 && nx < 0.56; // ear
  }
  if (type === 'b') {
    if (ny < 0.13 || ny > 0.91) return false;
    if (ny < 0.20) return sx < 0.06;
    if (ny < 0.46) return sx < 0.07 + Math.sin(((ny - 0.20) / 0.26) * Math.PI) * 0.14;
    if (ny < 0.56) return sx < 0.14;
    if (ny < 0.78) return sx < 0.14 + (ny - 0.56) * 0.55;
    return sx < 0.30;
  }
  if (type === 'q') {
    if (ny < 0.10 || ny > 0.91) return false;
    if (ny < 0.26) {
      // Multi-pointed wide crown
      const p1 = Math.hypot(nx - 0.24, ny - 0.18) < 0.065;
      const p2 = Math.hypot(nx - 0.50, ny - 0.14) < 0.065;
      const p3 = Math.hypot(nx - 0.76, ny - 0.18) < 0.065;
      return p1 || p2 || p3 || (ny > 0.20 && sx < 0.28);
    }
    if (ny < 0.42) return sx < 0.28 - (ny - 0.26) * 0.55;
    if (ny < 0.76) return sx < 0.19 + (ny - 0.42) * 0.32;
    return sx < 0.34;
  }
  // king
  if (ny < 0.08 || ny > 0.92) return false;
  if (ny < 0.21) {
    // Tall cross finial
    return sx < 0.055 || (ny > 0.12 && ny < 0.16 && sx < 0.12);
  }
  if (ny < 0.40) return sx < 0.18 + Math.sin(((ny - 0.21) / 0.19) * Math.PI) * 0.12;
  if (ny < 0.52) return sx < 0.18;
  if (ny < 0.78) return sx < 0.18 + (ny - 0.52) * 0.50;
  return sx < 0.35;
}

function drawPiece(
  buf: Uint8ClampedArray, w: number, h: number,
  sqX: number, sqY: number, sqW: number, sqH: number,
  color: 'w' | 'b', type: PieceChar, style: PieceStyle
): void {
  const fill: Rgb =
    style === 'colored'
      ? color === 'w' ? { r: 238, g: 204, b: 102 } : { r: 58, g: 36, b: 92 }
      : color === 'w' ? { r: 244, g: 240, b: 232 } : { r: 28, g: 30, b: 38 };
  const stroke: Rgb =
    color === 'w' ? { r: 28, g: 28, b: 32 } : { r: 214, g: 216, b: 224 };

  const x0 = Math.max(0, Math.floor(sqX));
  const x1 = Math.min(w, Math.ceil(sqX + sqW));
  const y0 = Math.max(0, Math.floor(sqY));
  const y1 = Math.min(h, Math.ceil(sqY + sqH));

  for (let y = y0; y < y1; y++) {
    const ny = (y - sqY) / sqH;
    for (let x = x0; x < x1; x++) {
      const nx = (x - sqX) / sqW;
      if (!pieceMaskAt(type, style, nx, ny)) continue;
      // Detect outline border pixel
      const step = 1.6 / Math.min(sqW, sqH);
      const isEdge =
        !pieceMaskAt(type, style, nx - step, ny) ||
        !pieceMaskAt(type, style, nx + step, ny) ||
        !pieceMaskAt(type, style, nx, ny - step) ||
        !pieceMaskAt(type, style, nx, ny + step);
      const thickEdge =
        style === 'outlined' &&
        (!pieceMaskAt(type, style, nx - step * 2.1, ny) ||
          !pieceMaskAt(type, style, nx + step * 2.1, ny) ||
          !pieceMaskAt(type, style, nx, ny - step * 2.1) ||
          !pieceMaskAt(type, style, nx, ny + step * 2.1));

      let r = fill.r; let g = fill.g; let b = fill.b;
      if ((isEdge || thickEdge) && style !== 'flat') {
        r = stroke.r; g = stroke.g; b = stroke.b;
      } else if (style === 'shaded3d') {
        const shade = 0.85 + 0.30 * (1 - nx) - 0.14 * ny;
        r = Math.max(0, Math.min(255, Math.round(r * shade)));
        g = Math.max(0, Math.min(255, Math.round(g * shade)));
        b = Math.max(0, Math.min(255, Math.round(b * shade)));
      }
      const p = (y * w + x) * 4;
      buf[p] = r; buf[p + 1] = g; buf[p + 2] = b; buf[p + 3] = 255;
    }
  }
}

function renderTestCase(tc: TestCase): Uint8ClampedArray {
  const { width: w, height: h } = tc;
  const buf = new Uint8ClampedArray(w * h * 4);

  // Fill background
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (tc.negativeKind === 'flag_secure_black') {
        buf[p] = 0; buf[p + 1] = 0; buf[p + 2] = 0;
      } else if (tc.negativeKind === 'gradient_video') {
        buf[p] = Math.round((x / w) * 200);
        buf[p + 1] = Math.round((y / h) * 160);
        buf[p + 2] = Math.round(120 + 80 * Math.sin(x * 0.03 + y * 0.02));
      } else {
        buf[p] = 22; buf[p + 1] = 24; buf[p + 2] = 34;
      }
      buf[p + 3] = 255;
    }
  }

  if (tc.kind === 'negative') {
    if (tc.negativeKind === 'calendar_grid') {
      // 7x5 calendar cells with uniform pale gray bg and dark borders
      const gx = Math.floor(w * 0.15); const gy = Math.floor(h * 0.15);
      const gw = Math.floor(w * 0.7); const gh = Math.floor(h * 0.7);
      fillRect(buf, w, h, gx, gy, gx + gw, gy + gh, { r: 235, g: 235, b: 235 });
      for (let i = 0; i <= 7; i++) fillRect(buf, w, h, gx + (i * gw) / 7, gy, gx + (i * gw) / 7 + 2, gy + gh, { r: 100, g: 100, b: 110 });
      for (let i = 0; i <= 5; i++) fillRect(buf, w, h, gx, gy + (i * gh) / 5, gx + gw, gy + (i * gh) / 5 + 2, { r: 100, g: 100, b: 110 });
    } else if (tc.negativeKind === 'grid_4x4' || tc.negativeKind === 'grid_6x6') {
      const n = tc.negativeKind === 'grid_4x4' ? 4 : 6;
      const sz = Math.floor(Math.min(w, h) * 0.7);
      const gx = Math.floor((w - sz) / 2); const gy = Math.floor((h - sz) / 2);
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const col = (r + c) % 2 === 0 ? { r: 220, g: 220, b: 220 } : { r: 80, g: 100, b: 120 };
          fillRect(buf, w, h, gx + (c * sz) / n, gy + (r * sz) / n, gx + ((c + 1) * sz) / n, gy + ((r + 1) * sz) / n, col);
        }
      }
    } else if (tc.negativeKind === 'keyboard_like') {
      // 8x8 randomly colored app icons (NOT alternating checkerboard)
      const sz = Math.floor(Math.min(w, h) * 0.7);
      const gx = Math.floor((w - sz) / 2); const gy = Math.floor((h - sz) / 2);
      const sq = sz / 8;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const seed = hash2d(r * 7 + 3, c * 13 + 5);
          const col = { r: Math.round(60 + seed * 180), g: Math.round(60 + hash2d(c, r) * 180), b: Math.round(60 + hash2d(r + 11, c + 7) * 180) };
          fillRect(buf, w, h, gx + c * sq + 2, gy + r * sq + 2, gx + (c + 1) * sq - 2, gy + (r + 1) * sq - 2, col);
        }
      }
    }
    return buf;
  }

  const b = tc.board!;
  if (b.letterbox) {
    fillRect(buf, w, h, 0, 0, w, Math.max(0, b.y - 4), b.letterbox);
    fillRect(buf, w, h, 0, Math.min(h, b.y + b.h + 4), w, h, b.letterbox);
  }
  if (b.uiChrome) {
    // Heavy header bar, clocks, chat sidebar, buttons
    fillRect(buf, w, h, 0, 0, w, Math.max(36, b.y - 12), { r: 38, g: 42, b: 54 });
    for (let i = 0; i < 6; i++) fillRect(buf, w, h, 14 + i * 70, 8, 66 + i * 70, 28, { r: 72, g: 78, b: 96 });
    if (w > b.x + b.w + 90) {
      fillRect(buf, w, h, b.x + b.w + 18, 48, w - 12, h - 18, { r: 30, g: 33, b: 44 });
      for (let r = 0; r < 10; r++) fillRect(buf, w, h, b.x + b.w + 28, 68 + r * 30, w - 26, 88 + r * 30, { r: 54, g: 58, b: 74 });
    }
    if (b.x > 90) {
      fillRect(buf, w, h, 12, 48, b.x - 18, h - 18, { r: 30, g: 33, b: 44 });
      for (let r = 0; r < 6; r++) fillRect(buf, w, h, 24, 70 + r * 42, b.x - 30, 96 + r * 42, { r: 80, g: 86, b: 108 });
    }
  }

  if (b.borderPx && b.theme.border) {
    fillRect(buf, w, h, b.x - b.borderPx, b.y - b.borderPx, b.x + b.w + b.borderPx, b.y + b.h + b.borderPx, b.theme.border);
  }

  const sqW = b.w / 8;
  const sqH = b.h / 8;
  const cornerR = b.rounded ? Math.min(sqW, sqH) * 0.25 : 0;

  // Draw 64 squares
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const base = (r + c) % 2 === 0 ? b.theme.light : b.theme.dark;
      const sx0 = Math.floor(b.x + c * sqW);
      const sy0 = Math.floor(b.y + r * sqH);
      const sx1 = Math.floor(b.x + (c + 1) * sqW);
      const sy1 = Math.floor(b.y + (r + 1) * sqH);
      for (let y = Math.max(0, sy0); y < Math.min(h, sy1); y++) {
        for (let x = Math.max(0, sx0); x < Math.min(w, sx1); x++) {
          if (cornerR > 0) {
            const dx = Math.min(x - b.x, b.x + b.w - 1 - x);
            const dy = Math.min(y - b.y, b.y + b.h - 1 - y);
            if (dx < cornerR && dy < cornerR && Math.hypot(cornerR - dx, cornerR - dy) > cornerR) continue;
          }
          const g = b.theme.grain ? Math.round((Math.sin(y * 0.45 + hash2d(x >> 2, y) * 1.4) * b.theme.grain)) : 0;
          const p = (y * w + x) * 4;
          buf[p] = Math.max(0, Math.min(255, base.r + g));
          buf[p + 1] = Math.max(0, Math.min(255, base.g + g));
          buf[p + 2] = Math.max(0, Math.min(255, base.b + g));
          buf[p + 3] = 255;
        }
      }
      if (b.lastMove && b.theme.highlight && b.lastMove.some(([mr, mc]) => mr === r && mc === c)) {
        fillRect(buf, w, h, sx0, sy0, sx1, sy1, b.theme.highlight, 0.48);
      }
      if (b.moveDots && b.moveDots.some(([dr, dc]) => dr === r && dc === c)) {
        const cx = (sx0 + sx1) / 2; const cy = (sy0 + sy1) / 2;
        const rad = Math.min(sqW, sqH) * 0.14;
        for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++) {
          for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++) {
            if (Math.hypot(x - cx, y - cy) <= rad && x >= 0 && x < w && y >= 0 && y < h) {
              const p = (y * w + x) * 4;
              buf[p] = Math.round(buf[p] * 0.65); buf[p + 1] = Math.round(buf[p + 1] * 0.65); buf[p + 2] = Math.round(buf[p + 2] * 0.65);
            }
          }
        }
      }
      // Corner coordinate labels (a-h / 1-8 simulated glyphs in outer corners)
      if (b.coords) {
        const txtCol = (r + c) % 2 === 0 ? b.theme.dark : b.theme.light;
        if (c === 0) fillRect(buf, w, h, sx0 + 2, sy0 + 2, sx0 + Math.max(5, sqW * 0.12), sy0 + Math.max(7, sqH * 0.17), txtCol);
        if (r === 7) fillRect(buf, w, h, sx1 - Math.max(6, sqW * 0.14), sy1 - Math.max(6, sqH * 0.16), sx1 - 2, sy1 - 2, txtCol);
      }
    }
  }

  // Draw pieces
  const logical = parsePlacement(b.fenPlacement);
  for (let lr = 0; lr < 8; lr++) {
    for (let lc = 0; lc < 8; lc++) {
      const piece = logical[lr][lc];
      if (!piece) continue;
      const vr = b.orientation === 'b' ? 7 - lr : lr;
      const vc = b.orientation === 'b' ? 7 - lc : lc;
      drawPiece(buf, w, h, b.x + vc * sqW, b.y + vr * sqH, sqW, sqH, piece.color, piece.type, b.pieceStyle);
    }
  }

  // Optional floating orb occlusion
  if (b.orb) {
    const cx = b.orb.x + b.orb.size / 2;
    const cy = b.orb.y + b.orb.size / 2;
    const rad = b.orb.size / 2;
    for (let y = Math.max(0, Math.floor(b.orb.y)); y < Math.min(h, Math.ceil(b.orb.y + b.orb.size)); y++) {
      for (let x = Math.max(0, Math.floor(b.orb.x)); x < Math.min(w, Math.ceil(b.orb.x + b.orb.size)); x++) {
        if (Math.hypot(x - cx, y - cy) <= rad) {
          const p = (y * w + x) * 4;
          buf[p] = 124; buf[p + 1] = 58; buf[p + 2] = 237; buf[p + 3] = 255;
        }
      }
    }
  }

  return buf;
}

function calcIoU(
  a: { left: number; top: number; width: number; height: number },
  b: { left: number; top: number; width: number; height: number }
): number {
  const ix0 = Math.max(a.left, b.left);
  const iy0 = Math.max(a.top, b.top);
  const ix1 = Math.min(a.left + a.width, b.left + b.width);
  const iy1 = Math.min(a.top + a.height, b.top + b.height);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function evalOccupancyAndColor(
  fenPlacement: string,
  orientation: 'w' | 'b',
  res: ScreenVisionResult,
  occluder?: { left: number; top: number; width: number; height: number } | null,
  gtBox?: { x: number; y: number; w: number; h: number }
): { occOk: number; occTot: number; colOk: number; colTot: number } {
  const logical = parsePlacement(fenPlacement);
  const detMap = new Map<string, { color: 'w' | 'b'; type: PieceChar }>();
  for (const p of res.detectedPieces || []) detMap.set(`${p.r},${p.c}`, { color: p.color, type: p.type });

  let occOk = 0; let occTot = 0;
  let colOk = 0; let colTot = 0;
  for (let lr = 0; lr < 8; lr++) {
    for (let lc = 0; lc < 8; lc++) {
      const vr = orientation === 'b' ? 7 - lr : lr;
      const vc = orientation === 'b' ? 7 - lc : lc;
      if (occluder && gtBox) {
        const sx = gtBox.x + (vc * gtBox.w) / 8;
        const sy = gtBox.y + (vr * gtBox.h) / 8;
        const sw = gtBox.w / 8;
        const sh = gtBox.h / 8;
        const ov = calcIoU({ left: sx, top: sy, width: sw, height: sh }, occluder);
        if (ov > 0.15) continue;
      }
      const gt = logical[lr][lc];
      const dt = detMap.get(`${vr},${vc}`) || null;
      occTot++;
      if ((gt !== null) === (dt !== null)) occOk++;
      if (gt && dt) {
        colTot++;
        if (gt.color === dt.color) colOk++;
      }
    }
  }
  return { occOk, occTot, colOk, colTot };
}

const CASES: TestCase[] = [
  { name: 'NEXORA Original (Dark, Staunton, Landscape)', kind: 'positive', width: 960, height: 540, board: { x: 260, y: 50, w: 440, h: 440, theme: THEMES.nexora, pieceStyle: 'staunton', orientation: 'w', fenPlacement: START_POS, coords: true, borderPx: 4, uiChrome: true } },
  { name: 'Green/Cream Classic (Staunton, Highlights+Dots)', kind: 'positive', width: 960, height: 540, board: { x: 260, y: 50, w: 440, h: 440, theme: THEMES.green, pieceStyle: 'staunton', orientation: 'w', fenPlacement: MIDDLE_POS, coords: true, lastMove: [[4, 4], [6, 4]], moveDots: [[3, 2], [4, 3]], uiChrome: true } },
  { name: 'Wood Grain + Soft Rounded Corners', kind: 'positive', width: 960, height: 540, board: { x: 252, y: 46, w: 448, h: 448, theme: THEMES.wood, pieceStyle: 'shaded3d', orientation: 'w', fenPlacement: START_POS, coords: true, rounded: true, uiChrome: true } },
  { name: 'Blue/Ice Flat Minimalist (Black Bottom)', kind: 'positive', width: 960, height: 540, board: { x: 260, y: 52, w: 432, h: 432, theme: THEMES.blue, pieceStyle: 'flat', orientation: 'b', fenPlacement: START_POS, coords: true } },
  { name: 'Purple/Lavender Thick-Outlined Hollow White', kind: 'positive', width: 960, height: 540, board: { x: 256, y: 48, w: 440, h: 440, theme: THEMES.purple, pieceStyle: 'outlined', orientation: 'w', fenPlacement: MIDDLE_POS, coords: true } },
  { name: 'Low-Contrast Grey/Slate Theme', kind: 'positive', width: 960, height: 540, board: { x: 264, y: 56, w: 424, h: 424, theme: THEMES.grey, pieceStyle: 'staunton', orientation: 'w', fenPlacement: START_POS } },
  { name: 'High-Contrast Monochrome B/W', kind: 'positive', width: 960, height: 540, board: { x: 248, y: 44, w: 448, h: 448, theme: THEMES.mono, pieceStyle: 'outlined', orientation: 'w', fenPlacement: START_POS, borderPx: 3 } },
  { name: 'Equal-Lum Teal/Rose + Colored Pieces', kind: 'positive', width: 960, height: 540, board: { x: 260, y: 50, w: 440, h: 440, theme: THEMES.equalLum, pieceStyle: 'colored', orientation: 'w', fenPlacement: MIDDLE_POS, coords: true } },
  { name: 'Portrait Mobile Layout (Full-Width, Letterbox)', kind: 'positive', width: 540, height: 960, board: { x: 18, y: 218, w: 504, h: 504, theme: THEMES.green, pieceStyle: 'staunton', orientation: 'w', fenPlacement: START_POS, coords: true, letterbox: { r: 8, g: 8, b: 12 }, uiChrome: true } },
  { name: 'Portrait Small Embedded Board (32% width)', kind: 'positive', width: 540, height: 960, board: { x: 170, y: 310, w: 200, h: 200, theme: THEMES.blue, pieceStyle: 'staunton', orientation: 'w', fenPlacement: ENDGAME_POS, uiChrome: true } },
  { name: 'Left-Aligned Board + Heavy Right Chat', kind: 'positive', width: 960, height: 540, board: { x: 36, y: 50, w: 440, h: 440, theme: THEMES.green, pieceStyle: 'staunton', orientation: 'b', fenPlacement: MIDDLE_POS, uiChrome: true } },
  { name: 'Right-Aligned Board + Heavy Left Sidebar', kind: 'positive', width: 960, height: 540, board: { x: 484, y: 50, w: 440, h: 440, theme: THEMES.wood, pieceStyle: 'staunton', orientation: 'w', fenPlacement: START_POS, uiChrome: true } },
  { name: 'Slight Non-Square Aspect (1.08 Responsive)', kind: 'positive', width: 960, height: 540, board: { x: 240, y: 58, w: 464, h: 432, theme: THEMES.green, pieceStyle: 'staunton', orientation: 'w', fenPlacement: START_POS, coords: true } },
  { name: 'Floating Orb Occluding Board Square', kind: 'positive', width: 960, height: 540, board: { x: 260, y: 50, w: 440, h: 440, theme: THEMES.green, pieceStyle: 'staunton', orientation: 'w', fenPlacement: MIDDLE_POS, orb: { x: 488, y: 268, size: 48, passOccluder: true } } },
  { name: 'Tracked-Lock Drift Re-Center (+6px,-4px)', kind: 'positive', width: 960, height: 540, board: { x: 266, y: 46, w: 440, h: 440, theme: THEMES.nexora, pieceStyle: 'staunton', orientation: 'w', fenPlacement: MIDDLE_POS, hintBounds: { left: 260, top: 50, width: 440, height: 440 }, hintOrientation: 'w' } },
  { name: 'Modern Chunky Pawns vs Tall Bishops', kind: 'positive', width: 960, height: 540, board: { x: 260, y: 50, w: 440, h: 440, theme: THEMES.green, pieceStyle: 'chunky', orientation: 'w', fenPlacement: MIDDLE_POS, coords: true, uiChrome: true } },
  { name: 'Neo-Classical Slim Pawns (Middlegame)', kind: 'positive', width: 960, height: 540, board: { x: 260, y: 50, w: 440, h: 440, theme: THEMES.blue, pieceStyle: 'neoclassical', orientation: 'w', fenPlacement: MIDDLE_POS, coords: true } },
  { name: 'Pawn-Majority Endgame (12p + 2K)', kind: 'positive', width: 960, height: 540, board: { x: 260, y: 50, w: 440, h: 440, theme: THEMES.green, pieceStyle: 'staunton', orientation: 'w', fenPlacement: PAWN_MAJORITY_POS, coords: true } },
  { name: 'High-Res Android Portrait (1080x2400)', kind: 'positive', width: 1080, height: 2400, board: { x: 36, y: 660, w: 1008, h: 1008, theme: THEMES.green, pieceStyle: 'staunton', orientation: 'w', fenPlacement: MIDDLE_POS, coords: true, borderPx: 8, uiChrome: true } },
  // Negative / False-positive cases
  { name: 'NEG: FLAG_SECURE All-Black Frame', kind: 'negative', width: 540, height: 960, negativeKind: 'flag_secure_black' },
  { name: 'NEG: Blank Dark Screen', kind: 'negative', width: 640, height: 360, negativeKind: 'blank_dark' },
  { name: 'NEG: Smooth Video Gradient', kind: 'negative', width: 640, height: 360, negativeKind: 'gradient_video' },
  { name: 'NEG: Calendar 7x5 Grid', kind: 'negative', width: 640, height: 480, negativeKind: 'calendar_grid' },
  { name: 'NEG: 4x4 Checker Grid', kind: 'negative', width: 640, height: 480, negativeKind: 'grid_4x4' },
  { name: 'NEG: 6x6 Checker Grid', kind: 'negative', width: 640, height: 480, negativeKind: 'grid_6x6' },
  { name: 'NEG: Random 8x8 App-Icon Grid', kind: 'negative', width: 640, height: 480, negativeKind: 'keyboard_like' },
];

const PIECE_TYPES: PieceChar[] = ['p', 'n', 'b', 'r', 'q', 'k'];
const confusion: Record<PieceChar, Record<PieceChar, number>> = {
  p: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  n: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  r: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  q: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  k: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
};

let posFound = 0;
let posTotal = 0;
let iouSum = 0;
let edgeErrSum = 0;
let occOkTotal = 0;
let occAllTotal = 0;
let colOkTotal = 0;
let colAllTotal = 0;
let typeOkTotal = 0;
let typeAllTotal = 0;
let exactBoardFenOk = 0;
let orientOk = 0;
let legalFenOk = 0;
let negRejected = 0;
let negTotal = 0;
const latencies: number[] = [];

console.log('=== NEXORA UNIVERSAL BOARD VISION BENCHMARK ===\n');

for (const tc of CASES) {
  const rgba = renderTestCase(tc);
  const orbOcc = tc.board?.orb?.passOccluder
    ? { left: tc.board.orb.x, top: tc.board.orb.y, width: tc.board.orb.size, height: tc.board.orb.size }
    : null;

  const t0 = performance.now();
  const res = detectBoardFromImageData(rgba, tc.width, tc.height, tc.width, tc.height, {
    hintBounds: tc.board?.hintBounds || null,
    hintOrientation: tc.board?.hintOrientation || null,
    occluderRect: orbOcc,
  });
  const dt = performance.now() - t0;
  latencies.push(dt);

  if (tc.kind === 'positive' && tc.board) {
    posTotal++;
    const gtRect = { left: tc.board.x, top: tc.board.y, width: tc.board.w, height: tc.board.h };
    const iou = res.rect ? calcIoU(res.rect, gtRect) : 0;
    const edgeErr = res.rect
      ? (Math.abs(res.rect.left - gtRect.left) + Math.abs(res.rect.top - gtRect.top) +
          Math.abs((res.rect.left + res.rect.width) - (gtRect.left + gtRect.width)) +
          Math.abs((res.rect.top + res.rect.height) - (gtRect.top + gtRect.height))) / 4
      : 999;

    const localized = res.found && iou >= 0.85;
    if (localized) posFound++;
    iouSum += iou;
    if (res.rect) edgeErrSum += edgeErr;

    const { occOk, occTot, colOk, colTot } = evalOccupancyAndColor(tc.board.fenPlacement, tc.board.orientation, res, orbOcc, tc.board);
    occOkTotal += occOk; occAllTotal += occTot;
    colOkTotal += colOk; colAllTotal += colTot;

    // Score exact piece-type classification & populate confusion matrix
    const logical = parsePlacement(tc.board.fenPlacement);
    const detMap = new Map<string, { color: 'w' | 'b'; type: PieceChar }>();
    for (const p of res.detectedPieces || []) detMap.set(`${p.r},${p.c}`, { color: p.color, type: p.type });
    let caseTypeOk = 0; let caseTypeTot = 0;
    const typeMistakes: string[] = [];
    for (let lr = 0; lr < 8; lr++) for (let lc = 0; lc < 8; lc++) {
      const vr = tc.board.orientation === 'b' ? 7 - lr : lr;
      const vc = tc.board.orientation === 'b' ? 7 - lc : lc;
      const gt = logical[lr][lc]; const dtP = detMap.get(`${vr},${vc}`) || null;
      if (gt && dtP) {
        caseTypeTot++;
        typeAllTotal++;
        confusion[gt.type][dtP.type]++;
        if (gt.type === dtP.type) { caseTypeOk++; typeOkTotal++; }
        else typeMistakes.push(`${gt.type}->${dtP.type}`);
      }
    }

    const orientMatch = res.found && res.orientation === tc.board.orientation;
    if (orientMatch) orientOk++;
    const hasLegalFen = Boolean(res.found && !res.uncertain && res.fen && res.legalMovesCount > 0);
    if (hasLegalFen) legalFenOk++;
    const exactPlacement = Boolean(hasLegalFen && res.fen && res.fen.split(/\s+/)[0] === tc.board.fenPlacement);
    if (exactPlacement) exactBoardFenOk++;

    const status = localized && hasLegalFen && colOk === colTot && caseTypeOk === caseTypeTot ? 'PASS' : localized ? 'WARN' : 'FAIL';
    console.log(
      `[${status}] ${tc.name.padEnd(46)} method=${(res.method || '-').padEnd(15)} IoU=${iou.toFixed(3)} err=${edgeErr.toFixed(1)}px ` +
      `occ=${occOk}/${occTot} col=${colOk}/${colTot} typ=${caseTypeOk}/${caseTypeTot} ori=${res.orientation}/${tc.board.orientation} conf=${res.confidence}% ${dt.toFixed(0)}ms` +
      (res.reason ? ` | ${res.reason}` : '')
    );
    if (colOk < colTot || occOk < occTot || typeMistakes.length > 0) {
      const bad: string[] = [];
      for (let lr = 0; lr < 8; lr++) for (let lc = 0; lc < 8; lc++) {
        const vr = tc.board.orientation === 'b' ? 7 - lr : lr;
        const vc = tc.board.orientation === 'b' ? 7 - lc : lc;
        const gt = logical[lr][lc]; const dtP = detMap.get(`${vr},${vc}`) || null;
        if (gt && dtP && gt.color !== dtP.color) bad.push(`COL(${vr},${vc}:${gt.type} ${gt.color}->${dtP.color})`);
        if (!gt && dtP) bad.push(`FP(${vr},${vc}:${dtP.color}${dtP.type})`);
        if (gt && !dtP) bad.push(`FN(${vr},${vc}:${gt.color}${gt.type})`);
      }
      if (typeMistakes.length) bad.push(`TYPES[${typeMistakes.slice(0, 6).join(',')}${typeMistakes.length > 6 ? ` +${typeMistakes.length - 6}` : ''}]`);
      if (bad.length) console.log(`       details: ${bad.slice(0, 8).join(', ')}${bad.length > 8 ? ` (+${bad.length - 8})` : ''}`);
    }
  } else {
    negTotal++;
    const rejected = !res.found || res.uncertain || !res.fen;
    if (rejected) negRejected++;
    console.log(
      `[${rejected ? 'PASS' : 'FAIL'}] ${tc.name.padEnd(46)} found=${res.found} conf=${res.confidence}% ${dt.toFixed(0)}ms` +
      (res.reason ? ` | ${res.reason}` : '')
    );
  }
}

const avgIoU = iouSum / Math.max(1, posTotal);
const avgErr = edgeErrSum / Math.max(1, posFound || 1);
const occPct = (occOkTotal / Math.max(1, occAllTotal)) * 100;
const colPct = (colOkTotal / Math.max(1, colAllTotal)) * 100;
const typPct = (typeOkTotal / Math.max(1, typeAllTotal)) * 100;
const avgMs = latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length);

console.log('\n=== SUMMARY ===');
console.log(`Board localization (IoU >= 0.85):  ${posFound}/${posTotal} (${((posFound / posTotal) * 100).toFixed(1)}%)`);
console.log(`Mean IoU / edge error:             ${avgIoU.toFixed(3)} / ${avgErr.toFixed(2)} px`);
console.log(`Square occupancy accuracy:         ${occOkTotal}/${occAllTotal} (${occPct.toFixed(1)}%)`);
console.log(`Side-color accuracy:               ${colOkTotal}/${colAllTotal} (${colPct.toFixed(1)}%)`);
console.log(`Exact piece-type accuracy:         ${typeOkTotal}/${typeAllTotal} (${typPct.toFixed(1)}%)`);
console.log(`Orientation accuracy:              ${orientOk}/${posTotal} (${((orientOk / posTotal) * 100).toFixed(1)}%)`);
console.log(`Valid legal FEN produced:          ${legalFenOk}/${posTotal} (${((legalFenOk / posTotal) * 100).toFixed(1)}%)`);
console.log(`Exact full-position FEN match:     ${exactBoardFenOk}/${posTotal} (${((exactBoardFenOk / posTotal) * 100).toFixed(1)}%)`);
console.log(`Negative false-positive rejection: ${negRejected}/${negTotal} (${((negRejected / negTotal) * 100).toFixed(1)}%)`);
console.log(`Mean detection latency (Node CPU): ${avgMs.toFixed(1)} ms`);

console.log('\n=== PIECE CONFUSION MATRIX (row=GT, col=PRED) ===');
console.log('    ' + PIECE_TYPES.map((t) => t.padStart(5)).join(''));
for (const gt of PIECE_TYPES) {
  console.log('  ' + gt + ' ' + PIECE_TYPES.map((pr) => String(confusion[gt][pr]).padStart(5)).join(''));
}
console.log(`Key confusions: PAWN->BISHOP=${confusion.p.b}, BISHOP->PAWN=${confusion.b.p}, KNIGHT->BISHOP=${confusion.n.b}, ROOK->QUEEN=${confusion.r.q}, QUEEN->KING=${confusion.q.k}`);

if (posFound < posTotal || negRejected < negTotal) {
  process.exitCode = 1;
}
