import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {
  callGasWebApp,
  mapRestCallToGasAction,
  testGasWebAppHealth,
  validateGasWebAppUrl,
} from './gasBridge';

const STOCK_CODE_PATH = path.resolve(process.cwd(), 'apps_script', 'Stock_Code.gs');
const STOCK_SHEET_ID = '16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA';
const STOCK_DB_FOLDER_ID = '1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA';
const STOCK_ROOT_FOLDER_ID = 'MOCK_STOCK_ROOT_ID';
const OUTSIDE_FOLDER_ID = 'OUTSIDE_PRIVATE_FOLDER_ID';

interface MockSheet {
  name: string;
  rows: unknown[][];
  getName(): string;
  getLastRow(): number;
  getLastColumn(): number;
  appendRow(row: unknown[]): void;
  setFrozenRows(_n: number): void;
  getDataRange(): { getValues(): unknown[][] };
  getRange(r: number, c: number, numRows?: number, numCols?: number): {
    getValues(): unknown[][];
    setValues(vals: unknown[][]): { setFontWeight(w: string): void };
    setValue(val: unknown): void;
    setFontWeight(w: string): void;
  };
  clearContents(): void;
}

function createStockGasVm(options?: {
  scriptProps?: Record<string, string>;
  seedUsers?: unknown[][];
  tokeninfoHandler?: (url: string) => { code: number; body: Record<string, unknown> };
  skipSheetNames?: string[];
  extraDriveFiles?: Record<string, { id: string; name: string; parentId: string; bytes?: number[] }>;
}) {
  const code = fs.readFileSync(STOCK_CODE_PATH, 'utf8');
  const sheets = new Map<string, MockSheet>();
  const cache = new Map<string, string>();
  const props = new Map<string, string>(Object.entries(options?.scriptProps || {}));
  let uuidSeq = 1;
  let copySeq = 1;
  const createdCopies: Array<{ name: string; folderId: string; id: string }> = [];

  const folders = new Map<
    string,
    { id: string; name: string; parentId: string | null; children: Map<string, string> }
  >([
    [STOCK_ROOT_FOLDER_ID, { id: STOCK_ROOT_FOLDER_ID, name: 'Magic Bus Stock Management System', parentId: 'DRIVE_ROOT', children: new Map() }],
    [STOCK_DB_FOLDER_ID, { id: STOCK_DB_FOLDER_ID, name: 'Database', parentId: STOCK_ROOT_FOLDER_ID, children: new Map() }],
    [OUTSIDE_FOLDER_ID, { id: OUTSIDE_FOLDER_ID, name: 'External Folder', parentId: 'DRIVE_ROOT', children: new Map() }],
  ]);

  const files = new Map<
    string,
    { id: string; name: string; parentId: string; mimeType: string; bytes: Buffer }
  >([
    [
      STOCK_SHEET_ID,
      {
        id: STOCK_SHEET_ID,
        name: 'Stock Register',
        parentId: STOCK_DB_FOLDER_ID,
        mimeType: 'application/vnd.google-apps.spreadsheet',
        bytes: Buffer.from(''),
      },
    ],
  ]);

  if (options?.extraDriveFiles) {
    for (const f of Object.values(options.extraDriveFiles)) {
      files.set(f.id, {
        id: f.id,
        name: f.name,
        parentId: f.parentId,
        mimeType: 'application/pdf',
        bytes: Buffer.from(f.bytes || [37, 80, 68, 70]),
      });
    }
  }

  function makeIterator<T>(items: T[]) {
    let idx = 0;
    return {
      hasNext: () => idx < items.length,
      next: () => items[idx++],
    };
  }

  function makeFolderObj(folderId: string): Record<string, unknown> {
    const f = folders.get(folderId)!;
    return {
      getId: () => f.id,
      getName: () => f.name,
      getUrl: () => `https://drive.google.com/drive/folders/${f.id}`,
      getParents: () => makeIterator(f.parentId && folders.has(f.parentId) ? [makeFolderObj(f.parentId)] : []),
      getFoldersByName: (name: string) => {
        const childId = f.children.get(name);
        return makeIterator(childId && folders.has(childId) ? [makeFolderObj(childId)] : []);
      },
      createFolder: (name: string) => {
        const id = `FLD_${name.replace(/\W+/g, '_')}_${uuidSeq++}`;
        folders.set(id, { id, name, parentId: f.id, children: new Map() });
        f.children.set(name, id);
        return makeFolderObj(id);
      },
      createFile: (blob: { getName(): string; getContentType(): string; getBytes(): number[] }) => {
        const id = `FILE_${uuidSeq++}`;
        files.set(id, {
          id,
          name: blob.getName(),
          parentId: f.id,
          mimeType: blob.getContentType(),
          bytes: Buffer.from(blob.getBytes()),
        });
        return makeFileObj(id);
      },
      getFilesByName: (name: string) => {
        const matches = [...files.values()].filter((fi) => fi.parentId === f.id && fi.name === name);
        return makeIterator(matches.map((m) => makeFileObj(m.id)));
      },
    };
  }

  function makeFileObj(fileId: string): Record<string, unknown> {
    const fi = files.get(fileId);
    if (!fi) throw new Error(`File not found: ${fileId}`);
    return {
      getId: () => fi.id,
      getName: () => fi.name,
      getUrl: () => `https://drive.google.com/file/d/${fi.id}/view`,
      getParents: () => makeIterator(folders.has(fi.parentId) ? [makeFolderObj(fi.parentId)] : []),
      getBlob: () => ({
        getContentType: () => fi.mimeType,
        getBytes: () => [...fi.bytes],
      }),
      makeCopy: (name: string, targetFolder: { getId(): string }) => {
        const id = `BACKUP_${copySeq++}`;
        files.set(id, {
          id,
          name,
          parentId: targetFolder.getId(),
          mimeType: fi.mimeType,
          bytes: Buffer.from(fi.bytes),
        });
        createdCopies.push({ name, folderId: targetFolder.getId(), id });
        return makeFileObj(id);
      },
      setTrashed: () => {},
      moveTo: (targetFolder: { getId(): string }) => {
        fi.parentId = targetFolder.getId();
      },
    };
  }

  function makeSheet(name: string, initialRows: unknown[][] = []): MockSheet {
    const sh: MockSheet = {
      name,
      rows: initialRows.map((r) => [...r]),
      getName: () => name,
      getLastRow: () => sh.rows.length,
      getLastColumn: () => sh.rows.reduce((max, r) => Math.max(max, r.length), 0),
      appendRow: (row: unknown[]) => {
        sh.rows.push([...row]);
      },
      setFrozenRows: () => {},
      getDataRange: () => ({
        getValues: () => (sh.rows.length ? sh.rows.map((r) => [...r]) : [[]]),
      }),
      getRange: (r: number, c: number, numRows = 1, numCols = 1) => ({
        getValues: () => {
          const out: unknown[][] = [];
          for (let ri = 0; ri < numRows; ri++) {
            const srcRow = sh.rows[r - 1 + ri] || [];
            const rowOut: unknown[] = [];
            for (let ci = 0; ci < numCols; ci++) {
              rowOut.push(srcRow[c - 1 + ci] !== undefined ? srcRow[c - 1 + ci] : '');
            }
            out.push(rowOut);
          }
          return out;
        },
        setValues: (vals: unknown[][]) => {
          for (let ri = 0; ri < vals.length; ri++) {
            const idx = r - 1 + ri;
            while (sh.rows.length <= idx) sh.rows.push([]);
            for (let ci = 0; ci < vals[ri].length; ci++) {
              sh.rows[idx][c - 1 + ci] = vals[ri][ci];
            }
          }
          return { setFontWeight: () => {} };
        },
        setValue: (val: unknown) => {
          const idx = r - 1;
          while (sh.rows.length <= idx) sh.rows.push([]);
          sh.rows[idx][c - 1] = val;
        },
        setFontWeight: () => {},
      }),
      clearContents: () => {
        sh.rows = [];
      },
    };
    return sh;
  }

  const ssObj = {
    getId: () => STOCK_SHEET_ID,
    getName: () => 'Stock Register',
    getUrl: () => `https://docs.google.com/spreadsheets/d/${STOCK_SHEET_ID}/edit`,
    getSheets: () => [...sheets.values()],
    getSheetByName: (name: string) => sheets.get(name) || null,
    insertSheet: (name: string) => {
      const sh = makeSheet(name);
      sheets.set(name, sh);
      return sh;
    },
  };

  const sandbox: Record<string, unknown> = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Error,
    Object,
    Array,
    String,
    Number,
    Boolean,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => (props.has(k) ? props.get(k)! : null),
        setProperty: (k: string, v: string) => {
          props.set(k, v);
        },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => (cache.has(k) ? cache.get(k)! : null),
        put: (k: string, v: string) => {
          cache.set(k, v);
        },
        remove: (k: string) => {
          cache.delete(k);
        },
      }),
    },
    DriveApp: {
      getRootFolder: () => ({ getId: () => 'DRIVE_ROOT', getFoldersByName: () => makeIterator([]) }),
      getFolderById: (id: string) => {
        if (!folders.has(id)) throw new Error(`Folder not found: ${id}`);
        return makeFolderObj(id);
      },
      getFileById: (id: string) => makeFileObj(id),
    },
    SpreadsheetApp: {
      openById: (id: string) => {
        if (id !== STOCK_SHEET_ID) throw new Error(`Unexpected spreadsheet open: ${id}`);
        return ssObj;
      },
      create: () => {
        throw new Error('Duplicate spreadsheet creation must NEVER happen!');
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    Utilities: {
      getUuid: () => `uuid-${uuidSeq++}`,
      base64Decode: (b64: string) => [...Buffer.from(b64, 'base64')],
      base64Encode: (bytes: number[]) => Buffer.from(bytes).toString('base64'),
      newBlob: (bytes: number[], mimeType: string, name: string) => ({
        getContentType: () => mimeType,
        getBytes: () => bytes,
        getName: () => name,
      }),
      sleep: () => {},
      formatDate: (d: Date, tz: string, fmt: string) => {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: tz || 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).formatToParts(d);
        const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
        if (fmt === 'yyyy') return get('year');
        if (fmt === 'MM') return get('month');
        if (fmt === 'yyyy-MM-dd') return `${get('year')}-${get('month')}-${get('day')}`;
        if (fmt === 'yyyy-MM-dd_HH-mm-ss') {
          return `${get('year')}-${get('month')}-${get('day')}_${get('hour')}-${get('minute')}-${get('second')}`;
        }
        return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')} IST`;
      },
    },
    UrlFetchApp: {
      fetch: (url: string) => {
        if (options?.tokeninfoHandler) {
          const out = options.tokeninfoHandler(url);
          return {
            getResponseCode: () => out.code,
            getContentText: () => JSON.stringify(out.body),
          };
        }
        return { getResponseCode: () => 404, getContentText: () => '{}' };
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  // Initialize all 18 expected sheets unless explicitly skipped
  const headerDefs = vm.runInContext('SHEET_HEADERS', sandbox) as Record<string, string[]>;
  for (const [name, cols] of Object.entries(headerDefs)) {
    if (options?.skipSheetNames?.includes(name)) continue;
    sheets.set(name, makeSheet(name, [cols]));
  }

  // Seed default users
  const userSheet = sheets.get('User Access');
  if (userSheet) {
    const defaultUsers = options?.seedUsers || [
      ['USR-001', 'Admin User', 'admin@magicbusindia.org', 'Administrator', 'Operations', 'Active', ''],
      ['USR-002', 'Stock Manager', 'manager@magicbusindia.org', 'Stock Manager', 'Inventory', 'Active', ''],
      ['USR-003', 'Field Viewer', 'viewer@magicbusindia.org', 'Viewer', 'Program', 'Active', ''],
      ['USR-004', 'Disabled User', 'inactive@magicbusindia.org', 'Stock Manager', 'Ops', 'Inactive', ''],
    ];
    for (const u of defaultUsers) userSheet.appendRow(u);
  }

  function callGet(parameter: Record<string, string>) {
    const out = (sandbox.doGet as (e: unknown) => { getContent(): string })({ parameter });
    return JSON.parse(out.getContent()) as Record<string, unknown>;
  }

  function callPost(payload: Record<string, unknown>) {
    const out = (sandbox.doPost as (e: unknown) => { getContent(): string })({
      postData: { contents: JSON.stringify(payload) },
    });
    return JSON.parse(out.getContent()) as Record<string, unknown>;
  }

  return { sandbox, sheets, cache, props, files, createdCopies, callGet, callPost };
}

test('Stock_Code.gs is completely standalone with single doGet/doPost and zero Budget code', () => {
  const code = fs.readFileSync(STOCK_CODE_PATH, 'utf8');
  assert.equal((code.match(/^function\s+doGet\s*\(/gm) || []).length, 1);
  assert.equal((code.match(/^function\s+doPost\s*\(/gm) || []).length, 1);
  assert.ok(code.includes(STOCK_SHEET_ID));
  assert.ok(code.includes(STOCK_DB_FOLDER_ID));
  assert.ok(code.includes("TIMEZONE: 'Asia/Kolkata'"));
  assert.ok(!/BUDGET_CONFIG|budgetGetFolderId_|budgetHandleGetManifest_|1rlwOv7_PAy00S345j_5Ma-ASjY3NEslJ/i.test(code));
});

test('Stock_Code.gs rejects unauthenticated access, Budget scope, invalid emails, unregistered emails, and inactive users while allowing registered external emails', () => {
  const env = createStockGasVm();

  // Unauthenticated GET & POST blocked
  assert.equal(env.callGet({ action: 'bootstrap' }).ok, false);
  assert.equal(env.callGet({ action: 'stockHealth' }).ok, false);
  assert.equal(env.callGet({ action: 'getAuditLogs' }).ok, false);
  assert.equal(env.callGet({}).ok, false);
  assert.equal(env.callPost({ action: 'bootstrap' }).ok, false);
  assert.equal(env.callPost({ action: 'createItem', data: { itemName: 'Hack' } }).ok, false);

  // Budget scope rejected
  assert.equal(env.callGet({ app: 'budget', action: 'manifest' }).ok, false);
  assert.equal(env.callPost({ app: 'budget', action: 'health' }).ok, false);

  // Malformed email rejected
  const invalidEmail = env.callPost({ action: 'login', email: 'not-an-email' });
  assert.equal(invalidEmail.ok, false);
  assert.equal(invalidEmail.code, 'INVALID_EMAIL');

  // Unregistered external email MUST be denied and NEVER auto-created
  const userRowsBefore = env.sheets.get('User Access')!.getLastRow();
  const unregisteredExternal = env.callPost({ action: 'login', email: 'outsider@gmail.com' });
  assert.equal(unregisteredExternal.ok, false);
  assert.equal(unregisteredExternal.code, 'USER_NOT_REGISTERED');
  assert.equal(env.sheets.get('User Access')!.getLastRow(), userRowsBefore);

  // Unregistered @magicbusindia.org email MUST also be denied and NEVER auto-created
  const unregistered = env.callPost({ action: 'login', email: 'stranger@magicbusindia.org' });
  assert.equal(unregistered.ok, false);
  assert.equal(unregistered.code, 'USER_NOT_REGISTERED');
  assert.equal(env.sheets.get('User Access')!.getLastRow(), userRowsBefore);

  // Inactive account rejected
  const inactive = env.callPost({ action: 'login', email: 'inactive@magicbusindia.org' });
  assert.equal(inactive.ok, false);
  assert.equal(inactive.code, 'ACCOUNT_INACTIVE');

  // Registered Active external email (e.g. @gmail.com) CAN sign in
  env.sheets.get('User Access')!.appendRow([
    'USR-005',
    'External Staff',
    'magicbusindiafoundationkolkata@gmail.com',
    'Stock Manager',
    'Operations',
    'Active',
    '',
  ]);
  const externalLogin = env.callPost({ action: 'login', email: 'magicbusindiafoundationkolkata@gmail.com' });
  assert.equal(externalLogin.ok, true);
  assert.equal((externalLogin.user as { email: string }).email, 'magicbusindiafoundationkolkata@gmail.com');

  // Audit Trail recorded denied logins
  const auditRows = env.sheets.get('Audit Trail')!.rows.map((r) => String(r[4]));
  assert.ok(auditRows.includes('LOGIN_DENIED_INVALID_EMAIL'));
  assert.ok(auditRows.includes('LOGIN_DENIED_UNREGISTERED'));
  assert.ok(auditRows.includes('LOGIN_DENIED_INACTIVE'));
});

test('Stock_Code.gs enforces expiring session tokens, live user revocation, logout, and RBAC', () => {
  const env = createStockGasVm();

  // Admin login
  const adminLogin = env.callPost({ action: 'login', email: 'admin@magicbusindia.org' });
  assert.equal(adminLogin.ok, true);
  const adminSession = adminLogin.session as { token: string; expiresAt: number; ttlSeconds: number };
  assert.ok(adminSession.token);
  assert.equal(adminSession.ttlSeconds, 21600);
  assert.ok(adminSession.expiresAt > Date.now());

  // Viewer login
  const viewerLogin = env.callPost({ action: 'login', email: 'viewer@magicbusindia.org' });
  assert.equal(viewerLogin.ok, true);
  const viewerToken = (viewerLogin.session as { token: string }).token;

  // Viewer cannot spoof role via client operator field
  const spoofAttempt = env.callPost({
    action: 'createUser',
    token: viewerToken,
    operator: { role: 'Administrator', userId: 'USR-001' },
    data: { userName: 'Evil', email: 'evil@magicbusindia.org', role: 'Administrator' },
  });
  assert.equal(spoofAttempt.ok, false);
  assert.match(String(spoofAttempt.error), /Role "Viewer"/);

  // Viewer blocked from write, audit, schema, validation, and number generation
  assert.equal(env.callPost({ action: 'createCategory', token: viewerToken, data: { categoryName: 'X' } }).ok, false);
  assert.equal(env.callPost({ action: 'generateNumber', token: viewerToken, prefix: 'GRN' }).ok, false);
  assert.equal(env.callGet({ action: 'getAuditLogs', token: viewerToken }).ok, false);
  assert.equal(env.callGet({ action: 'validateDatabase', token: viewerToken }).ok, false);
  assert.equal(env.callPost({ action: 'backupAndValidate', token: viewerToken }).ok, false);

  // Viewer CAN read stock summary & reports
  assert.equal(env.callPost({ action: 'getStockSummary', token: viewerToken }).ok, true);
  assert.equal(env.callPost({ action: 'getReports', token: viewerToken, reportType: 'category-stock' }).ok, true);

  // Stock Manager can create items, cannot create users or run DB validation
  const mgrLogin = env.callPost({ action: 'login', email: 'manager@magicbusindia.org' });
  const mgrToken = (mgrLogin.session as { token: string }).token;
  assert.equal(env.callPost({ action: 'createCategory', token: mgrToken, data: { categoryName: 'Sports Kits' } }).ok, true);
  assert.equal(env.callPost({ action: 'createUser', token: mgrToken, data: { userName: 'No', email: 'no@magicbusindia.org' } }).ok, false);
  assert.equal(env.callPost({ action: 'validateDatabase', token: mgrToken }).ok, false);

  // Expired session token rejected & deleted from cache
  const cacheKey = `SESSION_${adminSession.token}`;
  const stored = JSON.parse(env.cache.get(cacheKey)!);
  stored.expiresAt = Date.now() - 1000;
  env.cache.set(cacheKey, JSON.stringify(stored));
  const expiredRes = env.callPost({ action: 'me', token: adminSession.token });
  assert.equal(expiredRes.ok, false);
  assert.match(String(expiredRes.error), /Session expired/i);
  assert.equal(env.cache.has(cacheKey), false);

  // Logout immediately invalidates token
  const logoutRes = env.callPost({ action: 'logout', token: viewerToken });
  assert.equal(logoutRes.ok, true);
  assert.equal(env.callPost({ action: 'me', token: viewerToken }).ok, false);

  // Live user deactivation invalidates active token immediately
  const mgrRowIdx = env.sheets.get('User Access')!.rows.findIndex((r) => r[2] === 'manager@magicbusindia.org');
  env.sheets.get('User Access')!.rows[mgrRowIdx][5] = 'Inactive';
  const revokedRes = env.callPost({ action: 'me', token: mgrToken });
  assert.equal(revokedRes.ok, false);
  assert.match(String(revokedRes.error), /Inactive/i);
});

test('Stock_Code.gs supports optional Google ID token verification and fails closed', () => {
  const env = createStockGasVm({
    scriptProps: {
      REQUIRE_GOOGLE_ID_TOKEN: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'expected-client-id.apps.googleusercontent.com',
    },
    tokeninfoHandler: (url) => {
      if (url.includes('good-token')) {
        return {
          code: 200,
          body: {
            iss: 'https://accounts.google.com',
            aud: 'expected-client-id.apps.googleusercontent.com',
            email: 'admin@magicbusindia.org',
            email_verified: 'true',
            exp: String(Math.floor(Date.now() / 1000) + 3600),
          },
        };
      }
      if (url.includes('bad-issuer')) {
        return {
          code: 200,
          body: {
            iss: 'https://evil.example.com',
            aud: 'expected-client-id.apps.googleusercontent.com',
            email: 'admin@magicbusindia.org',
            email_verified: 'true',
            exp: String(Math.floor(Date.now() / 1000) + 3600),
          },
        };
      }
      if (url.includes('wrong-aud')) {
        return {
          code: 200,
          body: {
            iss: 'https://accounts.google.com',
            aud: 'other-client.apps.googleusercontent.com',
            email: 'admin@magicbusindia.org',
            email_verified: 'true',
            exp: String(Math.floor(Date.now() / 1000) + 3600),
          },
        };
      }
      return { code: 400, body: { error: 'invalid_token' } };
    },
  });

  // Missing ID token rejected when REQUIRE_GOOGLE_ID_TOKEN=true
  assert.equal(env.callPost({ action: 'login', email: 'admin@magicbusindia.org' }).ok, false);
  // Audience mismatch rejected
  assert.equal(env.callPost({ action: 'login', idToken: 'wrong-aud' }).ok, false);
  // Invalid issuer rejected
  assert.equal(env.callPost({ action: 'login', idToken: 'bad-issuer' }).ok, false);
  // Valid ID token succeeds
  const okRes = env.callPost({ action: 'login', idToken: 'good-token' });
  assert.equal(okRes.ok, true);
  assert.equal((okRes.user as { email: string }).email, 'admin@magicbusindia.org');

  // Fail closed if REQUIRE_GOOGLE_ID_TOKEN=true and GOOGLE_OAUTH_CLIENT_ID is unset
  const misconfigured = createStockGasVm({
    scriptProps: { REQUIRE_GOOGLE_ID_TOKEN: 'true' },
    tokeninfoHandler: () => ({
      code: 200,
      body: {
        iss: 'https://accounts.google.com',
        email: 'admin@magicbusindia.org',
        email_verified: 'true',
        exp: String(Math.floor(Date.now() / 1000) + 3600),
      },
    }),
  });
  const failClosed = misconfigured.callPost({ action: 'login', idToken: 'any-token' });
  assert.equal(failClosed.ok, false);
  assert.match(String(failClosed.error), /GOOGLE_OAUTH_CLIENT_ID/);
});

test('Stock_Code.gs blocks duplicate submissions via clientRequestId and paginates list endpoints', () => {
  const env = createStockGasVm();
  const adminToken = (env.callPost({ action: 'login', email: 'admin@magicbusindia.org' }).session as { token: string }).token;

  const loc = env.callPost({ action: 'createLocation', token: adminToken, data: { locationName: 'Kolkata Hub', locationCode: 'KOL' } });
  const proj = env.callPost({ action: 'createProject', token: adminToken, data: { projectId: 'PRJ-1', projectName: 'Youth Sports' } });
  const cat = env.callPost({ action: 'createCategory', token: adminToken, data: { categoryName: 'Sports' } });
  const item = env.callPost({
    action: 'createItem',
    token: adminToken,
    data: {
      itemCode: 'FB-01',
      itemName: 'Football',
      categoryId: (cat.data as { categoryId: string }).categoryId,
      categoryName: 'Sports',
      unit: 'Nos',
    },
  });
  assert.equal(loc.ok, true);
  assert.equal(proj.ok, true);
  assert.equal(item.ok, true);

  const openingPayload = {
    action: 'addOpeningStock',
    token: adminToken,
    clientRequestId: 'REQ-OPEN-001',
    data: {
      openingDate: '2026-04-01',
      projectId: 'PRJ-1',
      locationId: (loc.data as { locationId: string }).locationId,
      lines: [{ itemId: (item.data as { itemId: string }).itemId, itemQuantity: 10 }],
    },
  };
  assert.equal(env.callPost(openingPayload).ok, true);
  const dup = env.callPost(openingPayload);
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'DUPLICATE_REQUEST');

  // Pagination metadata on getAuditLogs
  const page1 = env.callGet({ action: 'getAuditLogs', token: adminToken, page: '1', pageSize: '2' });
  assert.equal(page1.ok, true);
  assert.equal((page1.auditLogs as unknown[]).length, 2);
  const pag = page1.pagination as { page: number; pageSize: number; total: number; hasNextPage: boolean };
  assert.equal(pag.page, 1);
  assert.equal(pag.pageSize, 2);
  assert.ok(pag.total > 2);
  assert.equal(pag.hasNextPage, true);
});

test('Stock_Code.gs confines Drive document retrieval strictly to Stock folders', () => {
  const env = createStockGasVm({
    extraDriveFiles: {
      inside: { id: 'DOC_INSIDE', name: 'po.pdf', parentId: STOCK_ROOT_FOLDER_ID },
      outside: { id: 'DOC_OUTSIDE', name: 'other.pdf', parentId: OUTSIDE_FOLDER_ID },
    },
  });

  const adminToken = (env.callPost({ action: 'login', email: 'admin@magicbusindia.org' }).session as { token: string }).token;
  assert.equal(env.callPost({ action: 'getDocument', token: adminToken, fileId: 'DOC_INSIDE' }).ok, true);
  const blocked = env.callPost({ action: 'getDocument', token: adminToken, fileId: 'DOC_OUTSIDE' });
  assert.equal(blocked.ok, false);
  assert.match(String(blocked.error), /outside the Stock Management folders/i);
});

test('Stock_Code.gs validateStockDatabase and backupAndValidateDatabase preserve data and add only missing sheets', () => {
  const env = createStockGasVm({ skipSheetNames: ['Location Master'] });
  const adminToken = (env.callPost({ action: 'login', email: 'admin@magicbusindia.org' }).session as { token: string }).token;

  // Seed an existing category before running backupAndValidate
  assert.equal(env.callPost({ action: 'createCategory', token: adminToken, data: { categoryName: 'Uniforms' } }).ok, true);

  const pre = env.callPost({ action: 'validateDatabase', token: adminToken });
  assert.equal(pre.ok, true);
  assert.equal(pre.valid, false);
  assert.deepEqual(pre.missingSheets, ['Location Master']);
  assert.equal((pre.rowCounts as Record<string, number>)['Category Master'], 1);

  const result = env.callPost({ action: 'backupAndValidate', token: adminToken });
  assert.equal(result.ok, true);
  assert.equal(env.createdCopies.length, 1);
  assert.equal((result.after as { valid: boolean }).valid, true);
  assert.deepEqual((result.after as { missingSheets: string[] }).missingSheets, []);
  // Existing row preserved
  assert.equal(((result.after as { rowCounts: Record<string, number> }).rowCounts)['Category Master'], 1);
});

test('gasBridge direct GitHub Pages transport executes GET/POST/login/logout/CRUD/uploads/reports without Express proxy', async () => {
  const env = createStockGasVm();
  const fakeUrl = 'https://script.google.com/macros/s/AKfycbTestStandaloneStock123/exec';
  assert.equal(validateGasWebAppUrl(fakeUrl).valid, true);

  const seenRequests: Array<{ method: string; url: string; contentType: string | null }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const reqUrl = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const headers = new Headers(init?.headers || {});
    seenRequests.push({ method, url: reqUrl, contentType: headers.get('Content-Type') });

    let json: Record<string, unknown>;
    if (method === 'GET') {
      const parsed = new URL(reqUrl);
      const params: Record<string, string> = {};
      parsed.searchParams.forEach((v, k) => {
        params[k] = v;
      });
      json = env.callGet(params);
    } else {
      const body = JSON.parse(String(init?.body || '{}'));
      json = env.callPost(body);
    }
    return new Response(JSON.stringify(json), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  // Login via direct POST (text/plain CORS-safe, zero shared secret)
  const loginRes = await callGasWebApp<{ session: { token: string }; user: { role: string } }>(
    fakeUrl,
    mapRestCallToGasAction('/api/auth/login', 'POST', { email: 'admin@magicbusindia.org' })!,
    null,
    undefined,
    { fetchImpl: mockFetch },
  );
  assert.equal(loginRes.user.role, 'Administrator');
  assert.equal(seenRequests[0].contentType, 'text/plain;charset=utf-8');

  const token = loginRes.session.token;

  // Health check via direct POST (keeps token out of query string)
  const health = await testGasWebAppHealth(fakeUrl, token, { fetchImpl: mockFetch });
  assert.equal(health.ok, true);
  assert.equal(health.matchedSheetCount, 18);

  // Read via GET
  const me = await callGasWebApp<{ user: { email: string } }>(
    fakeUrl,
    mapRestCallToGasAction('/api/auth/me', 'GET')!,
    token,
    undefined,
    { preferGet: true, fetchImpl: mockFetch },
  );
  assert.equal(me.user.email, 'admin@magicbusindia.org');

  // CRUD + Report + Upload
  const cat = await callGasWebApp<{ categoryId: string }>(
    fakeUrl,
    mapRestCallToGasAction('/api/masters/categories', 'POST', { categoryName: 'Stationery' })!,
    token,
    undefined,
    { fetchImpl: mockFetch },
  );
  assert.ok(cat.categoryId);

  const report = await callGasWebApp<{ report: unknown }>(
    fakeUrl,
    mapRestCallToGasAction('/api/reports?reportType=category-stock', 'GET')!,
    token,
    undefined,
    { fetchImpl: mockFetch },
  );
  assert.ok(report.report);

  const uploaded = await callGasWebApp<{ documentId: string; fileId: string }>(
    fakeUrl,
    mapRestCallToGasAction('/api/documents', 'POST', {
      fileName: 'test-po.pdf',
      base64Pdf: Buffer.from('%PDF-1.4').toString('base64'),
      subFolder: 'Purchase Orders',
      documentType: 'Purchase Order',
    })!,
    token,
    undefined,
    { fetchImpl: mockFetch },
  );
  assert.ok(uploaded.fileId);

  // Logout
  await callGasWebApp(
    fakeUrl,
    mapRestCallToGasAction('/api/auth/logout', 'POST')!,
    token,
    undefined,
    { fetchImpl: mockFetch },
  );

  // Verify no request ever hit Express proxy
  assert.ok(seenRequests.every((r) => !r.url.includes('/api/stock-gas-proxy')));
});
