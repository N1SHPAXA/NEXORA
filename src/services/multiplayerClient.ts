import { getApiBaseUrl, getAuthToken } from './api';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { GameInviteNotification, RoomStateSnapshot, RoomVisibility } from '../types';

export interface MultiplayerMatchmakingState {
  searching: boolean;
  gameId: string | null;
  gameTitle: string | null;
  timeControlId?: string | null;
  rated?: boolean;
  opponent: { userId: string; username: string; skillRating: number } | null;
}

export interface WrongGameJoinInfo {
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  roomCode: string;
}

export interface NexusHubSnapshot {
  connectionStatus: 'connected' | 'reconnecting' | 'disconnected';
  sessionUserId: string;
  sessionUsername: string;
  room: RoomStateSnapshot | null;
  matchmaking: MultiplayerMatchmakingState;
  invites: GameInviteNotification[];
  lastError: string | null;
  wrongGameJoin: WrongGameJoinInfo | null;
}

interface StoredReconnectInfo {
  code: string;
  token: string;
}

const RECONNECT_STORAGE_KEY = 'nexus_mp_reconnect_v1';

function loadStoredReconnect(): StoredReconnectInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(RECONNECT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredReconnectInfo>;
    if (parsed.code && parsed.token) {
      return { code: String(parsed.code), token: String(parsed.token) };
    }
  } catch {
    // ignore storage failures
  }
  return null;
}

function saveStoredReconnect(info: StoredReconnectInfo | null) {
  if (typeof window === 'undefined') return;
  try {
    if (info) {
      window.sessionStorage.setItem(RECONNECT_STORAGE_KEY, JSON.stringify(info));
    } else {
      window.sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
    }
  } catch {
    // ignore storage failures
  }
}

function resolveWebSocketUrl(token: string | null): string {
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  const winWs =
    typeof window !== 'undefined'
      ? (window as Window & { __NEXUS_WS_BASE__?: unknown }).__NEXUS_WS_BASE__
      : undefined;
  const metaWs =
    typeof document !== 'undefined'
      ? document.querySelector('meta[name="nexus-ws-base"]')?.getAttribute('content')
      : undefined;
  const rawWs =
    (typeof winWs === 'string' && winWs.trim()) ||
    (metaWs && metaWs.trim()) ||
    (import.meta.env.VITE_WS_BASE_URL as string | undefined)?.trim() ||
    '';
  const cleanWs = rawWs.replace(/\/+$/, '');
  if (cleanWs && /^wss?:\/\//i.test(cleanWs)) {
    return `${cleanWs}/ws/nexus${qs}`;
  }
  const apiBase = getApiBaseUrl();
  if (apiBase && /^https?:\/\//i.test(apiBase)) {
    const wsBase = apiBase.replace(/^http/i, 'ws');
    return `${wsBase}/ws/nexus${qs}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/nexus${qs}`;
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
  private lastReconnectInfo: StoredReconnectInfo | null = loadStoredReconnect();
  private manualClose = false;
  private lifecycleBound = false;

  private bindLifecycleListeners() {
    if (this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = true;
    const handleResumeOrOnline = () => {
      if (this.manualClose) return;
      if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
        this.connect(false);
      }
    };
    window.addEventListener('online', handleResumeOrOnline);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        handleResumeOrOnline();
      }
    });
  }

  private snapshot: NexusHubSnapshot = {
    connectionStatus: 'disconnected',
    sessionUserId: '',
    sessionUsername: '',
    room: null,
    matchmaking: { searching: false, gameId: null, gameTitle: null, opponent: null },
    invites: [],
    lastError: null,
    wrongGameJoin: null,
  };

  private emit() {
    const copy: NexusHubSnapshot = {
      ...this.snapshot,
      matchmaking: { ...this.snapshot.matchmaking },
      invites: [...this.snapshot.invites],
      wrongGameJoin: this.snapshot.wrongGameJoin ? { ...this.snapshot.wrongGameJoin } : null,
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

  public clearWrongGameError() {
    if (this.snapshot.wrongGameJoin) {
      this.snapshot.wrongGameJoin = null;
      this.emit();
    }
  }

  public connect(forceReconnect = false) {
    if (typeof window === 'undefined') return;
    this.bindLifecycleListeners();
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
    const ws = new WebSocket(resolveWebSocketUrl(token));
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
        this.snapshot.wrongGameJoin = null;
        this.snapshot.lastError = null;
        this.snapshot.matchmaking.searching = false;
        if (room.reconnectToken) {
          this.lastReconnectInfo = { code: room.code, token: room.reconnectToken };
          saveStoredReconnect(this.lastReconnectInfo);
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
          timeControlId: msg.timeControlId ? String(msg.timeControlId) : '5+0',
          rated: Boolean(msg.rated),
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
        this.snapshot.wrongGameJoin = null;
        if (room.reconnectToken) {
          this.lastReconnectInfo = { code: room.code, token: room.reconnectToken };
          saveStoredReconnect(this.lastReconnectInfo);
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
        saveStoredReconnect(null);
        this.emitNotice('room_kicked', 'You were removed from the room by the host.');
        this.emit();
      } else if (type === 'room:player_left') {
        const who = String(msg.username || 'Opponent');
        const reason = msg.reason === 'disconnected' ? 'disconnected' : 'left the room';
        this.emitNotice('player_left', `${who} ${reason}.`);
      } else if (type === 'error') {
        const errCode = String(msg.code || '');
        const errMsg = String(msg.message || 'Multiplayer error');
        if (errCode === 'ROOM_EXPIRED' || errCode === 'RECONNECT_INVALID') {
          this.lastReconnectInfo = null;
          saveStoredReconnect(null);
          if (this.snapshot.room && errCode === 'ROOM_EXPIRED') {
            this.snapshot.room = null;
          }
        }
        if (errCode === 'WRONG_GAME' && msg.wrongGame && typeof msg.wrongGame === 'object') {
          this.snapshot.wrongGameJoin = msg.wrongGame as WrongGameJoinInfo;
        }
        this.snapshot.lastError = errMsg;
        this.emitNotice('error', errMsg);
        this.emit();
      }
    };

    ws.onerror = () => {
      if (this.manualClose) return;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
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

  public findMatch(
    gameId: string,
    gameSlug: string,
    gameTitle: string,
    options?: { timeControlId?: string; rated?: boolean }
  ) {
    this.send({
      type: 'matchmaking:find',
      gameId,
      gameSlug,
      gameTitle,
      timeControlId: options?.timeControlId || '5+0',
      rated: options?.rated ?? true,
    });
  }

  public cancelMatchmaking() {
    this.send({ type: 'matchmaking:cancel' });
  }

  public createRoom(
    gameId: string,
    gameSlug: string,
    gameTitle: string,
    visibility: RoomVisibility = 'private',
    options?: { timeControlId?: string; rated?: boolean }
  ) {
    this.snapshot.wrongGameJoin = null;
    this.send({
      type: 'room:create',
      gameId,
      gameSlug,
      gameTitle,
      visibility,
      timeControlId: options?.timeControlId || '5+0',
      rated: options?.rated ?? false,
    });
  }

  public joinRoom(code: string, expectedGameId?: string) {
    this.snapshot.wrongGameJoin = null;
    this.send({
      type: 'room:join',
      code: code.trim().toUpperCase(),
      expectedGameId: expectedGameId || undefined,
    });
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

  public requestRematch() {
    this.send({ type: 'room:rematch' });
  }

  public leaveRoom() {
    this.lastReconnectInfo = null;
    saveStoredReconnect(null);
    this.snapshot.room = null;
    this.snapshot.wrongGameJoin = null;
    this.snapshot.matchmaking = { searching: false, gameId: null, gameTitle: null, opponent: null };
    this.send({ type: 'room:leave' });
    this.emit();
  }

  public resetForAuthChange() {
    if (this.snapshot.room) {
      this.send({ type: 'room:leave' });
    }
    this.lastReconnectInfo = null;
    saveStoredReconnect(null);
    this.snapshot.room = null;
    this.snapshot.wrongGameJoin = null;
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

  public sendStateSnapshot(state: unknown) {
    if (!this.snapshot.room) return;
    this.send({ type: 'game:state_sync', state });
  }

  public reportScore(score: number, finished = false) {
    if (!this.snapshot.room) return;
    this.send({ type: 'game:score', score, finished });
  }

  public reportMatchResult(outcome: 'win' | 'loss' | 'draw') {
    if (!this.snapshot.room) return;
    this.send({ type: 'game:result', outcome });
  }

  public sendChessMove(move: {
    fr: number;
    fc: number;
    tr: number;
    tc: number;
    promo?: 'q' | 'r' | 'b' | 'n';
  }) {
    if (!this.snapshot.room) return;
    this.send({ type: 'chess:move', ...move });
  }

  public sendChessResign() {
    if (!this.snapshot.room) return;
    this.send({ type: 'chess:resign' });
  }

  public sendChessDrawOffer() {
    if (!this.snapshot.room) return;
    this.send({ type: 'chess:draw_offer' });
  }

  public sendChessDrawRespond(accept: boolean) {
    if (!this.snapshot.room) return;
    this.send({ type: 'chess:draw_respond', accept });
  }

  public updateActivity(gameId: string | null, gameTitle: string | null) {
    this.send({ type: 'presence:activity', gameId, gameTitle });
  }
}

export const multiplayerClient = new NexusMultiplayerClient();

