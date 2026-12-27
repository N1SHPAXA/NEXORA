import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import { initializeApp as initFirebaseAdmin, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth, type Auth as AdminAuth } from 'firebase-admin/auth';
import { GoogleGenAI, Type } from '@google/genai';
import { db } from './server/db.ts';
import { seedDatabase } from './server/seed.ts';
import {
  detectInfinitCapabilities,
  getInfinitEngineForSlot,
  infinitEngine,
  stopBrawlInfinitEngines,
} from './server/infinitEngine.ts';
import {
  PIECE_VALUES,
  applyMove,
  coordToSquare,
  fenToState,
  generateLegalMoves,
  isInCheck,
  parseUciMove,
  toAlgebraic,
} from './shared/chessRules.ts';
import {
  OFFICIAL_NEXUS_BOT_SPECS,
  getOfficialBotSpecById,
} from './shared/chessBotCatalog.ts';

let sharedGeminiTextClient: GoogleGenAI | null = null;
let sharedGeminiTtsClient: GoogleGenAI | null = null;
let cachedGeminiKey = '';

function getSharedGeminiClients(): { ai: GoogleGenAI; ttsAi: GoogleGenAI } | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) return null;
  if (!sharedGeminiTextClient || !sharedGeminiTtsClient || cachedGeminiKey !== apiKey) {
    cachedGeminiKey = apiKey;
    sharedGeminiTextClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    sharedGeminiTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return { ai: sharedGeminiTextClient, ttsAi: sharedGeminiTtsClient };
}

const brawlTtsCache = new Map<string, { data: string; mimeType: string }>();
const MAX_BRAWL_TTS_CACHE = 90;

function getCachedTtsClip(key: string): { data: string; mimeType: string } | null {
  const hit = brawlTtsCache.get(key);
  if (!hit) return null;
  brawlTtsCache.delete(key);
  brawlTtsCache.set(key, hit);
  return hit;
}

function setCachedTtsClip(key: string, value: { data: string; mimeType: string }) {
  if (brawlTtsCache.has(key)) brawlTtsCache.delete(key);
  brawlTtsCache.set(key, value);
  while (brawlTtsCache.size > MAX_BRAWL_TTS_CACHE) {
    const oldest = brawlTtsCache.keys().next().value;
    if (oldest === undefined) break;
    brawlTtsCache.delete(oldest);
  }
}

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
import {
  setupMultiplayerHub,
  isBlockedEitherWay,
  areFriends,
  getUserPresence,
  sendToUser,
  updateSessionUsername,
  unlockAchievement,
  getPublicRoomsForGame,
  ensureChessRatingsRow,
} from './server/multiplayerHub.ts';
import {
  hashPassword,
  verifyPassword,
  isPlainObject,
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

// Clean up expired sessions on startup and every hour
try {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
} catch {
  // ignore
}
setInterval(() => {
  try {
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  } catch {
    // ignore
  }
}, 60 * 60 * 1000).unref?.();

const PUBLISH_COST_NEX = 500;
const NEPEXO_BRANCH_ID = 'nepexo';
const NEPEXO_FIRST_LOGIN_REWARD = 351;
const DEFAULT_PLATFORM_SLUG = 'nexus-arcade';

let firebasePublicConfig: Record<string, string> | null = null;
let fbAdminAuth: AdminAuth | null = null;
const extAdminAuthCache = new Map<string, AdminAuth>();

try {
  const fbCfgPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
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
  let payload: { aud?: unknown };
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { aud?: unknown };
  } catch {
    throw new Error('Invalid Firebase token payload');
  }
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
    const byEmail = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail) as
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

const EXPLICIT_CORS_ORIGINS = new Set(
  String(process.env.CORS_ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean)
);

app.use('/api', (req, res, next) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin) {
    let allow = false;
    try {
      const originUrl = new URL(origin);
      const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const normalizedOrigin = origin.replace(/\/+$/, '').toLowerCase();
      if (
        originUrl.host.toLowerCase() === hostHeader ||
        normalizedOrigin === 'https://appassets.androidplatform.net' ||
        EXPLICIT_CORS_ORIGINS.has('*') ||
        EXPLICIT_CORS_ORIGINS.has(normalizedOrigin)
      ) {
        allow = true;
      }
    } catch {
      allow = false;
    }
    if (allow) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Nepexo-Platform-Key');
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '512kb' }));

// Handle malformed JSON & oversized JSON bodies consistently with JSON errors
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof SyntaxError && 'body' in (err as object)) {
    res.status(400).json({ error: 'Malformed JSON in request body.' });
    return;
  }
  if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: 'Request payload exceeds the 512KB limit.' });
    return;
  }
  next(err);
});

app.get('/api/health', (_req, res) => {
  try {
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM games WHERE is_published = 1').get() as { cnt: number };
    res.json({
      ok: true,
      status: 'healthy',
      gamesCount: Number(countRow?.cnt ?? 0),
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(500).json({ ok: false, status: 'degraded' });
  }
});

app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && req.body !== undefined && !isPlainObject(req.body)) {
    res.status(400).json({ error: 'Request body must be a JSON object.' });
    return;
  }
  next();
});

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

function getSessionCookieOptions(req: express.Request): express.CookieOptions & { partitioned?: boolean } {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttps = req.secure || forwardedProto === 'https';
  if (isHttps) {
    return {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge: 1000 * 60 * 60 * 24 * 7,
      path: '/',
    };
  }
  return {
    httpOnly: true,
    secure: false,
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 7,
    path: '/',
  };
}

function setSessionCookie(req: express.Request, res: express.Response, token: string) {
  res.cookie('nexus_session', token, getSessionCookieOptions(req));
}

function clearSessionCookie(req: express.Request, res: express.Response) {
  const opts = getSessionCookieOptions(req);
  delete opts.maxAge;
  res.clearCookie('nexus_session', opts);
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
  branch_id: string;
  origin_platform: string;
  nepexo_first_login_claimed: boolean;
  created_at: string;
}

interface AuthedRequest extends express.Request {
  user?: AuthedUser;
  sessionToken?: string;
}

function formatUserResponse(row: Record<string, unknown>, fallbackFbUid?: string | null): AuthedUser {
  return {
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
    firebase_uid: row.firebase_uid ? String(row.firebase_uid) : (fallbackFbUid ?? null),
    branch_id: String(row.branch_id || NEPEXO_BRANCH_ID),
    origin_platform: String(row.origin_platform || DEFAULT_PLATFORM_SLUG),
    nepexo_first_login_claimed: Boolean(row.nepexo_first_login_claimed),
    created_at: String(row.created_at),
  };
}

function normalizePlatformSlug(raw: unknown, fallback = DEFAULT_PLATFORM_SLUG): string {
  const clean = sanitizeString(raw, 48)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || fallback;
}

function hasNepexoBranchClaim(email: string, fbUid?: string | null): {
  claimed: boolean;
  claimRow?: { claim_key: string; first_platform: string; reward_amount: number; claimed_at: string };
} {
  const cleanEmail = email.trim().toLowerCase();
  const keys = [`email:${cleanEmail}`];
  if (fbUid && fbUid.trim()) {
    keys.push(`fuid:${fbUid.trim()}`);
  }
  const byEmailKey = db
    .prepare('SELECT claim_key, first_platform, reward_amount, claimed_at FROM nepexo_branch_claims WHERE claim_key = ? OR LOWER(email) = ? LIMIT 1')
    .get(keys[0], cleanEmail) as
    | { claim_key: string; first_platform: string; reward_amount: number; claimed_at: string }
    | undefined;
  if (byEmailKey) return { claimed: true, claimRow: byEmailKey };

  if (keys[1]) {
    const byFuid = db
      .prepare('SELECT claim_key, first_platform, reward_amount, claimed_at FROM nepexo_branch_claims WHERE claim_key = ? OR firebase_uid = ? LIMIT 1')
      .get(keys[1], fbUid!.trim()) as
      | { claim_key: string; first_platform: string; reward_amount: number; claimed_at: string }
      | undefined;
    if (byFuid) return { claimed: true, claimRow: byFuid };
  }
  return { claimed: false };
}

function recordNepexoBranchClaim(params: {
  userId: string;
  email: string;
  fbUid?: string | null;
  platformSlug: string;
  rewardAmount: number;
  now: string;
}) {
  const cleanEmail = params.email.trim().toLowerCase();
  db.prepare(
    `INSERT OR IGNORE INTO nepexo_branch_claims (claim_key, branch_id, user_id, email, firebase_uid, first_platform, reward_amount, claimed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `email:${cleanEmail}`,
    NEPEXO_BRANCH_ID,
    params.userId,
    cleanEmail,
    params.fbUid || null,
    params.platformSlug,
    params.rewardAmount,
    params.now
  );
  if (params.fbUid && params.fbUid.trim()) {
    db.prepare(
      `INSERT OR IGNORE INTO nepexo_branch_claims (claim_key, branch_id, user_id, email, firebase_uid, first_platform, reward_amount, claimed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `fuid:${params.fbUid.trim()}`,
      NEPEXO_BRANCH_ID,
      params.userId,
      cleanEmail,
      params.fbUid.trim(),
      params.platformSlug,
      params.rewardAmount,
      params.now
    );
  }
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

  if (!row) {
    return null;
  }
  if (Number(row.expires_at) < Date.now()) {
    try {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    } catch {
      // ignore
    }
    return null;
  }

  return {
    token,
    user: formatUserResponse(row),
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
    req.headers['x-requested-with'] !== 'NEXORA' && req.headers['x-requested-with'] !== 'NEXUS'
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
  const originPlatform = normalizePlatformSlug(req.body?.originPlatform, DEFAULT_PLATFORM_SLUG);
  const alreadyClaimedHint = Boolean(req.body?.alreadyClaimedInBranch);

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
    res.status(400).json({ error: 'Username violates NEXORA community guidelines.' });
    return;
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?')
    .get(email, username.toLowerCase());
  if (existing) {
    res.status(409).json({ error: 'An account with that email or username already exists.' });
    return;
  }

  const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const pwHash = hashPassword(password);

  const priorBranchClaim = hasNepexoBranchClaim(email);
  const firstLoginReward = !priorBranchClaim.claimed && !alreadyClaimedHint;
  const startingCredits = firstLoginReward ? NEPEXO_FIRST_LOGIN_REWARD : 0;

  const rawToken = generateSessionToken(userId);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO users (
         id, username, email, password_hash, bio, credits, creator_earnings,
         avatar_config, privacy_level, chat_filter, age_mode,
         branch_id, origin_platform, nepexo_first_login_claimed, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, 0, '{}', 'public', 'strict', '13plus', ?, ?, 1, ?)`
    ).run(userId, username, email, pwHash, 'NEXORA Player & Creator', startingCredits, NEPEXO_BRANCH_ID, originPlatform, now);

    if (firstLoginReward) {
      db.prepare(
        `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
         VALUES (?, ?, ?, 'signup_bonus', ?, ?, ?, ?)`
      ).run(
        `tx_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        startingCredits,
        `Nepexo First-Login Reward (+${NEPEXO_FIRST_LOGIN_REWARD} NEX)`,
        originPlatform,
        startingCredits,
        now
      );
      recordNepexoBranchClaim({
        userId,
        email,
        platformSlug: originPlatform,
        rewardAmount: NEPEXO_FIRST_LOGIN_REWARD,
        now,
      });
    }

    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
      hashToken(rawToken),
      userId,
      Date.now() + 1000 * 60 * 60 * 24 * 7
    );
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'An account with that email or username already exists.' });
      return;
    }
    res.status(500).json({ error: 'Account registration failed. Please try again.' });
    return;
  }

  const createdRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  setSessionCookie(req, res, rawToken);
  res.status(201).json({
    token: rawToken,
    user: formatUserResponse(createdRow),
    firstLoginReward,
    rewardGranted: startingCredits,
    branchId: NEPEXO_BRANCH_ID,
  });
});

app.post('/api/auth/login', rateLimit('auth_login', 20, 60_000), (req, res) => {
  const emailOrUser = sanitizeString(req.body?.email ?? req.body?.identifier, 120).toLowerCase();
  const password = String(req.body?.password || '');

  if (!emailOrUser || !password) {
    res.status(400).json({ error: 'Email/username and password are required.' });
    return;
  }

  const row = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?')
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

  setSessionCookie(req, res, rawToken);
  res.json({
    token: rawToken,
    user: formatUserResponse(row),
    firstLoginReward: false,
    rewardGranted: 0,
    branchId: String(row.branch_id || NEPEXO_BRANCH_ID),
  });
});

app.post('/api/auth/firebase', rateLimit('auth_firebase', 20, 60_000), async (req: AuthedRequest, res) => {
  const idToken = String(req.body?.idToken || '').trim();
  const hasExistingBranchWallet = Boolean(req.body?.hasExistingBranchWallet);
  const originPlatform = normalizePlatformSlug(req.body?.originPlatform, DEFAULT_PLATFORM_SLUG);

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
  let firstLoginReward = false;
  let rewardGranted = 0;

  if (req.user) {
    const conflict = db
      .prepare('SELECT user_id FROM linked_firebase_identities WHERE project_id = ? AND firebase_uid = ? AND user_id != ?')
      .get(verifiedProjectId, fbUid, req.user.id);
    if (conflict) {
      res.status(409).json({ error: 'This Google account is already linked to another NEXORA user.' });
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
      .replace(/^_+|_+$/g, '') || 'NexoraPlayer';
    let candidateName = baseName.length >= 3 ? baseName : `Nx_${baseName}`;
    const nameTaken = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(candidateName.toLowerCase());
    if (nameTaken) {
      candidateName = `${candidateName.slice(0, 14)}_${crypto.randomUUID().slice(0, 4)}`;
    }

    const priorBranchClaim = hasNepexoBranchClaim(email, fbUid);
    const eligibleForReward = !priorBranchClaim.claimed && !hasExistingBranchWallet;
    const startingCredits = eligibleForReward ? NEPEXO_FIRST_LOGIN_REWARD : 0;
    const randomSecret = hashPassword(crypto.randomUUID() + crypto.randomUUID());

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO users (
           id, username, email, password_hash, bio, credits, creator_earnings,
           avatar_config, privacy_level, chat_filter, age_mode, firebase_uid,
           branch_id, origin_platform, nepexo_first_login_claimed, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, 0, '{}', 'public', 'strict', '13plus', ?, ?, ?, 1, ?)`
      ).run(
        userId,
        candidateName,
        email,
        randomSecret,
        'NEXORA Player & Creator',
        startingCredits,
        verifiedProjectId === firebasePublicConfig?.projectId ? fbUid : null,
        NEPEXO_BRANCH_ID,
        originPlatform,
        now
      );

      db.prepare(
        `INSERT INTO linked_firebase_identities (project_id, firebase_uid, user_id, email, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(verifiedProjectId, fbUid, userId, email, now);

      if (eligibleForReward) {
        db.prepare(
          `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
           VALUES (?, ?, ?, 'signup_bonus', ?, ?, ?, ?)`
        ).run(
          `tx_${crypto.randomUUID().slice(0, 12)}`,
          userId,
          startingCredits,
          `Nepexo First-Login Reward (+${NEPEXO_FIRST_LOGIN_REWARD} NEX)`,
          originPlatform,
          startingCredits,
          now
        );
      }

      recordNepexoBranchClaim({
        userId,
        email,
        fbUid,
        platformSlug: priorBranchClaim.claimRow?.first_platform || originPlatform,
        rewardAmount: eligibleForReward ? NEPEXO_FIRST_LOGIN_REWARD : 0,
        now,
      });

      db.exec('COMMIT');
      row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
      firstLoginReward = eligibleForReward;
      rewardGranted = startingCredits;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      row = resolveUserByFirebaseIdentity(verifiedProjectId, fbUid, email, Boolean(decoded.email_verified));
      if (!row) {
        const msg = err instanceof Error ? err.message : 'Firebase account creation failed.';
        res.status(409).json({ error: msg.includes('UNIQUE') ? 'Account already exists with that email.' : msg });
        return;
      }
    }
  } else {
    // Existing user across the Nepexo branch — no additional first-login tokens
    const existingClaim = hasNepexoBranchClaim(email, fbUid);
    if (!existingClaim.claimed) {
      recordNepexoBranchClaim({
        userId: String(row.id),
        email,
        fbUid,
        platformSlug: String(row.origin_platform || originPlatform),
        rewardAmount: 0,
        now,
      });
    }
    if (!row.nepexo_first_login_claimed) {
      db.prepare('UPDATE users SET nepexo_first_login_claimed = 1 WHERE id = ?').run(String(row.id));
      row.nepexo_first_login_claimed = 1;
    }
  }

  const userId = String(row.id);
  const rawToken = generateSessionToken(userId);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(rawToken),
    userId,
    Date.now() + 1000 * 60 * 60 * 24 * 7
  );

  setSessionCookie(req, res, rawToken);
  res.json({
    token: rawToken,
    user: formatUserResponse(row, fbUid),
    firstLoginReward,
    rewardGranted,
    branchId: String(row.branch_id || NEPEXO_BRANCH_ID),
  });
});

app.post('/api/auth/logout', (req: AuthedRequest, res) => {
  if (req.sessionToken) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(req.sessionToken));
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req: AuthedRequest, res) => {
  if (!req.user) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.nexus_session) {
      clearSessionCookie(req, res);
    }
  }
  res.json({ user: req.user ?? null });
});

app.get('/api/auth/firebase-status', (req, res) => {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  res.json({
    configured: Boolean(firebasePublicConfig?.projectId && fbAdminAuth),
    projectId: firebasePublicConfig?.projectId || null,
    authDomain: firebasePublicConfig?.authDomain || null,
    requestHost: host || null,
  });
});

app.patch('/api/auth/settings', requireAuth, rateLimit('settings', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const bioRaw =
    req.body?.bio !== undefined ? sanitizeString(req.body.bio, 240) : user.bio;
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
      res.status(400).json({ error: 'Username violates NEXORA guidelines.' });
      return;
    }
    const taken = db.prepare('SELECT id FROM users WHERE LOWER(username) = ? AND id != ?').get(candidate.toLowerCase(), user.id);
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

  if (updatedUsername !== user.username) {
    db.prepare('UPDATE games SET creator_name = ? WHERE creator_id = ?').run(updatedUsername, user.id);
    updateSessionUsername(user.id, updatedUsername);
  }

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

app.post('/api/auth/recovery-code', requireAuth, rateLimit('auth_recovery_gen', 10, 60_000), (req: AuthedRequest, res) => {
  const bytes = crypto.randomBytes(6).toString('hex').toUpperCase();
  const recoveryCode = `NX-${bytes.slice(0, 4)}-${bytes.slice(4, 8)}-${bytes.slice(8, 12)}`;
  const hashed = hashPassword(recoveryCode);
  db.prepare('UPDATE users SET recovery_code_hash = ? WHERE id = ?').run(hashed, req.user!.id);
  res.json({ recoveryCode });
});

app.post('/api/auth/recover', rateLimit('auth_recover', 8, 60_000), (req, res) => {
  const email = sanitizeString(req.body?.email, 120).toLowerCase();
  const recoveryCode = sanitizeString(req.body?.recoveryCode, 32).toUpperCase();
  const newPassword = String(req.body?.newPassword || '');

  if (!email || !recoveryCode || !newPassword) {
    res.status(400).json({ error: 'Email, recovery code, and new password are required.' });
    return;
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be 8–128 characters long.' });
    return;
  }

  const row = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
    .get(email) as Record<string, unknown> | undefined;

  if (!row || !row.recovery_code_hash || !verifyPassword(recoveryCode, String(row.recovery_code_hash))) {
    res.status(401).json({ error: 'Invalid email or recovery code.' });
    return;
  }

  const userId = String(row.id);
  const newHash = hashPassword(newPassword);
  const rawToken = generateSessionToken(userId);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE users SET password_hash = ?, recovery_code_hash = NULL WHERE id = ?').run(newHash, userId);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
      hashToken(rawToken),
      userId,
      Date.now() + 1000 * 60 * 60 * 24 * 7
    );
    db.exec('COMMIT');
  } catch {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    res.status(500).json({ error: 'Password recovery failed. Please try again.' });
    return;
  }

  setSessionCookie(req, res, rawToken);
  res.json({
    token: rawToken,
    user: formatUserResponse(row),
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
  try {
    const search = sanitizeString(req.query.q, 64).toLowerCase();
    const category = sanitizeString(req.query.category, 32);
    const mine = req.query.mine === 'true';
    const favoritesOnly = req.query.favorites === 'true';

    const favSet = getUserFavSet(req.user?.id);

    let rows: Array<Record<string, unknown>>;
    if (mine) {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required to access your saved games.' });
        return;
      }
      rows = db
        .prepare('SELECT * FROM games WHERE creator_id = ? ORDER BY updated_at DESC')
        .all(req.user.id) as Array<Record<string, unknown>>;
    } else {
      rows = db
        .prepare('SELECT * FROM games WHERE is_published = 1 ORDER BY featured_rank ASC, plays_count DESC, created_at DESC')
        .all() as Array<Record<string, unknown>>;
      if (rows.length === 0) {
        seedDatabase();
        rows = db
          .prepare('SELECT * FROM games WHERE is_published = 1 ORDER BY featured_rank ASC, plays_count DESC, created_at DESC')
          .all() as Array<Record<string, unknown>>;
      }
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
  } catch (err) {
    console.error('Failed to query /api/games:', err);
    res.status(500).json({ error: 'Unable to load the NEXORA game catalog.' });
  }
});

app.post('/api/games/sync-community', (_req, res) => {
  res.json({ ok: true, synced: 0 });
});

app.get('/api/games/:id', (req: AuthedRequest, res) => {
  try {
    const rawId = sanitizeString(req.params.id, 64);
    const gameId = rawId === 'nexus-chess' || rawId === 'game_nexus_chess' ? 'chess-void' : rawId;
    let row = db.prepare('SELECT * FROM games WHERE id = ? OR slug = ?').get(gameId, gameId) as
      | Record<string, unknown>
      | undefined;

    if (!row && (gameId === 'chess-void' || gameId === 'game_chess_void')) {
      seedDatabase();
      row = db.prepare('SELECT * FROM games WHERE id = ? OR slug = ?').get(gameId, gameId) as
        | Record<string, unknown>
        | undefined;
    }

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
  } catch (err) {
    console.error('Failed to query /api/games/:id:', err);
    res.status(500).json({ error: 'Unable to load game details.' });
  }
});

app.post('/api/games/:id/play', rateLimit('record_play', 40, 60_000), (req: AuthedRequest, res) => {
  const rawId = sanitizeString(req.params.id, 64);
  const gameId = rawId === 'nexus-chess' || rawId === 'game_nexus_chess' ? 'chess-void' : rawId;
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

// ---------------- CHESS VOID PREFERENCES & SETTINGS ----------------

const CHESS_VALID_THEMES = new Set([
  'classic_brown',
  'tournament_green',
  'ocean_blue',
  'purple_void',
  'midnight_black',
  'marble',
  'wooden',
  'glass',
  'metallic',
  'minimal_white',
  'custom',
]);
const CHESS_VALID_PIECES = new Set([
  'classic_staunton',
  'modern',
  'minimal',
  'wooden',
  'glass',
  'metallic',
  'three_d',
  'artistic',
]);
const CHESS_VALID_BACKGROUNDS = new Set([
  'void_obsidian',
  'midnight_slate',
  'warm_mahogany',
  'emerald_felt',
  'minimal_dark',
  'custom',
]);
const CHESS_VALID_COORDS = new Set(['inside', 'outside', 'none']);
const CHESS_VALID_LEGALS = new Set(['dots', 'rings', 'subtle', 'none']);
const CHESS_VALID_ORI = new Set(['auto', 'white', 'black']);

function sanitizeChessPrefsPayload(raw: unknown) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const hex = (val: unknown, fb: string) =>
    typeof val === 'string' && isValidHexColor(val) ? val : fb;
  const pieceSize = Math.round(clampNum(obj.pieceSize, 64, 92, 80));
  return {
    boardTheme: CHESS_VALID_THEMES.has(String(obj.boardTheme)) ? String(obj.boardTheme) : 'purple_void',
    pieceSet: CHESS_VALID_PIECES.has(String(obj.pieceSet)) ? String(obj.pieceSet) : 'classic_staunton',
    boardBackground: CHESS_VALID_BACKGROUNDS.has(String(obj.boardBackground))
      ? String(obj.boardBackground)
      : 'void_obsidian',
    customBoardBgColor: hex(obj.customBoardBgColor, '#0E101A'),
    customLightSquare: hex(obj.customLightSquare, '#E6DFCE'),
    customDarkSquare: hex(obj.customDarkSquare, '#6E52A8'),
    customLastMoveColor: hex(obj.customLastMoveColor, '#FACC15'),
    pieceSize,
    coordinates: CHESS_VALID_COORDS.has(String(obj.coordinates)) ? String(obj.coordinates) : 'inside',
    lastMoveHighlight: typeof obj.lastMoveHighlight === 'boolean' ? obj.lastMoveHighlight : true,
    legalMoveIndicators: CHESS_VALID_LEGALS.has(String(obj.legalMoveIndicators))
      ? String(obj.legalMoveIndicators)
      : 'dots',
    checkHighlight: typeof obj.checkHighlight === 'boolean' ? obj.checkHighlight : true,
    moveAnimations: typeof obj.moveAnimations === 'boolean' ? obj.moveAnimations : true,
    soundEffects: typeof obj.soundEffects === 'boolean' ? obj.soundEffects : true,
    captureEffects: typeof obj.captureEffects === 'boolean' ? obj.captureEffects : true,
    boardOrientation: CHESS_VALID_ORI.has(String(obj.boardOrientation)) ? String(obj.boardOrientation) : 'auto',
  };
}

app.get('/api/chess/preferences', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT config_json FROM user_chess_preferences WHERE user_id = ?')
    .get(req.user!.id) as { config_json: string } | undefined;
  if (!row) {
    res.json({ config: null });
    return;
  }
  try {
    res.json({ config: sanitizeChessPrefsPayload(JSON.parse(row.config_json)) });
  } catch {
    res.json({ config: null });
  }
});

app.put('/api/chess/preferences', requireAuth, rateLimit('chess_prefs', 40, 60_000), (req: AuthedRequest, res) => {
  const clean = sanitizeChessPrefsPayload(req.body?.config);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_chess_preferences (user_id, config_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`
  ).run(req.user!.id, JSON.stringify(clean), now);
  res.json({ ok: true, config: clean });
});

// ---------------- CHESS PROFILES, GAME HISTORY & LEADERBOARDS ----------------

const CHESS_LEADERBOARD_COLUMNS: Record<string, string> = {
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  classical: 'classical',
  puzzle: 'puzzle_rating',
};

app.get('/api/chess/profile/:username?', (req: AuthedRequest, res) => {
  const paramUsername = sanitizeString(req.params.username, 32);
  let targetUser:
    | { id: string; username: string; bio: string; created_at: string; skill_rating: number }
    | undefined;

  if (paramUsername) {
    targetUser = db
      .prepare('SELECT id, username, bio, created_at, skill_rating FROM users WHERE LOWER(username) = ? OR id = ? LIMIT 1')
      .get(paramUsername.toLowerCase(), paramUsername) as
      | { id: string; username: string; bio: string; created_at: string; skill_rating: number }
      | undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Chess player not found.' });
      return;
    }
  } else {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    targetUser = {
      id: req.user.id,
      username: req.user.username,
      bio: req.user.bio,
      created_at: req.user.created_at,
      skill_rating: req.user.skill_rating,
    };
  }

  const ratings = ensureChessRatingsRow(targetUser.id);
  const ratingHistory = db
    .prepare(
      `SELECT id, category, rating, delta, game_id, created_at
       FROM chess_rating_history
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 120`
    )
    .all(targetUser.id)
    .reverse();

  const recentGames = db
    .prepare(
      `SELECT id, mode, time_control, rated, white_user_id, white_name, white_rating,
              black_user_id, black_name, black_rating, bot_id, result, termination,
              winner_color, white_delta, black_delta, initial_fen, final_fen, is_saved,
              pgn, duration_ms, created_at
       FROM chess_games
       WHERE white_user_id = ? OR black_user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`
    )
    .all(targetUser.id, targetUser.id);

  res.json({
    user: {
      id: targetUser.id,
      username: targetUser.username,
      bio: targetUser.bio || '',
      created_at: targetUser.created_at,
    },
    ratings,
    ratingHistory,
    recentGames,
  });
});

app.get('/api/chess/progression', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const ratings = ensureChessRatingsRow(userId);
  const botRecords = db
    .prepare(
      `SELECT bot_id, wins, losses, draws, fastest_win_moves, best_time_ms, first_beaten_at, last_played_at
       FROM chess_bot_records
       WHERE user_id = ?
       ORDER BY last_played_at DESC`
    )
    .all(userId) as Array<Record<string, unknown>>;

  const recentGames = db
    .prepare(
      `SELECT id, mode, time_control, rated, white_user_id, white_name, white_rating,
              black_user_id, black_name, black_rating, bot_id, result, termination,
              winner_color, white_delta, black_delta, initial_fen, final_fen, is_saved,
              pgn, duration_ms, created_at
       FROM chess_games
       WHERE white_user_id = ? OR black_user_id = ?
       ORDER BY created_at DESC
       LIMIT 60`
    )
    .all(userId, userId);

  const customPositionsCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM custom_positions WHERE user_id = ?')
    .get(userId) as { cnt: number };

  const savedGamesCountRow = db
    .prepare(
      'SELECT COUNT(*) AS cnt FROM chess_games WHERE (white_user_id = ? OR black_user_id = ?) AND is_saved = 1'
    )
    .get(userId, userId) as { cnt: number };

  res.json({
    ratings,
    botRecords,
    recentGames,
    customPositionsCount: Number(customPositionsCountRow?.cnt ?? 0),
    savedGamesCount: Number(savedGamesCountRow?.cnt ?? 0),
  });
});

app.get('/api/chess/custom-positions', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT id, name, fen, mode, created_at, updated_at
       FROM custom_positions
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT 60`
    )
    .all(req.user!.id);
  res.json({ positions: rows });
});

app.post('/api/chess/custom-positions', requireAuth, rateLimit('save_custom_pos', 30, 60_000), (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const nameRaw = sanitizeString(body.name, 48);
  const fen = sanitizeString(body.fen, 128);
  const mode = body.mode === 'experimental' ? 'experimental' : 'standard';

  if (!nameRaw || nameRaw.length < 2) {
    res.status(400).json({ error: 'Position name must be at least 2 characters.' });
    return;
  }
  const { clean: name } = moderateText(nameRaw, 'strict');
  const fenBoard = fen.split(/\s+/)[0] || '';
  if (fenBoard.split('/').length !== 8) {
    res.status(400).json({ error: 'Invalid FEN board string.' });
    return;
  }

  const now = new Date().toISOString();
  const existingId = typeof body.id === 'string' ? sanitizeString(body.id, 64) : '';
  if (existingId) {
    const owned = db
      .prepare('SELECT id FROM custom_positions WHERE id = ? AND user_id = ?')
      .get(existingId, req.user!.id);
    if (owned) {
      db.prepare(
        'UPDATE custom_positions SET name = ?, fen = ?, mode = ?, updated_at = ? WHERE id = ? AND user_id = ?'
      ).run(name, fen, mode, now, existingId, req.user!.id);
      const updated = db
        .prepare('SELECT id, name, fen, mode, created_at, updated_at FROM custom_positions WHERE id = ?')
        .get(existingId);
      res.json({ ok: true, position: updated });
      return;
    }
  }

  const id = `cp_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO custom_positions (id, user_id, name, fen, mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.user!.id, name, fen, mode, now, now);

  res.status(201).json({
    ok: true,
    position: { id, name, fen, mode, created_at: now, updated_at: now },
  });
});

app.delete('/api/chess/custom-positions/:id', requireAuth, (req: AuthedRequest, res) => {
  const posId = sanitizeString(req.params.id, 64);
  const result = db
    .prepare('DELETE FROM custom_positions WHERE id = ? AND user_id = ?')
    .run(posId, req.user!.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Saved position not found.' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/chess/games', requireAuth, (req: AuthedRequest, res) => {
  const limit = Math.round(clampNum(req.query.limit, 1, 100, 40));
  const modeFilter = sanitizeString(req.query.mode, 16).toLowerCase();
  const hasMode = ['online', 'bot', 'local', 'custom', 'experimental'].includes(modeFilter);

  const rows = hasMode
    ? db
        .prepare(
          `SELECT id, mode, time_control, rated, white_user_id, white_name, white_rating,
                  black_user_id, black_name, black_rating, bot_id, result, termination,
                  winner_color, white_delta, black_delta, initial_fen, final_fen, is_saved,
                  pgn, duration_ms, created_at
           FROM chess_games
           WHERE (white_user_id = ? OR black_user_id = ?) AND mode = ?
           ORDER BY created_at DESC
           LIMIT ?`
        )
        .all(req.user!.id, req.user!.id, modeFilter, limit)
    : db
        .prepare(
          `SELECT id, mode, time_control, rated, white_user_id, white_name, white_rating,
                  black_user_id, black_name, black_rating, bot_id, result, termination,
                  winner_color, white_delta, black_delta, initial_fen, final_fen, is_saved,
                  pgn, duration_ms, created_at
           FROM chess_games
           WHERE white_user_id = ? OR black_user_id = ?
           ORDER BY created_at DESC
           LIMIT ?`
        )
        .all(req.user!.id, req.user!.id, limit);

  res.json({ games: rows });
});

app.get('/api/chess/games/:id', (req, res) => {
  const gameId = sanitizeString(req.params.id, 64);
  const row = db
    .prepare(
      `SELECT id, mode, time_control, rated, white_user_id, white_name, white_rating,
              black_user_id, black_name, black_rating, bot_id, result, termination,
              winner_color, white_delta, black_delta, initial_fen, final_fen, is_saved,
              moves_json, pgn, duration_ms, created_at
       FROM chess_games
       WHERE id = ?`
    )
    .get(gameId);
  if (!row) {
    res.status(404).json({ error: 'Chess game record not found.' });
    return;
  }
  res.json({ game: row });
});

app.patch('/api/chess/games/:id/save', requireAuth, (req: AuthedRequest, res) => {
  const gameId = sanitizeString(req.params.id, 64);
  const row = db
    .prepare('SELECT id, is_saved FROM chess_games WHERE id = ? AND (white_user_id = ? OR black_user_id = ?)')
    .get(gameId, req.user!.id, req.user!.id) as { id: string; is_saved: number } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Chess game not found.' });
    return;
  }
  const desired = typeof req.body?.saved === 'boolean' ? (req.body.saved ? 1 : 0) : row.is_saved ? 0 : 1;
  db.prepare('UPDATE chess_games SET is_saved = ? WHERE id = ?').run(desired, gameId);
  res.json({ ok: true, is_saved: Boolean(desired) });
});

app.post('/api/chess/games', requireAuth, rateLimit('save_chess_game', 30, 60_000), (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const modeRaw = sanitizeString(body.mode, 16);
  const mode = ['local', 'bot', 'custom', 'experimental'].includes(modeRaw) ? modeRaw : 'bot';
  const timeControl = sanitizeString(body.time_control, 24) || '5+0';
  const resultRaw = sanitizeString(body.result, 12);
  if (resultRaw !== '1-0' && resultRaw !== '0-1' && resultRaw !== '1/2-1/2') {
    res.status(400).json({ error: 'Invalid chess game result.' });
    return;
  }

  const playerColor = body.playerColor === 'b' ? 'b' : 'w';
  const winnerColor = body.winner_color === 'w' || body.winner_color === 'b' ? body.winner_color : null;
  const termination = sanitizeString(body.termination, 64) || 'Completed';
  const initialFen = body.initial_fen ? sanitizeString(body.initial_fen, 128) : null;
  const finalFen = sanitizeString(body.final_fen, 128);
  const pgn = sanitizeString(body.pgn, 24_000);
  const botId = body.bot_id ? sanitizeString(body.bot_id, 48) : null;
  const isSaved = body.is_saved ? 1 : 0;
  const durationMs = Math.round(clampNum(body.duration_ms, 0, 86_400_000, 0));

  let movesClean: Array<{ san: string; uci?: string }> = [];
  if (Array.isArray(body.moves)) {
    movesClean = (body.moves as Array<Record<string, unknown>>)
      .slice(0, 500)
      .map((m) => ({
        san: sanitizeString(m?.san, 16),
        uci: sanitizeString(m?.uci, 8) || undefined,
      }))
      .filter((m) => m.san.length > 0);
  }
  if (movesClean.length === 0) {
    res.status(400).json({ error: 'Cannot save an empty game without moves.' });
    return;
  }

  const ratings = ensureChessRatingsRow(req.user!.id);
  const playerRating = ratings.rapid;
  const whiteUserId = mode === 'local' ? req.user!.id : playerColor === 'w' ? req.user!.id : null;
  const blackUserId = mode === 'local' ? null : playerColor === 'b' ? req.user!.id : null;
  const whiteName = sanitizeString(body.white_name, 48) || (whiteUserId ? req.user!.username : 'White');
  const blackName = sanitizeString(body.black_name, 48) || (blackUserId ? req.user!.username : 'Black');
  const isInfinitOpponent = botId === 'bot_infinit';
  const whiteRating = whiteUserId
    ? playerRating
    : isInfinitOpponent && playerColor === 'b'
      ? 0
      : Math.round(clampNum(body.white_rating, 100, 3500, 1200));
  const blackRating = blackUserId
    ? playerRating
    : isInfinitOpponent && playerColor === 'w'
      ? 0
      : Math.round(clampNum(body.black_rating, 100, 3500, 1200));

  const id = `cg_${crypto.randomUUID().slice(0, 14)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO chess_games (
       id, mode, time_control, rated, white_user_id, white_name, white_rating,
       black_user_id, black_name, black_rating, bot_id, result, termination,
       winner_color, white_delta, black_delta, initial_fen, final_fen, is_saved,
       moves_json, pgn, duration_ms, created_at
     ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    mode,
    timeControl,
    whiteUserId,
    whiteName,
    whiteRating,
    blackUserId,
    blackName,
    blackRating,
    botId,
    resultRaw,
    termination,
    winnerColor,
    initialFen,
    finalFen,
    isSaved,
    JSON.stringify(movesClean),
    pgn,
    durationMs,
    now
  );

  // Record bot victory/draw/loss progression when facing an AI bot (from standard or custom setup)
  if (botId && mode !== 'local') {
    const playerWon = winnerColor === playerColor;
    const isDraw = winnerColor === null;
    const playerLoss = winnerColor !== null && winnerColor !== playerColor;
    const fullMovesCount = Math.max(1, Math.ceil(movesClean.length / 2));

    db.prepare(
      `INSERT INTO chess_bot_records (
         user_id, bot_id, wins, losses, draws, fastest_win_moves, best_time_ms, first_beaten_at, last_played_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, bot_id) DO UPDATE SET
         wins = chess_bot_records.wins + excluded.wins,
         losses = chess_bot_records.losses + excluded.losses,
         draws = chess_bot_records.draws + excluded.draws,
         fastest_win_moves = CASE
           WHEN excluded.wins = 1 AND (chess_bot_records.fastest_win_moves IS NULL OR excluded.fastest_win_moves < chess_bot_records.fastest_win_moves)
           THEN excluded.fastest_win_moves
           ELSE chess_bot_records.fastest_win_moves
         END,
         best_time_ms = CASE
           WHEN excluded.wins = 1 AND excluded.best_time_ms IS NOT NULL AND (chess_bot_records.best_time_ms IS NULL OR excluded.best_time_ms < chess_bot_records.best_time_ms)
           THEN excluded.best_time_ms
           ELSE chess_bot_records.best_time_ms
         END,
         first_beaten_at = COALESCE(chess_bot_records.first_beaten_at, excluded.first_beaten_at),
         last_played_at = excluded.last_played_at`
    ).run(
      req.user!.id,
      botId,
      playerWon ? 1 : 0,
      playerLoss ? 1 : 0,
      isDraw ? 1 : 0,
      playerWon ? fullMovesCount : null,
      playerWon && durationMs > 0 ? durationMs : null,
      playerWon ? now : null,
      now
    );
  }

  res.json({ ok: true, id });
});

app.get('/api/chess/infinit/capabilities', (_req, res) => {
  res.json({ capabilities: detectInfinitCapabilities() });
});

app.post('/api/chess/infinit/stop', rateLimit('infinit_stop', 120, 60_000), (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};
  const searchId = sanitizeString(body.searchId, 64) || undefined;
  const slot = sanitizeString(body.slot, 24);
  if (body.stopAllBrawl === true) {
    stopBrawlInfinitEngines();
    res.json({ ok: true, stopped: true });
    return;
  }
  const engine = getInfinitEngineForSlot(slot);
  const stopped = engine.stopSearch(searchId);
  res.json({ ok: true, stopped });
});

app.post('/api/chess/infinit/stream', rateLimit('infinit_search', 90, 60_000), async (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};
  const fen = sanitizeString(body.fen, 140);
  if (!fen) {
    res.status(400).json({ error: 'Valid FEN position is required.' });
    return;
  }

  const slot = sanitizeString(body.slot, 24);
  const engine = getInfinitEngineForSlot(slot);
  const caps = detectInfinitCapabilities();
  const searchId = sanitizeString(body.searchId, 64) || `inf_${crypto.randomUUID().slice(0, 12)}`;
  const movetimeMs = Math.round(clampNum(body.movetimeMs, 250, 30_000, 3000));
  const maxDepth = Math.round(clampNum(body.maxDepth, 0, 36, 0));
  const multiPv = Math.round(clampNum(body.multiPv, 1, 5, 1));
  const threads = Math.round(clampNum(body.threads, 1, caps.safeMaxThreads, caps.recommendedThreads));
  const hashMb = Math.round(clampNum(body.hashMb, 16, caps.safeMaxHashMb, caps.recommendedHashMb));

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let streamClosed = false;
  const writeEvent = (event: string, payload: unknown) => {
    if (streamClosed || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  writeEvent('capabilities', caps);

  const { promise, cancel } = engine.startSearch({
    searchId,
    fen,
    movetimeMs,
    maxDepth: maxDepth > 0 ? maxDepth : undefined,
    multiPv,
    threads,
    hashMb,
    onProgress: (snap) => {
      writeEvent('progress', snap);
    },
  });

  res.on('close', () => {
    if (!res.writableEnded) {
      streamClosed = true;
      cancel();
    }
  });

  try {
    const finalSnapshot = await promise;
    writeEvent('complete', finalSnapshot);
  } catch (err) {
    writeEvent('engine_error', {
      error: err instanceof Error ? err.message : 'INFINIT engine search failed.',
    });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

app.post('/api/chess/infinit/explain', rateLimit('infinit_explain', 25, 60_000), async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(503).json({
      error: 'AI Strategic Coach is unavailable because GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const body = isPlainObject(req.body) ? req.body : {};
  const fen = sanitizeString(body.fen, 140);
  if (!fen) {
    res.status(400).json({ error: 'FEN position is required for AI strategic explanation.' });
    return;
  }

  const sideToMove = body.sideToMove === 'b' ? 'Black' : 'White';
  const depth = Math.round(clampNum(body.depth, 0, 99, 0));
  const evalLabel = sanitizeString(body.evalLabel, 32) || '0.00';
  const wdlText = sanitizeString(body.wdlText, 64) || '';
  const bestMoveSan = sanitizeString(body.bestMoveSan, 24) || 'None';
  const rawLines = Array.isArray(body.lines) ? body.lines.slice(0, 5) : [];
  const formattedLines = rawLines
    .map((line, i) => {
      if (!isPlainObject(line)) return '';
      const score = sanitizeString(line.scoreLabel, 20);
      const pv = sanitizeString(line.pvSanText, 160);
      return `${i + 1}. (${score}) ${pv}`;
    })
    .filter(Boolean)
    .join('\n');

  const prompt = [
    `You are an elite grandmaster chess coach explaining a verified Stockfish 17.1 NNUE engine calculation in plain natural language.`,
    `Do NOT invent alternative engine numbers, centipawn scores, or fake depths. Ground every claim strictly in the provided board FEN and verified Stockfish output below.`,
    ``,
    `Position FEN: ${fen}`,
    `Side to Move: ${sideToMove}`,
    `Verified Engine Depth: ${depth}`,
    `Verified Evaluation (White's perspective): ${evalLabel}`,
    wdlText ? `Verified WDL Probabilities: ${wdlText}` : '',
    `Verified Top Move: ${bestMoveSan}`,
    `Verified Principal Variations:`,
    formattedLines || '(No continuation lines provided)',
    ``,
    `Provide a clear, concise chess coaching breakdown covering the position summary, tactical threats/motifs, strategic plans for ${sideToMove}, and why the top candidate move compares favorably against alternatives.`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        temperature: 0.35,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: '2-3 sentence strategic and evaluation summary of the position.',
            },
            tacticalThemes: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '2 to 4 concrete tactical motifs, pins, forks, or king-safety threats.',
            },
            strategicPlans: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '2 to 4 actionable strategic plans or pawn-break ideas.',
            },
            candidateComparison: {
              type: Type.STRING,
              description: 'Concise comparison explaining why the top engine move outperforms alternatives.',
            },
          },
          required: ['summary', 'tacticalThemes', 'strategicPlans', 'candidateComparison'],
        },
      },
    });

    const text = response.text;
    if (!text) {
      res.status(502).json({ error: 'AI Strategic Coach returned an empty response.' });
      return;
    }

    const parsed = JSON.parse(text) as {
      summary: string;
      tacticalThemes: string[];
      strategicPlans: string[];
      candidateComparison: string;
    };

    res.json({
      explanation: {
        summary: String(parsed.summary || ''),
        tacticalThemes: Array.isArray(parsed.tacticalThemes)
          ? parsed.tacticalThemes.slice(0, 5).map(String)
          : [],
        strategicPlans: Array.isArray(parsed.strategicPlans)
          ? parsed.strategicPlans.slice(0, 5).map(String)
          : [],
        candidateComparison: String(parsed.candidateComparison || ''),
        model: 'gemini-4-hydrogen',
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to generate AI strategic explanation.',
    });
  }
});

app.post('/api/chess/brawl/dialogue', rateLimit('brawl_dialogue', 90, 60_000), async (req, res) => {
  const clients = getSharedGeminiClients();
  if (!clients) {
    res.status(503).json({
      error: 'AI Character Dialogue is unavailable because GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const body = isPlainObject(req.body) ? req.body : {};
  const speaker = isPlainObject(body.speaker) ? body.speaker : {};
  const opponent = isPlainObject(body.opponent) ? body.opponent : {};
  const gameContext = isPlainObject(body.gameContext) ? body.gameContext : {};

  const speakerName = sanitizeString(speaker.name, 48);
  const opponentName = sanitizeString(opponent.name, 48);
  if (!speakerName || !opponentName) {
    res.status(400).json({ error: 'Speaker and opponent profiles are required.' });
    return;
  }

  const speakerRating = sanitizeString(speaker.ratingLabel, 32) || 'Unrated';
  const speakerTier = sanitizeString(speaker.tier, 32) || 'Challenger';
  const speakerArchetype = sanitizeString(speaker.archetype, 80) || 'Tactical AI';
  const speakerDirective = sanitizeString(speaker.personalityDirective, 300) || 'Focused chess player.';
  const speakerCadence = sanitizeString(speaker.speechCadence, 120) || 'Clear natural cadence.';
  const speakerIsInfinit = Boolean(speaker.isInfinit);

  const opponentRating = sanitizeString(opponent.ratingLabel, 32) || 'Unrated';
  const opponentArchetype = sanitizeString(opponent.archetype, 80) || 'Chess opponent';

  const ply = Math.round(clampNum(gameContext.ply, 0, 500, 0));
  const moveSan = sanitizeString(gameContext.moveSan, 24) || 'Opening';
  const moverSide = gameContext.moverColor === 'b' ? 'Black' : 'White';
  const speakerSide = gameContext.speakerColor === 'b' ? 'Black' : 'White';
  const evalAfterLabel = sanitizeString(gameContext.evalAfterLabel, 32) || '0.00';
  const evalBeforeLabel = sanitizeString(gameContext.evalBeforeLabel, 32) || '0.00';
  const materialSummary = sanitizeString(gameContext.materialSummary, 80) || 'Even material';
  const speakerAdvantage = sanitizeString(gameContext.speakerStanding, 40) || 'Balanced';
  const phase = sanitizeString(gameContext.phase, 32) || 'middlegame';
  const recentMoves = sanitizeString(gameContext.recentMoves, 180) || '';
  const eventTags = Array.isArray(gameContext.eventTags)
    ? gameContext.eventTags.slice(0, 6).map((t) => sanitizeString(t, 32)).filter(Boolean)
    : [];

  const rawHistory = Array.isArray(body.conversationHistory) ? body.conversationHistory.slice(-12) : [];
  const historyLines = rawHistory
    .map((entry) => {
      if (!isPlainObject(entry)) return '';
      const who = sanitizeString(entry.speakerName, 40);
      const emo = sanitizeString(entry.emotion, 24);
      const line = sanitizeString(entry.text, 220);
      return who && line ? `${who} (${emo || 'neutral'}): "${line}"` : '';
    })
    .filter(Boolean)
    .join('\n');

  const prompt = [
    `You are roleplaying a distinct chess persona inside NEXORA Engine DEATHBATTEL (an AI-vs-AI spectator chess arena).`,
    `Generate ONE completely fresh, unscripted in-character spoken remark right now.`,
    ``,
    `YOUR CHARACTER:`,
    `- Name: ${speakerName} (${speakerRating}, Tier: ${speakerTier})`,
    `- Playing As: ${speakerSide}`,
    `- Archetype: ${speakerArchetype}`,
    `- Personality & Voice Style: ${speakerDirective}`,
    `- Cadence: ${speakerCadence}`,
    speakerIsInfinit
      ? `- SPECIAL INFINIT RULE: You are ∞ INFINIT. Speak very concisely (1 short sentence or 2 terse phrases max), deeply calm, razor-precise, slightly enigmatic, never boastful or emotional, never slang.`
      : `- Keep dialogue punchy and speakable aloud (1 to 2 natural sentences, ~6 to 26 words).`,
    ``,
    `OPPONENT:`,
    `- Name: ${opponentName} (${opponentRating}, ${opponentArchetype})`,
    ``,
    `VERIFIED BOARD STATE (NEVER INVENT FAKE MOVES OR NUMBERS):`,
    `- Ply: ${ply} · Last Move Played: ${moverSide} played ${moveSan}`,
    `- Verified Stockfish Evaluation Shift: ${evalBeforeLabel} -> ${evalAfterLabel} (White perspective)`,
    `- Your Position Standing: ${speakerAdvantage} · Material: ${materialSummary} · Phase: ${phase}`,
    recentMoves ? `- Recent Sequence: ${recentMoves}` : '',
    eventTags.length > 0 ? `- Verified Events This Move: ${eventTags.join(', ')}` : '',
    ``,
    `RECENT CONVERSATION MEMORY IN THIS BATTLE:`,
    historyLines || '(No previous dialogue yet — this is the opening exchange of the duel.)',
    ``,
    `STRICT RULES:`,
    `1. Reply naturally to your opponent's latest remark if present, OR react directly to the verified board events (e.g. blunder, sacrifice, check, checkmate, tactical surprise, comeback, draw, opening clash).`,
    `2. NEVER repeat phrases, jokes, or opening lines already present in RECENT CONVERSATION MEMORY.`,
    `3. NEVER invent centipawn scores, chess moves that did not happen, or false claims about the position.`,
    `4. Stay 100% consistent with your character identity while letting your emotion reflect the real game situation.`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await clients.ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'Generate vivid, concise, non-repetitive character chess dialogue grounded strictly in the provided verified chess game state and conversation history.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            text: {
              type: Type.STRING,
              description: 'Spoken dialogue line (1 to 2 crisp sentences, no quotation marks or speaker name prefix).',
            },
            emotion: {
              type: Type.STRING,
              enum: [
                'confident',
                'amused',
                'frustrated',
                'excited',
                'provocative',
                'calm',
                'guarded',
                'decisive',
                'respectful',
              ],
              description: 'Primary vocal emotion matching the current game state and character.',
            },
            deliveryDirection: {
              type: Type.STRING,
              description: 'Short vocal direction cue for TTS delivery (3-8 words), e.g., "amused, poised, unhurried" or "sharp frustration, clipped cadence".',
            },
          },
          required: ['text', 'emotion', 'deliveryDirection'],
        },
      },
    });

    const rawText = response.text;
    if (!rawText) {
      res.status(502).json({ error: 'Dialogue model returned an empty response.' });
      return;
    }

    const parsed = JSON.parse(rawText) as {
      text: string;
      emotion: string;
      deliveryDirection: string;
    };

    const cleanedText = sanitizeString(parsed.text, 320).replace(/^["']|["']$/g, '').trim();
    if (!cleanedText) {
      res.status(502).json({ error: 'Dialogue model produced empty dialogue text.' });
      return;
    }

    res.json({
      dialogue: {
        text: cleanedText,
        emotion: sanitizeString(parsed.emotion, 24) || 'calm',
        deliveryDirection: sanitizeString(parsed.deliveryDirection, 80) || 'clear natural pacing',
        model: 'gemini-4-hydrogen',
      },
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to generate AI character dialogue.',
    });
  }
});

app.post('/api/chess/brawl/commentary', rateLimit('brawl_commentary', 60, 60_000), async (req, res) => {
  const clients = getSharedGeminiClients();
  if (!clients) {
    res.status(503).json({
      error: 'Live Commentary is unavailable because GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const body = isPlainObject(req.body) ? req.body : {};
  const whiteName = sanitizeString(body.whiteName, 48) || 'White Engine';
  const blackName = sanitizeString(body.blackName, 48) || 'Black Engine';
  const moveSan = sanitizeString(body.moveSan, 24);
  const ply = Math.round(clampNum(body.ply, 1, 500, 1));
  const fen = sanitizeString(body.fen, 140);
  const evalBeforeLabel = sanitizeString(body.evalBeforeLabel, 32) || '0.00';
  const evalAfterLabel = sanitizeString(body.evalAfterLabel, 32) || '0.00';
  const bestLineSan = sanitizeString(body.bestLineSan, 140) || '';
  const eventTags = Array.isArray(body.eventTags)
    ? body.eventTags.slice(0, 6).map((t) => sanitizeString(t, 32)).filter(Boolean)
    : [];

  if (!moveSan || !fen) {
    res.status(400).json({ error: 'Move SAN and FEN are required for live commentary.' });
    return;
  }

  const prompt = [
    `You are the live tournament chess commentator for NEXORA ENGINE DEATHBATTEL.`,
    `Explain why this move matters based STRICTLY on verified Stockfish data.`,
    ``,
    `Match: ${whiteName} (White) vs ${blackName} (Black)`,
    `Ply ${ply}: ${ply % 2 === 1 ? 'White' : 'Black'} just played ${moveSan}`,
    `Current FEN: ${fen}`,
    `Verified Engine Evaluation (White perspective): ${evalBeforeLabel} -> ${evalAfterLabel}`,
    bestLineSan ? `Verified Engine Best Continuation: ${bestLineSan}` : '',
    eventTags.length > 0 ? `Detected Events: ${eventTags.join(', ')}` : '',
    ``,
    `Provide a punchy 4-8 word broadcast headline and 1-2 crisp analytical sentences explaining tactical threats, sacrifices, structural impact, or critical turning points. Never invent numbers or moves.`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await clients.ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING, description: 'Short 4-8 word broadcast call.' },
            commentary: { type: Type.STRING, description: '1-2 concise sentences of chess insight grounded in verified evaluation.' },
          },
          required: ['headline', 'commentary'],
        },
      },
    });

    const rawText = response.text;
    if (!rawText) {
      res.status(502).json({ error: 'Live commentary model returned an empty response.' });
      return;
    }

    const parsed = JSON.parse(rawText) as { headline: string; commentary: string };
    res.json({
      entry: {
        headline: sanitizeString(parsed.headline, 100) || `Move ${Math.ceil(ply / 2)}: ${moveSan}`,
        commentary: sanitizeString(parsed.commentary, 360) || '',
        model: 'gemini-4-hydrogen',
      },
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to generate live commentary.',
    });
  }
});

app.post('/api/chess/brawl/tts', rateLimit('brawl_tts', 100, 60_000), async (req, res) => {
  const clients = getSharedGeminiClients();
  if (!clients) {
    res.status(503).json({
      error: 'Character Voice TTS is unavailable because GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const body = isPlainObject(req.body) ? req.body : {};
  const text = sanitizeString(body.text, 340);
  const voiceName = sanitizeString(body.voiceName, 24) || 'Kore';
  const stylePrompt = sanitizeString(body.stylePrompt, 240) || 'Clear natural chess speaker';
  const botId = sanitizeString(body.botId, 48) || 'default';
  const requestedModel =
    body.ttsModel === 'gemini-3.8-flash-tts' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';

  if (!text) {
    res.status(400).json({ error: 'Text is required for character TTS synthesis.' });
    return;
  }

  const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr', 'Orus', 'Leda', 'Aoede']);
  const safeVoice = allowedVoices.has(voiceName) ? voiceName : 'Kore';

  const cacheKey = `${requestedModel}|${botId}|${safeVoice}|${stylePrompt.toLowerCase()}|${text}`;
  const cached = getCachedTtsClip(cacheKey);
  if (cached) {
    res.json({
      audioBase64: cached.data,
      mimeType: cached.mimeType,
      cached: true,
      model: requestedModel,
    });
    return;
  }

  try {
    const response = await clients.ttsAi.models.generateContent({
      model: requestedModel,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text,
              speechMetadata: {
                style: stylePrompt,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: safeVoice },
          },
        },
      },
    });

    const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    const base64Audio = inlineData?.data;
    if (!base64Audio) {
      res.status(502).json({ error: 'TTS model returned empty audio output.' });
      return;
    }
    const mimeType = inlineData?.mimeType || 'audio/wav';
    setCachedTtsClip(cacheKey, { data: base64Audio, mimeType });

    res.json({
      audioBase64: base64Audio,
      mimeType,
      cached: false,
      model: requestedModel,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to synthesize character voice audio.',
    });
  }
});

app.get('/api/chess/leaderboard', (req: AuthedRequest, res) => {
  const catParam = sanitizeString(req.query.category, 16).toLowerCase();
  const category = CHESS_LEADERBOARD_COLUMNS[catParam] ? catParam : 'blitz';
  const col = CHESS_LEADERBOARD_COLUMNS[category];

  if (req.user) {
    ensureChessRatingsRow(req.user.id);
  }

  const rows = db
    .prepare(
      `SELECT r.user_id, u.username, r.${col} AS rating, r.bullet, r.blitz, r.rapid, r.classical,
              r.puzzle_rating, r.games_played, r.wins, r.losses, r.draws, r.best_puzzle_streak
       FROM chess_ratings r
       JOIN users u ON u.id = r.user_id
       WHERE u.id != 'usr_nexus_dev'
       ORDER BY r.${col} DESC, r.games_played DESC, r.wins DESC, u.username ASC
       LIMIT 50`
    )
    .all() as Array<Record<string, unknown>>;

  const entries = rows.map((row, idx) => ({
    rank: idx + 1,
    user_id: String(row.user_id),
    username: String(row.username),
    rating: Number(row.rating),
    bullet: Number(row.bullet),
    blitz: Number(row.blitz),
    rapid: Number(row.rapid),
    classical: Number(row.classical),
    puzzle_rating: Number(row.puzzle_rating),
    games_played: Number(row.games_played),
    wins: Number(row.wins),
    losses: Number(row.losses),
    draws: Number(row.draws),
    best_puzzle_streak: Number(row.best_puzzle_streak),
  }));

  let myEntry: (typeof entries)[number] | null = null;
  if (req.user) {
    myEntry = entries.find((e) => e.user_id === req.user!.id) || null;
    if (!myEntry) {
      const meRatings = ensureChessRatingsRow(req.user.id);
      const myVal = Number((meRatings as Record<string, unknown>)[col] ?? 1200);
      const higherCount = db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM chess_ratings r
           JOIN users u ON u.id = r.user_id
           WHERE u.id != 'usr_nexus_dev' AND r.${col} > ?`
        )
        .get(myVal) as { cnt: number };
      myEntry = {
        rank: Number(higherCount.cnt) + 1,
        user_id: req.user.id,
        username: req.user.username,
        rating: myVal,
        bullet: meRatings.bullet,
        blitz: meRatings.blitz,
        rapid: meRatings.rapid,
        classical: meRatings.classical,
        puzzle_rating: meRatings.puzzle_rating,
        games_played: meRatings.games_played,
        wins: meRatings.wins,
        losses: meRatings.losses,
        draws: meRatings.draws,
        best_puzzle_streak: meRatings.best_puzzle_streak,
      };
    }
  }

  res.json({ category, entries, myEntry });
});

app.get('/api/chess/puzzles/status', (req: AuthedRequest, res) => {
  const now = new Date();
  const dailyPuzzleDate = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
  const dailyPuzzleId = sanitizeString(req.query.dailyId, 32);

  if (!req.user) {
    res.json({
      puzzle_rating: 1200,
      puzzle_streak: 0,
      best_puzzle_streak: 0,
      solvedIds: [],
      dailySolvedToday: false,
      dailyPuzzleDate,
    });
    return;
  }

  const ratings = ensureChessRatingsRow(req.user.id);
  const rows = db
    .prepare('SELECT puzzle_id, solved, solved_at FROM chess_puzzle_progress WHERE user_id = ? AND solved = 1')
    .all(req.user.id) as Array<{ puzzle_id: string; solved: number; solved_at: string }>;

  const solvedIds = rows.map((r) => r.puzzle_id);
  const dailySolvedToday = dailyPuzzleId
    ? rows.some((r) => r.puzzle_id === dailyPuzzleId && String(r.solved_at || '').startsWith(dailyPuzzleDate))
    : rows.some((r) => String(r.solved_at || '').startsWith(dailyPuzzleDate));

  res.json({
    puzzle_rating: ratings.puzzle_rating,
    puzzle_streak: ratings.puzzle_streak,
    best_puzzle_streak: ratings.best_puzzle_streak,
    solvedIds,
    dailySolvedToday,
    dailyPuzzleDate,
  });
});

app.post('/api/chess/puzzles/attempt', requireAuth, rateLimit('chess_puzzle_attempt', 60, 60_000), (req: AuthedRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const puzzleId = sanitizeString(body.puzzleId, 48);
  const puzzleRating = Math.round(clampNum(body.puzzleRating, 400, 3000, 1200));
  const solved = Boolean(body.solved);
  const usedHint = Boolean(body.usedHint);

  if (!puzzleId) {
    res.status(400).json({ error: 'Missing puzzleId.' });
    return;
  }

  const ratings = ensureChessRatingsRow(req.user!.id);
  const currentRating = ratings.puzzle_rating;
  const expected = 1 / (1 + Math.pow(10, (puzzleRating - currentRating) / 400));
  const score = solved ? (usedHint ? 0.5 : 1) : 0;
  let delta = Math.round(24 * (score - expected));
  if (solved && !usedHint && delta < 4) delta = 4;
  if (!solved && delta > -4) delta = -4;

  const newRating = Math.max(400, Math.min(3200, currentRating + delta));
  const newStreak = solved && !usedHint ? ratings.puzzle_streak + 1 : 0;
  const newBest = Math.max(ratings.best_puzzle_streak, newStreak);
  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE chess_ratings
     SET puzzle_rating = ?, puzzle_streak = ?, best_puzzle_streak = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(newRating, newStreak, newBest, nowIso, req.user!.id);

  db.prepare(
    `INSERT INTO chess_rating_history (id, user_id, category, rating, delta, game_id, created_at)
     VALUES (?, ?, 'puzzle', ?, ?, ?, ?)`
  ).run(`crh_${crypto.randomUUID().slice(0, 14)}`, req.user!.id, newRating, delta, puzzleId, nowIso);

  db.prepare(
    `INSERT INTO chess_puzzle_progress (user_id, puzzle_id, solved, attempts, solved_at)
     VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(user_id, puzzle_id) DO UPDATE SET
       solved = CASE WHEN chess_puzzle_progress.solved = 1 OR excluded.solved = 1 THEN 1 ELSE 0 END,
       attempts = chess_puzzle_progress.attempts + 1,
       solved_at = CASE WHEN excluded.solved = 1 THEN excluded.solved_at ELSE chess_puzzle_progress.solved_at END`
  ).run(req.user!.id, puzzleId, solved ? 1 : 0, nowIso);

  res.json({
    ok: true,
    puzzle_rating: newRating,
    delta,
    puzzle_streak: newStreak,
    best_puzzle_streak: newBest,
  });
});

app.get('/api/chess/openings/stats', (req, res) => {
  const rawUci = sanitizeString(req.query.uci, 600);
  const prefixUci = rawUci
    ? rawUci
        .split(/[\s,]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(s))
    : [];

  const rows = db
    .prepare(
      `SELECT moves_json, result, winner_color
       FROM chess_games
       WHERE (initial_fen IS NULL OR initial_fen = '') AND mode IN ('online', 'bot', 'local')
       ORDER BY created_at DESC LIMIT 1000`
    )
    .all() as Array<{ moves_json: string; result: string; winner_color: string | null }>;

  let totalGames = 0;
  let whiteWins = 0;
  let draws = 0;
  let blackWins = 0;

  const nextMap = new Map<
    string,
    { uci: string; san: string; games: number; whiteWins: number; draws: number; blackWins: number }
  >();

  for (const row of rows) {
    let moves: Array<{ san?: string; uci?: string }> = [];
    try {
      const parsed = JSON.parse(row.moves_json);
      if (Array.isArray(parsed)) moves = parsed;
    } catch {
      continue;
    }
    if (moves.length < prefixUci.length) continue;

    let matches = true;
    for (let i = 0; i < prefixUci.length; i++) {
      if ((moves[i]?.uci || '').toLowerCase() !== prefixUci[i]) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;

    totalGames += 1;
    const isW = row.winner_color === 'w' || row.result === '1-0';
    const isB = row.winner_color === 'b' || row.result === '0-1';
    if (isW) whiteWins += 1;
    else if (isB) blackWins += 1;
    else draws += 1;

    const nextMove = moves[prefixUci.length];
    if (nextMove && nextMove.uci && nextMove.san) {
      const key = nextMove.uci.toLowerCase();
      const existing = nextMap.get(key) || {
        uci: key,
        san: String(nextMove.san),
        games: 0,
        whiteWins: 0,
        draws: 0,
        blackWins: 0,
      };
      existing.games += 1;
      if (isW) existing.whiteWins += 1;
      else if (isB) existing.blackWins += 1;
      else existing.draws += 1;
      nextMap.set(key, existing);
    }
  }

  const continuations = Array.from(nextMap.values())
    .sort((a, b) => b.games - a.games)
    .slice(0, 14);

  res.json({
    prefixUci,
    totalGames,
    whiteWins,
    draws,
    blackWins,
    continuations,
  });
});

// ---------------- NEXORA BRAWL ASSISTANT & ANDROID APK RELEASE ----------------

app.get('/api/chess/brawl/bots', (_req, res) => {
  res.json({ bots: OFFICIAL_NEXUS_BOT_SPECS });
});

app.post('/api/chess/brawl/suggest', rateLimit('brawl_suggest', 90, 60_000), async (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};
  if (body.brawlActive !== true) {
    res.status(403).json({
      error: 'BRAWL is inactive. Activate BRAWL explicitly to request move suggestions.',
      code: 'BRAWL_INACTIVE',
    });
    return;
  }
  const boardContext = typeof body.boardContext === 'string' ? sanitizeString(body.boardContext, 32) : 'analysis';
  if (boardContext === 'pvp_live') {
    res.status(403).json({
      error: 'BRAWL move suggestions are disabled during live PvP matches for Fair Play.',
      code: 'FAIR_PLAY_LOCKED',
    });
    return;
  }

  const fen = sanitizeString(body.fen, 140);
  const parsed = fen ? fenToState(fen) : null;
  if (!parsed) {
    res.status(400).json({ error: 'Valid FEN position is required.' });
    return;
  }

  const botId = typeof body.botId === 'string' ? sanitizeString(body.botId, 64) : 'bot_strategist_1800';
  const botSpec = getOfficialBotSpecById(botId);

  const legal = generateLegalMoves(parsed);
  if (legal.length === 0) {
    res.json({
      bestMoveUci: null,
      bestMoveSan: null,
      scoreCp: 0,
      mateIn: null,
      evalLabel: '0.00',
      depth: 0,
      pvSan: [],
      computeMs: 0,
      botId: botSpec.id,
      botName: botSpec.name,
      rating: botSpec.rating,
      tier: botSpec.tier,
      explanation: 'No legal moves remain in this position.',
    });
    return;
  }

  const speed = body.speed === 'deep' ? 'deep' : 'fast';
  const maxAllowedMs = 15000;
  const requestedMs =
    typeof body.movetimeMs === 'number' && Number.isFinite(body.movetimeMs)
      ? Math.max(250, Math.min(maxAllowedMs, Math.round(body.movetimeMs)))
      : botSpec.isInfinit
        ? 1400
        : Math.max(250, Math.min(maxAllowedMs, botSpec.moveTimeMs || (speed === 'deep' ? 1200 : 650)));
  const personality = typeof body.personality === 'string' ? body.personality : 'balanced';
  const engine = getInfinitEngineForSlot('brawl_assist');
  const caps = detectInfinitCapabilities();
  const startedAt = Date.now();

  try {
    const searchId = `brw_${crypto.randomUUID().slice(0, 10)}`;
    const isFullStrength = Boolean(botSpec.isInfinit || botSpec.rating >= 3000);
    const limitStrengthElo =
      !isFullStrength && botSpec.rating >= 1320 && botSpec.rating <= 2950
        ? botSpec.limitStrengthElo
        : null;
    const maxDepth = botSpec.isInfinit
      ? 0
      : botSpec.maxDepth > 0
        ? botSpec.maxDepth
        : 22;

    const coldBootGraceMs = engine.isReady() ? 900 : 5500;
    const { promise, cancel } = engine.startSearch({
      searchId,
      fen,
      movetimeMs: Math.max(200, requestedMs - 35),
      maxDepth,
      multiPv: 1,
      threads: botSpec.isInfinit ? caps.recommendedThreads : 1,
      hashMb: botSpec.isInfinit ? Math.min(128, caps.recommendedHashMb) : 32,
      skillLevel: botSpec.skillLevel,
      limitStrengthElo,
    });

    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
    const deadlinePromise = new Promise<null>((resolve) => {
      deadlineTimer = setTimeout(() => {
        cancel();
        resolve(null);
      }, requestedMs + coldBootGraceMs);
    });

    const snap = await Promise.race([promise, deadlinePromise]).finally(() => {
      if (deadlineTimer) clearTimeout(deadlineTimer);
    });
    if (!snap || !snap.bestMoveUci) {
      res.status(503).json({
        error: 'Chess engine is currently unavailable.',
        unavailable: true,
        botId: botSpec.id,
        botName: botSpec.name,
      });
      return;
    }

    const mv = parseUciMove(parsed, snap.bestMoveUci);
    if (!mv) {
      res.status(503).json({
        error: 'Chess engine returned an invalid move for this position.',
        unavailable: true,
        botId: botSpec.id,
        botName: botSpec.name,
      });
      return;
    }

    const after = applyMove(parsed, mv);
    const opp = parsed.turn === 'w' ? 'b' : 'w';
    const isCheck = isInCheck(after.board, opp);
    const isCheckmate = isCheck && generateLegalMoves(after).length === 0;
    const chosenUci = `${coordToSquare(mv.fr, mv.fc)}${coordToSquare(mv.tr, mv.tc)}${mv.promo || ''}`;
    const chosenSan = snap.bestMoveSan || toAlgebraic(parsed, mv, after);
    const chosenScore = snap.scoreCp;
    const chosenMate = snap.mateIn;
    const chosenPvSan = snap.lines[0]?.pvSan || [chosenSan];

    const evalLabel =
      chosenMate !== null && chosenMate !== 0
        ? `${chosenMate > 0 ? '+' : '-'}M${Math.abs(chosenMate)}`
        : chosenScore !== null
          ? `${chosenScore / 100 >= 0 ? '+' : ''}${(chosenScore / 100).toFixed(2)}`
          : '0.00';

    const evalText =
      chosenMate !== null && chosenMate !== 0
        ? `Mate in ${Math.abs(chosenMate)}`
        : chosenScore !== null
          ? `Eval ${(chosenScore / 100) >= 0 ? '+' : ''}${(chosenScore / 100).toFixed(2)}`
          : 'Balanced';

    res.json({
      bestMoveUci: chosenUci,
      bestMoveSan: chosenSan,
      fromSquare: coordToSquare(mv.fr, mv.fc),
      toSquare: coordToSquare(mv.tr, mv.tc),
      piece: parsed.board[mv.fr][mv.fc]?.type || 'p',
      captured: mv.enPassant ? 'p' : parsed.board[mv.tr][mv.tc]?.type || null,
      promo: mv.promo || null,
      isCheck,
      isCheckmate,
      scoreCp: chosenScore,
      mateIn: chosenMate,
      evalLabel,
      depth: snap.depth,
      pvSan: chosenPvSan,
      computeMs: Math.max(1, Date.now() - startedAt),
      botId: botSpec.id,
      botName: botSpec.name,
      rating: botSpec.rating,
      tier: botSpec.tier,
      personality,
      isProvisional: Date.now() - startedAt >= requestedMs,
      explanation: chosenSan
        ? `${chosenSan} (${evalText}, depth ${snap.depth}).`
        : 'Engine suggestion ready.',
    });
  } catch (err) {
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Chess engine is currently unavailable.';
    res.status(503).json({
      error: message,
      unavailable: true,
    });
  }
});

const ANDROID_APP_ID = 'com.nexus.brawl';
const ANDROID_DEFAULT_VERSION = '1.404.05';
const ANDROID_DEFAULT_VERSION_CODE = 281;
const ANDROID_DEFAULT_GITHUB_REPO = 'N1SHPAXA/NEXORA';
const ANDROID_APK_CACHE_TTL_MS = 2 * 60 * 1000;

interface AndroidApkReleaseInfo {
  available: boolean;
  source: 'local' | 'github-release' | 'configured-url' | 'none';
  appName: string;
  packageId: string;
  version: string;
  versionCode: number;
  filename: string;
  sizeBytes: number;
  sha256: string | null;
  certSha256: string | null;
  minSdk: number;
  minAndroid: string;
  publishedAt: string | null;
  downloadUrl: string | null;
  directAssetUrl: string | null;
  releaseUrl: string | null;
  workflowUrl: string;
  githubRepo: string;
  localFilePath: string | null;
  reason: string | null;
}

const localApkShaCache = new Map<string, { sig: string; sha256: string }>();
let remoteApkCache: { key: string; fetchedAt: number; info: AndroidApkReleaseInfo } | null = null;

function sanitizeGithubRepo(raw: string): string {
  const cleaned = raw.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned) ? cleaned : ANDROID_DEFAULT_GITHUB_REPO;
}

function getSafeConfiguredApkUrl(): string | null {
  const raw = String(process.env.NEXUS_BRAWL_APK_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.pathname.toLowerCase().endsWith('.apk')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function getLocalAndroidApkInfo(githubRepo: string): AndroidApkReleaseInfo | null {
  const androidDownloadsDir = path.resolve(ROOT_DIR, 'downloads/android');
  if (!fs.existsSync(androidDownloadsDir)) return null;
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(androidDownloadsDir).filter((f) => f.toLowerCase().endsWith('.apk'));
  } catch {
    return null;
  }
  if (!entries.length) return null;
  entries.sort((a, b) => {
    const sa = fs.statSync(path.join(androidDownloadsDir, a)).mtimeMs;
    const sb = fs.statSync(path.join(androidDownloadsDir, b)).mtimeMs;
    return sb - sa;
  });
  const filename = entries[0];
  const filePath = path.join(androidDownloadsDir, filename);
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 1024) return null;
    const sig = `${stat.size}:${stat.mtimeMs}`;
    let sha256 = localApkShaCache.get(filePath)?.sig === sig ? localApkShaCache.get(filePath)!.sha256 : '';
    if (!sha256) {
      const hash = crypto.createHash('sha256');
      hash.update(fs.readFileSync(filePath));
      sha256 = hash.digest('hex');
      localApkShaCache.set(filePath, { sig, sha256 });
    }
    let meta: Partial<{ version: string; versionCode: number; certSha256: string; builtAt: string }> = {};
    const metaPath = path.join(androidDownloadsDir, 'release-metadata.json');
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as typeof meta;
      } catch {
        // ignore invalid metadata file
      }
    }
    const verMatch = filename.match(/(\d+\.\d+\.\d+)/);
    return {
      available: true,
      source: 'local',
      appName: 'NEXORA',
      packageId: ANDROID_APP_ID,
      version: meta.version || verMatch?.[1] || ANDROID_DEFAULT_VERSION,
      versionCode: Number(meta.versionCode) || ANDROID_DEFAULT_VERSION_CODE,
      filename,
      sizeBytes: stat.size,
      sha256,
      certSha256: meta.certSha256 || null,
      minSdk: 26,
      minAndroid: 'Android 8.0+',
      publishedAt: meta.builtAt || new Date(stat.mtimeMs).toISOString(),
      downloadUrl: '/api/brawl/download/nexus-brawl.apk',
      directAssetUrl: null,
      releaseUrl: `https://github.com/${githubRepo}/releases`,
      workflowUrl: `https://github.com/${githubRepo}/actions/workflows/android-release.yml`,
      githubRepo,
      localFilePath: filePath,
      reason: null,
    };
  } catch {
    return null;
  }
}

async function resolveAndroidApkRelease(forceRefresh = false): Promise<AndroidApkReleaseInfo> {
  const githubRepo = sanitizeGithubRepo(String(process.env.NEXUS_BRAWL_GITHUB_REPO || ANDROID_DEFAULT_GITHUB_REPO));
  const workflowUrl = `https://github.com/${githubRepo}/actions/workflows/android-release.yml`;
  const releasesPageUrl = `https://github.com/${githubRepo}/releases`;

  const local = getLocalAndroidApkInfo(githubRepo);
  if (local) return local;

  const configuredUrl = getSafeConfiguredApkUrl();
  if (configuredUrl) {
    const filename = path.basename(new URL(configuredUrl).pathname) || `NEXORA-${ANDROID_DEFAULT_VERSION}.apk`;
    return {
      available: true,
      source: 'configured-url',
      appName: 'NEXORA',
      packageId: ANDROID_APP_ID,
      version: filename.match(/(\d+\.\d+\.\d+)/)?.[1] || ANDROID_DEFAULT_VERSION,
      versionCode: ANDROID_DEFAULT_VERSION_CODE,
      filename,
      sizeBytes: 0,
      sha256: null,
      certSha256: null,
      minSdk: 26,
      minAndroid: 'Android 8.0+',
      publishedAt: null,
      downloadUrl: '/api/brawl/download/nexus-brawl.apk',
      directAssetUrl: configuredUrl,
      releaseUrl: releasesPageUrl,
      workflowUrl,
      githubRepo,
      localFilePath: null,
      reason: null,
    };
  }

  const cacheKey = githubRepo;
  if (!forceRefresh && remoteApkCache && remoteApkCache.key === cacheKey && Date.now() - remoteApkCache.fetchedAt < ANDROID_APK_CACHE_TTL_MS) {
    return remoteApkCache.info;
  }

  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'nexus-brawl-server',
    };
    const ghToken = String(process.env.GITHUB_TOKEN || '').trim();
    if (ghToken) {
      headers.Authorization = `Bearer ${ghToken}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`https://api.github.com/repos/${githubRepo}/releases?per_page=10`, {
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (resp.ok) {
      const releases = (await resp.json()) as Array<{
        draft?: boolean;
        tag_name?: string;
        html_url?: string;
        published_at?: string;
        assets?: Array<{
          name?: string;
          size?: number;
          browser_download_url?: string;
          digest?: string;
        }>;
      }>;
      let bestCandidate: AndroidApkReleaseInfo | null = null;
      for (const rel of releases) {
        if (rel.draft || !Array.isArray(rel.assets)) continue;
        const apkAsset = rel.assets.find(
          (a) =>
            typeof a.name === 'string' &&
            a.name.toLowerCase().endsWith('.apk') &&
            typeof a.browser_download_url === 'string' &&
            a.browser_download_url.startsWith('https://')
        );
        if (!apkAsset) continue;

        let sha256: string | null = null;
        if (typeof apkAsset.digest === 'string' && apkAsset.digest.startsWith('sha256:')) {
          sha256 = apkAsset.digest.slice(7);
        }
        let certSha256: string | null = null;
        let version =
          apkAsset.name!.match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] ||
          rel.tag_name?.match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] ||
          ANDROID_DEFAULT_VERSION;
        let versionCode = 0;

        const metaAsset = rel.assets.find(
          (a) => a.name === 'release-metadata.json' && typeof a.browser_download_url === 'string' && a.browser_download_url.startsWith('https://')
        );
        if (metaAsset?.browser_download_url) {
          try {
            const mc = new AbortController();
            const mt = setTimeout(() => mc.abort(), 3500);
            const mr = await fetch(metaAsset.browser_download_url, { headers: { 'User-Agent': 'nexus-brawl-server' }, signal: mc.signal });
            clearTimeout(mt);
            if (mr.ok) {
              const md = (await mr.json()) as Partial<{ version: string; versionCode: number; sha256: string; certSha256: string }>;
              if (md.version) version = md.version;
              if (md.versionCode && Number(md.versionCode) > 0) versionCode = Number(md.versionCode);
              if (md.sha256) sha256 = md.sha256;
              if (md.certSha256) certSha256 = md.certSha256;
            }
          } catch {
            // keep release asset metadata
          }
        }

        const candidate: AndroidApkReleaseInfo = {
          available: true,
          source: 'github-release',
          appName: 'NEXORA',
          packageId: ANDROID_APP_ID,
          version,
          versionCode,
          filename: apkAsset.name!,
          sizeBytes: Number(apkAsset.size) || 0,
          sha256,
          certSha256,
          minSdk: 26,
          minAndroid: 'Android 8.0+',
          publishedAt: rel.published_at || null,
          downloadUrl: '/api/brawl/download/nexus-brawl.apk',
          directAssetUrl: apkAsset.browser_download_url!,
          releaseUrl: rel.html_url || releasesPageUrl,
          workflowUrl,
          githubRepo,
          localFilePath: null,
          reason: null,
        };
        const isCandidateBetter = (() => {
          if (!bestCandidate) return true;
          if (candidate.versionCode > 0 && bestCandidate.versionCode > 0 && candidate.versionCode !== bestCandidate.versionCode) {
            return candidate.versionCode > bestCandidate.versionCode;
          }
          const ca = candidate.version.split('.').map((n) => Number(n) || 0);
          const cb = bestCandidate.version.split('.').map((n) => Number(n) || 0);
          for (let i = 0; i < Math.max(ca.length, cb.length); i++) {
            const diff = (ca[i] || 0) - (cb[i] || 0);
            if (diff !== 0) return diff > 0;
          }
          const ta = candidate.publishedAt ? Date.parse(candidate.publishedAt) || 0 : 0;
          const tb = bestCandidate.publishedAt ? Date.parse(bestCandidate.publishedAt) || 0 : 0;
          if (ta !== tb) return ta > tb;
          return /^NEXORA-/i.test(candidate.filename) && !/^NEXORA-/i.test(bestCandidate.filename);
        })();
        if (isCandidateBetter) {
          bestCandidate = candidate;
        }
      }
      if (bestCandidate) {
        remoteApkCache = { key: cacheKey, fetchedAt: Date.now(), info: bestCandidate };
        return bestCandidate;
      }
    }
  } catch {
    // GitHub API unreachable or rate-limited; report unavailable honestly
  }

  const unavailable: AndroidApkReleaseInfo = {
    available: false,
    source: 'none',
    appName: 'NEXORA',
    packageId: ANDROID_APP_ID,
    version: ANDROID_DEFAULT_VERSION,
    versionCode: ANDROID_DEFAULT_VERSION_CODE,
    filename: `NEXORA-${ANDROID_DEFAULT_VERSION}.apk`,
    sizeBytes: 0,
    sha256: null,
    certSha256: null,
    minSdk: 26,
    minAndroid: 'Android 8.0+',
    publishedAt: null,
    downloadUrl: null,
    directAssetUrl: null,
    releaseUrl: releasesPageUrl,
    workflowUrl,
    githubRepo,
    localFilePath: null,
    reason: 'The signed NEXORA Android release APK has not been published to GitHub Releases yet. Push these changes to GitHub, confirm your 4 signing secrets are added, and run the "Build & Publish NEXORA Android Release APK" workflow in Actions.',
  };
  remoteApkCache = { key: cacheKey, fetchedAt: Date.now(), info: unavailable };
  return unavailable;
}

function toPublicAndroidRelease(info: AndroidApkReleaseInfo) {
  const { localFilePath: _local, ...publicInfo } = info;
  return publicInfo;
}

app.get(['/api/brawl/android/release', '/api/brawl/latest'], async (req, res) => {
  const forceRefresh = req.query.refresh === '1';
  const info = await resolveAndroidApkRelease(forceRefresh);
  res.setHeader('Cache-Control', 'no-store');
  res.json(toPublicAndroidRelease(info));
});

app.get('/api/brawl/download/nexus-brawl.apk', async (req, res) => {
  const info = await resolveAndroidApkRelease(req.query.refresh === '1');
  if (!info.available) {
    res.status(404).json({
      available: false,
      error: info.reason || 'The signed NEXORA Android APK is not published yet.',
      workflowUrl: info.workflowUrl,
      releaseUrl: info.releaseUrl,
    });
    return;
  }

  if (info.source === 'local' && info.localFilePath && fs.existsSync(info.localFilePath)) {
    const total = info.sizeBytes;
    const safeFilename = info.filename.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (info.sha256) {
      res.setHeader('X-Nexus-Apk-Sha256', info.sha256);
    }

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
    const rangeMatch = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;
    if (rangeMatch && total > 0) {
      const start = rangeMatch[1] ? Number(rangeMatch[1]) : 0;
      const end = rangeMatch[2] ? Math.min(total - 1, Number(rangeMatch[2])) : total - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
        res.setHeader('Content-Range', `bytes */${total}`);
        res.status(416).end();
        return;
      }
      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(chunkSize));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(info.localFilePath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).json({ error: `Failed to stream ${safeFilename}.` });
        else res.destroy();
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(total));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(info.localFilePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: `Failed to stream ${safeFilename}.` });
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
    return;
  }

  if (info.directAssetUrl && info.directAssetUrl.startsWith('https://')) {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, info.directAssetUrl);
    return;
  }

  res.status(404).json({
    available: false,
    error: 'Signed Android APK asset URL is unavailable.',
  });
});

app.all('/api/creator/*', (_req, res) => {
  res.status(410).json({ error: 'NEXORA now exclusively hosts CHESS VOID.' });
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

// ---------------- NEPEXO BRANCH ECOSYSTEM & CROSS-PLATFORM NEX ----------------

const VALID_PLATFORM_TYPES = new Set(['web', 'game_engine', 'mobile', 'bot']);

function formatPlatformRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    branch_id: String(row.branch_id || NEPEXO_BRANCH_ID),
    platform_name: String(row.platform_name),
    platform_slug: String(row.platform_slug),
    platform_type: (VALID_PLATFORM_TYPES.has(String(row.platform_type))
      ? String(row.platform_type)
      : 'web') as 'web' | 'game_engine' | 'mobile' | 'bot',
    allowed_origin: String(row.allowed_origin || '*'),
    firebase_project_id: row.firebase_project_id ? String(row.firebase_project_id) : null,
    api_key_prefix: String(row.api_key_prefix),
    status: (row.status === 'revoked' ? 'revoked' : 'active') as 'active' | 'revoked',
    total_transferred_nx: Number(row.total_transferred_nx || 0),
    last_synced_at: row.last_synced_at ? String(row.last_synced_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function authenticateNepexoPlatform(req: express.Request): Record<string, unknown> | null {
  const apiKey = String(req.headers['x-nepexo-platform-key'] || '').trim();
  if (!apiKey || apiKey.length < 16 || apiKey.length > 160) return null;
  const keyHash = hashToken(apiKey);
  const row = db
    .prepare("SELECT * FROM external_platforms WHERE api_key_hash = ? AND status = 'active' AND branch_id = ?")
    .get(keyHash, NEPEXO_BRANCH_ID) as Record<string, unknown> | undefined;
  return row || null;
}

app.get('/api/nepexo/overview', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const claimInfo = db
    .prepare('SELECT first_platform, reward_amount, claimed_at FROM nepexo_branch_claims WHERE email = ? OR user_id = ? LIMIT 1')
    .get(user.email.toLowerCase(), user.id) as
    | { first_platform: string; reward_amount: number; claimed_at: string }
    | undefined;

  const platformRows = db
    .prepare('SELECT * FROM external_platforms WHERE user_id = ? ORDER BY created_at DESC')
    .all(user.id) as Array<Record<string, unknown>>;

  const voucherRows = db
    .prepare('SELECT * FROM token_bridges WHERE user_id = ? OR redeemed_by_user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(user.id, user.id) as Array<Record<string, unknown>>;

  res.json({
    branchId: NEPEXO_BRANCH_ID,
    platformSlug: DEFAULT_PLATFORM_SLUG,
    tokenSymbol: 'NEX',
    firstLoginRewardAmount: NEPEXO_FIRST_LOGIN_REWARD,
    firstLoginClaimed: Boolean(user.nepexo_first_login_claimed || claimInfo),
    claimInfo: claimInfo || null,
    platforms: platformRows.map(formatPlatformRow),
    vouchers: voucherRows.map((v) => ({
      id: String(v.id),
      branch_id: String(v.branch_id || NEPEXO_BRANCH_ID),
      voucher_code: String(v.voucher_code),
      amount_nx: Number(v.amount_nx),
      source_platform: String(v.source_platform || DEFAULT_PLATFORM_SLUG),
      target_platform: String(v.target_platform),
      status: String(v.status) as 'active' | 'redeemed' | 'cancelled',
      redeemed_by_user_id: v.redeemed_by_user_id ? String(v.redeemed_by_user_id) : null,
      created_at: String(v.created_at),
      updated_at: String(v.updated_at),
    })),
  });
});

app.post('/api/nepexo/platforms', requireAuth, rateLimit('nepexo_platform_create', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const nameMod = moderateText(sanitizeString(req.body?.platformName, 64), 'strict');
  if (nameMod.clean.length < 2) {
    res.status(400).json({ error: 'Platform name must be at least 2 characters.' });
    return;
  }
  const platformSlug = normalizePlatformSlug(req.body?.platformSlug || nameMod.clean, '');
  if (!platformSlug || platformSlug === DEFAULT_PLATFORM_SLUG) {
    res.status(400).json({ error: 'Please provide a unique platform slug (e.g. nepexox).' });
    return;
  }
  const existingSlug = db
    .prepare('SELECT id FROM external_platforms WHERE user_id = ? AND platform_slug = ?')
    .get(user.id, platformSlug);
  if (existingSlug) {
    res.status(409).json({ error: `Platform slug "${platformSlug}" is already linked to your account.` });
    return;
  }

  const rawType = sanitizeString(req.body?.platformType, 24);
  const platformType = VALID_PLATFORM_TYPES.has(rawType) ? rawType : 'web';
  const allowedOrigin = sanitizeString(req.body?.allowedOrigin, 200) || '*';
  const firebaseProjectId = sanitizeString(req.body?.firebaseProjectId, 64).toLowerCase() || null;
  const authDomain = sanitizeString(req.body?.authDomain, 120).toLowerCase() || null;

  if (firebaseProjectId && !/^[a-z0-9-]{4,64}$/.test(firebaseProjectId)) {
    res.status(400).json({ error: 'Invalid Firebase project ID format.' });
    return;
  }

  const rawApiKey = `nxp_${crypto.randomBytes(24).toString('hex')}`;
  const keyHash = hashToken(rawApiKey);
  const keyPrefix = `${rawApiKey.slice(0, 12)}...`;
  const id = `plt_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO external_platforms (
       id, user_id, branch_id, platform_name, platform_slug, platform_type,
       allowed_origin, firebase_project_id, api_key_hash, api_key_prefix,
       status, total_transferred_nx, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)`
  ).run(
    id,
    user.id,
    NEPEXO_BRANCH_ID,
    nameMod.clean,
    platformSlug,
    platformType,
    allowedOrigin,
    firebaseProjectId,
    keyHash,
    keyPrefix,
    now,
    now
  );

  if (firebaseProjectId) {
    db.prepare(
      `INSERT OR IGNORE INTO trusted_firebase_projects (id, owner_id, project_id, auth_domain, label, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`
    ).run(
      `fbp_${crypto.randomUUID().slice(0, 10)}`,
      user.id,
      firebaseProjectId,
      authDomain || `${firebaseProjectId}.firebaseapp.com`,
      nameMod.clean,
      now
    );
  }

  const created = db.prepare('SELECT * FROM external_platforms WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({
    platform: formatPlatformRow(created),
    apiKey: rawApiKey,
  });
});

app.patch('/api/nepexo/platforms/:id', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const platformId = sanitizeString(req.params.id, 64);
  const existing = db
    .prepare('SELECT * FROM external_platforms WHERE id = ? AND user_id = ?')
    .get(platformId, user.id) as Record<string, unknown> | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Connected platform not found.' });
    return;
  }

  const nextStatus = req.body?.status === 'revoked' ? 'revoked' : 'active';
  const now = new Date().toISOString();
  db.prepare('UPDATE external_platforms SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    nextStatus,
    now,
    platformId,
    user.id
  );
  const updated = db.prepare('SELECT * FROM external_platforms WHERE id = ?').get(platformId) as Record<string, unknown>;
  res.json({ platform: formatPlatformRow(updated) });
});

app.delete('/api/nepexo/platforms/:id', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const platformId = sanitizeString(req.params.id, 64);
  const del = db.prepare('DELETE FROM external_platforms WHERE id = ? AND user_id = ?').run(platformId, user.id);
  if (del.changes === 0) {
    res.status(404).json({ error: 'Connected platform not found.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/nepexo/bridge/mint', requireAuth, rateLimit('nepexo_bridge_mint', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const amountNx = Math.round(clampNum(req.body?.amountNx, 0, 1_000_000, 0));
  const targetPlatform = normalizePlatformSlug(req.body?.targetPlatform, 'nepexo-partner');

  if (amountNx < 1 || amountNx > 1_000_000) {
    res.status(400).json({ error: 'Bridge transfer amount must be between 1 and 1,000,000 NEX.' });
    return;
  }

  const bridgeId = `brg_${crypto.randomUUID().slice(0, 12)}`;
  const voucherCode = `NEPEXO-NEX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const debit = db
      .prepare('UPDATE users SET credits = credits - ? WHERE id = ? AND credits >= ?')
      .run(amountNx, user.id, amountNx);

    if (debit.changes !== 1) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: 'Insufficient NEX balance for this bridge transfer.' });
      return;
    }

    const fresh = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as { credits: number };

    db.prepare(
      `INSERT INTO token_bridges (
         id, user_id, branch_id, voucher_code, amount_nx, source_platform, target_platform, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
    ).run(bridgeId, user.id, NEPEXO_BRANCH_ID, voucherCode, amountNx, DEFAULT_PLATFORM_SLUG, targetPlatform, now, now);

    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
       VALUES (?, ?, ?, 'bridge_mint', ?, ?, ?, ?)`
    ).run(
      `tx_${crypto.randomUUID().slice(0, 12)}`,
      user.id,
      -amountNx,
      `Minted Nepexo NEX bridge voucher for ${targetPlatform}`,
      bridgeId,
      fresh.credits,
      now
    );

    db.prepare(
      `UPDATE external_platforms
       SET total_transferred_nx = total_transferred_nx + ?, last_synced_at = ?, updated_at = ?
       WHERE user_id = ? AND (platform_slug = ? OR LOWER(platform_name) = ?)`
    ).run(amountNx, now, now, user.id, targetPlatform, targetPlatform.toLowerCase());

    db.exec('COMMIT');

    const voucher = db.prepare('SELECT * FROM token_bridges WHERE id = ?').get(bridgeId) as Record<string, unknown>;
    res.status(201).json({
      ok: true,
      credits: fresh.credits,
      voucher,
    });
  } catch {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    res.status(500).json({ error: 'Failed to mint NEX bridge voucher.' });
  }
});

app.post('/api/nepexo/bridge/redeem', requireAuth, rateLimit('nepexo_bridge_redeem', 20, 60_000), (req: AuthedRequest, res) => {
  const user = req.user!;
  const voucherCode = sanitizeString(req.body?.voucherCode, 48).toUpperCase();
  if (!/^NEPEXO-NEX-[A-Z0-9-]+$/.test(voucherCode)) {
    res.status(400).json({ error: 'Invalid Nepexo NEX bridge voucher format.' });
    return;
  }

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const voucher = db
      .prepare('SELECT * FROM token_bridges WHERE voucher_code = ? AND branch_id = ?')
      .get(voucherCode, NEPEXO_BRANCH_ID) as
      | { id: string; amount_nx: number; source_platform: string; status: string }
      | undefined;

    if (!voucher) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'Bridge voucher not found in the Nepexo branch.' });
      return;
    }
    if (voucher.status !== 'active') {
      db.exec('ROLLBACK');
      res.status(409).json({ error: `This bridge voucher is already ${voucher.status}.` });
      return;
    }

    const mark = db
      .prepare("UPDATE token_bridges SET status = 'redeemed', redeemed_by_user_id = ?, updated_at = ? WHERE id = ? AND status = 'active'")
      .run(user.id, now, voucher.id);

    if (mark.changes !== 1) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'Voucher could not be redeemed.' });
      return;
    }

    db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(voucher.amount_nx, user.id);
    const fresh = db.prepare('SELECT credits FROM users WHERE id = ?').get(user.id) as { credits: number };

    db.prepare(
      `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
       VALUES (?, ?, ?, 'bridge_redeem', ?, ?, ?, ?)`
    ).run(
      `tx_${crypto.randomUUID().slice(0, 12)}`,
      user.id,
      voucher.amount_nx,
      `Redeemed Nepexo NEX bridge voucher (${voucherCode})`,
      voucher.id,
      fresh.credits,
      now
    );

    db.exec('COMMIT');
    res.json({
      ok: true,
      redeemedNx: voucher.amount_nx,
      credits: fresh.credits,
    });
  } catch {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    res.status(500).json({ error: 'Could not redeem bridge voucher.' });
  }
});

// Cross-platform Nepexo login endpoint called by connected sibling platforms using X-Nepexo-Platform-Key
app.post('/api/nepexo/external-login', rateLimit('nepexo_ext_login', 60, 60_000), async (req, res) => {
  const platform = authenticateNepexoPlatform(req);
  if (!platform) {
    res.status(401).json({ error: 'Invalid or revoked X-Nepexo-Platform-Key.' });
    return;
  }

  let email = sanitizeString(req.body?.email, 120).toLowerCase();
  const requestedUsername = sanitizeString(req.body?.username, 24);
  const firebaseIdToken = typeof req.body?.firebaseIdToken === 'string' ? req.body.firebaseIdToken.trim() : '';
  let fbUid: string | null = null;
  let verifiedProjectId = '';

  if (firebaseIdToken) {
    try {
      const verified = await verifyTrustedFirebaseToken(firebaseIdToken);
      if (!verified.decoded.email || !verified.decoded.email_verified) {
        res.status(403).json({ error: 'Verified email required on Firebase token.' });
        return;
      }
      fbUid = sanitizeString(verified.decoded.uid, 128);
      email = sanitizeString(verified.decoded.email, 120).toLowerCase();
      verifiedProjectId = verified.projectId;
    } catch {
      res.status(401).json({ error: 'Invalid or untrusted Firebase token.' });
      return;
    }
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'A valid email is required for Nepexo cross-platform login.' });
    return;
  }

  const platformSlug = String(platform.platform_slug);
  const now = new Date().toISOString();

  let row: Record<string, unknown> | undefined;
  if (fbUid && verifiedProjectId) {
    row = resolveUserByFirebaseIdentity(verifiedProjectId, fbUid, email, true);
  }
  if (!row) {
    row = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as
      | Record<string, unknown>
      | undefined;
  }

  let firstLoginReward = false;
  let rewardGranted = 0;

  if (!row) {
    const priorClaim = hasNepexoBranchClaim(email, fbUid);
    firstLoginReward = !priorClaim.claimed;
    rewardGranted = firstLoginReward ? NEPEXO_FIRST_LOGIN_REWARD : 0;

    const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const baseName = sanitizeString(requestedUsername || email.split('@')[0], 16)
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .replace(/^_+|_+$/g, '') || 'NepexoUser';
    let candidateName = baseName.length >= 3 ? baseName : `Nx_${baseName}`;
    const taken = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(candidateName.toLowerCase());
    if (taken) {
      candidateName = `${candidateName.slice(0, 14)}_${crypto.randomUUID().slice(0, 4)}`;
    }
    const randomSecret = hashPassword(crypto.randomUUID() + crypto.randomUUID());

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO users (
           id, username, email, password_hash, bio, credits, creator_earnings,
           avatar_config, privacy_level, chat_filter, age_mode, firebase_uid,
           branch_id, origin_platform, nepexo_first_login_claimed, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, 0, '{}', 'public', 'strict', '13plus', ?, ?, ?, 1, ?)`
      ).run(
        userId,
        candidateName,
        email,
        randomSecret,
        `Nepexo Network Player (${platformSlug})`,
        rewardGranted,
        fbUid && verifiedProjectId === firebasePublicConfig?.projectId ? fbUid : null,
        NEPEXO_BRANCH_ID,
        platformSlug,
        now
      );

      if (fbUid && verifiedProjectId) {
        db.prepare(
          `INSERT OR IGNORE INTO linked_firebase_identities (project_id, firebase_uid, user_id, email, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(verifiedProjectId, fbUid, userId, email, now);
      }

      if (firstLoginReward) {
        db.prepare(
          `INSERT INTO transactions (id, user_id, amount, tx_type, description, reference_id, balance_after, created_at)
           VALUES (?, ?, ?, 'signup_bonus', ?, ?, ?, ?)`
        ).run(
          `tx_${crypto.randomUUID().slice(0, 12)}`,
          userId,
          rewardGranted,
          `Nepexo First-Login Reward via ${String(platform.platform_name)} (+${NEPEXO_FIRST_LOGIN_REWARD} NEX)`,
          platformSlug,
          rewardGranted,
          now
        );
      }

      recordNepexoBranchClaim({
        userId,
        email,
        fbUid,
        platformSlug: priorClaim.claimRow?.first_platform || platformSlug,
        rewardAmount: rewardGranted,
        now,
      });

      db.exec('COMMIT');
      row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      row = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(500).json({ error: 'Nepexo cross-platform login failed.' });
        return;
      }
      firstLoginReward = false;
      rewardGranted = 0;
    }
  } else {
    // Returning / sibling Nepexo platform login — enforce 0 additional tokens
    const priorClaim = hasNepexoBranchClaim(email, fbUid);
    if (!priorClaim.claimed) {
      recordNepexoBranchClaim({
        userId: String(row.id),
        email,
        fbUid,
        platformSlug: String(row.origin_platform || platformSlug),
        rewardAmount: 0,
        now,
      });
    }
    if (!row.nepexo_first_login_claimed) {
      db.prepare('UPDATE users SET nepexo_first_login_claimed = 1 WHERE id = ?').run(String(row.id));
      row.nepexo_first_login_claimed = 1;
    }
  }

  db.prepare('UPDATE external_platforms SET last_synced_at = ?, updated_at = ? WHERE id = ?').run(
    now,
    now,
    String(platform.id)
  );

  const formatted = formatUserResponse(row, fbUid);
  res.json({
    ok: true,
    branchId: NEPEXO_BRANCH_ID,
    platform: formatPlatformRow(platform),
    user: formatted,
    firstLoginReward,
    rewardGranted,
    message: firstLoginReward
      ? `First-time Nepexo branch login! Granted +${NEPEXO_FIRST_LOGIN_REWARD} NEX.`
      : 'Already logged into the Nepexo branch — 0 additional NEX granted.',
  });
});

app.post('/api/nepexo/sync-balance', rateLimit('nepexo_sync_bal', 60, 60_000), (req: AuthedRequest, res) => {
  const platform = authenticateNepexoPlatform(req);
  let targetRow: Record<string, unknown> | undefined;

  if (platform) {
    const email = sanitizeString(req.body?.email, 120).toLowerCase();
    const userId = sanitizeString(req.body?.userId, 64);
    if (!email && !userId) {
      res.status(400).json({ error: 'Provide email or userId to query shared Nepexo NEX balance.' });
      return;
    }
    targetRow = (email
      ? db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email)
      : db.prepare('SELECT * FROM users WHERE id = ?').get(userId)) as Record<string, unknown> | undefined;

    if (!targetRow) {
      res.status(404).json({ error: 'Account not found in the Nepexo branch.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE external_platforms SET last_synced_at = ?, updated_at = ? WHERE id = ?').run(
      now,
      now,
      String(platform.id)
    );
  } else if (req.user) {
    targetRow = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id) as Record<string, unknown> | undefined;
  } else {
    res.status(401).json({ error: 'Authentication or valid X-Nepexo-Platform-Key required.' });
    return;
  }

  if (!targetRow) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  res.json({
    ok: true,
    branchId: NEPEXO_BRANCH_ID,
    tokenSymbol: 'NEX',
    userId: String(targetRow.id),
    username: String(targetRow.username),
    credits: Number(targetRow.credits),
    creatorEarnings: Number(targetRow.creator_earnings),
    firstLoginClaimed: Boolean(targetRow.nepexo_first_login_claimed),
  });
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

// Ensure unknown /api routes & API errors always return JSON instead of HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('NEXORA API error:', err);
  const message = err instanceof Error && err.message ? err.message : 'Internal server error.';
  res.status(500).json({ error: message });
});

// ---------------- SERVER & VITE BOOTSTRAP ----------------

async function start() {
  const server = http.createServer(app);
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
    }
  });

  const distDir = path.resolve(ROOT_DIR, 'dist');
  const publicDir = path.resolve(ROOT_DIR, 'public');
  const distIndex = path.join(distDir, 'index.html');
  const shouldServeBuiltDist =
    process.env.NODE_ENV === 'production' ||
    process.env.SERVE_DIST === 'true' ||
    (process.env.NODE_ENV !== 'development' && fs.existsSync(distIndex));

  const mountProductionStatic = () => {
    const srcAssetsDir = path.resolve(ROOT_DIR, 'src/assets');
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          index: 'index.html',
          maxAge: '1h',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.wasm')) {
              res.setHeader('Content-Type', 'application/wasm');
            }
          },
        })
      );
    }
    if (fs.existsSync(publicDir)) {
      app.use(
        express.static(publicDir, {
          maxAge: '1d',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.wasm')) {
              res.setHeader('Content-Type', 'application/wasm');
            }
          },
        })
      );
    }
    if (fs.existsSync(srcAssetsDir)) {
      app.use('/src/assets', express.static(srcAssetsDir, { maxAge: '1d' }));
    }
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/') || req.path === '/api') {
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      if (/\.(js|css|map|png|jpe?g|webp|svg|ico|woff2?|json|wasm)$/i.test(req.path)) {
        res.status(404).send('Asset not found');
        return;
      }
      if (fs.existsSync(distIndex)) {
        res.sendFile(distIndex);
      } else {
        res.status(503).send('NEXORA frontend build (dist/index.html) not found. Run npm run build.');
      }
    });
  };

  let viteMiddlewareHandler: express.RequestHandler | null = null;
  let frontendReadyPromise: Promise<void> = Promise.resolve();

  if (!shouldServeBuiltDist) {
    frontendReadyPromise = (async () => {
      try {
        const { createServer: createViteServer } = await import('vite');
        const vite = await createViteServer({
          server: { middlewareMode: true },
          appType: 'spa',
        });
        viteMiddlewareHandler = vite.middlewares as unknown as express.RequestHandler;
      } catch (err) {
        if (fs.existsSync(distIndex)) {
          console.warn('Vite dev middleware unavailable; serving production dist/ bundle instead.');
          mountProductionStatic();
        } else {
          console.error('Vite dev middleware initialization failed:', err);
        }
      }
    })();

    app.use((req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/api' || req.path.startsWith('/ws/')) {
        next();
        return;
      }
      if (viteMiddlewareHandler) {
        viteMiddlewareHandler(req, res, next);
        return;
      }
      frontendReadyPromise
        .then(() => {
          if (viteMiddlewareHandler) {
            viteMiddlewareHandler(req, res, next);
          } else {
            next();
          }
        })
        .catch(next);
    });
  } else {
    mountProductionStatic();
  }

  let cliPort = 0;
  let cliHost = '';
  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === '--port' && process.argv[i + 1]) {
      cliPort = Number(process.argv[++i]) || 0;
    } else if (arg.startsWith('--port=')) {
      cliPort = Number(arg.slice(7)) || 0;
    } else if (arg === '--host' && process.argv[i + 1]) {
      cliHost = process.argv[++i];
    } else if (arg.startsWith('--host=')) {
      cliHost = arg.slice(7);
    }
  }

  const PORT = cliPort || Number(process.env.PORT) || 3000;
  const HOST = cliHost || process.env.HOST || '0.0.0.0';
  server.listen(PORT, HOST, () => {
    console.log(`NEXORA platform running at http://${HOST}:${PORT}`);
  });
}

start();
