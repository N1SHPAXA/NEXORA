import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  Check,
  Clock,
  Download,
  Eye,
  Flame,
  KeyRound,
  LogOut,
  Microscope,
  Puzzle,
  Shield,
  User as UserIcon,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { arcadeAudio } from '../engine/arcadeAudio';
import { useToast } from './ToastContext';
import { FloatingLogoSettingsCard } from './FloatingLogoSettingsCard';
import type { ChessProfileResponse, LeaderboardCategory } from './chess/ChessLeaderboardView';
import type { ActivityVisibility, GameRecord, UserProfile } from '../types';

interface Props {
  user: UserProfile | null;
  myGames: GameRecord[];
  onOpenAuth: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  onPlayGame: (game: GameRecord) => void;
  onAnalyzeGame?: (pgn: string, title?: string) => void;
}

const CHART_CATEGORIES: Array<{ id: LeaderboardCategory; label: string; icon: typeof Zap }> = [
  { id: 'blitz', label: 'Blitz', icon: Zap },
  { id: 'bullet', label: 'Bullet', icon: Flame },
  { id: 'rapid', label: 'Rapid', icon: Clock },
  { id: 'classical', label: 'Classical', icon: Shield },
  { id: 'puzzle', label: 'Puzzles', icon: Puzzle },
];

export function ProfileSettingsView({
  user,
  onOpenAuth,
  onUserUpdated,
  onLogout,
  onAnalyzeGame,
}: Props) {
  const { pushToast } = useToast();
  const [username, setUsername] = useState(user?.username || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [activityVisibility, setActivityVisibility] = useState<ActivityVisibility>(
    user?.activity_visibility || 'friends'
  );
  const [allowInvites, setAllowInvites] = useState<boolean>(user?.allow_invites ?? true);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [chessProfile, setChessProfile] = useState<ChessProfileResponse | null>(null);
  const [loadingChess, setLoadingChess] = useState(false);
  const [chartCat, setChartCat] = useState<LeaderboardCategory>('blitz');

  useEffect(() => {
    setUsername(user?.username || '');
    setBio(user?.bio || '');
    setActivityVisibility(user?.activity_visibility || 'friends');
    setAllowInvites(user?.allow_invites ?? true);
    setCurrentPassword('');
    setNewPassword('');
  }, [user?.id, user?.username, user?.bio, user?.activity_visibility, user?.allow_invites]);

  useEffect(() => {
    if (!user) {
      setChessProfile(null);
      return;
    }
    let cancelled = false;
    setLoadingChess(true);
    apiRequest<ChessProfileResponse>('/api/chess/profile')
      .then((res) => {
        if (!cancelled) setChessProfile(res);
      })
      .catch(() => {
        if (!cancelled) setChessProfile(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingChess(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const chartSeries = useMemo(() => {
    if (!chessProfile) return { points: '', min: 1180, max: 1220, current: 1200, count: 0 };
    const filtered = chessProfile.ratingHistory.filter((h) => h.category === chartCat);
    const current =
      chartCat === 'puzzle'
        ? chessProfile.ratings.puzzle_rating
        : chessProfile.ratings[chartCat];
    const values = filtered.length > 0 ? filtered.map((h) => h.rating) : [current];
    if (values.length === 1) values.unshift(values[0]);
    const min = Math.min(...values) - 20;
    const max = Math.max(...values) + 20;
    const span = Math.max(10, max - min);
    const points = values
      .map((val, idx) => {
        const x = (idx / Math.max(1, values.length - 1)) * 520;
        const y = 110 - ((val - min) / span) * 90;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { points, min: Math.round(min), max: Math.round(max), current, count: filtered.length };
  }, [chessProfile, chartCat]);

  if (!user) {
    return (
      <div className="animate-panel-enter max-w-2xl mx-auto space-y-5">
        <FloatingLogoSettingsCard />
        <div className="rounded-2xl border border-white/10 bg-[#121827] p-8 text-center space-y-4">
          <UserIcon className="h-10 w-10 text-cyan-400 mx-auto" />
          <h1 className="font-display text-2xl font-bold text-white">Chess Profile &amp; Account Settings</h1>
          <p className="text-sm text-slate-400">
            Sign in to view your CHESS VOID ratings, game history, rating progression, and NEXORA privacy settings.
          </p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="rounded-xl bg-cyan-500 hover:bg-cyan-400 px-6 py-2.5 text-sm font-bold text-slate-950"
          >
            Sign In
          </button>
        </div>
      </div>
    );
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    arcadeAudio.playClick();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        username: username.trim(),
        bio: bio.trim(),
        activity_visibility: activityVisibility,
        allow_invites: allowInvites,
      };
      if (newPassword.trim()) {
        payload.currentPassword = currentPassword;
        payload.newPassword = newPassword;
      }
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      pushToast('Profile & privacy settings saved.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to update settings', 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleDownloadPgn(pgn: string, gameId: string) {
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chess-void-${gameId}.pgn`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const ratings = chessProfile?.ratings;
  const recentGames = chessProfile?.recentGames || [];

  return (
    <div className="animate-panel-enter max-w-5xl mx-auto space-y-6">
      {/* Header Summary */}
      <div className="rounded-2xl border border-white/10 bg-[#121827] p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="h-14 w-14 rounded-2xl bg-violet-500/20 border border-violet-400/40 flex items-center justify-center font-display text-2xl font-extrabold text-violet-300">
            {user.username.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-white">{user.username}</h1>
            <p className="text-xs text-slate-400">
              {user.email} ·{' '}
              <span className="font-mono text-amber-300 tabular-nums">
                Blitz {ratings?.blitz ?? 1200}
              </span>{' '}
              ·{' '}
              <span className="font-mono text-cyan-300 tabular-nums">
                Rapid {ratings?.rapid ?? 1200}
              </span>{' '}
              ·{' '}
              <span className="font-mono tabular-nums">
                {ratings ? `${ratings.games_played} online games` : 'Loading stats...'}
              </span>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2 text-xs font-semibold text-rose-200"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </div>

      {/* Android-only system-wide Floating Logo controls */}
      <FloatingLogoSettingsCard />

      {/* Chess Ratings & Progression Chart */}
      <div className="rounded-2xl border border-white/10 bg-[#121827] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-white">CHESS VOID Performance</h2>
            <p className="text-xs text-slate-400">
              Category Elo ratings, puzzle streak, and historical progression curve
            </p>
          </div>
          {ratings && (
            <div className="text-xs font-mono text-slate-300 tabular-nums">
              <span className="text-emerald-300 font-bold">{ratings.wins}W</span> ·{' '}
              <span className="text-slate-300 font-bold">{ratings.draws}D</span> ·{' '}
              <span className="text-rose-300 font-bold">{ratings.losses}L</span> · Best Streak{' '}
              <span className="text-amber-300 font-bold">{ratings.best_puzzle_streak}</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {CHART_CATEGORIES.map((item) => {
            const Icon = item.icon;
            const val = ratings
              ? item.id === 'puzzle'
                ? ratings.puzzle_rating
                : ratings[item.id]
              : 1200;
            const selected = chartCat === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setChartCat(item.id)}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  selected
                    ? 'border-violet-400 bg-violet-500/18'
                    : 'border-white/10 bg-slate-950 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{item.label}</span>
                  <Icon className="h-3.5 w-3.5 text-violet-400" />
                </div>
                <div className="mt-1.5 font-mono text-xl font-extrabold text-white tabular-nums">
                  {loadingChess && !ratings ? '—' : val}
                </div>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl border border-white/10 bg-slate-950 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-300 capitalize">
              <Activity className="h-4 w-4 text-violet-400" />
              <span>{chartCat} Rating Progression</span>
            </span>
            <span className="font-mono text-slate-400 tabular-nums">
              {chartSeries.count > 0
                ? `${chartSeries.count} rated events · Current ${chartSeries.current}`
                : `Starting rating ${chartSeries.current}`}
            </span>
          </div>
          <div className="relative pt-1">
            <svg viewBox="0 0 520 124" className="w-full h-32 overflow-visible">
              <line x1="0" y1="20" x2="520" y2="20" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
              <line x1="0" y1="65" x2="520" y2="65" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
              <line x1="0" y1="110" x2="520" y2="110" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
              <polyline
                fill="none"
                stroke="#8B5CF6"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={chartSeries.points}
              />
            </svg>
            <div className="flex justify-between font-mono text-[10px] text-slate-500 tabular-nums">
              <span>Range Low: {chartSeries.min}</span>
              <span>Range High: {chartSeries.max}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Chess Games History */}
      <div className="rounded-2xl border border-white/10 bg-[#121827] p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Game History</h2>
            <p className="text-xs text-slate-400">
              Your recent online, AI bot, and local games with instant PGN export &amp; Stockfish review
            </p>
          </div>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            {recentGames.length} games
          </span>
        </div>

        {loadingChess ? (
          <p className="text-xs text-slate-400 py-4">Loading game archive...</p>
        ) : recentGames.length === 0 ? (
          <p className="text-xs text-slate-400 py-4">
            No completed chess games recorded yet. Finish an online or bot game in CHESS VOID to inspect it here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="py-2.5 pr-3 font-semibold">Matchup</th>
                  <th className="py-2.5 px-3 font-semibold">Mode</th>
                  <th className="py-2.5 px-3 font-semibold">Result</th>
                  <th className="py-2.5 px-3 font-semibold hidden sm:table-cell">Date</th>
                  <th className="py-2.5 pl-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {recentGames.map((g) => {
                  const iWasWhite = g.white_user_id === user.id;
                  const iWasBlack = g.black_user_id === user.id;
                  const myDelta = iWasWhite ? g.white_delta : iWasBlack ? g.black_delta : 0;
                  const outcomeLabel =
                    !g.winner_color
                      ? 'Draw'
                      : (g.winner_color === 'w' && iWasWhite) || (g.winner_color === 'b' && iWasBlack)
                        ? 'Win'
                        : 'Loss';
                  const outcomeClass =
                    outcomeLabel === 'Win'
                      ? 'text-emerald-300'
                      : outcomeLabel === 'Loss'
                        ? 'text-rose-300'
                        : 'text-slate-300';

                  return (
                    <tr key={g.id} className="hover:bg-white/[0.03]">
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-white">
                          {g.white_name} ({g.white_rating}) vs {g.black_name} ({g.black_rating})
                        </div>
                        <div className="text-[11px] text-slate-400">{g.termination}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-300 tabular-nums">
                        {g.time_control} · {g.mode}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums">
                        <span className={`font-bold ${outcomeClass}`}>{outcomeLabel}</span>{' '}
                        <span className="text-slate-400">({g.result})</span>
                        {myDelta !== 0 && (
                          <span
                            className={`ml-1.5 text-[11px] font-bold ${
                              myDelta > 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {myDelta > 0 ? `+${myDelta}` : myDelta}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-400 hidden sm:table-cell">
                        {new Date(g.created_at).toLocaleDateString()}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {onAnalyzeGame && g.pgn && (
                            <button
                              type="button"
                              onClick={() => onAnalyzeGame(g.pgn, `${g.white_name} vs ${g.black_name}`)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1 text-[11px] font-semibold text-emerald-200"
                            >
                              <Microscope className="h-3 w-3" />
                              <span>Analyze</span>
                            </button>
                          )}
                          {g.pgn && (
                            <button
                              type="button"
                              onClick={() => handleDownloadPgn(g.pgn, g.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-slate-950 hover:border-white/30 px-2.5 py-1 text-[11px] font-semibold text-slate-200"
                            >
                              <Download className="h-3 w-3" />
                              <span>PGN</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Account & Privacy Settings */}
      <form
        onSubmit={handleSaveProfile}
        className="rounded-2xl border border-white/10 bg-[#121827] p-6 space-y-5"
      >
        <h2 className="font-display text-lg font-bold text-white">Account &amp; Privacy Settings</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Unique Username</label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={20}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Account Link</label>
            <div className="rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-slate-300">
              {user.firebase_uid ? 'Google Firebase Linked' : 'Standard NEXORA Account'}
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Player Bio</label>
          <textarea
            rows={3}
            maxLength={240}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-400 focus:outline-none"
          />
        </div>

        <div className="border-t border-white/10 pt-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <Eye className="h-3.5 w-3.5 text-cyan-400" />
            <span>Multiplayer &amp; Activity Privacy</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Who can see what game you are playing?
              </label>
              <select
                value={activityVisibility}
                onChange={(e) => setActivityVisibility(e.target.value as ActivityVisibility)}
                className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
              >
                <option value="friends">Friends Only</option>
                <option value="everyone">Everyone</option>
                <option value="nobody">Hidden (Private)</option>
              </select>
            </div>
            <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-950 px-4 py-3 text-xs text-slate-200 cursor-pointer self-end">
              <span>Allow direct game invites from friends</span>
              <input
                type="checkbox"
                checked={allowInvites}
                onChange={(e) => setAllowInvites(e.target.checked)}
                className="accent-cyan-400 h-4 w-4"
              />
            </label>
          </div>
        </div>

        <div className="border-t border-white/10 pt-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <KeyRound className="h-3.5 w-3.5" />
            <span>Change Password &amp; Recovery</span>
          </div>
          {user.firebase_uid ? (
            <p className="text-xs text-slate-400">
              Your account is signed in with Google Firebase. Manage your password directly through your Google account settings.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                />
                <input
                  type="password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 8 chars)"
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <RecoveryCodeGenerator />
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-5 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50"
        >
          <Check className="h-4 w-4" />
          <span>{saving ? 'Saving...' : 'Save Changes'}</span>
        </button>
      </form>
    </div>
  );
}

function RecoveryCodeGenerator() {
  const { pushToast } = useToast();
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function generateCode() {
    setBusy(true);
    try {
      const res = await apiRequest<{ recoveryCode: string }>('/api/auth/recovery-code', {
        method: 'POST',
      });
      setCode(res.recoveryCode);
      pushToast('Single-use NEXORA recovery code generated. Save it securely.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to generate recovery code', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-white/10 bg-slate-950 p-3.5 flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-0.5">
        <div className="text-xs font-semibold text-white">Account Recovery Key</div>
        <div className="text-[11px] text-slate-400">
          Generate a single-use key to reset your password if you are locked out.
        </div>
        {code && (
          <div className="pt-1 font-mono text-sm font-bold text-amber-300 select-all">
            {code}
          </div>
        )}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={generateCode}
        className="rounded-lg border border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/25 px-3 py-1.5 text-xs font-bold text-violet-200 whitespace-nowrap"
      >
        {busy ? 'Generating...' : code ? 'Rotate Key' : 'Generate Recovery Key'}
      </button>
    </div>
  );
}

