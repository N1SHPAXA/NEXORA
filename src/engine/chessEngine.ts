export * from '../../shared/chessRules';
import {
  applyMove,
  generateLegalMoves,
  isInCheck,
  PIECE_VALUES,
  type ChessState,
  type Move,
} from '../../shared/chessRules';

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

export function evaluateBoardStatic(st: ChessState): number {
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
  const standPat = evaluateBoardStatic(st);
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

export function pickFallbackAiMove(st: ChessState, targetElo = 1200): { move: Move | null; evalCp: number } {
  const moves = generateLegalMoves(st);
  if (moves.length === 0) return { move: null, evalCp: 0 };

  if (targetElo < 700 && Math.random() < 0.48) {
    const captures = moves.filter((m) => st.board[m.tr][m.tc] || m.enPassant);
    if (captures.length > 0 && Math.random() < 0.55) {
      return {
        move: captures[Math.floor(Math.random() * captures.length)],
        evalCp: evaluateBoardStatic(st),
      };
    }
    return {
      move: moves[Math.floor(Math.random() * moves.length)],
      evalCp: evaluateBoardStatic(st),
    };
  }

  const depth = targetElo < 950 ? 1 : targetElo < 1700 ? 2 : 3;
  const maximizing = st.turn === 'w';
  const scored: Array<{ move: Move; val: number }> = [];

  for (const m of orderMoves(st, moves)) {
    const next = applyMove(st, m);
    const val = minimax(next, depth - 1, -Infinity, Infinity, !maximizing);
    scored.push({ move: m, val });
  }

  scored.sort((a, b) => (maximizing ? b.val - a.val : a.val - b.val));

  if (targetElo < 1200 && scored.length > 2 && Math.random() < 0.28) {
    const pool = scored.slice(0, Math.min(4, scored.length));
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return { move: chosen.move, evalCp: chosen.val };
  }

  return { move: scored[0].move, evalCp: scored[0].val };
}
