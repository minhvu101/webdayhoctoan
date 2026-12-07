import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import { getDb, sanitizeUser, saveDbLocalOnly, type StoredUser } from './db.ts';
import type { User } from '../src/types.ts';

function resolveSessionSecret(): string {
  const explicit = (process.env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  if (process.env.VERCEL) {
    const seed = (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ''
    ).trim();
    if (seed) {
      return crypto.createHmac('sha256', seed).update('bl_math_session_v1').digest('hex');
    }
  }
  return crypto.randomBytes(32).toString('hex');
}

const SECRET = resolveSessionSecret();
export const COOKIE_NAME = 'bl_math_token';

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedProjectId: string | null = null;
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId) {
      cachedProjectId = parsed.projectId;
      return cachedProjectId;
    }
  } catch {
    // Fallback below
  }
  return process.env.FIREBASE_PROJECT_ID || '';
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (Object.keys(cachedCerts).length > 0 && now < certsExpiresAt) {
    return cachedCerts;
  }
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Không thể tải chứng chỉ xác thực Google.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = certs;
  certsExpiresAt = now + Math.max(60, maxAgeSec - 30) * 1000;
  return certs;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Mã xác thực Google không hợp lệ.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Thuật toán chữ ký Google không hợp lệ.');
  }

  let certs = await fetchGooglePublicCerts();
  let cert = certs[header.kid];
  if (!cert) {
    certsExpiresAt = 0;
    certs = await fetchGooglePublicCerts();
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Không tìm thấy khóa xác thực Google tương ứng.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(cert, Buffer.from(sigB64, 'base64url'));
  if (!isValidSig) {
    throw new Error('Chữ ký xác thực Google không hợp lệ.');
  }

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    firebase?: { sign_in_provider?: string };
  };

  const projectId = getFirebaseProjectId();
  const nowSec = Math.floor(Date.now() / 1000);
  if (!projectId || payload.aud !== projectId) {
    throw new Error('Mã xác thực không thuộc dự án ứng dụng này.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Nguồn cấp mã xác thực không hợp lệ.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Thiếu mã định danh tài khoản Google.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Phiên đăng nhập Google đã hết hạn. Vui lòng đăng nhập lại.');
  }
  if (!payload.email || payload.email_verified !== true) {
    throw new Error('Tài khoản Google chưa xác minh địa chỉ email.');
  }
  if (
    payload.firebase?.sign_in_provider &&
    payload.firebase.sign_in_provider !== 'google.com'
  ) {
    throw new Error('Hệ thống chỉ chấp nhận đăng nhập bằng tài khoản Google chính thức.');
  }

  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: payload.name?.trim() || payload.email.split('@')[0] || 'Thành viên THPT Bình Long',
    emailVerified: true,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const authRateBuckets = new Map<string, RateLimitEntry>();
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 15;

export function checkAuthRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  if (authRateBuckets.size > 2000) {
    for (const [k, entry] of authRateBuckets.entries()) {
      if (entry.resetAt <= now) authRateBuckets.delete(k);
    }
  }
  const existing = authRateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    return { allowed: true };
  }
  if (existing.count >= AUTH_MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { allowed: true };
}

export function recordAuthFailure(key: string): void {
  const now = Date.now();
  const existing = authRateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    authRateBuckets.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

export function clearAuthFailures(key: string): void {
  authRateBuckets.delete(key);
}

export interface TokenUserClaims {
  id: string;
  name: string;
  email: string;
  username?: string;
  role: 'teacher' | 'student';
  className?: string;
  school?: string;
}

interface TokenPayload {
  userId: string;
  name?: string;
  email?: string;
  username?: string;
  role?: 'teacher' | 'student';
  className?: string;
  school?: string;
  exp: number;
}

export function signToken(userOrId: string | TokenUserClaims): string {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload: TokenPayload =
    typeof userOrId === 'string'
      ? { userId: userOrId, exp }
      : {
          userId: userOrId.id,
          name: userOrId.name,
          email: userOrId.email,
          username: userOrId.username,
          role: userOrId.role === 'teacher' ? 'teacher' : 'student',
          className: userOrId.role === 'student' ? userOrId.className : undefined,
          school: userOrId.school || 'THPT Bình Long',
          exp,
        };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;
    const expected = crypto.createHmac('sha256', SECRET).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expected);
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as TokenPayload;
    if (!parsed.userId || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

const UPLOAD_SEAL_KEY = crypto
  .createHash('sha256')
  .update(SECRET)
  .update('bl_math_upload_seal_v1')
  .digest();

export function sealServerPayload(text: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', UPLOAD_SEAL_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealServerPayload(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    if (!ivB64 || !tagB64 || !dataB64) return null;
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', UPLOAD_SEAL_KEY, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export interface AuthedRequest extends Request {
  user?: User;
}

export function extractSessionPayload(req: Request): TokenPayload | null {
  const authHeader = req.headers.authorization;
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const cookieToken = req.cookies?.[COOKIE_NAME] as string | undefined;

  let token = bearer;
  if (!token && cookieToken) {
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
    const hasCustomHeader = Boolean(req.headers['x-requested-with']);
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
    const originMatchesHost =
      typeof origin === 'string' && host.length > 0 && origin.endsWith(`://${host.split(',')[0].trim()}`);

    if (!isMutating || hasCustomHeader || originMatchesHost) {
      token = cookieToken;
    }
  }

  if (!token) return null;
  return verifyToken(token);
}

export function extractSessionUserId(req: Request): string | null {
  return extractSessionPayload(req)?.userId ?? null;
}

export function attachUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const payload = extractSessionPayload(req);
  if (payload) {
    const db = getDb();
    let found = db.users.find((u) => u.id === payload.userId);
    if (!found && payload.role && payload.name && payload.email) {
      const hydrated: StoredUser = {
        id: payload.userId,
        name: payload.name,
        email: payload.email,
        username: payload.username,
        role: payload.role === 'teacher' ? 'teacher' : 'student',
        school: payload.school || 'THPT Bình Long',
        className: payload.role === 'student' ? payload.className : undefined,
        passwordHash: '',
        createdAt: new Date().toISOString(),
      };
      db.users.push(hydrated);
      saveDbLocalOnly(db);
      found = hydrated;
    }
    if (found) {
      req.user = sanitizeUser(found);
    }
  }
  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản để sử dụng tính năng này.' });
    return;
  }
  next();
}

export function requireTeacher(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản Giáo viên.' });
    return;
  }
  if (req.user.role !== 'teacher') {
    res.status(403).json({ error: 'Tính năng này chỉ dành cho tài khoản Giáo viên.' });
    return;
  }
  next();
}
