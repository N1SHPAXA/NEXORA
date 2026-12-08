import { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Flag, Clock, Cpu, Handshake, Users } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

type Color = 'w' | 'b';
type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
interface Piece {
  color: Color;
  type: PieceType;
}
type Board = (Piece | null)[][];

interface Move {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
  promo?: PieceType;
  enPassant?: boolean;
  castle?: 'K' | 'Q';
}

interface GameState {
  board: Board;
  turn: Color;
  castling: { wK: boolean; wQ: boolean; bK: boolean; bQ: boolean };
  epSquare: [number, number] | null;
  halfmove: number;
}

const PIECE_UNICODE: Record<Color, Record<PieceType, string>> = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

const PIECE_VALUES: Record<PieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

const PST_PAWN = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [50, 50, 50, 50, 50, 50, 50, 50],
  [10, 10, 20, 30, 30, 20, 10, 10],
  [5, 5, 10, 25, 25, 10, 5, 5],
  [0, 0, 0, 20, 20, 0, 0, 0],
  [5, -5, -10, 0, 0, -10, -5, 5],
  [5, 10, 10, -20, -20, 10, 10, 5],
  [0, 0, 0, 0, 0, 0, 0, 0],
];

const PST_KNIGHT = [
  [-50, -40, -30, -30, -30, -30, -40, -50],
  [-40, -20, 0, 0, 0, 0, -20, -40],
  [-30, 0, 10, 15, 15, 10, 0, -30],
  [-30, 5, 15, 20, 20, 15, 5, -30],
  [-30, 0, 15, 20, 20, 15, 0, -30],
  [-30, 5, 10, 15, 15, 10, 5, -30],
  [-40, -20, 0, 5, 5, 0, -20, -40],
  [-50, -40, -30, -30, -30, -30, -40, -50],
];

function createInitialState(): GameState {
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
  };
}

function cloneState(st: GameState): GameState {
  return {
    board: st.board.map((row) => row.map((cell) => (cell ? { ...cell } : null))),
    turn: st.turn,
    castling: { ...st.castling },
    epSquare: st.epSquare ? [st.epSquare[0], st.epSquare[1]] : null,
    halfmove: st.halfmove,
  };
}

function isSquareAttacked(board: Board, r: number, c: number, byColor: Color): boolean {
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

function findKing(board: Board, color: Color): [number, number] | null {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'k') return [r, c];
    }
  }
  return null;
}

function isInCheck(board: Board, color: Color): boolean {
  const k = findKing(board, color);
  if (!k) return false;
  return isSquareAttacked(board, k[0], k[1], color === 'w' ? 'b' : 'w');
}

function applyMove(st: GameState, m: Move): GameState {
  const next = cloneState(st);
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

  next.halfmove = piece.type === 'p' || captured ? 0 : st.halfmove + 1;
  next.turn = st.turn === 'w' ? 'b' : 'w';
  return next;
}

function generateLegalMoves(st: GameState): Move[] {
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
            pseudo.push({ fr: r, fc: c, tr: r1, tc: c, promo: 'q' });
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
              pseudo.push({ fr: r, fc: c, tr: r1, tc: nc, promo: 'q' });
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

function evaluateBoard(st: GameState): number {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = st.board[r][c];
      if (!p) continue;
      let val = PIECE_VALUES[p.type];
      const pstR = p.color === 'w' ? r : 7 - r;
      if (p.type === 'p') val += PST_PAWN[pstR][c];
      else if (p.type === 'n') val += PST_KNIGHT[pstR][c];
      score += p.color === 'w' ? val : -val;
    }
  }
  return score;
}

function orderMoves(st: GameState, moves: Move[]): Move[] {
  return [...moves].sort((a, b) => {
    const capA = st.board[a.tr][a.tc] ? PIECE_VALUES[st.board[a.tr][a.tc]!.type] : 0;
    const capB = st.board[b.tr][b.tc] ? PIECE_VALUES[st.board[b.tr][b.tc]!.type] : 0;
    return capB - capA;
  });
}

function minimax(st: GameState, depth: number, alpha: number, beta: number, maximizing: boolean): number {
  const moves = generateLegalMoves(st);
  if (moves.length === 0) {
    if (isInCheck(st.board, st.turn)) {
      return maximizing ? -50000 - depth : 50000 + depth;
    }
    return 0;
  }
  if (depth === 0) return evaluateBoard(st);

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

function pickAiMove(st: GameState, level: 'casual' | 'tactical' | 'master'): Move | null {
  const moves = generateLegalMoves(st);
  if (moves.length === 0) return null;
  if (level === 'casual') {
    const captures = moves.filter((m) => st.board[m.tr][m.tc]);
    if (captures.length > 0 && Math.random() < 0.7) {
      return captures[Math.floor(Math.random() * captures.length)];
    }
    return moves[Math.floor(Math.random() * moves.length)];
  }
  const depth = level === 'tactical' ? 2 : 3;
  const maximizing = st.turn === 'w';
  let bestMove = moves[0];
  let bestVal = maximizing ? -Infinity : Infinity;
  for (const m of orderMoves(st, moves)) {
    const val = minimax(applyMove(st, m), depth - 1, -Infinity, Infinity, !maximizing);
    if ((maximizing && val > bestVal) || (!maximizing && val < bestVal)) {
      bestVal = val;
      bestMove = m;
    }
  }
  return bestMove;
}

function toAlgebraic(st: GameState, m: Move, next: GameState): string {
  if (m.castle === 'K') return 'O-O';
  if (m.castle === 'Q') return 'O-O-O';
  const files = 'abcdefgh';
  const piece = st.board[m.fr][m.fc]!;
  const capture = Boolean(st.board[m.tr][m.tc] || m.enPassant);
  const pChar = piece.type === 'p' ? (capture ? files[m.fc] : '') : piece.type.toUpperCase();
  const dest = `${files[m.tc]}${8 - m.tr}`;
  const promo = m.promo ? `=${m.promo.toUpperCase()}` : '';
  const oppMoves = generateLegalMoves(next);
  const inChk = isInCheck(next.board, next.turn);
  const suffix = oppMoves.length === 0 && inChk ? '#' : inChk ? '+' : '';
  return `${pChar}${capture ? 'x' : ''}${dest}${promo}${suffix}`;
}

export function NexusChess({ onScoreSubmit, multiplayer }: PlayableGameProps) {
  const isOnline = Boolean(multiplayer);
  const myOnlineColor: Color = multiplayer?.mySlot === 2 ? 'b' : 'w';

  const [difficulty, setDifficulty] = useState<'casual' | 'tactical' | 'master'>('tactical');
  const [playMode, setPlayMode] = useState<'ai' | 'local'>('ai');
  const [playerColor, setPlayerColor] = useState<Color>(isOnline ? myOnlineColor : 'w');
  const [gameState, setGameState] = useState<GameState>(() => createInitialState());
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [timers, setTimers] = useState({ w: 300, b: 300 });
  const [result, setResult] = useState<string | null>(null);
  const [started, setStarted] = useState(isOnline);
  const [incomingDrawOffer, setIncomingDrawOffer] = useState(false);
  const [sentDrawOffer, setSentDrawOffer] = useState(false);

  const startTimeRef = useRef(Date.now());
  const stateRef = useRef(gameState);
  stateRef.current = gameState;
  const timersRef = useRef(timers);
  timersRef.current = timers;

  useEffect(() => {
    if (isOnline) {
      setPlayerColor(myOnlineColor);
      setGameState(createInitialState());
      setSelected(null);
      setLastMove(null);
      setHistory([]);
      setTimers({ w: 300, b: 300 });
      setResult(null);
      setIncomingDrawOffer(false);
      setSentDrawOffer(false);
      setStarted(true);
      startTimeRef.current = Date.now();
    }
  }, [isOnline, multiplayer?.roomCode, multiplayer?.matchSeed, myOnlineColor]);

  const legalMoves = useMemo(() => generateLegalMoves(gameState), [gameState]);
  const inCheck = useMemo(() => isInCheck(gameState.board, gameState.turn), [gameState]);

  const selectedTargets = useMemo(() => {
    if (!selected) return [];
    return legalMoves.filter((m) => m.fr === selected[0] && m.fc === selected[1]);
  }, [legalMoves, selected]);

  function startNewGame(
    color: Color = playerColor,
    diff: 'casual' | 'tactical' | 'master' = difficulty,
    mode: 'ai' | 'local' = playMode
  ) {
    setPlayMode(mode);
    setPlayerColor(color);
    setDifficulty(diff);
    setGameState(createInitialState());
    setSelected(null);
    setLastMove(null);
    setHistory([]);
    setTimers({ w: 300, b: 300 });
    setResult(null);
    setIncomingDrawOffer(false);
    setSentDrawOffer(false);
    setStarted(true);
    startTimeRef.current = Date.now();
    arcadeAudio.playClick();
  }

  function commitMove(m: Move, st: GameState, fromRemote = false) {
    const next = applyMove(st, m);
    const notation = toAlgebraic(st, m, next);
    const captured = st.board[m.tr][m.tc];

    if (m.castle) arcadeAudio.playChessCastle();
    else if (captured || m.enPassant) arcadeAudio.playChessCapture();
    else arcadeAudio.playChessMove();

    setGameState(next);
    setLastMove(m);
    setSelected(null);
    setIncomingDrawOffer(false);
    setSentDrawOffer(false);
    setHistory((prev) => [...prev, notation]);

    if (isOnline && !fromRemote) {
      multiplayer?.sendGameEvent({
        kind: 'chess_move',
        move: m,
        timers: timersRef.current,
      });
    }

    const nextMoves = generateLegalMoves(next);
    const oppInCheck = isInCheck(next.board, next.turn);

    if (nextMoves.length === 0) {
      if (oppInCheck) {
        const winnerColor = next.turn === 'w' ? 'Black' : 'White';
        setResult(`Checkmate — ${winnerColor} wins!`);
        const iWon = (next.turn === 'w' ? 'b' : 'w') === (isOnline ? myOnlineColor : playerColor);
        if (iWon) {
          arcadeAudio.playWin();
          const pts = isOnline ? 1000 : difficulty === 'master' ? 1200 : difficulty === 'tactical' ? 750 : 400;
          onScoreSubmit?.(pts, Date.now() - startTimeRef.current);
          if (isOnline && !fromRemote) multiplayer?.reportMatchResult('win');
        } else {
          arcadeAudio.playGameOver();
          onScoreSubmit?.(100, Date.now() - startTimeRef.current);
          if (isOnline && !fromRemote) multiplayer?.reportMatchResult('loss');
        }
      } else {
        setResult('Stalemate — Draw');
        onScoreSubmit?.(250, Date.now() - startTimeRef.current);
        if (isOnline && !fromRemote) multiplayer?.reportMatchResult('draw');
      }
    } else if (oppInCheck) {
      arcadeAudio.playChessCheck();
    } else if (next.halfmove >= 100) {
      setResult('Draw (50-move rule)');
      if (isOnline && !fromRemote) multiplayer?.reportMatchResult('draw');
    }
  }

  // Subscribe to online Chess events
  useEffect(() => {
    if (!isOnline || !multiplayer) return;
    const unsub = multiplayer.subscribeGameEvents((_from, _slot, raw) => {
      const ev = raw as Record<string, unknown>;
      if (!ev || typeof ev !== 'object') return;
      if (ev.kind === 'chess_move' && ev.move) {
        const remoteMove = ev.move as Move;
        const current = stateRef.current;
        const legal = generateLegalMoves(current);
        const verified = legal.find(
          (lm) =>
            lm.fr === remoteMove.fr &&
            lm.fc === remoteMove.fc &&
            lm.tr === remoteMove.tr &&
            lm.tc === remoteMove.tc &&
            (lm.promo || '') === (remoteMove.promo || '')
        );
        if (verified) {
          if (ev.timers && typeof ev.timers === 'object') {
            const t = ev.timers as { w?: number; b?: number };
            if (typeof t.w === 'number' && typeof t.b === 'number') {
              setTimers({ w: t.w, b: t.b });
            }
          }
          commitMove(verified, current, true);
        }
      } else if (ev.kind === 'chess_resign') {
        setResult(`${multiplayer.opponent?.username || 'Opponent'} resigned — You Win!`);
        arcadeAudio.playWin();
        onScoreSubmit?.(900, Date.now() - startTimeRef.current);
      } else if (ev.kind === 'chess_draw_offer') {
        setIncomingDrawOffer(true);
        arcadeAudio.playNotification();
      } else if (ev.kind === 'chess_draw_accept') {
        setResult('Draw Agreed');
        arcadeAudio.playClick();
      } else if (ev.kind === 'chess_draw_decline') {
        setSentDrawOffer(false);
      } else if (ev.kind === 'chess_rematch') {
        startNewGame(myOnlineColor, difficulty, 'ai');
      }
    });
    return () => unsub();
  }, [isOnline, multiplayer, myOnlineColor]);

  // Clock tick
  useEffect(() => {
    if (!started || result) return;
    const id = window.setInterval(() => {
      setTimers((prev) => {
        const nextVal = Math.max(0, prev[gameState.turn] - 1);
        if (nextVal === 0) {
          const winnerColor = gameState.turn === 'w' ? 'Black' : 'White';
          setResult(`Time Out — ${winnerColor} wins!`);
          const iWon = (gameState.turn === 'w' ? 'b' : 'w') === (isOnline ? myOnlineColor : playerColor);
          if (iWon) {
            arcadeAudio.playWin();
            if (isOnline) multiplayer?.reportMatchResult('win');
          } else {
            arcadeAudio.playGameOver();
            if (isOnline) multiplayer?.reportMatchResult('loss');
          }
        }
        return { ...prev, [gameState.turn]: nextVal };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [started, result, gameState.turn, isOnline, myOnlineColor, playerColor]);

  // AI Turn (only in solo vs AI)
  useEffect(() => {
    if (isOnline || playMode === 'local' || !started || result) return;
    if (gameState.turn !== playerColor) {
      const timer = window.setTimeout(() => {
        const move = pickAiMove(gameState, difficulty);
        if (move) commitMove(move, gameState);
      }, 380);
      return () => clearTimeout(timer);
    }
  }, [isOnline, playMode, started, result, gameState, playerColor, difficulty]);

  function handleSquareClick(r: number, c: number) {
    if (!started || result) return;
    const activeTurnColor = isOnline
      ? myOnlineColor
      : playMode === 'local'
        ? gameState.turn
        : playerColor;
    if (gameState.turn !== activeTurnColor) return;

    const match = selectedTargets.find((m) => m.tr === r && m.tc === c);
    if (match) {
      commitMove(match, gameState);
      return;
    }
    const piece = gameState.board[r][c];
    if (piece && piece.color === activeTurnColor) {
      arcadeAudio.playClick();
      setSelected([r, c]);
    } else {
      setSelected(null);
    }
  }

  function formatTime(sec: number) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  const orientationColor = isOnline ? myOnlineColor : playerColor;
  const rows = orientationColor === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const cols = orientationColor === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

  return (
    <div className="w-full max-w-[920px] mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-5 items-start">
      <div className="relative w-full max-w-[540px] mx-auto aspect-square rounded-xl overflow-hidden border border-white/10 shadow-2xl bg-[#1E293B]">
        <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
          {rows.map((r) =>
            cols.map((c) => {
              const isLight = (r + c) % 2 === 0;
              const piece = gameState.board[r][c];
              const isSel = selected?.[0] === r && selected?.[1] === c;
              const isTarget = selectedTargets.some((m) => m.tr === r && m.tc === c);
              const isLast =
                lastMove &&
                ((lastMove.fr === r && lastMove.fc === c) || (lastMove.tr === r && lastMove.tc === c));
              const isKingCheck =
                inCheck && piece?.type === 'k' && piece.color === gameState.turn;

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onClick={() => handleSquareClick(r, c)}
                  className={`relative flex items-center justify-center select-none transition-colors ${
                    isKingCheck
                      ? 'bg-red-600/80'
                      : isSel
                        ? 'bg-indigo-500/80'
                        : isLast
                          ? isLight
                            ? 'bg-amber-200/80'
                            : 'bg-amber-700/70'
                          : isLight
                            ? 'bg-[#E2DFD3]'
                            : 'bg-[#4B6352]'
                  }`}
                >
                  {isTarget && !piece && (
                    <span className="h-3.5 w-3.5 rounded-full bg-indigo-950/35" />
                  )}
                  {isTarget && piece && (
                    <span className="absolute inset-1 rounded-full border-[3px] border-indigo-600/75" />
                  )}
                  {piece && (
                    <span
                      className={`text-[clamp(1.6rem,4.5vw,2.75rem)] leading-none ${
                        piece.color === 'w'
                          ? 'text-white drop-shadow-[0_2px_2px_rgba(0,0,0,0.65)]'
                          : 'text-[#111827] drop-shadow-[0_1px_1px_rgba(255,255,255,0.25)]'
                      }`}
                    >
                      {PIECE_UNICODE[piece.color][piece.type]}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {!started && !isOnline && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/92 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">NEXUS Chess</h3>
            <p className="mt-1 text-xs text-slate-400">5+0 Blitz · Full Legal Rules · AI or Pass &amp; Play</p>
            <div className="mt-4 flex gap-2">
              {(['casual', 'tactical', 'master'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDifficulty(d)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize border ${
                    difficulty === d
                      ? 'border-indigo-400 bg-indigo-500/20 text-white'
                      : 'border-white/15 bg-white/5 text-slate-300'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => startNewGame('w', difficulty, 'ai')}
                className="rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
              >
                Play White vs AI
              </button>
              <button
                type="button"
                onClick={() => startNewGame('b', difficulty, 'ai')}
                className="rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
              >
                Play Black vs AI
              </button>
              <button
                type="button"
                onClick={() => startNewGame('w', difficulty, 'local')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-4 py-2.5 text-sm font-semibold text-cyan-200 hover:bg-cyan-500/25"
              >
                <Users className="h-4 w-4" />
                2P Local Board
              </button>
            </div>
          </div>
        )}

        {result && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">{result}</h3>
            <p className="mt-1 text-xs text-slate-300">Total moves: {history.length}</p>
            <button
              type="button"
              onClick={() => {
                if (isOnline) {
                  multiplayer?.sendGameEvent({ kind: 'chess_rematch' });
                  startNewGame(myOnlineColor, difficulty, 'ai');
                } else {
                  startNewGame(playerColor, difficulty, playMode);
                }
              }}
              className="mt-4 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
            >
              {isOnline ? 'Rematch' : 'Play Again'}
            </button>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-white/10 bg-[#111827] p-4 space-y-4">
        <div className="flex items-center justify-between text-xs font-semibold">
          <div className="flex items-center gap-2 text-slate-200 min-w-0">
            {isOnline ? (
              <>
                <Users className="h-4 w-4 text-amber-400 shrink-0" />
                <span className="truncate">
                  {multiplayer?.opponent?.username || 'Opponent'} ({myOnlineColor === 'w' ? 'Black' : 'White'})
                </span>
              </>
            ) : (
              <>
                <Cpu className="h-4 w-4 text-amber-400 shrink-0" />
                <span>{playMode === 'local' ? 'Player 2' : `AI (${difficulty})`}</span>
              </>
            )}
          </div>
          <span className="font-mono text-sm tabular-nums text-white flex items-center gap-1.5 shrink-0">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            {formatTime(orientationColor === 'w' ? timers.b : timers.w)}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-white/10 bg-[#0B0F19] px-3 py-2 text-xs">
          <span className="text-slate-400">Turn</span>
          <span className="font-semibold text-white">
            {gameState.turn === 'w' ? 'White' : 'Black'}
            {isOnline && gameState.turn === myOnlineColor ? ' (Your Turn)' : ''}
            {inCheck ? ' · CHECK' : ''}
          </span>
        </div>

        {incomingDrawOffer && !result && (
          <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-2.5 space-y-2">
            <p className="text-xs font-semibold text-amber-200">Opponent offered a draw.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setIncomingDrawOffer(false);
                  setResult('Draw Agreed');
                  multiplayer?.sendGameEvent({ kind: 'chess_draw_accept' });
                  multiplayer?.reportMatchResult('draw');
                }}
                className="flex-1 rounded bg-emerald-500 text-slate-950 font-bold py-1 text-xs"
              >
                Accept
              </button>
              <button
                type="button"
                onClick={() => {
                  setIncomingDrawOffer(false);
                  multiplayer?.sendGameEvent({ kind: 'chess_draw_decline' });
                }}
                className="flex-1 rounded bg-white/10 text-white py-1 text-xs"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        <div>
          <p className="text-xs font-semibold text-slate-400 mb-2">Move History</p>
          <div className="h-48 overflow-y-auto rounded-lg border border-white/5 bg-[#0B0F19] p-2.5 font-mono text-xs text-slate-300 space-y-1">
            {history.length === 0 ? (
              <p className="text-slate-500">No moves yet.</p>
            ) : (
              Array.from({ length: Math.ceil(history.length / 2) }).map((_, idx) => (
                <div key={idx} className="grid grid-cols-[28px_1fr_1fr] gap-2 tabular-nums">
                  <span className="text-slate-500">{idx + 1}.</span>
                  <span>{history[idx * 2]}</span>
                  <span className="text-slate-400">{history[idx * 2 + 1] || ''}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs font-semibold">
          <span className="text-sky-400">
            You ({orientationColor === 'w' ? 'White' : 'Black'})
          </span>
          <span className="font-mono text-sm tabular-nums text-white flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            {formatTime(timers[orientationColor])}
          </span>
        </div>

        <div className="flex gap-2 pt-1">
          {isOnline ? (
            <button
              type="button"
              disabled={!started || Boolean(result) || sentDrawOffer}
              onClick={() => {
                setSentDrawOffer(true);
                multiplayer?.sendGameEvent({ kind: 'chess_draw_offer' });
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 py-2 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-45"
            >
              <Handshake className="h-3.5 w-3.5" />
              <span>{sentDrawOffer ? 'Draw Sent' : 'Offer Draw'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => startNewGame(playerColor, difficulty, playMode)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 py-2 text-xs font-semibold text-white hover:bg-white/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>New</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (!started || result) return;
              setResult(isOnline ? 'You Resigned' : 'Resigned — AI Wins');
              arcadeAudio.playGameOver();
              if (isOnline) {
                multiplayer?.sendGameEvent({ kind: 'chess_resign' });
                multiplayer?.reportMatchResult('loss');
              }
            }}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
          >
            <Flag className="h-3.5 w-3.5" />
            <span>Resign</span>
          </button>
        </div>
      </div>
    </div>
  );
}
