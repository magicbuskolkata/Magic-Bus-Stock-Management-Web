import type {
  InterProjectTransferEntry,
  LocationMaster,
  SheetSyncStatus,
  TransferStatus,
  UserRole,
} from '../types/inventory';
import { buildLocationIndex, matchesLocationFilter } from './locationHelpers';
import {
  formatOutwardSyncStatusLabel,
  getSafeDocumentHref,
  isSafeDocumentLink,
  sanitizeSpreadsheetText,
} from './outwardSheetSync';
import { normalizeUserRole } from './userPermissions';

export const INTER_PROJECT_TRANSFERS_SHEET_NAME = 'Inter-Project Transfers' as const;

/**
 * Exact 34-column header layout for the "Inter-Project Transfers" Google Sheet tab.
 * Columns 1–30 are preserved verbatim; columns 31–34 append source and destination locations.
 */
export const INTER_PROJECT_TRANSFERS_HEADERS = [
  'Transfer Number',
  'Transfer Date',
  'Source Project ID',
  'Source Project Name',
  'Destination Project ID',
  'Destination Project Name',
  'Item ID',
  'Item Code',
  'Item Name',
  'Category Name',
  'Variant ID',
  'Variant SKU',
  'Source Available Qty',
  'Transfer Quantity',
  'Unit',
  'Status',
  'Dispatched By',
  'Dispatch Date',
  'Received By',
  'Received Date',
  'Approved By',
  'Approval Date',
  'Document Link',
  'Remarks',
  'Status Reason',
  'Created By',
  'Created Timestamp',
  'Modified By',
  'Modification Time',
  'Related Issue Number',
  'Source Location ID',
  'Source Location Name',
  'Destination Location ID',
  'Destination Location Name',
] as const;

export type InterProjectTransferHeader = (typeof INTER_PROJECT_TRANSFERS_HEADERS)[number];

export type TransferWorkflowAction =
  | 'post'
  | 'submit'
  | 'approve'
  | 'reject'
  | 'dispatch'
  | 'receive'
  | 'cancel';

export const TRANSFER_ALLOWED_TRANSITIONS: Record<TransferStatus, TransferStatus[]> = {
  Draft: ['Received / Completed', 'Cancelled'],
  'Pending Approval': ['Received / Completed', 'Cancelled'],
  Approved: ['Received / Completed', 'Dispatched / In Transit', 'Cancelled'],
  'Dispatched / In Transit': ['Received / Completed'],
  'Received / Completed': [],
  Rejected: [],
  Cancelled: [],
};

export function normalizeTransferStatus(raw: unknown): TransferStatus {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'draft') return 'Draft';
  if (clean === 'pending' || clean === 'pending approval') return 'Pending Approval';
  if (clean === 'approved') return 'Approved';
  if (
    clean === 'dispatched' ||
    clean === 'in transit' ||
    clean === 'in-transit' ||
    clean === 'dispatched / in transit'
  ) {
    return 'Dispatched / In Transit';
  }
  if (
    clean === 'received' ||
    clean === 'completed' ||
    clean === 'received / completed'
  ) {
    return 'Received / Completed';
  }
  if (clean === 'rejected') return 'Rejected';
  if (clean === 'cancelled' || clean === 'canceled') return 'Cancelled';
  return 'Draft';
}

export function isValidTransferTransition(from: TransferStatus, to: TransferStatus): boolean {
  return (TRANSFER_ALLOWED_TRANSITIONS[from] || []).includes(to);
}

export function getTargetStatusForTransferAction(
  action: TransferWorkflowAction,
): TransferStatus {
  switch (action) {
    case 'post':
    case 'receive':
      return 'Received / Completed';
    case 'submit':
      return 'Received / Completed';
    case 'approve':
      return 'Approved';
    case 'reject':
      return 'Rejected';
    case 'dispatch':
      return 'Dispatched / In Transit';
    case 'cancel':
      return 'Cancelled';
  }
}

export function formatTransferDisplayStatus(status: TransferStatus | string): string {
  const normalized = normalizeTransferStatus(status);
  switch (normalized) {
    case 'Received / Completed':
      return 'Posted';
    case 'Dispatched / In Transit':
      return 'In Transit';
    case 'Cancelled':
      return 'Cancelled';
    case 'Rejected':
      return 'Cancelled';
    case 'Draft':
    case 'Pending Approval':
    case 'Approved':
    default:
      return 'Draft';
  }
}

export function isTransferEditable(status: TransferStatus): boolean {
  return status === 'Draft' || status === 'Pending Approval';
}

export function isTransferTerminal(status: TransferStatus): boolean {
  return status === 'Received / Completed' || status === 'Rejected' || status === 'Cancelled';
}

export function canRolePerformTransferAction(
  role: UserRole,
  action: TransferWorkflowAction,
): boolean {
  const raw = String(role || '').trim().toLowerCase();
  if (raw === 'viewer' || !raw) return false;
  if (action === 'approve' || action === 'reject') {
    return false;
  }
  const canonical = normalizeUserRole(role);
  return canonical === 'Admin' || canonical === 'Store Manager' || canonical === 'Store Officer';
}

export function normalizeTransferSyncStatus(
  entry: Pick<InterProjectTransferEntry, 'sheetSyncStatus'>,
): SheetSyncStatus {
  if (entry.sheetSyncStatus === 'synced') return 'synced';
  if (entry.sheetSyncStatus === 'failed') return 'failed';
  return 'pending';
}

export function formatTransferSyncStatusLabel(status?: SheetSyncStatus): string {
  return formatOutwardSyncStatusLabel(status);
}

export function validateTransferCandidate(params: {
  sourceProjectId: string;
  destinationProjectId: string;
  sourceLocationId?: string;
  destinationLocationId?: string;
  sourceLocationLabel?: string;
  destinationLocationLabel?: string;
  requireLocations?: boolean;
  itemId: string;
  variantTracking?: 'Yes' | 'No';
  variantId?: string;
  transferQuantity: number;
  availableStock: number;
  documentLink?: string;
  transferDate?: string;
}): { valid: boolean; reason?: string } {
  const src = String(params.sourceProjectId || '').trim();
  const dst = String(params.destinationProjectId || '').trim();
  const srcLoc = String(params.sourceLocationId || '').trim();
  const dstLoc = String(params.destinationLocationId || '').trim();
  const itemId = String(params.itemId || '').trim();
  if (!src) return { valid: false, reason: 'Select a Source Project.' };
  if (!dst) return { valid: false, reason: 'Select a Destination Project.' };
  if (params.requireLocations) {
    if (!srcLoc) return { valid: false, reason: 'Select a Source Location.' };
    if (!dstLoc) return { valid: false, reason: 'Select a Destination Location.' };
  }
  const hasLocationScope = Boolean(srcLoc || dstLoc || params.requireLocations);
  if (hasLocationScope) {
    if (src === dst && srcLoc.toLowerCase() === dstLoc.toLowerCase()) {
      return {
        valid: false,
        reason:
          'Source and Destination cannot have the exact same Project and Location. Choose a different Destination Project or Destination Location.',
      };
    }
  } else if (src === dst) {
    return {
      valid: false,
      reason: 'Source Project and Destination Project must be different.',
    };
  }
  if (!itemId) return { valid: false, reason: 'Select an Item to transfer.' };
  if (params.variantTracking === 'Yes' && !String(params.variantId || '').trim()) {
    return {
      valid: false,
      reason: 'Select a Variant for this item because Variant Tracking is enabled.',
    };
  }
  if (params.transferDate !== undefined) {
    const cleanDate = String(params.transferDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !Number.isFinite(Date.parse(`${cleanDate}T00:00:00Z`))) {
      return { valid: false, reason: 'Enter a valid Transfer Date (YYYY-MM-DD).' };
    }
  }
  const qty = Number(params.transferQuantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    return { valid: false, reason: 'Transfer Quantity must be greater than 0.' };
  }
  const avail = Number(params.availableStock);
  const safeAvail = Number.isFinite(avail) ? avail : 0;
  if (qty > safeAvail) {
    const locSuffix = params.sourceLocationLabel ? ` at ${params.sourceLocationLabel}` : '';
    return {
      valid: false,
      reason: `Insufficient Source Project stock${locSuffix}. Available: ${safeAvail}, Requested: ${qty}. Negative stock is not permitted.`,
    };
  }
  if (params.documentLink && !isSafeDocumentLink(params.documentLink)) {
    return {
      valid: false,
      reason: 'Document Link must be a valid uploaded document path or http(s) URL.',
    };
  }
  return { valid: true };
}

export const MAX_TRANSFER_BATCH_LINES = 100;

export function getTransferLineKey(itemId: string, variantId?: string): string {
  return `${String(itemId || '').trim()}::${String(variantId || '').trim()}`;
}

export interface TransferBatchLineCandidate {
  itemId: string;
  itemLabel?: string;
  variantTracking?: 'Yes' | 'No';
  variantId?: string;
  transferQuantity: number;
  availableStock: number;
}

export function validateTransferBatchLines(params: {
  sourceProjectId: string;
  destinationProjectId: string;
  sourceLocationId?: string;
  destinationLocationId?: string;
  sourceLocationLabel?: string;
  destinationLocationLabel?: string;
  requireLocations?: boolean;
  transferDate?: string;
  documentLink?: string;
  lines: TransferBatchLineCandidate[];
}): { valid: boolean; reason?: string; lineIndex?: number } {
  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    return { valid: false, reason: 'Add at least one item line to transfer.' };
  }
  if (params.lines.length > MAX_TRANSFER_BATCH_LINES) {
    return {
      valid: false,
      reason: `A single transfer submission supports up to ${MAX_TRANSFER_BATCH_LINES} item lines.`,
    };
  }

  const seenKeys = new Map<string, number>();
  const allocatedByKey = new Map<string, number>();
  const multi = params.lines.length > 1;

  for (let i = 0; i < params.lines.length; i += 1) {
    const line = params.lines[i];
    const lineNo = i + 1;
    const prefix = multi ? `Line ${lineNo}: ` : '';
    const itemId = String(line.itemId || '').trim();
    const variantId = String(line.variantId || '').trim();
    const key = getTransferLineKey(itemId, variantId);

    const priorAllocated = allocatedByKey.get(key) || 0;
    const rawAvail = Number(line.availableStock);
    const remainingAvail = Number(((Number.isFinite(rawAvail) ? rawAvail : 0) - priorAllocated).toFixed(4));

    if (
      itemId &&
      !(line.variantTracking === 'Yes' && !variantId) &&
      seenKeys.has(key)
    ) {
      const firstLine = seenKeys.get(key)!;
      const label = line.itemLabel ? ` (${line.itemLabel})` : '';
      return {
        valid: false,
        reason: `Line ${lineNo}: Duplicate item/variant${label} — already added on Line ${firstLine}. Combine the quantity into one line or pick a different item/variant.`,
        lineIndex: i,
      };
    }

    const check = validateTransferCandidate({
      sourceProjectId: params.sourceProjectId,
      destinationProjectId: params.destinationProjectId,
      sourceLocationId: params.sourceLocationId,
      destinationLocationId: params.destinationLocationId,
      sourceLocationLabel: params.sourceLocationLabel,
      destinationLocationLabel: params.destinationLocationLabel,
      requireLocations: params.requireLocations,
      itemId,
      variantTracking: line.variantTracking,
      variantId: variantId || undefined,
      transferQuantity: line.transferQuantity,
      availableStock: remainingAvail,
      documentLink: params.documentLink,
      transferDate: params.transferDate,
    });
    if (!check.valid) {
      const isHeaderErr =
        check.reason?.startsWith('Select a Source Project') ||
        check.reason?.startsWith('Select a Destination Project') ||
        check.reason?.startsWith('Select a Source Location') ||
        check.reason?.startsWith('Select a Destination Location') ||
        check.reason?.startsWith('Source Project and Destination Project') ||
        check.reason?.startsWith('Source and Destination cannot have') ||
        check.reason?.startsWith('Enter a valid Transfer Date') ||
        check.reason?.startsWith('Document Link must');
      return {
        valid: false,
        reason: isHeaderErr ? check.reason : `${prefix}${check.reason}`,
        lineIndex: isHeaderErr ? undefined : i,
      };
    }

    seenKeys.set(key, lineNo);
    allocatedByKey.set(key, Number((priorAllocated + Number(line.transferQuantity)).toFixed(4)));
  }

  return { valid: true };
}

export function buildSequentialTransferNumbers(
  firstNumber: string,
  count: number,
  generateNext: (existing: string[]) => string,
  existingNumbers: string[],
): string[] {
  const safeCount = Math.max(1, Math.min(MAX_TRANSFER_BATCH_LINES, Math.floor(count)));
  const result: string[] = [];
  const pool = [...existingNumbers];
  const first = String(firstNumber || '').trim() || generateNext(pool);
  result.push(first);
  pool.push(first);
  for (let i = 1; i < safeCount; i += 1) {
    const next = generateNext(pool);
    result.push(next);
    pool.push(next);
  }
  return result;
}

export function transferEntryToSheetRow(
  entry: InterProjectTransferEntry,
): Array<string | number> {
  const reason =
    entry.statusReason ||
    entry.rejectionReason ||
    entry.cancellationReason ||
    '';
  return [
    entry.transferNumber || '',
    entry.transferDate || '',
    sanitizeSpreadsheetText(entry.sourceProjectId || ''),
    sanitizeSpreadsheetText(entry.sourceProjectName || ''),
    sanitizeSpreadsheetText(entry.destinationProjectId || ''),
    sanitizeSpreadsheetText(entry.destinationProjectName || ''),
    sanitizeSpreadsheetText(entry.itemId || ''),
    sanitizeSpreadsheetText(entry.itemCode || ''),
    sanitizeSpreadsheetText(entry.itemName || ''),
    sanitizeSpreadsheetText(entry.categoryName || ''),
    sanitizeSpreadsheetText(entry.variantId || ''),
    sanitizeSpreadsheetText(entry.variantSku || ''),
    Number.isFinite(Number(entry.sourceAvailableQty)) ? Number(entry.sourceAvailableQty) : 0,
    Number.isFinite(Number(entry.transferQuantity)) ? Number(entry.transferQuantity) : 0,
    sanitizeSpreadsheetText(entry.unit || ''),
    normalizeTransferStatus(entry.status),
    sanitizeSpreadsheetText(entry.dispatchedBy || ''),
    entry.dispatchDate || '',
    sanitizeSpreadsheetText(entry.receivedBy || ''),
    entry.receivedDate || '',
    sanitizeSpreadsheetText(entry.approvedBy || ''),
    entry.approvalDate || '',
    getSafeDocumentHref(entry.documentLink) || '',
    sanitizeSpreadsheetText(entry.remarks || ''),
    sanitizeSpreadsheetText(reason),
    sanitizeSpreadsheetText(entry.createdBy || ''),
    entry.createdAt || '',
    sanitizeSpreadsheetText(entry.modifiedBy || ''),
    entry.modificationTime || '',
    sanitizeSpreadsheetText(entry.relatedIssueNumber || ''),
    sanitizeSpreadsheetText(entry.sourceLocationId || ''),
    sanitizeSpreadsheetText(entry.sourceLocationName || ''),
    sanitizeSpreadsheetText(entry.destinationLocationId || ''),
    sanitizeSpreadsheetText(entry.destinationLocationName || ''),
  ];
}

export function transferEntryToSheetRecord(
  entry: InterProjectTransferEntry,
): Record<InterProjectTransferHeader, string | number> {
  const values = transferEntryToSheetRow(entry);
  const record = {} as Record<InterProjectTransferHeader, string | number>;
  INTER_PROJECT_TRANSFERS_HEADERS.forEach((header, idx) => {
    record[header] = values[idx];
  });
  return record;
}

function getTransferVersionTimestamp(
  entry: Pick<InterProjectTransferEntry, 'modificationTime' | 'createdAt'>,
): number {
  const mod = Date.parse(String(entry.modificationTime || ''));
  if (Number.isFinite(mod)) return mod;
  const created = Date.parse(String(entry.createdAt || ''));
  if (Number.isFinite(created)) return created;
  return 0;
}

export function normalizeRemoteTransferEntry(
  raw: InterProjectTransferEntry,
  syncedAt: string,
): InterProjectTransferEntry {
  const status = normalizeTransferStatus(raw.status);
  const reason = String(
    raw.statusReason || raw.rejectionReason || raw.cancellationReason || '',
  ).trim();
  const safeDoc = getSafeDocumentHref(raw.documentLink) || '';
  return {
    transferNumber: String(raw.transferNumber || '').trim(),
    transferDate: String(raw.transferDate || '').trim(),
    sourceProjectId: String(raw.sourceProjectId || '').trim(),
    sourceProjectName: String(raw.sourceProjectName || '').trim(),
    destinationProjectId: String(raw.destinationProjectId || '').trim(),
    destinationProjectName: String(raw.destinationProjectName || '').trim(),
    itemId: String(raw.itemId || '').trim(),
    itemCode: String(raw.itemCode || '').trim(),
    itemName: String(raw.itemName || '').trim(),
    categoryName: String(raw.categoryName || '').trim(),
    variantId: String(raw.variantId || '').trim() || undefined,
    variantSku: String(raw.variantSku || '').trim() || undefined,
    sourceAvailableQty: Number(raw.sourceAvailableQty) || 0,
    transferQuantity: Number(raw.transferQuantity) || 0,
    unit: String(raw.unit || '').trim() || 'Nos',
    status,
    dispatchedBy: String(raw.dispatchedBy || '').trim(),
    dispatchDate: String(raw.dispatchDate || '').trim(),
    receivedBy: String(raw.receivedBy || '').trim(),
    receivedDate: String(raw.receivedDate || '').trim(),
    approvedBy: String(raw.approvedBy || '').trim(),
    approvalDate: String(raw.approvalDate || '').trim(),
    rejectedBy: raw.rejectedBy ? String(raw.rejectedBy).trim() : undefined,
    rejectedDate: raw.rejectedDate ? String(raw.rejectedDate).trim() : undefined,
    rejectionReason: status === 'Rejected' ? reason || undefined : raw.rejectionReason || undefined,
    cancelledBy: raw.cancelledBy ? String(raw.cancelledBy).trim() : undefined,
    cancelledDate: raw.cancelledDate ? String(raw.cancelledDate).trim() : undefined,
    cancellationReason:
      status === 'Cancelled' ? reason || undefined : raw.cancellationReason || undefined,
    submittedBy: raw.submittedBy ? String(raw.submittedBy).trim() : undefined,
    submittedAt: raw.submittedAt ? String(raw.submittedAt).trim() : undefined,
    statusReason: reason || undefined,
    documentLink: safeDoc,
    remarks: String(raw.remarks || ''),
    createdBy: String(raw.createdBy || '').trim(),
    createdAt: String(raw.createdAt || '').trim(),
    modifiedBy: String(raw.modifiedBy || '').trim() || undefined,
    modificationTime: String(raw.modificationTime || '').trim() || undefined,
    relatedIssueNumber: String(raw.relatedIssueNumber || '').trim() || undefined,
    sourceLocationId: String(raw.sourceLocationId || '').trim() || undefined,
    sourceLocationName: String(raw.sourceLocationName || '').trim() || undefined,
    destinationLocationId: String(raw.destinationLocationId || '').trim() || undefined,
    destinationLocationName: String(raw.destinationLocationName || '').trim() || undefined,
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
 * Merges rows pulled from the "Inter-Project Transfers" Google Sheet with local database rows.
 * - Never overwrites pending/failed local records with stale sheet data.
 * - Preserves unsynced local records that have not yet reached the sheet.
 * - Preserves strictly newer unsynced local updates.
 * - Deduplicates strictly by Transfer Number (case-insensitive).
 */
export function mergeTransfersFromSheet(
  localEntries: InterProjectTransferEntry[],
  remoteEntries: InterProjectTransferEntry[],
  syncedAt = new Date().toISOString(),
): InterProjectTransferEntry[] {
  const localByNo = new Map<string, InterProjectTransferEntry>();
  for (const local of localEntries || []) {
    const key = String(local.transferNumber || '').trim().toLowerCase();
    if (key) localByNo.set(key, local);
  }

  const merged: InterProjectTransferEntry[] = [];
  const seen = new Set<string>();

  for (const rawRemote of remoteEntries || []) {
    const remote = normalizeRemoteTransferEntry(rawRemote, syncedAt);
    if (!remote.transferNumber && !remote.itemId && !remote.itemName) continue;
    const key = remote.transferNumber.toLowerCase();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);

    const local = key ? localByNo.get(key) : undefined;
    if (!local) {
      merged.push(remote);
      continue;
    }

    const localUnsynced =
      local.sheetSyncStatus === 'pending' || local.sheetSyncStatus === 'failed';
    const localTs = getTransferVersionTimestamp(local);
    const remoteTs = getTransferVersionTimestamp(remote);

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
      rejectedBy: remote.rejectedBy || local.rejectedBy,
      rejectedDate: remote.rejectedDate || local.rejectedDate,
      rejectionReason: remote.rejectionReason || local.rejectionReason,
      cancelledBy: remote.cancelledBy || local.cancelledBy,
      cancelledDate: remote.cancelledDate || local.cancelledDate,
      cancellationReason: remote.cancellationReason || local.cancellationReason,
      submittedBy: remote.submittedBy || local.submittedBy,
      submittedAt: remote.submittedAt || local.submittedAt,
      relatedIssueNumber: remote.relatedIssueNumber || local.relatedIssueNumber,
      sourceLocationId: remote.sourceLocationId || local.sourceLocationId,
      sourceLocationName: remote.sourceLocationName || local.sourceLocationName,
      destinationLocationId: remote.destinationLocationId || local.destinationLocationId,
      destinationLocationName: remote.destinationLocationName || local.destinationLocationName,
      postedBy: remote.postedBy || local.postedBy,
      postedByEmail: remote.postedByEmail || local.postedByEmail,
      postedAt: remote.postedAt || local.postedAt,
      createdByEmail: remote.createdByEmail || local.createdByEmail,
      sheetSyncStatus: 'synced',
      sheetSyncError: undefined,
      lastSyncedAt: syncedAt,
    });
  }

  for (const local of localEntries || []) {
    const key = String(local.transferNumber || '').trim().toLowerCase();
    if (key && seen.has(key)) continue;
    if (local.sheetSyncStatus === 'pending' || local.sheetSyncStatus === 'failed') {
      if (key) seen.add(key);
      merged.push(local);
    }
  }

  return merged;
}

export interface TransferSummaryMetrics {
  total: number;
  draft: number;
  pendingApproval: number;
  approved: number;
  inTransitCount: number;
  inTransitQty: number;
  completedCount: number;
  completedQty: number;
  rejectedOrCancelled: number;
  pendingSync: number;
  failedSync: number;
  unsynced: number;
}

export function buildTransferSummaryMetrics(
  transfers: InterProjectTransferEntry[] = [],
): TransferSummaryMetrics {
  const m: TransferSummaryMetrics = {
    total: 0,
    draft: 0,
    pendingApproval: 0,
    approved: 0,
    inTransitCount: 0,
    inTransitQty: 0,
    completedCount: 0,
    completedQty: 0,
    rejectedOrCancelled: 0,
    pendingSync: 0,
    failedSync: 0,
    unsynced: 0,
  };
  for (const t of transfers) {
    m.total += 1;
    const status = normalizeTransferStatus(t.status);
    const qty = Number(t.transferQuantity) || 0;
    if (status === 'Draft') m.draft += 1;
    else if (status === 'Pending Approval') m.pendingApproval += 1;
    else if (status === 'Approved') m.approved += 1;
    else if (status === 'Dispatched / In Transit') {
      m.inTransitCount += 1;
      m.inTransitQty = Number((m.inTransitQty + qty).toFixed(4));
    } else if (status === 'Received / Completed') {
      m.completedCount += 1;
      m.completedQty = Number((m.completedQty + qty).toFixed(4));
    } else {
      m.rejectedOrCancelled += 1;
    }
    const sync = normalizeTransferSyncStatus(t);
    if (sync === 'pending') m.pendingSync += 1;
    else if (sync === 'failed') m.failedSync += 1;
  }
  m.unsynced = m.pendingSync + m.failedSync;
  return m;
}

export interface TransferReportFilter {
  projectId?: string;
  sourceProjectId?: string;
  destinationProjectId?: string;
  locationId?: string;
  sourceLocationId?: string;
  destinationLocationId?: string;
  locations?: LocationMaster[];
  itemId?: string;
  variantId?: string;
  categoryName?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
}

function transferInDateRange(dateStr: string, dateFrom?: string, dateTo?: string): boolean {
  if (!dateStr) return true;
  const clean = dateStr.slice(0, 10);
  if (dateFrom && clean < dateFrom) return false;
  if (dateTo && clean > dateTo) return false;
  return true;
}

export type TransferHistoricalState = 'none' | 'in-transit' | 'received';

/**
 * Evaluates a transfer's stock-impacting state as of an optional historical dateTo (YYYY-MM-DD).
 * - Before dispatch (or if never dispatched): 'none'
 * - Dispatched on/before dateTo, not yet received on/before dateTo: 'in-transit'
 * - Received / Completed on/before dateTo: 'received'
 */
export function getTransferHistoricalState(
  t: Pick<InterProjectTransferEntry, 'status' | 'transferDate' | 'dispatchDate' | 'receivedDate'>,
  dateTo?: string,
): TransferHistoricalState {
  const status = normalizeTransferStatus(t.status);
  if (status !== 'Dispatched / In Transit' && status !== 'Received / Completed') {
    return 'none';
  }
  const dispatchDate = (t.dispatchDate || t.transferDate || '').slice(0, 10);
  if (dateTo && dispatchDate && dispatchDate > dateTo) {
    return 'none';
  }
  if (status === 'Received / Completed') {
    const receivedDate = (t.receivedDate || t.dispatchDate || t.transferDate || '').slice(0, 10);
    if (!dateTo || !receivedDate || receivedDate <= dateTo) {
      return 'received';
    }
    return 'in-transit';
  }
  return 'in-transit';
}

export function getTransferEffectiveStatusAsOf(
  t: Pick<InterProjectTransferEntry, 'status' | 'transferDate' | 'dispatchDate' | 'receivedDate'>,
  dateTo?: string,
): TransferStatus {
  const status = normalizeTransferStatus(t.status);
  if (!dateTo) return status;
  if (status === 'Received / Completed') {
    const hist = getTransferHistoricalState(t, dateTo);
    if (hist === 'in-transit') return 'Dispatched / In Transit';
  }
  return status;
}

export function calculateInTransitQty(
  transfers: InterProjectTransferEntry[] = [],
  filter: Pick<
    TransferReportFilter,
    | 'sourceProjectId'
    | 'destinationProjectId'
    | 'sourceLocationId'
    | 'destinationLocationId'
    | 'locations'
    | 'itemId'
    | 'variantId'
    | 'categoryName'
    | 'dateFrom'
    | 'dateTo'
  > = {},
): number {
  const locIndex =
    filter.sourceLocationId || filter.destinationLocationId
      ? buildLocationIndex(filter.locations)
      : undefined;
  let total = 0;
  for (const t of transfers) {
    if (getTransferHistoricalState(t, filter.dateTo) !== 'in-transit') continue;
    if (filter.sourceProjectId && t.sourceProjectId !== filter.sourceProjectId) continue;
    if (filter.destinationProjectId && t.destinationProjectId !== filter.destinationProjectId) continue;
    if (
      filter.sourceLocationId &&
      !matchesLocationFilter(
        { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
        filter.sourceLocationId,
        locIndex,
      )
    ) {
      continue;
    }
    if (
      filter.destinationLocationId &&
      !matchesLocationFilter(
        { locationId: t.destinationLocationId, locationName: t.destinationLocationName },
        filter.destinationLocationId,
        locIndex,
      )
    ) {
      continue;
    }
    if (filter.itemId && t.itemId !== filter.itemId) continue;
    if (filter.variantId && String(t.variantId || '') !== filter.variantId) continue;
    if (filter.categoryName && t.categoryName !== filter.categoryName) continue;
    if (!transferInDateRange(t.dispatchDate || t.transferDate, filter.dateFrom, filter.dateTo)) continue;
    total += Number(t.transferQuantity) || 0;
  }
  return Number(total.toFixed(4));
}

function filterTransfersCommon(
  transfers: InterProjectTransferEntry[],
  filter: TransferReportFilter,
  dateSelector: (t: InterProjectTransferEntry) => string,
  projectMode: 'either' | 'source' | 'destination',
): InterProjectTransferEntry[] {
  const locIndex =
    filter.locationId || filter.sourceLocationId || filter.destinationLocationId
      ? buildLocationIndex(filter.locations)
      : undefined;
  return (transfers || []).filter((t) => {
    if (filter.projectId) {
      if (projectMode === 'source' && t.sourceProjectId !== filter.projectId) return false;
      if (projectMode === 'destination' && t.destinationProjectId !== filter.projectId) return false;
      if (
        projectMode === 'either' &&
        t.sourceProjectId !== filter.projectId &&
        t.destinationProjectId !== filter.projectId
      ) {
        return false;
      }
    }
    if (filter.sourceProjectId && t.sourceProjectId !== filter.sourceProjectId) return false;
    if (filter.destinationProjectId && t.destinationProjectId !== filter.destinationProjectId) {
      return false;
    }
    if (filter.locationId) {
      const srcMatch = matchesLocationFilter(
        { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
        filter.locationId,
        locIndex,
      );
      const dstMatch = matchesLocationFilter(
        { locationId: t.destinationLocationId, locationName: t.destinationLocationName },
        filter.locationId,
        locIndex,
      );
      if (projectMode === 'source' && !srcMatch) return false;
      if (projectMode === 'destination' && !dstMatch) return false;
      if (projectMode === 'either' && !srcMatch && !dstMatch) return false;
    }
    if (
      filter.sourceLocationId &&
      !matchesLocationFilter(
        { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
        filter.sourceLocationId,
        locIndex,
      )
    ) {
      return false;
    }
    if (
      filter.destinationLocationId &&
      !matchesLocationFilter(
        { locationId: t.destinationLocationId, locationName: t.destinationLocationName },
        filter.destinationLocationId,
        locIndex,
      )
    ) {
      return false;
    }
    if (filter.itemId && t.itemId !== filter.itemId) return false;
    if (filter.variantId && String(t.variantId || '') !== filter.variantId) return false;
    if (filter.categoryName && t.categoryName !== filter.categoryName) return false;
    if (filter.status) {
      const effectiveStatus = getTransferEffectiveStatusAsOf(t, filter.dateTo);
      if (effectiveStatus !== normalizeTransferStatus(filter.status)) {
        return false;
      }
    }
    if (!transferInDateRange(dateSelector(t), filter.dateFrom, filter.dateTo)) return false;
    return true;
  });
}

export interface ProjectTransferReportRow {
  projectId: string;
  projectName: string;
  outboundCount: number;
  transferOutQty: number;
  inTransitOutQty: number;
  inboundCount: number;
  transferInQty: number;
  inTransitInQty: number;
  netTransferQty: number;
}

/** 1. Project-wise Stock Transfer Report */
export function buildProjectTransferReport(
  transfers: InterProjectTransferEntry[] = [],
  filter: TransferReportFilter = {},
  projectNameById?: Map<string, string>,
): ProjectTransferReportRow[] {
  const map = new Map<string, ProjectTransferReportRow>();
  const ensure = (pid: string, fallback: string) => {
    let row = map.get(pid);
    if (!row) {
      row = {
        projectId: pid,
        projectName: projectNameById?.get(pid) || fallback || pid,
        outboundCount: 0,
        transferOutQty: 0,
        inTransitOutQty: 0,
        inboundCount: 0,
        transferInQty: 0,
        inTransitInQty: 0,
        netTransferQty: 0,
      };
      map.set(pid, row);
    }
    return row;
  };

  const locIndex = filter.locationId ? buildLocationIndex(filter.locations) : undefined;

  for (const t of transfers) {
    const histState = getTransferHistoricalState(t, filter.dateTo);
    if (histState === 'none') continue;
    if (filter.itemId && t.itemId !== filter.itemId) continue;
    if (filter.variantId && String(t.variantId || '') !== filter.variantId) continue;
    if (filter.categoryName && t.categoryName !== filter.categoryName) continue;
    const qty = Number(t.transferQuantity) || 0;
    if (qty <= 0) continue;

    const srcMatchesLoc =
      !filter.locationId ||
      matchesLocationFilter(
        { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
        filter.locationId,
        locIndex,
      );
    const dstMatchesLoc =
      !filter.locationId ||
      matchesLocationFilter(
        { locationId: t.destinationLocationId, locationName: t.destinationLocationName },
        filter.locationId,
        locIndex,
      );
    if (!srcMatchesLoc && !dstMatchesLoc) continue;

    const dDate = t.dispatchDate || t.transferDate;
    const rDate = t.receivedDate || t.dispatchDate || t.transferDate;

    if (transferInDateRange(dDate, filter.dateFrom, filter.dateTo)) {
      if (srcMatchesLoc) {
        const src = ensure(t.sourceProjectId, t.sourceProjectName);
        src.outboundCount += 1;
        src.transferOutQty = Number((src.transferOutQty + qty).toFixed(4));
        if (histState === 'in-transit') {
          src.inTransitOutQty = Number((src.inTransitOutQty + qty).toFixed(4));
        }
      }
      if (histState === 'in-transit' && dstMatchesLoc) {
        const dst = ensure(t.destinationProjectId, t.destinationProjectName);
        dst.inTransitInQty = Number((dst.inTransitInQty + qty).toFixed(4));
      }
    }

    if (
      histState === 'received' &&
      dstMatchesLoc &&
      transferInDateRange(rDate, filter.dateFrom, filter.dateTo)
    ) {
      const dst = ensure(t.destinationProjectId, t.destinationProjectName);
      dst.inboundCount += 1;
      dst.transferInQty = Number((dst.transferInQty + qty).toFixed(4));
    }
  }

  return Array.from(map.values())
    .filter((r) => !filter.projectId || r.projectId === filter.projectId)
    .map((r) => ({
      ...r,
      netTransferQty: Number((r.transferInQty - r.transferOutQty).toFixed(4)),
    }))
    .sort((a, b) => a.projectId.localeCompare(b.projectId));
}

/** 2. Source Project Transfer Report */
export function buildSourceTransferReport(
  transfers: InterProjectTransferEntry[] = [],
  filter: TransferReportFilter = {},
): InterProjectTransferEntry[] {
  return filterTransfersCommon(
    transfers,
    filter,
    (t) => t.dispatchDate || t.transferDate,
    'source',
  ).sort(
    (a, b) =>
      a.sourceProjectId.localeCompare(b.sourceProjectId) ||
      (b.dispatchDate || b.transferDate).localeCompare(a.dispatchDate || a.transferDate),
  );
}

/** 3. Destination Project Receipt Report */
export function buildDestinationReceiptReport(
  transfers: InterProjectTransferEntry[] = [],
  filter: TransferReportFilter = {},
): InterProjectTransferEntry[] {
  return filterTransfersCommon(
    transfers.filter((t) => getTransferHistoricalState(t, filter.dateTo) !== 'none'),
    filter,
    (t) => {
      const hist = getTransferHistoricalState(t, filter.dateTo);
      if (hist === 'in-transit') return t.dispatchDate || t.transferDate;
      return t.receivedDate || t.dispatchDate || t.transferDate;
    },
    'destination',
  ).sort(
    (a, b) =>
      a.destinationProjectId.localeCompare(b.destinationProjectId) ||
      (b.receivedDate || b.dispatchDate || b.transferDate).localeCompare(
        a.receivedDate || a.dispatchDate || a.transferDate,
      ),
  );
}

/** 4. Pending Transfers Report (Draft, Pending Approval, Approved awaiting dispatch) */
export function buildPendingTransfersReport(
  transfers: InterProjectTransferEntry[] = [],
  filter: TransferReportFilter = {},
): InterProjectTransferEntry[] {
  return filterTransfersCommon(
    transfers.filter((t) => {
      const s = normalizeTransferStatus(t.status);
      return s === 'Draft' || s === 'Pending Approval' || s === 'Approved';
    }),
    filter,
    (t) => t.transferDate,
    'either',
  ).sort((a, b) => b.transferDate.localeCompare(a.transferDate));
}

export interface InTransitStockReportRow extends InterProjectTransferEntry {
  daysInTransit: number;
}

/** 5. In-Transit Stock Report (respects historical dateTo snapshot when provided) */
export function buildInTransitStockReport(
  transfers: InterProjectTransferEntry[] = [],
  filter: TransferReportFilter = {},
  asOfDate = new Date().toISOString().slice(0, 10),
): InTransitStockReportRow[] {
  const effectiveAsOf = (filter.dateTo || asOfDate).slice(0, 10);
  const refMs = Date.parse(`${effectiveAsOf}T00:00:00Z`);
  return filterTransfersCommon(
    transfers.filter((t) => getTransferHistoricalState(t, filter.dateTo) === 'in-transit'),
    { ...filter, status: undefined },
    (t) => t.dispatchDate || t.transferDate,
    'either',
  )
    .map((t) => {
      const baseDate = (t.dispatchDate || t.transferDate || effectiveAsOf).slice(0, 10);
      const baseMs = Date.parse(`${baseDate}T00:00:00Z`);
      const diff =
        Number.isFinite(refMs) && Number.isFinite(baseMs)
          ? Math.max(0, Math.floor((refMs - baseMs) / 86400000))
          : 0;
      return { ...t, daysInTransit: diff };
    })
    .sort((a, b) => b.daysInTransit - a.daysInTransit);
}

/** 6. Item and Variant-wise Transfer History */
export function buildItemVariantTransferHistory(
  transfers: InterProjectTransferEntry[] = [],
  filter: TransferReportFilter = {},
): InterProjectTransferEntry[] {
  return filterTransfersCommon(
    transfers,
    filter,
    (t) => {
      if (filter.dateTo) {
        const hist = getTransferHistoricalState(t, filter.dateTo);
        if (hist === 'in-transit') return t.dispatchDate || t.transferDate;
        if (hist === 'none') return t.transferDate;
      }
      return t.receivedDate || t.dispatchDate || t.transferDate;
    },
    'either',
  ).sort(
    (a, b) =>
      a.itemCode.localeCompare(b.itemCode) ||
      String(a.variantSku || '').localeCompare(String(b.variantSku || '')) ||
      (b.transferDate || '').localeCompare(a.transferDate || ''),
  );
}

export interface ConsolidatedStockSummary {
  totalOpeningQty: number;
  totalInwardQty: number;
  totalOutwardQty: number;
  totalTransferInQty: number;
  totalTransferOutQty: number;
  totalOnHandQty: number;
  totalInTransitQty: number;
  totalConsolidatedQty: number;
  isBalanced: boolean;
}

/**
 * Verifies organization-wide stock conservation across all projects:
 * totalOnHandQty + totalInTransitQty === totalOpeningQty + totalInwardQty - totalOutwardQty.
 */
export function calculateConsolidatedStockSummary(
  ledgerRows: Array<{
    openingQty: number;
    inwardQty: number;
    outwardQty: number;
    transferInQty?: number;
    transferOutQty?: number;
    closingStock: number;
  }>,
  transfers: InterProjectTransferEntry[] = [],
  filter: Pick<TransferReportFilter, 'itemId' | 'variantId' | 'categoryName' | 'dateFrom' | 'dateTo'> = {},
): ConsolidatedStockSummary {
  let totalOpeningQty = 0;
  let totalInwardQty = 0;
  let totalOutwardQty = 0;
  let totalTransferInQty = 0;
  let totalTransferOutQty = 0;
  let totalOnHandQty = 0;
  for (const r of ledgerRows) {
    totalOpeningQty += Number(r.openingQty) || 0;
    totalInwardQty += Number(r.inwardQty) || 0;
    totalOutwardQty += Number(r.outwardQty) || 0;
    totalTransferInQty += Number(r.transferInQty) || 0;
    totalTransferOutQty += Number(r.transferOutQty) || 0;
    totalOnHandQty += Number(r.closingStock) || 0;
  }
  const totalInTransitQty = calculateInTransitQty(transfers, filter);
  const totalConsolidatedQty = Number((totalOnHandQty + totalInTransitQty).toFixed(4));
  const expectedNet = Number((totalOpeningQty + totalInwardQty - totalOutwardQty).toFixed(4));
  return {
    totalOpeningQty: Number(totalOpeningQty.toFixed(4)),
    totalInwardQty: Number(totalInwardQty.toFixed(4)),
    totalOutwardQty: Number(totalOutwardQty.toFixed(4)),
    totalTransferInQty: Number(totalTransferInQty.toFixed(4)),
    totalTransferOutQty: Number(totalTransferOutQty.toFixed(4)),
    totalOnHandQty: Number(totalOnHandQty.toFixed(4)),
    totalInTransitQty,
    totalConsolidatedQty,
    isBalanced: Math.abs(totalConsolidatedQty - expectedNet) < 0.0001,
  };
}

export { getSafeDocumentHref, isSafeDocumentLink, sanitizeSpreadsheetText };
