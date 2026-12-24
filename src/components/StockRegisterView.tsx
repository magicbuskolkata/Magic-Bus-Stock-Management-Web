import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
  Search,
} from 'lucide-react';
import type { InterProjectTransferEntry, StockDatabase } from '../types/inventory';
import { exportTableToExcel, exportTableToPdf } from '../utils/excelAndPdf';
import {
  getTransferHistoricalState,
  normalizeTransferStatus,
} from '../utils/interProjectTransfer';
import { computeTotalsRow } from '../utils/reportBuilders';
import {
  UNSPECIFIED_LOCATION_FILTER,
  UNSPECIFIED_LOCATION_LABEL,
  buildLocationIndex,
  formatLocationLabel,
  matchesLocationFilter,
} from '../utils/locationHelpers';
import { buildProjectItemStockLedger, formatProjectLabel } from '../utils/stockEngine';
import { SearchableSelect } from './SearchableSelect';
import { TransferDetailModal } from './TransferDetailModal';

interface StockRegisterViewProps {
  db: StockDatabase;
  onOpenTransferTab?: (transferNumber: string) => void;
  onOpenOutwardIssue?: (issueNumber: string) => void;
}

type SortKey =
  | 'projectId'
  | 'projectName'
  | 'itemCode'
  | 'itemName'
  | 'variantId'
  | 'variantSku'
  | 'brand'
  | 'size'
  | 'color'
  | 'sleeveType'
  | 'modelSpec'
  | 'categoryName'
  | 'unit'
  | 'openingQty'
  | 'inwardQty'
  | 'outwardQty'
  | 'transferInQty'
  | 'transferOutQty'
  | 'inTransitOutQty'
  | 'inTransitInQty'
  | 'closingStock'
  | 'minStockLevel'
  | 'reorderLevel'
  | 'status';

function fmtQty(value: number | undefined): string {
  const num = Number(value) || 0;
  return num.toLocaleString('en-IN', { maximumFractionDigits: 4 });
}

export function StockRegisterView({
  db,
  onOpenTransferTab,
  onOpenOutwardIssue,
}: StockRegisterViewProps) {
  const [projectId, setProjectId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [itemId, setItemId] = useState('');
  const [brand, setBrand] = useState('');
  const [size, setSize] = useState('');
  const [color, setColor] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('projectName');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(1);
  const [expandedRowKeys, setExpandedRowKeys] = useState<Set<string>>(() => new Set());
  const [selectedTransfer, setSelectedTransfer] = useState<InterProjectTransferEntry | null>(null);
  const pageSize = 15;

  const projectNameById = useMemo(
    () => new Map(db.projects.map((p) => [p.projectId, p.projectName])),
    [db.projects],
  );
  const locationIndex = useMemo(() => buildLocationIndex(db.locations), [db.locations]);

  const attributeOptions = useMemo(() => {
    const brands = new Set<string>();
    const sizes = new Set<string>();
    const colors = new Set<string>();
    for (const v of db.variants || []) {
      if (v.brand?.trim()) brands.add(v.brand.trim());
      if (v.size?.trim()) sizes.add(v.size.trim());
      if (v.color?.trim()) colors.add(v.color.trim());
    }
    if (
      db.openingStock.some((r) => r.variantId === 'LEGACY-UNSPECIFIED') ||
      db.inwardsStock.some((r) => r.variantId === 'LEGACY-UNSPECIFIED') ||
      db.outwardsStock.some((r) => r.variantId === 'LEGACY-UNSPECIFIED') ||
      (db.interProjectTransfers || []).some((r) => r.variantId === 'LEGACY-UNSPECIFIED')
    ) {
      brands.add('Legacy');
    }
    return {
      brands: Array.from(brands).sort(),
      sizes: Array.from(sizes).sort(),
      colors: Array.from(colors).sort(),
    };
  }, [db.variants, db.openingStock, db.inwardsStock, db.outwardsStock, db.interProjectTransfers]);

  // Index stock-impacting transfers touching each (projectId, itemId, variantId) for direct drill-down
  const transfersByRowKey = useMemo(() => {
    const map = new Map<string, InterProjectTransferEntry[]>();
    const push = (key: string, tr: InterProjectTransferEntry) => {
      const list = map.get(key) || [];
      if (!list.some((x) => x.transferNumber === tr.transferNumber)) {
        list.push(tr);
        map.set(key, list);
      }
    };
    const sorted = [...(db.interProjectTransfers || [])].sort((a, b) =>
      String(b.dispatchDate || b.transferDate || '').localeCompare(
        String(a.dispatchDate || a.transferDate || ''),
      ),
    );
    for (const tr of sorted) {
      const status = normalizeTransferStatus(tr.status);
      if (status === 'Cancelled' || status === 'Rejected') continue;
      if (dateTo && getTransferHistoricalState(tr, dateTo) === 'none') {
        const tDate = (tr.transferDate || '').slice(0, 10);
        if (tDate && tDate > dateTo) continue;
        continue;
      }
      if (!dateTo && status !== 'Dispatched / In Transit' && status !== 'Received / Completed') {
        continue;
      }
      const vid = String(tr.variantId || '').trim();
      const srcMatches =
        !locationId ||
        matchesLocationFilter(
          { locationId: tr.sourceLocationId, locationName: tr.sourceLocationName },
          locationId,
          locationIndex,
        );
      const dstMatches =
        !locationId ||
        matchesLocationFilter(
          { locationId: tr.destinationLocationId, locationName: tr.destinationLocationName },
          locationId,
          locationIndex,
        );
      if (srcMatches) push(`${tr.sourceProjectId}::${tr.itemId}::${vid}`, tr);
      if (dstMatches) push(`${tr.destinationProjectId}::${tr.itemId}::${vid}`, tr);
    }
    return map;
  }, [db.interProjectTransfers, dateTo, locationId, locationIndex]);

  const ledger = useMemo(() => {
    const rows = buildProjectItemStockLedger(db, {
      projectId: projectId || undefined,
      locationId: locationId || undefined,
      categoryName: categoryName || undefined,
      itemId: itemId || undefined,
      brand: brand || undefined,
      size: size || undefined,
      color: color || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    });
    const q = search.trim().toLowerCase();
    const filtered = !q
      ? rows
      : rows.filter((r) => {
          const rowKey = `${r.projectId}::${r.itemId}::${String(r.variantId || '').trim()}`;
          const linkedNums = (transfersByRowKey.get(rowKey) || [])
            .map((t) => `${t.transferNumber} ${t.relatedIssueNumber || ''}`)
            .join(' ');
          return `${r.projectId} ${r.projectName} ${r.itemCode} ${r.itemName} ${r.variantId} ${r.variantSku} ${r.brand} ${r.size} ${r.color} ${r.sleeveType} ${r.modelSpec} ${r.categoryName} ${r.status} ${linkedNums}`
            .toLowerCase()
            .includes(q);
        });

    return [...filtered].sort((a, b) => {
      const av = a[sortKey] ?? (sortKey.endsWith('Qty') ? 0 : '');
      const bv = b[sortKey] ?? (sortKey.endsWith('Qty') ? 0 : '');
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return sortAsc ? cmp : -cmp;
    });
  }, [
    db,
    projectId,
    locationId,
    categoryName,
    itemId,
    brand,
    size,
    color,
    dateFrom,
    dateTo,
    search,
    sortKey,
    sortAsc,
    transfersByRowKey,
  ]);

  const summaryTotals = useMemo(() => {
    let opening = 0;
    let inward = 0;
    let transferIn = 0;
    let outward = 0;
    let transferOut = 0;
    let inTransitOut = 0;
    let inTransitIn = 0;
    let available = 0;
    for (const r of ledger) {
      opening += r.openingQty;
      inward += r.inwardQty;
      transferIn += r.transferInQty || 0;
      outward += r.outwardQty;
      transferOut += r.transferOutQty || 0;
      inTransitOut += r.inTransitOutQty || 0;
      inTransitIn += r.inTransitInQty || 0;
      available += r.closingStock;
    }
    return { opening, inward, transferIn, outward, transferOut, inTransitOut, inTransitIn, available };
  }, [ledger]);

  const totalPages = Math.max(1, Math.ceil(ledger.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = ledger.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((p) => !p);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
    setPage(1);
  };

  const toggleExpandedTransfers = (rowKey: string) => {
    setExpandedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const exportColumns = [
    'Project ID',
    'Project Name',
    'Item Code',
    'Item Name',
    'Variant ID',
    'Variant SKU',
    'Brand',
    'Size',
    'Color',
    'Sleeve',
    'Model / Spec',
    'Category',
    'Unit',
    'Opening Stock',
    'Regular Inward Qty',
    'Transfer In Qty',
    'Regular Outward Qty',
    'Transfer Out Qty',
    'In-Transit Out Qty',
    'In-Transit In Qty',
    'Available Stock',
    'Min Stock Level',
    'Reorder Level',
    'Stock Status',
    'Linked Transfer(s)',
  ];

  const exportRows = useMemo(
    () =>
      ledger.map((r): Array<string | number> => {
        const rowKey = `${r.projectId}::${r.itemId}::${String(r.variantId || '').trim()}`;
        const linked = (transfersByRowKey.get(rowKey) || []).map((t) => t.transferNumber).join(', ');
        return [
          r.projectId,
          r.projectName,
          r.itemCode,
          r.itemName,
          r.variantId || '-',
          r.variantSku || '-',
          r.brand || '-',
          r.size || '-',
          r.color || '-',
          r.sleeveType || '-',
          r.modelSpec || '-',
          r.categoryName,
          r.unit,
          r.openingQty,
          r.inwardQty,
          r.transferInQty || 0,
          r.outwardQty,
          r.transferOutQty || 0,
          r.inTransitOutQty || 0,
          r.inTransitInQty || 0,
          r.closingStock,
          r.minStockLevel,
          r.reorderLevel,
          r.status,
          linked || '-',
        ];
      }),
    [ledger, transfersByRowKey],
  );

  const exportNumericCols = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
  const exportTotalsRow = useMemo(
    () => computeTotalsRow(exportColumns, exportRows, [13, 14, 15, 16, 17, 18, 19, 20]),
    [exportRows],
  );

  const selectedLocationLabel = (() => {
    if (!locationId) return '';
    if (locationId === UNSPECIFIED_LOCATION_FILTER) return UNSPECIFIED_LOCATION_LABEL;
    const matched =
      locationIndex.byId.get(locationId) ||
      locationIndex.byIdLower.get(locationId.trim().toLowerCase());
    return matched ? formatLocationLabel(matched) : locationId;
  })();
  const generatedDate = new Date().toISOString().slice(0, 10);
  const filterSubtitle = [
    `Generated on ${generatedDate}`,
    `Rows: ${ledger.length}`,
    dateFrom || dateTo ? `Period: ${dateFrom || 'Start'} to ${dateTo || 'Today'}` : '',
    projectId ? `Project: ${formatProjectLabel(projectId, projectNameById.get(projectId))}` : '',
    selectedLocationLabel ? `Location: ${selectedLocationLabel}` : '',
    categoryName ? `Category: ${categoryName}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="min-w-0 space-y-5">
      <div className="no-print flex flex-col gap-4 rounded-xl border border-[#D8E2EE] bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-[#0B2E59]">Project-wise Stock Register</h1>
            <p className="mt-0.5 text-xs text-[#5A6F87]">
              Live balances segregated strictly by Project ID + Item ID + Variant ID · {ledger.length}{' '}
              record(s)
              {dateTo ? ` · As of ${dateTo}` : ''}
              {!projectId && !locationId && summaryTotals.inTransitOut > 0
                ? ` · ${fmtQty(summaryTotals.inTransitOut)} unit(s) currently In Transit`
                : ''}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 lg:flex-nowrap">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-medium text-[#0F2942] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={() =>
                exportTableToExcel('MagicBus_Stock_Register', 'Stock Register', exportColumns, exportRows, {
                  totalsRow: exportTotalsRow,
                  numericColIndices: exportNumericCols,
                })
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-medium text-[#0F2942] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#15803D]" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={() =>
                exportTableToPdf(
                  'MagicBus_Stock_Register',
                  'Project-wise Stock Register',
                  filterSubtitle,
                  exportColumns,
                  exportRows,
                  { totalsRow: exportTotalsRow, numericColIndices: exportNumericCols },
                )
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label htmlFor="sr-proj" className="mb-1 block text-xs font-medium text-[#475569]">
              Project
            </label>
            <SearchableSelect
              id="sr-proj"
              ariaLabel="Project"
              size="compact"
              placeholder="All Projects"
              searchPlaceholder="Search project ID or name..."
              value={projectId}
              onChange={(val) => {
                setProjectId(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Projects' },
                ...db.projects.map((p) => ({
                  value: p.projectId,
                  label: formatProjectLabel(p.projectId, p.projectName),
                  keywords: `${p.projectId} ${p.projectName}`,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="sr-cat" className="mb-1 block text-xs font-medium text-[#475569]">
              Category
            </label>
            <SearchableSelect
              id="sr-cat"
              ariaLabel="Category"
              size="compact"
              placeholder="All Categories"
              searchPlaceholder="Search category..."
              value={categoryName}
              onChange={(val) => {
                setCategoryName(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Categories' },
                ...db.categories.map((c) => ({
                  value: c.categoryName,
                  label: c.categoryName,
                  keywords: c.categoryId,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="sr-item" className="mb-1 block text-xs font-medium text-[#475569]">
              Item
            </label>
            <SearchableSelect
              id="sr-item"
              ariaLabel="Item"
              size="compact"
              placeholder="All Items"
              searchPlaceholder="Search item code or name..."
              value={itemId}
              onChange={(val) => {
                setItemId(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Items' },
                ...db.items.map((it) => ({
                  value: it.itemId,
                  label: `${it.itemCode} — ${it.itemName}`,
                  sublabel: it.categoryName || undefined,
                  keywords: `${it.itemCode} ${it.itemName} ${it.itemId}`,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="sr-from" className="mb-1 block text-xs font-medium text-[#475569]">
              From Date
            </label>
            <input
              id="sr-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="h-9 w-full rounded-lg border border-[#CBD5E1] px-2.5 text-xs"
            />
          </div>
          <div>
            <label htmlFor="sr-to" className="mb-1 block text-xs font-medium text-[#475569]">
              To Date
            </label>
            <input
              id="sr-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="h-9 w-full rounded-lg border border-[#CBD5E1] px-2.5 text-xs"
            />
          </div>
          <div>
            <label htmlFor="sr-search" className="mb-1 block text-xs font-medium text-[#475569]">
              Search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                id="sr-search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Item, SKU, TRF #, brand, size..."
                className="h-9 w-full rounded-lg border border-[#CBD5E1] pl-8 pr-3 text-xs"
              />
            </div>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="sr-loc" className="mb-1 block text-xs font-medium text-[#475569]">
              Location
            </label>
            <SearchableSelect
              id="sr-loc"
              ariaLabel="Location"
              size="compact"
              placeholder="All Locations"
              searchPlaceholder="Search location..."
              value={locationId}
              onChange={(val) => {
                setLocationId(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Locations' },
                ...(db.locations || []).map((loc) => ({
                  value: loc.locationId,
                  label: `${formatLocationLabel(loc)}${loc.activeStatus === 'Inactive' ? ' (Inactive)' : ''}`,
                  keywords: `${loc.locationId} ${loc.locationCode || ''} ${loc.locationName}`,
                })),
                { value: UNSPECIFIED_LOCATION_FILTER, label: UNSPECIFIED_LOCATION_LABEL },
              ]}
            />
          </div>
          <div>
            <label htmlFor="sr-brand" className="mb-1 block text-xs font-medium text-[#475569]">
              Brand
            </label>
            <SearchableSelect
              id="sr-brand"
              ariaLabel="Brand"
              size="compact"
              placeholder="All Brands"
              searchPlaceholder="Search brand..."
              value={brand}
              onChange={(val) => {
                setBrand(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Brands' },
                ...attributeOptions.brands.map((b) => ({
                  value: b,
                  label: b,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="sr-size" className="mb-1 block text-xs font-medium text-[#475569]">
              Size
            </label>
            <SearchableSelect
              id="sr-size"
              ariaLabel="Size"
              size="compact"
              placeholder="All Sizes"
              searchPlaceholder="Search size..."
              value={size}
              onChange={(val) => {
                setSize(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Sizes' },
                ...attributeOptions.sizes.map((s) => ({
                  value: s,
                  label: s,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="sr-color" className="mb-1 block text-xs font-medium text-[#475569]">
              Color
            </label>
            <SearchableSelect
              id="sr-color"
              ariaLabel="Color"
              size="compact"
              menuAlign="right"
              placeholder="All Colors"
              searchPlaceholder="Search color..."
              value={color}
              onChange={(val) => {
                setColor(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Colors' },
                ...attributeOptions.colors.map((c) => ({
                  value: c,
                  label: c,
                })),
              ]}
            />
          </div>
        </div>
      </div>

      {/* Hairline-divided Filtered Reconciliation Strip */}
      <div
        data-testid="stock-register-summary"
        className="no-print grid grid-cols-2 divide-y divide-[#EFF3F8] rounded-xl border border-[#D8E2EE] bg-white sm:grid-cols-4 lg:grid-cols-7 lg:divide-x lg:divide-y-0"
      >
        <div className="px-3.5 py-2.5">
          <p className="text-[10px] font-medium text-[#5A6F87]">Opening</p>
          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#0B2E59]">
            {fmtQty(summaryTotals.opening)}
          </p>
        </div>
        <div className="px-3.5 py-2.5">
          <p className="text-[10px] font-medium text-[#5A6F87]">Regular Inward</p>
          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#12417A]">
            +{fmtQty(summaryTotals.inward)}
          </p>
        </div>
        <div className="px-3.5 py-2.5">
          <p className="text-[10px] font-medium text-[#5A6F87]">Transfer In</p>
          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#15803D]">
            +{fmtQty(summaryTotals.transferIn)}
          </p>
        </div>
        <div className="px-3.5 py-2.5">
          <p className="text-[10px] font-medium text-[#5A6F87]">Regular Outward</p>
          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#B45309]">
            −{fmtQty(summaryTotals.outward)}
          </p>
        </div>
        <div className="px-3.5 py-2.5">
          <p className="text-[10px] font-medium text-[#5A6F87]">Transfer Out</p>
          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#475569]">
            −{fmtQty(summaryTotals.transferOut)}
          </p>
        </div>
        <div className="px-3.5 py-2.5">
          <p className="text-[10px] font-medium text-[#4338CA]">In-Transit</p>
          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#312E81]">
            {projectId || locationId
              ? `${fmtQty(summaryTotals.inTransitOut)} out / ${fmtQty(summaryTotals.inTransitIn)} in`
              : fmtQty(summaryTotals.inTransitOut)}
          </p>
        </div>
        <div className="col-span-2 px-3.5 py-2.5 sm:col-span-2 lg:col-span-1">
          <p className="text-[10px] font-medium text-[#0B2E59]">Available On-Hand</p>
          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#0B2E59]">
            {fmtQty(summaryTotals.available)}
          </p>
        </div>
      </div>

      {/* On-Screen Paginated Table */}
      <section className="no-print rounded-xl border border-[#D8E2EE] bg-white p-5">
        <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-[#5A6F87]">
          <span>
            Showing {pageRows.length} of {ledger.length} balance row(s)
          </span>
          <span className="hidden sm:inline">Scroll horizontally to view all columns →</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-[#0B2E59] text-white">
                {(
                  [
                    ['projectId', 'Project ID', false],
                    ['projectName', 'Project Name', false],
                    ['itemCode', 'Item Code', false],
                    ['itemName', 'Item Name', false],
                    ['variantId', 'Variant ID', false],
                    ['variantSku', 'Variant SKU', false],
                    ['brand', 'Brand', false],
                    ['size', 'Size', false],
                    ['color', 'Color', false],
                    ['sleeveType', 'Sleeve', false],
                    ['modelSpec', 'Model / Spec', false],
                    ['categoryName', 'Category', false],
                    ['unit', 'Unit', false],
                    ['openingQty', 'Opening', true],
                    ['inwardQty', 'Inward', true],
                    ['transferInQty', 'Trf In', true],
                    ['outwardQty', 'Outward', true],
                    ['transferOutQty', 'Trf Out', true],
                    ['inTransitOutQty', 'In-Transit Out', true],
                    ['inTransitInQty', 'In-Transit In', true],
                    ['closingStock', 'Available', true],
                    ['minStockLevel', 'Min', true],
                    ['reorderLevel', 'Reorder', true],
                    ['status', 'Status', false],
                  ] as Array<[SortKey, string, boolean]>
                ).map(([key, label, numeric]) => (
                  <th
                    key={key}
                    className={`py-3 px-2 font-semibold whitespace-nowrap ${
                      numeric ? 'text-right' : 'text-left'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(key)}
                      className={`inline-flex items-center gap-1 hover:text-[#F5B800] ${
                        numeric ? 'justify-end' : ''
                      }`}
                    >
                      <span>{label}</span>
                      <ArrowUpDown className="h-3 w-3 shrink-0 opacity-80" />
                    </button>
                  </th>
                ))}
                <th className="py-3 px-2 font-semibold whitespace-nowrap text-left">Transfers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFF3F8]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={25} className="py-8 text-center text-[#5A6F87]">
                    No matching stock records found.
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const rowKey = `${row.projectId}::${row.itemId}::${String(row.variantId || '').trim()}`;
                  const linkedTransfers = transfersByRowKey.get(rowKey) || [];
                  const isExpanded = expandedRowKeys.has(rowKey);
                  const visibleTransfers = isExpanded
                    ? linkedTransfers
                    : linkedTransfers.slice(0, 2);
                  const hiddenCount = linkedTransfers.length - visibleTransfers.length;

                  return (
                    <tr
                      key={`${row.projectId}-${row.itemId}-${row.variantId || 'NONE'}`}
                      className="hover:bg-[#F8FAFC]"
                    >
                      <td className="py-2.5 pr-2 font-mono text-[#475569] whitespace-nowrap">
                        {row.projectId}
                      </td>
                      <td
                        className="max-w-[190px] truncate py-2.5 pr-2 text-[#0F2942]"
                        title={row.projectName}
                      >
                        {row.projectName}
                      </td>
                      <td className="py-2.5 pr-2 font-mono text-[#475569] whitespace-nowrap">
                        {row.itemCode}
                      </td>
                      <td className="py-2.5 pr-2 font-medium text-[#0B2E59] whitespace-nowrap">
                        {row.itemName}
                      </td>
                      <td className="py-2.5 pr-2 font-mono text-[11px] text-[#5A6F87] whitespace-nowrap">
                        {row.variantId || '—'}
                      </td>
                      <td className="py-2.5 pr-2 font-mono text-[11px] text-[#12417A] whitespace-nowrap">
                        {row.variantSku || <span className="text-slate-400">—</span>}
                      </td>
                      <td className="py-2.5 pr-2 text-[#475569] whitespace-nowrap">
                        {row.brand || '—'}
                      </td>
                      <td className="py-2.5 pr-2 text-[#475569] whitespace-nowrap">
                        {row.size || '—'}
                      </td>
                      <td className="py-2.5 pr-2 text-[#475569] whitespace-nowrap">
                        {row.color || '—'}
                      </td>
                      <td className="py-2.5 pr-2 text-[#475569] whitespace-nowrap">
                        {row.sleeveType || '—'}
                      </td>
                      <td
                        className="max-w-[150px] truncate py-2.5 pr-2 text-[#5A6F87]"
                        title={row.modelSpec || undefined}
                      >
                        {row.modelSpec || '—'}
                      </td>
                      <td className="py-2.5 pr-2 text-[#5A6F87] whitespace-nowrap">
                        {row.categoryName}
                      </td>
                      <td className="py-2.5 pr-2 text-[#5A6F87] whitespace-nowrap">{row.unit}</td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#475569] whitespace-nowrap">
                        {fmtQty(row.openingQty)}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#12417A] whitespace-nowrap">
                        +{fmtQty(row.inwardQty)}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#15803D] whitespace-nowrap">
                        {row.transferInQty ? `+${fmtQty(row.transferInQty)}` : '0'}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#B45309] whitespace-nowrap">
                        −{fmtQty(row.outwardQty)}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#475569] whitespace-nowrap">
                        {row.transferOutQty ? `−${fmtQty(row.transferOutQty)}` : '0'}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.inTransitOutQty ? (
                          <span className="text-[#4338CA]">{fmtQty(row.inTransitOutQty)}</span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.inTransitInQty ? (
                          <span className="text-[#4338CA]">{fmtQty(row.inTransitInQty)}</span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono font-semibold tabular-nums text-[#0B2E59] whitespace-nowrap">
                        {fmtQty(row.closingStock)}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#5A6F87] whitespace-nowrap">
                        {row.minStockLevel}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#5A6F87] whitespace-nowrap">
                        {row.reorderLevel}
                      </td>
                      <td className="py-2.5 pr-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            row.status === 'Healthy'
                              ? 'text-[#15803D]'
                              : row.status === 'Low Stock'
                                ? 'text-[#B45309]'
                                : 'text-[#DC2626]'
                          }`}
                        >
                          {row.status === 'Healthy' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          )}
                          {row.status}
                        </span>
                      </td>
                      <td className="py-2.5 pl-1 whitespace-nowrap">
                        {linkedTransfers.length === 0 ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            {visibleTransfers.map((tr) => (
                              <button
                                key={tr.transferNumber}
                                type="button"
                                onClick={() => setSelectedTransfer(tr)}
                                aria-label={`View transfer ${tr.transferNumber}`}
                                className="font-mono text-[11px] font-semibold text-[#12417A] underline decoration-[#12417A]/35 underline-offset-2 hover:text-[#0B2E59] whitespace-nowrap"
                              >
                                {tr.transferNumber}
                              </button>
                            ))}
                            {hiddenCount > 0 && (
                              <button
                                type="button"
                                onClick={() => toggleExpandedTransfers(rowKey)}
                                className="text-[11px] font-medium text-[#5A6F87] hover:text-[#0B2E59] hover:underline"
                              >
                                +{hiddenCount} more
                              </button>
                            )}
                            {isExpanded && linkedTransfers.length > 2 && (
                              <button
                                type="button"
                                onClick={() => toggleExpandedTransfers(rowKey)}
                                className="text-[11px] font-medium text-[#5A6F87] hover:text-[#0B2E59] hover:underline"
                              >
                                less
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between border-t border-[#D8E2EE] pt-3 text-xs text-[#475569]">
            <span>
              Page {currentPage} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-[#CBD5E1] px-3 py-1 font-medium text-[#0B2E59] disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-lg border border-[#CBD5E1] px-3 py-1 font-medium text-[#0B2E59] disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Print-Only Full Table */}
      <section className="print-only-report hidden" aria-hidden="true">
        <div className="mb-2 border-b border-slate-400 pb-1.5">
          <h1 className="text-sm font-bold text-[#0B2E59]">
            Magic Bus India Foundation — Project-wise Stock Register
          </h1>
          <p className="text-[9px] text-slate-600">{filterSubtitle}</p>
        </div>
        <table>
          <thead>
            <tr className="bg-[#0B2E59] text-white">
              {exportColumns.map((col, idx) => (
                <th
                  key={`srp-${col}-${idx}`}
                  className={exportNumericCols.includes(idx) ? 'text-right' : 'text-left'}
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {exportRows.map((row, rIdx) => (
              <tr key={`srpr-${rIdx}`}>
                {row.map((cell, cIdx) => (
                  <td
                    key={`srpc-${cIdx}`}
                    className={
                      exportNumericCols.includes(cIdx) || typeof cell === 'number'
                        ? 'text-right font-mono tabular-nums'
                        : 'text-left'
                    }
                  >
                    {typeof cell === 'number' ? fmtQty(cell) : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {exportTotalsRow && (
            <tfoot>
              <tr className="bg-slate-100 font-bold">
                {exportTotalsRow.map((cell, cIdx) => (
                  <td
                    key={`srpf-${cIdx}`}
                    className={
                      exportNumericCols.includes(cIdx) || typeof cell === 'number'
                        ? 'text-right font-mono tabular-nums'
                        : 'text-left'
                    }
                  >
                    {typeof cell === 'number' ? fmtQty(cell) : String(cell)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </section>

      <TransferDetailModal
        transfer={selectedTransfer}
        onClose={() => setSelectedTransfer(null)}
        projectNameById={projectNameById}
        auditLogs={db.auditLogs}
        onOpenTransferTab={onOpenTransferTab}
        onOpenOutwardIssue={onOpenOutwardIssue}
      />
    </div>
  );
}
