import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
} from '../types/inventory';
import {
  autoAllocateShortage,
  buildDonorStockKey,
  calculateLineShortage,
  computeAllocationTotals,
  findDonorProjectsForItem,
  summarizeLinkedTransfersForIssue,
  validateShortageAllocations,
} from './outwardShortageTransfer';

const PROJECTS = [
  { projectId: 'PR-A', projectName: 'Project A', funderName: 'F1', location: 'Mumbai', activeStatus: 'Active' },
  { projectId: 'PR-B', projectName: 'Project B', funderName: 'F1', location: 'Pune', activeStatus: 'Active' },
  { projectId: 'PR-C', projectName: 'Project C', funderName: 'F2', location: 'Delhi', activeStatus: 'Active' },
  { projectId: 'PR-D', projectName: 'Project D', funderName: 'F2', location: 'Kolkata', activeStatus: 'Active' },
] as unknown as ProjectMaster[];

function makeInward(
  grnNo: string,
  projectId: string,
  itemId: string,
  qty: number,
  variantId = '',
): InwardStockEntry {
  return {
    grnNo,
    grnDate: '2026-04-01',
    poNo: `PO-${grnNo}`,
    poDate: '2026-03-28',
    vendorName: 'Vendor',
    vendorInvoiceNo: `INV-${grnNo}`,
    invoiceDate: '2026-04-01',
    projectId,
    projectName: projectId,
    itemId,
    itemCode: itemId,
    itemName: 'Football',
    categoryName: 'Sports',
    variantId: variantId || undefined,
    poQuantity: qty,
    receivedQuantity: qty,
    acceptedQuantity: qty,
    rejectedQuantity: 0,
    unit: 'Pcs',
    unitRate: 100,
    totalAmount: qty * 100,
    documentLink: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T10:00:00Z',
    remarks: '',
    postingStatus: 'Confirmed',
  } as unknown as InwardStockEntry;
}

function makeTransfer(overrides: Partial<InterProjectTransferEntry>): InterProjectTransferEntry {
  return {
    transferNumber: 'TRF/2026-27/0001',
    transferDate: '2026-04-05',
    sourceProjectId: 'PR-B',
    sourceProjectName: 'Project B',
    destinationProjectId: 'PR-A',
    destinationProjectName: 'Project A',
    itemId: 'ITM001',
    itemCode: 'ITC001',
    itemName: 'Football',
    categoryName: 'Sports',
    sourceAvailableQty: 40,
    transferQuantity: 40,
    unit: 'Pcs',
    status: 'Pending Approval',
    dispatchedBy: '',
    dispatchDate: '',
    receivedBy: '',
    receivedDate: '',
    approvedBy: '',
    approvalDate: '',
    documentLink: '',
    remarks: '',
    createdBy: 'Admin',
    createdAt: '2026-04-05T10:00:00Z',
    ...overrides,
  };
}

test('calculateLineShortage computes exact shortage and handles zero and negative balances', () => {
  assert.deepEqual(calculateLineShortage(30, 100), {
    availableStock: 30,
    usableAvailable: 30,
    requiredQuantity: 100,
    shortageQty: 70,
    hasShortage: true,
  });
  assert.deepEqual(calculateLineShortage(100, 100), {
    availableStock: 100,
    usableAvailable: 100,
    requiredQuantity: 100,
    shortageQty: 0,
    hasShortage: false,
  });
  assert.deepEqual(calculateLineShortage(120, 100), {
    availableStock: 120,
    usableAvailable: 120,
    requiredQuantity: 100,
    shortageQty: 0,
    hasShortage: false,
  });
  // Legacy negative balance: need to cover deficit + required to avoid remaining negative
  assert.deepEqual(calculateLineShortage(-5, 10), {
    availableStock: -5,
    usableAvailable: 0,
    requiredQuantity: 10,
    shortageQty: 15,
    hasShortage: true,
  });
});

test('multi-project allocation matches example (A=30, B=40, C=50, req=100 -> shortage=70 -> B=40, C=30)', () => {
  const inwards = [
    makeInward('GRN-1', 'PR-A', 'ITM001', 30),
    makeInward('GRN-2', 'PR-B', 'ITM001', 40),
    makeInward('GRN-3', 'PR-C', 'ITM001', 50),
  ];
  const shortage = calculateLineShortage(30, 100);
  assert.equal(shortage.shortageQty, 70);

  const donors = findDonorProjectsForItem({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    projects: PROJECTS,
    openingStock: [],
    inwardsStock: inwards,
    outwardsStock: [],
    interProjectTransfers: [],
  });

  // Destination PR-A and zero-stock PR-D are excluded; sorted by allocatable descending
  assert.deepEqual(
    donors.map((d) => [d.projectId, d.allocatableStock]),
    [
      ['PR-C', 50],
      ['PR-B', 40],
    ],
  );

  // User picks B=40 and C=30 (total 70)
  const check = validateShortageAllocations({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    shortageQty: shortage.shortageQty,
    unit: 'Pcs',
    allocations: [
      { sourceProjectId: 'PR-B', transferQuantity: 40 },
      { sourceProjectId: 'PR-C', transferQuantity: 30 },
    ],
    donors,
  });
  assert.equal(check.valid, true);
  assert.equal(check.totalAllocated, 70);
  assert.equal(computeAllocationTotals(70, check.normalized).isFullyCovered, true);

  // Greedy auto-fill picks C=50 and B=20 (total 70)
  const auto = autoAllocateShortage(donors, 70);
  assert.deepEqual(
    auto.map((a) => [a.sourceProjectId, a.transferQuantity]),
    [
      ['PR-C', 50],
      ['PR-B', 20],
    ],
  );
});

test('findDonorProjectsForItem isolates exact variant and subtracts open outgoing and staged quantities', () => {
  const opening: OpeningStockEntry[] = [
    {
      openingEntryId: 'OP-1',
      openingDate: '2026-04-01',
      projectId: 'PR-B',
      projectName: 'Project B',
      itemId: 'ITM010',
      itemCode: 'TSH',
      itemName: 'T-Shirt',
      categoryName: 'Uniform',
      variantId: 'VAR-M',
      variantSku: 'TSH-M',
      itemQuantity: 25,
      unit: 'Pcs',
      enteredBy: 'Admin',
      entryTimestamp: '2026-04-01T10:00:00Z',
      remarks: '',
    },
    {
      openingEntryId: 'OP-2',
      openingDate: '2026-04-01',
      projectId: 'PR-C',
      projectName: 'Project C',
      itemId: 'ITM010',
      itemCode: 'TSH',
      itemName: 'T-Shirt',
      categoryName: 'Uniform',
      variantId: 'VAR-L',
      variantSku: 'TSH-L',
      itemQuantity: 50,
      unit: 'Pcs',
      enteredBy: 'Admin',
      entryTimestamp: '2026-04-01T10:00:00Z',
      remarks: '',
    },
  ];
  const transfers: InterProjectTransferEntry[] = [
    // Open outgoing (not yet dispatched) -> reduces allocatable stock by 8
    makeTransfer({
      transferNumber: 'TRF/2026-27/0001',
      sourceProjectId: 'PR-B',
      destinationProjectId: 'PR-D',
      itemId: 'ITM010',
      variantId: 'VAR-M',
      transferQuantity: 8,
      status: 'Pending Approval',
    }),
    // Dispatched / In Transit -> already deducted from closingStock (25 - 5 = 20), NOT double-subtracted
    makeTransfer({
      transferNumber: 'TRF/2026-27/0002',
      sourceProjectId: 'PR-B',
      destinationProjectId: 'PR-D',
      itemId: 'ITM010',
      variantId: 'VAR-M',
      transferQuantity: 5,
      status: 'Dispatched / In Transit',
    }),
    // Rejected -> ignored
    makeTransfer({
      transferNumber: 'TRF/2026-27/0003',
      sourceProjectId: 'PR-B',
      destinationProjectId: 'PR-D',
      itemId: 'ITM010',
      variantId: 'VAR-M',
      transferQuantity: 10,
      status: 'Rejected',
    }),
  ];
  const staged = new Map<string, number>([[buildDonorStockKey('PR-B', 'ITM010', 'VAR-M'), 2]]);

  const donors = findDonorProjectsForItem({
    destinationProjectId: 'PR-A',
    itemId: 'ITM010',
    variantId: 'VAR-M',
    projects: PROJECTS,
    openingStock: opening,
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: transfers,
    stagedByDonorKey: staged,
  });

  assert.equal(donors.length, 1);
  assert.equal(donors[0].projectId, 'PR-B');
  assert.equal(donors[0].closingStock, 20);
  assert.equal(donors[0].openOutgoingQty, 8);
  assert.equal(donors[0].stagedElsewhereQty, 2);
  assert.equal(donors[0].allocatableStock, 10);
});

test('validateShortageAllocations rejects overdraft, self-transfer, duplicates, and over-shortage', () => {
  const donors = findDonorProjectsForItem({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    projects: PROJECTS,
    openingStock: [],
    inwardsStock: [
      makeInward('GRN-1', 'PR-B', 'ITM001', 20),
      makeInward('GRN-2', 'PR-C', 'ITM001', 30),
    ],
    outwardsStock: [],
    interProjectTransfers: [],
  });

  // Self-transfer
  const selfRes = validateShortageAllocations({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    shortageQty: 10,
    allocations: [{ sourceProjectId: 'PR-A', transferQuantity: 10 }],
    donors,
  });
  assert.equal(selfRes.valid, false);
  assert.equal(selfRes.statusCode, 400);

  // Overdraft against donor
  const overDonor = validateShortageAllocations({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    shortageQty: 30,
    allocations: [{ sourceProjectId: 'PR-B', transferQuantity: 25 }],
    donors,
  });
  assert.equal(overDonor.valid, false);
  assert.equal(overDonor.statusCode, 400);

  // Duplicate donor in same batch
  const dupBatch = validateShortageAllocations({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    shortageQty: 15,
    allocations: [
      { sourceProjectId: 'PR-B', transferQuantity: 5 },
      { sourceProjectId: 'PR-B', transferQuantity: 5 },
    ],
    donors,
  });
  assert.equal(dupBatch.valid, false);
  assert.equal(dupBatch.statusCode, 409);

  // Exceeds shortage
  const overShortage = validateShortageAllocations({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    shortageQty: 15,
    allocations: [
      { sourceProjectId: 'PR-B', transferQuantity: 10 },
      { sourceProjectId: 'PR-C', transferQuantity: 10 },
    ],
    donors,
  });
  assert.equal(overShortage.valid, false);

  // Duplicate active transfer for same related outward issue
  const existingActive = makeTransfer({
    transferNumber: 'TRF/2026-27/0099',
    relatedIssueNumber: 'ISS/2026-27/0010',
    sourceProjectId: 'PR-B',
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    transferQuantity: 10,
    status: 'Pending Approval',
  });
  const dupLinked = validateShortageAllocations({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    shortageQty: 20,
    relatedIssueNumber: 'ISS/2026-27/0010',
    existingActiveLinkedTransfers: [existingActive],
    allocations: [{ sourceProjectId: 'PR-B', transferQuantity: 5 }],
    donors,
  });
  assert.equal(dupLinked.valid, false);
  assert.equal(dupLinked.statusCode, 409);

  // Rejected transfer does NOT block re-creating from same donor
  const existingRejected = { ...existingActive, status: 'Rejected' as const };
  const retryAfterReject = validateShortageAllocations({
    destinationProjectId: 'PR-A',
    itemId: 'ITM001',
    shortageQty: 20,
    relatedIssueNumber: 'ISS/2026-27/0010',
    existingActiveLinkedTransfers: [existingRejected],
    allocations: [{ sourceProjectId: 'PR-B', transferQuantity: 5 }],
    donors,
  });
  assert.equal(retryAfterReject.valid, true);
});

test('summarizeLinkedTransfersForIssue tracks pending, in-transit, received, and dispatch readiness', () => {
  const issue: Pick<
    OutwardStockEntry,
    | 'issueNumber'
    | 'projectId'
    | 'itemId'
    | 'variantId'
    | 'requiredQuantity'
    | 'issuedQuantity'
    | 'approvalStatus'
    | 'dispatchStatus'
  > = {
    issueNumber: 'ISS/2026-27/0012',
    projectId: 'PR-A',
    itemId: 'ITM001',
    requiredQuantity: 100,
    issuedQuantity: 100,
    approvalStatus: 'Pending',
    dispatchStatus: 'Draft',
  };

  const t1 = makeTransfer({
    transferNumber: 'TRF/2026-27/0001',
    relatedIssueNumber: 'ISS/2026-27/0012',
    sourceProjectId: 'PR-B',
    transferQuantity: 40,
    status: 'Dispatched / In Transit',
  });
  const t2 = makeTransfer({
    transferNumber: 'TRF/2026-27/0002',
    relatedIssueNumber: 'ISS/2026-27/0012',
    sourceProjectId: 'PR-C',
    transferQuantity: 30,
    status: 'Pending Approval',
  });

  // Before receipt: avail 30, 40 in transit, 30 pending -> not ready
  const before = summarizeLinkedTransfersForIssue(issue, [t1, t2], 30);
  assert.equal(before.isReadyToDispatch, false);
  assert.equal(before.shortageRemaining, 70);
  assert.equal(before.uncoveredShortage, 0);
  assert.equal(before.inTransitQty, 40);
  assert.equal(before.pendingApprovalQty, 30);

  // After t1 received: avail 70, 30 pending -> still not ready
  const partial = summarizeLinkedTransfersForIssue(
    issue,
    [{ ...t1, status: 'Received / Completed' }, t2],
    70,
  );
  assert.equal(partial.isReadyToDispatch, false);
  assert.equal(partial.receivedQty, 40);
  assert.equal(partial.shortageRemaining, 30);
  assert.equal(partial.uncoveredShortage, 0);

  // After both received: avail 100 -> ready to dispatch!
  const ready = summarizeLinkedTransfersForIssue(
    issue,
    [
      { ...t1, status: 'Received / Completed' },
      { ...t2, status: 'Received / Completed' },
    ],
    100,
  );
  assert.equal(ready.isReadyToDispatch, true);
  assert.equal(ready.receivedQty, 70);
  assert.equal(ready.shortageRemaining, 0);
  assert.equal(ready.uncoveredShortage, 0);
});
