import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  ItemMaster,
  LocationMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  StockDatabase,
  StockSummaryRow,
  UserRole,
  VariantMaster,
} from '../types/inventory';
import { getTransferHistoricalState } from './interProjectTransfer';
import { buildLocationIndex, matchesLocationFilter } from './locationHelpers';

export const LEGACY_UNSPECIFIED_VARIANT_ID = 'LEGACY-UNSPECIFIED';
export const LEGACY_UNSPECIFIED_VARIANT_SKU = 'LEGACY-UNSPECIFIED';

export type StockStatus = 'Healthy' | 'Low Stock' | 'Out of Stock';

export interface ProjectItemStockRow {
  projectId: string;
  projectName: string;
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
  outwardQty: number;
  transferInQty?: number;
  transferOutQty?: number;
  inTransitOutQty?: number;
  inTransitInQty?: number;
  closingStock: number;
  minStockLevel: number;
  reorderLevel: number;
  status: StockStatus;
}

export interface ItemStockSummaryRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  unit: string;
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  transferInQty?: number;
  transferOutQty?: number;
  inTransitOutQty?: number;
  inTransitInQty?: number;
  closingStock: number;
  minStockLevel: number;
  reorderLevel: number;
  status: StockStatus;
}

export interface CategoryStockSummaryRow {
  categoryName: string;
  totalItems: number;
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  transferInQty?: number;
  transferOutQty?: number;
  inTransitOutQty?: number;
  inTransitInQty?: number;
  closingStock: number;
}

export interface StockCalculationFilter {
  projectId?: string;
  locationId?: string;
  categoryName?: string;
  itemId?: string;
  variantId?: string;
  brand?: string;
  size?: string;
  color?: string;
  sleeveType?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
}

function inDateRange(dateStr: string, dateFrom?: string, dateTo?: string): boolean {
  if (!dateStr) return true;
  const d = dateStr.slice(0, 10);
  if (dateFrom && d < dateFrom) return false;
  if (dateTo && d > dateTo) return false;
  return true;
}

export function determineStockStatus(
  closingStock: number,
  minStockLevel: number,
  reorderLevel: number,
): StockStatus {
  if (closingStock <= 0) return 'Out of Stock';
  if (closingStock <= minStockLevel || closingStock <= reorderLevel) return 'Low Stock';
  return 'Healthy';
}

/**
 * Returns accepted quantity for inward entries.
 * Only Accepted Quantity enters available stock; historical entries without
 * an explicit acceptedQuantity fall back to receivedQuantity.
 */
export function getEffectiveInwardAcceptedQty(
  entry: Pick<InwardStockEntry, 'receivedQuantity' | 'acceptedQuantity'>,
): number {
  if (
    entry.acceptedQuantity !== undefined &&
    entry.acceptedQuantity !== null &&
    String(entry.acceptedQuantity).trim() !== '' &&
    Number.isFinite(Number(entry.acceptedQuantity))
  ) {
    return Math.max(0, Number(entry.acceptedQuantity));
  }
  return Math.max(0, Number(entry.receivedQuantity) || 0);
}

export function getEffectiveInwardRejectedQty(
  entry: Pick<InwardStockEntry, 'receivedQuantity' | 'acceptedQuantity' | 'rejectedQuantity'>,
): number {
  if (
    entry.rejectedQuantity !== undefined &&
    entry.rejectedQuantity !== null &&
    String(entry.rejectedQuantity).trim() !== '' &&
    Number.isFinite(Number(entry.rejectedQuantity))
  ) {
    return Math.max(0, Number(entry.rejectedQuantity));
  }
  const received = Math.max(0, Number(entry.receivedQuantity) || 0);
  const accepted = getEffectiveInwardAcceptedQty(entry);
  return Math.max(0, Number((received - accepted).toFixed(4)));
}

export function getVariantAttributesLabel(variant?: Partial<VariantMaster> | null): string {
  if (!variant) return '';
  if (variant.variantId === LEGACY_UNSPECIFIED_VARIANT_ID) {
    return 'Historical / Unspecified';
  }
  return [
    variant.brand,
    variant.size,
    variant.color,
    variant.sleeveType,
    variant.modelSpec,
  ]
    .map((p) => String(p || '').trim())
    .filter(Boolean)
    .join(' / ');
}

export function stripVariantSkuPrefix(label: string, variantSku?: string): string {
  const cleanLabel = String(label || '').trim();
  if (!cleanLabel || cleanLabel === 'N/A') return 'N/A';
  const cleanSku = String(variantSku || '').trim();
  if (cleanSku && cleanSku !== '-') {
    const dashPrefix = `${cleanSku} — `;
    if (cleanLabel.startsWith(dashPrefix)) {
      return cleanLabel.slice(dashPrefix.length).trim() || 'N/A';
    }
    if (cleanLabel === cleanSku) {
      return 'N/A';
    }
  }
  const emDashIdx = cleanLabel.indexOf(' — ');
  if (emDashIdx > 0) {
    const tail = cleanLabel.slice(emDashIdx + 3).trim();
    if (tail) return tail;
  }
  return cleanLabel;
}

export function getVariantDisplayLabel(variant?: Partial<VariantMaster> | null): string {
  if (!variant) return '';
  if (variant.variantId === LEGACY_UNSPECIFIED_VARIANT_ID) {
    return 'LEGACY-UNSPECIFIED (Historical)';
  }
  const attrStr = getVariantAttributesLabel(variant);
  if (variant.variantSku && attrStr) {
    return `${variant.variantSku} — ${attrStr}`;
  }
  return variant.variantSku || attrStr || variant.variantId || '';
}

export function normalizeVariantCombinationKey(
  itemId: string,
  attrs: {
    brand?: string;
    size?: string;
    color?: string;
    sleeveType?: string;
    modelSpec?: string;
  },
): string {
  const norm = (val?: string) =>
    String(val || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  return [
    String(itemId || '').trim().toLowerCase(),
    norm(attrs.brand),
    norm(attrs.size),
    norm(attrs.color),
    norm(attrs.sleeveType),
    norm(attrs.modelSpec),
  ].join('|');
}

function slugToken(raw?: string, maxLen = 10): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
  return cleaned.slice(0, maxLen);
}

function sleeveShortCode(raw?: string): string {
  const lower = String(raw || '').trim().toLowerCase();
  if (!lower) return '';
  if (lower === 'half sleeve' || lower === 'half sleeves' || lower === 'hs') return 'HS';
  if (lower === 'full sleeve' || lower === 'full sleeves' || lower === 'fs') return 'FS';
  if (lower === 'sleeveless' || lower === 'sl') return 'SL';
  return slugToken(raw, 6);
}

export function generateVariantSku(
  params: {
    itemCode: string;
    brand?: string;
    size?: string;
    color?: string;
    sleeveType?: string;
    modelSpec?: string;
  },
  existingSkus: string[] = [],
): string {
  const tokens = [
    slugToken(params.itemCode || 'ITM', 10),
    slugToken(params.brand, 8),
    slugToken(params.size, 6),
    slugToken(params.color, 6),
    sleeveShortCode(params.sleeveType),
    slugToken(params.modelSpec, 8),
  ].filter(Boolean);

  const base = tokens.length > 0 ? tokens.join('-') : 'VAR-0001';
  const taken = new Set(existingSkus.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean));
  if (!taken.has(base)) return base;

  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function validateVariantCandidate(params: {
  candidate: {
    itemId: string;
    variantSku: string;
    brand?: string;
    size?: string;
    color?: string;
    sleeveType?: string;
    modelSpec?: string;
    activeStatus?: 'Active' | 'Inactive';
  };
  existingVariants: VariantMaster[];
  excludeVariantId?: string;
}): { valid: boolean; reason?: string } {
  const { candidate, existingVariants, excludeVariantId } = params;
  if (!String(candidate.itemId || '').trim()) {
    return { valid: false, reason: 'Item is required for a variant.' };
  }
  const hasAnyAttr = [
    candidate.brand,
    candidate.size,
    candidate.color,
    candidate.sleeveType,
    candidate.modelSpec,
  ].some((v) => String(v || '').trim().length > 0);
  if (!hasAnyAttr) {
    return {
      valid: false,
      reason: 'Specify at least one variation attribute (Brand, Size, Color, Sleeve Type, or Model/Spec).',
    };
  }
  const skuTrimmed = String(candidate.variantSku || '').trim();
  if (!skuTrimmed) {
    return { valid: false, reason: 'Variant SKU is required.' };
  }
  const skuDup = existingVariants.find(
    (v) =>
      v.variantId !== excludeVariantId &&
      v.variantSku.trim().toLowerCase() === skuTrimmed.toLowerCase(),
  );
  if (skuDup) {
    return { valid: false, reason: `Variant SKU "${skuTrimmed}" already exists (${skuDup.variantId}).` };
  }

  const nextStatus = candidate.activeStatus || 'Active';
  if (nextStatus === 'Active') {
    const targetKey = normalizeVariantCombinationKey(candidate.itemId, candidate);
    const comboDup = existingVariants.find(
      (v) =>
        v.variantId !== excludeVariantId &&
        v.activeStatus === 'Active' &&
        normalizeVariantCombinationKey(v.itemId, v) === targetKey,
    );
    if (comboDup) {
      return {
        valid: false,
        reason: `An active variant with the exact same attribute combination already exists (${comboDup.variantSku}).`,
      };
    }
  }

  return { valid: true };
}

/**
 * Computes stock for a single (Project ID + Item ID [+ Variant ID]) combination.
 * Formula: Closing Stock = Opening Stock + Confirmed Accepted Inward Stock - Dispatched Outward Stock.
 * Draft, Pending, Rejected, Cancelled transactions and Rejected inward quantities NEVER affect stock.
 */
export function calculateProjectItemStock(
  projectId: string,
  itemId: string,
  openingEntries: OpeningStockEntry[],
  inwardEntries: InwardStockEntry[],
  outwardEntries: OutwardStockEntry[],
  dateFrom?: string,
  dateTo?: string,
  variantId?: string,
  transferEntries?: InterProjectTransferEntry[],
): {
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  closingStock: number;
  transferInQty?: number;
  transferOutQty?: number;
  inTransitOutQty?: number;
  inTransitInQty?: number;
} {
  let openingQty = 0;
  let inwardQty = 0;
  let outwardQty = 0;
  let transferInQty = 0;
  let transferOutQty = 0;
  let inTransitOutQty = 0;
  let inTransitInQty = 0;
  const filterByVariant = variantId !== undefined;
  const targetVariantId = String(variantId || '').trim();

  for (const entry of openingEntries) {
    if (
      entry.projectId === projectId &&
      entry.itemId === itemId &&
      (!filterByVariant || String(entry.variantId || '').trim() === targetVariantId) &&
      inDateRange(entry.openingDate, dateFrom, dateTo)
    ) {
      openingQty += Number(entry.itemQuantity) || 0;
    }
  }

  for (const entry of inwardEntries) {
    if (
      entry.projectId === projectId &&
      entry.itemId === itemId &&
      (!filterByVariant || String(entry.variantId || '').trim() === targetVariantId) &&
      entry.postingStatus === 'Confirmed' &&
      inDateRange(entry.grnDate, dateFrom, dateTo)
    ) {
      inwardQty += getEffectiveInwardAcceptedQty(entry);
    }
  }

  for (const entry of outwardEntries) {
    if (
      entry.projectId === projectId &&
      entry.itemId === itemId &&
      (!filterByVariant || String(entry.variantId || '').trim() === targetVariantId) &&
      entry.dispatchStatus === 'Dispatched' &&
      entry.approvalStatus !== 'Rejected' &&
      inDateRange(entry.dispatchDate || entry.requisitionDate, dateFrom, dateTo)
    ) {
      outwardQty += Number(entry.issuedQuantity) || 0;
    }
  }

  if (Array.isArray(transferEntries)) {
    for (const tr of transferEntries) {
      if (tr.itemId !== itemId) continue;
      if (filterByVariant && String(tr.variantId || '').trim() !== targetVariantId) continue;
      const histState = getTransferHistoricalState(tr, dateTo);
      if (histState === 'none') continue;
      const qty = Number(tr.transferQuantity) || 0;
      if (qty <= 0) continue;

      const dDate = tr.dispatchDate || tr.transferDate;
      const rDate = tr.receivedDate || tr.dispatchDate || tr.transferDate;

      if (inDateRange(dDate, dateFrom, dateTo)) {
        if (tr.sourceProjectId === projectId) {
          transferOutQty += qty;
          if (histState === 'in-transit') {
            inTransitOutQty += qty;
          }
        }
        if (histState === 'in-transit' && tr.destinationProjectId === projectId) {
          inTransitInQty += qty;
        }
      }

      if (
        histState === 'received' &&
        tr.destinationProjectId === projectId &&
        inDateRange(rDate, dateFrom, dateTo)
      ) {
        transferInQty += qty;
      }
    }
  }

  const base = {
    openingQty,
    inwardQty,
    outwardQty,
    closingStock: Number((openingQty + inwardQty + transferInQty - outwardQty - transferOutQty).toFixed(4)),
  };

  if (transferEntries !== undefined) {
    return {
      ...base,
      transferInQty: Number(transferInQty.toFixed(4)),
      transferOutQty: Number(transferOutQty.toFixed(4)),
      inTransitOutQty: Number(inTransitOutQty.toFixed(4)),
      inTransitInQty: Number(inTransitInQty.toFixed(4)),
    };
  }
  return base;
}

/**
 * Generates the project-wise segregated stock ledger across every Project + Item + Variant
 * that has any opening, inward, outward, or dispatched/received transfer activity.
 * Variants of the same item are NEVER merged together.
 */
export function buildProjectItemStockLedger(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: StockCalculationFilter = {},
): ProjectItemStockRow[] {
  const locIndex = filter.locationId ? buildLocationIndex(db.locations) : undefined;
  const itemMap = new Map<string, ItemMaster>();
  for (const item of db.items) {
    itemMap.set(item.itemId, item);
  }

  const projectMap = new Map<string, ProjectMaster>();
  for (const proj of db.projects) {
    projectMap.set(proj.projectId, proj);
  }

  const variantMap = new Map<string, VariantMaster>();
  for (const variant of db.variants || []) {
    variantMap.set(variant.variantId, variant);
  }

  const pairMap = new Map<
    string,
    {
      projectId: string;
      projectName: string;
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
      outwardQty: number;
      transferInQty: number;
      transferOutQty: number;
      inTransitOutQty: number;
      inTransitInQty: number;
    }
  >();

  const ensurePair = (
    projectId: string,
    fallbackProjectName: string,
    itemId: string,
    fallbackCode: string,
    fallbackName: string,
    fallbackCategory: string,
    fallbackUnit: string,
    rawVariantId?: string,
    rawVariantSku?: string,
  ) => {
    const variantId = String(rawVariantId || '').trim();
    const key = `${projectId}::${itemId}::${variantId}`;
    let existing = pairMap.get(key);
    if (!existing) {
      const item = itemMap.get(itemId);
      const proj = projectMap.get(projectId);
      const variant = variantId ? variantMap.get(variantId) : undefined;
      const isLegacyTag = variantId === LEGACY_UNSPECIFIED_VARIANT_ID;
      existing = {
        projectId,
        projectName: proj?.projectName || fallbackProjectName,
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
        outwardQty: 0,
        transferInQty: 0,
        transferOutQty: 0,
        inTransitOutQty: 0,
        inTransitInQty: 0,
      };
      pairMap.set(key, existing);
    } else if (!existing.variantSku && rawVariantSku) {
      existing.variantSku = rawVariantSku;
    }
    return existing;
  };

  for (const op of db.openingStock) {
    if (!inDateRange(op.openingDate, filter.dateFrom, filter.dateTo)) continue;
    if (filter.locationId && !matchesLocationFilter(op, filter.locationId, locIndex)) continue;
    const row = ensurePair(
      op.projectId,
      op.projectName,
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

  for (const inw of db.inwardsStock) {
    if (inw.postingStatus !== 'Confirmed') continue;
    if (!inDateRange(inw.grnDate, filter.dateFrom, filter.dateTo)) continue;
    if (filter.locationId && !matchesLocationFilter(inw, filter.locationId, locIndex)) continue;
    const row = ensurePair(
      inw.projectId,
      inw.projectName,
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

  for (const out of db.outwardsStock) {
    if (out.dispatchStatus !== 'Dispatched' || out.approvalStatus === 'Rejected') continue;
    if (!inDateRange(out.dispatchDate || out.requisitionDate, filter.dateFrom, filter.dateTo)) {
      continue;
    }
    if (filter.locationId && !matchesLocationFilter(out, filter.locationId, locIndex)) continue;
    const row = ensurePair(
      out.projectId,
      out.projectName,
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
    const histState = getTransferHistoricalState(tr, filter.dateTo);
    if (histState === 'none') continue;
    const qty = Number(tr.transferQuantity) || 0;
    if (qty <= 0) continue;

    const srcMatchesLoc =
      !filter.locationId ||
      matchesLocationFilter(
        { locationId: tr.sourceLocationId, locationName: tr.sourceLocationName },
        filter.locationId,
        locIndex,
      );
    const dstMatchesLoc =
      !filter.locationId ||
      matchesLocationFilter(
        { locationId: tr.destinationLocationId, locationName: tr.destinationLocationName },
        filter.locationId,
        locIndex,
      );

    const dDate = tr.dispatchDate || tr.transferDate;
    const rDate = tr.receivedDate || tr.dispatchDate || tr.transferDate;

    if (inDateRange(dDate, filter.dateFrom, filter.dateTo)) {
      if (srcMatchesLoc) {
        const srcRow = ensurePair(
          tr.sourceProjectId,
          tr.sourceProjectName,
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
        }
      }
      if (histState === 'in-transit' && dstMatchesLoc) {
        const dstRow = ensurePair(
          tr.destinationProjectId,
          tr.destinationProjectName,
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

    if (
      histState === 'received' &&
      dstMatchesLoc &&
      inDateRange(rDate, filter.dateFrom, filter.dateTo)
    ) {
      const dstRow = ensurePair(
        tr.destinationProjectId,
        tr.destinationProjectName,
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

  const searchLower = String(filter.search || '').trim().toLowerCase();
  const rows: ProjectItemStockRow[] = [];
  for (const entry of pairMap.values()) {
    if (filter.projectId && entry.projectId !== filter.projectId) continue;
    if (filter.categoryName && entry.categoryName !== filter.categoryName) continue;
    if (filter.itemId && entry.itemId !== filter.itemId) continue;
    if (filter.variantId && entry.variantId !== filter.variantId) continue;
    if (filter.brand && String(entry.brand || '').toLowerCase() !== filter.brand.toLowerCase()) continue;
    if (filter.size && String(entry.size || '').toLowerCase() !== filter.size.toLowerCase()) continue;
    if (filter.color && String(entry.color || '').toLowerCase() !== filter.color.toLowerCase()) continue;
    if (filter.sleeveType && String(entry.sleeveType || '').toLowerCase() !== filter.sleeveType.toLowerCase()) {
      continue;
    }
    if (searchLower) {
      const hay = [
        entry.projectName,
        entry.projectId,
        entry.itemName,
        entry.itemCode,
        entry.categoryName,
        entry.variantSku,
        entry.brand,
        entry.size,
        entry.color,
        entry.sleeveType,
        entry.modelSpec,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchLower)) continue;
    }

    const item = itemMap.get(entry.itemId);
    const minStockLevel = item?.minStockLevel ?? 0;
    const reorderLevel = item?.reorderLevel ?? 0;
    const closingStock = Number(
      (
        entry.openingQty +
        entry.inwardQty +
        entry.transferInQty -
        entry.outwardQty -
        entry.transferOutQty
      ).toFixed(4),
    );

    rows.push({
      ...entry,
      transferInQty: Number(entry.transferInQty.toFixed(4)),
      transferOutQty: Number(entry.transferOutQty.toFixed(4)),
      inTransitOutQty: Number(entry.inTransitOutQty.toFixed(4)),
      inTransitInQty: Number(entry.inTransitInQty.toFixed(4)),
      closingStock,
      minStockLevel,
      reorderLevel,
      status: determineStockStatus(closingStock, minStockLevel, reorderLevel),
    });
  }

  return rows.sort(
    (a, b) =>
      String(a.projectName || '').localeCompare(String(b.projectName || '')) ||
      String(a.itemName || '').localeCompare(String(b.itemName || '')) ||
      String(a.variantSku || '').localeCompare(String(b.variantSku || '')),
  );
}

/**
 * Generates derived Stock Summary rows matching the "Stock Summary" sheet
 * (13 base columns + Variant ID, Variant SKU, Brand, Size, Color, Sleeve Type).
 */
export function buildStockSummaryRows(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: StockCalculationFilter = {},
): StockSummaryRow[] {
  return buildProjectItemStockLedger(db, filter).map((row) => {
    let reorderAlert = 'Healthy';
    if (row.closingStock <= 0) {
      reorderAlert = 'Out of Stock';
    } else if (row.closingStock <= row.minStockLevel) {
      reorderAlert = 'Below Min Level';
    } else if (row.closingStock <= row.reorderLevel) {
      reorderAlert = 'Reorder Required';
    }
    return {
      projectId: row.projectId,
      projectName: row.projectName,
      itemId: row.itemId,
      itemCode: row.itemCode,
      itemName: row.itemName,
      categoryName: row.categoryName,
      unit: row.unit,
      openingQty: row.openingQty,
      totalInwardQty: row.inwardQty,
      totalOutwardQty: row.outwardQty,
      stockInHand: row.closingStock,
      minStockLevel: row.minStockLevel,
      reorderAlert,
      variantId: row.variantId,
      variantSku: row.variantSku,
      brand: row.brand,
      size: row.size,
      color: row.color,
      sleeveType: row.sleeveType,
      modelSpec: row.modelSpec,
      transferInQty: row.transferInQty || 0,
      transferOutQty: row.transferOutQty || 0,
      inTransitOutQty: row.inTransitOutQty || 0,
      inTransitInQty: row.inTransitInQty || 0,
    };
  });
}

export function buildItemStockSummary(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: StockCalculationFilter = {},
): ItemStockSummaryRow[] {
  const projectRows = buildProjectItemStockLedger(db, filter);
  const map = new Map<string, ItemStockSummaryRow>();

  for (const item of db.items) {
    if (item.activeStatus !== 'Active') continue;
    if (filter.categoryName && item.categoryName !== filter.categoryName) continue;
    if (filter.itemId && item.itemId !== filter.itemId) continue;
    map.set(item.itemId, {
      itemId: item.itemId,
      itemCode: item.itemCode,
      itemName: item.itemName,
      categoryName: item.categoryName,
      unit: item.unit,
      openingQty: 0,
      inwardQty: 0,
      outwardQty: 0,
      transferInQty: 0,
      transferOutQty: 0,
      inTransitOutQty: 0,
      inTransitInQty: 0,
      closingStock: 0,
      minStockLevel: item.minStockLevel,
      reorderLevel: item.reorderLevel,
      status: 'Out of Stock',
    });
  }

  for (const pr of projectRows) {
    let agg = map.get(pr.itemId);
    if (!agg) {
      agg = {
        itemId: pr.itemId,
        itemCode: pr.itemCode,
        itemName: pr.itemName,
        categoryName: pr.categoryName,
        unit: pr.unit,
        openingQty: 0,
        inwardQty: 0,
        outwardQty: 0,
        closingStock: 0,
        minStockLevel: pr.minStockLevel,
        reorderLevel: pr.reorderLevel,
        status: 'Out of Stock',
      };
      map.set(pr.itemId, agg);
    }
    agg.openingQty += pr.openingQty;
    agg.inwardQty += pr.inwardQty;
    agg.outwardQty += pr.outwardQty;
    agg.transferInQty = Number(((agg.transferInQty || 0) + (pr.transferInQty || 0)).toFixed(4));
    agg.transferOutQty = Number(((agg.transferOutQty || 0) + (pr.transferOutQty || 0)).toFixed(4));
    agg.inTransitOutQty = Number(((agg.inTransitOutQty || 0) + (pr.inTransitOutQty || 0)).toFixed(4));
    agg.inTransitInQty = Number(((agg.inTransitInQty || 0) + (pr.inTransitInQty || 0)).toFixed(4));
    agg.closingStock = Number((agg.closingStock + pr.closingStock).toFixed(4));
    agg.status = determineStockStatus(agg.closingStock, agg.minStockLevel, agg.reorderLevel);
  }

  return Array.from(map.values()).sort((a, b) =>
    String(a.itemName || '').localeCompare(String(b.itemName || '')),
  );
}

export function buildCategoryStockSummary(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: StockCalculationFilter = {},
): CategoryStockSummaryRow[] {
  const itemRows = buildItemStockSummary(db, filter);
  const catMap = new Map<string, CategoryStockSummaryRow>();

  for (const row of itemRows) {
    const existing = catMap.get(row.categoryName) ?? {
      categoryName: row.categoryName,
      totalItems: 0,
      openingQty: 0,
      inwardQty: 0,
      outwardQty: 0,
      transferInQty: 0,
      transferOutQty: 0,
      inTransitOutQty: 0,
      inTransitInQty: 0,
      closingStock: 0,
    };
    existing.totalItems += 1;
    existing.openingQty += row.openingQty;
    existing.inwardQty += row.inwardQty;
    existing.outwardQty += row.outwardQty;
    existing.transferInQty = Number(((existing.transferInQty || 0) + (row.transferInQty || 0)).toFixed(4));
    existing.transferOutQty = Number(((existing.transferOutQty || 0) + (row.transferOutQty || 0)).toFixed(4));
    existing.inTransitOutQty = Number(((existing.inTransitOutQty || 0) + (row.inTransitOutQty || 0)).toFixed(4));
    existing.inTransitInQty = Number(((existing.inTransitInQty || 0) + (row.inTransitInQty || 0)).toFixed(4));
    existing.closingStock = Number((existing.closingStock + row.closingStock).toFixed(4));
    catMap.set(row.categoryName, existing);
  }

  return Array.from(catMap.values()).sort((a, b) =>
    String(a.categoryName || '').localeCompare(String(b.categoryName || '')),
  );
}

// ---------- Variant-Level Report Aggregators (8 New Reports) ----------

export interface VariantAttributeStockRow {
  groupKey: string;
  itemName?: string;
  brand?: string;
  size?: string;
  color?: string;
  variantCount: number;
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  transferInQty?: number;
  transferOutQty?: number;
  inTransitOutQty?: number;
  inTransitInQty?: number;
  closingStock: number;
}

export function buildItemSizeStockSummary(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: StockCalculationFilter = {},
): VariantAttributeStockRow[] {
  const rows = buildProjectItemStockLedger(db, filter);
  const map = new Map<string, VariantAttributeStockRow>();
  for (const r of rows) {
    const sizeLabel = r.size || 'Unspecified / No Size';
    const key = `${r.itemId}::${sizeLabel.toLowerCase()}`;
    const agg = map.get(key) ?? {
      groupKey: key,
      itemName: `${r.itemCode} · ${r.itemName}`,
      size: sizeLabel,
      variantCount: 0,
      openingQty: 0,
      inwardQty: 0,
      outwardQty: 0,
      transferInQty: 0,
      transferOutQty: 0,
      inTransitOutQty: 0,
      inTransitInQty: 0,
      closingStock: 0,
    };
    agg.variantCount += 1;
    agg.openingQty += r.openingQty;
    agg.inwardQty += r.inwardQty;
    agg.outwardQty += r.outwardQty;
    agg.transferInQty = Number(((agg.transferInQty || 0) + (r.transferInQty || 0)).toFixed(4));
    agg.transferOutQty = Number(((agg.transferOutQty || 0) + (r.transferOutQty || 0)).toFixed(4));
    agg.inTransitOutQty = Number(((agg.inTransitOutQty || 0) + (r.inTransitOutQty || 0)).toFixed(4));
    agg.inTransitInQty = Number(((agg.inTransitInQty || 0) + (r.inTransitInQty || 0)).toFixed(4));
    agg.closingStock = Number((agg.closingStock + r.closingStock).toFixed(4));
    map.set(key, agg);
  }
  return Array.from(map.values()).sort(
    (a, b) => (a.itemName || '').localeCompare(b.itemName || '') || (a.size || '').localeCompare(b.size || ''),
  );
}

export function buildBrandStockSummary(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: StockCalculationFilter = {},
): VariantAttributeStockRow[] {
  const rows = buildProjectItemStockLedger(db, filter);
  const map = new Map<string, VariantAttributeStockRow>();
  for (const r of rows) {
    const brandLabel = r.brand || 'Unbranded / Legacy';
    const key = brandLabel.toLowerCase();
    const agg = map.get(key) ?? {
      groupKey: key,
      brand: brandLabel,
      variantCount: 0,
      openingQty: 0,
      inwardQty: 0,
      outwardQty: 0,
      transferInQty: 0,
      transferOutQty: 0,
      inTransitOutQty: 0,
      inTransitInQty: 0,
      closingStock: 0,
    };
    agg.variantCount += 1;
    agg.openingQty += r.openingQty;
    agg.inwardQty += r.inwardQty;
    agg.outwardQty += r.outwardQty;
    agg.transferInQty = Number(((agg.transferInQty || 0) + (r.transferInQty || 0)).toFixed(4));
    agg.transferOutQty = Number(((agg.transferOutQty || 0) + (r.transferOutQty || 0)).toFixed(4));
    agg.inTransitOutQty = Number(((agg.inTransitOutQty || 0) + (r.inTransitOutQty || 0)).toFixed(4));
    agg.inTransitInQty = Number(((agg.inTransitInQty || 0) + (r.inTransitInQty || 0)).toFixed(4));
    agg.closingStock = Number((agg.closingStock + r.closingStock).toFixed(4));
    map.set(key, agg);
  }
  return Array.from(map.values()).sort((a, b) => (a.brand || '').localeCompare(b.brand || ''));
}

export function buildColorStockSummary(
  db: Pick<StockDatabase, 'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    interProjectTransfers?: InterProjectTransferEntry[];
    locations?: LocationMaster[];
  },
  filter: StockCalculationFilter = {},
): VariantAttributeStockRow[] {
  const rows = buildProjectItemStockLedger(db, filter);
  const map = new Map<string, VariantAttributeStockRow>();
  for (const r of rows) {
    const colorLabel = r.color || 'Unspecified / No Color';
    const key = colorLabel.toLowerCase();
    const agg = map.get(key) ?? {
      groupKey: key,
      color: colorLabel,
      variantCount: 0,
      openingQty: 0,
      inwardQty: 0,
      outwardQty: 0,
      transferInQty: 0,
      transferOutQty: 0,
      inTransitOutQty: 0,
      inTransitInQty: 0,
      closingStock: 0,
    };
    agg.variantCount += 1;
    agg.openingQty += r.openingQty;
    agg.inwardQty += r.inwardQty;
    agg.outwardQty += r.outwardQty;
    agg.transferInQty = Number(((agg.transferInQty || 0) + (r.transferInQty || 0)).toFixed(4));
    agg.transferOutQty = Number(((agg.transferOutQty || 0) + (r.transferOutQty || 0)).toFixed(4));
    agg.inTransitOutQty = Number(((agg.inTransitOutQty || 0) + (r.inTransitOutQty || 0)).toFixed(4));
    agg.inTransitInQty = Number(((agg.inTransitInQty || 0) + (r.inTransitInQty || 0)).toFixed(4));
    agg.closingStock = Number((agg.closingStock + r.closingStock).toFixed(4));
    map.set(key, agg);
  }
  return Array.from(map.values()).sort((a, b) => (a.color || '').localeCompare(b.color || ''));
}

export function buildSizeDistributionSummary(
  db: Pick<StockDatabase, 'items' | 'projects' | 'outwardsStock'> & {
    variants?: VariantMaster[];
    locations?: LocationMaster[];
  },
  filter: StockCalculationFilter = {},
): Array<{
  projectName: string;
  itemName: string;
  size: string;
  brand: string;
  color: string;
  dispatchCount: number;
  totalIssuedQty: number;
  unit: string;
}> {
  const locIndex = filter.locationId ? buildLocationIndex(db.locations) : undefined;
  const variantMap = new Map((db.variants || []).map((v) => [v.variantId, v]));
  const projectMap = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
  const map = new Map<
    string,
    {
      projectName: string;
      itemName: string;
      size: string;
      brand: string;
      color: string;
      dispatchCount: number;
      totalIssuedQty: number;
      unit: string;
    }
  >();

  for (const out of db.outwardsStock) {
    if (out.dispatchStatus !== 'Dispatched' || out.approvalStatus === 'Rejected') continue;
    if (filter.projectId && out.projectId !== filter.projectId) continue;
    if (filter.locationId && !matchesLocationFilter(out, filter.locationId, locIndex)) continue;
    if (filter.itemId && out.itemId !== filter.itemId) continue;
    if (!inDateRange(out.dispatchDate || out.requisitionDate, filter.dateFrom, filter.dateTo)) continue;
    const v = out.variantId ? variantMap.get(out.variantId) : undefined;
    const size = v?.size || 'Unspecified';
    const brand = v?.brand || (out.variantId === LEGACY_UNSPECIFIED_VARIANT_ID ? 'Legacy' : '-');
    const color = v?.color || '-';
    if (filter.size && size.toLowerCase() !== filter.size.toLowerCase()) continue;
    if (filter.brand && brand.toLowerCase() !== filter.brand.toLowerCase()) continue;

    const projName = projectMap.get(out.projectId) || out.projectName;
    const key = `${out.projectId}::${out.itemId}::${size}::${brand}::${color}`;
    const existing = map.get(key) ?? {
      projectName: projName,
      itemName: out.itemName,
      size,
      brand,
      color,
      dispatchCount: 0,
      totalIssuedQty: 0,
      unit: out.unit,
    };
    existing.dispatchCount += 1;
    existing.totalIssuedQty += Number(out.issuedQuantity) || 0;
    map.set(key, existing);
  }
  return Array.from(map.values()).sort(
    (a, b) => a.projectName.localeCompare(b.projectName) || a.itemName.localeCompare(b.itemName) || a.size.localeCompare(b.size),
  );
}

export function validateOutwardDispatch(params: {
  availableStock: number;
  issuedQuantity: number;
  requiredQuantity: number;
  enforceAvailableStock?: boolean;
  allowNegativeOverride?: boolean;
  userRole: UserRole;
  adminOverrideRequested?: boolean;
  locationLabel?: string;
}): { valid: boolean; reason?: string; exceedsAvailableStock?: boolean } {
  const { availableStock, issuedQuantity, requiredQuantity, enforceAvailableStock = true, locationLabel } = params;

  if (
    !Number.isFinite(issuedQuantity) ||
    !Number.isFinite(requiredQuantity) ||
    issuedQuantity < 0 ||
    requiredQuantity <= 0
  ) {
    return {
      valid: false,
      reason: 'Required quantity must be greater than 0 and issued quantity cannot be negative.',
    };
  }

  if (issuedQuantity > requiredQuantity) {
    return {
      valid: false,
      reason: `Issued quantity (${issuedQuantity}) cannot exceed required quantity (${requiredQuantity}).`,
    };
  }

  const safeAvailable = Number.isFinite(availableStock) ? availableStock : 0;
  if (issuedQuantity > safeAvailable + 1e-6) {
    if (enforceAvailableStock) {
      const shortfall = Number(Math.max(0, issuedQuantity - safeAvailable).toFixed(4));
      const locText = locationLabel ? ` at ${locationLabel}` : '';
      return {
        valid: false,
        exceedsAvailableStock: true,
        reason: locationLabel
          ? `Insufficient stock${locText}: available ${safeAvailable}, issued ${issuedQuantity}, shortfall ${shortfall}. Negative stock is not permitted. Save as a Pending Requisition and use "Select Stock from Other Projects" to transfer stock to this location first.`
          : `Insufficient project stock: available ${safeAvailable}, issued ${issuedQuantity}. Save as a Pending Requisition and use "Select Stock from Other Projects" to transfer the shortage first.`,
      };
    }
    return { valid: true, exceedsAvailableStock: true };
  }

  return { valid: true, exceedsAvailableStock: false };
}

export function getPoReceiptSummary(
  poNo: string,
  itemId: string,
  inwardsStock: InwardStockEntry[],
  variantId?: string,
): { totalReceived: number; receiptCount: number; grnNumbers: string[] } {
  const normalizedPo = poNo.trim().toLowerCase();
  const filterVariant = variantId !== undefined;
  const targetVariant = String(variantId || '').trim();
  let totalReceived = 0;
  let receiptCount = 0;
  const grnNumbers: string[] = [];

  for (const entry of inwardsStock) {
    if (
      entry.poNo.trim().toLowerCase() === normalizedPo &&
      entry.itemId === itemId &&
      (!filterVariant || String(entry.variantId || '').trim() === targetVariant) &&
      entry.postingStatus === 'Confirmed'
    ) {
      totalReceived += getEffectiveInwardAcceptedQty(entry);
      receiptCount += 1;
      if (!grnNumbers.includes(entry.grnNo)) {
        grnNumbers.push(entry.grnNo);
      }
    }
  }

  return { totalReceived, receiptCount, grnNumbers };
}

export function isDuplicateInwardTransaction(
  candidate: {
    grnNo: string;
    poNo: string;
    vendorInvoiceNo: string;
    projectId: string;
    itemId: string;
    variantId?: string;
  },
  existing: InwardStockEntry[],
): { duplicate: boolean; reason?: string } {
  const grnLower = candidate.grnNo.trim().toLowerCase();
  const invLower = candidate.vendorInvoiceNo.trim().toLowerCase();
  const poLower = candidate.poNo.trim().toLowerCase();
  const candVariant = String(candidate.variantId || '').trim();

  for (const row of existing) {
    if (row.postingStatus === 'Cancelled') continue;
    const rowVariant = String(row.variantId || '').trim();
    if (
      grnLower &&
      row.grnNo.trim().toLowerCase() === grnLower &&
      row.itemId === candidate.itemId &&
      rowVariant === candVariant
    ) {
      return {
        duplicate: true,
        reason: `GRN ${candidate.grnNo} already contains item ${row.itemName}${row.variantSku ? ` (${row.variantSku})` : ''}.`,
      };
    }
    if (
      invLower &&
      poLower &&
      row.vendorInvoiceNo.trim().toLowerCase() === invLower &&
      row.poNo.trim().toLowerCase() === poLower &&
      row.projectId === candidate.projectId &&
      row.itemId === candidate.itemId &&
      rowVariant === candVariant
    ) {
      return {
        duplicate: true,
        reason: `Invoice ${candidate.vendorInvoiceNo} against PO ${candidate.poNo} for ${row.itemName}${row.variantSku ? ` (${row.variantSku})` : ''} is already recorded.`,
      };
    }
  }

  return { duplicate: false };
}

export function formatProjectLabel(
  projectId?: string | null,
  projectName?: string | null,
): string {
  const id = String(projectId || '').trim();
  const name = String(projectName || '').trim();
  if (id && name) {
    if (name === id || name.startsWith(`${id} — `) || name.startsWith(`${id} - `)) {
      return name;
    }
    return `${id} — ${name}`;
  }
  return id || name;
}

