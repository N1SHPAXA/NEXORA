export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PromoType = 'q' | 'r' | 'b' | 'n';

export interface Piece {
  color: Color;
  type: PieceType;
}

export type Board = (Piece | null)[][];

export interface Move {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
  promo?: PromoType;
  enPassant?: boolean;
  castle?: 'K' | 'Q';
}

export interface ChessState {
  board: Board;
  turn: Color;
  castling: { wK: boolean; wQ: boolean; bK: boolean; bQ: boolean };
  epSquare: [number, number] | null;
  halfmove: number;
  fullmove: number;
}

export const PIECE_VALUES: Record<PieceType, number> = {
  p: 100,
  n: 320,
  b: 335,
  r: 500,
  q: 900,
  k: 20000,
};

const PST_PAWN = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [55, 55, 55, 55, 55, 55, 55, 55],
  [12, 12, 22, 32, 32, 22, 12, 12],
  [5, 5, 12, 26, 26, 12, 5, 5],
  [0, 0, 4, 22, 22, 4, 0, 0],
  [5, -5, -10, 0, 0, -10, -5, 5],
  [5, 10, 12, -20, -20, 12, 10, 5],
  [0, 0, 0, 0, 0, 0, 0, 0],
];

const PST_KNIGHT = [
  [-50, -40, -30, -30, -30, -30, -40, -50],
  [-40, -20, 0, 0, 0, 0, -20, -40],
  [-30, 0, 12, 16, 16, 12, 0, -30],
  [-30, 5, 16, 22, 22, 16, 5, -30],
  [-30, 0, 16, 22, 22, 16, 0, -30],
  [-30, 5, 12, 16, 16, 12, 5, -30],
  [-40, -20, 0, 5, 5, 0, -20, -40],
  [-50, -40, -30, -30, -30, -30, -40, -50],
];

const PST_BISHOP = [
  [-20, -10, -10, -10, -10, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 8, 12, 12, 8, 0, -10],
  [-10, 6, 6, 12, 12, 6, 6, -10],
  [-10, 0, 12, 12, 12, 12, 0, -10],
  [-10, 10, 10, 10, 10, 10, 10, -10],
  [-10, 6, 0, 0, 0, 0, 6, -10],
  [-20, -10, -10, -10, -10, -10, -10, -20],
];

const PST_ROOK = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [8, 14, 14, 14, 14, 14, 14, 8],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [0, 0, 4, 8, 8, 4, 0, 0],
];

const PST_QUEEN = [
  [-20, -10, -10, -5, -5, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 6, 6, 6, 6, 0, -10],
  [-5, 0, 6, 6, 6, 6, 0, -5],
  [0, 0, 6, 6, 6, 6, 0, -5],
  [-10, 6, 6, 6, 6, 6, 0, -10],
  [-10, 0, 6, 0, 0, 0, 0, -10],
  [-20, -10, -10, -5, -5, -10, -10, -20],
];

const PST_KING_MID = [
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-20, -30, -30, -40, -40, -30, -30, -20],
  [-10, -20, -20, -20, -20, -20, -20, -10],
  [20, 20, 0, 0, 0, 0, 20, 20],
  [20, 30, 10, 0, 0, 10, 30, 20],
];

const PST_KING_END = [
  [-50, -40, -30, -20, -20, -30, -40, -50],
  [-30, -20, -10, 0, 0, -10, -20, -30],
  [-30, -10, 20, 30, 30, 20, -10, -30],
  [-30, -10, 30, 40, 40, 30, -10, -30],
  [-30, -10, 30, 40, 40, 30, -10, -30],
  [-30, -10, 20, 30, 30, 20, -10, -30],
  [-30, -30, 0, 0, 0, 0, -30, -30],
  [-50, -30, -30, -30, -30, -30, -30, -50],
];

export function createInitialChessState(): ChessState {
  const back: PieceType[] = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  const board: Board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let c = 0; c < 8; c++) {
    board[0][c] = { color: 'b', type: back[c] };
    board[1][c] = { color: 'b', type: 'p' };
    board[6][c] = { color: 'w', type: 'p' };
    board[7][c] = { color: 'w', type: back[c] };
  }
  return {
    board,
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    epSquare: null,
    halfmove: 0,
    fullmove: 1,
  };
}

export function cloneChessState(st: ChessState): ChessState {
  return {
    board: st.board.map((row) => row.map((cell) => (cell ? { ...cell } : null))),
    turn: st.turn,
    castling: { ...st.castling },
    epSquare: st.epSquare ? [st.epSquare[0], st.epSquare[1]] : null,
    halfmove: st.halfmove,
    fullmove: st.fullmove,
  };
}

export function isSquareAttacked(board: Board, r: number, c: number, byColor: Color): boolean {
  const pawnDir = byColor === 'w' ? 1 : -1;
  for (const dc of [-1, 1]) {
    const pr = r + pawnDir;
    const pc = c + dc;
    if (pr >= 0 && pr < 8 && pc >= 0 && pc < 8) {
      const p = board[pr][pc];
      if (p && p.color === byColor && p.type === 'p') return true;
    }
  }
  const knightSteps = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  for (const [dr, dc] of knightSteps) {
    const nr = r + dr;
    const nc = c + dc;
    if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const p = board[nr][nc];
      if (p && p.color === byColor && p.type === 'n') return true;
    }
  }
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const kr = r + dr;
      const kc = c + dc;
      if (kr >= 0 && kr < 8 && kc >= 0 && kc < 8) {
        const p = board[kr][kc];
        if (p && p.color === byColor && p.type === 'k') return true;
      }
    }
  }
  const rookDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of rookDirs) {
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const p = board[nr][nc];
      if (p) {
        if (p.color === byColor && (p.type === 'r' || p.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }
  const bishopDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  for (const [dr, dc] of bishopDirs) {
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const p = board[nr][nc];
      if (p) {
        if (p.color === byColor && (p.type === 'b' || p.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }
  return false;
}

export function findKing(board: Board, color: Color): [number, number] | null {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'k') return [r, c];
    }
  }
  return null;
}

export function isInCheck(board: Board, color: Color): boolean {
  const k = findKing(board, color);
  if (!k) return false;
  return isSquareAttacked(board, k[0], k[1], color === 'w' ? 'b' : 'w');
}

export function applyMove(st: ChessState, m: Move): ChessState {
  const next = cloneChessState(st);
  const piece = next.board[m.fr][m.fc]!;
  const captured = next.board[m.tr][m.tc];

  next.board[m.fr][m.fc] = null;
  if (m.enPassant) {
    next.board[m.fr][m.tc] = null;
  }

  next.board[m.tr][m.tc] = m.promo ? { color: piece.color, type: m.promo } : piece;

  if (m.castle === 'K') {
    next.board[m.fr][5] = next.board[m.fr][7];
    next.board[m.fr][7] = null;
  } else if (m.castle === 'Q') {
    next.board[m.fr][3] = next.board[m.fr][0];
    next.board[m.fr][0] = null;
  }

  if (piece.type === 'k') {
    if (piece.color === 'w') {
      next.castling.wK = false;
      next.castling.wQ = false;
    } else {
      next.castling.bK = false;
      next.castling.bQ = false;
    }
  }
  if (piece.type === 'r') {
    if (m.fr === 7 && m.fc === 0) next.castling.wQ = false;
    if (m.fr === 7 && m.fc === 7) next.castling.wK = false;
    if (m.fr === 0 && m.fc === 0) next.castling.bQ = false;
    if (m.fr === 0 && m.fc === 7) next.castling.bK = false;
  }
  if (captured?.type === 'r') {
    if (m.tr === 7 && m.tc === 0) next.castling.wQ = false;
    if (m.tr === 7 && m.tc === 7) next.castling.wK = false;
    if (m.tr === 0 && m.tc === 0) next.castling.bQ = false;
    if (m.tr === 0 && m.tc === 7) next.castling.bK = false;
  }

  if (piece.type === 'p' && Math.abs(m.tr - m.fr) === 2) {
    next.epSquare = [(m.fr + m.tr) / 2, m.fc];
  } else {
    next.epSquare = null;
  }

  next.halfmove = piece.type === 'p' || captured || m.enPassant ? 0 : st.halfmove + 1;
  if (st.turn === 'b') next.fullmove = st.fullmove + 1;
  next.turn = st.turn === 'w' ? 'b' : 'w';
  return next;
}

const PROMOS: PromoType[] = ['q', 'r', 'b', 'n'];

export function generateLegalMoves(st: ChessState): Move[] {
  const pseudo: Move[] = [];
  const color = st.turn;
  const opp: Color = color === 'w' ? 'b' : 'w';

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = st.board[r][c];
      if (!p || p.color !== color) continue;

      if (p.type === 'p') {
        const dir = color === 'w' ? -1 : 1;
        const startRow = color === 'w' ? 6 : 1;
        const promoRow = color === 'w' ? 0 : 7;

        const r1 = r + dir;
        if (r1 >= 0 && r1 < 8 && !st.board[r1][c]) {
          if (r1 === promoRow) {
            for (const promo of PROMOS) {
              pseudo.push({ fr: r, fc: c, tr: r1, tc: c, promo });
            }
          } else {
            pseudo.push({ fr: r, fc: c, tr: r1, tc: c });
            const r2 = r + dir * 2;
            if (r === startRow && !st.board[r2][c]) {
              pseudo.push({ fr: r, fc: c, tr: r2, tc: c });
            }
          }
        }
        for (const dc of [-1, 1]) {
          const nc = c + dc;
          if (nc < 0 || nc >= 8 || r1 < 0 || r1 >= 8) continue;
          const target = st.board[r1][nc];
          if (target && target.color === opp) {
            if (r1 === promoRow) {
              for (const promo of PROMOS) {
                pseudo.push({ fr: r, fc: c, tr: r1, tc: nc, promo });
              }
            } else {
              pseudo.push({ fr: r, fc: c, tr: r1, tc: nc });
            }
          } else if (st.epSquare && st.epSquare[0] === r1 && st.epSquare[1] === nc) {
            pseudo.push({ fr: r, fc: c, tr: r1, tc: nc, enPassant: true });
          }
        }
      } else if (p.type === 'n') {
        for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const t = st.board[nr][nc];
            if (!t || t.color === opp) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
          }
        }
      } else if (p.type === 'b' || p.type === 'r' || p.type === 'q') {
        const dirs: number[][] = [];
        if (p.type === 'b' || p.type === 'q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        if (p.type === 'r' || p.type === 'q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const t = st.board[nr][nc];
            if (!t) {
              pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
            } else {
              if (t.color === opp) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (p.type === 'k') {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
              const t = st.board[nr][nc];
              if (!t || t.color === opp) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
            }
          }
        }
        if (!isInCheck(st.board, color)) {
          const homeRow = color === 'w' ? 7 : 0;
          if (r === homeRow && c === 4) {
            const canK = color === 'w' ? st.castling.wK : st.castling.bK;
            const canQ = color === 'w' ? st.castling.wQ : st.castling.bQ;
            if (
              canK &&
              !st.board[homeRow][5] &&
              !st.board[homeRow][6] &&
              st.board[homeRow][7]?.type === 'r' &&
              st.board[homeRow][7]?.color === color &&
              !isSquareAttacked(st.board, homeRow, 5, opp) &&
              !isSquareAttacked(st.board, homeRow, 6, opp)
            ) {
              pseudo.push({ fr: homeRow, fc: 4, tr: homeRow, tc: 6, castle: 'K' });
            }
            if (
              canQ &&
              !st.board[homeRow][1] &&
              !st.board[homeRow][2] &&
              !st.board[homeRow][3] &&
              st.board[homeRow][0]?.type === 'r' &&
              st.board[homeRow][0]?.color === color &&
              !isSquareAttacked(st.board, homeRow, 3, opp) &&
              !isSquareAttacked(st.board, homeRow, 2, opp)
            ) {
              pseudo.push({ fr: homeRow, fc: 4, tr: homeRow, tc: 2, castle: 'Q' });
            }
          }
        }
      }
    }
  }

  return pseudo.filter((m) => {
    const next = applyMove(st, m);
    return !isInCheck(next.board, color);
  });
}

export function getPositionKey(st: ChessState): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let rowStr = '';
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const p = st.board[r][c];
      if (!p) {
        empty += 1;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        rowStr += p.color === 'w' ? p.type.toUpperCase() : p.type;
      }
    }
    if (empty > 0) rowStr += String(empty);
    rows.push(rowStr);
  }
  const cast =
    (st.castling.wK ? 'K' : '') +
      (st.castling.wQ ? 'Q' : '') +
      (st.castling.bK ? 'k' : '') +
      (st.castling.bQ ? 'q' : '') || '-';
  let ep = '-';
  if (st.epSquare) {
    const [er, ec] = st.epSquare;
    const pawnRow = st.turn === 'w' ? er + 1 : er - 1;
    const canEpCapture =
      (ec > 0 && st.board[pawnRow]?.[ec - 1]?.color === st.turn && st.board[pawnRow]?.[ec - 1]?.type === 'p') ||
      (ec < 7 && st.board[pawnRow]?.[ec + 1]?.color === st.turn && st.board[pawnRow]?.[ec + 1]?.type === 'p');
    if (canEpCapture) {
      ep = `${'abcdefgh'[ec]}${8 - er}`;
    }
  }
  return `${rows.join('/')} ${st.turn} ${cast} ${ep}`;
}

export function isInsufficientMaterial(board: Board): boolean {
  const wMinors: Array<{ type: PieceType; sqColor: number }> = [];
  const bMinors: Array<{ type: PieceType; sqColor: number }> = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p.type === 'k') continue;
      if (p.type === 'p' || p.type === 'r' || p.type === 'q') return false;
      const entry = { type: p.type, sqColor: (r + c) % 2 };
      if (p.color === 'w') wMinors.push(entry);
      else bMinors.push(entry);
    }
  }

  const total = wMinors.length + bMinors.length;
  if (total <= 1) return true; // K vs K, K+B vs K, K+N vs K
  if (
    wMinors.length === 1 &&
    bMinors.length === 1 &&
    wMinors[0].type === 'b' &&
    bMinors[0].type === 'b' &&
    wMinors[0].sqColor === bMinors[0].sqColor
  ) {
    return true;
  }
  return false;
}

export function getCapturedAndMaterial(board: Board): {
  capturedByWhite: PieceType[];
  capturedByBlack: PieceType[];
  whiteAdvantage: number;
} {
  const starting: Record<Exclude<PieceType, 'k'>, number> = { q: 1, r: 2, b: 2, n: 2, p: 8 };
  const wCount: Record<Exclude<PieceType, 'k'>, number> = { q: 0, r: 0, b: 0, n: 0, p: 0 };
  const bCount: Record<Exclude<PieceType, 'k'>, number> = { q: 0, r: 0, b: 0, n: 0, p: 0 };

  let wScore = 0;
  let bScore = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p.type === 'k') continue;
      if (p.color === 'w') {
        wCount[p.type] += 1;
        wScore += PIECE_VALUES[p.type];
      } else {
        bCount[p.type] += 1;
        bScore += PIECE_VALUES[p.type];
      }
    }
  }

  const order: Exclude<PieceType, 'k'>[] = ['q', 'r', 'b', 'n', 'p'];
  const capturedByWhite: PieceType[] = [];
  const capturedByBlack: PieceType[] = [];
  for (const t of order) {
    for (let i = 0; i < Math.max(0, starting[t] - bCount[t]); i++) capturedByWhite.push(t);
    for (let i = 0; i < Math.max(0, starting[t] - wCount[t]); i++) capturedByBlack.push(t);
  }

  return {
    capturedByWhite,
    capturedByBlack,
    whiteAdvantage: Math.round((wScore - bScore) / 100),
  };
}

function evaluateBoard(st: ChessState): number {
  let score = 0;
  let wBishops = 0;
  let bBishops = 0;
  let nonPawnMaterial = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = st.board[r][c];
      if (!p) continue;
      if (p.type !== 'k' && p.type !== 'p') nonPawnMaterial += PIECE_VALUES[p.type];
      if (p.type === 'b') {
        if (p.color === 'w') wBishops += 1;
        else bBishops += 1;
      }
    }
  }

  const isEndgame = nonPawnMaterial <= 2600;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = st.board[r][c];
      if (!p) continue;
      let val = PIECE_VALUES[p.type];
      const pstR = p.color === 'w' ? r : 7 - r;
      if (p.type === 'p') val += PST_PAWN[pstR][c];
      else if (p.type === 'n') val += PST_KNIGHT[pstR][c];
      else if (p.type === 'b') val += PST_BISHOP[pstR][c];
      else if (p.type === 'r') val += PST_ROOK[pstR][c];
      else if (p.type === 'q') val += PST_QUEEN[pstR][c];
      else if (p.type === 'k') val += isEndgame ? PST_KING_END[pstR][c] : PST_KING_MID[pstR][c];
      score += p.color === 'w' ? val : -val;
    }
  }

  if (wBishops >= 2) score += 30;
  if (bBishops >= 2) score -= 30;

  return score;
}

function orderMoves(st: ChessState, moves: Move[]): Move[] {
  return [...moves].sort((a, b) => {
    const victimA = st.board[a.tr][a.tc]?.type ?? (a.enPassant ? 'p' : null);
    const victimB = st.board[b.tr][b.tc]?.type ?? (b.enPassant ? 'p' : null);
    const attA = st.board[a.fr][a.fc]!.type;
    const attB = st.board[b.fr][b.fc]!.type;

    const scoreA =
      (victimA ? 10 * PIECE_VALUES[victimA] - PIECE_VALUES[attA] : 0) +
      (a.promo ? PIECE_VALUES[a.promo] : 0) +
      (a.castle ? 60 : 0);
    const scoreB =
      (victimB ? 10 * PIECE_VALUES[victimB] - PIECE_VALUES[attB] : 0) +
      (b.promo ? PIECE_VALUES[b.promo] : 0) +
      (b.castle ? 60 : 0);

    return scoreB - scoreA;
  });
}

function quiescence(
  st: ChessState,
  alpha: number,
  beta: number,
  maximizing: boolean,
  qDepth: number
): number {
  const standPat = evaluateBoard(st);
  if (qDepth <= 0) return standPat;

  if (maximizing) {
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;
  } else {
    if (standPat <= alpha) return alpha;
    if (standPat < beta) beta = standPat;
  }

  const captures = orderMoves(
    st,
    generateLegalMoves(st).filter((m) => st.board[m.tr][m.tc] || m.enPassant || m.promo === 'q')
  );

  for (const m of captures) {
    const score = quiescence(applyMove(st, m), alpha, beta, !maximizing, qDepth - 1);
    if (maximizing) {
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    } else {
      if (score <= alpha) return alpha;
      if (score < beta) beta = score;
    }
  }
  return maximizing ? alpha : beta;
}

function minimax(
  st: ChessState,
  depth: number,
  alpha: number,
  beta: number,
  maximizing: boolean
): number {
  const moves = generateLegalMoves(st);
  if (moves.length === 0) {
    if (isInCheck(st.board, st.turn)) {
      return maximizing ? -50000 - depth : 50000 + depth;
    }
    return 0;
  }
  if (depth === 0) return quiescence(st, alpha, beta, maximizing, 2);

  const ordered = orderMoves(st, moves);
  if (maximizing) {
    let maxEval = -Infinity;
    for (const m of ordered) {
      const ev = minimax(applyMove(st, m), depth - 1, alpha, beta, false);
      maxEval = Math.max(maxEval, ev);
      alpha = Math.max(alpha, ev);
      if (beta <= alpha) break;
    }
    return maxEval;
  } else {
    let minEval = Infinity;
    for (const m of ordered) {
      const ev = minimax(applyMove(st, m), depth - 1, alpha, beta, true);
      minEval = Math.min(minEval, ev);
      beta = Math.min(beta, ev);
      if (beta <= alpha) break;
    }
    return minEval;
  }
}

export function pickAiMove(
  st: ChessState,
  level: 'casual' | 'tactical' | 'master'
): Move | null {
  const moves = generateLegalMoves(st);
  if (moves.length === 0) return null;

  if (level === 'casual') {
    const captures = moves.filter((m) => st.board[m.tr][m.tc] || m.enPassant);
    if (captures.length > 0 && Math.random() < 0.65) {
      return captures[Math.floor(Math.random() * captures.length)];
    }
    if (Math.random() < 0.5) {
      return moves[Math.floor(Math.random() * moves.length)];
    }
    // Slight preference for depth-1 best move
  }

  const depth = level === 'casual' ? 1 : level === 'tactical' ? 2 : 3;
  const maximizing = st.turn === 'w';
  let bestMoves: Move[] = [];
  let bestVal = maximizing ? -Infinity : Infinity;

  for (const m of orderMoves(st, moves)) {
    const next = applyMove(st, m);
    const val = minimax(next, depth - 1, -Infinity, Infinity, !maximizing);
    if (
      (maximizing && val > bestVal + 2) ||
      (!maximizing && val < bestVal - 2)
    ) {
      bestVal = val;
      bestMoves = [m];
    } else if (Math.abs(val - bestVal) <= 2) {
      bestMoves.push(m);
    }
  }

  if (bestMoves.length === 0) return moves[0];
  return bestMoves[Math.floor(Math.random() * bestMoves.length)];
}

export function toAlgebraic(st: ChessState, m: Move, next: ChessState): string {
  if (m.castle === 'K') {
    const oppMoves = generateLegalMoves(next);
    const inChk = isInCheck(next.board, next.turn);
    return `O-O${oppMoves.length === 0 && inChk ? '#' : inChk ? '+' : ''}`;
  }
  if (m.castle === 'Q') {
    const oppMoves = generateLegalMoves(next);
    const inChk = isInCheck(next.board, next.turn);
    return `O-O-O${oppMoves.length === 0 && inChk ? '#' : inChk ? '+' : ''}`;
  }

  const files = 'abcdefgh';
  const piece = st.board[m.fr][m.fc]!;
  const capture = Boolean(st.board[m.tr][m.tc] || m.enPassant);

  let disambig = '';
  if (piece.type !== 'p') {
    const peers = generateLegalMoves(st).filter(
      (other) =>
        other.tr === m.tr &&
        other.tc === m.tc &&
        (other.fr !== m.fr || other.fc !== m.fc) &&
        st.board[other.fr][other.fc]?.type === piece.type &&
        st.board[other.fr][other.fc]?.color === piece.color
    );
    if (peers.length > 0) {
      const sameFile = peers.some((p) => p.fc === m.fc);
      const sameRank = peers.some((p) => p.fr === m.fr);
      if (!sameFile) disambig = files[m.fc];
      else if (!sameRank) disambig = String(8 - m.fr);
      else disambig = `${files[m.fc]}${8 - m.fr}`;
    }
  }

  const pChar = piece.type === 'p' ? (capture ? files[m.fc] : '') : piece.type.toUpperCase();
  const dest = `${files[m.tc]}${8 - m.tr}`;
  const promo = m.promo ? `=${m.promo.toUpperCase()}` : '';
  const oppMoves = generateLegalMoves(next);
  const inChk = isInCheck(next.board, next.turn);
  const suffix = oppMoves.length === 0 && inChk ? '#' : inChk ? '+' : '';
  return `${pChar}${disambig}${capture ? 'x' : ''}${dest}${promo}${suffix}`;
}
