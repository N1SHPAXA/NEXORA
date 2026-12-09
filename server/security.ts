import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    if (typeof storedHash !== 'string' || typeof password !== 'string') return false;
    const [salt, key] = storedHash.split(':');
    if (!salt || !key || !/^[0-9a-f]+$/i.test(key)) return false;
    const keyBuf = Buffer.from(key, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

export function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

export function generateSessionToken(userId: string): string {
  const nonce = crypto.randomBytes(24).toString('hex');
  const payload = `${userId}.${Date.now()}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function verifyTokenFormat(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [userId, ts, nonce, sig] = parts;
  const payload = `${userId}.${ts}.${nonce}`;
  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('hex');
  const sigBuf = Buffer.from(sig, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return userId;
}

// Sliding-window rate limiter per key
const rateBuckets = new Map<string, number[]>();

export function rateLimit(
  bucketPrefix: string,
  maxRequests: number,
  windowMs: number
) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucketPrefix}:${ip}`;
    const now = Date.now();
    const list = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    list.push(now);
    rateBuckets.set(key, list);
    next();
  };
}

// Child safety & UGC moderation filter
const BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'dick',
  'cunt',
  'slut',
  'whore',
  'nigger',
  'faggot',
  'retard',
  'kys',
  'kill yourself',
];

const PII_PATTERNS = [
  /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, // phone
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, // email
  /https?:\/\/\S+/gi, // external URLs
];

export function moderateText(
  input: string,
  mode: 'strict' | 'standard' = 'strict'
): { clean: string; flagged: boolean } {
  let text = String(input || '').trim().slice(0, 500);
  let flagged = false;

  for (const term of BLOCKED_TERMS) {
    const regex = new RegExp(`\\b${term.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    if (regex.test(text)) {
      flagged = true;
      text = text.replace(regex, '*'.repeat(term.length));
    }
  }

  if (mode === 'strict') {
    for (const pat of PII_PATTERNS) {
      if (pat.test(text)) {
        flagged = true;
        text = text.replace(pat, '[filtered]');
      }
    }
  }

  return { clean: text, flagged };
}

export function sanitizeString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

export function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9A-Fa-f]{6}$/.test(val);
}
