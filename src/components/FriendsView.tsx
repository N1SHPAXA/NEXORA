import { useEffect, useState } from 'react';
import {
  Award,
  Ban,
  Check,
  Clock,
  Gamepad2,
  Search,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { arcadeAudio } from '../engine/arcadeAudio';
import { multiplayerClient } from '../services/multiplayerClient';
import { useToast } from './ToastContext';
import type {
  AchievementItem,
  FriendRequestItem,
  FriendUser,
  GameRecord,
  RecentOpponentItem,
  UserProfile,
} from '../types';

interface Props {
  user: UserProfile | null;
  games: GameRecord[];
  onOpenAuth: () => void;
  onJoinRoomCode: (game: GameRecord, code: string) => void;
  onFriendsCountChange?: (incomingCount: number) => void;
}

interface SearchResult {
  id: string;
  username: string;
  bio: string;
  skill_rating: number;
  online: boolean;
  relationship: 'friend' | 'outgoing' | 'incoming' | 'none';
  requestId: string | null;
}

interface BlockedItem {
  id: string;
  username: string;
  created_at: string;
}

export function FriendsView({
  user,
  games,
  onOpenAuth,
  onJoinRoomCode,
  onFriendsCountChange,
}: Props) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'friends' | 'requests' | 'recent' | 'blocked'>('friends');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const [friends, setFriends] = useState<FriendUser[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestItem[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestItem[]>([]);
  const [blocked, setBlocked] = useState<BlockedItem[]>([]);
  const [recentOpponents, setRecentOpponents] = useState<RecentOpponentItem[]>([]);
  const [achievements, setAchievements] = useState<AchievementItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function loadFriendsData() {
    if (!user) return;
    setLoadError(null);
    try {
      const res = await apiRequest<{
        friends: FriendUser[];
        incomingRequests: FriendRequestItem[];
        outgoingRequests: FriendRequestItem[];
        blockedUsers: BlockedItem[];
        recentOpponents: RecentOpponentItem[];
        achievements: AchievementItem[];
      }>('/api/friends');
      setFriends(res.friends || []);
      setIncoming(res.incomingRequests || []);
      setOutgoing(res.outgoingRequests || []);
      setBlocked(res.blockedUsers || []);
      setRecentOpponents(res.recentOpponents || []);
      setAchievements(res.achievements || []);
      onFriendsCountChange?.((res.incomingRequests || []).length);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load friends data.');
    }
  }

  useEffect(() => {
    loadFriendsData();
    const unsub = multiplayerClient.subscribeNotices((notice) => {
      if (notice.kind === 'friend_request' || notice.kind === 'friend_accepted') {
        loadFriendsData();
      }
    });
    return () => unsub();
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    const q = searchTerm.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiRequest<{ results: SearchResult[] }>(
          `/api/friends/search?q=${encodeURIComponent(q)}`
        );
        setSearchResults(res.results || []);
      } catch (err) {
        setSearchResults([]);
        pushToast(err instanceof Error ? err.message : 'Player search failed', 'error');
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchTerm, user?.id]);

  async function sendRequest(targetUserId: string, username: string) {
    arcadeAudio.playClick();
    try {
      const res = await apiRequest<{ ok: boolean; autoAccepted?: boolean }>('/api/friends/request', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      pushToast(
        res.autoAccepted ? `You and ${username} are now friends!` : `Friend request sent to ${username}.`,
        'success'
      );
      await loadFriendsData();
      if (searchTerm.trim().length >= 2) {
        const ref = await apiRequest<{ results: SearchResult[] }>(
          `/api/friends/search?q=${encodeURIComponent(searchTerm.trim())}`
        );
        setSearchResults(ref.results || []);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not send request', 'error');
    }
  }

  async function respondRequest(requestId: string, action: 'accept' | 'reject') {
    arcadeAudio.playClick();
    try {
      await apiRequest('/api/friends/respond', {
        method: 'POST',
        body: JSON.stringify({ requestId, action }),
      });
      if (action === 'accept') arcadeAudio.playFriendAccepted();
      pushToast(action === 'accept' ? 'Friend request accepted!' : 'Friend request declined.', 'info');
      loadFriendsData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  }

  async function cancelRequest(requestId: string) {
    arcadeAudio.playClick();
    try {
      await apiRequest(`/api/friends/request/${requestId}`, { method: 'DELETE' });
      pushToast('Request cancelled.', 'info');
      loadFriendsData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not cancel request', 'error');
    }
  }

  async function removeFriend(friendId: string, username: string) {
    arcadeAudio.playClick();
    try {
      await apiRequest(`/api/friends/${friendId}`, { method: 'DELETE' });
      pushToast(`Removed ${username} from friends.`, 'info');
      loadFriendsData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not remove friend', 'error');
    }
  }

  async function blockUser(targetUserId: string, username: string) {
    arcadeAudio.playClick();
    try {
      await apiRequest('/api/friends/block', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      pushToast(`Blocked ${username}.`, 'info');
      loadFriendsData();
      setSearchResults((prev) => prev.filter((r) => r.id !== targetUserId));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not block user', 'error');
    }
  }

  async function unblockUser(targetId: string, username: string) {
    arcadeAudio.playClick();
    try {
      await apiRequest(`/api/friends/block/${targetId}`, { method: 'DELETE' });
      pushToast(`Unblocked ${username}.`, 'info');
      loadFriendsData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not unblock user', 'error');
    }
  }

  function inviteFriendToNewRoom(friend: FriendUser) {
    const snap = multiplayerClient.getSnapshot();
    if (snap.room) {
      multiplayerClient.inviteFriend(friend.id);
      arcadeAudio.playNotification();
      pushToast(`Invited ${friend.username} to room ${snap.room.code}!`, 'success');
      return;
    }
    const defaultGame = games.find((g) => g.slug === 'chess-void' || g.id === 'game_chess_void') || games[0];
    if (!defaultGame) return;
    multiplayerClient.createRoom(defaultGame.id, defaultGame.slug, defaultGame.title, 'friends');
    window.setTimeout(() => {
      multiplayerClient.inviteFriend(friend.id);
      arcadeAudio.playNotification();
      pushToast(`Created room for ${defaultGame.title} & invited ${friend.username}!`, 'success');
    }, 280);
  }

  if (!user) {
    return (
      <div className="animate-panel-enter rounded-2xl border border-white/10 bg-[#121827] p-8 text-center max-w-xl mx-auto space-y-4">
        <Users className="h-10 w-10 text-cyan-400 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-white">NEXORA Friends &amp; Squads</h1>
        <p className="text-sm text-slate-400">
          Sign in with your unique NEXORA username to add friends, view live game activity, invite players to matches, and track recent opponents—no phone number needed.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="rounded-xl bg-cyan-500 hover:bg-cyan-400 px-6 py-2.5 text-sm font-bold text-slate-950"
        >
          Sign In to Connect
        </button>
      </div>
    );
  }

  return (
    <div className="animate-panel-enter space-y-6">
      {loadError && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-200">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={loadFriendsData}
            className="rounded-lg bg-cyan-500 hover:bg-cyan-400 px-3 py-1.5 font-bold text-slate-950"
          >
            Retry
          </button>
        </div>
      )}
      {/* Header & Username Search */}
      <div className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-white">Friends &amp; Social</h1>
            <p className="text-xs text-slate-400">
              Your NEXORA ID: <strong className="text-cyan-300 font-mono">{user.username}</strong> · Rating{' '}
              <span className="font-mono text-amber-300 tabular-nums">{user.skill_rating ?? 1000}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['friends', `Friends (${friends.length})`],
                ['requests', `Requests (${incoming.length + outgoing.length})`],
                ['recent', `Recent (${recentOpponents.length})`],
                ['blocked', `Blocked (${blocked.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  setTab(key);
                }}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                  tab === key
                    ? 'bg-cyan-500 text-slate-950'
                    : 'bg-slate-950 text-slate-300 hover:text-white border border-white/10'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Search Players by Username */}
        <div className="relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Find players by exact or partial NEXORA username..."
            className="w-full rounded-xl border border-white/10 bg-slate-950 pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
          />
        </div>

        {searchTerm.trim().length >= 2 && (
          <div className="rounded-xl border border-white/10 bg-slate-950 p-3 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {searching ? 'Searching...' : `Search Results (${searchResults.length})`}
            </div>
            {searchResults.length === 0 && !searching ? (
              <p className="text-xs text-slate-500">No NEXORA players matched &ldquo;{searchTerm}&rdquo;.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {searchResults.map((res) => (
                  <div
                    key={res.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#121827] px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            res.online ? 'bg-emerald-400' : 'bg-slate-600'
                          }`}
                        />
                        <span className="font-semibold text-sm text-white truncate">
                          {res.username}
                        </span>
                        <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                          {res.skill_rating}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">{res.bio || 'NEXORA Player'}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {res.relationship === 'none' && (
                        <button
                          type="button"
                          onClick={() => sendRequest(res.id, res.username)}
                          className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 px-2.5 py-1.5 text-xs font-bold text-slate-950"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Add
                        </button>
                      )}
                      {res.relationship === 'outgoing' && (
                        <span className="text-[11px] font-medium text-slate-400 px-2">Pending</span>
                      )}
                      {res.relationship === 'incoming' && res.requestId && (
                        <button
                          type="button"
                          onClick={() => respondRequest(res.requestId!, 'accept')}
                          className="rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1.5 text-xs font-bold text-slate-950"
                        >
                          Accept
                        </button>
                      )}
                      {res.relationship === 'friend' && (
                        <span className="text-[11px] font-semibold text-emerald-400 px-2">Friend</span>
                      )}
                      <button
                        type="button"
                        onClick={() => blockUser(res.id, res.username)}
                        title="Block user"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Ban className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Content + Achievements Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          {tab === 'friends' && (
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Your Friends</h2>
              {friends.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  No friends added yet. Search by username above to send your first friend request!
                </p>
              ) : (
                <div className="space-y-2.5">
                  {friends.map((f) => {
                    const activeGame = f.current_game_id
                      ? games.find((g) => g.id === f.current_game_id)
                      : undefined;
                    return (
                      <div
                        key={f.id}
                        className="rounded-xl border border-white/10 bg-slate-950 p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                                f.online ? 'bg-emerald-400' : 'bg-slate-600'
                              }`}
                            />
                            <span className="font-semibold text-sm text-white truncate">
                              {f.username}
                            </span>
                            <span className="font-mono text-xs text-amber-300 tabular-nums">
                              {f.skill_rating} ELO
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-400">
                            {!f.online
                              ? 'Offline'
                              : f.current_game_title
                                ? `Playing ${f.current_game_title}${f.room_code ? ` · Room ${f.room_code}` : ''}`
                                : 'Online in NEXORA Lobby'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          {f.online && f.room_code && activeGame && (
                            <button
                              type="button"
                              onClick={() => onJoinRoomCode(activeGame, f.room_code!)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-1.5 text-xs font-bold text-slate-950"
                            >
                              <Gamepad2 className="h-3.5 w-3.5" />
                              Join
                            </button>
                          )}
                          {f.online && f.allow_invites && (
                            <button
                              type="button"
                              onClick={() => inviteFriendToNewRoom(f)}
                              className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-3 py-1.5 text-xs font-semibold text-cyan-200"
                            >
                              Invite
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeFriend(f.id, f.username)}
                            title="Remove friend"
                            className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"
                          >
                            <UserMinus className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => blockUser(f.id, f.username)}
                            title="Block user"
                            className="rounded-lg p-2 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Ban className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {tab === 'requests' && (
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold text-white">
                  Incoming Requests ({incoming.length})
                </h2>
                {incoming.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-400">No pending incoming friend requests.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {incoming.map((req) => (
                      <div
                        key={req.id}
                        className="rounded-xl border border-white/10 bg-slate-950 p-3 flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-semibold text-sm text-white">{req.username}</div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                            {req.skill_rating} ELO
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => respondRequest(req.id, 'accept')}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-1.5 text-xs font-bold text-slate-950"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Accept
                          </button>
                          <button
                            type="button"
                            onClick={() => respondRequest(req.id, 'reject')}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" />
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-white/10 pt-4">
                <h2 className="font-display text-lg font-bold text-white">
                  Sent Requests ({outgoing.length})
                </h2>
                {outgoing.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-400">No outgoing pending requests.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {outgoing.map((req) => (
                      <div
                        key={req.id}
                        className="rounded-xl border border-white/10 bg-slate-950 p-3 flex items-center justify-between gap-3"
                      >
                        <div className="font-semibold text-sm text-white">{req.username}</div>
                        <button
                          type="button"
                          onClick={() => cancelRequest(req.id)}
                          className="rounded-lg border border-white/15 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-300"
                        >
                          Cancel Request
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {tab === 'recent' && (
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Clock className="h-5 w-5 text-cyan-400" />
                <h2 className="font-display text-lg font-bold text-white">Recently Played Opponents</h2>
              </div>
              {recentOpponents.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  Complete any multiplayer match to see recent opponents here.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {recentOpponents.map((opp) => (
                    <div
                      key={opp.opponent_id}
                      className="rounded-xl border border-white/10 bg-slate-950 p-3 flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              opp.online ? 'bg-emerald-400' : 'bg-slate-600'
                            }`}
                          />
                          <span className="font-semibold text-sm text-white">{opp.username}</span>
                          <span className="text-[11px] uppercase font-mono text-cyan-300">
                            {opp.result}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {opp.game_title} · {new Date(opp.last_played_at).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {!opp.is_friend && (
                          <button
                            type="button"
                            onClick={() => sendRequest(opp.opponent_id, opp.username)}
                            className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 px-2.5 py-1.5 text-xs font-bold text-slate-950"
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                            Add Friend
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => blockUser(opp.opponent_id, opp.username)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Ban className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {tab === 'blocked' && (
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-rose-400" />
                <h2 className="font-display text-lg font-bold text-white">Blocked Players</h2>
              </div>
              {blocked.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">You have not blocked any users.</p>
              ) : (
                <div className="space-y-2">
                  {blocked.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl border border-white/10 bg-slate-950 p-3 flex items-center justify-between"
                    >
                      <span className="font-semibold text-sm text-white">{b.username}</span>
                      <button
                        type="button"
                        onClick={() => unblockUser(b.id, b.username)}
                        className="rounded-lg border border-white/15 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Unblock
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Achievements Sidebar */}
        <aside className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-3 h-fit">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-amber-400" />
            <h2 className="font-display text-lg font-bold text-white">Achievements</h2>
          </div>
          {achievements.length === 0 ? (
            <p className="text-xs text-slate-400">
              Add friends or complete multiplayer matches to unlock NEXORA badges.
            </p>
          ) : (
            <ul className="space-y-2">
              {achievements.map((a) => (
                <li
                  key={a.code}
                  className="rounded-xl border border-amber-400/20 bg-amber-400/5 px-3 py-2.5"
                >
                  <div className="text-xs font-bold text-amber-200">{a.title}</div>
                  <div className="text-[11px] text-slate-400">
                    Unlocked {new Date(a.unlocked_at).toLocaleDateString()}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
