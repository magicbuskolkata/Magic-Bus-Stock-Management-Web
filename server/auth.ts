import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type {
  PermissionModuleKey,
  StockDatabase,
  UserAccount,
  UserPermissionLevel,
  UserRole,
} from '../src/types/inventory';
import {
  ALL_LOCATIONS_VALUE,
  AUTH_ERROR_MESSAGES,
  ALLOWED_EMAIL_DOMAIN,
  canUserAccessModule,
  canUserManageUsers,
  isGlobalLocationAccess,
  isOfficialMagicBusEmail,
  isReadOnlyUser,
  normalizePermissionLevel,
  normalizeUserRole,
} from '../src/utils/userPermissions.ts';

export const SESSION_COOKIE_NAME = 'mb_stock_session';
export const STANDARD_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
export const REMEMBER_ME_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 5;
export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 45 * 1000; // 45 seconds
export const OTP_MAX_REQUESTS_PER_WINDOW = 5;
export const OTP_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const VALID_ROLES = new Set<UserRole>([
  'Admin',
  'Store Manager',
  'Store Officer',
  'Viewer',
  'Administrator',
  'Stock Manager',
  'Approver',
]);

export interface StoredCredentialRecord {
  userId: string;
  passwordHash: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface CredentialsStore {
  version: number;
  users: Record<string, StoredCredentialRecord>;
}

export interface StoredSessionRecord {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  rememberMe: boolean;
}

export interface SessionsStore {
  version: number;
  sessions: Record<string, StoredSessionRecord>;
}

export interface SessionInfo {
  tokenHash: string;
  userId: string;
  userName: string;
  email: string;
  role: UserRole;
  department: string;
  location: string;
  permission: UserPermissionLevel;
  customModules: PermissionModuleKey[];
  expiresAt: number;
}

export interface AuthedRequest extends Request {
  sessionUser?: SessionInfo;
}

const DEFAULT_CREDENTIALS_FILE = path.resolve(process.cwd(), 'data', 'stock-credentials.json');
const DEFAULT_SESSIONS_FILE = path.resolve(process.cwd(), 'data', 'stock-sessions.json');

interface RateLimitBucket {
  failures: number[];
}

const loginFailureBuckets = new Map<string, RateLimitBucket>();

function ensureParentDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writePrivateJsonAtomic(filePath: string, data: unknown): void {
  ensureParentDir(filePath);
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Ignore on platforms where chmod is restricted
  }
}

export function validatePasswordStrength(password: string): { valid: boolean; error?: string } {
  const clean = String(password || '');
  if (clean.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }
  if (clean.length > 128) {
    return { valid: false, error: 'Password must not exceed 128 characters.' };
  }
  return { valid: true };
}

export function hashPasscode(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasscode(password: string, storedHash: string): boolean {
  const cleanHash = String(storedHash || '').trim();
  if (!password || !cleanHash) {
    return false;
  }
  let salt = '';
  let expectedHex = '';
  if (cleanHash.startsWith('scrypt$')) {
    const parts = cleanHash.split('$');
    if (parts.length !== 3) return false;
    salt = parts[1];
    expectedHex = parts[2];
  } else if (cleanHash.startsWith('scrypt:')) {
    const parts = cleanHash.split(':');
    if (parts.length !== 3) return false;
    salt = parts[1];
    expectedHex = parts[2];
  } else if (cleanHash.includes(':')) {
    const parts = cleanHash.split(':');
    if (parts.length !== 2) return false;
    salt = parts[0];
    expectedHex = parts[1];
  } else {
    return false;
  }

  if (!salt || !expectedHex || !/^[0-9a-fA-F]+$/.test(expectedHex) || expectedHex.length % 2 !== 0) {
    return false;
  }
  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = crypto.scryptSync(String(password), salt, expectedBuf.length);
    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(String(a)).digest();
  const digestB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function loadCredentials(filePath: string = DEFAULT_CREDENTIALS_FILE): CredentialsStore {
  try {
    if (!fs.existsSync(filePath)) {
      return { version: 1, users: {} };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CredentialsStore>;
    return {
      version: 1,
      users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
    };
  } catch {
    return { version: 1, users: {} };
  }
}

export function saveCredentials(
  store: CredentialsStore,
  filePath: string = DEFAULT_CREDENTIALS_FILE,
): void {
  writePrivateJsonAtomic(filePath, {
    version: 1,
    users: store.users || {},
  });
}

export function setUserPasswordHash(
  userId: string,
  plainPassword: string,
  updatedBy = 'System',
  filePath: string = DEFAULT_CREDENTIALS_FILE,
): CredentialsStore {
  const store = loadCredentials(filePath);
  store.users[userId] = {
    userId,
    passwordHash: hashPasscode(plainPassword),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  saveCredentials(store, filePath);
  return store;
}

export function getEnvAdminPasscode(): string {
  const raw = String(process.env.STOCK_ADMIN_PASSCODE || '').trim();
  if (!raw || raw === 'MY_STOCK_ADMIN_PASSCODE') {
    return '';
  }
  return raw;
}

export function getEnvGasSharedSecret(): string {
  const raw = String(process.env.STOCK_GAS_SHARED_SECRET || '').trim();
  if (!raw || raw === 'MY_STOCK_GAS_SHARED_SECRET') {
    return '';
  }
  return raw;
}

export const ALLOWED_STOCK_EMAIL_DOMAIN = ALLOWED_EMAIL_DOMAIN;

export function isAllowedStockEmail(email: string): boolean {
  return isOfficialMagicBusEmail(email);
}

export function formatStaffNameFromEmail(email: string): string {
  const localPart = String(email || '')
    .trim()
    .split('@')[0]
    .replace(/[._-]+/g, ' ')
    .trim();
  if (!localPart) return 'Magic Bus Staff';
  return localPart
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

export function needsInitialAdminSetup(
  _db?: StockDatabase,
  _creds?: CredentialsStore,
): boolean {
  return false;
}

export function verifyUserCredentials(
  user: UserAccount,
  plainPassword: string,
  creds: CredentialsStore = loadCredentials(),
): boolean {
  if (!plainPassword) {
    return false;
  }
  const envPasscode = getEnvAdminPasscode();
  if (envPasscode && normalizeUserRole(user.role) === 'Admin' && user.userId === 'USR-001') {
    if (timingSafeStringEqual(plainPassword, envPasscode)) {
      return true;
    }
  }
  const stored = creds.users?.[user.userId]?.passwordHash;
  if (!stored) {
    return false;
  }
  return verifyPasscode(plainPassword, stored);
}

export function loadSessions(filePath: string = DEFAULT_SESSIONS_FILE): SessionsStore {
  try {
    if (!fs.existsSync(filePath)) {
      return { version: 1, sessions: {} };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SessionsStore>;
    const now = Date.now();
    const cleaned: Record<string, StoredSessionRecord> = {};
    if (parsed.sessions && typeof parsed.sessions === 'object') {
      for (const [k, rec] of Object.entries(parsed.sessions)) {
        if (rec && typeof rec.expiresAt === 'number' && rec.expiresAt > now) {
          cleaned[k] = rec;
        }
      }
    }
    return { version: 1, sessions: cleaned };
  } catch {
    return { version: 1, sessions: {} };
  }
}

export function saveSessions(
  store: SessionsStore,
  filePath: string = DEFAULT_SESSIONS_FILE,
): void {
  writePrivateJsonAtomic(filePath, {
    version: 1,
    sessions: store.sessions || {},
  });
}

export function createPersistentSession(
  userId: string,
  rememberMe = false,
  filePath: string = DEFAULT_SESSIONS_FILE,
): { token: string; record: StoredSessionRecord } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const now = Date.now();
  const ttl = rememberMe ? REMEMBER_ME_SESSION_TTL_MS : STANDARD_SESSION_TTL_MS;
  const record: StoredSessionRecord = {
    tokenHash,
    userId,
    createdAt: now,
    expiresAt: now + ttl,
    rememberMe: Boolean(rememberMe),
  };
  const store = loadSessions(filePath);
  store.sessions[tokenHash] = record;
  saveSessions(store, filePath);
  return { token, record };
}

export function resolveSessionRecordByToken(
  rawToken: string,
  filePath: string = DEFAULT_SESSIONS_FILE,
): StoredSessionRecord | null {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const store = loadSessions(filePath);
  const rec = store.sessions[tokenHash];
  if (!rec) return null;
  if (rec.expiresAt <= Date.now()) {
    delete store.sessions[tokenHash];
    saveSessions(store, filePath);
    return null;
  }
  return rec;
}

export function revokeSessionByToken(
  rawToken: string,
  filePath: string = DEFAULT_SESSIONS_FILE,
): void {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  const store = loadSessions(filePath);
  if (store.sessions[tokenHash]) {
    delete store.sessions[tokenHash];
    saveSessions(store, filePath);
  }
}

export function revokeUserSessions(
  userId: string,
  keepTokenHash?: string,
  filePath: string = DEFAULT_SESSIONS_FILE,
): void {
  const store = loadSessions(filePath);
  let changed = false;
  for (const [hash, rec] of Object.entries(store.sessions)) {
    if (rec.userId === userId && hash !== keepTokenHash) {
      delete store.sessions[hash];
      changed = true;
    }
  }
  if (changed) {
    saveSessions(store, filePath);
  }
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function isHttpsRequest(req: Pick<Request, 'secure' | 'headers'>): boolean {
  if (req.secure) return true;
  const fwd = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return fwd.split(',').some((part) => part.trim() === 'https');
}

export function buildSessionCookieHeader(
  req: Pick<Request, 'secure' | 'headers'>,
  token: string,
  maxAgeSeconds: number,
): string {
  const base = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`;
  if (isHttpsRequest(req)) {
    return `${base}; SameSite=None; Secure; Partitioned`;
  }
  return `${base}; SameSite=Lax`;
}

export function buildClearSessionCookieHeader(req: Pick<Request, 'secure' | 'headers'>): string {
  const base = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  if (isHttpsRequest(req)) {
    return `${base}; SameSite=None; Secure; Partitioned`;
  }
  return `${base}; SameSite=Lax`;
}

export function extractSessionToken(req: Pick<Request, 'headers'>): {
  token: string;
  viaCookie: boolean;
} {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return { token: bearer, viaCookie: false };
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
  return { token: cookieToken, viaCookie: Boolean(cookieToken) };
}

export function isRateLimitedLogin(
  clientKey: string,
  now: number = Date.now(),
): { limited: boolean; retryAfterSeconds: number } {
  const bucket = loginFailureBuckets.get(clientKey);
  if (!bucket) return { limited: false, retryAfterSeconds: 0 };
  const recent = bucket.failures.filter((ts) => now - ts < LOGIN_RATE_LIMIT_WINDOW_MS);
  bucket.failures = recent;
  if (recent.length >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS) {
    const oldest = recent[0];
    const retryAfterMs = Math.max(1000, LOGIN_RATE_LIMIT_WINDOW_MS - (now - oldest));
    return { limited: true, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
  }
  return { limited: false, retryAfterSeconds: 0 };
}

export function recordFailedLoginAttempt(clientKey: string, now: number = Date.now()): number {
  const bucket = loginFailureBuckets.get(clientKey) || { failures: [] };
  bucket.failures = bucket.failures.filter((ts) => now - ts < LOGIN_RATE_LIMIT_WINDOW_MS);
  bucket.failures.push(now);
  loginFailureBuckets.set(clientKey, bucket);
  return bucket.failures.length;
}

export function clearFailedLoginAttempts(clientKey: string): void {
  loginFailureBuckets.delete(clientKey);
}

export function resetAllRateLimits(): void {
  loginFailureBuckets.clear();
}

export function sanitizeUserForClient(
  user: UserAccount,
  creds: CredentialsStore = loadCredentials(),
): UserAccount {
  const hasEnvAdminPass = Boolean(
    getEnvAdminPasscode() && normalizeUserRole(user.role) === 'Admin' && user.userId === 'USR-001',
  );
  const canonicalRole = normalizeUserRole(user.role);
  const permission = normalizePermissionLevel(user.permission, user.role);
  const location =
    user.location && String(user.location).trim()
      ? String(user.location).trim()
      : canonicalRole === 'Admin' && permission === 'Full Access'
        ? ALL_LOCATIONS_VALUE
        : '';
  const clean: UserAccount = {
    userId: user.userId,
    userName: user.userName,
    email: user.email,
    role: user.role,
    department: user.department || '',
    location,
    permission,
    customModules: Array.isArray(user.customModules) ? user.customModules : [],
    activeStatus: user.activeStatus || 'Active',
    lastLoginTime: user.lastLoginTime || '',
    addedDate: user.addedDate || '',
    addedBy: user.addedBy || '',
    modifiedDate: user.modifiedDate || '',
    modifiedBy: user.modifiedBy || '',
    remarks: user.remarks || '',
    hasPassword: hasEnvAdminPass || Boolean(creds.users?.[user.userId]?.passwordHash),
  };
  return clean;
}

export function sanitizeDatabaseForClient(
  db: StockDatabase,
  creds: CredentialsStore = loadCredentials(),
): StockDatabase {
  return {
    ...db,
    users: (db.users || []).map((u) => sanitizeUserForClient(u, creds)),
  };
}

export function hasValidCsrfCheck(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const { viaCookie } = extractSessionToken(req);
  if (!viaCookie) {
    return true;
  }
  const requestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (requestedWith === 'XMLHttpRequest') {
    return true;
  }
  const origin = String(req.headers.origin || '').trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export const STOCK_AUTH_REQUIRED_MESSAGE =
  'Authentication required. Direct public access to Magic Bus Stock Management System is disabled.';

export function authenticateSessionRequest(
  req: AuthedRequest,
  loadDb: () => StockDatabase,
  sessionsFilePath: string = DEFAULT_SESSIONS_FILE,
): { ok: true; sessionUser: SessionInfo } | { ok: false; status: number; error: string } {
  const { token } = extractSessionToken(req);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: STOCK_AUTH_REQUIRED_MESSAGE,
    };
  }
  const record = resolveSessionRecordByToken(token, sessionsFilePath);
  if (!record) {
    return {
      ok: false,
      status: 401,
      error: 'Session expired or invalid. Please sign in again.',
    };
  }

  const db = loadDb();
  const liveUser = (db.users || []).find((u) => u.userId === record.userId);
  if (!liveUser || liveUser.activeStatus === 'Inactive') {
    revokeSessionByToken(token, sessionsFilePath);
    return {
      ok: false,
      status: 401,
      error: AUTH_ERROR_MESSAGES.INACTIVE,
    };
  }
  if (!isAllowedStockEmail(liveUser.email)) {
    revokeSessionByToken(token, sessionsFilePath);
    return {
      ok: false,
      status: 401,
      error: AUTH_ERROR_MESSAGES.INVALID_DOMAIN,
    };
  }

  const role: UserRole = VALID_ROLES.has(liveUser.role) ? liveUser.role : 'Viewer';
  const permission = normalizePermissionLevel(liveUser.permission, role);
  const canonicalRole = normalizeUserRole(role);
  const location =
    liveUser.location && String(liveUser.location).trim()
      ? String(liveUser.location).trim()
      : canonicalRole === 'Admin' && permission === 'Full Access'
        ? ALL_LOCATIONS_VALUE
        : '';

  const sessionUser: SessionInfo = {
    tokenHash: record.tokenHash,
    userId: liveUser.userId,
    userName: liveUser.userName,
    email: liveUser.email,
    role,
    department: liveUser.department || '',
    location,
    permission,
    customModules: Array.isArray(liveUser.customModules) ? liveUser.customModules : [],
    expiresAt: record.expiresAt,
  };
  req.sessionUser = sessionUser;
  return { ok: true, sessionUser };
}

export function createRequireAuthMiddleware(
  loadDb: () => StockDatabase,
  sessionsFilePath: string = DEFAULT_SESSIONS_FILE,
) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const result = authenticateSessionRequest(req, loadDb, sessionsFilePath);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: 'AUTH_REQUIRED' });
      return;
    }
    if (!hasValidCsrfCheck(req)) {
      res.status(403).json({
        error: 'Request blocked: missing X-Requested-With security verification.',
        code: 'CSRF_FAILED',
      });
      return;
    }
    next();
  };
}

export function requireRole(allowed: UserRole[]) {
  const allowedNormalized = new Set(allowed.map((r) => normalizeUserRole(r)));
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.sessionUser) {
      res.status(401).json({ error: STOCK_AUTH_REQUIRED_MESSAGE, code: 'AUTH_REQUIRED' });
      return;
    }
    const reqMethod = String(req.method || 'GET').toUpperCase();
    const isWriteMethod = reqMethod !== 'GET' && reqMethod !== 'HEAD' && reqMethod !== 'OPTIONS';
    const userCanonical = normalizeUserRole(req.sessionUser.role);
    const hasExactOrCanonical =
      allowed.includes(req.sessionUser.role) || allowedNormalized.has(userCanonical);

    // Block all writes for Read Only / Viewer users even if their role label is elevated
    if (isWriteMethod && isReadOnlyUser(req.sessionUser)) {
      res.status(403).json({
        error: AUTH_ERROR_MESSAGES.FORBIDDEN,
        code: 'FORBIDDEN',
      });
      return;
    }

    if (!hasExactOrCanonical) {
      res.status(403).json({
        error: `Role "${req.sessionUser.role}" cannot perform this action. Required: ${allowed.join(' or ')}.`,
        code: 'FORBIDDEN',
      });
      return;
    }
    next();
  };
}

export function requireModulePermission(
  moduleKey: PermissionModuleKey,
  mode: 'read' | 'write' = 'read',
) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.sessionUser) {
      res.status(401).json({ error: STOCK_AUTH_REQUIRED_MESSAGE, code: 'AUTH_REQUIRED' });
      return;
    }
    if (moduleKey === 'users' && mode === 'write') {
      if (!canUserManageUsers(req.sessionUser)) {
        res.status(403).json({ error: AUTH_ERROR_MESSAGES.FORBIDDEN, code: 'FORBIDDEN' });
        return;
      }
      next();
      return;
    }
    if (!canUserAccessModule(req.sessionUser, moduleKey, mode)) {
      res.status(403).json({ error: AUTH_ERROR_MESSAGES.FORBIDDEN, code: 'FORBIDDEN' });
      return;
    }
    next();
  };
}

export function isSessionGlobalLocation(user?: SessionInfo): boolean {
  if (!user) return false;
  return isGlobalLocationAccess(user);
}

interface StoredOtpChallenge {
  userId: string;
  email: string;
  salt: string;
  otpHash: string;
  issuedAt: number;
  expiresAt: number;
  attempts: number;
}

const loginOtpChallenges = new Map<string, StoredOtpChallenge>();
const loginOtpRateBuckets = new Map<string, number[]>();

function computeOtpHash(salt: string, otp: string): string {
  return crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex');
}

function normalizeOtpKey(email: string): string {
  return String(email || '').trim().toLowerCase();
}

export type IssueOtpResult =
  | {
      ok: true;
      otp: string;
      expiresAt: number;
      expiresInSeconds: number;
      cooldownSeconds: number;
    }
  | {
      ok: false;
      code: 'OTP_COOLDOWN' | 'RATE_LIMITED';
      retryAfterSeconds: number;
      error: string;
    };

/**
 * Generates a cryptographically strong 6-digit OTP and stores ONLY its salted
 * SHA-256 hash in memory. The returned `otp` must ONLY be sent to the user's
 * verified official email address server-side — never returned in HTTP responses.
 */
export function issueLoginOtpChallenge(
  userId: string,
  email: string,
  nowMs: number = Date.now(),
): IssueOtpResult {
  const key = normalizeOtpKey(email);
  const recent = (loginOtpRateBuckets.get(key) || []).filter(
    (ts) => nowMs - ts < OTP_RATE_WINDOW_MS,
  );

  if (recent.length > 0) {
    const lastSent = recent[recent.length - 1];
    const elapsedMs = nowMs - lastSent;
    if (elapsedMs < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      return {
        ok: false,
        code: 'OTP_COOLDOWN',
        retryAfterSeconds: waitSec,
        error: `Please wait ${waitSec} seconds before requesting another verification code.`,
      };
    }
  }

  if (recent.length >= OTP_MAX_REQUESTS_PER_WINDOW) {
    const oldest = recent[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + OTP_RATE_WINDOW_MS - nowMs) / 1000));
    return {
      ok: false,
      code: 'RATE_LIMITED',
      retryAfterSeconds,
      error: 'Too many verification code requests. Please wait 15 minutes and try again.',
    };
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = computeOtpHash(salt, otp);
  const expiresAt = nowMs + OTP_TTL_MS;

  loginOtpChallenges.set(key, {
    userId: String(userId),
    email: key,
    salt,
    otpHash,
    issuedAt: nowMs,
    expiresAt,
    attempts: 0,
  });

  recent.push(nowMs);
  loginOtpRateBuckets.set(key, recent);

  return {
    ok: true,
    otp,
    expiresAt,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    cooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

/**
 * Removes an undelivered OTP challenge (e.g. if outbound email delivery failed).
 */
export function discardLoginOtpChallenge(email: string): void {
  const key = normalizeOtpKey(email);
  loginOtpChallenges.delete(key);
}

export type VerifyOtpResult =
  | { ok: true }
  | {
      ok: false;
      code: 'OTP_REQUIRED' | 'OTP_EXPIRED' | 'OTP_INVALID' | 'OTP_LOCKED';
      error: string;
    };

/**
 * Verifies a 6-digit OTP in constant time against the stored salted SHA-256 hash.
 * Enforces single-use deletion on success, expiry, user binding, and 5-attempt lockout.
 */
export function verifyLoginOtpChallenge(
  userId: string,
  email: string,
  providedOtp: string,
  nowMs: number = Date.now(),
): VerifyOtpResult {
  const cleanOtp = String(providedOtp || '').trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return {
      ok: false,
      code: 'OTP_REQUIRED',
      error:
        'Please enter the 6-digit verification code sent to your official @magicbusindia.org email ID.',
    };
  }

  const key = normalizeOtpKey(email);
  const record = loginOtpChallenges.get(key);
  if (!record) {
    return {
      ok: false,
      code: 'OTP_EXPIRED',
      error: 'Verification code has expired or was not requested. Please request a new code.',
    };
  }

  if (nowMs >= record.expiresAt) {
    loginOtpChallenges.delete(key);
    return {
      ok: false,
      code: 'OTP_EXPIRED',
      error: 'Verification code has expired. Please request a new code.',
    };
  }

  if (record.userId !== String(userId) || record.email !== key) {
    loginOtpChallenges.delete(key);
    return {
      ok: false,
      code: 'OTP_INVALID',
      error: 'Verification code does not match this account. Please request a new code.',
    };
  }

  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    loginOtpChallenges.delete(key);
    return {
      ok: false,
      code: 'OTP_LOCKED',
      error: 'Maximum verification attempts exceeded. Please request a new verification code.',
    };
  }

  const actualHash = computeOtpHash(record.salt, cleanOtp);
  if (!timingSafeStringEqual(actualHash, record.otpHash)) {
    const nextAttempts = record.attempts + 1;
    if (nextAttempts >= OTP_MAX_ATTEMPTS) {
      loginOtpChallenges.delete(key);
      return {
        ok: false,
        code: 'OTP_LOCKED',
        error: 'Maximum verification attempts exceeded. Please request a new verification code.',
      };
    }
    record.attempts = nextAttempts;
    loginOtpChallenges.set(key, record);
    const remaining = OTP_MAX_ATTEMPTS - nextAttempts;
    return {
      ok: false,
      code: 'OTP_INVALID',
      error: `Invalid verification code. ${remaining} attempt(s) remaining.`,
    };
  }

  // Single-use OTP: delete immediately upon successful match
  loginOtpChallenges.delete(key);
  return { ok: true };
}

export function clearLoginOtpStoreForTests(): void {
  loginOtpChallenges.clear();
  loginOtpRateBuckets.clear();
}

