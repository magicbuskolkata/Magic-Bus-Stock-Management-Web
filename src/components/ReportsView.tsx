import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
  Search,
} from 'lucide-react';
import type { InterProjectTransferEntry, OperatorIdentity, StockDatabase } from '../types/inventory';
import { calculateConsolidatedStockSummary } from '../utils/interProjectTransfer';
import { canUserAccessReportType, hasGranularPermission } from '../utils/userPermissions';
import {
  RECONCILIATION_REPORT_KEYS,
  REPORT_LIST,
  STOCK_SUMMARY_STATUS_OPTIONS,
  TRANSFER_REPORT_KEYS,
  TRANSFER_STATUS_OPTIONS,
  buildStockReportData,
  computeTotalsRow,
  extractTransferTokens,
  flattenGroupedSectionsForExport,
  groupRowsByCategory,
  type ReportKey,
  type StockSummaryItemRef,
} from '../utils/reportBuilders';
import {
  UNSPECIFIED_LOCATION_FILTER,
  UNSPECIFIED_LOCATION_LABEL,
  collectAvailableFinancialYears,
  formatLocationLabel,
  getFinancialYearDateRange,
} from '../utils/locationHelpers';
import { buildProjectItemStockLedger, formatProjectLabel } from '../utils/stockEngine';
import { exportTableToExcel, exportTableToPdf } from '../utils/excelAndPdf';
import { ItemProjectStockModal } from './ItemProjectStockModal';
import { SearchableSelect } from './SearchableSelect';
import { StockSummaryPrintModal } from './StockSummaryPrintModal';
import { TransferDetailModal } from './TransferDetailModal';
import {
  findEarliestOpeningStockDate,
  formatStockSummaryReportPeriod,
} from '../utils/reportPeriod';

interface ReportsViewProps {
  db: StockDatabase;
  currentUser?: OperatorIdentity;
  initialReportKey?: ReportKey;
  fixedReportKey?: ReportKey;
  onClearInitialReportKey?: () => void;
  onOpenTransferTab?: (transferNumber: string) => void;
  onOpenOutwardIssue?: (issueNumber: string) => void;
}

function formatNumberCell(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString('en-IN', { maximumFractionDigits: 4 }) : '0';
}

export function ReportsView({
  db,
  currentUser,
  initialReportKey,
  fixedReportKey,
  onClearInitialReportKey,
  onOpenTransferTab,
  onOpenOutwardIssue,
}: ReportsViewProps) {
  const allowedReportList = useMemo(() => {
    if (!currentUser) return REPORT_LIST;
    return REPORT_LIST.filter((r) => canUserAccessReportType(currentUser, r.key));
  }, [currentUser]);
  const canExportReports = !currentUser || hasGranularPermission(currentUser, 'reports.export');
  const canViewCurrentFixed =
    !fixedReportKey || !currentUser || canUserAccessReportType(currentUser, fixedReportKey);

  const [reportKey, setReportKey] = useState<ReportKey>(
    fixedReportKey || initialReportKey || allowedReportList[0]?.key || 'category-stock',
  );
  const activeReportKey: ReportKey = fixedReportKey || reportKey;

  useEffect(() => {
    if (fixedReportKey) return;
    if (allowedReportList.length === 0) return;
    if (!allowedReportList.some((r) => r.key === reportKey)) {
      setReportKey(allowedReportList[0].key);
    }
  }, [allowedReportList, fixedReportKey, reportKey]);
  const [financialYear, setFinancialYear] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [projectId, setProjectId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [itemId, setItemId] = useState('');
  const [brand, setBrand] = useState('');
  const [size, setSize] = useState('');
  const [color, setColor] = useState('');
  const [stockStatus, setStockStatus] = useState('In Stock');
  const [transferStatus, setTransferStatus] = useState('');
  const [includeTransferIn, setIncludeTransferIn] = useState(true);
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState<number>(0);
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [userSorted, setUserSorted] = useState<boolean>(false);
  const [page, setPage] = useState<number>(1);
  const [selectedTransfer, setSelectedTransfer] = useState<InterProjectTransferEntry | null>(null);
  const [selectedDrillDownItem, setSelectedDrillDownItem] = useState<StockSummaryItemRef | null>(
    null,
  );
  const [showStockSummaryPrint, setShowStockSummaryPrint] = useState(false);
  const pageSize = 15;

  useEffect(() => {
    if (fixedReportKey) {
      setReportKey(fixedReportKey);
      setStockStatus(fixedReportKey === 'stock-summary' ? 'In Stock' : '');
      setTransferStatus('');
      setSelectedDrillDownItem(null);
      setPage(1);
      setSortCol(0);
      setSortAsc(true);
      setUserSorted(false);
      return;
    }
    if (!initialReportKey) return;
    setReportKey(initialReportKey);
    setStockStatus(initialReportKey === 'stock-summary' ? 'In Stock' : '');
    setTransferStatus('');
    setSelectedDrillDownItem(null);
    setPage(1);
    setSortCol(0);
    setSortAsc(true);
    setUserSorted(false);
    onClearInitialReportKey?.();
  }, [fixedReportKey, initialReportKey, onClearInitialReportKey]);

  const isStockSummaryReport = activeReportKey === 'stock-summary';
  const isTransferReport = TRANSFER_REPORT_KEYS.has(activeReportKey);
  const showReconciliation = RECONCILIATION_REPORT_KEYS.has(activeReportKey);
  const supportsTransferInToggle =
    activeReportKey === 'inward-register' || activeReportKey === 'variant-grn';

  const projectNameById = useMemo(
    () => new Map(db.projects.map((p) => [p.projectId, p.projectName])),
    [db.projects],
  );

  const transferByNumber = useMemo(() => {
    const map = new Map<string, InterProjectTransferEntry>();
    for (const t of db.interProjectTransfers || []) {
      const num = String(t.transferNumber || '').trim();
      if (num) map.set(num, t);
    }
    return map;
  }, [db.interProjectTransfers]);

  const knownTransferNumbers = useMemo(
    () => new Set<string>(transferByNumber.keys()),
    [transferByNumber],
  );

  const availableFinancialYears = useMemo(() => collectAvailableFinancialYears(db), [db]);
  const effectiveDateTo = useMemo(() => {
    const fyRange = getFinancialYearDateRange(financialYear);
    if (!fyRange) return dateTo || undefined;
    return dateTo && dateTo < fyRange.dateTo ? dateTo : fyRange.dateTo;
  }, [financialYear, dateTo]);

  // As-of-dateTo organization-wide reconciliation (independent of dateFrom/projectId so
  // physical stock conservation On-Hand + In-Transit === Opening + Inward - Outward always holds).
  const consolidatedSummary = useMemo(() => {
    if (!showReconciliation) return null;
    const scopeLedger = buildProjectItemStockLedger(db, {
      categoryName: categoryName || undefined,
      itemId: itemId || undefined,
      dateTo: effectiveDateTo,
    });
    return calculateConsolidatedStockSummary(scopeLedger, db.interProjectTransfers || [], {
      categoryName: categoryName || undefined,
      itemId: itemId || undefined,
      dateTo: effectiveDateTo,
    });
  }, [db, showReconciliation, categoryName, itemId, effectiveDateTo]);

  const attributeOptions = useMemo(() => {
    const brands = new Set<string>();
    const sizes = new Set<string>();
    const colors = new Set<string>();
    for (const v of db.variants || []) {
      if (v.brand?.trim()) brands.add(v.brand.trim());
      if (v.size?.trim()) sizes.add(v.size.trim());
      if (v.color?.trim()) colors.add(v.color.trim());
    }
    return {
      brands: Array.from(brands).sort(),
      sizes: Array.from(sizes).sort(),
      colors: Array.from(colors).sort(),
    };
  }, [db.variants]);

  const reportData = useMemo(
    () =>
      buildStockReportData(db, activeReportKey, {
        financialYear: financialYear || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        projectId: projectId || undefined,
        locationId: locationId || undefined,
        categoryName: categoryName || undefined,
        itemId: itemId || undefined,
        brand: brand || undefined,
        size: size || undefined,
        color: color || undefined,
        stockStatus: isStockSummaryReport ? stockStatus || undefined : undefined,
        transferStatus: transferStatus || undefined,
        includeTransferIn,
      }),
    [
      db,
      activeReportKey,
      financialYear,
      dateFrom,
      dateTo,
      projectId,
      locationId,
      categoryName,
      itemId,
      brand,
      size,
      color,
      isStockSummaryReport,
      stockStatus,
      transferStatus,
      includeTransferIn,
    ],
  );

  const numericColSet = useMemo(
    () => new Set<number>(reportData.numericColIndices),
    [reportData.numericColIndices],
  );

  const safeSortCol =
    sortCol >= 0 && sortCol < reportData.columns.length
      ? sortCol
      : reportData.defaultSortCol ?? 0;

  const filteredAndSortedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? reportData.rows.filter((row) =>
          row.some((cell) => String(cell).toLowerCase().includes(q)),
        )
      : reportData.rows;

    if (reportData.preserveRowOrder && !userSorted) {
      return filtered;
    }

    const activeCol = userSorted ? safeSortCol : reportData.defaultSortCol ?? 0;
    const activeAsc = userSorted ? sortAsc : reportData.defaultSortAsc ?? true;

    return [...filtered].sort((a, b) => {
      const av = a[activeCol] ?? '';
      const bv = b[activeCol] ?? '';
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return activeAsc ? cmp : -cmp;
    });
  }, [
    reportData.rows,
    reportData.preserveRowOrder,
    reportData.defaultSortCol,
    reportData.defaultSortAsc,
    search,
    safeSortCol,
    sortAsc,
    userSorted,
  ]);

  const isGroupedReport = Boolean(reportData.groupedByCategory && reportData.rowCategories);

  const groupedView = useMemo(() => {
    if (!isGroupedReport || !reportData.rowCategories) return null;
    const q = search.trim().toLowerCase();
    const matchedRows: Array<Array<string | number>> = [];
    const matchedCategories: string[] = [];
    for (let i = 0; i < reportData.rows.length; i += 1) {
      const row = reportData.rows[i];
      const cat = reportData.rowCategories[i] || 'Uncategorized';
      if (
        !q ||
        cat.toLowerCase().includes(q) ||
        row.some((cell) => String(cell).toLowerCase().includes(q))
      ) {
        matchedRows.push(row);
        matchedCategories.push(cat);
      }
    }
    return groupRowsByCategory(
      reportData.columns,
      matchedRows,
      matchedCategories,
      reportData.sumColIndices,
      {
        sortCol: safeSortCol,
        sortAsc,
        userSorted,
      },
    );
  }, [
    isGroupedReport,
    reportData.columns,
    reportData.rows,
    reportData.rowCategories,
    reportData.sumColIndices,
    search,
    safeSortCol,
    sortAsc,
    userSorted,
  ]);

  const totalsRow = useMemo(
    () =>
      isGroupedReport && groupedView
        ? groupedView.grandTotalRow
        : computeTotalsRow(reportData.columns, filteredAndSortedRows, reportData.sumColIndices),
    [
      isGroupedReport,
      groupedView,
      reportData.columns,
      filteredAndSortedRows,
      reportData.sumColIndices,
    ],
  );

  const visibleRowCount = isGroupedReport && groupedView
    ? groupedView.totalItems
    : filteredAndSortedRows.length;

  const groupedExportPayload = useMemo(() => {
    if (!isGroupedReport || !groupedView) return null;
    return flattenGroupedSectionsForExport(
      reportData.columns,
      groupedView.sections,
      groupedView.grandTotalRow,
    );
  }, [isGroupedReport, groupedView, reportData.columns]);

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (financialYear) parts.push(`FY ${financialYear}`);
    if (dateFrom || dateTo) parts.push(`Period: ${dateFrom || 'Start'} to ${dateTo || 'Today'}`);
    if (projectId) parts.push(`Project: ${formatProjectLabel(projectId, projectNameById.get(projectId))}`);
    if (locationId) {
      if (locationId === UNSPECIFIED_LOCATION_FILTER) {
        parts.push(`Location: ${UNSPECIFIED_LOCATION_LABEL}`);
      } else {
        const loc = (db.locations || []).find((l) => l.locationId === locationId);
        parts.push(`Location: ${loc ? formatLocationLabel(loc) : locationId}`);
      }
    }
    if (categoryName) parts.push(`Category: ${categoryName}`);
    if (itemId) {
      const it = db.items.find((i) => i.itemId === itemId);
      parts.push(`Item: ${it ? `${it.itemCode} — ${it.itemName}` : itemId}`);
    }
    if (brand) parts.push(`Brand: ${brand}`);
    if (size) parts.push(`Size: ${size}`);
    if (color) parts.push(`Color: ${color}`);
    if (isStockSummaryReport && stockStatus) parts.push(`Status: ${stockStatus}`);
    if (transferStatus) parts.push(`Status: ${transferStatus}`);
    if (supportsTransferInToggle && !includeTransferIn) parts.push('Regular GRNs only');
    if (search.trim()) parts.push(`Search: "${search.trim()}"`);
    return parts.join(' · ');
  }, [
    financialYear,
    dateFrom,
    dateTo,
    projectId,
    locationId,
    db.locations,
    projectNameById,
    categoryName,
    itemId,
    db.items,
    brand,
    size,
    color,
    isStockSummaryReport,
    stockStatus,
    transferStatus,
    supportsTransferInToggle,
    includeTransferIn,
    search,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filteredAndSortedRows.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  const handleOpenTransfer = (transferNumber: string) => {
    const match = transferByNumber.get(transferNumber.trim());
    if (match) setSelectedTransfer(match);
  };

  const renderInteractiveCell = (cell: string | number) => {
    if (typeof cell === 'number') return formatNumberCell(cell);
    const str = String(cell);
    const tokens = extractTransferTokens(str, knownTransferNumbers);
    if (tokens.length === 1 && !tokens[0].transferNumber) return str;
    return (
      <span className="inline">
        {tokens.map((tok, i) =>
          tok.transferNumber ? (
            <button
              key={`${tok.transferNumber}-${i}`}
              type="button"
              onClick={() => handleOpenTransfer(tok.transferNumber!)}
              aria-label={`View transfer ${tok.transferNumber}`}
              className="font-mono font-semibold text-[#12417A] underline decoration-[#12417A]/35 underline-offset-2 hover:text-[#0B2E59] hover:decoration-[#0B2E59] whitespace-nowrap"
            >
              {tok.text}
            </button>
          ) : (
            <span key={i}>{tok.text}</span>
          ),
        )}
      </span>
    );
  };

  const generatedDate = new Date().toISOString().slice(0, 10);
  const exportSubtitle = `Generated on ${generatedDate} · ${
    isGroupedReport && groupedView
      ? `${groupedView.totalItems} item(s) across ${groupedView.sections.length} categor${groupedView.sections.length === 1 ? 'y' : 'ies'}`
      : `Rows: ${visibleRowCount}`
  }${activeFilterSummary ? ` · ${activeFilterSummary}` : ''}`;

  if (!canViewCurrentFixed || (!fixedReportKey && allowedReportList.length === 0)) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        <p className="font-bold">Access Restricted</p>
        <p className="mt-1 text-xs text-amber-800">
          You do not have permission to view this report. Contact an administrator to update your <span className="font-semibold">User Permissions</span>.
        </p>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-5">
      <div className="no-print flex flex-col gap-4 rounded-xl border border-[#D8E2EE] bg-white p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-[#0B2E59]">
              {fixedReportKey ? reportData.title : 'Management & Stock Reports'}
            </h1>
            <p className="mt-0.5 text-xs text-[#5A6F87]">
              {fixedReportKey
                ? reportData.subtitleNote || `Magic Bus India Foundation · ${reportData.title}`
                : `${allowedReportList.length} audit-ready stock, summary, ledger, variant, transfer, and consumption reports`}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 lg:flex-nowrap">
            <button
              type="button"
              onClick={() => {
                if (isStockSummaryReport && groupedView) {
                  setShowStockSummaryPrint(true);
                } else {
                  window.print();
                }
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-medium text-[#0F2942] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5" />
              {isStockSummaryReport ? 'Print Format' : 'Print'}
            </button>
            {canExportReports && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (groupedExportPayload) {
                      exportTableToExcel(
                        `MagicBus_${activeReportKey}`,
                        reportData.title,
                        reportData.columns,
                        groupedExportPayload.rows,
                        {
                          title: `Magic Bus India Foundation — ${reportData.title}`,
                          subtitle: exportSubtitle,
                          totalsRow: groupedExportPayload.totalsRow,
                          numericColIndices: reportData.numericColIndices,
                          rowMeta: groupedExportPayload.rowMeta,
                        },
                      );
                    } else {
                      exportTableToExcel(
                        `MagicBus_${activeReportKey}`,
                        reportData.title,
                        reportData.columns,
                        filteredAndSortedRows,
                        { totalsRow, numericColIndices: reportData.numericColIndices },
                      );
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-medium text-[#0F2942] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#15803D]" />
                  Export Excel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (groupedExportPayload) {
                      exportTableToPdf(
                        `MagicBus_${activeReportKey}`,
                        reportData.title,
                        exportSubtitle,
                        reportData.columns,
                        groupedExportPayload.rows,
                        {
                          totalsRow: groupedExportPayload.totalsRow,
                          numericColIndices: reportData.numericColIndices,
                          rowMeta: groupedExportPayload.rowMeta,
                        },
                      );
                    } else {
                      exportTableToPdf(
                        `MagicBus_${activeReportKey}`,
                        reportData.title,
                        exportSubtitle,
                        reportData.columns,
                        filteredAndSortedRows,
                        { totalsRow, numericColIndices: reportData.numericColIndices },
                      );
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export PDF
                </button>
              </>
            )}
          </div>
        </div>

        {/* Report Selector */}
        <div
          className={`grid min-w-0 gap-3 ${fixedReportKey ? 'md:grid-cols-5' : 'md:grid-cols-7'}`}
        >
          {!fixedReportKey && (
            <div className="min-w-0 md:col-span-2">
              <label htmlFor="rep-type" className="mb-1 block text-xs font-medium text-[#475569]">
                Report Type
              </label>
              <SearchableSelect
                id="rep-type"
                ariaLabel="Report Type"
                size="compact"
                clearable={false}
                searchPlaceholder="Search 32 reports..."
                value={reportKey}
                onChange={(val) => {
                  const nextKey = val as ReportKey;
                  setReportKey(nextKey);
                  setStockStatus(nextKey === 'stock-summary' ? 'In Stock' : '');
                  setTransferStatus('');
                  setSelectedDrillDownItem(null);
                  setPage(1);
                  setSortCol(0);
                  setSortAsc(true);
                  setUserSorted(false);
                }}
                options={(
                  [
                    ['Mandatory', 'Mandatory & Summary Stock Reports'],
                    ['Operational', 'Operational, Consumption & Ledger Reports'],
                    ['Variant', 'Variant Reports'],
                    ['Transfer', 'Inter-Project Stock Transfers'],
                  ] as const
                ).flatMap(([groupKey, groupLabel]) =>
                  REPORT_LIST.filter(
                    (r) =>
                      r.group === groupKey &&
                      allowedReportList.some((allowed) => allowed.key === r.key),
                  ).map((r) => ({
                    value: r.key,
                    label: r.title,
                    group: groupLabel,
                    keywords: groupKey,
                  })),
                )}
              />
            </div>
          )}
          <div>
            <label htmlFor="rep-fy" className="mb-1 block text-xs font-medium text-[#475569]">
              Financial Year
            </label>
            <SearchableSelect
              id="rep-fy"
              ariaLabel="Financial Year"
              size="compact"
              placeholder="All FY"
              searchPlaceholder="Search FY..."
              value={financialYear}
              onChange={(val) => {
                setFinancialYear(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All FY' },
                ...availableFinancialYears.map((fy) => ({
                  value: fy,
                  label: `FY ${fy}`,
                  keywords: fy,
                })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="rep-from" className="mb-1 block text-xs font-medium text-[#475569]">
              Date From
            </label>
            <input
              id="rep-from"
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
            <label htmlFor="rep-to" className="mb-1 block text-xs font-medium text-[#475569]">
              Date To
            </label>
            <input
              id="rep-to"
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
            <label htmlFor="rep-proj" className="mb-1 block text-xs font-medium text-[#475569]">
              Project
            </label>
            <SearchableSelect
              id="rep-proj"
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
            <label htmlFor="rep-cat" className="mb-1 block text-xs font-medium text-[#475569]">
              Category
            </label>
            <SearchableSelect
              id="rep-cat"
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
        </div>

        <div
          className={`grid min-w-0 gap-3 sm:grid-cols-2 ${
            isStockSummaryReport ? 'lg:grid-cols-8' : 'lg:grid-cols-7'
          }`}
        >
          <div className="min-w-0">
            <label htmlFor="rep-item" className="mb-1 block text-xs font-medium text-[#475569]">
              Item Filter
            </label>
            <SearchableSelect
              id="rep-item"
              ariaLabel="Item Filter"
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
          <div className="min-w-0">
            <label htmlFor="rep-loc" className="mb-1 block text-xs font-medium text-[#475569]">
              Location
            </label>
            <SearchableSelect
              id="rep-loc"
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
          {isStockSummaryReport && (
            <div className="min-w-0">
              <label
                htmlFor="rep-stock-status"
                className="mb-1 block text-xs font-medium text-[#475569]"
              >
                Status
              </label>
              <SearchableSelect
                id="rep-stock-status"
                ariaLabel="Status"
                size="compact"
                placeholder="All Status"
                searchPlaceholder="Search status..."
                value={stockStatus}
                onChange={(val) => {
                  setStockStatus(val);
                  setPage(1);
                }}
                options={[
                  { value: '', label: 'All Status' },
                  ...STOCK_SUMMARY_STATUS_OPTIONS.map((st) => ({
                    value: st,
                    label: st,
                  })),
                ]}
              />
            </div>
          )}
          {isTransferReport ? (
            <div className="min-w-0 lg:col-span-2">
              <label
                htmlFor="rep-trf-status"
                className="mb-1 block text-xs font-medium text-[#475569]"
              >
                Transfer Status
              </label>
              <SearchableSelect
                id="rep-trf-status"
                ariaLabel="Transfer Status"
                size="compact"
                placeholder="All Applicable Statuses"
                searchPlaceholder="Search transfer status..."
                value={transferStatus}
                disabled={
                  activeReportKey === 'project-transfers' || activeReportKey === 'in-transit-stock'
                }
                onChange={(val) => {
                  setTransferStatus(val);
                  setPage(1);
                }}
                options={[
                  { value: '', label: 'All Applicable Statuses' },
                  ...TRANSFER_STATUS_OPTIONS.map((st) => ({
                    value: st,
                    label: st === 'Received / Completed' ? 'Posted' : st,
                  })),
                ]}
              />
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="rep-brand" className="mb-1 block text-xs font-medium text-[#475569]">
                  Brand
                </label>
                <SearchableSelect
                  id="rep-brand"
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
                <label htmlFor="rep-size" className="mb-1 block text-xs font-medium text-[#475569]">
                  Size
                </label>
                <SearchableSelect
                  id="rep-size"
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
                <label htmlFor="rep-color" className="mb-1 block text-xs font-medium text-[#475569]">
                  Color
                </label>
                <SearchableSelect
                  id="rep-color"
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
            </>
          )}
          <div className={isTransferReport ? 'min-w-0 sm:col-span-2 lg:col-span-3' : 'min-w-0 sm:col-span-2 lg:col-span-2'}>
            <label htmlFor="rep-search" className="mb-1 block text-xs font-medium text-[#475569]">
              Search Report Rows
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                id="rep-search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={
                  isTransferReport
                    ? 'Filter by TRF #, issue #, project, item, SKU...'
                    : 'Filter by keyword, TRF #, issue #, SKU, employee...'
                }
                className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-xs text-[#0F2942] focus:border-[#12417A] focus:outline-none focus:ring-2 focus:ring-[#12417A]/15"
              />
            </div>
          </div>
        </div>

        {supportsTransferInToggle && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EFF3F8] pt-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#0F2942]">
              <input
                id="rep-include-transfer-in"
                type="checkbox"
                checked={includeTransferIn}
                onChange={(e) => {
                  setIncludeTransferIn(e.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 rounded border-[#CBD5E1] text-[#0B2E59]"
              />
              <span>Include Transfer-In Receipts (received inter-project transfers)</span>
            </label>
            <span className="text-[11px] text-[#5A6F87]">
              Transfer-In rows are marked separately and never added to vendor purchase spend.
            </span>
          </div>
        )}
      </div>

      {/* Consolidated Stock Reconciliation Strip (single hairline-divided surface) */}
      {consolidatedSummary && (
        <div
          data-testid="consolidated-stock-reconciliation"
          className="grid divide-y divide-[#EFF3F8] rounded-xl border border-[#D8E2EE] bg-white sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x"
        >
          <div className="px-4 py-3 sm:border-b sm:border-r sm:border-[#EFF3F8] lg:border-b-0 lg:border-r-0">
            <p className="text-[11px] font-medium text-[#5A6F87]">
              Total On-Hand (All Projects){effectiveDateTo ? ` · As of ${effectiveDateTo}` : ''}
            </p>
            <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[#0B2E59]">
              {formatNumberCell(consolidatedSummary.totalOnHandQty)}
            </p>
          </div>
          <div className="px-4 py-3 sm:border-b sm:border-[#EFF3F8] lg:border-b-0">
            <p className="text-[11px] font-medium text-[#4338CA]">Total In-Transit Stock</p>
            <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[#312E81]">
              {formatNumberCell(consolidatedSummary.totalInTransitQty)}
            </p>
            <p className="text-[10px] text-[#5A6F87] font-mono tabular-nums">
              Trf In {formatNumberCell(consolidatedSummary.totalTransferInQty)} · Trf Out{' '}
              {formatNumberCell(consolidatedSummary.totalTransferOutQty)}
            </p>
          </div>
          <div className="px-4 py-3 sm:border-r sm:border-[#EFF3F8] lg:border-r-0">
            <p className="text-[11px] font-medium text-[#12417A]">
              Consolidated (On-Hand + Transit)
            </p>
            <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[#0B2E59]">
              {formatNumberCell(consolidatedSummary.totalConsolidatedQty)}
            </p>
            <p className="text-[10px] text-[#5A6F87] font-mono tabular-nums">
              Open {formatNumberCell(consolidatedSummary.totalOpeningQty)} + In{' '}
              {formatNumberCell(consolidatedSummary.totalInwardQty)} − Out{' '}
              {formatNumberCell(consolidatedSummary.totalOutwardQty)}
            </p>
          </div>
          <div className="flex flex-col justify-center px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs font-bold">
              {consolidatedSummary.isBalanced ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-[#15803D]" />
                  <span className="text-[#15803D]">Reconciled &amp; Balanced</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4 text-[#B45309]" />
                  <span className="text-[#B45309]">Check Stock Ledger</span>
                </>
              )}
            </div>
            <p className="mt-0.5 text-[10px] text-[#5A6F87]">
              {projectId || locationId
                ? 'Org-wide check across all projects and locations (zero double-counting)'
                : 'Matches Opening + Inward − Outward (zero double-counting)'}
            </p>
          </div>
        </div>
      )}

      {/* Report Table (On-Screen Paginated) */}
      <section className="no-print rounded-xl border border-[#D8E2EE] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#D8E2EE] pb-3">
          <div>
            <h2 className="text-base font-semibold text-[#0B2E59]">{reportData.title}</h2>
            <p className="text-xs text-[#5A6F87]">
              Magic Bus India Foundation ·{' '}
              {isGroupedReport && groupedView
                ? `${groupedView.totalItems} unique item(s) across ${groupedView.sections.length} categor${groupedView.sections.length === 1 ? 'y' : 'ies'}`
                : `${visibleRowCount} matching record(s)`}
              {financialYear ? ` · FY ${financialYear}` : ''}
              {dateTo ? ` · As of ${dateTo}` : ''}
            </p>
            {!fixedReportKey && reportData.subtitleNote && (
              <p className="mt-1 text-[11px] text-[#475569]">{reportData.subtitleNote}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {reportData.columns.length > 10 && (
              <span className="hidden text-[11px] text-[#5A6F87] sm:inline">
                Scroll horizontally to view all {reportData.columns.length} columns →
              </span>
            )}
            {reportData.preserveRowOrder && userSorted && (
              <button
                type="button"
                onClick={() => setUserSorted(false)}
                className="text-xs font-semibold text-[#12417A] hover:underline whitespace-nowrap"
              >
                Restore Chronological Ledger Order
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-lg border border-[#D8E2EE]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-[#0B2E59] text-white">
                {reportData.columns.map((col, cIdx) => {
                  const isNumericCol = numericColSet.has(cIdx);
                  return (
                    <th
                      key={`${col}-${cIdx}`}
                      className={`py-3 px-2.5 font-semibold whitespace-nowrap ${
                        isNumericCol ? 'text-right' : 'text-left'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (userSorted && safeSortCol === cIdx) {
                            setSortAsc((prev) => !prev);
                          } else {
                            setSortCol(cIdx);
                            setSortAsc(true);
                            setUserSorted(true);
                          }
                          setPage(1);
                        }}
                        className={`inline-flex items-center gap-1 hover:text-[#F5B800] ${
                          isNumericCol ? 'justify-end' : ''
                        }`}
                      >
                        <span>{col}</span>
                        <ArrowUpDown className="h-3 w-3 shrink-0 opacity-80" />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            {isGroupedReport && groupedView ? (
              groupedView.sections.length === 0 ? (
                <tbody>
                  <tr>
                    <td
                      colSpan={reportData.columns.length}
                      className="py-8 text-center text-[#5A6F87]"
                    >
                      No records match the current report filters.
                    </td>
                  </tr>
                </tbody>
              ) : (
                groupedView.sections.map((section) => (
                  <tbody
                    key={`grp-${section.categoryName}`}
                    data-category-section={section.categoryName}
                    className="divide-y divide-[#EFF3F8]"
                  >
                    <tr className="border-t border-[#CBD5E1] bg-[#E8F1F4]">
                      <td
                        colSpan={reportData.columns.length}
                        className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-[#0B2E59]"
                      >
                        {section.categoryName}{' '}
                        <span className="ml-1.5 font-medium normal-case tracking-normal text-[#475569]">
                          ({section.rows.length} {section.rows.length === 1 ? 'item' : 'items'})
                        </span>
                      </td>
                    </tr>
                    {section.rows.map((row, rIdx) => (
                      <tr key={`${section.categoryName}-${row[1]}-${rIdx}`} className="hover:bg-[#F8FAFC]">
                        {row.map((cell, cIdx) => {
                          const isNumeric = typeof cell === 'number' && numericColSet.has(cIdx);
                          const isItemNameCol =
                            isStockSummaryReport && reportData.columns[cIdx] === 'Item Name';
                          const isStatusCol = reportData.columns[cIdx] === 'Status';
                          const statusText = String(cell);
                          const statusTone =
                            statusText === 'Out of Stock'
                              ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                              : statusText === 'Low Stock'
                                ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                                : 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]';
                          const itemCodeVal = String(row[1] ?? '');
                          const handleOpenItemDrillDown = () => {
                            const meta =
                              reportData.itemMetaByRowKey?.[
                                `${section.categoryName}::${itemCodeVal}`
                              ] || {
                                itemId:
                                  db.items.find(
                                    (it) =>
                                      it.itemCode === itemCodeVal &&
                                      it.categoryName === section.categoryName,
                                  )?.itemId || '',
                                itemCode: itemCodeVal,
                                itemName: String(cell),
                                categoryName: section.categoryName,
                              };
                            setSelectedDrillDownItem(meta);
                          };
                          return (
                            <td
                              key={cIdx}
                              className={`py-2.5 pr-3 ${
                                isNumeric
                                  ? 'text-right font-mono tabular-nums text-[#0B2E59] whitespace-nowrap'
                                  : isStatusCol
                                    ? 'whitespace-nowrap'
                                    : cIdx === 0
                                      ? 'pl-3 w-16 text-[#5A6F87] tabular-nums whitespace-nowrap'
                                      : cIdx === 1
                                        ? 'font-mono text-[#475569] whitespace-nowrap'
                                        : 'font-medium text-[#0F2942]'
                              }`}
                            >
                              {isItemNameCol ? (
                                <button
                                  type="button"
                                  onClick={handleOpenItemDrillDown}
                                  title={`View project-wise stock summary for ${String(cell)}`}
                                  className="cursor-pointer text-left font-semibold text-[#082B50] underline decoration-[#082B50]/35 underline-offset-2 transition hover:text-[#0B2E59] hover:decoration-[#F5B800] focus:outline-none focus:ring-2 focus:ring-[#F5B800]/60 focus:rounded-sm"
                                >
                                  {String(cell)}
                                </button>
                              ) : isStatusCol ? (
                                <span
                                  className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${statusTone}`}
                                >
                                  {statusText}
                                </span>
                              ) : typeof cell === 'number' && numericColSet.has(cIdx) ? (
                                formatNumberCell(cell)
                              ) : (
                                String(cell)
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    <tr
                      data-category-subtotal={section.categoryName}
                      className="border-b border-[#CBD5E1] bg-[#F1F5F9] font-semibold text-[#0B2E59]"
                    >
                      {section.subtotalRow.map((cell, cIdx) => (
                        <td
                          key={`sub-${section.categoryName}-${cIdx}`}
                          className={`py-2 pr-3 whitespace-nowrap ${
                            numericColSet.has(cIdx) || typeof cell === 'number'
                              ? 'text-right font-mono tabular-nums'
                              : 'text-left'
                          }`}
                        >
                          {typeof cell === 'number' ? formatNumberCell(cell) : cell}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                ))
              )
            ) : (
              <tbody className="divide-y divide-[#EFF3F8]">
                {pageRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={reportData.columns.length}
                      className="py-8 text-center text-[#5A6F87]"
                    >
                      No records match the current report filters.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-[#F8FAFC]">
                      {row.map((cell, cIdx) => {
                        const isNumeric = typeof cell === 'number' || numericColSet.has(cIdx);
                        const colLabel = reportData.columns[cIdx] || '';
                        const isWideTextCol =
                          colLabel === 'Project Name' ||
                          colLabel === 'Project' ||
                          colLabel === 'Source Project' ||
                          colLabel === 'Destination Project';
                        return (
                          <td
                            key={cIdx}
                            className={`py-2.5 pr-3 ${
                              typeof cell === 'number'
                                ? 'text-right font-mono tabular-nums text-[#0B2E59] whitespace-nowrap'
                                : isNumeric
                                  ? 'text-right font-mono tabular-nums text-[#475569] whitespace-nowrap'
                                  : isWideTextCol
                                    ? 'min-w-[190px] max-w-[280px] text-[#0F2942]'
                                    : 'text-[#0F2942]'
                            }`}
                          >
                            {renderInteractiveCell(cell)}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            )}
            {totalsRow && (
              <tfoot>
                <tr
                  data-testid="report-grand-total"
                  className={`border-t-2 font-bold text-[#0B2E59] ${
                    isGroupedReport
                      ? 'border-[#0B2E59]/40 bg-[#E2E8F0]'
                      : 'border-[#CBD5E1] bg-[#F8FAFC] font-semibold'
                  }`}
                >
                  {totalsRow.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`py-2.5 pr-3 whitespace-nowrap ${
                        numericColSet.has(cIdx) || typeof cell === 'number'
                          ? 'text-right font-mono tabular-nums'
                          : 'text-left'
                      }`}
                    >
                      {typeof cell === 'number' ? formatNumberCell(cell) : cell}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {!isGroupedReport && totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between border-t border-[#D8E2EE] pt-3 text-xs text-[#475569]">
            <span>
              Page {currentPage} of {totalPages} · Showing {(currentPage - 1) * pageSize + 1}–
              {Math.min(currentPage * pageSize, filteredAndSortedRows.length)} of{' '}
              {filteredAndSortedRows.length}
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

      {/* Print-Only Full Table (all filtered rows, never clipped to 15 per page) */}
      <section className="print-only-report hidden" aria-hidden="true">
        <div className="mb-2 border-b border-slate-400 pb-1.5">
          <h1 className="text-sm font-bold text-[#0B2E59]">
            Magic Bus India Foundation — {reportData.title}
          </h1>
          <p className="text-[9px] text-slate-600">{exportSubtitle}</p>
          {reportData.subtitleNote && (
            <p className="text-[8px] text-slate-600">{reportData.subtitleNote}</p>
          )}
        </div>
        <table>
          <thead>
            <tr className="bg-[#0B2E59] text-white">
              {reportData.columns.map((col, cIdx) => (
                <th
                  key={`p-${col}-${cIdx}`}
                  className={numericColSet.has(cIdx) ? 'text-right' : 'text-left'}
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          {isGroupedReport && groupedView ? (
            groupedView.sections.map((section) => (
              <tbody key={`p-grp-${section.categoryName}`}>
                <tr className="bg-[#E8F1F4] font-bold text-[#0B2E59]">
                  <td colSpan={reportData.columns.length}>
                    Category: {section.categoryName} ({section.rows.length}{' '}
                    {section.rows.length === 1 ? 'item' : 'items'})
                  </td>
                </tr>
                {section.rows.map((row, rIdx) => (
                  <tr key={`p-${section.categoryName}-${rIdx}`}>
                    {row.map((cell, cIdx) => (
                      <td
                        key={`pc-${section.categoryName}-${rIdx}-${cIdx}`}
                        className={
                          typeof cell === 'number' && numericColSet.has(cIdx)
                            ? 'text-right font-mono tabular-nums'
                            : 'text-left'
                        }
                      >
                        {typeof cell === 'number' && numericColSet.has(cIdx)
                          ? formatNumberCell(cell)
                          : String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="bg-[#F1F5F9] font-semibold text-[#0B2E59]">
                  {section.subtotalRow.map((cell, cIdx) => (
                    <td
                      key={`psub-${section.categoryName}-${cIdx}`}
                      className={
                        typeof cell === 'number' || numericColSet.has(cIdx)
                          ? 'text-right font-mono tabular-nums'
                          : 'text-left'
                      }
                    >
                      {typeof cell === 'number' ? formatNumberCell(cell) : String(cell)}
                    </td>
                  ))}
                </tr>
              </tbody>
            ))
          ) : (
            <tbody>
              {filteredAndSortedRows.map((row, rIdx) => (
                <tr key={`pr-${rIdx}`}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={`pc-${cIdx}`}
                      className={
                        typeof cell === 'number' || numericColSet.has(cIdx)
                          ? 'text-right font-mono tabular-nums'
                          : 'text-left'
                      }
                    >
                      {typeof cell === 'number' ? formatNumberCell(cell) : String(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          )}
          {totalsRow && (
            <tfoot>
              <tr className="bg-slate-100 font-bold">
                {totalsRow.map((cell, cIdx) => (
                  <td
                    key={`pf-${cIdx}`}
                    className={
                      typeof cell === 'number' || numericColSet.has(cIdx)
                        ? 'text-right font-mono tabular-nums'
                        : 'text-left'
                    }
                  >
                    {typeof cell === 'number' ? formatNumberCell(cell) : String(cell)}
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

      <ItemProjectStockModal
        db={db}
        item={selectedDrillDownItem}
        filters={{
          financialYear: financialYear || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          projectId: projectId || undefined,
          locationId: locationId || undefined,
          categoryName: categoryName || undefined,
          brand: brand || undefined,
          size: size || undefined,
          color: color || undefined,
          stockStatus: isStockSummaryReport ? stockStatus || undefined : undefined,
        }}
        filterSummary={activeFilterSummary}
        onClose={() => setSelectedDrillDownItem(null)}
      />

      {isStockSummaryReport && groupedView && (
        <StockSummaryPrintModal
          open={showStockSummaryPrint}
          onClose={() => setShowStockSummaryPrint(false)}
          title={reportData.title}
          columns={reportData.columns}
          sections={groupedView.sections}
          grandTotalRow={groupedView.grandTotalRow}
          totalItems={groupedView.totalItems}
          consolidatedSummary={consolidatedSummary}
          meta={{
            generatedDate,
            financialYear: financialYear || undefined,
            periodLabel: formatStockSummaryReportPeriod({
              financialYear,
              dateFrom,
              dateTo,
              openingStockDate: findEarliestOpeningStockDate(db.openingStock, {
                projectId,
                locationId,
                locations: db.locations,
              }),
              todayDate: generatedDate,
            }).combinedLabel,
            projectLabel: projectId
              ? formatProjectLabel(projectId, projectNameById.get(projectId))
              : 'All Projects',
            locationLabel: locationId
              ? locationId === UNSPECIFIED_LOCATION_FILTER
                ? UNSPECIFIED_LOCATION_LABEL
                : (() => {
                    const loc = (db.locations || []).find((l) => l.locationId === locationId);
                    return loc ? formatLocationLabel(loc) : locationId;
                  })()
              : 'All Locations',
            categoryLabel: categoryName || undefined,
            itemLabel: itemId
              ? (() => {
                  const it = db.items.find((i) => i.itemId === itemId);
                  return it ? `${it.itemCode} — ${it.itemName}` : itemId;
                })()
              : undefined,
            statusLabel: stockStatus || 'All Statuses',
            variantFilterLabel:
              [
                brand ? `Brand: ${brand}` : '',
                size ? `Size: ${size}` : '',
                color ? `Color: ${color}` : '',
              ]
                .filter(Boolean)
                .join(' · ') || undefined,
            searchLabel: search.trim() || undefined,
            subtitleNote: reportData.subtitleNote,
          }}
        />
      )}
    </div>
  );
}
