import { WebSocketServer, WebSocket } from 'ws';
import type { Server, IncomingMessage } from 'node:http';
import crypto from 'node:crypto';
import { db } from './db.ts';
import { hashToken, sanitizeString } from './security.ts';
import {
  applyMove,
  buildPgn,
  createInitialChessState,
  evaluateTerminalState,
  findLegalMove,
  getPositionKey,
  getTimeControlPreset,
  moveToUci,
  stateToFen,
  toAlgebraic,
  type ChessState,
  type ChessTimeCategory,
  type Color,
  type GameResultCode,
  type Move,
  type PromoType,
  type TerminationReason,
} from '../shared/chessRules.ts';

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

export interface AuthoritativeChessHistoryEntry {
  san: string;
  uci: string;
  move: Move;
  fenAfter: string;
}

export interface AuthoritativeChessMatch {
  state: ChessState;
  history: AuthoritativeChessHistoryEntry[];
  positionCounts: Record<string, number>;
  lastMove: Move | null;
  whiteUserId: string;
  blackUserId: string;
  whiteTimeMs: number;
  blackTimeMs: number;
  incrementMs: number;
  untimed: boolean;
  turnStartedAtMs: number;
  startedAtMs: number;
  pendingDrawFromUserId: string | null;
  resultLabel: string | null;
  resultCode: GameResultCode | '*';
  termination: TerminationReason | null;
  whiteDelta: number;
  blackDelta: number;
}

export interface ServerRoom {
  code: string;
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  visibility: RoomVisibility;
  timeControlId: string;
  rated: boolean;
  status: 'waiting' | 'countdown' | 'playing' | 'finished';
  countdown: number;
  matchSeed: number;
  rematchCount: number;
  hostUserId: string;
  locked: boolean;
  invitedUserIds: Set<string>;
  players: ServerRoomPlayer[];
  winnerUserId: string | null;
  latestState: unknown | null;
  chess: AuthoritativeChessMatch | null;
  lastWhiteUserId: string | null;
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
  timeControlId: string;
  rated: boolean;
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

function isChessRoom(room: Pick<ServerRoom, 'gameSlug' | 'gameId'>): boolean {
  return room.gameSlug === 'chess-void' || room.gameId === 'game_chess_void';
}

function resolveValidGame(
  gameIdOrSlug: string
): { id: string; slug: string; title: string; is_published: number } | null {
  if (!gameIdOrSlug) return null;
  const normalized =
    gameIdOrSlug === 'nexus-chess' || gameIdOrSlug === 'game_nexus_chess'
      ? 'chess-void'
      : gameIdOrSlug;
  const row = db
    .prepare('SELECT id, slug, title, is_published FROM games WHERE id = ? OR slug = ?')
    .get(normalized, normalized) as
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

export function ensureChessRatingsRow(userId: string): {
  bullet: number;
  blitz: number;
  rapid: number;
  classical: number;
  puzzle_rating: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  puzzle_streak: number;
  best_puzzle_streak: number;
} {
  const existing = db
    .prepare(
      `SELECT bullet, blitz, rapid, classical, puzzle_rating, games_played, wins, losses, draws, puzzle_streak, best_puzzle_streak
       FROM chess_ratings WHERE user_id = ?`
    )
    .get(userId) as
    | {
        bullet: number;
        blitz: number;
        rapid: number;
        classical: number;
        puzzle_rating: number;
        games_played: number;
        wins: number;
        losses: number;
        draws: number;
        puzzle_streak: number;
        best_puzzle_streak: number;
      }
    | undefined;
  if (existing) return existing;

  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO chess_ratings (
       user_id, bullet, blitz, rapid, classical, puzzle_rating,
       games_played, wins, losses, draws, puzzle_streak, best_puzzle_streak, updated_at
     ) VALUES (?, 1200, 1200, 1200, 1200, 1200, 0, 0, 0, 0, 0, 0, ?)`
  ).run(userId, now);

  return {
    bullet: 1200,
    blitz: 1200,
    rapid: 1200,
    classical: 1200,
    puzzle_rating: 1200,
    games_played: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    puzzle_streak: 0,
    best_puzzle_streak: 0,
  };
}

function getChessCategoryRating(userId: string, category: ChessTimeCategory): number {
  if (userId.startsWith('guest_')) return 1200;
  const row = ensureChessRatingsRow(userId);
  const ratingCol = category === 'untimed' ? 'rapid' : category;
  return Number(row[ratingCol] ?? 1200);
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
    timeControlId: string;
    rated: boolean;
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
        timeControlId: room.timeControlId,
        rated: room.rated,
      });
    }
  }
  return list;
}

function buildChessSnapshotPayload(room: ServerRoom): Record<string, unknown> | null {
  const c = room.chess;
  if (!c) return null;
  const now = Date.now();
  return {
    kind: 'chess_snapshot',
    seed: room.matchSeed,
    timeControlId: room.timeControlId,
    rated: room.rated,
    gameState: c.state,
    history: c.history.map((h) => h.san),
    timeline: c.history.map((h) => ({
      san: h.san,
      uci: h.uci,
      move: h.move,
      fenAfter: h.fenAfter,
    })),
    lastMove: c.lastMove,
    positionCounts: c.positionCounts,
    whiteUserId: c.whiteUserId,
    blackUserId: c.blackUserId,
    timersMs: { w: c.whiteTimeMs, b: c.blackTimeMs },
    timers: { w: Math.ceil(c.whiteTimeMs / 1000), b: Math.ceil(c.blackTimeMs / 1000) },
    untimed: c.untimed,
    turnStartedAtMs: c.turnStartedAtMs,
    serverNowMs: now,
    pendingDrawFromUserId: c.pendingDrawFromUserId,
    result: c.resultLabel,
    resultCode: c.resultCode,
    termination: c.termination,
    whiteDelta: c.whiteDelta,
    blackDelta: c.blackDelta,
  };
}

function initChessMatch(room: ServerRoom) {
  if (room.players.length < 2) return;
  const [p1, p2] = room.players;
  const preset = getTimeControlPreset(room.timeControlId);

  let whitePlayer: ServerRoomPlayer;
  let blackPlayer: ServerRoomPlayer;
  if (room.lastWhiteUserId && (room.lastWhiteUserId === p1.userId || room.lastWhiteUserId === p2.userId)) {
    whitePlayer = room.lastWhiteUserId === p1.userId ? p2 : p1;
    blackPlayer = whitePlayer.userId === p1.userId ? p2 : p1;
  } else {
    const p1IsWhite = Math.random() < 0.5;
    whitePlayer = p1IsWhite ? p1 : p2;
    blackPlayer = p1IsWhite ? p2 : p1;
  }
  room.lastWhiteUserId = whitePlayer.userId;

  const initState = createInitialChessState();
  const now = Date.now();
  const isUntimed = Boolean(preset.untimed);
  room.chess = {
    state: initState,
    history: [],
    positionCounts: { [getPositionKey(initState)]: 1 },
    lastMove: null,
    whiteUserId: whitePlayer.userId,
    blackUserId: blackPlayer.userId,
    whiteTimeMs: isUntimed ? 0 : preset.initialSec * 1000,
    blackTimeMs: isUntimed ? 0 : preset.initialSec * 1000,
    incrementMs: isUntimed ? 0 : preset.incrementSec * 1000,
    untimed: isUntimed,
    turnStartedAtMs: now,
    startedAtMs: now,
    pendingDrawFromUserId: null,
    resultLabel: null,
    resultCode: '*',
    termination: null,
    whiteDelta: 0,
    blackDelta: 0,
  };
  room.latestState = buildChessSnapshotPayload(room);
}

function serializeRoom(room: ServerRoom, viewerUserId?: string) {
  const me = viewerUserId ? room.players.find((p) => p.userId === viewerUserId) : undefined;
  const latestState = room.chess ? buildChessSnapshotPayload(room) : room.latestState;
  return {
    code: room.code,
    gameId: room.gameId,
    gameSlug: room.gameSlug,
    gameTitle: room.gameTitle,
    visibility: room.visibility,
    timeControlId: room.timeControlId,
    rated: room.rated,
    status: room.status,
    countdown: room.countdown,
    matchSeed: room.matchSeed,
    hostUserId: room.hostUserId,
    locked: room.locked,
    winnerUserId: room.winnerUserId,
    reconnectToken: me?.reconnectToken,
    latestState: latestState ?? undefined,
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
  room.chess = null;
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
      if (isChessRoom(room)) {
        initChessMatch(room);
      }
      broadcastRoom(room);
    } else {
      broadcastRoom(room);
    }
  }, 1000);
}

function getGameSkill(userId: string, gameSlug: string, fallback = 1200, timeControlId = '5+0'): number {
  if (userId.startsWith('guest_')) return 1200;
  if (gameSlug === 'chess-void' || gameSlug === 'nexus-chess') {
    const preset = getTimeControlPreset(timeControlId);
    return getChessCategoryRating(userId, preset.category);
  }
  const row = db
    .prepare('SELECT rating FROM player_skills WHERE user_id = ? AND game_slug = ?')
    .get(userId, gameSlug) as { rating: number } | undefined;
  if (row) return Number(row.rating);
  const u = db.prepare('SELECT skill_rating FROM users WHERE id = ?').get(userId) as
    | { skill_rating: number }
    | undefined;
  return u ? Number(u.skill_rating) : fallback;
}

function finishChessMatch(
  room: ServerRoom,
  winnerColor: Color | null,
  resultCode: GameResultCode,
  termination: TerminationReason,
  resultLabel: string
) {
  const chess = room.chess;
  if (!chess || room.status === 'finished') return;

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  room.status = 'finished';
  room.finishedAt = now;
  room.lastActivityAt = now;
  room.winnerUserId =
    winnerColor === 'w' ? chess.whiteUserId : winnerColor === 'b' ? chess.blackUserId : null;

  chess.resultLabel = resultLabel;
  chess.resultCode = resultCode;
  chess.termination = termination;
  chess.pendingDrawFromUserId = null;

  const whitePlayer = room.players.find((p) => p.userId === chess.whiteUserId);
  const blackPlayer = room.players.find((p) => p.userId === chess.blackUserId);
  const whiteName = whitePlayer?.username || 'White';
  const blackName = blackPlayer?.username || 'Black';

  const preset = getTimeControlPreset(room.timeControlId);
  const category = preset.category;
  const isRatedMatch = Boolean(room.rated && !preset.untimed && category !== 'untimed');

  const whiteAuthed = !chess.whiteUserId.startsWith('guest_');
  const blackAuthed = !chess.blackUserId.startsWith('guest_');

  const whiteCurrentRating = whiteAuthed ? getChessCategoryRating(chess.whiteUserId, category) : 1200;
  const blackCurrentRating = blackAuthed ? getChessCategoryRating(chess.blackUserId, category) : 1200;

  let whiteDelta = 0;
  let blackDelta = 0;

  if (isRatedMatch && whiteAuthed && blackAuthed) {
    const wRow = ensureChessRatingsRow(chess.whiteUserId);
    const bRow = ensureChessRatingsRow(chess.blackUserId);
    const expectedW = 1 / (1 + Math.pow(10, (blackCurrentRating - whiteCurrentRating) / 400));
    const scoreW = winnerColor === null ? 0.5 : winnerColor === 'w' ? 1 : 0;
    const kW = wRow.games_played < 20 ? 32 : 20;
    const kB = bRow.games_played < 20 ? 32 : 20;
    whiteDelta = Math.round(kW * (scoreW - expectedW));
    blackDelta = Math.round(kB * ((1 - scoreW) - (1 - expectedW)));
  }

  chess.whiteDelta = whiteDelta;
  chess.blackDelta = blackDelta;

  const nextWhiteRating = Math.max(400, whiteCurrentRating + whiteDelta);
  const nextBlackRating = Math.max(400, blackCurrentRating + blackDelta);

  if (whitePlayer) whitePlayer.skillRating = nextWhiteRating;
  if (blackPlayer) blackPlayer.skillRating = nextBlackRating;

  const pgn = buildPgn({
    movesSan: chess.history.map((h) => h.san),
    whiteName,
    blackName,
    result: resultCode,
    timeControl: preset.label,
    dateIso: nowIso,
  });

  const gameRowId = `cg_${crypto.randomUUID().slice(0, 12)}`;
  if (whiteAuthed || blackAuthed) {
    db.prepare(
      `INSERT INTO chess_games (
         id, mode, time_control, rated, white_user_id, white_name, white_rating,
         black_user_id, black_name, black_rating, bot_id, result, termination,
         winner_color, white_delta, black_delta, final_fen, moves_json, pgn,
         duration_ms, created_at
       ) VALUES (?, 'online', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      gameRowId,
      preset.label,
      room.rated ? 1 : 0,
      whiteAuthed ? chess.whiteUserId : null,
      whiteName,
      whiteCurrentRating,
      blackAuthed ? chess.blackUserId : null,
      blackName,
      blackCurrentRating,
      resultCode,
      termination,
      winnerColor,
      whiteDelta,
      blackDelta,
      stateToFen(chess.state),
      JSON.stringify(chess.history.map((h) => ({ san: h.san, uci: h.uci, fen: h.fenAfter }))),
      pgn,
      Math.max(0, now - chess.startedAtMs),
      nowIso
    );
  }

  const updatePlayerStats = (
    userId: string,
    isAuthed: boolean,
    color: Color,
    nextRating: number,
    delta: number
  ) => {
    if (!isAuthed) return;
    ensureChessRatingsRow(userId);
    const won = winnerColor === color ? 1 : 0;
    const drew = winnerColor === null ? 1 : 0;
    const lost = winnerColor !== null && winnerColor !== color ? 1 : 0;

    if (isRatedMatch && whiteAuthed && blackAuthed && category !== 'untimed') {
      db.prepare(
        `UPDATE chess_ratings
         SET ${category} = ?,
             games_played = games_played + 1,
             wins = wins + ?,
             losses = losses + ?,
             draws = draws + ?,
             updated_at = ?
         WHERE user_id = ?`
      ).run(nextRating, won, lost, drew, nowIso, userId);

      db.prepare(
        `INSERT INTO chess_rating_history (id, user_id, category, rating, delta, game_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `crh_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        category,
        nextRating,
        delta,
        gameRowId,
        nowIso
      );

      db.prepare('UPDATE users SET skill_rating = ? WHERE id = ?').run(nextRating, userId);
    } else {
      db.prepare(
        `UPDATE chess_ratings
         SET games_played = games_played + 1,
             wins = wins + ?,
             losses = losses + ?,
             draws = draws + ?,
             updated_at = ?
         WHERE user_id = ?`
      ).run(won, lost, drew, nowIso, userId);
    }
  };

  updatePlayerStats(chess.whiteUserId, whiteAuthed, 'w', nextWhiteRating, whiteDelta);
  updatePlayerStats(chess.blackUserId, blackAuthed, 'b', nextBlackRating, blackDelta);

  if (whiteAuthed && blackAuthed) {
    const resW = winnerColor === null ? 'draw' : winnerColor === 'w' ? 'win' : 'loss';
    const resB = winnerColor === null ? 'draw' : winnerColor === 'b' ? 'win' : 'loss';
    db.prepare(
      `INSERT INTO recent_opponents (user_id, opponent_id, game_id, game_title, result, last_played_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, opponent_id) DO UPDATE SET
         game_id = excluded.game_id, game_title = excluded.game_title,
         result = excluded.result, last_played_at = excluded.last_played_at`
    ).run(chess.whiteUserId, chess.blackUserId, room.gameId, room.gameTitle, resW, nowIso);
    db.prepare(
      `INSERT INTO recent_opponents (user_id, opponent_id, game_id, game_title, result, last_played_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, opponent_id) DO UPDATE SET
         game_id = excluded.game_id, game_title = excluded.game_title,
         result = excluded.result, last_played_at = excluded.last_played_at`
    ).run(chess.blackUserId, chess.whiteUserId, room.gameId, room.gameTitle, resB, nowIso);

    unlockAchievement(chess.whiteUserId, 'first_multiplayer', 'Multiplayer Contender');
    unlockAchievement(chess.blackUserId, 'first_multiplayer', 'Multiplayer Contender');
    if (room.winnerUserId) {
      unlockAchievement(room.winnerUserId, 'first_mp_win', 'Arena Victor');
    }
  }

  room.latestState = buildChessSnapshotPayload(room);
  broadcastRoom(room);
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

  if (room.status === 'playing' && notifyDisconnect && room.chess && room.players.length >= 2) {
    const leaverColor: Color = room.chess.whiteUserId === userId ? 'w' : 'b';
    const winnerColor: Color = leaverColor === 'w' ? 'b' : 'w';
    finishChessMatch(
      room,
      winnerColor,
      winnerColor === 'w' ? '1-0' : '0-1',
      'abandonment',
      `${leaverColor === 'w' ? 'White' : 'Black'} abandoned — ${winnerColor === 'w' ? 'White' : 'Black'} wins`
    );
  }

  const [removed] = room.players.splice(idx, 1);
  if (removed.disconnectTimer) clearTimeout(removed.disconnectTimer);

  if (room.players.length === 0) {
    if (room.countdownTimer) clearInterval(room.countdownTimer);
    rooms.delete(room.code);
    return;
  }

  if (removed.isHost && room.players[0]) {
    room.players[0].isHost = true;
    room.hostUserId = room.players[0].userId;
  }

  if (room.status === 'countdown') {
    if (room.countdownTimer) clearInterval(room.countdownTimer);
    room.status = 'waiting';
    room.countdown = 0;
  } else if (room.status === 'playing' && notifyDisconnect && !room.chess) {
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
        skillRating: Number(row.skill_rating || 1200),
      };
    }
  }

  const guestId = `guest_${crypto.randomBytes(4).toString('hex')}`;
  return {
    userId: guestId,
    username: `Guest_${guestId.slice(-4).toUpperCase()}`,
    isGuest: true,
    skillRating: 1200,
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

  // Authoritative Chess Clock Timeout Checker (every 250ms)
  setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.status !== 'playing' || !room.chess || room.chess.untimed) continue;
      const c = room.chess;
      const elapsed = Math.max(0, now - c.turnStartedAtMs);
      const activeMs = (c.state.turn === 'w' ? c.whiteTimeMs : c.blackTimeMs) - elapsed;
      if (activeMs <= 0) {
        if (c.state.turn === 'w') c.whiteTimeMs = 0;
        else c.blackTimeMs = 0;
        const winnerColor: Color = c.state.turn === 'w' ? 'b' : 'w';
        finishChessMatch(
          room,
          winnerColor,
          winnerColor === 'w' ? '1-0' : '0-1',
          'timeout',
          `Time Out — ${winnerColor === 'w' ? 'White' : 'Black'} wins`
        );
      }
    }
  }, 250).unref?.();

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

  // Matchmaking matcher loop every 900ms — pairs by game + timeControlId + rated + Elo spread
  setInterval(() => {
    const byBucket = new Map<string, QueueTicket[]>();
    const now = Date.now();
    for (const ticket of matchQueue.values()) {
      if (ticket.ws.readyState !== WebSocket.OPEN) {
        matchQueue.delete(ticket.userId);
        continue;
      }
      const bucketKey = `${ticket.gameId}::${ticket.timeControlId}::${ticket.rated ? '1' : '0'}`;
      const list = byBucket.get(bucketKey) || [];
      list.push(ticket);
      byBucket.set(bucketKey, list);
    }

    for (const tickets of byBucket.values()) {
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
              timeControlId: a.timeControlId,
              rated: a.rated,
              status: 'waiting',
              countdown: 3,
              matchSeed: Math.floor(Math.random() * 999999) + 1,
              rematchCount: 0,
              hostUserId: a.userId,
              locked: true,
              invitedUserIds: new Set([a.userId, b.userId]),
              winnerUserId: null,
              latestState: null,
              chess: null,
              lastWhiteUserId: null,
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
        const rawGameTitle = sanitizeString(msg.gameTitle, 64) || 'CHESS VOID';
        const resolved = resolveValidGame(rawGameId || rawGameSlug);
        if (!resolved || !resolved.is_published) {
          ws.send(JSON.stringify({ type: 'error', message: 'Selected game is not available for matchmaking.' }));
          return;
        }
        const preset = getTimeControlPreset(sanitizeString(msg.timeControlId, 16) || '5+0');
        const rated = preset.untimed ? false : msg.rated === false ? false : !session.isGuest;
        const skill = getGameSkill(session.userId, resolved.slug, session.skillRating, preset.id);
        matchQueue.set(session.userId, {
          userId: session.userId,
          username: session.username,
          gameId: resolved.id,
          gameSlug: resolved.slug,
          gameTitle: resolved.title || rawGameTitle,
          timeControlId: preset.id,
          rated,
          skillRating: skill,
          joinedAt: Date.now(),
          ws,
        });
        ws.send(
          JSON.stringify({
            type: 'matchmaking:searching',
            gameId: resolved.id,
            gameTitle: resolved.title || rawGameTitle,
            timeControlId: preset.id,
            rated,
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
        const rawGameTitle = sanitizeString(msg.gameTitle, 64) || 'CHESS VOID';
        const resolved = resolveValidGame(rawGameId || rawGameSlug);
        if (!resolved) {
          ws.send(JSON.stringify({ type: 'error', message: 'Cannot create room: invalid or unknown game.' }));
          return;
        }
        if (!resolved.is_published) {
          ws.send(JSON.stringify({ type: 'error', message: 'Game is not published for multiplayer.' }));
          return;
        }
        const visRaw = String(msg.visibility || 'private');
        const visibility: RoomVisibility =
          visRaw === 'public' || visRaw === 'friends' ? visRaw : 'private';
        const preset = getTimeControlPreset(sanitizeString(msg.timeControlId, 16) || '5+0');
        const rated = preset.untimed ? false : msg.rated === true;

        if (session.roomCode) {
          const prev = rooms.get(session.roomCode);
          if (prev) removePlayerFromRoom(prev, session.userId, false);
        }

        const code = generateRoomCode();
        const nowTs = Date.now();
        const skill = getGameSkill(session.userId, resolved.slug, session.skillRating, preset.id);
        const room: ServerRoom = {
          code,
          gameId: resolved.id,
          gameSlug: resolved.slug,
          gameTitle: resolved.title || rawGameTitle,
          visibility,
          timeControlId: preset.id,
          rated,
          status: 'waiting',
          countdown: 0,
          matchSeed: Math.floor(Math.random() * 999999) + 1,
          rematchCount: 0,
          hostUserId: session.userId,
          locked: false,
          invitedUserIds: new Set([session.userId]),
          winnerUserId: null,
          latestState: null,
          chess: null,
          lastWhiteUserId: null,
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
        const skill = getGameSkill(session.userId, room.gameSlug, session.skillRating, room.timeControlId);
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
        if (room.chess) {
          if (room.chess.whiteUserId === prevUserId) room.chess.whiteUserId = session.userId;
          if (room.chess.blackUserId === prevUserId) room.chess.blackUserId = session.userId;
          if (room.chess.pendingDrawFromUserId === prevUserId) {
            room.chess.pendingDrawFromUserId = session.userId;
          }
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
        if (room.rematchVotes.size >= 2) {
          room.rematchCount += 1;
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

      // ---- AUTHORITATIVE CHESS ACTIONS ----
      if (type === 'chess:move' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.status !== 'playing' || !room.chess) return;
        const c = room.chess;
        const expectedPlayerId = c.state.turn === 'w' ? c.whiteUserId : c.blackUserId;
        if (session.userId !== expectedPlayerId) {
          ws.send(JSON.stringify({ type: 'error', message: 'It is not your turn.' }));
          return;
        }

        const now = Date.now();
        const elapsed = Math.max(0, now - c.turnStartedAtMs);
        const prevRemaining = c.state.turn === 'w' ? c.whiteTimeMs : c.blackTimeMs;
        if (!c.untimed && prevRemaining - elapsed <= 0) {
          if (c.state.turn === 'w') c.whiteTimeMs = 0;
          else c.blackTimeMs = 0;
          const winnerColor: Color = c.state.turn === 'w' ? 'b' : 'w';
          finishChessMatch(
            room,
            winnerColor,
            winnerColor === 'w' ? '1-0' : '0-1',
            'timeout',
            `Time Out — ${winnerColor === 'w' ? 'White' : 'Black'} wins`
          );
          return;
        }

        const fr = Number(msg.fr);
        const fc = Number(msg.fc);
        const tr = Number(msg.tr);
        const tc = Number(msg.tc);
        const promoRaw = typeof msg.promo === 'string' ? msg.promo : undefined;
        const promo: PromoType | undefined =
          promoRaw === 'q' || promoRaw === 'r' || promoRaw === 'b' || promoRaw === 'n'
            ? promoRaw
            : undefined;

        const legalMove = findLegalMove(c.state, { fr, fc, tr, tc, promo });
        if (!legalMove) {
          ws.send(JSON.stringify({ type: 'error', message: 'Illegal chess move rejected by server.' }));
          return;
        }

        // Deduct elapsed time and add increment for side that moved (timed matches only)
        if (!c.untimed) {
          const updatedMs = Math.max(0, prevRemaining - elapsed) + c.incrementMs;
          if (c.state.turn === 'w') c.whiteTimeMs = updatedMs;
          else c.blackTimeMs = updatedMs;
        }
        c.turnStartedAtMs = now;
        c.pendingDrawFromUserId = null;

        const nextState = applyMove(c.state, legalMove);
        const san = toAlgebraic(c.state, legalMove, nextState);
        const uci = moveToUci(legalMove);
        const fenAfter = stateToFen(nextState);
        const posKey = getPositionKey(nextState);

        c.state = nextState;
        c.lastMove = legalMove;
        c.positionCounts[posKey] = (c.positionCounts[posKey] || 0) + 1;
        c.history.push({ san, uci, move: legalMove, fenAfter });
        room.lastActivityAt = now;

        const term = evaluateTerminalState(nextState, c.positionCounts);
        if (term.over && term.termination && term.result && term.label) {
          finishChessMatch(room, term.winnerColor, term.result, term.termination, term.label);
          return;
        }

        room.latestState = buildChessSnapshotPayload(room);
        broadcastRoom(room);
        return;
      }

      if (type === 'chess:resign' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.status !== 'playing' || !room.chess) return;
        const c = room.chess;
        if (session.userId !== c.whiteUserId && session.userId !== c.blackUserId) return;
        const resignColor: Color = c.whiteUserId === session.userId ? 'w' : 'b';
        const winnerColor: Color = resignColor === 'w' ? 'b' : 'w';
        finishChessMatch(
          room,
          winnerColor,
          winnerColor === 'w' ? '1-0' : '0-1',
          'resignation',
          `${resignColor === 'w' ? 'White' : 'Black'} Resigned — ${winnerColor === 'w' ? 'White' : 'Black'} Wins`
        );
        return;
      }

      if (type === 'chess:draw_offer' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.status !== 'playing' || !room.chess) return;
        const c = room.chess;
        if (session.userId !== c.whiteUserId && session.userId !== c.blackUserId) return;
        c.pendingDrawFromUserId = session.userId;
        room.lastActivityAt = Date.now();
        room.latestState = buildChessSnapshotPayload(room);
        broadcastRoom(room);
        return;
      }

      if (type === 'chess:draw_respond' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.status !== 'playing' || !room.chess) return;
        const c = room.chess;
        if (!c.pendingDrawFromUserId || c.pendingDrawFromUserId === session.userId) return;
        if (session.userId !== c.whiteUserId && session.userId !== c.blackUserId) return;

        if (msg.accept === true) {
          finishChessMatch(room, null, '1/2-1/2', 'agreement', 'Draw Agreed');
        } else {
          c.pendingDrawFromUserId = null;
          room.lastActivityAt = Date.now();
          room.latestState = buildChessSnapshotPayload(room);
          broadcastRoom(room);
        }
        return;
      }

      // ---- NON-AUTHORITATIVE FALLBACK RELAY ----
      if (type === 'game:event' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.chess) return;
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

      if (type === 'game:score' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.chess) return;
        const me = room.players.find((p) => p.userId === session.userId);
        if (!me) return;
        room.lastActivityAt = Date.now();
        me.score = Math.max(0, Math.round(Number(msg.score) || 0));
        if (msg.finished) me.finished = true;
        broadcastRoom(room);
        return;
      }

      if (type === 'game:result' && session.roomCode) {
        const room = rooms.get(session.roomCode);
        if (!room || room.status === 'finished' || room.chess) return;
        const outcome = String(msg.outcome || 'win');
        const other = room.players.find((p) => p.userId !== session.userId);
        room.status = 'finished';
        room.finishedAt = Date.now();
        room.lastActivityAt = Date.now();
        room.winnerUserId =
          outcome === 'draw' ? null : outcome === 'win' ? session.userId : other ? other.userId : null;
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
