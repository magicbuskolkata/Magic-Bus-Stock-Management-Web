import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import type { OutwardStockEntry } from '../types/inventory';
import {
  OUTWARDS_STOCK_HEADERS,
  OUTWARDS_STOCK_SHEET_NAME,
  buildOutwardMatchKey,
  formatApprovalStatusLabel,
  formatOutwardSyncStatusLabel,
  getSafeDocumentHref,
  isDuplicateOutwardSubmission,
  isSafeDocumentLink,
  mergeOutwardsFromSheet,
  normalizeOutwardApprovalStatus,
  normalizeOutwardDispatchStatus,
  outwardEntryToSheetRecord,
  outwardEntryToSheetRow,
  sanitizeSpreadsheetText,
} from './outwardSheetSync';
import { parseStockWorkbookToDatabase } from './stockWorkbookParser';

function makeEntry(overrides: Partial<OutwardStockEntry> = {}): OutwardStockEntry {
  return {
    issueNumber: 'ISS/2026-27/0001',
    requisitionNo: 'REQ-0001',
    requisitionDate: '2026-04-15',
    projectId: 'PR3523',
    projectName: 'Childhood Giving Circle',
    employeeName: 'Sanju Kumar Mallik',
    employeeId: '13341',
    itemId: 'ITM006',
    itemCode: 'ITC006',
    itemName: 'Football',
    categoryName: 'Sports & Equipment',
    variantId: 'VAR-0001',
    variantSku: 'FB-SZ5-WHT',
    requiredQuantity: 10,
    issuedQuantity: 8,
    unit: 'Nos',
    dispatchDate: '2026-04-16',
    approvedBy: 'System Admin',
    approvalStatus: 'Approved',
    dispatchStatus: 'Dispatched',
    receivedDate: '2026-04-17',
    documentLink: 'https://drive.google.com/file/d/abc123/view',
    enteredBy: 'System Admin',
    entryTimestamp: '2026-04-15T10:00:00.000Z',
    remarks: 'Cluster delivery',
    modifiedBy: 'Approver User',
    modificationTime: '2026-04-16T09:30:00.000Z',
    ...overrides,
  };
}

test('OUTWARDS_STOCK_HEADERS preserves exact 27-column specification and appends Location ID and Location Name', () => {
  assert.equal(OUTWARDS_STOCK_SHEET_NAME, 'Outwards Stock');
  assert.equal(OUTWARDS_STOCK_HEADERS.length, 29);
  assert.deepEqual([...OUTWARDS_STOCK_HEADERS], [
    'Issue Number',
    'Requisition No',
    'Requisition Date',
    'Project ID',
    'Project Name',
    'Issues To / Employee Name',
    'Employee ID',
    'Item ID',
    'Item Code',
    'Item Name',
    'Category Name',
    'Variant ID',
    'Variant SKU',
    'Required Quantity',
    'Issued Quantity',
    'Unit',
    'Issue Date / Dispatch Date',
    'Approved By',
    'Approval Status',
    'Dispatch Status',
    'Received Date',
    'Document Link',
    'Entered By',
    'Entry Timestamp',
    'Remarks',
    'Modified By',
    'Modification Time',
    'Location ID',
    'Location Name',
  ]);
});

test('outwardEntryToSheetRow and record map every field into its exact 1..27 position plus appended location columns', () => {
  const entry = makeEntry();
  const row = outwardEntryToSheetRow(entry);
  assert.equal(row.length, 29);
  assert.equal(row[0], 'ISS/2026-27/0001');
  assert.equal(row[1], 'REQ-0001');
  assert.equal(row[2], '2026-04-15');
  assert.equal(row[3], 'PR3523');
  assert.equal(row[4], 'Childhood Giving Circle');
  assert.equal(row[5], 'Sanju Kumar Mallik');
  assert.equal(row[6], '13341');
  assert.equal(row[7], 'ITM006');
  assert.equal(row[8], 'ITC006');
  assert.equal(row[9], 'Football');
  assert.equal(row[10], 'Sports & Equipment');
  assert.equal(row[11], 'VAR-0001');
  assert.equal(row[12], 'FB-SZ5-WHT');
  assert.equal(row[13], 10);
  assert.equal(row[14], 8);
  assert.equal(row[15], 'Nos');
  assert.equal(row[16], '2026-04-16');
  assert.equal(row[17], 'System Admin');
  assert.equal(row[18], 'Approved');
  assert.equal(row[19], 'Dispatched');
  assert.equal(row[20], '2026-04-17');
  assert.equal(row[21], 'https://drive.google.com/file/d/abc123/view');
  assert.equal(row[22], 'System Admin');
  assert.equal(row[23], '2026-04-15T10:00:00.000Z');
  assert.equal(row[24], 'Cluster delivery');
  assert.equal(row[25], 'Approver User');
  assert.equal(row[26], '2026-04-16T09:30:00.000Z');

  const rec = outwardEntryToSheetRecord(entry);
  assert.equal(Object.keys(rec).length, 29);
  assert.equal(rec['Issues To / Employee Name'], 'Sanju Kumar Mallik');
  assert.equal(rec['Variant SKU'], 'FB-SZ5-WHT');
  assert.equal(rec['Modification Time'], '2026-04-16T09:30:00.000Z');
});

test('status normalization, sync status labels, and formula/link sanitization work safely', () => {
  assert.equal(normalizeOutwardApprovalStatus('Pending Approval'), 'Pending');
  assert.equal(normalizeOutwardApprovalStatus('approved'), 'Approved');
  assert.equal(normalizeOutwardApprovalStatus('Rejected'), 'Rejected');
  assert.equal(normalizeOutwardApprovalStatus(''), 'Pending');
  assert.equal(formatApprovalStatusLabel('Pending'), 'Pending Approval');
  assert.equal(formatApprovalStatusLabel('Approved'), 'Approved');

  assert.equal(normalizeOutwardDispatchStatus('Dispatched'), 'Dispatched');
  assert.equal(normalizeOutwardDispatchStatus('Canceled'), 'Cancelled');
  assert.equal(normalizeOutwardDispatchStatus(''), 'Draft');

  assert.equal(formatOutwardSyncStatusLabel('synced'), 'Synced Successfully');
  assert.equal(formatOutwardSyncStatusLabel('pending'), 'Synchronization Pending');
  assert.equal(formatOutwardSyncStatusLabel('failed'), 'Synchronization Failed');
  assert.equal(formatOutwardSyncStatusLabel(undefined), 'Synchronization Pending');

  assert.equal(sanitizeSpreadsheetText('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sanitizeSpreadsheetText('+cmd|a'), "'+cmd|a");
  assert.equal(sanitizeSpreadsheetText('Normal remark'), 'Normal remark');

  assert.equal(isSafeDocumentLink(''), true);
  assert.equal(isSafeDocumentLink('/api/documents/DOC-123.pdf'), true);
  assert.equal(isSafeDocumentLink('https://drive.google.com/file/d/xyz/view'), true);
  assert.equal(isSafeDocumentLink('http://localhost:3000/api/documents/x.pdf'), true);
  assert.equal(isSafeDocumentLink('javascript:alert(1)'), false);
  assert.equal(isSafeDocumentLink('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeDocumentLink('//evil.example.com/a.pdf'), false);
  assert.equal(isSafeDocumentLink('/api/documents/../../etc/passwd'), false);
  assert.equal(getSafeDocumentHref('javascript:alert(1)'), null);
  assert.equal(getSafeDocumentHref('/api/documents/a.pdf'), '/api/documents/a.pdf');

  const unsafeRow = outwardEntryToSheetRow(makeEntry({ documentLink: 'javascript:alert(1)' }));
  assert.equal(unsafeRow[21], '');
});

test('isDuplicateOutwardSubmission blocks duplicate requisition/document lines while allowing distinct items and re-posts of cancelled rows', () => {
  const existing = [
    makeEntry({
      issueNumber: 'ISS/2026-27/0001',
      requisitionNo: 'REQ-100',
      documentLink: '/api/documents/doc1.pdf',
      projectId: 'PR1',
      itemId: 'ITM1',
      variantId: 'VAR1',
      dispatchStatus: 'Draft',
      approvalStatus: 'Pending',
    }),
    makeEntry({
      issueNumber: 'ISS/2026-27/0002',
      requisitionNo: 'REQ-100',
      projectId: 'PR1',
      itemId: 'ITM2',
      variantId: '',
      dispatchStatus: 'Cancelled',
      approvalStatus: 'Rejected',
    }),
  ];

  // Same issue number
  assert.equal(
    isDuplicateOutwardSubmission(
      { issueNumber: 'ISS/2026-27/0001', projectId: 'PR2', itemId: 'ITM9' },
      existing,
    ).duplicate,
    true,
  );

  // Same requisition + project + item + variant
  assert.equal(
    isDuplicateOutwardSubmission(
      { requisitionNo: 'req-100', projectId: 'PR1', itemId: 'ITM1', variantId: 'VAR1' },
      existing,
    ).duplicate,
    true,
  );

  // Different item under same requisition is ALLOWED
  assert.equal(
    isDuplicateOutwardSubmission(
      { requisitionNo: 'REQ-100', projectId: 'PR1', itemId: 'ITM3' },
      existing,
    ).duplicate,
    false,
  );

  // Different variant under same requisition is ALLOWED
  assert.equal(
    isDuplicateOutwardSubmission(
      { requisitionNo: 'REQ-100', projectId: 'PR1', itemId: 'ITM1', variantId: 'VAR2' },
      existing,
    ).duplicate,
    false,
  );

  // Cancelled/Rejected line can be re-submitted
  assert.equal(
    isDuplicateOutwardSubmission(
      { requisitionNo: 'REQ-100', projectId: 'PR1', itemId: 'ITM2' },
      existing,
    ).duplicate,
    false,
  );

  // Same PDF document link + item + variant is blocked even with a new requisition no
  assert.equal(
    isDuplicateOutwardSubmission(
      {
        requisitionNo: 'REQ-999',
        documentLink: '/api/documents/doc1.pdf',
        projectId: 'PR1',
        itemId: 'ITM1',
        variantId: 'VAR1',
      },
      existing,
    ).duplicate,
    true,
  );

  assert.equal(
    buildOutwardMatchKey('ISS/2026-27/0001', 'ITM1', 'VAR1'),
    'iss/2026-27/0001::itm1::var1',
  );
});

test('mergeOutwardsFromSheet preserves pending/failed and strictly newer local rows without duplicates', () => {
  const local: OutwardStockEntry[] = [
    makeEntry({
      issueNumber: 'ISS/2026-27/0001',
      approvalStatus: 'Approved',
      dispatchStatus: 'Dispatched',
      modificationTime: '2026-04-16T12:00:00.000Z',
      sheetSyncStatus: 'failed',
      sheetSyncError: 'Network timeout',
    }),
    makeEntry({
      issueNumber: 'ISS/2026-27/0002',
      approvalStatus: 'Pending',
      dispatchStatus: 'Draft',
      entryTimestamp: '2026-04-16T12:05:00.000Z',
      modificationTime: undefined,
      sheetSyncStatus: 'pending',
    }),
    makeEntry({
      issueNumber: 'ISS/2026-27/0003',
      approvalStatus: 'Approved',
      dispatchStatus: 'Dispatched',
      modificationTime: '2026-04-15T10:00:00.000Z',
      sheetSyncStatus: 'synced',
    }),
  ];

  const remote: OutwardStockEntry[] = [
    // Stale version of 0001 on the sheet (older timestamp than failed local update)
    makeEntry({
      issueNumber: 'ISS/2026-27/0001',
      approvalStatus: 'Pending',
      dispatchStatus: 'Draft',
      modificationTime: '2026-04-16T08:00:00.000Z',
    }),
    // Duplicate of 0001 in remote payload should be ignored
    makeEntry({
      issueNumber: 'ISS/2026-27/0001',
      approvalStatus: 'Pending',
      dispatchStatus: 'Draft',
    }),
    // New row added directly in Google Sheet
    makeEntry({
      issueNumber: 'ISS/2026-27/0004',
      requisitionNo: 'REQ-0004',
      approvalStatus: 'Pending',
      dispatchStatus: 'Draft',
    }),
  ];

  const merged = mergeOutwardsFromSheet(local, remote, '2026-04-16T13:00:00.000Z');
  assert.equal(merged.length, 3);

  const row1 = merged.find((r) => r.issueNumber === 'ISS/2026-27/0001')!;
  assert.equal(row1.dispatchStatus, 'Dispatched', 'Failed newer local update must not be overwritten');
  assert.equal(row1.sheetSyncStatus, 'failed');

  const row2 = merged.find((r) => r.issueNumber === 'ISS/2026-27/0002')!;
  assert.equal(row2.sheetSyncStatus, 'pending', 'Pending local row missing from sheet must be preserved');

  const row4 = merged.find((r) => r.issueNumber === 'ISS/2026-27/0004')!;
  assert.equal(row4.sheetSyncStatus, 'synced');
  assert.equal(row4.lastSyncedAt, '2026-04-16T13:00:00.000Z');
});

test('parseStockWorkbookToDatabase skips completely blank Outwards Stock rows and normalizes Pending Approval', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [...OUTWARDS_STOCK_HEADERS],
      new Array(27).fill(''),
      [
        'ISS/2026-27/0001', 'REQ-01', '2026-04-15', 'PR3523', 'Project Alpha',
        'Sanju', '13341', 'ITM006', 'ITC006', 'Football',
        'Sports', 'VAR-1', 'FB-5', 4, 2, 'Nos', '', '', 'Pending Approval', 'Draft',
        '', '', 'System Admin', '2026-04-15T10:00:00Z', 'Note', 'Admin', '2026-04-15T10:05:00Z',
      ],
    ]),
    'Outwards Stock',
  );
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const parsed = parseStockWorkbookToDatabase(buf);
  assert.equal(parsed.outwardsStock.length, 1);
  assert.equal(parsed.outwardsStock[0].issueNumber, 'ISS/2026-27/0001');
  assert.equal(parsed.outwardsStock[0].approvalStatus, 'Pending');
  assert.equal(parsed.outwardsStock[0].variantId, 'VAR-1');
  assert.equal(parsed.outwardsStock[0].variantSku, 'FB-5');
  assert.equal(parsed.outwardsStock[0].sheetSyncStatus, 'synced');
});
