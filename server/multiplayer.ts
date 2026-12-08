import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';
import crypto from 'node:crypto';
import { db } from './db.ts';
import { hashToken, moderateText, clampNum } from './security.ts';
import type { AvatarConfig, ChatMessage, RemotePlayerState, ServerInstanceInfo } from '../src/types.ts';

interface ConnectedClient {
  ws: WebSocket;
  userId: string;
  username: string;
  avatar_config: AvatarConfig;
  chat_filter: 'strict' | 'standard';
  gameId: string | null;
  serverId: string | null;
  position: [number, number, number];
  rotationY: number;
  animState: 'idle' | 'walk' | 'run' | 'jump' | 'wave';
  hp: number;
  score: number;
  lastMoveAt: number;
  lastChatAt: number;
  lastFireAt: number;
  rateViolations: number;
}

interface GameServerRoom {
  serverId: string;
  gameId: string;
  region: string;
  maxPlayers: number;
  clients: Map<string, ConnectedClient>;
  chatHistory: ChatMessage[];
  createdAt: number;
}

const REGIONS = ['US-West', 'EU-Central', 'Asia-East'];
const rooms = new Map<string, GameServerRoom>();
const onlineUsers = new Map<string, ConnectedClient>(); // userId -> active socket

function ensureRoomForGame(gameId: string, preferredServerId?: string): GameServerRoom {
  if (preferredServerId && rooms.has(preferredServerId)) {
    const existing = rooms.get(preferredServerId)!;
    if (existing.clients.size < existing.maxPlayers) return existing;
  }

  for (const room of rooms.values()) {
    if (room.gameId === gameId && room.clients.size < room.maxPlayers) {
      return room;
    }
  }

  const gameRow = db
    .prepare('SELECT scene_config FROM games WHERE id = ?')
    .get(gameId) as { scene_config: string } | undefined;
  let maxPlayers = 20;
  if (gameRow) {
    try {
      const cfg = JSON.parse(gameRow.scene_config);
      maxPlayers = clampNum(cfg?.rules?.maxPlayers, 2, 50, 20);
    } catch {
      maxPlayers = 20;
    }
  }

  const serverId = `srv_${gameId.slice(-6)}_${crypto.randomBytes(2).toString('hex')}`;
  const room: GameServerRoom = {
    serverId,
    gameId,
    region: REGIONS[rooms.size % REGIONS.length],
    maxPlayers,
    clients: new Map(),
    chatHistory: [],
    createdAt: Date.now(),
  };
  rooms.set(serverId, room);
  return room;
}

export function getActiveServersForGame(gameId: string): ServerInstanceInfo[] {
  const list: ServerInstanceInfo[] = [];
  for (const room of rooms.values()) {
    if (room.gameId === gameId) {
      list.push({
        serverId: room.serverId,
        gameId: room.gameId,
        region: room.region,
        playerCount: room.clients.size,
        maxPlayers: room.maxPlayers,
        pingMs: room.region === 'US-West' ? 24 : room.region === 'EU-Central' ? 48 : 36,
        players: Array.from(room.clients.values()).map((c) => ({
          id: c.userId,
          username: c.username,
        })),
      });
    }
  }
  return list;
}

export function getPlayerCountsByGame(): Record<string, { active: number; servers: number }> {
  const counts: Record<string, { active: number; servers: number }> = {};
  for (const room of rooms.values()) {
    if (!counts[room.gameId]) counts[room.gameId] = { active: 0, servers: 0 };
    counts[room.gameId].active += room.clients.size;
    counts[room.gameId].servers += 1;
  }
  return counts;
}

export function getOnlineUserPresence(userId: string) {
  const client = onlineUsers.get(userId);
  if (!client) return { online: false, gameId: null, serverId: null };
  return {
    online: true,
    gameId: client.gameId,
    serverId: client.serverId,
  };
}

function broadcastToRoom(room: GameServerRoom, payload: unknown, excludeUserId?: string) {
  const encoded = JSON.stringify(payload);
  for (const client of room.clients.values()) {
    if (excludeUserId && client.userId === excludeUserId) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(encoded);
    }
  }
}

function serializePlayer(c: ConnectedClient): RemotePlayerState {
  return {
    id: c.userId,
    username: c.username,
    avatar_config: c.avatar_config,
    position: c.position,
    rotationY: c.rotationY,
    animState: c.animState,
    hp: c.hp,
    score: c.score,
  };
}

function removeClientFromRoom(client: ConnectedClient) {
  if (!client.serverId) return;
  const room = rooms.get(client.serverId);
  if (!room) return;

  room.clients.delete(client.userId);
  broadcastToRoom(room, {
    type: 'player:left',
    userId: client.userId,
    username: client.username,
  });

  if (room.clients.size === 0) {
    rooms.delete(room.serverId);
  }
  client.gameId = null;
  client.serverId = null;
}

export function setupMultiplayerWebSocket(server: Server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost');
    let token = url.searchParams.get('token') || '';

    // Also allow session cookie if token wasn't passed in query
    if (!token && req.headers.cookie) {
      const match = req.headers.cookie.match(/(?:^|;\s*)nexus_session=([^;]+)/);
      if (match) token = decodeURIComponent(match[1]);
    }

    if (!token) {
      ws.close(4001, 'Authentication required');
      return;
    }

    const tokenHash = hashToken(token);
    const session = db
      .prepare(
        `SELECT s.user_id, s.expires_at, u.username, u.avatar_config, u.chat_filter
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          user_id: string;
          expires_at: number;
          username: string;
          avatar_config: string;
          chat_filter: 'strict' | 'standard';
        }
      | undefined;

    if (!session || session.expires_at < Date.now()) {
      ws.close(4001, 'Invalid or expired session');
      return;
    }

    let avatarConfig: AvatarConfig;
    try {
      avatarConfig = JSON.parse(session.avatar_config);
    } catch {
      ws.close(4002, 'Corrupt profile');
      return;
    }

    // Disconnect previous duplicate socket for same user cleanly
    const existingSocket = onlineUsers.get(session.user_id);
    if (existingSocket && existingSocket.ws !== ws) {
      removeClientFromRoom(existingSocket);
      existingSocket.ws.close(4009, 'Connected from another tab');
    }

    const client: ConnectedClient = {
      ws,
      userId: session.user_id,
      username: session.username,
      avatar_config: avatarConfig,
      chat_filter: session.chat_filter || 'strict',
      gameId: null,
      serverId: null,
      position: [0, 1.5, 0],
      rotationY: 0,
      animState: 'idle',
      hp: 100,
      score: 0,
      lastMoveAt: Date.now(),
      lastChatAt: 0,
      lastFireAt: 0,
      rateViolations: 0,
    };

    onlineUsers.set(client.userId, client);

    ws.send(
      JSON.stringify({
        type: 'connected',
        userId: client.userId,
        username: client.username,
      })
    );

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'room:join') {
        const gameId = String(msg.gameId || '');
        const serverId = msg.serverId ? String(msg.serverId) : undefined;
        const game = db
          .prepare('SELECT id, title, scene_config FROM games WHERE id = ?')
          .get(gameId) as { id: string; title: string; scene_config: string } | undefined;

        if (!game) {
          ws.send(JSON.stringify({ type: 'error', message: 'Game world not found' }));
          return;
        }

        removeClientFromRoom(client);
        const room = ensureRoomForGame(gameId, serverId);

        let spawn: [number, number, number] = [0, 1.5, 0];
        try {
          const cfg = JSON.parse(game.scene_config);
          if (Array.isArray(cfg.spawnPoint) && cfg.spawnPoint.length === 3) {
            spawn = [Number(cfg.spawnPoint[0]), Number(cfg.spawnPoint[1]), Number(cfg.spawnPoint[2])];
          }
        } catch {
          // fallback spawn
        }

        client.gameId = gameId;
        client.serverId = room.serverId;
        client.position = spawn;
        client.hp = 100;
        client.score = 0;
        client.lastMoveAt = Date.now();
        room.clients.set(client.userId, client);

        // Send initial room state to joining player
        const players = Array.from(room.clients.values())
          .filter((c) => c.userId !== client.userId)
          .map(serializePlayer);

        ws.send(
          JSON.stringify({
            type: 'room:joined',
            gameId,
            serverId: room.serverId,
            region: room.region,
            players,
            chatHistory: room.chatHistory.slice(-30),
          })
        );

        broadcastToRoom(
          room,
          {
            type: 'player:joined',
            player: serializePlayer(client),
          },
          client.userId
        );
        return;
      }

      if (type === 'room:leave') {
        removeClientFromRoom(client);
        return;
      }

      if (type === 'player:move') {
        if (!client.serverId) return;
        const room = rooms.get(client.serverId);
        if (!room) return;

        const pos = msg.position;
        if (!Array.isArray(pos) || pos.length !== 3) return;
        const nx = clampNum(pos[0], -250, 250, client.position[0]);
        const ny = clampNum(pos[1], -60, 250, client.position[1]);
        const nz = clampNum(pos[2], -250, 250, client.position[2]);

        const now = Date.now();
        const dtSec = Math.max(0.016, (now - client.lastMoveAt) / 1000);
        const dx = nx - client.position[0];
        const dy = ny - client.position[1];
        const dz = nz - client.position[2];
        const horizDist = Math.hypot(dx, dz);

        // Server-authoritative anti-cheat speed cap (allows racing speeds + obby respawns)
        const isRespawn = Boolean(msg.respawn);
        const maxSpeed = 48; // generous upper bound for racing + turbo boosts
        if (!isRespawn && horizDist / dtSec > maxSpeed && horizDist > 6) {
          // Teleport / speed hack rejected: snap client back to authoritative position
          client.rateViolations += 1;
          ws.send(
            JSON.stringify({
              type: 'player:reconcile',
              position: client.position,
              reason: 'Movement speed exceeded server authority',
            })
          );
          return;
        }

        client.position = [nx, ny, nz];
        client.rotationY = clampNum(msg.rotationY, -Math.PI * 4, Math.PI * 4, 0);
        const validAnims = ['idle', 'walk', 'run', 'jump', 'wave'];
        client.animState = validAnims.includes(String(msg.animState))
          ? (String(msg.animState) as ConnectedClient['animState'])
          : 'idle';
        client.lastMoveAt = now;

        broadcastToRoom(
          room,
          {
            type: 'player:moved',
            userId: client.userId,
            position: client.position,
            rotationY: client.rotationY,
            animState: client.animState,
          },
          client.userId
        );
        return;
      }

      if (type === 'chat:send') {
        if (!client.serverId) return;
        const room = rooms.get(client.serverId);
        if (!room) return;

        const now = Date.now();
        if (now - client.lastChatAt < 900) {
          ws.send(JSON.stringify({ type: 'error', message: 'Chat rate limit: wait a moment.' }));
          return;
        }
        client.lastChatAt = now;

        const { clean, flagged } = moderateText(String(msg.text || ''), client.chat_filter);
        if (!clean) return;

        const chatMsg: ChatMessage = {
          id: crypto.randomUUID(),
          userId: client.userId,
          username: client.username,
          text: clean,
          timestamp: now,
        };
        room.chatHistory.push(chatMsg);
        if (room.chatHistory.length > 60) room.chatHistory.shift();

        broadcastToRoom(room, { type: 'chat:message', message: chatMsg });
        if (flagged) {
          ws.send(
            JSON.stringify({
              type: 'chat:notice',
              message: 'Message adjusted by NEXUS Child-Safety Filter.',
            })
          );
        }
        return;
      }

      if (type === 'combat:fire') {
        if (!client.serverId) return;
        const room = rooms.get(client.serverId);
        if (!room) return;

        const now = Date.now();
        if (now - client.lastFireAt < 350) return; // Server fire-rate enforcement
        client.lastFireAt = now;

        const origin = Array.isArray(msg.origin) ? msg.origin.map(Number) : client.position;
        const dir = Array.isArray(msg.direction) ? msg.direction.map(Number) : [0, 0, -1];
        const len = Math.hypot(dir[0] || 0, dir[1] || 0, dir[2] || 0) || 1;
        const ndir = [(dir[0] || 0) / len, (dir[1] || 0) / len, (dir[2] || 0) / len];

        broadcastToRoom(room, {
          type: 'combat:projectile',
          shooterId: client.userId,
          origin: [origin[0] || 0, origin[1] || 1, origin[2] || 0],
          direction: ndir,
        });

        // Server-authoritative ray-sphere hit detection against other players in room
        const range = 42;
        const hitRadius = 1.35;
        let hitTarget: ConnectedClient | null = null;
        let closestDist = range;

        for (const target of room.clients.values()) {
          if (target.userId === client.userId || target.hp <= 0) continue;
          const tx = target.position[0] - (origin[0] || 0);
          const ty = target.position[1] + 1.0 - (origin[1] || 1);
          const tz = target.position[2] - (origin[2] || 0);
          const proj = tx * ndir[0] + ty * ndir[1] + tz * ndir[2];
          if (proj < 0 || proj > closestDist) continue;
          const perpSq = tx * tx + ty * ty + tz * tz - proj * proj;
          if (perpSq <= hitRadius * hitRadius) {
            closestDist = proj;
            hitTarget = target;
          }
        }

        if (hitTarget) {
          hitTarget.hp = Math.max(0, hitTarget.hp - 25);
          broadcastToRoom(room, {
            type: 'combat:hit',
            shooterId: client.userId,
            targetId: hitTarget.userId,
            targetHp: hitTarget.hp,
          });

          if (hitTarget.hp === 0) {
            client.score += 1;
            broadcastToRoom(room, {
              type: 'combat:eliminated',
              eliminatorId: client.userId,
              eliminatorName: client.username,
              targetId: hitTarget.userId,
              targetName: hitTarget.username,
              eliminatorScore: client.score,
            });

            // Respawn target on server after 2.5s
            const targetRef = hitTarget;
            setTimeout(() => {
              if (!targetRef.serverId) return;
              targetRef.hp = 100;
              targetRef.position = [
                (Math.random() - 0.5) * 20,
                1.5,
                (Math.random() - 0.5) * 20,
              ];
              broadcastToRoom(room, {
                type: 'player:respawned',
                userId: targetRef.userId,
                position: targetRef.position,
                hp: 100,
              });
            }, 2500);
          }
        }
        return;
      }

      if (type === 'invite:friend') {
        const friendId = String(msg.friendUserId || '');
        if (!friendId || !client.gameId || !client.serverId) return;

        // Verify friendship in DB
        const rel = db
          .prepare(
            `SELECT id FROM friendships
             WHERE status = 'accepted' AND relation_type = 'friend'
               AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))`
          )
          .get(client.userId, friendId, friendId, client.userId);

        if (!rel) return;

        const targetClient = onlineUsers.get(friendId);
        const game = db
          .prepare('SELECT title FROM games WHERE id = ?')
          .get(client.gameId) as { title: string } | undefined;

        if (targetClient && targetClient.ws.readyState === WebSocket.OPEN) {
          targetClient.ws.send(
            JSON.stringify({
              type: 'invite:received',
              fromUserId: client.userId,
              fromUsername: client.username,
              gameId: client.gameId,
              gameTitle: game?.title || 'NEXUS World',
              serverId: client.serverId,
            })
          );
          ws.send(JSON.stringify({ type: 'invite:sent', toUserId: friendId }));
        } else {
          ws.send(JSON.stringify({ type: 'error', message: 'Friend is currently offline.' }));
        }
      }
    });

    ws.on('close', () => {
      removeClientFromRoom(client);
      if (onlineUsers.get(client.userId) === client) {
        onlineUsers.delete(client.userId);
      }
    });
  });

  // Periodic room cleanup & heartbeat
  setInterval(() => {
    for (const [id, room] of rooms.entries()) {
      if (room.clients.size === 0) rooms.delete(id);
    }
  }, 30000);
}
