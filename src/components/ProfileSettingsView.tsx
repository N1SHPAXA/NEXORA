import { useEffect, useState, type FormEvent } from 'react';
import { Check, Eye, KeyRound, LogOut, User as UserIcon } from 'lucide-react';
import { apiRequest } from '../services/api';
import { arcadeAudio } from '../engine/arcadeAudio';
import { useToast } from './ToastContext';
import type { ActivityVisibility, GameRecord, UserProfile } from '../types';

interface Props {
  user: UserProfile | null;
  myGames: GameRecord[];
  onOpenAuth: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  onPlayGame: (game: GameRecord) => void;
}

export function ProfileSettingsView({
  user,
  myGames,
  onOpenAuth,
  onUserUpdated,
  onLogout,
  onPlayGame,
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

  useEffect(() => {
    setUsername(user?.username || '');
    setBio(user?.bio || '');
    setActivityVisibility(user?.activity_visibility || 'friends');
    setAllowInvites(user?.allow_invites ?? true);
    setCurrentPassword('');
    setNewPassword('');
  }, [user?.id, user?.username, user?.bio, user?.activity_visibility, user?.allow_invites]);

  if (!user) {
    return (
      <div className="animate-panel-enter rounded-2xl border border-white/10 bg-[#121827] p-8 text-center max-w-xl mx-auto space-y-4">
        <UserIcon className="h-10 w-10 text-cyan-400 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-white">Player Profile &amp; Settings</h1>
        <p className="text-sm text-slate-400">
          Sign in to customize your NEXUS handle, privacy &amp; friend invite preferences, and created games.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="rounded-xl bg-cyan-500 hover:bg-cyan-400 px-6 py-2.5 text-sm font-bold text-slate-950"
        >
          Sign In
        </button>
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

  const publishedCount = myGames.filter((g) => g.is_published).length;
  const totalPlays = myGames.reduce((acc, g) => acc + g.plays_count, 0);

  return (
    <div className="animate-panel-enter max-w-4xl mx-auto space-y-6">
      <div className="rounded-2xl border border-white/10 bg-[#121827] p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="h-14 w-14 rounded-2xl bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center font-display text-2xl font-extrabold text-cyan-300">
            {user.username.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-white">{user.username}</h1>
            <p className="text-xs text-slate-400">
              {user.email} · Rating <span className="font-mono text-amber-300">{user.skill_rating ?? 1000}</span> · {publishedCount} published ·{' '}
              <span className="font-mono tabular-nums">{totalPlays} plays</span>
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
              {user.firebase_uid ? 'Google Firebase Linked' : 'Standard NEXUS Account'}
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
            <span>Change Password (Optional)</span>
          </div>
          {user.firebase_uid ? (
            <p className="text-xs text-slate-400">
              Your account is signed in with Google Firebase. Manage your password directly through your Google account settings.
            </p>
          ) : (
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

      {myGames.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-[#121827] p-6 space-y-3">
          <h2 className="font-display text-lg font-bold text-white">Published &amp; Draft Games</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {myGames.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => g.is_published && onPlayGame(g)}
                className="rounded-xl border border-white/10 bg-slate-950 p-3.5 text-left hover:border-cyan-400/50 transition-colors"
              >
                <div className="font-semibold text-sm text-white">{g.title}</div>
                <div className="mt-1 text-xs text-slate-400">
                  {g.is_published ? 'Published' : 'Draft'} · {g.category} · {g.plays_count} plays
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
