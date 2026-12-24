import type { EmployeeMaster, OutwardStockEntry } from '../types/inventory';

export const EMPLOYEE_MASTER_SHEET_NAME = 'Employee Master';

export interface EmployeeValidationResult {
  valid: boolean;
  reason?: string;
  statusCode?: number;
}

export function normalizeEmployeeId(raw?: string | null): string {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

export function normalizeEmployeeName(raw?: string | null): string {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

export function validateEmployeeCandidate(params: {
  candidate: Partial<EmployeeMaster>;
  existingEmployees: EmployeeMaster[];
  excludeEmployeeId?: string;
}): EmployeeValidationResult {
  const empId = normalizeEmployeeId(params.candidate.employeeId);
  const empName = normalizeEmployeeName(params.candidate.employeeName);

  if (!empId) {
    return { valid: false, reason: 'Employee ID is required.', statusCode: 400 };
  }
  if (empId.length > 60) {
    return { valid: false, reason: 'Employee ID must be 60 characters or fewer.', statusCode: 400 };
  }
  if (!empName) {
    return { valid: false, reason: 'Employee Name is required.', statusCode: 400 };
  }
  if (empName.length > 160) {
    return { valid: false, reason: 'Employee Name must be 160 characters or fewer.', statusCode: 400 };
  }

  const excludeKey = normalizeEmployeeId(params.excludeEmployeeId).toLowerCase();
  const targetKey = empId.toLowerCase();

  const duplicate = (params.existingEmployees || []).find((emp) => {
    const key = normalizeEmployeeId(emp.employeeId).toLowerCase();
    if (!key) return false;
    if (excludeKey && key === excludeKey) return false;
    return key === targetKey;
  });

  if (duplicate) {
    return {
      valid: false,
      reason: `Employee ID "${empId}" already exists (${duplicate.employeeName}).`,
      statusCode: 409,
    };
  }

  return { valid: true };
}

export function countEmployeeOutwardReferences(
  employeeId: string,
  outwardsStock: OutwardStockEntry[] = [],
): number {
  const target = normalizeEmployeeId(employeeId).toLowerCase();
  if (!target) return 0;
  return outwardsStock.filter(
    (row) => normalizeEmployeeId(row.employeeId).toLowerCase() === target,
  ).length;
}

/**
 * Merges remote Google Sheet "Employee Master" rows with local database rows.
 * Preserves local records when remote is empty and avoids silently dropping
 * locally added records that have not yet been written to the remote sheet.
 */
export function mergeEmployeesFromSheet(
  localEmployees: EmployeeMaster[] = [],
  remoteEmployees: EmployeeMaster[] = [],
  options?: {
    pendingDeleteIds?: string[];
  },
): EmployeeMaster[] {
  const deletedSet = new Set(
    (options?.pendingDeleteIds || []).map((id) => normalizeEmployeeId(id).toLowerCase()).filter(Boolean),
  );

  if (!Array.isArray(remoteEmployees) || remoteEmployees.length === 0) {
    return (Array.isArray(localEmployees) ? localEmployees : []).filter(
      (e) => !deletedSet.has(normalizeEmployeeId(e.employeeId).toLowerCase()),
    );
  }

  const merged: EmployeeMaster[] = [];
  const seenIds = new Set<string>();

  for (const raw of remoteEmployees) {
    const id = normalizeEmployeeId(raw.employeeId);
    const name = normalizeEmployeeName(raw.employeeName);
    if (!id && !name) continue;
    const key = id.toLowerCase();
    if (key && deletedSet.has(key)) continue;
    if (key && seenIds.has(key)) continue;
    if (key) seenIds.add(key);

    merged.push({
      employeeId: id,
      employeeName: name,
      designation: String(raw.designation || '').trim(),
      department: String(raw.department || '').trim(),
      location: String(raw.location || '').trim(),
      contact: String(raw.contact || '').trim(),
      activeStatus:
        String(raw.activeStatus || 'Active').trim().toLowerCase() === 'inactive'
          ? 'Inactive'
          : 'Active',
      remarks: String(raw.remarks || '').trim(),
    });
  }

  for (const local of localEmployees || []) {
    const id = normalizeEmployeeId(local.employeeId);
    const key = id.toLowerCase();
    if (!key || deletedSet.has(key) || seenIds.has(key)) continue;
    seenIds.add(key);
    merged.push({
      ...local,
      employeeId: id,
      employeeName: normalizeEmployeeName(local.employeeName),
    });
  }

  return merged;
}
