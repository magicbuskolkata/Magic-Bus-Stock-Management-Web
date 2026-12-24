import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  VariantMaster,
} from '../types/inventory';
import {
  computeIssueVariantAvailability,
  formatOtherProjectsSummary,
  getEffectiveIssueDate,
} from './issueVariantAvailability';

const projects: ProjectMaster[] = [
  {
    projectId: 'PR1',
    projectName: 'Project Alpha',
    funderCode: 'F1',
    funderName: 'F1',
    sof: 'SOF1',
    location: 'Kolkata',
    projectedStartDate: '2026-01-01',
    projectedEndDate: '2026-12-31',
    department: 'Ops',
    center: 'C1',
    outreachTarget: 0,
    totalApprovedBudget: 0,
    activeStatus: 'Active',
  },
  {
    projectId: 'PR2',
    projectName: 'Project Beta',
    funderCode: 'F2',
    funderName: 'F2',
    sof: 'SOF2',
    location: 'Kolkata',
    projectedStartDate: '2026-01-01',
    projectedEndDate: '2026-12-31',
    department: 'Ops',
    center: 'C2',
    outreachTarget: 0,
    totalApprovedBudget: 0,
    activeStatus: 'Active',
  },
  {
    projectId: 'PR3',
    projectName: 'Project Gamma',
    funderCode: 'F3',
    funderName: 'F3',
    sof: 'SOF3',
    location: 'Kolkata',
    projectedStartDate: '2026-01-01',
    projectedEndDate: '2026-12-31',
    department: 'Ops',
    center: 'C3',
    outreachTarget: 0,
    totalApprovedBudget: 0,
    activeStatus: 'Active',
  },
];

const variants: VariantMaster[] = [
  {
    variantId: 'V-RED-S',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    variantSku: 'TSH-RED-S',
    brand: 'Magic Bus',
    size: 'S',
    color: 'Red',
    sleeveType: 'Half',
    modelSpec: '',
    activeStatus: 'Active',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  },
  {
    variantId: 'V-BLUE-M',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    variantSku: 'TSH-BLU-M',
    brand: 'Magic Bus',
    size: 'M',
    color: 'Blue',
    sleeveType: 'Half',
    modelSpec: '',
    activeStatus: 'Active',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  },
  {
    variantId: 'V-BLK-L',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    variantSku: 'TSH-BLK-L',
    brand: 'Magic Bus',
    size: 'L',
    color: 'Black',
    sleeveType: 'Full',
    modelSpec: '',
    activeStatus: 'Active',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  },
  {
    variantId: 'V-INACTIVE',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    variantSku: 'TSH-OLD',
    brand: '',
    size: 'XL',
    color: 'Grey',
    sleeveType: '',
    modelSpec: '',
    activeStatus: 'Inactive',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  },
  {
    variantId: 'V-OTHER-ITEM',
    itemId: 'ITM-CAP',
    itemCode: 'ITC018',
    itemName: 'Cap',
    variantSku: 'CAP-WHT',
    brand: '',
    size: 'Free',
    color: 'White',
    sleeveType: '',
    modelSpec: '',
    activeStatus: 'Active',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  },
];

const openingStock: OpeningStockEntry[] = [
  {
    openingEntryId: 'OPN-1',
    openingDate: '2026-04-01',
    projectId: 'PR1',
    projectName: 'Project Alpha',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    categoryName: 'Uniform',
    variantId: 'V-RED-S',
    variantSku: 'TSH-RED-S',
    itemQuantity: 10,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T00:00:00Z',
  },
  {
    openingEntryId: 'OPN-2',
    openingDate: '2026-04-01',
    projectId: 'PR2',
    projectName: 'Project Beta',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    categoryName: 'Uniform',
    variantId: 'V-BLUE-M',
    variantSku: 'TSH-BLU-M',
    itemQuantity: 8,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T00:00:00Z',
  },
  {
    openingEntryId: 'OPN-3',
    openingDate: '2026-04-01',
    projectId: 'PR3',
    projectName: 'Project Gamma',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    categoryName: 'Uniform',
    variantId: 'V-RED-S',
    variantSku: 'TSH-RED-S',
    itemQuantity: 4,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T00:00:00Z',
  },
];

const inwardsStock: InwardStockEntry[] = [
  {
    inwardEntryId: 'INW-1',
    grnDate: '2026-04-20',
    grnNo: 'GRN-1',
    poNo: 'PO-1',
    poDate: '2026-04-15',
    projectId: 'PR1',
    projectName: 'Project Alpha',
    vendorName: 'Vendor A',
    vendorInvoiceNo: 'INV-1',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    categoryName: 'Uniform',
    variantId: 'V-BLUE-M',
    variantSku: 'TSH-BLU-M',
    unit: 'Pcs',
    receivedQuantity: 5,
    acceptedQuantity: 5,
    rejectedQuantity: 0,
    unitRate: 100,
    gstRate: 0,
    gstAmount: 0,
    lineAmount: 500,
    receivingLocation: 'Kolkata',
    documentLink: '',
    postingStatus: 'Confirmed',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-20T00:00:00Z',
    remarks: '',
  },
  {
    inwardEntryId: 'INW-2',
    grnDate: '2026-04-25',
    grnNo: 'GRN-2',
    poNo: 'PO-2',
    poDate: '2026-04-20',
    projectId: 'PR2',
    projectName: 'Project Beta',
    vendorName: 'Vendor A',
    vendorInvoiceNo: 'INV-2',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    categoryName: 'Uniform',
    variantId: 'V-BLK-L',
    variantSku: 'TSH-BLK-L',
    unit: 'Pcs',
    receivedQuantity: 6,
    acceptedQuantity: 6,
    rejectedQuantity: 0,
    unitRate: 100,
    gstRate: 0,
    gstAmount: 0,
    lineAmount: 600,
    receivingLocation: 'Kolkata',
    documentLink: '',
    postingStatus: 'Confirmed',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-25T00:00:00Z',
    remarks: '',
  },
];

const outwardsStock: OutwardStockEntry[] = [
  {
    issueNumber: 'ISS-1',
    requisitionNo: 'REQ-1',
    requisitionDate: '2026-04-10',
    dispatchDate: '2026-04-10',
    receivedDate: '2026-04-10',
    projectId: 'PR1',
    projectName: 'Project Alpha',
    employeeId: 'EMP-1',
    employeeName: 'Staff A',
    itemId: 'ITM-TSHIRT',
    itemCode: 'ITC017',
    itemName: 'T-Shirt',
    categoryName: 'Uniform',
    variantId: 'V-RED-S',
    variantSku: 'TSH-RED-S',
    unit: 'Pcs',
    requiredQuantity: 10,
    issuedQuantity: 10,
    approvedBy: 'Admin',
    approvalStatus: 'Approved',
    dispatchStatus: 'Dispatched',
    documentLink: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-10T00:00:00Z',
    remarks: '',
  },
];

test('getEffectiveIssueDate prefers dispatchDate and falls back to requisitionDate', () => {
  assert.equal(getEffectiveIssueDate('2026-04-15', '2026-04-10'), '2026-04-15');
  assert.equal(getEffectiveIssueDate('', '2026-04-10'), '2026-04-10');
  assert.equal(getEffectiveIssueDate('  ', '  '), undefined);
});

test('computeIssueVariantAvailability shows only in-stock variants against selected project on that day', () => {
  // On 2026-04-05: PR1 has V-RED-S (10), PR2 has V-BLUE-M (8), PR3 has V-RED-S (4)
  // Future inward INW-1 on 2026-04-20 and outward OUT-1 on 2026-04-10 MUST NOT apply yet.
  const res = computeIssueVariantAvailability({
    projectId: 'PR1',
    itemId: 'ITM-TSHIRT',
    asOfDate: '2026-04-05',
    variants,
    projects,
    openingStock,
    inwardsStock,
    outwardsStock,
    interProjectTransfers: [] as InterProjectTransferEntry[],
  });

  assert.deepEqual(
    res.currentProjectAvailable.map((r) => [r.variantId, r.projectClosingStock]),
    [['V-RED-S', 10]],
  );
  // Other projects on 2026-04-05: V-BLUE-M (PR2: 8) and V-RED-S (PR3: 4). Never V-BLK-L (future), V-INACTIVE, or V-OTHER-ITEM.
  assert.deepEqual(
    res.otherProjectsAvailable.map((r) => [r.variantId, r.otherProjectsTotalStock]),
    [
      ['V-BLUE-M', 8],
      ['V-RED-S', 4],
    ],
  );
  assert.equal(res.otherProjectsOnlyCount, 1);
  assert.equal(formatOtherProjectsSummary(res.otherProjectsAvailable[0].otherProjectStocks), 'PR2: 8');
});

test('computeIssueVariantAvailability returns empty project list when depleted and exposes only other-project available variants', () => {
  // On 2026-04-12: PR1 issued all 10 of V-RED-S on 2026-04-10 -> 0 stock in PR1!
  // INW-1 (2026-04-20) and INW-2 (2026-04-25) have not arrived yet.
  const res = computeIssueVariantAvailability({
    projectId: 'PR1',
    itemId: 'ITM-TSHIRT',
    asOfDate: '2026-04-12',
    variants,
    projects,
    openingStock,
    inwardsStock,
    outwardsStock,
  });

  assert.equal(res.currentProjectAvailable.length, 0);
  assert.deepEqual(
    res.otherProjectsAvailable.map((r) => [r.variantId, r.otherProjectsTotalStock]),
    [
      ['V-BLUE-M', 8],
      ['V-RED-S', 4],
    ],
  );
  assert.equal(res.otherProjectsOnlyCount, 2);
});

test('computeIssueVariantAvailability includes future receipts once the selected date reaches them', () => {
  const res = computeIssueVariantAvailability({
    projectId: 'PR1',
    itemId: 'ITM-TSHIRT',
    asOfDate: '2026-04-26',
    variants,
    projects,
    openingStock,
    inwardsStock,
    outwardsStock,
  });

  assert.deepEqual(
    res.currentProjectAvailable.map((r) => [r.variantId, r.projectClosingStock]),
    [['V-BLUE-M', 5]],
  );
  assert.deepEqual(
    res.otherProjectsAvailable.map((r) => [r.variantId, r.otherProjectsTotalStock]),
    [
      ['V-BLUE-M', 8],
      ['V-BLK-L', 6],
      ['V-RED-S', 4],
    ],
  );
  assert.equal(res.otherProjectsOnlyCount, 2);
});
