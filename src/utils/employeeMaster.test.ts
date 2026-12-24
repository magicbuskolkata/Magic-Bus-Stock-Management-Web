import assert from 'node:assert/strict';
import test from 'node:test';
import type { EmployeeMaster, OutwardStockEntry } from '../types/inventory';
import {
  countEmployeeOutwardReferences,
  mergeEmployeesFromSheet,
  normalizeEmployeeId,
  normalizeEmployeeName,
  validateEmployeeCandidate,
} from './employeeMaster';

function makeEmployee(overrides: Partial<EmployeeMaster> = {}): EmployeeMaster {
  return {
    employeeId: 'EMP-101',
    employeeName: 'Riya Das',
    designation: 'Coordinator',
    department: 'Programs',
    location: 'Kolkata',
    contact: 'riya@magicbusindia.org',
    activeStatus: 'Active',
    remarks: '',
    ...overrides,
  };
}

test('normalizeEmployeeId and normalizeEmployeeName collapse whitespace cleanly', () => {
  assert.equal(normalizeEmployeeId('  13269  '), '13269');
  assert.equal(normalizeEmployeeName('  SUBHAJIT   SARKAR '), 'SUBHAJIT SARKAR');
});

test('validateEmployeeCandidate enforces required fields and case-insensitive uniqueness', () => {
  const existing = [makeEmployee({ employeeId: 'EMP-101', employeeName: 'Riya Das' })];

  assert.equal(
    validateEmployeeCandidate({
      candidate: { employeeId: '', employeeName: 'Test User' },
      existingEmployees: existing,
    }).valid,
    false,
  );
  assert.equal(
    validateEmployeeCandidate({
      candidate: { employeeId: 'EMP-102', employeeName: '' },
      existingEmployees: existing,
    }).valid,
    false,
  );

  const dupCheck = validateEmployeeCandidate({
    candidate: { employeeId: 'emp-101', employeeName: 'Someone Else' },
    existingEmployees: existing,
  });
  assert.equal(dupCheck.valid, false);
  assert.equal(dupCheck.statusCode, 409);

  // Editing same employee ID passes when excluded
  assert.equal(
    validateEmployeeCandidate({
      candidate: { employeeId: 'EMP-101', employeeName: 'Riya Das Updated' },
      existingEmployees: existing,
      excludeEmployeeId: 'EMP-101',
    }).valid,
    true,
  );

  assert.equal(
    validateEmployeeCandidate({
      candidate: { employeeId: 'EMP-102', employeeName: 'Amit Roy' },
      existingEmployees: existing,
    }).valid,
    true,
  );
});

test('countEmployeeOutwardReferences counts matching outward records case-insensitively', () => {
  const rows = [
    { employeeId: '13269' },
    { employeeId: ' 13269 ' },
    { employeeId: '99999' },
  ] as OutwardStockEntry[];

  assert.equal(countEmployeeOutwardReferences('13269', rows), 2);
  assert.equal(countEmployeeOutwardReferences('00000', rows), 0);
});

test('mergeEmployeesFromSheet merges remote rows, keeps unsynced local additions, and honors pending deletes', () => {
  const local = [
    makeEmployee({ employeeId: 'EMP-101', employeeName: 'Riya Das' }),
    makeEmployee({ employeeId: 'EMP-999', employeeName: 'New Local Staff' }),
  ];
  const remote = [
    makeEmployee({ employeeId: 'EMP-101', employeeName: 'Riya Das (Sheet)' }),
    makeEmployee({ employeeId: 'EMP-202', employeeName: 'Deleted Soon' }),
    makeEmployee({ employeeId: 'EMP-303', employeeName: 'Remote Staff' }),
  ];

  const merged = mergeEmployeesFromSheet(local, remote, {
    pendingDeleteIds: ['EMP-202'],
  });

  assert.deepEqual(
    merged.map((e) => e.employeeId),
    ['EMP-101', 'EMP-303', 'EMP-999'],
  );
  assert.equal(merged[0].employeeName, 'Riya Das (Sheet)');
  assert.equal(merged[2].employeeName, 'New Local Staff');
});
