import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Crown,
  Microscope,
  Play,
  RotateCcw,
  Shield,
  Swords,
  Trophy,
} from 'lucide-react';
import { ALL_BRAWL_OPPONENTS } from '../../data/brawlPersonalities';
import { formatBotRating, getBotById, INFINIT_ENTITY, isInfinitBot } from '../../data/chessBots';
import type {
  BrawlCompletedGameRecord,
  BrawlTournamentFormat,
  BrawlTournamentMatch,
  BrawlTournamentSize,
  BrawlTournamentStanding,
  ChessBotProfile,
} from '../../types/chess';
import { BotAvatarSvg } from './BotAvatarSvg';

export interface ActiveTournamentPlan {
  id: string;
  title: string;
  format: BrawlTournamentFormat;
  size: BrawlTournamentSize;
  bestOf: 1 | 3 | 5;
  entrantIds: string[];
  matches: BrawlTournamentMatch[];
  championBotId: string | null;
  fairThinkMs: number;
}

interface Props {
  activeTournament: ActiveTournamentPlan | null;
  activeMatchId: string | null;
  completedGames: BrawlCompletedGameRecord[];
  autoAdvance: boolean;
  battleRunning: boolean;
  onCreateTournament: (plan: ActiveTournamentPlan) => void;
  onLaunchTournamentMatch: (match: BrawlTournamentMatch) => void;
  onToggleAutoAdvance: (next: boolean) => void;
  onResetTournament: () => void;
  onReplayGame: (game: BrawlCompletedGameRecord) => void;
  onAnalyzeGame: (pgn: string, title?: string, useInfinit?: boolean) => void;
}

const DEFAULT_4_SEEDS = [
  'bot_rookie_400',
  'bot_hunter_1950',
  'bot_grandmaster_2760',
  INFINIT_ENTITY.id,
];

const DEFAULT_8_SEEDS = [
  'bot_rookie_400',
  'bot_nyx_900',
  'bot_tactician_1150',
  'bot_strategist_1800',
  'bot_hunter_1950',
  'bot_viktor_2460',
  'bot_grandmaster_2760',
  INFINIT_ENTITY.id,
];

export function buildTournamentMatches(
  format: BrawlTournamentFormat,
  size: BrawlTournamentSize,
  entrantIds: string[],
  bestOf: 1 | 3 | 5
): BrawlTournamentMatch[] {
  if (format === 'duel') {
    return [
      {
        id: `t_duel_1`,
        round: 1,
        roundLabel: bestOf === 1 ? 'Championship Duel' : `Best of ${bestOf} Duel`,
        bracketIndex: 0,
        whiteBotId: entrantIds[0],
        blackBotId: entrantIds[1],
        status: 'pending',
        winnerBotId: null,
        resultText: null,
        whiteScore: 0,
        blackScore: 0,
        gamesPlayed: 0,
        bestOf,
      },
    ];
  }

  if (format === 'round_robin') {
    const matches: BrawlTournamentMatch[] = [];
    let idx = 0;
    for (let i = 0; i < entrantIds.length; i++) {
      for (let j = i + 1; j < entrantIds.length; j++) {
        // Alternate white/black balance cleanly
        const swap = (i + j) % 2 === 1;
        matches.push({
          id: `t_rr_${i}_${j}`,
          round: 1,
          roundLabel: `Round-Robin Fixture ${idx + 1}`,
          bracketIndex: idx,
          whiteBotId: swap ? entrantIds[j] : entrantIds[i],
          blackBotId: swap ? entrantIds[i] : entrantIds[j],
          status: 'pending',
          winnerBotId: null,
          resultText: null,
          whiteScore: 0,
          blackScore: 0,
          gamesPlayed: 0,
          bestOf,
        });
        idx += 1;
      }
    }
    return matches;
  }

  // Knockout bracket (4 or 8 entrants)
  const matches: BrawlTournamentMatch[] = [];
  const totalRounds = size === 8 ? 3 : 2;
  const r1Count = size / 2;
  for (let i = 0; i < r1Count; i++) {
    matches.push({
      id: `t_ko_r1_${i}`,
      round: 1,
      roundLabel: size === 8 ? `Quarterfinal ${i + 1}` : `Semifinal ${i + 1}`,
      bracketIndex: i,
      whiteBotId: entrantIds[i * 2] || null,
      blackBotId: entrantIds[i * 2 + 1] || null,
      status: 'pending',
      winnerBotId: null,
      resultText: null,
      whiteScore: 0,
      blackScore: 0,
      gamesPlayed: 0,
      bestOf,
    });
  }

  if (totalRounds === 3) {
    for (let i = 0; i < 2; i++) {
      matches.push({
        id: `t_ko_r2_${i}`,
        round: 2,
        roundLabel: `Semifinal ${i + 1}`,
        bracketIndex: i,
        whiteBotId: null,
        blackBotId: null,
        status: 'pending',
        winnerBotId: null,
        resultText: null,
        whiteScore: 0,
        blackScore: 0,
        gamesPlayed: 0,
        bestOf,
      });
    }
  }

  matches.push({
    id: `t_ko_final`,
    round: totalRounds,
    roundLabel: 'Grand Final',
    bracketIndex: 0,
    whiteBotId: null,
    blackBotId: null,
    status: 'pending',
    winnerBotId: null,
    resultText: null,
    whiteScore: 0,
    blackScore: 0,
    gamesPlayed: 0,
    bestOf,
  });

  return matches;
}

export function BrawlTournamentPanel({
  activeTournament,
  activeMatchId,
  completedGames,
  autoAdvance,
  battleRunning,
  onCreateTournament,
  onLaunchTournamentMatch,
  onToggleAutoAdvance,
  onResetTournament,
  onReplayGame,
  onAnalyzeGame,
}: Props) {
  const [format, setFormat] = useState<BrawlTournamentFormat>('knockout');
  const [size, setSize] = useState<BrawlTournamentSize>(4);
  const [bestOf, setBestOf] = useState<1 | 3 | 5>(1);
  const [fairThinkMs, setFairThinkMs] = useState<number>(650);
  const [selectedIds, setSelectedIds] = useState<string[]>(DEFAULT_4_SEEDS);

  function handleFormatChange(nextFormat: BrawlTournamentFormat) {
    setFormat(nextFormat);
    if (nextFormat === 'duel') {
      setSize(2);
      setBestOf(3);
      setSelectedIds(['bot_grandmaster_2760', INFINIT_ENTITY.id]);
    } else if (size === 2) {
      setSize(4);
      setSelectedIds(DEFAULT_4_SEEDS);
    }
  }

  function handleSizeChange(nextSize: BrawlTournamentSize) {
    setSize(nextSize);
    if (nextSize === 2) {
      setFormat('duel');
      setBestOf(3);
      setSelectedIds([selectedIds[0] || 'bot_grandmaster_2760', selectedIds[1] || INFINIT_ENTITY.id]);
    } else if (nextSize === 4) {
      if (format === 'duel') setFormat('knockout');
      setSelectedIds(DEFAULT_4_SEEDS);
    } else {
      if (format === 'duel') setFormat('knockout');
      setSelectedIds(DEFAULT_8_SEEDS);
    }
  }

  function updateSlot(index: number, botId: string) {
    setSelectedIds((prev) => {
      const next = [...prev];
      next[index] = botId;
      return next;
    });
  }

  function startTournament() {
    const entrants = selectedIds.slice(0, size);
    const matches = buildTournamentMatches(format, size, entrants, bestOf);
    const labelMap: Record<BrawlTournamentFormat, string> = {
      duel: `Best of ${bestOf} Machine Duel`,
      round_robin: `${size}-Engine Round-Robin`,
      knockout: `${size}-Engine Knockout Cup`,
    };
    onCreateTournament({
      id: `tourney_${Date.now().toString(36)}`,
      title: labelMap[format],
      format,
      size,
      bestOf,
      entrantIds: entrants,
      matches,
      championBotId: null,
      fairThinkMs,
    });
  }

  const standings = useMemo<BrawlTournamentStanding[]>(() => {
    if (!activeTournament) return [];
    const map = new Map<string, BrawlTournamentStanding>();
    for (const id of activeTournament.entrantIds) {
      if (!map.has(id)) {
        map.set(id, { botId: id, played: 0, wins: 0, draws: 0, losses: 0, points: 0 });
      }
    }
    for (const m of activeTournament.matches) {
      if (m.status !== 'completed' || !m.whiteBotId || !m.blackBotId) continue;
      const w = map.get(m.whiteBotId);
      const b = map.get(m.blackBotId);
      if (!w || !b) continue;
      w.played += 1;
      b.played += 1;
      if (m.winnerBotId === m.whiteBotId) {
        w.wins += 1;
        w.points += 1;
        b.losses += 1;
      } else if (m.winnerBotId === m.blackBotId) {
        b.wins += 1;
        b.points += 1;
        w.losses += 1;
      } else {
        w.draws += 1;
        b.draws += 1;
        w.points += 0.5;
        b.points += 0.5;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.points - a.points || b.wins - a.wins);
  }, [activeTournament]);

  const championBot: ChessBotProfile | null = activeTournament?.championBotId
    ? getBotById(activeTournament.championBotId)
    : null;

  const nextPlayableMatch = useMemo(
    () =>
      activeTournament?.matches.find(
        (m) => m.status === 'pending' && Boolean(m.whiteBotId && m.blackBotId)
      ) || null,
    [activeTournament]
  );

  if (!activeTournament) {
    return (
      <div className="rounded-3xl border border-white/10 bg-[#0D101B] p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-300">
              <Trophy className="h-4 w-4" />
              <span>AI Championship Organizer</span>
            </div>
            <h2 className="font-display text-2xl font-extrabold text-white">
              Engine DEATHBATTEL Tournaments
            </h2>
            <p className="text-xs text-slate-400">
              Organize 2-engine Best-of-N duels, 4-engine or 8-engine Round-Robin leagues, or Knockout brackets with consistent computational budgets.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 text-xs text-slate-300 font-mono tabular-nums">
            <Shield className="h-4 w-4 text-emerald-400" />
            <span>Equal Think Budget: {(fairThinkMs / 1000).toFixed(2)}s / move</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-400">Competition Format</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'knockout', label: 'Knockout' },
                  { id: 'round_robin', label: 'Round-Robin' },
                  { id: 'duel', label: 'BoN Duel' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleFormatChange(opt.id)}
                  className={`rounded-xl border px-2.5 py-2 text-xs font-bold whitespace-nowrap transition-colors ${
                    format === opt.id
                      ? 'border-violet-400 bg-violet-500/20 text-white'
                      : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-400">Entrants</span>
            <div className="grid grid-cols-3 gap-1.5">
              {([2, 4, 8] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => handleSizeChange(n)}
                  className={`rounded-xl border px-2.5 py-2 text-xs font-mono font-bold whitespace-nowrap transition-colors ${
                    size === n
                      ? 'border-cyan-400 bg-cyan-500/20 text-white'
                      : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                  }`}
                >
                  {n} Engines
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-400">Series Length</span>
            <div className="grid grid-cols-3 gap-1.5">
              {([1, 3, 5] as const).map((bo) => (
                <button
                  key={bo}
                  type="button"
                  onClick={() => setBestOf(bo)}
                  className={`rounded-xl border px-2.5 py-2 text-xs font-mono font-bold whitespace-nowrap transition-colors ${
                    bestOf === bo
                      ? 'border-amber-400 bg-amber-500/20 text-white'
                      : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                  }`}
                >
                  {bo === 1 ? 'Single' : `Bo${bo}`}
                </button>
              ))}
            </div>
          </div>

          <label className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-400">Fair Engine Think Budget</span>
            <select
              value={fairThinkMs}
              onChange={(e) => setFairThinkMs(Number(e.target.value))}
              className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-xs font-mono font-bold text-white focus:border-violet-400 focus:outline-none"
            >
              <option value={400}>0.40s Rapid Brawl</option>
              <option value={650}>0.65s Standard</option>
              <option value={1100}>1.10s Deep</option>
              <option value={2000}>2.00s Championship</option>
            </select>
          </label>
        </div>

        {/* Seed Picker Grid */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-300">
              Tournament Lineup ({size} Competitors · ∞ INFINIT Eligible)
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(size === 8 ? DEFAULT_8_SEEDS : size === 4 ? DEFAULT_4_SEEDS : ['bot_rookie_400', 'bot_grandmaster_2760'])
                }
                className="rounded-lg border border-white/10 bg-[#070910] hover:border-white/25 px-2.5 py-1 text-[11px] font-semibold text-slate-300"
              >
                Load Featured Seeds
              </button>
              <button
                type="button"
                onClick={() => {
                  const shuffled = [...ALL_BRAWL_OPPONENTS]
                    .sort(() => Math.random() - 0.5)
                    .slice(0, size)
                    .map((b) => b.id);
                  setSelectedIds(shuffled);
                }}
                className="rounded-lg border border-white/10 bg-[#070910] hover:border-white/25 px-2.5 py-1 text-[11px] font-semibold text-slate-300"
              >
                Randomize Roster
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {Array.from({ length: size }).map((_, idx) => {
              const bot = getBotById(selectedIds[idx]) || INFINIT_ENTITY;
              return (
                <div
                  key={idx}
                  className="rounded-2xl border border-white/10 bg-[#070910] p-3 space-y-2"
                >
                  <div className="flex items-center gap-2.5">
                    <BotAvatarSvg bot={bot} className="w-10 h-10 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-mono text-slate-400">Seed #{idx + 1}</div>
                      <div className="text-xs font-bold text-white truncate">{bot.name}</div>
                    </div>
                  </div>
                  <select
                    value={bot.id}
                    onChange={(e) => updateSlot(idx, e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-[#0D101B] px-2.5 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
                  >
                    {ALL_BRAWL_OPPONENTS.map((cand) => (
                      <option key={cand.id} value={cand.id} className="bg-[#0B0E1A]">
                        {cand.name} ({isInfinitBot(cand) ? 'UNRATED · ∞' : `${cand.rating} ELO`})
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={startTournament}
            className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 px-6 py-3 text-xs font-extrabold uppercase tracking-wider text-white whitespace-nowrap"
          >
            <Trophy className="h-4 w-4" />
            <span>Create Tournament Bracket</span>
          </button>
        </div>
      </div>
    );
  }

  const roundsMap = new Map<number, BrawlTournamentMatch[]>();
  for (const m of activeTournament.matches) {
    const arr = roundsMap.get(m.round) || [];
    arr.push(m);
    roundsMap.set(m.round, arr);
  }

  const tournamentGames = completedGames.filter((g) => g.tournamentMatchId);

  return (
    <div className="space-y-5">
      {/* Tournament Header & Controls */}
      <div className="rounded-3xl border border-violet-400/35 bg-[#0D101B] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-300">
            <Trophy className="h-4 w-4" />
            <span>{activeTournament.title}</span>
            <span className="text-white/25">·</span>
            <span className="font-mono text-slate-300 tabular-nums">
              {activeTournament.matches.filter((m) => m.status === 'completed').length}/
              {activeTournament.matches.length} Fixtures Complete
            </span>
          </div>
          {championBot ? (
            <h2 className="font-display text-xl sm:text-2xl font-extrabold text-white flex items-center gap-2">
              <Crown className="h-5 w-5 text-amber-300" />
              <span>Champion: {championBot.name} ({formatBotRating(championBot)})</span>
            </h2>
          ) : (
            <h2 className="font-display text-xl font-extrabold text-white">
              Live Tournament Stage
            </h2>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleAutoAdvance(!autoAdvance)}
            className={`rounded-xl border px-3.5 py-2 text-xs font-bold whitespace-nowrap transition-colors ${
              autoAdvance
                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                : 'border-white/15 bg-[#070910] text-slate-300'
            }`}
          >
            Auto-Run Bracket: {autoAdvance ? 'On' : 'Off'}
          </button>

          {nextPlayableMatch && !battleRunning && (
            <button
              type="button"
              onClick={() => onLaunchTournamentMatch(nextPlayableMatch)}
              className="nexus-cta-primary inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-600 px-4 py-2 text-xs font-bold text-white whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5 fill-white" />
              <span>Run Next Match</span>
            </button>
          )}

          <button
            type="button"
            onClick={onResetTournament}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-rose-400/50 px-3.5 py-2 text-xs font-semibold text-slate-300 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>New Tournament</span>
          </button>
        </div>
      </div>

      {/* Brackets & Standings */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        <div className="rounded-3xl border border-white/10 bg-[#0D101B] p-5 space-y-4">
          <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
            <Swords className="h-4 w-4 text-violet-400" />
            <span>
              {activeTournament.format === 'round_robin'
                ? 'Schedule & Matchups'
                : activeTournament.format === 'duel'
                  ? 'Series Matchup'
                  : 'Elimination Bracket'}
            </span>
          </h3>

          <div
            className={`grid gap-4 ${
              roundsMap.size >= 3
                ? 'grid-cols-1 md:grid-cols-3'
                : roundsMap.size === 2
                  ? 'grid-cols-1 md:grid-cols-2'
                  : 'grid-cols-1 md:grid-cols-2'
            }`}
          >
            {Array.from(roundsMap.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([roundNum, fixtures]) => (
                <div key={roundNum} className="space-y-3">
                  {roundsMap.size > 1 && (
                    <div className="text-xs font-mono font-bold uppercase tracking-wider text-violet-300">
                      Round {roundNum}
                    </div>
                  )}
                  {fixtures.map((m) => {
                    const wBot = m.whiteBotId ? getBotById(m.whiteBotId) : null;
                    const bBot = m.blackBotId ? getBotById(m.blackBotId) : null;
                    const isCurrent = m.id === activeMatchId;
                    const isReady = Boolean(wBot && bBot && m.status === 'pending');

                    return (
                      <div
                        key={m.id}
                        className={`rounded-2xl border p-3.5 space-y-2.5 ${
                          isCurrent
                            ? 'border-violet-400 bg-violet-500/15'
                            : m.status === 'completed'
                              ? 'border-emerald-400/30 bg-[#080C15]'
                              : 'border-white/10 bg-[#070910]'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                          <span>{m.roundLabel}</span>
                          {m.status === 'completed' ? (
                            <span className="text-emerald-300 inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3 w-3" />
                              {m.resultText}
                            </span>
                          ) : isCurrent ? (
                            <span className="text-cyan-300 font-bold">In Arena</span>
                          ) : m.bestOf > 1 ? (
                            <span className="tabular-nums">
                              {m.whiteScore ?? 0} – {m.blackScore ?? 0} (Bo{m.bestOf})
                            </span>
                          ) : (
                            <span>Pending</span>
                          )}
                        </div>

                        <div className="space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-semibold truncate ${
                                m.winnerBotId && m.winnerBotId === wBot?.id
                                  ? 'text-emerald-300 font-bold'
                                  : 'text-white'
                              }`}
                            >
                              {wBot ? `${wBot.name}` : 'TBD'}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                              {wBot ? formatBotRating(wBot) : '—'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-semibold truncate ${
                                m.winnerBotId && m.winnerBotId === bBot?.id
                                  ? 'text-emerald-300 font-bold'
                                  : 'text-white'
                              }`}
                            >
                              {bBot ? `${bBot.name}` : 'TBD'}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                              {bBot ? formatBotRating(bBot) : '—'}
                            </span>
                          </div>
                        </div>

                        {isReady && !battleRunning && (
                          <button
                            type="button"
                            onClick={() => onLaunchTournamentMatch(m)}
                            className="w-full rounded-lg border border-violet-400/40 bg-violet-500/20 hover:bg-violet-500/30 py-1.5 text-[11px] font-bold text-white"
                          >
                            Launch Match in Arena
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
          </div>
        </div>

        {/* Standings Table */}
        <div className="rounded-3xl border border-white/10 bg-[#0D101B] p-5 space-y-4">
          <h3 className="font-display text-base font-bold text-white">Standings</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-400">
                  <th className="py-2 pr-2">#</th>
                  <th className="py-2 pr-2">Engine</th>
                  <th className="py-2 px-1.5 text-right font-mono">W-D-L</th>
                  <th className="py-2 pl-2 text-right font-mono">Pts</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((row, idx) => {
                  const bot = getBotById(row.botId);
                  return (
                    <tr key={row.botId} className="border-b border-white/5 text-slate-200">
                      <td className="py-2 pr-2 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                      <td className="py-2 pr-2 font-semibold text-white truncate max-w-[140px]">
                        {bot?.name || row.botId}
                      </td>
                      <td className="py-2 px-1.5 text-right font-mono tabular-nums text-slate-300">
                        {row.wins}-{row.draws}-{row.losses}
                      </td>
                      <td className="py-2 pl-2 text-right font-mono font-bold text-violet-300 tabular-nums">
                        {row.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {tournamentGames.length > 0 && (
            <div className="pt-2 border-t border-white/10 space-y-2">
              <div className="text-xs font-bold text-white">Completed Match Archives</div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {tournamentGames.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-xl border border-white/10 bg-[#070910] p-2.5 text-[11px] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">
                        {g.whiteName} vs {g.blackName}
                      </div>
                      <div className="text-slate-400 font-mono tabular-nums">
                        {g.result} · {g.movesCount} moves
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onReplayGame(g)}
                        className="rounded-md border border-white/15 bg-[#121628] px-2 py-1 text-[10px] font-bold text-slate-200 hover:border-white/30"
                      >
                        Replay
                      </button>
                      <button
                        type="button"
                        onClick={() => onAnalyzeGame(g.pgn, `${g.whiteName} vs ${g.blackName}`, false)}
                        title="Open in Analysis Lab"
                        className="rounded-md border border-violet-400/35 bg-violet-500/15 p-1 text-violet-200 hover:bg-violet-500/25"
                      >
                        <Microscope className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
