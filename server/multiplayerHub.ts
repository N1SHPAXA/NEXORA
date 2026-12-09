import { WebSocketServer, WebSocket } from 'ws';
import type { Server, IncomingMessage } from 'node:http';
import crypto from 'node:crypto';
import { db } from './db.ts';
import { hashToken, sanitizeString } from './security.ts';

export type RoomVisibility = 'private' | 'friends' | 'public';

export interface ServerRoomPlayer {
  userId: string;
  username: string;
  slot: 1 | 2;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
  skillRating: number;
  score: number;
  finished: boolean;
  reconnectToken: string;
  disconnectTimer?: ReturnType<typeof setTimeout>;
}

export interface ServerRoom {
  code: string;
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  visibility: RoomVisibility;
  status: 'waiting' | 'countdown' | 'playing' | 'finished';
  countdown: number;
  matchSeed: number;
  hostUserId: string;
  locked: boolean;
  invitedUserIds: Set<string>;
  players: ServerRoomPlayer[];
  winnerUserId: string | null;
  latestState: unknown | null;
  rematchVotes: Set<string>;
  createdAt: number;
  lastActivityAt: number;
  finishedAt: number | null;
  countdownTimer?: ReturnType<typeof setInterval>;
}

interface QueueTicket {
  userId: string;
  username: string;
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  skillRating: number;
  joinedAt: number;
  ws: WebSocket;
}

interface SocketSession {
  ws: WebSocket;
  userId: string;
  username: string;
  isGuest: boolean;
  skillRating: number;
  roomCode: string | null;
  currentGameId: string | null;
  currentGameTitle: string | null;
}

const rooms = new Map<string, ServerRoom>();
const expiredRooms = new Map<string, number>(); // code -> expiredAtMs
const userSockets = new Map<string, Set<WebSocket>>();
const socketMeta = new Map<WebSocket, SocketSession>();
const matchQueue = new Map<string, QueueTicket>(); // keyed by userId — enforces 1 active search per user

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const WAITING_ROOM_TTL_MS = 30 * 60 * 1000;
const FINISHED_ROOM_TTL_MS = 20 * 60 * 1000;
const ABANDONED_ROOM_TTL_MS = 5 * 60 * 1000;
const EXPIRED_MEMORY_TTL_MS = 2 * 60 * 60 * 1000;

function resolveValidGame(gameIdOrSlug: string): { id: string; slug: string; title: string; is_published: number } | null {
  if (!gameIdOrSlug) return null;
  const row = db
    .prepare('SELECT id, slug, title, is_published FROM games WHERE id = ? OR slug = ?')
    .get(gameIdOrSlug, gameIdOrSlug) as
    | { id: string; slug: string; title: string; is_published: number }
    | undefined;
  return row || null;
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

export function isBlockedEitherWay(userA: string, userB: string): boolean {
  if (!userA || !userB || userA === userB) return false;
  const row = db
    .prepare(
      'SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)'
    )
    .get(userA, userB, userB, userA);
  return Boolean(row);
}

export function areFriends(userA: string, userB: string): boolean {
  if (!userA || !userB || userA === userB) return false;
  const [a, b] = userA < userB ? [userA, userB] : [userB, userA];
  const row = db
    .prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?')
    .get(a, b);
  return Boolean(row);
}

export function getUserPresence(userId: string): {
  online: boolean;
  currentGameId: string | null;
  currentGameTitle: string | null;
  roomCode: string | null;
} {
  const set = userSockets.get(userId);
  if (!set || set.size === 0) {
    return { online: false, currentGameId: null, currentGameTitle: null, roomCode: null };
  }
  for (const ws of set) {
    const meta = socketMeta.get(ws);
    if (meta && ws.readyState === WebSocket.OPEN) {
      return {
        online: true,
        currentGameId: meta.currentGameId,
        currentGameTitle: meta.currentGameTitle,
        roomCode: meta.roomCode,
      };
    }
  }
  return { online: false, currentGameId: null, currentGameTitle: null, roomCode: null };
}

export function sendToUser(userId: string, payload: unknown) {
  const set = userSockets.get(userId);
  if (!set) return;
  const data = JSON.stringify(payload);
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  }
}

export function updateSessionUsername(userId: string, nextUsername: string) {
  const set = userSockets.get(userId);
  if (!set) return;
  for (const ws of set) {
    const meta = socketMeta.get(ws);
    if (meta) meta.username = nextUsername;
  }
  for (const room of rooms.values()) {
    const p = room.players.find((pl) => pl.userId === userId);
    if (p) {
      p.username = nextUsername;
      broadcastRoom(room);
    }
  }
}

export function unlockAchievement(userId: string, code: string, title: string): boolean {
  if (!userId || userId.startsWith('guest_')) return false;
  const existing = db
    .prepare('SELECT 1 FROM achievements WHERE user_id = ? AND code = ?')
    .get(userId, code);
  if (existing) return false;
  db.prepare(
    'INSERT INTO achievements (user_id, code, title, unlocked_at) VALUES (?, ?, ?, ?)'
  ).run(userId, code, title, new Date().toISOString());
  sendToUser(userId, { type: 'achievement:unlocked', code, title });
  return true;
}

export function getPublicRoomsForGame(gameId: string) {
  const list: Array<{
    code: string;
    hostUsername: string;
    playersCount: number;
    status: string;
  }> = [];
  for (const room of rooms.values()) {
    if (
      room.gameId === gameId &&
      room.visibility === 'public' &&
      !room.locked &&
      room.status === 'waiting' &&
      room.players.length < 2
    ) {
      const host = room.players.find((p) => p.isHost) || room.players[0];
      list.push({
        code: room.code,
        hostUsername: host?.username || 'Host',
        playersCount: room.players.length,
        status: room.status,
      });
    }
  }
  return list;
}

function serializeRoom(room: ServerRoom, viewerUserId?: string) {
  const me = viewerUserId ? room.players.find((p) => p.userId === viewerUserId) : undefined;
  return {
    code: room.code,
    gameId: room.gameId,
    gameSlug: room.gameSlug,
    gameTitle: room.gameTitle,
    visibility: room.visibility,
    status: room.status,
    countdown: room.countdown,
    matchSeed: room.matchSeed,
    hostUserId: room.hostUserId,
    locked: room.locked,
    winnerUserId: room.winnerUserId,
    reconnectToken: me?.reconnectToken,
    latestState: room.latestState ?? undefined,
    rematchVotes: Array.from(room.rematchVotes),
    players: room.players.map((p) => ({
      userId: p.userId,
      username: p.username,
      slot: p.slot,
      ready: p.ready,
      connected: p.connected,
      isHost: p.isHost,
      skillRating: p.skillRating,
      score: p.score,
      finished: p.finished,
    })),
  };
}

function broadcastRoom(room: ServerRoom) {
  for (const p of room.players) {
    sendToUser(p.userId, {
      type: 'room:state',
      room: serializeRoom(room, p.userId),
    });
  }
}

function startCountdown(room: ServerRoom) {
  if (room.countdownTimer) clearInterval(room.countdownTimer);
  room.status = 'countdown';
  room.countdown = 3;
  room.winnerUserId = null;
  room.latestState = null;
  room.rematchVotes.clear();
  room.finishedAt = null;
  room.lastActivityAt = Date.now();
  for (const p of room.players) {
    p.score = 0;
    p.finished = false;
    p.ready = true;
  }
  broadcastRoom(room);

  room.countdownTimer = setInterval(() => {
    room.countdown -= 1;
    room.lastActivityAt = Date.now();
    if (room.countdown <= 0) {
      if (room.countdownTimer) clearInterval(room.countdownTimer);
      room.countdownTimer = undefined;
      room.status = 'playing';
      room.countdown = 0;
      broadcastRoom(room);
    } else {
      broadcastRoom(room);
    }
  }, 1000);
}

function getGameSkill(userId: string, gameSlug: string, fallback = 1000): number {
  if (userId.startsWith('guest_')) return fallback;
  const row = db
    .prepare('SELECT rating FROM player_skills WHERE user_id = ? AND game_slug = ?')
    .get(userId, gameSlug) as { rating: number } | undefined;
  if (row) return Number(row.rating);
  const u = db.prepare('SELECT skill_rating FROM users WHERE id = ?').get(userId) as
    | { skill_rating: number }
    | undefined;
  return u ? Number(u.skill_rating) : fallback;
}

function updateMatchOutcome(room: ServerRoom, winnerUserId: string | null) {
  if (room.players.length < 2) return;
  const now = new Date().toISOString();
  const [p1, p2] = room.players;

  if (!p1.userId.startsWith('guest_') && !p2.userId.startsWith('guest_')) {
    const res1 = winnerUserId === null ? 'draw' : winnerUserId === p1.userId ? 'win' : 'loss';
    const res2 = winnerUserId === null ? 'draw' : winnerUserId === p2.userId ? 'win' : 'loss';

    db.prepare(
      `INSERT INTO recent_opponents (user_id, opponent_id, game_id, game_title, result, last_played_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, opponent_id) DO UPDATE SET
         game_id = excluded.game_id, game_title = excluded.game_title,
         result = excluded.result, last_played_at = excluded.last_played_at`
    ).run(p1.userId, p2.userId, room.gameId, room.gameTitle, res1, now);

    db.prepare(
      `INSERT INTO recent_opponents (user_id, opponent_id, game_id, game_title, result, last_played_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, opponent_id) DO UPDATE SET
         game_id = excluded.game_id, game_title = excluded.game_title,
         result = excluded.result, last_played_at = excluded.last_played_at`
    ).run(p2.userId, p1.userId, room.gameId, room.gameTitle, res2, now);

    // Simple ELO delta
    const r1 = getGameSkill(p1.userId, room.gameSlug);
    const r2 = getGameSkill(p2.userId, room.gameSlug);
    const e1 = 1 / (1 + Math.pow(10, (r2 - r1) / 400));
    const s1 = winnerUserId === null ? 0.5 : winnerUserId === p1.userId ? 1 : 0;
    const delta = Math.round(28 * (s1 - e1));
    const nextR1 = Math.max(400, r1 + delta);
    const nextR2 = Math.max(400, r2 - delta);

    const upsertSkill = db.prepare(
      `INSERT INTO player_skills (user_id, game_slug, rating, matches_played, wins, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(user_id, game_slug) DO UPDATE SET
         rating = excluded.rating,
         matches_played = player_skills.matches_played + 1,
         wins = player_skills.wins + excluded.wins,
         updated_at = excluded.updated_at`
    );
    upsertSkill.run(p1.userId, room.gameSlug, nextR1, s1 === 1 ? 1 : 0, now);
    upsertSkill.run(p2.userId, room.gameSlug, nextR2, s1 === 0 ? 1 : 0, now);

    db.prepare('UPDATE users SET skill_rating = ? WHERE id = ?').run(nextR1, p1.userId);
    db.prepare('UPDATE users SET skill_rating = ? WHERE id = ?').run(nextR2, p2.userId);

    unlockAchievement(p1.userId, 'first_multiplayer', 'Multiplayer Contender');
    unlockAchievement(p2.userId, 'first_multiplayer', 'Multiplayer Contender');
    if (winnerUserId) {
      unlockAchievement(winnerUserId, 'first_mp_win', 'Arena Victor');
    }
  }
}

function removePlayerFromRoom(room: ServerRoom, userId: string, notifyDisconnect = false) {
  const idx = room.players.findIndex((p) => p.userId === userId);
  if (idx === -1) return;
  const [removed] = room.players.splice(idx, 1);
  if (removed.disconnectTimer) clearTimeout(removed.disconnectTimer);

  if (room.players.length === 0) {
    if (room.countdownTimer) clearInterval(room.countdownTimer);
    rooms.delete(room.code);
    return;
  }

  // Reassign host if needed
  if (removed.isHost && room.players[0]) {
    room.players[0].isHost = true;
    room.hostUserId = room.players[0].userId;
  }

  if (room.status === 'countdown') {
    if (room.countdownTimer) clearInterval(room.countdownTimer);
    room.status = 'waiting';
    room.countdown = 0;
  } else if (room.status === 'playing' && notifyDisconnect) {
    room.status = 'finished';
    room.finishedAt = Date.now();
    room.winnerUserId = room.players[0].userId;
    updateMatchOutcome(room, room.winnerUserId);
  }
  room.lastActivityAt = Date.now();

  sendToUser(room.players[0].userId, {
    type: 'room:player_left',
    username: removed.username,
    reason: notifyDisconnect ? 'disconnected' : 'left',
  });
  broadcastRoom(room);
}

function parseAuthFromReq(req: IncomingMessage): {
  userId: string;
  username: string;
  isGuest: boolean;
  skillRating: number;
} {
  let token = '';
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    token = sanitizeString(url.searchParams.get('token') || '', 300);
  } catch {
    token = '';
  }

  if (!token && req.headers.cookie) {
    for (const part of req.headers.cookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0 && part.slice(0, idx).trim() === 'nexus_session') {
        token = decodeURIComponent(part.slice(idx + 1).trim());
        break;
      }
    }
  }

  if (token) {
    const row = db
      .prepare(
        `SELECT u.id, u.username, u.skill_rating, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(hashToken(token)) as
      | { id: string; username: string; skill_rating: number; expires_at: number }
      | undefined;

    if (row && Number(row.expires_at) >= Date.now()) {
      return {
        userId: row.id,
        username: row.username,
        isGuest: false,
        skillRating: Number(row.skill_rating || 1000),
      };
    }
  }

  const guestId = `guest_${crypto.randomBytes(4).toString('hex')}`;
  return {
    userId: guestId,
    username: `Guest_${guestId.slice(-4).toUpperCase()}`,
    isGuest: true,
    skillRating: 1000,
  };
}

function notifyFriendPresence(userId: string, online: boolean) {
  if (userId.startsWith('guest_')) return;
  const userRow = db
    .prepare('SELECT username, activity_visibility FROM users WHERE id = ?')
    .get(userId) as { username: string; activity_visibility: string } | undefined;
  if (!userRow || userRow.activity_visibility === 'nobody') return;

  const friends = db
    .prepare(
      `SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS fid
       FROM friendships WHERE user_a = ? OR user_b = ?`
    )
    .all(userId, userId, userId) as Array<{ fid: string }>;

  const presence = getUserPresence(userId);
  for (const f of friends) {
    sendToUser(f.fid, {
      type: 'friend:presence',
      userId,
      username: userRow.username,
      online,
      currentGameId: presence.currentGameId,
      currentGameTitle: presence.currentGameTitle,
      roomCode: presence.roomCode,
    });
  }
}

export function setupMultiplayerHub(): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  // Periodic room expiration & TTL cleanup every 60s
  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      const idleMs = now - room.lastActivityAt;
      const allDisconnected = room.players.every((p) => !p.connected);
      const shouldExpire =
        (room.status === 'waiting' && idleMs > WAITING_ROOM_TTL_MS) ||
        (room.status === 'finished' && idleMs > FINISHED_ROOM_TTL_MS) ||
        (allDisconnected && idleMs > ABANDONED_ROOM_TTL_MS);

      if (shouldExpire) {
        if (room.countdownTimer) clearInterval(room.countdownTimer);
        for (const p of room.players) {
          if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
          sendToUser(p.userId, {
            type: 'error',
            code: 'ROOM_EXPIRED',
            message: `Room ${code} expired due to inactivity.`,
          });
        }
        rooms.delete(code);
        expiredRooms.set(code, now);
      }
    }
    for (const [code, ts] of expiredRooms.entries()) {
      if (now - ts > EXPIRED_MEMORY_TTL_MS) {
        expiredRooms.delete(code);
      }
    }
  }, 60_000).unref?.();

  // Matchmaking matcher loop every 900ms — skill-aware widening window
  setInterval(() => {
    const byGame = new Map<string, QueueTicket[]>();
    const now = Date.now();
    for (const ticket of matchQueue.values()) {
      if (ticket.ws.readyState !== WebSocket.OPEN) {
        matchQueue.delete(ticket.userId);
        continue;
      }
      const list = byGame.get(ticket.gameId) || [];
      list.push(ticket);
      byGame.set(ticket.gameId, list);
    }

    for (const tickets of byGame.values()) {
      if (tickets.length < 2) continue;
      tickets.sort((a, b) => a.joinedAt - b.joinedAt);

      const used = new Set<string>();
      for (let i = 0; i < tickets.length; i++) {
        const a = tickets[i];
        if (used.has(a.userId)) continue;
        const waitSecA = (now - a.joinedAt) / 1000;
        const allowedSpread = 150 + waitSecA * 60;

        for (let j = i + 1; j < tickets.length; j++) {
          const b = tickets[j];
          if (used.has(b.userId)) continue;
          if (isBlockedEitherWay(a.userId, b.userId)) continue;
          const diff = Math.abs(a.skillRating - b.skillRating);
          const waitSecB = (now - b.joinedAt) / 1000;
          if (diff <= Math.max(allowedSpread, 150 + waitSecB * 60) || waitSecA > 6) {
            used.add(a.userId);
            used.add(b.userId);
            matchQueue.delete(a.userId);
            matchQueue.delete(b.userId);

            const code = generateRoomCode();
            const nowTs = Date.now();
            const room: ServerRoom = {
              code,
              gameId: a.gameId,
              gameSlug: a.gameSlug,
              gameTitle: a.gameTitle,
              visibility: 'private',
              status: 'waiting',
              countdown: 3,
              matchSeed: Math.floor(Math.random() * 999999) + 1,
              hostUserId: a.userId,
              locked: true,
              invitedUserIds: new Set([a.userId, b.userId]),
              winnerUserId: null,
              latestState: null,
              rematchVotes: new Set(),
              createdAt: nowTs,
              lastActivityAt: nowTs,
              finishedAt: null,
              players: [
                {
                  userId: a.userId,
                  username: a.username,
                  slot: 1,
                  ready: true,
                  connected: true,
                  isHost: true,
                  skillRating: a.skillRating,
                  score: 0,
                  finished: false,
                  reconnectToken: crypto.randomBytes(12).toString('hex'),
                },
                {
                  userId: b.userId,
                  username: b.username,
                  slot: 2,
                  ready: true,
                  connected: true,
                  isHost: false,
                  skillRating: b.skillRating,
                  score: 0,
                  finished: false,
                  reconnectToken: crypto.randomBytes(12).toString('hex'),
                },
              ],
            };
            rooms.set(code, room);

            const metaA = socketMeta.get(a.ws);
            const metaB = socketMeta.get(b.ws);
            if (metaA) {
              metaA.roomCode = code;
              metaA.currentGameId = a.gameId;
              metaA.currentGameTitle = a.gameTitle;
            }
            if (metaB) {
              metaB.roomCode = code;
              metaB.currentGameId = b.gameId;
              metaB.currentGameTitle = b.gameTitle;
            }

            sendToUser(a.userId, {
              type: 'matchmaking:matched',
              opponent: { userId: b.userId, username: b.username, skillRating: b.skillRating },
              room: serializeRoom(room, a.userId),
            });
            sendToUser(b.userId, {
              type: 'matchmaking:matched',
              opponent: { userId: a.userId, username: a.username, skillRating: a.skillRating },
              room: serializeRoom(room, b.userId),
            });

            startCountdown(room);
            break;
          }
        }
      }
    }
  }, 900);

  wss.on('connection', (ws, req) => {
    const authInfo = parseAuthFromReq(req);
    const session: SocketSession = {
      ws,
      userId: authInfo.userId,
      username: authInfo.username,
      isGuest: authInfo.isGuest,
      skillRating: authInfo.skillRating,
      roomCode: null,
      currentGameId: null,
      currentGameTitle: null,
    };

    socketMeta.set(ws, session);
    let set = userSockets.get(session.userId);
    const wasOffline = !set || set.size === 0;
    if (!set) {
      set = new Set();
      userSockets.set(session.userId, set);
    }
    set.add(ws);

    ws.send(
      JSON.stringify({
        type: 'session:ready',
        userId: session.userId,
        username: session.username,
        isGuest: session.isGuest,
        skillRating: session.skillRating,
      })
    );

    if (wasOffline) {
      notifyFriendPresence(session.userId, true);
    }

    ws.on('message', (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid WebSocket JSON payload.' }));
        }
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: 'WebSocket message must be a JSON object.' }));
        }
        return;
      }
      const msg = parsed as Record<string, unknown>;
      const type = String(msg.type || '');

      if (type === 'presence:activity') {
        session.currentGameId = msg.gameId ? sanitizeString(msg.gameId, 64) : null;
        session.currentGameTitle = msg.gameTitle ? sanitizeString(msg.gameTitle, 64) : null;
        notifyFriendPresence(session.userId, true);
        return;
      }

      // ---- MATCHMAKING ----
      if (type === 'matchmaking:find') {
        if (matchQueue.has(session.userId)) {
          ws.send(JSON.stringify({ type: 'error', message: 'You are already searching for a match.' }));
          return;
        }
        const rawGameId = sanitizeString(msg.gameId, 64);
        const rawGameSlug = sanitizeString(msg.gameSlug, 64);
        const rawGameTitle = sanitizeString(msg.gameTitle, 64) || 'NEXUS Match';
        const resolved = resolveValidGame(rawGameId || rawGameSlug);
        if (!resolved || !resolved.is_published) {
          ws.send(JSON.stringify({ type: 'error', message: 'Selected game is not available for matchmaking.' }));
          return;
        }
        const skill = getGameSkill(session.userId, resolved.slug, session.skillRating);
        matchQueue.set(session.userId, {
          userId: session.userId,
          username: session.username,
          gameId: resolved.id,
          gameSlug: resolved.slug,
          gameTitle: resolved.title || rawGameTitle,
          skillRating: skill,
          joinedAt: Date.now(),
          ws,
        });
        ws.send(
          JSON.stringify({
            type: 'matchmaking:searching',
            gameId: resolved.id,
            gameTitle: resolved.title || rawGameTitle,
            skillRating: skill,
          })
        );
        return;
      }

      if (type === 'matchmaking:cancel') {
        matchQueue.delete(session.userId);
        ws.send(JSON.stringify({ type: 'matchmaking:cancelled' }));
        return;
      }

      // ---- ROOM CREATE / JOIN / RECONNECT ----
      if (type === 'room:create') {
        const rawGameId = sanitizeString(msg.gameId, 64);
        const rawGameSlug = sanitizeString(msg.gameSlug, 64);
        const rawGameTitle = sanitizeString(msg.gameTitle, 64) || 'NEXUS Match';
        const resolved = resolveValidGame(rawGameId || rawGameSlug);
        if (!resolved) {
          ws.send(JSON.stringify({ type: 'error', message: 'Cannot create room: invalid or unknown game.' }));
          return;
        }
        if (!resolved.is_published) {
          ws.send(JSON.stringify({ type: 'error', message: 'Publish this game first to open multiplayer rooms.' }));
          return;
        }
        const visRaw = String(msg.visibility || 'private');
        const visibility: RoomVisibility =
          visRaw === 'public' || visRaw === 'friends' ? visRaw : 'private';

        if (session.roomCode) {
          const prev = rooms.get(session.roomCode);
          if (prev) removePlayerFromRoom(prev, session.userId, false);
        }

        const code = generateRoomCode();
        const nowTs = Date.now();
        const skill = getGameSkill(session.userId, resolved.slug, session.skillRating);
        const room: ServerRoom = {
          code,
          gameId: resolved.id,
          gameSlug: resolved.slug,
          gameTitle: resolved.title || rawGameTitle,
          visibility,
          status: 'waiting',
          countdown: 0,
          matchSeed: Math.floor(Math.random() * 999999) + 1,
          hostUserId: session.userId,
          locked: false,
          invitedUserIds: new Set([session.userId]),
          winnerUserId: null,
          latestState: null,
          rematchVotes: new Set(),
          createdAt: nowTs,
          lastActivityAt: nowTs,
          finishedAt: null,
          players: [
            {
              userId: session.userId,
              username: session.username,
              slot: 1,
              ready: true,
              connected: true,
              isHost: true,
              skillRating: skill,
              score: 0,
              finished: false,
              reconnectToken: crypto.randomBytes(12).toString('hex'),
            },
          ],
        };
        rooms.set(code, room);
        session.roomCode = code;
        session.currentGameId = resolved.id;
        session.currentGameTitle = resolved.title;
        notifyFriendPresence(session.userId, true);
        broadcastRoom(room);
        return;
      }

      if (type === 'room:join') {
        const code = sanitizeString(msg.code, 12).toUpperCase();
        const expectedGameId = sanitizeString(msg.expectedGameId, 64);
        if (!code || !/^[A-Z0-9]{4,12}$/.test(code)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Please enter a valid room code.' }));
          return;
        }
        const room = rooms.get(code);
        if (!room) {
          const wasExpired = expiredRooms.has(code);
          ws.send(
            JSON.stringify({
              type: 'error',
              code: wasExpired ? 'ROOM_EXPIRED' : 'ROOM_NOT_FOUND',
              message: wasExpired
                ? `Room "${code}" has expired. Ask the host to create a new room.`
                : `Room "${code}" does not exist or has closed.`,
            })
          );
          return;
        }
        if (expectedGameId && room.gameId !== expectedGameId && room.gameSlug !== expectedGameId) {
          ws.send(
            JSON.stringify({
              type: 'error',
              code: 'WRONG_GAME',
              wrongGame: {
                gameId: room.gameId,
                gameSlug: room.gameSlug,
                gameTitle: room.gameTitle,
                roomCode: room.code,
              },
              message: `Room ${code} is for "${room.gameTitle}", not this game.`,
            })
          );
          return;
        }
        if (isBlockedEitherWay(session.userId, room.hostUserId)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Access denied to this room.' }));
          return;
        }

        // Check if player is reconnecting to their existing slot
        const existingPlayer = room.players.find((p) => p.userId === session.userId);
        if (existingPlayer) {
          if (existingPlayer.disconnectTimer) {
            clearTimeout(existingPlayer.disconnectTimer);
            existingPlayer.disconnectTimer = undefined;
          }
          existingPlayer.connected = true;
          room.lastActivityAt = Date.now();
          session.roomCode = code;
          session.currentGameId = room.gameId;
          session.currentGameTitle = room.gameTitle;
          broadcastRoom(room);
          return;
        }

        if (room.locked || room.players.length >= 2 || room.status !== 'waiting') {
          ws.send(JSON.stringify({ type: 'error', message: 'Room is full, locked, or already in progress.' }));
          return;
        }

        if (
          room.visibility === 'friends' &&
          !areFriends(session.userId, room.hostUserId) &&
          !room.invitedUserIds.has(session.userId)
        ) {
          ws.send(JSON.stringify({ type: 'error', message: 'This room is restricted to friends or invited players.' }));
          return;
        }

        if (session.roomCode && session.roomCode !== code) {
          const prev = rooms.get(session.roomCode);
          if (prev) removePlayerFromRoom(prev, session.userId, false);
        }

        const usedSlots = new Set(room.players.map((p) => p.slot));
        const slot: 1 | 2 = usedSlots.has(1) ? 2 : 1;
        const skill = getGameSkill(session.userId, room.gameSlug, session.skillRating);
        room.players.push({
          userId: session.userId,
          username: session.username,
          slot,
          ready: false,
          connected: true,
          isHost: false,
          skillRating: skill,
          score: 0,
          finished: false,
          reconnectToken: crypto.randomBytes(12).toString('hex'),
        });
        room.lastActivityAt = Date.now();
        session.roomCode = code;
        session.currentGameId = room.gameId;
        session.currentGameTitle = room.gameTitle;
        notifyFriendPresence(session.userId, true);
        broadcastRoom(room);
        return;
      }

      if (type === 'room:reconnect') {
        const code = sanitizeString(msg.code, 12).toUpperCase();
        const reconnectToken = sanitizeString(msg.reconnectToken, 64);
        const room = rooms.get(code);
        if (!room) {
          ws.send(
            JSON.stringify({
              type: 'error',
              code: 'ROOM_EXPIRED',
              message: 'Previous match room has expired or closed.',
            })
          );
          return;
        }
        const player = room.players.find(
          (p) => p.userId === session.userId || (reconnectToken && p.reconnectToken === reconnectToken)
        );
        if (!player) {
          ws.send(
            JSON.stringify({
              type: 'error',
              code: 'RECONNECT_INVALID',
              message: 'Unable to verify reconnect session.',
            })
          );
          return;
        }
        if (player.disconnectTimer) {
          clearTimeout(player.disconnectTimer);
          player.disconnectTimer = undefined;
        }
        const prevUserId = player.userId;
        player.userId = session.userId;
        player.username = session.username;
        if (room.hostUserId === prevUserId) {
          room.hostUserId = session.userId;
        }
        player.connected = true;
        room.lastActivityAt = Date.now();
        session.roomCode = code;
        session.currentGameId = room.gameId;
        session.currentGameTitle = room.gameTitle;
        notifyFriendPresence(session.userId, true);
        broadcastRoom(room);
        return;
      }

      if (type === 'room:ready' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room) return;
        const p = room.players.find((pl) => pl.userId === session.userId);
        if (p) {
          p.ready = typeof msg.ready === 'boolean' ? msg.ready : !p.ready;
          broadcastRoom(room);
        }
        return;
      }

      if (type === 'room:set_visibility' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.hostUserId !== session.userId) return;
        const visRaw = String(msg.visibility || 'private');
        room.visibility = visRaw === 'public' || visRaw === 'friends' ? visRaw : 'private';
        broadcastRoom(room);
        return;
      }

      if (type === 'room:toggle_lock' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.hostUserId !== session.userId) return;
        room.locked = !room.locked;
        broadcastRoom(room);
        return;
      }

      if (type === 'room:kick' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.hostUserId !== session.userId) return;
        const targetId = sanitizeString(msg.targetUserId, 64);
        if (!targetId || targetId === session.userId) return;
        sendToUser(targetId, { type: 'room:kicked', code: room.code });
        removePlayerFromRoom(room, targetId, false);
        return;
      }

      if (type === 'room:start' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.hostUserId !== session.userId) return;
        if (room.players.length < 2) {
          ws.send(JSON.stringify({ type: 'error', message: 'Need 2 players connected to start.' }));
          return;
        }
        const allReady = room.players.every((p) => p.ready || p.isHost);
        if (!allReady) {
          ws.send(JSON.stringify({ type: 'error', message: 'Waiting for opponent to mark Ready.' }));
          return;
        }
        room.matchSeed = Math.floor(Math.random() * 999999) + 1;
        startCountdown(room);
        return;
      }

      if (type === 'room:rematch' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room) return;
        if (room.players.length < 2) {
          ws.send(JSON.stringify({ type: 'error', message: 'Opponent has left the room.' }));
          return;
        }
        if (room.status === 'waiting' || room.status === 'countdown') return;
        room.rematchVotes.add(session.userId);
        room.lastActivityAt = Date.now();
        if (room.hostUserId === session.userId || room.rematchVotes.size >= 2) {
          room.matchSeed = Math.floor(Math.random() * 999999) + 1;
          startCountdown(room);
        } else {
          broadcastRoom(room);
        }
        return;
      }

      if (type === 'room:leave' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        session.roomCode = null;
        if (room) removePlayerFromRoom(room, session.userId, true);
        return;
      }

      if (type === 'room:invite_friend' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        const friendId = sanitizeString(msg.friendUserId, 64);
        if (!room || !friendId) return;
        if (isBlockedEitherWay(session.userId, friendId)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Cannot invite this user.' }));
          return;
        }
        const targetPrefs = db
          .prepare('SELECT allow_invites FROM users WHERE id = ?')
          .get(friendId) as { allow_invites: number } | undefined;
        if (targetPrefs && targetPrefs.allow_invites === 0) {
          ws.send(JSON.stringify({ type: 'error', message: 'This player has disabled game invites.' }));
          return;
        }
        room.invitedUserIds.add(friendId);
        room.lastActivityAt = Date.now();
        sendToUser(friendId, {
          type: 'friend:game_invite',
          invite: {
            inviteId: `inv_${crypto.randomUUID().slice(0, 8)}`,
            roomCode: room.code,
            gameId: room.gameId,
            gameSlug: room.gameSlug,
            gameTitle: room.gameTitle,
            fromUserId: session.userId,
            fromUsername: session.username,
            createdAt: new Date().toISOString(),
          },
        });
        ws.send(JSON.stringify({ type: 'room:invite_sent', friendUserId: friendId }));
        return;
      }

      // ---- LIVE GAMEPLAY EVENTS (Chess moves, Ping Pong sync, Score-Duel progress) ----
      if (type === 'game:event' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room) return;
        const me = room.players.find((p) => p.userId === session.userId);
        if (!me) return;
        room.lastActivityAt = Date.now();

        for (const other of room.players) {
          if (other.userId !== session.userId) {
            sendToUser(other.userId, {
              type: 'game:event',
              fromUserId: session.userId,
              slot: me.slot,
              event: msg.event,
            });
          }
        }
        return;
      }

      if (type === 'game:state_sync' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room) return;
        const me = room.players.find((p) => p.userId === session.userId);
        if (!me) return;
        try {
          const serialized = JSON.stringify(msg.state ?? null);
          if (serialized.length <= 32_768) {
            room.latestState = msg.state ?? null;
            room.lastActivityAt = Date.now();
          }
        } catch {
          // Ignore non-serializable snapshot
        }
        return;
      }

      if (type === 'game:score' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room) return;
        const me = room.players.find((p) => p.userId === session.userId);
        if (!me) return;
        room.lastActivityAt = Date.now();
        me.score = Math.max(0, Math.round(Number(msg.score) || 0));
        if (msg.finished) me.finished = true;

        if (
          room.status === 'playing' &&
          room.players.length === 2 &&
          room.players.every((p) => p.finished)
        ) {
          room.status = 'finished';
          room.finishedAt = Date.now();
          const [a, b] = room.players;
          room.winnerUserId = a.score === b.score ? null : a.score > b.score ? a.userId : b.userId;
          updateMatchOutcome(room, room.winnerUserId);
        }
        broadcastRoom(room);
        return;
      }

      if (type === 'game:result' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.status === 'finished') return;
        const outcome = String(msg.outcome || 'win'); // 'win' | 'loss' | 'draw'
        const other = room.players.find((p) => p.userId !== session.userId);
        room.status = 'finished';
        room.finishedAt = Date.now();
        room.lastActivityAt = Date.now();
        if (outcome === 'draw') {
          room.winnerUserId = null;
        } else if (outcome === 'win') {
          room.winnerUserId = session.userId;
        } else {
          room.winnerUserId = other ? other.userId : null;
        }
        updateMatchOutcome(room, room.winnerUserId);
        broadcastRoom(room);
        return;
      }
    });

    ws.on('close', () => {
      socketMeta.delete(ws);
      matchQueue.delete(session.userId);

      const setForUser = userSockets.get(session.userId);
      if (setForUser) {
        setForUser.delete(ws);
        if (setForUser.size === 0) {
          userSockets.delete(session.userId);
          notifyFriendPresence(session.userId, false);
        }
      }

      if (session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (room) {
          const p = room.players.find((pl) => pl.userId === session.userId);
          if (p) {
            p.connected = false;
            broadcastRoom(room);
            // Allow 30 seconds grace period for automatic reconnect before forfeiting/removing
            p.disconnectTimer = setTimeout(() => {
              const latestRoom = rooms.get(room.code);
              if (!latestRoom) return;
              const latestPlayer = latestRoom.players.find((pl) => pl.userId === session.userId);
              if (latestPlayer && !latestPlayer.connected) {
                removePlayerFromRoom(latestRoom, session.userId, true);
              }
            }, 30_000);
          }
        }
      }
    });
  });

  return wss;
}
