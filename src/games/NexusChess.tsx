import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Cpu, Flag, Handshake, Palette, RotateCcw, Users } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import {
  applyMove,
  createInitialChessState,
  generateLegalMoves,
  getCapturedAndMaterial,
  getPositionKey,
  isInCheck,
  isInsufficientMaterial,
  pickAiMove,
  toAlgebraic,
  type ChessState,
  type Color,
  type Move,
  type PieceType,
  type PromoType,
} from '../engine/chessEngine';
import type { PlayableGameProps } from './GameProps';

type BoardThemeKey = 'emerald' | 'walnut' | 'cobalt';

const BOARD_THEMES: Record<
  BoardThemeKey,
  { label: string; light: string; dark: string; lastLight: string; lastDark: string }
> = {
  emerald: {
    label: 'Emerald',
    light: '#E2DFD3',
    dark: '#4B6352',
    lastLight: '#F3E58D',
    lastDark: '#9A8B3A',
  },
  walnut: {
    label: 'Walnut',
    light: '#ECD9B9',
    dark: '#9C6B43',
    lastLight: '#F5E47C',
    lastDark: '#BA9B3A',
  },
  cobalt: {
    label: 'Cobalt',
    light: '#DFE6EF',
    dark: '#4F6C94',
    lastLight: '#CFE7A6',
    lastDark: '#6C9476',
  },
};

function ChessPieceSvg({ color, type, className = 'w-[78%] h-[78%]' }: { color: Color; type: PieceType; className?: string }) {
  const fill = color === 'w' ? '#F8FAFC' : '#111827';
  const stroke = color === 'w' ? '#1E293B' : '#CBD5E1';
  const detail = color === 'w' ? '#334155' : '#94A3B8';

  return (
    <svg viewBox="0 0 45 45" className={className} aria-hidden="true">
      {type === 'p' && (
        <path
          d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
          fill={fill}
          stroke={stroke}
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      )}
      {type === 'r' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" />
          <path d="M34 14l-3 3H14l-3-3" />
          <path d="M31 17v12.5H14V17" />
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
          <path d="M11 14h23" fill="none" stroke={detail} strokeWidth="1.1" />
        </g>
      )}
      {type === 'n' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" />
          <circle cx="15" cy="15.5" r="1.2" fill={detail} stroke="none" />
        </g>
      )}
      {type === 'b' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
          <circle cx="22.5" cy="8" r="2.3" />
          <path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none" stroke={detail} strokeWidth="1.4" />
        </g>
      )}
      {type === 'q' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="6" cy="12" r="2.2" />
          <circle cx="14" cy="9" r="2.2" />
          <circle cx="22.5" cy="8" r="2.2" />
          <circle cx="31" cy="9" r="2.2" />
          <circle cx="39" cy="12" r="2.2" />
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-14V25L7 14l2 12z" />
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" />
        </g>
      )}
      {type === 'k' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 11.63V6M20 8h5" fill="none" stroke={stroke} strokeWidth="2" />
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
          <path d="M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" fill="none" stroke={detail} strokeWidth="1.3" />
        </g>
      )}
    </svg>
  );
}

export function NexusChess({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const isOnline = Boolean(multiplayer);
  const myOnlineColor: Color = multiplayer?.mySlot === 2 ? 'b' : 'w';

  const [difficulty, setDifficulty] = useState<'casual' | 'tactical' | 'master'>('tactical');
  const [playMode, setPlayMode] = useState<'ai' | 'local'>('ai');
  const [theme, setTheme] = useState<BoardThemeKey>('emerald');
  const [playerColor, setPlayerColor] = useState<Color>(isOnline ? myOnlineColor : 'w');
  const [gameState, setGameState] = useState<ChessState>(() => createInitialChessState());
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [pendingPromo, setPendingPromo] = useState<Move[] | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [positionCounts, setPositionCounts] = useState<Record<string, number>>(() => {
    const init = createInitialChessState();
    return { [getPositionKey(init)]: 1 };
  });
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
  const posCountsRef = useRef(positionCounts);
  posCountsRef.current = positionCounts;
  const timeoutHandledRef = useRef(false);
  const difficultyRef = useRef(difficulty);
  difficultyRef.current = difficulty;
  const historyRef = useRef(history);
  historyRef.current = history;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;

  const [rematchRequested, setRematchRequested] = useState(false);

  useEffect(() => {
    if (isOnline && multiplayer) {
      setPlayerColor(myOnlineColor);
      setSelected(null);
      setPendingPromo(null);
      setIncomingDrawOffer(false);
      setSentDrawOffer(false);
      setRematchRequested(false);
      setStarted(true);
      timeoutHandledRef.current = false;
      startTimeRef.current = Date.now();

      const snap = multiplayer.latestState as Record<string, unknown> | null | undefined;
      if (
        snap &&
        snap.kind === 'chess_snapshot' &&
        snap.seed === multiplayer.matchSeed &&
        snap.gameState &&
        typeof snap.gameState === 'object'
      ) {
        setGameState(snap.gameState as ChessState);
        setHistory(Array.isArray(snap.history) ? (snap.history as string[]) : []);
        const t = (snap.timers as { w?: number; b?: number } | undefined) || {};
        setTimers({
          w: typeof t.w === 'number' ? t.w : 300,
          b: typeof t.b === 'number' ? t.b : 300,
        });
        setLastMove((snap.lastMove as Move | null) ?? null);
        setPositionCounts(
          snap.positionCounts && typeof snap.positionCounts === 'object'
            ? (snap.positionCounts as Record<string, number>)
            : { [getPositionKey(snap.gameState as ChessState)]: 1 }
        );
        setResult(typeof snap.result === 'string' ? snap.result : null);
      } else {
        const init = createInitialChessState();
        setGameState(init);
        setLastMove(null);
        setHistory([]);
        setPositionCounts({ [getPositionKey(init)]: 1 });
        setTimers({ w: 300, b: 300 });
        setResult(null);
      }
    }
  }, [isOnline, multiplayer?.roomCode, multiplayer?.matchSeed, myOnlineColor]);

  const legalMoves = useMemo(() => generateLegalMoves(gameState), [gameState]);
  const inCheck = useMemo(() => isInCheck(gameState.board, gameState.turn), [gameState]);
  const material = useMemo(() => getCapturedAndMaterial(gameState.board), [gameState.board]);

  const selectedTargets = useMemo(() => {
    if (!selected) return [];
    return legalMoves.filter((m) => m.fr === selected[0] && m.fc === selected[1]);
  }, [legalMoves, selected]);

  function startNewGame(
    color: Color = playerColor,
    diff: 'casual' | 'tactical' | 'master' = difficulty,
    mode: 'ai' | 'local' = playMode
  ) {
    const init = createInitialChessState();
    setPlayMode(mode);
    setPlayerColor(color);
    setDifficulty(diff);
    setGameState(init);
    setSelected(null);
    setLastMove(null);
    setPendingPromo(null);
    setHistory([]);
    setPositionCounts({ [getPositionKey(init)]: 1 });
    setTimers({ w: 300, b: 300 });
    setResult(null);
    setIncomingDrawOffer(false);
    setSentDrawOffer(false);
    setStarted(true);
    timeoutHandledRef.current = false;
    startTimeRef.current = Date.now();
    arcadeAudio.playClick();
  }

  function commitMove(m: Move, st: ChessState, fromRemote = false) {
    const next = applyMove(st, m);
    const notation = toAlgebraic(st, m, next);
    const captured = st.board[m.tr][m.tc];

    if (m.castle) arcadeAudio.playChessCastle();
    else if (captured || m.enPassant) arcadeAudio.playChessCapture();
    else arcadeAudio.playChessMove();

    const posKey = getPositionKey(next);
    const nextPosCounts = {
      ...posCountsRef.current,
      [posKey]: (posCountsRef.current[posKey] || 0) + 1,
    };

    const nextHistory = [...historyRef.current, notation];
    setGameState(next);
    setLastMove(m);
    setSelected(null);
    setPendingPromo(null);
    setIncomingDrawOffer(false);
    setSentDrawOffer(false);
    setPositionCounts(nextPosCounts);
    setHistory(nextHistory);

    if (isOnline && !fromRemote && multiplayer) {
      multiplayer.sendGameEvent({
        kind: 'chess_move',
        move: m,
        timers: timersRef.current,
      });
      multiplayer.sendStateSnapshot({
        kind: 'chess_snapshot',
        seed: multiplayer.matchSeed,
        gameState: next,
        history: nextHistory,
        timers: timersRef.current,
        lastMove: m,
        positionCounts: nextPosCounts,
        result: null,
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
      return;
    }

    if (isInsufficientMaterial(next.board)) {
      setResult('Draw — Insufficient Material');
      onScoreSubmit?.(250, Date.now() - startTimeRef.current);
      if (isOnline && !fromRemote) multiplayer?.reportMatchResult('draw');
      return;
    }

    if (nextPosCounts[posKey] >= 3) {
      setResult('Draw — Threefold Repetition');
      onScoreSubmit?.(250, Date.now() - startTimeRef.current);
      if (isOnline && !fromRemote) multiplayer?.reportMatchResult('draw');
      return;
    }

    if (next.halfmove >= 100) {
      setResult('Draw — 50-Move Rule');
      onScoreSubmit?.(250, Date.now() - startTimeRef.current);
      if (isOnline && !fromRemote) multiplayer?.reportMatchResult('draw');
      return;
    }

    if (oppInCheck) {
      arcadeAudio.playChessCheck();
    }
  }

  const commitMoveRef = useRef(commitMove);
  commitMoveRef.current = commitMove;

  // Subscribe to online Chess events
  useEffect(() => {
    const mp = multiplayerRef.current;
    if (!isOnline || !mp) return;
    const unsub = mp.subscribeGameEvents((_from, _slot, raw) => {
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
          commitMoveRef.current(verified, current, true);
        }
      } else if (ev.kind === 'chess_resign') {
        setResult(`${multiplayerRef.current?.opponent?.username || 'Opponent'} resigned — You Win!`);
        arcadeAudio.playWin();
        onScoreSubmitRef.current?.(900, Date.now() - startTimeRef.current);
      } else if (ev.kind === 'chess_draw_offer') {
        setIncomingDrawOffer(true);
        arcadeAudio.playNotification();
      } else if (ev.kind === 'chess_draw_accept') {
        setResult('Draw Agreed');
        arcadeAudio.playClick();
        onScoreSubmitRef.current?.(250, Date.now() - startTimeRef.current);
      } else if (ev.kind === 'chess_draw_decline') {
        setSentDrawOffer(false);
      }
    });
    return () => unsub();
  }, [isOnline, multiplayer?.roomCode, multiplayer?.matchSeed, myOnlineColor]);

  // Pure clock tick
  useEffect(() => {
    if (!started || result || (paused && !isOnline)) return;
    const id = window.setInterval(() => {
      setTimers((prev) => {
        const turn = stateRef.current.turn;
        const nextVal = Math.max(0, prev[turn] - 1);
        if (nextVal === prev[turn]) return prev;
        return { ...prev, [turn]: nextVal };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [started, result, paused, isOnline]);

  // Separate effect handles timeout side effects cleanly (React 19 concurrent-safe)
  useEffect(() => {
    if (!started || result || timeoutHandledRef.current) return;
    if (timers.w === 0 || timers.b === 0) {
      timeoutHandledRef.current = true;
      const timedOutColor: Color = timers.w === 0 ? 'w' : 'b';
      const winnerColor = timedOutColor === 'w' ? 'Black' : 'White';
      setResult(`Time Out — ${winnerColor} wins!`);
      const iWon = (timedOutColor === 'w' ? 'b' : 'w') === (isOnline ? myOnlineColor : playerColor);
      const mp = multiplayerRef.current;
      if (iWon) {
        arcadeAudio.playWin();
        const pts = isOnline
          ? 1000
          : difficultyRef.current === 'master'
            ? 1200
            : difficultyRef.current === 'tactical'
              ? 750
              : 400;
        onScoreSubmitRef.current?.(pts, Date.now() - startTimeRef.current);
        if (isOnline) mp?.reportMatchResult('win');
      } else {
        arcadeAudio.playGameOver();
        onScoreSubmitRef.current?.(100, Date.now() - startTimeRef.current);
        if (isOnline) mp?.reportMatchResult('loss');
      }
    }
  }, [timers.w, timers.b, started, result, isOnline, myOnlineColor, playerColor]);

  // AI Turn (solo vs AI)
  useEffect(() => {
    if (isOnline || playMode === 'local' || !started || result || paused) return;
    if (gameState.turn !== playerColor) {
      const timer = window.setTimeout(() => {
        const move = pickAiMove(stateRef.current, difficulty);
        if (move) commitMove(move, stateRef.current);
      }, 340);
      return () => clearTimeout(timer);
    }
  }, [isOnline, playMode, started, result, paused, gameState, playerColor, difficulty]);

  function handleSquareClick(r: number, c: number) {
    if (!started || result || pendingPromo || (paused && !isOnline)) return;
    const activeTurnColor = isOnline
      ? myOnlineColor
      : playMode === 'local'
        ? gameState.turn
        : playerColor;
    if (gameState.turn !== activeTurnColor) return;

    const matchingMoves = selectedTargets.filter((m) => m.tr === r && m.tc === c);
    if (matchingMoves.length > 0) {
      if (matchingMoves.length > 1 && matchingMoves[0].promo) {
        setPendingPromo(matchingMoves);
      } else {
        commitMove(matchingMoves[0], gameState);
      }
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
  const activeTheme = BOARD_THEMES[theme];
  const files = 'abcdefgh';

  const topColor: Color = orientationColor === 'w' ? 'b' : 'w';
  const bottomColor: Color = orientationColor;
  const topCaptured = topColor === 'w' ? material.capturedByWhite : material.capturedByBlack;
  const bottomCaptured = bottomColor === 'w' ? material.capturedByWhite : material.capturedByBlack;
  const topAdv = topColor === 'w' ? material.whiteAdvantage : -material.whiteAdvantage;
  const bottomAdv = bottomColor === 'w' ? material.whiteAdvantage : -material.whiteAdvantage;

  return (
    <div className="w-full max-w-[940px] mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
      <div className="w-full max-w-[540px] mx-auto space-y-2">
        {/* Opponent captured material tray */}
        <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[#111827] border border-white/10 min-h-[28px] text-xs">
          <div className="flex items-center gap-0.5 flex-wrap">
            {topCaptured.length === 0 ? (
              <span className="text-[11px] text-slate-500">No captures yet</span>
            ) : (
              topCaptured.map((t, idx) => (
                <ChessPieceSvg key={idx} color={topColor === 'w' ? 'b' : 'w'} type={t} className="w-4 h-4" />
              ))
            )}
            {topAdv > 0 && <span className="ml-1.5 font-mono text-[11px] font-bold text-emerald-400">+{topAdv}</span>}
          </div>
          <span className="text-[11px] font-mono text-slate-400">Move {gameState.fullmove}</span>
        </div>

        {/* Main 8x8 Board */}
        <div className="relative w-full aspect-square rounded-xl overflow-hidden border border-white/15 shadow-2xl bg-[#1E293B]">
          <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
            {rows.map((r, rVisIdx) =>
              cols.map((c, cVisIdx) => {
                const isLight = (r + c) % 2 === 0;
                const piece = gameState.board[r][c];
                const isSel = selected?.[0] === r && selected?.[1] === c;
                const isTarget = selectedTargets.some((m) => m.tr === r && m.tc === c);
                const isLast =
                  lastMove &&
                  ((lastMove.fr === r && lastMove.fc === c) || (lastMove.tr === r && lastMove.tc === c));
                const isKingCheck =
                  inCheck && piece?.type === 'k' && piece.color === gameState.turn;

                let bgColor = isLight ? activeTheme.light : activeTheme.dark;
                if (isLast) bgColor = isLight ? activeTheme.lastLight : activeTheme.lastDark;
                if (isSel) bgColor = '#6366F1';
                if (isKingCheck) bgColor = '#DC2626';

                const showRank = cVisIdx === 0;
                const showFile = rVisIdx === 7;
                const labelColor = isLight ? 'text-slate-700/80' : 'text-slate-200/80';

                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    onClick={() => handleSquareClick(r, c)}
                    style={{ backgroundColor: bgColor }}
                    aria-label={`${files[c]}${8 - r}`}
                    className="relative flex items-center justify-center select-none transition-colors"
                  >
                    {showRank && (
                      <span className={`absolute top-0.5 left-1 font-mono text-[10px] font-bold ${labelColor}`}>
                        {8 - r}
                      </span>
                    )}
                    {showFile && (
                      <span className={`absolute bottom-0.5 right-1 font-mono text-[10px] font-bold ${labelColor}`}>
                        {files[c]}
                      </span>
                    )}

                    {isTarget && !piece && (
                      <span className="h-3.5 w-3.5 rounded-full bg-indigo-950/40 ring-1 ring-white/25" />
                    )}
                    {isTarget && piece && (
                      <span className="absolute inset-1 rounded-full border-[3px] border-indigo-600/85" />
                    )}
                    {piece && !(paused && !isOnline) && (
                      <ChessPieceSvg color={piece.color} type={piece.type} />
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Pawn Promotion Chooser */}
          {pendingPromo && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#090D18]/85 p-4">
              <div className="rounded-xl border border-white/15 bg-[#121827] p-5 text-center shadow-2xl space-y-3">
                <h3 className="font-display text-base font-bold text-white">Promote Pawn To</h3>
                <div className="flex gap-2.5 justify-center">
                  {(['q', 'r', 'b', 'n'] as PromoType[]).map((pt) => {
                    const m = pendingPromo.find((pm) => pm.promo === pt);
                    if (!m) return null;
                    return (
                      <button
                        key={pt}
                        type="button"
                        onClick={() => commitMove(m, gameState)}
                        className="h-14 w-14 rounded-xl border border-white/15 bg-slate-900 hover:border-cyan-400 hover:bg-slate-800 flex items-center justify-center transition-colors"
                        title={`Promote to ${pt.toUpperCase()}`}
                      >
                        <ChessPieceSvg color={gameState.turn} type={pt} className="w-10 h-10" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {!started && !isOnline && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/92 p-6 text-center">
              <h3 className="font-display text-2xl font-bold text-white">NEXUS Chess</h3>
              <p className="mt-1 text-xs text-slate-400">
                5+0 Blitz · Full FIDE Legal Rules (Castling, En Passant, Promotion &amp; Repetition) · AI or Local 2P
              </p>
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
              <p className="mt-1 text-xs text-slate-300">Total half-moves: {history.length}</p>
              <button
                type="button"
                disabled={isOnline && rematchRequested}
                onClick={() => {
                  if (isOnline) {
                    setRematchRequested(true);
                    multiplayer?.requestRematch();
                  } else {
                    startNewGame(playerColor, difficulty, playMode);
                  }
                }}
                className="mt-4 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                {isOnline ? (rematchRequested ? 'Waiting for Opponent...' : 'Rematch') : 'Play Again'}
              </button>
            </div>
          )}
        </div>

        {/* Player captured material tray */}
        <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[#111827] border border-white/10 min-h-[28px] text-xs">
          <div className="flex items-center gap-0.5 flex-wrap">
            {bottomCaptured.length === 0 ? (
              <span className="text-[11px] text-slate-500">Captured pieces appear here</span>
            ) : (
              bottomCaptured.map((t, idx) => (
                <ChessPieceSvg key={idx} color={bottomColor === 'w' ? 'b' : 'w'} type={t} className="w-4 h-4" />
              ))
            )}
            {bottomAdv > 0 && (
              <span className="ml-1.5 font-mono text-[11px] font-bold text-emerald-400">+{bottomAdv}</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Palette className="h-3 w-3 text-slate-400" />
            {(Object.keys(BOARD_THEMES) as BoardThemeKey[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTheme(k)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  theme === k ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                {BOARD_THEMES[k].label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right Control Panel */}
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
          <span
            className={`font-mono text-sm tabular-nums flex items-center gap-1.5 shrink-0 ${
              timers[topColor] <= 30 ? 'text-rose-400' : 'text-white'
            }`}
          >
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            {formatTime(timers[topColor])}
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
                  onScoreSubmit?.(250, Date.now() - startTimeRef.current);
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
          <span
            className={`font-mono text-sm tabular-nums flex items-center gap-1.5 ${
              timers[bottomColor] <= 30 ? 'text-rose-400' : 'text-white'
            }`}
          >
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            {formatTime(timers[bottomColor])}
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
              setResult(isOnline ? 'You Resigned' : 'Resigned — Opponent Wins');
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
