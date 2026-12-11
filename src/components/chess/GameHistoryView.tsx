import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Bot,
  CheckCircle2,
  Crown,
  Download,
  FlaskConical,
  History,
  Microscope,
  Play,
  Trophy,
  User as UserIcon,
} from 'lucide-react';
import { BOT_TIER_DEFINITIONS, CHESS_BOTS } from '../../data/chessBots';
import { apiRequest } from '../../services/api';
import type { UserProfile } from '../../types';
import type {
  ChessBotProfile,
  ChessProgressionSummary,
  CustomPositionRecord,
} from '../../types/chess';
import { useToast } from '../ToastContext';
import { BotAvatarSvg } from './BotAvatarSvg';

const GUEST_STORAGE_KEY = 'nexus_guest_custom_positions';

interface Props {
  user: UserProfile | null;
  onOpenAuth: () => void;
  onAnalyzePgn: (pgn: string, title?: string) => void;
  onChallengeBot: (bot: ChessBotProfile) => void;
  onLoadCustomFen: (fen: string) => void;
}

type HistoryFilter = 'all' | 'saved' | 'bot' | 'online' | 'custom';

export function GameHistoryView({
  user,
  onOpenAuth,
  onAnalyzePgn,
  onChallengeBot,
  onLoadCustomFen,
}: Props) {
  const { pushToast } = useToast();
  const [progression, setProgression] = useState<ChessProgressionSummary | null>(null);
  const [customPositions, setCustomPositions] = useState<CustomPositionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>('all');

  useEffect(() => {
    if (!user) {
      setProgression(null);
      try {
        const raw = localStorage.getItem(GUEST_STORAGE_KEY);
        setCustomPositions(raw ? (JSON.parse(raw) as CustomPositionRecord[]) : []);
      } catch {
        setCustomPositions([]);
      }
      return;
    }

    setLoading(true);
    Promise.all([
      apiRequest<ChessProgressionSummary>('/api/chess/progression'),
      apiRequest<{ positions: CustomPositionRecord[] }>('/api/chess/custom-positions'),
    ])
      .then(([prog, posRes]) => {
        setProgression(prog);
        setCustomPositions(posRes.positions || []);
      })
      .catch((err) => {
        pushToast(err instanceof Error ? err.message : 'Unable to load Chess progression.', 'error');
      })
      .finally(() => setLoading(false));
  }, [user?.id, pushToast]);

  const botRecordMap = useMemo(() => {
    const map: Record<string, ChessProgressionSummary['botRecords'][number]> = {};
    for (const rec of progression?.botRecords || []) {
      map[rec.bot_id] = rec;
    }
    return map;
  }, [progression]);

  const personalBests = useMemo(() => {
    const beatenBots = CHESS_BOTS.filter((b) => (botRecordMap[b.id]?.wins || 0) > 0);
    const highestBot = beatenBots.reduce<ChessBotProfile | null>(
      (best, b) => (!best || b.rating > best.rating ? b : best),
      null
    );
    const fastestWin = (progression?.botRecords || []).reduce<number | null>((minMoves, rec) => {
      if (typeof rec.fastest_win_moves === 'number' && rec.fastest_win_moves > 0) {
        return minMoves === null ? rec.fastest_win_moves : Math.min(minMoves, rec.fastest_win_moves);
      }
      return minMoves;
    }, null);
    return {
      botsDefeated: beatenBots.length,
      highestBot,
      fastestWin,
      totalGames: progression?.recentGames.length || 0,
    };
  }, [botRecordMap, progression]);

  const filteredGames = useMemo(() => {
    const list = progression?.recentGames || [];
    if (filter === 'saved') return list.filter((g) => Boolean(g.is_saved));
    if (filter === 'bot') return list.filter((g) => g.mode === 'bot');
    if (filter === 'online') return list.filter((g) => g.mode === 'online');
    if (filter === 'custom') return list.filter((g) => g.mode === 'custom' || g.mode === 'experimental');
    return list;
  }, [progression, filter]);

  async function toggleSaveGame(gameId: string, currentSaved: boolean) {
    try {
      const res = await apiRequest<{ is_saved: boolean }>(
        `/api/chess/games/${encodeURIComponent(gameId)}/save`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_saved: !currentSaved }),
        }
      );
      setProgression((prev) =>
        prev
          ? {
              ...prev,
              recentGames: prev.recentGames.map((g) =>
                g.id === gameId ? { ...g, is_saved: res.is_saved } : g
              ),
            }
          : prev
      );
      pushToast(res.is_saved ? 'Bookmarked to Saved Games.' : 'Removed bookmark.', 'info');
    } catch {
      pushToast('Failed to update bookmark.', 'error');
    }
  }

  function downloadPgn(pgn: string, id: string) {
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-chess-${id}.pgn`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="animate-panel-enter max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <History className="h-4 w-4" />
            <span>Chess Mastery &amp; Match Archive</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            Game History, Bots Defeated &amp; Saved Boards
          </h1>
          <p className="text-xs text-slate-400">
            Track victories against 400–3500 ELO AI opponents, revisit bookmarked games, and reload saved Custom Board Lab setups.
          </p>
        </div>

        {!user && (
          <button
            type="button"
            onClick={onOpenAuth}
            className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2.5 text-xs font-bold text-white"
          >
            <UserIcon className="h-4 w-4" />
            <span>Sign In to Sync Progression</span>
          </button>
        )}
      </div>

      {/* Personal Bests & Rating Summary */}
      {user && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Bots Defeated
            </div>
            <div className="font-mono text-2xl font-extrabold text-emerald-300 tabular-nums">
              {personalBests.botsDefeated} / {CHESS_BOTS.length}
            </div>
            <div className="text-[11px] text-slate-400">
              Highest: {personalBests.highestBot ? `${personalBests.highestBot.name} (${personalBests.highestBot.rating})` : 'None yet'}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Online Ratings
            </div>
            <div className="font-mono text-2xl font-extrabold text-white tabular-nums">
              {progression?.ratings.blitz ?? 1200} <span className="text-xs text-violet-300 font-normal">Blitz</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums">
              Bullet {progression?.ratings.bullet ?? 1200} · Rapid {progression?.ratings.rapid ?? 1200}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Puzzle Rating &amp; Best Mate
            </div>
            <div className="font-mono text-2xl font-extrabold text-cyan-300 tabular-nums">
              {progression?.ratings.puzzle_rating ?? 1200}
            </div>
            <div className="text-[11px] text-slate-400">
              Fastest Bot Win: {personalBests.fastestWin ? `${personalBests.fastestWin} moves` : '—'}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Saved Archives
            </div>
            <div className="font-mono text-2xl font-extrabold text-amber-300 tabular-nums">
              {personalBests.totalGames} Games
            </div>
            <div className="text-[11px] text-slate-400">
              {customPositions.length} Custom Board Setups
            </div>
          </div>
        </div>
      )}

      {/* Bot Gauntlet Completion Tracker */}
      <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-300" />
            <h2 className="font-display text-base font-bold text-white">
              AI Bot Gauntlet Progress (400 – 3500 ELO)
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">
            Ratings represent calibrated engine strength estimates
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {CHESS_BOTS.map((bot) => {
            const rec = botRecordMap[bot.id];
            const won = (rec?.wins || 0) > 0;
            return (
              <div
                key={bot.id}
                className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                  bot.isFinalBoss
                    ? 'border-amber-400/40 bg-gradient-to-r from-[#18102D] to-[#0B1726]'
                    : won
                      ? 'border-emerald-400/35 bg-emerald-500/10'
                      : 'border-white/10 bg-[#070910]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <BotAvatarSvg bot={bot} className="w-9 h-9 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-xs font-bold text-white truncate">
                        {bot.isFinalBoss ? `♛ ${bot.name}` : bot.name}
                      </span>
                      <span className="font-mono text-[11px] font-bold text-violet-300 tabular-nums">
                        {bot.rating}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {bot.tier} ·{' '}
                      {rec
                        ? `${rec.wins}W-${rec.losses}L-${rec.draws}D${rec.fastest_win_moves ? ` · Best ${rec.fastest_win_moves}m` : ''}`
                        : BOT_TIER_DEFINITIONS.find((d) => d.tier === bot.tier)?.eloRange}
                    </div>
                  </div>
                </div>
                {won ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                ) : (
                  <button
                    type="button"
                    onClick={() => onChallengeBot(bot)}
                    className="rounded-lg border border-white/15 bg-white/5 hover:border-violet-400 px-2.5 py-1 text-[11px] font-semibold text-white shrink-0"
                  >
                    Fight
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Saved Custom Positions */}
      {customPositions.length > 0 && (
        <section className="rounded-2xl border border-cyan-400/20 bg-[#101320] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-cyan-300" />
            <h2 className="font-display text-base font-bold text-white">
              Saved Custom Board Lab Positions ({customPositions.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {customPositions.map((pos) => (
              <div
                key={pos.id}
                className="rounded-xl border border-white/10 bg-[#070910] p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">{pos.name}</div>
                  <div className="text-[11px] text-slate-400">
                    {pos.mode === 'experimental' ? 'Experimental Mode' : 'Standard Legal Chess'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onLoadCustomFen(pos.fen)}
                  className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 hover:bg-cyan-500/30 px-2.5 py-1.5 text-xs font-bold text-cyan-200 shrink-0"
                >
                  <Play className="h-3 w-3" />
                  <span>Open Lab</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent Match History */}
      <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-bold text-white">Match Archive</h2>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All Games'],
                ['saved', 'Saved Bookmarks'],
                ['bot', 'Bot Battles'],
                ['online', 'Online'],
                ['custom', 'Custom / Experimental'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filter === id
                    ? 'border-violet-400 bg-violet-600/25 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!user ? (
          <p className="text-xs text-slate-400 py-4">
            Sign in to save completed games, bookmarks, and bot mastery records across sessions.
          </p>
        ) : loading ? (
          <p className="text-xs text-slate-400 py-4">Loading your chess archive...</p>
        ) : filteredGames.length === 0 ? (
          <p className="text-xs text-slate-400 py-4">
            No games match this filter yet. Play a match in CHESS VOID or against a bot to record your history.
          </p>
        ) : (
          <div className="divide-y divide-white/10">
            {filteredGames.map((g) => (
              <div
                key={g.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {g.mode === 'bot' ? (
                    <Bot className="h-4 w-4 text-violet-300 shrink-0" />
                  ) : g.mode === 'experimental' || g.mode === 'custom' ? (
                    <FlaskConical className="h-4 w-4 text-cyan-300 shrink-0" />
                  ) : (
                    <Crown className="h-4 w-4 text-emerald-300 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">
                      {g.white_name} vs {g.black_name} ·{' '}
                      <span className="font-mono text-violet-300">{g.result}</span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {g.termination} · {g.time_control} · {g.mode}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void toggleSaveGame(g.id, Boolean(g.is_saved))}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold ${
                      g.is_saved
                        ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                        : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    <span>{g.is_saved ? 'Saved' : 'Save'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadPgn(g.pgn, g.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] hover:border-white/25 px-2.5 py-1.5 font-semibold text-slate-300"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>PGN</span>
                  </button>
                  {g.mode !== 'experimental' && (
                    <button
                      type="button"
                      onClick={() => onAnalyzePgn(g.pgn, `${g.white_name} vs ${g.black_name}`)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1.5 font-semibold text-emerald-200"
                    >
                      <Microscope className="h-3.5 w-3.5" />
                      <span>Analyze</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
