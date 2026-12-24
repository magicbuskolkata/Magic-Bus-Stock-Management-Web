import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBrandStockSummary,
  buildCategoryStockSummary,
  buildColorStockSummary,
  buildItemSizeStockSummary,
  buildProjectItemStockLedger,
  buildSizeDistributionSummary,
  buildStockSummaryRows,
  calculateProjectItemStock,
  formatProjectLabel,
  generateVariantSku,
  getEffectiveInwardAcceptedQty,
  getEffectiveInwardRejectedQty,
  getPoReceiptSummary,
  getVariantAttributesLabel,
  isDuplicateInwardTransaction,
  LEGACY_UNSPECIFIED_VARIANT_ID,
  stripVariantSkuPrefix,
  validateOutwardDispatch,
  validateVariantCandidate,
} from './stockEngine';
import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  ItemMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  VariantMaster,
} from '../types/inventory';

const sampleItems: ItemMaster[] = [
  {
    itemId: 'ITM-0001',
    itemCode: 'MB-KIT-01',
    itemName: 'Youth Sports Kit',
    categoryId: 'CAT-0001',
    categoryName: 'Sports Equipment',
    unit: 'Set',
    minStockLevel: 10,
    reorderLevel: 15,
    defaultRate: 1200,
    activeStatus: 'Active',
    remarks: '',
    variantTracking: 'No',
  },
];

const sampleProjects: ProjectMaster[] = [
  {
    projectId: 'PRJ-KOL-01',
    projectName: 'Adolescent Empowerment Kolkata',
    funderCode: 'FND-01',
    funderName: 'Tata Trusts',
    sof: 'SOF-2026',
    location: 'Kolkata',
    projectedStartDate: '2026-04-01',
    projectedEndDate: '2027-03-31',
    department: 'Programmes',
    center: 'Salt Lake',
    outreachTarget: 500,
    totalApprovedBudget: 1500000,
    activeStatus: 'Active',
  },
  {
    projectId: 'PRJ-MUM-02',
    projectName: 'Livelihood Hub Mumbai',
    funderCode: 'FND-02',
    funderName: 'HDFC CSR',
    sof: 'SOF-2026-B',
    location: 'Mumbai',
    projectedStartDate: '2026-04-01',
    projectedEndDate: '2027-03-31',
    department: 'Livelihood',
    center: 'Andheri',
    outreachTarget: 350,
    totalApprovedBudget: 1200000,
    activeStatus: 'Active',
  },
];

const opening: OpeningStockEntry[] = [
  {
    openingEntryId: 'OPN-0001',
    openingDate: '2026-04-01',
    projectId: 'PRJ-KOL-01',
    projectName: 'Adolescent Empowerment Kolkata',
    itemId: 'ITM-0001',
    itemCode: 'MB-KIT-01',
    itemName: 'Youth Sports Kit',
    categoryName: 'Sports Equipment',
    itemQuantity: 20,
    unit: 'Set',
    remarks: 'Initial balance',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T10:00:00Z',
  },
  {
    openingEntryId: 'OPN-0002',
    openingDate: '2026-04-01',
    projectId: 'PRJ-MUM-02',
    projectName: 'Livelihood Hub Mumbai',
    itemId: 'ITM-0001',
    itemCode: 'MB-KIT-01',
    itemName: 'Youth Sports Kit',
    categoryName: 'Sports Equipment',
    itemQuantity: 50,
    unit: 'Set',
    remarks: 'Mumbai initial balance',
    enteredBy: 'Admin',
    entryTimestamp: '2026-04-01T10:00:00Z',
  },
];

const inwards: InwardStockEntry[] = [
  {
    inwardEntryId: 'INW-0001',
    grnDate: '2026-05-10',
    grnNo: 'GRN/2026-27/0001',
    poNo: 'PO0002305',
    poDate: '2026-05-01',
    projectId: 'PRJ-KOL-01',
    projectName: 'Adolescent Empowerment Kolkata',
    vendorName: 'Apex Sports',
    vendorInvoiceNo: 'INV-101',
    itemId: 'ITM-0001',
    itemCode: 'MB-KIT-01',
    itemName: 'Youth Sports Kit',
    categoryName: 'Sports Equipment',
    orderedQuantity: 30,
    receivedQuantity: 15,
    unit: 'Set',
    unitRate: 1200,
    gstRate: 18,
    gstAmount: 3240,
    lineAmount: 21240,
    receivingLocation: 'Kolkata Hub',
    documentLink: '',
    postingStatus: 'Confirmed',
    enteredBy: 'Manager',
    entryTimestamp: '2026-05-10T11:00:00Z',
    remarks: 'Partial receipt 1',
  },
  {
    inwardEntryId: 'INW-0002',
    grnDate: '2026-05-15',
    grnNo: 'GRN/2026-27/0002',
    poNo: 'PO0002305',
    poDate: '2026-05-01',
    projectId: 'PRJ-KOL-01',
    projectName: 'Adolescent Empowerment Kolkata',
    vendorName: 'Apex Sports',
    vendorInvoiceNo: 'INV-102',
    itemId: 'ITM-0001',
    itemCode: 'MB-KIT-01',
    itemName: 'Youth Sports Kit',
    categoryName: 'Sports Equipment',
    orderedQuantity: 30,
    receivedQuantity: 15,
    unit: 'Set',
    unitRate: 1200,
    gstRate: 18,
    gstAmount: 3240,
    lineAmount: 21240,
    receivingLocation: 'Kolkata Hub',
    documentLink: '',
    postingStatus: 'Draft',
    enteredBy: 'Manager',
    entryTimestamp: '2026-05-15T11:00:00Z',
    remarks: 'Unconfirmed draft must not increase stock',
  },
];

const outwards: OutwardStockEntry[] = [
  {
    issueNumber: 'ISS/2026-27/0001',
    requisitionNo: 'REQ-01',
    requisitionDate: '2026-05-20',
    projectId: 'PRJ-KOL-01',
    projectName: 'Adolescent Empowerment Kolkata',
    employeeName: 'Ananya Sen',
    employeeId: 'EMP-001',
    itemId: 'ITM-0001',
    itemCode: 'MB-KIT-01',
    itemName: 'Youth Sports Kit',
    categoryName: 'Sports Equipment',
    requiredQuantity: 10,
    issuedQuantity: 8,
    unit: 'Set',
    dispatchDate: '2026-05-21',
    approvedBy: 'Approver',
    approvalStatus: 'Approved',
    dispatchStatus: 'Dispatched',
    receivedDate: '2026-05-22',
    documentLink: '',
    enteredBy: 'Manager',
    entryTimestamp: '2026-05-21T09:00:00Z',
    remarks: 'Partial dispatch',
  },
  {
    issueNumber: 'ISS/2026-27/0002',
    requisitionNo: 'REQ-02',
    requisitionDate: '2026-05-25',
    projectId: 'PRJ-KOL-01',
    projectName: 'Adolescent Empowerment Kolkata',
    employeeName: 'Ananya Sen',
    employeeId: 'EMP-001',
    itemId: 'ITM-0001',
    itemCode: 'MB-KIT-01',
    itemName: 'Youth Sports Kit',
    categoryName: 'Sports Equipment',
    requiredQuantity: 12,
    issuedQuantity: 12,
    unit: 'Set',
    dispatchDate: '',
    approvedBy: '',
    approvalStatus: 'Pending',
    dispatchStatus: 'Draft',
    receivedDate: '',
    documentLink: '',
    enteredBy: 'Manager',
    entryTimestamp: '2026-05-25T09:00:00Z',
    remarks: 'Pending requisition must not reduce stock',
  },
];

test('calculateProjectItemStock segregates projects and ignores Draft/Pending transactions', () => {
  const kol = calculateProjectItemStock('PRJ-KOL-01', 'ITM-0001', opening, inwards, outwards);
  assert.deepEqual(kol, {
    openingQty: 20,
    inwardQty: 15,
    outwardQty: 8,
    closingStock: 27,
  });

  const mum = calculateProjectItemStock('PRJ-MUM-02', 'ITM-0001', opening, inwards, outwards);
  assert.deepEqual(mum, {
    openingQty: 50,
    inwardQty: 0,
    outwardQty: 0,
    closingStock: 50,
  });
});

test('validateOutwardDispatch blocks dispatch below available stock while permitting pending requisitions', () => {
  const blockedShortfall = validateOutwardDispatch({
    availableStock: 27,
    requiredQuantity: 30,
    issuedQuantity: 30,
    userRole: 'Approver',
  });
  assert.equal(blockedShortfall.valid, false);
  assert.equal(blockedShortfall.exceedsAvailableStock, true);
  assert.match(blockedShortfall.reason || '', /Insufficient project stock/i);

  const allowedPendingShortfall = validateOutwardDispatch({
    availableStock: 27,
    requiredQuantity: 30,
    issuedQuantity: 30,
    enforceAvailableStock: false,
    userRole: 'Stock Manager',
  });
  assert.equal(allowedPendingShortfall.valid, true);
  assert.equal(allowedPendingShortfall.exceedsAvailableStock, true);

  const blockedFromNegative = validateOutwardDispatch({
    availableStock: -5,
    requiredQuantity: 10,
    issuedQuantity: 10,
    userRole: 'Administrator',
  });
  assert.equal(blockedFromNegative.valid, false);
  assert.equal(blockedFromNegative.exceedsAvailableStock, true);

  const allowedPartial = validateOutwardDispatch({
    availableStock: 27,
    requiredQuantity: 30,
    issuedQuantity: 25,
    userRole: 'Stock Manager',
  });
  assert.equal(allowedPartial.valid, true);
  assert.equal(allowedPartial.exceedsAvailableStock, false);

  const exceedsRequired = validateOutwardDispatch({
    availableStock: 100,
    requiredQuantity: 10,
    issuedQuantity: 12,
    userRole: 'Administrator',
  });
  assert.equal(exceedsRequired.valid, false);

  const negativeIssued = validateOutwardDispatch({
    availableStock: 10,
    requiredQuantity: 5,
    issuedQuantity: -1,
    userRole: 'Administrator',
  });
  assert.equal(negativeIssued.valid, false);

  const zeroRequired = validateOutwardDispatch({
    availableStock: 10,
    requiredQuantity: 0,
    issuedQuantity: 0,
    userRole: 'Administrator',
  });
  assert.equal(zeroRequired.valid, false);

  const nanQty = validateOutwardDispatch({
    availableStock: 10,
    requiredQuantity: Number.NaN,
    issuedQuantity: 1,
    userRole: 'Administrator',
  });
  assert.equal(nanQty.valid, false);
});

test('PO receipt summary and duplicate inward prevention work accurately', () => {
  const summary = getPoReceiptSummary('PO0002305', 'ITM-0001', inwards);
  assert.equal(summary.totalReceived, 15);
  assert.equal(summary.receiptCount, 1);

  const dup = isDuplicateInwardTransaction(
    {
      grnNo: 'GRN/2026-27/0003',
      poNo: 'PO0002305',
      vendorInvoiceNo: 'INV-101',
      projectId: 'PRJ-KOL-01',
      itemId: 'ITM-0001',
    },
    inwards,
  );
  assert.equal(dup.duplicate, true);
});

test('ledger and category summary aggregate closing stock properly', () => {
  const ledger = buildProjectItemStockLedger({
    items: sampleItems,
    projects: sampleProjects,
    openingStock: opening,
    inwardsStock: inwards,
    outwardsStock: outwards,
  });
  assert.equal(ledger.length, 2);

  const cats = buildCategoryStockSummary({
    items: sampleItems,
    projects: sampleProjects,
    openingStock: opening,
    inwardsStock: inwards,
    outwardsStock: outwards,
  });
  assert.equal(cats[0].closingStock, 77);
});

test('generateVariantSku and validateVariantCandidate enforce unique SKUs and active attribute combos', () => {
  const sku1 = generateVariantSku(
    { itemCode: 'TSHIRT', brand: 'Nike', size: 'M', color: 'Blue', sleeveType: 'Half Sleeve' },
    [],
  );
  assert.equal(sku1, 'TSHIRT-NIKE-M-BLUE-HS');

  const skuCollision = generateVariantSku(
    { itemCode: 'TSHIRT', brand: 'Nike', size: 'M', color: 'Blue', sleeveType: 'Half Sleeve' },
    [sku1],
  );
  assert.equal(skuCollision, 'TSHIRT-NIKE-M-BLUE-HS-2');

  const existing: VariantMaster[] = [
    {
      variantId: 'VAR-0001',
      itemId: 'ITM-0002',
      itemCode: 'TSHIRT',
      itemName: 'T-Shirt',
      variantSku: 'TSHIRT-NIKE-M-BLUE-HS',
      brand: 'Nike',
      size: 'M',
      color: 'Blue',
      sleeveType: 'Half Sleeve',
      modelSpec: '',
      activeStatus: 'Active',
      remarks: '',
      createdBy: 'Admin',
      createdDate: '2026-04-01',
    },
  ];

  assert.equal(
    validateVariantCandidate({
      candidate: { itemId: 'ITM-0002', variantSku: 'VAR-EMPTY' },
      existingVariants: existing,
    }).valid,
    false,
  );
  assert.equal(
    validateVariantCandidate({
      candidate: {
        itemId: 'ITM-0002',
        variantSku: 'TSHIRT-NIKE-M-BLUE-HS',
        brand: 'Puma',
        size: 'L',
      },
      existingVariants: existing,
    }).valid,
    false,
  );
  assert.equal(
    validateVariantCandidate({
      candidate: {
        itemId: 'ITM-0002',
        variantSku: 'TSHIRT-DIFFERENT-SKU',
        brand: 'nike',
        size: ' m ',
        color: 'Blue',
        sleeveType: 'Half Sleeve',
      },
      existingVariants: existing,
    }).valid,
    false,
  );
  assert.equal(
    validateVariantCandidate({
      candidate: {
        itemId: 'ITM-0002',
        variantSku: 'TSHIRT-NIKE-L-RED-FS',
        brand: 'Nike',
        size: 'L',
        color: 'Red',
        sleeveType: 'Full Sleeve',
      },
      existingVariants: existing,
    }).valid,
    true,
  );
});

test('variant ledger segregates variants per project and inward Rejected qty never enters available stock', () => {
  const tshirtItem: ItemMaster = {
    itemId: 'ITM-0002',
    itemCode: 'TSHIRT',
    itemName: 'T-Shirt',
    categoryId: 'CAT-0001',
    categoryName: 'Apparel',
    unit: 'Nos',
    minStockLevel: 5,
    reorderLevel: 10,
    defaultRate: 300,
    activeStatus: 'Active',
    remarks: '',
    variantTracking: 'Yes',
  };
  const variants: VariantMaster[] = [
    {
      variantId: 'VAR-0001',
      itemId: 'ITM-0002',
      itemCode: 'TSHIRT',
      itemName: 'T-Shirt',
      variantSku: 'TSHIRT-NIKE-M-BLUE-HS',
      brand: 'Nike',
      size: 'M',
      color: 'Blue',
      sleeveType: 'Half Sleeve',
      modelSpec: 'DryFit',
      activeStatus: 'Active',
      remarks: '',
      createdBy: 'Admin',
      createdDate: '2026-04-01',
    },
    {
      variantId: 'VAR-0002',
      itemId: 'ITM-0002',
      itemCode: 'TSHIRT',
      itemName: 'T-Shirt',
      variantSku: 'TSHIRT-PUMA-L-RED-FS',
      brand: 'Puma',
      size: 'L',
      color: 'Red',
      sleeveType: 'Full Sleeve',
      modelSpec: 'Cotton',
      activeStatus: 'Active',
      remarks: '',
      createdBy: 'Admin',
      createdDate: '2026-04-01',
    },
  ];

  const varOpening: OpeningStockEntry[] = [
    {
      openingEntryId: 'OPN-V1',
      openingDate: '2026-04-01',
      projectId: 'PRJ-KOL-01',
      projectName: 'Adolescent Empowerment Kolkata',
      itemId: 'ITM-0002',
      itemCode: 'TSHIRT',
      itemName: 'T-Shirt',
      categoryName: 'Apparel',
      itemQuantity: 10,
      unit: 'Nos',
      remarks: '',
      enteredBy: 'Admin',
      entryTimestamp: '2026-04-01T09:00:00Z',
      variantId: 'VAR-0001',
      variantSku: 'TSHIRT-NIKE-M-BLUE-HS',
    },
    {
      openingEntryId: 'OPN-LEGACY',
      openingDate: '2026-03-01',
      projectId: 'PRJ-KOL-01',
      projectName: 'Adolescent Empowerment Kolkata',
      itemId: 'ITM-0002',
      itemCode: 'TSHIRT',
      itemName: 'T-Shirt',
      categoryName: 'Apparel',
      itemQuantity: 4,
      unit: 'Nos',
      remarks: 'Tagged legacy balance',
      enteredBy: 'Admin',
      entryTimestamp: '2026-03-01T09:00:00Z',
      variantId: LEGACY_UNSPECIFIED_VARIANT_ID,
      variantSku: LEGACY_UNSPECIFIED_VARIANT_ID,
    },
  ];

  const varInwards: InwardStockEntry[] = [
    {
      inwardEntryId: 'INW-V1',
      grnDate: '2026-05-05',
      grnNo: 'GRN/V/001',
      poNo: 'PO-V1',
      poDate: '2026-05-01',
      projectId: 'PRJ-KOL-01',
      projectName: 'Adolescent Empowerment Kolkata',
      vendorName: 'Apparel Vendor',
      vendorInvoiceNo: 'INV-V1',
      itemId: 'ITM-0002',
      itemCode: 'TSHIRT',
      itemName: 'T-Shirt',
      categoryName: 'Apparel',
      orderedQuantity: 20,
      receivedQuantity: 20,
      acceptedQuantity: 15,
      rejectedQuantity: 5,
      unit: 'Nos',
      unitRate: 300,
      gstRate: 5,
      gstAmount: 225,
      lineAmount: 4725,
      receivingLocation: 'Kolkata',
      documentLink: '',
      postingStatus: 'Confirmed',
      enteredBy: 'Manager',
      entryTimestamp: '2026-05-05T10:00:00Z',
      remarks: '5 rejected for stitching defect',
      variantId: 'VAR-0001',
      variantSku: 'TSHIRT-NIKE-M-BLUE-HS',
    },
    {
      inwardEntryId: 'INW-V2',
      grnDate: '2026-05-06',
      grnNo: 'GRN/V/002',
      poNo: 'PO-V2',
      poDate: '2026-05-01',
      projectId: 'PRJ-KOL-01',
      projectName: 'Adolescent Empowerment Kolkata',
      vendorName: 'Apparel Vendor',
      vendorInvoiceNo: 'INV-V2',
      itemId: 'ITM-0002',
      itemCode: 'TSHIRT',
      itemName: 'T-Shirt',
      categoryName: 'Apparel',
      orderedQuantity: 8,
      receivedQuantity: 8,
      acceptedQuantity: 8,
      rejectedQuantity: 0,
      unit: 'Nos',
      unitRate: 300,
      gstRate: 5,
      gstAmount: 120,
      lineAmount: 2520,
      receivingLocation: 'Kolkata',
      documentLink: '',
      postingStatus: 'Confirmed',
      enteredBy: 'Manager',
      entryTimestamp: '2026-05-06T10:00:00Z',
      remarks: '',
      variantId: 'VAR-0002',
      variantSku: 'TSHIRT-PUMA-L-RED-FS',
    },
  ];

  const varOutwards: OutwardStockEntry[] = [
    {
      issueNumber: 'ISS/V/001',
      requisitionNo: 'REQ-V1',
      requisitionDate: '2026-05-10',
      projectId: 'PRJ-KOL-01',
      projectName: 'Adolescent Empowerment Kolkata',
      employeeName: 'Ananya Sen',
      employeeId: 'EMP-001',
      itemId: 'ITM-0002',
      itemCode: 'TSHIRT',
      itemName: 'T-Shirt',
      categoryName: 'Apparel',
      requiredQuantity: 5,
      issuedQuantity: 5,
      unit: 'Nos',
      dispatchDate: '2026-05-11',
      approvedBy: 'Approver',
      approvalStatus: 'Approved',
      dispatchStatus: 'Dispatched',
      receivedDate: '2026-05-11',
      documentLink: '',
      enteredBy: 'Manager',
      entryTimestamp: '2026-05-11T09:00:00Z',
      remarks: '',
      variantId: 'VAR-0001',
      variantSku: 'TSHIRT-NIKE-M-BLUE-HS',
    },
  ];

  assert.equal(getEffectiveInwardAcceptedQty(varInwards[0]), 15);
  assert.equal(getEffectiveInwardRejectedQty(varInwards[0]), 5);

  const var1Stock = calculateProjectItemStock(
    'PRJ-KOL-01',
    'ITM-0002',
    varOpening,
    varInwards,
    varOutwards,
    undefined,
    undefined,
    'VAR-0001',
  );
  // 10 opening + 15 accepted (NOT 20 received) - 5 dispatched = 20
  assert.deepEqual(var1Stock, {
    openingQty: 10,
    inwardQty: 15,
    outwardQty: 5,
    closingStock: 20,
  });

  const var2Stock = calculateProjectItemStock(
    'PRJ-KOL-01',
    'ITM-0002',
    varOpening,
    varInwards,
    varOutwards,
    undefined,
    undefined,
    'VAR-0002',
  );
  assert.deepEqual(var2Stock, {
    openingQty: 0,
    inwardQty: 8,
    outwardQty: 0,
    closingStock: 8,
  });

  const dbSlice = {
    items: [tshirtItem],
    variants,
    projects: sampleProjects,
    openingStock: varOpening,
    inwardsStock: varInwards,
    outwardsStock: varOutwards,
  };

  const ledger = buildProjectItemStockLedger(dbSlice);
  assert.equal(ledger.length, 3); // LEGACY-UNSPECIFIED, VAR-0001, VAR-0002 stay segregated

  const summaryRows = buildStockSummaryRows(dbSlice);
  assert.equal(summaryRows.find((r) => r.variantId === 'VAR-0001')?.stockInHand, 20);
  assert.equal(summaryRows.find((r) => r.variantId === 'VAR-0002')?.stockInHand, 8);
  assert.equal(summaryRows.find((r) => r.variantId === LEGACY_UNSPECIFIED_VARIANT_ID)?.stockInHand, 4);

  const sizeRows = buildItemSizeStockSummary(dbSlice);
  assert.equal(sizeRows.find((r) => r.size === 'M')?.closingStock, 20);
  assert.equal(sizeRows.find((r) => r.size === 'L')?.closingStock, 8);

  const brandRows = buildBrandStockSummary(dbSlice);
  assert.equal(brandRows.find((r) => r.brand === 'Nike')?.closingStock, 20);
  assert.equal(brandRows.find((r) => r.brand === 'Puma')?.closingStock, 8);

  const colorRows = buildColorStockSummary(dbSlice);
  assert.equal(colorRows.find((r) => r.color === 'Blue')?.closingStock, 20);
  assert.equal(colorRows.find((r) => r.color === 'Red')?.closingStock, 8);

  const sizeDist = buildSizeDistributionSummary(dbSlice);
  assert.equal(sizeDist.length, 1);
  assert.equal(sizeDist[0].size, 'M');
  assert.equal(sizeDist[0].totalIssuedQty, 5);
});

test('formatProjectLabel places Project Id before Project Name without duplicating', () => {
  assert.equal(
    formatProjectLabel('PR3514', 'FIFA Foundation(FFH)-Adol-Joynagar-Jan26 to Dec26'),
    'PR3514 — FIFA Foundation(FFH)-Adol-Joynagar-Jan26 to Dec26',
  );
  assert.equal(formatProjectLabel('PR3514', ''), 'PR3514');
  assert.equal(formatProjectLabel('', 'Project Alpha'), 'Project Alpha');
  assert.equal(formatProjectLabel('PR3514', 'PR3514'), 'PR3514');
  assert.equal(formatProjectLabel('PR3514', 'PR3514 — Project Alpha'), 'PR3514 — Project Alpha');
});

test('stockEngine handles historical dateTo mid-transit transfers and populates variant attribute transfer fields', () => {
  const tshirt: ItemMaster = {
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    categoryId: 'CAT-A',
    categoryName: 'Apparel',
    unit: 'Pcs',
    minStockLevel: 2,
    reorderLevel: 5,
    defaultRate: 200,
    activeStatus: 'Active',
    remarks: '',
    variantTracking: 'Yes',
  };
  const variant: VariantMaster = {
    variantId: 'VAR-M',
    itemId: 'ITM-TS',
    itemCode: 'TS-01',
    itemName: 'Jersey',
    variantSku: 'TS-01-NIKE-M-BLUE',
    brand: 'Nike',
    size: 'M',
    color: 'Blue',
    sleeveType: 'Half Sleeve',
    modelSpec: '',
    activeStatus: 'Active',
    remarks: '',
    createdBy: 'Admin',
    createdDate: '2026-04-01',
  };
  const op: OpeningStockEntry[] = [
    {
      openingEntryId: 'OPN-1',
      openingDate: '2026-04-01',
      projectId: 'PRJ-KOL-01',
      projectName: 'Kolkata Youth Hub',
      itemId: 'ITM-TS',
      itemCode: 'TS-01',
      itemName: 'Jersey',
      categoryName: 'Apparel',
      variantId: 'VAR-M',
      variantSku: 'TS-01-NIKE-M-BLUE',
      itemQuantity: 20,
      unit: 'Pcs',
      remarks: '',
      enteredBy: 'Admin',
      entryTimestamp: '2026-04-01T09:00:00Z',
    },
  ];
  const transfers: InterProjectTransferEntry[] = [
    {
      transferNumber: 'TRF/2026-27/0001',
      transferDate: '2026-04-01',
      sourceProjectId: 'PRJ-KOL-01',
      sourceProjectName: 'Kolkata Youth Hub',
      destinationProjectId: 'PRJ-MUM-01',
      destinationProjectName: 'Mumbai Youth Hub',
      itemId: 'ITM-TS',
      itemCode: 'TS-01',
      itemName: 'Jersey',
      categoryName: 'Apparel',
      variantId: 'VAR-M',
      variantSku: 'TS-01-NIKE-M-BLUE',
      sourceAvailableQty: 20,
      transferQuantity: 6,
      unit: 'Pcs',
      status: 'Received / Completed',
      approvedBy: 'Admin',
      approvalDate: '2026-04-01',
      dispatchedBy: 'Admin',
      dispatchDate: '2026-04-02',
      receivedBy: 'Admin',
      receivedDate: '2026-04-08',
      documentLink: '',
      remarks: '',
      createdBy: 'Admin',
      createdAt: '2026-04-01T10:00:00Z',
      sheetSyncStatus: 'synced',
    },
  ];

  // Mid-transit on 2026-04-05
  const srcMid = calculateProjectItemStock('PRJ-KOL-01', 'ITM-TS', op, [], [], undefined, '2026-04-05', 'VAR-M', transfers);
  const dstMid = calculateProjectItemStock('PRJ-MUM-01', 'ITM-TS', op, [], [], undefined, '2026-04-05', 'VAR-M', transfers);
  assert.equal(srcMid.closingStock, 14);
  assert.equal(srcMid.transferOutQty, 6);
  assert.equal(srcMid.inTransitOutQty, 6);
  assert.equal(dstMid.closingStock, 0);
  assert.equal(dstMid.transferInQty, 0);
  assert.equal(dstMid.inTransitInQty, 6);

  const slice = {
    items: [tshirt],
    variants: [variant],
    projects: sampleProjects,
    openingStock: op,
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: transfers,
  };
  const sizeRow = buildItemSizeStockSummary(slice, { dateTo: '2026-04-05' })[0];
  const brandRow = buildBrandStockSummary(slice, { dateTo: '2026-04-05' })[0];
  const colorRow = buildColorStockSummary(slice, { dateTo: '2026-04-05' })[0];
  for (const r of [sizeRow, brandRow, colorRow]) {
    assert.equal(r.transferOutQty, 6);
    assert.equal(r.transferInQty, 0);
    assert.equal(r.inTransitOutQty, 6);
    assert.equal(r.inTransitInQty, 6);
    assert.equal(r.closingStock, 14);
  }
});

test('getVariantAttributesLabel and stripVariantSkuPrefix omit Variant SKU cleanly', () => {
  assert.equal(
    getVariantAttributesLabel({
      variantId: 'VAR-1',
      variantSku: 'SKU-9INC',
      size: '9 Inch',
    }),
    '9 Inch',
  );
  assert.equal(
    getVariantAttributesLabel({
      variantId: 'VAR-2',
      variantSku: 'TS-01-NIKE-M-RED',
      brand: 'Nike',
      size: 'M',
      color: 'Red',
    }),
    'Nike / M / Red',
  );
  assert.equal(stripVariantSkuPrefix('SKU-9INC — 9 Inch', 'SKU-9INC'), '9 Inch');
  assert.equal(stripVariantSkuPrefix('TS-01-NIKE-M-RED — Nike / M / Red', 'TS-01-NIKE-M-RED'), 'Nike / M / Red');
  assert.equal(stripVariantSkuPrefix('SKU-ONLY', 'SKU-ONLY'), 'N/A');
  assert.equal(stripVariantSkuPrefix('N/A', ''), 'N/A');
  assert.equal(stripVariantSkuPrefix('', ''), 'N/A');
});


