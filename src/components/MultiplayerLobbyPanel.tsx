import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Globe,
  KeyRound,
  Link2,
  Lock,
  Play,
  RefreshCw,
  Search,
  Send,
  Shield,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { arcadeAudio } from '../engine/arcadeAudio';
import { getGameMultiplayerInfo } from '../engine/multiplayerSdk';
import { multiplayerClient, type NexusHubSnapshot } from '../services/multiplayerClient';
import { NO_TIME_CONTROL, TIMED_CHESS_CONTROLS, getTimeControlPreset } from '../types/chess';
import { useToast } from './ToastContext';
import type { FriendUser, GameRecord, RoomVisibility, UserProfile } from '../types';

interface PublicRoomSummary {
  code: string;
  hostUsername: string;
  playersCount: number;
  status: string;
  timeControlId?: string;
  rated?: boolean;
}

interface Props {
  game: GameRecord;
  user: UserProfile | null;
  hub: NexusHubSnapshot;
  onOpenAuth: () => void;
  onSwitchToRoomGame?: (gameId: string) => void;
}

export function MultiplayerLobbyPanel({
  game,
  user,
  hub,
  onOpenAuth,
  onSwitchToRoomGame,
}: Props) {
  const { pushToast } = useToast();
  const [joinCode, setJoinCode] = useState('');
  const [createVisibility, setCreateVisibility] = useState<RoomVisibility>('private');
  const [selectedTimeControlId, setSelectedTimeControlId] = useState<string>('5+0');
  const [ratedMatch, setRatedMatch] = useState<boolean>(Boolean(user));
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [friends, setFriends] = useState<FriendUser[]>([]);
  const [invitedIds, setInvitedIds] = useState<Record<string, boolean>>({});
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  useEffect(() => {
    if (!user || selectedTimeControlId === 'untimed') setRatedMatch(false);
  }, [user, selectedTimeControlId]);

  const activeTimePreset = getTimeControlPreset(selectedTimeControlId);
  const timeControlDisplay = activeTimePreset.label;

  const mpInfo = getGameMultiplayerInfo(game);
  const activeRoomForThisGame = hub.room && hub.room.gameId === game.id ? hub.room : null;
  const activeRoomElsewhere = hub.room && hub.room.gameId !== game.id ? hub.room : null;
  const searchingThisGame = hub.matchmaking.searching && hub.matchmaking.gameId === game.id;

  async function refreshPublicRooms() {
    setLoadingRooms(true);
    setRoomsError(null);
    try {
      const res = await apiRequest<{ rooms: PublicRoomSummary[] }>(
        `/api/multiplayer/public-rooms/${game.id}`
      );
      setPublicRooms(res.rooms || []);
    } catch (err) {
      setPublicRooms([]);
      setRoomsError(err instanceof Error ? err.message : 'Unable to fetch open rooms.');
    } finally {
      setLoadingRooms(false);
    }
  }

  async function refreshOnlineFriends() {
    if (!user) {
      setFriends([]);
      return;
    }
    try {
      const res = await apiRequest<{ friends: FriendUser[] }>('/api/friends');
      setFriends((res.friends || []).filter((f) => f.online && f.allow_invites));
    } catch (err) {
      setFriends([]);
      pushToast(err instanceof Error ? err.message : 'Could not load online friends.', 'error');
    }
  }

  useEffect(() => {
    refreshPublicRooms();
  }, [game.id]);

  useEffect(() => {
    if (activeRoomForThisGame && user) {
      refreshOnlineFriends();
    }
  }, [activeRoomForThisGame?.code, user?.id]);

  useEffect(() => {
    setInvitedIds({});
  }, [activeRoomForThisGame?.code]);

  async function handleCopyCode(code: string) {
    arcadeAudio.playClick();
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      pushToast(`Copied room code ${code}`, 'success');
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      pushToast(`Room code: ${code}`, 'info');
    }
  }

  async function handleCopyInviteLink(code: string) {
    arcadeAudio.playClick();
    const url = `${window.location.origin}/play/${encodeURIComponent(game.slug)}?room=${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      pushToast(`Copied invite link for room ${code}`, 'success');
      window.setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      pushToast(url, 'info');
    }
  }

  // Countdown Overlay when matched or starting
  if (activeRoomForThisGame && activeRoomForThisGame.status === 'countdown') {
    const p1 = activeRoomForThisGame.players.find((p) => p.slot === 1);
    const p2 = activeRoomForThisGame.players.find((p) => p.slot === 2);
    return (
      <div className="w-full max-w-2xl rounded-2xl border border-cyan-500/30 bg-[#121827] p-6 sm:p-8 text-center space-y-6">
        <div className="text-xs font-semibold uppercase tracking-widest text-cyan-300">
          Match Starting · Room {activeRoomForThisGame.code} ·{' '}
          {activeRoomForThisGame.timeControlId || '5+0'} ·{' '}
          {activeRoomForThisGame.rated ? 'Rated' : 'Casual'}
        </div>
        <div className="font-mono text-6xl font-extrabold text-white tabular-nums">
          {Math.max(1, activeRoomForThisGame.countdown)}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
          {[p1, p2].map((player, idx) => (
            <div
              key={player?.userId || idx}
              className="rounded-xl border border-white/10 bg-slate-950 p-3.5 flex items-center justify-between"
            >
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Player {idx + 1}
                </div>
                <div className="font-display text-base font-bold text-white">
                  {player?.username || 'Waiting...'}
                </div>
              </div>
              {player && (
                <div className="font-mono text-xs text-amber-300 tabular-nums">
                  {player.skillRating} ELO
                </div>
              )}
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-400">Synchronizing match seed and game arena...</p>
      </div>
    );
  }

  // Waiting Room View when inside a room for this game
  if (activeRoomForThisGame) {
    const me = activeRoomForThisGame.players.find((p) => p.userId === hub.sessionUserId);
    const isHost = activeRoomForThisGame.hostUserId === hub.sessionUserId;
    const bothConnected = activeRoomForThisGame.players.length === 2;
    const allReady =
      bothConnected && activeRoomForThisGame.players.every((p) => p.ready || p.isHost);

    return (
      <div className="w-full max-w-3xl rounded-2xl border border-white/10 bg-[#121827] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-300">
              <span>Multiplayer Waiting Room</span>
              <span>·</span>
              <span className="font-mono text-white">
                {activeRoomForThisGame.timeControlId || '5+0'}
              </span>
              <span>·</span>
              <span className={activeRoomForThisGame.rated ? 'text-amber-300' : 'text-slate-300'}>
                {activeRoomForThisGame.rated ? 'Rated' : 'Casual'}
              </span>
              <span>·</span>
              <span className="font-mono text-slate-300">
                {hub.connectionStatus === 'connected' ? 'Connected' : 'Reconnecting'}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-2xl font-extrabold tracking-widest text-white">
                {activeRoomForThisGame.code}
              </span>
              <button
                type="button"
                onClick={() => handleCopyCode(activeRoomForThisGame.code)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-slate-950 hover:bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-slate-200"
              >
                {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedCode ? 'Copied Code' : 'Copy Code'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopyInviteLink(activeRoomForThisGame.code)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/10 hover:bg-cyan-500/20 px-2.5 py-1.5 text-xs font-semibold text-cyan-200"
              >
                {copiedInvite ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Link2 className="h-3.5 w-3.5" />}
                <span>{copiedInvite ? 'Link Copied' : 'Copy Invite Link'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isHost ? (
              <>
                <select
                  aria-label="Room visibility"
                  value={activeRoomForThisGame.visibility}
                  onChange={(e) => {
                    arcadeAudio.playClick();
                    multiplayerClient.setVisibility(e.target.value as RoomVisibility);
                  }}
                  className="rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs font-semibold text-white"
                >
                  <option value="private">Private (Code Only)</option>
                  <option value="friends">Friends Only</option>
                  <option value="public">Public Room</option>
                </select>
                <button
                  type="button"
                  onClick={() => {
                    arcadeAudio.playClick();
                    multiplayerClient.toggleLock();
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
                    activeRoomForThisGame.locked
                      ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                      : 'border-white/10 bg-slate-950 text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {activeRoomForThisGame.locked ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Unlock className="h-3.5 w-3.5" />
                  )}
                  <span>{activeRoomForThisGame.locked ? 'Locked' : 'Unlocked'}</span>
                </button>
              </>
            ) : (
              <span className="text-xs text-slate-300 font-medium capitalize">
                Visibility: {activeRoomForThisGame.visibility}
                {activeRoomForThisGame.locked ? ' · Locked' : ''}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                multiplayerClient.leaveRoom();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-200"
            >
              <X className="h-3.5 w-3.5" />
              <span>Leave</span>
            </button>
          </div>
        </div>

        {/* Player Slots */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {([1, 2] as const).map((slot) => {
            const p = activeRoomForThisGame.players.find((pl) => pl.slot === slot);
            return (
              <div
                key={slot}
                className="rounded-xl border border-white/10 bg-slate-950 p-4 flex items-center justify-between gap-3"
              >
                {p ? (
                  <>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                            p.connected ? 'bg-emerald-400' : 'bg-amber-400'
                          }`}
                        />
                        <span className="font-display font-bold text-sm text-white truncate">
                          {p.username}
                          {p.userId === hub.sessionUserId ? ' (You)' : ''}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        {p.isHost ? 'Host' : 'Challenger'} ·{' '}
                        <span className="font-mono tabular-nums text-amber-300">
                          {p.skillRating} ELO
                        </span>{' '}
                        · {p.connected ? (p.ready || p.isHost ? 'Ready' : 'Not Ready') : 'Reconnecting...'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(p.ready || p.isHost) && (
                        <UserCheck className="h-4 w-4 text-emerald-400" />
                      )}
                      {isHost && p.userId !== hub.sessionUserId && (
                        <button
                          type="button"
                          onClick={() => {
                            arcadeAudio.playClick();
                            multiplayerClient.kickPlayer(p.userId);
                          }}
                          title="Kick player"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <UserX className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-500 py-1">
                    Slot {slot}: Waiting for opponent to join with code{' '}
                    <span className="font-mono text-slate-300">{activeRoomForThisGame.code}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Invite Friends directly into waiting room */}
        <div className="rounded-xl border border-white/10 bg-slate-950 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <UserPlus className="h-4 w-4 text-cyan-400" />
              <span>Invite Online Friends</span>
            </div>
            {user && (
              <button
                type="button"
                onClick={refreshOnlineFriends}
                className="text-xs text-cyan-400 hover:text-cyan-300"
              >
                Refresh
              </button>
            )}
          </div>
          {!user ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>Sign in to invite NEXORA friends directly, or share the room code above.</span>
              <button
                type="button"
                onClick={onOpenAuth}
                className="rounded-lg bg-white/10 hover:bg-white/15 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Sign In
              </button>
            </div>
          ) : friends.length === 0 ? (
            <p className="text-xs text-slate-500">
              No online friends available to invite right now. Share room code{' '}
              <span className="font-mono text-slate-300">{activeRoomForThisGame.code}</span> with anyone!
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {friends.map((f) => {
                const sent = Boolean(invitedIds[f.id]);
                return (
                  <button
                    key={f.id}
                    type="button"
                    disabled={sent}
                    onClick={() => {
                      arcadeAudio.playNotification();
                      multiplayerClient.inviteFriend(f.id);
                      setInvitedIds((prev) => ({ ...prev, [f.id]: true }));
                      pushToast(`Sent game invite to ${f.username}`, 'success');
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                      sent
                        ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
                        : 'border-white/10 bg-[#121827] hover:border-cyan-400/50 text-white'
                    }`}
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{sent ? `Invited ${f.username}` : `Invite ${f.username}`}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Host Start / Guest Ready Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-400">
            {!bothConnected
              ? 'Share your room code or invite a friend to fill slot 2.'
              : isHost
                ? allReady
                  ? 'Both players are ready. Start the match!'
                  : 'Waiting for opponent to click Ready.'
                : me?.ready
                  ? 'Ready! Waiting for host to start the match.'
                  : 'Click Ready when you are prepared to play.'}
          </p>

          <div className="flex items-center gap-2">
            {!isHost && me && (
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  multiplayerClient.toggleReady(!me.ready);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-bold ${
                  me.ready
                    ? 'border border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                    : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                }`}
              >
                <Check className="h-4 w-4" />
                <span>{me.ready ? 'Ready' : 'Mark Ready'}</span>
              </button>
            )}
            {isHost && (
              <button
                type="button"
                disabled={!allReady}
                onClick={() => {
                  arcadeAudio.playClick();
                  multiplayerClient.startMatch();
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 px-5 py-2.5 text-xs font-bold text-slate-950"
              >
                <Play className="h-4 w-4 fill-slate-950" />
                <span>Start Match</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl space-y-5">
      <div className="rounded-xl border border-cyan-500/20 bg-slate-950/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-cyan-300">
            {mpInfo.label}
          </span>
          <span className="text-xs text-slate-300">{mpInfo.description}</span>
        </div>
        <span className="text-[11px] font-mono text-slate-400">
          {hub.connectionStatus === 'connected' ? 'Relay Ready' : 'Connecting...'}
        </span>
      </div>

      {hub.wrongGameJoin && hub.wrongGameJoin.gameId !== game.id && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-300" />
            <span>
              Room <strong className="font-mono">{hub.wrongGameJoin.roomCode}</strong> belongs to{' '}
              <strong>{hub.wrongGameJoin.gameTitle}</strong>.
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onSwitchToRoomGame && (
              <button
                type="button"
                onClick={() => {
                  const target = hub.wrongGameJoin!;
                  arcadeAudio.playClick();
                  onSwitchToRoomGame(target.gameId);
                  multiplayerClient.joinRoom(target.roomCode, target.gameId);
                }}
                className="rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-1.5 text-xs font-bold text-slate-950"
              >
                Switch to {hub.wrongGameJoin.gameTitle} &amp; Join
              </button>
            )}
            <button
              type="button"
              onClick={() => multiplayerClient.clearWrongGameError()}
              className="rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {hub.lastError && !hub.wrongGameJoin && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 flex items-center gap-2 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
          <span>{hub.lastError}</span>
        </div>
      )}

      {activeRoomElsewhere && (
        <div className="rounded-xl border border-amber-400/35 bg-amber-400/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-amber-200">
            You currently have an active room ({activeRoomElsewhere.code}) in{' '}
            <strong>{activeRoomElsewhere.gameTitle}</strong>.
          </p>
          <div className="flex items-center gap-2">
            {onSwitchToRoomGame && (
              <button
                type="button"
                onClick={() => onSwitchToRoomGame(activeRoomElsewhere.gameId)}
                className="rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-1.5 text-xs font-bold text-slate-950"
              >
                Open {activeRoomElsewhere.gameTitle}
              </button>
            )}
            <button
              type="button"
              onClick={() => multiplayerClient.leaveRoom()}
              className="rounded-lg border border-white/15 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-white"
            >
              Leave Previous Room
            </button>
          </div>
        </div>
      )}

      {/* Chess Match Settings Bar */}
      {!searchingThisGame && (
        <div className="rounded-2xl border border-white/10 bg-[#121827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Time Control &amp; Mode
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!user || Boolean(activeTimePreset.untimed)}
                onClick={() => setRatedMatch(true)}
                title={
                  activeTimePreset.untimed
                    ? 'No Time games are Casual'
                    : user
                      ? 'Affects your NEXORA Chess Elo'
                      : 'Sign in to play Rated'
                }
                className={`rounded-lg px-3 py-1 text-xs font-bold border transition-colors ${
                  ratedMatch && user && !activeTimePreset.untimed
                    ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                    : 'border-white/10 bg-slate-950 text-slate-400 disabled:opacity-45'
                }`}
              >
                Rated
              </button>
              <button
                type="button"
                onClick={() => setRatedMatch(false)}
                className={`rounded-lg px-3 py-1 text-xs font-bold border transition-colors ${
                  !ratedMatch || !user || activeTimePreset.untimed
                    ? 'border-violet-400 bg-violet-500/20 text-white'
                    : 'border-white/10 bg-slate-950 text-slate-400'
                }`}
              >
                Casual
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
            {TIMED_CHESS_CONTROLS.map((tc) => (
              <button
                key={tc.id}
                type="button"
                onClick={() => setSelectedTimeControlId(tc.id)}
                className={`rounded-lg py-1.5 px-2 text-center border transition-colors ${
                  selectedTimeControlId === tc.id
                    ? 'border-violet-400 bg-violet-500/25 text-white'
                    : 'border-white/10 bg-slate-950 text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="font-mono text-xs font-bold">{tc.label}</div>
                <div className="text-[10px] uppercase text-slate-400">{tc.category}</div>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSelectedTimeControlId(NO_TIME_CONTROL.id)}
            className={`w-full rounded-xl px-3.5 py-2 border flex items-center justify-between gap-2 text-left transition-colors ${
              selectedTimeControlId === NO_TIME_CONTROL.id
                ? 'border-cyan-400 bg-cyan-500/15 text-white'
                : 'border-white/10 bg-slate-950 text-slate-300 hover:border-white/25'
            }`}
          >
            <div>
              <div className="text-xs font-bold">No Time (Untimed Match)</div>
              <div className="text-[11px] text-slate-400">
                Play without countdown clocks or time pressure · Casual full FIDE rules
              </div>
            </div>
            <span className="font-mono text-sm font-bold text-cyan-300 shrink-0">∞</span>
          </button>

          {!user && (
            <p className="text-[11px] text-slate-400">
              Playing as Guest (Casual only). Sign in to play Rated matches and climb category leaderboards.
            </p>
          )}
        </div>
      )}

      {/* Searching for Players Banner */}
      {searchingThisGame ? (
        <div className="rounded-2xl border border-cyan-400/40 bg-[#121827] p-6 text-center space-y-4">
          <Search className="h-9 w-9 text-cyan-400 mx-auto" />
          <div>
            <h3 className="font-display text-xl font-bold text-white">Searching for Players...</h3>
            <p className="mt-1 text-xs text-slate-400">
              Queue:{' '}
              <span className="font-mono text-white font-semibold">
                {hub.matchmaking.timeControlId || selectedTimeControlId}
              </span>{' '}
              · {hub.matchmaking.rated ? 'Rated' : 'Casual'} · Pairing by chess rating.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              arcadeAudio.playClick();
              multiplayerClient.cancelMatchmaking();
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 px-5 py-2.5 text-xs font-bold text-rose-200"
          >
            <X className="h-4 w-4" />
            <span>Cancel Search</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Public Matchmaking */}
          <div className="rounded-2xl border border-white/10 bg-[#121827] p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-cyan-400 font-display font-bold text-base">
                <Globe className="h-5 w-5" />
                <h3>Find Match</h3>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Automatic matchmaking in{' '}
                <strong className="text-slate-200 font-mono">{timeControlDisplay}</strong> (
                {ratedMatch && user && !activeTimePreset.untimed ? 'Rated' : 'Casual'}){' '}
                {activeTimePreset.untimed ? 'without clocks.' : 'with server-validated clocks.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                multiplayerClient.findMatch(game.id, game.slug, game.title, {
                  timeControlId: selectedTimeControlId,
                  rated: Boolean(ratedMatch && user && !activeTimePreset.untimed),
                });
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-4 py-2.5 text-xs font-bold text-slate-950"
            >
              <Search className="h-4 w-4" />
              <span>Find {timeControlDisplay} Match</span>
            </button>
          </div>

          {/* Create Room */}
          <div className="rounded-2xl border border-white/10 bg-[#121827] p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-emerald-400 font-display font-bold text-base">
                <Shield className="h-5 w-5" />
                <h3>Create Room</h3>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Generate a private or public {timeControlDisplay} room code for friends or challengers.
              </p>
              <select
                aria-label="New room visibility"
                value={createVisibility}
                onChange={(e) => setCreateVisibility(e.target.value as RoomVisibility)}
                className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs font-semibold text-white"
              >
                <option value="private">Private Room (Code Only)</option>
                <option value="friends">Friends Only</option>
                <option value="public">Public Room</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                multiplayerClient.createRoom(game.id, game.slug, game.title, createVisibility, {
                  timeControlId: selectedTimeControlId,
                  rated: Boolean(ratedMatch && user && !activeTimePreset.untimed),
                });
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2.5 text-xs font-bold text-slate-950"
            >
              <Users className="h-4 w-4" />
              <span>Create {timeControlDisplay} Room</span>
            </button>
          </div>

          {/* Join by Code */}
          <div className="rounded-2xl border border-white/10 bg-[#121827] p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-amber-400 font-display font-bold text-base">
                <KeyRound className="h-5 w-5" />
                <h3>Join by Code</h3>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Enter a 6-character NEXORA room code shared by a friend or host.
              </p>
              <input
                type="text"
                maxLength={10}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && joinCode.trim()) {
                    arcadeAudio.playClick();
                    multiplayerClient.joinRoom(joinCode, game.id);
                  }
                }}
                placeholder="e.g. X7K9P2"
                className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 font-mono text-sm uppercase tracking-widest text-white placeholder:text-slate-600 focus:border-amber-400 focus:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={!joinCode.trim()}
              onClick={() => {
                arcadeAudio.playClick();
                multiplayerClient.joinRoom(joinCode, game.id);
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 px-4 py-2.5 text-xs font-bold text-slate-950"
            >
              <Play className="h-4 w-4 fill-slate-950" />
              <span>Join Room</span>
            </button>
          </div>
        </div>
      )}

      {/* Open Public Rooms for this game */}
      <div className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="font-display text-sm font-bold text-white">
              Open Public Rooms for {game.title}
            </h4>
            <p className="text-xs text-slate-400">Join any unlocked public room immediately</p>
          </div>
          <button
            type="button"
            onClick={() => {
              arcadeAudio.playClick();
              refreshPublicRooms();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-slate-950 hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingRooms ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {roomsError ? (
          <p className="text-xs text-rose-300 py-2">{roomsError}</p>
        ) : publicRooms.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            No open public rooms right now. Create a Public Room or use Find Match above!
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {publicRooms.map((r) => (
              <div
                key={r.code}
                className="rounded-xl border border-white/10 bg-slate-950 px-3.5 py-2.5 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="font-mono text-sm font-bold text-white">{r.code}</div>
                  <div className="text-xs text-slate-400">
                    Host: {r.hostUsername} · {r.timeControlId || '5+0'} · {r.rated ? 'Rated' : 'Casual'} · {r.playersCount}/2
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    arcadeAudio.playClick();
                    multiplayerClient.joinRoom(r.code, game.id);
                  }}
                  className="rounded-lg bg-cyan-500 hover:bg-cyan-400 px-3 py-1.5 text-xs font-bold text-slate-950"
                >
                  Join
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
