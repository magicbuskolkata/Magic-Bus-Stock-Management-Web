import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Request } from 'express';
import { createSeedDatabase } from '../src/data/seedDatabase.ts';
import {
  STOCK_AUTH_REQUIRED_MESSAGE,
  authenticateSessionRequest,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  clearFailedLoginAttempts,
  clearLoginOtpStoreForTests,
  createPersistentSession,
  createRequireAuthMiddleware,
  formatStaffNameFromEmail,
  hashPasscode,
  hashSessionToken,
  isAllowedStockEmail,
  isRateLimitedLogin,
  issueLoginOtpChallenge,
  loadCredentials,
  loadSessions,
  needsInitialAdminSetup,
  parseCookies,
  recordFailedLoginAttempt,
  requireModulePermission,
  requireRole,
  resetAllRateLimits,
  resolveSessionRecordByToken,
  revokeSessionByToken,
  revokeUserSessions,
  sanitizeDatabaseForClient,
  setUserPasswordHash,
  validatePasswordStrength,
  verifyLoginOtpChallenge,
  verifyPasscode,
  verifyUserCredentials,
  type AuthedRequest,
} from './auth';

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-auth-test-'));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('salted scrypt hashing uses unique salts and verifies passwords in constant time', () => {
  const hash1 = hashPasscode('MagicBus#2026');
  const hash2 = hashPasscode('MagicBus#2026');
  assert.notEqual(hash1, hash2);
  assert.ok(hash1.includes(':'));
  assert.equal(verifyPasscode('MagicBus#2026', hash1), true);
  assert.equal(verifyPasscode('MagicBus#2026', hash2), true);
  assert.equal(verifyPasscode('WrongPass123', hash1), false);
  assert.equal(verifyPasscode('', hash1), false);
});

test('password strength requires 8 to 128 characters', () => {
  assert.equal(validatePasswordStrength('short').valid, false);
  assert.equal(validatePasswordStrength('ValidPass8').valid, true);
  assert.equal(validatePasswordStrength('x'.repeat(129)).valid, false);
});

test('persistent sessions store hashed tokens, enforce expiry, and revoke cleanly', () => {
  withTempDir((dir) => {
    const sessionsFile = path.join(dir, 'sessions.json');
    const created = createPersistentSession('USR-001', false, sessionsFile);
    assert.ok(created.token.length >= 32);

    const rawOnDisk = fs.readFileSync(sessionsFile, 'utf8');
    assert.ok(!rawOnDisk.includes(created.token), 'Raw token must NEVER be written to disk');
    assert.ok(rawOnDisk.includes(hashSessionToken(created.token)));

    const resolved = resolveSessionRecordByToken(created.token, sessionsFile);
    assert.equal(resolved?.userId, 'USR-001');

    // Revoke single token
    revokeSessionByToken(created.token, sessionsFile);
    assert.equal(resolveSessionRecordByToken(created.token, sessionsFile), null);

    // Revoke all sessions for a user except keepTokenHash
    const s1 = createPersistentSession('USR-002', true, sessionsFile);
    const s2 = createPersistentSession('USR-002', false, sessionsFile);
    revokeUserSessions('USR-002', s2.record.tokenHash, sessionsFile);
    assert.equal(resolveSessionRecordByToken(s1.token, sessionsFile), null);
    assert.equal(resolveSessionRecordByToken(s2.token, sessionsFile)?.userId, 'USR-002');
  });
});

test('authenticateSessionRequest rejects unauthenticated requests, spoofed headers, and deactivated users', () => {
  withTempDir((dir) => {
    const sessionsFile = path.join(dir, 'sessions.json');
    const db = createSeedDatabase();
    db.users.push({
      userId: 'USR-002',
      userName: 'Viewer Staff',
      email: 'viewer@magicbusindia.org',
      role: 'Viewer',
      location: 'Kolkata',
      permission: 'Read Only',
      department: 'Programs',
      activeStatus: 'Active',
    });

    // 1. No cookie or Bearer -> 401 with exact restriction message even with spoofed header
    const unauthReq = {
      headers: {
        'x-stock-operator-role': 'Administrator',
        'x-stock-operator-name': 'Attacker',
      },
    } as unknown as AuthedRequest;
    const res1 = authenticateSessionRequest(unauthReq, () => db, sessionsFile);
    assert.equal(res1.ok, false);
    if (!res1.ok) {
      assert.equal(res1.status, 401);
      assert.equal(
        res1.error,
        'Authentication required. Direct public access to Magic Bus Stock Management System is disabled.',
      );
    }

    // 1b. Middleware and requireRole also return 401 + exact restriction message
    const mw = createRequireAuthMiddleware(() => db, sessionsFile);
    let mwStatus = 0;
    let mwBody: Record<string, unknown> = {};
    let nextCalled = false;
    mw(
      unauthReq,
      {
        status: (code: number) => {
          mwStatus = code;
          return {
            json: (payload: Record<string, unknown>) => {
              mwBody = payload;
            },
          };
        },
      } as unknown as import('express').Response,
      () => {
        nextCalled = true;
      },
    );
    assert.equal(nextCalled, false);
    assert.equal(mwStatus, 401);
    assert.equal(mwBody.code, 'AUTH_REQUIRED');
    assert.equal(mwBody.error, STOCK_AUTH_REQUIRED_MESSAGE);

    let roleStatus = 0;
    let roleBody: Record<string, unknown> = {};
    requireRole(['Administrator'])(
      { headers: {} } as unknown as AuthedRequest,
      {
        status: (code: number) => {
          roleStatus = code;
          return {
            json: (payload: Record<string, unknown>) => {
              roleBody = payload;
            },
          };
        },
      } as unknown as import('express').Response,
      () => {},
    );
    assert.equal(roleStatus, 401);
    assert.equal(roleBody.error, STOCK_AUTH_REQUIRED_MESSAGE);

    // 2. Valid session reads authoritative role from DB, ignoring X-Stock-Operator-Role
    const viewerSession = createPersistentSession('USR-002', false, sessionsFile);
    const viewerReq = {
      headers: {
        cookie: `mb_stock_session=${viewerSession.token}`,
        'x-stock-operator-role': 'Administrator',
      },
    } as unknown as AuthedRequest;
    const res2 = authenticateSessionRequest(viewerReq, () => db, sessionsFile);
    assert.equal(res2.ok, true);
    if (res2.ok) {
      assert.equal(res2.sessionUser.role, 'Viewer');
      assert.equal(res2.sessionUser.userId, 'USR-002');
    }

    // 3. Deactivated user session fails immediately on next request
    db.users[1].activeStatus = 'Inactive';
    const res3 = authenticateSessionRequest(viewerReq, () => db, sessionsFile);
    assert.equal(res3.ok, false);
    assert.equal(Object.keys(loadSessions(sessionsFile).sessions).length, 0);
  });
});

test('cookie builders emit SameSite=None; Secure; Partitioned on HTTPS proxy and SameSite=Lax on localhost HTTP', () => {
  const httpsReq = {
    secure: false,
    headers: { 'x-forwarded-proto': 'https' },
  } as unknown as Request;
  const httpsCookie = buildSessionCookieHeader(httpsReq, 'tok123', 3600);
  assert.ok(httpsCookie.includes('HttpOnly'));
  assert.ok(httpsCookie.includes('SameSite=None'));
  assert.ok(httpsCookie.includes('Secure'));
  assert.ok(httpsCookie.includes('Partitioned'));

  const localReq = {
    secure: false,
    headers: {},
  } as unknown as Request;
  const localCookie = buildSessionCookieHeader(localReq, 'tok123', 3600);
  assert.ok(localCookie.includes('HttpOnly'));
  assert.ok(localCookie.includes('SameSite=Lax'));
  assert.ok(!localCookie.includes('; Secure'));

  const cleared = buildClearSessionCookieHeader(localReq);
  assert.ok(cleared.includes('Max-Age=0'));
  assert.deepEqual(parseCookies('foo=bar; mb_stock_session=abc%3D123'), {
    foo: 'bar',
    mb_stock_session: 'abc=123',
  });
});

test('login rate limiter blocks after 5 failed attempts within window and resets on clear', () => {
  resetAllRateLimits();
  const key = '127.0.0.1::staff@magicbus.org';
  const base = 1_000_000;
  for (let i = 0; i < 4; i++) {
    recordFailedLoginAttempt(key, base + i * 1000);
    assert.equal(isRateLimitedLogin(key, base + i * 1000).limited, false);
  }
  recordFailedLoginAttempt(key, base + 5000);
  const blocked = isRateLimitedLogin(key, base + 6000);
  assert.equal(blocked.limited, true);
  assert.ok(blocked.retryAfterSeconds > 0);

  clearFailedLoginAttempts(key);
  assert.equal(isRateLimitedLogin(key, base + 6000).limited, false);
});

test('email validation allows only official @magicbusindia.org addresses and formats staff names cleanly', () => {
  assert.equal(isAllowedStockEmail('sanju.kumar@magicbusindia.org'), true);
  assert.equal(isAllowedStockEmail('  Riya.Das+ops@MAGICBUSINDIA.ORG '), true);
  assert.equal(isAllowedStockEmail('magicbusindiafoundationkolkata@gmail.com'), false);
  assert.equal(isAllowedStockEmail('staff@yahoo.com'), false);
  assert.equal(isAllowedStockEmail('staff@otherdomain.com'), false);
  assert.equal(isAllowedStockEmail('staff@magicbus.org'), false);
  assert.equal(isAllowedStockEmail('not-an-email'), false);
  assert.equal(isAllowedStockEmail('@magicbusindia.org'), false);
  assert.equal(isAllowedStockEmail('user name@magicbusindia.org'), false);
  assert.equal(isAllowedStockEmail(''), false);

  assert.equal(formatStaffNameFromEmail('sanju.kumar@magicbusindia.org'), 'Sanju Kumar');
  assert.equal(formatStaffNameFromEmail('stock_manager@magicbusindia.org'), 'Stock Manager');
});

test('requireModulePermission blocks Viewer writes and Store Officer access to User Management', () => {
  const makeRes = () => {
    const out = { status: 0, body: {} as Record<string, unknown> };
    return {
      out,
      res: {
        status: (code: number) => {
          out.status = code;
          return {
            json: (payload: Record<string, unknown>) => {
              out.body = payload;
            },
          };
        },
      } as unknown as import('express').Response,
    };
  };

  // Viewer cannot write inwards
  const viewerRes = makeRes();
  let viewerNext = false;
  requireModulePermission('inwards', 'write')(
    {
      sessionUser: {
        userId: 'USR-V1',
        userName: 'Viewer',
        email: 'viewer@magicbusindia.org',
        role: 'Viewer',
        permission: 'Read Only',
        location: 'Kolkata',
      },
    } as unknown as AuthedRequest,
    viewerRes.res,
    () => {
      viewerNext = true;
    },
  );
  assert.equal(viewerNext, false);
  assert.equal(viewerRes.out.status, 403);

  // Store Officer cannot access User Management
  const officerRes = makeRes();
  let officerNext = false;
  requireModulePermission('users', 'read')(
    {
      sessionUser: {
        userId: 'USR-O1',
        userName: 'Officer',
        email: 'officer@magicbusindia.org',
        role: 'Store Officer',
        permission: 'Full Access',
        location: 'Kolkata',
      },
    } as unknown as AuthedRequest,
    officerRes.res,
    () => {
      officerNext = true;
    },
  );
  assert.equal(officerNext, false);
  assert.equal(officerRes.out.status, 403);

  // Admin with Full Access can write User Management
  const adminRes = makeRes();
  let adminNext = false;
  requireModulePermission('users', 'write')(
    {
      sessionUser: {
        userId: 'USR-A1',
        userName: 'Admin',
        email: 'admin@magicbusindia.org',
        role: 'Admin',
        permission: 'Full Access',
        location: 'All Locations',
      },
    } as unknown as AuthedRequest,
    adminRes.res,
    () => {
      adminNext = true;
    },
  );
  assert.equal(adminNext, true);
  assert.equal(adminRes.out.status, 0);
});

test('passwordless setup check, credential storage, and database sanitization work safely', () => {
  withTempDir((dir) => {
    const credsFile = path.join(dir, 'creds.json');
    const prevEnv = process.env.STOCK_ADMIN_PASSCODE;
    delete process.env.STOCK_ADMIN_PASSCODE;
    try {
      const db = createSeedDatabase();
      assert.equal(needsInitialAdminSetup(db, loadCredentials(credsFile)), false);

      const updatedCreds = setUserPasswordHash('USR-001', 'StrongAdmin#99', 'Setup', credsFile);
      assert.equal(needsInitialAdminSetup(db, updatedCreds), false);
      assert.equal(verifyUserCredentials(db.users[0], 'StrongAdmin#99', updatedCreds), true);
      assert.equal(verifyUserCredentials(db.users[0], 'WrongPass#99', updatedCreds), false);

      const sanitized = sanitizeDatabaseForClient(db, updatedCreds);
      assert.equal(sanitized.users[0].hasPassword, true);
      assert.equal((sanitized.users[0] as unknown as Record<string, unknown>).passwordHash, undefined);
    } finally {
      if (prevEnv !== undefined) {
        process.env.STOCK_ADMIN_PASSCODE = prevEnv;
      }
    }
  });
});

test('email OTP challenges enforce 6-digit format, cooldown, expiry, 5-attempt lockout, and single-use replay protection', () => {
  clearLoginOtpStoreForTests();
  const baseNow = 10_000_000;

  // Issue OTP
  const issued = issueLoginOtpChallenge('USR-001', 'admin@magicbusindia.org', baseNow);
  assert.equal(issued.ok, true);
  if (!issued.ok) return;
  assert.match(issued.otp, /^\d{6}$/);

  // Cooldown enforced within 45s
  const cooldown = issueLoginOtpChallenge('USR-001', 'admin@magicbusindia.org', baseNow + 10_000);
  assert.equal(cooldown.ok, false);
  if (!cooldown.ok) {
    assert.equal(cooldown.code, 'OTP_COOLDOWN');
    assert.ok(cooldown.retryAfterSeconds > 0);
  }

  // Malformed OTP rejected
  assert.equal(verifyLoginOtpChallenge('USR-001', 'admin@magicbusindia.org', 'abc', baseNow + 1000).ok, false);

  // User mismatch burns OTP immediately
  const wrongUser = verifyLoginOtpChallenge('USR-999', 'admin@magicbusindia.org', issued.otp, baseNow + 1000);
  assert.equal(wrongUser.ok, false);
  assert.equal(
    verifyLoginOtpChallenge('USR-001', 'admin@magicbusindia.org', issued.otp, baseNow + 2000).ok,
    false,
  );

  // Re-issue after cooldown & verify single-use consumption
  const issued2 = issueLoginOtpChallenge('USR-001', 'admin@magicbusindia.org', baseNow + 50_000);
  assert.equal(issued2.ok, true);
  if (!issued2.ok) return;
  assert.equal(verifyLoginOtpChallenge('USR-001', 'admin@magicbusindia.org', issued2.otp, baseNow + 55_000).ok, true);
  const replay = verifyLoginOtpChallenge('USR-001', 'admin@magicbusindia.org', issued2.otp, baseNow + 56_000);
  assert.equal(replay.ok, false);
  if (!replay.ok) assert.equal(replay.code, 'OTP_EXPIRED');

  // 5-attempt lockout
  const issued3 = issueLoginOtpChallenge('USR-002', 'manager@magicbusindia.org', baseNow + 100_000);
  assert.equal(issued3.ok, true);
  if (!issued3.ok) return;
  const wrongCode = issued3.otp === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) {
    const res = verifyLoginOtpChallenge('USR-002', 'manager@magicbusindia.org', wrongCode, baseNow + 101_000 + i);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'OTP_INVALID');
  }
  const locked = verifyLoginOtpChallenge('USR-002', 'manager@magicbusindia.org', wrongCode, baseNow + 102_000);
  assert.equal(locked.ok, false);
  if (!locked.ok) assert.equal(locked.code, 'OTP_LOCKED');
  assert.equal(verifyLoginOtpChallenge('USR-002', 'manager@magicbusindia.org', issued3.otp, baseNow + 103_000).ok, false);

  // Expiry after 10 min
  const issued4 = issueLoginOtpChallenge('USR-003', 'viewer@magicbusindia.org', baseNow + 200_000);
  assert.equal(issued4.ok, true);
  if (!issued4.ok) return;
  const expired = verifyLoginOtpChallenge('USR-003', 'viewer@magicbusindia.org', issued4.otp, baseNow + 200_000 + 11 * 60 * 1000);
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.code, 'OTP_EXPIRED');
});

