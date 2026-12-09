import { getAuthToken } from './api';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { GameInviteNotification, RoomStateSnapshot, RoomVisibility } from '../types';

export interface MultiplayerMatchmakingState {
  searching: boolean;
  gameId: string | null;
  gameTitle: string | null;
  opponent: { userId: string; username: string; skillRating: number } | null;
}

export interface NexusHubSnapshot {
  connectionStatus: 'connected' | 'reconnecting' | 'disconnected';
  sessionUserId: string;
  sessionUsername: string;
  room: RoomStateSnapshot | null;
  matchmaking: MultiplayerMatchmakingState;
  invites: GameInviteNotification[];
  lastError: string | null;
}

type StateListener = (snapshot: NexusHubSnapshot) => void;
type GameEventListener = (fromUserId: string, slot: 1 | 2, event: unknown) => void;
type NoticeListener = (notice: {
  kind: 'friend_request' | 'friend_accepted' | 'achievement' | 'room_kicked' | 'player_left' | 'invite' | 'error';
  message: string;
  extra?: unknown;
}) => void;

class NexusMultiplayerClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private stateListeners = new Set<StateListener>();
  private gameEventListeners = new Set<GameEventListener>();
  private noticeListeners = new Set<NoticeListener>();
  private lastReconnectInfo: { code: string; token: string } | null = null;
  private manualClose = false;

  private snapshot: NexusHubSnapshot = {
    connectionStatus: 'disconnected',
    sessionUserId: '',
    sessionUsername: '',
    room: null,
    matchmaking: { searching: false, gameId: null, gameTitle: null, opponent: null },
    invites: [],
    lastError: null,
  };

  private emit() {
    const copy: NexusHubSnapshot = {
      ...this.snapshot,
      matchmaking: { ...this.snapshot.matchmaking },
      invites: [...this.snapshot.invites],
    };
    for (const fn of this.stateListeners) fn(copy);
  }

  private emitNotice(
    kind: Parameters<NoticeListener>[0]['kind'],
    message: string,
    extra?: unknown
  ) {
    for (const fn of this.noticeListeners) fn({ kind, message, extra });
  }

  public getSnapshot(): NexusHubSnapshot {
    return this.snapshot;
  }

  public subscribe(fn: StateListener): () => void {
    this.stateListeners.add(fn);
    fn(this.snapshot);
    return () => {
      this.stateListeners.delete(fn);
    };
  }

  public subscribeGameEvents(fn: GameEventListener): () => void {
    this.gameEventListeners.add(fn);
    return () => {
      this.gameEventListeners.delete(fn);
    };
  }

  public subscribeNotices(fn: NoticeListener): () => void {
    this.noticeListeners.add(fn);
    return () => {
      this.noticeListeners.delete(fn);
    };
  }

  public connect(forceReconnect = false) {
    if (typeof window === 'undefined') return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (!forceReconnect) return;
      this.manualClose = true;
      this.ws.close();
    }

    this.manualClose = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const token = getAuthToken();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/nexus${qs}`);
    this.ws = ws;

    ws.onopen = () => {
      this.snapshot.connectionStatus = 'connected';
      this.snapshot.lastError = null;
      if (this.lastReconnectInfo) {
        this.send({
          type: 'room:reconnect',
          code: this.lastReconnectInfo.code,
          reconnectToken: this.lastReconnectInfo.token,
        });
      }
      this.emit();
    };

    ws.onmessage = (ev) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return;
      }
      const msg = parsed as Record<string, unknown>;

      const type = String(msg.type || '');
      if (type === 'session:ready') {
        this.snapshot.sessionUserId = String(msg.userId || '');
        this.snapshot.sessionUsername = String(msg.username || '');
        this.emit();
      } else if (type === 'room:state') {
        const room = msg.room as RoomStateSnapshot;
        const hadRoom = Boolean(this.snapshot.room);
        this.snapshot.room = room;
        this.snapshot.matchmaking.searching = false;
        if (room.reconnectToken) {
          this.lastReconnectInfo = { code: room.code, token: room.reconnectToken };
        }
        if (!hadRoom && room.status === 'waiting') {
          arcadeAudio.playRoomJoined();
        }
        this.emit();
      } else if (type === 'matchmaking:searching') {
        this.snapshot.matchmaking = {
          searching: true,
          gameId: String(msg.gameId || ''),
          gameTitle: String(msg.gameTitle || ''),
          opponent: null,
        };
        arcadeAudio.playMatchmakingStart();
        this.emit();
      } else if (type === 'matchmaking:cancelled') {
        this.snapshot.matchmaking = {
          searching: false,
          gameId: null,
          gameTitle: null,
          opponent: null,
        };
        this.emit();
      } else if (type === 'matchmaking:matched') {
        const opponent = msg.opponent as { userId: string; username: string; skillRating: number };
        const room = msg.room as RoomStateSnapshot;
        this.snapshot.matchmaking = {
          searching: false,
          gameId: room.gameId,
          gameTitle: room.gameTitle,
          opponent,
        };
        this.snapshot.room = room;
        if (room.reconnectToken) {
          this.lastReconnectInfo = { code: room.code, token: room.reconnectToken };
        }
        arcadeAudio.playPlayerFound();
        this.emit();
      } else if (type === 'game:event') {
        for (const fn of this.gameEventListeners) {
          fn(String(msg.fromUserId || ''), (msg.slot as 1 | 2) || 1, msg.event);
        }
      } else if (type === 'friend:request_received') {
        arcadeAudio.playFriendRequest();
        this.emitNotice('friend_request', `${String(msg.fromUsername)} sent you a friend request!`);
      } else if (type === 'friend:accepted') {
        arcadeAudio.playFriendAccepted();
        this.emitNotice('friend_accepted', `${String(msg.byUsername)} accepted your friend request!`);
      } else if (type === 'friend:game_invite') {
        const inv = msg.invite as GameInviteNotification;
        this.snapshot.invites = [
          inv,
          ...this.snapshot.invites.filter((i) => i.inviteId !== inv.inviteId),
        ].slice(0, 6);
        arcadeAudio.playNotification();
        this.emitNotice('invite', `${inv.fromUsername} invited you to ${inv.gameTitle}`, inv);
        this.emit();
      } else if (type === 'achievement:unlocked') {
        arcadeAudio.playAchievement();
        this.emitNotice('achievement', `Achievement Unlocked: ${String(msg.title)}`);
      } else if (type === 'room:kicked') {
        this.snapshot.room = null;
        this.lastReconnectInfo = null;
        this.emitNotice('room_kicked', 'You were removed from the room by the host.');
        this.emit();
      } else if (type === 'room:player_left') {
        const who = String(msg.username || 'Opponent');
        const reason = msg.reason === 'disconnected' ? 'disconnected' : 'left the room';
        this.emitNotice('player_left', `${who} ${reason}.`);
      } else if (type === 'error') {
        const errMsg = String(msg.message || 'Multiplayer error');
        this.snapshot.lastError = errMsg;
        this.emitNotice('error', errMsg);
        this.emit();
      }
    };

    ws.onclose = () => {
      if (this.manualClose) return;
      this.snapshot.connectionStatus = 'reconnecting';
      this.emit();
      this.reconnectTimer = window.setTimeout(() => {
        this.connect(false);
      }, 1800);
    };
  }

  private send(payload: unknown) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.connect(false);
      window.setTimeout(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify(payload));
        }
      }, 350);
      return;
    }
    this.ws.send(JSON.stringify(payload));
  }

  public findMatch(gameId: string, gameSlug: string, gameTitle: string) {
    this.send({ type: 'matchmaking:find', gameId, gameSlug, gameTitle });
  }

  public cancelMatchmaking() {
    this.send({ type: 'matchmaking:cancel' });
  }

  public createRoom(
    gameId: string,
    gameSlug: string,
    gameTitle: string,
    visibility: RoomVisibility = 'private'
  ) {
    this.send({ type: 'room:create', gameId, gameSlug, gameTitle, visibility });
  }

  public joinRoom(code: string) {
    this.send({ type: 'room:join', code: code.trim().toUpperCase() });
  }

  public toggleReady(ready?: boolean) {
    this.send({ type: 'room:ready', ready });
  }

  public setVisibility(visibility: RoomVisibility) {
    this.send({ type: 'room:set_visibility', visibility });
  }

  public toggleLock() {
    this.send({ type: 'room:toggle_lock' });
  }

  public kickPlayer(targetUserId: string) {
    this.send({ type: 'room:kick', targetUserId });
  }

  public startMatch() {
    this.send({ type: 'room:start' });
  }

  public leaveRoom() {
    this.lastReconnectInfo = null;
    this.snapshot.room = null;
    this.snapshot.matchmaking = { searching: false, gameId: null, gameTitle: null, opponent: null };
    this.send({ type: 'room:leave' });
    this.emit();
  }

  public resetForAuthChange() {
    if (this.snapshot.room) {
      this.send({ type: 'room:leave' });
    }
    this.lastReconnectInfo = null;
    this.snapshot.room = null;
    this.snapshot.matchmaking = { searching: false, gameId: null, gameTitle: null, opponent: null };
    this.snapshot.invites = [];
    this.snapshot.lastError = null;
    this.snapshot.sessionUserId = '';
    this.snapshot.sessionUsername = '';
    this.emit();
    this.connect(true);
  }

  public inviteFriend(friendUserId: string) {
    this.send({ type: 'room:invite_friend', friendUserId });
  }

  public dismissInvite(inviteId: string) {
    this.snapshot.invites = this.snapshot.invites.filter((i) => i.inviteId !== inviteId);
    this.emit();
  }

  public sendGameEvent(event: unknown) {
    this.send({ type: 'game:event', event });
  }

  public reportScore(score: number, finished = false) {
    if (!this.snapshot.room) return;
    this.send({ type: 'game:score', score, finished });
  }

  public reportMatchResult(outcome: 'win' | 'loss' | 'draw') {
    if (!this.snapshot.room) return;
    this.send({ type: 'game:result', outcome });
  }

  public updateActivity(gameId: string | null, gameTitle: string | null) {
    this.send({ type: 'presence:activity', gameId, gameTitle });
  }
}

export const multiplayerClient = new NexusMultiplayerClient();
