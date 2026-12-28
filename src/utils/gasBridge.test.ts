import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {
  mapRestCallToGasAction,
  normalizeGasActionResponse,
  validateGasWebAppUrl,
} from './gasBridge';

const STOCK_CODE_PATH = path.resolve(process.cwd(), 'apps_script', 'Stock_Code.gs');

test('Every frontend Stock REST operation maps to a standalone Stock_Code.gs handler', () => {
  const codeGs = fs.readFileSync(STOCK_CODE_PATH, 'utf8');

  const cases: Array<{
    method: string;
    url: string;
    body?: Record<string, unknown>;
    expectedAction: string;
  }> = [
    { method: 'POST', url: '/api/auth/request-otp', body: { email: 'a@magicbusindia.org' }, expectedAction: 'requestLoginOtp' },
    { method: 'POST', url: '/api/auth/verify-otp', body: { email: 'a@magicbusindia.org', otp: '123456' }, expectedAction: 'verifyLoginOtp' },
    { method: 'POST', url: '/api/auth/login', body: { email: 'a@magicbusindia.org' }, expectedAction: 'login' },
    { method: 'POST', url: '/api/auth/logout', expectedAction: 'logout' },
    { method: 'GET', url: '/api/auth/me', expectedAction: 'me' },
    { method: 'GET', url: '/api/bootstrap', expectedAction: 'bootstrap' },
    { method: 'GET', url: '/api/instructions', expectedAction: 'getInstructions' },
    { method: 'GET', url: '/api/schema', expectedAction: 'getSchema' },
    { method: 'GET', url: '/api/stock-summary?projectId=P1', expectedAction: 'getStockSummary' },
    { method: 'POST', url: '/api/stock-summary/refresh', body: {}, expectedAction: 'refreshStockSummary' },
    { method: 'POST', url: '/api/stock-sync/pull', body: {}, expectedAction: 'bootstrap' },
    { method: 'POST', url: '/api/masters/items', body: { itemCode: 'I1' }, expectedAction: 'createItem' },
    { method: 'PUT', url: '/api/masters/items/ITM-0001', body: { itemName: 'Kit' }, expectedAction: 'updateItem' },
    { method: 'POST', url: '/api/masters/variants', body: { itemId: 'ITM-0001', variantSku: 'SKU-1' }, expectedAction: 'createVariant' },
    { method: 'PUT', url: '/api/masters/variants/VAR-0001', body: { size: 'L' }, expectedAction: 'updateVariant' },
    { method: 'POST', url: '/api/masters/projects', body: { projectId: 'P1' }, expectedAction: 'createProject' },
    { method: 'PUT', url: '/api/masters/projects/P1', body: { projectName: 'Proj' }, expectedAction: 'updateProject' },
    { method: 'POST', url: '/api/masters/projects/import', body: { rows: [] }, expectedAction: 'importProjects' },
    { method: 'POST', url: '/api/masters/categories', body: { categoryName: 'Sports' }, expectedAction: 'createCategory' },
    { method: 'POST', url: '/api/masters/units', body: { unitCode: 'Box' }, expectedAction: 'createUnit' },
    { method: 'POST', url: '/api/masters/employees', body: { employeeId: 'EMP-1' }, expectedAction: 'createEmployee' },
    { method: 'PUT', url: '/api/masters/employees/EMP-1', body: { employeeName: 'Updated' }, expectedAction: 'updateEmployee' },
    { method: 'DELETE', url: '/api/masters/employees/EMP-1', expectedAction: 'deleteEmployee' },
    { method: 'POST', url: '/api/masters/locations', body: { locationName: 'Hub' }, expectedAction: 'createLocation' },
    { method: 'PUT', url: '/api/masters/locations/LOC-001', body: { locationName: 'Hub 2' }, expectedAction: 'updateLocation' },
    { method: 'POST', url: '/api/opening-stock', body: { projectId: 'P1' }, expectedAction: 'addOpeningStock' },
    { method: 'PUT', url: '/api/opening-stock/OPN-0001', body: { itemQuantity: 10 }, expectedAction: 'editOpeningStock' },
    { method: 'GET', url: '/api/inwards', expectedAction: 'getInwardsStock' },
    { method: 'POST', url: '/api/inwards', body: { grnDate: '2026-04-01' }, expectedAction: 'createInward' },
    { method: 'PUT', url: '/api/inwards/INW-0001/status', body: { postingStatus: 'Confirmed' }, expectedAction: 'updateInwardStatus' },
    { method: 'GET', url: '/api/outwards', expectedAction: 'getOutwardsStock' },
    { method: 'POST', url: '/api/outwards', body: { projectId: 'P1' }, expectedAction: 'createOutward' },
    { method: 'POST', url: '/api/outwards/sync-retry', body: { entries: [] }, expectedAction: 'upsertOutwards' },
    { method: 'GET', url: '/api/transfers', expectedAction: 'getInterProjectTransfers' },
    { method: 'POST', url: '/api/transfers', body: { sourceProjectId: 'P1', destinationProjectId: 'P2' }, expectedAction: 'createTransfer' },
    { method: 'POST', url: '/api/transfers/sync-retry', body: { entries: [] }, expectedAction: 'upsertTransfers' },
    { method: 'PUT', url: '/api/transfers/TRF%2F2026-27%2F0001/action', body: { action: 'approve' }, expectedAction: 'transferAction' },
    { method: 'PUT', url: '/api/transfers/TRF%2F2026-27%2F0001', body: { remarks: 'edit' }, expectedAction: 'updateTransfer' },
    { method: 'PUT', url: '/api/outwards/ISS%2F2026-27%2F0001/action', body: { action: 'dispatch' }, expectedAction: 'outwardAction' },
    { method: 'PUT', url: '/api/outwards/ISS%2F2026-27%2F0001', body: { remarks: 'updated' }, expectedAction: 'updateOutward' },
    { method: 'POST', url: '/api/migration/assign-variant', body: { recordType: 'OpeningStock', recordId: 'OPN-1', variantId: 'LEGACY-UNSPECIFIED' }, expectedAction: 'assignHistoricalVariant' },
    { method: 'POST', url: '/api/numbers/next', body: { prefix: 'GRN' }, expectedAction: 'generateNumber' },
    { method: 'POST', url: '/api/documents', body: { fileName: 'po.pdf' }, expectedAction: 'uploadDocument' },
    { method: 'GET', url: '/api/documents/FILE123', expectedAction: 'getDocument' },
    { method: 'GET', url: '/api/stock-ledger?projectId=P1', expectedAction: 'getStockLedger' },
    { method: 'GET', url: '/api/reports?reportType=category-stock', expectedAction: 'getReports' },
    { method: 'POST', url: '/api/extract/po', body: { files: [] }, expectedAction: 'extractPoPdf' },
    { method: 'POST', url: '/api/extract/dispatch', body: { files: [] }, expectedAction: 'extractDispatchPdf' },
    { method: 'POST', url: '/api/users', body: { email: 'x@magicbusindia.org' }, expectedAction: 'createUser' },
    { method: 'PUT', url: '/api/users/USR-001', body: { role: 'Approver' }, expectedAction: 'updateUser' },
    { method: 'PUT', url: '/api/settings', body: { organizationName: 'MB' }, expectedAction: 'updateSettings' },
    { method: 'POST', url: '/api/backups', body: {}, expectedAction: 'dailyBackup' },
    { method: 'POST', url: '/api/backups/restore', body: { filename: 'bkp' }, expectedAction: 'restoreBackup' },
  ];

  for (const c of cases) {
    const mapped = mapRestCallToGasAction(c.url, c.method, c.body);
    assert.ok(mapped, `Expected route ${c.method} ${c.url} to map`);
    assert.equal(mapped.action, c.expectedAction);

    const hasPostHandler =
      codeGs.includes(`case '${mapped.action}':`) ||
      codeGs.includes(`action === '${mapped.action}'`);
    assert.ok(hasPostHandler, `Stock_Code.gs doPost must handle action '${mapped.action}'`);
  }
});

test('Standalone Stock_Code.gs parses cleanly with single doGet/doPost and zero duplicate globals', () => {
  const codeGs = fs.readFileSync(STOCK_CODE_PATH, 'utf8');
  assert.doesNotThrow(() => new vm.Script(codeGs), 'Stock_Code.gs must parse cleanly as valid JS');

  assert.equal((codeGs.match(/^function\s+doGet\s*\(/gm) || []).length, 1);
  assert.equal((codeGs.match(/^function\s+doPost\s*\(/gm) || []).length, 1);

  const fnMatches = [...codeGs.matchAll(/^function\s+([A-Za-z0-9_$]+)\s*\(/gm)].map((m) => m[1]);
  assert.equal(new Set(fnMatches).size, fnMatches.length, 'No duplicate top-level functions');

  const varMatches = [...codeGs.matchAll(/^(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/gm)].map((m) => m[1]);
  assert.equal(new Set(varMatches).size, varMatches.length, 'No duplicate top-level variables');
});

test('validateGasWebAppUrl accepts only valid Google Apps Script /exec URLs', () => {
  assert.equal(
    validateGasWebAppUrl('https://script.google.com/macros/s/AKfycb123456/exec').valid,
    true,
  );
  assert.equal(validateGasWebAppUrl('http://script.google.com/macros/s/AKfycb123/exec').valid, false);
  assert.equal(validateGasWebAppUrl('https://evil.example.com/macros/s/AKfycb123/exec').valid, false);
  assert.equal(validateGasWebAppUrl('https://script.google.com/macros/s/AKfycb123/dev').valid, false);
});

test('normalizeGasActionResponse unwraps Stock payloads consistently', () => {
  assert.deepEqual(
    normalizeGasActionResponse<{ user: { email: string } }>('me', { ok: true, user: { email: 'a@magicbusindia.org' } }),
    { ok: true, user: { email: 'a@magicbusindia.org' } },
  );
  assert.deepEqual(
    normalizeGasActionResponse<{ categoryId: string }>('createCategory', { ok: true, data: { categoryId: 'CAT-001' } }),
    { categoryId: 'CAT-001' },
  );
});
