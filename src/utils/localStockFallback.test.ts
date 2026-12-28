import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { ApiError, apiRequest } from './apiClient';
import {
  BrowserApiError,
  handleBrowserStockRequest,
  handleBrowserStockRequestAsync,
} from './localStockFallback';
import { buildWorkbookBytesFromSheetsValueRanges } from './stockWorkbookParser';
import { createSeedDatabase } from '../data/seedDatabase.ts';

test('browser fallback handles bootstrap, item creation, opening stock, GRN, and outward dispatch validation', () => {
  const bootstrap = handleBrowserStockRequest<{ items: unknown[]; projects: unknown[] }>('/api/bootstrap', 'GET');
  assert.ok(Array.isArray(bootstrap.items));

  const schema = handleBrowserStockRequest<{ sheetCount: number; expectedSheets: string[] }>('/api/schema', 'GET');
  assert.equal(schema.sheetCount, 18);

  const createdProj = handleBrowserStockRequest<{ projectId: string }>(
    '/api/masters/projects',
    'POST',
    { projectId: 'PRJ-TEST-1', projectName: 'Test School Project' },
  );
  assert.equal(createdProj.projectId, 'PRJ-TEST-1');

  const createdItem = handleBrowserStockRequest<{ itemId: string }>(
    '/api/masters/items',
    'POST',
    { itemCode: 'ITM-T01', itemName: 'Sports Kit', categoryId: 'CAT-0001', unit: 'Set' },
  );
  assert.ok(createdItem.itemId.startsWith('ITM-'));

  const createdLoc = handleBrowserStockRequest<{ locationId: string }>(
    '/api/masters/locations',
    'POST',
    { locationName: 'Kolkata Hub', locationCode: 'KOL-HUB' },
  );

  handleBrowserStockRequest('/api/opening-stock', 'POST', {
    openingDate: '2026-04-01',
    projectId: 'PRJ-TEST-1',
    locationId: createdLoc.locationId,
    lines: [{ itemId: createdItem.itemId, itemQuantity: 10 }],
  });

  handleBrowserStockRequest('/api/inwards', 'POST', {
    grnDate: '2026-04-02',
    projectId: 'PRJ-TEST-1',
    locationId: createdLoc.locationId,
    poNo: 'PO-1',
    poDate: '2026-04-01',
    vendorName: 'Vendor A',
    vendorInvoiceNo: 'INV-1',
    receivingLocation: 'Kolkata Hub',
    postingStatus: 'Confirmed',
    lines: [{ itemId: createdItem.itemId, receivedQuantity: 5, unitRate: 100, gstRate: 18 }],
  });

  handleBrowserStockRequest('/api/masters/employees', 'POST', {
    employeeId: 'EMP-1',
    employeeName: 'Anita Roy',
  });

  const ledger = handleBrowserStockRequest<{
    ledger: Array<{ openingQty: number; inwardQty: number; closingStock: number }>;
  }>('/api/stock-ledger?projectId=PRJ-TEST-1', 'GET');
  assert.equal(ledger.ledger.length, 1);
  assert.equal(ledger.ledger[0].openingQty, 10);
  assert.equal(ledger.ledger[0].inwardQty, 5);
  assert.equal(ledger.ledger[0].closingStock, 15);

  const docRes = handleBrowserStockRequest<{ document: { documentId: string; driveFileId: string } }>(
    '/api/documents',
    'POST',
    {
      documentType: 'Purchase Order',
      documentNumber: 'PO-TEST-9',
      projectId: 'PRJ-TEST-1',
      fileName: 'PO_TEST_9.pdf',
    },
  );
  assert.ok(docRes.document.documentId.startsWith('DOC-'));

  const fetchedDoc = handleBrowserStockRequest<{ document: { documentId: string } }>(
    `/api/documents/${docRes.document.driveFileId}`,
    'GET',
  );
  assert.equal(fetchedDoc.document.documentId, docRes.document.documentId);

  assert.throws(() => {
    handleBrowserStockRequest('/api/outwards', 'POST', {
      requisitionNo: 'REQ-1-OVER',
      requisitionDate: '2026-04-03',
      projectId: 'PRJ-TEST-1',
      locationId: createdLoc.locationId,
      employeeId: 'EMP-1',
      confirmDispatchNow: true,
      lines: [{ itemId: createdItem.itemId, requiredQuantity: 20, issuedQuantity: 20 }],
    });
  }, /Insufficient.*stock/i);

  const pendingShort = handleBrowserStockRequest<{
    entries: Array<{ issueNumber: string; dispatchStatus: string; issuedQuantity: number }>;
  }>('/api/outwards', 'POST', {
    requisitionNo: 'REQ-1',
    requisitionDate: '2026-04-03',
    projectId: 'PRJ-TEST-1',
    locationId: createdLoc.locationId,
    employeeId: 'EMP-1',
    confirmDispatchNow: false,
    lines: [{ itemId: createdItem.itemId, requiredQuantity: 20, issuedQuantity: 20 }],
  });
  assert.equal(pendingShort.entries.length, 1);
  assert.equal(pendingShort.entries[0].dispatchStatus, 'Draft');
  assert.equal(pendingShort.entries[0].issuedQuantity, 20);

  const multiAutoOut = handleBrowserStockRequest<{
    requisitionNo: string;
    entries: Array<{ issueNumber: string; requisitionNo: string }>;
  }>('/api/outwards', 'POST', {
    requisitionDate: '2026-04-03',
    projectId: 'PRJ-TEST-1',
    locationId: createdLoc.locationId,
    employeeId: 'EMP-1',
    confirmDispatchNow: false,
    lines: [
      { itemId: createdItem.itemId, requiredQuantity: 2, issuedQuantity: 2 },
      { itemId: createdItem.itemId, requiredQuantity: 3, issuedQuantity: 3 },
    ],
  });
  assert.equal(multiAutoOut.requisitionNo, 'REQ-0002');
  assert.equal(multiAutoOut.entries.length, 2);
  assert.deepEqual(
    multiAutoOut.entries.map((e) => e.requisitionNo),
    ['REQ-0002', 'REQ-0002'],
  );
  assert.notEqual(multiAutoOut.entries[0].issueNumber, multiAutoOut.entries[1].issueNumber);

  const nextAutoOut = handleBrowserStockRequest<{
    requisitionNo: string;
    entries: Array<{ issueNumber: string; requisitionNo: string }>;
  }>('/api/outwards', 'POST', {
    requisitionDate: '2026-04-03',
    projectId: 'PRJ-TEST-1',
    locationId: createdLoc.locationId,
    employeeId: 'EMP-1',
    confirmDispatchNow: false,
    lines: [{ itemId: createdItem.itemId, requiredQuantity: 1, issuedQuantity: 1 }],
  });
  assert.equal(nextAutoOut.requisitionNo, 'REQ-0003');

  assert.throws(() => {
    handleBrowserStockRequest('/api/outwards', 'POST', {
      requisitionNo: 'REQ-OVER-REQ',
      requisitionDate: '2026-04-03',
      projectId: 'PRJ-TEST-1',
      locationId: createdLoc.locationId,
      employeeId: 'EMP-1',
      confirmDispatchNow: true,
      lines: [{ itemId: createdItem.itemId, requiredQuantity: 5, issuedQuantity: 8 }],
    });
  }, /cannot exceed required quantity/i);

  assert.throws(() => {
    handleBrowserStockRequest(
      '/api/masters/items',
      'POST',
      { itemCode: 'ITM-T02', itemName: 'Viewer Blocked' },
      { userId: 'USR-V', userName: 'Viewer', role: 'Viewer' },
    );
  }, /Viewer/);

  // Updating Project Name in Project Master must cascade to Opening, Inwards, Documents, and Stock Summary
  handleBrowserStockRequest('/api/masters/projects/PRJ-TEST-1', 'PUT', {
    projectName: 'Renamed Project Alpha',
  });
  const afterRename = handleBrowserStockRequest<{
    openingStock: Array<{ projectId: string; projectName: string }>;
    inwardsStock: Array<{ projectId: string; projectName: string }>;
    documents: Array<{ projectId: string; projectName: string }>;
    stockSummary: Array<{ projectId: string; projectName: string }>;
  }>('/api/bootstrap', 'GET');
  assert.equal(
    afterRename.openingStock.find((o) => o.projectId === 'PRJ-TEST-1')?.projectName,
    'Renamed Project Alpha',
  );
  assert.equal(
    afterRename.inwardsStock.find((i) => i.projectId === 'PRJ-TEST-1')?.projectName,
    'Renamed Project Alpha',
  );
  assert.equal(
    afterRename.documents.find((d) => d.projectId === 'PRJ-TEST-1')?.projectName,
    'Renamed Project Alpha',
  );
  assert.equal(
    afterRename.stockSummary.find((s) => s.projectId === 'PRJ-TEST-1')?.projectName,
    'Renamed Project Alpha',
  );

  // Importing updated Project Master row must also cascade projectName
  handleBrowserStockRequest('/api/masters/projects/import', 'POST', {
    rows: [{ projectId: 'PRJ-TEST-1', projectName: 'Imported Project Beta' }],
  });
  const afterImport = handleBrowserStockRequest<{
    inwardsStock: Array<{ projectId: string; projectName: string }>;
    stockSummary: Array<{ projectId: string; projectName: string }>;
  }>('/api/bootstrap', 'GET');
  assert.equal(
    afterImport.inwardsStock.find((i) => i.projectId === 'PRJ-TEST-1')?.projectName,
    'Imported Project Beta',
  );
  assert.equal(
    afterImport.stockSummary.find((s) => s.projectId === 'PRJ-TEST-1')?.projectName,
    'Imported Project Beta',
  );
});

test('browser async fallback imports Stock Register .xlsx and preserves non-Express workflow', async () => {
  const wbBytes = buildWorkbookBytesFromSheetsValueRanges([
    {
      range: "'Category Master'!A1:D2",
      values: [
        ['Category ID', 'Category Name', 'Description', 'Active Status'],
        ['CAT-901', 'Sports Kits', 'Football and cricket kits', 'Active'],
      ],
    },
    {
      range: "'Item Master'!A1:K2",
      values: [
        [
          'Item ID',
          'Item Code',
          'Item Name',
          'Category ID',
          'Category Name',
          'Unit',
          'Minimum Stock Level',
          'Reorder Level',
          'Default Rate (INR)',
          'Active Status',
          'Remarks',
        ],
        ['ITM-901', 'SK-901', 'Match Football', 'CAT-901', 'Sports Kits', 'Nos', 5, 10, 450, 'Active', 'Size 5'],
      ],
    },
    {
      range: "'Project Master'!A1:E2",
      values: [
        ['Project ID', 'Project Name', 'Funder Code', 'Funder Name', 'Active Status'],
        ['PRJ-901', 'Kolkata Hub', 'F-01', 'Magic Bus India', 'Active'],
      ],
    },
  ]);
  const base64Xlsx = Buffer.from(wbBytes).toString('base64');

  const res = await handleBrowserStockRequestAsync<{
    ok: boolean;
    source: string;
    counts: { items: number; projects: number };
  }>('/api/stock-sync/import-xlsx', 'POST', {
    fileName: 'Stock Register.xlsx',
    base64Xlsx: `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64Xlsx}`,
  });

  assert.equal(res.ok, true);
  assert.equal(res.source, 'xlsx-upload');
  assert.equal(res.counts.items, 1);
  assert.equal(res.counts.projects, 1);
});

test('browser async fallback pulls via Apps Script or Google Workspace OAuth without throwing Express error', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Mock GAS bootstrap success
    const remoteDb = createSeedDatabase();
    remoteDb.items.push({
      itemId: 'ITM-GAS-1',
      itemCode: 'GAS-1',
      itemName: 'GAS Synced Notebook',
      categoryId: 'CAT-0001',
      categoryName: 'Stationery & Kits',
      unit: 'Nos',
      minStockLevel: 5,
      reorderLevel: 10,
      defaultRate: 50,
      activeStatus: 'Active',
      remarks: '',
    });
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true, data: remoteDb }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const gasSync = await handleBrowserStockRequestAsync<{ ok: boolean; source: string; counts: { items: number } }>(
      '/api/stock-sync/pull',
      'POST',
      {
        appsScriptWebAppUrl: 'https://script.google.com/macros/s/AKfycbTestDeployment123456789/exec',
      },
    );
    assert.equal(gasSync.ok, true);
    assert.equal(gasSync.source, 'apps-script');
    assert.ok(gasSync.counts.items >= 1);

    // 2. Mock Google Workspace OAuth direct pull
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('1FWGj9sxWXLRKD')) {
        return new Response(JSON.stringify({ id: '1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA', name: 'Database' }), {
          status: 200,
        });
      }
      if (url.includes('/export?mimeType=')) {
        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.aoa_to_sheet([
          ['Item ID', 'Item Code', 'Item Name', 'Category ID', 'Category Name', 'Unit', 'Active Status'],
          ['ITM-GWS-1', 'GWS-1', 'Drive Exported Diary', 'CAT-0001', 'Stationery & Kits', 'Nos', 'Active'],
        ]);
        XLSX.utils.book_append_sheet(wb, ws, 'Item Master');
        const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
        return new Response(new Uint8Array(out), { status: 200 });
      }
      if (url.includes('drive/v3/files/')) {
        return new Response(
          JSON.stringify({
            id: '16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA',
            name: 'Stock Register',
            mimeType: 'application/vnd.google-apps.spreadsheet',
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const gwsSync = await handleBrowserStockRequestAsync<{ ok: boolean; source: string; sheetName: string }>(
      '/api/stock-sync/pull',
      'POST',
      {
        spreadsheetId: '16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA',
        databaseFolderId: '1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA',
      },
      undefined,
      { googleToken: 'fake-google-oauth-token' },
    );
    assert.equal(gwsSync.ok, true);
    assert.equal(gwsSync.source, 'google-workspace');
    assert.equal(gwsSync.sheetName, 'Stock Register');

    // 3. When both GAS and direct access fail without Google token -> GOOGLE_AUTH_REQUIRED (never Express error)
    globalThis.fetch = (async () => new Response('<html>Sign in</html>', { status: 200 })) as typeof fetch;
    await assert.rejects(
      () => handleBrowserStockRequestAsync('/api/stock-sync/pull', 'POST', {}),
      (err: unknown) => {
        assert.ok(err instanceof BrowserApiError);
        assert.equal(err.code, 'GOOGLE_AUTH_REQUIRED');
        assert.ok(!err.message.includes('requires the Express backend'));
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('browser fallback enforces variant tracking, accepted/rejected inward math, and historical migration', () => {
  handleBrowserStockRequest('/api/masters/projects', 'POST', {
    projectId: 'PRJ-VTEST-1',
    projectName: 'Variant Test Hub',
  });
  handleBrowserStockRequest('/api/masters/employees', 'POST', {
    employeeId: 'EMP-V1',
    employeeName: 'Meera Das',
  });
  const nonVarItem = handleBrowserStockRequest<{ itemId: string }>(
    '/api/masters/items',
    'POST',
    {
      itemCode: 'MB-NOVAR',
      itemName: 'Plain Whistle',
      categoryId: 'CAT-901',
      unit: 'Nos',
      variantTracking: 'No',
    },
  );

  // 1. Create variant-tracked item
  const item = handleBrowserStockRequest<{ itemId: string; variantTracking: string }>(
    '/api/masters/items',
    'POST',
    {
      itemCode: 'MB-TEE',
      itemName: 'Sports T-Shirt',
      categoryId: 'CAT-901',
      unit: 'Nos',
      variantTracking: 'Yes',
    },
  );
  assert.equal(item.variantTracking, 'Yes');

  // 2. Create two variants & block duplicate SKU
  const v1 = handleBrowserStockRequest<{ variantId: string; variantSku: string }>(
    '/api/masters/variants',
    'POST',
    {
      itemId: item.itemId,
      variantSku: 'MB-TEE-NIKE-M-BLUE-HS',
      brand: 'Nike',
      size: 'M',
      color: 'Blue',
      sleeveType: 'Half Sleeve',
    },
  );
  const v2 = handleBrowserStockRequest<{ variantId: string; variantSku: string }>(
    '/api/masters/variants',
    'POST',
    {
      itemId: item.itemId,
      variantSku: 'MB-TEE-PUMA-L-RED-FS',
      brand: 'Puma',
      size: 'L',
      color: 'Red',
      sleeveType: 'Full Sleeve',
    },
  );
  assert.throws(() => {
    handleBrowserStockRequest('/api/masters/variants', 'POST', {
      itemId: item.itemId,
      variantSku: 'MB-TEE-NIKE-M-BLUE-HS',
      brand: 'Adidas',
      size: 'XL',
    });
  }, /already exists/i);

  const varLoc = handleBrowserStockRequest<{ locationId: string }>(
    '/api/masters/locations',
    'POST',
    { locationName: 'Variant Store', locationCode: 'VAR-STR' },
  );

  // 3. Variant-tracked item requires variant on Opening, Inward, and Outward
  assert.throws(() => {
    handleBrowserStockRequest('/api/opening-stock', 'POST', {
      openingDate: '2026-04-01',
      projectId: 'PRJ-VTEST-1',
      locationId: varLoc.locationId,
      lines: [{ itemId: item.itemId, itemQuantity: 10 }],
    });
  }, /Variant selection is required/i);

  // 4. Record Inward GRN with Received=20, Accepted=15, Rejected=5 on v1
  handleBrowserStockRequest('/api/inwards', 'POST', {
    grnDate: '2026-04-05',
    projectId: 'PRJ-VTEST-1',
    locationId: varLoc.locationId,
    poNo: 'PO-VAR-1',
    poDate: '2026-04-01',
    vendorName: 'Apparel Co',
    vendorInvoiceNo: 'INV-VAR-1',
    receivingLocation: 'Variant Store',
    postingStatus: 'Confirmed',
    lines: [
      {
        itemId: item.itemId,
        variantId: v1.variantId,
        receivedQuantity: 20,
        acceptedQuantity: 15,
        rejectedQuantity: 5,
        unitRate: 250,
        gstRate: 5,
      },
    ],
  });

  // Verify ledger reflects only Accepted=15 for v1, and Outward cannot borrow from v1 to fulfill v2
  const ledgerRes = handleBrowserStockRequest<{
    ledger: Array<{ variantId: string; inwardQty: number; closingStock: number }>;
  }>(`/api/stock-ledger?projectId=PRJ-VTEST-1&itemId=${item.itemId}`, 'GET');
  const v1Row = ledgerRes.ledger.find((r) => r.variantId === v1.variantId);
  assert.equal(v1Row?.inwardQty, 15);
  assert.equal(v1Row?.closingStock, 15);

  assert.throws(() => {
    handleBrowserStockRequest('/api/outwards', 'POST', {
      requisitionNo: 'REQ-V2-SHORT',
      requisitionDate: '2026-04-06',
      projectId: 'PRJ-VTEST-1',
      locationId: varLoc.locationId,
      employeeId: 'EMP-V1',
      confirmDispatchNow: true,
      lines: [{ itemId: item.itemId, variantId: v2.variantId, requiredQuantity: 5, issuedQuantity: 5 }],
    });
  }, /Insufficient.*stock/i);
  const ledgerAfterV2 = handleBrowserStockRequest<{
    ledger: Array<{ variantId: string; closingStock: number }>;
  }>(`/api/stock-ledger?projectId=PRJ-VTEST-1&itemId=${item.itemId}`, 'GET');
  assert.equal(ledgerAfterV2.ledger.find((r) => r.variantId === v1.variantId)?.closingStock, 15);
  assert.equal(ledgerAfterV2.ledger.find((r) => r.variantId === v2.variantId)?.closingStock ?? 0, 0);

  // 5. Historical migration endpoint explicitly assigns LEGACY-UNSPECIFIED to a historical Opening entry
  handleBrowserStockRequest('/api/opening-stock', 'POST', {
    openingDate: '2026-04-01',
    projectId: 'PRJ-VTEST-1',
    locationId: varLoc.locationId,
    lines: [{ itemId: nonVarItem.itemId, itemQuantity: 2 }],
  });
  const boot = handleBrowserStockRequest<{
    openingStock: Array<{ openingEntryId: string; itemId: string; variantId?: string }>;
  }>('/api/bootstrap', 'GET');
  const unvarianted = boot.openingStock.find((o) => o.itemId === nonVarItem.itemId && !o.variantId);
  assert.ok(unvarianted);
  const mig = handleBrowserStockRequest<{
    ok: boolean;
    variantId: string;
    variantSku: string;
  }>('/api/migration/assign-variant', 'POST', {
    recordType: 'OpeningStock',
    recordId: unvarianted.openingEntryId,
    variantId: 'LEGACY-UNSPECIFIED',
    auditReason: 'Pre-upgrade historical balance',
  });
  assert.equal(mig.ok, true);
  assert.equal(mig.variantId, 'LEGACY-UNSPECIFIED');
  assert.equal(mig.variantSku, 'LEGACY-UNSPECIFIED');
});

test('browser async fallback stages PO and Dispatch PDFs offline while apiRequest strictly propagates HTTP auth/server errors', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // Force network calls offline to test handleBrowserStockRequestAsync directly
    globalThis.fetch = (async () => {
      throw new TypeError('Offline');
    }) as typeof fetch;

    const poRes = await handleBrowserStockRequestAsync<{
      documents: Array<{ fileName: string; poNumber: string; items: unknown[] }>;
    }>('/api/extract/po', 'POST', {
      files: [{ fileName: 'PO0002305.pdf', base64Pdf: 'data:application/pdf;base64,JVBERi0=' }],
    });
    assert.equal(poRes.documents.length, 1);
    assert.equal(poRes.documents[0].poNumber, 'PO0002305');
    assert.equal(poRes.documents[0].items.length, 1);

    const dispatchRes = await handleBrowserStockRequestAsync<{
      documents: Array<{ fileName: string; items: unknown[] }>;
    }>('/api/extract/dispatch', 'POST', {
      files: [{ fileName: 'REQ-0042-dispatch.pdf', base64Pdf: 'data:application/pdf;base64,JVBERi0=' }],
    });
    assert.equal(dispatchRes.documents.length, 1);
    assert.equal(dispatchRes.documents[0].items.length, 1);

    // apiRequest MUST NOT fall back to unauthenticated browser-local stock data on HTTP 401/404
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Authentication required' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/bootstrap'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 401);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('localStockFallback supports Employee Master create (Approver), edit rename cascade, and delete preserving outward history', () => {
  const approver = { userId: 'u-app', userName: 'Approver User', role: 'Approver' as const, email: 'app@example.com' };
  const admin = { userId: 'u-adm', userName: 'Admin User', role: 'Administrator' as const, email: 'adm@example.com' };

  const created = handleBrowserStockRequest<{ employeeId: string; employeeName: string; activeStatus: string }>(
    '/api/masters/employees',
    'POST',
    {
      employeeId: 'MB-EMP-TEST99',
      employeeName: 'Test Staff Initial',
      designation: 'Coordinator',
      department: 'Field',
      location: 'Kolkata',
      contact: '9000000000',
    },
    approver,
  );
  assert.equal(created.employeeId, 'MB-EMP-TEST99');
  assert.equal(created.employeeName, 'Test Staff Initial');
  assert.equal(created.activeStatus, 'Active');

  const updated = handleBrowserStockRequest<{ employeeId: string; employeeName: string; activeStatus: string }>(
    '/api/masters/employees/MB-EMP-TEST99',
    'PUT',
    {
      employeeName: 'Test Staff Renamed',
      designation: 'Senior Coordinator',
      activeStatus: 'Inactive',
    },
    admin,
  );
  assert.equal(updated.employeeName, 'Test Staff Renamed');
  assert.equal(updated.activeStatus, 'Inactive');

  const deleted = handleBrowserStockRequest<{ ok: boolean; deletedEmployeeId: string; linkedOutwardCount: number }>(
    '/api/masters/employees/MB-EMP-TEST99',
    'DELETE',
    undefined,
    admin,
  );
  assert.equal(deleted.ok, true);
  assert.equal(deleted.deletedEmployeeId, 'MB-EMP-TEST99');
  assert.equal(deleted.linkedOutwardCount, 0);
});

