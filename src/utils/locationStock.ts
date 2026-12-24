import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  ItemMaster,
  LocationMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  StockDatabase,
  VariantMaster,
} from '../types/inventory';
import { getTransferHistoricalState } from './interProjectTransfer';
import {
  buildLocationIndex,
  getFinancialYearDateRange,
  matchesLocationFilter,
  resolveEntryLocation,
  type LocationIndex,
  type ResolvedLocation,
} from './locationHelpers';
import {
  LEGACY_UNSPECIFIED_VARIANT_ID,
  LEGACY_UNSPECIFIED_VARIANT_SKU,
  determineStockStatus,
  getEffectiveInwardAcceptedQty,
  type StockStatus,
} from './stockEngine';

export * from './locationHelpers';

export interface ProjectLocationItemStockRow {
  projectId: string;
  projectName: string;
  locationKey: string;
  locationId: string;
  locationName: string;
  locationCode: string;
  isUnspecifiedLocation: boolean;
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  unit: string;
  variantId: string;
  variantSku: string;
  brand: string;
  size: string;
  color: string;
  sleeveType: string;
  modelSpec: string;
  openingQty: number;
  inwardQty: number;
  transferInQty: number;
  transferOutQty: number;
  outwardQty: number;
  inTransitOutQty: number;
  inTransitInQty: number;
  closingStock: number;
  minStockLevel: number;
  reorderLevel: number;
  status: StockStatus;
}

export interface LocationStockFilter {
  financialYear?: string;
  dateFrom?: string;
  dateTo?: string;
  projectId?: string;
  projectName?: string;
  projectIdQuery?: string;
  locationId?: string;
  categoryName?: string;
  itemId?: string;
  itemName?: string;
  itemCode?: string;
  variantId?: string;
  variantSku?: string;
  stockStatus?: '' | 'All' | StockStatus;
  search?: string;
}

export interface LocationStockSummaryCards {
  totalLocations: number;
  totalUniqueItems: number;
  totalStockQuantity: number;
  locationsWithAvailableStock: number;
  itemsWithZeroStock: number;
  itemsWithLowStock: number;
}

export interface LocationAggregateSummary {
  locationKey: string;
  locationId: string;
  locationName: string;
  locationCode: string;
  isUnspecifiedLocation: boolean;
  projectCount: number;
  uniqueItemCount: number;
  totalStockQty: number;
  inTransitOutQty: number;
  inTransitInQty: number;
  lowStockRows: number;
  zeroStockRows: number;
}

function inDateRange(dateStr: string, dateFrom?: string, dateTo?: string): boolean {
  if (!dateStr) return true;
  const d = dateStr.slice(0, 10);
  if (dateFrom && d < dateFrom) return false;
  if (dateTo && d > dateTo) return false;
  return true;
}

function round4(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(4));
}

function resolveEffectiveDates(filter: {
  financialYear?: string;
  dateFrom?: string;
  dateTo?: string;
}): { dateFrom?: string; dateTo?: string } {
  const fyRange = getFinancialYearDateRange(filter.financialYear);
  const rawFrom = String(filter.dateFrom || '').trim() || undefined;
  const rawTo = String(filter.dateTo || '').trim() || undefined;
  if (!fyRange) return { dateFrom: rawFrom, dateTo: rawTo };
  const dateFrom = rawFrom && rawFrom > fyRange.dateFrom ? rawFrom : fyRange.dateFrom;
  const dateTo = rawTo && rawTo < fyRange.dateTo ? rawTo : fyRange.dateTo;
  return { dateFrom, dateTo };
}

/**
 * Computes exact location-wise stock for a single (Project + Location + Item [+ Variant]).
 * NEVER falls back to or substitutes overall project stock.
 *
 * Formula:
 *   closingStock = openingQty + inwardQty + transferInQty - transferOutQty - outwardQty
 * (In-transit transfers are tracked separately and excluded from destination closingStock.)
 */
export function calculateProjectLocationItemStock(params: {
  projectId: string;
  locationIdOrName: string;
  itemId: string;
  variantId?: string;
  openingStock: OpeningStockEntry[];
  inwardsStock: InwardStockEntry[];
  outwardsStock: OutwardStockEntry[];
  interProjectTransfers?: InterProjectTransferEntry[];
  locations?: LocationMaster[];
  locationIndex?: LocationIndex;
  dateFrom?: string;
  dateTo?: string;
}): {
  location: ResolvedLocation;
  openingQty: number;
  inwardQty: number;
  transferInQty: number;
  transferOutQty: number;
  outwardQty: number;
  inTransitOutQty: number;
  inTransitInQty: number;
  closingStock: number;
} {
  const index = params.locationIndex || buildLocationIndex(params.locations);
  const rawLocInput = String(params.locationIdOrName || '').trim();
  const matchedMasterLoc = rawLocInput
    ? index.byId.get(rawLocInput) ||
      index.byIdLower.get(rawLocInput.toLowerCase()) ||
      index.byCodeLower.get(rawLocInput.toLowerCase()) ||
      index.byNormName.get(rawLocInput.replace(/\s+/g, ' ').toLowerCase())
    : undefined;
  const targetLoc = matchedMasterLoc
    ? resolveEntryLocation({ locationId: matchedMasterLoc.locationId }, index)
    : resolveEntryLocation(
        rawLocInput.startsWith('NAME::')
          ? { locationName: rawLocInput.slice(6) }
          : { locationName: rawLocInput },
        index,
      );
  const projectId = String(params.projectId || '').trim();
  const itemId = String(params.itemId || '').trim();
  const filterByVariant = params.variantId !== undefined;
  const targetVariantId = String(params.variantId || '').trim();
  const { dateFrom, dateTo } = params;

  let openingQty = 0;
  let inwardQty = 0;
  let transferInQty = 0;
  let transferOutQty = 0;
  let outwardQty = 0;
  let inTransitOutQty = 0;
  let inTransitInQty = 0;

  if (!projectId || !itemId) {
    return {
      location: targetLoc,
      openingQty: 0,
      inwardQty: 0,
      transferInQty: 0,
      transferOutQty: 0,
      outwardQty: 0,
      inTransitOutQty: 0,
      inTransitInQty: 0,
      closingStock: 0,
    };
  }

  for (const op of params.openingStock || []) {
    if (op.projectId !== projectId || op.itemId !== itemId) continue;
    if (filterByVariant && String(op.variantId || '').trim() !== targetVariantId) continue;
    if (!inDateRange(op.openingDate, dateFrom, dateTo)) continue;
    if (resolveEntryLocation(op, index).key !== targetLoc.key) continue;
    openingQty += Number(op.itemQuantity) || 0;
  }

  for (const inw of params.inwardsStock || []) {
    if (inw.projectId !== projectId || inw.itemId !== itemId) continue;
    if (inw.postingStatus !== 'Confirmed') continue;
    if (filterByVariant && String(inw.variantId || '').trim() !== targetVariantId) continue;
    if (!inDateRange(inw.grnDate, dateFrom, dateTo)) continue;
    if (resolveEntryLocation(inw, index).key !== targetLoc.key) continue;
    inwardQty += getEffectiveInwardAcceptedQty(inw);
  }

  for (const out of params.outwardsStock || []) {
    if (out.projectId !== projectId || out.itemId !== itemId) continue;
    if (out.dispatchStatus !== 'Dispatched' || out.approvalStatus === 'Rejected') continue;
    if (filterByVariant && String(out.variantId || '').trim() !== targetVariantId) continue;
    if (!inDateRange(out.dispatchDate || out.requisitionDate, dateFrom, dateTo)) continue;
    if (resolveEntryLocation(out, index).key !== targetLoc.key) continue;
    outwardQty += Number(out.issuedQuantity) || 0;
  }

  for (const tr of params.interProjectTransfers || []) {
    if (tr.itemId !== itemId) continue;
    if (filterByVariant && String(tr.variantId || '').trim() !== targetVariantId) continue;
    const histState = getTransferHistoricalState(tr, dateTo);
    if (histState === 'none') continue;
    const qty = Number(tr.transferQuantity) || 0;
    if (qty <= 0) continue;

    const dDate = tr.dispatchDate || tr.transferDate;
    const rDate = tr.receivedDate || tr.dispatchDate || tr.transferDate;
    const srcLoc = resolveEntryLocation(
      { locationId: tr.sourceLocationId, locationName: tr.sourceLocationName },
      index,
    );
    const dstLoc = resolveEntryLocation(
      { locationId: tr.destinationLocationId, locationName: tr.destinationLocationName },
      index,
    );

    if (inDateRange(dDate, dateFrom, dateTo)) {
      if (tr.sourceProjectId === projectId && srcLoc.key === targetLoc.key) {
        transferOutQty += qty;
        if (histState === 'in-transit') {
          inTransitOutQty += qty;
        }
      }
      if (
        histState === 'in-transit' &&
        tr.destinationProjectId === projectId &&
        dstLoc.key === targetLoc.key
      ) {
        inTransitInQty += qty;
      }
    }

    if (
      histState === 'received' &&
      tr.destinationProjectId === projectId &&
      dstLoc.key === targetLoc.key &&
      inDateRange(rDate, dateFrom, dateTo)
    ) {
      transferInQty += qty;
    }
  }

  return {
    location: targetLoc,
    openingQty: round4(openingQty),
    inwardQty: round4(inwardQty),
    transferInQty: round4(transferInQty),
    transferOutQty: round4(transferOutQty),
    outwardQty: round4(outwardQty),
    inTransitOutQty: round4(inTransitOutQty),
    inTransitInQty: round4(inTransitInQty),
    closingStock: round4(openingQty + inwardQty + transferInQty - transferOutQty - outwardQty),
  };
}

/**
 * Generates the location-segregated stock ledger across every
 * (Project + Location + Item + Variant) that has any stock-affecting movement.
 */
export function buildProjectLocationItemStockLedger(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: LocationStockFilter = {},
): ProjectLocationItemStockRow[] {
  const { dateFrom, dateTo } = resolveEffectiveDates(filter);
  const locIndex = buildLocationIndex(db.locations);
  const itemMap = new Map<string, ItemMaster>(db.items.map((i) => [i.itemId, i]));
  const projectMap = new Map<string, ProjectMaster>(db.projects.map((p) => [p.projectId, p]));
  const variantMap = new Map<string, VariantMaster>((db.variants || []).map((v) => [v.variantId, v]));

  const rowMap = new Map<string, Omit<ProjectLocationItemStockRow, 'closingStock' | 'minStockLevel' | 'reorderLevel' | 'status'>>();

  const ensureRow = (
    projectId: string,
    fallbackProjectName: string,
    loc: ResolvedLocation,
    itemId: string,
    fallbackCode: string,
    fallbackName: string,
    fallbackCategory: string,
    fallbackUnit: string,
    rawVariantId?: string,
    rawVariantSku?: string,
  ) => {
    const variantId = String(rawVariantId || '').trim();
    const key = `${projectId}::${loc.key}::${itemId}::${variantId}`;
    let existing = rowMap.get(key);
    if (!existing) {
      const item = itemMap.get(itemId);
      const proj = projectMap.get(projectId);
      const variant = variantId ? variantMap.get(variantId) : undefined;
      const isLegacyTag = variantId === LEGACY_UNSPECIFIED_VARIANT_ID;
      existing = {
        projectId,
        projectName: proj?.projectName || fallbackProjectName,
        locationKey: loc.key,
        locationId: loc.locationId,
        locationName: loc.locationName,
        locationCode: loc.locationCode,
        isUnspecifiedLocation: loc.isUnspecified,
        itemId,
        itemCode: item?.itemCode || fallbackCode,
        itemName: item?.itemName || fallbackName,
        categoryName: item?.categoryName || fallbackCategory,
        unit: item?.unit || fallbackUnit,
        variantId,
        variantSku:
          variant?.variantSku ||
          rawVariantSku ||
          (isLegacyTag ? LEGACY_UNSPECIFIED_VARIANT_SKU : ''),
        brand: variant?.brand || (isLegacyTag ? 'Legacy' : ''),
        size: variant?.size || '',
        color: variant?.color || '',
        sleeveType: variant?.sleeveType || '',
        modelSpec: variant?.modelSpec || '',
        openingQty: 0,
        inwardQty: 0,
        transferInQty: 0,
        transferOutQty: 0,
        outwardQty: 0,
        inTransitOutQty: 0,
        inTransitInQty: 0,
      };
      rowMap.set(key, existing);
    } else if (!existing.variantSku && rawVariantSku) {
      existing.variantSku = rawVariantSku;
    }
    return existing;
  };

  for (const op of db.openingStock || []) {
    if (!inDateRange(op.openingDate, dateFrom, dateTo)) continue;
    const loc = resolveEntryLocation(op, locIndex);
    const row = ensureRow(
      op.projectId,
      op.projectName,
      loc,
      op.itemId,
      op.itemCode,
      op.itemName,
      op.categoryName,
      op.unit,
      op.variantId,
      op.variantSku,
    );
    row.openingQty += Number(op.itemQuantity) || 0;
  }

  for (const inw of db.inwardsStock || []) {
    if (inw.postingStatus !== 'Confirmed') continue;
    if (!inDateRange(inw.grnDate, dateFrom, dateTo)) continue;
    const loc = resolveEntryLocation(inw, locIndex);
    const row = ensureRow(
      inw.projectId,
      inw.projectName,
      loc,
      inw.itemId,
      inw.itemCode,
      inw.itemName,
      inw.categoryName,
      inw.unit,
      inw.variantId,
      inw.variantSku,
    );
    row.inwardQty += getEffectiveInwardAcceptedQty(inw);
  }

  for (const out of db.outwardsStock || []) {
    if (out.dispatchStatus !== 'Dispatched' || out.approvalStatus === 'Rejected') continue;
    if (!inDateRange(out.dispatchDate || out.requisitionDate, dateFrom, dateTo)) continue;
    const loc = resolveEntryLocation(out, locIndex);
    const row = ensureRow(
      out.projectId,
      out.projectName,
      loc,
      out.itemId,
      out.itemCode,
      out.itemName,
      out.categoryName,
      out.unit,
      out.variantId,
      out.variantSku,
    );
    row.outwardQty += Number(out.issuedQuantity) || 0;
  }

  for (const tr of db.interProjectTransfers || []) {
    const histState = getTransferHistoricalState(tr, dateTo);
    if (histState === 'none') continue;
    const qty = Number(tr.transferQuantity) || 0;
    if (qty <= 0) continue;

    const dDate = tr.dispatchDate || tr.transferDate;
    const rDate = tr.receivedDate || tr.dispatchDate || tr.transferDate;
    const srcLoc = resolveEntryLocation(
      { locationId: tr.sourceLocationId, locationName: tr.sourceLocationName },
      locIndex,
    );
    const dstLoc = resolveEntryLocation(
      { locationId: tr.destinationLocationId, locationName: tr.destinationLocationName },
      locIndex,
    );

    if (inDateRange(dDate, dateFrom, dateTo)) {
      const srcRow = ensureRow(
        tr.sourceProjectId,
        tr.sourceProjectName,
        srcLoc,
        tr.itemId,
        tr.itemCode,
        tr.itemName,
        tr.categoryName,
        tr.unit,
        tr.variantId,
        tr.variantSku,
      );
      srcRow.transferOutQty += qty;
      if (histState === 'in-transit') {
        srcRow.inTransitOutQty += qty;
        const dstRow = ensureRow(
          tr.destinationProjectId,
          tr.destinationProjectName,
          dstLoc,
          tr.itemId,
          tr.itemCode,
          tr.itemName,
          tr.categoryName,
          tr.unit,
          tr.variantId,
          tr.variantSku,
        );
        dstRow.inTransitInQty += qty;
      }
    }

    if (histState === 'received' && inDateRange(rDate, dateFrom, dateTo)) {
      const dstRow = ensureRow(
        tr.destinationProjectId,
        tr.destinationProjectName,
        dstLoc,
        tr.itemId,
        tr.itemCode,
        tr.itemName,
        tr.categoryName,
        tr.unit,
        tr.variantId,
        tr.variantSku,
      );
      dstRow.transferInQty += qty;
    }
  }

  const projectNameQ = String(filter.projectName || '').trim().toLowerCase();
  const projectIdQ = String(filter.projectIdQuery || '').trim().toLowerCase();
  const itemNameQ = String(filter.itemName || '').trim().toLowerCase();
  const itemCodeQ = String(filter.itemCode || '').trim().toLowerCase();
  const variantSkuQ = String(filter.variantSku || '').trim().toLowerCase();
  const searchQ = String(filter.search || '').trim().toLowerCase();
  const statusFilter = filter.stockStatus && filter.stockStatus !== 'All' ? filter.stockStatus : '';

  const rows: ProjectLocationItemStockRow[] = [];
  for (const entry of rowMap.values()) {
    if (filter.projectId && entry.projectId !== filter.projectId) continue;
    if (projectNameQ && !entry.projectName.toLowerCase().includes(projectNameQ)) continue;
    if (projectIdQ && !entry.projectId.toLowerCase().includes(projectIdQ)) continue;
    if (
      filter.locationId &&
      !matchesLocationFilter(
        { locationId: entry.locationId, locationName: entry.isUnspecifiedLocation ? '' : entry.locationName },
        filter.locationId,
        locIndex,
      )
    ) {
      continue;
    }
    if (filter.categoryName && entry.categoryName !== filter.categoryName) continue;
    if (filter.itemId && entry.itemId !== filter.itemId) continue;
    if (itemNameQ && !entry.itemName.toLowerCase().includes(itemNameQ)) continue;
    if (itemCodeQ && !entry.itemCode.toLowerCase().includes(itemCodeQ)) continue;
    if (filter.variantId && entry.variantId !== filter.variantId) continue;
    if (variantSkuQ && !entry.variantSku.toLowerCase().includes(variantSkuQ)) continue;

    if (searchQ) {
      const hay = [
        entry.projectId,
        entry.projectName,
        entry.locationId,
        entry.locationName,
        entry.locationCode,
        entry.itemId,
        entry.itemCode,
        entry.itemName,
        entry.categoryName,
        entry.variantSku,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchQ)) continue;
    }

    const item = itemMap.get(entry.itemId);
    const minStockLevel = item?.minStockLevel ?? 0;
    const reorderLevel = item?.reorderLevel ?? 0;
    const openingQty = round4(entry.openingQty);
    const inwardQty = round4(entry.inwardQty);
    const transferInQty = round4(entry.transferInQty);
    const transferOutQty = round4(entry.transferOutQty);
    const outwardQty = round4(entry.outwardQty);
    const inTransitOutQty = round4(entry.inTransitOutQty);
    const inTransitInQty = round4(entry.inTransitInQty);
    const closingStock = round4(openingQty + inwardQty + transferInQty - transferOutQty - outwardQty);
    const status = determineStockStatus(closingStock, minStockLevel, reorderLevel);

    if (statusFilter && status !== statusFilter) continue;

    rows.push({
      ...entry,
      openingQty,
      inwardQty,
      transferInQty,
      transferOutQty,
      outwardQty,
      inTransitOutQty,
      inTransitInQty,
      closingStock,
      minStockLevel,
      reorderLevel,
      status,
    });
  }

  return rows.sort(
    (a, b) =>
      a.projectName.localeCompare(b.projectName) ||
      (Number(a.isUnspecifiedLocation) - Number(b.isUnspecifiedLocation)) ||
      a.locationName.localeCompare(b.locationName) ||
      a.itemName.localeCompare(b.itemName) ||
      a.variantSku.localeCompare(b.variantSku),
  );
}

export function buildLocationStockSummaryCards(
  rows: ProjectLocationItemStockRow[],
): LocationStockSummaryCards {
  const distinctLocations = new Set<string>();
  const distinctItems = new Set<string>();
  const qtyByLocation = new Map<string, number>();
  let totalStockQuantity = 0;
  let itemsWithZeroStock = 0;
  let itemsWithLowStock = 0;

  for (const r of rows || []) {
    const locKey = r.isUnspecifiedLocation ? '__UNSPECIFIED__' : r.locationKey;
    distinctLocations.add(locKey);
    if (r.itemId) distinctItems.add(r.itemId);
    const qty = Number(r.closingStock) || 0;
    totalStockQuantity += qty;
    qtyByLocation.set(locKey, (qtyByLocation.get(locKey) || 0) + qty);
    if (qty <= 0) {
      itemsWithZeroStock += 1;
    } else if (r.status === 'Low Stock') {
      itemsWithLowStock += 1;
    }
  }

  let locationsWithAvailableStock = 0;
  for (const total of qtyByLocation.values()) {
    if (total > 1e-6) locationsWithAvailableStock += 1;
  }

  return {
    totalLocations: distinctLocations.size,
    totalUniqueItems: distinctItems.size,
    totalStockQuantity: round4(totalStockQuantity),
    locationsWithAvailableStock,
    itemsWithZeroStock,
    itemsWithLowStock,
  };
}

export function buildItemLocationBreakdown(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  itemId: string,
  variantId?: string,
): Array<{
  locationKey: string;
  locationId: string;
  locationName: string;
  isUnspecifiedLocation: boolean;
  projectId: string;
  projectName: string;
  variantSku: string;
  closingStock: number;
  inTransitOutQty: number;
  inTransitInQty: number;
  status: StockStatus;
}> {
  return buildProjectLocationItemStockLedger(db, {
    itemId,
    variantId: variantId || undefined,
  }).map((r) => ({
    locationKey: r.locationKey,
    locationId: r.locationId,
    locationName: r.locationName,
    isUnspecifiedLocation: r.isUnspecifiedLocation,
    projectId: r.projectId,
    projectName: r.projectName,
    variantSku: r.variantSku,
    closingStock: r.closingStock,
    inTransitOutQty: r.inTransitOutQty,
    inTransitInQty: r.inTransitInQty,
    status: r.status,
  }));
}

export function buildLocationSummaryList(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: LocationStockFilter = {},
): LocationAggregateSummary[] {
  const rows = buildProjectLocationItemStockLedger(db, filter);
  const map = new Map<
    string,
    {
      summary: LocationAggregateSummary;
      projects: Set<string>;
      items: Set<string>;
    }
  >();

  for (const r of rows) {
    const key = r.isUnspecifiedLocation ? '__UNSPECIFIED__' : r.locationKey;
    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        summary: {
          locationKey: r.locationKey,
          locationId: r.locationId,
          locationName: r.locationName,
          locationCode: r.locationCode,
          isUnspecifiedLocation: r.isUnspecifiedLocation,
          projectCount: 0,
          uniqueItemCount: 0,
          totalStockQty: 0,
          inTransitOutQty: 0,
          inTransitInQty: 0,
          lowStockRows: 0,
          zeroStockRows: 0,
        },
        projects: new Set<string>(),
        items: new Set<string>(),
      };
      map.set(key, bucket);
    }
    bucket.projects.add(r.projectId);
    bucket.items.add(r.itemId);
    bucket.summary.totalStockQty = round4(bucket.summary.totalStockQty + r.closingStock);
    bucket.summary.inTransitOutQty = round4(bucket.summary.inTransitOutQty + r.inTransitOutQty);
    bucket.summary.inTransitInQty = round4(bucket.summary.inTransitInQty + r.inTransitInQty);
    if (r.closingStock <= 0) bucket.summary.zeroStockRows += 1;
    else if (r.status === 'Low Stock') bucket.summary.lowStockRows += 1;
  }

  return Array.from(map.values())
    .map((b) => ({
      ...b.summary,
      projectCount: b.projects.size,
      uniqueItemCount: b.items.size,
    }))
    .sort(
      (a, b) =>
        Number(a.isUnspecifiedLocation) - Number(b.isUnspecifiedLocation) ||
        b.totalStockQty - a.totalStockQty ||
        a.locationName.localeCompare(b.locationName),
    );
}
