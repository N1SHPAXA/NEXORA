import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { MessageSquare, Send, Shield, UserPlus, Play } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from './ToastContext';
import type {
  DirectMessageRecord,
  FriendRelation,
  GameRecord,
  UserProfile,
} from '../types';

interface Props {
  user: UserProfile | null;
  friends: FriendRelation[];
  messages: DirectMessageRecord[];
  games: GameRecord[];
  onRequireAuth: () => void;
  onRefreshMessages: () => void;
  onJoinFriendGame: (game: GameRecord, serverId?: string) => void;
  onOpenFriends: () => void;
}

export function MessagesView({
  user,
  friends,
  messages,
  games,
  onRequireAuth,
  onRefreshMessages,
  onJoinFriendGame,
  onOpenFriends,
}: Props) {
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [suggestedUsers, setSuggestedUsers] = useState<
    Array<{ id: string; username: string; online: boolean }>
  >([]);
  const { pushToast } = useToast();

  useEffect(() => {
    if (!user) return;
    apiRequest('/api/messages/read', { method: 'POST' })
      .then(() => onRefreshMessages())
      .catch(() => {});
  }, [user?.id]);

  useEffect(() => {
    apiRequest<{ users: Array<{ id: string; username: string; online: boolean }> }>(
      '/api/users/search?q='
    )
      .then((res) => setSuggestedUsers(res.users.filter((u) => u.id !== user?.id)))
      .catch(() => {});
  }, [user?.id]);

  const contacts = useMemo(() => {
    const map = new Map<string, { id: string; username: string; online: boolean; isFriend: boolean; gameId?: string | null; serverId?: string | null }>();
    for (const f of friends.filter((x) => x.status === 'friend')) {
      map.set(f.user_id, {
        id: f.user_id,
        username: f.username,
        online: f.online,
        isFriend: true,
        gameId: f.current_game_id,
        serverId: f.current_server_id,
      });
    }
    for (const m of messages) {
      if (!user) continue;
      const otherId = m.sender_id === user.id ? m.recipient_id : m.sender_id;
      const otherName = m.sender_id === user.id ? m.recipient_name : m.sender_name;
      if (!map.has(otherId)) {
        map.set(otherId, { id: otherId, username: otherName, online: false, isFriend: false });
      }
    }
    for (const u of suggestedUsers) {
      if (!map.has(u.id)) {
        map.set(u.id, { id: u.id, username: u.username, online: u.online, isFriend: false });
      }
    }
    return Array.from(map.values());
  }, [friends, messages, suggestedUsers, user?.id]);

  useEffect(() => {
    if (!selectedUserId && contacts.length > 0) {
      setSelectedUserId(contacts[0].id);
    }
  }, [contacts, selectedUserId]);

  const activeContact = contacts.find((c) => c.id === selectedUserId) || null;
  const thread = useMemo(() => {
    if (!user || !activeContact) return [];
    return messages
      .filter(
        (m) =>
          (m.sender_id === user.id && m.recipient_id === activeContact.id) ||
          (m.sender_id === activeContact.id && m.recipient_id === user.id)
      )
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [messages, user?.id, activeContact?.id]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!activeContact || !body.trim()) return;
    setSending(true);
    try {
      await apiRequest('/api/messages', {
        method: 'POST',
        body: JSON.stringify({ recipientId: activeContact.id, body: body.trim() }),
      });
      setBody('');
      onRefreshMessages();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Message could not be sent.', 'error');
    } finally {
      setSending(false);
    }
  }

  if (!user) {
    return (
      <div className="animate-panel-enter nexus-cosmic-card rounded-2xl p-10 text-center space-y-4">
        <MessageSquare className="h-10 w-10 text-violet-400 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-white">Direct Messages &amp; Party Invites</h1>
        <p className="text-sm text-slate-300 max-w-md mx-auto">
          Sign in to message friends, coordinate multiplayer sessions, and receive room invites with real-time safety filtering.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="nexus-btn-primary rounded-lg px-6 py-2.5 text-sm font-bold"
        >
          Sign In to Open Inbox
        </button>
      </div>
    );
  }

  const activeFriendGame = activeContact?.gameId
    ? games.find((g) => g.id === activeContact.gameId)
    : undefined;

  return (
    <div className="animate-panel-enter space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Messages</h1>
          <p className="text-xs text-slate-400">
            Real-time player inbox protected by your {user.chat_filter} safety filter
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenFriends}
          className="flex items-center gap-2 rounded-lg border border-violet-400/25 bg-[#141029] px-3.5 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-500/15 self-start sm:self-auto"
        >
          <UserPlus className="h-3.5 w-3.5" />
          <span>Manage Friends</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[480px]">
        {/* Contact List */}
        <div className="lg:col-span-4 nexus-cosmic-card rounded-2xl p-3 space-y-1.5 max-h-[540px] overflow-y-auto">
          <p className="px-2 py-1 text-xs font-semibold text-slate-400">Players &amp; Creators</p>
          {contacts.length === 0 ? (
            <p className="px-2 py-6 text-xs text-slate-400 text-center">
              No players available yet. Add friends to start chatting.
            </p>
          ) : (
            contacts.map((c) => {
              const active = c.id === activeContact?.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedUserId(c.id)}
                  className={`w-full flex items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs transition-colors ${
                    active
                      ? 'bg-gradient-to-r from-violet-600/35 to-indigo-600/20 border border-violet-400/40 text-white'
                      : 'border border-transparent hover:bg-white/5 text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-8 w-8 rounded-full bg-violet-500/25 border border-violet-400/35 flex items-center justify-center font-display font-bold text-violet-200 shrink-0">
                      {c.username.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-white truncate">{c.username}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {c.online ? 'Online now' : c.isFriend ? 'Friend' : 'Creator'}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Active Conversation */}
        <div className="lg:col-span-8 nexus-cosmic-card rounded-2xl flex flex-col overflow-hidden">
          {activeContact ? (
            <>
              <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5 bg-[#0D0A1C]">
                <div>
                  <h2 className="font-display text-base font-bold text-white">{activeContact.username}</h2>
                  <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                    <Shield className="h-3 w-3 text-emerald-400" />
                    <span>{activeContact.online ? 'Active in NEXUS' : 'Offline · Messages delivered to inbox'}</span>
                  </p>
                </div>
                {activeFriendGame && (
                  <button
                    type="button"
                    onClick={() => onJoinFriendGame(activeFriendGame, activeContact.serverId || undefined)}
                    className="nexus-btn-primary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    <span>Join {activeFriendGame.title}</span>
                  </button>
                )}
              </div>

              <div className="flex-1 p-5 space-y-3 overflow-y-auto max-h-[380px]">
                {thread.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center py-12 text-xs text-slate-400">
                    <MessageSquare className="h-8 w-8 text-violet-400/60 mb-2" />
                    <p>Start a conversation with {activeContact.username}.</p>
                  </div>
                ) : (
                  thread.map((m) => {
                    const isMine = m.sender_id === user.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${
                            isMine
                              ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white'
                              : 'border border-white/10 bg-[#15112B] text-slate-200'
                          }`}
                        >
                          {m.body}
                        </div>
                        <span className="mt-1 text-[10px] text-slate-500 font-mono">
                          {new Date(m.created_at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              <form onSubmit={handleSend} className="border-t border-white/10 p-3.5 bg-[#0D0A1C] flex gap-2">
                <input
                  type="text"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={`Message ${activeContact.username}...`}
                  className="flex-1 rounded-xl border border-white/10 bg-[#141029] px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || !body.trim()}
                  className="nexus-btn-primary flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Send</span>
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-10 text-sm text-slate-400">
              Select a player on the left to start messaging.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
