import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  EmployeeMaster,
  ItemMaster,
  OutwardStockEntry,
  VariantMaster,
} from '../types/inventory';
import {
  buildRequisitionFormFromEntries,
  computeRequisitionTotals,
  DEFAULT_RECIPIENT_LOCATION,
  DEFAULT_RECIPIENT_TITLE,
  formatEmployeeNameAndId,
  formatParticularsLabel,
  formatQuantityWithUnit,
  formatRequisitionDate,
  formatVariantDetails,
  padRequisitionRows,
} from './requisitionForm';
import { LEGACY_UNSPECIFIED_VARIANT_ID } from './stockEngine';

function makeOutward(overrides: Partial<OutwardStockEntry> = {}): OutwardStockEntry {
  return {
    issueNumber: 'ISS-001',
    requisitionNo: 'REQ-100',
    requisitionDate: '2026-12-23',
    projectId: 'PR3958',
    projectName: 'Jasper, Coles Medlock & Think Beyond',
    employeeId: 'EMP-101',
    employeeName: 'Rahul Sen',
    itemId: 'ITEM-1',
    itemCode: 'TSH-01',
    itemName: 'T-Shirts',
    categoryName: 'Apparel',
    requiredQuantity: 2,
    issuedQuantity: 0,
    unit: 'Pcs',
    dispatchDate: '',
    approvedBy: '',
    approvalStatus: 'Pending',
    dispatchStatus: 'Draft',
    receivedDate: '',
    documentLink: '',
    remarks: '',
    entryTimestamp: '2026-12-23T09:00:00Z',
    enteredBy: 'admin',
    ...overrides,
  };
}

test('formatRequisitionDate formats ISO dates as DD-MMM-YYYY and preserves other text', () => {
  assert.equal(formatRequisitionDate('2026-12-23'), '23-Dec-2026');
  assert.equal(formatRequisitionDate('2025-04-01T10:20:00Z'), '01-Apr-2025');
  assert.equal(formatRequisitionDate('23-Dec-2026'), '23-Dec-2026');
  assert.equal(formatRequisitionDate(''), '');
});

test('formatVariantDetails produces structured readable attributes without SKU clutter', () => {
  assert.equal(
    formatVariantDetails({
      variantId: 'VIT-004',
      variantSku: 'SKU-SURREY-M',
      brand: 'SURREY',
      size: 'M (38)',
      color: 'Navy',
      sleeveType: 'Half Sleeve',
      modelSpec: '',
    }),
    'Brand: SURREY · Size: M (38) · Color: Navy · Half Sleeve',
  );
  assert.equal(
    formatVariantDetails({
      variantId: 'VIT-003',
      variantSku: 'SKU-9INC',
      brand: '',
      size: '9 Inch',
      color: '',
      sleeveType: '',
      modelSpec: '',
    }),
    'Size: 9 Inch',
  );
  assert.equal(
    formatVariantDetails({
      variantId: 'VIT-001',
      variantSku: 'SKU-2024',
      brand: 'MAGIC BUS',
      size: '',
      color: '',
      sleeveType: '',
      modelSpec: '2024 Diary',
    }),
    'Brand: MAGIC BUS · Spec: 2024 Diary',
  );
  assert.equal(
    formatVariantDetails({ variantId: LEGACY_UNSPECIFIED_VARIANT_ID }),
    'Historical / Unspecified',
  );
  assert.equal(formatVariantDetails(null), '');
});

test('formatParticularsLabel includes clean variant attributes without empty suffixes', () => {
  assert.equal(formatParticularsLabel('T-Shirts', 'Nike / L / Red'), 'T-Shirts (Nike / L / Red)');
  assert.equal(formatParticularsLabel('Cap', ''), 'Cap');
  assert.equal(formatParticularsLabel('Cap', 'N/A'), 'Cap');
});

test('formatQuantityWithUnit formats quantities and keeps blank for pending zero/empty', () => {
  assert.equal(formatQuantityWithUnit(2, 'Pcs'), '2 Pcs.');
  assert.equal(formatQuantityWithUnit(1, 'Pair'), '1 Pair');
  assert.equal(formatQuantityWithUnit(10, 'Nos'), '10 Nos.');
  assert.equal(formatQuantityWithUnit(0, 'Pcs'), '');
  assert.equal(formatQuantityWithUnit(0, 'Pcs', { allowZero: true }), '0 Pcs.');
  assert.equal(formatQuantityWithUnit('', 'Pcs'), '');
  assert.equal(formatQuantityWithUnit(null, 'Pcs'), '');
});

test('formatEmployeeNameAndId avoids duplicating ID when already present', () => {
  assert.equal(formatEmployeeNameAndId('Rahul Sen', 'EMP-101'), 'Rahul Sen (EMP-101)');
  assert.equal(formatEmployeeNameAndId('Rahul Sen (EMP-101)', 'EMP-101'), 'Rahul Sen (EMP-101)');
  assert.equal(formatEmployeeNameAndId('Rahul Sen', ''), 'Rahul Sen');
});

test('padRequisitionRows always pads to at least 15 rows and grows past 15 when needed', () => {
  const short = padRequisitionRows([
    {
      itemName: 'T-Shirts',
      variantDetails: 'Size: L',
      particulars: 'T-Shirts',
      requiredQty: 2,
      issuedQty: null,
      requiredQtyDisplay: '2 Pcs.',
      issuedQtyDisplay: '',
    },
  ]);
  assert.equal(short.length, 15);
  assert.equal(short[0].serialNo, 1);
  assert.equal(short[0].isBlank, false);
  assert.equal(short[0].variantDetails, 'Size: L');
  assert.equal(short[1].serialNo, 2);
  assert.equal(short[1].isBlank, true);
  assert.equal(short[1].variantDetails, '');
  assert.equal(short[14].serialNo, 15);
  assert.equal(short[14].isBlank, true);

  const manyLines = Array.from({ length: 18 }, (_, i) => ({
    itemName: `Item ${i + 1}`,
    particulars: `Item ${i + 1}`,
    requiredQty: 1,
    issuedQty: 1,
    requiredQtyDisplay: '1 Pc.',
    issuedQtyDisplay: '1 Pc.',
  }));
  const grown = padRequisitionRows(manyLines);
  assert.equal(grown.length, 18);
  assert.equal(grown[17].serialNo, 18);
  assert.equal(grown[17].isBlank, false);
});

test('computeRequisitionTotals summarizes single-unit and mixed-unit quantities accurately', () => {
  const mixedTotals = computeRequisitionTotals([
    {
      itemName: 'T-Shirts',
      variantDetails: 'Brand: SURREY · Size: M',
      particulars: 'T-Shirts',
      requiredQty: 3,
      issuedQty: 3,
      unit: 'Pcs',
      requiredQtyDisplay: '3 Pcs.',
      issuedQtyDisplay: '3 Pcs.',
    },
    {
      itemName: 'Shoes',
      variantDetails: '',
      particulars: 'Shoes',
      requiredQty: 2,
      issuedQty: null,
      unit: 'Pair',
      requiredQtyDisplay: '2 Pair',
      issuedQtyDisplay: '',
    },
  ]);
  assert.equal(mixedTotals.itemCount, 2);
  assert.equal(mixedTotals.variantLineCount, 1);
  assert.equal(mixedTotals.totalRequiredDisplay, '5 units');
  assert.equal(mixedTotals.totalIssuedDisplay, '3 Pcs.');

  const sameUnitTotals = computeRequisitionTotals([
    {
      itemName: 'T-Shirts',
      variantDetails: 'Size: M',
      particulars: 'T-Shirts',
      requiredQty: 3,
      issuedQty: null,
      unit: 'Pcs',
      requiredQtyDisplay: '3 Pcs.',
      issuedQtyDisplay: '',
    },
    {
      itemName: 'Cap',
      variantDetails: '',
      particulars: 'Cap',
      requiredQty: 2,
      issuedQty: null,
      unit: 'Pcs',
      requiredQtyDisplay: '2 Pcs.',
      issuedQtyDisplay: '',
    },
  ]);
  assert.equal(sameUnitTotals.totalRequiredDisplay, '5 Pcs.');
  assert.equal(sameUnitTotals.totalIssuedDisplay, '');
});

test('buildRequisitionFormFromEntries separates item name and variantDetails cleanly with remarks and no SKU clutter', () => {
  const entry1 = makeOutward({
    issueNumber: 'ISS-001',
    requisitionNo: 'REQ-500',
    itemId: 'ITEM-1',
    itemName: 'T-Shirts',
    variantId: 'VAR-1',
    variantSku: 'TSH-BLK-L-001',
    requiredQuantity: 2,
    issuedQuantity: 0,
    dispatchStatus: 'Draft',
    remarks: 'Approved by Md Salim',
  });
  const entry2 = makeOutward({
    issueNumber: 'ISS-002',
    requisitionNo: 'REQ-500',
    itemId: 'ITEM-2',
    itemName: 'Cap',
    requiredQuantity: 5,
    issuedQuantity: 0,
    unit: 'Nos',
    dispatchStatus: 'Draft',
    remarks: 'Approved by Md Salim',
  });
  const unrelated = makeOutward({
    issueNumber: 'ISS-003',
    requisitionNo: 'REQ-999',
    itemId: 'ITEM-3',
    itemName: 'Shoes',
  });

  const itemMap = new Map<string, ItemMaster>([
    [
      'ITEM-1',
      {
        itemId: 'ITEM-1',
        itemCode: 'TSH-01',
        itemName: 'T-Shirts',
        categoryId: 'CAT-1',
        categoryName: 'Apparel',
        unit: 'Pcs',
        minStockLevel: 5,
        reorderLevel: 10,
        defaultRate: 250,
        activeStatus: 'Active',
        remarks: '',
        variantTracking: 'Yes',
      },
    ],
  ]);

  const variantMap = new Map<string, VariantMaster>([
    [
      'VAR-1',
      {
        variantId: 'VAR-1',
        itemId: 'ITEM-1',
        itemCode: 'TSH-01',
        itemName: 'T-Shirts',
        variantSku: 'TSH-BLK-L-001',
        brand: 'Magic Bus',
        size: 'L',
        color: 'Black',
        sleeveType: 'Half Sleeve',
        modelSpec: '',
        activeStatus: 'Active',
        remarks: '',
        createdBy: 'admin',
        createdDate: '2026-12-01',
      },
    ],
  ]);

  const employeeMap = new Map<string, EmployeeMaster>([
    [
      'EMP-101',
      {
        employeeId: 'EMP-101',
        employeeName: 'Rahul Sen',
        designation: 'District Coordinator',
        department: 'Programs',
        location: 'Kolkata',
        contact: '9876543210',
        activeStatus: 'Active',
      },
    ],
  ]);

  const data = buildRequisitionFormFromEntries([entry1, entry2, unrelated], {
    targetEntry: entry1,
    employeeMap,
    itemMap,
    variantMap,
  });

  assert.equal(data.requisitionNo, 'REQ-500');
  assert.equal(data.requisitionDate, '23-Dec-2026');
  assert.equal(data.employeeDesignation, 'District Coordinator');
  assert.equal(data.recipientTitle, DEFAULT_RECIPIENT_TITLE);
  assert.equal(data.recipientLocation, DEFAULT_RECIPIENT_LOCATION);
  assert.equal(data.remarks, 'Approved by Md Salim');
  assert.equal(data.lines.length, 2);
  assert.equal(data.lines[0].particulars, 'T-Shirts');
  assert.equal(
    data.lines[0].variantDetails,
    'Brand: Magic Bus · Size: L · Color: Black · Half Sleeve',
  );
  assert.equal(data.lines[0].variantDetails?.includes('TSH-BLK-L-001'), false);
  assert.equal(data.lines[0].requiredQtyDisplay, '2 Pcs.');
  assert.equal(data.lines[0].issuedQtyDisplay, '');
  assert.equal(data.lines[1].particulars, 'Cap');
  assert.equal(data.lines[1].variantDetails, '');
  assert.equal(data.lines[1].requiredQtyDisplay, '5 Nos.');
  assert.equal(data.isDispatched, false);
});

test('buildRequisitionFormFromEntries falls back to single row when requisitionNo is blank and shows issued qty when dispatched', () => {
  const rowA = makeOutward({
    issueNumber: 'ISS-010',
    requisitionNo: '',
    requiredQuantity: 4,
    issuedQuantity: 4,
    dispatchStatus: 'Dispatched',
    dispatchDate: '2026-12-24',
    receivedDate: '2026-12-25',
    approvedBy: 'DPM Kolkata',
    locationName: 'Siliguri Hub',
  });
  const rowB = makeOutward({
    issueNumber: 'ISS-011',
    requisitionNo: '',
    itemName: 'Bottle',
  });

  const data = buildRequisitionFormFromEntries([rowA, rowB], {
    targetEntry: rowA,
  });

  assert.equal(data.lines.length, 1);
  assert.equal(data.lines[0].issuedQtyDisplay, '4 Pcs.');
  assert.equal(data.isDispatched, true);
  assert.equal(data.dispatchDate, '24-Dec-2026');
  assert.equal(data.receivedDate, '25-Dec-2026');
  assert.equal(data.approvedBy, 'DPM Kolkata');
  assert.equal(data.recipientLocation, 'Siliguri Hub');
  assert.equal(data.employeeDesignation, undefined);
});
