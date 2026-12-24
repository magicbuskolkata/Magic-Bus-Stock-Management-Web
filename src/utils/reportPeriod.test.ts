import assert from 'node:assert/strict';
import test from 'node:test';
import type { OpeningStockEntry } from '../types/inventory';
import {
  findEarliestOpeningStockDate,
  formatStockSummaryReportPeriod,
} from './reportPeriod';

const SAMPLE_OPENING: OpeningStockEntry[] = [
  {
    openingEntryId: 'OP-1',
    openingDate: '2026-04-01',
    projectId: 'PRJ-A',
    projectName: 'Project A',
    itemId: 'IT-1',
    itemCode: 'ITC001',
    itemName: 'Item 1',
    categoryName: 'Sports',
    itemQuantity: 10,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'admin',
    entryTimestamp: '2026-04-01T00:00:00Z',
  },
  {
    openingEntryId: 'OP-2',
    openingDate: '2025-10-15',
    projectId: 'PRJ-B',
    projectName: 'Project B',
    itemId: 'IT-2',
    itemCode: 'ITC002',
    itemName: 'Item 2',
    categoryName: 'Sports',
    itemQuantity: 5,
    unit: 'Pcs',
    remarks: '',
    enteredBy: 'admin',
    entryTimestamp: '2025-10-15T00:00:00Z',
  },
];

test('findEarliestOpeningStockDate finds global and project-scoped min date', () => {
  assert.equal(findEarliestOpeningStockDate(SAMPLE_OPENING), '2025-10-15');
  assert.equal(
    findEarliestOpeningStockDate(SAMPLE_OPENING, { projectId: 'PRJ-A' }),
    '2026-04-01',
  );
  assert.equal(
    findEarliestOpeningStockDate(SAMPLE_OPENING, { projectId: 'PRJ-NONE' }),
    '2025-10-15',
  );
  assert.equal(findEarliestOpeningStockDate([]), undefined);
});

test('All FY with no date filters uses Opening Stock date to Today and includes FY range', () => {
  const sameFy = formatStockSummaryReportPeriod({
    openingStockDate: '2026-04-01',
    todayDate: '2026-12-23',
  });
  assert.equal(sameFy.combinedLabel, 'FY 2026-27 · 01-Apr-2026 to 23-Dec-2026');

  const crossFy = formatStockSummaryReportPeriod({
    openingStockDate: '2025-10-15',
    todayDate: '2026-12-23',
  });
  assert.equal(
    crossFy.combinedLabel,
    'FY 2025-26 – 2026-27 · 15-Oct-2025 to 23-Dec-2026',
  );
});

test('All FY with selected dates uses selected Date From / Date To or Today', () => {
  const fromOnly = formatStockSummaryReportPeriod({
    dateFrom: '2026-06-01',
    openingStockDate: '2025-10-15',
    todayDate: '2026-12-23',
  });
  assert.equal(fromOnly.combinedLabel, 'FY 2026-27 · 01-Jun-2026 to 23-Dec-2026');

  const both = formatStockSummaryReportPeriod({
    dateFrom: '2026-06-01',
    dateTo: '2026-11-30',
    openingStockDate: '2025-10-15',
    todayDate: '2026-12-23',
  });
  assert.equal(both.combinedLabel, 'FY 2026-27 · 01-Jun-2026 to 30-Nov-2026');

  const toOnly = formatStockSummaryReportPeriod({
    dateTo: '2026-09-30',
    openingStockDate: '2026-04-01',
    todayDate: '2026-12-23',
  });
  assert.equal(toOnly.combinedLabel, 'FY 2026-27 · 01-Apr-2026 to 30-Sep-2026');
});

test('Selected Financial Year uses FY label and clamps dates accurately', () => {
  const currentFy = formatStockSummaryReportPeriod({
    financialYear: '2026-27',
    openingStockDate: '2026-04-01',
    todayDate: '2026-12-23',
  });
  assert.equal(
    currentFy.combinedLabel,
    'FY 2026-27 · 01-Apr-2026 to 23-Dec-2026',
  );

  const pastFy = formatStockSummaryReportPeriod({
    financialYear: '2025-26',
    openingStockDate: '2026-04-01',
    todayDate: '2026-12-23',
  });
  assert.equal(pastFy.combinedLabel, 'FY 2025-26 · 01-Apr-2025 to 31-Mar-2026');

  const pastFyCustom = formatStockSummaryReportPeriod({
    financialYear: '2025-26',
    dateFrom: '2025-07-01',
    dateTo: '2026-08-01',
    todayDate: '2026-12-23',
  });
  assert.equal(
    pastFyCustom.combinedLabel,
    'FY 2025-26 · 01-Jul-2025 to 31-Mar-2026',
  );
});

test('No opening stock date falls back to Up to Today with current FY', () => {
  const res = formatStockSummaryReportPeriod({
    todayDate: '2026-12-23',
  });
  assert.equal(res.combinedLabel, 'FY 2026-27 · Up to 23-Dec-2026');
});
