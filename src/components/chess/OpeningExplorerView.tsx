import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  FlipVertical2,
  Microscope,
  Play,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  applyMove,
  buildPgn,
  createInitialChessState,
  generateLegalMoves,
  moveToUci,
  parseUciMove,
  toAlgebraic,
  type ChessState,
  type Color,
  type Move,
} from '../../engine/chessEngine';
import { CHESS_OPENINGS, type ChessOpeningEntry } from '../../data/chessOpenings';
import { apiRequest } from '../../services/api';
import { useChessPreferences } from '../../services/chessPreferences';
import { ChessBoardView } from './ChessBoardView';

interface PlayedStep {
  san: string;
  uci: string;
  move: Move;
  stateAfter: ChessState;
}

interface ContinuationStat {
  uci: string;
  san: string;
  games: number;
  whiteWins: number;
  draws: number;
  blackWins: number;
}

interface OpeningStatsResponse {
  prefixUci: string[];
  totalGames: number;
  whiteWins: number;
  draws: number;
  blackWins: number;
  continuations: ContinuationStat[];
}

interface Props {
  onAnalyzePgn: (pgn: string, title?: string) => void;
  onPlayChess: () => void;
}

export function OpeningExplorerView({ onAnalyzePgn, onPlayChess }: Props) {
  const prefs = useChessPreferences();
  const [steps, setSteps] = useState<PlayedStep[]>([]);
  const [orientation, setOrientation] = useState<Color>('w');
  const [selectedSq, setSelectedSq] = useState<[number, number] | null>(null);
  const [pendingPromo, setPendingPromo] = useState<Move[] | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [familyFilter, setFamilyFilter] = useState<string>('All');
  const [stats, setStats] = useState<OpeningStatsResponse | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  const currentState = useMemo(
    () => (steps.length > 0 ? steps[steps.length - 1].stateAfter : createInitialChessState()),
    [steps]
  );
  const currentUci = useMemo(() => steps.map((s) => s.uci), [steps]);

  useEffect(() => {
    let cancelled = false;
    setLoadingStats(true);
    const param = encodeURIComponent(currentUci.join(','));
    apiRequest<OpeningStatsResponse>(`/api/chess/openings/stats?uci=${param}`)
      .then((res) => {
        if (!cancelled) setStats(res);
      })
      .catch(() => {
        if (!cancelled) setStats(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingStats(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUci.join(',')]);

  const matchedOpening = useMemo<ChessOpeningEntry | null>(() => {
    if (currentUci.length === 0) return null;
    let best: ChessOpeningEntry | null = null;
    for (const op of CHESS_OPENINGS) {
      if (op.uciMoves.length > currentUci.length) continue;
      let ok = true;
      for (let i = 0; i < op.uciMoves.length; i++) {
        if (op.uciMoves[i] !== currentUci[i]) {
          ok = false;
          break;
        }
      }
      if (ok && (!best || op.uciMoves.length > best.uciMoves.length)) {
        best = op;
      }
    }
    return best;
  }, [currentUci]);

  // Curated next repertoire branches from current prefix
  const repertoireBranches = useMemo(() => {
    const map = new Map<string, { uci: string; san: string; labels: string[] }>();
    for (const op of CHESS_OPENINGS) {
      if (op.uciMoves.length <= currentUci.length) continue;
      let ok = true;
      for (let i = 0; i < currentUci.length; i++) {
        if (op.uciMoves[i] !== currentUci[i]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const nextUci = op.uciMoves[currentUci.length];
      const nextSan = op.sanMoves[currentUci.length];
      const entry = map.get(nextUci) || { uci: nextUci, san: nextSan, labels: [] };
      entry.labels.push(`${op.eco} ${op.name}`);
      map.set(nextUci, entry);
    }
    return Array.from(map.values());
  }, [currentUci]);

  const legalMoves = useMemo(() => generateLegalMoves(currentState), [currentState]);
  const selectedTargets = useMemo(() => {
    if (!selectedSq) return [];
    return legalMoves.filter((m) => m.fr === selectedSq[0] && m.fc === selectedSq[1]);
  }, [legalMoves, selectedSq]);

  function pushMove(m: Move) {
    const next = applyMove(currentState, m);
    const san = toAlgebraic(currentState, m, next);
    setSteps((prev) => [...prev, { san, uci: moveToUci(m), move: m, stateAfter: next }]);
    setSelectedSq(null);
    setPendingPromo(null);
  }

  function playUciMove(uci: string) {
    const mv = parseUciMove(currentState, uci);
    if (mv) pushMove(mv);
  }

  function loadOpeningLine(op: ChessOpeningEntry) {
    let cursor = createInitialChessState();
    const built: PlayedStep[] = [];
    for (const uci of op.uciMoves) {
      const mv = parseUciMove(cursor, uci);
      if (!mv) break;
      const next = applyMove(cursor, mv);
      built.push({
        san: toAlgebraic(cursor, mv, next),
        uci,
        move: mv,
        stateAfter: next,
      });
      cursor = next;
    }
    setSteps(built);
    setSelectedSq(null);
    setPendingPromo(null);
  }

  function handleSquareClick(r: number, c: number) {
    if (pendingPromo) return;
    const matching = selectedTargets.filter((m) => m.tr === r && m.tc === c);
    if (matching.length > 0) {
      if (matching.length > 1 && matching[0].promo) {
        setPendingPromo(matching);
      } else {
        pushMove(matching[0]);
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

  const filteredOpenings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CHESS_OPENINGS.filter((op) => {
      if (familyFilter !== 'All' && op.family !== familyFilter) return false;
      if (!q) return true;
      return (
        op.name.toLowerCase().includes(q) ||
        op.eco.toLowerCase().includes(q) ||
        op.sanMoves.join(' ').toLowerCase().includes(q)
      );
    });
  }, [searchQuery, familyFilter]);

  const totalDb = stats?.totalGames || 0;
  const wPct = totalDb > 0 ? Math.round((stats!.whiteWins / totalDb) * 100) : 0;
  const dPct = totalDb > 0 ? Math.round((stats!.draws / totalDb) * 100) : 0;
  const bPct = totalDb > 0 ? Math.max(0, 100 - wPct - dPct) : 0;

  return (
    <div className="animate-panel-enter max-w-6xl mx-auto space-y-6">
      <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <BookOpen className="h-4 w-4" />
            <span>ECO Opening Theory &amp; Live Move Statistics</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            Opening Explorer
          </h1>
          <p className="text-xs text-slate-400">
            Play moves on the board or select any ECO system to inspect strategic ideas and real CHESS VOID game statistics.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              const pgn = buildPgn({
                movesSan: steps.map((s) => s.san),
                whiteName: 'White',
                blackName: 'Black',
                result: '*',
              });
              onAnalyzePgn(pgn, matchedOpening ? `${matchedOpening.eco} ${matchedOpening.name}` : 'Opening Study');
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 px-4 py-2 text-xs font-bold text-emerald-200"
          >
            <Microscope className="h-3.5 w-3.5" />
            <span>Open in Analysis</span>
          </button>
          <button
            type="button"
            onClick={onPlayChess}
            className="nexus-cta-primary inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white"
          >
            <Play className="h-3.5 w-3.5 fill-white" />
            <span>Play CHESS VOID</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] gap-6 items-start">
        {/* Interactive Board + Controls */}
        <div className="space-y-3">
          <ChessBoardView
            gameState={currentState}
            config={prefs}
            orientation={orientation}
            selected={selectedSq}
            legalTargets={selectedTargets}
            lastMove={steps.length > 0 ? steps[steps.length - 1].move : null}
            pendingPromo={pendingPromo}
            onSelectPromo={(m) => pushMove(m)}
            onCancelPromo={() => setPendingPromo(null)}
            onSquareClick={handleSquareClick}
            maxWidthClass="max-w-[520px]"
            boardContext="openings"
            boardLabel="Opening Explorer"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101320] p-3 text-xs">
            <div className="font-mono text-slate-300 truncate max-w-[300px]">
              {steps.length === 0 ? 'Starting Position' : steps.map((s) => s.san).join(' ')}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={steps.length === 0}
                onClick={() => setSteps((prev) => prev.slice(0, -1))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] px-2.5 py-1.5 font-semibold text-slate-300 hover:border-white/25 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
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
                disabled={steps.length === 0}
                onClick={() => setSteps([])}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] px-2.5 py-1.5 font-semibold text-slate-300 hover:border-white/25 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Side: Identified Opening + Live Database Stats + ECO Catalog */}
        <div className="space-y-4">
          {/* Current Position Identity */}
          <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-3">
            {matchedOpening ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-violet-300 border border-violet-400/35 bg-violet-500/15 rounded-lg px-2.5 py-1">
                    ECO {matchedOpening.eco}
                  </span>
                  <span className="text-[11px] font-semibold text-slate-400">
                    {matchedOpening.family}
                  </span>
                </div>
                <h2 className="font-display text-xl font-bold text-white">{matchedOpening.name}</h2>
                <p className="text-xs text-slate-300 leading-relaxed">{matchedOpening.summary}</p>
                <ul className="space-y-1 text-xs text-slate-400 list-disc pl-4">
                  {matchedOpening.keyIdeas.map((idea) => (
                    <li key={idea}>{idea}</li>
                  ))}
                </ul>
              </>
            ) : (
              <div>
                <h2 className="font-display text-lg font-bold text-white">
                  {steps.length === 0 ? 'Initial Position' : 'Custom / Sideline Position'}
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Play candidate moves on the board or select any line below to study opening theory.
                </p>
              </div>
            )}

            {/* Real CHESS VOID Database Win/Draw/Loss Breakdown */}
            <div className="pt-2 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">CHESS VOID Game Database</span>
                <span className="font-mono text-slate-400 tabular-nums">
                  {loadingStats ? 'Querying...' : `${totalDb} recorded games`}
                </span>
              </div>
              {totalDb > 0 ? (
                <>
                  <div className="h-3 w-full rounded-full overflow-hidden flex border border-white/10 bg-[#070910]">
                    <div style={{ width: `${wPct}%` }} className="bg-slate-100 h-full" />
                    <div style={{ width: `${dPct}%` }} className="bg-slate-500 h-full" />
                    <div style={{ width: `${bPct}%` }} className="bg-slate-900 h-full" />
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-slate-300 tabular-nums">
                    <span>White {wPct}%</span>
                    <span>Draw {dPct}%</span>
                    <span>Black {bPct}%</span>
                  </div>
                </>
              ) : (
                <p className="text-[11px] text-slate-500">
                  No completed CHESS VOID games have reached this exact line yet — play or explore theory continuations below.
                </p>
              )}
            </div>
          </div>

          {/* Candidate Continuations (Repertoire + Live DB) */}
          {(repertoireBranches.length > 0 || (stats?.continuations.length || 0) > 0) && (
            <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Candidate Continuations
              </h3>
              <div className="space-y-1.5">
                {repertoireBranches.map((br) => {
                  const dbMatch = stats?.continuations.find((c) => c.uci === br.uci);
                  return (
                    <button
                      key={`rep-${br.uci}`}
                      type="button"
                      onClick={() => playUciMove(br.uci)}
                      className="w-full rounded-xl border border-white/10 bg-[#070910] hover:border-violet-400/50 px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-white mr-2">{br.san}</span>
                        <span className="text-slate-400 truncate">{br.labels.slice(0, 2).join(' · ')}</span>
                      </div>
                      <span className="font-mono text-[11px] text-violet-300 tabular-nums shrink-0">
                        {dbMatch ? `${dbMatch.games} games` : 'ECO Theory'}
                      </span>
                    </button>
                  );
                })}

                {stats?.continuations
                  .filter((c) => !repertoireBranches.some((r) => r.uci === c.uci))
                  .map((c) => (
                    <button
                      key={`db-${c.uci}`}
                      type="button"
                      onClick={() => playUciMove(c.uci)}
                      className="w-full rounded-xl border border-white/10 bg-[#070910] hover:border-cyan-400/50 px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors"
                    >
                      <span className="font-mono font-bold text-white">{c.san}</span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {c.games} games ({c.whiteWins}W / {c.draws}D / {c.blackWins}B)
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          )}

          {/* ECO Opening Repertoire Catalog */}
          <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                ECO Opening Catalog ({filteredOpenings.length})
              </h3>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search ECO or opening..."
                  className="rounded-lg border border-white/10 bg-[#070910] pl-8 pr-3 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {['All', 'Open Games', 'Semi-Open', 'Closed Games', 'Indian Defenses', 'Flank'].map((fam) => (
                <button
                  key={fam}
                  type="button"
                  onClick={() => setFamilyFilter(fam)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold border ${
                    familyFilter === fam
                      ? 'border-violet-400 bg-violet-500/20 text-white'
                      : 'border-white/10 bg-[#070910] text-slate-400 hover:text-white'
                  }`}
                >
                  {fam}
                </button>
              ))}
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {filteredOpenings.map((op) => {
                const active = matchedOpening?.eco === op.eco && matchedOpening?.name === op.name;
                return (
                  <button
                    key={`${op.eco}-${op.name}`}
                    type="button"
                    onClick={() => loadOpeningLine(op)}
                    className={`w-full rounded-xl border p-3 text-left transition-all ${
                      active
                        ? 'border-violet-400 bg-violet-500/15'
                        : 'border-white/10 bg-[#070910] hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-xs font-bold text-white">{op.name}</span>
                      <span className="font-mono text-[11px] font-bold text-violet-300">{op.eco}</span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-400 truncate">
                      {op.sanMoves.join(' ')}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
