import { useEffect, useState, type FormEvent } from 'react';
import { UserPlus, Check, X, Shield, Play, Search, Users } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from './ToastContext';
import type { FriendRelation, GameRecord, UserProfile } from '../types';

interface Props {
  user: UserProfile | null;
  friends: FriendRelation[];
  following: FriendRelation[];
  games: GameRecord[];
  viewedProfileId: string | null;
  onRequireAuth: () => void;
  onRefreshSocial: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onJoinFriendGame: (game: GameRecord, serverId?: string) => void;
}

export function SocialProfileView({
  user,
  friends,
  following,
  games,
  viewedProfileId,
  onRequireAuth,
  onRefreshSocial,
  onUserUpdated,
  onJoinFriendGame,
}: Props) {
  const [subTab, setSubTab] = useState<'friends' | 'discover' | 'safety'>(
    viewedProfileId ? 'discover' : 'friends'
  );
  const [playerQuery, setPlayerQuery] = useState('');
  const [foundPlayers, setFoundPlayers] = useState<
    Array<{ id: string; username: string; bio: string; online: boolean; current_game_id?: string | null }>
  >([]);
  const [publicProfile, setPublicProfile] = useState<{
    profile: { id: string; username: string; bio: string; followers: number; friends: number; online: boolean };
    createdGames: Array<{ id: string; title: string; category: string; plays_count: number }>;
  } | null>(null);

  // Account & Safety settings
  const [bio, setBio] = useState(user?.bio || '');
  const [privacy, setPrivacy] = useState<'public' | 'friends' | 'private'>(
    user?.privacy_level || 'public'
  );
  const [chatFilter, setChatFilter] = useState<'strict' | 'standard'>(
    user?.chat_filter || 'strict'
  );
  const [ageMode, setAgeMode] = useState<'under13' | '13plus'>(
    user?.age_mode || '13plus'
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [notice, setNotice] = useState('');
  const { pushToast } = useToast();

  useEffect(() => {
    if (user) {
      setBio(user.bio);
      setPrivacy(user.privacy_level);
      setChatFilter(user.chat_filter);
      setAgeMode(user.age_mode);
    }
  }, [user?.id]);

  useEffect(() => {
    if (viewedProfileId) {
      apiRequest<typeof publicProfile>(`/api/users/${viewedProfileId}/profile`)
        .then(setPublicProfile)
        .catch(() => {});
    }
  }, [viewedProfileId]);

  useEffect(() => {
    searchPlayers('');
  }, []);

  async function searchPlayers(q: string) {
    try {
      const res = await apiRequest<{ users: typeof foundPlayers }>(
        `/api/users/search?q=${encodeURIComponent(q)}`
      );
      setFoundPlayers(res.users);
    } catch {
      // ignore
    }
  }

  async function sendRelation(targetUserId: string, relationType: 'friend' | 'follow') {
    if (!user) {
      onRequireAuth();
      return;
    }
    try {
      await apiRequest('/api/social/request', {
        method: 'POST',
        body: JSON.stringify({ targetUserId, relationType }),
      });
      onRefreshSocial();
      const msg = relationType === 'friend' ? 'Friend request sent!' : 'Now following creator!';
      setNotice(msg);
      pushToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action failed.';
      setNotice(msg);
      pushToast(msg, 'error');
    }
  }

  async function respondFriend(relationId: string, accept: boolean) {
    try {
      await apiRequest('/api/social/respond', {
        method: 'POST',
        body: JSON.stringify({ relationId, accept }),
      });
      onRefreshSocial();
      pushToast(accept ? 'Friend request accepted.' : 'Friend request declined.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update request.', 'error');
    }
  }

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSavingSettings(true);
    setNotice('');
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          bio,
          privacy_level: privacy,
          chat_filter: chatFilter,
          age_mode: ageMode,
        }),
      });
      onUserUpdated(res.user);
      const msg = 'Profile & child-safety preferences saved.';
      setNotice(msg);
      pushToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Save failed.';
      setNotice(msg);
      pushToast(msg, 'error');
    } finally {
      setSavingSettings(false);
    }
  }

  const incomingRequests = friends.filter((f) => f.status === 'pending_incoming');
  const acceptedFriends = friends.filter((f) => f.status === 'friend');

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Sub-navigation */}
      <div className="flex items-center gap-1 rounded-lg bg-[#120E24] p-1 border border-white/10 w-fit">
        <button
          type="button"
          onClick={() => setSubTab('friends')}
          className={`rounded-md px-4 py-2 text-xs font-semibold ${
            subTab === 'friends' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
          }`}
        >
          Friends &amp; Following
        </button>
        <button
          type="button"
          onClick={() => setSubTab('discover')}
          className={`rounded-md px-4 py-2 text-xs font-semibold ${
            subTab === 'discover' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
          }`}
        >
          Find Players
        </button>
        <button
          type="button"
          onClick={() => setSubTab('safety')}
          className={`rounded-md px-4 py-2 text-xs font-semibold ${
            subTab === 'safety' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
          }`}
        >
          Account &amp; Child Safety
        </button>
      </div>

      {notice && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
          {notice}
        </div>
      )}

      {publicProfile && (
        <div className="rounded-xl border border-cyan-500/30 bg-[#120E24] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h2 className="font-display text-xl font-bold text-white">
                {publicProfile.profile.username}
              </h2>
              <span className="text-xs text-slate-400">
                {publicProfile.profile.friends} friends · {publicProfile.profile.followers} followers
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-300">{publicProfile.profile.bio}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => sendRelation(publicProfile.profile.id, 'friend')}
              className="rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-bold text-slate-950"
            >
              Add Friend
            </button>
            <button
              type="button"
              onClick={() => sendRelation(publicProfile.profile.id, 'follow')}
              className="rounded-lg border border-white/15 px-3.5 py-2 text-xs font-semibold text-white"
            >
              Follow
            </button>
          </div>
        </div>
      )}

      {subTab === 'friends' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-white/10 bg-[#120E24] p-5 space-y-4">
            <h2 className="font-display text-lg font-bold text-white">
              Friends ({acceptedFriends.length})
            </h2>

            {!user ? (
              <button
                type="button"
                onClick={onRequireAuth}
                className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950"
              >
                Sign In to Connect with Friends
              </button>
            ) : (
              <>
                {incomingRequests.length > 0 && (
                  <div className="space-y-2 border-b border-white/10 pb-4">
                    <p className="text-xs font-semibold text-amber-400">
                      Pending Requests ({incomingRequests.length})
                    </p>
                    {incomingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="flex items-center justify-between rounded-lg border border-white/10 bg-[#090717] px-3 py-2 text-xs"
                      >
                        <span className="font-semibold text-white">{req.username}</span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => respondFriend(req.id, true)}
                            className="rounded bg-emerald-500 p-1.5 text-slate-950"
                            aria-label="Accept friend request"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => respondFriend(req.id, false)}
                            className="rounded bg-white/10 p-1.5 text-slate-300"
                            aria-label="Decline friend request"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {acceptedFriends.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No friends added yet. Use the Find Players tab to add creators and friends.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {acceptedFriends.map((f) => {
                      const activeGame = f.current_game_id
                        ? games.find((g) => g.id === f.current_game_id)
                        : null;
                      return (
                        <div
                          key={f.id}
                          className="flex items-center justify-between rounded-lg border border-white/10 bg-[#090717] px-3.5 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-white">{f.username}</p>
                            <p className="text-[11px] text-slate-400">
                              {f.online
                                ? activeGame
                                  ? `Playing ${activeGame.title}`
                                  : 'Online in Hub'
                                : 'Offline'}
                            </p>
                          </div>
                          {activeGame && (
                            <button
                              type="button"
                              onClick={() =>
                                onJoinFriendGame(activeGame, f.current_server_id || undefined)
                              }
                              className="flex items-center gap-1 rounded bg-cyan-500 px-3 py-1.5 font-bold text-slate-950"
                            >
                              <Play className="h-3 w-3 fill-current" />
                              <span>Join</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="rounded-xl border border-white/10 bg-[#120E24] p-5 space-y-4">
            <h2 className="font-display text-lg font-bold text-white">
              Following Creators ({following.length})
            </h2>
            {following.length === 0 ? (
              <p className="text-xs text-slate-400">
                Follow world architects to stay updated on their latest 3D releases.
              </p>
            ) : (
              <div className="space-y-2">
                {following.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between rounded-lg border border-white/10 bg-[#090717] px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">{f.username}</p>
                      <p className="text-[11px] text-slate-400">
                        {f.online ? 'Online' : 'Offline'}
                      </p>
                    </div>
                    <Users className="h-4 w-4 text-slate-500" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'discover' && (
        <div className="rounded-xl border border-white/10 bg-[#120E24] p-5 space-y-4">
          <div className="flex gap-2">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={playerQuery}
                onChange={(e) => {
                  setPlayerQuery(e.target.value);
                  searchPlayers(e.target.value);
                }}
                placeholder="Search NEXUS players by username..."
                className="w-full rounded-lg border border-white/10 bg-[#090717] pl-9 pr-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {foundPlayers.map((p) => (
              <div
                key={p.id}
                className="rounded-lg border border-white/10 bg-[#090717] p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm font-bold text-white">{p.username}</span>
                    <span className="text-[11px] text-slate-400">
                      {p.online ? 'Online' : 'Offline'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400 line-clamp-2">{p.bio}</p>
                </div>
                <div className="flex gap-2 pt-2 border-t border-white/5">
                  <button
                    type="button"
                    onClick={() => sendRelation(p.id, 'friend')}
                    className="flex-1 flex items-center justify-center gap-1 rounded bg-cyan-500 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Add Friend</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => sendRelation(p.id, 'follow')}
                    className="rounded border border-white/15 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/5"
                  >
                    Follow
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'safety' && (
        <form
          onSubmit={saveSettings}
          className="max-w-xl rounded-xl border border-white/10 bg-[#120E24] p-6 space-y-5"
        >
          <div className="flex items-center gap-2 border-b border-white/10 pb-3">
            <Shield className="h-5 w-5 text-cyan-400" />
            <h2 className="font-display text-lg font-bold text-white">
              Privacy &amp; Child-Safety Controls
            </h2>
          </div>

          {!user ? (
            <button
              type="button"
              onClick={onRequireAuth}
              className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950"
            >
              Sign In to Manage Account Settings
            </button>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Profile Bio
                </label>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#090717] p-2.5 text-xs text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Profile Visibility
                  </label>
                  <select
                    value={privacy}
                    onChange={(e) => setPrivacy(e.target.value as typeof privacy)}
                    className="w-full rounded-lg border border-white/10 bg-[#090717] p-2.5 text-xs text-white"
                  >
                    <option value="public">Public (Discoverable)</option>
                    <option value="friends">Friends Only</option>
                    <option value="private">Private (Hidden)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Chat Safety Moderation
                  </label>
                  <select
                    value={chatFilter}
                    disabled={ageMode === 'under13'}
                    onChange={(e) => setChatFilter(e.target.value as typeof chatFilter)}
                    className="w-full rounded-lg border border-white/10 bg-[#090717] p-2.5 text-xs text-white disabled:opacity-60"
                  >
                    <option value="strict">Strict (Profanity + PII + URLs Blocked)</option>
                    <option value="standard">Standard (Profanity Filter)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Age Safety Tier
                </label>
                <select
                  value={ageMode}
                  onChange={(e) => {
                    const next = e.target.value as typeof ageMode;
                    setAgeMode(next);
                    if (next === 'under13') setChatFilter('strict');
                  }}
                  className="w-full rounded-lg border border-white/10 bg-[#090717] p-2.5 text-xs text-white"
                >
                  <option value="13plus">Standard (13+)</option>
                  <option value="under13">Safe Youth (&lt;13 Strict Lock)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="rounded-lg bg-cyan-500 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-cyan-400"
              >
                {savingSettings ? 'Saving...' : 'Save Safety Settings'}
              </button>
            </>
          )}
        </form>
      )}
    </div>
  );
}
