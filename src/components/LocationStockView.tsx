import { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  FileSpreadsheet,
  MapPin,
  RotateCcw,
  Search,
  Table2,
  Warehouse,
  X,
} from 'lucide-react';
import type { OperatorIdentity, StockDatabase } from '../types/inventory';
import { exportTableToExcel, exportTableToPdf } from '../utils/excelAndPdf';
import {
  UNSPECIFIED_LOCATION_FILTER,
  UNSPECIFIED_LOCATION_LABEL,
  buildItemLocationBreakdown,
  buildLocationStockSummaryCards,
  buildLocationSummaryList,
  buildProjectLocationItemStockLedger,
  collectAvailableFinancialYears,
  type ProjectLocationItemStockRow,
} from '../utils/locationStock';
import { computeTotalsRow } from '../utils/reportBuilders';
import { formatProjectLabel, type StockStatus } from '../utils/stockEngine';
import { hasGranularPermission } from '../utils/userPermissions';
import { SearchableSelect } from './SearchableSelect';

interface LocationStockViewProps {
  db: StockDatabase;
  currentUser?: OperatorIdentity;
}

function fmtQty(value: number | undefined): string {
  const num = Number(value) || 0;
  return num.toLocaleString('en-IN', { maximumFractionDigits: 4 });
}

function statusBadgeClasses(status: StockStatus): string {
  if (status === 'Out of Stock') {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  if (status === 'Low Stock') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-emerald-50 text-emerald-700 border-emerald-200';
}

export function LocationStockView({ db, currentUser }: LocationStockViewProps) {
  const canExport = !currentUser || hasGranularPermission(currentUser, 'reports.export');
  const [viewMode, setViewMode] = useState<'detailed' | 'summary'>('detailed');
  const [financialYear, setFinancialYear] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projectIdQuery, setProjectIdQuery] = useState('');
  const [locationId, setLocationId] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [itemId, setItemId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [stockStatus, setStockStatus] = useState<'All' | StockStatus>('All');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [breakdownTarget, setBreakdownTarget] = useState<ProjectLocationItemStockRow | null>(null);
  const pageSize = 20;

  const financialYears = useMemo(() => collectAvailableFinancialYears(db), [db]);

  const itemVariants = useMemo(() => {
    if (!itemId) return [];
    return (db.variants || []).filter((v) => v.itemId === itemId);
  }, [db.variants, itemId]);

  const filter = useMemo(
    () => ({
      financialYear: financialYear || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      projectId: projectId || undefined,
      projectIdQuery: projectIdQuery.trim() || undefined,
      locationId: locationId || undefined,
      categoryName: categoryName || undefined,
      itemId: itemId || undefined,
      variantId: variantId || undefined,
      stockStatus,
      search: search.trim() || undefined,
    }),
    [
      financialYear,
      dateFrom,
      dateTo,
      projectId,
      projectIdQuery,
      locationId,
      categoryName,
      itemId,
      variantId,
      stockStatus,
      search,
    ],
  );

  const ledgerRows = useMemo(() => buildProjectLocationItemStockLedger(db, filter), [db, filter]);
  const summaryCards = useMemo(() => buildLocationStockSummaryCards(ledgerRows), [ledgerRows]);
  const locationSummaries = useMemo(() => buildLocationSummaryList(db, filter), [db, filter]);

  const breakdownRows = useMemo(() => {
    if (!breakdownTarget) return [];
    return buildItemLocationBreakdown(
      db,
      breakdownTarget.itemId,
      breakdownTarget.variantId || undefined,
    );
  }, [db, breakdownTarget]);

  const ledgerTotals = useMemo(() => {
    return ledgerRows.reduce(
      (acc, r) => ({
        openingQty: acc.openingQty + r.openingQty,
        inwardQty: acc.inwardQty + r.inwardQty,
        transferInQty: acc.transferInQty + r.transferInQty,
        transferOutQty: acc.transferOutQty + r.transferOutQty,
        inTransitOutQty: acc.inTransitOutQty + r.inTransitOutQty,
        inTransitInQty: acc.inTransitInQty + r.inTransitInQty,
        outwardQty: acc.outwardQty + r.outwardQty,
        closingStock: acc.closingStock + r.closingStock,
      }),
      {
        openingQty: 0,
        inwardQty: 0,
        transferInQty: 0,
        transferOutQty: 0,
        inTransitOutQty: 0,
        inTransitInQty: 0,
        outwardQty: 0,
        closingStock: 0,
      },
    );
  }, [ledgerRows]);

  const hasActiveFilters = Boolean(
    financialYear ||
      dateFrom ||
      dateTo ||
      projectId ||
      projectIdQuery.trim() ||
      locationId ||
      categoryName ||
      itemId ||
      variantId ||
      stockStatus !== 'All' ||
      search.trim(),
  );

  const clearFilters = () => {
    setFinancialYear('');
    setDateFrom('');
    setDateTo('');
    setProjectId('');
    setProjectIdQuery('');
    setLocationId('');
    setCategoryName('');
    setItemId('');
    setVariantId('');
    setStockStatus('All');
    setSearch('');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(ledgerRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = ledgerRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const filterSubtitle = useMemo(() => {
    const parts: string[] = [];
    if (financialYear) parts.push(`FY ${financialYear}`);
    if (dateFrom || dateTo) parts.push(`Period: ${dateFrom || 'Start'} to ${dateTo || 'Today'}`);
    if (projectId) {
      const p = db.projects.find((x) => x.projectId === projectId);
      parts.push(`Project: ${formatProjectLabel(projectId, p?.projectName)}`);
    }
    if (locationId) {
      if (locationId === UNSPECIFIED_LOCATION_FILTER) {
        parts.push(`Location: ${UNSPECIFIED_LOCATION_LABEL}`);
      } else {
        const loc = (db.locations || []).find((l) => l.locationId === locationId);
        parts.push(`Location: ${loc?.locationName || locationId}`);
      }
    }
    if (categoryName) parts.push(`Category: ${categoryName}`);
    if (stockStatus !== 'All') parts.push(`Status: ${stockStatus}`);
    return parts.join(' · ') || 'All projects and locations';
  }, [financialYear, dateFrom, dateTo, projectId, db.projects, locationId, db.locations, categoryName, stockStatus]);

  const handleExport = (format: 'excel' | 'pdf') => {
    if (viewMode === 'summary') {
      const cols = [
        'Location Code',
        'Location Name',
        'Projects',
        'Unique Items',
        'Total Stock Qty',
        'In Transit Out',
        'In Transit In',
        'Low Stock Rows',
        'Zero Stock Rows',
      ];
      const rows: Array<Array<string | number>> = locationSummaries.map((s) => [
        s.locationCode || '-',
        s.locationName,
        s.projectCount,
        s.uniqueItemCount,
        s.totalStockQty,
        s.inTransitOutQty,
        s.inTransitInQty,
        s.lowStockRows,
        s.zeroStockRows,
      ]);
      const numericCols = [2, 3, 4, 5, 6, 7, 8];
      const totalsRow = computeTotalsRow(cols, rows, [4, 5, 6, 7, 8]);
      if (format === 'excel') {
        exportTableToExcel('MagicBus_Location_Summary', 'Location Summary', cols, rows, {
          totalsRow,
          numericColIndices: numericCols,
        });
      } else {
        exportTableToPdf(
          'MagicBus_Location_Summary',
          'Location-wise Stock Summary',
          filterSubtitle,
          cols,
          rows,
          { totalsRow, numericColIndices: numericCols },
        );
      }
      return;
    }

    const cols = [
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
      'In Transit Out',
      'In Transit In',
      'Outward',
      'Closing Stock',
      'Unit',
      'Status',
    ];
    const rows: Array<Array<string | number>> = ledgerRows.map((r) => [
      r.projectId,
      r.projectName,
      r.locationCode || '-',
      r.locationName,
      r.itemCode,
      r.itemName,
      r.categoryName,
      r.variantSku || '-',
      r.openingQty,
      r.inwardQty,
      r.transferInQty,
      r.transferOutQty,
      r.inTransitOutQty,
      r.inTransitInQty,
      r.outwardQty,
      r.closingStock,
      r.unit,
      r.status,
    ]);
    const numericCols = [8, 9, 10, 11, 12, 13, 14, 15];
    const totalsRow = computeTotalsRow(cols, rows, numericCols);
    if (format === 'excel') {
      exportTableToExcel('MagicBus_Location_Stock_Ledger', 'Location Stock', cols, rows, {
        totalsRow,
        numericColIndices: numericCols,
      });
    } else {
      exportTableToPdf(
        'MagicBus_Location_Stock_Ledger',
        'Location-wise Stock Balance Ledger',
        filterSubtitle,
        cols,
        rows,
        { totalsRow, numericColIndices: numericCols },
      );
    }
  };

  return (
    <div className="min-w-0 space-y-5">
      {/* Header & Actions */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#D8E2EE] bg-white p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MapPin className="h-5 w-5 shrink-0 text-[#0B2E59]" />
            <h1 className="text-xl font-bold text-[#0B2E59]">Location-wise Stock</h1>
          </div>
          <p className="mt-0.5 text-xs text-[#5A6F87]">
            Live inventory tracked separately by Project, Location, Item, and Variant. Historical
            records without a saved location remain preserved under{' '}
            <span className="font-medium text-[#0F2942]">{UNSPECIFIED_LOCATION_LABEL}</span>.
          </p>
        </div>
        {canExport && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport('excel')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-medium text-[#0F2942] hover:bg-[#F4F7FB] whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#15803D]" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-semibold text-white hover:bg-[#0B2E59] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </button>
          </div>
        )}
      </div>

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-3.5">
          <p className="text-[11px] font-medium text-[#5A6F87]">Total Locations</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#0B2E59]">
            {summaryCards.totalLocations}
          </p>
        </div>
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-3.5">
          <p className="text-[11px] font-medium text-[#5A6F87]">Unique Items</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#0B2E59]">
            {summaryCards.totalUniqueItems}
          </p>
        </div>
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-3.5">
          <p className="text-[11px] font-medium text-[#12417A]">Total Stock Qty</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#0B2E59]">
            {fmtQty(summaryCards.totalStockQuantity)}
          </p>
        </div>
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-3.5">
          <p className="text-[11px] font-medium text-emerald-700">Locations With Stock</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-emerald-800">
            {summaryCards.locationsWithAvailableStock}
          </p>
        </div>
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-3.5">
          <p className="text-[11px] font-medium text-amber-700">Low Stock Rows</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-amber-800">
            {summaryCards.itemsWithLowStock}
          </p>
        </div>
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-3.5">
          <p className="text-[11px] font-medium text-red-700">Zero Stock Rows</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-red-800">
            {summaryCards.itemsWithZeroStock}
          </p>
        </div>
      </div>

      {/* Filters & View Switcher */}
      <section className="space-y-4 rounded-xl border border-[#D8E2EE] bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex rounded-lg bg-[#F4F7FB] p-1 self-start">
            <button
              type="button"
              onClick={() => setViewMode('detailed')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                viewMode === 'detailed'
                  ? 'bg-white text-[#0B2E59] shadow-xs'
                  : 'text-[#5A6F87] hover:text-[#0B2E59]'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Detailed Stock Ledger
            </button>
            <button
              type="button"
              onClick={() => setViewMode('summary')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                viewMode === 'summary'
                  ? 'bg-white text-[#0B2E59] shadow-xs'
                  : 'text-[#5A6F87] hover:text-[#0B2E59]'
              }`}
            >
              <Warehouse className="h-3.5 w-3.5" />
              Location Summary ({locationSummaries.length})
            </button>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex h-8 items-center gap-1.5 self-start rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-medium text-[#0F2942] hover:bg-[#F4F7FB] sm:self-auto"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear Filters
            </button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <div>
            <label htmlFor="ls-fy" className="mb-1 block text-xs font-medium text-[#475569]">
              Financial Year
            </label>
            <SearchableSelect
              id="ls-fy"
              ariaLabel="Financial Year"
              size="compact"
              placeholder="All Years"
              searchPlaceholder="Search FY..."
              value={financialYear}
              onChange={(val) => {
                setFinancialYear(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Years' },
                ...financialYears.map((fy) => ({
                  value: fy,
                  label: `FY ${fy}`,
                  keywords: fy,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="ls-from" className="mb-1 block text-xs font-medium text-[#475569]">
              Date From
            </label>
            <input
              id="ls-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="h-9 w-full rounded-lg border border-[#CBD5E1] px-2.5 text-xs text-[#0F2942]"
            />
          </div>
          <div>
            <label htmlFor="ls-to" className="mb-1 block text-xs font-medium text-[#475569]">
              Date To
            </label>
            <input
              id="ls-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="h-9 w-full rounded-lg border border-[#CBD5E1] px-2.5 text-xs text-[#0F2942]"
            />
          </div>
          <div>
            <label htmlFor="ls-project" className="mb-1 block text-xs font-medium text-[#475569]">
              Project
            </label>
            <SearchableSelect
              id="ls-project"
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
            <label htmlFor="ls-proj-q" className="mb-1 block text-xs font-medium text-[#475569]">
              Project ID / Name
            </label>
            <input
              id="ls-proj-q"
              type="text"
              value={projectIdQuery}
              onChange={(e) => {
                setProjectIdQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Filter by project ID..."
              className="h-9 w-full rounded-lg border border-[#CBD5E1] px-2.5 text-xs text-[#0F2942]"
            />
          </div>
          <div>
            <label htmlFor="ls-location" className="mb-1 block text-xs font-medium text-[#475569]">
              Location
            </label>
            <SearchableSelect
              id="ls-location"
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
                { value: UNSPECIFIED_LOCATION_FILTER, label: UNSPECIFIED_LOCATION_LABEL },
                ...(db.locations || []).map((loc) => ({
                  value: loc.locationId,
                  label: loc.locationName,
                  keywords: `${loc.locationId} ${loc.locationCode || ''} ${loc.locationName}`,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="ls-category" className="mb-1 block text-xs font-medium text-[#475569]">
              Category
            </label>
            <SearchableSelect
              id="ls-category"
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
            <label htmlFor="ls-item" className="mb-1 block text-xs font-medium text-[#475569]">
              Item
            </label>
            <SearchableSelect
              id="ls-item"
              ariaLabel="Item"
              size="compact"
              placeholder="All Items"
              searchPlaceholder="Search item code or name..."
              value={itemId}
              onChange={(val) => {
                setItemId(val);
                setVariantId('');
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
            <label htmlFor="ls-variant" className="mb-1 block text-xs font-medium text-[#475569]">
              Variant
            </label>
            <SearchableSelect
              id="ls-variant"
              ariaLabel="Variant"
              size="compact"
              disabled={!itemId || itemVariants.length === 0}
              placeholder={
                !itemId
                  ? 'Select item first'
                  : itemVariants.length === 0
                    ? 'No variants'
                    : 'All Variants'
              }
              searchPlaceholder="Search SKU, brand, size..."
              value={variantId}
              onChange={(val) => {
                setVariantId(val);
                setPage(1);
              }}
              options={[
                {
                  value: '',
                  label: !itemId
                    ? 'Select item first'
                    : itemVariants.length === 0
                      ? 'No variants'
                      : 'All Variants',
                },
                ...itemVariants.map((v) => ({
                  value: v.variantId,
                  label: v.variantSku,
                  sublabel: [v.brand, v.size, v.color].filter(Boolean).join(' / ') || undefined,
                  keywords: `${v.variantId} ${v.variantSku} ${v.brand || ''} ${v.size || ''} ${v.color || ''}`,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="ls-status" className="mb-1 block text-xs font-medium text-[#475569]">
              Stock Status
            </label>
            <SearchableSelect
              id="ls-status"
              ariaLabel="Stock Status"
              size="compact"
              emptyValue="All"
              placeholder="All Statuses"
              searchPlaceholder="Search status..."
              value={stockStatus}
              onChange={(val) => {
                setStockStatus((val || 'All') as 'All' | StockStatus);
                setPage(1);
              }}
              options={[
                { value: 'All', label: 'All Statuses' },
                { value: 'Healthy', label: 'Healthy' },
                { value: 'Low Stock', label: 'Low Stock' },
                { value: 'Out of Stock', label: 'Out of Stock' },
              ]}
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="ls-search" className="mb-1 block text-xs font-medium text-[#475569]">
              Search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                id="ls-search"
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search item, code, SKU, location, project..."
                className="h-9 w-full rounded-lg border border-[#CBD5E1] pl-8 pr-3 text-xs text-[#0F2942]"
              />
            </div>
          </div>
        </div>

        {/* View Content */}
        {viewMode === 'summary' ? (
          locationSummaries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D8E2EE] bg-[#F4F7FB]/60 px-4 py-12 text-center text-xs text-[#5A6F87]">
              No location stock balances match the current filters.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#D8E2EE]">
              <table className="min-w-full divide-y divide-[#D8E2EE] text-left text-xs">
                <thead className="bg-[#F4F7FB] text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
                  <tr>
                    <th className="px-3 py-2.5">Location</th>
                    <th className="px-3 py-2.5">Code</th>
                    <th className="px-3 py-2.5 text-right">Projects</th>
                    <th className="px-3 py-2.5 text-right">Unique Items</th>
                    <th className="px-3 py-2.5 text-right">Total Stock Qty</th>
                    <th className="px-3 py-2.5 text-right">In Transit (Out / In)</th>
                    <th className="px-3 py-2.5 text-right">Low Stock</th>
                    <th className="px-3 py-2.5 text-right">Zero Stock</th>
                    <th className="px-3 py-2.5 text-right">Drill Down</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {locationSummaries.map((loc) => (
                    <tr
                      key={loc.isUnspecifiedLocation ? UNSPECIFIED_LOCATION_FILTER : loc.locationKey}
                      className="hover:bg-[#F4F7FB]/70"
                    >
                      <td className="px-3 py-2.5 font-semibold text-[#0B2E59]">
                        <span className={loc.isUnspecifiedLocation ? 'italic text-slate-500 font-normal' : ''}>
                          {loc.locationName}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[#1E3A8A]">
                        {loc.locationCode || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {loc.projectCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {loc.uniqueItemCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-[#0B2E59]">
                        {fmtQty(loc.totalStockQty)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-indigo-700">
                        {fmtQty(loc.inTransitOutQty)} / {fmtQty(loc.inTransitInQty)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                        {loc.lowStockRows}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-700">
                        {loc.zeroStockRows}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setLocationId(
                              loc.isUnspecifiedLocation
                                ? UNSPECIFIED_LOCATION_FILTER
                                : loc.locationId || loc.locationKey,
                            );
                            setViewMode('detailed');
                            setPage(1);
                          }}
                          className="rounded-md border border-[#D8E2EE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50"
                        >
                          View Ledger
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : ledgerRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D8E2EE] bg-[#F4F7FB]/60 px-4 py-12 text-center text-xs text-[#5A6F87]">
            No stock records match the selected filters.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-[#D8E2EE]">
              <table className="min-w-full divide-y divide-[#D8E2EE] text-left text-xs">
                <thead className="bg-[#F4F7FB] text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-2.5">Project</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Location</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Item</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Category</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Variant SKU</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Opening</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Inward</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Transfer In</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Transfer Out</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">In Transit (Out/In)</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Outward</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Closing Stock</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Unit</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Status</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Breakdown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {pageRows.map((row) => {
                    const key = `${row.projectId}::${row.locationKey || UNSPECIFIED_LOCATION_FILTER}::${row.itemId}::${row.variantId || ''}`;
                    return (
                      <tr key={key} className="hover:bg-[#F4F7FB]/60">
                        <td
                          className="max-w-[200px] truncate px-3 py-2.5 text-[#0F2942]"
                          title={formatProjectLabel(row.projectId, row.projectName)}
                        >
                          <span className="font-mono text-[11px] text-slate-500">{row.projectId}</span>{' '}
                          — {row.projectName}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-[#0F2942]">
                          <span className={row.isUnspecifiedLocation ? 'italic text-slate-400 text-[11px]' : 'font-medium'}>
                            {row.locationName}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span className="font-medium text-[#0B2E59]">{row.itemName}</span>
                          <span className="block font-mono text-[11px] text-slate-500">
                            {row.itemCode}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                          {row.categoryName}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-[#1E3A8A]">
                          {row.variantSku || '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {fmtQty(row.openingQty)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                          {fmtQty(row.inwardQty)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-blue-700">
                          {fmtQty(row.transferInQty)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                          {fmtQty(row.transferOutQty)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-indigo-700">
                          {fmtQty(row.inTransitOutQty)} / {fmtQty(row.inTransitInQty)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {fmtQty(row.outwardQty)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-bold tabular-nums text-[#0B2E59]">
                          {fmtQty(row.closingStock)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{row.unit}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClasses(row.status)}`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setBreakdownTarget(row)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#D8E2EE] bg-white px-2 py-1 text-[11px] font-medium text-[#1E3A8A] hover:bg-blue-50"
                          >
                            <Eye className="h-3 w-3" />
                            Breakdown
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t-2 border-[#D8E2EE] bg-[#F4F7FB] font-mono text-xs font-bold text-[#0B2E59]">
                  <tr>
                    <td colSpan={5} className="px-3 py-2.5 font-sans">
                      Total ({ledgerRows.length} {ledgerRows.length === 1 ? 'row' : 'rows'})
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtQty(ledgerTotals.openingQty)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtQty(ledgerTotals.inwardQty)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtQty(ledgerTotals.transferInQty)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtQty(ledgerTotals.transferOutQty)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {fmtQty(ledgerTotals.inTransitOutQty)} / {fmtQty(ledgerTotals.inTransitInQty)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtQty(ledgerTotals.outwardQty)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtQty(ledgerTotals.closingStock)}</td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2 text-xs text-[#5A6F87]">
                <span>
                  Page {currentPage} of {totalPages} ({ledgerRows.length} records)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-[#CBD5E1] px-3 py-1 font-medium text-[#0F2942] hover:bg-[#F4F7FB] disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="rounded-lg border border-[#CBD5E1] px-3 py-1 font-medium text-[#0F2942] hover:bg-[#F4F7FB] disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Item Location Breakdown Modal */}
      {breakdownTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setBreakdownTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="item-breakdown-title"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#D8E2EE] bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-[#D8E2EE] pb-3">
              <div>
                <h2 id="item-breakdown-title" className="text-base font-bold text-[#0B2E59]">
                  Item Stock Across All Locations
                </h2>
                <p className="mt-0.5 text-xs text-[#5A6F87]">
                  <span className="font-mono font-semibold text-[#0F2942]">
                    {breakdownTarget.itemCode}
                  </span>{' '}
                  — {breakdownTarget.itemName}
                  {breakdownTarget.variantSku ? ` · Variant: ${breakdownTarget.variantSku}` : ''} (
                  {breakdownTarget.unit})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBreakdownTarget(null)}
                aria-label="Close item breakdown dialog"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#D8E2EE]">
              <table className="min-w-full divide-y divide-[#D8E2EE] text-left text-xs">
                <thead className="bg-[#F4F7FB] text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
                  <tr>
                    <th className="px-3 py-2">Project</th>
                    <th className="px-3 py-2">Location</th>
                    <th className="px-3 py-2 text-right">Available Stock</th>
                    <th className="px-3 py-2 text-right">In Transit (Out / In)</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {breakdownRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                        No location balances found for this item.
                      </td>
                    </tr>
                  ) : (
                    breakdownRows.map((b) => (
                      <tr key={`${b.projectId}::${b.locationKey || UNSPECIFIED_LOCATION_FILTER}`}>
                        <td className="px-3 py-2 text-[#0F2942]">
                          {formatProjectLabel(b.projectId, b.projectName)}
                        </td>
                        <td className="px-3 py-2">
                          <span className={b.isUnspecifiedLocation ? 'italic text-slate-400 text-[11px]' : 'font-medium text-[#0B2E59]'}>
                            {b.locationName}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold tabular-nums text-[#0B2E59]">
                          {fmtQty(b.closingStock)} {breakdownTarget.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-indigo-700">
                          {fmtQty(b.inTransitOutQty)} / {fmtQty(b.inTransitInQty)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClasses(b.status)}`}
                          >
                            {b.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end border-t border-[#D8E2EE] pt-3">
              <button
                type="button"
                onClick={() => setBreakdownTarget(null)}
                className="h-9 rounded-lg border border-[#CBD5E1] px-4 text-xs font-medium text-[#0F2942] hover:bg-[#F4F7FB]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
