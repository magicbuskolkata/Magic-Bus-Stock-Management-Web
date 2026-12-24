import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  ItemMaster,
  LocationMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  VariantMaster,
} from '../types/inventory';
import { validateTransferCandidate } from './interProjectTransfer';
import {
  LOCATION_REQUIRED_MESSAGE,
  UNSPECIFIED_LOCATION_FILTER,
  UNSPECIFIED_LOCATION_LABEL,
  buildLocationIndex,
  collectAvailableFinancialYears,
  countMissingLocationRecords,
  dateToFinancialYear,
  deriveLocationsFromDatabase,
  formatLocationLabel,
  generateLocationCode,
  getFinancialYearDateRange,
  matchesLocationFilter,
  mergeLocationsFromSheet,
  normalizeLocationCode,
  normalizeLocationName,
  validateLocationCandidate,
  validateMandatoryLocation,
} from './locationHelpers';
import {
  buildItemLocationBreakdown,
  buildLocationStockSummaryCards,
  buildLocationSummaryList,
  buildProjectLocationItemStockLedger,
  calculateProjectLocationItemStock,
} from './locationStock';
import {
  buildDonorStockKey,
  findDonorProjectsForItem,
  validateShortageAllocations,
} from './outwardShortageTransfer';
import { buildStockReportData } from './reportBuilders';
import { validateOutwardDispatch } from './stockEngine';

const LOC_A: LocationMaster = {
  locationId: 'LOC-0001',
  locationCode: 'MUM-HUB',
  locationName: 'Mumbai Hub',
  locationType: 'Warehouse / Store',
  address: 'Andheri East',
  city: 'Mumbai',
  state: 'Maharashtra',
  activeStatus: 'Active',
  remarks: '',
};

const LOC_B: LocationMaster = {
  locationId: 'LOC-0002',
  locationCode: 'PUN-STR',
  locationName: 'Pune Store',
  locationType: 'Warehouse / Store',
  address: 'Hinjewadi',
  city: 'Pune',
  state: 'Maharashtra',
  activeStatus: 'Active',
  remarks: '',
};

const LOCATIONS = [LOC_A, LOC_B];

const PROJECTS = [
  { projectId: 'PR-1', projectName: 'Youth Skills Mumbai', funderName: 'F1', location: 'Mumbai', activeStatus: 'Active' },
  { projectId: 'PR-2', projectName: 'Childhood Pune', funderName: 'F2', location: 'Pune', activeStatus: 'Active' },
] as unknown as ProjectMaster[];

const ITEMS = [
  {
    itemId: 'ITM-1',
    itemCode: 'KIT-001',
    itemName: 'Training Kit',
    categoryName: 'Kits',
    unit: 'Nos',
    minStockLevel: 10,
    reorderLevel: 15,
    variantTracking: 'No',
    activeStatus: 'Active',
  },
  {
    itemId: 'ITM-2',
    itemCode: 'TSH-001',
    itemName: 'Polo T-Shirt',
    categoryName: 'Apparel',
    unit: 'Pcs',
    minStockLevel: 5,
    reorderLevel: 10,
    variantTracking: 'Yes',
    activeStatus: 'Active',
  },
] as unknown as ItemMaster[];

const VARIANTS = [
  {
    variantId: 'VAR-1',
    itemId: 'ITM-2',
    variantSku: 'TSH-001-L-RED',
    brand: 'Magic',
    size: 'L',
    color: 'Red',
    activeStatus: 'Active',
  },
] as unknown as VariantMaster[];

function makeOpening(overrides: Partial<OpeningStockEntry>): OpeningStockEntry {
  return {
    openingEntryId: 'OP-1',
    openingDate: '2026-04-01',
    projectId: 'PR-1',
    projectName: 'Youth Skills Mumbai',
    itemId: 'ITM-1',
    itemCode: 'KIT-001',
    itemName: 'Training Kit',
    categoryName: 'Kits',
    itemQuantity: 50,
    unit: 'Nos',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T09:00:00Z',
    remarks: '',
    ...overrides,
  } as OpeningStockEntry;
}

function makeInward(overrides: Partial<InwardStockEntry>): InwardStockEntry {
  return {
    inwardEntryId: 'INW-1',
    grnNo: 'GRN-0001',
    grnDate: '2026-04-05',
    poNo: 'PO-1',
    poDate: '2026-04-01',
    vendorName: 'Vendor A',
    vendorInvoiceNo: 'INV-1',
    invoiceDate: '2026-04-05',
    projectId: 'PR-1',
    projectName: 'Youth Skills Mumbai',
    itemId: 'ITM-1',
    itemCode: 'KIT-001',
    itemName: 'Training Kit',
    categoryName: 'Kits',
    receivedQuantity: 20,
    acceptedQuantity: 20,
    rejectedQuantity: 0,
    unit: 'Nos',
    unitRate: 100,
    lineAmount: 2000,
    documentLink: '',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-05T09:00:00Z',
    remarks: '',
    postingStatus: 'Confirmed',
    ...overrides,
  } as InwardStockEntry;
}

function makeOutward(overrides: Partial<OutwardStockEntry>): OutwardStockEntry {
  return {
    issueNumber: 'ISS-0001',
    requisitionNo: 'REQ-0001',
    requisitionDate: '2026-04-10',
    projectId: 'PR-1',
    projectName: 'Youth Skills Mumbai',
    employeeName: 'Asha',
    employeeId: 'EMP-1',
    itemId: 'ITM-1',
    itemCode: 'KIT-001',
    itemName: 'Training Kit',
    categoryName: 'Kits',
    requiredQuantity: 10,
    issuedQuantity: 10,
    unit: 'Nos',
    dispatchDate: '2026-04-10',
    approved: 'Yes',
    approvalStatus: 'Approved',
    dispatchStatus: 'Dispatched',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-10T09:00:00Z',
    ...overrides,
  } as unknown as OutwardStockEntry;
}

function makeTransfer(overrides: Partial<InterProjectTransferEntry>): InterProjectTransferEntry {
  return {
    transferNumber: 'TRF/2026-27/0001',
    transferDate: '2026-04-08',
    sourceProjectId: 'PR-1',
    sourceProjectName: 'Youth Skills Mumbai',
    destinationProjectId: 'PR-1',
    destinationProjectName: 'Youth Skills Mumbai',
    sourceLocationId: LOC_A.locationId,
    sourceLocationName: LOC_A.locationName,
    destinationLocationId: LOC_B.locationId,
    destinationLocationName: LOC_B.locationName,
    itemId: 'ITM-1',
    itemCode: 'KIT-001',
    itemName: 'Training Kit',
    categoryName: 'Kits',
    sourceAvailableQty: 50,
    transferQuantity: 15,
    unit: 'Nos',
    status: 'Dispatched / In Transit',
    dispatchDate: '2026-04-08',
    dispatchedBy: 'Admin',
    receivedBy: '',
    receivedDate: '',
    approvedBy: 'Admin',
    approvalDate: '2026-04-08',
    remarks: '',
    documentLink: '',
    createdBy: 'Admin',
    createdAt: '2026-04-08T08:00:00Z',
    ...overrides,
  } as InterProjectTransferEntry;
}

test('location normalization, code generation, formatting, and validation rules', () => {
  assert.equal(normalizeLocationName('  Mumbai   Hub  '), 'mumbai hub');
  assert.equal(normalizeLocationCode('mum hub/01!'), 'MUM-HUB-01');
  assert.equal(generateLocationCode('Mumbai Hub', []), 'MUMBAI-HUB');
  assert.equal(generateLocationCode('Mumbai Hub', ['MUMBAI-HUB']), 'MUMBAI-HUB-2');
  assert.equal(formatLocationLabel(LOC_A), 'Mumbai Hub (MUM-HUB)');
  assert.equal(formatLocationLabel(null), UNSPECIFIED_LOCATION_LABEL);

  // Reserved historical name rejected
  const reserved = validateLocationCandidate({
    candidate: { locationName: '  unspecified location (historical) ' },
    existingLocations: LOCATIONS,
  });
  assert.equal(reserved.valid, false);
  assert.equal(reserved.statusCode, 400);

  // Duplicate name (case/whitespace normalized) -> 409
  const dupName = validateLocationCandidate({
    candidate: { locationName: 'mumbai   hub', locationCode: 'NEW-1' },
    existingLocations: LOCATIONS,
  });
  assert.equal(dupName.valid, false);
  assert.equal(dupName.statusCode, 409);

  // Duplicate code -> 409
  const dupCode = validateLocationCandidate({
    candidate: { locationName: 'Delhi Hub', locationCode: 'mum-hub' },
    existingLocations: LOCATIONS,
  });
  assert.equal(dupCode.valid, false);
  assert.equal(dupCode.statusCode, 409);

  // Same record excluded during edit -> valid
  const editSelf = validateLocationCandidate({
    candidate: { locationName: 'Mumbai Hub', locationCode: 'MUM-HUB', activeStatus: 'Inactive' },
    existingLocations: LOCATIONS,
    excludeLocationId: LOC_A.locationId,
  });
  assert.equal(editSelf.valid, true);

  // Length limits and invalid status
  assert.equal(
    validateLocationCandidate({
      candidate: { locationName: 'A'.repeat(161) },
      existingLocations: [],
    }).valid,
    false,
  );
  assert.equal(
    validateLocationCandidate({
      candidate: { locationName: 'Valid', activeStatus: 'Archived' },
      existingLocations: [],
    }).valid,
    false,
  );
});

test('deriveLocationsFromDatabase and mergeLocationsFromSheet deduplicate non-destructively', () => {
  const inwards = [
    makeInward({ receivingLocation: 'navi mumbai center' }),
    makeInward({ inwardEntryId: 'INW-2', receivingLocation: 'Navi Mumbai Center' }),
    makeInward({ inwardEntryId: 'INW-3', receivingLocation: '' }),
    makeInward({ inwardEntryId: 'INW-4', receivingLocation: UNSPECIFIED_LOCATION_LABEL }),
  ];
  const derived = deriveLocationsFromDatabase({ inwardsStock: inwards });
  assert.equal(derived.length, 1);
  assert.equal(derived[0].locationName, 'Navi Mumbai Center');
  // Blank historical row remains untouched
  assert.equal(inwards[2].receivingLocation, '');
  assert.equal(inwards[2].locationId, undefined);

  const merged = mergeLocationsFromSheet(
    [LOC_A, LOC_B],
    [{ ...LOC_A, locationName: 'Mumbai Central Hub' }],
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].locationName, 'Mumbai Central Hub');
  assert.equal(merged[1].locationId, LOC_B.locationId);
});

test('strict location-wise stock isolation and dispatch validation never substitute overall project stock', () => {
  const openingStock = [
    makeOpening({ locationId: LOC_A.locationId, locationName: LOC_A.locationName, itemQuantity: 50 }),
  ];

  const stockA = calculateProjectLocationItemStock({
    projectId: 'PR-1',
    locationIdOrName: LOC_A.locationId,
    itemId: 'ITM-1',
    openingStock,
    inwardsStock: [],
    outwardsStock: [],
    locations: LOCATIONS,
  });
  const stockB = calculateProjectLocationItemStock({
    projectId: 'PR-1',
    locationIdOrName: LOC_B.locationId,
    itemId: 'ITM-1',
    openingStock,
    inwardsStock: [],
    outwardsStock: [],
    locations: LOCATIONS,
  });

  assert.equal(stockA.closingStock, 50);
  assert.equal(stockB.closingStock, 0);

  const checkB = validateOutwardDispatch({
    availableStock: stockB.closingStock,
    issuedQuantity: 10,
    requiredQuantity: 10,
    userRole: 'Administrator',
    locationLabel: LOC_B.locationName,
  });
  assert.equal(checkB.valid, false);
  assert.match(checkB.reason || '', /Pune Store/);

  const checkA = validateOutwardDispatch({
    availableStock: stockA.closingStock,
    issuedQuantity: 10,
    requiredQuantity: 10,
    userRole: 'Stock Manager',
    locationLabel: LOC_A.locationName,
  });
  assert.equal(checkA.valid, true);
});

test('same-project cross-location, identical-route, and cross-project transfer lifecycle', () => {
  // Identical (project, location) blocked
  const sameRoute = validateTransferCandidate({
    sourceProjectId: 'PR-1',
    destinationProjectId: 'PR-1',
    sourceLocationId: LOC_A.locationId,
    destinationLocationId: LOC_A.locationId,
    requireLocations: true,
    itemId: 'ITM-1',
    transferQuantity: 10,
    availableStock: 50,
  });
  assert.equal(sameRoute.valid, false);

  // Same project, different locations allowed
  const crossLoc = validateTransferCandidate({
    sourceProjectId: 'PR-1',
    destinationProjectId: 'PR-1',
    sourceLocationId: LOC_A.locationId,
    destinationLocationId: LOC_B.locationId,
    requireLocations: true,
    itemId: 'ITM-1',
    transferQuantity: 15,
    availableStock: 50,
  });
  assert.equal(crossLoc.valid, true);

  const openingStock = [
    makeOpening({ locationId: LOC_A.locationId, locationName: LOC_A.locationName, itemQuantity: 50 }),
  ];

  // In-transit deducts source and tracks in-transit without raising destination closingStock
  const inTransit = makeTransfer({ status: 'Dispatched / In Transit', transferQuantity: 15 });
  const srcMid = calculateProjectLocationItemStock({
    projectId: 'PR-1',
    locationIdOrName: LOC_A.locationId,
    itemId: 'ITM-1',
    openingStock,
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: [inTransit],
    locations: LOCATIONS,
  });
  const dstMid = calculateProjectLocationItemStock({
    projectId: 'PR-1',
    locationIdOrName: LOC_B.locationId,
    itemId: 'ITM-1',
    openingStock,
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: [inTransit],
    locations: LOCATIONS,
  });
  assert.equal(srcMid.closingStock, 35);
  assert.equal(srcMid.transferOutQty, 15);
  assert.equal(srcMid.inTransitOutQty, 15);
  assert.equal(dstMid.closingStock, 0);
  assert.equal(dstMid.inTransitInQty, 15);

  // Received clears in-transit and raises destination closingStock
  const received = makeTransfer({
    status: 'Received / Completed',
    transferQuantity: 15,
    receivedDate: '2026-04-09',
  });
  const dstDone = calculateProjectLocationItemStock({
    projectId: 'PR-1',
    locationIdOrName: LOC_B.locationId,
    itemId: 'ITM-1',
    openingStock,
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: [received],
    locations: LOCATIONS,
  });
  assert.equal(dstDone.closingStock, 15);
  assert.equal(dstDone.transferInQty, 15);
  assert.equal(dstDone.inTransitInQty, 0);

  // Cross-project cross-location transfer PR-1/A -> PR-2/B
  const crossProj = makeTransfer({
    transferNumber: 'TRF/2026-27/0002',
    destinationProjectId: 'PR-2',
    destinationProjectName: 'Childhood Pune',
    destinationLocationId: LOC_B.locationId,
    destinationLocationName: LOC_B.locationName,
    transferQuantity: 10,
    status: 'Received / Completed',
    receivedDate: '2026-04-11',
  });
  const pr2B = calculateProjectLocationItemStock({
    projectId: 'PR-2',
    locationIdOrName: LOC_B.locationId,
    itemId: 'ITM-1',
    openingStock,
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: [received, crossProj],
    locations: LOCATIONS,
  });
  assert.equal(pr2B.closingStock, 10);
});

test('legacy blank-location rows bucket under Unspecified Location without leaking into named locations', () => {
  const index = buildLocationIndex(LOCATIONS);
  const legacyOp = makeOpening({ openingEntryId: 'OP-LEG', itemQuantity: 12 });
  const namedOp = makeOpening({
    openingEntryId: 'OP-A',
    locationId: LOC_A.locationId,
    locationName: LOC_A.locationName,
    itemQuantity: 30,
  });

  assert.equal(matchesLocationFilter(legacyOp, UNSPECIFIED_LOCATION_FILTER, index), true);
  assert.equal(matchesLocationFilter(namedOp, UNSPECIFIED_LOCATION_FILTER, index), false);
  assert.equal(matchesLocationFilter(legacyOp, LOC_A.locationId, index), false);

  const db = {
    items: ITEMS,
    projects: PROJECTS,
    variants: VARIANTS,
    locations: LOCATIONS,
    openingStock: [legacyOp, namedOp],
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: [],
  };

  const fullLedger = buildProjectLocationItemStockLedger(db);
  assert.equal(fullLedger.length, 2);
  const unspecRow = fullLedger.find((r) => r.isUnspecifiedLocation);
  assert.ok(unspecRow);
  assert.equal(unspecRow.locationName, UNSPECIFIED_LOCATION_LABEL);
  assert.equal(unspecRow.closingStock, 12);

  const onlyUnspec = buildProjectLocationItemStockLedger(db, {
    locationId: UNSPECIFIED_LOCATION_FILTER,
  });
  assert.equal(onlyUnspec.length, 1);
  assert.equal(onlyUnspec[0].closingStock, 12);
});

test('donor discovery and shortage allocation validation include same-project other locations', () => {
  const openingStock = [
    makeOpening({
      openingEntryId: 'OP-1',
      projectId: 'PR-1',
      locationId: LOC_A.locationId,
      locationName: LOC_A.locationName,
      itemQuantity: 25,
    }),
    makeOpening({
      openingEntryId: 'OP-2',
      projectId: 'PR-2',
      projectName: 'Childhood Pune',
      locationId: LOC_B.locationId,
      locationName: LOC_B.locationName,
      itemQuantity: 10,
    }),
  ];

  assert.equal(
    buildDonorStockKey('PR-1', 'ITM-1', '', LOC_A.locationId),
    'PR-1::ITM-1::::LOC-0001',
  );

  const donors = findDonorProjectsForItem({
    destinationProjectId: 'PR-1',
    destinationLocationId: LOC_B.locationId,
    itemId: 'ITM-1',
    projects: PROJECTS,
    locations: LOCATIONS,
    openingStock,
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: [],
  });

  // Both PR-1@LOC_A (same project, other location) and PR-2@LOC_B are surfaced
  assert.equal(donors.length, 2);
  const sameProjDonor = donors.find(
    (d) => d.projectId === 'PR-1' && d.locationId === LOC_A.locationId,
  );
  assert.ok(sameProjDonor);
  assert.equal(sameProjDonor.closingStock, 25);

  // Valid allocation
  const ok = validateShortageAllocations({
    destinationProjectId: 'PR-1',
    destinationLocationId: LOC_B.locationId,
    locations: LOCATIONS,
    itemId: 'ITM-1',
    shortageQty: 30,
    allocations: [
      {
        sourceProjectId: 'PR-1',
        sourceProjectName: 'Youth Skills Mumbai',
        sourceLocationId: LOC_A.locationId,
        sourceLocationName: LOC_A.locationName,
        transferQuantity: 20,
      },
      {
        sourceProjectId: 'PR-2',
        sourceProjectName: 'Childhood Pune',
        sourceLocationId: LOC_B.locationId,
        sourceLocationName: LOC_B.locationName,
        transferQuantity: 10,
      },
    ],
    donors,
  });
  assert.equal(ok.valid, true);

  // Self-route rejected
  const selfRoute = validateShortageAllocations({
    destinationProjectId: 'PR-1',
    destinationLocationId: LOC_B.locationId,
    locations: LOCATIONS,
    itemId: 'ITM-1',
    shortageQty: 10,
    allocations: [
      {
        sourceProjectId: 'PR-1',
        sourceProjectName: 'Youth Skills Mumbai',
        sourceLocationId: LOC_B.locationId,
        sourceLocationName: LOC_B.locationName,
        transferQuantity: 5,
      },
    ],
    donors,
  });
  assert.equal(selfRoute.valid, false);

  // Duplicate donor route rejected
  const dup = validateShortageAllocations({
    destinationProjectId: 'PR-1',
    destinationLocationId: LOC_B.locationId,
    locations: LOCATIONS,
    itemId: 'ITM-1',
    shortageQty: 20,
    allocations: [
      {
        sourceProjectId: 'PR-1',
        sourceProjectName: 'Youth Skills Mumbai',
        sourceLocationId: LOC_A.locationId,
        sourceLocationName: LOC_A.locationName,
        transferQuantity: 10,
      },
      {
        sourceProjectId: 'PR-1',
        sourceProjectName: 'Youth Skills Mumbai',
        sourceLocationId: LOC_A.locationId,
        sourceLocationName: LOC_A.locationName,
        transferQuantity: 10,
      },
    ],
    donors,
  });
  assert.equal(dup.valid, false);

  // Overdraft rejected
  const over = validateShortageAllocations({
    destinationProjectId: 'PR-1',
    destinationLocationId: LOC_B.locationId,
    locations: LOCATIONS,
    itemId: 'ITM-1',
    shortageQty: 40,
    allocations: [
      {
        sourceProjectId: 'PR-1',
        sourceProjectName: 'Youth Skills Mumbai',
        sourceLocationId: LOC_A.locationId,
        sourceLocationName: LOC_A.locationName,
        transferQuantity: 30,
      },
    ],
    donors,
  });
  assert.equal(over.valid, false);
});

test('financial year helpers, KPI summaries, breakdown, and location-stock report builder', () => {
  assert.deepEqual(getFinancialYearDateRange('2026-27'), {
    dateFrom: '2026-04-01',
    dateTo: '2027-03-31',
  });
  assert.deepEqual(getFinancialYearDateRange('FY 2025-2026'), {
    dateFrom: '2025-04-01',
    dateTo: '2026-03-31',
  });
  assert.equal(dateToFinancialYear('2026-03-31'), '2025-26');
  assert.equal(dateToFinancialYear('2026-04-01'), '2026-27');

  const db = {
    items: ITEMS,
    projects: PROJECTS,
    variants: VARIANTS,
    locations: LOCATIONS,
    openingStock: [
      makeOpening({ locationId: LOC_A.locationId, locationName: LOC_A.locationName, itemQuantity: 20 }),
      makeOpening({
        openingEntryId: 'OP-2',
        locationId: LOC_B.locationId,
        locationName: LOC_B.locationName,
        itemQuantity: 10,
      }),
    ],
    inwardsStock: [
      makeInward({ locationId: LOC_A.locationId, receivingLocation: LOC_A.locationName, acceptedQuantity: 5, receivedQuantity: 5 }),
    ],
    outwardsStock: [
      makeOutward({ locationId: LOC_B.locationId, locationName: LOC_B.locationName, issuedQuantity: 10 }),
    ],
    interProjectTransfers: [],
  };

  const fys = collectAvailableFinancialYears(db);
  assert.ok(fys.includes('2026-27'));

  const ledger = buildProjectLocationItemStockLedger(db);
  const cards = buildLocationStockSummaryCards(ledger);
  assert.equal(cards.totalLocations, 2);
  assert.equal(cards.totalUniqueItems, 1);
  assert.equal(cards.totalStockQuantity, 25);
  assert.equal(cards.locationsWithAvailableStock, 1);
  assert.equal(cards.itemsWithZeroStock, 1);

  const summary = buildLocationSummaryList(db);
  assert.equal(summary.length, 2);
  const sumA = summary.find((s) => s.locationId === LOC_A.locationId);
  assert.equal(sumA?.totalStockQty, 25);

  const breakdown = buildItemLocationBreakdown(db, 'ITM-1');
  assert.equal(breakdown.length, 2);

  const repAll = buildStockReportData(db, 'location-stock');
  assert.equal(repAll.rows.length, 2);

  const repA = buildStockReportData(db, 'location-stock', { locationId: LOC_A.locationId });
  assert.equal(repA.rows.length, 1);
  assert.equal(repA.rows[0][3], 'Mumbai Hub');
  assert.equal(repA.rows[0][15], 25);
});

test('validateMandatoryLocation rejects blank, unknown, and inactive locations with exact message', () => {
  const inactiveLoc: LocationMaster = {
    ...LOC_B,
    locationId: 'LOC-INACTIVE',
    locationName: 'Old Godown',
    activeStatus: 'Inactive',
  };
  const locations = [LOC_A, inactiveLoc];

  assert.equal(
    LOCATION_REQUIRED_MESSAGE,
    'Location is mandatory. Please select a Location before proceeding.',
  );

  for (const blank of ['', '   ', null, undefined]) {
    const res = validateMandatoryLocation(blank, locations);
    assert.equal(res.valid, false);
    assert.equal(res.error, LOCATION_REQUIRED_MESSAGE);
  }

  const unknown = validateMandatoryLocation('LOC-9999', locations);
  assert.equal(unknown.valid, false);
  assert.ok(unknown.error?.startsWith(LOCATION_REQUIRED_MESSAGE));

  const inactive = validateMandatoryLocation(inactiveLoc.locationId, locations);
  assert.equal(inactive.valid, false);
  assert.ok(inactive.error?.startsWith(LOCATION_REQUIRED_MESSAGE));

  const valid = validateMandatoryLocation(LOC_A.locationId.toLowerCase(), locations);
  assert.equal(valid.valid, true);
  assert.equal(valid.location?.locationId, LOC_A.locationId);
});

test('countMissingLocationRecords counts only genuinely unspecified records', () => {
  const entries = [
    makeOpening({ openingEntryId: 'OP-1', locationId: LOC_A.locationId, locationName: LOC_A.locationName }),
    makeOpening({ openingEntryId: 'OP-2' }),
    makeOpening({ openingEntryId: 'OP-3', locationName: 'Legacy Hub' }),
    makeOpening({ openingEntryId: 'OP-4', locationName: UNSPECIFIED_LOCATION_LABEL }),
  ];
  assert.equal(countMissingLocationRecords(entries, LOCATIONS), 2);
});
