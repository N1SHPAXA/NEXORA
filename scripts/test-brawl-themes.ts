/**
 * Theme-Split Multi-Theme Chessboard & Piece Recognition Evaluation Suite.
 *
 * Splits evaluation strictly by visual theme:
 *  - Group A (Reference Designs A-D): faithful synthetic reconstructions of the four
 *    described Android screenshots (NOTE: original image attachments were NOT provided
 *    in the workspace/payload; this script tests parameterized reconstructions and is
 *    clearly distinguished from raw user screenshots).
 *  - Group B (Unseen Holdout Themes): 6 completely distinct themes & piece styles
 *    never referenced when calibrating archetype parameters, plus Empty Board &
 *    FLAG_SECURE rejection.
 *
 * Run with: npx tsx scripts/test-brawl-themes.ts
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { detectBoardFromImageData, type ScreenVisionResult } from '../src/engine/universalBoardVision';

type PieceChar = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
type StyleKind = 'staunton' | 'cartoon' | 'fantasy' | 'mono_shaded' | 'outlined' | 'shaded3d' | 'flat' | 'neoclassical';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface ThemeCase {
  id: string;
  group: 'reference' | 'unseen' | 'stageA' | 'negative';
  name: string;
  width: number;
  height: number;
  board?: {
    x: number;
    y: number;
    w: number;
    h: number;
    light: Rgb;
    dark: Rgb;
    whiteFill: Rgb;
    blackFill: Rgb;
    whiteStroke: Rgb;
    blackStroke: Rgb;
    style: StyleKind;
    grain?: number;
    checkerTex?: number;
    border?: Rgb;
    borderPx?: number;
    coords?: boolean;
    orientation: 'w' | 'b';
    fenPlacement: string;
  };
  negativeKind?: 'flag_secure_black';
}

const START_POS = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const MIDDLE_POS = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R';
const TACTIC_POS = 'r2q1rk1/ppp2ppp/2npbn2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1';
const EMPTY_POS = '8/8/8/8/8/8/8/8';

function hash2d(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >> 13)) >>> 0;
  return (Math.imul(n, 1274126177) >>> 0) / 4294967295;
}

function parsePlacement(placement: string): Array<Array<{ color: 'w' | 'b'; type: PieceChar } | null>> {
  const grid: Array<Array<{ color: 'w' | 'b'; type: PieceChar } | null>> = Array.from({ length: 8 }, () => Array(8).fill(null));
  const ranks = placement.split('/');
  for (let r = 0; r < 8; r++) {
    let c = 0;
    for (const ch of ranks[r] || '') {
      if (ch >= '1' && ch <= '8') c += Number(ch);
      else {
        grid[r][c] = { color: ch === ch.toUpperCase() ? 'w' : 'b', type: ch.toLowerCase() as PieceChar };
        c++;
      }
    }
  }
  return grid;
}

function maskAt(type: PieceChar, style: StyleKind, nx: number, ny: number): boolean {
  const dx = Math.abs(nx - 0.5);
  const wScale = style === 'cartoon' ? 1.07 : style === 'flat' ? 0.94 : 1.0;
  const sx = dx / wScale;

  if (style === 'fantasy') {
    // Decorative fantasy pieces with flared collars, ornate crowns, and varied proportions
    if (type === 'p') {
      if (ny < 0.27 || ny > 0.90) return false;
      if (ny < 0.48) return Math.hypot(sx, ny - 0.37) < 0.125;
      if (ny < 0.58) return sx < 0.105;
      if (ny < 0.77) return sx < 0.105 + (ny - 0.58) * 0.80;
      return sx < 0.28;
    }
    if (type === 'r') {
      if (ny < 0.16 || ny > 0.91) return false;
      if (ny < 0.29) {
        const gap = (nx > 0.33 && nx < 0.41) || (nx > 0.59 && nx < 0.67);
        return sx < 0.30 && !(ny < 0.23 && gap);
      }
      if (ny < 0.42) return sx < 0.28 - (ny - 0.29) * 0.52;
      if (ny < 0.75) return sx < 0.21 + (ny - 0.42) * 0.16;
      return sx < 0.33;
    }
    if (type === 'n') {
      // Fantasy dragon/unicorn knight facing right (tests mirror invariance too!)
      const fx = 1 - nx;
      if (ny < 0.13 || ny > 0.91) return false;
      if (ny >= 0.76) return Math.abs(fx - 0.5) < 0.32;
      if (ny >= 0.55) return fx > 0.32 && fx < 0.75;
      if (ny >= 0.32) return fx > 0.19 && fx < 0.75 - (0.55 - ny) * 0.22;
      if (ny >= 0.20) return fx > 0.26 && fx < 0.65;
      return fx > 0.42 && fx < 0.56;
    }
    if (type === 'b') {
      if (ny < 0.12 || ny > 0.91) return false;
      if (ny < 0.20) return sx < 0.065;
      if (ny < 0.46) return sx < 0.075 + Math.sin(((ny - 0.20) / 0.26) * Math.PI) * 0.15;
      if (ny < 0.57) return sx < 0.145;
      if (ny < 0.78) return sx < 0.145 + (ny - 0.57) * 0.58;
      return sx < 0.31;
    }
    if (type === 'q') {
      if (ny < 0.09 || ny > 0.91) return false;
      if (ny < 0.26) {
        return Math.hypot(nx - 0.22, ny - 0.18) < 0.065 ||
          Math.hypot(nx - 0.50, ny - 0.13) < 0.065 ||
          Math.hypot(nx - 0.78, ny - 0.18) < 0.065 ||
          (ny > 0.20 && sx < 0.29);
      }
      if (ny < 0.43) return sx < 0.29 - (ny - 0.26) * 0.54;
      if (ny < 0.76) return sx < 0.20 + (ny - 0.43) * 0.34;
      return sx < 0.35;
    }
    if (ny < 0.07 || ny > 0.92) return false;
    if (ny < 0.21) return sx < 0.055 || (ny > 0.12 && ny < 0.16 && sx < 0.13);
    if (ny < 0.41) return sx < 0.18 + Math.sin(((ny - 0.21) / 0.20) * Math.PI) * 0.13;
    if (ny < 0.53) return sx < 0.18;
    if (ny < 0.78) return sx < 0.18 + (ny - 0.53) * 0.52;
    return sx < 0.36;
  }

  if (type === 'p') {
    if (style === 'cartoon') {
      if (ny < 0.24 || ny > 0.90) return false;
      if (ny < 0.48) return Math.hypot(sx, ny - 0.37) < 0.14;
      if (ny < 0.57) return sx < 0.125;
      if (ny < 0.78) return sx < 0.125 + (ny - 0.57) * 0.76;
      return sx < 0.29;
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
      const inGap = (nx > 0.34 && nx < 0.42) || (nx > 0.58 && nx < 0.66);
      return sx < 0.28 && !(ny < 0.23 && inGap);
    }
    if (ny < 0.40) return sx < 0.26 - (ny - 0.28) * 0.5;
    if (ny < 0.74) return sx < 0.20 + (ny - 0.40) * 0.14;
    return sx < 0.32;
  }
  if (type === 'n') {
    if (ny < 0.14 || ny > 0.91) return false;
    if (ny >= 0.76) return Math.abs(nx - 0.5) < 0.31;
    if (ny >= 0.56) return nx > 0.33 && nx < 0.74;
    if (ny >= 0.34) return nx > 0.20 && nx < 0.74 - (0.56 - ny) * 0.2;
    if (ny >= 0.22) return nx > 0.27 && nx < 0.64;
    return nx > 0.42 && nx < 0.56;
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
      return Math.hypot(nx - 0.24, ny - 0.18) < 0.065 ||
        Math.hypot(nx - 0.50, ny - 0.14) < 0.065 ||
        Math.hypot(nx - 0.76, ny - 0.18) < 0.065 ||
        (ny > 0.20 && sx < 0.28);
    }
    if (ny < 0.42) return sx < 0.28 - (ny - 0.26) * 0.55;
    if (ny < 0.76) return sx < 0.19 + (ny - 0.42) * 0.32;
    return sx < 0.34;
  }
  if (ny < 0.08 || ny > 0.92) return false;
  if (ny < 0.21) return sx < 0.055 || (ny > 0.12 && ny < 0.16 && sx < 0.12);
  if (ny < 0.40) return sx < 0.18 + Math.sin(((ny - 0.21) / 0.19) * Math.PI) * 0.12;
  if (ny < 0.52) return sx < 0.18;
  if (ny < 0.78) return sx < 0.18 + (ny - 0.52) * 0.50;
  return sx < 0.35;
}

function renderCase(tc: ThemeCase): Uint8ClampedArray {
  const { width: w, height: h } = tc;
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    if (tc.negativeKind === 'flag_secure_black') {
      buf[p] = 0; buf[p + 1] = 0; buf[p + 2] = 0; buf[p + 3] = 255;
    } else {
      buf[p] = 18; buf[p + 1] = 20; buf[p + 2] = 28; buf[p + 3] = 255;
    }
  }
  if (!tc.board) return buf;
  const b = tc.board;
  const sqW = b.w / 8;
  const sqH = b.h / 8;

  if (b.border && (b.borderPx || 0) > 0) {
    const bp = b.borderPx!;
    for (let y = Math.max(0, b.y - bp); y < Math.min(h, b.y + b.h + bp); y++) {
      for (let x = Math.max(0, b.x - bp); x < Math.min(w, b.x + b.w + bp); x++) {
        const p = (y * w + x) * 4;
        buf[p] = b.border.r; buf[p + 1] = b.border.g; buf[p + 2] = b.border.b; buf[p + 3] = 255;
      }
    }
  }

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const base = (r + c) % 2 === 0 ? b.light : b.dark;
      const x0 = Math.floor(b.x + c * sqW);
      const x1 = Math.floor(b.x + (c + 1) * sqW);
      const y0 = Math.floor(b.y + r * sqH);
      const y1 = Math.floor(b.y + (r + 1) * sqH);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const g = b.grain ? Math.round(Math.sin(y * 0.42 + hash2d(x >> 2, y) * 1.6) * b.grain) : 0;
          const t = b.checkerTex ? Math.round((hash2d(x >> 1, y >> 1) - 0.5) * b.checkerTex * 2) : 0;
          const d = g + t;
          const p = (y * w + x) * 4;
          buf[p] = Math.max(0, Math.min(255, base.r + d));
          buf[p + 1] = Math.max(0, Math.min(255, base.g + d));
          buf[p + 2] = Math.max(0, Math.min(255, base.b + d));
          buf[p + 3] = 255;
        }
      }
      if (b.coords && (c === 0 || r === 7)) {
        const fg = (r + c) % 2 === 0 ? b.dark : b.light;
        if (c === 0) {
          for (let y = y0 + 2; y < Math.min(y1, y0 + 8); y++) {
            for (let x = x0 + 2; x < Math.min(x1, x0 + 6); x++) {
              const p = (y * w + x) * 4; buf[p] = fg.r; buf[p + 1] = fg.g; buf[p + 2] = fg.b;
            }
          }
        }
        if (r === 7) {
          for (let y = Math.max(y0, y1 - 8); y < y1 - 2; y++) {
            for (let x = Math.max(x0, x1 - 7); x < x1 - 2; x++) {
              const p = (y * w + x) * 4; buf[p] = fg.r; buf[p + 1] = fg.g; buf[p + 2] = fg.b;
            }
          }
        }
      }
    }
  }

  const grid = parsePlacement(b.fenPlacement);
  for (let lr = 0; lr < 8; lr++) {
    for (let lc = 0; lc < 8; lc++) {
      const piece = grid[lr][lc];
      if (!piece) continue;
      const vr = b.orientation === 'b' ? 7 - lr : lr;
      const vc = b.orientation === 'b' ? 7 - lc : lc;
      const sqX = b.x + vc * sqW;
      const sqY = b.y + vr * sqH;
      const fill = piece.color === 'w' ? b.whiteFill : b.blackFill;
      const stroke = piece.color === 'w' ? b.whiteStroke : b.blackStroke;
      const thick = b.style === 'cartoon' || b.style === 'outlined' || b.style === 'mono_shaded';

      for (let y = Math.floor(sqY); y < Math.ceil(sqY + sqH); y++) {
        const ny = (y - sqY) / sqH;
        for (let x = Math.floor(sqX); x < Math.ceil(sqX + sqW); x++) {
          const nx = (x - sqX) / sqW;
          if (!maskAt(piece.type, b.style, nx, ny)) continue;
          const step = 1.6 / Math.min(sqW, sqH);
          const isEdge =
            !maskAt(piece.type, b.style, nx - step, ny) ||
            !maskAt(piece.type, b.style, nx + step, ny) ||
            !maskAt(piece.type, b.style, nx, ny - step) ||
            !maskAt(piece.type, b.style, nx, ny + step);
          const thickEdge =
            thick &&
            (!maskAt(piece.type, b.style, nx - step * 2.0, ny) ||
              !maskAt(piece.type, b.style, nx + step * 2.0, ny) ||
              !maskAt(piece.type, b.style, nx, ny - step * 2.0) ||
              !maskAt(piece.type, b.style, nx, ny + step * 2.0));
          let rv = fill.r; let gv = fill.g; let bv = fill.b;
          if ((isEdge || thickEdge) && b.style !== 'flat') {
            rv = stroke.r; gv = stroke.g; bv = stroke.b;
          } else if (b.style === 'cartoon' || b.style === 'shaded3d' || b.style === 'mono_shaded' || b.style === 'fantasy') {
            // Directional shading + glossy highlight for cartoon/fantasy/monochrome themes
            const shade = 0.86 + 0.24 * (1 - nx) - 0.12 * ny;
            rv = Math.max(0, Math.min(255, Math.round(rv * shade)));
            gv = Math.max(0, Math.min(255, Math.round(gv * shade)));
            bv = Math.max(0, Math.min(255, Math.round(bv * shade)));
          }
          const p = (y * w + x) * 4;
          buf[p] = rv; buf[p + 1] = gv; buf[p + 2] = bv; buf[p + 3] = 255;
        }
      }
    }
  }
  return buf;
}

const CASES: ThemeCase[] = [
  // Group A — Reference Designs A-D (reconstructed from prompt descriptions)
  {
    id: 'DESIGN-A', group: 'reference', name: 'DESIGN A — NEXORA Purple', width: 960, height: 540,
    board: {
      x: 260, y: 50, w: 440, h: 440,
      light: { r: 176, g: 152, b: 220 }, dark: { r: 92, g: 64, b: 148 },
      whiteFill: { r: 244, g: 240, b: 236 }, blackFill: { r: 26, g: 26, b: 34 },
      whiteStroke: { r: 28, g: 24, b: 36 }, blackStroke: { r: 214, g: 210, b: 224 },
      style: 'staunton', border: { r: 124, g: 58, b: 237 }, borderPx: 4, coords: true,
      orientation: 'w', fenPlacement: START_POS,
    },
  },
  {
    id: 'DESIGN-B', group: 'reference', name: 'DESIGN B — Chess.com Blue Cartoon', width: 540, height: 960,
    board: {
      x: 22, y: 212, w: 496, h: 496,
      light: { r: 112, g: 214, b: 238 }, dark: { r: 42, g: 118, b: 176 },
      whiteFill: { r: 246, g: 162, b: 64 }, blackFill: { r: 92, g: 48, b: 24 },
      whiteStroke: { r: 42, g: 24, b: 12 }, blackStroke: { r: 224, g: 188, b: 148 },
      style: 'cartoon', grain: 7, coords: true,
      orientation: 'w', fenPlacement: MIDDLE_POS,
    },
  },
  {
    id: 'DESIGN-C', group: 'reference', name: 'DESIGN C — Chess.com Green Fantasy', width: 540, height: 960,
    board: {
      x: 22, y: 212, w: 496, h: 496,
      light: { r: 188, g: 224, b: 158 }, dark: { r: 112, g: 122, b: 116 },
      whiteFill: { r: 218, g: 236, b: 196 }, blackFill: { r: 28, g: 68, b: 42 },
      whiteStroke: { r: 24, g: 44, b: 26 }, blackStroke: { r: 194, g: 224, b: 188 },
      style: 'fantasy', checkerTex: 4, coords: true,
      orientation: 'w', fenPlacement: TACTIC_POS,
    },
  },
  {
    id: 'DESIGN-D', group: 'reference', name: 'DESIGN D — Chess.com Monochrome Textured', width: 540, height: 960,
    board: {
      x: 22, y: 212, w: 496, h: 496,
      light: { r: 218, g: 218, b: 218 }, dark: { r: 78, g: 78, b: 82 },
      whiteFill: { r: 246, g: 246, b: 246 }, blackFill: { r: 24, g: 24, b: 26 },
      whiteStroke: { r: 16, g: 16, b: 18 }, blackStroke: { r: 220, g: 220, b: 224 },
      style: 'mono_shaded', grain: 8, coords: true,
      orientation: 'w', fenPlacement: MIDDLE_POS,
    },
  },

  // Group B — Unseen Holdout Themes (generalization check)
  {
    id: 'UNSEEN-1', group: 'unseen', name: 'Coral / Sand Outlined', width: 960, height: 540,
    board: {
      x: 260, y: 50, w: 440, h: 440,
      light: { r: 242, g: 224, b: 194 }, dark: { r: 198, g: 108, b: 88 },
      whiteFill: { r: 250, g: 246, b: 236 }, blackFill: { r: 44, g: 30, b: 28 },
      whiteStroke: { r: 36, g: 24, b: 20 }, blackStroke: { r: 232, g: 222, b: 214 },
      style: 'outlined', coords: true, orientation: 'b', fenPlacement: MIDDLE_POS,
    },
  },
  {
    id: 'UNSEEN-2', group: 'unseen', name: 'Amber / Walnut Shaded3D (Textured)', width: 960, height: 540,
    board: {
      x: 42, y: 50, w: 440, h: 440,
      light: { r: 224, g: 190, b: 132 }, dark: { r: 124, g: 76, b: 38 },
      whiteFill: { r: 246, g: 238, b: 218 }, blackFill: { r: 42, g: 26, b: 18 },
      whiteStroke: { r: 32, g: 20, b: 12 }, blackStroke: { r: 222, g: 206, b: 178 },
      style: 'shaded3d', grain: 7, coords: true, orientation: 'w', fenPlacement: START_POS,
    },
  },
  {
    id: 'UNSEEN-3', group: 'unseen', name: 'Slate / Ice Flat Minimalist', width: 540, height: 960,
    board: {
      x: 24, y: 220, w: 492, h: 492,
      light: { r: 220, g: 232, b: 242 }, dark: { r: 82, g: 112, b: 136 },
      whiteFill: { r: 248, g: 246, b: 240 }, blackFill: { r: 22, g: 28, b: 36 },
      whiteStroke: { r: 22, g: 28, b: 36 }, blackStroke: { r: 232, g: 238, b: 244 },
      style: 'flat', orientation: 'w', fenPlacement: TACTIC_POS,
    },
  },
  {
    id: 'UNSEEN-4', group: 'unseen', name: 'Crimson / Cream Cartoon', width: 960, height: 540,
    board: {
      x: 478, y: 50, w: 440, h: 440,
      light: { r: 242, g: 234, b: 218 }, dark: { r: 158, g: 52, b: 64 },
      whiteFill: { r: 248, g: 216, b: 132 }, blackFill: { r: 58, g: 22, b: 34 },
      whiteStroke: { r: 38, g: 18, b: 12 }, blackStroke: { r: 236, g: 204, b: 186 },
      style: 'cartoon', checkerTex: 4, coords: true, orientation: 'w', fenPlacement: START_POS,
    },
  },
  {
    id: 'UNSEEN-5', group: 'unseen', name: 'Indigo / Mist Neo-Classical', width: 960, height: 540,
    board: {
      x: 260, y: 50, w: 440, h: 440,
      light: { r: 214, g: 220, b: 238 }, dark: { r: 68, g: 82, b: 138 },
      whiteFill: { r: 246, g: 244, b: 238 }, blackFill: { r: 24, g: 28, b: 48 },
      whiteStroke: { r: 24, g: 26, b: 40 }, blackStroke: { r: 216, g: 220, b: 236 },
      style: 'neoclassical', coords: true, orientation: 'w', fenPlacement: MIDDLE_POS,
    },
  },
  {
    id: 'UNSEEN-6', group: 'unseen', name: 'Olive / Stone Textured Fantasy', width: 540, height: 960,
    board: {
      x: 22, y: 212, w: 496, h: 496,
      light: { r: 206, g: 208, b: 178 }, dark: { r: 96, g: 108, b: 78 },
      whiteFill: { r: 242, g: 240, b: 222 }, blackFill: { r: 34, g: 42, b: 28 },
      whiteStroke: { r: 28, g: 32, b: 22 }, blackStroke: { r: 218, g: 220, b: 202 },
      style: 'fantasy', grain: 6, coords: true, orientation: 'b', fenPlacement: START_POS,
    },
  },
  {
    id: 'UNSEEN-7', group: 'unseen', name: 'Rose / Espresso Shaded3D (Marbled)', width: 720, height: 1280,
    board: {
      x: 24, y: 310, w: 672, h: 672,
      light: { r: 232, g: 208, b: 200 }, dark: { r: 108, g: 64, b: 62 },
      whiteFill: { r: 248, g: 240, b: 230 }, blackFill: { r: 38, g: 22, b: 24 },
      whiteStroke: { r: 30, g: 18, b: 18 }, blackStroke: { r: 224, g: 202, b: 196 },
      style: 'shaded3d', checkerTex: 8, coords: true, orientation: 'w', fenPlacement: TACTIC_POS,
    },
  },
  {
    id: 'UNSEEN-8', group: 'unseen', name: 'Emerald / Gold Textured Fantasy', width: 960, height: 540,
    board: {
      x: 260, y: 50, w: 440, h: 440,
      light: { r: 208, g: 226, b: 198 }, dark: { r: 58, g: 112, b: 84 },
      whiteFill: { r: 246, g: 230, b: 164 }, blackFill: { r: 24, g: 48, b: 36 },
      whiteStroke: { r: 24, g: 38, b: 28 }, blackStroke: { r: 208, g: 218, b: 184 },
      style: 'fantasy', grain: 7, border: { r: 224, g: 232, b: 220 }, borderPx: 3, coords: true, orientation: 'w', fenPlacement: MIDDLE_POS,
    },
  },
  {
    id: 'UNSEEN-9', group: 'unseen', name: 'Ocean / Coral Cartoon (Noisy)', width: 540, height: 960,
    board: {
      x: 22, y: 212, w: 496, h: 496,
      light: { r: 174, g: 218, b: 232 }, dark: { r: 44, g: 108, b: 148 },
      whiteFill: { r: 240, g: 250, b: 244 }, blackFill: { r: 206, g: 98, b: 64 },
      whiteStroke: { r: 22, g: 42, b: 54 }, blackStroke: { r: 52, g: 20, b: 14 },
      style: 'cartoon', checkerTex: 9, coords: true, orientation: 'b', fenPlacement: START_POS,
    },
  },
  {
    id: 'UNSEEN-10', group: 'unseen', name: 'Obsidian / Silver Outlined', width: 960, height: 540,
    board: {
      x: 260, y: 50, w: 440, h: 440,
      light: { r: 204, g: 208, b: 216 }, dark: { r: 66, g: 72, b: 86 },
      whiteFill: { r: 246, g: 248, b: 252 }, blackFill: { r: 22, g: 24, b: 30 },
      whiteStroke: { r: 24, g: 26, b: 32 }, blackStroke: { r: 222, g: 226, b: 234 },
      style: 'outlined', coords: true, orientation: 'w', fenPlacement: TACTIC_POS,
    },
  },

  // Stage A — Piece-independent empty board test
  {
    id: 'EMPTY-STAGE-A', group: 'stageA', name: 'Empty Board (Textured Blue/Cyan)', width: 540, height: 960,
    board: {
      x: 22, y: 212, w: 496, h: 496,
      light: { r: 112, g: 214, b: 238 }, dark: { r: 42, g: 118, b: 176 },
      whiteFill: { r: 244, g: 244, b: 244 }, blackFill: { r: 24, g: 24, b: 24 },
      whiteStroke: { r: 0, g: 0, b: 0 }, blackStroke: { r: 255, g: 255, b: 255 },
      style: 'staunton', grain: 6, orientation: 'w', fenPlacement: EMPTY_POS,
    },
  },

  // Negative — FLAG_SECURE black screen
  {
    id: 'NEG-FLAG-SECURE', group: 'negative', name: 'NEG: FLAG_SECURE All-Black Android Frame',
    width: 540, height: 960, negativeKind: 'flag_secure_black',
  },
];

const PIECE_TYPES: PieceChar[] = ['p', 'n', 'b', 'r', 'q', 'k'];

function makeCM(): Record<PieceChar, Record<PieceChar, number>> {
  return {
    p: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    n: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    r: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    q: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    k: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  };
}

function evalCase(tc: ThemeCase, res: ScreenVisionResult, cm: Record<PieceChar, Record<PieceChar, number>>) {
  const b = tc.board!;
  const logical = parsePlacement(b.fenPlacement);
  const detMap = new Map<string, { color: 'w' | 'b'; type: PieceChar }>();
  for (const p of res.detectedPieces || []) detMap.set(`${p.r},${p.c}`, { color: p.color, type: p.type });
  let occOk = 0; let colOk = 0; let colTot = 0; let typOk = 0; let typTot = 0;
  for (let lr = 0; lr < 8; lr++) {
    for (let lc = 0; lc < 8; lc++) {
      const vr = b.orientation === 'b' ? 7 - lr : lr;
      const vc = b.orientation === 'b' ? 7 - lc : lc;
      const gt = logical[lr][lc];
      const dt = detMap.get(`${vr},${vc}`) || null;
      if ((gt !== null) === (dt !== null)) occOk++;
      if (gt && dt) {
        colTot++;
        if (gt.color === dt.color) colOk++;
        typTot++;
        cm[gt.type][dt.type]++;
        if (gt.type === dt.type) typOk++;
      }
    }
  }
  const exactFen = Boolean(res.fen && res.fen.split(' ')[0] === b.fenPlacement);
  return { occOk, colOk, colTot, typOk, typTot, exactFen };
}

function printCM(label: string, cm: Record<PieceChar, Record<PieceChar, number>>) {
  console.log(`\n${label}`);
  console.log('      ' + PIECE_TYPES.map((t) => t.padStart(4)).join(''));
  for (const r of PIECE_TYPES) {
    console.log('  ' + r + '  ' + PIECE_TYPES.map((c) => String(cm[r][c]).padStart(4)).join(''));
  }
  console.log(
    `  Checks: p->b=${cm.p.b}, b->p=${cm.b.p}, b->n=${cm.b.n}, n->b=${cm.n.b}, q->k=${cm.q.k}, k->q=${cm.k.q}, r->other=${cm.r.p + cm.r.n + cm.r.b + cm.r.q + cm.r.k}`
  );
}

const refCM = makeCM();
const unseenCM = makeCM();
let refExact = 0; let refTot = 0; let refTypOk = 0; let refTypAll = 0;
let unExact = 0; let unTot = 0; let unTypOk = 0; let unTypAll = 0;
let refPassed = 0; let unseenPassed = 0;

console.log('=== NEXORA BRAWL MULTI-THEME EVALUATION (THEME-SPLIT) ===');
console.log('NOTE: Designs A-D are synthetic reconstructions of the described Android screenshots (no image files were attached).\n');

for (const tc of CASES) {
  const buf = renderCase(tc);
  const t0 = performance.now();
  const res = detectBoardFromImageData(buf, tc.width, tc.height, tc.width, tc.height);
  const ms = Math.round(performance.now() - t0);

  if (tc.group === 'negative') {
    const ok = !res.found;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${tc.name} found=${res.found} ${ms}ms | ${res.reason}`);
    continue;
  }

  if (tc.group === 'stageA') {
    const sqCount = res.squareCoords?.length || 0;
    const ok = res.found && sqCount === 64 && (res.occupiedCount || 0) === 0;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${tc.name} found=${res.found} rect=${JSON.stringify(res.rect)} squares=${sqCount} occ=${res.occupiedCount || 0} ${ms}ms`);
    continue;
  }

  const cm = tc.group === 'reference' ? refCM : unseenCM;
  const ev = evalCase(tc, res, cm);
  const sqCount = res.squareCoords?.length || 0;
  const uncCount = res.uncertainSquares?.length || 0;
  const pass = res.found && sqCount === 64 && ev.occOk === 64 && ev.colOk === ev.colTot && ev.typOk === ev.typTot && ev.exactFen;

  if (tc.group === 'reference') {
    refTot++;
    refTypOk += ev.typOk;
    refTypAll += ev.typTot;
    if (ev.exactFen) refExact++;
    if (pass) refPassed++;
  } else {
    unTot++;
    unTypOk += ev.typOk;
    unTypAll += ev.typTot;
    if (ev.exactFen) unExact++;
    if (pass) unseenPassed++;
  }

  console.log(
    `[${pass ? 'PASS' : 'WARN'}] ${tc.name.padEnd(44)} found=${res.found} sq=${sqCount} occ=${ev.occOk}/64 col=${ev.colOk}/${ev.colTot} typ=${ev.typOk}/${ev.typTot} ori=${res.orientation}/${tc.board!.orientation} conf=${res.confidence}% unc=${uncCount} exactFEN=${ev.exactFen} ${ms}ms`
  );
  console.log(`       rect=${JSON.stringify(res.rect)} FEN=${res.fen}`);
}

console.log('\n=== THEME-SPLIT SUMMARY ===');
console.log(`Synthetic Ref (A-D):        ${refPassed}/${refTot} PASS | Exact FEN: ${refExact}/${refTot} | Piece-type: ${refTypOk}/${refTypAll} (${((refTypOk / Math.max(1, refTypAll)) * 100).toFixed(1)}%)`);
console.log(`Unseen Holdout Themes (${unTot}): ${unseenPassed}/${unTot} PASS | Exact FEN: ${unExact}/${unTot} | Piece-type: ${unTypOk}/${unTypAll} (${((unTypOk / Math.max(1, unTypAll)) * 100).toFixed(1)}%)`);
printCM('CONFUSION MATRIX — SYNTHETIC REFERENCE (A-D):', refCM);
printCM(`CONFUSION MATRIX — UNSEEN HOLDOUT THEMES (${unTot}):`, unseenCM);

// ---------------------------------------------------------------------------
// REAL SUPPLIED ANDROID SCREENSHOTS (strict pixel-level regression verification)
// ---------------------------------------------------------------------------
interface RealCase {
  id: string;
  name: string;
  path: string;
  width: number;
  height: number;
  expectedRect: { left: number; top: number; width: number; height: number };
  orientation: 'w' | 'b';
  fenPlacement: string;
}

const REAL_CASES: RealCase[] = [
  {
    id: 'REAL-PURPLE',
    name: 'REAL: NEXORA Purple',
    path: 'public/assets/aistudio/purple_af7e0e96.jpeg',
    width: 738,
    height: 1599,
    expectedRect: { left: 80, top: 788, width: 577, height: 576 },
    orientation: 'w',
    fenPlacement: START_POS,
  },
  {
    id: 'REAL-MONO',
    name: 'REAL: Chess.com Monochrome Textured',
    path: 'public/assets/aistudio/WhatsApp_Image_2026-12-27_at_10.05.39_51107b16.jpeg',
    width: 738,
    height: 1599,
    expectedRect: { left: 0, top: 504, width: 738, height: 735 },
    orientation: 'w',
    fenPlacement: START_POS,
  },
  {
    id: 'REAL-GREEN',
    name: 'REAL: Chess.com Green Fantasy',
    path: 'public/assets/aistudio/WhatsApp_Image_2026-12-27_at_10.05.39__1__3ec0c927.jpeg',
    width: 738,
    height: 1599,
    expectedRect: { left: 0, top: 503, width: 737, height: 737 },
    orientation: 'w',
    fenPlacement: START_POS,
  },
  {
    id: 'REAL-BLUE',
    name: 'REAL: Chess.com Blue Cartoon (Ice)',
    path: 'public/assets/aistudio/WhatsApp_Image_2026-12-27_at_10.05.39__2__39e833df.jpeg',
    width: 738,
    height: 1599,
    expectedRect: { left: 0, top: 503, width: 737, height: 737 },
    orientation: 'w',
    fenPlacement: START_POS,
  },
];

function iouRect(
  a: { left: number; top: number; width: number; height: number },
  b: { left: number; top: number; width: number; height: number }
): number {
  const ix0 = Math.max(a.left, b.left);
  const iy0 = Math.max(a.top, b.top);
  const ix1 = Math.min(a.left + a.width, b.left + b.width);
  const iy1 = Math.min(a.top + a.height, b.top + b.height);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  return inter / (a.width * a.height + b.width * b.height - inter);
}

console.log('\n=== REAL SUPPLIED ANDROID SCREENSHOTS (STRICT CHECK) ===');
const realCM = makeCM();
let realPassed = 0; let realTot = 0;
let realLocOk = 0; let realOccOk = 0; let realOccAll = 0;
let realColOk = 0; let realColAll = 0; let realTypOk = 0; let realTypAll = 0;
let realExact = 0; let realFP = 0; let realFN = 0;

for (const rc of REAL_CASES) {
  if (!fs.existsSync(rc.path)) {
    console.log(`[SKIP] ${rc.name} — file missing: ${rc.path}`);
    continue;
  }
  const raw = execFileSync('convert', [rc.path, '-alpha', 'on', '-depth', '8', 'rgba:-'], {
    maxBuffer: 24 * 1024 * 1024,
  });
  const rgba = new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength);
  const t0 = performance.now();
  const res = detectBoardFromImageData(rgba, rc.width, rc.height, rc.width, rc.height);
  const ms = Math.round(performance.now() - t0);

  realTot++;
  const iou = res.rect ? iouRect(res.rect, rc.expectedRect) : 0;
  const locOk = res.found && iou >= 0.92;
  if (locOk) realLocOk++;

  const logical = parsePlacement(rc.fenPlacement);
  const detMap = new Map<string, { color: 'w' | 'b'; type: PieceChar }>();
  for (const p of res.detectedPieces || []) detMap.set(`${p.r},${p.c}`, { color: p.color, type: p.type });

  let occOk = 0; let colOk = 0; let colTot = 0; let typOk = 0; let typTot = 0;
  let fp = 0; let fn = 0;
  const errs: string[] = [];
  for (let lr = 0; lr < 8; lr++) {
    for (let lc = 0; lc < 8; lc++) {
      const vr = rc.orientation === 'b' ? 7 - lr : lr;
      const vc = rc.orientation === 'b' ? 7 - lc : lc;
      const gt = logical[lr][lc];
      const dt = detMap.get(`${vr},${vc}`) || null;
      realOccAll++;
      if ((gt !== null) === (dt !== null)) { occOk++; realOccOk++; }
      else if (!gt && dt) { fp++; realFP++; errs.push(`FP(${vr},${vc}:${dt.color}${dt.type})`); }
      else if (gt && !dt) { fn++; realFN++; errs.push(`FN(${vr},${vc}:${gt.color}${gt.type})`); }
      if (gt && dt) {
        colTot++; realColAll++;
        if (gt.color === dt.color) { colOk++; realColOk++; }
        else errs.push(`COL(${vr},${vc}:${gt.color}${gt.type}->${dt.color})`);
        typTot++; realTypAll++;
        realCM[gt.type][dt.type]++;
        if (gt.type === dt.type) { typOk++; realTypOk++; }
        else errs.push(`TYP(${vr},${vc}:${gt.color}${gt.type}->${dt.color}${dt.type})`);
      }
    }
  }
  const exactFen = Boolean(res.fen && !res.uncertain && res.fen.split(' ')[0] === rc.fenPlacement);
  if (exactFen) realExact++;
  const sqCount = res.squareCoords?.length || 0;
  const pass = locOk && sqCount === 64 && occOk === 64 && colOk === 32 && typOk === 32 && exactFen && res.orientation === rc.orientation && res.confidence >= 80;
  if (pass) realPassed++;

  console.log(
    `[${pass ? 'PASS' : 'FAIL'}] ${rc.name.padEnd(36)} IoU=${iou.toFixed(3)} sq=${sqCount} occ=${occOk}/64 col=${colOk}/${colTot} typ=${typOk}/${typTot} ori=${res.orientation}/${rc.orientation} conf=${res.confidence}% unc=${res.uncertain} exactFEN=${exactFen} ${ms}ms`
  );
  console.log(`       rect=${JSON.stringify(res.rect)} FEN=${res.fen}`);
  if (res.reason) console.log(`       reason=${res.reason}`);
  if (errs.length) console.log(`       errs(${errs.length}): ${errs.join(' ')}`);
}

if (realTot > 0) {
  console.log('\n=== REAL SCREENSHOT SUMMARY ===');
  console.log(`Real Pass Rate:          ${realPassed}/${realTot}`);
  console.log(`Board Localization:      ${realLocOk}/${realTot}`);
  console.log(`Square Occupancy:        ${realOccOk}/${realOccAll} (${((realOccOk / Math.max(1, realOccAll)) * 100).toFixed(1)}%) | FP=${realFP} FN=${realFN}`);
  console.log(`Side Color Accuracy:     ${realColOk}/${realColAll} (${((realColOk / Math.max(1, realColAll)) * 100).toFixed(1)}%)`);
  console.log(`Piece Type Accuracy:     ${realTypOk}/${realTypAll} (${((realTypOk / Math.max(1, realTypAll)) * 100).toFixed(1)}%)`);
  console.log(`Exact FEN Match:         ${realExact}/${realTot}`);
  printCM('CONFUSION MATRIX — REAL ANDROID SCREENSHOTS (4):', realCM);
  if (realPassed < realTot) {
    process.exitCode = 1;
  }
}
