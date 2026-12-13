import {
  fenToState,
  generateLegalMoves,
  isInCheck,
  type ChessState,
  type Color,
  type Piece,
  type PieceType,
} from '../../shared/chessRules';

export interface PositionValidationResult {
  valid: boolean;
  fen: string;
  state: ChessState | null;
  legalMovesCount: number;
  reason: string | null;
}

const PIECE_TO_FEN: Record<PieceType, string> = {
  p: 'p',
  n: 'n',
  b: 'b',
  r: 'r',
  q: 'q',
  k: 'k',
};

/**
 * Generates a normalized FEN string from an 8x8 visual piece matrix
 * oriented visually top-to-bottom as rendered on screen.
 */
export function visualGridToFen(
  visualGrid: (Piece | null)[][],
  orientation: Color,
  turn: Color = 'w'
): string | null {
  if (!Array.isArray(visualGrid) || visualGrid.length !== 8) return null;

  const whiteGrid: (Piece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let vr = 0; vr < 8; vr++) {
    if (!Array.isArray(visualGrid[vr]) || visualGrid[vr].length !== 8) return null;
    for (let vc = 0; vc < 8; vc++) {
      const r = orientation === 'w' ? vr : 7 - vr;
      const c = orientation === 'w' ? vc : 7 - vc;
      whiteGrid[r][c] = visualGrid[vr][vc];
    }
  }

  const ranks: string[] = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let rankStr = '';
    for (let c = 0; c < 8; c++) {
      const piece = whiteGrid[r][c];
      if (!piece) {
        empty += 1;
      } else {
        if (empty > 0) {
          rankStr += String(empty);
          empty = 0;
        }
        const ch = PIECE_TO_FEN[piece.type];
        rankStr += piece.color === 'w' ? ch.toUpperCase() : ch;
      }
    }
    if (empty > 0) rankStr += String(empty);
    ranks.push(rankStr);
  }

  // Infer sensible castling rights only if kings & rooks occupy home squares
  let castling = '';
  const wk = whiteGrid[7][4];
  const bk = whiteGrid[0][4];
  if (wk?.color === 'w' && wk.type === 'k') {
    if (whiteGrid[7][7]?.color === 'w' && whiteGrid[7][7]?.type === 'r') castling += 'K';
    if (whiteGrid[7][0]?.color === 'w' && whiteGrid[7][0]?.type === 'r') castling += 'Q';
  }
  if (bk?.color === 'b' && bk.type === 'k') {
    if (whiteGrid[0][7]?.color === 'b' && whiteGrid[0][7]?.type === 'r') castling += 'k';
    if (whiteGrid[0][0]?.color === 'b' && whiteGrid[0][0]?.type === 'r') castling += 'q';
  }
  if (!castling) castling = '-';

  return `${ranks.join('/')} ${turn} ${castling} - 0 1`;
}

/**
 * Strictly validates chess legality & positional sanity so uncertain visual scans
 * are rejected cleanly rather than hallucinating impossible positions.
 */
export function validateChessPosition(fen: string): PositionValidationResult {
  const trimmed = fen.trim();
  const state = fenToState(trimmed);
  if (!state) {
    return {
      valid: false,
      fen: trimmed,
      state: null,
      legalMovesCount: 0,
      reason: 'Unrecognized board notation or malformed square layout.',
    };
  }

  let wKings = 0;
  let bKings = 0;
  let wKingPos: [number, number] | null = null;
  let bKingPos: [number, number] | null = null;
  let wPieces = 0;
  let bPieces = 0;
  let wPawns = 0;
  let bPawns = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (!p) continue;
      if (p.color === 'w') wPieces += 1;
      else bPieces += 1;

      if (p.type === 'k') {
        if (p.color === 'w') {
          wKings += 1;
          wKingPos = [r, c];
        } else {
          bKings += 1;
          bKingPos = [r, c];
        }
      } else if (p.type === 'p') {
        if (r === 0 || r === 7) {
          return {
            valid: false,
            fen: trimmed,
            state: null,
            legalMovesCount: 0,
            reason: 'Invalid pawn detected on promotion rank (1st or 8th rank).',
          };
        }
        if (p.color === 'w') wPawns += 1;
        else bPawns += 1;
      }
    }
  }

  if (wKings !== 1 || bKings !== 1 || !wKingPos || !bKingPos) {
    return {
      valid: false,
      fen: trimmed,
      state: null,
      legalMovesCount: 0,
      reason: 'Board requires exactly one White king and one Black king.',
    };
  }

  if (Math.abs(wKingPos[0] - bKingPos[0]) <= 1 && Math.abs(wKingPos[1] - bKingPos[1]) <= 1) {
    return {
      valid: false,
      fen: trimmed,
      state: null,
      legalMovesCount: 0,
      reason: 'Kings cannot occupy adjacent squares.',
    };
  }

  if (wPieces > 16 || bPieces > 16 || wPawns > 8 || bPawns > 8) {
    return {
      valid: false,
      fen: trimmed,
      state: null,
      legalMovesCount: 0,
      reason: 'Recognized piece count exceeds standard chess limits.',
    };
  }

  const opp: Color = state.turn === 'w' ? 'b' : 'w';
  if (isInCheck(state.board, opp)) {
    return {
      valid: false,
      fen: trimmed,
      state: null,
      legalMovesCount: 0,
      reason: 'Side not to move is illegally in check; verify active turn or clearer view.',
    };
  }

  const legal = generateLegalMoves(state);
  return {
    valid: true,
    fen: trimmed,
    state,
    legalMovesCount: legal.length,
    reason: null,
  };
}
