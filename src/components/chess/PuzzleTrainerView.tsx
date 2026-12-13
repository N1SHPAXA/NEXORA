import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Eye,
  Flame,
  Lightbulb,
  Puzzle,
  RotateCcw,
  Sparkles,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  applyMove,
  fenToState,
  generateLegalMoves,
  moveToUci,
  parseUciMove,
  toAlgebraic,
  type ChessState,
  type Move,
} from '../../engine/chessEngine';
import { arcadeAudio } from '../../engine/arcadeAudio';
import { stockfishService } from '../../engine/stockfishService';
import { CHESS_PUZZLES, PUZZLE_THEMES, getDailyPuzzle, type ChessPuzzle } from '../../data/chessPuzzles';
import { apiRequest } from '../../services/api';
import {
  canSideExecuteAutonomous,
  disconnectBoardController,
  doesControlledSideMatchTurn,
  formatControlledSideLabel,
  registerBoardCleanup,
  setAutonomousActivityStatus,
  setAutonomousSpeedMs,
  useAutonomousBoardControl,
} from '../../services/autonomousBoardController';
import { useChessPreferences } from '../../services/chessPreferences';
import { AutonomousControlBar } from '../AutonomousControlBar';
import { ChessBoardView, type BoardArrow } from './ChessBoardView';
import { useToast } from '../ToastContext';
import type { UserProfile } from '../../types';

interface Props {
  user: UserProfile | null;
  onOpenAuth: () => void;
}

interface PuzzleStatus {
  puzzle_rating: number;
  puzzle_streak: number;
  best_puzzle_streak: number;
  solvedIds: string[];
  dailySolvedToday: boolean;
  dailyPuzzleDate: string;
}

export function PuzzleTrainerView({ user, onOpenAuth }: Props) {
  const { pushToast } = useToast();
  const prefs = useChessPreferences();
  const autoCtrl = useAutonomousBoardControl();
  const daily = useMemo(() => getDailyPuzzle(), []);

  const [mode, setMode] = useState<'daily' | 'queue'>('daily');
  const [selectedTheme, setSelectedTheme] = useState<string>('All');
  const [puzzleSpeedMs, setPuzzleSpeedMs] = useState<number>(500);
  const [status, setStatus] = useState<PuzzleStatus>({
    puzzle_rating: 1200,
    puzzle_streak: 0,
    best_puzzle_streak: 0,
    solvedIds: [],
    dailySolvedToday: false,
    dailyPuzzleDate: daily.dateStr,
  });

  const [activePuzzle, setActivePuzzle] = useState<ChessPuzzle>(daily.puzzle);
  const [boardState, setBoardState] = useState<ChessState>(() => fenToState(daily.puzzle.fen)!);
  const [stepIdx, setStepIdx] = useState(0);
  const [selectedSq, setSelectedSq] = useState<[number, number] | null>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [pendingPromo, setPendingPromo] = useState<Move[] | null>(null);
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [usedHint, setUsedHint] = useState(false);
  const [failedOnce, setFailedOnce] = useState(false);
  const [solvedState, setSolvedState] = useState<'playing' | 'solved' | 'wrong'>('playing');
  const [lastDelta, setLastDelta] = useState<number | null>(null);
  const [solutionPreviewing, setSolutionPreviewing] = useState(false);

  const replyTimerRef = useRef<number | null>(null);
  const solutionTimersRef = useRef<number[]>([]);
  const autoTurnSeqRef = useRef<number>(0);
  const puzzleSpeedMsRef = useRef<number>(puzzleSpeedMs);
  puzzleSpeedMsRef.current = puzzleSpeedMs;
  const activePuzzleIdRef = useRef<string>(activePuzzle.id);
  activePuzzleIdRef.current = activePuzzle.id;
  const activePuzzleWaitRef = useRef<{
    startedAtMs: number;
    timerId: number | null;
    resolved: boolean;
    resolve: () => void;
  } | null>(null);

  function clearSolutionTimers() {
    for (const id of solutionTimersRef.current) {
      window.clearTimeout(id);
    }
    solutionTimersRef.current = [];
  }

  function handleSelectPuzzleSpeed(ms: number) {
    setPuzzleSpeedMs(ms);
    puzzleSpeedMsRef.current = ms;
    setAutonomousSpeedMs(ms);

    const pending = activePuzzleWaitRef.current;
    if (pending && !pending.resolved) {
      const elapsed = Math.max(0, Date.now() - pending.startedAtMs);
      const remaining = Math.max(0, ms - elapsed);
      if (pending.timerId !== null) {
        window.clearTimeout(pending.timerId);
      }
      pending.timerId = window.setTimeout(() => {
        if (!pending.resolved) {
          pending.resolved = true;
          pending.timerId = null;
          if (activePuzzleWaitRef.current === pending) {
            activePuzzleWaitRef.current = null;
          }
          pending.resolve();
        }
      }, remaining);
    }
  }

  useEffect(() => {
    let cancelled = false;
    apiRequest<PuzzleStatus>(`/api/chess/puzzles/status?dailyId=${encodeURIComponent(daily.puzzle.id)}`)
      .then((res) => {
        if (!cancelled) setStatus(res);
      })
      .catch(() => {
        // ignore guest/offline fallback
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, daily.puzzle.id]);

  useEffect(() => {
    const unregister = registerBoardCleanup('nexus-puzzles', () => {
      autoTurnSeqRef.current += 1;
      if (activePuzzleWaitRef.current?.timerId != null) {
        window.clearTimeout(activePuzzleWaitRef.current.timerId);
        activePuzzleWaitRef.current = null;
      }
      stockfishService.stopActiveSearch();
      setSelectedSq(null);
      setPendingPromo(null);
    });
    return () => {
      unregister();
      if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
      if (activePuzzleWaitRef.current?.timerId != null) {
        window.clearTimeout(activePuzzleWaitRef.current.timerId);
        activePuzzleWaitRef.current = null;
      }
      clearSolutionTimers();
      disconnectBoardController('nexus-puzzles', 'Left Puzzle Trainer');
    };
  }, []);

  useEffect(() => {
    if (solvedState === 'solved') {
      disconnectBoardController('nexus-puzzles', 'Puzzle solved');
    }
  }, [solvedState]);

  function loadPuzzle(puz: ChessPuzzle) {
    autoTurnSeqRef.current += 1;
    if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
    if (activePuzzleWaitRef.current?.timerId != null) {
      window.clearTimeout(activePuzzleWaitRef.current.timerId);
      activePuzzleWaitRef.current = null;
    }
    clearSolutionTimers();
    disconnectBoardController('nexus-puzzles', 'Loaded new puzzle');
    setActivePuzzle(puz);
    setBoardState(fenToState(puz.fen)!);
    setStepIdx(0);
    setSelectedSq(null);
    setLastMove(null);
    setPendingPromo(null);
    setHintArrow(null);
    setUsedHint(false);
    setFailedOnce(false);
    setSolvedState('playing');
    setLastDelta(null);
    setSolutionPreviewing(false);
  }

  function pickNextQueuePuzzle(themeFilter: string = selectedTheme, excludeId?: string) {
    const pool = CHESS_PUZZLES.filter((p) => {
      if (excludeId && p.id === excludeId) return false;
      if (themeFilter !== 'All' && !p.themes.includes(themeFilter)) return false;
      return true;
    });
    const candidates = pool.length > 0 ? pool : CHESS_PUZZLES;
    const unsolved = candidates.filter((p) => !status.solvedIds.includes(p.id));
    const source = unsolved.length > 0 ? unsolved : candidates;
    // Pick closest to user's puzzle rating with slight variety
    const sorted = [...source].sort(
      (a, b) => Math.abs(a.rating - status.puzzle_rating) - Math.abs(b.rating - status.puzzle_rating)
    );
    const topSlice = sorted.slice(0, Math.min(4, sorted.length));
    const chosen = topSlice[Math.floor(Math.random() * topSlice.length)] || sorted[0];
    if (chosen) loadPuzzle(chosen);
  }

  async function submitPuzzleAttempt(didSolve: boolean, hinted: boolean) {
    if (!user) return;
    try {
      const res = await apiRequest<{
        puzzle_rating: number;
        delta: number;
        puzzle_streak: number;
        best_puzzle_streak: number;
      }>('/api/chess/puzzles/attempt', {
        method: 'POST',
        body: JSON.stringify({
          puzzleId: activePuzzle.id,
          puzzleRating: activePuzzle.rating,
          solved: didSolve,
          usedHint: hinted,
        }),
      });
      setLastDelta(res.delta);
      setStatus((prev) => ({
        ...prev,
        puzzle_rating: res.puzzle_rating,
        puzzle_streak: res.puzzle_streak,
        best_puzzle_streak: res.best_puzzle_streak,
        solvedIds: didSolve && !prev.solvedIds.includes(activePuzzle.id)
          ? [...prev.solvedIds, activePuzzle.id]
          : prev.solvedIds,
        dailySolvedToday:
          didSolve && activePuzzle.id === daily.puzzle.id ? true : prev.dailySolvedToday,
      }));
    } catch {
      // ignore non-blocking rating error
    }
  }

  const legalMoves = useMemo(() => generateLegalMoves(boardState), [boardState]);
  const selectedTargets = useMemo(() => {
    if (!selectedSq || solvedState === 'solved' || solutionPreviewing) return [];
    return legalMoves.filter((m) => m.fr === selectedSq[0] && m.fc === selectedSq[1]);
  }, [legalMoves, selectedSq, solvedState, solutionPreviewing]);

  function attemptMove(m: Move) {
    if (solvedState === 'solved' || solutionPreviewing) return;
    const expectedUci = activePuzzle.movesUci[stepIdx];
    const playedUci = moveToUci(m);

    if (playedUci !== expectedUci) {
      if (prefs.soundEffects) arcadeAudio.playGameOver();
      setSolvedState('wrong');
      setSelectedSq(null);
      setPendingPromo(null);
      if (!failedOnce) {
        setFailedOnce(true);
        void submitPuzzleAttempt(false, usedHint);
      }
      pushToast('Not the winning tactical move. Try again or use Hint.', 'error');
      return;
    }

    const next = applyMove(boardState, m);
    const san = toAlgebraic(boardState, m, next);
    if (prefs.soundEffects) {
      if (san.includes('+')) arcadeAudio.playChessCheck();
      else if (san.includes('x')) arcadeAudio.playChessCapture();
      else arcadeAudio.playChessMove();
    }

    setBoardState(next);
    setLastMove(m);
    setSelectedSq(null);
    setPendingPromo(null);
    setHintArrow(null);
    setSolvedState('playing');

    const nextIdx = stepIdx + 1;
    if (nextIdx >= activePuzzle.movesUci.length) {
      setStepIdx(nextIdx);
      setSolvedState('solved');
      if (prefs.soundEffects) arcadeAudio.playWin();
      if (!failedOnce) {
        void submitPuzzleAttempt(true, usedHint);
      }
      return;
    }

    // Opponent forced reply at nextIdx
    setStepIdx(nextIdx);
    const expectedPuzzleId = activePuzzle.id;
    const oppUci = activePuzzle.movesUci[nextIdx];
    if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
    const replyDelayMs = Math.min(340, Math.max(70, Math.round(puzzleSpeedMsRef.current * 0.65)));
    replyTimerRef.current = window.setTimeout(() => {
      replyTimerRef.current = null;
      if (activePuzzleIdRef.current !== expectedPuzzleId) return;
      const oppMove = parseUciMove(next, oppUci);
      if (!oppMove) return;
      const afterOpp = applyMove(next, oppMove);
      if (prefs.soundEffects) arcadeAudio.playChessMove();
      setBoardState(afterOpp);
      setLastMove(oppMove);
      setStepIdx(nextIdx + 1);
    }, replyDelayMs);
  }

  const isSystemControllingPuzzle =
    autoCtrl.permission === 'granted' &&
    autoCtrl.activeBoardId === 'nexus-puzzles' &&
    autoCtrl.controlState === 'SYSTEM_CONTROL';

  const isPuzzleTurnAuthorized =
    isSystemControllingPuzzle &&
    doesControlledSideMatchTurn(autoCtrl.controlledSide, boardState.turn);

  const attemptMoveRef = useRef(attemptMove);
  attemptMoveRef.current = attemptMove;

  useEffect(() => {
    if (isSystemControllingPuzzle && solvedState === 'wrong') {
      setSolvedState('playing');
    }
  }, [isSystemControllingPuzzle, solvedState]);

  useEffect(() => {
    if (
      isSystemControllingPuzzle &&
      solvedState === 'playing' &&
      !solutionPreviewing &&
      !pendingPromo &&
      boardState.turn === activePuzzle.sideToMove &&
      !isPuzzleTurnAuthorized
    ) {
      setAutonomousActivityStatus(
        'nexus-puzzles',
        `Waiting for manual ${boardState.turn === 'w' ? 'White' : 'Black'} move (${formatControlledSideLabel(autoCtrl.controlledSide)})`
      );
      return;
    }

    if (
      !isPuzzleTurnAuthorized ||
      solvedState !== 'playing' ||
      solutionPreviewing ||
      pendingPromo ||
      boardState.turn !== activePuzzle.sideToMove
    ) {
      return;
    }

    let cancelled = false;
    const seq = ++autoTurnSeqRef.current;
    const gen = autoCtrl.generation;
    const turnAtStart = boardState.turn;
    let waitTimer: number | null = null;
    let beatTimer: number | null = null;

    const stillAllowed = () =>
      !cancelled &&
      seq === autoTurnSeqRef.current &&
      canSideExecuteAutonomous('nexus-puzzles', turnAtStart, gen);

    const runPuzzleTurn = async () => {
      const snapshot = boardState;
      const expectedUci = activePuzzle.movesUci[stepIdx];
      if (!expectedUci) return;

      const currentDelayMs = puzzleSpeedMsRef.current;
      setAutonomousActivityStatus('nexus-puzzles', 'Analyzing tactical objective...');
      const delayPromise = new Promise<void>((resolve) => {
        const waitHandle = {
          startedAtMs: Date.now(),
          timerId: null as number | null,
          resolved: false,
          resolve,
        };
        waitHandle.timerId = window.setTimeout(() => {
          if (!waitHandle.resolved) {
            waitHandle.resolved = true;
            waitHandle.timerId = null;
            if (activePuzzleWaitRef.current === waitHandle) {
              activePuzzleWaitRef.current = null;
            }
            resolve();
          }
        }, currentDelayMs);
        waitTimer = waitHandle.timerId;
        activePuzzleWaitRef.current = waitHandle;
      });

      const legal = generateLegalMoves(snapshot);
      const parsedExpected = parseUciMove(snapshot, expectedUci);
      const candidateMove =
        parsedExpected &&
        legal.some(
          (m) =>
            m.fr === parsedExpected.fr &&
            m.fc === parsedExpected.fc &&
            m.tr === parsedExpected.tr &&
            m.tc === parsedExpected.tc &&
            m.promo === parsedExpected.promo
        )
          ? parsedExpected
          : null;

      await delayPromise;
      if (!stillAllowed() || !candidateMove) return;

      const fromSq = `${'abcdefgh'[candidateMove.fc]}${8 - candidateMove.fr}`;
      const toSq = `${'abcdefgh'[candidateMove.tc]}${8 - candidateMove.tr}`;
      setSelectedSq([candidateMove.fr, candidateMove.fc]);
      setAutonomousActivityStatus('nexus-puzzles', `Playing ${fromSq} → ${toSq}`);

      const beatMs = Math.min(120, Math.floor(puzzleSpeedMsRef.current * 0.3));
      await new Promise<void>((resolve) => {
        beatTimer = window.setTimeout(resolve, beatMs);
      });
      if (!stillAllowed()) return;

      attemptMoveRef.current(candidateMove);
    };

    void runPuzzleTurn();

    return () => {
      cancelled = true;
      autoTurnSeqRef.current += 1;
      if (waitTimer !== null) window.clearTimeout(waitTimer);
      if (activePuzzleWaitRef.current?.timerId != null) {
        window.clearTimeout(activePuzzleWaitRef.current.timerId);
        activePuzzleWaitRef.current = null;
      }
      if (beatTimer !== null) window.clearTimeout(beatTimer);
    };
  }, [
    isSystemControllingPuzzle,
    isPuzzleTurnAuthorized,
    autoCtrl.generation,
    autoCtrl.controlledSide,
    solvedState,
    solutionPreviewing,
    pendingPromo,
    boardState,
    stepIdx,
    activePuzzle.id,
    activePuzzle.movesUci,
    activePuzzle.sideToMove,
  ]);

  function handleSquareClick(r: number, c: number) {
    if (isSystemControllingPuzzle && doesControlledSideMatchTurn(autoCtrl.controlledSide, boardState.turn)) return;
    if (solvedState === 'solved' || solutionPreviewing || pendingPromo) return;
    if (boardState.turn !== activePuzzle.sideToMove) return;

    const matching = selectedTargets.filter((m) => m.tr === r && m.tc === c);
    if (matching.length > 0) {
      if (matching.length > 1 && matching[0].promo) {
        setPendingPromo(matching);
      } else {
        attemptMove(matching[0]);
      }
      return;
    }

    const p = boardState.board[r][c];
    if (p && p.color === activePuzzle.sideToMove) {
      setSelectedSq([r, c]);
    } else {
      setSelectedSq(null);
    }
  }

  function handleShowHint() {
    if (solvedState === 'solved') return;
    const expectedUci = activePuzzle.movesUci[stepIdx];
    if (!expectedUci) return;
    const mv = parseUciMove(boardState, expectedUci);
    if (!mv) return;
    setUsedHint(true);
    setHintArrow({ fr: mv.fr, fc: mv.fc, tr: mv.tr, tc: mv.tc, color: '#FBBF24' });
  }

  function handleShowSolution() {
    if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
    clearSolutionTimers();
    disconnectBoardController('nexus-puzzles', 'Viewing puzzle solution');
    setSolutionPreviewing(true);
    setUsedHint(true);
    if (!failedOnce && solvedState !== 'solved') {
      setFailedOnce(true);
      void submitPuzzleAttempt(false, true);
    }

    const expectedPuzzleId = activePuzzle.id;
    let cur = fenToState(activePuzzle.fen)!;
    setBoardState(cur);
    setLastMove(null);
    setStepIdx(0);

    activePuzzle.movesUci.forEach((uci, idx) => {
      const id = window.setTimeout(() => {
        if (activePuzzleIdRef.current !== expectedPuzzleId) return;
        const mv = parseUciMove(cur, uci);
        if (!mv) return;
        cur = applyMove(cur, mv);
        setBoardState(cur);
        setLastMove(mv);
        setStepIdx(idx + 1);
        if (idx === activePuzzle.movesUci.length - 1) {
          setSolutionPreviewing(false);
          setSolvedState('solved');
        }
      }, (idx + 1) * 550);
      solutionTimersRef.current.push(id);
    });
  }

  const solutionSanList = useMemo(() => {
    const out: string[] = [];
    let cur = fenToState(activePuzzle.fen);
    if (!cur) return out;
    for (const uci of activePuzzle.movesUci) {
      const mv = parseUciMove(cur, uci);
      if (!mv) break;
      const next = applyMove(cur, mv);
      out.push(toAlgebraic(cur, mv, next));
      cur = next;
    }
    return out;
  }, [activePuzzle]);

  return (
    <div className="animate-panel-enter max-w-6xl mx-auto space-y-6">
      {/* Header & Telemetry Bar */}
      <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <Puzzle className="h-4 w-4" />
            <span>Tactical Training &amp; Daily Puzzles</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            CHESS VOID Puzzles
          </h1>
          <p className="text-xs text-slate-400">
            32 verified tactical challenges from 740 to 2140 Elo with real puzzle rating progression.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-xl border border-white/10 bg-[#070910] px-4 py-2 text-xs">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Puzzle Rating</span>
            <span className="font-mono text-base font-extrabold text-amber-300 tabular-nums">
              {status.puzzle_rating}
            </span>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#070910] px-4 py-2 text-xs">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Streak</span>
            <span className="inline-flex items-center gap-1 font-mono text-base font-extrabold text-emerald-300 tabular-nums">
              <Flame className="h-4 w-4 text-orange-400" />
              {status.puzzle_streak}
            </span>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#070910] px-4 py-2 text-xs">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400">Solved</span>
            <span className="font-mono text-base font-extrabold text-white tabular-nums">
              {status.solvedIds.length}/{CHESS_PUZZLES.length}
            </span>
          </div>
        </div>
      </div>

      {/* Mode Switch & Theme Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setMode('daily');
              loadPuzzle(daily.puzzle);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold border ${
              mode === 'daily'
                ? 'border-violet-400 bg-violet-500/20 text-white'
                : 'border-white/10 bg-[#101320] text-slate-300 hover:border-white/25'
            }`}
          >
            <Calendar className="h-3.5 w-3.5 text-violet-300" />
            <span>Daily Puzzle ({daily.dateStr})</span>
            {status.dailySolvedToday && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('queue');
              pickNextQueuePuzzle(selectedTheme, activePuzzle.id);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold border ${
              mode === 'queue'
                ? 'border-violet-400 bg-violet-500/20 text-white'
                : 'border-white/10 bg-[#101320] text-slate-300 hover:border-white/25'
            }`}
          >
            <Trophy className="h-3.5 w-3.5 text-amber-300" />
            <span>Rated Queue</span>
          </button>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto max-w-full pb-1">
          {(['All', ...PUZZLE_THEMES] as const).map((theme) => (
            <button
              key={theme}
              type="button"
              onClick={() => {
                setSelectedTheme(theme);
                setMode('queue');
                pickNextQueuePuzzle(theme);
              }}
              className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold border whitespace-nowrap ${
                selectedTheme === theme && mode === 'queue'
                  ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                  : 'border-white/10 bg-[#101320] text-slate-400 hover:text-white'
              }`}
            >
              {theme}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Puzzle Board + Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
        <div className="w-full max-w-[580px] mx-auto space-y-3">
          <ChessBoardView
            gameState={boardState}
            config={prefs}
            orientation={activePuzzle.sideToMove}
            selected={selectedSq}
            legalTargets={selectedTargets}
            lastMove={lastMove}
            pendingPromo={pendingPromo}
            onSelectPromo={(m) => attemptMove(m)}
            onCancelPromo={() => setPendingPromo(null)}
            onSquareClick={handleSquareClick}
            arrows={hintArrow ? [hintArrow] : []}
            maxWidthClass="max-w-[580px]"
            boardContext="puzzles"
            boardLabel="Puzzle Trainer"
          />
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs text-violet-300 font-semibold">
                <Sparkles className="h-3.5 w-3.5" />
                <span>{activePuzzle.id === daily.puzzle.id ? 'Daily Challenge' : 'Tactical Problem'}</span>
              </div>
              <h2 className="mt-0.5 font-display text-xl font-bold text-white">{activePuzzle.title}</h2>
            </div>
            <span className="font-mono text-xs font-bold text-amber-300 tabular-nums border border-amber-400/30 bg-amber-400/10 rounded-lg px-2.5 py-1">
              {activePuzzle.rating} Elo
            </span>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#070910] p-3.5 flex items-center gap-3">
            <span
              className={`h-4 w-4 rounded-full shrink-0 border ${
                activePuzzle.sideToMove === 'w'
                  ? 'bg-slate-100 border-white/60'
                  : 'bg-slate-900 border-white/40'
              }`}
            />
            <p className="text-xs font-semibold text-white">{activePuzzle.prompt}</p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {activePuzzle.themes.map((t) => (
              <span
                key={t}
                className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] font-medium text-slate-300"
              >
                {t}
              </span>
            ))}
          </div>

          {solvedState === 'wrong' && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 p-3 flex items-center gap-2 text-xs text-rose-200">
              <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>Incorrect move. Keep looking or tap Hint!</span>
            </div>
          )}

          {solvedState === 'solved' && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/12 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-300">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Puzzle Solved!</span>
                </span>
                {lastDelta !== null && (
                  <span className="font-mono tabular-nums">
                    {lastDelta >= 0 ? `+${lastDelta}` : lastDelta} Elo
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">{activePuzzle.explanation}</p>
              <div className="pt-1 font-mono text-[11px] text-emerald-200">
                Line: {solutionSanList.join(' ')}
              </div>
            </div>
          )}

          <AutonomousControlBar
            boardId="nexus-puzzles"
            boardLabel="CHESS VOID Puzzles"
            speedLabel={`${(puzzleSpeedMs / 1000).toFixed(2).replace(/\.00$/, '')}s`}
            speedOptions={[250, 500, 1000, 2000].map((ms) => ({
              label: `${ms / 1000}s`,
              ms,
              active: puzzleSpeedMs === ms,
              onSelect: () => handleSelectPuzzleSpeed(ms),
            }))}
            disabledReason={solvedState === 'solved' ? 'Puzzle already solved' : null}
            compact
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={solvedState === 'solved'}
              onClick={handleShowHint}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 hover:bg-amber-400/20 py-2.5 text-xs font-semibold text-amber-200 disabled:opacity-40"
            >
              <Lightbulb className="h-3.5 w-3.5" />
              <span>Hint</span>
            </button>
            <button
              type="button"
              onClick={() => loadPuzzle(activePuzzle)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 py-2.5 text-xs font-semibold text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              disabled={solvedState === 'solved' || solutionPreviewing}
              onClick={handleShowSolution}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 py-2.5 text-xs font-semibold text-slate-300 disabled:opacity-40"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Solution</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('queue');
                pickNextQueuePuzzle(selectedTheme, activePuzzle.id);
              }}
              className="nexus-cta-primary inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 py-2.5 text-xs font-bold text-white"
            >
              <span>Next Puzzle</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {!user && (
            <div className="rounded-xl border border-white/10 bg-[#070910] p-3 flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-400">Sign in to save puzzle rating &amp; streaks.</span>
              <button
                type="button"
                onClick={onOpenAuth}
                className="font-bold text-violet-300 hover:text-violet-200 whitespace-nowrap"
              >
                Sign In
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
