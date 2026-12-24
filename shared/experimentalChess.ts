import {
  PIECE_VALUES,
  cloneChessState,
  coordToSquare,
  createInitialChessState,
  generateLegalMoves,
  getPositionKey,
  isInCheck,
  isSquareAttacked,
  moveToUci,
  type Board,
  type ChessState,
  type Color,
  type GameResultCode,
  type Move,
  type Piece,
  type PieceType,
  type PromoType,
} from './chessRules';

export interface CustomPositionAnalysis {
  mode: 'standard' | 'experimental';
  canPlay: boolean;
  whiteKings: number;
  blackKings: number;
  whitePieces: number;
  blackPieces: number;
  warnings: string[];
  reason: string;
}

export interface CustomBoardPreset {
  id: string;
  name: string;
  description: string;
  recommendedMode: 'standard' | 'experimental';
  build: () => ChessState;
}

export function createEmptyChessState(): ChessState {
  const board: Board = Array.from({ length: 8 }, () => Array(8).fill(null));
  return {
    board,
    turn: 'w',
    castling: { wK: false, wQ: false, bK: false, bQ: false },
    epSquare: null,
    halfmove: 0,
    fullmove: 1,
  };
}

export function countPieces(board: Board): {
  whiteKings: number;
  blackKings: number;
  whitePieces: number;
  blackPieces: number;
  pawnsOnEdge: boolean;
} {
  let whiteKings = 0;
  let blackKings = 0;
  let whitePieces = 0;
  let blackPieces = 0;
  let pawnsOnEdge = false;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      if (p.color === 'w') {
        whitePieces += 1;
        if (p.type === 'k') whiteKings += 1;
      } else {
        blackPieces += 1;
        if (p.type === 'k') blackKings += 1;
      }
      if (p.type === 'p' && (r === 0 || r === 7)) {
        pawnsOnEdge = true;
      }
    }
  }
  return { whiteKings, blackKings, whitePieces, blackPieces, pawnsOnEdge };
}

export function classifyCustomPosition(st: ChessState): CustomPositionAnalysis {
  const counts = countPieces(st.board);
  const warnings: string[] = [];

  if (counts.whitePieces === 0 || counts.blackPieces === 0) {
    return {
      mode: 'experimental',
      canPlay: false,
      ...counts,
      warnings: ['Both White and Black need at least one piece on the board to begin a match.'],
      reason: 'Add at least one White piece and one Black piece.',
    };
  }

  if (counts.pawnsOnEdge) {
    warnings.push('Pawns on rank 1 or 8 cannot move forward and trigger Experimental Mode.');
  }

  const oppColor: Color = st.turn === 'w' ? 'b' : 'w';
  const oppInCheck = counts.whiteKings === 1 && counts.blackKings === 1
    ? isInCheck(st.board, oppColor)
    : false;

  if (oppInCheck) {
    warnings.push('The side NOT to move is already in check, so Standard Chess / Stockfish rejects this FEN.');
  }

  if (counts.whiteKings !== 1 || counts.blackKings !== 1) {
    warnings.push(
      `Detected ${counts.whiteKings} White king(s) and ${counts.blackKings} Black king(s). Experimental Mode resolves victories by eliminating all opposing kings (or all pieces when playing kingless).`
    );
  }

  const sideToMoveMovesStandard =
    counts.whiteKings === 1 && counts.blackKings === 1 && !oppInCheck && !counts.pawnsOnEdge
      ? generateLegalMoves(st).length
      : -1;

  if (sideToMoveMovesStandard === 0) {
    warnings.push('The side to move has no legal moves in the starting position.');
  }

  const isStandard =
    counts.whiteKings === 1 &&
    counts.blackKings === 1 &&
    !oppInCheck &&
    !counts.pawnsOnEdge &&
    sideToMoveMovesStandard > 0;

  return {
    mode: isStandard ? 'standard' : 'experimental',
    canPlay: true,
    ...counts,
    warnings,
    reason: isStandard
      ? 'Standard Legal Chess — compatible with Stockfish 17.1 and official chess rules.'
      : 'Custom Experimental Mode — powered by NEXORA Experimental Rules & AI search.',
  };
}

function generatePseudoExperimentalMoves(st: ChessState): Move[] {
  const moves: Move[] = [];
  const color = st.turn;
  const board = st.board;
  const opp: Color = color === 'w' ? 'b' : 'w';
  const dir = color === 'w' ? -1 : 1;
  const homePawnRow = color === 'w' ? 6 : 1;
  const promoRow = color === 'w' ? 0 : 7;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p.color !== color) continue;

      if (p.type === 'p') {
        const nr = r + dir;
        if (nr >= 0 && nr < 8 && !board[nr][c]) {
          if (nr === promoRow) {
            (['q', 'r', 'b', 'n'] as PromoType[]).forEach((promo) =>
              moves.push({ fr: r, fc: c, tr: nr, tc: c, promo })
            );
          } else {
            moves.push({ fr: r, fc: c, tr: nr, tc: c });
            if (r === homePawnRow) {
              const nr2 = r + dir * 2;
              if (nr2 >= 0 && nr2 < 8 && !board[nr2][c]) {
                moves.push({ fr: r, fc: c, tr: nr2, tc: c });
              }
            }
          }
        }
        for (const dc of [-1, 1]) {
          const nc = c + dc;
          if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const target = board[nr][nc];
            if (target && target.color === opp) {
              if (nr === promoRow) {
                (['q', 'r', 'b', 'n'] as PromoType[]).forEach((promo) =>
                  moves.push({ fr: r, fc: c, tr: nr, tc: nc, promo })
                );
              } else {
                moves.push({ fr: r, fc: c, tr: nr, tc: nc });
              }
            } else if (st.epSquare && st.epSquare[0] === nr && st.epSquare[1] === nc) {
              moves.push({ fr: r, fc: c, tr: nr, tc: nc, enPassant: true });
            }
          }
        }
      } else if (p.type === 'n') {
        const steps = [
          [-2, -1], [-2, 1], [-1, -2], [-1, 2],
          [1, -2], [1, 2], [2, -1], [2, 1],
        ];
        for (const [dr, dc] of steps) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const target = board[nr][nc];
            if (!target || target.color !== color) {
              moves.push({ fr: r, fc: c, tr: nr, tc: nc });
            }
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
            const target = board[nr][nc];
            if (!target) {
              moves.push({ fr: r, fc: c, tr: nr, tc: nc });
            } else {
              if (target.color !== color) moves.push({ fr: r, fc: c, tr: nr, tc: nc });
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
              const target = board[nr][nc];
              if (!target || target.color !== color) {
                moves.push({ fr: r, fc: c, tr: nr, tc: nc });
              }
            }
          }
        }
        const homeRow = color === 'w' ? 7 : 0;
        if (r === homeRow && c === 4 && !isSquareAttacked(board, homeRow, 4, opp)) {
          const canK = color === 'w' ? st.castling.wK : st.castling.bK;
          if (
            canK &&
            board[homeRow][7]?.type === 'r' &&
            board[homeRow][7]?.color === color &&
            !board[homeRow][5] &&
            !board[homeRow][6] &&
            !isSquareAttacked(board, homeRow, 5, opp) &&
            !isSquareAttacked(board, homeRow, 6, opp)
          ) {
            moves.push({ fr: homeRow, fc: 4, tr: homeRow, tc: 6, castle: 'K' });
          }
          const canQ = color === 'w' ? st.castling.wQ : st.castling.bQ;
          if (
            canQ &&
            board[homeRow][0]?.type === 'r' &&
            board[homeRow][0]?.color === color &&
            !board[homeRow][1] &&
            !board[homeRow][2] &&
            !board[homeRow][3] &&
            !isSquareAttacked(board, homeRow, 3, opp) &&
            !isSquareAttacked(board, homeRow, 2, opp)
          ) {
            moves.push({ fr: homeRow, fc: 4, tr: homeRow, tc: 2, castle: 'Q' });
          }
        }
      }
    }
  }

  return moves;
}

export function applyExperimentalMove(st: ChessState, m: Move): ChessState {
  const next = cloneChessState(st);
  const piece = next.board[m.fr][m.fc];
  if (!piece) return next;
  const captured = next.board[m.tr][m.tc];

  next.board[m.fr][m.fc] = null;
  if (m.enPassant && next.epSquare) {
    const capRow = piece.color === 'w' ? m.tr + 1 : m.tr - 1;
    next.board[capRow][m.tc] = null;
  }

  if (m.castle === 'K') {
    const row = m.fr;
    next.board[row][5] = next.board[row][7];
    next.board[row][7] = null;
  } else if (m.castle === 'Q') {
    const row = m.fr;
    next.board[row][3] = next.board[row][0];
    next.board[row][0] = null;
  }

  next.board[m.tr][m.tc] = m.promo ? { color: piece.color, type: m.promo } : piece;

  if (piece.type === 'k') {
    if (piece.color === 'w' && m.fr === 7 && m.fc === 4) {
      next.castling.wK = false;
      next.castling.wQ = false;
    } else if (piece.color === 'b' && m.fr === 0 && m.fc === 4) {
      next.castling.bK = false;
      next.castling.bQ = false;
    }
  }
  if (piece.type === 'r') {
    if (m.fr === 7 && m.fc === 7) next.castling.wK = false;
    if (m.fr === 7 && m.fc === 0) next.castling.wQ = false;
    if (m.fr === 0 && m.fc === 7) next.castling.bK = false;
    if (m.fr === 0 && m.fc === 0) next.castling.bQ = false;
  }
  if (captured?.type === 'r') {
    if (m.tr === 7 && m.tc === 7) next.castling.wK = false;
    if (m.tr === 7 && m.tc === 0) next.castling.wQ = false;
    if (m.tr === 0 && m.tc === 7) next.castling.bK = false;
    if (m.tr === 0 && m.tc === 0) next.castling.bQ = false;
  }

  next.epSquare =
    piece.type === 'p' && Math.abs(m.tr - m.fr) === 2
      ? [(m.fr + m.tr) / 2, m.fc]
      : null;
  next.halfmove = piece.type === 'p' || captured || m.enPassant ? 0 : next.halfmove + 1;
  if (next.turn === 'b') next.fullmove += 1;
  next.turn = next.turn === 'w' ? 'b' : 'w';
  return next;
}

export function generateExperimentalMoves(st: ChessState): Move[] {
  const counts = countPieces(st.board);
  const myKings = st.turn === 'w' ? counts.whiteKings : counts.blackKings;
  const pseudo = generatePseudoExperimentalMoves(st);

  // If the moving side has exactly 1 king and the opponent isn't king-capturable in 0-king scenarios,
  // enforce that the single remaining king cannot walk into or stay in check — EXCEPT if capturing an enemy's last king wins immediately.
  if (myKings === 1) {
    const opp: Color = st.turn === 'w' ? 'b' : 'w';
    const filtered = pseudo.filter((m) => {
      const target = st.board[m.tr][m.tc];
      const oppKingsBefore = opp === 'w' ? counts.whiteKings : counts.blackKings;
      if (target?.color === opp && target.type === 'k' && oppKingsBefore === 1) {
        return true;
      }
      const next = applyExperimentalMove(st, m);
      return !isInCheck(next.board, st.turn);
    });
    return filtered;
  }

  return pseudo;
}

export function toExperimentalAlgebraic(st: ChessState, m: Move): string {
  if (m.castle === 'K') return 'O-O';
  if (m.castle === 'Q') return 'O-O-O';
  const piece = st.board[m.fr][m.fc];
  if (!piece) return moveToUci(m);
  const capture = Boolean(st.board[m.tr][m.tc] || m.enPassant);
  const files = 'abcdefgh';
  const pChar = piece.type === 'p' ? (capture ? files[m.fc] : '') : piece.type.toUpperCase();
  const dest = coordToSquare(m.tr, m.tc);
  const promo = m.promo ? `=${m.promo.toUpperCase()}` : '';
  return `${pChar}${capture ? 'x' : ''}${dest}${promo}`;
}

export function evaluateExperimentalTerminal(
  st: ChessState,
  posCounts: Record<string, number>,
  initialHadKings?: { w: boolean; b: boolean }
): {
  over: boolean;
  termination: 'checkmate' | 'stalemate' | 'threefold' | 'fifty_move' | 'elimination' | null;
  winnerColor: Color | null;
  result: GameResultCode | null;
  label: string | null;
} {
  const counts = countPieces(st.board);

  // Elimination check: lost all pieces OR lost all kings (if started with kings)
  if (counts.whitePieces === 0 && counts.blackPieces === 0) {
    return {
      over: true,
      termination: 'elimination',
      winnerColor: null,
      result: '1/2-1/2',
      label: 'Draw — Mutual Elimination',
    };
  }
  if (counts.whitePieces === 0 || ((initialHadKings?.w ?? false) && counts.whiteKings === 0)) {
    return {
      over: true,
      termination: 'elimination',
      winnerColor: 'b',
      result: '0-1',
      label: counts.whitePieces === 0 ? 'All White Pieces Captured — Black wins' : 'All White Kings Captured — Black wins',
    };
  }
  if (counts.blackPieces === 0 || ((initialHadKings?.b ?? false) && counts.blackKings === 0)) {
    return {
      over: true,
      termination: 'elimination',
      winnerColor: 'w',
      result: '1-0',
      label: counts.blackPieces === 0 ? 'All Black Pieces Captured — White wins' : 'All Black Kings Captured — White wins',
    };
  }

  const legal = generateExperimentalMoves(st);
  if (legal.length === 0) {
    const myKings = st.turn === 'w' ? counts.whiteKings : counts.blackKings;
    if (myKings === 1 && isInCheck(st.board, st.turn)) {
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
      label: 'Draw — No Legal Moves',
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

  return { over: false, termination: null, winnerColor: null, result: null, label: null };
}

function evaluateExperimentalScore(st: ChessState): number {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = st.board[r][c];
      if (!p) continue;
      const base = p.type === 'k' ? 1400 : PIECE_VALUES[p.type];
      const centerDist = Math.abs(3.5 - r) + Math.abs(3.5 - c);
      const advance = p.type === 'p' ? (p.color === 'w' ? (7 - r) * 14 : r * 14) : (7 - centerDist) * 4;
      const val = base + advance;
      score += p.color === 'w' ? val : -val;
    }
  }
  return st.turn === 'w' ? score : -score;
}

function orderExperimentalMoves(st: ChessState, moves: Move[]): Move[] {
  return [...moves].sort((a, b) => {
    const capA = st.board[a.tr][a.tc];
    const capB = st.board[b.tr][b.tc];
    const sA = (capA ? (capA.type === 'k' ? 5000 : PIECE_VALUES[capA.type]) : 0) + (a.promo ? 800 : 0);
    const sB = (capB ? (capB.type === 'k' ? 5000 : PIECE_VALUES[capB.type]) : 0) + (b.promo ? 800 : 0);
    return sB - sA;
  });
}

function alphaBetaExperimental(
  st: ChessState,
  depth: number,
  alpha: number,
  beta: number,
  initialHadKings: { w: boolean; b: boolean }
): number {
  const counts = countPieces(st.board);
  if (counts.whitePieces === 0 || (initialHadKings.w && counts.whiteKings === 0)) {
    return st.turn === 'w' ? -90000 - depth * 20 : 90000 + depth * 20;
  }
  if (counts.blackPieces === 0 || (initialHadKings.b && counts.blackKings === 0)) {
    return st.turn === 'b' ? -90000 - depth * 20 : 90000 + depth * 20;
  }
  if (depth <= 0) return evaluateExperimentalScore(st);

  const moves = orderExperimentalMoves(st, generateExperimentalMoves(st));
  if (moves.length === 0) return 0;

  let best = -Infinity;
  const maxBranch = depth >= 3 ? 28 : 40;
  for (let i = 0; i < Math.min(moves.length, maxBranch); i++) {
    const next = applyExperimentalMove(st, moves[i]);
    const val = -alphaBetaExperimental(next, depth - 1, -beta, -alpha, initialHadKings);
    if (val > best) best = val;
    if (val > alpha) alpha = val;
    if (alpha >= beta) break;
  }
  return best;
}

export function pickExperimentalAiMove(
  st: ChessState,
  botRating: number,
  initialHadKings?: { w: boolean; b: boolean }
): { move: Move | null; uci: string | null; evalCp: number } {
  const counts = countPieces(st.board);
  const hadKings = initialHadKings ?? { w: counts.whiteKings > 0, b: counts.blackKings > 0 };
  const moves = orderExperimentalMoves(st, generateExperimentalMoves(st));
  if (moves.length === 0) return { move: null, uci: null, evalCp: 0 };

  const depth = botRating >= 2700 ? 4 : botRating >= 1800 ? 3 : botRating >= 1000 ? 2 : 1;
  const scored: Array<{ move: Move; score: number }> = [];

  for (const mv of moves.slice(0, 36)) {
    const next = applyExperimentalMove(st, mv);
    const val = -alphaBetaExperimental(next, depth - 1, -Infinity, Infinity, hadKings);
    scored.push({ move: mv, score: val });
  }
  scored.sort((a, b) => b.score - a.score);

  let chosen = scored[0];
  if (botRating < 900 && scored.length > 1 && Math.random() < 0.35) {
    chosen = scored[Math.floor(Math.random() * Math.min(4, scored.length))];
  } else if (botRating < 1500 && scored.length > 1 && Math.random() < 0.14) {
    chosen = scored[Math.floor(Math.random() * Math.min(2, scored.length))];
  }

  return {
    move: chosen.move,
    uci: moveToUci(chosen.move),
    evalCp: Math.round(st.turn === 'w' ? chosen.score : -chosen.score),
  };
}

function fillBackRank(
  board: Board,
  row: number,
  color: Color,
  types: (PieceType | null)[]
) {
  for (let c = 0; c < 8; c++) {
    const t = types[c];
    board[row][c] = t ? { color, type: t } : null;
  }
}

export const CUSTOM_BOARD_PRESETS: CustomBoardPreset[] = [
  {
    id: 'standard',
    name: 'Standard Chess',
    description: 'Traditional 32-piece tournament setup.',
    recommendedMode: 'standard',
    build: () => createInitialChessState(),
  },
  {
    id: 'queen_army_vs_standard',
    name: 'Queen Army vs Standard Army',
    description: 'White commands 7 Queens alongside a King against Black’s classic army.',
    recommendedMode: 'standard',
    build: () => {
      const st = createEmptyChessState();
      fillBackRank(st.board, 0, 'b', ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r']);
      fillBackRank(st.board, 1, 'b', ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p']);
      fillBackRank(st.board, 7, 'w', ['q', 'q', 'q', 'q', 'k', 'q', 'q', 'q']);
      st.castling = { wK: false, wQ: false, bK: true, bQ: true };
      return st;
    },
  },
  {
    id: 'two_queens_each',
    name: 'Two Queens vs Two Queens',
    description: 'Double royal firepower on both sides.',
    recommendedMode: 'standard',
    build: () => {
      const st = createInitialChessState();
      st.board[0][3] = { color: 'b', type: 'q' };
      st.board[0][5] = { color: 'b', type: 'q' };
      st.board[7][3] = { color: 'w', type: 'q' };
      st.board[7][5] = { color: 'w', type: 'q' };
      return st;
    },
  },
  {
    id: 'king_and_pawns',
    name: 'King and Pawns Only',
    description: 'Pure pawn breakthrough & opposition endgame.',
    recommendedMode: 'standard',
    build: () => {
      const st = createEmptyChessState();
      st.board[0][4] = { color: 'b', type: 'k' };
      st.board[7][4] = { color: 'w', type: 'k' };
      fillBackRank(st.board, 1, 'b', ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p']);
      fillBackRank(st.board, 6, 'w', ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p']);
      return st;
    },
  },
  {
    id: 'rooks_only',
    name: 'Rooks Only',
    description: 'Four rooks per side in an open-file artillery duel.',
    recommendedMode: 'experimental',
    build: () => {
      const st = createEmptyChessState();
      fillBackRank(st.board, 0, 'b', ['r', null, 'r', null, null, 'r', null, 'r']);
      fillBackRank(st.board, 7, 'w', ['r', null, 'r', null, null, 'r', null, 'r']);
      return st;
    },
  },
  {
    id: 'knights_only',
    name: 'Knights Only',
    description: 'Cavalry skirmish with eight jumping knights per side.',
    recommendedMode: 'experimental',
    build: () => {
      const st = createEmptyChessState();
      fillBackRank(st.board, 0, 'b', ['n', 'n', 'n', 'n', 'n', 'n', 'n', 'n']);
      fillBackRank(st.board, 7, 'w', ['n', 'n', 'n', 'n', 'n', 'n', 'n', 'n']);
      return st;
    },
  },
  {
    id: 'bishops_only',
    name: 'Bishops Only',
    description: 'Full diagonal sniper battle across light and dark complexes.',
    recommendedMode: 'experimental',
    build: () => {
      const st = createEmptyChessState();
      fillBackRank(st.board, 0, 'b', ['b', 'b', 'b', 'b', 'b', 'b', 'b', 'b']);
      fillBackRank(st.board, 7, 'w', ['b', 'b', 'b', 'b', 'b', 'b', 'b', 'b']);
      return st;
    },
  },
  {
    id: 'pawns_only',
    name: 'Pawns Only',
    description: 'Advance and promote first — eliminate the opposing formation.',
    recommendedMode: 'experimental',
    build: () => {
      const st = createEmptyChessState();
      fillBackRank(st.board, 1, 'b', ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p']);
      fillBackRank(st.board, 6, 'w', ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p']);
      return st;
    },
  },
  {
    id: 'random_army',
    name: 'Random Army',
    description: 'Shuffled back-rank + surprise heavy pieces.',
    recommendedMode: 'standard',
    build: () => {
      const pool: PieceType[] = ['q', 'r', 'r', 'b', 'b', 'n', 'n'];
      const pick = (): PieceType => pool[Math.floor(Math.random() * pool.length)];
      const st = createEmptyChessState();
      const wRow: (PieceType | null)[] = Array.from({ length: 8 }, (_, idx) =>
        idx === 4 ? 'k' : pick()
      );
      const bRow: (PieceType | null)[] = Array.from({ length: 8 }, (_, idx) =>
        idx === 4 ? 'k' : pick()
      );
      fillBackRank(st.board, 7, 'w', wRow);
      fillBackRank(st.board, 0, 'b', bRow);
      fillBackRank(st.board, 6, 'w', ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p']);
      fillBackRank(st.board, 1, 'b', ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p']);
      return st;
    },
  },
  {
    id: 'custom_army',
    name: 'Custom Army',
    description: 'Empty sandbox ready for your custom piece formation.',
    recommendedMode: 'experimental',
    build: () => {
      const st = createEmptyChessState();
      st.board[7][4] = { color: 'w', type: 'k' };
      st.board[0][4] = { color: 'b', type: 'k' };
      return st;
    },
  },
];

export function swapBoardColors(st: ChessState): ChessState {
  const next = cloneChessState(st);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = next.board[r][c];
      if (p) next.board[r][c] = { ...p, color: p.color === 'w' ? 'b' : 'w' };
    }
  }
  return next;
}

export function mirrorBoardVertical(st: ChessState): ChessState {
  const next = cloneChessState(st);
  next.board = st.board
    .slice()
    .reverse()
    .map((row) =>
      row.map((cell): Piece | null =>
        cell ? { type: cell.type, color: cell.color === 'w' ? 'b' : 'w' } : null
      )
    );
  return next;
}
