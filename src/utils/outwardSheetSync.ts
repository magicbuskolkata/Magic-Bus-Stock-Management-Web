import type {
  ApprovalStatus,
  DispatchStatus,
  OutwardStockEntry,
  SheetSyncStatus,
} from '../types/inventory';

export const OUTWARDS_STOCK_SHEET_NAME = 'Outwards Stock' as const;

/**
 * Exact 29-column header specification for the "Outwards Stock" Google Sheet tab.
 * Columns 1–27 are preserved verbatim in original order; columns 28–29 append Location ID and Location Name.
 */
export const OUTWARDS_STOCK_HEADERS = [
  'Issue Number',
  'Requisition No',
  'Requisition Date',
  'Project ID',
  'Project Name',
  'Issues To / Employee Name',
  'Employee ID',
  'Item ID',
  'Item Code',
  'Item Name',
  'Category Name',
  'Variant ID',
  'Variant SKU',
  'Required Quantity',
  'Issued Quantity',
  'Unit',
  'Issue Date / Dispatch Date',
  'Approved By',
  'Approval Status',
  'Dispatch Status',
  'Received Date',
  'Document Link',
  'Entered By',
  'Entry Timestamp',
  'Remarks',
  'Modified By',
  'Modification Time',
  'Location ID',
  'Location Name',
] as const;

export type OutwardsStockHeader = (typeof OUTWARDS_STOCK_HEADERS)[number];

export function normalizeOutwardApprovalStatus(raw: unknown): ApprovalStatus {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'approved') return 'Approved';
  if (clean === 'rejected') return 'Rejected';
  return 'Pending';
}

export function normalizeOutwardDispatchStatus(raw: unknown): DispatchStatus {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'dispatched') return 'Dispatched';
  if (clean === 'cancelled' || clean === 'canceled') return 'Cancelled';
  return 'Draft';
}

export function formatApprovalStatusLabel(status: ApprovalStatus): string {
  if (status === 'Pending') return 'Pending Approval';
  return status;
}

export function formatOutwardDisplayStatus(
  entry: Pick<OutwardStockEntry, 'dispatchStatus' | 'approvalStatus'>,
): 'Posted' | 'Draft' | 'Cancelled' {
  if (entry.dispatchStatus === 'Dispatched') return 'Posted';
  if (entry.dispatchStatus === 'Cancelled' || entry.approvalStatus === 'Rejected') {
    return 'Cancelled';
  }
  return 'Draft';
}

export function normalizeOutwardSyncStatus(
  entry: Pick<OutwardStockEntry, 'sheetSyncStatus'>,
): SheetSyncStatus {
  if (entry.sheetSyncStatus === 'synced') return 'synced';
  if (entry.sheetSyncStatus === 'failed') return 'failed';
  return 'pending';
}

export function formatOutwardSyncStatusLabel(status?: SheetSyncStatus): string {
  if (status === 'synced') return 'Synced Successfully';
  if (status === 'failed') return 'Synchronization Failed';
  return 'Synchronization Pending';
}

/**
 * Allows empty links, relative stored document paths (/api/documents/...), and http(s) URLs.
 * Rejects protocol-relative URLs and executable schemes such as javascript: or data:.
 */
export function isSafeDocumentLink(raw: unknown): boolean {
  const clean = String(raw || '').trim();
  if (!clean) return true;
  if (clean.startsWith('/api/documents/') && !clean.startsWith('//')) {
    return !/[\r\n\0]/.test(clean) && !clean.includes('..');
  }
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getSafeDocumentHref(raw: unknown): string | null {
  const clean = String(raw || '').trim();
  if (!clean || !isSafeDocumentLink(clean)) return null;
  return clean;
}

export function sanitizeSpreadsheetText(raw: unknown): string {
  const str = String(raw ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Converts an OutwardStockEntry into the exact 29-column row array in required order.
 */
export function outwardEntryToSheetRow(
  entry: OutwardStockEntry,
): Array<string | number> {
  return [
    entry.issueNumber || '',
    sanitizeSpreadsheetText(entry.requisitionNo || ''),
    entry.requisitionDate || '',
    sanitizeSpreadsheetText(entry.projectId || ''),
    sanitizeSpreadsheetText(entry.projectName || ''),
    sanitizeSpreadsheetText(entry.employeeName || ''),
    sanitizeSpreadsheetText(entry.employeeId || ''),
    sanitizeSpreadsheetText(entry.itemId || ''),
    sanitizeSpreadsheetText(entry.itemCode || ''),
    sanitizeSpreadsheetText(entry.itemName || ''),
    sanitizeSpreadsheetText(entry.categoryName || ''),
    sanitizeSpreadsheetText(entry.variantId || ''),
    sanitizeSpreadsheetText(entry.variantSku || ''),
    Number.isFinite(Number(entry.requiredQuantity)) ? Number(entry.requiredQuantity) : 0,
    Number.isFinite(Number(entry.issuedQuantity)) ? Number(entry.issuedQuantity) : 0,
    sanitizeSpreadsheetText(entry.unit || ''),
    entry.dispatchDate || '',
    sanitizeSpreadsheetText(entry.approvedBy || ''),
    normalizeOutwardApprovalStatus(entry.approvalStatus),
    normalizeOutwardDispatchStatus(entry.dispatchStatus),
    entry.receivedDate || '',
    isSafeDocumentLink(entry.documentLink) ? (entry.documentLink || '') : '',
    sanitizeSpreadsheetText(entry.enteredBy || ''),
    entry.entryTimestamp || '',
    sanitizeSpreadsheetText(entry.remarks || ''),
    sanitizeSpreadsheetText(entry.modifiedBy || ''),
    entry.modificationTime || '',
    sanitizeSpreadsheetText(entry.locationId || ''),
    sanitizeSpreadsheetText(entry.locationName || ''),
  ];
}

export function outwardEntryToSheetRecord(
  entry: OutwardStockEntry,
): Record<OutwardsStockHeader, string | number> {
  const values = outwardEntryToSheetRow(entry);
  const record = {} as Record<OutwardsStockHeader, string | number>;
  OUTWARDS_STOCK_HEADERS.forEach((header, idx) => {
    record[header] = values[idx];
  });
  return record;
}

export function buildOutwardMatchKey(
  issueNumber: string,
  itemId?: string,
  variantId?: string,
): string {
  return [
    String(issueNumber || '').trim().toLowerCase(),
    String(itemId || '').trim().toLowerCase(),
    String(variantId || '').trim().toLowerCase(),
  ].join('::');
}

export function isDuplicateOutwardSubmission(
  candidate: {
    issueNumber?: string;
    requisitionNo?: string;
    documentLink?: string;
    projectId: string;
    itemId: string;
    variantId?: string;
    locationId?: string;
  },
  existingEntries: OutwardStockEntry[],
): { duplicate: boolean; reason?: string; existingIssueNumber?: string } {
  const candIssue = String(candidate.issueNumber || '').trim().toLowerCase();
  const candReq = String(candidate.requisitionNo || '').trim().toLowerCase();
  const candDoc = String(candidate.documentLink || '').trim().toLowerCase();
  const candProj = String(candidate.projectId || '').trim().toLowerCase();
  const candItem = String(candidate.itemId || '').trim().toLowerCase();
  const candVar = String(candidate.variantId || '').trim().toLowerCase();

  for (const row of existingEntries) {
    const rowIssue = String(row.issueNumber || '').trim().toLowerCase();
    const rowProj = String(row.projectId || '').trim().toLowerCase();
    const rowItem = String(row.itemId || '').trim().toLowerCase();
    const rowVar = String(row.variantId || '').trim().toLowerCase();

    if (candIssue && rowIssue === candIssue) {
      return {
        duplicate: true,
        existingIssueNumber: row.issueNumber,
        reason: `Duplicate Issue Number "${row.issueNumber}" already exists.`,
      };
    }

    if (row.dispatchStatus === 'Cancelled' || row.approvalStatus === 'Rejected') {
      continue;
    }

    const candLoc = String(candidate.locationId || '').trim().toLowerCase();
    const rowLoc = String(row.locationId || '').trim().toLowerCase();
    const sameLocation = !candLoc || !rowLoc || candLoc === rowLoc;
    const sameTarget = rowProj === candProj && rowItem === candItem && rowVar === candVar && sameLocation;
    if (!sameTarget) continue;

    if (candReq && String(row.requisitionNo || '').trim().toLowerCase() === candReq) {
      return {
        duplicate: true,
        existingIssueNumber: row.issueNumber,
        reason: `Duplicate outward transaction: Requisition "${row.requisitionNo}" already contains "${row.itemName || row.itemId}"${row.variantSku ? ` (${row.variantSku})` : ''} (${row.issueNumber}).`,
      };
    }

    if (candDoc && String(row.documentLink || '').trim().toLowerCase() === candDoc) {
      return {
        duplicate: true,
        existingIssueNumber: row.issueNumber,
        reason: `Duplicate dispatch posting: this PDF document was already posted for "${row.itemName || row.itemId}"${row.variantSku ? ` (${row.variantSku})` : ''} (${row.issueNumber}).`,
      };
    }
  }

  return { duplicate: false };
}

function getEntryVersionTimestamp(entry: Pick<OutwardStockEntry, 'modificationTime' | 'entryTimestamp'>): number {
  const mod = Date.parse(String(entry.modificationTime || ''));
  if (Number.isFinite(mod)) return mod;
  const created = Date.parse(String(entry.entryTimestamp || ''));
  if (Number.isFinite(created)) return created;
  return 0;
}

export function normalizeRemoteOutwardEntry(raw: OutwardStockEntry, syncedAt: string): OutwardStockEntry {
  return {
    ...raw,
    issueNumber: String(raw.issueNumber || '').trim(),
    requisitionNo: String(raw.requisitionNo || '').trim(),
    requisitionDate: String(raw.requisitionDate || '').trim(),
    projectId: String(raw.projectId || '').trim(),
    projectName: String(raw.projectName || '').trim(),
    employeeName: String(raw.employeeName || '').trim(),
    employeeId: String(raw.employeeId || '').trim(),
    itemId: String(raw.itemId || '').trim(),
    itemCode: String(raw.itemCode || '').trim(),
    itemName: String(raw.itemName || '').trim(),
    categoryName: String(raw.categoryName || '').trim(),
    variantId: String(raw.variantId || '').trim() || undefined,
    variantSku: String(raw.variantSku || '').trim() || undefined,
    requiredQuantity: Number(raw.requiredQuantity) || 0,
    issuedQuantity: Number(raw.issuedQuantity) || 0,
    unit: String(raw.unit || '').trim() || 'Nos',
    dispatchDate: String(raw.dispatchDate || '').trim(),
    approvedBy: String(raw.approvedBy || '').trim(),
    approvalStatus: normalizeOutwardApprovalStatus(raw.approvalStatus),
    dispatchStatus: normalizeOutwardDispatchStatus(raw.dispatchStatus),
    receivedDate: String(raw.receivedDate || '').trim(),
    documentLink: String(raw.documentLink || '').trim(),
    enteredBy: String(raw.enteredBy || '').trim(),
    entryTimestamp: String(raw.entryTimestamp || '').trim(),
    remarks: String(raw.remarks || ''),
    modifiedBy: String(raw.modifiedBy || '').trim() || undefined,
    modificationTime: String(raw.modificationTime || '').trim() || undefined,
    locationId: String(raw.locationId || '').trim() || undefined,
    locationName: String(raw.locationName || '').trim() || undefined,
    postedBy: raw.postedBy ? String(raw.postedBy).trim() : undefined,
    postedByEmail: raw.postedByEmail ? String(raw.postedByEmail).trim() : undefined,
    postedAt: raw.postedAt ? String(raw.postedAt).trim() : undefined,
    createdByEmail: raw.createdByEmail ? String(raw.createdByEmail).trim() : undefined,
    sheetSyncStatus: 'synced',
    sheetSyncError: undefined,
    lastSyncedAt: syncedAt,
  };
}

/**
 * Merges rows pulled from the "Outwards Stock" Google Sheet with local database rows.
 * - Never overwrites a local record marked pending or failed with stale sheet data.
 * - Preserves pending/failed local records that have not yet reached the sheet.
 * - Preserves a strictly newer local update if the sheet has an older timestamp.
 * - Prevents duplicate rows by Issue Number (with Item/Variant match awareness).
 */
export function mergeOutwardsFromSheet(
  localEntries: OutwardStockEntry[],
  remoteEntries: OutwardStockEntry[],
  syncedAt = new Date().toISOString(),
): OutwardStockEntry[] {
  const localByIssue = new Map<string, OutwardStockEntry>();
  for (const local of localEntries || []) {
    const key = String(local.issueNumber || '').trim().toLowerCase();
    if (key) localByIssue.set(key, local);
  }

  const merged: OutwardStockEntry[] = [];
  const seenIssues = new Set<string>();

  for (const rawRemote of remoteEntries || []) {
    const remote = normalizeRemoteOutwardEntry(rawRemote, syncedAt);
    if (!remote.issueNumber && !remote.itemId && !remote.itemName) continue;
    const issueKey = remote.issueNumber.toLowerCase();
    if (issueKey && seenIssues.has(issueKey)) continue;
    if (issueKey) seenIssues.add(issueKey);

    const local = issueKey ? localByIssue.get(issueKey) : undefined;
    if (!local) {
      merged.push(remote);
      continue;
    }

    const localUnsynced =
      local.sheetSyncStatus === 'pending' || local.sheetSyncStatus === 'failed';
    const localTs = getEntryVersionTimestamp(local);
    const remoteTs = getEntryVersionTimestamp(remote);

    if (localUnsynced && localTs >= remoteTs) {
      merged.push(local);
      continue;
    }

    if (localTs > remoteTs && local.sheetSyncStatus !== 'synced') {
      merged.push(local);
      continue;
    }

    merged.push({
      ...remote,
      variantId: remote.variantId || local.variantId,
      variantSku: remote.variantSku || local.variantSku,
      categoryName: remote.categoryName || local.categoryName,
      documentLink: remote.documentLink || local.documentLink,
      locationId: remote.locationId || local.locationId,
      locationName: remote.locationName || local.locationName,
      postedBy: remote.postedBy || local.postedBy,
      postedByEmail: remote.postedByEmail || local.postedByEmail,
      postedAt: remote.postedAt || local.postedAt,
      createdByEmail: remote.createdByEmail || local.createdByEmail,
      sheetSyncStatus: 'synced',
      sheetSyncError: undefined,
      lastSyncedAt: syncedAt,
    });
  }

  // Keep local records that have not yet been successfully synced to Google Sheets
  for (const local of localEntries || []) {
    const issueKey = String(local.issueNumber || '').trim().toLowerCase();
    if (issueKey && seenIssues.has(issueKey)) continue;
    if (local.sheetSyncStatus === 'pending' || local.sheetSyncStatus === 'failed') {
      if (issueKey) seenIssues.add(issueKey);
      merged.push(local);
    }
  }

  return merged;
}
