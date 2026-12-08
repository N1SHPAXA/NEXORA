import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import 'dotenv/config';
import { createServer as createViteServer } from 'vite';
import { initializeApp as initFirebaseAdmin, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth, type Auth as AdminAuth } from 'firebase-admin/auth';
import { db } from './server/db.ts';
import { seedDatabase } from './server/seed.ts';
import { setupPingPongRelay } from './server/pingPongRelay.ts';
import {
  setupMultiplayerHub,
  isBlockedEitherWay,
  areFriends,
  getUserPresence,
  sendToUser,
  unlockAchievement,
  getPublicRoomsForGame,
} from './server/multiplayerHub.ts';
import {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashToken,
  rateLimit,
  moderateText,
  sanitizeString,
  clampNum,
  isValidHexColor,
} from './server/security.ts';
import type { CustomGameBlueprint, GameCategory } from './src/types.ts';

seedDatabase();

const PUBLISH_COST_NEX = 500;

let firebasePublicConfig: Record<string, string> | null = null;
let fbAdminAuth: AdminAuth | null = null;
const extAdminAuthCache = new Map<string, AdminAuth>();

try {
  const fbCfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(fbCfgPath)) {
    const raw = JSON.parse(fs.readFileSync(fbCfgPath, 'utf8')) as Record<string, string>;
    if (raw.projectId && raw.projectId !== 'remixed-project-id') {
      firebasePublicConfig = raw;
      const adminApp = getAdminApps().length
        ? getAdminApp()
        : initFirebaseAdmin({ projectId: raw.projectId });
      fbAdminAuth = getAdminAuth(adminApp);
    }
  }
} catch (err) {
  console.warn('Firebase Admin verifyIdToken setup skipped:', err);
}

function getExtAdminAuth(projectId: string): AdminAuth {
  const existing = extAdminAuthCache.get(projectId);
  if (existing) return existing;
  const appName = `ext_${projectId}`;
  const namedApp = getAdminApps().find((a) => a.name === appName) || initFirebaseAdmin({ projectId }, appName);
  const authInst = getAdminAuth(namedApp);
  extAdminAuthCache.set(projectId, authInst);
  return authInst;
}

async function verifyTrustedFirebaseToken(idToken: string) {
  if (fbAdminAuth) {
    try {
      const decoded = await fbAdminAuth.verifyIdToken(idToken);
      return { decoded, projectId: firebasePublicConfig!.projectId };
    } catch {
      // fall through
    }
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { aud?: unknown };
  const aud = typeof payload.aud === 'string' ? payload.aud.trim().toLowerCase() : '';
  if (!/^[a-z0-9-]{4,64}$/.test(aud)) {
    throw new Error('Invalid Firebase project audience');
  }

  const trusted = db
    .prepare("SELECT project_id FROM trusted_firebase_projects WHERE project_id = ? AND status = 'active'")
    .get(aud) as { project_id: string } | undefined;
  if (!trusted) {
    throw new Error('Untrusted Firebase project');
  }

  const decoded = await getExtAdminAuth(aud).verifyIdToken(idToken);
  return { decoded, projectId: aud };
}

function resolveUserByFirebaseIdentity(
  projectId: string,
  fbUid: string,
  email?: string,
  emailVerified?: boolean
): Record<string, unknown> | undefined {
  const linked = db
    .prepare(
      `SELECT u.* FROM linked_firebase_identities l
       JOIN users u ON u.id = l.user_id
       WHERE l.project_id = ? AND l.firebase_uid = ?`
    )
    .get(projectId, fbUid) as Record<string, unknown> | undefined;
  if (linked) return linked;

  const byPrimaryUid = db.prepare('SELECT * FROM users WHERE firebase_uid = ?').get(fbUid) as
    | Record<string, unknown>
    | undefined;
  if (byPrimaryUid) {
    db.prepare(
      `INSERT OR IGNORE INTO linked_firebase_identities (project_id, firebase_uid, user_id, email, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(projectId, fbUid, String(byPrimaryUid.id), String(byPrimaryUid.email), new Date().toISOString());
    return byPrimaryUid;
  }

  if (email && emailVerified) {
    const cleanEmail = sanitizeString(email, 120).toLowerCase();
    const byEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as
      | Record<string, unknown>
      | undefined;
    if (byEmail) {
      if (!byEmail.firebase_uid && projectId === firebasePublicConfig?.projectId) {
        db.prepare('UPDATE users SET firebase_uid = ? WHERE id = ?').run(fbUid, String(byEmail.id));
        byEmail.firebase_uid = fbUid;
      }
      db.prepare(
        `INSERT OR IGNORE INTO linked_firebase_identities (project_id, firebase_uid, user_id, email, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(projectId, fbUid, String(byEmail.id), cleanEmail, new Date().toISOString());
      return byEmail;
    }
  }

  return undefined;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '512kb' }));

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function setSessionCookie(res: express.Response, token: string) {
  res.cookie('nexus_session', token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 1000 * 60 * 60 * 24 * 7,
    path: '/',
  });
}

interface AuthedUser {
  id: string;
  username: string;
  email: string;
  bio: string;
  credits: number;
  creator_earnings: number;
  skill_rating: number;
  activity_visibility: 'everyone' | 'friends' | 'nobody';
  allow_invites: boolean;
  firebase_uid?: string | null;
  created_at: string;
}

interface AuthedRequest extends express.Request {
  user?: AuthedUser;
  sessionToken?: string;
}

function extractUser(req: AuthedRequest): { token: string; user: AuthedUser } | null {
  let token = '';
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }
  if (!token) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.nexus_session) token = cookies.nexus_session;
  }
  if (!token) return null;

  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT u.*, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row || Number(row.expires_at) < Date.now()) {
    return null;
  }

  return {
    token,
    user: {
      id: String(row.id),
      username: String(row.username),
      email: String(row.email),
      bio: String(row.bio || ''),
      credits: Number(row.credits),
      creator_earnings: Number(row.creator_earnings),
      skill_rating: Number(row.skill_rating ?? 1000),
      activity_visibility: (['everyone', 'friends', 'nobody'].includes(String(row.activity_visibility))
        ? String(row.activity_visibility)
        : 'friends') as 'everyone' | 'friends' | 'nobody',
      allow_invites: row.allow_invites === undefined ? true : Boolean(row.allow_invites),
      firebase_uid: row.firebase_uid ? String(row.firebase_uid) : null,
      created_at: String(row.created_at),
    },
  };
}

function attachUser(req: AuthedRequest, _res: express.Response, next: express.NextFunction) {
  const found = extractUser(req);
  if (found) {
    req.user = found.user;
    req.sessionToken = found.token;
  }
  next();
}

function requireAuth(req: AuthedRequest, res: express.Response, next: express.NextFunction) {
  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
    !req.headers.authorization &&
    req.headers['x-requested-with'] !== 'NEXUS'
  ) {
    res.status(403).json({ error: 'Missing security header' });
    return;
  }
  const found = extractUser(req);
  if (!found) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.user = found.user;
  req.sessionToken = found.token;
  next();
}

app.use('/api', attachUser);

// ---------------- AUTHENTICATION ----------------

app.post('/api/auth/signup', rateLimit('auth_signup', 15, 60_000), (req, res) => {
  const email = sanitizeString(req.body?.email, 120).toLowerCase();
  const username = sanitizeString(req.body?.username, 24);
  const password = String(req.body?.password || '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
    res.status(400).json({
      error: 'Username must be 3–20 characters using letters, numbers, or underscores.',
    });
    return;
  }
  const modName = moderateText(username, 'strict');
  if (modName.flagged) {
    res.status(400).json({ error: 'Username violates NEXUS community guidelines.' });
    return;
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE email = ? OR username = ?')
    .get(email, username);
  if (existing) {
    res.status(409).json({ error: 'An account with that email or username already exists.' });
    return;
  }

  const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const pwHash = hashPassword(password);
  const startingCredits = 500;

  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, bio, credits, creator_earnings, avatar_config, privacy_level, chat_filter, age_mode, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, '{}', 'public', 'strict', '13plus', ?)`
  ).run(userId, username, email, pwHash, 'NEXUS Arcade Player & Creator', startingCredits, now);

  db.prepare(
    `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
     VALUES (?, ?, ?, 'signup_bonus', 'Welcome to NEXUS — Starter NEX Grant', NULL, ?, ?)`
  ).run(`tx_${crypto.randomUUID().slice(0, 12)}`, userId, startingCredits, startingCredits, now);

  const rawToken = generateSessionToken(userId);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(rawToken),
    userId,
    Date.now() + 1000 * 60 * 60 * 24 * 7
  );

  setSessionCookie(res, rawToken);
  res.status(201).json({
    token: rawToken,
    user: {
      id: userId,
      username,
      email,
      bio: 'NEXUS Arcade Player & Creator',
      credits: startingCredits,
      creator_earnings: 0,
      skill_rating: 1000,
      activity_visibility: 'friends',
      allow_invites: true,
      created_at: now,
    },
  });
});

app.post('/api/auth/login', rateLimit('auth_login', 20, 60_000), (req, res) => {
  const emailOrUser = sanitizeString(req.body?.email, 120).toLowerCase();
  const password = String(req.body?.password || '');

  if (!emailOrUser || !password) {
    res.status(400).json({ error: 'Email/username and password are required.' });
    return;
  }

  const row = db
    .prepare('SELECT * FROM users WHERE email = ? OR username = ?')
    .get(emailOrUser, emailOrUser) as Record<string, unknown> | undefined;

  if (!row || !verifyPassword(password, String(row.password_hash))) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  const userId = String(row.id);
  const rawToken = generateSessionToken(userId);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(rawToken),
    userId,
    Date.now() + 1000 * 60 * 60 * 24 * 7
  );

  setSessionCookie(res, rawToken);
  res.json({
    token: rawToken,
    user: {
      id: userId,
      username: String(row.username),
      email: String(row.email),
      bio: String(row.bio || ''),
      credits: Number(row.credits),
      creator_earnings: Number(row.creator_earnings),
      skill_rating: Number(row.skill_rating ?? 1000),
      activity_visibility: (['everyone', 'friends', 'nobody'].includes(String(row.activity_visibility))
        ? String(row.activity_visibility)
        : 'friends') as 'everyone' | 'friends' | 'nobody',
      allow_invites: row.allow_invites === undefined ? true : Boolean(row.allow_invites),
      firebase_uid: row.firebase_uid ? String(row.firebase_uid) : null,
      created_at: String(row.created_at),
    },
  });
});

app.post('/api/auth/firebase', rateLimit('auth_firebase', 20, 60_000), async (req: AuthedRequest, res) => {
  const idToken = String(req.body?.idToken || '').trim();
  if (!idToken || idToken.length > 4096) {
    res.status(400).json({ error: 'Missing Firebase ID token.' });
    return;
  }

  let decoded;
  let verifiedProjectId = '';
  try {
    const verified = await verifyTrustedFirebaseToken(idToken);
    decoded = verified.decoded;
    verifiedProjectId = verified.projectId;
  } catch {
    res.status(401).json({ error: 'Invalid, expired, or untrusted Firebase token.' });
    return;
  }

  if (!decoded.email || !decoded.email_verified) {
    res.status(403).json({ error: 'Verified email required for Firebase sign-in.' });
    return;
  }

  const fbUid = sanitizeString(decoded.uid, 128);
  const email = sanitizeString(decoded.email, 120).toLowerCase();
  const now = new Date().toISOString();

  let row: Record<string, unknown> | undefined;
  if (req.user) {
    const conflict = db
      .prepare('SELECT user_id FROM linked_firebase_identities WHERE project_id = ? AND firebase_uid = ? AND user_id != ?')
      .get(verifiedProjectId, fbUid, req.user.id);
    if (conflict) {
      res.status(409).json({ error: 'This Google account is already linked to another NEXUS user.' });
      return;
    }
    if (!req.user.firebase_uid && verifiedProjectId === firebasePublicConfig?.projectId) {
      db.prepare('UPDATE users SET firebase_uid = ? WHERE id = ?').run(fbUid, req.user.id);
    }
    db.prepare(
      `INSERT OR IGNORE INTO linked_firebase_identities (project_id, firebase_uid, user_id, email, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(verifiedProjectId, fbUid, req.user.id, email, now);
    row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id) as Record<string, unknown>;
  } else {
    row = resolveUserByFirebaseIdentity(verifiedProjectId, fbUid, email, Boolean(decoded.email_verified));
  }

  if (!row) {
    const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const baseName = sanitizeString(decoded.name || email.split('@')[0], 16)
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .replace(/^_+|_+$/g, '') || 'NexusPlayer';
    let candidateName = baseName.length >= 3 ? baseName : `Nx_${baseName}`;
    const nameTaken = db.prepare('SELECT id FROM users WHERE username = ?').get(candidateName);
    if (nameTaken) {
      candidateName = `${candidateName.slice(0, 14)}_${crypto.randomUUID().slice(0, 4)}`;
    }
    const startingCredits = 500;
    const randomSecret = hashPassword(crypto.randomUUID() + crypto.randomUUID());

    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, bio, credits, creator_earnings, avatar_config, privacy_level, chat_filter, age_mode, firebase_uid, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, '{}', 'public', 'strict', '13plus', ?, ?)`
    ).run(
      userId,
      candidateName,
      email,
      randomSecret,
      'NEXUS Arcade Player & Creator',
      startingCredits,
      verifiedProjectId === firebasePublicConfig?.projectId ? fbUid : null,
      now
    );

    db.prepare(
      `INSERT INTO linked_firebase_identities (project_id, firebase_uid, user_id, email, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(verifiedProjectId, fbUid, userId, email, now);

    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
       VALUES (?, ?, ?, 'signup_bonus', 'Welcome to NEXUS — Starter NEX Grant', NULL, ?, ?)`
    ).run(`tx_${crypto.randomUUID().slice(0, 12)}`, userId, startingCredits, startingCredits, now);

    row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  }

  const userId = String(row.id);
  const rawToken = generateSessionToken(userId);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(rawToken),
    userId,
    Date.now() + 1000 * 60 * 60 * 24 * 7
  );

  setSessionCookie(res, rawToken);
  res.json({
    token: rawToken,
    user: {
      id: userId,
      username: String(row.username),
      email: String(row.email),
      bio: String(row.bio || ''),
      credits: Number(row.credits),
      creator_earnings: Number(row.creator_earnings),
      skill_rating: Number(row.skill_rating ?? 1000),
      activity_visibility: (['everyone', 'friends', 'nobody'].includes(String(row.activity_visibility))
        ? String(row.activity_visibility)
        : 'friends') as 'everyone' | 'friends' | 'nobody',
      allow_invites: row.allow_invites === undefined ? true : Boolean(row.allow_invites),
      firebase_uid: row.firebase_uid ? String(row.firebase_uid) : fbUid,
      created_at: String(row.created_at),
    },
  });
});

app.post('/api/auth/logout', (req: AuthedRequest, res) => {
  if (req.sessionToken) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(req.sessionToken));
  }
  res.clearCookie('nexus_session', { path: '/' });
  res.json({ ok: true });
});

app.get('/api/auth/me', (req: AuthedRequest, res) => {
  res.json({ user: req.user ?? null });
});

app.patch('/api/auth/settings', requireAuth, rateLimit('settings', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const bioRaw = sanitizeString(req.body?.bio, 240);
  const { clean: bio } = moderateText(bioRaw, 'strict');

  let updatedUsername = user.username;
  if (typeof req.body?.username === 'string' && req.body.username.trim() !== user.username) {
    const candidate = sanitizeString(req.body.username, 20);
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(candidate)) {
      res.status(400).json({ error: 'Username must be 3–20 characters (letters, numbers, underscores).' });
      return;
    }
    const modName = moderateText(candidate, 'strict');
    if (modName.flagged) {
      res.status(400).json({ error: 'Username violates NEXUS guidelines.' });
      return;
    }
    const taken = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(candidate, user.id);
    if (taken) {
      res.status(409).json({ error: 'That username is already taken.' });
      return;
    }
    updatedUsername = candidate;
  }

  if (req.body?.newPassword) {
    const currentPw = String(req.body?.currentPassword || '');
    const newPw = String(req.body?.newPassword || '');
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as {
      password_hash: string;
    };
    if (!verifyPassword(currentPw, row.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (newPw.length < 8 || newPw.length > 128) {
      res.status(400).json({ error: 'New password must be 8–128 characters.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPw), user.id);
  }

  const activityVisRaw = String(req.body?.activity_visibility || user.activity_visibility || 'friends');
  const activity_visibility = (['everyone', 'friends', 'nobody'].includes(activityVisRaw)
    ? activityVisRaw
    : 'friends') as 'everyone' | 'friends' | 'nobody';
  const allow_invites =
    typeof req.body?.allow_invites === 'boolean' ? req.body.allow_invites : user.allow_invites;

  db.prepare(
    'UPDATE users SET username = ?, bio = ?, activity_visibility = ?, allow_invites = ? WHERE id = ?'
  ).run(updatedUsername, bio, activity_visibility, allow_invites ? 1 : 0, user.id);

  res.json({
    user: {
      ...user,
      username: updatedUsername,
      bio,
      activity_visibility,
      allow_invites,
    },
  });
});

// ---------------- GAMES DISCOVERY, PLAY & FAVORITES ----------------

const VALID_CATEGORIES: GameCategory[] = [
  'Arcade',
  'Puzzle',
  'Racing & Driving',
  'Sports',
  'Action',
  'Strategy',
];

function formatGameRow(row: Record<string, unknown>, favSet: Set<string>) {
  let blueprint: CustomGameBlueprint | null = null;
  if (row.blueprint_json) {
    try {
      blueprint = JSON.parse(String(row.blueprint_json)) as CustomGameBlueprint;
    } catch {
      blueprint = null;
    }
  }
  const id = String(row.id);
  return {
    id,
    slug: String(row.slug),
    creator_id: String(row.creator_id),
    creator_name: String(row.creator_name),
    title: String(row.title),
    description: String(row.description),
    instructions: String(row.instructions || ''),
    controls_hint: String(row.controls_hint || ''),
    category: (VALID_CATEGORIES.includes(String(row.category) as GameCategory)
      ? String(row.category)
      : 'Arcade') as GameCategory,
    thumbnail_url: String(row.thumbnail_url),
    blueprint,
    is_official: Boolean(row.is_official),
    is_featured: Boolean(row.is_featured),
    featured_rank: Number(row.featured_rank),
    is_published: Boolean(row.is_published),
    plays_count: Number(row.plays_count),
    likes_count: Number(row.likes_count),
    favorited: favSet.has(id),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function getUserFavSet(userId?: string): Set<string> {
  const favSet = new Set<string>();
  if (!userId) return favSet;
  const rows = db
    .prepare('SELECT game_id FROM game_favorites WHERE user_id = ?')
    .all(userId) as Array<{ game_id: string }>;
  for (const r of rows) favSet.add(r.game_id);
  return favSet;
}

app.get('/api/games', (req: AuthedRequest, res) => {
  const search = sanitizeString(req.query.q, 64).toLowerCase();
  const category = sanitizeString(req.query.category, 32);
  const mine = req.query.mine === 'true';
  const favoritesOnly = req.query.favorites === 'true';

  const favSet = getUserFavSet(req.user?.id);

  let rows: Array<Record<string, unknown>>;
  if (mine) {
    if (!req.user) {
      res.json({ games: [], recentIds: [] });
      return;
    }
    rows = db
      .prepare('SELECT * FROM games WHERE creator_id = ? ORDER BY updated_at DESC')
      .all(req.user.id) as Array<Record<string, unknown>>;
  } else {
    rows = db
      .prepare('SELECT * FROM games WHERE is_published = 1 ORDER BY featured_rank ASC, plays_count DESC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
  }

  let games = rows.map((r) => formatGameRow(r, favSet));

  if (favoritesOnly) {
    games = games.filter((g) => g.favorited);
  }
  if (category && category !== 'All') {
    games = games.filter((g) => g.category === category);
  }
  if (search) {
    games = games.filter(
      (g) =>
        g.title.toLowerCase().includes(search) ||
        g.description.toLowerCase().includes(search) ||
        g.creator_name.toLowerCase().includes(search) ||
        g.category.toLowerCase().includes(search)
    );
  }

  let recentIds: string[] = [];
  if (req.user) {
    const recRows = db
      .prepare('SELECT game_id FROM recent_plays WHERE user_id = ? ORDER BY last_played_at DESC LIMIT 12')
      .all(req.user.id) as Array<{ game_id: string }>;
    recentIds = recRows.map((r) => r.game_id);
  }

  res.json({ games, recentIds });
});

app.get('/api/games/:id', (req: AuthedRequest, res) => {
  const gameId = sanitizeString(req.params.id, 64);
  const row = db.prepare('SELECT * FROM games WHERE id = ? OR slug = ?').get(gameId, gameId) as
    | Record<string, unknown>
    | undefined;

  if (!row || (!row.is_published && row.creator_id !== req.user?.id)) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }

  const favSet = getUserFavSet(req.user?.id);
  const game = formatGameRow(row, favSet);

  const leaderboard = db
    .prepare(
      `SELECT gs.user_id, u.username, gs.score, gs.best_time_ms, gs.updated_at
       FROM game_scores gs
       JOIN users u ON u.id = gs.user_id
       WHERE gs.game_id = ?
       ORDER BY gs.score DESC, COALESCE(gs.best_time_ms, 99999999) ASC
       LIMIT 10`
    )
    .all(game.id);

  res.json({ game, leaderboard });
});

app.post('/api/games/:id/play', rateLimit('record_play', 40, 60_000), (req: AuthedRequest, res) => {
  const gameId = sanitizeString(req.params.id, 64);
  const row = db
    .prepare('SELECT id, plays_count, is_published, creator_id FROM games WHERE id = ? OR slug = ?')
    .get(gameId, gameId) as { id: string; plays_count: number; is_published: number; creator_id: string } | undefined;

  if (!row || (!row.is_published && row.creator_id !== req.user?.id)) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }

  if (row.is_published) {
    db.prepare('UPDATE games SET plays_count = plays_count + 1 WHERE id = ?').run(row.id);
  }
  if (req.user) {
    db.prepare(
      `INSERT INTO recent_plays (user_id, game_id, last_played_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, game_id) DO UPDATE SET last_played_at = excluded.last_played_at`
    ).run(req.user.id, row.id, new Date().toISOString());
  }

  const updated = db.prepare('SELECT plays_count FROM games WHERE id = ?').get(row.id) as { plays_count: number };
  res.json({ ok: true, plays_count: updated.plays_count });
});

app.post('/api/games/:id/favorite', requireAuth, rateLimit('favorite_game', 40, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const game = db.prepare('SELECT id FROM games WHERE id = ? OR slug = ?').get(gameId, gameId) as
    | { id: string }
    | undefined;
  if (!game) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }

  const existing = db
    .prepare('SELECT 1 FROM game_favorites WHERE user_id = ? AND game_id = ?')
    .get(user.id, game.id);

  if (existing) {
    db.prepare('DELETE FROM game_favorites WHERE user_id = ? AND game_id = ?').run(user.id, game.id);
    db.prepare('UPDATE games SET likes_count = MAX(0, likes_count - 1) WHERE id = ?').run(game.id);
    const updated = db.prepare('SELECT likes_count FROM games WHERE id = ?').get(game.id) as { likes_count: number };
    res.json({ favorited: false, likes_count: updated.likes_count });
  } else {
    db.prepare('INSERT INTO game_favorites (user_id, game_id, created_at) VALUES (?, ?, ?)').run(
      user.id,
      game.id,
      new Date().toISOString()
    );
    db.prepare('UPDATE games SET likes_count = likes_count + 1 WHERE id = ?').run(game.id);
    const updated = db.prepare('SELECT likes_count FROM games WHERE id = ?').get(game.id) as { likes_count: number };
    res.json({ favorited: true, likes_count: updated.likes_count });
  }
});

const scoreRewardCooldown = new Map<string, number>();

app.post('/api/games/:id/score', requireAuth, rateLimit('save_score', 30, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const game = db.prepare('SELECT id, title FROM games WHERE id = ? OR slug = ?').get(gameId, gameId) as
    | { id: string; title: string }
    | undefined;
  if (!game) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }

  const score = Math.round(clampNum(req.body?.score, 0, 10_000_000, 0));
  const timeMs = req.body?.timeMs ? Math.round(clampNum(req.body.timeMs, 500, 3_600_000, 999_999)) : null;
  const claimReward = Boolean(req.body?.claimReward);
  const nowIso = new Date().toISOString();

  const existing = db
    .prepare('SELECT score, best_time_ms FROM game_scores WHERE user_id = ? AND game_id = ?')
    .get(user.id, game.id) as { score: number; best_time_ms: number | null } | undefined;

  const bestScore = existing ? Math.max(existing.score, score) : score;
  const bestTime =
    timeMs !== null
      ? existing?.best_time_ms !== null && existing?.best_time_ms !== undefined
        ? Math.min(existing.best_time_ms, timeMs)
        : timeMs
      : existing?.best_time_ms ?? null;

  db.prepare(
    `INSERT INTO game_scores (user_id, game_id, score, best_time_ms, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, game_id) DO UPDATE SET
       score = ?,
       best_time_ms = ?,
       updated_at = ?`
  ).run(user.id, game.id, bestScore, bestTime, nowIso, bestScore, bestTime, nowIso);

  let awardedNex = 0;
  if (claimReward && score > 0) {
    const key = `${user.id}:${game.id}`;
    const last = scoreRewardCooldown.get(key) || 0;
    if (Date.now() - last >= 25_000) {
      scoreRewardCooldown.set(key, Date.now());
      awardedNex = 20;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(awardedNex, user.id);
        const fresh = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as { credits: number };
        db.prepare(
          `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
           VALUES (?, ?, ?, 'gameplay_reward', ?, ?, ?, ?)`
        ).run(
          `tx_${crypto.randomUUID().slice(0, 12)}`,
          user.id,
          awardedNex,
          `Score milestone reward in ${game.title}`,
          game.id,
          fresh.credits,
          nowIso
        );
        db.exec('COMMIT');
      } catch {
        db.exec('ROLLBACK');
        awardedNex = 0;
      }
    }
  }

  const updatedUser = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as { credits: number };
  res.json({ ok: true, bestScore, bestTime, awardedNex, credits: updatedUser.credits });
});

// ---------------- SECURE GAME CREATOR & 500 NEX PUBLISHING ----------------

const VALID_TEMPLATES = ['dodge_arena', 'brick_breaker', 'sky_runner', 'space_wave'] as const;
const VALID_BG_STYLES = ['midnight', 'slate', 'forest', 'sunset', 'ocean'] as const;
const VALID_SPECIAL_RULES = ['standard', 'turbo', 'shield_start', 'double_points'] as const;

function validateGameBlueprint(raw: unknown): CustomGameBlueprint {
  // Pure declarative JSON validation — rejects or strips anything non-schema, never evaluates code
  const cfg = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const template = VALID_TEMPLATES.includes(String(cfg.template) as (typeof VALID_TEMPLATES)[number])
    ? (String(cfg.template) as CustomGameBlueprint['template'])
    : 'dodge_arena';
  const bgStyle = VALID_BG_STYLES.includes(String(cfg.bgStyle) as (typeof VALID_BG_STYLES)[number])
    ? (String(cfg.bgStyle) as CustomGameBlueprint['bgStyle'])
    : 'midnight';
  const difficulty = ['easy', 'medium', 'hard'].includes(String(cfg.difficulty))
    ? (String(cfg.difficulty) as CustomGameBlueprint['difficulty'])
    : 'medium';
  const specialRule = VALID_SPECIAL_RULES.includes(String(cfg.specialRule) as (typeof VALID_SPECIAL_RULES)[number])
    ? (String(cfg.specialRule) as CustomGameBlueprint['specialRule'])
    : 'standard';

  const rawObs = Array.isArray(cfg.obstacles) ? cfg.obstacles.slice(0, 24) : [];
  const obstacles = rawObs
    .filter((o) => o && typeof o === 'object')
    .map((o) => {
      const ob = o as Record<string, unknown>;
      return {
        x: Math.round(clampNum(ob.x, 4, 88, 20)),
        y: Math.round(clampNum(ob.y, 4, 88, 20)),
        w: Math.round(clampNum(ob.w, 4, 28, 10)),
        h: Math.round(clampNum(ob.h, 4, 28, 10)),
      };
    });

  return {
    template,
    themeColor: isValidHexColor(cfg.themeColor) ? cfg.themeColor : '#6366F1',
    accentColor: isValidHexColor(cfg.accentColor) ? cfg.accentColor : '#F59E0B',
    bgStyle,
    playerSpeed: Math.round(clampNum(cfg.playerSpeed, 1, 10, 6)),
    difficulty,
    enemyCount: Math.round(clampNum(cfg.enemyCount, 1, 12, 4)),
    enemySpeed: Math.round(clampNum(cfg.enemySpeed, 1, 10, 5)),
    targetScore: Math.round(clampNum(cfg.targetScore, 50, 2000, 300)),
    lives: Math.round(clampNum(cfg.lives, 1, 5, 3)),
    obstacles,
    specialRule,
  };
}

function validateThumbnailUrl(raw: unknown, blueprint: CustomGameBlueprint): string {
  const str = sanitizeString(raw, 120);
  if (
    /^\/src\/assets\/images\/[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(str) ||
    /^custom:[a-z0-9_#-]+:[a-z0-9_-]+$/i.test(str)
  ) {
    return str;
  }
  return `custom:${blueprint.bgStyle}:${blueprint.template}`;
}

function sanitizeCategory(raw: unknown): GameCategory {
  const cat = sanitizeString(raw, 32) as GameCategory;
  return VALID_CATEGORIES.includes(cat) ? cat : 'Arcade';
}

function buildDefaultInstructions(bp: CustomGameBlueprint): { instructions: string; controls_hint: string } {
  if (bp.template === 'brick_breaker') {
    return {
      instructions: `Bounce the energy ball to shatter all blocks and reach ${bp.targetScore} points before losing ${bp.lives} lives.`,
      controls_hint: 'Mouse / Touch drag or Left / Right Arrow keys',
    };
  }
  if (bp.template === 'sky_runner') {
    return {
      instructions: `Thread through aerial gates and collect sky stars to score ${bp.targetScore} points.`,
      controls_hint: 'Click / Tap or Spacebar to boost upward',
    };
  }
  if (bp.template === 'space_wave') {
    return {
      instructions: `Blast waves of enemy interceptors and reach ${bp.targetScore} points with ${bp.lives} shield lives.`,
      controls_hint: 'Mouse / Touch drag or WASD / Arrows to pilot & auto-fire',
    };
  }
  return {
    instructions: `Collect glowing energy cores while dodging patrolling hazards and barriers to reach ${bp.targetScore} points.`,
    controls_hint: 'WASD / Arrow Keys or Touch / Mouse follow',
  };
}

// Save draft (0 NEX)
app.post('/api/creator/drafts', requireAuth, rateLimit('creator_draft', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const titleMod = moderateText(sanitizeString(req.body?.title, 60), 'strict');
  const descMod = moderateText(sanitizeString(req.body?.description, 400), 'strict');

  if (titleMod.clean.length < 3) {
    res.status(400).json({ error: 'Game title must be at least 3 characters.' });
    return;
  }

  const blueprint = validateGameBlueprint(req.body?.blueprint);
  const category = sanitizeCategory(req.body?.category);
  const thumbnailUrl = validateThumbnailUrl(req.body?.thumbnail_url, blueprint);
  const { instructions, controls_hint } = buildDefaultInstructions(blueprint);
  const customInstructions = moderateText(sanitizeString(req.body?.instructions, 320), 'strict').clean || instructions;

  const id = `game_${crypto.randomUUID().slice(0, 10)}`;
  const slug = `user-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO games (
       id, slug, creator_id, creator_name, title, description, instructions, controls_hint,
       category, thumbnail_url, blueprint_json, is_official, is_featured, featured_rank,
       is_published, plays_count, likes_count, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 100, 0, 0, 0, ?, ?)`
  ).run(
    id,
    slug,
    user.id,
    user.username,
    titleMod.clean,
    descMod.clean || `Custom ${category} arcade game built by ${user.username}.`,
    customInstructions,
    controls_hint,
    category,
    thumbnailUrl,
    JSON.stringify(blueprint),
    now,
    now
  );

  const row = db.prepare('SELECT * FROM games WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({ game: formatGameRow(row, getUserFavSet(user.id)) });
});

// Update existing draft or already-published user game metadata/settings (0 NEX)
app.put('/api/creator/drafts/:id', requireAuth, rateLimit('creator_update', 30, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const existing = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId) as
    | Record<string, unknown>
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }
  if (existing.creator_id !== user.id || existing.is_official) {
    res.status(403).json({ error: 'You can only edit your own created games.' });
    return;
  }

  const titleMod = moderateText(sanitizeString(req.body?.title || existing.title, 60), 'strict');
  if (titleMod.clean.length < 3) {
    res.status(400).json({ error: 'Game title must be at least 3 characters.' });
    return;
  }
  const descMod = moderateText(sanitizeString(req.body?.description ?? existing.description, 400), 'strict');
  const blueprint = validateGameBlueprint(req.body?.blueprint);
  const category = sanitizeCategory(req.body?.category ?? existing.category);
  const thumbnailUrl = validateThumbnailUrl(req.body?.thumbnail_url ?? existing.thumbnail_url, blueprint);
  const { instructions, controls_hint } = buildDefaultInstructions(blueprint);
  const customInstructions = moderateText(sanitizeString(req.body?.instructions ?? existing.instructions, 320), 'strict').clean || instructions;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE games SET
       title = ?, description = ?, instructions = ?, controls_hint = ?,
       category = ?, thumbnail_url = ?, blueprint_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    titleMod.clean,
    descMod.clean,
    customInstructions,
    controls_hint,
    category,
    thumbnailUrl,
    JSON.stringify(blueprint),
    now,
    gameId
  );

  const row = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId) as Record<string, unknown>;
  res.json({ game: formatGameRow(row, getUserFavSet(user.id)) });
});

// Delete unpublished draft
app.delete('/api/creator/drafts/:id', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const existing = db.prepare('SELECT id, creator_id, is_published, is_official FROM games WHERE id = ?').get(gameId) as
    | { id: string; creator_id: string; is_published: number; is_official: number }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }
  if (existing.creator_id !== user.id || existing.is_official) {
    res.status(403).json({ error: 'Permission denied.' });
    return;
  }

  db.prepare('DELETE FROM games WHERE id = ?').run(gameId);
  res.json({ ok: true });
});

// Atomic 500 NEX Game Creation & Publication Transaction
app.post('/api/creator/publish', requireAuth, rateLimit('creator_publish', 15, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const rawIdemKey = sanitizeString(req.body?.idempotencyKey, 80);
  if (!rawIdemKey || !/^[a-zA-Z0-9_-]{8,80}$/.test(rawIdemKey)) {
    res.status(400).json({ error: 'Missing or invalid transaction idempotency key.' });
    return;
  }
  const scopedIdemKey = `${user.id}:${rawIdemKey}`;

  const titleMod = moderateText(sanitizeString(req.body?.title, 60), 'strict');
  const descMod = moderateText(sanitizeString(req.body?.description, 400), 'strict');
  if (titleMod.clean.length < 3) {
    res.status(400).json({ error: 'Game title must be at least 3 characters.' });
    return;
  }

  const blueprint = validateGameBlueprint(req.body?.blueprint);
  const category = sanitizeCategory(req.body?.category);
  const thumbnailUrl = validateThumbnailUrl(req.body?.thumbnail_url, blueprint);
  const { instructions, controls_hint } = buildDefaultInstructions(blueprint);
  const customInstructions = moderateText(sanitizeString(req.body?.instructions, 320), 'strict').clean || instructions;
  const draftGameId = req.body?.gameId ? sanitizeString(req.body.gameId, 64) : null;
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Idempotency check — never deduct NEX twice for the same publish confirmation
    const alreadyProcessed = db
      .prepare('SELECT game_id, credits_after FROM publish_idempotency WHERE idempotency_key = ?')
      .get(scopedIdemKey) as { game_id: string; credits_after: number } | undefined;

    if (alreadyProcessed) {
      db.exec('COMMIT');
      const existingGame = db.prepare('SELECT * FROM games WHERE id = ?').get(alreadyProcessed.game_id) as
        | Record<string, unknown>
        | undefined;
      const freshUser = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as { credits: number };
      res.json({
        ok: true,
        duplicate: true,
        game: existingGame ? formatGameRow(existingGame, getUserFavSet(user.id)) : null,
        credits: freshUser.credits,
        deducted: 0,
      });
      return;
    }

    // 2. Verify user has at least 500 NEX BEFORE creating/publishing
    const wallet = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as
      | { credits: number }
      | undefined;

    if (!wallet || wallet.credits < PUBLISH_COST_NEX) {
      db.exec('ROLLBACK');
      res.status(400).json({
        error: `Insufficient NEX balance. Publishing costs ${PUBLISH_COST_NEX} NEX and you have ${wallet?.credits ?? 0} NEX.`,
      });
      return;
    }

    // 3. Create or publish the game row FIRST (never deduct NEX before creation succeeds)
    let targetGameId = '';
    if (draftGameId) {
      const existingDraft = db
        .prepare('SELECT id, creator_id, is_published, is_official FROM games WHERE id = ?')
        .get(draftGameId) as
        | { id: string; creator_id: string; is_published: number; is_official: number }
        | undefined;

      if (!existingDraft || existingDraft.creator_id !== user.id || existingDraft.is_official) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Draft game not found.' });
        return;
      }
      if (existingDraft.is_published === 1) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'This game is already published. Use Save Changes instead.' });
        return;
      }

      targetGameId = existingDraft.id;
      const updateGameRes = db
        .prepare(
          `UPDATE games SET
             title = ?, description = ?, instructions = ?, controls_hint = ?,
             category = ?, thumbnail_url = ?, blueprint_json = ?,
             is_published = 1, updated_at = ?
           WHERE id = ? AND creator_id = ? AND is_published = 0`
        )
        .run(
          titleMod.clean,
          descMod.clean || `Custom ${category} arcade game built by ${user.username}.`,
          customInstructions,
          controls_hint,
          category,
          thumbnailUrl,
          JSON.stringify(blueprint),
          now,
          targetGameId,
          user.id
        );

      if (updateGameRes.changes !== 1) {
        throw new Error('Failed to publish draft game');
      }
    } else {
      targetGameId = `game_${crypto.randomUUID().slice(0, 10)}`;
      const slug = `user-${crypto.randomUUID().slice(0, 8)}`;
      const insertGameRes = db
        .prepare(
          `INSERT INTO games (
             id, slug, creator_id, creator_name, title, description, instructions, controls_hint,
             category, thumbnail_url, blueprint_json, is_official, is_featured, featured_rank,
             is_published, plays_count, likes_count, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 90, 1, 0, 0, ?, ?)`
        )
        .run(
          targetGameId,
          slug,
          user.id,
          user.username,
          titleMod.clean,
          descMod.clean || `Custom ${category} arcade game built by ${user.username}.`,
          customInstructions,
          controls_hint,
          category,
          thumbnailUrl,
          JSON.stringify(blueprint),
          now,
          now
        );

      if (insertGameRes.changes !== 1) {
        throw new Error('Failed to insert published game');
      }
    }

    // 4. Deduct exactly 500 NEX only AFTER game creation/publication succeeded
    const debitRes = db
      .prepare('UPDATE users SET credits = credits - ? WHERE id = ? AND credits >= ?')
      .run(PUBLISH_COST_NEX, user.id, PUBLISH_COST_NEX);

    if (debitRes.changes !== 1) {
      throw new Error('Balance verification failed during NEX deduction');
    }

    const updatedWallet = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as {
      credits: number;
    };

    // 5. Record immutable ledger transaction & idempotency marker
    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
       VALUES (?, ?, ?, 'game_publish', ?, ?, ?, ?)`
    ).run(
      `tx_${crypto.randomUUID().slice(0, 12)}`,
      user.id,
      -PUBLISH_COST_NEX,
      `Published "${titleMod.clean}" to NEXUS Arcade`,
      targetGameId,
      updatedWallet.credits,
      now
    );

    db.prepare(
      `INSERT INTO publish_idempotency (idempotency_key, user_id, game_id, credits_after, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(scopedIdemKey, user.id, targetGameId, updatedWallet.credits, now);

    db.exec('COMMIT');

    const publishedRow = db.prepare('SELECT * FROM games WHERE id = ?').get(targetGameId) as Record<string, unknown>;
    res.status(201).json({
      ok: true,
      duplicate: false,
      game: formatGameRow(publishedRow, getUserFavSet(user.id)),
      credits: updatedWallet.credits,
      deducted: PUBLISH_COST_NEX,
    });
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    const msg = err instanceof Error ? err.message : 'Game publication failed.';
    res.status(500).json({ error: `${msg} No NEX was deducted.` });
  }
});

// ---------------- NEX WALLET & TRANSACTIONS ----------------

app.get('/api/wallet', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const userRow = db
    .prepare('SELECT credits, creator_earnings, last_daily_bonus_at FROM users WHERE id = ?')
    .get(user.id) as { credits: number; creator_earnings: number; last_daily_bonus_at: string | null };

  const transactions = db
    .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
    .all(user.id);

  const lastClaimMs = userRow.last_daily_bonus_at ? Date.parse(userRow.last_daily_bonus_at) : 0;
  const canClaimDaily = !lastClaimMs || Date.now() - lastClaimMs >= 24 * 60 * 60 * 1000;
  const nextDailyAt = lastClaimMs ? new Date(lastClaimMs + 24 * 60 * 60 * 1000).toISOString() : null;

  res.json({
    credits: Number(userRow.credits),
    creator_earnings: Number(userRow.creator_earnings),
    publishCost: PUBLISH_COST_NEX,
    canClaimDaily,
    nextDailyAt,
    transactions,
  });
});

app.post('/api/wallet/daily-bonus', requireAuth, rateLimit('daily_bonus', 10, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const DAILY_AMOUNT = 150;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare('SELECT credits, last_daily_bonus_at FROM users WHERE id = ?')
      .get(user.id) as { credits: number; last_daily_bonus_at: string | null };
    const lastMs = row.last_daily_bonus_at ? Date.parse(row.last_daily_bonus_at) : 0;
    if (lastMs && nowMs - lastMs < 24 * 60 * 60 * 1000) {
      db.exec('ROLLBACK');
      res.status(429).json({ error: 'Daily NEX reward already claimed. Come back tomorrow!' });
      return;
    }

    db.prepare('UPDATE users SET credits = credits + ?, last_daily_bonus_at = ? WHERE id = ?').run(
      DAILY_AMOUNT,
      nowIso,
      user.id
    );
    const updated = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as { credits: number };
    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
       VALUES (?, ?, ?, 'daily_bonus', 'Daily Arcade Check-in Bonus', NULL, ?, ?)`
    ).run(`tx_${crypto.randomUUID().slice(0, 12)}`, user.id, DAILY_AMOUNT, updated.credits, nowIso);
    db.exec('COMMIT');

    res.json({ ok: true, awarded: DAILY_AMOUNT, credits: updated.credits });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Could not claim daily bonus.' });
  }
});

// ---------------- UNIVERSAL FRIEND SYSTEM & MULTIPLAYER ROOMS ----------------

app.get('/api/friends', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;

  const friendRows = db
    .prepare(
      `SELECT u.id, u.username, u.bio, u.skill_rating, u.activity_visibility, u.allow_invites
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
       WHERE f.user_a = ? OR f.user_b = ?
       ORDER BY u.username ASC`
    )
    .all(user.id, user.id, user.id) as Array<Record<string, unknown>>;

  const friends = friendRows
    .filter((r) => !isBlockedEitherWay(user.id, String(r.id)))
    .map((r) => {
      const fid = String(r.id);
      const presence = getUserPresence(fid);
      const vis = String(r.activity_visibility || 'friends');
      const canShowActivity = vis !== 'nobody';
      return {
        id: fid,
        username: String(r.username),
        bio: String(r.bio || ''),
        skill_rating: Number(r.skill_rating ?? 1000),
        online: presence.online,
        current_game_id: canShowActivity ? presence.currentGameId : null,
        current_game_title: canShowActivity ? presence.currentGameTitle : null,
        room_code: canShowActivity ? presence.roomCode : null,
        allow_invites: Boolean(r.allow_invites),
      };
    });

  const incomingRequests = db
    .prepare(
      `SELECT fr.id, fr.sender_id AS user_id, u.username, u.skill_rating, fr.created_at
       FROM friend_requests fr
       JOIN users u ON u.id = fr.sender_id
       WHERE fr.receiver_id = ? AND fr.status = 'pending'
       ORDER BY fr.created_at DESC`
    )
    .all(user.id);

  const outgoingRequests = db
    .prepare(
      `SELECT fr.id, fr.receiver_id AS user_id, u.username, u.skill_rating, fr.created_at
       FROM friend_requests fr
       JOIN users u ON u.id = fr.receiver_id
       WHERE fr.sender_id = ? AND fr.status = 'pending'
       ORDER BY fr.created_at DESC`
    )
    .all(user.id);

  const blockedUsers = db
    .prepare(
      `SELECT b.blocked_id AS id, u.username, b.created_at
       FROM blocked_users b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ?
       ORDER BY b.created_at DESC`
    )
    .all(user.id);

  const recentRows = db
    .prepare(
      `SELECT ro.opponent_id, u.username, ro.game_id, ro.game_title, ro.result, ro.last_played_at
       FROM recent_opponents ro
       JOIN users u ON u.id = ro.opponent_id
       WHERE ro.user_id = ?
       ORDER BY ro.last_played_at DESC
       LIMIT 20`
    )
    .all(user.id) as Array<Record<string, unknown>>;

  const recentOpponents = recentRows
    .filter((r) => !isBlockedEitherWay(user.id, String(r.opponent_id)))
    .map((r) => {
      const oppId = String(r.opponent_id);
      return {
        opponent_id: oppId,
        username: String(r.username),
        game_id: String(r.game_id),
        game_title: String(r.game_title),
        result: String(r.result),
        last_played_at: String(r.last_played_at),
        online: getUserPresence(oppId).online,
        is_friend: areFriends(user.id, oppId),
      };
    });

  const achievements = db
    .prepare('SELECT code, title, unlocked_at FROM achievements WHERE user_id = ? ORDER BY unlocked_at DESC')
    .all(user.id);

  res.json({
    friends,
    incomingRequests,
    outgoingRequests,
    blockedUsers,
    recentOpponents,
    achievements,
  });
});

app.get('/api/friends/search', requireAuth, rateLimit('friend_search', 40, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const q = sanitizeString(req.query.q, 24);
  if (q.length < 2) {
    res.json({ results: [] });
    return;
  }

  const rows = db
    .prepare(
      `SELECT id, username, bio, skill_rating
       FROM users
       WHERE id != ? AND id != 'usr_nexus_dev' AND username LIKE ?
       ORDER BY username ASC
       LIMIT 15`
    )
    .all(user.id, `%${q}%`) as Array<Record<string, unknown>>;

  const results = rows
    .filter((r) => !isBlockedEitherWay(user.id, String(r.id)))
    .map((r) => {
      const targetId = String(r.id);
      const isFriend = areFriends(user.id, targetId);
      const outReq = db
        .prepare("SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
        .get(user.id, targetId) as { id: string } | undefined;
      const inReq = db
        .prepare("SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
        .get(targetId, user.id) as { id: string } | undefined;

      return {
        id: targetId,
        username: String(r.username),
        bio: String(r.bio || ''),
        skill_rating: Number(r.skill_rating ?? 1000),
        online: getUserPresence(targetId).online,
        relationship: isFriend
          ? 'friend'
          : outReq
            ? 'outgoing'
            : inReq
              ? 'incoming'
              : 'none',
        requestId: outReq?.id || inReq?.id || null,
      };
    });

  res.json({ results });
});

app.post('/api/friends/request', requireAuth, rateLimit('friend_req', 30, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const targetUserId = sanitizeString(req.body?.targetUserId, 64);
  const username = sanitizeString(req.body?.username, 24);

  const target = (targetUserId
    ? db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetUserId)
    : db.prepare('SELECT id, username FROM users WHERE username = ?').get(username)) as
    | { id: string; username: string }
    | undefined;

  if (!target || target.id === user.id || target.id === 'usr_nexus_dev') {
    res.status(404).json({ error: 'Player not found.' });
    return;
  }
  if (isBlockedEitherWay(user.id, target.id)) {
    res.status(403).json({ error: 'Cannot send friend request to this user.' });
    return;
  }
  if (areFriends(user.id, target.id)) {
    res.status(409).json({ error: 'You are already friends.' });
    return;
  }

  // If target already sent us a request, accept automatically!
  const reverse = db
    .prepare("SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
    .get(target.id, user.id) as { id: string } | undefined;

  const now = new Date().toISOString();
  if (reverse) {
    const [a, b] = user.id < target.id ? [user.id, target.id] : [target.id, user.id];
    db.prepare('INSERT OR IGNORE INTO friendships (user_a, user_b, created_at) VALUES (?, ?, ?)').run(a, b, now);
    db.prepare('DELETE FROM friend_requests WHERE id = ?').run(reverse.id);
    sendToUser(target.id, { type: 'friend:accepted', byUserId: user.id, byUsername: user.username });
    res.json({ ok: true, autoAccepted: true });
    return;
  }

  const reqId = `fr_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(
    `INSERT INTO friend_requests (id, sender_id, receiver_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'pending', ?, ?)
     ON CONFLICT(sender_id, receiver_id) DO UPDATE SET status = 'pending', updated_at = excluded.updated_at`
  ).run(reqId, user.id, target.id, now, now);

  sendToUser(target.id, {
    type: 'friend:request_received',
    fromUserId: user.id,
    fromUsername: user.username,
  });

  res.status(201).json({ ok: true, requestId: reqId });
});

app.post('/api/friends/respond', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const requestId = sanitizeString(req.body?.requestId, 64);
  const action = String(req.body?.action || '');
  if (!requestId || !['accept', 'reject'].includes(action)) {
    res.status(400).json({ error: 'Invalid friend response.' });
    return;
  }

  const fr = db
    .prepare("SELECT * FROM friend_requests WHERE id = ? AND receiver_id = ? AND status = 'pending'")
    .get(requestId, user.id) as { id: string; sender_id: string } | undefined;

  if (!fr) {
    res.status(404).json({ error: 'Friend request not found.' });
    return;
  }

  if (action === 'accept') {
    const now = new Date().toISOString();
    const [a, b] = user.id < fr.sender_id ? [user.id, fr.sender_id] : [fr.sender_id, user.id];
    db.prepare('INSERT OR IGNORE INTO friendships (user_a, user_b, created_at) VALUES (?, ?, ?)').run(a, b, now);
    db.prepare('DELETE FROM friend_requests WHERE id = ?').run(fr.id);
    unlockAchievement(user.id, 'first_friend', 'Social Connector');
    unlockAchievement(fr.sender_id, 'first_friend', 'Social Connector');
    sendToUser(fr.sender_id, {
      type: 'friend:accepted',
      byUserId: user.id,
      byUsername: user.username,
    });
    res.json({ ok: true, accepted: true });
  } else {
    db.prepare('DELETE FROM friend_requests WHERE id = ?').run(fr.id);
    res.json({ ok: true, accepted: false });
  }
});

app.delete('/api/friends/request/:id', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const reqId = sanitizeString(req.params.id, 64);
  db.prepare('DELETE FROM friend_requests WHERE id = ? AND sender_id = ?').run(reqId, user.id);
  res.json({ ok: true });
});

app.delete('/api/friends/:friendId', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const fid = sanitizeString(req.params.friendId, 64);
  const [a, b] = user.id < fid ? [user.id, fid] : [fid, user.id];
  db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b);
  res.json({ ok: true });
});

app.post('/api/friends/block', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const targetUserId = sanitizeString(req.body?.targetUserId, 64);
  if (!targetUserId || targetUserId === user.id) {
    res.status(400).json({ error: 'Invalid user to block.' });
    return;
  }
  const [a, b] = user.id < targetUserId ? [user.id, targetUserId] : [targetUserId, user.id];
  db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b);
  db.prepare(
    'DELETE FROM friend_requests WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)'
  ).run(user.id, targetUserId, targetUserId, user.id);
  db.prepare('INSERT OR IGNORE INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(
    user.id,
    targetUserId,
    new Date().toISOString()
  );
  res.json({ ok: true });
});

app.delete('/api/friends/block/:targetId', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const targetId = sanitizeString(req.params.targetId, 64);
  db.prepare('DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?').run(user.id, targetId);
  res.json({ ok: true });
});

app.get('/api/multiplayer/public-rooms/:gameId', (req, res) => {
  const gameId = sanitizeString(req.params.gameId, 64);
  res.json({ rooms: getPublicRoomsForGame(gameId) });
});

// ---------------- SERVER & VITE BOOTSTRAP ----------------

async function start() {
  const server = http.createServer(app);
  const pongWss = setupPingPongRelay();
  const nexusWss = setupMultiplayerHub();

  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      pathname = '/';
    }
    if (pathname === '/ws/nexus') {
      nexusWss.handleUpgrade(req, socket, head, (ws) => {
        nexusWss.emit('connection', ws, req);
      });
    } else if (pathname === '/ws/pong') {
      pongWss.handleUpgrade(req, socket, head, (ws) => {
        pongWss.emit('connection', ws, req);
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const PORT = 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXUS Arcade platform running at http://0.0.0.0:${PORT}`);
  });
}

start();
