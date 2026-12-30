import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTER_PROJECT_TRANSFERS_HEADERS,
  INTER_PROJECT_TRANSFERS_SHEET_NAME,
  MAX_TRANSFER_BATCH_LINES,
  buildDestinationReceiptReport,
  buildInTransitStockReport,
  buildItemVariantTransferHistory,
  buildPendingTransfersReport,
  buildProjectTransferReport,
  buildSequentialTransferNumbers,
  buildSourceTransferReport,
  buildTransferSummaryMetrics,
  calculateConsolidatedStockSummary,
  calculateInTransitQty,
  canRolePerformTransferAction,
  formatTransferDisplayStatus,
  getTransferEffectiveStatusAsOf,
  getTransferHistoricalState,
  getTransferLineKey,
  isTransferEditable,
  isTransferTerminal,
  isValidTransferTransition,
  mergeTransfersFromSheet,
  normalizeTransferStatus,
  transferEntryToSheetRow,
  validateTransferBatchLines,
  validateTransferCandidate,
} from './interProjectTransfer';
import {
  buildCategoryStockSummary,
  buildItemStockSummary,
  buildProjectItemStockLedger,
  calculateProjectItemStock,
} from './stockEngine';
import { generateNextSequence } from './numberGenerator';
import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  ItemMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  VariantMaster,
} from '../types/inventory';

const projects: ProjectMaster[] = [
  {
    projectId: 'PR3523',
    projectName: 'Adolescent Empowerment Kolkata',
    funderCode: 'F1',
    funderName: 'Tata',
    sof: 'SOF1',
    location: 'Kolkata',
    projectedStartDate: '2026-04-01',
    projectedEndDate: '2027-03-31',
    department: 'Programmes',
    center: 'East',
    outreachTarget: 500,
    totalApprovedBudget: 1000000,
    activeStatus: 'Active',
  },
  {
    projectId: 'PR3372',
    projectName: 'Livelihood Hub Mumbai',
    funderCode: 'F2',
    funderName: 'HDFC',
    sof: 'SOF2',
    location: 'Mumbai',
    projectedStartDate: '2026-04-01',
    projectedEndDate: '2027-03-31',
    department: 'Livelihood',
    center: 'West',
    outreachTarget: 300,
    totalApprovedBudget: 800000,
    activeStatus: 'Active',
  },
];

const items: ItemMaster[] = [
  {
    itemId: 'ITM006',
    itemCode: 'MB-FB-01',
    itemName: 'Football',
    categoryId: 'CAT-01',
    categoryName: 'Sports Equipment',
    unit: 'Nos',
    minStockLevel: 5,
    reorderLevel: 8,
    defaultRate: 400,
    activeStatus: 'Active',
    remarks: '',
    variantTracking: 'No',
  },
  {
    itemId: 'ITM010',
    itemCode: 'MB-TS-01',
    itemName: 'Magic Bus T-Shirt',
    categoryId: 'CAT-02',
    categoryName: 'Apparel',
    unit: 'Pcs',
    minStockLevel: 10,
    reorderLevel: 15,
    defaultRate: 250,
    activeStatus: 'Active',
    remarks: '',
    variantTracking: 'Yes',
  },
];

const variants: VariantMaster[] = [
  {
    variantId: 'VAR-0001',
    itemId: 'ITM010',
    itemCode: 'MB-TS-01',
    itemName: 'Magic Bus T-Shirt',
    variantSku: 'MB-TS-01-NIKE-M-RED',
    brand: 'Nike',
    size: 'M',
    color: 'Red',
    sleeveType: 'Half',
    modelSpec: '',
    activeStatus: 'Active',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  },
  {
    variantId: 'VAR-0002',
    itemId: 'ITM010',
    itemCode: 'MB-TS-01',
    itemName: 'Magic Bus T-Shirt',
    variantSku: 'MB-TS-01-NIKE-L-BLUE',
    brand: 'Nike',
    size: 'L',
    color: 'Blue',
    sleeveType: 'Half',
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
    projectId: 'PR3523',
    projectName: 'Adolescent Empowerment Kolkata',
    itemId: 'ITM006',
    itemCode: 'MB-FB-01',
    itemName: 'Football',
    categoryName: 'Sports Equipment',
    itemQuantity: 12,
    unit: 'Nos',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T09:00:00Z',
  },
  {
    openingEntryId: 'OPN-0002',
    openingDate: '2026-04-01',
    projectId: 'PR3523',
    projectName: 'Adolescent Empowerment Kolkata',
    itemId: 'ITM010',
    itemCode: 'MB-TS-01',
    itemName: 'Magic Bus T-Shirt',
    categoryName: 'Apparel',
    variantId: 'VAR-0001',
    variantSku: 'MB-TS-01-NIKE-M-RED',
    itemQuantity: 20,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T09:00:00Z',
  },
  {
    openingEntryId: 'OPN-0003',
    openingDate: '2026-04-01',
    projectId: 'PR3523',
    projectName: 'Adolescent Empowerment Kolkata',
    itemId: 'ITM010',
    itemCode: 'MB-TS-01',
    itemName: 'Magic Bus T-Shirt',
    categoryName: 'Apparel',
    variantId: 'VAR-0002',
    variantSku: 'MB-TS-01-NIKE-L-BLUE',
    itemQuantity: 15,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T09:00:00Z',
  },
];

const inwardsStock: InwardStockEntry[] = [];
const outwardsStock: OutwardStockEntry[] = [];

function makeTransfer(overrides: Partial<InterProjectTransferEntry> = {}): InterProjectTransferEntry {
  return {
    transferNumber: 'TRF/2026-27/0001',
    transferDate: '2026-05-10',
    sourceProjectId: 'PR3523',
    sourceProjectName: 'Adolescent Empowerment Kolkata',
    destinationProjectId: 'PR3372',
    destinationProjectName: 'Livelihood Hub Mumbai',
    itemId: 'ITM006',
    itemCode: 'MB-FB-01',
    itemName: 'Football',
    categoryName: 'Sports Equipment',
    sourceAvailableQty: 12,
    transferQuantity: 5,
    unit: 'Nos',
    status: 'Draft',
    dispatchedBy: 'Ravi',
    dispatchDate: '',
    receivedBy: 'Meera',
    receivedDate: '',
    approvedBy: '',
    approvalDate: '',
    documentLink: '',
    remarks: 'Inter-project reallocation',
    createdBy: 'Admin',
    createdAt: '2026-05-10T10:00:00Z',
    sheetSyncStatus: 'pending',
    ...overrides,
  };
}

test('TRF sequence numbering is isolated from GRN and ISS sequences', () => {
  assert.equal(generateNextSequence('TRF', [], '2026-05-10'), 'TRF/2026-27/0001');
  assert.equal(
    generateNextSequence('TRF', ['TRF/2026-27/0001', 'ISS/2026-27/0099', 'GRN/2026-27/0050'], '2026-05-10'),
    'TRF/2026-27/0002',
  );
  assert.equal(
    generateNextSequence('ISS', ['TRF/2026-27/0005'], '2026-05-10'),
    'ISS/2026-27/0001',
  );
});

test('workflow transitions and role permissions enforce direct posting without approval gates', () => {
  // Direct posting allowed from Draft, Pending Approval, Approved, and legacy In Transit
  assert.equal(isValidTransferTransition('Draft', 'Received / Completed'), true);
  assert.equal(isValidTransferTransition('Pending Approval', 'Received / Completed'), true);
  assert.equal(isValidTransferTransition('Approved', 'Received / Completed'), true);
  assert.equal(isValidTransferTransition('Dispatched / In Transit', 'Received / Completed'), true);

  // Duplicate/reverse/terminal transitions must fail
  assert.equal(isValidTransferTransition('Dispatched / In Transit', 'Dispatched / In Transit'), false);
  assert.equal(isValidTransferTransition('Dispatched / In Transit', 'Cancelled'), false);
  assert.equal(isValidTransferTransition('Received / Completed', 'Received / Completed'), false);
  assert.equal(isValidTransferTransition('Received / Completed', 'Cancelled'), false);

  assert.equal(formatTransferDisplayStatus('Received / Completed'), 'Posted');
  assert.equal(formatTransferDisplayStatus('Draft'), 'Draft');
  assert.equal(formatTransferDisplayStatus('Dispatched / In Transit'), 'In Transit');
  assert.equal(formatTransferDisplayStatus('Cancelled'), 'Cancelled');
  assert.equal(formatTransferDisplayStatus('Rejected'), 'Cancelled');

  assert.equal(isTransferEditable('Draft'), true);
  assert.equal(isTransferEditable('Pending Approval'), true);
  assert.equal(isTransferEditable('Approved'), false);
  assert.equal(isTransferEditable('Dispatched / In Transit'), false);
  assert.equal(isTransferEditable('Received / Completed'), false);
  assert.equal(isTransferTerminal('Received / Completed'), true);
  assert.equal(isTransferTerminal('Rejected'), true);
  assert.equal(isTransferTerminal('Cancelled'), true);

  // Approval actions are disabled for every role; all write roles can directly post
  assert.equal(canRolePerformTransferAction('Viewer', 'post'), false);
  assert.equal(canRolePerformTransferAction('Viewer', 'submit'), false);
  assert.equal(canRolePerformTransferAction('Store Officer', 'post'), true);
  assert.equal(canRolePerformTransferAction('Store Manager', 'post'), true);
  assert.equal(canRolePerformTransferAction('Admin', 'post'), true);
  assert.equal(canRolePerformTransferAction('Stock Manager', 'post'), true);
  assert.equal(canRolePerformTransferAction('Stock Manager', 'approve'), false);
  assert.equal(canRolePerformTransferAction('Stock Manager', 'reject'), false);
  assert.equal(canRolePerformTransferAction('Approver', 'approve'), false);
  assert.equal(canRolePerformTransferAction('Administrator', 'reject'), false);
  assert.equal(canRolePerformTransferAction('Administrator', 'post'), true);
});

test('validation rejects same project, overdraft, zero/negative qty, missing variant, and unsafe links', () => {
  assert.equal(
    validateTransferCandidate({
      sourceProjectId: 'PR3523',
      destinationProjectId: 'PR3523',
      itemId: 'ITM006',
      transferQuantity: 2,
      availableStock: 12,
    }).valid,
    false,
  );
  assert.equal(
    validateTransferCandidate({
      sourceProjectId: 'PR3523',
      destinationProjectId: 'PR3372',
      itemId: 'ITM006',
      transferQuantity: 13,
      availableStock: 12,
    }).valid,
    false,
  );
  assert.equal(
    validateTransferCandidate({
      sourceProjectId: 'PR3523',
      destinationProjectId: 'PR3372',
      itemId: 'ITM006',
      transferQuantity: 0,
      availableStock: 12,
    }).valid,
    false,
  );
  assert.equal(
    validateTransferCandidate({
      sourceProjectId: 'PR3523',
      destinationProjectId: 'PR3372',
      itemId: 'ITM010',
      variantTracking: 'Yes',
      variantId: '',
      transferQuantity: 2,
      availableStock: 20,
    }).valid,
    false,
  );
  assert.equal(
    validateTransferCandidate({
      sourceProjectId: 'PR3523',
      destinationProjectId: 'PR3372',
      itemId: 'ITM006',
      transferQuantity: 2,
      availableStock: 12,
      documentLink: 'javascript:alert(1)',
    }).valid,
    false,
  );
  assert.equal(
    validateTransferCandidate({
      sourceProjectId: 'PR3523',
      destinationProjectId: 'PR3372',
      itemId: 'ITM006',
      transferQuantity: 5,
      availableStock: 12,
      documentLink: '/api/documents/file/Stock%20Management%2Fdoc.pdf',
      transferDate: '2026-05-10',
    }).valid,
    true,
  );
});

test('full 2-project lifecycle conserves consolidated stock across regular and variant-tracked items', () => {
  const stages: Array<{
    status: InterProjectTransferEntry['status'];
    expSrcFb: number;
    expDstFb: number;
    expTransitFb: number;
    expSrcVar1: number;
    expDstVar1: number;
    expTransitVar1: number;
  }> = [
    { status: 'Draft', expSrcFb: 12, expDstFb: 0, expTransitFb: 0, expSrcVar1: 20, expDstVar1: 0, expTransitVar1: 0 },
    { status: 'Pending Approval', expSrcFb: 12, expDstFb: 0, expTransitFb: 0, expSrcVar1: 20, expDstVar1: 0, expTransitVar1: 0 },
    { status: 'Approved', expSrcFb: 12, expDstFb: 0, expTransitFb: 0, expSrcVar1: 20, expDstVar1: 0, expTransitVar1: 0 },
    { status: 'Dispatched / In Transit', expSrcFb: 7, expDstFb: 0, expTransitFb: 5, expSrcVar1: 12, expDstVar1: 0, expTransitVar1: 8 },
    { status: 'Received / Completed', expSrcFb: 7, expDstFb: 5, expTransitFb: 0, expSrcVar1: 12, expDstVar1: 8, expTransitVar1: 0 },
    { status: 'Rejected', expSrcFb: 12, expDstFb: 0, expTransitFb: 0, expSrcVar1: 20, expDstVar1: 0, expTransitVar1: 0 },
    { status: 'Cancelled', expSrcFb: 12, expDstFb: 0, expTransitFb: 0, expSrcVar1: 20, expDstVar1: 0, expTransitVar1: 0 },
  ];

  for (const s of stages) {
    const transfers: InterProjectTransferEntry[] = [
      makeTransfer({
        transferNumber: 'TRF/2026-27/0001',
        itemId: 'ITM006',
        transferQuantity: 5,
        status: s.status,
        dispatchDate: s.status === 'Dispatched / In Transit' || s.status === 'Received / Completed' ? '2026-05-11' : '',
        receivedDate: s.status === 'Received / Completed' ? '2026-05-12' : '',
      }),
      makeTransfer({
        transferNumber: 'TRF/2026-27/0002',
        itemId: 'ITM010',
        itemCode: 'MB-TS-01',
        itemName: 'Magic Bus T-Shirt',
        categoryName: 'Apparel',
        variantId: 'VAR-0001',
        variantSku: 'MB-TS-01-NIKE-M-RED',
        sourceAvailableQty: 20,
        transferQuantity: 8,
        unit: 'Pcs',
        status: s.status,
        dispatchDate: s.status === 'Dispatched / In Transit' || s.status === 'Received / Completed' ? '2026-05-11' : '',
        receivedDate: s.status === 'Received / Completed' ? '2026-05-12' : '',
      }),
    ];

    const srcFb = calculateProjectItemStock('PR3523', 'ITM006', openingStock, inwardsStock, outwardsStock, undefined, undefined, '', transfers);
    const dstFb = calculateProjectItemStock('PR3372', 'ITM006', openingStock, inwardsStock, outwardsStock, undefined, undefined, '', transfers);
    assert.equal(srcFb.closingStock, s.expSrcFb, `stage ${s.status} srcFb`);
    assert.equal(dstFb.closingStock, s.expDstFb, `stage ${s.status} dstFb`);
    assert.equal(calculateInTransitQty(transfers, { itemId: 'ITM006' }), s.expTransitFb);
    assert.equal(srcFb.closingStock + dstFb.closingStock + s.expTransitFb, 12);

    const srcV1 = calculateProjectItemStock('PR3523', 'ITM010', openingStock, inwardsStock, outwardsStock, undefined, undefined, 'VAR-0001', transfers);
    const dstV1 = calculateProjectItemStock('PR3372', 'ITM010', openingStock, inwardsStock, outwardsStock, undefined, undefined, 'VAR-0001', transfers);
    const srcV2 = calculateProjectItemStock('PR3523', 'ITM010', openingStock, inwardsStock, outwardsStock, undefined, undefined, 'VAR-0002', transfers);
    assert.equal(srcV1.closingStock, s.expSrcVar1, `stage ${s.status} srcV1`);
    assert.equal(dstV1.closingStock, s.expDstVar1, `stage ${s.status} dstV1`);
    assert.equal(srcV2.closingStock, 15, `stage ${s.status} unrelated variant must never change`);
    assert.equal(calculateInTransitQty(transfers, { itemId: 'ITM010', variantId: 'VAR-0001' }), s.expTransitVar1);
    assert.equal(srcV1.closingStock + dstV1.closingStock + s.expTransitVar1, 20);

    // Consolidated ledger & item/category summaries conserve total stock (12 + 20 + 15 = 47)
    const db = { items, variants, projects, openingStock, inwardsStock, outwardsStock, interProjectTransfers: transfers };
    const ledger = buildProjectItemStockLedger(db);
    const consolidated = calculateConsolidatedStockSummary(ledger, transfers);
    assert.equal(consolidated.totalConsolidatedQty, 47);
    assert.equal(consolidated.isBalanced, true);

    const itemSummary = buildItemStockSummary(db, { projectId: 'PR3523' });
    const fbRow = itemSummary.find((r) => r.itemId === 'ITM006')!;
    assert.equal(fbRow.closingStock, s.expSrcFb);

    const catSummary = buildCategoryStockSummary(db);
    const totalCatOnHand = catSummary.reduce((sum, c) => sum + c.closingStock, 0);
    assert.equal(totalCatOnHand + consolidated.totalInTransitQty, 47);
  }
});

test('sheet 34-column mapping preserves original 30 columns, appends 4 location columns, and sanitizes formulas', () => {
  assert.equal(INTER_PROJECT_TRANSFERS_SHEET_NAME, 'Inter-Project Transfers');
  assert.equal(INTER_PROJECT_TRANSFERS_HEADERS.length, 34);
  assert.equal(INTER_PROJECT_TRANSFERS_HEADERS[29], 'Related Issue Number');
  assert.deepEqual(INTER_PROJECT_TRANSFERS_HEADERS.slice(30), [
    'Source Location ID',
    'Source Location Name',
    'Destination Location ID',
    'Destination Location Name',
  ]);
  const entry = makeTransfer({
    remarks: '=SUM(A1:A5)',
    documentLink: 'javascript:bad()',
    relatedIssueNumber: 'ISS/2026-27/0042',
  });
  const row = transferEntryToSheetRow(entry);
  assert.equal(row.length, 34);
  assert.equal(row[0], 'TRF/2026-27/0001');
  assert.equal(row[22], '');
  assert.equal(row[23], "'=SUM(A1:A5)");
  assert.equal(row[29], 'ISS/2026-27/0042');

  const localPending = makeTransfer({
    transferNumber: 'TRF/2026-27/0001',
    status: 'Approved',
    modificationTime: '2026-05-10T12:00:00Z',
    sheetSyncStatus: 'pending',
    relatedIssueNumber: 'ISS/2026-27/0042',
  });
  const localOnlyFailed = makeTransfer({
    transferNumber: 'TRF/2026-27/0002',
    status: 'Draft',
    sheetSyncStatus: 'failed',
  });
  const remoteStale = makeTransfer({
    transferNumber: 'TRF/2026-27/0001',
    status: 'Pending Approval',
    modificationTime: '2026-05-10T11:00:00Z',
    sheetSyncStatus: 'synced',
  });
  const remoteNew = makeTransfer({
    transferNumber: 'TRF/2026-27/0003',
    status: 'Received / Completed',
    relatedIssueNumber: 'ISS/2026-27/0099',
  });

  const merged = mergeTransfersFromSheet([localPending, localOnlyFailed], [remoteStale, remoteNew, remoteNew]);
  assert.equal(merged.length, 3);
  assert.equal(merged.find((t) => t.transferNumber === 'TRF/2026-27/0001')?.status, 'Approved');
  assert.equal(merged.find((t) => t.transferNumber === 'TRF/2026-27/0001')?.relatedIssueNumber, 'ISS/2026-27/0042');
  assert.equal(merged.find((t) => t.transferNumber === 'TRF/2026-27/0002')?.sheetSyncStatus, 'failed');
  assert.equal(merged.find((t) => t.transferNumber === 'TRF/2026-27/0003')?.sheetSyncStatus, 'synced');
  assert.equal(merged.find((t) => t.transferNumber === 'TRF/2026-27/0003')?.relatedIssueNumber, 'ISS/2026-27/0099');
});

test('all 6 inter-project transfer report builders and status normalizer work accurately', () => {
  assert.equal(normalizeTransferStatus('in transit'), 'Dispatched / In Transit');
  assert.equal(normalizeTransferStatus('completed'), 'Received / Completed');
  assert.equal(normalizeTransferStatus('canceled'), 'Cancelled');

  const sample: InterProjectTransferEntry[] = [
    makeTransfer({ transferNumber: 'TRF/2026-27/0001', status: 'Pending Approval', transferQuantity: 3 }),
    makeTransfer({
      transferNumber: 'TRF/2026-27/0002',
      status: 'Dispatched / In Transit',
      dispatchDate: '2026-05-08',
      transferQuantity: 4,
    }),
    makeTransfer({
      transferNumber: 'TRF/2026-27/0003',
      status: 'Received / Completed',
      dispatchDate: '2026-05-05',
      receivedDate: '2026-05-07',
      itemId: 'ITM010',
      itemCode: 'MB-TS-01',
      itemName: 'Magic Bus T-Shirt',
      variantId: 'VAR-0001',
      variantSku: 'MB-TS-01-NIKE-M-RED',
      transferQuantity: 6,
    }),
  ];

  const metrics = buildTransferSummaryMetrics(sample);
  assert.equal(metrics.pendingApproval, 1);
  assert.equal(metrics.inTransitCount, 1);
  assert.equal(metrics.inTransitQty, 4);
  assert.equal(metrics.completedCount, 1);
  assert.equal(metrics.completedQty, 6);

  const projReport = buildProjectTransferReport(sample);
  assert.equal(projReport.find((r) => r.projectId === 'PR3523')?.transferOutQty, 10);
  assert.equal(projReport.find((r) => r.projectId === 'PR3523')?.inTransitOutQty, 4);
  assert.equal(projReport.find((r) => r.projectId === 'PR3372')?.transferInQty, 6);
  assert.equal(projReport.find((r) => r.projectId === 'PR3372')?.inTransitInQty, 4);

  assert.equal(buildSourceTransferReport(sample, { projectId: 'PR3523' }).length, 3);
  assert.equal(buildSourceTransferReport(sample, { projectId: 'PR3372' }).length, 0);
  assert.equal(buildDestinationReceiptReport(sample, { projectId: 'PR3372' }).length, 2);
  assert.equal(buildPendingTransfersReport(sample).length, 1);

  const inTransit = buildInTransitStockReport(sample, {}, '2026-05-12');
  assert.equal(inTransit.length, 1);
  assert.equal(inTransit[0].daysInTransit, 4);

  assert.equal(buildItemVariantTransferHistory(sample, { variantId: 'VAR-0001' }).length, 1);
});

test('multi-line transfer batch validation enforces duplicates, distinct variants, stock, cap, and sequential previews', () => {
  assert.equal(getTransferLineKey('ITM006', ''), 'ITM006::');
  assert.equal(getTransferLineKey('ITM010', 'VAR-0001'), 'ITM010::VAR-0001');

  // Empty & over-cap batches rejected
  assert.equal(
    validateTransferBatchLines({
      sourceProjectId: 'PR3523',
      destinationProjectId: 'PR3372',
      transferDate: '2026-05-10',
      lines: [],
    }).valid,
    false,
  );
  const tooMany = Array.from({ length: MAX_TRANSFER_BATCH_LINES + 1 }, (_, i) => ({
    itemId: `ITM-${i}`,
    transferQuantity: 1,
    availableStock: 5,
  }));
  assert.equal(
    validateTransferBatchLines({
      sourceProjectId: 'PR3523',
      destinationProjectId: 'PR3372',
      transferDate: '2026-05-10',
      lines: tooMany,
    }).valid,
    false,
  );

  // Duplicate item (non-variant) rejected with clear line reference
  const dupItem = validateTransferBatchLines({
    sourceProjectId: 'PR3523',
    destinationProjectId: 'PR3372',
    transferDate: '2026-05-10',
    lines: [
      { itemId: 'ITM006', itemLabel: 'MB-FB-01 — Football', transferQuantity: 4, availableStock: 12 },
      { itemId: 'ITM006', itemLabel: 'MB-FB-01 — Football', transferQuantity: 3, availableStock: 12 },
    ],
  });
  assert.equal(dupItem.valid, false);
  assert.equal(dupItem.lineIndex, 1);
  assert.match(dupItem.reason || '', /Line 2: Duplicate item\/variant.*Line 1/i);

  // Duplicate variant rejected
  const dupVar = validateTransferBatchLines({
    sourceProjectId: 'PR3523',
    destinationProjectId: 'PR3372',
    transferDate: '2026-05-10',
    lines: [
      { itemId: 'ITM010', variantTracking: 'Yes', variantId: 'VAR-0001', transferQuantity: 2, availableStock: 20 },
      { itemId: 'ITM010', variantTracking: 'Yes', variantId: 'VAR-0001', transferQuantity: 1, availableStock: 20 },
    ],
  });
  assert.equal(dupVar.valid, false);
  assert.match(dupVar.reason || '', /Duplicate/i);

  // Line 2 overdraft prefixes Line 2
  const line2Over = validateTransferBatchLines({
    sourceProjectId: 'PR3523',
    destinationProjectId: 'PR3372',
    transferDate: '2026-05-10',
    lines: [
      { itemId: 'ITM006', transferQuantity: 4, availableStock: 12 },
      { itemId: 'ITM010', variantTracking: 'Yes', variantId: 'VAR-0001', transferQuantity: 25, availableStock: 20 },
    ],
  });
  assert.equal(line2Over.valid, false);
  assert.equal(line2Over.lineIndex, 1);
  assert.match(line2Over.reason || '', /^Line 2: Insufficient/i);

  // Valid multi-line batch: regular item + two distinct variants of the same item
  const okBatch = validateTransferBatchLines({
    sourceProjectId: 'PR3523',
    destinationProjectId: 'PR3372',
    transferDate: '2026-05-10',
    documentLink: '/api/documents/file/Stock%20Management%2Fchallan.pdf',
    lines: [
      { itemId: 'ITM006', transferQuantity: 5, availableStock: 12 },
      { itemId: 'ITM010', variantTracking: 'Yes', variantId: 'VAR-0001', transferQuantity: 6, availableStock: 20 },
      { itemId: 'ITM010', variantTracking: 'Yes', variantId: 'VAR-0002', transferQuantity: 4, availableStock: 15 },
    ],
  });
  assert.equal(okBatch.valid, true, okBatch.reason);

  // Sequential preview numbering
  const seq = buildSequentialTransferNumbers(
    'TRF/2026-27/0004',
    3,
    (pool) => generateNextSequence('TRF', pool, '2026-05-10'),
    ['TRF/2026-27/0001', 'TRF/2026-27/0003'],
  );
  assert.deepEqual(seq, ['TRF/2026-27/0004', 'TRF/2026-27/0005', 'TRF/2026-27/0006']);
});

test('getTransferHistoricalState and dateTo-scoped reports revert completed transfers mid-transit', () => {
  const completed = makeTransfer({
    transferNumber: 'TRF/2026-27/0099',
    transferDate: '2026-05-01',
    dispatchDate: '2026-05-03',
    receivedDate: '2026-05-09',
    status: 'Received / Completed',
    transferQuantity: 5,
  });

  assert.equal(getTransferHistoricalState(completed, '2026-05-02'), 'none');
  assert.equal(getTransferHistoricalState(completed, '2026-05-03'), 'in-transit');
  assert.equal(getTransferHistoricalState(completed, '2026-05-06'), 'in-transit');
  assert.equal(getTransferEffectiveStatusAsOf(completed, '2026-05-06'), 'Dispatched / In Transit');
  assert.equal(getTransferHistoricalState(completed, '2026-05-09'), 'received');
  assert.equal(getTransferEffectiveStatusAsOf(completed, '2026-05-09'), 'Received / Completed');

  assert.equal(calculateInTransitQty([completed], { dateTo: '2026-05-06' }), 5);
  assert.equal(calculateInTransitQty([completed], { dateTo: '2026-05-09' }), 0);

  const inTransitRows = buildInTransitStockReport([completed], { dateTo: '2026-05-06' });
  assert.equal(inTransitRows.length, 1);
  assert.equal(inTransitRows[0].daysInTransit, 3);
});

