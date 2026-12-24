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

export interface ChessMoveRecord {
  uci: string;
  san: string;
  fen: string;
  from: string;
  to: string;
  color: Color;
  captured?: PieceType | null;
  castle?: 'K' | 'Q' | null;
  promo?: PromoType | null;
  isCheck?: boolean;
  isCheckmate?: boolean;
  playedAtMs?: number;
}

export type GameResultCode = '1-0' | '0-1' | '1/2-1/2';

export type TerminationReason =
  | 'checkmate'
  | 'resignation'
  | 'timeout'
  | 'stalemate'
  | 'agreement'
  | 'threefold'
  | 'fifty_move'
  | 'insufficient_material'
  | 'abandonment';

export type ChessTimeCategory = 'bullet' | 'blitz' | 'rapid' | 'classical' | 'untimed';

export interface TimeControlPreset {
  id: string;
  label: string;
  category: ChessTimeCategory;
  initialSec: number;
  incrementSec: number;
  untimed?: boolean;
}

export const TIMED_CHESS_CONTROLS: TimeControlPreset[] = [
  { id: '1+0', label: '1+0', category: 'bullet', initialSec: 60, incrementSec: 0 },
  { id: '2+1', label: '2+1', category: 'bullet', initialSec: 120, incrementSec: 1 },
  { id: '3+0', label: '3+0', category: 'blitz', initialSec: 180, incrementSec: 0 },
  { id: '3+2', label: '3+2', category: 'blitz', initialSec: 180, incrementSec: 2 },
  { id: '5+0', label: '5+0', category: 'blitz', initialSec: 300, incrementSec: 0 },
  { id: '5+3', label: '5+3', category: 'blitz', initialSec: 300, incrementSec: 3 },
  { id: '10+0', label: '10+0', category: 'rapid', initialSec: 600, incrementSec: 0 },
  { id: '10+5', label: '10+5', category: 'rapid', initialSec: 600, incrementSec: 5 },
  { id: '15+10', label: '15+10', category: 'rapid', initialSec: 900, incrementSec: 10 },
  { id: '30+0', label: '30+0', category: 'classical', initialSec: 1800, incrementSec: 0 },
];

export const NO_TIME_CONTROL: TimeControlPreset = {
  id: 'untimed',
  label: 'No Time',
  category: 'untimed',
  initialSec: 0,
  incrementSec: 0,
  untimed: true,
};

export const CHESS_TIME_CONTROLS: TimeControlPreset[] = [
  ...TIMED_CHESS_CONTROLS,
  NO_TIME_CONTROL,
];

export function getTimeControlPreset(id?: string | null): TimeControlPreset {
  return CHESS_TIME_CONTROLS.find((t) => t.id === id) || TIMED_CHESS_CONTROLS[4];
}

export const PIECE_VALUES: Record<PieceType, number> = {
  p: 100,
  n: 320,
  b: 335,
  r: 500,
  q: 900,
  k: 20000,
};

const FILES = 'abcdefgh';

export function squareToCoord(sq: string): [number, number] | null {
  if (!/^[a-h][1-8]$/.test(sq)) return null;
  const fc = FILES.indexOf(sq[0]);
  const fr = 8 - Number(sq[1]);
  return [fr, fc];
}

export function coordToSquare(r: number, c: number): string {
  return `${FILES[c]}${8 - r}`;
}

export function moveToUci(m: Pick<Move, 'fr' | 'fc' | 'tr' | 'tc' | 'promo'>): string {
  return `${coordToSquare(m.fr, m.fc)}${coordToSquare(m.tr, m.tc)}${m.promo || ''}`;
}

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

export function stateToFen(st: ChessState): string {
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
  const ep = st.epSquare ? coordToSquare(st.epSquare[0], st.epSquare[1]) : '-';
  return `${rows.join('/')} ${st.turn} ${cast} ${ep} ${st.halfmove} ${st.fullmove}`;
}

export function fenToState(fen: string): ChessState | null {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return null;
  const [boardStr, turnStr, castStr, epStr, halfStr, fullStr] = parts;
  const rows = boardStr.split('/');
  if (rows.length !== 8) return null;

  const board: Board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let r = 0; r < 8; r++) {
    let c = 0;
    for (const ch of rows[r]) {
      if (/[1-8]/.test(ch)) {
        c += Number(ch);
      } else {
        const lower = ch.toLowerCase();
        if (!['p', 'n', 'b', 'r', 'q', 'k'].includes(lower) || c >= 8) return null;
        board[r][c] = {
          color: ch === ch.toUpperCase() ? 'w' : 'b',
          type: lower as PieceType,
        };
        c += 1;
      }
    }
    if (c !== 8) return null;
  }

  const turn: Color = turnStr === 'b' ? 'b' : 'w';
  const castling = {
    wK: castStr.includes('K'),
    wQ: castStr.includes('Q'),
    bK: castStr.includes('k'),
    bQ: castStr.includes('q'),
  };
  const epSquare = epStr !== '-' ? squareToCoord(epStr) : null;
  const halfmove = Math.max(0, Number.parseInt(halfStr || '0', 10) || 0);
  const fullmove = Math.max(1, Number.parseInt(fullStr || '1', 10) || 1);

  return { board, turn, castling, epSquare, halfmove, fullmove };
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

export function parseUciMove(st: ChessState, uci: string): Move | null {
  const clean = uci.trim().toLowerCase();
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(clean)) return null;
  const from = squareToCoord(clean.slice(0, 2));
  const to = squareToCoord(clean.slice(2, 4));
  const promo = clean[4] as PromoType | undefined;
  if (!from || !to) return null;
  const legal = generateLegalMoves(st);
  return (
    legal.find(
      (m) =>
        m.fr === from[0] &&
        m.fc === from[1] &&
        m.tr === to[0] &&
        m.tc === to[1] &&
        (m.promo || '') === (promo || '')
    ) || null
  );
}

export function findLegalMove(st: ChessState, candidate: Partial<Move>): Move | null {
  const legal = generateLegalMoves(st);
  return (
    legal.find(
      (m) =>
        m.fr === candidate.fr &&
        m.fc === candidate.fc &&
        m.tr === candidate.tr &&
        m.tc === candidate.tc &&
        (m.promo || '') === (candidate.promo || '')
    ) || null
  );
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
      ep = `${FILES[ec]}${8 - er}`;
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
  if (total <= 1) return true;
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

export function evaluateTerminalState(
  st: ChessState,
  posCounts: Record<string, number>
): {
  over: boolean;
  termination: TerminationReason | null;
  winnerColor: Color | null;
  result: GameResultCode | null;
  label: string | null;
} {
  const legal = generateLegalMoves(st);
  const inCheck = isInCheck(st.board, st.turn);

  if (legal.length === 0) {
    if (inCheck) {
      const winner: Color = st.turn === 'w' ? 'b' : 'w';
      return {
        over: true,
        termination: 'checkmate',
        winnerColor: winner,
        result: winner === 'w' ? '1-0' : '0-1',
        label: `Checkmate — ${winner === 'w' ? 'White' : 'Black'} wins`,
      };
    }
    return {
      over: true,
      termination: 'stalemate',
      winnerColor: null,
      result: '1/2-1/2',
      label: 'Draw by Stalemate',
    };
  }

  if (isInsufficientMaterial(st.board)) {
    return {
      over: true,
      termination: 'insufficient_material',
      winnerColor: null,
      result: '1/2-1/2',
      label: 'Draw — Insufficient Material',
    };
  }

  const key = getPositionKey(st);
  if ((posCounts[key] || 0) >= 3) {
    return {
      over: true,
      termination: 'threefold',
      winnerColor: null,
      result: '1/2-1/2',
      label: 'Draw — Threefold Repetition',
    };
  }

  if (st.halfmove >= 100) {
    return {
      over: true,
      termination: 'fifty_move',
      winnerColor: null,
      result: '1/2-1/2',
      label: 'Draw — 50-Move Rule',
    };
  }

  return {
    over: false,
    termination: null,
    winnerColor: null,
    result: null,
    label: null,
  };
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

export function toAlgebraic(st: ChessState, m: Move, next: ChessState): string {
  const oppMoves = generateLegalMoves(next);
  const inChk = isInCheck(next.board, next.turn);
  const suffix = oppMoves.length === 0 && inChk ? '#' : inChk ? '+' : '';

  if (m.castle === 'K') return `O-O${suffix}`;
  if (m.castle === 'Q') return `O-O-O${suffix}`;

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
      if (!sameFile) disambig = FILES[m.fc];
      else if (!sameRank) disambig = String(8 - m.fr);
      else disambig = `${FILES[m.fc]}${8 - m.fr}`;
    }
  }

  const pChar = piece.type === 'p' ? (capture ? FILES[m.fc] : '') : piece.type.toUpperCase();
  const dest = `${FILES[m.tc]}${8 - m.tr}`;
  const promo = m.promo ? `=${m.promo.toUpperCase()}` : '';
  return `${pChar}${disambig}${capture ? 'x' : ''}${dest}${promo}${suffix}`;
}

export function buildPgn(params: {
  movesSan: string[];
  whiteName: string;
  blackName: string;
  result: GameResultCode | '*';
  event?: string;
  timeControl?: string;
  dateIso?: string;
  initialFen?: string;
}): string {
  const dateStr = (params.dateIso || new Date().toISOString()).slice(0, 10).replace(/-/g, '.');
  const headers = [
    `[Event "${params.event || 'NEXORA — CHESS VOID'}"]`,
    `[Site "NEXORA"]`,
    `[Date "${dateStr}"]`,
    `[White "${params.whiteName.replace(/"/g, '')}"]`,
    `[Black "${params.blackName.replace(/"/g, '')}"]`,
    `[Result "${params.result}"]`,
    params.timeControl ? `[TimeControl "${params.timeControl}"]` : null,
    params.initialFen ? `[SetUp "1"]` : null,
    params.initialFen ? `[FEN "${params.initialFen}"]` : null,
  ].filter(Boolean);

  const pairs: string[] = [];
  for (let i = 0; i < params.movesSan.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    const w = params.movesSan[i];
    const b = params.movesSan[i + 1];
    pairs.push(b ? `${moveNum}. ${w} ${b}` : `${moveNum}. ${w}`);
  }
  pairs.push(params.result);
  return `${headers.join('\n')}\n\n${pairs.join(' ')}`;
}

export interface ParsedPgnPly {
  ply: number;
  san: string;
  uci: string;
  move: Move;
  stateBefore: ChessState;
  stateAfter: ChessState;
  fenAfter: string;
}

export interface ParsedPgnResult {
  headers: Record<string, string>;
  startFen: string;
  initialState: ChessState;
  plies: ParsedPgnPly[];
  error?: string;
}

function normalizeSanToken(raw: string): string {
  return raw
    .replace(/[+#!?]+$/g, '')
    .replace(/0-0-0/g, 'O-O-O')
    .replace(/0-0/g, 'O-O');
}

export function parsePgn(pgnText: string): ParsedPgnResult {
  const headers: Record<string, string> = {};
  const lines = pgnText.split(/\r?\n/);
  const moveLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const headerMatch = trimmed.match(/^\[([A-Za-z0-9_]+)\s+"(.*)"\]$/);
    if (headerMatch) {
      headers[headerMatch[1]] = headerMatch[2];
    } else if (trimmed.length > 0) {
      moveLines.push(trimmed);
    }
  }

  const startFen =
    headers.FEN && fenToState(headers.FEN)
      ? headers.FEN
      : 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const initialState = fenToState(startFen) || createInitialChessState();

  // Strip comments { ... }, ; to EOL, and recursive parenthetical variations ( ... )
  let body = moveLines.join(' ');
  body = body.replace(/\{[^}]*\}/g, ' ');
  let prevLen = -1;
  while (body.length !== prevLen) {
    prevLen = body.length;
    body = body.replace(/\([^()]*\)/g, ' ');
  }
  body = body.replace(/\$\d+/g, ' ');

  const rawTokens = body
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .filter((t) => !/^\d+\.+$/.test(t))
    .filter((t) => !['1-0', '0-1', '1/2-1/2', '*'].includes(t))
    .map((t) => t.replace(/^\d+\.+/, ''));

  const plies: ParsedPgnPly[] = [];
  let cursor = initialState;

  for (const tok of rawTokens) {
    if (!tok) continue;
    const cleanTarget = normalizeSanToken(tok);
    const legal = generateLegalMoves(cursor);
    let matchedMove: Move | null = null;
    let matchedSan = '';
    let matchedNext: ChessState | null = null;

    for (const m of legal) {
      const next = applyMove(cursor, m);
      const san = toAlgebraic(cursor, m, next);
      if (san === tok || normalizeSanToken(san) === cleanTarget) {
        matchedMove = m;
        matchedSan = san;
        matchedNext = next;
        break;
      }
    }

    if (!matchedMove || !matchedNext) {
      return {
        headers,
        startFen,
        initialState,
        plies,
        error: `Could not parse move "${tok}" at ply ${plies.length + 1}.`,
      };
    }

    plies.push({
      ply: plies.length + 1,
      san: matchedSan,
      uci: moveToUci(matchedMove),
      move: matchedMove,
      stateBefore: cursor,
      stateAfter: matchedNext,
      fenAfter: stateToFen(matchedNext),
    });
    cursor = matchedNext;
  }

  return {
    headers,
    startFen,
    initialState,
    plies,
  };
}

