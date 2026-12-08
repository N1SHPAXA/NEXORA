import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import 'dotenv/config';
import { createServer as createViteServer } from 'vite';
import { initializeApp as initFirebaseAdmin, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth, type Auth as AdminAuth } from 'firebase-admin/auth';
import { db, DEFAULT_AVATAR_CONFIG } from './server/db.ts';
import { seedDatabase } from './server/seed.ts';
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
import {
  setupMultiplayerWebSocket,
  getActiveServersForGame,
  getPlayerCountsByGame,
  getOnlineUserPresence,
} from './server/multiplayer.ts';
import type { AvatarConfig, WorldSceneConfig } from './src/types.ts';

seedDatabase();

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

function extractFirebaseProjectId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  const consoleMatch = trimmed.match(/console\.firebase\.google\.com\/project\/([a-z0-9-]{4,64})/i);
  if (consoleMatch) return consoleMatch[1].toLowerCase();
  const domainMatch = trimmed.match(/^https?:\/\/([a-z0-9-]{4,64})\.(?:firebaseapp\.com|web\.app)/i);
  if (domainMatch) return domainMatch[1].toLowerCase();
  const bareDomainMatch = trimmed.match(/^([a-z0-9-]{4,64})\.(?:firebaseapp\.com|web\.app)$/i);
  if (bareDomainMatch) return bareDomainMatch[1].toLowerCase();
  const bareId = trimmed.toLowerCase();
  return /^[a-z0-9-]{4,64}$/.test(bareId) ? bareId : null;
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
      // Fall through to check registered trusted external Firebase projects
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
app.use(express.json({ limit: '1mb' }));

// Parse cookies without external dependency
function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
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

interface AuthedRequest extends express.Request {
  user?: {
    id: string;
    username: string;
    email: string;
    bio: string;
    credits: number;
    creator_earnings: number;
    avatar_config: AvatarConfig;
    privacy_level: 'public' | 'friends' | 'private';
    chat_filter: 'strict' | 'standard';
    age_mode: 'under13' | '13plus';
    firebase_uid?: string | null;
    created_at: string;
  };
  sessionToken?: string;
}

function extractUser(req: AuthedRequest) {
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
      `SELECT u.* , s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row || Number(row.expires_at) < Date.now()) {
    return null;
  }

  let avatarCfg = DEFAULT_AVATAR_CONFIG;
  try {
    avatarCfg = JSON.parse(String(row.avatar_config));
  } catch {
    avatarCfg = DEFAULT_AVATAR_CONFIG;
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
      avatar_config: avatarCfg,
      privacy_level: (row.privacy_level as 'public' | 'friends' | 'private') || 'public',
      chat_filter: (row.chat_filter as 'strict' | 'standard') || 'strict',
      age_mode: (row.age_mode as 'under13' | '13plus') || '13plus',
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
  // CSRF check for cookie-authenticated mutations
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
    res.status(401).json({ error: 'Authentication required' });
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
  const ageMode = req.body?.ageMode === 'under13' ? 'under13' : '13plus';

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
    res.status(400).json({ error: 'Username violates NEXUS community safety guidelines.' });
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
  const chatFilter = ageMode === 'under13' ? 'strict' : 'strict';
  const startingCredits = 500;

  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, bio, credits, creator_earnings, avatar_config, privacy_level, chat_filter, age_mode, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'public', ?, ?, ?)`
  ).run(
    userId,
    username,
    email,
    pwHash,
    'NEXUS Explorer & Builder',
    startingCredits,
    JSON.stringify(DEFAULT_AVATAR_CONFIG),
    chatFilter,
    ageMode,
    now
  );

  db.prepare(
    `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
     VALUES (?, ?, ?, 'signup_bonus', 'Welcome to NEXUS — Starter Credit Grant', NULL, ?)`
  ).run(`tx_${crypto.randomUUID().slice(0, 12)}`, userId, startingCredits, now);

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
      bio: 'NEXUS Explorer & Builder',
      credits: startingCredits,
      creator_earnings: 0,
      avatar_config: DEFAULT_AVATAR_CONFIG,
      privacy_level: 'public',
      chat_filter: chatFilter,
      age_mode: ageMode,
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
      avatar_config: JSON.parse(String(row.avatar_config)),
      privacy_level: row.privacy_level,
      chat_filter: row.chat_filter,
      age_mode: row.age_mode,
      firebase_uid: row.firebase_uid ? String(row.firebase_uid) : null,
      created_at: String(row.created_at),
    },
  });
});

app.use('/api/auth/firebase', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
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

  // If already logged into NEXUS, link Firebase identity to existing NEXUS account
  let row: Record<string, unknown> | undefined;
  if (req.user) {
    const conflict = db
      .prepare('SELECT user_id FROM linked_firebase_identities WHERE project_id = ? AND firebase_uid = ? AND user_id != ?')
      .get(verifiedProjectId, fbUid, req.user.id);
    if (conflict) {
      res.status(409).json({ error: 'This Firebase account is already linked to another NEXUS user.' });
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
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'public', 'strict', '13plus', ?, ?)`
    ).run(
      userId,
      candidateName,
      email,
      randomSecret,
      `Firebase-Linked NEXUS Explorer (${verifiedProjectId})`,
      startingCredits,
      JSON.stringify(DEFAULT_AVATAR_CONFIG),
      verifiedProjectId === firebasePublicConfig?.projectId ? fbUid : null,
      now
    );

    db.prepare(
      `INSERT INTO linked_firebase_identities (project_id, firebase_uid, user_id, email, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(verifiedProjectId, fbUid, userId, email, now);

    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
       VALUES (?, ?, ?, 'signup_bonus', 'Welcome to NEXUS — Firebase Starter Grant', NULL, ?)`
    ).run(`tx_${crypto.randomUUID().slice(0, 12)}`, userId, startingCredits, now);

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
    linkedProjectId: verifiedProjectId,
    user: {
      id: userId,
      username: String(row.username),
      email: String(row.email),
      bio: String(row.bio || ''),
      credits: Number(row.credits),
      creator_earnings: Number(row.creator_earnings),
      avatar_config: JSON.parse(String(row.avatar_config)),
      privacy_level: row.privacy_level,
      chat_filter: row.chat_filter,
      age_mode: row.age_mode,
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
  if (!req.user) {
    res.json({ user: null });
    return;
  }
  res.json({ user: req.user });
});

app.patch('/api/auth/settings', requireAuth, rateLimit('settings', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const bioRaw = sanitizeString(req.body?.bio, 240);
  const { clean: bio } = moderateText(bioRaw, 'strict');
  const privacy = ['public', 'friends', 'private'].includes(req.body?.privacy_level)
    ? req.body.privacy_level
    : user.privacy_level;
  const ageMode = req.body?.age_mode === 'under13' ? 'under13' : user.age_mode;
  const chatFilter =
    ageMode === 'under13'
      ? 'strict'
      : req.body?.chat_filter === 'standard'
        ? 'standard'
        : 'strict';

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
    if (newPw.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(newPw),
      user.id
    );
  }

  db.prepare(
    'UPDATE users SET bio = ?, privacy_level = ?, chat_filter = ?, age_mode = ? WHERE id = ?'
  ).run(bio, privacy, chatFilter, ageMode, user.id);

  res.json({
    user: {
      ...user,
      bio,
      privacy_level: privacy,
      chat_filter: chatFilter,
      age_mode: ageMode,
    },
  });
});

// ---------------- 3D AVATAR SYSTEM ----------------

const FREE_HAIRS = ['spiky', 'bob', 'mohawk', 'ponytail'];
const FREE_SHIRTS = ['tactical', 'hoodie', 'racing', 'explorer'];
const FREE_ACCESSORIES = ['none', 'backpack'];

app.put('/api/avatar', requireAuth, rateLimit('avatar_save', 30, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const cfg = req.body?.avatar_config || {};

  // Check owned marketplace asset keys for premium unlocks
  const ownedRows = db
    .prepare(
      `SELECT m.asset_key FROM inventory i
       JOIN marketplace_items m ON m.id = i.item_id
       WHERE i.user_id = ?`
    )
    .all(user.id) as Array<{ asset_key: string }>;
  const ownedKeys = new Set(ownedRows.map((r) => r.asset_key));

  const hairStyle = String(cfg.hairStyle || 'spiky');
  if (!FREE_HAIRS.includes(hairStyle) && !ownedKeys.has(hairStyle)) {
    res.status(403).json({ error: `Unlock '${hairStyle}' in the Marketplace before equipping.` });
    return;
  }

  const shirtStyle = String(cfg.shirtStyle || 'tactical');
  if (!FREE_SHIRTS.includes(shirtStyle) && !ownedKeys.has(shirtStyle)) {
    res.status(403).json({ error: `Unlock '${shirtStyle}' outfit in the Marketplace before equipping.` });
    return;
  }

  const accessory = String(cfg.accessory || 'none');
  if (!FREE_ACCESSORIES.includes(accessory) && !ownedKeys.has(accessory)) {
    res.status(403).json({ error: `Unlock '${accessory}' in the Marketplace before equipping.` });
    return;
  }

  const validated: AvatarConfig = {
    skinTone: isValidHexColor(cfg.skinTone) ? cfg.skinTone : user.avatar_config.skinTone,
    hairStyle: hairStyle as AvatarConfig['hairStyle'],
    hairColor: isValidHexColor(cfg.hairColor) ? cfg.hairColor : user.avatar_config.hairColor,
    torsoColor: isValidHexColor(cfg.torsoColor) ? cfg.torsoColor : user.avatar_config.torsoColor,
    shirtStyle: shirtStyle as AvatarConfig['shirtStyle'],
    legsColor: isValidHexColor(cfg.legsColor) ? cfg.legsColor : user.avatar_config.legsColor,
    shoeColor: isValidHexColor(cfg.shoeColor) ? cfg.shoeColor : user.avatar_config.shoeColor,
    accessory: accessory as AvatarConfig['accessory'],
  };

  db.prepare('UPDATE users SET avatar_config = ? WHERE id = ?').run(
    JSON.stringify(validated),
    user.id
  );

  res.json({ avatar_config: validated });
});

// ---------------- GAMES DISCOVERY & STUDIO ----------------

function formatGameRow(row: Record<string, unknown>, liveCounts: Record<string, { active: number; servers: number }>) {
  const id = String(row.id);
  const live = liveCounts[id] || { active: 0, servers: 0 };
  return {
    id,
    creator_id: String(row.creator_id),
    creator_name: String(row.creator_name),
    title: String(row.title),
    description: String(row.description),
    category: String(row.category),
    thumbnail_url: String(row.thumbnail_url),
    scene_config: JSON.parse(String(row.scene_config)),
    plays_count: Number(row.plays_count),
    likes_count: Number(row.likes_count),
    active_players: live.active,
    server_count: live.servers,
    is_published: Boolean(row.is_published),
    featured_rank: Number(row.featured_rank),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

app.get('/api/games', (req: AuthedRequest, res) => {
  const search = sanitizeString(req.query.q, 64).toLowerCase();
  const category = sanitizeString(req.query.category, 32);
  const mine = req.query.mine === 'true';

  const liveCounts = getPlayerCountsByGame();

  let rows: Array<Record<string, unknown>>;
  if (mine && req.user) {
    rows = db
      .prepare('SELECT * FROM games WHERE creator_id = ? ORDER BY updated_at DESC')
      .all(req.user.id) as Array<Record<string, unknown>>;
  } else {
    rows = db
      .prepare('SELECT * FROM games WHERE is_published = 1 ORDER BY featured_rank ASC, plays_count DESC')
      .all() as Array<Record<string, unknown>>;
  }

  let games = rows.map((r) => formatGameRow(r, liveCounts));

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
      .prepare('SELECT game_id FROM recent_plays WHERE user_id = ? ORDER BY last_played_at DESC LIMIT 8')
      .all(req.user.id) as Array<{ game_id: string }>;
    recentIds = recRows.map((r) => r.game_id);
  }

  res.json({ games, recentIds });
});

app.get('/api/games/:id', (req: AuthedRequest, res) => {
  const gameId = sanitizeString(req.params.id, 64);
  const row = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId) as
    | Record<string, unknown>
    | undefined;

  if (!row || (!row.is_published && row.creator_id !== req.user?.id)) {
    res.status(404).json({ error: 'World not found.' });
    return;
  }

  const liveCounts = getPlayerCountsByGame();
  const game = formatGameRow(row, liveCounts);
  const servers = getActiveServersForGame(gameId);
  const passes = db
    .prepare('SELECT * FROM marketplace_items WHERE game_id = ?')
    .all(gameId) as Array<Record<string, unknown>>;

  const leaderboard = db
    .prepare(
      `SELECT gp.user_id, u.username, gp.score, gp.best_time_ms
       FROM game_progress gp
       JOIN users u ON u.id = gp.user_id
       WHERE gp.game_id = ?
       ORDER BY gp.score DESC, COALESCE(gp.best_time_ms, 99999999) ASC
       LIMIT 10`
    )
    .all(gameId);

  let liked = false;
  if (req.user) {
    liked = Boolean(
      db
        .prepare('SELECT 1 FROM game_likes WHERE user_id = ? AND game_id = ?')
        .get(req.user.id, gameId)
    );
  }

  res.json({ game, servers, passes, leaderboard, liked });
});

function validateSceneConfig(raw: unknown): WorldSceneConfig {
  const cfg = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const validCategories = [
    'Open World',
    'Obby',
    'Racing',
    'Survival',
    'Simulator',
    'Battle Arena',
    'Roleplay',
    'Tycoon',
  ];
  const mode = validCategories.includes(String(cfg.mode))
    ? (String(cfg.mode) as WorldSceneConfig['mode'])
    : 'Open World';
  const validGrounds = ['grass', 'asphalt', 'grid', 'sand', 'sky_void'];
  const groundType = validGrounds.includes(String(cfg.groundType))
    ? (String(cfg.groundType) as WorldSceneConfig['groundType'])
    : 'grid';

  const spawnRaw = Array.isArray(cfg.spawnPoint) ? cfg.spawnPoint : [0, 1.5, 0];
  const spawnPoint: [number, number, number] = [
    clampNum(spawnRaw[0], -100, 100, 0),
    clampNum(spawnRaw[1], 0, 100, 1.5),
    clampNum(spawnRaw[2], -100, 100, 0),
  ];

  const validTypes = [
    'platform',
    'ramp',
    'cube',
    'pillar',
    'tree',
    'crystal',
    'checkpoint',
    'goal',
    'hazard',
    'moving_platform',
    'lamp',
    'crate',
    'building',
  ];
  const validMats = ['matte', 'metallic', 'neon', 'glass'];
  const validPhys = ['solid', 'passthrough', 'hazard', 'moving'];

  const rawObjects = Array.isArray(cfg.objects) ? cfg.objects.slice(0, 180) : [];
  const objects = rawObjects.map((o: Record<string, unknown>, idx: number) => {
    const pos = Array.isArray(o.position) ? o.position : [0, 0, 0];
    const rot = Array.isArray(o.rotation) ? o.rotation : [0, 0, 0];
    const scl = Array.isArray(o.scale) ? o.scale : [2, 1, 2];
    return {
      id: sanitizeString(o.id, 32) || `obj_${idx}_${Date.now()}`,
      type: (validTypes.includes(String(o.type)) ? String(o.type) : 'platform') as WorldSceneConfig['objects'][number]['type'],
      name: sanitizeString(o.name, 40) || 'Part',
      position: [
        clampNum(pos[0], -150, 150, 0),
        clampNum(pos[1], -30, 150, 0),
        clampNum(pos[2], -150, 150, 0),
      ] as [number, number, number],
      rotation: [
        clampNum(rot[0], -Math.PI * 2, Math.PI * 2, 0),
        clampNum(rot[1], -Math.PI * 2, Math.PI * 2, 0),
        clampNum(rot[2], -Math.PI * 2, Math.PI * 2, 0),
      ] as [number, number, number],
      scale: [
        clampNum(scl[0], 0.2, 60, 2),
        clampNum(scl[1], 0.2, 60, 1),
        clampNum(scl[2], 0.2, 60, 2),
      ] as [number, number, number],
      color: isValidHexColor(o.color) ? o.color : '#334155',
      material: (validMats.includes(String(o.material)) ? String(o.material) : 'matte') as WorldSceneConfig['objects'][number]['material'],
      physics: (validPhys.includes(String(o.physics)) ? String(o.physics) : 'solid') as WorldSceneConfig['objects'][number]['physics'],
    };
  });

  const rulesRaw = (cfg.rules && typeof cfg.rules === 'object' ? cfg.rules : {}) as Record<string, unknown>;
  const validWins = ['explore', 'reach_goal', 'laps', 'survive', 'score', 'combat'];

  return {
    mode,
    skyColor: isValidHexColor(cfg.skyColor) ? cfg.skyColor : '#0F172A',
    fogColor: isValidHexColor(cfg.fogColor) ? cfg.fogColor : '#0F172A',
    fogDensity: clampNum(cfg.fogDensity, 0, 0.05, 0.01),
    groundType,
    gravity: clampNum(cfg.gravity, 5, 50, 24),
    moveSpeed: clampNum(cfg.moveSpeed, 4, 35, 9.5),
    jumpForce: clampNum(cfg.jumpForce, 4, 30, 11.5),
    spawnPoint,
    rules: {
      maxPlayers: clampNum(rulesRaw.maxPlayers, 2, 40, 20),
      winCondition: (validWins.includes(String(rulesRaw.winCondition)) ? String(rulesRaw.winCondition) : 'explore') as WorldSceneConfig['rules']['winCondition'],
      hazardDamage: clampNum(rulesRaw.hazardDamage, 0, 100, 25),
    },
    objects,
  };
}

app.post('/api/games', requireAuth, rateLimit('create_game', 15, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const titleMod = moderateText(sanitizeString(req.body?.title, 60), 'strict');
  const descMod = moderateText(sanitizeString(req.body?.description, 400), 'strict');

  if (titleMod.clean.length < 3) {
    res.status(400).json({ error: 'World title must be at least 3 characters.' });
    return;
  }

  const sceneConfig = validateSceneConfig(req.body?.scene_config);
  const category = sceneConfig.mode;
  const isPublished = req.body?.is_published !== false ? 1 : 0;
  const id = `game_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO games (id, creator_id, creator_name, title, description, category, thumbnail_url, scene_config, plays_count, likes_count, is_published, featured_rank, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 50, ?, ?)`
  ).run(
    id,
    user.id,
    user.username,
    titleMod.clean,
    descMod.clean || `A custom ${category} experience built in NEXUS Studio by ${user.username}.`,
    category,
    `procedural:${category.toLowerCase().replace(/\s+/g, '_')}`,
    JSON.stringify(sceneConfig),
    isPublished,
    now,
    now
  );

  const row = db.prepare('SELECT * FROM games WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({ game: formatGameRow(row, getPlayerCountsByGame()) });
});

app.put('/api/games/:id', requireAuth, rateLimit('update_game', 30, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const existing = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId) as
    | Record<string, unknown>
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (existing.creator_id !== user.id) {
    res.status(403).json({ error: 'You can only edit your own worlds.' });
    return;
  }

  const titleMod = moderateText(
    sanitizeString(req.body?.title || existing.title, 60),
    'strict'
  );
  const descMod = moderateText(
    sanitizeString(req.body?.description || existing.description, 400),
    'strict'
  );
  const sceneConfig = validateSceneConfig(req.body?.scene_config);
  const isPublished = req.body?.is_published !== undefined ? (req.body.is_published ? 1 : 0) : Number(existing.is_published);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE games SET title = ?, description = ?, category = ?, scene_config = ?, is_published = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    titleMod.clean,
    descMod.clean,
    sceneConfig.mode,
    JSON.stringify(sceneConfig),
    isPublished,
    now,
    gameId
  );

  const row = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId) as Record<string, unknown>;
  res.json({ game: formatGameRow(row, getPlayerCountsByGame()) });
});

app.post('/api/games/:id/like', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const existing = db
    .prepare('SELECT 1 FROM game_likes WHERE user_id = ? AND game_id = ?')
    .get(user.id, gameId);

  if (existing) {
    db.prepare('DELETE FROM game_likes WHERE user_id = ? AND game_id = ?').run(user.id, gameId);
    db.prepare('UPDATE games SET likes_count = MAX(0, likes_count - 1) WHERE id = ?').run(gameId);
    res.json({ liked: false });
  } else {
    db.prepare('INSERT INTO game_likes (user_id, game_id, created_at) VALUES (?, ?, ?)').run(
      user.id,
      gameId,
      new Date().toISOString()
    );
    db.prepare('UPDATE games SET likes_count = likes_count + 1 WHERE id = ?').run(gameId);
    res.json({ liked: true });
  }
});

app.post('/api/games/:id/play', (req: AuthedRequest, res) => {
  const gameId = sanitizeString(req.params.id, 64);
  db.prepare('UPDATE games SET plays_count = plays_count + 1 WHERE id = ?').run(gameId);
  if (req.user) {
    db.prepare(
      `INSERT INTO recent_plays (user_id, game_id, last_played_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, game_id) DO UPDATE SET last_played_at = excluded.last_played_at`
    ).run(req.user.id, gameId, new Date().toISOString());
  }
  res.json({ ok: true });
});

// Server-authoritative gameplay milestone & progress saving with anti-cheat cooldown
const lastRewardClaim = new Map<string, number>();

app.post('/api/games/:id/progress', requireAuth, rateLimit('progress', 25, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const scoreDelta = clampNum(req.body?.scoreDelta, 0, 500, 0);
  const timeMs = req.body?.timeMs ? clampNum(req.body.timeMs, 1000, 3_600_000, 999_999) : null;
  const tycoonCash = clampNum(req.body?.tycoonCash, 0, 10_000_000, 0);
  const claimReward = Boolean(req.body?.claimMilestoneReward);

  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT * FROM game_progress WHERE user_id = ? AND game_id = ?')
    .get(user.id, gameId) as Record<string, unknown> | undefined;

  const newScore = (existing ? Number(existing.score) : 0) + scoreDelta;
  const prevBest =
    existing?.best_time_ms !== null && existing?.best_time_ms !== undefined
      ? Number(existing.best_time_ms)
      : null;
  const bestTime: number | null =
    timeMs !== null
      ? prevBest !== null
        ? Math.min(prevBest, timeMs)
        : timeMs
      : prevBest;

  db.prepare(
    `INSERT INTO game_progress (user_id, game_id, score, best_time_ms, level_reached, tycoon_cash, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(user_id, game_id) DO UPDATE SET
       score = ?,
       best_time_ms = ?,
       tycoon_cash = MAX(tycoon_cash, ?),
       updated_at = ?`
  ).run(
    user.id,
    gameId,
    newScore,
    bestTime,
    tycoonCash,
    nowIso,
    newScore,
    bestTime,
    tycoonCash,
    nowIso
  );

  let awardedCredits = 0;
  if (claimReward) {
    const cooldownKey = `${user.id}:${gameId}`;
    const last = lastRewardClaim.get(cooldownKey) || 0;
    if (Date.now() - last >= 12_000) {
      lastRewardClaim.set(cooldownKey, Date.now());
      awardedCredits = 25; // Server-determined fixed reward, never client-controlled
      db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(
        awardedCredits,
        user.id
      );
      db.prepare(
        `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
         VALUES (?, ?, ?, 'gameplay_reward', 'World Milestone Completion Bonus', ?, ?)`
      ).run(`tx_${crypto.randomUUID().slice(0, 12)}`, user.id, awardedCredits, gameId, nowIso);
    }
  }

  if (awardedCredits > 0) {
    notifyWalletChange(user.id);
  }

  const updatedUser = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as {
    credits: number;
  };

  res.json({
    score: newScore,
    best_time_ms: bestTime,
    awardedCredits,
    credits: updatedUser.credits,
  });
});

app.get('/api/worlds/:id/memory', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const row = db
    .prepare('SELECT memory_json, updated_at FROM world_memory WHERE user_id = ? AND game_id = ?')
    .get(user.id, gameId) as { memory_json: string; updated_at: string } | undefined;

  if (!row) {
    res.json({
      memory: {
        discoveredIds: [],
        interactStates: {},
        eventsCompleted: 0,
      },
      updatedAt: null,
    });
    return;
  }

  try {
    res.json({ memory: JSON.parse(row.memory_json), updatedAt: row.updated_at });
  } catch {
    res.json({
      memory: { discoveredIds: [], interactStates: {}, eventsCompleted: 0 },
      updatedAt: row.updated_at,
    });
  }
});

app.put('/api/worlds/:id/memory', requireAuth, rateLimit('world_memory', 30, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const gameId = sanitizeString(req.params.id, 64);
  const gameExists = db.prepare('SELECT id FROM games WHERE id = ?').get(gameId);
  if (!gameExists) {
    res.status(404).json({ error: 'World not found' });
    return;
  }

  const rawMem = req.body?.memory && typeof req.body.memory === 'object' ? req.body.memory : {};
  const discoveredIds = Array.isArray(rawMem.discoveredIds)
    ? rawMem.discoveredIds.slice(0, 64).map((x: unknown) => sanitizeString(x, 64)).filter(Boolean)
    : [];
  const rawStates =
    rawMem.interactStates && typeof rawMem.interactStates === 'object' ? rawMem.interactStates : {};
  const interactStates: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(rawStates).slice(0, 48)) {
    const cleanKey = sanitizeString(k, 64);
    if (cleanKey) interactStates[cleanKey] = Boolean(v);
  }

  const validCameras = new Set(['third_person', 'over_shoulder', 'first_person', 'cinematic', 'high_angle']);
  const validQuality = new Set(['auto', 'high', 'performance']);

  const sanitized = {
    discoveredIds,
    interactStates,
    eventsCompleted: clampNum(rawMem.eventsCompleted, 0, 100000, 0),
    cameraMode: validCameras.has(String(rawMem.cameraMode)) ? String(rawMem.cameraMode) : undefined,
    fov: typeof rawMem.fov === 'number' ? clampNum(rawMem.fov, 45, 100, 60) : undefined,
    quality: validQuality.has(String(rawMem.quality)) ? String(rawMem.quality) : undefined,
    preferredWeather: rawMem.preferredWeather ? sanitizeString(rawMem.preferredWeather, 24) : undefined,
  };

  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO world_memory (user_id, game_id, memory_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, game_id) DO UPDATE SET
       memory_json = ?,
       updated_at = ?`
  ).run(user.id, gameId, JSON.stringify(sanitized), nowIso, JSON.stringify(sanitized), nowIso);

  res.json({ ok: true, memory: sanitized, updatedAt: nowIso });
});

// ---------------- MARKETPLACE & CREATOR ECONOMY ----------------

app.get('/api/marketplace', (req: AuthedRequest, res) => {
  const items = db
    .prepare('SELECT * FROM marketplace_items ORDER BY sales_count DESC, created_at DESC')
    .all() as Array<Record<string, unknown>>;

  const ownedSet = new Set<string>();
  if (req.user) {
    const owned = db
      .prepare('SELECT item_id FROM inventory WHERE user_id = ?')
      .all(req.user.id) as Array<{ item_id: string }>;
    for (const o of owned) ownedSet.add(o.item_id);
  }

  res.json({
    items: items.map((it) => ({
      ...it,
      owned: ownedSet.has(String(it.id)),
    })),
  });
});

app.post('/api/marketplace/buy', requireAuth, rateLimit('buy_item', 20, 60_000), (req: AuthedRequest, res) => {
  const buyer = req.user!;
  const itemId = sanitizeString(req.body?.itemId, 64);

  const item = db.prepare('SELECT * FROM marketplace_items WHERE id = ?').get(itemId) as
    | Record<string, unknown>
    | undefined;
  if (!item) {
    res.status(404).json({ error: 'Marketplace item not found.' });
    return;
  }

  const alreadyOwned = db
    .prepare('SELECT 1 FROM inventory WHERE user_id = ? AND item_id = ?')
    .get(buyer.id, itemId);
  if (alreadyOwned) {
    res.status(409).json({ error: 'You already own this item.' });
    return;
  }

  const price = Number(item.price);
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const freshBuyer = db.prepare('SELECT credits FROM users WHERE id = ?').get(buyer.id) as {
      credits: number;
    };
    if (freshBuyer.credits < price) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: 'Insufficient Nexus Credits.' });
      return;
    }

    db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?').run(price, buyer.id);

    const creatorId = String(item.creator_id);
    const creatorShare = Math.floor(price * 0.8);
    if (creatorId !== buyer.id && creatorShare > 0) {
      db.prepare(
        'UPDATE users SET credits = credits + ?, creator_earnings = creator_earnings + ? WHERE id = ?'
      ).run(creatorShare, creatorShare, creatorId);

      db.prepare(
        `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
         VALUES (?, ?, ?, 'creator_payout', ?, ?, ?)`
      ).run(
        `tx_${crypto.randomUUID().slice(0, 12)}`,
        creatorId,
        creatorShare,
        `Creator royalty for "${item.title}"`,
        itemId,
        now
      );
    }

    db.prepare('UPDATE marketplace_items SET sales_count = sales_count + 1 WHERE id = ?').run(
      itemId
    );
    db.prepare(
      'INSERT INTO inventory (id, user_id, item_id, purchased_at) VALUES (?, ?, ?, ?)'
    ).run(`inv_${crypto.randomUUID().slice(0, 12)}`, buyer.id, itemId, now);

    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `tx_${crypto.randomUUID().slice(0, 12)}`,
      buyer.id,
      -price,
      item.item_type === 'game_pass' ? 'pass_purchase' : 'purchase',
      `Purchased "${item.title}"`,
      itemId,
      now
    );

    db.exec('COMMIT');
    notifyWalletChange(buyer.id);
    if (creatorId !== buyer.id && creatorShare > 0) {
      notifyWalletChange(creatorId);
    }
    const updatedBuyer = db.prepare('SELECT credits FROM users WHERE id = ?').get(buyer.id) as {
      credits: number;
    };
    res.json({ ok: true, credits: updatedBuyer.credits, itemId });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Transaction failed.' });
  }
});

app.post('/api/marketplace/create', requireAuth, rateLimit('create_item', 10, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const titleMod = moderateText(sanitizeString(req.body?.title, 48), 'strict');
  const descMod = moderateText(sanitizeString(req.body?.description, 200), 'strict');
  const validTypes = ['hair', 'outfit', 'accessory', 'game_pass'];
  const itemType = validTypes.includes(req.body?.item_type) ? req.body.item_type : 'accessory';
  const price = Math.round(clampNum(req.body?.price, 25, 2500, 100));
  const colorHex = isValidHexColor(req.body?.color_hex) ? req.body.color_hex : '#06B6D4';
  const assetKey = sanitizeString(req.body?.asset_key, 32) || 'backpack';
  const gameId = req.body?.game_id ? sanitizeString(req.body.game_id, 64) : null;

  if (titleMod.clean.length < 3) {
    res.status(400).json({ error: 'Item title must be at least 3 characters.' });
    return;
  }

  const id = `item_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO marketplace_items (id, creator_id, creator_name, title, description, item_type, game_id, price, asset_key, color_hex, sales_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    user.id,
    user.username,
    titleMod.clean,
    descMod.clean || `Created by ${user.username}`,
    itemType,
    gameId,
    price,
    assetKey,
    colorHex,
    now
  );

  // Grant creator copy in inventory automatically
  db.prepare(
    'INSERT INTO inventory (id, user_id, item_id, purchased_at) VALUES (?, ?, ?, ?)'
  ).run(`inv_${crypto.randomUUID().slice(0, 12)}`, user.id, id, now);

  const created = db.prepare('SELECT * FROM marketplace_items WHERE id = ?').get(id);
  res.status(201).json({ item: { ...(created as object), owned: true } });
});

app.get('/api/economy/transactions', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user!.id);
  res.json({ transactions: rows });
});

// ---------------- CROSS-PLATFORM FIREBASE & NX TOKEN BRIDGE ----------------

function isSafeWebhookUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function authenticatePlatformKey(req: express.Request) {
  const key = String(req.headers['x-nexus-platform-key'] || '').trim();
  if (!key || key.length > 128) return null;
  const keyHash = hashToken(key);
  const platform = db
    .prepare("SELECT * FROM external_platforms WHERE api_key_hash = ? AND status = 'active'")
    .get(keyHash) as Record<string, unknown> | undefined;
  return platform || null;
}

async function dispatchPlatformWebhook(
  platform: Record<string, unknown>,
  event: string,
  payload: Record<string, unknown>
) {
  const url = String(platform.webhook_url || '');
  if (!isSafeWebhookUrl(url)) return;
  const body = JSON.stringify({ event, timestamp: new Date().toISOString(), data: payload });
  const sig = crypto
    .createHmac('sha256', String(platform.webhook_secret || ''))
    .update(body)
    .digest('hex');
  try {
    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Nexus-Signature': sig,
      },
      body,
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Non-blocking external webhook delivery
  }
}

const walletSubscribers = new Map<string, Set<express.Response>>();

function notifyWalletChange(userId: string) {
  const subs = walletSubscribers.get(userId);
  if (!subs || subs.size === 0) return;
  const row = db
    .prepare('SELECT id, username, credits, creator_earnings FROM users WHERE id = ?')
    .get(userId) as
    | { id: string; username: string; credits: number; creator_earnings: number }
    | undefined;
  if (!row) return;
  const payload = JSON.stringify({
    userId: row.id,
    username: row.username,
    credits: Number(row.credits),
    creatorEarnings: Number(row.creator_earnings),
    tokenSymbol: 'NX',
    updatedAt: new Date().toISOString(),
  });
  for (const clientRes of subs) {
    try {
      clientRes.write(`event: balance\ndata: ${payload}\n\n`);
    } catch {
      subs.delete(clientRes);
    }
  }
}

app.use('/api/bridge/v1', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Nexus-Platform-Key, X-Requested-With'
  );
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/api/bridge/v1/firebase-config', (_req, res) => {
  if (!firebasePublicConfig) {
    res.status(404).json({ error: 'Firebase has not been provisioned yet.' });
    return;
  }
  const trustedProjects = db
    .prepare("SELECT id, project_id, auth_domain, label, status, created_at FROM trusted_firebase_projects WHERE status = 'active' ORDER BY created_at DESC")
    .all();

  res.json({
    firebaseConfig: {
      projectId: firebasePublicConfig.projectId,
      appId: firebasePublicConfig.appId,
      apiKey: firebasePublicConfig.apiKey,
      authDomain: firebasePublicConfig.authDomain,
      firestoreDatabaseId: firebasePublicConfig.firestoreDatabaseId,
      storageBucket: firebasePublicConfig.storageBucket,
      messagingSenderId: firebasePublicConfig.messagingSenderId,
    },
    trustedExternalProjects: trustedProjects,
    firestoreCollections: {
      wallets: 'wallets/{uid}',
      walletEvents: 'wallets/{uid}/token_events/{eventId}',
      externalPlatforms: 'external_platforms/{platformId}',
      tokenBridges: 'token_bridges/{bridgeId}',
    },
    tokenSymbol: 'NX',
    restEndpoints: {
      authExchange: '/api/auth/firebase',
      balance: '/api/bridge/v1/balance',
      stream: '/api/bridge/v1/stream',
      transfer: '/api/bridge/v1/tokens/transfer',
      redeemVoucher: '/api/bridge/v1/vouchers/redeem',
    },
  });
});

app.get('/api/bridge/v1/stream', async (req: AuthedRequest, res) => {
  const platform = authenticatePlatformKey(req);
  let targetUserId: string | null = req.user ? req.user.id : null;

  const authHeader = req.headers.authorization;
  if (!targetUserId && authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const { decoded, projectId } = await verifyTrustedFirebaseToken(authHeader.slice(7).trim());
      const resolved = resolveUserByFirebaseIdentity(
        projectId,
        decoded.uid,
        decoded.email,
        Boolean(decoded.email_verified)
      );
      if (resolved) targetUserId = String(resolved.id);
    } catch {
      // ignore invalid bearer token
    }
  }

  if (!targetUserId && platform) {
    const qUserId = sanitizeString(req.query.userId, 64);
    const qFbUid = sanitizeString(req.query.firebaseUid, 128);
    if (qFbUid) {
      const row =
        (db.prepare('SELECT id FROM users WHERE firebase_uid = ?').get(qFbUid) as { id: string } | undefined) ||
        (db
          .prepare('SELECT user_id AS id FROM linked_firebase_identities WHERE firebase_uid = ? LIMIT 1')
          .get(qFbUid) as { id: string } | undefined);
      if (row) targetUserId = row.id;
    } else if (qUserId) {
      targetUserId = qUserId;
    } else {
      targetUserId = String(platform.owner_id);
    }
  }

  if (!targetUserId) {
    res.status(401).json({ error: 'Authentication required for live NX stream.' });
    return;
  }

  const row = db
    .prepare('SELECT id, username, credits, creator_earnings FROM users WHERE id = ?')
    .get(targetUserId) as
    | { id: string; username: string; credits: number; creator_earnings: number }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Wallet not found.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let subs = walletSubscribers.get(targetUserId);
  if (!subs) {
    subs = new Set();
    walletSubscribers.set(targetUserId, subs);
  }
  subs.add(res);

  res.write(
    `event: balance\ndata: ${JSON.stringify({
      userId: row.id,
      username: row.username,
      credits: Number(row.credits),
      creatorEarnings: Number(row.creator_earnings),
      tokenSymbol: 'NX',
      updatedAt: new Date().toISOString(),
    })}\n\n`
  );

  const heartbeat = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    subs?.delete(res);
    if (subs && subs.size === 0) {
      walletSubscribers.delete(targetUserId!);
    }
  });
});

app.get('/api/bridge/v1/trusted-firebase', (_req, res) => {
  const rows = db
    .prepare('SELECT id, owner_id, project_id, auth_domain, label, status, created_at FROM trusted_firebase_projects ORDER BY created_at DESC')
    .all();
  res.json({ trustedProjects: rows });
});

app.post('/api/bridge/v1/trusted-firebase', requireAuth, rateLimit('bridge_trusted_fb', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const rawInput = sanitizeString(req.body?.project_input || req.body?.project_id || req.body?.auth_domain, 240);
  const projectId = extractFirebaseProjectId(rawInput);

  if (!projectId) {
    res.status(400).json({
      error: 'Enter a valid Firebase Project ID, .firebaseapp.com domain, or Firebase Console URL.',
    });
    return;
  }

  const authDomain = sanitizeString(req.body?.auth_domain, 120) || `${projectId}.firebaseapp.com`;
  const labelMod = moderateText(sanitizeString(req.body?.label, 60) || projectId, 'strict');
  const now = new Date().toISOString();

  const existing = db.prepare('SELECT * FROM trusted_firebase_projects WHERE project_id = ?').get(projectId) as
    | Record<string, unknown>
    | undefined;

  if (existing) {
    db.prepare("UPDATE trusted_firebase_projects SET status = 'active', auth_domain = ?, label = ? WHERE project_id = ?").run(
      authDomain,
      labelMod.clean || projectId,
      projectId
    );
    const updated = db.prepare('SELECT * FROM trusted_firebase_projects WHERE project_id = ?').get(projectId);
    res.json({ trustedProject: updated });
    return;
  }

  const id = `fbp_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO trusted_firebase_projects (id, owner_id, project_id, auth_domain, label, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?)`
  ).run(id, user.id, projectId, authDomain, labelMod.clean || projectId, now);

  const created = db.prepare('SELECT * FROM trusted_firebase_projects WHERE id = ?').get(id);
  res.status(201).json({ trustedProject: created });
});

app.post('/api/bridge/v1/trusted-firebase/:id/revoke', requireAuth, (req: AuthedRequest, res) => {
  const id = sanitizeString(req.params.id, 64);
  const existing = db.prepare('SELECT id, owner_id FROM trusted_firebase_projects WHERE id = ?').get(id) as
    | { id: string; owner_id: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Trusted Firebase project not found.' });
    return;
  }
  const canManage =
    existing.owner_id === req.user!.id ||
    (existing.owner_id === 'system' && req.user!.email.toLowerCase() === 'prashamsa48@gmail.com');
  if (!canManage) {
    res.status(403).json({ error: 'You do not have permission to revoke this Firebase link.' });
    return;
  }
  db.prepare("UPDATE trusted_firebase_projects SET status = 'revoked' WHERE id = ?").run(id);
  res.json({ ok: true, id, status: 'revoked' });
});

app.get('/api/bridge/v1/platforms', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const platforms = db
    .prepare(
      `SELECT id, owner_id, name, platform_type, allowed_origin, webhook_url, api_key_prefix, status, total_transferred, created_at
       FROM external_platforms WHERE owner_id = ? ORDER BY created_at DESC`
    )
    .all(userId);
  const vouchers = db
    .prepare(
      `SELECT id, code, creator_id, amount, target_platform, status, redeemed_platform, created_at, redeemed_at
       FROM token_vouchers WHERE creator_id = ? OR redeemed_by_id = ? ORDER BY created_at DESC LIMIT 30`
    )
    .all(userId, userId);

  res.json({ platforms, vouchers });
});

app.post('/api/bridge/v1/platforms', requireAuth, rateLimit('bridge_create_platform', 15, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const nameMod = moderateText(sanitizeString(req.body?.name, 60), 'strict');
  const validTypes = ['web', 'game_engine', 'mobile', 'bot'];
  const platformType = validTypes.includes(req.body?.platform_type)
    ? req.body.platform_type
    : 'web';
  const allowedOrigin = sanitizeString(req.body?.allowed_origin, 200) || '*';
  const webhookUrl = sanitizeString(req.body?.webhook_url, 240);

  if (nameMod.clean.length < 2) {
    res.status(400).json({ error: 'Platform name must be at least 2 characters.' });
    return;
  }
  if (webhookUrl && !isSafeWebhookUrl(webhookUrl)) {
    res.status(400).json({ error: 'Webhook URL must be a valid public HTTPS endpoint.' });
    return;
  }

  const id = `plat_${crypto.randomUUID().slice(0, 12)}`;
  const rawApiKey = `nxp_live_${crypto.randomBytes(20).toString('hex')}`;
  const keyPrefix = `${rawApiKey.slice(0, 15)}...`;
  const webhookSecret = `nxw_${crypto.randomBytes(18).toString('hex')}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO external_platforms (id, owner_id, name, platform_type, allowed_origin, webhook_url, api_key_prefix, api_key_hash, webhook_secret, status, total_transferred, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?)`
  ).run(
    id,
    user.id,
    nameMod.clean,
    platformType,
    allowedOrigin,
    webhookUrl,
    keyPrefix,
    hashToken(rawApiKey),
    webhookSecret,
    now
  );

  const created = db
    .prepare(
      `SELECT id, owner_id, name, platform_type, allowed_origin, webhook_url, api_key_prefix, status, total_transferred, created_at
       FROM external_platforms WHERE id = ?`
    )
    .get(id);

  res.status(201).json({
    platform: created,
    apiKey: rawApiKey,
    webhookSecret,
  });
});

app.post('/api/bridge/v1/platforms/:id/revoke', requireAuth, (req: AuthedRequest, res) => {
  const id = sanitizeString(req.params.id, 64);
  const existing = db.prepare('SELECT id, owner_id FROM external_platforms WHERE id = ?').get(id) as
    | { id: string; owner_id: string }
    | undefined;
  if (!existing || existing.owner_id !== req.user!.id) {
    res.status(404).json({ error: 'External platform link not found.' });
    return;
  }
  db.prepare("UPDATE external_platforms SET status = 'revoked' WHERE id = ?").run(id);
  res.json({ ok: true, id, status: 'revoked' });
});

app.post('/api/bridge/v1/vouchers/mint', requireAuth, rateLimit('voucher_mint', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const amount = Math.round(clampNum(req.body?.amount, 10, 100_000, 0));
  const targetPlatform = sanitizeString(req.body?.target_platform, 64) || 'External Web App';

  if (amount < 10) {
    res.status(400).json({ error: 'Minimum bridge voucher amount is 10 NX.' });
    return;
  }

  const id = `brg_${crypto.randomUUID().slice(0, 12)}`;
  const code = `NX-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as {
      credits: number;
    };
    if (fresh.credits < amount) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: 'Insufficient NX Credits to mint bridge voucher.' });
      return;
    }

    db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?').run(amount, user.id);
    db.prepare(
      `INSERT INTO token_vouchers (id, code, creator_id, amount, target_platform, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`
    ).run(id, code, user.id, amount, targetPlatform, now);

    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
       VALUES (?, ?, ?, 'bridge_mint', ?, ?, ?)`
    ).run(
      `tx_${crypto.randomUUID().slice(0, 12)}`,
      user.id,
      -amount,
      `Minted portable NX voucher for ${targetPlatform}`,
      id,
      now
    );
    db.exec('COMMIT');
    notifyWalletChange(user.id);

    const updated = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as {
      credits: number;
    };
    const voucher = db.prepare('SELECT * FROM token_vouchers WHERE id = ?').get(id);
    res.status(201).json({ voucher, credits: updated.credits });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to mint NX bridge voucher.' });
  }
});

app.post('/api/bridge/v1/vouchers/redeem', rateLimit('voucher_redeem', 25, 60_000), (req: AuthedRequest, res) => {
  const code = sanitizeString(req.body?.code, 48).toUpperCase();
  const platform = authenticatePlatformKey(req);
  const nexusUser = req.user;

  if (!platform && !nexusUser) {
    res.status(401).json({ error: 'Sign in or provide a valid X-Nexus-Platform-Key.' });
    return;
  }

  if (!/^NX-[A-Z0-9-]+$/.test(code)) {
    res.status(400).json({ error: 'Invalid NX voucher code format.' });
    return;
  }

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const voucher = db.prepare('SELECT * FROM token_vouchers WHERE code = ?').get(code) as
      | Record<string, unknown>
      | undefined;

    if (!voucher || voucher.status !== 'active') {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'Voucher not found or already redeemed.' });
      return;
    }

    const amount = Number(voucher.amount);
    const redeemedBy = nexusUser ? nexusUser.id : String(platform!.owner_id);
    const redeemedPlatform = platform ? String(platform.name) : 'NEXUS Wallet';

    db.prepare(
      "UPDATE token_vouchers SET status = 'redeemed', redeemed_by_id = ?, redeemed_platform = ?, redeemed_at = ? WHERE id = ?"
    ).run(redeemedBy, redeemedPlatform, now, String(voucher.id));

    if (nexusUser && !platform) {
      db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(amount, nexusUser.id);
      db.prepare(
        `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
         VALUES (?, ?, ?, 'bridge_redeem', ?, ?, ?)`
      ).run(
        `tx_${crypto.randomUUID().slice(0, 12)}`,
        nexusUser.id,
        amount,
        `Redeemed NX bridge voucher ${code}`,
        String(voucher.id),
        now
      );
    } else if (platform) {
      db.prepare('UPDATE external_platforms SET total_transferred = total_transferred + ? WHERE id = ?').run(
        amount,
        String(platform.id)
      );
    }

    db.exec('COMMIT');

    if (nexusUser && !platform) {
      notifyWalletChange(nexusUser.id);
    }

    if (platform) {
      void dispatchPlatformWebhook(platform, 'voucher.redeemed', {
        voucherId: voucher.id,
        code,
        amountNx: amount,
        creatorId: voucher.creator_id,
      });
    }

    const freshCredits = nexusUser
      ? (db.prepare('SELECT credits FROM users WHERE id = ?').get(nexusUser.id) as { credits: number }).credits
      : undefined;

    res.json({
      ok: true,
      voucherId: String(voucher.id),
      code,
      amountNx: amount,
      redeemedPlatform,
      credits: freshCredits,
    });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Voucher redemption failed.' });
  }
});

app.get('/api/bridge/v1/balance', rateLimit('bridge_balance', 60, 60_000), async (req: AuthedRequest, res) => {
  const platform = authenticatePlatformKey(req);
  let targetUser: Record<string, unknown> | undefined;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const { decoded, projectId } = await verifyTrustedFirebaseToken(authHeader.slice(7).trim());
      targetUser = resolveUserByFirebaseIdentity(
        projectId,
        decoded.uid,
        decoded.email,
        Boolean(decoded.email_verified)
      );
    } catch {
      // ignore invalid bearer token if checking platform key below
    }
  }

  if (!targetUser && platform) {
    const qUserId = sanitizeString(req.query.userId, 64);
    const qFbUid = sanitizeString(req.query.firebaseUid, 128);
    if (qFbUid) {
      targetUser =
        (db.prepare('SELECT * FROM users WHERE firebase_uid = ?').get(qFbUid) as Record<string, unknown> | undefined) ||
        (db
          .prepare('SELECT u.* FROM linked_firebase_identities l JOIN users u ON u.id = l.user_id WHERE l.firebase_uid = ? LIMIT 1')
          .get(qFbUid) as Record<string, unknown> | undefined);
    } else if (qUserId) {
      targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(qUserId) as
        | Record<string, unknown>
        | undefined;
    } else {
      targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(String(platform.owner_id)) as
        | Record<string, unknown>
        | undefined;
    }
  } else if (!targetUser && req.user) {
    targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id) as
      | Record<string, unknown>
      | undefined;
  }

  if (!platform && !req.user && !targetUser) {
    res.status(401).json({ error: 'Provide X-Nexus-Platform-Key or Firebase ID Bearer token.' });
    return;
  }

  if (!targetUser) {
    res.status(404).json({ error: 'Linked NEXUS wallet not found.' });
    return;
  }

  res.json({
    userId: String(targetUser.id),
    firebaseUid: targetUser.firebase_uid ? String(targetUser.firebase_uid) : null,
    username: String(targetUser.username),
    credits: Number(targetUser.credits),
    creatorEarnings: Number(targetUser.creator_earnings),
    tokenSymbol: 'NX',
  });
});

app.post('/api/bridge/v1/tokens/transfer', rateLimit('bridge_transfer', 40, 60_000), async (req, res) => {
  const platform = authenticatePlatformKey(req);
  const direction = req.body?.direction === 'credit' ? 'credit' : 'debit';
  const amount = Math.round(clampNum(req.body?.amount, 1, 50_000, 0));
  const authHeader = req.headers.authorization;

  let verifiedFirebaseUser: Record<string, unknown> | undefined;
  let verifiedProjectId = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const { decoded, projectId } = await verifyTrustedFirebaseToken(authHeader.slice(7).trim());
      verifiedProjectId = projectId;
      verifiedFirebaseUser = resolveUserByFirebaseIdentity(
        projectId,
        decoded.uid,
        decoded.email,
        Boolean(decoded.email_verified)
      );
    } catch {
      res.status(401).json({ error: 'Invalid or untrusted Firebase ID token.' });
      return;
    }
  }

  if (!platform && !(direction === 'debit' && verifiedFirebaseUser)) {
    res.status(401).json({
      error:
        direction === 'credit'
          ? 'Valid X-Nexus-Platform-Key header is required to credit NX tokens.'
          : 'Provide X-Nexus-Platform-Key or Firebase ID Bearer token.',
    });
    return;
  }

  const platformName = platform ? String(platform.name) : `Firebase (${verifiedProjectId})`;
  const memo = sanitizeString(req.body?.memo, 120) || `${platformName} token sync`;
  if (amount < 1) {
    res.status(400).json({ error: 'Transfer amount must be between 1 and 50,000 NX.' });
    return;
  }

  let targetUserId = verifiedFirebaseUser
    ? String(verifiedFirebaseUser.id)
    : platform
      ? String(platform.owner_id)
      : '';

  if (!verifiedFirebaseUser && platform && req.body?.firebaseUid) {
    const qUid = sanitizeString(req.body.firebaseUid, 128);
    const fbRow =
      (db.prepare('SELECT id FROM users WHERE firebase_uid = ?').get(qUid) as { id: string } | undefined) ||
      (db.prepare('SELECT user_id AS id FROM linked_firebase_identities WHERE firebase_uid = ? LIMIT 1').get(qUid) as
        | { id: string }
        | undefined);
    if (!fbRow) {
      res.status(404).json({ error: 'Target Firebase wallet not found.' });
      return;
    }
    targetUserId = fbRow.id;
  }

  const now = new Date().toISOString();
  const txId = `tx_${crypto.randomUUID().slice(0, 12)}`;

  db.exec('BEGIN IMMEDIATE');
  try {
    const wallet = db.prepare('SELECT credits FROM users WHERE id = ?').get(targetUserId) as
      | { credits: number }
      | undefined;
    if (!wallet) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'Target wallet not found.' });
      return;
    }

    if (direction === 'debit' && wallet.credits < amount) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: 'Insufficient NX balance for cross-platform debit.' });
      return;
    }

    const delta = direction === 'debit' ? -amount : amount;
    db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(delta, targetUserId);
    if (platform) {
      db.prepare('UPDATE external_platforms SET total_transferred = total_transferred + ? WHERE id = ?').run(
        amount,
        String(platform.id)
      );
    }
    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, created_at)
       VALUES (?, ?, ?, 'external_transfer', ?, ?, ?)`
    ).run(txId, targetUserId, delta, `[${platformName}] ${memo}`, platform ? String(platform.id) : verifiedProjectId, now);

    db.exec('COMMIT');
    notifyWalletChange(targetUserId);

    const updated = db.prepare('SELECT credits FROM users WHERE id = ?').get(targetUserId) as {
      credits: number;
    };

    if (platform) {
      void dispatchPlatformWebhook(platform, 'tokens.transferred', {
        txId,
        userId: targetUserId,
        direction,
        amountNx: amount,
        balanceNx: updated.credits,
      });
    }

    res.json({
      ok: true,
      txId,
      direction,
      amountNx: amount,
      credits: updated.credits,
      platform: platformName,
    });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Cross-platform token transfer failed.' });
  }
});

// ---------------- SOCIAL, FRIENDS & PROFILES ----------------

app.get('/api/users/search', (req: AuthedRequest, res) => {
  const q = sanitizeString(req.query.q, 32).toLowerCase();
  const rows = db
    .prepare(
      `SELECT id, username, bio, avatar_config, privacy_level, created_at
       FROM users
       WHERE privacy_level != 'private'
         AND (? = '' OR LOWER(username) LIKE ?)
       LIMIT 20`
    )
    .all(q, `%${q}%`) as Array<Record<string, unknown>>;

  const users = rows
    .filter((r) => r.id !== req.user?.id)
    .map((r) => {
      const presence = getOnlineUserPresence(String(r.id));
      return {
        id: String(r.id),
        username: String(r.username),
        bio: String(r.bio),
        avatar_config: JSON.parse(String(r.avatar_config)),
        online: presence.online,
        current_game_id: presence.gameId,
      };
    });

  res.json({ users });
});

app.get('/api/users/:id/profile', (req: AuthedRequest, res) => {
  const targetId = sanitizeString(req.params.id, 64);
  const userRow = db
    .prepare('SELECT id, username, bio, avatar_config, privacy_level, creator_earnings, created_at FROM users WHERE id = ?')
    .get(targetId) as Record<string, unknown> | undefined;

  if (!userRow) {
    res.status(404).json({ error: 'Player not found.' });
    return;
  }

  if (userRow.privacy_level === 'private' && req.user?.id !== targetId) {
    res.status(403).json({ error: 'This profile is private.' });
    return;
  }

  const createdGames = db
    .prepare('SELECT id, title, category, plays_count, likes_count, thumbnail_url FROM games WHERE creator_id = ? AND is_published = 1')
    .all(targetId);

  const followerCount = db
    .prepare("SELECT COUNT(*) as cnt FROM friendships WHERE addressee_id = ? AND relation_type = 'follow'")
    .get(targetId) as { cnt: number };

  const friendCount = db
    .prepare("SELECT COUNT(*) as cnt FROM friendships WHERE (requester_id = ? OR addressee_id = ?) AND status = 'accepted' AND relation_type = 'friend'")
    .get(targetId, targetId) as { cnt: number };

  res.json({
    profile: {
      id: String(userRow.id),
      username: String(userRow.username),
      bio: String(userRow.bio),
      avatar_config: JSON.parse(String(userRow.avatar_config)),
      created_at: String(userRow.created_at),
      followers: followerCount.cnt,
      friends: friendCount.cnt,
      online: getOnlineUserPresence(targetId).online,
    },
    createdGames,
  });
});

app.get('/api/social/friends', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!.id;
  const rels = db
    .prepare(
      `SELECT f.*, u1.username as req_name, u1.avatar_config as req_av, u2.username as add_name, u2.avatar_config as add_av
       FROM friendships f
       JOIN users u1 ON u1.id = f.requester_id
       JOIN users u2 ON u2.id = f.addressee_id
       WHERE f.requester_id = ? OR f.addressee_id = ?`
    )
    .all(me, me) as Array<Record<string, unknown>>;

  const friends: unknown[] = [];
  const following: unknown[] = [];

  for (const r of rels) {
    const isReq = r.requester_id === me;
    const otherId = isReq ? String(r.addressee_id) : String(r.requester_id);
    const otherName = isReq ? String(r.add_name) : String(r.req_name);
    const otherAv = JSON.parse(isReq ? String(r.add_av) : String(r.req_av));
    const presence = getOnlineUserPresence(otherId);
    let gameTitle: string | null = null;
    if (presence.gameId) {
      const g = db.prepare('SELECT title FROM games WHERE id = ?').get(presence.gameId) as
        | { title: string }
        | undefined;
      gameTitle = g?.title || null;
    }

    if (r.relation_type === 'friend') {
      const status =
        r.status === 'accepted'
          ? 'friend'
          : isReq
            ? 'pending_outgoing'
            : 'pending_incoming';
      friends.push({
        id: String(r.id),
        user_id: otherId,
        username: otherName,
        avatar_config: otherAv,
        status,
        online: presence.online,
        current_game_id: presence.gameId,
        current_game_title: gameTitle,
        current_server_id: presence.serverId,
      });
    } else if (r.relation_type === 'follow' && isReq) {
      following.push({
        id: String(r.id),
        user_id: otherId,
        username: otherName,
        avatar_config: otherAv,
        status: 'following',
        online: presence.online,
        current_game_id: presence.gameId,
        current_game_title: gameTitle,
        current_server_id: presence.serverId,
      });
    }
  }

  res.json({ friends, following });
});

app.post('/api/social/request', requireAuth, rateLimit('social_req', 25, 60_000), (req: AuthedRequest, res) => {
  const me = req.user!.id;
  const targetId = sanitizeString(req.body?.targetUserId, 64);
  const relType = req.body?.relationType === 'follow' ? 'follow' : 'friend';

  if (!targetId || targetId === me) {
    res.status(400).json({ error: 'Invalid player target.' });
    return;
  }

  const target = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
  if (!target) {
    res.status(404).json({ error: 'Player not found.' });
    return;
  }

  if (relType === 'friend') {
    const existing = db
      .prepare(
        `SELECT id FROM friendships
         WHERE relation_type = 'friend'
           AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))`
      )
      .get(me, targetId, targetId, me);
    if (existing) {
      res.status(409).json({ error: 'Friend request or friendship already exists.' });
      return;
    }
  }

  const id = `rel_${crypto.randomUUID().slice(0, 12)}`;
  const status = relType === 'follow' ? 'accepted' : 'pending';
  db.prepare(
    `INSERT OR IGNORE INTO friendships (id, requester_id, addressee_id, status, relation_type, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, me, targetId, status, relType, new Date().toISOString());

  res.status(201).json({ ok: true, id, status });
});

app.post('/api/social/respond', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!.id;
  const relId = sanitizeString(req.body?.relationId, 64);
  const accept = Boolean(req.body?.accept);

  const rel = db.prepare('SELECT * FROM friendships WHERE id = ?').get(relId) as
    | Record<string, unknown>
    | undefined;
  if (!rel || (rel.addressee_id !== me && rel.requester_id !== me)) {
    res.status(404).json({ error: 'Request not found.' });
    return;
  }

  if (accept && rel.addressee_id === me) {
    db.prepare("UPDATE friendships SET status = 'accepted' WHERE id = ?").run(relId);
    res.json({ ok: true, status: 'accepted' });
  } else {
    db.prepare('DELETE FROM friendships WHERE id = ?').run(relId);
    res.json({ ok: true, status: 'removed' });
  }
});

app.get('/api/messages', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!.id;
  const rows = db
    .prepare(
      `SELECT m.*, u1.username as sender_name, u2.username as recipient_name
       FROM direct_messages m
       JOIN users u1 ON u1.id = m.sender_id
       JOIN users u2 ON u2.id = m.recipient_id
       WHERE m.sender_id = ? OR m.recipient_id = ?
       ORDER BY m.created_at DESC
       LIMIT 60`
    )
    .all(me, me) as Array<Record<string, unknown>>;

  const unreadCount = rows.filter((r) => r.recipient_id === me && !r.read_at).length;
  res.json({
    messages: rows.map((r) => ({
      id: String(r.id),
      sender_id: String(r.sender_id),
      sender_name: String(r.sender_name),
      recipient_id: String(r.recipient_id),
      recipient_name: String(r.recipient_name),
      body: String(r.body),
      read_at: r.read_at ? String(r.read_at) : null,
      created_at: String(r.created_at),
    })),
    unreadCount,
  });
});

app.post('/api/messages', requireAuth, rateLimit('dm_send', 30, 60_000), (req: AuthedRequest, res) => {
  const me = req.user!.id;
  const recipientId = sanitizeString(req.body?.recipientId, 64);
  const rawBody = sanitizeString(req.body?.body, 500);
  const mod = moderateText(rawBody, req.user!.chat_filter);

  if (!recipientId || recipientId === me) {
    res.status(400).json({ error: 'Select a valid recipient.' });
    return;
  }
  if (mod.clean.length < 1) {
    res.status(400).json({ error: 'Message cannot be empty.' });
    return;
  }

  const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(recipientId) as
    | { id: string; username: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Recipient not found.' });
    return;
  }

  const id = `dm_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO direct_messages (id, sender_id, recipient_id, body, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, me, recipientId, mod.clean, now);

  res.status(201).json({
    message: {
      id,
      sender_id: me,
      sender_name: req.user!.username,
      recipient_id: target.id,
      recipient_name: target.username,
      body: mod.clean,
      read_at: null,
      created_at: now,
    },
  });
});

app.post('/api/messages/read', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!.id;
  db.prepare('UPDATE direct_messages SET read_at = ? WHERE recipient_id = ? AND read_at IS NULL').run(
    new Date().toISOString(),
    me
  );
  res.json({ ok: true });
});

// ---------------- SERVER & VITE BOOTSTRAP ----------------

async function start() {
  const server = http.createServer(app);
  setupMultiplayerWebSocket(server, (userId) => notifyWalletChange(userId));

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
    console.log(`NEXUS platform server running at http://localhost:${PORT}`);
  });
}

start();
