import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDocumentFileName,
  formatSequentialNumber,
  generateMasterCode,
  generateNextRequisitionNo,
  generateNextSequence,
  getIndianFinancialYear,
} from './numberGenerator';

test('getIndianFinancialYear uses April-March fiscal calendar', () => {
  assert.equal(getIndianFinancialYear('2026-04-01'), '2026-27');
  assert.equal(getIndianFinancialYear('2026-12-01'), '2026-27');
  assert.equal(getIndianFinancialYear('2027-03-31'), '2026-27');
  assert.equal(getIndianFinancialYear('2026-03-31'), '2025-26');
  assert.equal(getIndianFinancialYear('2026-01-15'), '2025-26');
});

test('generateNextSequence increments per prefix and fiscal year without duplicates', () => {
  const existing = ['GRN/2026-27/0001', 'GRN/2026-27/0003', 'GRN/2025-26/0099'];
  assert.equal(generateNextSequence('GRN', existing, '2026-12-01'), 'GRN/2026-27/0004');
  assert.equal(generateNextSequence('ISS', existing, '2026-12-01'), 'ISS/2026-27/0001');
  assert.equal(formatSequentialNumber('ISS', '2026-27', 12), 'ISS/2026-27/0012');
});

test('generateMasterCode increments sequentially', () => {
  assert.equal(generateMasterCode('ITM', ['ITM-0001', 'ITM-0004']), 'ITM-0005');
  assert.equal(generateMasterCode('DOC', []), 'DOC-0001');
});

test('generateNextRequisitionNo increments from highest numeric REQ suffix regardless of row count', () => {
  assert.equal(generateNextRequisitionNo([]), 'REQ-0001');
  assert.equal(
    generateNextRequisitionNo([
      'REQ-0001',
      'REQ-0002',
      ...Array.from({ length: 15 }, () => 'REQ-0003'),
    ]),
    'REQ-0004',
  );
  assert.equal(generateNextRequisitionNo(['REQ-0001', 'REQ-0005', 'REQ-0002']), 'REQ-0006');
  assert.equal(generateNextRequisitionNo(['req-0003', ' REQ-2 ']), 'REQ-0004');
  assert.equal(generateNextRequisitionNo(['REQ-3']), 'REQ-0004');
  assert.equal(generateNextRequisitionNo(['REQ-9999']), 'REQ-10000');
  assert.equal(
    generateNextRequisitionNo([
      null,
      undefined,
      '',
      '   ',
      'REQ-1-OVER',
      'REQ-V1',
      'REQ-SCAN',
      'MANUAL/2026/05',
      'REQ-0004',
    ]),
    'REQ-0005',
  );
});

test('formatDocumentFileName sanitizes slashes and spaces for Google Drive', () => {
  assert.equal(
    formatDocumentFileName('GRN/2026-27/0001', 'Youth Skilling Kolkata', '2026-12-01'),
    'GRN-2026-27-0001_Youth_Skilling_Kolkata_2026-12-01.pdf',
  );
});
