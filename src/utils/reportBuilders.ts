import type {
  InterProjectTransferEntry,
  LocationMaster,
  StockDatabase,
  TransferStatus,
  VariantMaster,
} from '../types/inventory';
import {
  buildDestinationReceiptReport,
  buildInTransitStockReport,
  buildItemVariantTransferHistory,
  buildPendingTransfersReport,
  buildProjectTransferReport,
  buildSourceTransferReport,
  getTransferEffectiveStatusAsOf,
  getTransferHistoricalState,
  normalizeTransferStatus,
} from './interProjectTransfer';
import { getFinancialYearDateRange } from './locationHelpers';
import {
  buildLocationIndex,
  buildProjectLocationItemStockLedger,
  matchesLocationFilter,
} from './locationStock';
import {
  buildBrandStockSummary,
  buildCategoryStockSummary,
  buildColorStockSummary,
  buildItemSizeStockSummary,
  buildItemStockSummary,
  buildProjectItemStockLedger,
  buildSizeDistributionSummary,
  formatProjectLabel,
  getEffectiveInwardAcceptedQty,
  getEffectiveInwardRejectedQty,
  getVariantDisplayLabel,
  LEGACY_UNSPECIFIED_VARIANT_ID,
} from './stockEngine';

export type ReportKey =
  | 'category-stock'
  | 'item-stock'
  | 'project-stock'
  | 'inward-register'
  | 'outward-register'
  | 'po-grn'
  | 'employee-issue'
  | 'date-movement'
  | 'low-stock'
  | 'out-of-stock'
  | 'project-consumption'
  | 'item-history'
  | 'pending-requisitions'
  | 'cancelled-reversed'
  | 'project-variant-stock'
  | 'item-size-stock'
  | 'brand-stock'
  | 'color-stock'
  | 'variant-grn'
  | 'variant-dispatch'
  | 'size-distribution'
  | 'low-stock-variant'
  | 'project-transfers'
  | 'source-transfers'
  | 'destination-receipts'
  | 'pending-transfers'
  | 'in-transit-stock'
  | 'item-variant-transfer-history'
  | 'stock-summary'
  | 'item-consumption'
  | 'stock-ledger'
  | 'location-stock';

export type ReportGroup = 'Mandatory' | 'Operational' | 'Variant' | 'Transfer';

export const REPORT_LIST: Array<{
  key: ReportKey;
  title: string;
  group: ReportGroup;
}> = [
  { key: 'category-stock', title: '1. Category-wise Stock in Hand', group: 'Mandatory' },
  { key: 'item-stock', title: '2. Item-wise Stock in Hand', group: 'Mandatory' },
  { key: 'project-stock', title: '3. Project-wise Stock in Hand', group: 'Mandatory' },
  { key: 'inward-register', title: '4. Project-wise Inward Register', group: 'Operational' },
  { key: 'outward-register', title: '5. Project-wise Outward Register', group: 'Operational' },
  { key: 'po-grn', title: '6. PO-wise GRN Report', group: 'Operational' },
  { key: 'employee-issue', title: '7. Employee-wise Material Issue', group: 'Operational' },
  { key: 'date-movement', title: '8. Date-wise Stock Movement', group: 'Operational' },
  { key: 'low-stock', title: '9. Low Stock Report', group: 'Operational' },
  { key: 'out-of-stock', title: '10. Out of Stock Report', group: 'Operational' },
  { key: 'project-consumption', title: '11. Project-wise Consumption Report', group: 'Operational' },
  { key: 'item-history', title: '12. Item Transaction History', group: 'Operational' },
  { key: 'pending-requisitions', title: '13. Pending Requisition Report', group: 'Operational' },
  { key: 'cancelled-reversed', title: '14. Cancelled / Reversed Transactions', group: 'Operational' },
  { key: 'project-variant-stock', title: '15. Project-wise Variant Stock', group: 'Variant' },
  { key: 'item-size-stock', title: '16. Item-wise Size Stock', group: 'Variant' },
  { key: 'brand-stock', title: '17. Brand-wise Stock', group: 'Variant' },
  { key: 'color-stock', title: '18. Color-wise Stock', group: 'Variant' },
  { key: 'variant-grn', title: '19. Variant-wise GRN Report', group: 'Variant' },
  { key: 'variant-dispatch', title: '20. Variant-wise Dispatch Report', group: 'Variant' },
  { key: 'size-distribution', title: '21. Size-wise Distribution', group: 'Variant' },
  { key: 'low-stock-variant', title: '22. Low Stock / Reorder by Variant', group: 'Variant' },
  { key: 'project-transfers', title: '23. Project-wise Stock Transfer Report', group: 'Transfer' },
  { key: 'source-transfers', title: '24. Source Project Transfer Report', group: 'Transfer' },
  { key: 'destination-receipts', title: '25. Destination Project Receipt Report', group: 'Transfer' },
  { key: 'pending-transfers', title: '26. Pending Transfers Report', group: 'Transfer' },
  { key: 'in-transit-stock', title: '27. In-Transit Stock Report', group: 'Transfer' },
  {
    key: 'item-variant-transfer-history',
    title: '28. Item and Variant-wise Transfer History',
    group: 'Transfer',
  },
  { key: 'stock-summary', title: '29. Stock Summary Report', group: 'Mandatory' },
  { key: 'item-consumption', title: '30. Item-wise Consumption Report', group: 'Operational' },
  { key: 'stock-ledger', title: '31. Stock Ledger (Running Balance)', group: 'Operational' },
  { key: 'location-stock', title: '32. Location-wise Stock Balance', group: 'Mandatory' },
];

export const TRANSFER_REPORT_KEYS = new Set<ReportKey>([
  'project-transfers',
  'source-transfers',
  'destination-receipts',
  'pending-transfers',
  'in-transit-stock',
  'item-variant-transfer-history',
]);

export const RECONCILIATION_REPORT_KEYS = new Set<ReportKey>([
  'category-stock',
  'item-stock',
  'project-stock',
  'project-variant-stock',
  'stock-summary',
  'stock-ledger',
  'location-stock',
  'project-transfers',
  'source-transfers',
  'destination-receipts',
  'pending-transfers',
  'in-transit-stock',
  'item-variant-transfer-history',
]);

export const TRANSFER_STATUS_OPTIONS: TransferStatus[] = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Dispatched / In Transit',
  'Received / Completed',
  'Rejected',
  'Cancelled',
];

export type StockSummaryStatus = 'In Stock' | 'Low Stock' | 'Out of Stock';

export const STOCK_SUMMARY_STATUS_OPTIONS: StockSummaryStatus[] = [
  'In Stock',
  'Low Stock',
  'Out of Stock',
];

export function getStockSummaryStatus(
  availableStock: number,
  minStockLevel: number,
): StockSummaryStatus {
  const avail = Number(availableStock) || 0;
  const minLvl = Math.max(0, Number(minStockLevel) || 0);
  if (avail <= 0) return 'Out of Stock';
  if (avail < minLvl) return 'Low Stock';
  return 'In Stock';
}

export interface ReportFilterOptions {
  financialYear?: string;
  dateFrom?: string;
  dateTo?: string;
  projectId?: string;
  locationId?: string;
  categoryName?: string;
  itemId?: string;
  brand?: string;
  size?: string;
  color?: string;
  stockStatus?: string;
  transferStatus?: string;
  includeTransferIn?: boolean;
  asOfDate?: string;
}

export type ExportRowKind = 'data' | 'group' | 'subtotal' | 'grand-total';

export interface ReportCategorySection {
  categoryName: string;
  rows: Array<Array<string | number>>;
  subtotalRow: Array<string | number>;
}

export interface StockSummaryItemRef {
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
}

export interface ItemProjectVariantSummary {
  variantId: string;
  variantSku: string;
  variantLabel: string;
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  availableStock: number;
}

export interface ItemProjectStockRow {
  slNo: number;
  projectId: string;
  projectName: string;
  variant: string;
  variants: ItemProjectVariantSummary[];
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  availableStock: number;
  status: StockSummaryStatus;
}

export interface ItemProjectStockSummaryResult {
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  unit: string;
  minStockLevel: number;
  columns: string[];
  rows: ItemProjectStockRow[];
  grandTotal: {
    openingQty: number;
    inwardQty: number;
    outwardQty: number;
    availableStock: number;
  };
}

export interface ProjectItemVariantStockRow {
  projectId: string;
  projectName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  variantId: string;
  variantSku: string;
  variant: string;
  openingQty: number;
  inwardQty: number;
  outwardQty: number;
  availableStock: number;
  unit: string;
  minStockLevel: number;
  status: StockSummaryStatus;
}

export interface ProjectItemVariantStockSummaryResult {
  projectId: string;
  projectName: string;
  itemId?: string;
  itemCode?: string;
  itemName?: string;
  columns: string[];
  rows: ProjectItemVariantStockRow[];
  grandTotal: {
    openingQty: number;
    inwardQty: number;
    outwardQty: number;
    availableStock: number;
  };
}

export interface BuiltStockReport {
  key: ReportKey;
  title: string;
  subtitleNote?: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  numericColIndices: number[];
  sumColIndices: number[];
  preserveRowOrder?: boolean;
  defaultSortCol?: number;
  defaultSortAsc?: boolean;
  groupedByCategory?: boolean;
  rowCategories?: string[];
  groupedSections?: ReportCategorySection[];
  grandTotalRow?: Array<string | number> | null;
  itemMetaByRowKey?: Record<string, StockSummaryItemRef>;
}

function roundQty(val: number): number {
  return Number((Number(val) || 0).toFixed(4));
}

function inDateRange(dateStr: string | undefined, dateFrom?: string, dateTo?: string): boolean {
  if (!dateStr) return true;
  const clean = dateStr.slice(0, 10);
  if (dateFrom && clean < dateFrom) return false;
  if (dateTo && clean > dateTo) return false;
  return true;
}

function matchesVariantAttrs(
  variantId: string | undefined,
  variantById: Map<string, VariantMaster>,
  brand?: string,
  size?: string,
  color?: string,
): boolean {
  if (!brand && !size && !color) return true;
  const v = variantId ? variantById.get(variantId) : undefined;
  const isLegacy = variantId === LEGACY_UNSPECIFIED_VARIANT_ID;
  const vBrand = v?.brand || (isLegacy ? 'Legacy' : '');
  const vSize = v?.size || '';
  const vColor = v?.color || '';
  if (brand && vBrand.toLowerCase() !== brand.toLowerCase()) return false;
  if (size && vSize.toLowerCase() !== size.toLowerCase()) return false;
  if (color && vColor.toLowerCase() !== color.toLowerCase()) return false;
  return true;
}

function buildLinkedTransferIndex(
  transfers: InterProjectTransferEntry[],
): Map<string, InterProjectTransferEntry[]> {
  const map = new Map<string, InterProjectTransferEntry[]>();
  for (const t of transfers) {
    const issueNo = String(t.relatedIssueNumber || '').trim();
    if (!issueNo) continue;
    const list = map.get(issueNo) || [];
    list.push(t);
    map.set(issueNo, list);
  }
  return map;
}

function formatLinkedTransfersForIssue(
  issueNumber: string,
  linkedIndex: Map<string, InterProjectTransferEntry[]>,
  dateTo?: string,
): { numbers: string; summary: string } {
  const linked = linkedIndex.get(issueNumber);
  if (!linked || linked.length === 0) return { numbers: '-', summary: '-' };
  const numbers = Array.from(new Set(linked.map((t) => t.transferNumber))).join(', ');
  let received = 0;
  let inTransit = 0;
  let pending = 0;
  let cancelled = 0;
  for (const t of linked) {
    const qty = Number(t.transferQuantity) || 0;
    const st = getTransferEffectiveStatusAsOf(t, dateTo);
    if (st === 'Received / Completed') received += qty;
    else if (st === 'Dispatched / In Transit') inTransit += qty;
    else if (st === 'Rejected' || st === 'Cancelled') cancelled += qty;
    else pending += qty;
  }
  const parts: string[] = [];
  if (received > 0) parts.push(`${roundQty(received)} Received`);
  if (inTransit > 0) parts.push(`${roundQty(inTransit)} In Transit`);
  if (pending > 0) parts.push(`${roundQty(pending)} Pending`);
  if (cancelled > 0) parts.push(`${roundQty(cancelled)} Cancelled/Rej`);
  return { numbers, summary: parts.length > 0 ? parts.join(', ') : `${linked.length} linked` };
}

export function computeTotalsRow(
  columns: string[],
  rows: Array<Array<string | number>>,
  sumColIndices: number[],
): Array<string | number> | null {
  if (rows.length === 0 || sumColIndices.length === 0) return null;
  const totals: Array<string | number> = columns.map(() => '');
  totals[0] = `Total (${rows.length})`;
  const sumSet = new Set(sumColIndices);
  for (const idx of sumSet) {
    if (idx <= 0 || idx >= columns.length) continue;
    let acc = 0;
    let hasNumeric = false;
    for (const r of rows) {
      const val = r[idx];
      if (typeof val === 'number' && Number.isFinite(val)) {
        acc += val;
        hasNumeric = true;
      }
    }
    totals[idx] = hasNumeric ? roundQty(acc) : '';
  }
  return totals;
}

export function groupRowsByCategory(
  columns: string[],
  rows: Array<Array<string | number>>,
  rowCategories: string[],
  sumColIndices: number[],
  options: { sortCol?: number; sortAsc?: boolean; userSorted?: boolean } = {},
): {
  sections: ReportCategorySection[];
  grandTotalRow: Array<string | number> | null;
  totalItems: number;
} {
  const bucketMap = new Map<string, Array<Array<string | number>>>();
  for (let i = 0; i < rows.length; i += 1) {
    const cat = String(rowCategories[i] || '').trim() || 'Uncategorized';
    const list = bucketMap.get(cat) || [];
    list.push(rows[i]);
    bucketMap.set(cat, list);
  }

  const labelCol = columns.length > 2 ? 2 : 0;
  const sortCol = options.userSorted ? (options.sortCol ?? 2) : 2;
  const sortAsc = options.userSorted ? (options.sortAsc ?? true) : true;
  const sortedCategories = Array.from(bucketMap.keys()).sort((a, b) => a.localeCompare(b));

  const sections: ReportCategorySection[] = [];
  const grandTotals = sumColIndices.map(() => 0);
  let totalItems = 0;

  for (const cat of sortedCategories) {
    const rawItems = bucketMap.get(cat) || [];
    const sortedItems = [...rawItems].sort((a, b) => {
      const av = a[sortCol] ?? '';
      const bv = b[sortCol] ?? '';
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      if (cmp !== 0) return sortAsc ? cmp : -cmp;
      // Tie-break stably by Item Code (col 1)
      return String(a[1] ?? '').localeCompare(String(b[1] ?? ''));
    });

    const numberedRows = sortedItems.map((r, idx) => {
      const copy = [...r];
      copy[0] = idx + 1;
      return copy;
    });

    const subtotalRow: Array<string | number> = columns.map(() => '');
    subtotalRow[labelCol] = `Subtotal — ${cat} (${numberedRows.length} ${numberedRows.length === 1 ? 'item' : 'items'})`;
    sumColIndices.forEach((colIdx, pos) => {
      let acc = 0;
      for (const r of numberedRows) {
        const val = r[colIdx];
        if (typeof val === 'number' && Number.isFinite(val)) acc += val;
      }
      const rounded = roundQty(acc);
      subtotalRow[colIdx] = rounded;
      grandTotals[pos] += acc;
    });

    sections.push({
      categoryName: cat,
      rows: numberedRows,
      subtotalRow,
    });
    totalItems += numberedRows.length;
  }

  if (totalItems === 0) {
    return { sections: [], grandTotalRow: null, totalItems: 0 };
  }

  const grandTotalRow: Array<string | number> = columns.map(() => '');
  grandTotalRow[labelCol] = `Grand Total (${totalItems} ${totalItems === 1 ? 'item' : 'items'} · ${sections.length} ${sections.length === 1 ? 'category' : 'categories'})`;
  sumColIndices.forEach((colIdx, pos) => {
    grandTotalRow[colIdx] = roundQty(grandTotals[pos]);
  });

  return { sections, grandTotalRow, totalItems };
}

export function flattenGroupedSectionsForExport(
  columns: string[],
  sections: ReportCategorySection[],
  grandTotalRow: Array<string | number> | null,
): {
  rows: Array<Array<string | number>>;
  rowMeta: ExportRowKind[];
  totalsRow: Array<string | number> | null;
} {
  const rows: Array<Array<string | number>> = [];
  const rowMeta: ExportRowKind[] = [];

  for (const sec of sections) {
    const headerRow: Array<string | number> = columns.map(() => '');
    headerRow[0] = `Category: ${sec.categoryName} (${sec.rows.length} ${sec.rows.length === 1 ? 'item' : 'items'})`;
    rows.push(headerRow);
    rowMeta.push('group');

    for (const r of sec.rows) {
      rows.push(r);
      rowMeta.push('data');
    }

    rows.push(sec.subtotalRow);
    rowMeta.push('subtotal');
  }

  return {
    rows,
    rowMeta,
    totalsRow: grandTotalRow,
  };
}

export interface TransferTextToken {
  text: string;
  transferNumber?: string;
}

/**
 * Splits a rendered cell string into plain text and clickable transfer-number tokens
 * whenever an exact transfer number from the database appears inside the string.
 */
export function extractTransferTokens(
  rawText: string,
  knownTransferNumbers: Set<string>,
): TransferTextToken[] {
  if (!rawText || knownTransferNumbers.size === 0 || !rawText.includes('TRF')) {
    return [{ text: rawText }];
  }
  const exact = rawText.trim();
  if (knownTransferNumbers.has(exact)) {
    return [{ text: exact, transferNumber: exact }];
  }
  const regex = /TRF\/[A-Za-z0-9-]+\/[0-9A-Za-z-]+/g;
  const tokens: TransferTextToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(rawText);
  while (match !== null) {
    const candidate = match[0];
    if (knownTransferNumbers.has(candidate)) {
      if (match.index > lastIndex) {
        tokens.push({ text: rawText.slice(lastIndex, match.index) });
      }
      tokens.push({ text: candidate, transferNumber: candidate });
      lastIndex = match.index + candidate.length;
    }
    match = regex.exec(rawText);
  }
  if (tokens.length === 0) return [{ text: rawText }];
  if (lastIndex < rawText.length) {
    tokens.push({ text: rawText.slice(lastIndex) });
  }
  return tokens;
}

type ReportDbSlice = Pick<
  StockDatabase,
  'items' | 'projects' | 'openingStock' | 'inwardsStock' | 'outwardsStock'
> & {
  variants?: VariantMaster[];
  interProjectTransfers?: InterProjectTransferEntry[];
  locations?: LocationMaster[];
};

export function buildStockReportData(
  db: ReportDbSlice,
  reportKey: ReportKey,
  options: ReportFilterOptions = {},
): BuiltStockReport {
  const {
    financialYear,
    dateFrom: rawDateFrom,
    dateTo: rawDateTo,
    projectId,
    locationId,
    categoryName,
    itemId,
    brand,
    size,
    color,
    stockStatus,
    transferStatus,
    includeTransferIn = true,
    asOfDate,
  } = options;

  const fyRange = getFinancialYearDateRange(financialYear);
  const cleanFrom = String(rawDateFrom || '').trim() || undefined;
  const cleanTo = String(rawDateTo || '').trim() || undefined;
  const dateFrom = fyRange
    ? cleanFrom && cleanFrom > fyRange.dateFrom
      ? cleanFrom
      : fyRange.dateFrom
    : cleanFrom;
  const dateTo = fyRange
    ? cleanTo && cleanTo < fyRange.dateTo
      ? cleanTo
      : fyRange.dateTo
    : cleanTo;

  const filter = {
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    projectId: projectId || undefined,
    locationId: locationId || undefined,
    categoryName: categoryName || undefined,
    itemId: itemId || undefined,
    brand: brand || undefined,
    size: size || undefined,
    color: color || undefined,
  };

  const locIndex = locationId ? buildLocationIndex(db.locations) : undefined;
  const matchesLoc = (row: Parameters<typeof matchesLocationFilter>[0]) =>
    !locationId || matchesLocationFilter(row, locationId, locIndex);
  const matchesSrcLoc = (t: InterProjectTransferEntry) =>
    !locationId ||
    matchesLocationFilter(
      { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
      locationId,
      locIndex,
    );
  const matchesDstLoc = (t: InterProjectTransferEntry) =>
    !locationId ||
    matchesLocationFilter(
      { locationId: t.destinationLocationId, locationName: t.destinationLocationName },
      locationId,
      locIndex,
    );
  const scopedOpening = locationId ? db.openingStock.filter(matchesLoc) : db.openingStock;
  const scopedInwards = locationId ? db.inwardsStock.filter(matchesLoc) : db.inwardsStock;
  const scopedOutwards = locationId ? db.outwardsStock.filter(matchesLoc) : db.outwardsStock;

  const projectNameById = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
  const projectIdByName = new Map(
    db.projects.map((p) => [p.projectName.trim().toLowerCase(), p.projectId]),
  );
  const variantById = new Map((db.variants || []).map((v) => [v.variantId, v]));
  const transfers = db.interProjectTransfers || [];
  const linkedByIssue = buildLinkedTransferIndex(transfers);
  const resolveProj = (pid?: string, fallback?: string) =>
    formatProjectLabel(pid, (pid && projectNameById.get(pid)) || fallback);
  const resolveVariantSku = (vid?: string, fallback?: string) => {
    const v = vid ? variantById.get(vid) : undefined;
    return v?.variantSku || fallback || vid || '-';
  };
  const isProjectScoped = Boolean(projectId || locationId);

  switch (reportKey) {
    case 'category-stock': {
      const data = buildCategoryStockSummary(db, filter);
      const columns = isProjectScoped
        ? [
            'Category Name',
            'Total Items',
            'Opening Qty',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Out',
            'In-Transit In',
            'Closing Stock',
          ]
        : [
            'Category Name',
            'Total Items',
            'Opening Qty',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Qty',
            'Closing Stock',
          ];
      const rows = data.map((r) =>
        isProjectScoped
          ? [
              r.categoryName,
              r.totalItems,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.inTransitInQty || 0),
              roundQty(r.closingStock),
            ]
          : [
              r.categoryName,
              r.totalItems,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.closingStock),
            ],
      );
      const numericColIndices = isProjectScoped
        ? [1, 2, 3, 4, 5, 6, 7, 8, 9]
        : [1, 2, 3, 4, 5, 6, 7, 8];
      return {
        key: reportKey,
        title: 'Category-wise Stock in Hand',
        subtitleNote:
          'Closing Stock = Opening + Regular Inward + Transfer In − Regular Outward − Transfer Out (In-Transit excluded).',
        columns,
        rows,
        numericColIndices,
        sumColIndices: numericColIndices,
      };
    }

    case 'item-stock': {
      const data = buildItemStockSummary(db, filter);
      const columns = isProjectScoped
        ? [
            'Item Code',
            'Item Name',
            'Category',
            'Unit',
            'Opening Stock',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Out',
            'In-Transit In',
            'Stock in Hand',
            'Min Level',
            'Stock Status',
          ]
        : [
            'Item Code',
            'Item Name',
            'Category',
            'Unit',
            'Opening Stock',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Qty',
            'Stock in Hand',
            'Min Level',
            'Stock Status',
          ];
      const rows = data.map((r) =>
        isProjectScoped
          ? [
              r.itemCode,
              r.itemName,
              r.categoryName,
              r.unit,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.inTransitInQty || 0),
              roundQty(r.closingStock),
              r.minStockLevel,
              r.status,
            ]
          : [
              r.itemCode,
              r.itemName,
              r.categoryName,
              r.unit,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.closingStock),
              r.minStockLevel,
              r.status,
            ],
      );
      const sumColIndices = isProjectScoped
        ? [4, 5, 6, 7, 8, 9, 10, 11]
        : [4, 5, 6, 7, 8, 9, 10];
      return {
        key: reportKey,
        title: 'Item-wise Stock in Hand',
        subtitleNote:
          'Closing Stock excludes In-Transit quantities. Across all projects, In-Transit Qty is counted once per shipment.',
        columns,
        rows,
        numericColIndices: [...sumColIndices, isProjectScoped ? 12 : 11],
        sumColIndices,
      };
    }

    case 'project-stock': {
      const data = buildProjectItemStockLedger(db, filter);
      const columns = [
        'Project ID',
        'Project Name',
        'Item Code',
        'Item Name',
        'Category',
        'Variant ID',
        'Variant SKU',
        'Unit',
        'Opening Stock',
        'Regular Inward',
        'Transfer In',
        'Regular Outward',
        'Transfer Out',
        'In-Transit Out',
        'In-Transit In',
        'Stock in Hand',
      ];
      const rows = data.map((r) => [
        r.projectId,
        r.projectName,
        r.itemCode,
        r.itemName,
        r.categoryName,
        r.variantId || '-',
        r.variantSku || '-',
        r.unit,
        roundQty(r.openingQty),
        roundQty(r.inwardQty),
        roundQty(r.transferInQty || 0),
        roundQty(r.outwardQty),
        roundQty(r.transferOutQty || 0),
        roundQty(r.inTransitOutQty || 0),
        roundQty(r.inTransitInQty || 0),
        roundQty(r.closingStock),
      ]);
      const sumColIndices = [8, 9, 10, 11, 12, 13, 14, 15];
      return {
        key: reportKey,
        title: 'Project-wise Stock in Hand',
        subtitleNote:
          'Segregated per Project + Item + Variant. Stock in Hand = Opening + Regular Inward + Transfer In − Regular Outward − Transfer Out.',
        columns,
        rows,
        numericColIndices: sumColIndices,
        sumColIndices,
      };
    }

    case 'stock-summary': {
      const data = buildProjectItemStockLedger(db, filter);
      const itemMinLevelById = new Map<string, number>();
      for (const it of db.items) {
        itemMinLevelById.set(it.itemId, Math.max(0, Number(it.minStockLevel) || 0));
      }

      const consolidated = new Map<
        string,
        {
          categoryName: string;
          itemId: string;
          itemCode: string;
          itemName: string;
          minStockLevel: number;
          openingQty: number;
          inwardQty: number;
          outwardQty: number;
        }
      >();

      for (const r of data) {
        const cat = String(r.categoryName || '').trim() || 'Uncategorized';
        const uniqueItemKey = String(r.itemId || r.itemCode || '').trim();
        const groupKey = `${cat}::${uniqueItemKey}`;
        let entry = consolidated.get(groupKey);
        if (!entry) {
          const masterMin = itemMinLevelById.get(r.itemId);
          entry = {
            categoryName: cat,
            itemId: r.itemId,
            itemCode: r.itemCode || r.itemId || '-',
            itemName: r.itemName || r.itemCode || '-',
            minStockLevel:
              masterMin !== undefined ? masterMin : Math.max(0, Number(r.minStockLevel) || 0),
            openingQty: 0,
            inwardQty: 0,
            outwardQty: 0,
          };
          consolidated.set(groupKey, entry);
        }
        entry.openingQty += Number(r.openingQty) || 0;
        entry.inwardQty += (Number(r.inwardQty) || 0) + (Number(r.transferInQty) || 0);
        entry.outwardQty += (Number(r.outwardQty) || 0) + (Number(r.transferOutQty) || 0);
      }

      const columns = [
        'Sl. No.',
        'Item Code',
        'Item Name',
        'Opening Stock',
        'Inward Qty',
        'Outward Qty',
        'Available Stock',
        'Status',
      ];
      const sumColIndices = [3, 4, 5, 6];
      const normalizedStatusFilter = String(stockStatus || '').trim();

      const rawRows: Array<Array<string | number>> = [];
      const rawCategories: string[] = [];
      const itemMetaByRowKey: Record<string, StockSummaryItemRef> = {};
      for (const entry of consolidated.values()) {
        const opening = roundQty(entry.openingQty);
        const inward = roundQty(entry.inwardQty);
        const outward = roundQty(entry.outwardQty);
        const available = roundQty(opening + inward - outward);
        const status = getStockSummaryStatus(available, entry.minStockLevel);
        if (normalizedStatusFilter && status !== normalizedStatusFilter) continue;
        rawRows.push([0, entry.itemCode, entry.itemName, opening, inward, outward, available, status]);
        rawCategories.push(entry.categoryName);
        itemMetaByRowKey[`${entry.categoryName}::${entry.itemCode}`] = {
          itemId: entry.itemId,
          itemCode: entry.itemCode,
          itemName: entry.itemName,
          categoryName: entry.categoryName,
        };
      }

      const grouped = groupRowsByCategory(columns, rawRows, rawCategories, sumColIndices);
      const orderedRows: Array<Array<string | number>> = [];
      const orderedCategories: string[] = [];
      for (const sec of grouped.sections) {
        for (const r of sec.rows) {
          orderedRows.push(r);
          orderedCategories.push(sec.categoryName);
        }
      }

      return {
        key: reportKey,
        title: 'Stock Summary Report',
        subtitleNote:
          'Category-wise consolidated item summary with dynamic stock status. Available Stock = Opening Stock + Inward Qty − Outward Qty.',
        columns,
        rows: orderedRows,
        numericColIndices: sumColIndices,
        sumColIndices,
        groupedByCategory: true,
        rowCategories: orderedCategories,
        groupedSections: grouped.sections,
        grandTotalRow: grouped.grandTotalRow,
        itemMetaByRowKey,
        defaultSortCol: 2,
        defaultSortAsc: true,
      };
    }

    case 'inward-register': {
      const grnRows = scopedInwards
        .filter(
          (r) =>
            (!projectId || r.projectId === projectId) &&
            (!categoryName || r.categoryName === categoryName) &&
            (!itemId || r.itemId === itemId) &&
            matchesVariantAttrs(r.variantId, variantById, brand, size, color) &&
            inDateRange(r.grnDate, dateFrom, dateTo),
        )
        .map(
          (r): Array<string | number> => [
            r.grnNo,
            r.grnDate,
            'Regular GRN',
            r.poNo || '-',
            resolveProj(r.projectId, r.projectName),
            r.vendorName || '-',
            r.itemCode,
            r.itemName,
            resolveVariantSku(r.variantId, r.variantSku),
            roundQty(r.receivedQuantity),
            roundQty(getEffectiveInwardAcceptedQty(r)),
            r.unit,
            roundQty(r.lineAmount || 0),
            r.postingStatus,
          ],
        );

      const transferInRows: Array<Array<string | number>> = [];
      if (includeTransferIn) {
        for (const t of transfers) {
          if (getTransferHistoricalState(t, dateTo) !== 'received') continue;
          if (projectId && t.destinationProjectId !== projectId) continue;
          if (!matchesDstLoc(t)) continue;
          if (categoryName && t.categoryName !== categoryName) continue;
          if (itemId && t.itemId !== itemId) continue;
          if (!matchesVariantAttrs(t.variantId, variantById, brand, size, color)) continue;
          const rDate = t.receivedDate || t.dispatchDate || t.transferDate;
          if (!inDateRange(rDate, dateFrom, dateTo)) continue;
          transferInRows.push([
            t.transferNumber,
            rDate,
            'Transfer In',
            t.relatedIssueNumber || '-',
            resolveProj(t.destinationProjectId, t.destinationProjectName),
            resolveProj(t.sourceProjectId, t.sourceProjectName),
            t.itemCode,
            t.itemName,
            resolveVariantSku(t.variantId, t.variantSku),
            roundQty(t.transferQuantity),
            roundQty(t.transferQuantity),
            t.unit,
            '-',
            getTransferEffectiveStatusAsOf(t, dateTo),
          ]);
        }
      }

      const rows = [...grnRows, ...transferInRows].sort((a, b) =>
        String(b[1]).localeCompare(String(a[1])),
      );
      return {
        key: reportKey,
        title: 'Project-wise Inward Register',
        subtitleNote: includeTransferIn
          ? `${grnRows.length} Regular GRN(s) and ${transferInRows.length} Transfer-In receipt(s). Line Amount reflects vendor GRNs only (transfers excluded from purchase spend).`
          : `Showing ${grnRows.length} Regular GRN(s) only. Toggle "Include Transfer-In Receipts" to display received inter-project transfers.`,
        columns: [
          'GRN / Ref No',
          'Date',
          'Source Type',
          'PO / Related Issue',
          'Project',
          'Vendor / Source Project',
          'Item Code',
          'Item Name',
          'Variant SKU',
          'Received Qty',
          'Accepted Qty',
          'Unit',
          'Line Amount (₹)',
          'Status',
        ],
        rows,
        numericColIndices: [9, 10, 12],
        sumColIndices: [9, 10, 12],
        defaultSortCol: 1,
        defaultSortAsc: false,
      };
    }

    case 'outward-register': {
      const rows = scopedOutwards
        .filter(
          (r) =>
            (!projectId || r.projectId === projectId) &&
            (!categoryName || r.categoryName === categoryName) &&
            (!itemId || r.itemId === itemId) &&
            matchesVariantAttrs(r.variantId, variantById, brand, size, color) &&
            inDateRange(r.dispatchDate || r.requisitionDate, dateFrom, dateTo),
        )
        .map((r): Array<string | number> => {
          const linked = formatLinkedTransfersForIssue(r.issueNumber, linkedByIssue, dateTo);
          return [
            r.issueNumber,
            r.requisitionDate,
            r.dispatchDate || '-',
            resolveProj(r.projectId, r.projectName),
            r.employeeName,
            r.itemCode,
            r.itemName,
            resolveVariantSku(r.variantId, r.variantSku),
            roundQty(r.requiredQuantity),
            roundQty(r.issuedQuantity),
            r.unit,
            linked.numbers,
            linked.summary,
            r.approvalStatus,
            r.dispatchStatus,
          ];
        })
        .sort((a, b) => String(b[1]).localeCompare(String(a[1])));
      return {
        key: reportKey,
        title: 'Project-wise Outward Register',
        subtitleNote:
          'Issued Qty records regular material issues only; linked inter-project transfers are shown for traceability and never double-counted.',
        columns: [
          'Issue No',
          'Req Date',
          'Dispatch Date',
          'Project',
          'Employee',
          'Item Code',
          'Item Name',
          'Variant SKU',
          'Required Qty',
          'Issued Qty',
          'Unit',
          'Linked Transfer(s)',
          'Transfer Status',
          'Approval',
          'Dispatch',
        ],
        rows,
        numericColIndices: [8, 9],
        sumColIndices: [8, 9],
        defaultSortCol: 1,
        defaultSortAsc: false,
      };
    }

    case 'po-grn': {
      const rows = scopedInwards
        .filter(
          (r) =>
            r.poNo &&
            (!projectId || r.projectId === projectId) &&
            (!categoryName || r.categoryName === categoryName) &&
            (!itemId || r.itemId === itemId) &&
            inDateRange(r.grnDate, dateFrom, dateTo),
        )
        .map((r): Array<string | number> => [
          r.poNo,
          r.poDate || '-',
          r.grnNo,
          r.grnDate,
          resolveProj(r.projectId, r.projectName),
          r.itemName,
          r.orderedQuantity ?? '-',
          roundQty(r.receivedQuantity),
          r.postingStatus,
        ]);
      return {
        key: reportKey,
        title: 'PO-wise GRN Report',
        subtitleNote: 'Vendor purchase-order receipts only (inter-project transfers do not use POs).',
        columns: [
          'PO No',
          'PO Date',
          'GRN No',
          'GRN Date',
          'Project',
          'Item',
          'Ordered Qty',
          'Received Qty',
          'Status',
        ],
        rows,
        numericColIndices: [6, 7],
        sumColIndices: [7],
      };
    }

    case 'employee-issue': {
      const rows = scopedOutwards
        .filter(
          (r) =>
            r.dispatchStatus === 'Dispatched' &&
            r.approvalStatus !== 'Rejected' &&
            (!projectId || r.projectId === projectId) &&
            (!categoryName || r.categoryName === categoryName) &&
            (!itemId || r.itemId === itemId) &&
            inDateRange(r.dispatchDate || r.requisitionDate, dateFrom, dateTo),
        )
        .map((r): Array<string | number> => {
          const linked = formatLinkedTransfersForIssue(r.issueNumber, linkedByIssue, dateTo);
          return [
            r.employeeId,
            r.employeeName,
            r.issueNumber,
            r.dispatchDate || r.requisitionDate,
            resolveProj(r.projectId, r.projectName),
            r.itemName,
            roundQty(r.issuedQuantity),
            r.unit,
            linked.numbers,
          ];
        });
      return {
        key: reportKey,
        title: 'Employee-wise Material Issue Report',
        columns: [
          'Employee ID',
          'Employee Name',
          'Issue No',
          'Dispatch Date',
          'Project',
          'Item',
          'Issued Qty',
          'Unit',
          'Linked Transfer(s)',
        ],
        rows,
        numericColIndices: [6],
        sumColIndices: [6],
      };
    }

    case 'date-movement': {
      const events: Array<Array<string | number>> = [];
      for (const o of scopedOpening) {
        if (
          (!projectId || o.projectId === projectId) &&
          (!categoryName || o.categoryName === categoryName) &&
          (!itemId || o.itemId === itemId) &&
          matchesVariantAttrs(o.variantId, variantById, brand, size, color) &&
          inDateRange(o.openingDate, dateFrom, dateTo)
        ) {
          events.push([
            o.openingDate,
            'Opening',
            o.openingEntryId,
            '-',
            resolveProj(o.projectId, o.projectName),
            '-',
            o.itemCode,
            o.itemName,
            o.categoryName,
            o.variantId || '-',
            resolveVariantSku(o.variantId, o.variantSku),
            roundQty(o.itemQuantity),
            0,
            o.unit,
            'Posted',
            '-',
            '-',
            '-',
          ]);
        }
      }
      for (const i of scopedInwards) {
        if (
          i.postingStatus === 'Confirmed' &&
          (!projectId || i.projectId === projectId) &&
          (!categoryName || i.categoryName === categoryName) &&
          (!itemId || i.itemId === itemId) &&
          matchesVariantAttrs(i.variantId, variantById, brand, size, color) &&
          inDateRange(i.grnDate, dateFrom, dateTo)
        ) {
          events.push([
            i.grnDate,
            'Regular Inward (+)',
            i.grnNo,
            '-',
            resolveProj(i.projectId, i.projectName),
            i.vendorName || '-',
            i.itemCode,
            i.itemName,
            i.categoryName,
            i.variantId || '-',
            resolveVariantSku(i.variantId, i.variantSku),
            roundQty(getEffectiveInwardAcceptedQty(i)),
            0,
            i.unit,
            i.postingStatus,
            '-',
            '-',
            i.grnDate,
          ]);
        }
      }
      for (const out of scopedOutwards) {
        const dDate = out.dispatchDate || out.requisitionDate;
        if (
          out.dispatchStatus === 'Dispatched' &&
          out.approvalStatus !== 'Rejected' &&
          (!projectId || out.projectId === projectId) &&
          (!categoryName || out.categoryName === categoryName) &&
          (!itemId || out.itemId === itemId) &&
          matchesVariantAttrs(out.variantId, variantById, brand, size, color) &&
          inDateRange(dDate, dateFrom, dateTo)
        ) {
          const linked = formatLinkedTransfersForIssue(out.issueNumber, linkedByIssue, dateTo);
          events.push([
            dDate,
            'Regular Outward (−)',
            out.issueNumber,
            linked.numbers !== '-' ? linked.numbers : '-',
            resolveProj(out.projectId, out.projectName),
            out.employeeName || '-',
            out.itemCode,
            out.itemName,
            out.categoryName,
            out.variantId || '-',
            resolveVariantSku(out.variantId, out.variantSku),
            0,
            roundQty(out.issuedQuantity),
            out.unit,
            out.dispatchStatus,
            '-',
            out.dispatchDate || '-',
            out.receivedDate || '-',
          ]);
        }
      }
      for (const t of transfers) {
        const hist = getTransferHistoricalState(t, dateTo);
        if (hist === 'none') continue;
        if (categoryName && t.categoryName !== categoryName) continue;
        if (itemId && t.itemId !== itemId) continue;
        if (!matchesVariantAttrs(t.variantId, variantById, brand, size, color)) continue;
        const qty = roundQty(t.transferQuantity);
        if (qty <= 0) continue;
        const dDate = t.dispatchDate || t.transferDate;
        const rDate = t.receivedDate || t.dispatchDate || t.transferDate;
        const effStatus = getTransferEffectiveStatusAsOf(t, dateTo);

        if (
          (!projectId || t.sourceProjectId === projectId) &&
          matchesSrcLoc(t) &&
          inDateRange(dDate, dateFrom, dateTo)
        ) {
          events.push([
            dDate,
            'Transfer Out (−)',
            t.transferNumber,
            t.relatedIssueNumber || '-',
            resolveProj(t.sourceProjectId, t.sourceProjectName),
            resolveProj(t.destinationProjectId, t.destinationProjectName),
            t.itemCode,
            t.itemName,
            t.categoryName,
            t.variantId || '-',
            resolveVariantSku(t.variantId, t.variantSku),
            0,
            qty,
            t.unit,
            effStatus,
            t.transferDate || '-',
            t.dispatchDate || '-',
            hist === 'received' ? t.receivedDate || '-' : '-',
          ]);
        }
        if (
          hist === 'received' &&
          (!projectId || t.destinationProjectId === projectId) &&
          matchesDstLoc(t) &&
          inDateRange(rDate, dateFrom, dateTo)
        ) {
          events.push([
            rDate,
            'Transfer In (+)',
            t.transferNumber,
            t.relatedIssueNumber || '-',
            resolveProj(t.destinationProjectId, t.destinationProjectName),
            resolveProj(t.sourceProjectId, t.sourceProjectName),
            t.itemCode,
            t.itemName,
            t.categoryName,
            t.variantId || '-',
            resolveVariantSku(t.variantId, t.variantSku),
            qty,
            0,
            t.unit,
            effStatus,
            t.transferDate || '-',
            t.dispatchDate || '-',
            t.receivedDate || '-',
          ]);
        }
      }

      events.sort((a, b) => String(b[0]).localeCompare(String(a[0])));
      return {
        key: reportKey,
        title: 'Date-wise Stock Movement Report',
        subtitleNote:
          'Includes Opening, Confirmed Regular Inward, Dispatched Regular Outward, Transfer Out (on dispatch), and Transfer In (on receipt). Click any Transfer Number for details.',
        columns: [
          'Date',
          'Type',
          'Reference No',
          'Linked Issue / TRF',
          'Project',
          'Counterparty / Vendor',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'In (+)',
          'Out (−)',
          'Unit',
          'Status',
          'Transfer Date',
          'Dispatch Date',
          'Received Date',
        ],
        rows: events,
        numericColIndices: [11, 12],
        sumColIndices: [11, 12],
        defaultSortCol: 0,
        defaultSortAsc: false,
      };
    }

    case 'stock-ledger': {
      interface RawLedgerEvent {
        streamKey: string;
        date: string;
        order: number; // 0 opening, 1 inward, 2 transfer-in, 3 outward, 4 transfer-out
        type: string;
        refNo: string;
        originalIssueNo: string;
        projectId: string;
        projectLabel: string;
        counterparty: string;
        itemCode: string;
        itemName: string;
        categoryName: string;
        variantId: string;
        variantSku: string;
        inQty: number;
        outQty: number;
        unit: string;
        status: string;
        transferDate: string;
        dispatchDate: string;
        receivedDate: string;
      }

      const rawEvents: RawLedgerEvent[] = [];
      const streamMeta = new Map<
        string,
        {
          projectLabel: string;
          itemCode: string;
          itemName: string;
          categoryName: string;
          variantId: string;
          variantSku: string;
          unit: string;
        }
      >();
      const registerMeta = (ev: RawLedgerEvent) => {
        if (!streamMeta.has(ev.streamKey)) {
          streamMeta.set(ev.streamKey, {
            projectLabel: ev.projectLabel,
            itemCode: ev.itemCode,
            itemName: ev.itemName,
            categoryName: ev.categoryName,
            variantId: ev.variantId,
            variantSku: ev.variantSku,
            unit: ev.unit,
          });
        }
      };

      const matchesCommon = (
        pid: string,
        cat: string,
        iid: string,
        vid: string | undefined,
      ) =>
        (!projectId || pid === projectId) &&
        (!categoryName || cat === categoryName) &&
        (!itemId || iid === itemId) &&
        matchesVariantAttrs(vid, variantById, brand, size, color);

      for (const o of scopedOpening) {
        if (!matchesCommon(o.projectId, o.categoryName, o.itemId, o.variantId)) continue;
        const d = (o.openingDate || '').slice(0, 10);
        if (dateTo && d && d > dateTo) continue;
        const vid = String(o.variantId || '').trim();
        const ev: RawLedgerEvent = {
          streamKey: `${o.projectId}::${o.itemId}::${vid}`,
          date: d,
          order: 0,
          type: 'Opening Stock',
          refNo: o.openingEntryId,
          originalIssueNo: '-',
          projectId: o.projectId,
          projectLabel: resolveProj(o.projectId, o.projectName),
          counterparty: '-',
          itemCode: o.itemCode,
          itemName: o.itemName,
          categoryName: o.categoryName,
          variantId: vid || '-',
          variantSku: resolveVariantSku(vid, o.variantSku),
          inQty: roundQty(o.itemQuantity),
          outQty: 0,
          unit: o.unit,
          status: 'Posted',
          transferDate: '-',
          dispatchDate: '-',
          receivedDate: '-',
        };
        registerMeta(ev);
        rawEvents.push(ev);
      }

      for (const i of scopedInwards) {
        if (i.postingStatus !== 'Confirmed') continue;
        if (!matchesCommon(i.projectId, i.categoryName, i.itemId, i.variantId)) continue;
        const d = (i.grnDate || '').slice(0, 10);
        if (dateTo && d && d > dateTo) continue;
        const vid = String(i.variantId || '').trim();
        const ev: RawLedgerEvent = {
          streamKey: `${i.projectId}::${i.itemId}::${vid}`,
          date: d,
          order: 1,
          type: 'Regular Inward (+)',
          refNo: i.grnNo,
          originalIssueNo: '-',
          projectId: i.projectId,
          projectLabel: resolveProj(i.projectId, i.projectName),
          counterparty: i.vendorName || '-',
          itemCode: i.itemCode,
          itemName: i.itemName,
          categoryName: i.categoryName,
          variantId: vid || '-',
          variantSku: resolveVariantSku(vid, i.variantSku),
          inQty: roundQty(getEffectiveInwardAcceptedQty(i)),
          outQty: 0,
          unit: i.unit,
          status: 'Confirmed',
          transferDate: '-',
          dispatchDate: '-',
          receivedDate: d || '-',
        };
        registerMeta(ev);
        rawEvents.push(ev);
      }

      for (const out of scopedOutwards) {
        if (out.dispatchStatus !== 'Dispatched' || out.approvalStatus === 'Rejected') continue;
        if (!matchesCommon(out.projectId, out.categoryName, out.itemId, out.variantId)) continue;
        const d = (out.dispatchDate || out.requisitionDate || '').slice(0, 10);
        if (dateTo && d && d > dateTo) continue;
        const vid = String(out.variantId || '').trim();
        const linked = formatLinkedTransfersForIssue(out.issueNumber, linkedByIssue, dateTo);
        const ev: RawLedgerEvent = {
          streamKey: `${out.projectId}::${out.itemId}::${vid}`,
          date: d,
          order: 3,
          type: 'Regular Outward (−)',
          refNo: out.issueNumber,
          originalIssueNo: linked.numbers !== '-' ? linked.numbers : '-',
          projectId: out.projectId,
          projectLabel: resolveProj(out.projectId, out.projectName),
          counterparty: out.employeeName || '-',
          itemCode: out.itemCode,
          itemName: out.itemName,
          categoryName: out.categoryName,
          variantId: vid || '-',
          variantSku: resolveVariantSku(vid, out.variantSku),
          inQty: 0,
          outQty: roundQty(out.issuedQuantity),
          unit: out.unit,
          status: 'Dispatched',
          transferDate: '-',
          dispatchDate: out.dispatchDate || '-',
          receivedDate: out.receivedDate || '-',
        };
        registerMeta(ev);
        rawEvents.push(ev);
      }

      for (const t of transfers) {
        const hist = getTransferHistoricalState(t, dateTo);
        if (hist === 'none') continue;
        const qty = roundQty(t.transferQuantity);
        if (qty <= 0) continue;
        const vid = String(t.variantId || '').trim();
        const dDate = (t.dispatchDate || t.transferDate || '').slice(0, 10);
        const rDate = (t.receivedDate || t.dispatchDate || t.transferDate || '').slice(0, 10);
        const effStatus = getTransferEffectiveStatusAsOf(t, dateTo);

        if (
          matchesCommon(t.sourceProjectId, t.categoryName, t.itemId, t.variantId) &&
          matchesSrcLoc(t) &&
          (!dateTo || !dDate || dDate <= dateTo)
        ) {
          const ev: RawLedgerEvent = {
            streamKey: `${t.sourceProjectId}::${t.itemId}::${vid}`,
            date: dDate,
            order: 4,
            type: 'Transfer Out (−)',
            refNo: t.transferNumber,
            originalIssueNo: t.relatedIssueNumber || '-',
            projectId: t.sourceProjectId,
            projectLabel: resolveProj(t.sourceProjectId, t.sourceProjectName),
            counterparty: resolveProj(t.destinationProjectId, t.destinationProjectName),
            itemCode: t.itemCode,
            itemName: t.itemName,
            categoryName: t.categoryName,
            variantId: vid || '-',
            variantSku: resolveVariantSku(vid, t.variantSku),
            inQty: 0,
            outQty: qty,
            unit: t.unit,
            status: effStatus,
            transferDate: t.transferDate || '-',
            dispatchDate: t.dispatchDate || '-',
            receivedDate: hist === 'received' ? t.receivedDate || '-' : '-',
          };
          registerMeta(ev);
          rawEvents.push(ev);
        }

        if (
          hist === 'received' &&
          matchesCommon(t.destinationProjectId, t.categoryName, t.itemId, t.variantId) &&
          matchesDstLoc(t) &&
          (!dateTo || !rDate || rDate <= dateTo)
        ) {
          const ev: RawLedgerEvent = {
            streamKey: `${t.destinationProjectId}::${t.itemId}::${vid}`,
            date: rDate,
            order: 2,
            type: 'Transfer In (+)',
            refNo: t.transferNumber,
            originalIssueNo: t.relatedIssueNumber || '-',
            projectId: t.destinationProjectId,
            projectLabel: resolveProj(t.destinationProjectId, t.destinationProjectName),
            counterparty: resolveProj(t.sourceProjectId, t.sourceProjectName),
            itemCode: t.itemCode,
            itemName: t.itemName,
            categoryName: t.categoryName,
            variantId: vid || '-',
            variantSku: resolveVariantSku(vid, t.variantSku),
            inQty: qty,
            outQty: 0,
            unit: t.unit,
            status: effStatus,
            transferDate: t.transferDate || '-',
            dispatchDate: t.dispatchDate || '-',
            receivedDate: t.receivedDate || '-',
          };
          registerMeta(ev);
          rawEvents.push(ev);
        }
      }

      rawEvents.sort(
        (a, b) =>
          a.streamKey.localeCompare(b.streamKey) ||
          a.date.localeCompare(b.date) ||
          a.order - b.order ||
          a.refNo.localeCompare(b.refNo),
      );

      const runningByStream = new Map<string, number>();
      const priorEventsExist = new Set<string>();
      const inWindowEvents: RawLedgerEvent[] = [];

      for (const ev of rawEvents) {
        if (dateFrom && ev.date && ev.date < dateFrom) {
          const prev = runningByStream.get(ev.streamKey) || 0;
          runningByStream.set(ev.streamKey, roundQty(prev + ev.inQty - ev.outQty));
          priorEventsExist.add(ev.streamKey);
        } else {
          inWindowEvents.push(ev);
        }
      }

      const ledgerRows: Array<Array<string | number>> = [];
      const emittedBf = new Set<string>();

      const pushBfRow = (streamKey: string) => {
        if (!dateFrom || emittedBf.has(streamKey)) return;
        const bf = runningByStream.get(streamKey) || 0;
        if (bf === 0 && !priorEventsExist.has(streamKey)) return;
        emittedBf.add(streamKey);
        const meta = streamMeta.get(streamKey);
        if (!meta) return;
        ledgerRows.push([
          dateFrom,
          'Balance B/F',
          'OPENING-BF',
          '-',
          meta.projectLabel,
          '-',
          meta.itemCode,
          meta.itemName,
          meta.categoryName,
          meta.variantId,
          meta.variantSku,
          bf > 0 ? bf : 0,
          bf < 0 ? Math.abs(bf) : 0,
          bf,
          meta.unit,
          'Carried Forward',
          '-',
          '-',
          '-',
        ]);
      };

      for (const ev of inWindowEvents) {
        pushBfRow(ev.streamKey);
        const prev = runningByStream.get(ev.streamKey) || 0;
        const next = roundQty(prev + ev.inQty - ev.outQty);
        runningByStream.set(ev.streamKey, next);
        ledgerRows.push([
          ev.date || '-',
          ev.type,
          ev.refNo,
          ev.originalIssueNo,
          ev.projectLabel,
          ev.counterparty,
          ev.itemCode,
          ev.itemName,
          ev.categoryName,
          ev.variantId,
          ev.variantSku,
          ev.inQty,
          ev.outQty,
          next,
          ev.unit,
          ev.status,
          ev.transferDate,
          ev.dispatchDate,
          ev.receivedDate,
        ]);
      }

      if (dateFrom) {
        for (const [streamKey, bf] of runningByStream.entries()) {
          if (!emittedBf.has(streamKey) && bf !== 0) {
            pushBfRow(streamKey);
          }
        }
      }

      return {
        key: reportKey,
        title: 'Stock Ledger (Running Balance)',
        subtitleNote:
          'Chronological ledger tracked per Project + Item + Variant. Running Balance reflects available stock after each posted movement (In-Transit transfers are deducted on dispatch and added only on receipt).',
        columns: [
          'Date',
          'Type',
          'Reference No',
          'Original Issue / TRF',
          'Project',
          'Counterparty',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'In (+)',
          'Out (−)',
          'Running Balance',
          'Unit',
          'Status',
          'Transfer Date',
          'Dispatch Date',
          'Received Date',
        ],
        rows: ledgerRows,
        numericColIndices: [11, 12, 13],
        sumColIndices: [11, 12],
        preserveRowOrder: true,
        defaultSortCol: 0,
        defaultSortAsc: true,
      };
    }

    case 'low-stock': {
      const data = buildItemStockSummary(db, filter).filter(
        (i) => i.status === 'Low Stock' || i.status === 'Out of Stock',
      );
      const columns = isProjectScoped
        ? [
            'Item Code',
            'Item Name',
            'Category',
            'Unit',
            'Transfer In',
            'Transfer Out',
            'In-Transit Out',
            'In-Transit In',
            'Stock in Hand',
            'Min Level',
            'Reorder Level',
            'Status',
          ]
        : [
            'Item Code',
            'Item Name',
            'Category',
            'Unit',
            'Transfer In',
            'Transfer Out',
            'In-Transit Qty',
            'Stock in Hand',
            'Min Level',
            'Reorder Level',
            'Status',
          ];
      const rows = data.map((r) =>
        isProjectScoped
          ? [
              r.itemCode,
              r.itemName,
              r.categoryName,
              r.unit,
              roundQty(r.transferInQty || 0),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.inTransitInQty || 0),
              roundQty(r.closingStock),
              r.minStockLevel,
              r.reorderLevel,
              r.status,
            ]
          : [
              r.itemCode,
              r.itemName,
              r.categoryName,
              r.unit,
              roundQty(r.transferInQty || 0),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.closingStock),
              r.minStockLevel,
              r.reorderLevel,
              r.status,
            ],
      );
      const sumColIndices = isProjectScoped ? [4, 5, 6, 7, 8] : [4, 5, 6, 7];
      return {
        key: reportKey,
        title: 'Low Stock Report',
        subtitleNote:
          'Alerts are evaluated strictly against available Stock in Hand (In-Transit stock is shown separately and never counted as available).',
        columns,
        rows,
        numericColIndices: isProjectScoped ? [4, 5, 6, 7, 8, 9, 10] : [4, 5, 6, 7, 8, 9],
        sumColIndices,
      };
    }

    case 'out-of-stock': {
      const data = buildItemStockSummary(db, filter).filter((i) => i.status === 'Out of Stock');
      const columns = isProjectScoped
        ? [
            'Item Code',
            'Item Name',
            'Category',
            'Unit',
            'Transfer In',
            'Transfer Out',
            'In-Transit Out',
            'In-Transit In',
            'Stock in Hand',
            'Min Level',
            'Reorder Level',
          ]
        : [
            'Item Code',
            'Item Name',
            'Category',
            'Unit',
            'Transfer In',
            'Transfer Out',
            'In-Transit Qty',
            'Stock in Hand',
            'Min Level',
            'Reorder Level',
          ];
      const rows = data.map((r) =>
        isProjectScoped
          ? [
              r.itemCode,
              r.itemName,
              r.categoryName,
              r.unit,
              roundQty(r.transferInQty || 0),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.inTransitInQty || 0),
              roundQty(r.closingStock),
              r.minStockLevel,
              r.reorderLevel,
            ]
          : [
              r.itemCode,
              r.itemName,
              r.categoryName,
              r.unit,
              roundQty(r.transferInQty || 0),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.closingStock),
              r.minStockLevel,
              r.reorderLevel,
            ],
      );
      const sumColIndices = isProjectScoped ? [4, 5, 6, 7, 8] : [4, 5, 6, 7];
      return {
        key: reportKey,
        title: 'Out of Stock Report',
        columns,
        rows,
        numericColIndices: isProjectScoped ? [4, 5, 6, 7, 8, 9, 10] : [4, 5, 6, 7, 8, 9],
        sumColIndices,
      };
    }

    case 'project-consumption': {
      const ledger = buildProjectItemStockLedger(db, filter);
      const byProj = new Map<
        string,
        {
          projectId: string;
          projectName: string;
          opening: number;
          inward: number;
          transferIn: number;
          transferOut: number;
          inTransitOut: number;
          inTransitIn: number;
          outward: number;
          balance: number;
        }
      >();
      for (const r of ledger) {
        const cur = byProj.get(r.projectId) || {
          projectId: r.projectId,
          projectName: r.projectName,
          opening: 0,
          inward: 0,
          transferIn: 0,
          transferOut: 0,
          inTransitOut: 0,
          inTransitIn: 0,
          outward: 0,
          balance: 0,
        };
        cur.opening += r.openingQty;
        cur.inward += r.inwardQty;
        cur.transferIn += r.transferInQty || 0;
        cur.transferOut += r.transferOutQty || 0;
        cur.inTransitOut += r.inTransitOutQty || 0;
        cur.inTransitIn += r.inTransitInQty || 0;
        cur.outward += r.outwardQty;
        cur.balance += r.closingStock;
        byProj.set(r.projectId, cur);
      }
      const rows = Array.from(byProj.values())
        .sort((a, b) => a.projectId.localeCompare(b.projectId))
        .map((p): Array<string | number> => {
          const netSupply = Math.max(0, p.opening + p.inward + p.transferIn - p.transferOut);
          const pct = netSupply > 0 ? Number(((p.outward / netSupply) * 100).toFixed(1)) : 0;
          return [
            p.projectId,
            p.projectName,
            roundQty(p.opening),
            roundQty(p.inward),
            roundQty(p.transferIn),
            roundQty(p.transferOut),
            roundQty(p.inTransitOut),
            roundQty(p.inTransitIn),
            roundQty(p.outward),
            roundQty(p.balance),
            `${pct}%`,
          ];
        });
      const sumColIndices = [2, 3, 4, 5, 6, 7, 8, 9];
      return {
        key: reportKey,
        title: 'Project-wise Consumption Report',
        subtitleNote:
          'Total Consumed / Issued counts regular outward issues only (transfers are relocations, not consumption). Utilization % = Consumed ÷ (Opening + Inward + Transfer In − Transfer Out).',
        columns: [
          'Project ID',
          'Project Name',
          'Opening Stock',
          'Regular Inward',
          'Transfer In',
          'Transfer Out',
          'In-Transit Out',
          'In-Transit In',
          'Total Consumed / Issued',
          'Available Balance',
          'Utilization %',
        ],
        rows,
        numericColIndices: [...sumColIndices, 10],
        sumColIndices,
      };
    }

    case 'item-consumption': {
      const data = buildItemStockSummary(db, filter);
      const columns = isProjectScoped
        ? [
            'Item Code',
            'Item Name',
            'Category',
            'Unit',
            'Opening Stock',
            'Regular Inward',
            'Transfer In',
            'Transfer Out',
            'In-Transit Out',
            'In-Transit In',
            'Regular Consumed / Issued',
            'Available Stock',
            'Utilization %',
          ]
        : [
            'Item Code',
            'Item Name',
            'Category',
            'Unit',
            'Opening Stock',
            'Regular Inward',
            'Transfer In',
            'Transfer Out',
            'In-Transit Qty',
            'Regular Consumed / Issued',
            'Available Stock',
            'Utilization %',
          ];
      const rows = data.map((r): Array<string | number> => {
        const netSupply = Math.max(
          0,
          r.openingQty + r.inwardQty + (r.transferInQty || 0) - (r.transferOutQty || 0),
        );
        const pct = netSupply > 0 ? Number(((r.outwardQty / netSupply) * 100).toFixed(1)) : 0;
        return isProjectScoped
          ? [
              r.itemCode,
              r.itemName,
              r.categoryName,
              r.unit,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.inTransitInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.closingStock),
              `${pct}%`,
            ]
          : [
              r.itemCode,
              r.itemName,
              r.categoryName,
              r.unit,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.closingStock),
              `${pct}%`,
            ];
      });
      const sumColIndices = isProjectScoped ? [4, 5, 6, 7, 8, 9, 10, 11] : [4, 5, 6, 7, 8, 9, 10];
      return {
        key: reportKey,
        title: 'Item-wise Consumption Report',
        subtitleNote:
          'Inter-project transfers are separated from Regular Consumed / Issued so relocated stock is never counted as consumed.',
        columns,
        rows,
        numericColIndices: [...sumColIndices, isProjectScoped ? 12 : 11],
        sumColIndices,
      };
    }

    case 'item-history': {
      const rows: Array<Array<string | number>> = [];
      for (const o of scopedOpening) {
        if (itemId && o.itemId !== itemId) continue;
        if (projectId && o.projectId !== projectId) continue;
        if (categoryName && o.categoryName !== categoryName) continue;
        if (!matchesVariantAttrs(o.variantId, variantById, brand, size, color)) continue;
        if (!inDateRange(o.openingDate, dateFrom, dateTo)) continue;
        rows.push([
          o.openingDate,
          o.itemCode,
          o.itemName,
          o.categoryName,
          o.variantId || '-',
          resolveVariantSku(o.variantId, o.variantSku),
          'Opening',
          o.openingEntryId,
          '-',
          resolveProj(o.projectId, o.projectName),
          '-',
          roundQty(o.itemQuantity),
          o.unit,
          'Posted',
          '-',
          '-',
          '-',
          o.enteredBy || '-',
        ]);
      }
      for (const i of scopedInwards) {
        if (itemId && i.itemId !== itemId) continue;
        if (projectId && i.projectId !== projectId) continue;
        if (categoryName && i.categoryName !== categoryName) continue;
        if (!matchesVariantAttrs(i.variantId, variantById, brand, size, color)) continue;
        if (!inDateRange(i.grnDate, dateFrom, dateTo)) continue;
        rows.push([
          i.grnDate,
          i.itemCode,
          i.itemName,
          i.categoryName,
          i.variantId || '-',
          resolveVariantSku(i.variantId, i.variantSku),
          `Inward (${i.postingStatus})`,
          i.grnNo,
          '-',
          resolveProj(i.projectId, i.projectName),
          i.vendorName || '-',
          roundQty(getEffectiveInwardAcceptedQty(i)),
          i.unit,
          i.postingStatus,
          '-',
          '-',
          i.grnDate,
          i.enteredBy || '-',
        ]);
      }
      for (const out of scopedOutwards) {
        if (itemId && out.itemId !== itemId) continue;
        if (projectId && out.projectId !== projectId) continue;
        if (categoryName && out.categoryName !== categoryName) continue;
        if (!matchesVariantAttrs(out.variantId, variantById, brand, size, color)) continue;
        const d = out.dispatchDate || out.requisitionDate;
        if (!inDateRange(d, dateFrom, dateTo)) continue;
        const linked = formatLinkedTransfersForIssue(out.issueNumber, linkedByIssue, dateTo);
        rows.push([
          d,
          out.itemCode,
          out.itemName,
          out.categoryName,
          out.variantId || '-',
          resolveVariantSku(out.variantId, out.variantSku),
          `Outward (${out.dispatchStatus})`,
          out.issueNumber,
          linked.numbers !== '-' ? linked.numbers : '-',
          resolveProj(out.projectId, out.projectName),
          out.employeeName || '-',
          roundQty(out.issuedQuantity),
          out.unit,
          `${out.approvalStatus} / ${out.dispatchStatus}`,
          '-',
          out.dispatchDate || '-',
          out.receivedDate || '-',
          out.enteredBy || '-',
        ]);
      }
      for (const t of transfers) {
        if (itemId && t.itemId !== itemId) continue;
        if (categoryName && t.categoryName !== categoryName) continue;
        if (!matchesVariantAttrs(t.variantId, variantById, brand, size, color)) continue;
        if (projectId && t.sourceProjectId !== projectId && t.destinationProjectId !== projectId) {
          continue;
        }
        if (locationId && !matchesSrcLoc(t) && !matchesDstLoc(t)) {
          continue;
        }
        const rawStatus = normalizeTransferStatus(t.status);
        const effStatus = getTransferEffectiveStatusAsOf(t, dateTo);
        const eventDate =
          effStatus === 'Received / Completed'
            ? t.receivedDate || t.dispatchDate || t.transferDate
            : effStatus === 'Dispatched / In Transit'
              ? t.dispatchDate || t.transferDate
              : t.transferDate;
        if (!inDateRange(eventDate, dateFrom, dateTo)) continue;
        const isDestView = Boolean(
          (projectId && t.destinationProjectId === projectId && (!locationId || matchesDstLoc(t))) ||
            (locationId && !projectId && matchesDstLoc(t) && !matchesSrcLoc(t)),
        );
        const directionLabel =
          rawStatus === 'Rejected' || rawStatus === 'Cancelled'
            ? `Transfer (${rawStatus})`
            : isDestView
              ? `Transfer In (${effStatus})`
              : `Transfer (${effStatus})`;
        rows.push([
          eventDate,
          t.itemCode,
          t.itemName,
          t.categoryName,
          t.variantId || '-',
          resolveVariantSku(t.variantId, t.variantSku),
          directionLabel,
          t.transferNumber,
          t.relatedIssueNumber || '-',
          isDestView
            ? resolveProj(t.destinationProjectId, t.destinationProjectName)
            : resolveProj(t.sourceProjectId, t.sourceProjectName),
          isDestView
            ? resolveProj(t.sourceProjectId, t.sourceProjectName)
            : resolveProj(t.destinationProjectId, t.destinationProjectName),
          roundQty(t.transferQuantity),
          t.unit,
          effStatus,
          t.transferDate || '-',
          t.dispatchDate || '-',
          effStatus === 'Received / Completed' ? t.receivedDate || '-' : '-',
          t.createdBy || '-',
        ]);
      }
      rows.sort((a, b) => String(b[0]).localeCompare(String(a[0])));
      return {
        key: reportKey,
        title: 'Item Transaction History',
        subtitleNote:
          'Complete audit history including Opening, Inward GRNs, Outward Issues, and Inter-Project Transfers across all workflow statuses.',
        columns: [
          'Date',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'Transaction',
          'Doc Ref',
          'Linked Issue / TRF',
          'Project',
          'Counterparty / Person',
          'Qty',
          'Unit',
          'Status',
          'Transfer Date',
          'Dispatch Date',
          'Received Date',
          'Entered By',
        ],
        rows,
        numericColIndices: [11],
        sumColIndices: [],
        defaultSortCol: 0,
        defaultSortAsc: false,
      };
    }

    case 'pending-requisitions': {
      const rows = scopedOutwards
        .filter(
          (r) =>
            r.dispatchStatus !== 'Cancelled' &&
            r.approvalStatus !== 'Rejected' &&
            (r.approvalStatus === 'Pending' || r.dispatchStatus === 'Draft') &&
            (!projectId || r.projectId === projectId) &&
            (!categoryName || r.categoryName === categoryName) &&
            (!itemId || r.itemId === itemId) &&
            inDateRange(r.requisitionDate, dateFrom, dateTo),
        )
        .map((r): Array<string | number> => {
          const linked = formatLinkedTransfersForIssue(r.issueNumber, linkedByIssue, dateTo);
          return [
            r.issueNumber,
            r.requisitionNo,
            r.requisitionDate,
            resolveProj(r.projectId, r.projectName),
            r.employeeName,
            r.itemName,
            resolveVariantSku(r.variantId, r.variantSku),
            roundQty(r.requiredQuantity),
            roundQty(r.issuedQuantity),
            linked.numbers,
            linked.summary,
            r.approvalStatus,
          ];
        });
      return {
        key: reportKey,
        title: 'Pending Requisition Report',
        columns: [
          'Issue No',
          'Requisition No',
          'Date',
          'Project',
          'Employee',
          'Item',
          'Variant SKU',
          'Required Qty',
          'Proposed Qty',
          'Linked Transfer(s)',
          'Transfer Status',
          'Approval Status',
        ],
        rows,
        numericColIndices: [7, 8],
        sumColIndices: [7, 8],
      };
    }

    case 'cancelled-reversed': {
      const rows: Array<Array<string | number>> = [];
      for (const i of scopedInwards) {
        if (i.postingStatus !== 'Cancelled') continue;
        if (projectId && i.projectId !== projectId) continue;
        if (categoryName && i.categoryName !== categoryName) continue;
        if (itemId && i.itemId !== itemId) continue;
        if (!inDateRange(i.grnDate, dateFrom, dateTo)) continue;
        rows.push([
          i.grnDate,
          'Inward GRN',
          i.grnNo,
          '-',
          resolveProj(i.projectId, i.projectName),
          i.vendorName || '-',
          i.itemCode,
          i.itemName,
          resolveVariantSku(i.variantId, i.variantSku),
          roundQty(i.receivedQuantity),
          'Cancelled',
          i.modifiedBy || i.enteredBy || '-',
          i.remarks || '-',
        ]);
      }
      for (const out of scopedOutwards) {
        if (out.dispatchStatus !== 'Cancelled' && out.approvalStatus !== 'Rejected') continue;
        if (projectId && out.projectId !== projectId) continue;
        if (categoryName && out.categoryName !== categoryName) continue;
        if (itemId && out.itemId !== itemId) continue;
        if (!inDateRange(out.requisitionDate, dateFrom, dateTo)) continue;
        const linked = formatLinkedTransfersForIssue(out.issueNumber, linkedByIssue, dateTo);
        rows.push([
          out.requisitionDate,
          'Outward Issue',
          out.issueNumber,
          linked.numbers !== '-' ? linked.numbers : '-',
          resolveProj(out.projectId, out.projectName),
          out.employeeName || '-',
          out.itemCode,
          out.itemName,
          resolveVariantSku(out.variantId, out.variantSku),
          roundQty(out.issuedQuantity),
          out.approvalStatus === 'Rejected' ? 'Rejected' : 'Cancelled',
          out.modifiedBy || out.enteredBy || '-',
          out.remarks || '-',
        ]);
      }
      for (const t of transfers) {
        const st = normalizeTransferStatus(t.status);
        if (st !== 'Cancelled' && st !== 'Rejected') continue;
        if (projectId && t.sourceProjectId !== projectId && t.destinationProjectId !== projectId) {
          continue;
        }
        if (locationId && !matchesSrcLoc(t) && !matchesDstLoc(t)) {
          continue;
        }
        if (categoryName && t.categoryName !== categoryName) continue;
        if (itemId && t.itemId !== itemId) continue;
        const d = t.cancelledDate || t.rejectedDate || t.transferDate;
        if (!inDateRange(d, dateFrom, dateTo)) continue;
        rows.push([
          (d || '').slice(0, 10) || '-',
          'Inter-Project Transfer',
          t.transferNumber,
          t.relatedIssueNumber || '-',
          resolveProj(t.sourceProjectId, t.sourceProjectName),
          resolveProj(t.destinationProjectId, t.destinationProjectName),
          t.itemCode,
          t.itemName,
          resolveVariantSku(t.variantId, t.variantSku),
          roundQty(t.transferQuantity),
          st,
          t.rejectedBy || t.cancelledBy || t.modifiedBy || t.createdBy || '-',
          t.rejectionReason || t.cancellationReason || t.statusReason || t.remarks || '-',
        ]);
      }
      rows.sort((a, b) => String(b[0]).localeCompare(String(a[0])));
      return {
        key: reportKey,
        title: 'Cancelled / Reversed Transaction Report',
        columns: [
          'Date',
          'Module',
          'Ref No',
          'Linked Issue / TRF',
          'Project',
          'Counterparty',
          'Item Code',
          'Item Name',
          'Variant SKU',
          'Qty',
          'Status',
          'Modified By',
          'Remarks / Reason',
        ],
        rows,
        numericColIndices: [9],
        sumColIndices: [9],
        defaultSortCol: 0,
        defaultSortAsc: false,
      };
    }

    case 'project-variant-stock': {
      const data = buildProjectItemStockLedger(db, filter);
      const sumColIndices = [13, 14, 15, 16, 17, 18, 19, 20];
      return {
        key: reportKey,
        title: 'Project-wise Variant Stock',
        columns: [
          'Project ID',
          'Project Name',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'Brand',
          'Size',
          'Color',
          'Sleeve',
          'Model / Spec',
          'Unit',
          'Opening Stock',
          'Inward (Accepted)',
          'Transfer In',
          'Outward Qty',
          'Transfer Out',
          'In-Transit Out',
          'In-Transit In',
          'Available Stock',
          'Status',
        ],
        rows: data.map((r) => [
          r.projectId,
          r.projectName,
          r.itemCode,
          r.itemName,
          r.categoryName,
          r.variantId || '-',
          r.variantSku || '-',
          r.brand || '-',
          r.size || '-',
          r.color || '-',
          r.sleeveType || '-',
          r.modelSpec || '-',
          r.unit,
          roundQty(r.openingQty),
          roundQty(r.inwardQty),
          roundQty(r.transferInQty || 0),
          roundQty(r.outwardQty),
          roundQty(r.transferOutQty || 0),
          roundQty(r.inTransitOutQty || 0),
          roundQty(r.inTransitInQty || 0),
          roundQty(r.closingStock),
          r.status,
        ]),
        numericColIndices: sumColIndices,
        sumColIndices,
      };
    }

    case 'item-size-stock': {
      const data = buildItemSizeStockSummary(db, filter);
      const columns = isProjectScoped
        ? [
            'Item',
            'Size',
            'Variant Count',
            'Opening Qty',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Out',
            'In-Transit In',
            'Available Stock',
          ]
        : [
            'Item',
            'Size',
            'Variant Count',
            'Opening Qty',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Qty',
            'Available Stock',
          ];
      const rows = data.map((r) =>
        isProjectScoped
          ? [
              r.itemName || '-',
              r.size || 'Unspecified',
              r.variantCount,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.inTransitInQty || 0),
              roundQty(r.closingStock),
            ]
          : [
              r.itemName || '-',
              r.size || 'Unspecified',
              r.variantCount,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.closingStock),
            ],
      );
      const numericColIndices = isProjectScoped
        ? [2, 3, 4, 5, 6, 7, 8, 9, 10]
        : [2, 3, 4, 5, 6, 7, 8, 9];
      return {
        key: reportKey,
        title: 'Item-wise Size Stock',
        columns,
        rows,
        numericColIndices,
        sumColIndices: numericColIndices,
      };
    }

    case 'brand-stock': {
      const data = buildBrandStockSummary(db, filter);
      const columns = isProjectScoped
        ? [
            'Brand',
            'Variant Count',
            'Opening Qty',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Out',
            'In-Transit In',
            'Available Stock',
          ]
        : [
            'Brand',
            'Variant Count',
            'Opening Qty',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Qty',
            'Available Stock',
          ];
      const rows = data.map((r) =>
        isProjectScoped
          ? [
              r.brand || 'Unbranded',
              r.variantCount,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.inTransitInQty || 0),
              roundQty(r.closingStock),
            ]
          : [
              r.brand || 'Unbranded',
              r.variantCount,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.closingStock),
            ],
      );
      const numericColIndices = isProjectScoped
        ? [1, 2, 3, 4, 5, 6, 7, 8, 9]
        : [1, 2, 3, 4, 5, 6, 7, 8];
      return {
        key: reportKey,
        title: 'Brand-wise Stock',
        columns,
        rows,
        numericColIndices,
        sumColIndices: numericColIndices,
      };
    }

    case 'color-stock': {
      const data = buildColorStockSummary(db, filter);
      const columns = isProjectScoped
        ? [
            'Color',
            'Variant Count',
            'Opening Qty',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Out',
            'In-Transit In',
            'Available Stock',
          ]
        : [
            'Color',
            'Variant Count',
            'Opening Qty',
            'Regular Inward',
            'Transfer In',
            'Regular Outward',
            'Transfer Out',
            'In-Transit Qty',
            'Available Stock',
          ];
      const rows = data.map((r) =>
        isProjectScoped
          ? [
              r.color || 'Unspecified',
              r.variantCount,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.inTransitInQty || 0),
              roundQty(r.closingStock),
            ]
          : [
              r.color || 'Unspecified',
              r.variantCount,
              roundQty(r.openingQty),
              roundQty(r.inwardQty),
              roundQty(r.transferInQty || 0),
              roundQty(r.outwardQty),
              roundQty(r.transferOutQty || 0),
              roundQty(r.inTransitOutQty || 0),
              roundQty(r.closingStock),
            ],
      );
      const numericColIndices = isProjectScoped
        ? [1, 2, 3, 4, 5, 6, 7, 8, 9]
        : [1, 2, 3, 4, 5, 6, 7, 8];
      return {
        key: reportKey,
        title: 'Color-wise Stock',
        columns,
        rows,
        numericColIndices,
        sumColIndices: numericColIndices,
      };
    }

    case 'variant-grn': {
      const grnRows = scopedInwards
        .filter((r) => {
          if (projectId && r.projectId !== projectId) return false;
          if (categoryName && r.categoryName !== categoryName) return false;
          if (itemId && r.itemId !== itemId) return false;
          if (!inDateRange(r.grnDate, dateFrom, dateTo)) return false;
          return matchesVariantAttrs(r.variantId, variantById, brand, size, color);
        })
        .map((r): Array<string | number> => {
          const v = r.variantId ? variantById.get(r.variantId) : undefined;
          return [
            r.grnNo,
            r.grnDate,
            'Regular GRN',
            r.poNo || '-',
            resolveProj(r.projectId, r.projectName),
            r.vendorName || '-',
            r.itemName,
            r.variantId || '-',
            v?.variantSku || r.variantSku || r.variantId || '-',
            v ? getVariantDisplayLabel(v) : r.variantId || 'Historical / Unspecified',
            r.orderedQuantity ?? '-',
            roundQty(r.receivedQuantity),
            roundQty(getEffectiveInwardAcceptedQty(r)),
            roundQty(getEffectiveInwardRejectedQty(r)),
            r.postingStatus,
          ];
        });

      const transferRows: Array<Array<string | number>> = [];
      if (includeTransferIn) {
        for (const t of transfers) {
          if (getTransferHistoricalState(t, dateTo) !== 'received') continue;
          if (projectId && t.destinationProjectId !== projectId) continue;
          if (!matchesDstLoc(t)) continue;
          if (categoryName && t.categoryName !== categoryName) continue;
          if (itemId && t.itemId !== itemId) continue;
          const rDate = t.receivedDate || t.dispatchDate || t.transferDate;
          if (!inDateRange(rDate, dateFrom, dateTo)) continue;
          if (!matchesVariantAttrs(t.variantId, variantById, brand, size, color)) continue;
          const v = t.variantId ? variantById.get(t.variantId) : undefined;
          transferRows.push([
            t.transferNumber,
            rDate,
            'Transfer In',
            t.relatedIssueNumber || '-',
            resolveProj(t.destinationProjectId, t.destinationProjectName),
            resolveProj(t.sourceProjectId, t.sourceProjectName),
            t.itemName,
            t.variantId || '-',
            v?.variantSku || t.variantSku || t.variantId || '-',
            v ? getVariantDisplayLabel(v) : t.variantId || 'Historical / Unspecified',
            '-',
            roundQty(t.transferQuantity),
            roundQty(t.transferQuantity),
            0,
            getTransferEffectiveStatusAsOf(t, dateTo),
          ]);
        }
      }
      const rows = [...grnRows, ...transferRows].sort((a, b) =>
        String(b[1]).localeCompare(String(a[1])),
      );
      return {
        key: reportKey,
        title: 'Variant-wise GRN Report',
        columns: [
          'GRN / Ref No',
          'Date',
          'Source Type',
          'PO / Related Issue',
          'Project',
          'Vendor / Source Project',
          'Item',
          'Variant ID',
          'Variant SKU',
          'Attributes',
          'Ordered Qty',
          'Received Qty',
          'Accepted Qty',
          'Rejected Qty',
          'Status',
        ],
        rows,
        numericColIndices: [10, 11, 12, 13],
        sumColIndices: [11, 12, 13],
        defaultSortCol: 1,
        defaultSortAsc: false,
      };
    }

    case 'variant-dispatch': {
      const rows = scopedOutwards
        .filter((r) => {
          if (projectId && r.projectId !== projectId) return false;
          if (categoryName && r.categoryName !== categoryName) return false;
          if (itemId && r.itemId !== itemId) return false;
          if (!inDateRange(r.dispatchDate || r.requisitionDate, dateFrom, dateTo)) return false;
          return matchesVariantAttrs(r.variantId, variantById, brand, size, color);
        })
        .map((r): Array<string | number> => {
          const v = r.variantId ? variantById.get(r.variantId) : undefined;
          const linked = formatLinkedTransfersForIssue(r.issueNumber, linkedByIssue, dateTo);
          return [
            r.issueNumber,
            r.requisitionDate,
            r.dispatchDate || '-',
            resolveProj(r.projectId, r.projectName),
            r.employeeName,
            r.itemName,
            r.variantId || '-',
            v?.variantSku || r.variantSku || r.variantId || '-',
            v ? getVariantDisplayLabel(v) : r.variantId || 'Historical / Unspecified',
            roundQty(r.requiredQuantity),
            roundQty(r.issuedQuantity),
            linked.numbers,
            linked.summary,
            r.approvalStatus,
            r.dispatchStatus,
          ];
        });
      return {
        key: reportKey,
        title: 'Variant-wise Dispatch Report',
        subtitleNote:
          'Issued Qty reflects regular variant dispatches only; linked transfers are listed separately without double-counting.',
        columns: [
          'Issue No',
          'Req Date',
          'Dispatch Date',
          'Project',
          'Employee',
          'Item',
          'Variant ID',
          'Variant SKU',
          'Attributes',
          'Required Qty',
          'Issued Qty',
          'Linked Transfer(s)',
          'Transfer Status',
          'Approval',
          'Dispatch',
        ],
        rows,
        numericColIndices: [9, 10],
        sumColIndices: [9, 10],
      };
    }

    case 'size-distribution': {
      const data = buildSizeDistributionSummary(db, filter);
      return {
        key: reportKey,
        title: 'Size-wise Distribution Report',
        subtitleNote: 'Regular outward material dispatches grouped by size.',
        columns: [
          'Project',
          'Item Name',
          'Size',
          'Brand',
          'Color',
          'Dispatches',
          'Total Issued Qty',
          'Unit',
        ],
        rows: data.map((r) => {
          const pid = projectIdByName.get(r.projectName.trim().toLowerCase());
          return [
            pid ? formatProjectLabel(pid, r.projectName) : r.projectName,
            r.itemName,
            r.size,
            r.brand,
            r.color,
            r.dispatchCount,
            roundQty(r.totalIssuedQty),
            r.unit,
          ];
        }),
        numericColIndices: [5, 6],
        sumColIndices: [5, 6],
      };
    }

    case 'low-stock-variant': {
      const data = buildProjectItemStockLedger(db, filter).filter((r) => r.status !== 'Healthy');
      const sumColIndices = [11, 12, 13, 14, 15];
      return {
        key: reportKey,
        title: 'Low Stock / Reorder by Variant',
        columns: [
          'Project ID',
          'Project Name',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'Brand',
          'Size',
          'Color',
          'Unit',
          'Transfer In',
          'Transfer Out',
          'In-Transit Out',
          'In-Transit In',
          'Available Stock',
          'Min Level',
          'Reorder Level',
          'Status',
        ],
        rows: data.map((r) => [
          r.projectId,
          r.projectName,
          r.itemCode,
          r.itemName,
          r.categoryName,
          r.variantId || '-',
          r.variantSku || r.variantId || '-',
          r.brand || '-',
          r.size || '-',
          r.color || '-',
          r.unit,
          roundQty(r.transferInQty || 0),
          roundQty(r.transferOutQty || 0),
          roundQty(r.inTransitOutQty || 0),
          roundQty(r.inTransitInQty || 0),
          roundQty(r.closingStock),
          r.minStockLevel,
          r.reorderLevel,
          r.status,
        ]),
        numericColIndices: [11, 12, 13, 14, 15, 16, 17],
        sumColIndices,
      };
    }

    case 'project-transfers': {
      const data = buildProjectTransferReport(
        transfers,
        {
          projectId: projectId || undefined,
          locationId: locationId || undefined,
          locations: db.locations,
          categoryName: categoryName || undefined,
          itemId: itemId || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        },
        projectNameById,
      );
      const sumColIndices = [2, 3, 4, 5, 6, 7, 8];
      return {
        key: reportKey,
        title: 'Project-wise Stock Transfer Report',
        columns: [
          'Project ID',
          'Project Name',
          'Outbound Count',
          'Transfer Out Qty',
          'In-Transit Out Qty',
          'Inbound Count',
          'Transfer In Qty',
          'In-Transit In Qty',
          'Net Transfer Qty',
        ],
        rows: data.map((r) => [
          r.projectId,
          r.projectName,
          r.outboundCount,
          roundQty(r.transferOutQty),
          roundQty(r.inTransitOutQty),
          r.inboundCount,
          roundQty(r.transferInQty),
          roundQty(r.inTransitInQty),
          roundQty(r.netTransferQty),
        ]),
        numericColIndices: sumColIndices,
        sumColIndices,
      };
    }

    case 'source-transfers': {
      const data = buildSourceTransferReport(transfers, {
        projectId: projectId || undefined,
        locationId: locationId || undefined,
        locations: db.locations,
        categoryName: categoryName || undefined,
        itemId: itemId || undefined,
        status: transferStatus || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      return {
        key: reportKey,
        title: 'Source Project Transfer Report',
        columns: [
          'Transfer Number',
          'Original Issue No',
          'Transfer Date',
          'Source Project',
          'Destination Project',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'Transfer Qty',
          'Unit',
          'Dispatched By',
          'Dispatch Date',
          'Received Date',
          'Status',
          'Remarks',
        ],
        rows: data.map((t) => {
          const eff = getTransferEffectiveStatusAsOf(t, dateTo);
          return [
            t.transferNumber,
            t.relatedIssueNumber || '-',
            t.transferDate || '-',
            resolveProj(t.sourceProjectId, t.sourceProjectName),
            resolveProj(t.destinationProjectId, t.destinationProjectName),
            t.itemCode,
            t.itemName,
            t.categoryName || '-',
            t.variantId || '-',
            t.variantSku || '-',
            roundQty(t.transferQuantity),
            t.unit,
            t.dispatchedBy || '-',
            t.dispatchDate || '-',
            eff === 'Received / Completed' ? t.receivedDate || '-' : '-',
            eff,
            t.remarks || '-',
          ];
        }),
        numericColIndices: [10],
        sumColIndices: [10],
      };
    }

    case 'destination-receipts': {
      const data = buildDestinationReceiptReport(transfers, {
        projectId: projectId || undefined,
        locationId: locationId || undefined,
        locations: db.locations,
        categoryName: categoryName || undefined,
        itemId: itemId || undefined,
        status: transferStatus || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      return {
        key: reportKey,
        title: 'Destination Project Receipt Report',
        columns: [
          'Transfer Number',
          'Original Issue No',
          'Transfer Date',
          'Destination Project',
          'Source Project',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'Transfer Qty',
          'Unit',
          'Dispatch Date',
          'Received By',
          'Received Date',
          'Status',
          'Remarks',
        ],
        rows: data.map((t) => {
          const eff = getTransferEffectiveStatusAsOf(t, dateTo);
          return [
            t.transferNumber,
            t.relatedIssueNumber || '-',
            t.transferDate || '-',
            resolveProj(t.destinationProjectId, t.destinationProjectName),
            resolveProj(t.sourceProjectId, t.sourceProjectName),
            t.itemCode,
            t.itemName,
            t.categoryName || '-',
            t.variantId || '-',
            t.variantSku || '-',
            roundQty(t.transferQuantity),
            t.unit,
            t.dispatchDate || '-',
            eff === 'Received / Completed' ? t.receivedBy || '-' : '-',
            eff === 'Received / Completed' ? t.receivedDate || '-' : '-',
            eff,
            t.remarks || '-',
          ];
        }),
        numericColIndices: [10],
        sumColIndices: [10],
      };
    }

    case 'pending-transfers': {
      const data = buildPendingTransfersReport(transfers, {
        projectId: projectId || undefined,
        locationId: locationId || undefined,
        locations: db.locations,
        categoryName: categoryName || undefined,
        itemId: itemId || undefined,
        status: transferStatus || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      return {
        key: reportKey,
        title: 'Pending Transfers Report',
        columns: [
          'Transfer Number',
          'Original Issue No',
          'Transfer Date',
          'Source Project',
          'Destination Project',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'Source Avail Qty',
          'Transfer Qty',
          'Unit',
          'Status',
          'Created By',
          'Remarks',
        ],
        rows: data.map((t) => [
          t.transferNumber,
          t.relatedIssueNumber || '-',
          t.transferDate || '-',
          resolveProj(t.sourceProjectId, t.sourceProjectName),
          resolveProj(t.destinationProjectId, t.destinationProjectName),
          t.itemCode,
          t.itemName,
          t.categoryName || '-',
          t.variantId || '-',
          t.variantSku || '-',
          roundQty(t.sourceAvailableQty),
          roundQty(t.transferQuantity),
          t.unit,
          normalizeTransferStatus(t.status),
          t.createdBy || '-',
          t.remarks || '-',
        ]),
        numericColIndices: [10, 11],
        sumColIndices: [11],
      };
    }

    case 'in-transit-stock': {
      const data = buildInTransitStockReport(
        transfers,
        {
          projectId: projectId || undefined,
          locationId: locationId || undefined,
          locations: db.locations,
          categoryName: categoryName || undefined,
          itemId: itemId || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        },
        asOfDate,
      );
      return {
        key: reportKey,
        title: 'In-Transit Stock Report',
        subtitleNote: dateTo
          ? `Showing stock dispatched on or before ${dateTo} and not yet received as of ${dateTo}.`
          : 'Dispatched transfers awaiting receipt confirmation. Excluded from available stock in both projects.',
        columns: [
          'Transfer Number',
          'Original Issue No',
          'Transfer Date',
          'Dispatch Date',
          'Days in Transit',
          'Source Project',
          'Destination Project',
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'In-Transit Qty',
          'Unit',
          'Status',
          'Dispatched By',
          'Expected Receiver',
          'Remarks',
        ],
        rows: data.map((t) => [
          t.transferNumber,
          t.relatedIssueNumber || '-',
          t.transferDate || '-',
          t.dispatchDate || '-',
          t.daysInTransit,
          resolveProj(t.sourceProjectId, t.sourceProjectName),
          resolveProj(t.destinationProjectId, t.destinationProjectName),
          t.itemCode,
          t.itemName,
          t.categoryName || '-',
          t.variantId || '-',
          t.variantSku || '-',
          roundQty(t.transferQuantity),
          t.unit,
          'Dispatched / In Transit',
          t.dispatchedBy || '-',
          t.receivedBy || '-',
          t.remarks || '-',
        ]),
        numericColIndices: [4, 12],
        sumColIndices: [12],
      };
    }

    case 'item-variant-transfer-history': {
      const data = buildItemVariantTransferHistory(transfers, {
        projectId: projectId || undefined,
        locationId: locationId || undefined,
        locations: db.locations,
        categoryName: categoryName || undefined,
        itemId: itemId || undefined,
        status: transferStatus || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      return {
        key: reportKey,
        title: 'Item and Variant-wise Transfer History',
        columns: [
          'Item Code',
          'Item Name',
          'Category',
          'Variant ID',
          'Variant SKU',
          'Transfer Number',
          'Original Issue No',
          'Transfer Date',
          'Source Project',
          'Destination Project',
          'Transfer Qty',
          'Unit',
          'Status',
          'Dispatch Date',
          'Received Date',
          'Dispatched By',
          'Received By',
        ],
        rows: data.map((t) => {
          const eff = getTransferEffectiveStatusAsOf(t, dateTo);
          return [
            t.itemCode,
            t.itemName,
            t.categoryName || '-',
            t.variantId || '-',
            t.variantSku || '-',
            t.transferNumber,
            t.relatedIssueNumber || '-',
            t.transferDate || '-',
            resolveProj(t.sourceProjectId, t.sourceProjectName),
            resolveProj(t.destinationProjectId, t.destinationProjectName),
            roundQty(t.transferQuantity),
            t.unit,
            eff,
            t.dispatchDate || '-',
            eff === 'Received / Completed' ? t.receivedDate || '-' : '-',
            t.dispatchedBy || '-',
            eff === 'Received / Completed' ? t.receivedBy || '-' : '-',
          ];
        }),
        numericColIndices: [10],
        sumColIndices: [10],
      };
    }

    case 'location-stock': {
      const rawLedger = buildProjectLocationItemStockLedger(db, {
        projectId: projectId || undefined,
        locationId: locationId || undefined,
        categoryName: categoryName || undefined,
        itemId: itemId || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      const data =
        brand || size || color
          ? rawLedger.filter((r) => matchesVariantAttrs(r.variantId, variantById, brand, size, color))
          : rawLedger;
      const sumColIndices = [8, 9, 10, 11, 12, 13, 14, 15];
      return {
        key: reportKey,
        title: 'Location-wise Stock Balance Report',
        subtitleNote:
          'Balances computed per Project + Location + Item + Variant. Historical entries without a recorded location appear under Unspecified Location (Historical).',
        columns: [
          'Project ID',
          'Project Name',
          'Location Code',
          'Location Name',
          'Item Code',
          'Item Name',
          'Category',
          'Variant SKU',
          'Opening',
          'Inward',
          'Transfer In',
          'Transfer Out',
          'In-Transit Out',
          'In-Transit In',
          'Outward',
          'Closing Stock',
          'Unit',
          'Status',
        ],
        rows: data.map((r) => [
          r.projectId,
          r.projectName,
          r.locationCode || '-',
          r.locationName,
          r.itemCode,
          r.itemName,
          r.categoryName || '-',
          r.variantSku || r.variantId || '-',
          roundQty(r.openingQty),
          roundQty(r.inwardQty),
          roundQty(r.transferInQty),
          roundQty(r.transferOutQty),
          roundQty(r.inTransitOutQty),
          roundQty(r.inTransitInQty),
          roundQty(r.outwardQty),
          roundQty(r.closingStock),
          r.unit,
          r.status,
        ]),
        numericColIndices: sumColIndices,
        sumColIndices,
        defaultSortCol: 3,
        defaultSortAsc: true,
      };
    }
  }
}

/**
 * Consolidates Project-wise stock summary for a single selected item (by Item ID / Item Code),
 * respecting Financial Year, Date Range, Project, Location, Category, Variant attributes,
 * and Status filters without duplicating projects or double-counting inter-project transfers.
 */
export function buildItemProjectStockSummary(
  db: ReportDbSlice,
  target: StockSummaryItemRef,
  options: ReportFilterOptions = {},
): ItemProjectStockSummaryResult {
  const {
    financialYear,
    dateFrom: rawDateFrom,
    dateTo: rawDateTo,
    projectId,
    locationId,
    categoryName,
    brand,
    size,
    color,
    stockStatus,
  } = options;

  const fyRange = getFinancialYearDateRange(financialYear);
  const cleanFrom = String(rawDateFrom || '').trim() || undefined;
  const cleanTo = String(rawDateTo || '').trim() || undefined;
  const dateFrom = fyRange
    ? cleanFrom && cleanFrom > fyRange.dateFrom
      ? cleanFrom
      : fyRange.dateFrom
    : cleanFrom;
  const dateTo = fyRange
    ? cleanTo && cleanTo < fyRange.dateTo
      ? cleanTo
      : fyRange.dateTo
    : cleanTo;

  const masterItem =
    (target.itemId ? db.items.find((it) => it.itemId === target.itemId) : undefined) ||
    db.items.find(
      (it) =>
        it.itemCode === target.itemCode &&
        (!target.categoryName || it.categoryName === target.categoryName),
    );
  const minStockLevel = Math.max(0, Number(masterItem?.minStockLevel) || 0);
  const unit = masterItem?.unit || '';

  const ledger = buildProjectItemStockLedger(db, {
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    projectId: projectId || undefined,
    locationId: locationId || undefined,
    categoryName: categoryName || undefined,
    itemId: target.itemId || masterItem?.itemId || undefined,
    brand: brand || undefined,
    size: size || undefined,
    color: color || undefined,
  });

  const projectMap = new Map<string, string>();
  for (const proj of db.projects) {
    projectMap.set(proj.projectId, proj.projectName);
  }
  const variantById = new Map((db.variants || []).map((v) => [v.variantId, v]));

  const byProject = new Map<
    string,
    {
      projectId: string;
      projectName: string;
      openingQty: number;
      inwardQty: number;
      outwardQty: number;
      variants: Map<
        string,
        {
          variantId: string;
          variantSku: string;
          variantLabel: string;
          openingQty: number;
          inwardQty: number;
          outwardQty: number;
        }
      >;
    }
  >();

  for (const r of ledger) {
    if (target.itemId) {
      if (r.itemId !== target.itemId) continue;
    } else if (target.itemCode && r.itemCode !== target.itemCode) {
      continue;
    }

    const pid = String(r.projectId || '').trim() || 'UNASSIGNED';
    let entry = byProject.get(pid);
    if (!entry) {
      entry = {
        projectId: pid,
        projectName: projectMap.get(pid) || r.projectName || pid,
        openingQty: 0,
        inwardQty: 0,
        outwardQty: 0,
        variants: new Map(),
      };
      byProject.set(pid, entry);
    }
    const open = Number(r.openingQty) || 0;
    const inQty = (Number(r.inwardQty) || 0) + (Number(r.transferInQty) || 0);
    const outQty = (Number(r.outwardQty) || 0) + (Number(r.transferOutQty) || 0);
    entry.openingQty += open;
    entry.inwardQty += inQty;
    entry.outwardQty += outQty;

    const rawVarId = String(r.variantId || '').trim();
    const rawVarSku = String(r.variantSku || '').trim();
    const cleanVarId = rawVarId && rawVarId !== '-' ? rawVarId : '';
    const cleanVarSku = rawVarSku && rawVarSku !== '-' ? rawVarSku : '';
    const vObj = cleanVarId ? variantById.get(cleanVarId) : undefined;
    const variantLabel = vObj
      ? getVariantDisplayLabel(vObj) || cleanVarSku || 'N/A'
      : cleanVarSku || cleanVarId || 'N/A';
    const varKey = cleanVarId || cleanVarSku || 'NONE';

    let vEntry = entry.variants.get(varKey);
    if (!vEntry) {
      vEntry = {
        variantId: cleanVarId || '-',
        variantSku: vObj?.variantSku || cleanVarSku || '-',
        variantLabel: variantLabel || 'N/A',
        openingQty: 0,
        inwardQty: 0,
        outwardQty: 0,
      };
      entry.variants.set(varKey, vEntry);
    }
    vEntry.openingQty += open;
    vEntry.inwardQty += inQty;
    vEntry.outwardQty += outQty;
  }

  const normalizedStatusFilter = String(stockStatus || '').trim();
  const unsorted: ItemProjectStockRow[] = [];
  for (const entry of byProject.values()) {
    const opening = roundQty(entry.openingQty);
    const inward = roundQty(entry.inwardQty);
    const outward = roundQty(entry.outwardQty);
    // Exclude projects with zero opening stock and no inward/outward/transfer activity
    if (opening === 0 && inward === 0 && outward === 0) continue;
    const availableStock = roundQty(opening + inward - outward);
    const status = getStockSummaryStatus(availableStock, minStockLevel);
    if (normalizedStatusFilter && status !== normalizedStatusFilter) continue;

    const variantList: ItemProjectVariantSummary[] = Array.from(entry.variants.values())
      .map((v) => {
        const vOpen = roundQty(v.openingQty);
        const vIn = roundQty(v.inwardQty);
        const vOut = roundQty(v.outwardQty);
        return {
          variantId: v.variantId,
          variantSku: v.variantSku,
          variantLabel: v.variantLabel,
          openingQty: vOpen,
          inwardQty: vIn,
          outwardQty: vOut,
          availableStock: roundQty(vOpen + vIn - vOut),
        };
      })
      .filter((v) => v.openingQty !== 0 || v.inwardQty !== 0 || v.outwardQty !== 0)
      .sort((a, b) => a.variantLabel.localeCompare(b.variantLabel));

    const meaningfulVariants = variantList.filter(
      (v) => v.variantLabel && v.variantLabel !== 'N/A' && v.variantLabel !== '—',
    );
    const variantSummaryText =
      meaningfulVariants.length === 0
        ? 'N/A'
        : meaningfulVariants.length === 1
          ? meaningfulVariants[0].variantLabel
          : meaningfulVariants
              .map((v) => `${v.variantLabel} (${v.availableStock})`)
              .join(', ');

    unsorted.push({
      slNo: 0,
      projectId: entry.projectId,
      projectName: entry.projectName,
      variant: variantSummaryText,
      variants: variantList,
      openingQty: opening,
      inwardQty: inward,
      outwardQty: outward,
      availableStock,
      status,
    });
  }

  unsorted.sort(
    (a, b) => a.projectName.localeCompare(b.projectName) || a.projectId.localeCompare(b.projectId),
  );

  let totalOpen = 0;
  let totalIn = 0;
  let totalOut = 0;
  let totalAvail = 0;
  const rows = unsorted.map((r, idx) => {
    totalOpen += r.openingQty;
    totalIn += r.inwardQty;
    totalOut += r.outwardQty;
    totalAvail += r.availableStock;
    return { ...r, slNo: idx + 1 };
  });

  return {
    itemId: masterItem?.itemId || target.itemId,
    itemCode: masterItem?.itemCode || target.itemCode,
    itemName: masterItem?.itemName || target.itemName,
    categoryName: masterItem?.categoryName || target.categoryName,
    unit,
    minStockLevel,
    columns: [
      'Sl. No.',
      'Project ID',
      'Project Name',
      'Opening Stock',
      'Inward Qty',
      'Outward Qty',
      'Available Stock',
      'Status',
    ],
    rows,
    grandTotal: {
      openingQty: roundQty(totalOpen),
      inwardQty: roundQty(totalIn),
      outwardQty: roundQty(totalOut),
      availableStock: roundQty(totalAvail),
    },
  };
}

/**
 * Builds an item-wise and variant-wise stock summary for a single selected project.
 * When `target.itemId` (or `options.itemId` / `target.itemCode`) is provided, results are
 * strictly scoped to that single item and ONLY variants belonging to that item ID.
 * Every distinct variant appears on its own row and is NEVER combined into a single
 * stock quantity. Reconciles strictly with buildProjectItemStockLedger and the main Stock Summary Report.
 */
export function buildProjectItemVariantStockSummary(
  db: ReportDbSlice,
  target: {
    projectId: string;
    projectName?: string;
    itemId?: string;
    itemCode?: string;
    itemName?: string;
  },
  options: ReportFilterOptions = {},
): ProjectItemVariantStockSummaryResult {
  const {
    financialYear,
    dateFrom: rawDateFrom,
    dateTo: rawDateTo,
    locationId,
    categoryName,
    brand,
    size,
    color,
    stockStatus,
  } = options;

  const fyRange = getFinancialYearDateRange(financialYear);
  const cleanFrom = String(rawDateFrom || '').trim() || undefined;
  const cleanTo = String(rawDateTo || '').trim() || undefined;
  const dateFrom = fyRange
    ? cleanFrom && cleanFrom > fyRange.dateFrom
      ? cleanFrom
      : fyRange.dateFrom
    : cleanFrom;
  const dateTo = fyRange
    ? cleanTo && cleanTo < fyRange.dateTo
      ? cleanTo
      : fyRange.dateTo
    : cleanTo;

  const targetProjectId = String(target.projectId || '').trim() || 'UNASSIGNED';
  const projectMap = new Map<string, string>();
  for (const proj of db.projects) {
    projectMap.set(proj.projectId, proj.projectName);
  }
  const resolvedProjectName =
    projectMap.get(targetProjectId) || target.projectName || targetProjectId;

  const itemById = new Map(db.items.map((it) => [it.itemId, it]));
  const itemByCodeCat = new Map(
    db.items.map((it) => [`${it.categoryName || ''}::${it.itemCode}`, it]),
  );
  const variantById = new Map((db.variants || []).map((v) => [v.variantId, v]));

  const requestedItemId = String(target.itemId || options.itemId || '').trim() || undefined;
  const requestedItemCode = String(target.itemCode || '').trim() || undefined;
  const scopedMasterItem =
    (requestedItemId ? itemById.get(requestedItemId) : undefined) ||
    (requestedItemCode
      ? db.items.find(
          (it) =>
            it.itemCode === requestedItemCode &&
            (!categoryName || it.categoryName === categoryName),
        )
      : undefined);
  const resolvedTargetItemId = scopedMasterItem?.itemId || requestedItemId;
  const resolvedTargetItemCode = scopedMasterItem?.itemCode || requestedItemCode;

  // Build strict set of variant IDs that genuinely belong to the selected item ID
  const hasVariantCatalog = (db.variants || []).length > 0;
  const allowedItemVariantIds = resolvedTargetItemId
    ? new Set(
        (db.variants || [])
          .filter((v) => v.itemId === resolvedTargetItemId)
          .map((v) => v.variantId),
      )
    : null;

  const ledger = buildProjectItemStockLedger(db, {
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    projectId: targetProjectId === 'UNASSIGNED' ? undefined : targetProjectId,
    locationId: locationId || undefined,
    categoryName: categoryName || undefined,
    itemId: resolvedTargetItemId || undefined,
    brand: brand || undefined,
    size: size || undefined,
    color: color || undefined,
  });

  const grouped = new Map<
    string,
    {
      itemId: string;
      itemCode: string;
      itemName: string;
      categoryName: string;
      variantId: string;
      variantSku: string;
      variant: string;
      unit: string;
      minStockLevel: number;
      openingQty: number;
      inwardQty: number;
      outwardQty: number;
    }
  >();

  for (const r of ledger) {
    const pid = String(r.projectId || '').trim() || 'UNASSIGNED';
    if (pid !== targetProjectId) continue;

    // Enforce cascading item filter so unrelated items are NEVER returned
    if (resolvedTargetItemId) {
      if (r.itemId !== resolvedTargetItemId) continue;
    } else if (resolvedTargetItemCode) {
      if (r.itemCode !== resolvedTargetItemCode) continue;
    }

    const rawVarId = String(r.variantId || '').trim();
    const rawVarSku = String(r.variantSku || '').trim();
    let cleanVarId = rawVarId && rawVarId !== '-' ? rawVarId : '';
    let cleanVarSku = rawVarSku && rawVarSku !== '-' ? rawVarSku : '';

    // Reject any variant record belonging to another item in the Variant Master
    if (cleanVarId && resolvedTargetItemId && hasVariantCatalog) {
      const candidateVar = variantById.get(cleanVarId);
      if (candidateVar && candidateVar.itemId && candidateVar.itemId !== resolvedTargetItemId) {
        cleanVarId = '';
        cleanVarSku = '';
      } else if (
        allowedItemVariantIds &&
        candidateVar &&
        !allowedItemVariantIds.has(cleanVarId)
      ) {
        cleanVarId = '';
        cleanVarSku = '';
      }
    }

    const vObj = cleanVarId ? variantById.get(cleanVarId) : undefined;
    const validVariantObj =
      vObj && (!resolvedTargetItemId || !vObj.itemId || vObj.itemId === resolvedTargetItemId)
        ? vObj
        : undefined;
    const variantLabel = validVariantObj
      ? getVariantDisplayLabel(validVariantObj) || cleanVarSku || 'N/A'
      : cleanVarSku || cleanVarId || 'N/A';

    const masterItem =
      (r.itemId ? itemById.get(r.itemId) : undefined) ||
      itemByCodeCat.get(`${r.categoryName || ''}::${r.itemCode || ''}`);

    const itemKey = String(r.itemId || masterItem?.itemId || r.itemCode || '-').trim();
    const varKey = cleanVarId || cleanVarSku || 'NONE';
    const key = `${itemKey}::${varKey}`;

    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        itemId: r.itemId || masterItem?.itemId || '',
        itemCode: r.itemCode || masterItem?.itemCode || '-',
        itemName: r.itemName || masterItem?.itemName || r.itemCode || '-',
        categoryName: String(r.categoryName || masterItem?.categoryName || '').trim() || 'Uncategorized',
        variantId: cleanVarId || '-',
        variantSku: validVariantObj?.variantSku || cleanVarSku || '-',
        variant: variantLabel || 'N/A',
        unit: masterItem?.unit || r.unit || '',
        minStockLevel: Math.max(
          0,
          Number(masterItem?.minStockLevel ?? r.minStockLevel) || 0,
        ),
        openingQty: 0,
        inwardQty: 0,
        outwardQty: 0,
      };
      grouped.set(key, entry);
    }

    entry.openingQty += Number(r.openingQty) || 0;
    entry.inwardQty += (Number(r.inwardQty) || 0) + (Number(r.transferInQty) || 0);
    entry.outwardQty += (Number(r.outwardQty) || 0) + (Number(r.transferOutQty) || 0);
  }

  const normalizedStatusFilter = String(stockStatus || '').trim();
  const rows: ProjectItemVariantStockRow[] = [];

  for (const entry of grouped.values()) {
    const opening = roundQty(entry.openingQty);
    const inward = roundQty(entry.inwardQty);
    const outward = roundQty(entry.outwardQty);
    if (opening === 0 && inward === 0 && outward === 0) continue;
    const availableStock = roundQty(opening + inward - outward);
    const status = getStockSummaryStatus(availableStock, entry.minStockLevel);
    if (normalizedStatusFilter && status !== normalizedStatusFilter) continue;

    rows.push({
      projectId: targetProjectId,
      projectName: resolvedProjectName,
      itemId: entry.itemId,
      itemCode: entry.itemCode,
      itemName: entry.itemName,
      categoryName: entry.categoryName,
      variantId: entry.variantId,
      variantSku: entry.variantSku,
      variant: entry.variant,
      openingQty: opening,
      inwardQty: inward,
      outwardQty: outward,
      availableStock,
      unit: entry.unit,
      minStockLevel: entry.minStockLevel,
      status,
    });
  }

  rows.sort(
    (a, b) =>
      a.itemName.localeCompare(b.itemName) ||
      a.variant.localeCompare(b.variant) ||
      a.itemCode.localeCompare(b.itemCode),
  );

  let totalOpen = 0;
  let totalIn = 0;
  let totalOut = 0;
  let totalAvail = 0;
  for (const r of rows) {
    totalOpen += r.openingQty;
    totalIn += r.inwardQty;
    totalOut += r.outwardQty;
    totalAvail += r.availableStock;
  }

  return {
    projectId: targetProjectId,
    projectName: resolvedProjectName,
    itemId: resolvedTargetItemId,
    itemCode: resolvedTargetItemCode,
    itemName: scopedMasterItem?.itemName || target.itemName,
    columns: [
      'Project Name',
      'Item Name',
      'Variant',
      'Opening Stock',
      'Total Inward',
      'Total Outward',
      'Available Stock',
      'Unit',
      'Status',
    ],
    rows,
    grandTotal: {
      openingQty: roundQty(totalOpen),
      inwardQty: roundQty(totalIn),
      outwardQty: roundQty(totalOut),
      availableStock: roundQty(totalAvail),
    },
  };
}


