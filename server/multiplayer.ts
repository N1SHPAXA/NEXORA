import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';
import crypto from 'node:crypto';
import { db } from './db.ts';
import { hashToken, moderateText, clampNum } from './security.ts';
import type {
  AvatarConfig,
  ChatMessage,
  RemotePlayerState,
  ServerInstanceInfo,
  WorldEventState,
} from '../src/types.ts';

type SyncWeatherMode =
  | 'clear'
  | 'overcast'
  | 'fog'
  | 'rain'
  | 'heavy_rain'
  | 'thunderstorm'
  | 'snow';

const VALID_WEATHERS = new Set<SyncWeatherMode>([
  'clear',
  'overcast',
  'fog',
  'rain',
  'heavy_rain',
  'thunderstorm',
  'snow',
]);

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
  lastInteractAt: number;
  lastWeatherAt: number;
  lastEventClaimAt: number;
  rateViolations: number;
}

interface GameServerRoom {
  serverId: string;
  gameId: string;
  mode: string;
  region: string;
  maxPlayers: number;
  clients: Map<string, ConnectedClient>;
  chatHistory: ChatMessage[];
  createdAt: number;
  weather: SyncWeatherMode;
  baseTimeHour: number;
  timeAnchorAt: number;
  timeLocked: boolean;
  interactStates: Record<string, boolean>;
  activeEvent: WorldEventState | null;
  nextEventAt: number;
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
  let mode = 'Open World';
  if (gameRow) {
    try {
      const cfg = JSON.parse(gameRow.scene_config);
      maxPlayers = clampNum(cfg?.rules?.maxPlayers, 2, 50, 20);
      mode = String(cfg?.mode || 'Open World');
    } catch {
      maxPlayers = 20;
    }
  }

  const initialHour =
    mode === 'Roleplay' || mode === 'Open World'
      ? 16.8
      : mode === 'Racing'
        ? 18.2
        : mode === 'Survival'
          ? 19.6
          : 14.5;
  const initialWeather: SyncWeatherMode = mode === 'Survival' ? 'overcast' : 'clear';

  const serverId = `srv_${gameId.slice(-6)}_${crypto.randomBytes(2).toString('hex')}`;
  const room: GameServerRoom = {
    serverId,
    gameId,
    mode,
    region: REGIONS[rooms.size % REGIONS.length],
    maxPlayers,
    clients: new Map(),
    chatHistory: [],
    createdAt: Date.now(),
    weather: initialWeather,
    baseTimeHour: initialHour,
    timeAnchorAt: Date.now(),
    timeLocked: false,
    interactStates: {
      lounge_door: false,
      lounge_lights: true,
      boathouse_door: false,
      boathouse_lamp: true,
      pavilion_elevator: false,
    },
    activeEvent: null,
    nextEventAt: Date.now() + 14_000,
  };
  rooms.set(serverId, room);
  return room;
}

function getRoomCurrentHour(room: GameServerRoom): number {
  if (room.timeLocked) return room.baseTimeHour;
  const elapsedSec = (Date.now() - room.timeAnchorAt) / 1000;
  return (room.baseTimeHour + elapsedSec * 0.08) % 24;
}

function createWorldEventForRoom(room: GameServerRoom): WorldEventState {
  const templates: Array<{
    type: WorldEventState['type'];
    title: string;
    description: string;
    rewardCredits: number;
  }> = [
    {
      type: 'meteor_shower',
      title: 'Aether Meteor Shower',
      description: 'Collect fallen star shards across the plaza & park before they fade!',
      rewardCredits: 15,
    },
    {
      type: 'aether_surge',
      title: 'Orbital Aether Surge',
      description: 'Stabilize surging energy relays around Crescent Harbor.',
      rewardCredits: 15,
    },
    {
      type: 'storm_beacons',
      title: 'Beacon Calibration',
      description: 'Sync NEXUS weather beacons to restore atmospheric balance.',
      rewardCredits: 15,
    },
  ];
  const tpl = templates[Math.floor(Math.random() * templates.length)];
  const count = 4;
  const nodes: WorldEventState['nodes'] = [];
  const baseAngle = Math.random() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const ang = baseAngle + (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
    const rad = room.mode === 'Racing' ? 24 + (i % 2) * 8 : 14 + Math.random() * 18;
    const x = Number((Math.cos(ang) * rad).toFixed(2));
    const z = Number((Math.sin(ang) * rad).toFixed(2));
    nodes.push({
      id: `node_${crypto.randomBytes(3).toString('hex')}`,
      pos: [x, 1.35, z],
      claimedBy: null,
      claimedByName: null,
    });
  }
  const now = Date.now();
  return {
    id: `evt_${crypto.randomBytes(4).toString('hex')}`,
    type: tpl.type,
    title: tpl.title,
    description: tpl.description,
    rewardCredits: tpl.rewardCredits,
    nodes,
    startedAt: now,
    expiresAt: now + 65_000,
  };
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

export function setupMultiplayerWebSocket(
  server: Server,
  onCreditsAwarded?: (userId: string) => void
) {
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
      lastInteractAt: 0,
      lastWeatherAt: 0,
      lastEventClaimAt: 0,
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
            worldState: {
              weather: room.weather,
              timeOfDay: getRoomCurrentHour(room),
              timeLocked: room.timeLocked,
              interactStates: room.interactStates,
              activeEvent: room.activeEvent,
            },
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
        return;
      }

      if (type === 'world:interact') {
        if (!client.serverId) return;
        const room = rooms.get(client.serverId);
        if (!room) return;
        const now = Date.now();
        if (now - client.lastInteractAt < 320) return;
        client.lastInteractAt = now;

        const propId = String(msg.propId || '').slice(0, 64);
        if (!propId || !/^[a-zA-Z0-9_:-]+$/.test(propId)) return;
        const nextState = Boolean(msg.state);
        room.interactStates[propId] = nextState;

        broadcastToRoom(room, {
          type: 'world:state_updated',
          propId,
          state: nextState,
          actorId: client.userId,
        });
        return;
      }

      if (type === 'world:weather') {
        if (!client.serverId) return;
        const room = rooms.get(client.serverId);
        if (!room) return;
        const now = Date.now();
        if (now - client.lastWeatherAt < 800) return;
        client.lastWeatherAt = now;

        if (typeof msg.weather === 'string' && VALID_WEATHERS.has(msg.weather as SyncWeatherMode)) {
          room.weather = msg.weather as SyncWeatherMode;
        }
        if (typeof msg.timeOfDay === 'number' && Number.isFinite(msg.timeOfDay)) {
          room.baseTimeHour = ((msg.timeOfDay % 24) + 24) % 24;
          room.timeAnchorAt = now;
        }
        if (typeof msg.timeLocked === 'boolean') {
          if (!msg.timeLocked) {
            room.baseTimeHour = getRoomCurrentHour(room);
            room.timeAnchorAt = now;
          }
          room.timeLocked = msg.timeLocked;
        }

        broadcastToRoom(room, {
          type: 'world:weather_sync',
          weather: room.weather,
          timeOfDay: getRoomCurrentHour(room),
          timeLocked: room.timeLocked,
          actorName: client.username,
        });
        return;
      }

      if (type === 'world:event_claim') {
        if (!client.serverId) return;
        const room = rooms.get(client.serverId);
        if (!room || !room.activeEvent) return;
        const now = Date.now();
        if (now > room.activeEvent.expiresAt) return;
        if (now - client.lastEventClaimAt < 1200) return;

        const eventId = String(msg.eventId || '');
        const nodeId = String(msg.nodeId || '');
        if (eventId !== room.activeEvent.id) return;

        const node = room.activeEvent.nodes.find((n) => n.id === nodeId);
        if (!node || node.claimedBy) return;

        // Server-authoritative distance check against last verified player position
        const dist = Math.hypot(
          client.position[0] - node.pos[0],
          client.position[2] - node.pos[2]
        );
        if (dist > 8.5) return;

        client.lastEventClaimAt = now;
        node.claimedBy = client.userId;
        node.claimedByName = client.username;
        client.score += 75;

        const rewardNx = room.activeEvent.rewardCredits;
        const nowIso = new Date().toISOString();
        db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(
          rewardNx,
          client.userId
        );
        db.prepare(
          `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
           VALUES (?, ?, ?, 'gameplay_reward', ?, ?, ?)`
        ).run(
          `tx_${crypto.randomUUID().slice(0, 12)}`,
          client.userId,
          rewardNx,
          `World Event: ${room.activeEvent.title}`,
          room.gameId,
          nowIso
        );
        onCreditsAwarded?.(client.userId);

        const updatedUser = db
          .prepare('SELECT credits FROM users WHERE id = ?')
          .get(client.userId) as { credits: number } | undefined;

        broadcastToRoom(room, {
          type: 'world:event_node_claimed',
          eventId: room.activeEvent.id,
          nodeId: node.id,
          claimedBy: client.userId,
          claimedByName: client.username,
          rewardCredits: rewardNx,
          claimerCredits: updatedUser?.credits ?? null,
        });

        const allClaimed = room.activeEvent.nodes.every((n) => Boolean(n.claimedBy));
        if (allClaimed) {
          const completedTitle = room.activeEvent.title;
          room.activeEvent = null;
          room.nextEventAt = now + 75_000;
          broadcastToRoom(room, {
            type: 'world:event_completed',
            title: completedTitle,
            reason: 'All energy nodes stabilized!',
          });
        }
        return;
      }
    });

    ws.on('close', () => {
      removeClientFromRoom(client);
      if (onlineUsers.get(client.userId) === client) {
        onlineUsers.delete(client.userId);
      }
    });
  });

  // Periodic room cleanup, world event scheduler & atmospheric sync
  setInterval(() => {
    const now = Date.now();
    for (const [id, room] of rooms.entries()) {
      if (room.clients.size === 0) {
        rooms.delete(id);
        continue;
      }

      if (room.activeEvent && now > room.activeEvent.expiresAt) {
        const expiredTitle = room.activeEvent.title;
        room.activeEvent = null;
        room.nextEventAt = now + 75_000;
        broadcastToRoom(room, {
          type: 'world:event_completed',
          title: expiredTitle,
          reason: 'World event window ended.',
        });
      } else if (!room.activeEvent && now >= room.nextEventAt) {
        room.activeEvent = createWorldEventForRoom(room);
        broadcastToRoom(room, {
          type: 'world:event_started',
          event: room.activeEvent,
        });
      }
    }
  }, 4000);
}
