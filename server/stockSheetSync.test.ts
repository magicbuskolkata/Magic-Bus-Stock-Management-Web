import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { STOCK_DATABASE_FOLDER_ID, STOCK_SPREADSHEET_ID } from './stockDefaults';
import {
  STOCK_REGISTER_15_SHEETS,
  STOCK_REGISTER_16_SHEETS,
  buildWorkbookBufferFromSheetsValueRanges,
  parseStockWorkbookToDatabase,
  summarizeDatabaseCounts,
} from './stockSheetSync';

function buildFull15SheetStockRegisterXlsx(): Buffer {
  const wb = XLSX.utils.book_new();

  // 1. Instructions (read-only guidance tab; must never become transactions)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Purpose', 'Stock formula', 'Project matching', 'Item matching', 'Inward control', 'Outward control'],
      [
        'Central Stock Register database',
        'Closing = Opening + Confirmed Inward - Dispatched Outward',
        'Match by Project ID',
        'Match by Item ID / Item Code',
        'Only Confirmed increases stock',
        'Only Dispatched reduces stock',
      ],
    ]),
    'Instructions',
  );

  // 2. User Access
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['User ID', 'User Name', 'Email', 'Role', 'Department', 'Active Status', 'Last Login Time'],
      ['USR-001', 'Magic Bus Admin', 'magicbusindiafoundationkolkata@gmail.com', 'Administrator', 'Operations', 'Active', '2026-04-01T08:00:00Z'],
      ['USR-002', 'Field Approver', 'approver@magicbus.org', 'Approver', 'Programs', 'Active', ''],
    ]),
    'User Access',
  );

  // 3. Audit Trail
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Log ID', 'Timestamp', 'User ID', 'User Name', 'Action', 'Entity Type', 'Entity ID', 'Details'],
      ['AUD-0001', '2026-04-01T09:00:00Z', 'USR-001', 'Magic Bus Admin', 'USER_LOGIN', 'UserAccount', 'USR-001', 'Initial login'],
    ]),
    'Audit Trail',
  );

  // 4. Backup Log
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Backup ID', 'Filename', 'Created At', 'Created By', 'Status', 'Total Records', 'Notes', 'Drive File ID', 'Drive URL'],
      ['BKP-0001', 'Stock_Register_Backup_2026-04-01', '2026-04-01T18:00:00Z', 'Magic Bus Admin', 'Success', 12, 'Nightly snapshot', 'DRV-BKP-1', 'https://drive.google.com/file/d/DRV-BKP-1/view'],
    ]),
    'Backup Log',
  );

  // 5. System Settings
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Key', 'Value'],
      ['organizationName', 'Magic Bus India Foundation'],
      ['autoBackupEnabled', 'true'],
      ['allowAdminNegativeOverride', 'false'],
    ]),
    'System Settings',
  );

  // 6. Category Master
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Category ID', 'Category Name', 'Description', 'Active Status'],
      ['CAT-0001', 'Sports Equipment', 'Youth training kits', 'Active'],
    ]),
    'Category Master',
  );

  // 7. Item Master (exact 11 headers including Default Rate (INR) and Active Status)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Item ID', 'Item Code', 'Item Name', 'Category ID', 'Category Name',
        'Unit', 'Minimum Stock Level', 'Reorder Level', 'Default Rate (INR)',
        'Active Status', 'Remarks',
      ],
      ['ITM-0001', 'FB-05', 'Football Size 5', 'CAT-0001', 'Sports Equipment', 'Nos', 10, 20, 450, 'Active', 'Match grade'],
    ]),
    'Item Master',
  );

  // 8. Opening Stock (exact 13 headers)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Opening Entry ID', 'Opening Date', 'Project ID', 'Project Name',
        'Item ID', 'Item Code', 'Item Name', 'Category Name',
        'Item Quantity', 'Unit', 'Remarks', 'Entered By', 'Entry Timestamp',
      ],
      ['OPN-0001', '2026-04-01', 'PRJ-KOL-01', 'Kolkata Sports Hub', 'ITM-0001', 'FB-05', 'Football Size 5', 'Sports Equipment', 25, 'Nos', 'FY opening', 'Admin', '2026-04-01T09:00:00Z'],
    ]),
    'Opening Stock',
  );

  // 9. Inwards Stock (exact 25 headers including Draft GRN to test stock exclusion)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Inward Entry ID', 'GRN Date', 'GRN No', 'PO No', 'PO Date',
        'Project ID', 'Project Name', 'Vendor Name', 'Vendor Invoice No',
        'Item ID', 'Item Code', 'Item Name', 'Category Name',
        'Received Quantity', 'Unit', 'Unit Rate (INR)', 'GST Rate (%)',
        'GST Amount (INR)', 'Line Amount (INR)', 'Receiving Location',
        'Document Link', 'Posting Status', 'Entered By', 'Entry Timestamp', 'Remarks',
      ],
      [
        'INW-0001', '2026-04-15', 'GRN/2026-27/0001', 'PO-901', '2026-04-10',
        'PRJ-KOL-01', 'Kolkata Sports Hub', 'Apex Sports', 'INV-11',
        'ITM-0001', 'FB-05', 'Football Size 5', 'Sports Equipment',
        20, 'Nos', 450, 12, 1080, 10080, 'Kolkata Store', '', 'Confirmed', 'Admin', '2026-04-15T10:00:00Z', 'Checked ok',
      ],
      [
        'INW-0002', '2026-04-16', 'GRN/2026-27/0002', 'PO-902', '2026-04-12',
        'PRJ-KOL-01', 'Kolkata Sports Hub', 'Apex Sports', 'INV-12',
        'ITM-0001', 'FB-05', 'Football Size 5', 'Sports Equipment',
        50, 'Nos', 450, 12, 2700, 25200, 'Kolkata Store', '', 'Draft', 'Admin', '2026-04-16T10:00:00Z', 'Pending verification',
      ],
    ]),
    'Inwards Stock',
  );

  // 10. Outwards Stock (exact 23 headers including Dispatched + Pending Draft)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Issue Number', 'Requisition No', 'Requisition Date', 'Project ID', 'Project Name',
        'Issues To / Employee Name', 'Employee ID', 'Item ID', 'Item Code', 'Item Name',
        'Category Name', 'Required Quantity', 'Issued Quantity', 'Unit',
        'Issue Date / Dispatch Date', 'Approved By', 'Approval Status', 'Dispatch Status',
        'Received Date', 'Document Link', 'Entered By', 'Entry Timestamp', 'Remarks',
      ],
      [
        'ISS/2026-27/0001', 'REQ-01', '2026-04-20', 'PRJ-KOL-01', 'Kolkata Sports Hub',
        'Riya Das', 'EMP-001', 'ITM-0001', 'FB-05', 'Football Size 5',
        'Sports Equipment', 10, 10, 'Nos', '2026-04-21', 'Admin', 'Approved', 'Dispatched',
        '2026-04-22', '', 'Admin', '2026-04-21T11:00:00Z', 'Dispatched to center',
      ],
      [
        'ISS/2026-27/0002', 'REQ-02', '2026-04-23', 'PRJ-KOL-01', 'Kolkata Sports Hub',
        'Riya Das', 'EMP-001', 'ITM-0001', 'FB-05', 'Football Size 5',
        'Sports Equipment', 15, 15, 'Nos', '', '', 'Pending', 'Draft',
        '', '', 'Admin', '2026-04-23T11:00:00Z', 'Awaiting approval',
      ],
    ]),
    'Outwards Stock',
  );

  // 11. Project Master (exact 15 headers including Currency, Active Status, Remarks)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Project ID', 'Project Name', 'Funder Code', 'Funder Name', 'SOF',
        'Location', 'Projected Start Date', 'Projected End Date',
        'Department', 'Center', 'Outreach / Target', 'Total Approved Budget',
        'Currency', 'Active Status', 'Remarks',
      ],
      [
        'PRJ-KOL-01', 'Kolkata Sports Hub', 'FND-01', 'Magic Bus Trust', 'CSR',
        'Kolkata', '2026-04-01', '2027-03-31',
        'Operations', 'South Kolkata', 500, 1250000, 'INR', 'Active', 'Flagship sports center',
      ],
    ]),
    'Project Master',
  );

  // 12. Unit Master
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Unit Code', 'Unit Name', 'Description', 'Active Status'],
      ['Nos', 'Numbers', 'Countable unit', 'Active'],
      ['Kit', 'Kit', 'Bundled sports kit', 'Active'],
    ]),
    'Unit Master',
  );

  // 13. Employee Master (exact 8 headers including Remarks)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Employee ID', 'Employee Name', 'Designation', 'Department', 'Location', 'Mobile / Email', 'Active Status', 'Remarks'],
      ['EMP-001', 'Riya Das', 'Program Officer', 'Field', 'Kolkata', 'riya@magicbus.org', 'Active', 'Lead coordinator'],
    ]),
    'Employee Master',
  );

  // 14. Stock Summary (intentionally put a bogus row in Excel to verify parser recomputes from transactions)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Project ID', 'Project Name', 'Item ID', 'Item Code', 'Item Name',
        'Category Name', 'Unit', 'Opening Qty', 'Total Inward Qty',
        'Total Outward Qty', 'Stock in Hand', 'Minimum Stock Level', 'Reorder Alert',
      ],
      ['PRJ-KOL-01', 'Kolkata Sports Hub', 'ITM-0001', 'FB-05', 'Football Size 5', 'Sports Equipment', 'Nos', 999, 999, 999, 999, 10, 'Healthy'],
    ]),
    'Stock Summary',
  );

  // 15. Document Register (exact 15 headers including Upload Date & Time)
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Document ID', 'Document Type', 'Document Number', 'Document Date',
        'Project ID', 'Project Name', 'Related Transaction ID', 'Original File Name',
        'Google Drive File ID', 'Google Drive URL', 'Upload Date & Time',
        'Uploaded By', 'Extraction Status', 'Review Status', 'Remarks',
      ],
      [
        'DOC-0001', 'Purchase Order', 'PO-901', '2026-04-10',
        'PRJ-KOL-01', 'Kolkata Sports Hub', 'INW-0001', 'PO-901.pdf',
        'DRV-DOC-1', 'https://drive.google.com/file/d/DRV-DOC-1/view', '2026-04-15T10:05:00Z',
        'Admin', 'Extracted', 'Verified', 'Signed PO',
      ],
    ]),
    'Document Register',
  );

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

test('STOCK_REGISTER_15_SHEETS lists all 15 Stock Register sheet names', () => {
  assert.equal(STOCK_REGISTER_15_SHEETS.length, 15);
  assert.deepEqual([...STOCK_REGISTER_15_SHEETS], [
    'Instructions',
    'User Access',
    'Audit Trail',
    'Backup Log',
    'System Settings',
    'Category Master',
    'Item Master',
    'Opening Stock',
    'Inwards Stock',
    'Outwards Stock',
    'Project Master',
    'Unit Master',
    'Employee Master',
    'Stock Summary',
    'Document Register',
  ]);
});

test('parseStockWorkbookToDatabase parses all 15 Stock Register sheets with exact columns and transaction rules', () => {
  const buffer = buildFull15SheetStockRegisterXlsx();
  const db = parseStockWorkbookToDatabase(buffer, undefined, {
    databaseFolderId: STOCK_DATABASE_FOLDER_ID,
    spreadsheetId: STOCK_SPREADSHEET_ID,
  });

  const counts = summarizeDatabaseCounts(db);
  assert.equal(counts.units, 2);
  assert.equal(counts.categories, 1);
  assert.equal(counts.projects, 1);
  assert.equal(counts.items, 1);
  assert.equal(counts.employees, 1);
  assert.equal(counts.openingStock, 1);
  assert.equal(counts.inwardsStock, 2);
  assert.equal(counts.outwardsStock, 2);
  assert.equal(counts.stockSummary, 1);
  assert.equal(counts.documents, 1);
  assert.equal(counts.users, 2);

  // Instructions parsed read-only, never mixed into transactions
  assert.equal(db.instructions?.length, 1);
  assert.match(db.instructions?.[0].stockFormula || '', /Closing = Opening/);

  // Exact column fidelity for Project, Item, Employee, Backup, Document
  assert.equal(db.projects[0].currency, 'INR');
  assert.equal(db.projects[0].activeStatus, 'Active');
  assert.equal(db.projects[0].remarks, 'Flagship sports center');
  assert.equal(db.items[0].defaultRate, 450);
  assert.equal(db.items[0].activeStatus, 'Active');
  assert.equal(db.employees[0].remarks, 'Lead coordinator');
  assert.equal(db.backups[0].driveFileId, 'DRV-BKP-1');
  assert.equal(db.documents[0].uploadDate, '2026-04-15T10:05:00Z');
  assert.equal(db.inwardsStock[0].lineAmount, 10080);
  assert.equal(db.outwardsStock[0].employeeName, 'Riya Das');
  assert.equal(db.outwardsStock[0].dispatchDate, '2026-04-21');

  // Stock Summary strictly computed from Opening (25) + Confirmed Inward (20) - Dispatched Outward (10) = 35
  // Draft Inward (50) and Draft Outward (15) must be ignored, and stale Excel values (999) ignored!
  assert.equal(db.stockSummary?.length, 1);
  assert.equal(db.stockSummary?.[0].openingQty, 25);
  assert.equal(db.stockSummary?.[0].totalInwardQty, 20);
  assert.equal(db.stockSummary?.[0].totalOutwardQty, 10);
  assert.equal(db.stockSummary?.[0].stockInHand, 35);
  assert.equal(db.stockSummary?.[0].reorderAlert, 'Healthy');

  assert.equal(db.settings.databaseFolderId, '1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA');
  assert.equal(db.settings.spreadsheetId, '16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA');
});

test('buildWorkbookBufferFromSheetsValueRanges converts Sheets v4 valueRanges cleanly', () => {
  const buf = buildWorkbookBufferFromSheetsValueRanges([
    {
      range: "'Item Master'!A1:K2",
      values: [
        [
          'Item ID', 'Item Code', 'Item Name', 'Category ID', 'Category Name',
          'Unit', 'Minimum Stock Level', 'Reorder Level', 'Default Rate (INR)', 'Active Status', 'Remarks',
        ],
        ['ITM-0009', 'MB-KIT', 'Youth Training Kit', 'CAT-0001', 'Kits', 'Set', 5, 10, 950, 'Active', 'Ready'],
      ],
    },
    {
      range: "'Project Master'!A1:O2",
      values: [
        [
          'Project ID', 'Project Name', 'Funder Code', 'Funder Name', 'SOF',
          'Location', 'Projected Start Date', 'Projected End Date', 'Department',
          'Center', 'Outreach / Target', 'Total Approved Budget', 'Currency', 'Active Status', 'Remarks',
        ],
        [
          'PRJ-99', 'Howrah Youth Hub', 'F1', 'Funder 1', 'CSR', 'Howrah',
          '2026-04-01', '2027-03-31', 'Ops', 'Howrah', 200, 500000, 'USD', 'Active', 'Imported project',
        ],
      ],
    },
  ]);

  const db = parseStockWorkbookToDatabase(buf, undefined, {
    databaseFolderId: STOCK_DATABASE_FOLDER_ID,
    spreadsheetId: STOCK_SPREADSHEET_ID,
  });
  assert.equal(db.items.length, 1);
  assert.equal(db.items[0].itemCode, 'MB-KIT');
  assert.equal(db.items[0].defaultRate, 950);
  assert.equal(db.projects.length, 1);
  assert.equal(db.projects[0].projectName, 'Howrah Youth Hub');
  assert.equal(db.projects[0].currency, 'USD');
  assert.equal(db.projects[0].remarks, 'Imported project');
});

test('parseStockWorkbookToDatabase links and updates Project Name from Project Master across Opening, Inwards, Outwards, and Documents', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Project ID', 'Project Name', 'Active Status'],
      ['PRJ-KOL-01', 'Kolkata Sports Academy Authoritative', 'Active'],
    ]),
    'Project Master',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Item ID', 'Item Code', 'Item Name', 'Category ID', 'Category Name', 'Unit', 'Minimum Stock Level', 'Reorder Level', 'Default Rate (INR)', 'Active Status', 'Remarks'],
      ['ITM-0001', 'FB-05', 'Football Size 5', 'CAT-0001', 'Sports Equipment', 'Nos', 5, 10, 450, 'Active', ''],
    ]),
    'Item Master',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Opening Entry ID', 'Opening Date', 'Project ID', 'Project Name', 'Item ID', 'Item Code', 'Item Name', 'Category Name', 'Item Quantity', 'Unit', 'Remarks', 'Entered By', 'Entry Timestamp'],
      ['OPN-0001', '2026-04-01', 'PRJ-KOL-01', 'Old Name', 'ITM-0001', 'FB-05', 'Football Size 5', 'Sports Equipment', 10, 'Nos', '', 'Admin', ''],
    ]),
    'Opening Stock',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Inward Entry ID', 'GRN Date', 'GRN No', 'PO No', 'PO Date', 'Project ID', 'Project Name', 'Vendor Name', 'Vendor Invoice No', 'Item ID', 'Item Code', 'Item Name', 'Category Name', 'Received Quantity', 'Unit', 'Unit Rate (INR)', 'GST Rate (%)', 'GST Amount (INR)', 'Line Amount (INR)', 'Receiving Location', 'Document Link', 'Posting Status', 'Entered By', 'Entry Timestamp', 'Remarks'],
      ['INW-0001', '2026-04-02', 'GRN/2026-27/0001', 'PO-1', '2026-04-01', 'PRJ-KOL-01', 'Legacy Project Title', 'Vendor', 'INV-1', 'ITM-0001', 'FB-05', 'Football Size 5', 'Sports Equipment', 5, 'Nos', 450, 0, 0, 2250, 'Store', '', 'Confirmed', 'Admin', '', ''],
    ]),
    'Inwards Stock',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Issue Number', 'Requisition No', 'Requisition Date', 'Project ID', 'Project Name', 'Issues To / Employee Name', 'Employee ID', 'Item ID', 'Item Code', 'Item Name', 'Category Name', 'Required Quantity', 'Issued Quantity', 'Unit', 'Issue Date / Dispatch Date', 'Approved By', 'Approval Status', 'Dispatch Status', 'Received Date', 'Document Link', 'Entered By', 'Entry Timestamp', 'Remarks'],
      ['ISS/2026-27/0001', 'REQ-1', '2026-04-03', 'PRJ-KOL-01', 'Outdated Outward Name', 'Riya Das', 'EMP-1', 'ITM-0001', 'FB-05', 'Football Size 5', 'Sports Equipment', 3, 3, 'Nos', '2026-04-03', 'Admin', 'Approved', 'Dispatched', '', '', 'Admin', '', ''],
    ]),
    'Outwards Stock',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Document ID', 'Document Type', 'Document Number', 'Document Date', 'Project ID', 'Project Name', 'Related Transaction ID', 'Original File Name', 'Google Drive File ID', 'Google Drive URL', 'Upload Date & Time', 'Uploaded By', 'Extraction Status', 'Review Status', 'Remarks'],
      ['DOC-0001', 'Purchase Order', 'PO-1', '2026-04-01', 'PRJ-KOL-01', 'Stale Doc Name', 'INW-0001', 'PO-1.pdf', 'DRV-1', '', '2026-04-01T10:00:00Z', 'Admin', 'Extracted', 'Pending Review', ''],
    ]),
    'Document Register',
  );

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const db = parseStockWorkbookToDatabase(buf);

  assert.equal(db.openingStock[0].projectName, 'Kolkata Sports Academy Authoritative');
  assert.equal(db.inwardsStock[0].projectName, 'Kolkata Sports Academy Authoritative');
  assert.equal(db.outwardsStock[0].projectName, 'Kolkata Sports Academy Authoritative');
  assert.equal(db.documents[0].projectName, 'Kolkata Sports Academy Authoritative');
  assert.equal(db.stockSummary?.[0].projectName, 'Kolkata Sports Academy Authoritative');
});

test('STOCK_REGISTER_16_SHEETS appends Variant Master and parses full 16-sheet variant workbook + Accepted/Rejected inward math', () => {
  assert.equal(STOCK_REGISTER_16_SHEETS.length, 16);
  assert.equal(STOCK_REGISTER_16_SHEETS[15], 'Variant Master');

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Item ID', 'Item Code', 'Item Name', 'Category ID', 'Category Name',
        'Unit', 'Minimum Stock Level', 'Reorder Level', 'Default Rate (INR)',
        'Active Status', 'Remarks', 'Variant Tracking (Yes/No)',
      ],
      ['ITM-0001', 'TSHIRT', 'Youth T-Shirt', 'CAT-0001', 'Apparel', 'Nos', 5, 10, 300, 'Active', '', 'Yes'],
    ]),
    'Item Master',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Project ID', 'Project Name', 'Active Status'],
      ['PRJ-KOL-01', 'Kolkata Hub', 'Active'],
    ]),
    'Project Master',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Variant ID', 'Item ID', 'Item Code', 'Item Name', 'Variant SKU',
        'Brand', 'Size', 'Color', 'Sleeve Type', 'Model / Specification',
        'Active Status', 'Remarks', 'Created By', 'Created Date',
      ],
      [
        'VAR-0001', 'ITM-0001', 'TSHIRT', 'Youth T-Shirt', 'TSHIRT-NIKE-M-BLUE-HS',
        'Nike', 'M', 'Blue', 'Half Sleeve', 'DryFit', 'Active', 'Standard', 'Admin', '2026-04-01',
      ],
      [
        'VAR-0002', 'ITM-0001', 'TSHIRT', 'Youth T-Shirt', 'TSHIRT-PUMA-L-RED-FS',
        'Puma', 'L', 'Red', 'Full Sleeve', 'Cotton', 'Active', '', 'Admin', '2026-04-01',
      ],
    ]),
    'Variant Master',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Opening Entry ID', 'Opening Date', 'Project ID', 'Project Name',
        'Item ID', 'Item Code', 'Item Name', 'Category Name',
        'Item Quantity', 'Unit', 'Remarks', 'Entered By', 'Entry Timestamp',
        'Variant ID', 'Variant SKU',
      ],
      [
        'OPN-0001', '2026-04-01', 'PRJ-KOL-01', 'Kolkata Hub',
        'ITM-0001', 'TSHIRT', 'Youth T-Shirt', 'Apparel',
        10, 'Nos', '', 'Admin', '2026-04-01T09:00:00Z',
        'VAR-0001', 'TSHIRT-NIKE-M-BLUE-HS',
      ],
      [
        'OPN-LEGACY', '2026-03-15', 'PRJ-KOL-01', 'Kolkata Hub',
        'ITM-0001', 'TSHIRT', 'Youth T-Shirt', 'Apparel',
        4, 'Nos', 'Pre-variant historical row', 'Admin', '2026-03-15T09:00:00Z',
        '', '',
      ],
    ]),
    'Opening Stock',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Inward Entry ID', 'GRN Date', 'GRN No', 'PO No', 'PO Date',
        'Project ID', 'Project Name', 'Vendor Name', 'Vendor Invoice No',
        'Item ID', 'Item Code', 'Item Name', 'Category Name',
        'Received Quantity', 'Unit', 'Unit Rate (INR)', 'GST Rate (%)',
        'GST Amount (INR)', 'Line Amount (INR)', 'Receiving Location',
        'Document Link', 'Posting Status', 'Entered By', 'Entry Timestamp', 'Remarks',
        'Variant ID', 'Variant SKU', 'Accepted Quantity', 'Rejected Quantity',
        'Ordered Quantity', 'Modified By', 'Modification Time',
      ],
      [
        'INW-0001', '2026-04-10', 'GRN/2026-27/0001', 'PO-1', '2026-04-01',
        'PRJ-KOL-01', 'Kolkata Hub', 'Vendor', 'INV-1',
        'ITM-0001', 'TSHIRT', 'Youth T-Shirt', 'Apparel',
        20, 'Nos', 300, 5, 225, 4725, 'Kolkata',
        '', 'Confirmed', 'Admin', '2026-04-10T10:00:00Z', '',
        'VAR-0001', 'TSHIRT-NIKE-M-BLUE-HS', 15, 5,
        25, 'Approver', '2026-04-10T11:00:00Z',
      ],
    ]),
    'Inwards Stock',
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [
        'Issue Number', 'Requisition No', 'Requisition Date', 'Project ID', 'Project Name',
        'Issues To / Employee Name', 'Employee ID', 'Item ID', 'Item Code', 'Item Name',
        'Category Name', 'Required Quantity', 'Issued Quantity', 'Unit',
        'Issue Date / Dispatch Date', 'Approved By', 'Approval Status', 'Dispatch Status',
        'Received Date', 'Document Link', 'Entered By', 'Entry Timestamp', 'Remarks',
        'Variant ID', 'Variant SKU', 'Modified By', 'Modification Time',
      ],
      [
        'ISS/2026-27/0001', 'REQ-01', '2026-04-12', 'PRJ-KOL-01', 'Kolkata Hub',
        'Riya Das', 'EMP-1', 'ITM-0001', 'TSHIRT', 'Youth T-Shirt',
        'Apparel', 5, 5, 'Nos', '2026-04-12', 'Admin', 'Approved', 'Dispatched',
        '2026-04-12', '', 'Admin', '2026-04-12T10:00:00Z', '',
        'VAR-0001', 'TSHIRT-NIKE-M-BLUE-HS', 'Approver', '2026-04-12T10:30:00Z',
      ],
    ]),
    'Outwards Stock',
  );

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const db = parseStockWorkbookToDatabase(buf);

  assert.equal(db.items[0].variantTracking, 'Yes');
  assert.equal(db.variants?.length, 2);
  assert.equal(db.variants?.[0].variantSku, 'TSHIRT-NIKE-M-BLUE-HS');
  assert.equal(db.inwardsStock[0].orderedQuantity, 25);
  assert.equal(db.inwardsStock[0].receivedQuantity, 20);
  assert.equal(db.inwardsStock[0].acceptedQuantity, 15);
  assert.equal(db.inwardsStock[0].rejectedQuantity, 5);
  assert.equal(db.inwardsStock[0].modifiedBy, 'Approver');
  assert.equal(db.outwardsStock[0].modifiedBy, 'Approver');

  // Historical un-varianted row preserves blank/undefined variantId (never auto-guessed)
  const legacyOpen = db.openingStock.find((o) => o.openingEntryId === 'OPN-LEGACY');
  assert.equal(legacyOpen?.variantId || '', '');

  // Segregated stock summary: VAR-0001 = 10 + 15 - 5 = 20; un-varianted legacy = 4
  const var1Summary = db.stockSummary?.find((s) => s.variantId === 'VAR-0001');
  const legacySummary = db.stockSummary?.find((s) => !s.variantId);
  assert.equal(var1Summary?.stockInHand, 20);
  assert.equal(var1Summary?.brand, 'Nike');
  assert.equal(var1Summary?.size, 'M');
  assert.equal(legacySummary?.stockInHand, 4);
});

