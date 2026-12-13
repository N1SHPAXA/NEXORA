import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  FlipVertical2,
  GitBranch,
  Infinity as InfinityIcon,
  Loader2,
  Microscope,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  PIECE_VALUES,
  applyMove,
  createInitialChessState,
  fenToState,
  generateLegalMoves,
  moveToUci,
  parsePgn,
  parseUciMove,
  stateToFen,
  toAlgebraic,
  type ChessState,
  type Color,
  type Move,
} from '../../engine/chessEngine';
import { stockfishService, type EngineAnalysisResult } from '../../engine/stockfishService';
import { useChessPreferences } from '../../services/chessPreferences';
import { ChessBoardView, type BoardArrow } from './ChessBoardView';
import { useToast } from '../ToastContext';

type MoveQuality =
  | 'Brilliant'
  | 'Best'
  | 'Excellent'
  | 'Good'
  | 'Inaccuracy'
  | 'Mistake'
  | 'Blunder';

interface AnalysisPly {
  ply: number;
  san: string;
  uci: string;
  move: Move;
  stateBefore: ChessState;
  stateAfter: ChessState;
  fenAfter: string;
  evalAfterCp?: number | null;
  mateAfter?: number | null;
  quality?: MoveQuality;
  winLossPct?: number;
}

interface VariationBranch {
  branchPly: number; // mainline ply index before the branch starts
  plies: AnalysisPly[];
}

interface GameReviewSummary {
  whiteAccuracy: number;
  blackAccuracy: number;
  counts: {
    w: Record<MoveQuality, number>;
    b: Record<MoveQuality, number>;
  };
}

interface Props {
  initialPgn?: string | null;
  initialTitle?: string;
  onBackToPlay?: () => void;
  onOpenInfinitAnalysis?: (pgnOrFen: string, title?: string) => void;
}

function cpToWhiteWinPct(cp: number | null | undefined, mateIn: number | null | undefined): number {
  if (typeof mateIn === 'number' && mateIn !== 0) {
    return mateIn > 0 ? 100 : 0;
  }
  const clamped = Math.max(-1500, Math.min(1500, cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

function materialForColor(st: ChessState, color: Color): number {
  let sum = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = st.board[r][c];
      if (p && p.color === color && p.type !== 'k') {
        sum += PIECE_VALUES[p.type];
      }
    }
  }
  return sum;
}

function classifyLoss(lossPct: number, isTacticalSacrifice = false): MoveQuality {
  if (lossPct <= 1.2 && isTacticalSacrifice) return 'Brilliant';
  if (lossPct <= 1.5) return 'Best';
  if (lossPct <= 4.5) return 'Excellent';
  if (lossPct <= 9.5) return 'Good';
  if (lossPct <= 18) return 'Inaccuracy';
  if (lossPct <= 32) return 'Mistake';
  return 'Blunder';
}

function formatScore(cp: number | null, mateIn: number | null): string {
  if (typeof mateIn === 'number' && mateIn !== 0) {
    return mateIn > 0 ? `M${mateIn}` : `-M${Math.abs(mateIn)}`;
  }
  const pawns = (cp ?? 0) / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

const QUALITY_COLORS: Record<MoveQuality, string> = {
  Brilliant: 'text-cyan-300',
  Best: 'text-emerald-300',
  Excellent: 'text-teal-300',
  Good: 'text-slate-300',
  Inaccuracy: 'text-amber-300',
  Mistake: 'text-orange-400',
  Blunder: 'text-rose-400',
};

const SAMPLE_OPERA_PGN = `[Event "Paris Opera Casual"]
[Site "Paris"]
[White "Paul Morphy"]
[Black "Duke Karl & Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

export function AnalysisView({
  initialPgn,
  initialTitle,
  onBackToPlay,
  onOpenInfinitAnalysis,
}: Props) {
  const { pushToast } = useToast();
  const prefs = useChessPreferences();

  const [initialState, setInitialState] = useState<ChessState>(() => createInitialChessState());
  const [mainlinePlies, setMainlinePlies] = useState<AnalysisPly[]>([]);
  const [variation, setVariation] = useState<VariationBranch | null>(null);
  const [currentPly, setCurrentPly] = useState(0); // when variation != null, index within [0..branchPly + variation.plies.length]
  const [orientation, setOrientation] = useState<Color>('w');
  const [gameLabel, setGameLabel] = useState<string>(initialTitle || 'Free Analysis Board');
  const [selectedSq, setSelectedSq] = useState<[number, number] | null>(null);
  const [pendingPromo, setPendingPromo] = useState<Move[] | null>(null);

  const [engineResult, setEngineResult] = useState<EngineAnalysisResult | null>(null);
  const [analyzingPos, setAnalyzingPos] = useState(false);

  const [reviewingGame, setReviewingGame] = useState(false);
  const [reviewProgress, setReviewProgress] = useState(0);
  const [reviewSummary, setReviewSummary] = useState<GameReviewSummary | null>(null);
  const reviewAbortRef = useRef(false);

  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState(initialPgn || '');

  function loadFromPgnOrFen(text: string, customTitle?: string) {
    reviewAbortRef.current = true;
    setReviewingGame(false);
    setReviewSummary(null);
    setVariation(null);
    const trimmed = text.trim();
    if (!trimmed) {
      setInitialState(createInitialChessState());
      setMainlinePlies([]);
      setCurrentPly(0);
      setGameLabel(customTitle || 'Free Analysis Board');
      return;
    }

    if (trimmed.split(/\s+/).length >= 4 && trimmed.includes('/') && !trimmed.includes('[')) {
      const fenSt = fenToState(trimmed);
      if (fenSt) {
        setInitialState(fenSt);
        setMainlinePlies([]);
        setCurrentPly(0);
        setGameLabel(customTitle || 'Custom FEN Position');
        setShowImport(false);
        return;
      }
    }

    const parsed = parsePgn(trimmed);
    if (parsed.error && parsed.plies.length === 0) {
      pushToast(parsed.error, 'error');
      return;
    }
    if (parsed.error) {
      pushToast(`Loaded ${parsed.plies.length} moves (${parsed.error})`, 'info');
    }

    const w = parsed.headers.White || 'White';
    const b = parsed.headers.Black || 'Black';
    setInitialState(parsed.initialState);
    setMainlinePlies(
      parsed.plies.map((p) => ({
        ply: p.ply,
        san: p.san,
        uci: p.uci,
        move: p.move,
        stateBefore: p.stateBefore,
        stateAfter: p.stateAfter,
        fenAfter: p.fenAfter,
      }))
    );
    setCurrentPly(parsed.plies.length);
    setGameLabel(customTitle || `${w} vs ${b}`);
    setSelectedSq(null);
    setPendingPromo(null);
    setShowImport(false);
  }

  useEffect(() => {
    if (initialPgn && initialPgn.trim()) {
      setImportText(initialPgn);
      loadFromPgnOrFen(initialPgn, initialTitle);
    }
  }, [initialPgn, initialTitle]);

  useEffect(() => {
    return () => {
      reviewAbortRef.current = true;
    };
  }, []);

  // Combined active sequence for navigation without ever erasing mainlinePlies
  const activePlies = useMemo(() => {
    if (!variation) return mainlinePlies;
    return [...mainlinePlies.slice(0, variation.branchPly), ...variation.plies];
  }, [mainlinePlies, variation]);

  const currentState = useMemo(() => {
    if (currentPly <= 0 || activePlies.length === 0) return initialState;
    return activePlies[Math.min(currentPly, activePlies.length) - 1]?.stateAfter || initialState;
  }, [currentPly, activePlies, initialState]);

  const currentFen = useMemo(() => stateToFen(currentState), [currentState]);
  const lastMove = useMemo(() => {
    if (currentPly <= 0 || activePlies.length === 0) return null;
    return activePlies[Math.min(currentPly, activePlies.length) - 1]?.move || null;
  }, [currentPly, activePlies]);

  // Live Stockfish evaluation on current position
  useEffect(() => {
    if (reviewingGame) return;
    let cancelled = false;
    setAnalyzingPos(true);
    const timer = window.setTimeout(() => {
      stockfishService
        .analyzePosition(currentFen, { multiPv: 3, depth: 15, movetimeMs: 650 })
        .then((res) => {
          if (!cancelled) setEngineResult(res);
        })
        .catch(() => {
          // ignore
        })
        .finally(() => {
          if (!cancelled) setAnalyzingPos(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [currentFen, reviewingGame]);

  const engineArrows = useMemo<BoardArrow[]>(() => {
    if (!engineResult || engineResult.lines.length === 0) return [];
    const out: BoardArrow[] = [];
    const primary = engineResult.lines[0]?.bestMoveUci;
    if (primary) {
      const mv = parseUciMove(currentState, primary);
      if (mv) out.push({ fr: mv.fr, fc: mv.fc, tr: mv.tr, tc: mv.tc, color: '#34D399' });
    }
    const secondary = engineResult.lines[1]?.bestMoveUci;
    if (secondary && secondary !== primary) {
      const mv2 = parseUciMove(currentState, secondary);
      if (mv2) out.push({ fr: mv2.fr, fc: mv2.fc, tr: mv2.tr, tc: mv2.tc, color: '#38BDF8' });
    }
    return out;
  }, [engineResult, currentState]);

  const legalMoves = useMemo(() => generateLegalMoves(currentState), [currentState]);
  const selectedTargets = useMemo(() => {
    if (!selectedSq) return [];
    return legalMoves.filter((m) => m.fr === selectedSq[0] && m.fc === selectedSq[1]);
  }, [legalMoves, selectedSq]);

  function exploreMove(m: Move) {
    const next = applyMove(currentState, m);
    const san = toAlgebraic(currentState, m, next);
    const uci = moveToUci(m);

    // If continuing straight along the mainline at the current ply, just advance!
    if (!variation && mainlinePlies[currentPly]?.uci === uci) {
      setCurrentPly(currentPly + 1);
      setSelectedSq(null);
      setPendingPromo(null);
      return;
    }

    // If starting from an empty board or extending the end of mainline with no variation active, append to mainline when board is empty
    if (!variation && mainlinePlies.length === 0) {
      const nextEntry: AnalysisPly = {
        ply: 1,
        san,
        uci,
        move: m,
        stateBefore: currentState,
        stateAfter: next,
        fenAfter: stateToFen(next),
      };
      setMainlinePlies([nextEntry]);
      setCurrentPly(1);
      setSelectedSq(null);
      setPendingPromo(null);
      return;
    }

    if (!variation) {
      const newEntry: AnalysisPly = {
        ply: currentPly + 1,
        san,
        uci,
        move: m,
        stateBefore: currentState,
        stateAfter: next,
        fenAfter: stateToFen(next),
      };
      setVariation({
        branchPly: currentPly,
        plies: [newEntry],
      });
      setCurrentPly(currentPly + 1);
    } else {
      const relIdx = Math.max(0, currentPly - variation.branchPly);
      const baseVar = variation.plies.slice(0, relIdx);
      const nextEntry: AnalysisPly = {
        ply: variation.branchPly + baseVar.length + 1,
        san,
        uci,
        move: m,
        stateBefore: currentState,
        stateAfter: next,
        fenAfter: stateToFen(next),
      };
      setVariation({
        branchPly: variation.branchPly,
        plies: [...baseVar, nextEntry],
      });
      setCurrentPly(variation.branchPly + baseVar.length + 1);
    }
    setSelectedSq(null);
    setPendingPromo(null);
  }

  function returnToMainline() {
    if (!variation) return;
    const targetPly = Math.min(variation.branchPly, mainlinePlies.length);
    setVariation(null);
    setCurrentPly(targetPly);
    setSelectedSq(null);
    setPendingPromo(null);
  }

  function handleSquareClick(r: number, c: number) {
    if (pendingPromo || reviewingGame) return;
    const matching = selectedTargets.filter((m) => m.tr === r && m.tc === c);
    if (matching.length > 0) {
      if (matching.length > 1 && matching[0].promo) {
        setPendingPromo(matching);
      } else {
        exploreMove(matching[0]);
      }
      return;
    }
    const piece = currentState.board[r][c];
    if (piece && piece.color === currentState.turn) {
      setSelectedSq([r, c]);
    } else {
      setSelectedSq(null);
    }
  }

  function handleMoveDrop(fr: number, fc: number, tr: number, tc: number) {
    if (pendingPromo || reviewingGame || (fr === tr && fc === tc)) return;
    const matching = legalMoves.filter(
      (m) => m.fr === fr && m.fc === fc && m.tr === tr && m.tc === tc
    );
    if (matching.length > 1 && matching[0].promo) {
      setPendingPromo(matching);
    } else if (matching.length > 0) {
      exploreMove(matching[0]);
    }
  }

  async function runFullGameReview() {
    if (mainlinePlies.length === 0 || reviewingGame) return;
    reviewAbortRef.current = false;
    setVariation(null);
    setReviewingGame(true);
    setReviewProgress(0);
    setReviewSummary(null);

    try {
      const positions: Array<{ fen: string }> = [{ fen: stateToFen(initialState) }];
      for (const p of mainlinePlies) positions.push({ fen: p.fenAfter });

      const evals: Array<{ cp: number | null; mate: number | null }> = [];
      for (let i = 0; i < positions.length; i++) {
        if (reviewAbortRef.current) return;
        const res = await stockfishService.analyzePosition(positions[i].fen, {
          depth: 12,
          movetimeMs: 260,
          multiPv: 1,
        });
        evals.push({ cp: res.scoreCp, mate: res.mateIn });
        setReviewProgress(Math.round(((i + 1) / positions.length) * 100));
      }

      if (reviewAbortRef.current) return;

      const counts: GameReviewSummary['counts'] = {
        w: { Brilliant: 0, Best: 0, Excellent: 0, Good: 0, Inaccuracy: 0, Mistake: 0, Blunder: 0 },
        b: { Brilliant: 0, Best: 0, Excellent: 0, Good: 0, Inaccuracy: 0, Mistake: 0, Blunder: 0 },
      };
      const wAccScores: number[] = [];
      const bAccScores: number[] = [];

      const annotated = mainlinePlies.map((p, idx) => {
        const beforeWinW = cpToWhiteWinPct(evals[idx].cp, evals[idx].mate);
        const afterWinW = cpToWhiteWinPct(evals[idx + 1].cp, evals[idx + 1].mate);
        const moverColor = p.stateBefore.turn;
        const oppColor: Color = moverColor === 'w' ? 'b' : 'w';
        const beforeForMover = moverColor === 'w' ? beforeWinW : 100 - beforeWinW;
        const afterForMover = moverColor === 'w' ? afterWinW : 100 - afterWinW;
        const loss = Math.max(0, beforeForMover - afterForMover);

        const netBefore = materialForColor(p.stateBefore, moverColor) - materialForColor(p.stateBefore, oppColor);
        const netAfter = materialForColor(p.stateAfter, moverColor) - materialForColor(p.stateAfter, oppColor);
        const isSacrifice = netAfter <= netBefore - 200 || (p.san.includes('+') && netAfter <= netBefore);
        const quality = classifyLoss(loss, isSacrifice && afterForMover >= 45);

        const moveAcc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));

        counts[moverColor][quality] += 1;
        if (moverColor === 'w') wAccScores.push(moveAcc);
        else bAccScores.push(moveAcc);

        return {
          ...p,
          evalAfterCp: evals[idx + 1].cp,
          mateAfter: evals[idx + 1].mate,
          quality,
          winLossPct: loss,
        };
      });

      const avg = (arr: number[]) =>
        arr.length > 0 ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 100;

      setMainlinePlies(annotated);
      setReviewSummary({
        whiteAccuracy: avg(wAccScores),
        blackAccuracy: avg(bAccScores),
        counts,
      });
    } finally {
      setReviewingGame(false);
    }
  }

  const whiteWinPct = cpToWhiteWinPct(engineResult?.scoreCp, engineResult?.mateIn);
  const evalText = formatScore(engineResult?.scoreCp ?? 0, engineResult?.mateIn ?? null);

  return (
    <div className="animate-panel-enter max-w-6xl mx-auto space-y-6">
      {/* Top Header */}
      <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <Microscope className="h-4 w-4" />
            <span>Analysis Lab · Stockfish 17.1 Engine Studio</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white truncate max-w-xl">
            {gameLabel}
          </h1>
          <p className="text-xs text-slate-400">
            Live Multi-PV evaluations, best-move arrows, Brilliant (!!) &amp; blunder detection, and side variations that preserve your mainline.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowImport((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-4 py-2 text-xs font-semibold text-white"
          >
            <FileText className="h-3.5 w-3.5 text-cyan-400" />
            <span>Load PGN / FEN</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportText(SAMPLE_OPERA_PGN);
              loadFromPgnOrFen(SAMPLE_OPERA_PGN, 'Morphy — Opera Game (1858)');
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-4 py-2 text-xs font-semibold text-slate-200"
          >
            <Sparkles className="h-3.5 w-3.5 text-violet-300" />
            <span>Sample Master Game</span>
          </button>
          {onOpenInfinitAnalysis && (
            <button
              type="button"
              onClick={() => onOpenInfinitAnalysis(currentFen, gameLabel)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/50 bg-[#05050A] hover:border-violet-300 px-4 py-2 text-xs font-bold text-violet-200"
            >
              <InfinityIcon className="h-3.5 w-3.5 text-violet-300" />
              <span>∞ INFINIT Deep Analysis</span>
            </button>
          )}
          {onBackToPlay && (
            <button
              type="button"
              onClick={onBackToPlay}
              className="nexus-cta-primary inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white"
            >
              <Play className="h-3.5 w-3.5 fill-white" />
              <span>Play CHESS VOID</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible PGN / FEN Importer */}
      {showImport && (
        <div className="rounded-2xl border border-violet-400/30 bg-[#101320] p-5 space-y-3">
          <label className="block text-xs font-semibold text-white">
            Paste PGN or FEN to Analyze
          </label>
          <textarea
            rows={5}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="Paste PGN moves or a FEN position string..."
            className="w-full rounded-xl border border-white/10 bg-[#070910] p-3 font-mono text-xs text-white focus:border-violet-400 focus:outline-none"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => loadFromPgnOrFen(importText)}
              className="nexus-cta-primary rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white"
            >
              Analyze Position / Game
            </button>
            <button
              type="button"
              onClick={() => {
                setImportText('');
                loadFromPgnOrFen('');
                setShowImport(false);
              }}
              className="rounded-xl border border-white/15 bg-[#070910] px-4 py-2 text-xs font-semibold text-slate-300"
            >
              Clear to Start
            </button>
          </div>
        </div>
      )}

      {/* Main Analysis Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,600px)_minmax(0,1fr)] gap-6 items-start">
        {/* Evaluation Bar + Board */}
        <div className="flex items-stretch gap-3">
          <div className="w-8 sm:w-9 rounded-xl border border-white/15 bg-[#0A0C12] overflow-hidden flex flex-col justify-between relative shrink-0 select-none">
            <div
              style={{
                height: `${orientation === 'w' ? 100 - whiteWinPct : whiteWinPct}%`,
                transition: 'height 320ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              className={orientation === 'w' ? 'w-full bg-[#181B29]' : 'w-full bg-slate-100'}
            />
            <div
              style={{
                height: `${orientation === 'w' ? whiteWinPct : 100 - whiteWinPct}%`,
                transition: 'height 320ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              className={orientation === 'w' ? 'w-full bg-slate-100' : 'w-full bg-[#181B29]'}
            />
            <span
              className={`absolute left-0 right-0 text-center font-mono text-[10px] font-extrabold tabular-nums px-0.5 ${
                whiteWinPct >= 50
                  ? orientation === 'w'
                    ? 'bottom-1.5 text-slate-950'
                    : 'top-1.5 text-slate-950'
                  : orientation === 'w'
                    ? 'top-1.5 text-slate-100'
                    : 'bottom-1.5 text-slate-100'
              }`}
            >
              {evalText}
            </span>
          </div>

          <div className="flex-1 min-w-0 space-y-3">
            {variation && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-cyan-200">
                  <GitBranch className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Variation from ply {variation.branchPly} ({variation.plies.map((p) => p.san).join(' ')})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={returnToMainline}
                  className="rounded-lg bg-cyan-400 hover:bg-cyan-300 px-3 py-1 text-xs font-bold text-slate-950"
                >
                  Return to Mainline
                </button>
              </div>
            )}

            <ChessBoardView
              gameState={currentState}
              config={prefs}
              orientation={orientation}
              selected={selectedSq}
              legalTargets={selectedTargets}
              lastMove={lastMove}
              pendingPromo={pendingPromo}
              boardContext="analysis"
              boardLabel="Analysis Lab"
              onSelectPromo={(m) => exploreMove(m)}
              onCancelPromo={() => setPendingPromo(null)}
              onSquareClick={handleSquareClick}
              onMoveDrop={handleMoveDrop}
              onDragStartSquare={(r, c) => setSelectedSq([r, c])}
              canDragPiece={(r, c) => {
                if (pendingPromo || reviewingGame) return false;
                const p = currentState.board[r][c];
                return Boolean(p && p.color === currentState.turn);
              }}
              arrows={engineArrows}
              maxWidthClass="max-w-[540px]"
            />

            {/* Board Transport Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101320] p-2.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={currentPly <= 0}
                  onClick={() => setCurrentPly(0)}
                  aria-label="Start position"
                  className="rounded-lg border border-white/10 bg-[#070910] p-2 text-slate-300 hover:border-white/25 disabled:opacity-35"
                >
                  <ChevronFirst className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={currentPly <= 0}
                  onClick={() => setCurrentPly((p) => Math.max(0, p - 1))}
                  aria-label="Previous move"
                  className="rounded-lg border border-white/10 bg-[#070910] p-2 text-slate-300 hover:border-white/25 disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={currentPly >= activePlies.length}
                  onClick={() => setCurrentPly((p) => Math.min(activePlies.length, p + 1))}
                  aria-label="Next move"
                  className="rounded-lg border border-white/10 bg-[#070910] p-2 text-slate-300 hover:border-white/25 disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={currentPly >= activePlies.length}
                  onClick={() => setCurrentPly(activePlies.length)}
                  aria-label="Final move"
                  className="rounded-lg border border-white/10 bg-[#070910] p-2 text-slate-300 hover:border-white/25 disabled:opacity-35"
                >
                  <ChevronLast className="h-4 w-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] px-2.5 py-1.5 font-semibold text-slate-300 hover:border-white/25"
                >
                  <FlipVertical2 className="h-3.5 w-3.5" />
                  <span>Flip</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(currentFen);
                      pushToast('FEN copied.', 'success');
                    } catch {
                      pushToast('Failed to copy FEN.', 'error');
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] px-2.5 py-1.5 font-semibold text-slate-300 hover:border-white/25"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>FEN</span>
                </button>
                <button
                  type="button"
                  onClick={() => loadFromPgnOrFen('')}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] px-2.5 py-1.5 font-semibold text-slate-300 hover:border-white/25"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Side: Engine Lines + Full Game Review + Mainline Notation */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-bold text-white">
                <span>Stockfish 17.1 Evaluation</span>
                {analyzingPos && <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />}
              </div>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                Depth {engineResult?.depth ?? '—'} · {engineResult?.source || 'engine'}
              </span>
            </div>

            <div className="space-y-1.5">
              {(engineResult?.lines || []).length === 0 ? (
                <p className="text-xs text-slate-500">
                  {analyzingPos ? 'Calculating principal variations...' : 'No legal moves (terminal position).'}
                </p>
              ) : (
                engineResult!.lines.map((line, i) => (
                  <button
                    key={line.multipv}
                    type="button"
                    onClick={() => {
                      const mv = parseUciMove(currentState, line.bestMoveUci);
                      if (mv) exploreMove(mv);
                    }}
                    className="w-full rounded-xl border border-white/10 bg-[#070910] hover:border-violet-400/50 px-3 py-2 text-left flex items-center gap-3 text-xs transition-colors"
                  >
                    <span
                      className={`font-mono font-extrabold tabular-nums w-14 shrink-0 ${
                        (line.mateIn ?? 0) > 0 || (line.scoreCp ?? 0) >= 0
                          ? 'text-emerald-300'
                          : 'text-rose-300'
                      }`}
                    >
                      {formatScore(line.scoreCp, line.mateIn)}
                    </span>
                    <span className="font-mono text-slate-200 truncate">
                      {line.pvSan.join(' ')}
                    </span>
                    {i === 0 && (
                      <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-emerald-300 shrink-0">
                        Best
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-white">Full Game Review</h2>
                <p className="text-[11px] text-slate-400">
                  Calculate accuracy %, Brilliant (!!), Best, Mistake &amp; Blunder annotations.
                </p>
              </div>
              <button
                type="button"
                disabled={mainlinePlies.length === 0 || reviewingGame}
                onClick={() => void runFullGameReview()}
                className="nexus-cta-primary inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
              >
                {reviewingGame ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Reviewing {reviewProgress}%</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Run Game Review</span>
                  </>
                )}
              </button>
            </div>

            {reviewSummary && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                {(
                  [
                    { label: 'White Accuracy', acc: reviewSummary.whiteAccuracy, c: reviewSummary.counts.w },
                    { label: 'Black Accuracy', acc: reviewSummary.blackAccuracy, c: reviewSummary.counts.b },
                  ] as const
                ).map((side) => (
                  <div
                    key={side.label}
                    className="rounded-xl border border-white/10 bg-[#070910] p-3 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">{side.label}</span>
                      <span className="font-mono text-base font-extrabold text-white tabular-nums">
                        {side.acc}%
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 font-mono text-[10px] tabular-nums">
                      {side.c.Brilliant > 0 && (
                        <span className="text-cyan-300">{side.c.Brilliant} !!</span>
                      )}
                      <span className="text-amber-300">{side.c.Inaccuracy} Inacc</span>
                      <span className="text-orange-400">{side.c.Mistake} Mist</span>
                      <span className="text-rose-400">{side.c.Blunder} Blund</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-300">Mainline Notation &amp; Quality</span>
              <span className="font-mono text-slate-400 tabular-nums">
                Ply {currentPly}/{activePlies.length}
              </span>
            </div>
            <div className="h-64 overflow-y-auto rounded-xl border border-white/10 bg-[#070910] p-2.5 font-mono text-xs space-y-1">
              {mainlinePlies.length === 0 ? (
                <p className="text-slate-500 py-3">
                  Drag pieces directly on the board or load a PGN / Master Game above.
                </p>
              ) : (
                Array.from({ length: Math.ceil(mainlinePlies.length / 2) }).map((_, rowIdx) => {
                  const wPly = mainlinePlies[rowIdx * 2];
                  const bPly = mainlinePlies[rowIdx * 2 + 1];
                  return (
                    <div key={rowIdx} className="grid grid-cols-[32px_1fr_1fr] gap-1.5 items-center tabular-nums">
                      <span className="text-slate-500">{rowIdx + 1}.</span>
                      {[wPly, bPly].map((entry, colIdx) =>
                        entry ? (
                          <button
                            key={entry.ply}
                            type="button"
                            onClick={() => {
                              setVariation(null);
                              setCurrentPly(entry.ply);
                            }}
                            className={`flex items-center justify-between gap-1 rounded px-2 py-1 text-left transition-colors ${
                              !variation && currentPly === entry.ply
                                ? 'bg-violet-600/35 text-white font-bold'
                                : 'hover:bg-white/10 text-slate-200'
                            }`}
                          >
                            <span>{entry.san}</span>
                            {entry.quality && (
                              <span className={`text-[10px] font-bold ${QUALITY_COLORS[entry.quality]}`}>
                                {entry.quality === 'Blunder' && (
                                  <AlertTriangle className="inline h-3 w-3 mr-0.5" />
                                )}
                                {entry.quality === 'Brilliant'
                                  ? '!!'
                                  : entry.quality === 'Best'
                                    ? '★'
                                    : entry.quality === 'Inaccuracy'
                                      ? '?!'
                                      : entry.quality === 'Mistake'
                                        ? '?'
                                        : entry.quality === 'Blunder'
                                          ? '??'
                                          : ''}
                              </span>
                            )}
                          </button>
                        ) : (
                          <span key={`empty-${rowIdx}-${colIdx}`} />
                        )
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
