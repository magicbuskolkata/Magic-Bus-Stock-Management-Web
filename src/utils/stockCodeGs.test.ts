import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
  protect(): {
    setDescription(d: string): unknown;
    setWarningOnly(w: boolean): unknown;
    getEditors(): unknown[];
    removeEditors(e: unknown[]): void;
    canDomainEdit(): boolean;
    setDomainEdit(b: boolean): void;
  };
  getDataRange(): { getValues(): unknown[][] };
  getRange(r: number, c: number, numRows?: number, numCols?: number): {
    getValue(): unknown;
    getValues(): unknown[][];
    setValues(vals: unknown[][]): { setFontWeight(w: string): void };
    setValue(val: unknown): void;
    setFontWeight(w: string): void;
    clearContent(): void;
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
  let driveCallCount = 0;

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
      protect: () => ({
        setDescription: function () { return this; },
        setWarningOnly: function () { return this; },
        getEditors: () => [],
        removeEditors: () => {},
        canDomainEdit: () => false,
        setDomainEdit: () => {},
      }),
      getDataRange: () => ({
        getValues: () => (sh.rows.length ? sh.rows.map((r) => [...r]) : [[]]),
      }),
      getRange: (r: number, c: number, numRows = 1, numCols = 1) => ({
        getValue: () => {
          const srcRow = sh.rows[r - 1] || [];
          return srcRow[c - 1] !== undefined ? srcRow[c - 1] : '';
        },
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
        clearContent: () => {
          for (let ri = 0; ri < numRows; ri++) {
            const idx = r - 1 + ri;
            if (!sh.rows[idx]) continue;
            for (let ci = 0; ci < numCols; ci++) {
              sh.rows[idx][c - 1 + ci] = '';
            }
          }
        },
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
        deleteProperty: (k: string) => {
          props.delete(k);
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
        driveCallCount++;
        if (!folders.has(id)) throw new Error(`Folder not found: ${id}`);
        return makeFolderObj(id);
      },
      getFileById: (id: string) => {
        driveCallCount++;
        return makeFileObj(id);
      },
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
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_alg: string, input: string) =>
        [...crypto.createHash('sha256').update(String(input || '')).digest()].map((b) =>
          b > 127 ? b - 256 : b,
        ),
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

  // Seed default users in User Permissions (canonical 12-column sheet) and legacy User Access
  const userSheet = sheets.get('User Access');
  if (userSheet) {
    const defaultUsers = options?.seedUsers || [
      ['USR-001', 'Admin User', 'admin@magicbusindia.org', 'Admin', 'Operations', 'Active', ''],
      ['USR-002', 'Store Manager', 'manager@magicbusindia.org', 'Store Manager', 'Inventory', 'Active', ''],
      ['USR-003', 'Field Viewer', 'viewer@magicbusindia.org', 'Viewer', 'Program', 'Active', ''],
      ['USR-004', 'Disabled User', 'inactive@magicbusindia.org', 'Store Officer', 'Ops', 'Inactive', ''],
    ];
    for (const u of defaultUsers) userSheet.appendRow(u);
  }
  const permSheet = sheets.get('User Permissions');
  if (permSheet && !options?.seedUsers) {
    const now = '2026-04-01 09:00:00 IST';
    permSheet.appendRow(['USR-001', 'Admin User', 'admin@magicbusindia.org', 'All Locations', 'Admin', 'Full Access', 'Active', now, 'system@magicbusindia.org', now, 'system@magicbusindia.org', 'Primary Admin']);
    permSheet.appendRow(['USR-002', 'Store Manager', 'manager@magicbusindia.org', 'Kolkata Hub', 'Store Manager', 'Full Access', 'Active', now, 'admin@magicbusindia.org', now, 'admin@magicbusindia.org', 'Kolkata store manager']);
    permSheet.appendRow(['USR-003', 'Field Viewer', 'viewer@magicbusindia.org', 'Kolkata Hub', 'Viewer', 'Read Only', 'Active', now, 'admin@magicbusindia.org', now, 'admin@magicbusindia.org', 'Read-only viewer']);
    permSheet.appendRow(['USR-004', 'Disabled User', 'inactive@magicbusindia.org', 'Kolkata Hub', 'Store Officer', 'Full Access', 'Inactive', now, 'admin@magicbusindia.org', now, 'admin@magicbusindia.org', 'Deactivated']);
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

  return {
    sandbox,
    sheets,
    cache,
    props,
    files,
    createdCopies,
    getDriveCallCount: () => driveCallCount,
    resetDriveCallCount: () => { driveCallCount = 0; },
    callGet,
    callPost,
  };
}

function loginDirect(env: ReturnType<typeof createStockGasVm>, email: string) {
  return env.callPost({ action: 'login', email });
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

test('Stock_Code.gs rejects unauthenticated access, Budget scope, non-@magicbusindia.org emails, unregistered official emails, and inactive users', () => {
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

  // Invalid / non-official email domains rejected with EXACT required message
  const invalidEmail = env.callPost({ action: 'login', email: 'not-an-email' });
  assert.equal(invalidEmail.ok, false);
  assert.equal(invalidEmail.code, 'DOMAIN_NOT_ALLOWED');
  assert.equal(invalidEmail.error, 'Please use your official @magicbusindia.org email ID.');

  const gmailAttempt = env.callPost({ action: 'login', email: 'user@gmail.com' });
  assert.equal(gmailAttempt.ok, false);
  assert.equal(gmailAttempt.code, 'DOMAIN_NOT_ALLOWED');
  assert.equal(gmailAttempt.error, 'Please use your official @magicbusindia.org email ID.');

  const yahooAttempt = env.callPost({ action: 'login', email: 'user@yahoo.com' });
  assert.equal(yahooAttempt.ok, false);
  assert.equal(yahooAttempt.code, 'DOMAIN_NOT_ALLOWED');

  // Unregistered @magicbusindia.org email MUST be denied and NEVER auto-created
  const permRowsBefore = env.sheets.get('User Permissions')!.getLastRow();
  const unregistered = env.callPost({ action: 'login', email: 'stranger@magicbusindia.org' });
  assert.equal(unregistered.ok, false);
  assert.equal(unregistered.code, 'USER_NOT_REGISTERED');
  assert.equal(
    unregistered.error,
    'Your email ID is not authorized to access the Magic Bus Stock Management System. Please contact the Administrator.',
  );
  assert.equal(env.sheets.get('User Permissions')!.getLastRow(), permRowsBefore);

  // Inactive account rejected with EXACT required message
  const inactive = env.callPost({ action: 'login', email: 'inactive@magicbusindia.org' });
  assert.equal(inactive.ok, false);
  assert.equal(inactive.code, 'ACCOUNT_INACTIVE');
  assert.equal(
    inactive.error,
    'Your account is currently inactive. Please contact the Administrator.',
  );

  // Registered Active @magicbusindia.org email with uppercase domain normalizes & succeeds directly from User Permissions sheet
  const upperOk = loginDirect(env, '  ADMIN@MAGICBUSINDIA.ORG ');
  assert.equal(upperOk.ok, true);
  assert.equal((upperOk.user as { email: string }).email, 'admin@magicbusindia.org');

  // Audit Trail recorded denied logins
  const auditRows = env.sheets.get('Audit Trail')!.rows.map((r) => String(r[4]));
  assert.ok(auditRows.includes('LOGIN_DENIED_DOMAIN'));
  assert.ok(auditRows.includes('LOGIN_DENIED_UNREGISTERED'));
  assert.ok(auditRows.includes('LOGIN_DENIED_INACTIVE'));
});

test('Stock_Code.gs enforces expiring session tokens, live user revocation, logout, and RBAC', () => {
  const env = createStockGasVm();

  // Admin login directly via User Permissions sheet
  const adminLogin = loginDirect(env, 'admin@magicbusindia.org');
  assert.equal(adminLogin.ok, true);
  const adminSession = adminLogin.session as { token: string; expiresAt: number; ttlSeconds: number };
  assert.ok(adminSession.token);
  assert.equal(adminSession.ttlSeconds, 21600);
  assert.ok(adminSession.expiresAt > Date.now());

  // Viewer login directly via User Permissions sheet
  const viewerLogin = loginDirect(env, 'viewer@magicbusindia.org');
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
  assert.match(String(spoofAttempt.error), /Access denied|Role "Viewer"/i);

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
  const mgrLogin = loginDirect(env, 'manager@magicbusindia.org');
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

  // Live user deactivation in User Permissions invalidates active token immediately
  const mgrRowIdx = env.sheets.get('User Permissions')!.rows.findIndex((r) => r[2] === 'manager@magicbusindia.org');
  env.sheets.get('User Permissions')!.rows[mgrRowIdx][6] = 'Inactive';
  const revokedRes = env.callPost({ action: 'me', token: mgrToken });
  assert.equal(revokedRes.ok, false);
  assert.match(String(revokedRes.error), /inactive/i);
});

test('Stock_Code.gs User Permissions covers duplicate prevention, LBAC, RBAC, soft-delete, and immediate session revocation', () => {
  const env = createStockGasVm();
  const adminToken = (loginDirect(env, 'admin@magicbusindia.org').session as { token: string }).token;

  // Create two locations
  const kolLoc = env.callPost({ action: 'createLocation', token: adminToken, data: { locationName: 'Kolkata Hub', locationCode: 'KOL' } });
  const delLoc = env.callPost({ action: 'createLocation', token: adminToken, data: { locationName: 'Delhi Store', locationCode: 'DEL' } });
  assert.equal(kolLoc.ok, true);
  assert.equal(delLoc.ok, true);
  const kolLocId = (kolLoc.data as { locationId: string }).locationId;
  const delLocId = (delLoc.data as { locationId: string }).locationId;

  // Admin rejects external email on createUser
  const badEmailCreate = env.callPost({
    action: 'createUser',
    token: adminToken,
    data: { userName: 'External', email: 'ext@gmail.com', location: kolLocId, role: 'Store Officer', permission: 'Full Access' },
  });
  assert.equal(badEmailCreate.ok, false);
  assert.equal(badEmailCreate.error, 'Please use your official @magicbusindia.org email ID.');

  // Admin rejects Location Name instead of Location ID on createUser
  const locNameCreate = env.callPost({
    action: 'createUser',
    token: adminToken,
    data: { userName: 'BadLoc', email: 'badloc@magicbusindia.org', location: 'Kolkata Hub', role: 'Store Officer', permission: 'Full Access' },
  });
  assert.equal(locNameCreate.ok, false);
  assert.match(String(locNameCreate.error), /Invalid or inactive Location ID/i);

  // Admin rejects blank Location even for Admin role (never auto-grants All Locations)
  const blankAdminCreate = env.callPost({
    action: 'createUser',
    token: adminToken,
    data: { userName: 'BlankAdmin', email: 'blankadmin@magicbusindia.org', location: '', role: 'Admin', permission: 'Full Access' },
  });
  assert.equal(blankAdminCreate.ok, false);
  assert.match(String(blankAdminCreate.error), /Location/i);

  // Admin creates Store Officer for Kolkata Hub using Location ID
  const createdOfficer = env.callPost({
    action: 'createUser',
    token: adminToken,
    data: {
      userName: 'Riya Das',
      email: 'Riya.Das@MAGICBUSINDIA.ORG',
      location: kolLocId,
      role: 'Store Officer',
      permission: 'Full Access',
      remarks: 'Assigned Kolkata store',
    },
  });
  assert.equal(createdOfficer.ok, true, String(createdOfficer.error || ''));
  const officerUser = createdOfficer.data as { userId: string; email: string; location: string; role: string };
  assert.equal(officerUser.email, 'riya.das@magicbusindia.org');
  assert.equal(officerUser.location, kolLocId);
  assert.equal(officerUser.role, 'Store Officer');

  // Duplicate email rejected
  const dupCreate = env.callPost({
    action: 'createUser',
    token: adminToken,
    data: { userName: 'Duplicate', email: 'riya.das@magicbusindia.org', location: delLocId, role: 'Store Officer', permission: 'Full Access' },
  });
  assert.equal(dupCreate.ok, false);

  // Store Officer logs in directly from User Permissions sheet
  const officerToken = (loginDirect(env, 'riya.das@magicbusindia.org').session as { token: string }).token;

  // Store Officer CANNOT access User Management
  assert.equal(env.callGet({ action: 'getUsers', token: officerToken }).ok, false);
  assert.equal(
    env.callPost({
      action: 'createUser',
      token: officerToken,
      data: { userName: 'Bypass', email: 'bypass@magicbusindia.org', location: kolLocId, role: 'Admin', permission: 'Full Access' },
    }).ok,
    false,
  );

  // LBAC: Store Officer assigned to kolLocId CANNOT query or write delLocId stock (or pass Location Name)
  const deniedRead = env.callGet({ action: 'getStockSummary', token: officerToken, locationId: delLocId });
  assert.equal(deniedRead.ok, false);
  const deniedNameRead = env.callGet({ action: 'getStockSummary', token: officerToken, locationId: 'Kolkata Hub' });
  assert.equal(deniedNameRead.ok, false);
  const allowedRead = env.callGet({ action: 'getStockSummary', token: officerToken, locationId: kolLocId });
  assert.equal(allowedRead.ok, true);

  // Multi-row active User Permissions aggregation grants both assigned Location IDs
  const mumLoc = env.callPost({ action: 'createLocation', token: adminToken, data: { locationName: 'Mumbai Hub', locationCode: 'MUM' } });
  assert.equal(mumLoc.ok, true);
  const mumLocId = (mumLoc.data as { locationId: string }).locationId;
  const nowTs = '2026-04-01 10:00:00 IST';
  env.sheets.get('User Permissions')!.appendRow(['USR-MULTI-1', 'Multi Loc User', 'multi@magicbusindia.org', kolLocId, 'Store Officer', 'Full Access', 'Active', nowTs, 'admin@magicbusindia.org', nowTs, 'admin@magicbusindia.org', 'Row 1']);
  env.sheets.get('User Permissions')!.appendRow(['USR-MULTI-2', 'Multi Loc User', 'multi@magicbusindia.org', delLocId, 'Store Officer', 'Full Access', 'Active', nowTs, 'admin@magicbusindia.org', nowTs, 'admin@magicbusindia.org', 'Row 2']);
  const multiLogin = loginDirect(env, 'multi@magicbusindia.org');
  assert.equal(multiLogin.ok, true, String(multiLogin.error || ''));
  const multiToken = (multiLogin.session as { token: string }).token;
  assert.equal(env.callGet({ action: 'getStockSummary', token: multiToken, locationId: kolLocId }).ok, true);
  assert.equal(env.callGet({ action: 'getStockSummary', token: multiToken, locationId: delLocId }).ok, true);
  assert.equal(env.callGet({ action: 'getStockSummary', token: multiToken, locationId: mumLocId }).ok, false);

  // Create item & project as admin, then test Opening Stock write restriction for Kolkata officer
  const proj = env.callPost({ action: 'createProject', token: adminToken, data: { projectId: 'PRJ-LBAC', projectName: 'LBAC Test' } });
  const cat = env.callPost({ action: 'createCategory', token: adminToken, data: { categoryName: 'Books' } });
  const item = env.callPost({
    action: 'createItem',
    token: adminToken,
    data: { itemCode: 'BK-1', itemName: 'Workbook', categoryId: (cat.data as { categoryId: string }).categoryId, categoryName: 'Books', unit: 'Nos' },
  });
  assert.equal(proj.ok, true);
  assert.equal(item.ok, true);

  const deniedWrite = env.callPost({
    action: 'addOpeningStock',
    token: officerToken,
    data: {
      openingDate: '2026-04-01',
      projectId: 'PRJ-LBAC',
      locationId: delLocId,
      lines: [{ itemId: (item.data as { itemId: string }).itemId, itemQuantity: 5 }],
    },
  });
  assert.equal(deniedWrite.ok, false);

  // Admin edits user's role/location -> existing session revoked immediately
  const editRes = env.callPost({
    action: 'updateUser',
    token: adminToken,
    userId: officerUser.userId,
    data: { location: delLocId, role: 'Store Manager', permission: 'Full Access' },
  });
  assert.equal(editRes.ok, true, String(editRes.error || ''));
  const afterEditCheck = env.callGet({ action: 'me', token: officerToken });
  assert.equal(afterEditCheck.ok, false);
  assert.match(String(afterEditCheck.error), /revoked|sign in/i);

  // Officer logs back in directly, then Admin soft-deletes -> token revoked immediately, row preserved as Inactive
  const officerToken2 = (loginDirect(env, 'riya.das@magicbusindia.org').session as { token: string }).token;
  const deleteRes = env.callPost({ action: 'deleteUser', token: adminToken, userId: officerUser.userId });
  assert.equal(deleteRes.ok, true);
  const afterDeleteCheck = env.callGet({ action: 'me', token: officerToken2 });
  assert.equal(afterDeleteCheck.ok, false);

  const usersList = env.callGet({ action: 'getUsers', token: adminToken });
  assert.equal(usersList.ok, true);
  const deletedRow = (usersList.users as Array<{ userId: string; activeStatus: string }>).find(
    (u) => u.userId === officerUser.userId,
  );
  assert.ok(deletedRow);
  assert.equal(deletedRow!.activeStatus, 'Inactive');
});

test('Stock_Code.gs authenticates directly from User Permissions sheet without OTP or Google ID token', () => {
  const rawCode = fs.readFileSync(STOCK_CODE_PATH, 'utf8');
  assert.ok(!/Google ID token is required/i.test(rawCode));
  assert.ok(!/verifyGoogleIdToken_/i.test(rawCode));
  assert.ok(!/REQUIRE_GOOGLE_ID_TOKEN/i.test(rawCode));
  assert.ok(!/6-digit verification code/i.test(rawCode));
  assert.ok(!/requestLoginOtp|verifyLoginOtp/i.test(rawCode));

  const env = createStockGasVm();

  // External, unregistered, and inactive emails rejected
  assert.equal(env.callPost({ action: 'login', email: 'user@gmail.com' }).code, 'DOMAIN_NOT_ALLOWED');
  assert.equal(env.callPost({ action: 'login', email: 'unknown@magicbusindia.org' }).code, 'USER_NOT_REGISTERED');
  assert.equal(env.callPost({ action: 'login', email: 'inactive@magicbusindia.org' }).code, 'ACCOUNT_INACTIVE');

  // Active non-admin user with blank Location in User Permissions sheet is blocked
  env.sheets.get('User Permissions')!.appendRow([
    'USR-099',
    'No Location Officer',
    'noloc@magicbusindia.org',
    '',
    'Store Officer',
    'Full Access',
    'Active',
    '2026-04-01 09:00:00 IST',
    'admin@magicbusindia.org',
    '2026-04-01 09:00:00 IST',
    'admin@magicbusindia.org',
    'Missing location check',
  ]);
  const noLocRes = env.callPost({ action: 'login', email: 'noloc@magicbusindia.org' });
  assert.equal(noLocRes.ok, false);
  assert.equal(noLocRes.code, 'LOCATION_REQUIRED');

  // Active registered @magicbusindia.org email signs in directly with Location, Role & Permission read from sheet
  const loginRes = env.callPost({ action: 'login', email: '  MANAGER@MAGICBUSINDIA.ORG ' });
  assert.equal(loginRes.ok, true);
  const loggedUser = loginRes.user as { email: string; location: string; role: string; permission: string };
  assert.equal(loggedUser.email, 'manager@magicbusindia.org');
  assert.equal(loggedUser.location, 'Kolkata Hub');
  assert.equal(loggedUser.role, 'Store Manager');
  assert.equal(loggedUser.permission, 'Full Access');
  const session = loginRes.session as { token: string; expiresAt: number };
  assert.ok(session.token);
  assert.ok(session.expiresAt > Date.now());
});

test('Stock_Code.gs blocks duplicate submissions via clientRequestId and paginates list endpoints', () => {
  const env = createStockGasVm();
  const adminToken = (loginDirect(env, 'admin@magicbusindia.org').session as { token: string }).token;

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

  const adminToken = (loginDirect(env, 'admin@magicbusindia.org').session as { token: string }).token;
  assert.equal(env.callPost({ action: 'getDocument', token: adminToken, fileId: 'DOC_INSIDE' }).ok, true);
  const blocked = env.callPost({ action: 'getDocument', token: adminToken, fileId: 'DOC_OUTSIDE' });
  assert.equal(blocked.ok, false);
  assert.match(String(blocked.error), /outside the Stock Management folders/i);
});

test('Stock_Code.gs validateStockDatabase and backupAndValidateDatabase preserve data and add only missing sheets', () => {
  const env = createStockGasVm({ skipSheetNames: ['Location Master'] });
  const adminToken = (loginDirect(env, 'admin@magicbusindia.org').session as { token: string }).token;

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

  // Direct login via POST (text/plain CORS-safe, zero shared secret, zero OTP, zero Google ID token)
  const loginRes = await callGasWebApp<{ session: { token: string }; user: { role: string } }>(
    fakeUrl,
    mapRestCallToGasAction('/api/auth/login', 'POST', { email: 'admin@magicbusindia.org' })!,
    null,
    undefined,
    { fetchImpl: mockFetch },
  );
  assert.equal(loginRes.user.role, 'Admin');
  assert.equal(seenRequests[0].contentType, 'text/plain;charset=utf-8');

  const token = loginRes.session.token;

  // Health check via direct POST (keeps token out of query string)
  const health = await testGasWebAppHealth(fakeUrl, token, { fetchImpl: mockFetch });
  assert.equal(health.ok, true);
  assert.equal(health.matchedSheetCount, 19);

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

test('Stock_Code.gs login+bootstrap prefetch, DB binding cache, bootstrap cache invalidation, and sequential audit IDs', () => {
  const env = createStockGasVm();

  // First login verifies DB binding via Drive once and populates DB_BINDING_OK_ cache
  const firstLogin = env.callPost({ action: 'login', email: 'admin@magicbusindia.org', includeBootstrap: true });
  assert.equal(firstLogin.ok, true);
  assert.ok(firstLogin.bootstrap && typeof firstLogin.bootstrap === 'object');
  const firstDriveCalls = env.getDriveCallCount();
  assert.ok(firstDriveCalls > 0);
  const bindingCacheKey = [...env.cache.keys()].find((k) => k.startsWith('DB_BINDING_OK_'));
  assert.ok(bindingCacheKey);
  assert.equal(env.cache.get(bindingCacheKey!), '1');

  // Seed two locations and opening stock rows for LBAC check on prefetched bootstrap
  const adminToken = (firstLogin.session as { token: string }).token;
  const kolLoc = env.callPost({ action: 'createLocation', token: adminToken, data: { locationName: 'Kolkata Hub', locationCode: 'KOL' } });
  const delLoc = env.callPost({ action: 'createLocation', token: adminToken, data: { locationName: 'Delhi Store', locationCode: 'DEL' } });
  const proj = env.callPost({ action: 'createProject', token: adminToken, data: { projectId: 'PRJ-FAST', projectName: 'Fast Login Test' } });
  const cat = env.callPost({ action: 'createCategory', token: adminToken, data: { categoryName: 'Kits' } });
  const item = env.callPost({
    action: 'createItem',
    token: adminToken,
    data: { itemCode: 'KT-1', itemName: 'Kit', categoryId: (cat.data as { categoryId: string }).categoryId, categoryName: 'Kits', unit: 'Nos' },
  });
  assert.equal(kolLoc.ok, true);
  assert.equal(delLoc.ok, true);
  assert.equal(proj.ok, true);
  assert.equal(item.ok, true);

  const openKol = env.callPost({
    action: 'addOpeningStock',
    token: adminToken,
    data: {
      openingDate: '2026-04-01',
      projectId: 'PRJ-FAST',
      locationId: (kolLoc.data as { locationId: string }).locationId,
      lines: [{ itemId: (item.data as { itemId: string }).itemId, itemQuantity: 5 }],
    },
  });
  assert.equal(openKol.ok, true, String(openKol.error || ''));
  const proj2 = env.callPost({ action: 'createProject', token: adminToken, data: { projectId: 'PRJ-FAST-2', projectName: 'Fast Login Test 2' } });
  assert.equal(proj2.ok, true);
  const openDel = env.callPost({
    action: 'addOpeningStock',
    token: adminToken,
    data: {
      openingDate: '2026-04-01',
      projectId: 'PRJ-FAST-2',
      locationId: (delLoc.data as { locationId: string }).locationId,
      lines: [{ itemId: (item.data as { itemId: string }).itemId, itemQuantity: 9 }],
    },
  });
  assert.equal(openDel.ok, true, String(openDel.error || ''));

  // Assign Store Manager to the created Kolkata Hub Location ID
  const kolLocId = (kolLoc.data as { locationId: string }).locationId;
  const mgrRowIdx = env.sheets.get('User Permissions')!.rows.findIndex((r) => r[2] === 'manager@magicbusindia.org');
  env.sheets.get('User Permissions')!.rows[mgrRowIdx][3] = kolLocId;

  // Subsequent request reuses cached DB binding with ZERO Drive calls
  env.resetDriveCallCount();
  const mgrLogin = env.callPost({ action: 'login', email: 'manager@magicbusindia.org', includeBootstrap: true });
  assert.equal(mgrLogin.ok, true, String(mgrLogin.error || ''));
  assert.equal(env.getDriveCallCount(), 0);

  // Prefetched bootstrap for Kolkata Hub Store Manager MUST exclude Delhi Store rows (LBAC)
  const mgrBoot = mgrLogin.bootstrap as { openingStock: Array<{ locationName?: string; locationId?: string }> };
  assert.ok(Array.isArray(mgrBoot.openingStock));
  assert.equal(mgrBoot.openingStock.length, 1);
  assert.equal(mgrBoot.openingStock[0].locationId, kolLocId);
  assert.equal(mgrBoot.openingStock[0].locationName, 'Kolkata Hub');

  // BOOTSTRAP_CACHE_V1 populated, reused on read, and invalidated immediately after a write
  assert.ok(env.cache.has('BOOTSTRAP_CACHE_V1'));
  const beforeWrite = env.callPost({ action: 'bootstrap', token: adminToken }) as { ok: boolean; data: { categories: Array<{ categoryName: string }> } };
  assert.equal(beforeWrite.ok, true);
  assert.equal(beforeWrite.data.categories.length, 1);

  assert.equal(env.callPost({ action: 'createCategory', token: adminToken, data: { categoryName: 'Uniforms' } }).ok, true);
  assert.equal(env.cache.has('BOOTSTRAP_CACHE_V1'), false);

  const afterWrite = env.callPost({ action: 'bootstrap', token: adminToken }) as { ok: boolean; data: { categories: Array<{ categoryName: string }> } };
  assert.equal(afterWrite.ok, true);
  assert.equal(afterWrite.data.categories.length, 2);

  // Audit IDs increment sequentially via O(1) last-row read
  const auditIds = env.sheets.get('Audit Trail')!.rows.slice(1).map((r) => String(r[0]));
  assert.ok(auditIds.length >= 4);
  assert.equal(auditIds[0], 'AUD-0001');
  assert.equal(auditIds[1], 'AUD-0002');
  assert.equal(auditIds[2], 'AUD-0003');
  assert.equal(auditIds[auditIds.length - 1], `AUD-${String(auditIds.length).padStart(4, '0')}`);
});

test('Stock_Code.gs allows direct Material Issue and Stock Transfer posting for write roles without approval gates, locks audit identity server-side, and prevents duplicates', () => {
  const env = createStockGasVm();
  const adminToken = (loginDirect(env, 'admin@magicbusindia.org').session as { token: string }).token;

  // Create Kolkata Hub location + two projects + category + item + employee
  const loc = env.callPost({ action: 'createLocation', token: adminToken, data: { locationName: 'Kolkata Hub', locationCode: 'KOL' } });
  const locId = (loc.data as { locationId: string }).locationId;
  const projA = env.callPost({ action: 'createProject', token: adminToken, data: { projectId: 'PRJ-A', projectName: 'Project Alpha' } });
  const projB = env.callPost({ action: 'createProject', token: adminToken, data: { projectId: 'PRJ-B', projectName: 'Project Beta' } });
  const cat = env.callPost({ action: 'createCategory', token: adminToken, data: { categoryName: 'Sports' } });
  const item = env.callPost({
    action: 'createItem',
    token: adminToken,
    data: {
      itemCode: 'KIT-01',
      itemName: 'Jersey Kit',
      categoryId: (cat.data as { categoryId: string }).categoryId,
      categoryName: 'Sports',
      unit: 'Nos',
    },
  });
  const itemId = (item.data as { itemId: string }).itemId;
  const emp = env.callPost({
    action: 'createEmployee',
    token: adminToken,
    data: { employeeId: 'EMP-10', employeeName: 'Asha Roy', projectId: 'PRJ-A' },
  });
  assert.equal(projA.ok, true);
  assert.equal(projB.ok, true);
  assert.equal(emp.ok, true);

  // Add 10 opening stock to PRJ-A @ Kolkata Hub
  const openRes = env.callPost({
    action: 'addOpeningStock',
    token: adminToken,
    data: {
      openingDate: '2026-04-01',
      projectId: 'PRJ-A',
      locationId: locId,
      lines: [{ itemId, itemQuantity: 10 }],
    },
  });
  assert.equal(openRes.ok, true);

  // Create Store Officer assigned to Kolkata Hub
  const offCreate = env.callPost({
    action: 'createUser',
    token: adminToken,
    data: {
      userName: 'Riya Officer',
      email: 'riya.officer@magicbusindia.org',
      location: locId,
      role: 'Store Officer',
      permission: 'Full Access',
      activeStatus: 'Active',
    },
  });
  assert.equal(offCreate.ok, true, String(offCreate.error || ''));
  const officerToken = (loginDirect(env, 'riya.officer@magicbusindia.org').session as { token: string }).token;

  // 1) Store Officer directly posts a Material Issue (3 units) — attempt to spoof postedBy / postedByEmail
  const issuePayload = {
    action: 'createOutward',
    token: officerToken,
    clientRequestId: 'REQ-ISS-DIRECT-1',
    data: {
      requisitionDate: '2026-04-05',
      dispatchDate: '2026-04-05',
      projectId: 'PRJ-A',
      locationId: locId,
      employeeId: 'EMP-10',
      confirmDispatchNow: true,
      postedBy: 'SPOOFED ADMIN',
      postedByEmail: 'spoof@magicbusindia.org',
      remarks: 'Direct post test',
      lines: [{ itemId, requiredQuantity: 3, issuedQuantity: 3 }],
    },
  };
  const issRes = env.callPost(issuePayload);
  assert.equal(issRes.ok, true, String(issRes.error || ''));
  const createdEntries = (issRes.data as { entries: Array<{ issueNumber: string; dispatchStatus: string; postedBy?: string; postedByEmail?: string }> }).entries;
  assert.equal(createdEntries.length, 1);
  assert.equal(createdEntries[0].dispatchStatus, 'Dispatched');
  assert.equal(createdEntries[0].postedBy, 'Riya Officer');
  assert.equal(createdEntries[0].postedByEmail, 'riya.officer@magicbusindia.org');

  // Duplicate clientRequestId blocked
  const issDup = env.callPost(issuePayload);
  assert.equal(issDup.ok, false);
  assert.equal(issDup.code, 'DUPLICATE_REQUEST');

  // Legacy approve/reject actions rejected for outwards
  const rejIssApprove = env.callPost({
    action: 'outwardAction',
    token: officerToken,
    issueNumber: createdEntries[0].issueNumber,
    data: { action: 'approve' },
  });
  assert.equal(rejIssApprove.ok, false);

  // 2) Store Officer directly posts a Stock Transfer (4 units PRJ-A -> PRJ-B) with postNow: true
  const transferPayload = {
    action: 'createTransfer',
    token: officerToken,
    clientRequestId: 'REQ-TRF-DIRECT-1',
    data: {
      transferDate: '2026-04-06',
      sourceProjectId: 'PRJ-A',
      sourceLocationId: locId,
      destinationProjectId: 'PRJ-B',
      destinationLocationId: locId,
      postNow: true,
      postedBy: 'SPOOFED ADMIN',
      postedByEmail: 'spoof@magicbusindia.org',
      remarks: 'Direct transfer post',
      lines: [{ itemId, transferQuantity: 4 }],
    },
  };
  const trfRes = env.callPost(transferPayload);
  assert.equal(trfRes.ok, true, String(trfRes.error || ''));
  const trfEntries = (trfRes.data as { entries: Array<{ transferNumber: string; status: string; postedBy?: string; postedByEmail?: string }> }).entries;
  assert.equal(trfEntries.length, 1);
  assert.equal(trfEntries[0].status, 'Received / Completed');
  assert.equal(trfEntries[0].postedBy, 'Riya Officer');
  assert.equal(trfEntries[0].postedByEmail, 'riya.officer@magicbusindia.org');

  // Duplicate transfer clientRequestId blocked
  const trfDup = env.callPost(transferPayload);
  assert.equal(trfDup.ok, false);
  assert.equal(trfDup.code, 'DUPLICATE_REQUEST');

  // Legacy approve/reject actions rejected on transfers
  const draftTrf = env.callPost({
    action: 'createTransfer',
    token: officerToken,
    data: {
      transferDate: '2026-04-07',
      sourceProjectId: 'PRJ-A',
      sourceLocationId: locId,
      destinationProjectId: 'PRJ-B',
      destinationLocationId: locId,
      postNow: false,
      lines: [{ itemId, transferQuantity: 1 }],
    },
  });
  assert.equal(draftTrf.ok, true);
  const draftNo = ((draftTrf.data as { entries: Array<{ transferNumber: string }> }).entries)[0].transferNumber;
  assert.equal(
    env.callPost({ action: 'transferAction', token: officerToken, transferNumber: draftNo, data: { action: 'approve' } }).ok,
    false,
  );

  // Store Officer directly posts the legacy Draft transfer via action: 'post'
  const postDraftRes = env.callPost({
    action: 'transferAction',
    token: officerToken,
    transferNumber: draftNo,
    clientRequestId: 'REQ-TRF-POST-DRAFT',
    data: { action: 'post' },
  });
  assert.equal(postDraftRes.ok, true, String(postDraftRes.error || ''));
  const postDraftData = postDraftRes.data as { entry: { status: string; postedBy?: string } };
  assert.equal(postDraftData.entry.status, 'Received / Completed');
  assert.equal(postDraftData.entry.postedBy, 'Riya Officer');

  // Verify audit trail captured officer email + Posted status (never spoofed identity)
  const auditRows = env.sheets.get('Audit Trail')!.rows.slice(1).map((r) => r.join(' '));
  assert.ok(auditRows.some((s) => s.includes('riya.officer@magicbusindia.org') && s.includes('Posted')));
  assert.ok(!auditRows.some((s) => s.includes('spoof@magicbusindia.org')));

  // Verify exact final balances: PRJ-A = 10 - 3 - 4 - 1 = 2; PRJ-B = 4 + 1 = 5
  const summaryRes = env.callPost({ action: 'getStockSummary', token: adminToken }) as {
    ok: boolean;
    stockSummary: Array<{ projectId: string; itemId: string; stockInHand: number }>;
  };
  assert.equal(summaryRes.ok, true);
  const projARow = summaryRes.stockSummary.find((r) => r.projectId === 'PRJ-A' && r.itemId === itemId);
  const projBRow = summaryRes.stockSummary.find((r) => r.projectId === 'PRJ-B' && r.itemId === itemId);
  assert.equal(projARow?.stockInHand, 2);
  assert.equal(projBRow?.stockInHand, 5);
});


