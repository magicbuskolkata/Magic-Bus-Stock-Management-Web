import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  LocationMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  TransferStatus,
} from '../types/inventory';
import { normalizeTransferStatus } from './interProjectTransfer';
import {
  buildLocationIndex,
  calculateProjectLocationItemStock,
  resolveEntryLocation,
  type LocationIndex,
} from './locationStock';
import { calculateProjectItemStock } from './stockEngine';

const QTY_EPSILON = 1e-6;

export const OPEN_OUTGOING_TRANSFER_STATUSES: ReadonlySet<TransferStatus> = new Set<TransferStatus>([
  'Draft',
  'Pending Approval',
  'Approved',
]);

export const ACTIVE_LINKED_TRANSFER_STATUSES: ReadonlySet<TransferStatus> = new Set<TransferStatus>([
  'Draft',
  'Pending Approval',
  'Approved',
  'Dispatched / In Transit',
]);

export interface LineShortageInfo {
  availableStock: number;
  usableAvailable: number;
  requiredQuantity: number;
  shortageQty: number;
  hasShortage: boolean;
}

export interface DonorProjectStockOption {
  donorKey?: string;
  projectId: string;
  projectName: string;
  location: string;
  locationId?: string;
  locationName?: string;
  isSameProject?: boolean;
  funderName: string;
  activeStatus: ProjectMaster['activeStatus'];
  closingStock: number;
  openOutgoingQty: number;
  stagedElsewhereQty: number;
  allocatableStock: number;
}

export interface PlannedTransferAllocation {
  sourceProjectId: string;
  sourceProjectName?: string;
  sourceLocationId?: string;
  sourceLocationName?: string;
  availableStock?: number;
  transferQuantity: number;
  remarks?: string;
}

export interface AllocationTotals {
  shortageQty: number;
  totalAllocated: number;
  remainingShortage: number;
  overAllocatedQty: number;
  isFullyCovered: boolean;
}

export interface ShortageAllocationValidationResult {
  valid: boolean;
  reason?: string;
  statusCode?: 400 | 409;
  normalized: Array<{
    sourceProjectId: string;
    sourceProjectName: string;
    sourceLocationId?: string;
    sourceLocationName?: string;
    closingStock: number;
    allocatableStock: number;
    transferQuantity: number;
    remarks: string;
  }>;
  totalAllocated: number;
}

export interface OutwardLinkedTransferSummary {
  transfers: InterProjectTransferEntry[];
  activeTransfers: InterProjectTransferEntry[];
  draftQty: number;
  pendingApprovalQty: number;
  approvedQty: number;
  inTransitQty: number;
  receivedQty: number;
  rejectedCount: number;
  cancelledCount: number;
  totalIncomingActiveQty: number;
  currentAvailableStock: number;
  targetQuantity: number;
  shortageRemaining: number;
  uncoveredShortage: number;
  isReadyToDispatch: boolean;
  hasAnyLinked: boolean;
}

export function roundStockQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(4));
}

export function buildDonorStockKey(
  projectId: string,
  itemId: string,
  variantId?: string,
  locationId?: string,
): string {
  const base = `${String(projectId || '').trim()}::${String(itemId || '').trim()}::${String(variantId || '').trim()}`;
  if (locationId !== undefined) {
    return `${base}::${String(locationId || '').trim()}`;
  }
  return base;
}

/**
 * Calculates project shortage for a single outward item line.
 * When `availableStock` is negative (e.g., from legacy data), the shortage equals
 * `requiredQuantity - availableStock` so receiving the shortage covers both the
 * deficit and the requested issue without leaving the project in negative stock.
 */
export function calculateLineShortage(
  availableStock: number,
  requiredQuantity: number,
): LineShortageInfo {
  const safeAvailable = Number.isFinite(availableStock) ? roundStockQty(availableStock) : 0;
  const safeRequired =
    Number.isFinite(requiredQuantity) && requiredQuantity > 0
      ? roundStockQty(requiredQuantity)
      : 0;
  const usableAvailable = Math.max(0, safeAvailable);
  const hasShortage = safeRequired > QTY_EPSILON && safeAvailable + QTY_EPSILON < safeRequired;
  const shortageQty = hasShortage ? roundStockQty(Math.max(0, safeRequired - safeAvailable)) : 0;
  return {
    availableStock: safeAvailable,
    usableAvailable,
    requiredQuantity: safeRequired,
    shortageQty,
    hasShortage,
  };
}

/**
 * Computes un-dispatched outgoing transfer quantity for a specific donor project,
 * item, and exact variant. Once a transfer is `Dispatched / In Transit`, its quantity
 * is already deducted from `closingStock` by `calculateProjectItemStock`.
 */
export function getOpenOutgoingTransferQty(
  sourceProjectId: string,
  itemId: string,
  variantId: string | undefined,
  interProjectTransfers: InterProjectTransferEntry[],
  sourceLocationKey?: string,
  locationIndex?: LocationIndex,
): number {
  const targetProject = String(sourceProjectId || '').trim();
  const targetItem = String(itemId || '').trim();
  const targetVariant = String(variantId || '').trim();
  if (!targetProject || !targetItem) return 0;
  const filterByLoc = sourceLocationKey !== undefined;
  const targetLocKey = String(sourceLocationKey || '').trim();

  let total = 0;
  for (const t of interProjectTransfers || []) {
    if (String(t.sourceProjectId || '').trim() !== targetProject) continue;
    if (String(t.itemId || '').trim() !== targetItem) continue;
    if (String(t.variantId || '').trim() !== targetVariant) continue;
    if (filterByLoc) {
      const trLoc = resolveEntryLocation(
        { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
        locationIndex,
      );
      if (trLoc.key !== targetLocKey) continue;
    }
    const status = normalizeTransferStatus(t.status);
    if (!OPEN_OUTGOING_TRANSFER_STATUSES.has(status)) continue;
    const qty = Number(t.transferQuantity);
    if (Number.isFinite(qty) && qty > 0) {
      total += qty;
    }
  }
  return roundStockQty(total);
}

/**
 * Returns other projects holding positive closing stock for the exact same Item
 * and Variant, excluding the destination project. Includes un-dispatched outgoing
 * transfer reservations and any quantities already staged on sibling outward lines
 * so stock cannot be double-allocated.
 */
export function findDonorProjectsForItem(params: {
  destinationProjectId: string;
  destinationLocationId?: string;
  itemId: string;
  variantId?: string;
  projects: ProjectMaster[];
  locations?: LocationMaster[];
  openingStock: OpeningStockEntry[];
  inwardsStock: InwardStockEntry[];
  outwardsStock: OutwardStockEntry[];
  interProjectTransfers: InterProjectTransferEntry[];
  stagedByDonorKey?: ReadonlyMap<string, number> | Record<string, number>;
  asOfDate?: string;
}): DonorProjectStockOption[] {
  const destId = String(params.destinationProjectId || '').trim();
  const itemId = String(params.itemId || '').trim();
  const variantId = String(params.variantId || '').trim();
  if (!destId || !itemId) return [];

  const isLocationMode = params.destinationLocationId !== undefined;
  const locIndex = isLocationMode ? buildLocationIndex(params.locations) : undefined;
  const destLoc = isLocationMode
    ? resolveEntryLocation({ locationId: params.destinationLocationId }, locIndex)
    : undefined;
  const projectById = new Map((params.projects || []).map((p) => [p.projectId, p]));

  const readStaged = (key: string): number => {
    if (!params.stagedByDonorKey) return 0;
    if (params.stagedByDonorKey instanceof Map) {
      return Number(params.stagedByDonorKey.get(key) || 0);
    }
    return Number((params.stagedByDonorKey as Record<string, number>)[key] || 0);
  };

  if (isLocationMode && locIndex && destLoc) {
    const candidatePairs = new Map<string, { projectId: string; locationId: string }>();
    const addPair = (projId: string, ref: { locationId?: string; locationName?: string; receivingLocation?: string }) => {
      if (!projId) return;
      const resolved = resolveEntryLocation(ref, locIndex);
      if (resolved.isUnspecified || !resolved.locationId) return;
      const masterLoc = locIndex.byId.get(resolved.locationId);
      if (!masterLoc || masterLoc.activeStatus !== 'Active') return;
      if (projId === destId && masterLoc.locationId === destLoc.key) return;
      const pairKey = `${projId}::${masterLoc.locationId}`;
      if (!candidatePairs.has(pairKey)) {
        candidatePairs.set(pairKey, { projectId: projId, locationId: masterLoc.locationId });
      }
    };

    for (const op of params.openingStock || []) {
      if (op.itemId === itemId && String(op.variantId || '').trim() === variantId && (Number(op.itemQuantity) || 0) > 0) {
        addPair(op.projectId, op);
      }
    }
    for (const inw of params.inwardsStock || []) {
      if (
        inw.itemId === itemId &&
        String(inw.variantId || '').trim() === variantId &&
        inw.postingStatus === 'Confirmed'
      ) {
        addPair(inw.projectId, inw);
      }
    }
    for (const trf of params.interProjectTransfers || []) {
      if (
        trf.itemId === itemId &&
        String(trf.variantId || '').trim() === variantId &&
        normalizeTransferStatus(trf.status) === 'Received / Completed'
      ) {
        addPair(trf.destinationProjectId, {
          locationId: trf.destinationLocationId,
          locationName: trf.destinationLocationName,
        });
      }
    }

    const options: DonorProjectStockOption[] = [];
    for (const { projectId: projId, locationId: locId } of candidatePairs.values()) {
      const project = projectById.get(projId);
      const masterLoc = locIndex.byId.get(locId);
      if (!project || !masterLoc) continue;

      const balance = calculateProjectLocationItemStock({
        projectId: projId,
        locationIdOrName: locId,
        itemId,
        variantId,
        openingStock: params.openingStock,
        inwardsStock: params.inwardsStock,
        outwardsStock: params.outwardsStock,
        interProjectTransfers: params.interProjectTransfers,
        locationIndex: locIndex,
        dateTo: params.asOfDate,
      });
      const closingStock = roundStockQty(balance.closingStock);
      if (closingStock <= QTY_EPSILON) continue;

      const openOutgoingQty = getOpenOutgoingTransferQty(
        projId,
        itemId,
        variantId,
        params.interProjectTransfers,
        locId,
        locIndex,
      );
      const stagedElsewhereQty = roundStockQty(
        Math.max(0, readStaged(buildDonorStockKey(projId, itemId, variantId, locId))),
      );
      const allocatableStock = roundStockQty(
        Math.max(0, closingStock - openOutgoingQty - stagedElsewhereQty),
      );

      options.push({
        donorKey: `${projId}::${locId}`,
        projectId: project.projectId,
        projectName: project.projectName,
        location: masterLoc.locationName,
        locationId: masterLoc.locationId,
        locationName: masterLoc.locationName,
        isSameProject: project.projectId === destId,
        funderName: project.funderName || '',
        activeStatus: project.activeStatus,
        closingStock,
        openOutgoingQty,
        stagedElsewhereQty,
        allocatableStock,
      });
    }

    return options.sort(
      (a, b) =>
        Number(Boolean(b.isSameProject)) - Number(Boolean(a.isSameProject)) ||
        b.allocatableStock - a.allocatableStock ||
        b.closingStock - a.closingStock ||
        a.projectId.localeCompare(b.projectId) ||
        String(a.locationName || '').localeCompare(String(b.locationName || '')),
    );
  }

  // Legacy project-only mode (no destinationLocationId specified)
  const candidateIds = new Set<string>();
  for (const op of params.openingStock || []) {
    if (op.itemId === itemId && String(op.variantId || '').trim() === variantId && (Number(op.itemQuantity) || 0) > 0) {
      candidateIds.add(op.projectId);
    }
  }
  for (const inw of params.inwardsStock || []) {
    if (
      inw.itemId === itemId &&
      String(inw.variantId || '').trim() === variantId &&
      inw.postingStatus === 'Confirmed'
    ) {
      candidateIds.add(inw.projectId);
    }
  }
  for (const trf of params.interProjectTransfers || []) {
    if (
      trf.itemId === itemId &&
      String(trf.variantId || '').trim() === variantId &&
      normalizeTransferStatus(trf.status) === 'Received / Completed'
    ) {
      candidateIds.add(trf.destinationProjectId);
    }
  }

  const options: DonorProjectStockOption[] = [];

  for (const projId of candidateIds) {
    if (!projId || projId === destId) continue;
    const project = projectById.get(projId);
    if (!project) continue;

    const balance = calculateProjectItemStock(
      projId,
      itemId,
      params.openingStock,
      params.inwardsStock,
      params.outwardsStock,
      undefined,
      params.asOfDate,
      variantId,
      params.interProjectTransfers,
    );
    const closingStock = roundStockQty(balance.closingStock);
    if (closingStock <= QTY_EPSILON) continue;

    const openOutgoingQty = getOpenOutgoingTransferQty(
      projId,
      itemId,
      variantId,
      params.interProjectTransfers,
    );
    const stagedElsewhereQty = roundStockQty(
      Math.max(0, readStaged(buildDonorStockKey(projId, itemId, variantId))),
    );
    const allocatableStock = roundStockQty(
      Math.max(0, closingStock - openOutgoingQty - stagedElsewhereQty),
    );

    options.push({
      projectId: project.projectId,
      projectName: project.projectName,
      location: project.location || '',
      funderName: project.funderName || '',
      activeStatus: project.activeStatus,
      closingStock,
      openOutgoingQty,
      stagedElsewhereQty,
      allocatableStock,
    });
  }

  return options.sort(
    (a, b) =>
      b.allocatableStock - a.allocatableStock ||
      b.closingStock - a.closingStock ||
      a.projectId.localeCompare(b.projectId),
  );
}

/**
 * Greedily allocates donor project stock to cover `shortageQty`, starting from
 * the donors with the highest allocatable stock.
 */
export function autoAllocateShortage(
  donors: DonorProjectStockOption[],
  shortageQty: number,
  excludedKeys?: ReadonlySet<string>,
): PlannedTransferAllocation[] {
  let remaining = roundStockQty(Math.max(0, Number.isFinite(shortageQty) ? shortageQty : 0));
  if (remaining <= QTY_EPSILON) return [];

  const result: PlannedTransferAllocation[] = [];
  for (const donor of donors) {
    if (remaining <= QTY_EPSILON) break;
    if (excludedKeys?.has(donor.projectId) || (donor.donorKey && excludedKeys?.has(donor.donorKey))) {
      continue;
    }
    if (donor.allocatableStock <= QTY_EPSILON) continue;
    const take = roundStockQty(Math.min(donor.allocatableStock, remaining));
    if (take > QTY_EPSILON) {
      result.push({
        sourceProjectId: donor.projectId,
        sourceProjectName: donor.projectName,
        ...(donor.locationId ? { sourceLocationId: donor.locationId, sourceLocationName: donor.locationName } : {}),
        availableStock: donor.allocatableStock,
        transferQuantity: take,
      });
      remaining = roundStockQty(Math.max(0, remaining - take));
    }
  }
  return result;
}

export function computeAllocationTotals(
  shortageQty: number,
  allocations: Array<{ transferQuantity: number }>,
): AllocationTotals {
  const safeShortage = roundStockQty(Math.max(0, Number.isFinite(shortageQty) ? shortageQty : 0));
  const rawTotal = (allocations || []).reduce((sum, a) => {
    const qty = Number(a.transferQuantity);
    return Number.isFinite(qty) && qty > 0 ? sum + qty : sum;
  }, 0);
  const totalAllocated = roundStockQty(rawTotal);
  const remainingShortage = roundStockQty(Math.max(0, safeShortage - totalAllocated));
  const overAllocatedQty = roundStockQty(Math.max(0, totalAllocated - safeShortage));
  const isFullyCovered = safeShortage <= QTY_EPSILON || remainingShortage <= QTY_EPSILON;
  return {
    shortageQty: safeShortage,
    totalAllocated,
    remainingShortage,
    overAllocatedQty,
    isFullyCovered,
  };
}

/**
 * Validates donor-project transfer allocations for a single outward shortage line.
 * Rejects self-transfers, duplicates (within the batch or against active linked
 * transfers for the same outward issue), non-positive quantities, donor overdrafts,
 * and allocations exceeding the uncovered shortage.
 */
export function validateShortageAllocations(params: {
  destinationProjectId: string;
  destinationLocationId?: string;
  locations?: LocationMaster[];
  itemId: string;
  variantId?: string;
  itemLabel?: string;
  unit?: string;
  shortageQty: number;
  allocations: PlannedTransferAllocation[];
  donors: DonorProjectStockOption[];
  existingActiveLinkedTransfers?: InterProjectTransferEntry[];
  relatedIssueNumber?: string;
}): ShortageAllocationValidationResult {
  const destId = String(params.destinationProjectId || '').trim();
  const isLocationMode = params.destinationLocationId !== undefined;
  const locIndex = isLocationMode ? buildLocationIndex(params.locations) : undefined;
  const destLoc = isLocationMode
    ? resolveEntryLocation({ locationId: params.destinationLocationId }, locIndex)
    : undefined;
  const itemId = String(params.itemId || '').trim();
  const variantId = String(params.variantId || '').trim();
  const itemLabel = params.itemLabel || itemId || 'selected item';
  const unitSuffix = params.unit ? ` ${params.unit}` : '';
  const safeShortage = roundStockQty(Math.max(0, params.shortageQty));

  if (!Array.isArray(params.allocations) || params.allocations.length === 0) {
    return {
      valid: false,
      statusCode: 400,
      reason: 'Select at least one source project and enter a transfer quantity greater than 0.',
      normalized: [],
      totalAllocated: 0,
    };
  }

  if (safeShortage <= QTY_EPSILON) {
    return {
      valid: false,
      statusCode: 400,
      reason: `No uncovered shortage remains for ${itemLabel}.`,
      normalized: [],
      totalAllocated: 0,
    };
  }

  const donorByKey = new Map<string, DonorProjectStockOption>();
  for (const d of params.donors) {
    const key = isLocationMode ? d.donorKey || `${d.projectId}::${d.locationId || ''}` : d.projectId;
    donorByKey.set(key, d);
  }
  const seenSources = new Set<string>();
  const activeLinkedBySource = new Map<string, string>();
  const normalizedIssue = String(params.relatedIssueNumber || '').trim().toLowerCase();

  for (const existing of params.existingActiveLinkedTransfers || []) {
    if (existing.itemId !== itemId) continue;
    if (String(existing.variantId || '').trim() !== variantId) continue;
    if (String(existing.destinationProjectId || '').trim() !== destId) continue;
    if (
      normalizedIssue &&
      String(existing.relatedIssueNumber || '').trim().toLowerCase() !== normalizedIssue
    ) {
      continue;
    }
    const status = normalizeTransferStatus(existing.status);
    if (!ACTIVE_LINKED_TRANSFER_STATUSES.has(status)) continue;
    const src = String(existing.sourceProjectId || '').trim();
    const srcKey = isLocationMode
      ? `${src}::${resolveEntryLocation({ locationId: existing.sourceLocationId, locationName: existing.sourceLocationName }, locIndex).key}`
      : src;
    if (src && !activeLinkedBySource.has(srcKey)) {
      activeLinkedBySource.set(srcKey, existing.transferNumber);
    }
  }

  const normalized: ShortageAllocationValidationResult['normalized'] = [];
  let totalAllocated = 0;

  for (const raw of params.allocations) {
    const sourceProjectId = String(raw.sourceProjectId || '').trim();
    const rawSourceLoc = String(raw.sourceLocationId || '').trim();
    const sourceLocKey = isLocationMode
      ? resolveEntryLocation({ locationId: rawSourceLoc, locationName: raw.sourceLocationName }, locIndex).key
      : '';
    const qty = roundStockQty(Number(raw.transferQuantity));
    if (!sourceProjectId) {
      return {
        valid: false,
        statusCode: 400,
        reason: 'Each transfer allocation must specify a Source Project.',
        normalized: [],
        totalAllocated: 0,
      };
    }
    if (isLocationMode && !sourceLocKey) {
      return {
        valid: false,
        statusCode: 400,
        reason: `Select a Source Location for transfer allocation from ${sourceProjectId}.`,
        normalized: [],
        totalAllocated: 0,
      };
    }
    if (isLocationMode) {
      if (sourceProjectId === destId && sourceLocKey === (destLoc?.key || '')) {
        return {
          valid: false,
          statusCode: 400,
          reason: 'Source Project and Location cannot both be the same as the destination Project and Receiving Location.',
          normalized: [],
          totalAllocated: 0,
        };
      }
    } else if (sourceProjectId === destId) {
      return {
        valid: false,
        statusCode: 400,
        reason: 'Source Project cannot be the same as the destination Project.',
        normalized: [],
        totalAllocated: 0,
      };
    }

    const sourceKey = isLocationMode ? `${sourceProjectId}::${sourceLocKey}` : sourceProjectId;
    const sourceLabel = isLocationMode && raw.sourceLocationName
      ? `${sourceProjectId} (${raw.sourceLocationName})`
      : isLocationMode
        ? `${sourceProjectId} (${sourceLocKey})`
        : sourceProjectId;

    if (seenSources.has(sourceKey)) {
      return {
        valid: false,
        statusCode: 409,
        reason: isLocationMode
          ? `Source ${sourceLabel} is selected more than once for ${itemLabel}.`
          : `Project ${sourceProjectId} is selected more than once for ${itemLabel}.`,
        normalized: [],
        totalAllocated: 0,
      };
    }
    seenSources.add(sourceKey);

    const existingTrf = activeLinkedBySource.get(sourceKey);
    if (existingTrf) {
      return {
        valid: false,
        statusCode: 409,
        reason: `An active transfer (${existingTrf}) from ${sourceLabel} already exists for this outward issue and item.`,
        normalized: [],
        totalAllocated: 0,
      };
    }

    if (!Number.isFinite(qty) || qty <= QTY_EPSILON) {
      return {
        valid: false,
        statusCode: 400,
        reason: `Transfer quantity from ${sourceLabel} must be greater than 0.`,
        normalized: [],
        totalAllocated: 0,
      };
    }

    const donor = donorByKey.get(sourceKey);
    if (!donor || donor.allocatableStock <= QTY_EPSILON) {
      return {
        valid: false,
        statusCode: 400,
        reason: isLocationMode
          ? `Source ${sourceLabel} has no free available stock for ${itemLabel}.`
          : `Project ${sourceProjectId} has no free available stock for ${itemLabel}.`,
        normalized: [],
        totalAllocated: 0,
      };
    }

    if (qty > donor.allocatableStock + QTY_EPSILON) {
      return {
        valid: false,
        statusCode: 400,
        reason: `Transfer quantity from ${sourceLabel} (${qty}${unitSuffix}) exceeds available stock (${donor.allocatableStock}${unitSuffix}).`,
        normalized: [],
        totalAllocated: 0,
      };
    }

    totalAllocated = roundStockQty(totalAllocated + qty);
    normalized.push({
      sourceProjectId: donor.projectId,
      sourceProjectName: donor.projectName,
      ...(donor.locationId ? { sourceLocationId: donor.locationId, sourceLocationName: donor.locationName } : {}),
      closingStock: donor.closingStock,
      allocatableStock: donor.allocatableStock,
      transferQuantity: qty,
      remarks: String(raw.remarks || '').trim(),
    });
  }

  if (totalAllocated > safeShortage + QTY_EPSILON) {
    return {
      valid: false,
      statusCode: 400,
      reason: `Total allocated transfer quantity (${totalAllocated}${unitSuffix}) exceeds the shortage (${safeShortage}${unitSuffix}) for ${itemLabel}.`,
      normalized: [],
      totalAllocated: 0,
    };
  }

  return {
    valid: true,
    normalized,
    totalAllocated,
  };
}

/**
 * Finds all Inter-Project Transfers linked to an Outward Issue Number (matching
 * `relatedIssueNumber` case-insensitively) and summarizes live dispatch readiness.
 */
export function summarizeLinkedTransfersForIssue(
  issue: Pick<
    OutwardStockEntry,
    | 'issueNumber'
    | 'projectId'
    | 'itemId'
    | 'variantId'
    | 'requiredQuantity'
    | 'issuedQuantity'
    | 'approvalStatus'
    | 'dispatchStatus'
  >,
  interProjectTransfers: InterProjectTransferEntry[],
  currentAvailableStock: number,
): OutwardLinkedTransferSummary {
  const issueKey = String(issue.issueNumber || '').trim().toLowerCase();
  const safeAvail = roundStockQty(Number.isFinite(currentAvailableStock) ? currentAvailableStock : 0);
  const reqQty = roundStockQty(Math.max(0, Number(issue.requiredQuantity) || 0));
  const issQty = roundStockQty(Math.max(0, Number(issue.issuedQuantity) || 0));
  const targetQuantity = issQty > QTY_EPSILON ? issQty : reqQty;

  const transfers: InterProjectTransferEntry[] = [];
  const activeTransfers: InterProjectTransferEntry[] = [];
  let draftQty = 0;
  let pendingApprovalQty = 0;
  let approvedQty = 0;
  let inTransitQty = 0;
  let receivedQty = 0;
  let rejectedCount = 0;
  let cancelledCount = 0;

  if (issueKey) {
    for (const t of interProjectTransfers || []) {
      if (String(t.relatedIssueNumber || '').trim().toLowerCase() !== issueKey) continue;
      transfers.push(t);
      const status = normalizeTransferStatus(t.status);
      const qty = roundStockQty(Math.max(0, Number(t.transferQuantity) || 0));
      if (status === 'Draft') {
        draftQty += qty;
        activeTransfers.push(t);
      } else if (status === 'Pending Approval') {
        pendingApprovalQty += qty;
        activeTransfers.push(t);
      } else if (status === 'Approved') {
        approvedQty += qty;
        activeTransfers.push(t);
      } else if (status === 'Dispatched / In Transit') {
        inTransitQty += qty;
        activeTransfers.push(t);
      } else if (status === 'Received / Completed') {
        receivedQty += qty;
      } else if (status === 'Rejected') {
        rejectedCount += 1;
      } else if (status === 'Cancelled') {
        cancelledCount += 1;
      }
    }
  }

  draftQty = roundStockQty(draftQty);
  pendingApprovalQty = roundStockQty(pendingApprovalQty);
  approvedQty = roundStockQty(approvedQty);
  inTransitQty = roundStockQty(inTransitQty);
  receivedQty = roundStockQty(receivedQty);

  const totalIncomingActiveQty = roundStockQty(
    draftQty + pendingApprovalQty + approvedQty + inTransitQty,
  );
  const shortageRemaining = roundStockQty(Math.max(0, targetQuantity - safeAvail));
  const uncoveredShortage = roundStockQty(Math.max(0, shortageRemaining - totalIncomingActiveQty));
  const isOpenIssue =
    issue.dispatchStatus === 'Draft' && issue.approvalStatus !== 'Rejected';
  const isReadyToDispatch = isOpenIssue && safeAvail + QTY_EPSILON >= targetQuantity;

  return {
    transfers,
    activeTransfers,
    draftQty,
    pendingApprovalQty,
    approvedQty,
    inTransitQty,
    receivedQty,
    rejectedCount,
    cancelledCount,
    totalIncomingActiveQty,
    currentAvailableStock: safeAvail,
    targetQuantity,
    shortageRemaining,
    uncoveredShortage,
    isReadyToDispatch,
    hasAnyLinked: transfers.length > 0,
  };
}
