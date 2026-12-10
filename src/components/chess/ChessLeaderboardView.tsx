import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Clock,
  Crown,
  Flame,
  Microscope,
  Puzzle,
  Shield,
  Trophy,
  User as UserIcon,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import type { UserProfile } from '../../types';

export type LeaderboardCategory = 'blitz' | 'bullet' | 'rapid' | 'classical' | 'puzzle';

export interface ChessLeaderboardEntry {
  rank: number;
  user_id: string;
  username: string;
  rating: number;
  bullet: number;
  blitz: number;
  rapid: number;
  classical: number;
  puzzle_rating: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  best_puzzle_streak: number;
}

export interface ChessGameSummary {
  id: string;
  mode: string;
  time_control: string;
  rated: number;
  white_user_id: string | null;
  white_name: string;
  white_rating: number;
  black_user_id: string | null;
  black_name: string;
  black_rating: number;
  bot_id: string | null;
  result: string;
  termination: string;
  winner_color: 'w' | 'b' | null;
  white_delta: number;
  black_delta: number;
  final_fen: string;
  pgn: string;
  duration_ms: number;
  created_at: string;
}

export interface ChessProfileResponse {
  user: {
    id: string;
    username: string;
    bio: string;
    created_at: string;
  };
  ratings: {
    bullet: number;
    blitz: number;
    rapid: number;
    classical: number;
    puzzle_rating: number;
    games_played: number;
    wins: number;
    losses: number;
    draws: number;
    puzzle_streak: number;
    best_puzzle_streak: number;
  };
  ratingHistory: Array<{
    id: string;
    category: string;
    rating: number;
    delta: number;
    game_id: string | null;
    created_at: string;
  }>;
  recentGames: ChessGameSummary[];
}

interface Props {
  user: UserProfile | null;
  onPlayOnline: () => void;
  onAnalyzeGame?: (pgn: string, title?: string) => void;
}

const CATEGORIES: Array<{ id: LeaderboardCategory; label: string; icon: typeof Zap }> = [
  { id: 'blitz', label: 'Blitz', icon: Zap },
  { id: 'bullet', label: 'Bullet', icon: Flame },
  { id: 'rapid', label: 'Rapid', icon: Clock },
  { id: 'classical', label: 'Classical', icon: Shield },
  { id: 'puzzle', label: 'Puzzles', icon: Puzzle },
];

export function ChessLeaderboardView({ user, onPlayOnline, onAnalyzeGame }: Props) {
  const [category, setCategory] = useState<LeaderboardCategory>('blitz');
  const [entries, setEntries] = useState<ChessLeaderboardEntry[]>([]);
  const [myEntry, setMyEntry] = useState<ChessLeaderboardEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedUsername, setSelectedUsername] = useState<string | null>(null);
  const [inspectedProfile, setInspectedProfile] = useState<ChessProfileResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiRequest<{
      category: LeaderboardCategory;
      entries: ChessLeaderboardEntry[];
      myEntry: ChessLeaderboardEntry | null;
    }>(`/api/chess/leaderboard?category=${category}`)
      .then((res) => {
        if (cancelled) return;
        setEntries(res.entries || []);
        setMyEntry(res.myEntry || null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load leaderboard.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category, user?.id]);

  useEffect(() => {
    if (!selectedUsername) {
      setInspectedProfile(null);
      return;
    }
    let cancelled = false;
    setInspectLoading(true);
    apiRequest<ChessProfileResponse>(`/api/chess/profile/${encodeURIComponent(selectedUsername)}`)
      .then((res) => {
        if (!cancelled) setInspectedProfile(res);
      })
      .catch(() => {
        if (!cancelled) setInspectedProfile(null);
      })
      .finally(() => {
        if (!cancelled) setInspectLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedUsername]);

  const sparklinePoints = useMemo(() => {
    if (!inspectedProfile) return '';
    const hist = inspectedProfile.ratingHistory.filter((h) => h.category === category);
    const values = hist.length > 0 ? hist.map((h) => h.rating) : [inspectedProfile.ratings[category === 'puzzle' ? 'puzzle_rating' : category]];
    if (values.length === 1) values.unshift(values[0]);
    const min = Math.min(...values) - 15;
    const max = Math.max(...values) + 15;
    const span = Math.max(10, max - min);
    return values
      .map((val, i) => {
        const x = (i / Math.max(1, values.length - 1)) * 240;
        const y = 64 - ((val - min) / span) * 52;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [inspectedProfile, category]);

  return (
    <div className="animate-panel-enter max-w-6xl mx-auto space-y-6">
      <div className="rounded-2xl border border-white/10 bg-[#101320] p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <Trophy className="h-4 w-4" />
            <span>CHESS VOID Competitive Standings</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            Chess Leaderboards
          </h1>
          <p className="text-xs text-slate-400">
            Live ratings across Bullet, Blitz, Rapid, Classical, and Tactical Puzzles from real online matches.
          </p>
        </div>

        <button
          type="button"
          onClick={onPlayOnline}
          className="nexus-cta-primary rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-5 py-2.5 text-xs font-bold text-white"
        >
          Play Ranked Match
        </button>
      </div>

      {/* Category Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        {CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold border transition-all ${
                active
                  ? 'border-violet-400 bg-violet-500/20 text-white shadow-[0_0_20px_-6px_rgba(124,58,237,0.65)]'
                  : 'border-white/10 bg-[#101320] text-slate-300 hover:border-white/25'
              }`}
            >
              <Icon className="h-4 w-4 text-violet-400" />
              <span>{cat.label}</span>
            </button>
          );
        })}
      </div>

      {myEntry && (
        <div className="rounded-2xl border border-violet-400/35 bg-violet-500/10 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-violet-500/25 border border-violet-400/40 flex items-center justify-center font-mono text-sm font-extrabold text-violet-200 tabular-nums">
              #{myEntry.rank}
            </div>
            <div>
              <div className="text-xs font-semibold text-violet-200">Your Standing ({category})</div>
              <div className="font-display text-sm font-bold text-white">{myEntry.username}</div>
            </div>
          </div>
          <div className="flex items-center gap-6 text-xs">
            <div>
              <span className="text-slate-400 block">Rating</span>
              <span className="font-mono text-base font-extrabold text-amber-300 tabular-nums">
                {myEntry.rating}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Record</span>
              <span className="font-mono font-bold text-slate-200 tabular-nums">
                {myEntry.wins}W / {myEntry.draws}D / {myEntry.losses}L
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
        {/* Standings Table */}
        <div className="rounded-2xl border border-white/10 bg-[#101320] overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-400">Loading leaderboard...</div>
          ) : error ? (
            <div className="p-8 text-center text-xs text-rose-300">{error}</div>
          ) : entries.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <Award className="h-8 w-8 text-slate-500 mx-auto" />
              <p className="text-sm font-semibold text-white">No ranked players yet</p>
              <p className="text-xs text-slate-400">
                Sign in and play a rated match or puzzle to appear on the leaderboard.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 bg-[#0A0D16] text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-semibold w-14">Rank</th>
                    <th className="px-4 py-3 font-semibold">Player</th>
                    <th className="px-4 py-3 font-semibold text-right">Rating</th>
                    <th className="px-4 py-3 font-semibold text-right">Games</th>
                    <th className="px-4 py-3 font-semibold text-right hidden sm:table-cell">W / D / L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {entries.map((row) => {
                    const isMe = user?.id === row.user_id;
                    const isSelected = selectedUsername === row.username;
                    return (
                      <tr
                        key={row.user_id}
                        onClick={() => setSelectedUsername(row.username)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-violet-500/20'
                            : isMe
                              ? 'bg-cyan-500/10 hover:bg-cyan-500/15'
                              : 'hover:bg-white/5'
                        }`}
                      >
                        <td className="px-4 py-3 font-mono font-bold tabular-nums">
                          {row.rank <= 3 ? (
                            <span
                              className={`inline-flex items-center gap-1 ${
                                row.rank === 1
                                  ? 'text-amber-300'
                                  : row.rank === 2
                                    ? 'text-slate-200'
                                    : 'text-orange-300'
                              }`}
                            >
                              <Crown className="h-3.5 w-3.5" />
                              {row.rank}
                            </span>
                          ) : (
                            <span className="text-slate-400">#{row.rank}</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-white">{row.username}</span>
                            {isMe && (
                              <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
                                You
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-extrabold text-amber-300 tabular-nums">
                          {row.rating}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-300 tabular-nums">
                          {row.games_played}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-400 tabular-nums hidden sm:table-cell">
                          {row.wins}/{row.draws}/{row.losses}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Player Inspector Side Card */}
        <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
          {!selectedUsername ? (
            <div className="py-8 text-center space-y-2">
              <UserIcon className="h-8 w-8 text-slate-500 mx-auto" />
              <p className="text-sm font-semibold text-white">Inspect Player Profile</p>
              <p className="text-xs text-slate-400">
                Select any player in the standings to view their category ratings, rating curve, and recent games.
              </p>
            </div>
          ) : inspectLoading ? (
            <div className="py-8 text-center text-xs text-slate-400">Loading player card...</div>
          ) : inspectedProfile ? (
            <>
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 rounded-xl bg-violet-500/20 border border-violet-400/40 flex items-center justify-center font-display text-lg font-extrabold text-violet-200">
                  {inspectedProfile.user.username.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold text-white truncate">
                    {inspectedProfile.user.username}
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate">
                    {inspectedProfile.user.bio || 'CHESS VOID competitor'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  { label: 'Bullet', val: inspectedProfile.ratings.bullet },
                  { label: 'Blitz', val: inspectedProfile.ratings.blitz },
                  { label: 'Rapid', val: inspectedProfile.ratings.rapid },
                  { label: 'Classical', val: inspectedProfile.ratings.classical },
                ].map((item) => (
                  <div key={item.label} className="rounded-xl border border-white/10 bg-[#070910] px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">{item.label}</div>
                    <div className="font-mono text-sm font-bold text-white tabular-nums">{item.val}</div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-white/10 bg-[#070910] p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-300">
                    <Activity className="h-3.5 w-3.5 text-violet-400" />
                    <span>{category} Trend</span>
                  </span>
                  <span>Best Puzzle Streak: {inspectedProfile.ratings.best_puzzle_streak}</span>
                </div>
                <svg viewBox="0 0 240 72" className="w-full h-16 overflow-visible">
                  <polyline
                    fill="none"
                    stroke="#8B5CF6"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={sparklinePoints}
                  />
                </svg>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Recent Games ({inspectedProfile.recentGames.length})
                </h4>
                {inspectedProfile.recentGames.length === 0 ? (
                  <p className="text-xs text-slate-500">No recorded games yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                    {inspectedProfile.recentGames.slice(0, 8).map((g) => (
                      <div
                        key={g.id}
                        className="rounded-xl border border-white/10 bg-[#070910] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate">
                            {g.white_name} vs {g.black_name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                            {g.result} · {g.time_control} · {g.mode}
                          </div>
                        </div>
                        {onAnalyzeGame && g.pgn && (
                          <button
                            type="button"
                            onClick={() => onAnalyzeGame(g.pgn, `${g.white_name} vs ${g.black_name}`)}
                            title="Open in Analysis Studio"
                            className="shrink-0 rounded-lg border border-emerald-400/30 bg-emerald-500/15 hover:bg-emerald-500/25 p-1.5 text-emerald-200"
                          >
                            <Microscope className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="py-8 text-center text-xs text-rose-300">Could not load player profile.</div>
          )}
        </div>
      </div>
    </div>
  );
}
