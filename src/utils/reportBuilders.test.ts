import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  ItemMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  VariantMaster,
} from '../types/inventory';
import { calculateConsolidatedStockSummary } from './interProjectTransfer';
import {
  REPORT_LIST,
  buildItemProjectStockSummary,
  buildProjectItemVariantStockSummary,
  buildStockReportData,
  computeTotalsRow,
  extractTransferTokens,
  flattenGroupedSectionsForExport,
  getStockSummaryStatus,
  groupRowsByCategory,
  type BuiltStockReport,
  type ReportKey,
} from './reportBuilders';
import { sanitizeExcelCell, sanitizeExcelSheetName } from './excelAndPdf';
import { buildProjectItemStockLedger } from './stockEngine';

const projects: ProjectMaster[] = [
  {
    projectId: 'PR-A',
    projectName: 'Project Alpha',
    funderCode: 'F1',
    funderName: 'Funder 1',
    sof: 'SOF1',
    location: 'Kolkata',
    projectedStartDate: '2026-01-01',
    projectedEndDate: '2026-12-31',
    department: 'Youth',
    center: 'C1',
    outreachTarget: 100,
    totalApprovedBudget: 100000,
    currency: 'INR',
    activeStatus: 'Active',
    remarks: '',
  },
  {
    projectId: 'PR-B',
    projectName: 'Project Beta',
    funderCode: 'F2',
    funderName: 'Funder 2',
    sof: 'SOF2',
    location: 'Mumbai',
    projectedStartDate: '2026-01-01',
    projectedEndDate: '2026-12-31',
    department: 'Youth',
    center: 'C2',
    outreachTarget: 100,
    totalApprovedBudget: 100000,
    currency: 'INR',
    activeStatus: 'Active',
    remarks: '',
  },
  {
    projectId: 'PR-C',
    projectName: 'Project Gamma',
    funderCode: 'F3',
    funderName: 'Funder 3',
    sof: 'SOF3',
    location: 'Delhi',
    projectedStartDate: '2026-01-01',
    projectedEndDate: '2026-12-31',
    department: 'Youth',
    center: 'C3',
    outreachTarget: 100,
    totalApprovedBudget: 100000,
    currency: 'INR',
    activeStatus: 'Active',
    remarks: '',
  },
];

const items: ItemMaster[] = [
  {
    itemId: 'ITM-FB',
    itemCode: 'FB-01',
    itemName: 'Football',
    categoryId: 'CAT-1',
    categoryName: 'Sports',
    unit: 'Nos',
    minStockLevel: 5,
    reorderLevel: 10,
    defaultRate: 500,
    activeStatus: 'Active',
    remarks: '',
    variantTracking: 'No',
  },
  {
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    categoryId: 'CAT-2',
    categoryName: 'Apparel',
    unit: 'Pcs',
    minStockLevel: 3,
    reorderLevel: 6,
    defaultRate: 250,
    activeStatus: 'Active',
    remarks: '',
    variantTracking: 'Yes',
  },
];

const variants: VariantMaster[] = [
  {
    variantId: 'VAR-M',
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    variantSku: 'TS-01-NIKE-M-RED',
    brand: 'Nike',
    size: 'M',
    color: 'Red',
    sleeveType: 'Half Sleeve',
    modelSpec: '',
    activeStatus: 'Active',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  },
  {
    variantId: 'VAR-L',
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    variantSku: 'TS-01-PUMA-L-BLUE',
    brand: 'Puma',
    size: 'L',
    color: 'Blue',
    sleeveType: 'Full Sleeve',
    modelSpec: '',
    activeStatus: 'Active',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  },
];

const openingStock: OpeningStockEntry[] = [
  {
    openingEntryId: 'OPN-0001',
    openingDate: '2026-04-01',
    projectId: 'PR-A',
    projectName: 'Project Alpha',
    itemId: 'ITM-FB',
    itemCode: 'FB-01',
    itemName: 'Football',
    categoryName: 'Sports',
    itemQuantity: 50,
    unit: 'Nos',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T09:00:00Z',
  },
  {
    openingEntryId: 'OPN-0002',
    openingDate: '2026-04-01',
    projectId: 'PR-A',
    projectName: 'Project Alpha',
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    categoryName: 'Apparel',
    variantId: 'VAR-M',
    variantSku: 'TS-01-NIKE-M-RED',
    itemQuantity: 20,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T09:00:00Z',
  },
  {
    openingEntryId: 'OPN-0003',
    openingDate: '2026-04-01',
    projectId: 'PR-A',
    projectName: 'Project Alpha',
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    categoryName: 'Apparel',
    variantId: 'VAR-L',
    variantSku: 'TS-01-PUMA-L-BLUE',
    itemQuantity: 10,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T09:00:00Z',
  },
];

const inwardsStock: InwardStockEntry[] = [
  {
    inwardEntryId: 'INW-0001',
    grnDate: '2026-04-02',
    grnNo: 'GRN/2026-27/0001',
    poNo: 'PO-100',
    poDate: '2026-03-28',
    projectId: 'PR-A',
    projectName: 'Project Alpha',
    vendorName: 'Khel Stores',
    vendorInvoiceNo: 'INV-1',
    itemId: 'ITM-FB',
    itemCode: 'FB-01',
    itemName: 'Football',
    categoryName: 'Sports',
    orderedQuantity: 30,
    receivedQuantity: 30,
    acceptedQuantity: 20,
    rejectedQuantity: 10,
    unit: 'Nos',
    unitRate: 500,
    gstRate: 0,
    gstAmount: 0,
    lineAmount: 10000,
    receivingLocation: 'C1',
    documentLink: '',
    postingStatus: 'Confirmed',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-02T10:00:00Z',
    remarks: '',
  },
  {
    inwardEntryId: 'INW-0002',
    grnDate: '2026-04-02',
    grnNo: 'GRN/2026-27/0002',
    poNo: 'PO-101',
    poDate: '2026-03-28',
    projectId: 'PR-A',
    projectName: 'Project Alpha',
    vendorName: 'Apparel Co',
    vendorInvoiceNo: 'INV-2',
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    categoryName: 'Apparel',
    variantId: 'VAR-M',
    variantSku: 'TS-01-NIKE-M-RED',
    orderedQuantity: 10,
    receivedQuantity: 10,
    acceptedQuantity: 10,
    rejectedQuantity: 0,
    unit: 'Pcs',
    unitRate: 250,
    gstRate: 0,
    gstAmount: 0,
    lineAmount: 2500,
    receivingLocation: 'C1',
    documentLink: '',
    postingStatus: 'Confirmed',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-02T10:30:00Z',
    remarks: '',
  },
];

const outwardsStock: OutwardStockEntry[] = [
  {
    issueNumber: 'ISS/2026-27/0001',
    requisitionNo: 'REQ-1',
    requisitionDate: '2026-04-01',
    projectId: 'PR-B',
    projectName: 'Project Beta',
    employeeName: 'Asha',
    employeeId: 'EMP-1',
    itemId: 'ITM-FB',
    itemCode: 'FB-01',
    itemName: 'Football',
    categoryName: 'Sports',
    requiredQuantity: 12,
    issuedQuantity: 12,
    unit: 'Nos',
    dispatchDate: '2026-04-09',
    approvedBy: 'Admin',
    approvalStatus: 'Approved',
    dispatchStatus: 'Dispatched',
    receivedDate: '2026-04-09',
    documentLink: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-09T11:00:00Z',
    remarks: 'Fulfilled from transfer',
  },
  {
    issueNumber: 'ISS/2026-27/0002',
    requisitionNo: 'REQ-2',
    requisitionDate: '2026-04-03',
    projectId: 'PR-A',
    projectName: 'Project Alpha',
    employeeName: 'Ravi',
    employeeId: 'EMP-2',
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    categoryName: 'Apparel',
    variantId: 'VAR-M',
    variantSku: 'TS-01-NIKE-M-RED',
    requiredQuantity: 5,
    issuedQuantity: 5,
    unit: 'Pcs',
    dispatchDate: '2026-04-03',
    approvedBy: 'Admin',
    approvalStatus: 'Approved',
    dispatchStatus: 'Dispatched',
    receivedDate: '2026-04-03',
    documentLink: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-03T11:00:00Z',
    remarks: '',
  },
];

const interProjectTransfers: InterProjectTransferEntry[] = [
  {
    transferNumber: 'TRF/2026-27/0001',
    transferDate: '2026-04-01',
    sourceProjectId: 'PR-A',
    sourceProjectName: 'Project Alpha',
    destinationProjectId: 'PR-B',
    destinationProjectName: 'Project Beta',
    itemId: 'ITM-FB',
    itemCode: 'FB-01',
    itemName: 'Football',
    categoryName: 'Sports',
    sourceAvailableQty: 50,
    transferQuantity: 15,
    unit: 'Nos',
    status: 'Received / Completed',
    approvedBy: 'Approver',
    approvalDate: '2026-04-01',
    dispatchedBy: 'Ravi',
    dispatchDate: '2026-04-02',
    receivedBy: 'Asha',
    receivedDate: '2026-04-08',
    documentLink: '',
    remarks: 'Auto-transfer for REQ-1',
    relatedIssueNumber: 'ISS/2026-27/0001',
    createdBy: 'Admin',
    createdAt: '2026-04-01T12:00:00Z',
    sheetSyncStatus: 'synced',
  },
  {
    transferNumber: 'TRF/2026-27/0002',
    transferDate: '2026-04-05',
    sourceProjectId: 'PR-A',
    sourceProjectName: 'Project Alpha',
    destinationProjectId: 'PR-C',
    destinationProjectName: 'Project Gamma',
    itemId: 'ITM-FB',
    itemCode: 'FB-01',
    itemName: 'Football',
    categoryName: 'Sports',
    sourceAvailableQty: 55,
    transferQuantity: 10,
    unit: 'Nos',
    status: 'Dispatched / In Transit',
    approvedBy: 'Approver',
    approvalDate: '2026-04-05',
    dispatchedBy: 'Ravi',
    dispatchDate: '2026-04-06',
    receivedBy: 'Meera',
    receivedDate: '',
    documentLink: '',
    remarks: 'In transit to Delhi',
    createdBy: 'Admin',
    createdAt: '2026-04-05T12:00:00Z',
    sheetSyncStatus: 'synced',
  },
  {
    transferNumber: 'TRF/2026-27/0003',
    transferDate: '2026-04-03',
    sourceProjectId: 'PR-B',
    sourceProjectName: 'Project Beta',
    destinationProjectId: 'PR-C',
    destinationProjectName: 'Project Gamma',
    itemId: 'ITM-FB',
    itemCode: 'FB-01',
    itemName: 'Football',
    categoryName: 'Sports',
    sourceAvailableQty: 0,
    transferQuantity: 4,
    unit: 'Nos',
    status: 'Rejected',
    approvedBy: '',
    approvalDate: '',
    dispatchedBy: '',
    dispatchDate: '',
    receivedBy: '',
    receivedDate: '',
    documentLink: '',
    remarks: 'Duplicate request',
    createdBy: 'Admin',
    createdAt: '2026-04-03T12:00:00Z',
    sheetSyncStatus: 'synced',
  },
  {
    transferNumber: 'TRF/2026-27/0004',
    transferDate: '2026-04-03',
    sourceProjectId: 'PR-A',
    sourceProjectName: 'Project Alpha',
    destinationProjectId: 'PR-B',
    destinationProjectName: 'Project Beta',
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    categoryName: 'Apparel',
    variantId: 'VAR-M',
    variantSku: 'TS-01-NIKE-M-RED',
    sourceAvailableQty: 25,
    transferQuantity: 8,
    unit: 'Pcs',
    status: 'Received / Completed',
    approvedBy: 'Approver',
    approvalDate: '2026-04-03',
    dispatchedBy: 'Ravi',
    dispatchDate: '2026-04-04',
    receivedBy: 'Asha',
    receivedDate: '2026-04-07',
    documentLink: '',
    remarks: 'Variant move',
    createdBy: 'Admin',
    createdAt: '2026-04-03T12:00:00Z',
    sheetSyncStatus: 'synced',
  },
];

const db = {
  items,
  variants,
  projects,
  openingStock,
  inwardsStock,
  outwardsStock,
  interProjectTransfers,
};

function col(rep: BuiltStockReport, name: string): number {
  const idx = rep.columns.indexOf(name);
  assert.ok(idx >= 0, `Expected column "${name}" in ${rep.key}; got [${rep.columns.join(', ')}]`);
  return idx;
}

function num(row: Array<string | number>, idx: number): number {
  const v = row[idx];
  assert.equal(typeof v, 'number', `Expected number at col ${idx}, got ${JSON.stringify(v)}`);
  return v as number;
}

test('REPORT_LIST retains all 28 original reports verbatim and appends reports 29-32', () => {
  assert.equal(REPORT_LIST.length, 32);
  const expectedFirst28: Array<[ReportKey, string]> = [
    ['category-stock', '1. Category-wise Stock in Hand'],
    ['item-stock', '2. Item-wise Stock in Hand'],
    ['project-stock', '3. Project-wise Stock in Hand'],
    ['inward-register', '4. Project-wise Inward Register'],
    ['outward-register', '5. Project-wise Outward Register'],
    ['po-grn', '6. PO-wise GRN Report'],
    ['employee-issue', '7. Employee-wise Material Issue'],
    ['date-movement', '8. Date-wise Stock Movement'],
    ['low-stock', '9. Low Stock Report'],
    ['out-of-stock', '10. Out of Stock Report'],
    ['project-consumption', '11. Project-wise Consumption Report'],
    ['item-history', '12. Item Transaction History'],
    ['pending-requisitions', '13. Pending Requisition Report'],
    ['cancelled-reversed', '14. Cancelled / Reversed Transactions'],
    ['project-variant-stock', '15. Project-wise Variant Stock'],
    ['item-size-stock', '16. Item-wise Size Stock'],
    ['brand-stock', '17. Brand-wise Stock'],
    ['color-stock', '18. Color-wise Stock'],
    ['variant-grn', '19. Variant-wise GRN Report'],
    ['variant-dispatch', '20. Variant-wise Dispatch Report'],
    ['size-distribution', '21. Size-wise Distribution'],
    ['low-stock-variant', '22. Low Stock / Reorder by Variant'],
    ['project-transfers', '23. Project-wise Stock Transfer Report'],
    ['source-transfers', '24. Source Project Transfer Report'],
    ['destination-receipts', '25. Destination Project Receipt Report'],
    ['pending-transfers', '26. Pending Transfers Report'],
    ['in-transit-stock', '27. In-Transit Stock Report'],
    ['item-variant-transfer-history', '28. Item and Variant-wise Transfer History'],
  ];
  for (let i = 0; i < expectedFirst28.length; i += 1) {
    assert.equal(REPORT_LIST[i].key, expectedFirst28[i][0]);
    assert.equal(REPORT_LIST[i].title, expectedFirst28[i][1]);
  }
  assert.equal(REPORT_LIST[28].key, 'stock-summary');
  assert.equal(REPORT_LIST[29].key, 'item-consumption');
  assert.equal(REPORT_LIST[30].key, 'stock-ledger');
  assert.equal(REPORT_LIST[31].key, 'location-stock');
  assert.equal(buildStockReportData(db, 'stock-ledger').preserveRowOrder, true);
});

test('Closing = Opening + Inward + TransferIn - Outward - TransferOut across all balance reports', () => {
  const balanceSpecs: Array<{
    key: ReportKey;
    open: string;
    inw: string;
    tIn: string;
    out: string;
    tOut: string;
    close: string;
  }> = [
    {
      key: 'category-stock',
      open: 'Opening Qty',
      inw: 'Regular Inward',
      tIn: 'Transfer In',
      out: 'Regular Outward',
      tOut: 'Transfer Out',
      close: 'Closing Stock',
    },
    {
      key: 'item-stock',
      open: 'Opening Stock',
      inw: 'Regular Inward',
      tIn: 'Transfer In',
      out: 'Regular Outward',
      tOut: 'Transfer Out',
      close: 'Stock in Hand',
    },
    {
      key: 'project-stock',
      open: 'Opening Stock',
      inw: 'Regular Inward',
      tIn: 'Transfer In',
      out: 'Regular Outward',
      tOut: 'Transfer Out',
      close: 'Stock in Hand',
    },
    {
      key: 'project-variant-stock',
      open: 'Opening Stock',
      inw: 'Inward (Accepted)',
      tIn: 'Transfer In',
      out: 'Outward Qty',
      tOut: 'Transfer Out',
      close: 'Available Stock',
    },
    {
      key: 'item-size-stock',
      open: 'Opening Qty',
      inw: 'Regular Inward',
      tIn: 'Transfer In',
      out: 'Regular Outward',
      tOut: 'Transfer Out',
      close: 'Available Stock',
    },
    {
      key: 'brand-stock',
      open: 'Opening Qty',
      inw: 'Regular Inward',
      tIn: 'Transfer In',
      out: 'Regular Outward',
      tOut: 'Transfer Out',
      close: 'Available Stock',
    },
    {
      key: 'color-stock',
      open: 'Opening Qty',
      inw: 'Regular Inward',
      tIn: 'Transfer In',
      out: 'Regular Outward',
      tOut: 'Transfer Out',
      close: 'Available Stock',
    },
  ];

  for (const spec of balanceSpecs) {
    for (const projectId of [undefined, 'PR-A', 'PR-B', 'PR-C']) {
      const rep = buildStockReportData(db, spec.key, { projectId });
      for (const r of rep.rows) {
        const expected =
          num(r, col(rep, spec.open)) +
          num(r, col(rep, spec.inw)) +
          num(r, col(rep, spec.tIn)) -
          num(r, col(rep, spec.out)) -
          num(r, col(rep, spec.tOut));
        assert.equal(
          num(r, col(rep, spec.close)),
          expected,
          `${spec.key} (project=${projectId || 'ALL'}) row ${JSON.stringify(r)}`,
        );
      }
    }
  }

  // Verify exact full-timeline football balances per project & org-wide reconciliation
  const projStock = buildStockReportData(db, 'project-stock');
  const findFb = (pid: string) =>
    projStock.rows.find(
      (r) => r[col(projStock, 'Project ID')] === pid && r[col(projStock, 'Item Code')] === 'FB-01',
    )!;
  assert.equal(findFb('PR-A')[col(projStock, 'Stock in Hand')], 45);
  assert.equal(findFb('PR-A')[col(projStock, 'In-Transit Out')], 10);
  assert.equal(findFb('PR-A')[col(projStock, 'In-Transit In')], 0);
  assert.equal(findFb('PR-B')[col(projStock, 'Transfer In')], 15);
  assert.equal(findFb('PR-B')[col(projStock, 'Stock in Hand')], 3);
  assert.equal(findFb('PR-C')[col(projStock, 'In-Transit In')], 10);
  assert.equal(findFb('PR-C')[col(projStock, 'Stock in Hand')], 0);

  const ledger = buildProjectItemStockLedger(db);
  const consolidated = calculateConsolidatedStockSummary(ledger, interProjectTransfers);
  assert.equal(consolidated.totalOpeningQty, 80);
  assert.equal(consolidated.totalInwardQty, 30);
  assert.equal(consolidated.totalOutwardQty, 17);
  assert.equal(consolidated.totalOnHandQty, 83);
  assert.equal(consolidated.totalInTransitQty, 10);
  assert.equal(consolidated.totalConsolidatedQty, 93);
  assert.equal(consolidated.isBalanced, true);
});

test('zero double-counting across outward, inward spend, and consumption reports', () => {
  // Outward register links TRF/2026-27/0001 without doubling Issued Qty
  const outRep = buildStockReportData(db, 'outward-register');
  const iss1 = outRep.rows.find((r) => r[col(outRep, 'Issue No')] === 'ISS/2026-27/0001')!;
  assert.equal(iss1[col(outRep, 'Issued Qty')], 12);
  assert.equal(iss1[col(outRep, 'Linked Transfer(s)')], 'TRF/2026-27/0001');
  const outTotals = computeTotalsRow(outRep.columns, outRep.rows, outRep.sumColIndices)!;
  assert.equal(outTotals[col(outRep, 'Issued Qty')], 17);

  // Inward register includes received transfer-in rows by default with '-' Line Amount (vendor spend unchanged)
  const inwWith = buildStockReportData(db, 'inward-register', { includeTransferIn: true });
  const inwWithout = buildStockReportData(db, 'inward-register', { includeTransferIn: false });
  const amtCol = col(inwWith, 'Line Amount (₹)');
  assert.equal(inwWith.rows.length, 4); // 2 GRNs + 2 completed transfers
  assert.equal(inwWithout.rows.length, 2);
  const trfRow = inwWith.rows.find((r) => r[col(inwWith, 'GRN / Ref No')] === 'TRF/2026-27/0001')!;
  assert.equal(trfRow[amtCol], '-');
  const totalsWith = computeTotalsRow(inwWith.columns, inwWith.rows, inwWith.sumColIndices)!;
  const totalsWithout = computeTotalsRow(
    inwWithout.columns,
    inwWithout.rows,
    inwWithout.sumColIndices,
  )!;
  assert.equal(totalsWith[amtCol], 12500);
  assert.equal(totalsWithout[amtCol], 12500);

  // Project consumption excludes transfers from Total Consumed / Issued
  const projCons = buildStockReportData(db, 'project-consumption');
  const rowA = projCons.rows.find((r) => r[col(projCons, 'Project ID')] === 'PR-A')!;
  const rowB = projCons.rows.find((r) => r[col(projCons, 'Project ID')] === 'PR-B')!;
  assert.equal(rowA[col(projCons, 'Total Consumed / Issued')], 5); // only ISS/0002, not 33 transferred out
  assert.equal(rowB[col(projCons, 'Total Consumed / Issued')], 12); // only ISS/0001
  assert.equal(rowB[col(projCons, 'Transfer In')], 23); // 15 FB + 8 TS

  // Item consumption excludes transfers from Regular Consumed / Issued
  const itemCons = buildStockReportData(db, 'item-consumption');
  const fbCons = itemCons.rows.find((r) => r[col(itemCons, 'Item Code')] === 'FB-01')!;
  assert.equal(fbCons[col(itemCons, 'Regular Consumed / Issued')], 12);
  assert.equal(fbCons[col(itemCons, 'In-Transit Qty')], 10);
});

test('historical dateTo=2026-04-05 reflects mid-transit transfers, daysInTransit, and stays balanced', () => {
  const dateTo = '2026-04-05';
  const projRep = buildStockReportData(db, 'project-stock', { dateTo });
  const find = (pid: string, code: string, vid = '-') =>
    projRep.rows.find(
      (r) =>
        r[col(projRep, 'Project ID')] === pid &&
        r[col(projRep, 'Item Code')] === code &&
        r[col(projRep, 'Variant ID')] === vid,
    );

  // TRF/0001 (04-02 -> 04-08, qty 15) is in transit; TRF/0002 (dispatched 04-06) has not happened yet
  assert.equal(find('PR-A', 'FB-01')?.[col(projRep, 'Transfer Out')], 15);
  assert.equal(find('PR-A', 'FB-01')?.[col(projRep, 'In-Transit Out')], 15);
  assert.equal(find('PR-A', 'FB-01')?.[col(projRep, 'Stock in Hand')], 55);
  assert.equal(find('PR-B', 'FB-01')?.[col(projRep, 'Transfer In')], 0);
  assert.equal(find('PR-B', 'FB-01')?.[col(projRep, 'In-Transit In')], 15);
  assert.equal(find('PR-B', 'FB-01')?.[col(projRep, 'Stock in Hand')], 0);
  assert.equal(find('PR-C', 'FB-01'), undefined);

  // TRF/0004 (VAR-M, 04-04 -> 04-07, qty 8) is in transit
  assert.equal(find('PR-B', 'TS-01', 'VAR-M')?.[col(projRep, 'In-Transit In')], 8);
  assert.equal(find('PR-B', 'TS-01', 'VAR-M')?.[col(projRep, 'Stock in Hand')], 0);

  // Consolidated Stock Summary reflects the exact same dateTo totals across 8 columns
  const sum = buildStockReportData(db, 'stock-summary', { dateTo });
  assert.deepEqual(sum.columns, [
    'Sl. No.',
    'Item Code',
    'Item Name',
    'Opening Stock',
    'Inward Qty',
    'Outward Qty',
    'Available Stock',
    'Status',
  ]);
  assert.deepEqual(sum.sumColIndices, [3, 4, 5, 6]);
  assert.equal(sum.grandTotalRow?.[3], 80); // Opening Stock
  assert.equal(sum.grandTotalRow?.[6], 82); // Available Stock

  // In-transit report lists TRF/0001 (3 days) & TRF/0004 (1 day), not TRF/0002
  const transitRep = buildStockReportData(db, 'in-transit-stock', { dateTo });
  assert.equal(transitRep.rows.length, 2);
  const t1 = transitRep.rows.find(
    (r) => r[col(transitRep, 'Transfer Number')] === 'TRF/2026-27/0001',
  )!;
  const t4 = transitRep.rows.find(
    (r) => r[col(transitRep, 'Transfer Number')] === 'TRF/2026-27/0004',
  )!;
  assert.equal(t1[col(transitRep, 'Days in Transit')], 3);
  assert.equal(t4[col(transitRep, 'Days in Transit')], 1);

  const ledger = buildProjectItemStockLedger(db, { dateTo });
  const consolidated = calculateConsolidatedStockSummary(ledger, interProjectTransfers, { dateTo });
  assert.equal(consolidated.totalOnHandQty, 82);
  assert.equal(consolidated.totalInTransitQty, 23);
  assert.equal(consolidated.totalConsolidatedQty, 105);
  assert.equal(consolidated.isBalanced, true);
});

test('stock-ledger running balance matches closing stock with and without dateFrom/dateTo', () => {
  const assertMatches = (opts: { dateFrom?: string; dateTo?: string; expectBf?: boolean }) => {
    const rep = buildStockReportData(db, 'stock-ledger', opts);
    const ledger = buildProjectItemStockLedger(db, opts.dateTo ? { dateTo: opts.dateTo } : {});
    if (opts.expectBf) {
      assert.ok(
        rep.rows.some((r) => String(r[col(rep, 'Reference No')]).includes('OPENING-BF')),
        'Expected Balance B/F row when dateFrom is set',
      );
    }
    const lastByKey = new Map<string, number>();
    for (const r of rep.rows) {
      const projLabel = String(r[col(rep, 'Project')]);
      const pid = projLabel.split(' — ')[0];
      const code = String(r[col(rep, 'Item Code')]);
      const vid = String(r[col(rep, 'Variant ID')]);
      lastByKey.set(`${pid}|${code}|${vid}`, num(r, col(rep, 'Running Balance')));
    }
    for (const entry of ledger) {
      const key = `${entry.projectId}|${entry.itemCode}|${entry.variantId || '-'}`;
      if (lastByKey.has(key)) {
        assert.equal(lastByKey.get(key), entry.closingStock, `ledger mismatch for ${key}`);
      }
    }
  };

  assertMatches({});
  assertMatches({ dateTo: '2026-04-05' });
  assertMatches({ dateFrom: '2026-04-05', expectBf: true });
});

test('traceability columns, rejected transfer reporting, token extraction, and Excel sanitization', () => {
  const srcRep = buildStockReportData(db, 'source-transfers');
  for (const h of [
    'Transfer Number',
    'Original Issue No',
    'Transfer Date',
    'Dispatch Date',
    'Received Date',
    'Source Project',
    'Destination Project',
    'Status',
  ]) {
    col(srcRep, h);
  }
  const t1 = srcRep.rows.find((r) => r[col(srcRep, 'Transfer Number')] === 'TRF/2026-27/0001')!;
  assert.equal(t1[col(srcRep, 'Original Issue No')], 'ISS/2026-27/0001');

  const cancelled = buildStockReportData(db, 'cancelled-reversed');
  assert.ok(
    cancelled.rows.some((r) => r[col(cancelled, 'Ref No')] === 'TRF/2026-27/0003'),
    'Rejected transfer should appear in cancelled-reversed report',
  );

  // Token extraction splits known transfer numbers cleanly and ignores unknown ones
  const known = new Set(['TRF/2026-27/0001', 'TRF/2026-27/0002']);
  const tokens = extractTransferTokens('TRF/2026-27/0001, TRF/2026-27/9999, TRF/2026-27/0002', known);
  assert.deepEqual(tokens, [
    { text: 'TRF/2026-27/0001', transferNumber: 'TRF/2026-27/0001' },
    { text: ', TRF/2026-27/9999, ' },
    { text: 'TRF/2026-27/0002', transferNumber: 'TRF/2026-27/0002' },
  ]);

  // Excel sheet-name and formula sanitization
  const sheet = sanitizeExcelSheetName('14. Cancelled / Reversed Transactions [FY:26-27]?*');
  assert.ok(sheet.length <= 31);
  assert.equal(/[:\\/?*[\]]/.test(sheet), false);
  assert.equal(sanitizeExcelSheetName('   ', 'Fallback'), 'Fallback');

  assert.equal(sanitizeExcelCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(sanitizeExcelCell('+1+1'), "'+1+1");
  assert.equal(sanitizeExcelCell('-cmd'), "'-cmd");
  assert.equal(sanitizeExcelCell('@evil'), "'@evil");
  assert.equal(sanitizeExcelCell('\ttab'), "'\ttab");
  assert.equal(sanitizeExcelCell('\rcr'), "'\rcr");
  assert.equal(sanitizeExcelCell('-'), '-');
  assert.equal(sanitizeExcelCell('—'), '—');
  assert.equal(sanitizeExcelCell(42.5), 42.5);
  assert.equal(sanitizeExcelCell(-7), -7);
});

test('stock-summary groups by category, deduplicates by item ID/code, computes exact subtotals & grand total, and supports FY filter', () => {
  // Verify exact columns, no duplicate Item Codes within same category, and exact math across all filters
  for (const opts of [
    {},
    { projectId: 'PR-A' },
    { projectId: 'PR-B' },
    { financialYear: '2026-27' },
    { financialYear: '2025-26' },
    { categoryName: 'Sports' },
    { dateFrom: '2026-04-01', dateTo: '2026-04-05' },
  ]) {
    const rep = buildStockReportData(db, 'stock-summary', opts);
    assert.equal(rep.groupedByCategory, true);
    assert.deepEqual(rep.columns, [
      'Sl. No.',
      'Item Code',
      'Item Name',
      'Opening Stock',
      'Inward Qty',
      'Outward Qty',
      'Available Stock',
      'Status',
    ]);
    const sections = rep.groupedSections || [];
    let grandOpen = 0;
    let grandIn = 0;
    let grandOut = 0;
    let grandAvail = 0;

    for (const sec of sections) {
      const seenCodes = new Set<string>();
      let subOpen = 0;
      let subIn = 0;
      let subOut = 0;
      let subAvail = 0;

      sec.rows.forEach((r, idx) => {
        assert.equal(r[0], idx + 1, 'Sl. No. should be sequential inside each category');
        const code = String(r[1]);
        assert.equal(seenCodes.has(code), false, `Duplicate item ${code} in ${sec.categoryName}`);
        seenCodes.add(code);

        const open = Number(r[3]);
        const inw = Number(r[4]);
        const out = Number(r[5]);
        const avail = Number(r[6]);
        assert.equal(avail, Number((open + inw - out).toFixed(4)));
        subOpen += open;
        subIn += inw;
        subOut += out;
        subAvail += avail;
      });

      assert.equal(sec.subtotalRow[3], Number(subOpen.toFixed(4)));
      assert.equal(sec.subtotalRow[4], Number(subIn.toFixed(4)));
      assert.equal(sec.subtotalRow[5], Number(subOut.toFixed(4)));
      assert.equal(sec.subtotalRow[6], Number(subAvail.toFixed(4)));

      grandOpen += subOpen;
      grandIn += subIn;
      grandOut += subOut;
      grandAvail += subAvail;
    }

    if (sections.length === 0) {
      assert.equal(rep.grandTotalRow, null);
    } else {
      assert.equal(rep.grandTotalRow?.[3], Number(grandOpen.toFixed(4)));
      assert.equal(rep.grandTotalRow?.[4], Number(grandIn.toFixed(4)));
      assert.equal(rep.grandTotalRow?.[5], Number(grandOut.toFixed(4)));
      assert.equal(rep.grandTotalRow?.[6], Number(grandAvail.toFixed(4)));
    }
  }

  // Distinct items sharing the exact same Item Name must NOT collapse together
  const dupNameDb = {
    ...db,
    items: [
      ...db.items,
      {
        ...db.items[0],
        itemId: 'IT-FB-2',
        itemCode: 'FB-02',
        itemName: db.items[0].itemName, // identical name to IT-FB
      },
    ],
    openingStock: [
      ...db.openingStock,
      {
        ...db.openingStock[0],
        openingId: 'OP-DUP-1',
        itemId: 'IT-FB-2',
        itemCode: 'FB-02',
        itemName: db.items[0].itemName,
        itemQuantity: 11,
      },
    ],
  };
  const dupRep = buildStockReportData(dupNameDb, 'stock-summary', { categoryName: 'Sports' });
  const sportsSec = (dupRep.groupedSections || []).find((s) => s.categoryName === 'Sports')!;
  assert.equal(sportsSec.rows.length, 2, 'Two items with same name but different ID/code stay distinct');
  assert.deepEqual(
    sportsSec.rows.map((r) => r[1]).sort(),
    ['FB-01', 'FB-02'],
  );

  // Flattened export metadata matches group headers + item rows + subtotal rows + Grand Total
  const flat = flattenGroupedSectionsForExport(
    dupRep.columns,
    dupRep.groupedSections || [],
    dupRep.grandTotalRow || null,
  );
  assert.deepEqual(flat.rowMeta, ['group', 'data', 'data', 'subtotal']);
  assert.equal(String(flat.rows[0][0]).startsWith('Category: Sports'), true);
  assert.equal(String(flat.totalsRow?.[2]).startsWith('Grand Total'), true);

  // Sorting within category preserves subtotals and renumbers Sl. No.
  const sortedView = groupRowsByCategory(
    dupRep.columns,
    dupRep.rows,
    dupRep.rowCategories || [],
    dupRep.sumColIndices,
    { sortCol: 3, sortAsc: true, userSorted: true },
  );
  assert.equal(sortedView.sections[0].rows[0][1], 'FB-02');
  assert.equal(sortedView.sections[0].rows[0][0], 1);
  assert.equal(sortedView.sections[0].rows[1][0], 2);
});

test('stock-summary Status column logic and Status filter work accurately with existing filters', () => {
  // Exact boundary rules: 0 -> Out of Stock, < min -> Low Stock, >= min -> In Stock
  assert.equal(getStockSummaryStatus(0, 0), 'Out of Stock');
  assert.equal(getStockSummaryStatus(0, 10), 'Out of Stock');
  assert.equal(getStockSummaryStatus(-2, 5), 'Out of Stock');
  assert.equal(getStockSummaryStatus(9, 10), 'Low Stock');
  assert.equal(getStockSummaryStatus(10, 10), 'In Stock');
  assert.equal(getStockSummaryStatus(11, 10), 'In Stock');
  assert.equal(getStockSummaryStatus(1, 0), 'In Stock');

  // Build dataset with one In Stock, one Low Stock, and one Out of Stock item
  const statusDb = {
    ...db,
    items: [
      { ...db.items[0], itemId: 'IT-IN', itemCode: 'S-IN', itemName: 'Item In Stock', categoryName: 'Sports', minStockLevel: 10 },
      { ...db.items[0], itemId: 'IT-LOW', itemCode: 'S-LOW', itemName: 'Item Low Stock', categoryName: 'Sports', minStockLevel: 10 },
      { ...db.items[0], itemId: 'IT-OUT', itemCode: 'S-OUT', itemName: 'Item Out Stock', categoryName: 'Stationery', minStockLevel: 5 },
    ],
    openingStock: [
      { ...db.openingStock[0], openingId: 'OP-S1', itemId: 'IT-IN', itemCode: 'S-IN', itemName: 'Item In Stock', categoryName: 'Sports', itemQuantity: 10 },
      { ...db.openingStock[0], openingId: 'OP-S2', itemId: 'IT-LOW', itemCode: 'S-LOW', itemName: 'Item Low Stock', categoryName: 'Sports', itemQuantity: 4 },
      { ...db.openingStock[0], openingId: 'OP-S3', itemId: 'IT-OUT', itemCode: 'S-OUT', itemName: 'Item Out Stock', categoryName: 'Stationery', itemQuantity: 5 },
    ],
    inwardsStock: [],
    outwardsStock: [
      {
        ...db.outwardsStock[0],
        outwardId: 'OUT-S3',
        itemId: 'IT-OUT',
        itemCode: 'S-OUT',
        itemName: 'Item Out Stock',
        categoryName: 'Stationery',
        issuedQuantity: 5,
        dispatchStatus: 'Dispatched' as const,
        approvalStatus: 'Approved' as const,
      },
    ],
    interProjectTransfers: [],
  };

  const allRep = buildStockReportData(statusDb, 'stock-summary');
  assert.equal(allRep.rows.length, 3);
  const byCode = new Map(allRep.rows.map((r) => [String(r[1]), r]));
  assert.equal(byCode.get('S-IN')?.[7], 'In Stock');
  assert.equal(byCode.get('S-LOW')?.[7], 'Low Stock');
  assert.equal(byCode.get('S-OUT')?.[7], 'Out of Stock');
  assert.equal(allRep.grandTotalRow?.[7], '');
  assert.equal(allRep.groupedSections?.[0].subtotalRow[7], '');

  // Filter: In Stock
  const inRep = buildStockReportData(statusDb, 'stock-summary', { stockStatus: 'In Stock' });
  assert.deepEqual(inRep.rows.map((r) => r[1]), ['S-IN']);
  assert.equal(inRep.groupedSections?.length, 1);
  assert.equal(inRep.grandTotalRow?.[6], 10);

  // Filter: Low Stock
  const lowRep = buildStockReportData(statusDb, 'stock-summary', { stockStatus: 'Low Stock' });
  assert.deepEqual(lowRep.rows.map((r) => r[1]), ['S-LOW']);
  assert.equal(lowRep.grandTotalRow?.[6], 4);

  // Filter: Out of Stock
  const outRep = buildStockReportData(statusDb, 'stock-summary', { stockStatus: 'Out of Stock' });
  assert.deepEqual(outRep.rows.map((r) => r[1]), ['S-OUT']);
  assert.equal(outRep.groupedSections?.[0].categoryName, 'Stationery');
  assert.equal(outRep.grandTotalRow?.[6], 0);

  // Combined with Category filter (no matches)
  const noneRep = buildStockReportData(statusDb, 'stock-summary', {
    categoryName: 'Sports',
    stockStatus: 'Out of Stock',
  });
  assert.equal(noneRep.rows.length, 0);
  assert.equal(noneRep.grandTotalRow, null);

  // Flattened export includes Status column for every item row
  const flatOut = flattenGroupedSectionsForExport(
    allRep.columns,
    allRep.groupedSections || [],
    allRep.grandTotalRow || null,
  );
  assert.equal(flatOut.rows.filter((_, idx) => flatOut.rowMeta[idx] === 'data').every((r) => r.length === 8 && Boolean(r[7])), true);
});

test('buildItemProjectStockSummary produces accurate project-wise drill-down with transfers, deduplication, and filters', () => {
  const fbMeta = buildStockReportData(db, 'stock-summary').itemMetaByRowKey?.['Sports::FB-01'];
  assert.ok(fbMeta && fbMeta.itemId, 'stock-summary exposes exact itemMetaByRowKey for drill-down');

  const res = buildItemProjectStockSummary(db, fbMeta);
  assert.deepEqual(res.columns, [
    'Sl. No.',
    'Project ID',
    'Project Name',
    'Opening Stock',
    'Inward Qty',
    'Outward Qty',
    'Available Stock',
    'Status',
  ]);
  for (const r of res.rows) {
    assert.equal(typeof r.variant, 'string');
    assert.ok(r.variant.length > 0);
    assert.ok(Array.isArray(r.variants));
  }

  // One row per active project (no duplicate projects)
  const seenProjects = new Set<string>();
  for (const r of res.rows) {
    assert.equal(seenProjects.has(r.projectId), false, `Duplicate project ${r.projectId}`);
    seenProjects.add(r.projectId);
    assert.equal(r.openingQty === 0 && r.inwardQty === 0 && r.outwardQty === 0, false);
    assert.equal(
      r.availableStock,
      Number((r.openingQty + r.inwardQty - r.outwardQty).toFixed(4)),
    );
  }

  // PR-C only has an in-transit transfer in (not received yet), so 0 activity -> excluded
  assert.equal(seenProjects.has('PR-C'), false);

  // Inter-project transfer TRF/0001 (15 FB-01 from PR-A -> PR-B) reflected once on each side
  const rowA = res.rows.find((r) => r.projectId === 'PR-A')!;
  const rowB = res.rows.find((r) => r.projectId === 'PR-B')!;
  assert.equal(rowA.availableStock, 45);
  assert.equal(rowB.inwardQty, 15);
  assert.equal(rowB.availableStock, 3);

  // Grand total matches exact sum of project rows
  const sumOpen = res.rows.reduce((a, r) => a + r.openingQty, 0);
  const sumIn = res.rows.reduce((a, r) => a + r.inwardQty, 0);
  const sumOut = res.rows.reduce((a, r) => a + r.outwardQty, 0);
  const sumAvail = res.rows.reduce((a, r) => a + r.availableStock, 0);
  assert.deepEqual(res.grandTotal, {
    openingQty: Number(sumOpen.toFixed(4)),
    inwardQty: Number(sumIn.toFixed(4)),
    outwardQty: Number(sumOut.toFixed(4)),
    availableStock: Number(sumAvail.toFixed(4)),
  });

  // Grand total matches the main Stock Summary Report row for FB-01 identically
  const mainSum = buildStockReportData(db, 'stock-summary');
  const fbMainRow = mainSum.rows.find((r) => r[1] === 'FB-01')!;
  assert.equal(res.grandTotal.openingQty, fbMainRow[3]);
  assert.equal(res.grandTotal.inwardQty, fbMainRow[4]);
  assert.equal(res.grandTotal.outwardQty, fbMainRow[5]);
  assert.equal(res.grandTotal.availableStock, fbMainRow[6]);

  // Respects Project filter
  const onlyB = buildItemProjectStockSummary(db, fbMeta, { projectId: 'PR-B' });
  assert.deepEqual(onlyB.rows.map((r) => r.projectId), ['PR-B']);
  assert.equal(onlyB.rows[0].slNo, 1);

  // Respects Date Range filter (mid-transit on 2026-04-05 -> PR-B has 0 received)
  const asOf = buildItemProjectStockSummary(db, fbMeta, { dateTo: '2026-04-05' });
  assert.deepEqual(asOf.rows.map((r) => r.projectId), ['PR-A']);
  assert.equal(asOf.rows[0].availableStock, 55);

  // Respects Status filter
  const statusFiltered = buildItemProjectStockSummary(db, fbMeta, { stockStatus: rowB.status });
  assert.ok(statusFiltered.rows.every((r) => r.status === rowB.status));
  assert.ok(statusFiltered.rows.some((r) => r.projectId === 'PR-B'));

  // Respects empty Financial Year filter
  const emptyFy = buildItemProjectStockSummary(db, fbMeta, { financialYear: '2024-25' });
  assert.equal(emptyFy.rows.length, 0);
  assert.equal(emptyFy.grandTotal.availableStock, 0);

  // Consolidates multiple variants of the same item into ONE row per project
  const tsMeta = buildStockReportData(db, 'stock-summary').itemMetaByRowKey?.['Apparel::TS-01'];
  if (tsMeta) {
    const tsRes = buildItemProjectStockSummary(db, tsMeta);
    const tsProjects = tsRes.rows.map((r) => r.projectId);
    assert.equal(new Set(tsProjects).size, tsProjects.length);
  }
});

test('buildProjectItemVariantStockSummary keeps variants separate, shows N/A when absent, and reconciles with Stock Summary Report', () => {
  const res = buildProjectItemVariantStockSummary(db, { projectId: 'PR-A' });
  assert.deepEqual(res.columns, [
    'Project Name',
    'Item Name',
    'Variant',
    'Opening Stock',
    'Total Inward',
    'Total Outward',
    'Available Stock',
    'Unit',
    'Status',
  ]);
  assert.ok(res.rows.length > 0, 'Expected stock rows for PR-A');

  // Every row belongs strictly to PR-A and satisfies exact balance math
  for (const r of res.rows) {
    assert.equal(r.projectId, 'PR-A');
    assert.equal(r.openingQty === 0 && r.inwardQty === 0 && r.outwardQty === 0, false);
    assert.equal(
      r.availableStock,
      Number((r.openingQty + r.inwardQty - r.outwardQty).toFixed(4)),
    );
    assert.ok(r.variant.length > 0, 'Variant must never be empty (should be N/A when absent)');
  }

  // No duplicate (itemId, variantId, variantSku) rows in the same project
  const seenKeys = new Set<string>();
  for (const r of res.rows) {
    const key = `${r.itemId || r.itemCode}::${r.variantId}::${r.variantSku}`;
    assert.equal(seenKeys.has(key), false, `Duplicate item+variant row: ${key}`);
    seenKeys.add(key);
  }

  // Verify ITM-TS (Jersey) has TWO SEPARATE variant rows in PR-A (never combined)
  const tsRows = res.rows.filter((r) => r.itemId === 'ITM-TS');
  assert.equal(tsRows.length, 2, 'Two variants of TS-01 must NEVER be combined into one row');

  const tsM = tsRows.find((r) => r.variantId === 'VAR-M')!;
  const tsL = tsRows.find((r) => r.variantId === 'VAR-L')!;
  assert.ok(tsM && tsM.variant.includes('TS-01-NIKE-M-RED'));
  assert.ok(tsL && tsL.variant.includes('TS-01-PUMA-L-BLUE'));
  assert.equal(tsM.unit, 'Pcs');
  assert.equal(tsL.unit, 'Pcs');

  // Verify ITM-FB (Football, no variant) displays N/A in the Variant column
  const fbRows = res.rows.filter((r) => r.itemId === 'ITM-FB');
  assert.equal(fbRows.length, 1);
  assert.equal(fbRows[0].variant, 'N/A');
  assert.equal(fbRows[0].availableStock, 45);
  assert.equal(fbRows[0].unit, 'Nos');

  // Reconcile sum of variant rows for TS-01 in PR-A with Level 1 (buildItemProjectStockSummary)
  const tsMeta = buildStockReportData(db, 'stock-summary').itemMetaByRowKey?.['Apparel::TS-01']!;
  const level1Ts = buildItemProjectStockSummary(db, tsMeta);
  const level1TsPrA = level1Ts.rows.find((r) => r.projectId === 'PR-A')!;
  assert.equal(
    Number(tsRows.reduce((acc, r) => acc + r.openingQty, 0).toFixed(4)),
    level1TsPrA.openingQty,
  );
  assert.equal(
    Number(tsRows.reduce((acc, r) => acc + r.inwardQty, 0).toFixed(4)),
    level1TsPrA.inwardQty,
  );
  assert.equal(
    Number(tsRows.reduce((acc, r) => acc + r.outwardQty, 0).toFixed(4)),
    level1TsPrA.outwardQty,
  );
  assert.equal(
    Number(tsRows.reduce((acc, r) => acc + r.availableStock, 0).toFixed(4)),
    level1TsPrA.availableStock,
  );

  // Reconcile across ALL projects for TS-01 with main Stock Summary Report
  const allProjectTsRows = db.projects.flatMap((p) =>
    buildProjectItemVariantStockSummary(db, { projectId: p.projectId }).rows.filter(
      (r) => r.itemId === 'ITM-TS',
    ),
  );
  const mainSum = buildStockReportData(db, 'stock-summary');
  const tsMainRow = mainSum.rows.find((r) => r[1] === 'TS-01')!;
  assert.equal(
    Number(allProjectTsRows.reduce((acc, r) => acc + r.openingQty, 0).toFixed(4)),
    tsMainRow[3],
  );
  assert.equal(
    Number(allProjectTsRows.reduce((acc, r) => acc + r.inwardQty, 0).toFixed(4)),
    tsMainRow[4],
  );
  assert.equal(
    Number(allProjectTsRows.reduce((acc, r) => acc + r.outwardQty, 0).toFixed(4)),
    tsMainRow[5],
  );
  assert.equal(
    Number(allProjectTsRows.reduce((acc, r) => acc + r.availableStock, 0).toFixed(4)),
    tsMainRow[6],
  );

  // Grand total matches exact sum of visible rows
  assert.deepEqual(res.grandTotal, {
    openingQty: Number(res.rows.reduce((a, r) => a + r.openingQty, 0).toFixed(4)),
    inwardQty: Number(res.rows.reduce((a, r) => a + r.inwardQty, 0).toFixed(4)),
    outwardQty: Number(res.rows.reduce((a, r) => a + r.outwardQty, 0).toFixed(4)),
    availableStock: Number(res.rows.reduce((a, r) => a + r.availableStock, 0).toFixed(4)),
  });

  // Respects variant size filter
  const onlyL = buildProjectItemVariantStockSummary(db, { projectId: 'PR-A' }, { size: 'L' });
  const onlyLTs = onlyL.rows.filter((r) => r.itemId === 'ITM-TS');
  assert.equal(onlyLTs.length, 1);
  assert.equal(onlyLTs[0].variantId, 'VAR-L');

  // Respects status filter
  const statusFiltered = buildProjectItemVariantStockSummary(
    db,
    { projectId: 'PR-A' },
    { stockStatus: tsL.status },
  );
  assert.ok(statusFiltered.rows.every((r) => r.status === tsL.status));
  assert.ok(statusFiltered.rows.some((r) => r.variantId === 'VAR-L'));

  // Respects empty Financial Year filter
  const emptyFy = buildProjectItemVariantStockSummary(
    db,
    { projectId: 'PR-A' },
    { financialYear: '2024-25' },
  );
  assert.equal(emptyFy.rows.length, 0);
  assert.equal(emptyFy.grandTotal.availableStock, 0);
});

test('buildProjectItemVariantStockSummary strictly scopes to selected itemId and its own variants only', () => {
  const tsMeta = buildStockReportData(db, 'stock-summary').itemMetaByRowKey?.['Apparel::TS-01']!;
  const level1Ts = buildItemProjectStockSummary(db, tsMeta);
  const level1TsPrA = level1Ts.rows.find((r) => r.projectId === 'PR-A')!;

  // Drill down into PR-A while keeping selected itemId = ITM-TS
  const tsOnly = buildProjectItemVariantStockSummary(
    db,
    { projectId: 'PR-A', itemId: tsMeta.itemId, itemCode: tsMeta.itemCode },
    { itemId: tsMeta.itemId },
  );
  assert.equal(tsOnly.itemId, 'ITM-TS');
  assert.equal(tsOnly.itemCode, 'TS-01');
  assert.equal(tsOnly.rows.length, 2, 'Only the two variants of ITM-TS should appear');
  assert.ok(tsOnly.rows.every((r) => r.itemId === 'ITM-TS'));
  assert.ok(tsOnly.rows.every((r) => r.projectId === 'PR-A'));
  assert.deepEqual(
    tsOnly.rows.map((r) => r.variantId).sort(),
    ['VAR-L', 'VAR-M'],
  );
  // Grand total reconciles identically with the single Level 1 row for (ITM-TS, PR-A)
  assert.equal(tsOnly.grandTotal.openingQty, level1TsPrA.openingQty);
  assert.equal(tsOnly.grandTotal.inwardQty, level1TsPrA.inwardQty);
  assert.equal(tsOnly.grandTotal.outwardQty, level1TsPrA.outwardQty);
  assert.equal(tsOnly.grandTotal.availableStock, level1TsPrA.availableStock);

  // Non-variant item (Football ITM-FB) shows a single normal row with N/A and NO other items
  const fbMeta = buildStockReportData(db, 'stock-summary').itemMetaByRowKey?.['Sports::FB-01']!;
  const fbOnly = buildProjectItemVariantStockSummary(
    db,
    { projectId: 'PR-A', itemId: fbMeta.itemId, itemCode: fbMeta.itemCode },
    { itemId: fbMeta.itemId },
  );
  assert.equal(fbOnly.rows.length, 1);
  assert.equal(fbOnly.rows[0].itemId, 'ITM-FB');
  assert.equal(fbOnly.rows[0].variant, 'N/A');
  assert.equal(fbOnly.grandTotal.availableStock, 45);

  // Guard against foreign variant leakage even if a transaction erroneously references another item's variant
  const clonedDb = structuredClone(db);
  clonedDb.variants = [
    ...(clonedDb.variants || []),
    {
      ...clonedDb.variants[0],
      variantId: 'VAR-FOREIGN',
      itemId: 'ITM-OTHER',
      itemCode: 'OTH-99',
      variantSku: 'OTH-99-FOREIGN-XL',
      brand: 'OtherBrand',
      size: 'XL',
      color: 'Green',
    },
  ];
  clonedDb.openingStock = [
    ...clonedDb.openingStock,
    {
      ...clonedDb.openingStock[0],
      openingEntryId: 'OPN-FOREIGN-LEAK',
      projectId: 'PR-A',
      projectName: 'Project Alpha',
      itemId: 'ITM-FB',
      itemCode: 'FB-01',
      itemName: 'Football',
      categoryName: 'Sports',
      variantId: 'VAR-FOREIGN',
      variantSku: 'OTH-99-FOREIGN-XL',
      itemQuantity: 5,
      unit: 'Nos',
    },
  ];
  const guarded = buildProjectItemVariantStockSummary(
    clonedDb,
    { projectId: 'PR-A', itemId: 'ITM-FB', itemCode: 'FB-01' },
    { itemId: 'ITM-FB' },
  );
  assert.ok(guarded.rows.every((r) => r.variantId !== 'VAR-FOREIGN'));
  assert.ok(guarded.rows.every((r) => !r.variant.includes('OTH-99-FOREIGN-XL')));
  assert.ok(guarded.rows.every((r) => r.itemId === 'ITM-FB'));
});

