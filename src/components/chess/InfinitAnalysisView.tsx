import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  Cpu,
  FileText,
  FlipVertical2,
  GitBranch,
  HardDrive,
  Infinity as InfinityIcon,
  Loader2,
  Microscope,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Swords,
} from 'lucide-react';
import {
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
import { arcadeAudio } from '../../engine/arcadeAudio';
import { stockfishService } from '../../engine/stockfishService';
import { useChessPreferences } from '../../services/chessPreferences';
import type {
  InfinitAiExplanation,
  InfinitCapabilities,
  InfinitSearchSnapshot,
} from '../../types/chess';
import { useToast } from '../ToastContext';
import { ChessBoardView, type BoardArrow } from './ChessBoardView';
import { InfinitEmblemSvg } from './InfinitEmblemSvg';

interface AnalysisPly {
  ply: number;
  san: string;
  uci: string;
  move: Move;
  stateBefore: ChessState;
  stateAfter: ChessState;
  fenAfter: string;
}

interface VariationBranch {
  branchPly: number;
  plies: AnalysisPly[];
}

interface Props {
  initialPgnOrFen?: string | null;
  initialTitle?: string;
  onSwitchToStandardLab?: () => void;
  onChallengeFromPosition?: (fen: string) => void;
}

const PRESET_POSITIONS = [
  {
    label: 'Starting Position',
    title: 'Standard Opening',
    value: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  },
  {
    label: 'Najdorf Sharp Line',
    title: 'Sicilian Najdorf (6.Bg5)',
    value: 'rnbqkb1r/1p2pppp/p2p1n2/6B1/3NP3/2N5/PPP2PPP/R2QKB1R b KQkq - 1 6',
  },
  {
    label: 'Tactical Sacrifice',
    title: 'Greek Gift Setup',
    value: 'r1bq1rk1/pppn1ppp/4pn2/3p4/1bPP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 4 8',
  },
  {
    label: 'Lucena Endgame',
    title: 'Rook Endgame Study',
    value: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1',
  },
];

function cpToWhiteWinPct(cp: number | null | undefined, mateIn: number | null | undefined): number {
  if (typeof mateIn === 'number' && mateIn !== 0) {
    return mateIn > 0 ? 100 : 0;
  }
  const clamped = Math.max(-1500, Math.min(1500, cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

function formatScore(cp: number | null | undefined, mateIn: number | null | undefined): string {
  if (typeof mateIn === 'number' && mateIn !== 0) {
    return mateIn > 0 ? `M${mateIn}` : `-M${Math.abs(mateIn)}`;
  }
  const pawns = (cp ?? 0) / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function InfinitAnalysisView({
  initialPgnOrFen,
  initialTitle,
  onSwitchToStandardLab,
  onChallengeFromPosition,
}: Props) {
  const { pushToast } = useToast();
  const prefs = useChessPreferences();

  const [initialState, setInitialState] = useState<ChessState>(() => createInitialChessState());
  const [mainlinePlies, setMainlinePlies] = useState<AnalysisPly[]>([]);
  const [variation, setVariation] = useState<VariationBranch | null>(null);
  const [currentPly, setCurrentPly] = useState(0);
  const [orientation, setOrientation] = useState<Color>('w');
  const [title, setTitle] = useState<string>(initialTitle || '∞ INFINIT Deep Analysis');
  const [selectedSq, setSelectedSq] = useState<[number, number] | null>(null);
  const [pendingPromo, setPendingPromo] = useState<Move[] | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState(initialPgnOrFen || '');

  // Engine Config
  const [caps, setCaps] = useState<InfinitCapabilities | null>(null);
  const [thinkBudgetMs, setThinkBudgetMs] = useState<number>(5000);
  const [targetDepth, setTargetDepth] = useState<number>(0);
  const [multiPv, setMultiPv] = useState<number>(3);
  const [threads, setThreads] = useState<number>(4);
  const [hashMb, setHashMb] = useState<number>(256);

  // Live Engine Search State
  const [searching, setSearching] = useState(false);
  const [snapshot, setSnapshot] = useState<InfinitSearchSnapshot | null>(null);
  const [elapsedLiveMs, setElapsedLiveMs] = useState(0);
  const cancelSearchRef = useRef<(() => void) | null>(null);
  const searchStartMsRef = useRef(0);

  // AI Coach Natural-Language Explanation State (Strictly Separate)
  const [explaining, setExplaining] = useState(false);
  const [explanation, setExplanation] = useState<InfinitAiExplanation | null>(null);
  const [explanationError, setExplanationError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    stockfishService.getInfinitCapabilities().then((c) => {
      if (cancelled) return;
      setCaps(c);
      setThreads(c.recommendedThreads);
      setHashMb(c.recommendedHashMb);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!searching) return;
    const id = window.setInterval(() => {
      setElapsedLiveMs(Date.now() - searchStartMsRef.current);
    }, 100);
    return () => window.clearInterval(id);
  }, [searching]);

  useEffect(() => {
    return () => {
      cancelSearchRef.current?.();
    };
  }, []);

  function stopCurrentSearch() {
    if (cancelSearchRef.current) {
      cancelSearchRef.current();
      cancelSearchRef.current = null;
    }
    setSearching(false);
  }

  function loadInput(raw: string, customTitle?: string) {
    stopCurrentSearch();
    setExplanation(null);
    setExplanationError(null);
    setVariation(null);

    const trimmed = raw.trim();
    if (!trimmed) {
      setInitialState(createInitialChessState());
      setMainlinePlies([]);
      setCurrentPly(0);
      setTitle(customTitle || '∞ INFINIT Deep Analysis');
      setSnapshot(null);
      return;
    }

    if (trimmed.split(/\s+/).length >= 4 && trimmed.includes('/') && !trimmed.includes('[')) {
      const fenSt = fenToState(trimmed);
      if (fenSt) {
        setInitialState(fenSt);
        setMainlinePlies([]);
        setCurrentPly(0);
        setTitle(customTitle || 'Custom Position Analysis');
        setSnapshot(null);
        setShowImport(false);
        return;
      }
    }

    const parsed = parsePgn(trimmed);
    if (parsed.error && parsed.plies.length === 0) {
      pushToast(parsed.error, 'error');
      return;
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
    setTitle(customTitle || `${w} vs ${b}`);
    setSnapshot(null);
    setSelectedSq(null);
    setPendingPromo(null);
    setShowImport(false);
  }

  useEffect(() => {
    if (initialPgnOrFen && initialPgnOrFen.trim()) {
      setImportText(initialPgnOrFen);
      loadInput(initialPgnOrFen, initialTitle);
    }
  }, [initialPgnOrFen, initialTitle]);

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

  const legalMoves = useMemo(() => generateLegalMoves(currentState), [currentState]);
  const selectedTargets = useMemo(() => {
    if (!selectedSq) return [];
    return legalMoves.filter((m) => m.fr === selectedSq[0] && m.fc === selectedSq[1]);
  }, [legalMoves, selectedSq]);

  // Trigger a clean fast-or-deep INFINIT search whenever user navigates to a new board position
  function startInfinitAnalysis(overrideFen?: string) {
    const targetFen = overrideFen || currentFen;
    stopCurrentSearch();
    setExplanation(null);
    setExplanationError(null);
    setSearching(true);
    setElapsedLiveMs(0);
    searchStartMsRef.current = Date.now();

    const handle = stockfishService.streamInfinitSearch({
      fen: targetFen,
      movetimeMs: thinkBudgetMs,
      maxDepth: targetDepth,
      multiPv,
      threads,
      hashMb,
      onProgress: (snap) => {
        setSnapshot(snap);
      },
    });

    cancelSearchRef.current = handle.cancel;
    handle.promise
      .then((finalSnap) => {
        setSnapshot(finalSnap);
      })
      .finally(() => {
        if (cancelSearchRef.current === handle.cancel) {
          cancelSearchRef.current = null;
        }
        setSearching(false);
      });
  }

  // Auto-run lightweight initial INFINIT pass when position changes (if user didn't cancel)
  useEffect(() => {
    setExplanation(null);
    setExplanationError(null);
    const timer = window.setTimeout(() => {
      startInfinitAnalysis(currentFen);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      stopCurrentSearch();
    };
  }, [currentFen]);

  function exploreMove(m: Move) {
    const next = applyMove(currentState, m);
    const san = toAlgebraic(currentState, m, next);
    const uci = moveToUci(m);

    if (!variation && mainlinePlies[currentPly]?.uci === uci) {
      setCurrentPly(currentPly + 1);
      setSelectedSq(null);
      setPendingPromo(null);
      return;
    }

    if (!variation && mainlinePlies.length === 0) {
      setMainlinePlies([
        {
          ply: 1,
          san,
          uci,
          move: m,
          stateBefore: currentState,
          stateAfter: next,
          fenAfter: stateToFen(next),
        },
      ]);
      setCurrentPly(1);
      setSelectedSq(null);
      setPendingPromo(null);
      return;
    }

    if (!variation) {
      setVariation({
        branchPly: currentPly,
        plies: [
          {
            ply: currentPly + 1,
            san,
            uci,
            move: m,
            stateBefore: currentState,
            stateAfter: next,
            fenAfter: stateToFen(next),
          },
        ],
      });
      setCurrentPly(currentPly + 1);
    } else {
      const relIdx = Math.max(0, currentPly - variation.branchPly);
      const baseVar = variation.plies.slice(0, relIdx);
      setVariation({
        branchPly: variation.branchPly,
        plies: [
          ...baseVar,
          {
            ply: variation.branchPly + baseVar.length + 1,
            san,
            uci,
            move: m,
            stateBefore: currentState,
            stateAfter: next,
            fenAfter: stateToFen(next),
          },
        ],
      });
      setCurrentPly(variation.branchPly + baseVar.length + 1);
    }
    setSelectedSq(null);
    setPendingPromo(null);
  }

  function handleSquareClick(r: number, c: number) {
    if (pendingPromo) return;
    const matching = selectedTargets.filter((m) => m.tr === r && m.tc === c);
    if (matching.length > 0) {
      if (matching.length > 1 && matching[0].promo) setPendingPromo(matching);
      else exploreMove(matching[0]);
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
    if (pendingPromo || (fr === tr && fc === tc)) return;
    const matching = legalMoves.filter(
      (m) => m.fr === fr && m.fc === fc && m.tr === tr && m.tc === tc
    );
    if (matching.length > 1 && matching[0].promo) setPendingPromo(matching);
    else if (matching.length > 0) exploreMove(matching[0]);
  }

  const arrows = useMemo<BoardArrow[]>(() => {
    if (!snapshot || snapshot.lines.length === 0) return [];
    const out: BoardArrow[] = [];
    const primary = snapshot.bestMoveUci || snapshot.lines[0]?.bestMoveUci;
    if (primary) {
      const mv = parseUciMove(currentState, primary);
      if (mv) out.push({ fr: mv.fr, fc: mv.fc, tr: mv.tr, tc: mv.tc, color: '#A855F7' });
    }
    const second = snapshot.lines[1]?.bestMoveUci;
    if (second && second !== primary) {
      const mv2 = parseUciMove(currentState, second);
      if (mv2) out.push({ fr: mv2.fr, fc: mv2.fc, tr: mv2.tr, tc: mv2.tc, color: '#38BDF8' });
    }
    return out;
  }, [snapshot, currentState]);

  async function requestAiCoachExplanation() {
    if (explaining) return;
    setExplaining(true);
    setExplanationError(null);
    try {
      const evalLabel = formatScore(snapshot?.scoreCp, snapshot?.mateIn);
      const wdlText = snapshot?.wdl
        ? `White ${snapshot.wdl.white}% / Draw ${snapshot.wdl.draw}% / Black ${snapshot.wdl.black}%`
        : '';
      const bestMoveSan = snapshot?.bestMoveSan || snapshot?.lines[0]?.pvSan[0] || 'None';
      const lines = (snapshot?.lines || []).map((line) => ({
        scoreLabel: formatScore(line.scoreCp, line.mateIn),
        pvSanText: line.pvSan.join(' '),
      }));

      const res = await stockfishService.requestInfinitAiExplanation({
        fen: currentFen,
        sideToMove: currentState.turn,
        depth: snapshot?.depth || 0,
        evalLabel,
        wdlText,
        bestMoveSan,
        lines,
      });
      setExplanation(res);
    } catch (err) {
      setExplanationError(
        err instanceof Error ? err.message : 'Unable to fetch AI natural-language explanation.'
      );
    } finally {
      setExplaining(false);
    }
  }

  const whiteWinPct = cpToWhiteWinPct(snapshot?.scoreCp, snapshot?.mateIn);
  const evalText = formatScore(snapshot?.scoreCp, snapshot?.mateIn);
  const hashChoices = useMemo(() => {
    const maxHash = caps?.safeMaxHashMb || 512;
    return [64, 128, 256, 512, 768, 1024].filter((v) => v <= maxHash);
  }, [caps?.safeMaxHashMb]);

  return (
    <div className="animate-panel-enter max-w-[1360px] mx-auto space-y-6">
      {/* Header */}
      <div className="relative overflow-hidden rounded-3xl border border-violet-500/40 bg-[#05050A] p-5 sm:p-6 shadow-[0_24px_70px_-24px_rgba(124,58,237,0.55)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_85%_at_88%_30%,rgba(124,58,237,0.22),transparent_68%)]"
        />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <InfinitEmblemSvg className="w-14 h-14 shrink-0" animated={searching} />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-[0.2em] text-violet-300">
                <InfinityIcon className="h-3.5 w-3.5" />
                <span>∞ INFINIT ANALYSIS MODE</span>
                <span className="text-white/25">·</span>
                <span className="text-slate-300">
                  {caps?.engineName || 'Stockfish 17.1 Multithreaded NNUE'}
                </span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white truncate">
                {title}
              </h1>
              <p className="text-xs text-slate-400">
                Deep Multi-PV Stockfish calculations separated cleanly from optional AI strategic commentary.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowImport((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#101320] hover:border-violet-400/50 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5 text-cyan-300" />
              <span>Load FEN / PGN</span>
            </button>
            {onChallengeFromPosition && (
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  onChallengeFromPosition(currentFen);
                }}
                className="nexus-cta-primary inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-4 py-2 text-xs font-bold text-white whitespace-nowrap"
              >
                <Swords className="h-3.5 w-3.5" />
                <span>Play vs ∞ INFINIT Here</span>
              </button>
            )}
            {onSwitchToStandardLab && (
              <button
                type="button"
                onClick={onSwitchToStandardLab}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#101320] hover:border-white/35 px-3.5 py-2 text-xs font-semibold text-slate-300 whitespace-nowrap"
              >
                <Microscope className="h-3.5 w-3.5" />
                <span>Standard Game Review</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible PGN / FEN & Preset Loader */}
      {showImport && (
        <div className="rounded-2xl border border-violet-400/35 bg-[#0D101B] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-white">Load FEN, PGN, or Study Preset</span>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_POSITIONS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setImportText(p.value);
                    loadInput(p.value, p.title);
                  }}
                  className="rounded-lg border border-white/10 bg-[#070910] hover:border-violet-400/50 px-2.5 py-1 text-[11px] font-semibold text-slate-300"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <textarea
            rows={4}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="Paste any legal FEN string or full PGN..."
            className="w-full rounded-xl border border-white/10 bg-[#070910] p-3 font-mono text-xs text-white focus:border-violet-400 focus:outline-none"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => loadInput(importText)}
              className="nexus-cta-primary rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white"
            >
              Load into ∞ INFINIT
            </button>
            <button
              type="button"
              onClick={() => {
                setImportText('');
                loadInput('');
                setShowImport(false);
              }}
              className="rounded-xl border border-white/15 bg-[#070910] px-4 py-2 text-xs font-semibold text-slate-300"
            >
              Reset Start Position
            </button>
          </div>
        </div>
      )}

      {/* Search Budget & Hardware Controls */}
      <div className="rounded-2xl border border-white/10 bg-[#0D101B] p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[repeat(5,minmax(0,1fr))_auto] gap-3 items-end">
        <label className="space-y-1 text-xs">
          <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 block">
            Think Budget
          </span>
          <select
            value={thinkBudgetMs}
            onChange={(e) => setThinkBudgetMs(Number(e.target.value))}
            className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 font-mono text-xs font-bold text-white focus:border-violet-400 focus:outline-none"
          >
            <option value={2000}>2.0s Quick Deep</option>
            <option value={5000}>5.0s Standard</option>
            <option value={10000}>10.0s Extended</option>
            <option value={20000}>20.0s Deep Dive</option>
            <option value={30000}>30.0s Max Budget</option>
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 block">
            Target Depth
          </span>
          <select
            value={targetDepth}
            onChange={(e) => setTargetDepth(Number(e.target.value))}
            className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 font-mono text-xs font-bold text-white focus:border-violet-400 focus:outline-none"
          >
            <option value={0}>Unrestricted (Time)</option>
            <option value={18}>Depth 18</option>
            <option value={22}>Depth 22</option>
            <option value={26}>Depth 26</option>
            <option value={30}>Depth 30</option>
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 block">
            Multi-PV Lines
          </span>
          <select
            value={multiPv}
            onChange={(e) => setMultiPv(Number(e.target.value))}
            className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 font-mono text-xs font-bold text-white focus:border-violet-400 focus:outline-none"
          >
            <option value={1}>Top 1 Line (Fastest)</option>
            <option value={2}>Top 2 Lines</option>
            <option value={3}>Top 3 Lines</option>
            <option value={4}>Top 4 Lines</option>
            <option value={5}>Top 5 Lines</option>
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-wider text-slate-400">
            <Cpu className="h-3 w-3 text-violet-300" />
            Threads
          </span>
          <select
            value={threads}
            onChange={(e) => setThreads(Number(e.target.value))}
            className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 font-mono text-xs font-bold text-white focus:border-violet-400 focus:outline-none"
          >
            {Array.from({ length: caps?.safeMaxThreads || 4 }).map((_, idx) => {
              const t = idx + 1;
              return (
                <option key={t} value={t}>
                  {t} {t === 1 ? 'Thread' : 'Threads'}
                </option>
              );
            })}
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-wider text-slate-400">
            <HardDrive className="h-3 w-3 text-violet-300" />
            Hash MB
          </span>
          <select
            value={hashMb}
            onChange={(e) => setHashMb(Number(e.target.value))}
            className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 font-mono text-xs font-bold text-white focus:border-violet-400 focus:outline-none"
          >
            {hashChoices.map((mb) => (
              <option key={mb} value={mb}>
                {mb} MB
              </option>
            ))}
          </select>
        </label>

        <div className="flex items-center gap-2">
          {searching ? (
            <button
              type="button"
              onClick={stopCurrentSearch}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-400/50 bg-rose-500/20 hover:bg-rose-500/30 px-4 py-2.5 text-xs font-bold text-rose-200 whitespace-nowrap w-full xl:w-auto"
            >
              <Square className="h-3.5 w-3.5 fill-rose-300" />
              <span>Stop ({(elapsedLiveMs / 1000).toFixed(1)}s)</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => startInfinitAnalysis(currentFen)}
              className="nexus-cta-primary inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-4 py-2.5 text-xs font-bold text-white whitespace-nowrap w-full xl:w-auto"
            >
              <Play className="h-3.5 w-3.5 fill-white" />
              <span>Deep Search</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,580px)_minmax(0,1fr)] gap-6 items-start">
        {/* Left Column: Eval Bar + Board + Variations/Transport */}
        <div className="space-y-3">
          <div className="flex items-stretch gap-3">
            {/* Evaluation Vertical Bar */}
            <div className="w-8 sm:w-9 rounded-xl border border-white/15 bg-[#0A0C12] overflow-hidden flex flex-col justify-between relative shrink-0 select-none">
              <div
                style={{
                  height: `${orientation === 'w' ? 100 - whiteWinPct : whiteWinPct}%`,
                  transition: 'height 300ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
                className={orientation === 'w' ? 'w-full bg-[#181B29]' : 'w-full bg-slate-100'}
              />
              <div
                style={{
                  height: `${orientation === 'w' ? whiteWinPct : 100 - whiteWinPct}%`,
                  transition: 'height 300ms cubic-bezier(0.22, 1, 0.36, 1)',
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

            <div className="flex-1 min-w-0 space-y-2.5">
              {variation && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-400/40 bg-violet-500/15 px-3.5 py-2 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-violet-200">
                    <GitBranch className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Side Variation from ply {variation.branchPly}:{' '}
                      {variation.plies.map((p) => p.san).join(' ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setVariation(null);
                      setCurrentPly(Math.min(variation.branchPly, mainlinePlies.length));
                    }}
                    className="rounded-lg bg-violet-400 hover:bg-violet-300 px-3 py-1 text-xs font-bold text-slate-950"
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
                boardLabel="INFINIT Analysis"
                onSelectPromo={(m) => exploreMove(m)}
                onCancelPromo={() => setPendingPromo(null)}
                onSquareClick={handleSquareClick}
                onMoveDrop={handleMoveDrop}
                onDragStartSquare={(r, c) => setSelectedSq([r, c])}
                canDragPiece={(r, c) => {
                  if (pendingPromo) return false;
                  const p = currentState.board[r][c];
                  return Boolean(p && p.color === currentState.turn);
                }}
                arrows={arrows}
                maxWidthClass="max-w-[540px]"
              />
            </div>
          </div>

          {/* Board Transport & Quick Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0D101B] p-2.5">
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
                onClick={() => loadInput('')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] px-2.5 py-1.5 font-semibold text-slate-300 hover:border-white/25"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          {/* Mainline Notation Selector */}
          {mainlinePlies.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-[#0D101B] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">Move History</span>
                <span className="font-mono text-slate-400 tabular-nums">
                  Ply {currentPly}/{activePlies.length}
                </span>
              </div>
              <div className="max-h-36 overflow-y-auto rounded-xl border border-white/10 bg-[#070910] p-2.5 font-mono text-xs flex flex-wrap gap-1 tabular-nums">
                {mainlinePlies.map((p, idx) => (
                  <button
                    key={p.ply}
                    type="button"
                    onClick={() => {
                      setVariation(null);
                      setCurrentPly(p.ply);
                    }}
                    className={`rounded px-1.5 py-0.5 transition-colors ${
                      !variation && currentPly === p.ply
                        ? 'bg-violet-600 text-white font-bold'
                        : 'hover:bg-white/10 text-slate-300'
                    }`}
                  >
                    {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ''}
                    {p.san}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: SEPARATED Verified Engine Calculations + AI Strategic Coach */}
        <div className="space-y-4">
          {/* SECTION 1: VERIFIED ENGINE CALCULATIONS */}
          <section
            aria-label="Verified Stockfish Engine Calculations"
            className="rounded-2xl border border-violet-500/35 bg-[#090B14] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-violet-300 font-bold">
                  Engine Calculations · Verified Stockfish Telemetry
                </div>
                <h2 className="font-display text-lg font-extrabold text-white mt-0.5 flex items-center gap-2">
                  <span>
                    {snapshot?.bestMoveSan
                      ? `Best Move: ${snapshot.bestMoveSan}`
                      : searching
                        ? 'Calculating...'
                        : 'No Legal Moves'}
                  </span>
                  {searching && <Loader2 className="h-4 w-4 animate-spin text-violet-400" />}
                </h2>
              </div>

              <div className="text-right font-mono tabular-nums">
                <div className="text-xl font-extrabold text-white">{evalText}</div>
                <div className="text-[11px] text-slate-400">
                  Depth {snapshot?.depth ?? '—'} / Sel {snapshot?.seldepth ?? '—'}
                </div>
              </div>
            </div>

            {/* WDL Probability Split Bar */}
            {snapshot?.wdl && (
              <div className="space-y-1">
                <div className="flex items-center justify-between font-mono text-[11px] text-slate-300 tabular-nums">
                  <span>White {snapshot.wdl.white.toFixed(1)}%</span>
                  <span className="text-slate-400">Draw {snapshot.wdl.draw.toFixed(1)}%</span>
                  <span>Black {snapshot.wdl.black.toFixed(1)}%</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900 border border-white/10 flex">
                  <div
                    style={{ width: `${snapshot.wdl.white}%` }}
                    className="h-full bg-slate-100 transition-all duration-300"
                  />
                  <div
                    style={{ width: `${snapshot.wdl.draw}%` }}
                    className="h-full bg-slate-500 transition-all duration-300"
                  />
                  <div
                    style={{ width: `${snapshot.wdl.black}%` }}
                    className="h-full bg-[#1C1F2E] transition-all duration-300"
                  />
                </div>
              </div>
            )}

            {/* Real Telemetry Readout Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-white/10 bg-[#05060B] p-3 font-mono text-xs tabular-nums">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Nodes</div>
                <div className="font-bold text-slate-200">{formatCount(snapshot?.nodes || 0)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Speed (NPS)</div>
                <div className="font-bold text-violet-300">
                  {snapshot?.nps ? `${formatCount(snapshot.nps)}/s` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Hash Usage</div>
                <div className="font-bold text-slate-200">
                  {((snapshot?.hashfull || 0) / 10).toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Think Time</div>
                <div className="font-bold text-slate-200">
                  {searching
                    ? `${(elapsedLiveMs / 1000).toFixed(1)}s`
                    : `${((snapshot?.thinkingTimeMs || 0) / 1000).toFixed(2)}s`}
                </div>
              </div>
            </div>

            {/* Principal Variation Lines */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="font-semibold text-slate-300">
                  Candidate Moves &amp; Continuations (Click Move to Explore Branch)
                </span>
                <span className="font-mono text-[11px] tabular-nums">
                  {snapshot?.engineConfig
                    ? `${snapshot.engineConfig.threads}T · ${snapshot.engineConfig.hashMb}MB`
                    : `${threads}T · ${hashMb}MB`}
                </span>
              </div>

              {(snapshot?.lines || []).length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-[#05060B] p-4 text-xs text-slate-400">
                  {searching
                    ? 'Streaming initial Stockfish 17.1 NNUE principal variations...'
                    : 'No candidate moves available in this terminal position.'}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {snapshot!.lines.map((line, idx) => (
                    <button
                      key={line.multipv}
                      type="button"
                      onClick={() => {
                        const mv = parseUciMove(currentState, line.bestMoveUci);
                        if (mv) exploreMove(mv);
                      }}
                      className={`w-full rounded-xl border p-3 text-left transition-colors flex items-start gap-3 text-xs ${
                        idx === 0
                          ? 'border-violet-400/40 bg-violet-500/10 hover:border-violet-400'
                          : 'border-white/10 bg-[#05060B] hover:border-white/25'
                      }`}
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
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-mono text-slate-100 leading-relaxed break-words">
                          {line.pvSan.join(' ')}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                          PV #{line.multipv} · Depth {line.depth}/{line.seldepth}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="text-[11px] font-mono text-slate-500">
              {snapshot?.engineConfig?.engineName || caps?.engineName || 'Stockfish 17.1 WASM'} ·{' '}
              {snapshot?.engineConfig?.nnueFiles?.join(' + ') || caps?.nnueFiles.join(' + ')}
            </div>
          </section>

          {/* SECTION 2: AI-GENERATED NATURAL-LANGUAGE EXPLANATION (SEPARATE FROM ENGINE CALCULATIONS) */}
          <section
            aria-label="AI Natural-Language Explanation"
            className="rounded-2xl border border-cyan-400/30 bg-[#080C16] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-300 font-bold">
                  AI Natural-Language Explanation · Separate from Engine Math
                </div>
                <h2 className="font-display text-lg font-bold text-white mt-0.5">
                  Strategic &amp; Tactical Coaching
                </h2>
              </div>

              <button
                type="button"
                disabled={explaining || !snapshot}
                onClick={() => void requestAiCoachExplanation()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 px-4 py-2 text-xs font-bold text-cyan-100 disabled:opacity-45 whitespace-nowrap"
              >
                {explaining ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Interpreting...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
                    <span>{explanation ? 'Refresh AI Explanation' : 'Explain Position & Strategy (AI)'}</span>
                  </>
                )}
              </button>
            </div>

            {explanationError && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200">
                {explanationError}
              </div>
            )}

            {!explanation && !explanationError && (
              <p className="text-xs text-slate-400 leading-relaxed">
                Click <strong className="text-slate-200">Explain Position &amp; Strategy (AI)</strong> to generate human-readable tactical themes, pawn-break plans, and candidate move reasoning strictly grounded in the verified Stockfish metrics above.
              </p>
            )}

            {explanation && (
              <div className="space-y-3.5 text-xs">
                <div className="rounded-xl border border-white/10 bg-[#05070E] p-3.5 text-slate-200 leading-relaxed">
                  {explanation.summary}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-white/10 bg-[#05070E] p-3.5 space-y-1.5">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-amber-300 font-bold">
                      Tactical Opportunities &amp; Threats
                    </div>
                    <ul className="space-y-1 text-slate-300 list-disc pl-4">
                      {explanation.tacticalThemes.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#05070E] p-3.5 space-y-1.5">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-300 font-bold">
                      Strategic Plans
                    </div>
                    <ul className="space-y-1 text-slate-300 list-disc pl-4">
                      {explanation.strategicPlans.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-[#05070E] p-3.5 space-y-1">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-cyan-300 font-bold">
                    Candidate Move Reasoning
                  </div>
                  <p className="text-slate-300 leading-relaxed">{explanation.candidateComparison}</p>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
