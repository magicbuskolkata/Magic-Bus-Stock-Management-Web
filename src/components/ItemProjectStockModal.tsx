import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Printer,
  Search,
  X,
} from 'lucide-react';
import type { StockDatabase } from '../types/inventory';
import {
  buildItemProjectStockSummary,
  buildProjectItemVariantStockSummary,
  type ReportFilterOptions,
  type StockSummaryItemRef,
} from '../utils/reportBuilders';
import { exportTableToExcel, exportTableToPdf } from '../utils/excelAndPdf';
import { getVariantAttributesLabel, stripVariantSkuPrefix } from '../utils/stockEngine';
import { SearchableSelect } from './SearchableSelect';

interface ItemProjectStockModalProps {
  db: StockDatabase;
  item: StockSummaryItemRef | null;
  filters: ReportFilterOptions;
  filterSummary: string;
  onClose: () => void;
}

type ItemSortField = 'projectName' | 'availableStock';
type ProjectSortField = 'itemName' | 'variant' | 'availableStock';

interface SelectedProjectRef {
  projectId: string;
  projectName: string;
}

function formatQty(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString('en-IN', { maximumFractionDigits: 4 }) : '0';
}

function getStatusBadgeClass(status: string): string {
  if (status === 'Out of Stock') return 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]';
  if (status === 'Low Stock') return 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]';
  return 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]';
}

export function ItemProjectStockModal({
  db,
  item,
  filters,
  filterSummary,
  onClose,
}: ItemProjectStockModalProps) {
  // Level 1 state (Item -> Project-wise Stock Summary)
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<ItemSortField>('projectName');
  const [sortAsc, setSortAsc] = useState(true);

  // Level 2 state (Project Name Click -> Item & Variant-wise Stock Summary)
  const [selectedProject, setSelectedProject] = useState<SelectedProjectRef | null>(null);
  const [projSearch, setProjSearch] = useState('');
  const [projSortField, setProjSortField] = useState<ProjectSortField>('itemName');
  const [projSortAsc, setProjSortAsc] = useState(true);
  const [projStatusFilter, setProjStatusFilter] = useState<string>('');

  useEffect(() => {
    setSearch('');
    setSortField('projectName');
    setSortAsc(true);
    setSelectedProject(null);
    setProjSearch('');
    setProjSortField('itemName');
    setProjSortAsc(true);
    setProjStatusFilter('');
  }, [item?.itemId, item?.itemCode]);

  useEffect(() => {
    if (selectedProject) {
      setProjSearch('');
      setProjSortField('itemName');
      setProjSortAsc(true);
      setProjStatusFilter(filters.stockStatus || '');
    }
  }, [selectedProject?.projectId, filters.stockStatus]);

  useEffect(() => {
    if (!item) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedProject) {
          setSelectedProject(null);
        } else {
          onClose();
        }
      }
    };
    const handleAfterPrint = () => {
      document.body.classList.remove('printing-item-modal');
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('printing-item-modal');
    };
  }, [item, selectedProject, onClose]);

  const summary = useMemo(() => {
    if (!item) return null;
    return buildItemProjectStockSummary(db, item, filters);
  }, [db, item, filters]);

  const visibleRows = useMemo(() => {
    if (!summary) return [];
    const q = search.trim().toLowerCase();
    const filtered = q
      ? summary.rows.filter(
          (r) =>
            r.projectId.toLowerCase().includes(q) ||
            r.projectName.toLowerCase().includes(q) ||
            r.variant.toLowerCase().includes(q) ||
            r.status.toLowerCase().includes(q),
        )
      : summary.rows;

    const sorted = [...filtered].sort((a, b) => {
      const cmp =
        sortField === 'availableStock'
          ? a.availableStock - b.availableStock
          : a.projectName.localeCompare(b.projectName);
      if (cmp !== 0) return sortAsc ? cmp : -cmp;
      return a.projectId.localeCompare(b.projectId);
    });

    return sorted.map((r, idx) => ({ ...r, slNo: idx + 1 }));
  }, [summary, search, sortField, sortAsc]);

  const visibleTotals = useMemo(() => {
    let opening = 0;
    let inward = 0;
    let outward = 0;
    let available = 0;
    for (const r of visibleRows) {
      opening += r.openingQty;
      inward += r.inwardQty;
      outward += r.outwardQty;
      available += r.availableStock;
    }
    return {
      openingQty: Number(opening.toFixed(4)),
      inwardQty: Number(inward.toFixed(4)),
      outwardQty: Number(outward.toFixed(4)),
      availableStock: Number(available.toFixed(4)),
    };
  }, [visibleRows]);

  const projectSummary = useMemo(() => {
    if (!item || !selectedProject) return null;
    return buildProjectItemVariantStockSummary(
      db,
      {
        projectId: selectedProject.projectId,
        projectName: selectedProject.projectName,
        itemId: item.itemId,
        itemCode: item.itemCode,
        itemName: item.itemName,
      },
      {
        ...filters,
        itemId: item.itemId,
        stockStatus: projStatusFilter || undefined,
      },
    );
  }, [db, item, selectedProject, filters, projStatusFilter]);

  const variantById = useMemo(
    () => new Map((db.variants || []).map((v) => [v.variantId, v])),
    [db.variants],
  );

  const formatVariantNoSku = (row: {
    variantId: string;
    variantSku: string;
    variant: string;
  }): string => {
    const vObj = row.variantId && row.variantId !== '-' ? variantById.get(row.variantId) : undefined;
    if (vObj) {
      const attrs = getVariantAttributesLabel(vObj);
      if (attrs) return attrs;
    }
    return stripVariantSkuPrefix(row.variant, row.variantSku);
  };

  const visibleProjectRows = useMemo(() => {
    if (!projectSummary) return [];
    const q = projSearch.trim().toLowerCase();
    const filtered = q
      ? projectSummary.rows.filter(
          (r) =>
            r.itemName.toLowerCase().includes(q) ||
            r.itemCode.toLowerCase().includes(q) ||
            r.variant.toLowerCase().includes(q) ||
            formatVariantNoSku(r).toLowerCase().includes(q) ||
            r.categoryName.toLowerCase().includes(q) ||
            r.unit.toLowerCase().includes(q) ||
            r.status.toLowerCase().includes(q),
        )
      : projectSummary.rows;

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (projSortField === 'availableStock') {
        cmp = a.availableStock - b.availableStock;
      } else if (projSortField === 'variant') {
        cmp = formatVariantNoSku(a).localeCompare(formatVariantNoSku(b));
      } else {
        cmp = a.itemName.localeCompare(b.itemName);
      }
      if (cmp !== 0) return projSortAsc ? cmp : -cmp;
      return (
        a.itemName.localeCompare(b.itemName) ||
        formatVariantNoSku(a).localeCompare(formatVariantNoSku(b)) ||
        a.itemCode.localeCompare(b.itemCode)
      );
    });
  }, [projectSummary, projSearch, projSortField, projSortAsc, variantById]);

  const visibleProjectTotals = useMemo(() => {
    let opening = 0;
    let inward = 0;
    let outward = 0;
    let available = 0;
    for (const r of visibleProjectRows) {
      opening += r.openingQty;
      inward += r.inwardQty;
      outward += r.outwardQty;
      available += r.availableStock;
    }
    return {
      openingQty: Number(opening.toFixed(4)),
      inwardQty: Number(inward.toFixed(4)),
      outwardQty: Number(outward.toFixed(4)),
      availableStock: Number(available.toFixed(4)),
    };
  }, [visibleProjectRows]);

  if (!item || !summary) return null;

  const isProjectView = Boolean(selectedProject && projectSummary);

  const handleSortToggle = (field: ItemSortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === 'projectName');
    }
  };

  const handleProjectSortToggle = (field: ProjectSortField) => {
    if (projSortField === field) {
      setProjSortAsc((prev) => !prev);
    } else {
      setProjSortField(field);
      setProjSortAsc(field !== 'availableStock');
    }
  };

  const handlePrint = () => {
    document.body.classList.add('printing-item-modal');
    window.print();
    window.setTimeout(() => {
      document.body.classList.remove('printing-item-modal');
    }, 300);
  };

  const generatedDate = new Date().toISOString().slice(0, 10);

  // Level 1 export data
  const safeCode = summary.itemCode.replace(/[^A-Za-z0-9_-]/g, '_') || 'Item';
  const subtitleParts = [
    `Item: ${summary.itemName} (${summary.itemCode})`,
    `Category: ${summary.categoryName || 'Uncategorized'}`,
    `Min Stock Level: ${formatQty(summary.minStockLevel)}`,
    `Projects: ${visibleRows.length}`,
  ];
  if (filterSummary) subtitleParts.push(filterSummary);
  if (search.trim()) subtitleParts.push(`Project Search: "${search.trim()}"`);
  const exportSubtitle = `Generated on ${generatedDate} · ${subtitleParts.join(' · ')}`;

  const exportRows: Array<Array<string | number>> = visibleRows.map((r) => [
    r.slNo,
    r.projectId,
    r.projectName,
    r.openingQty,
    r.inwardQty,
    r.outwardQty,
    r.availableStock,
    r.status,
  ]);
  const totalsRow: Array<string | number> | null =
    visibleRows.length > 0
      ? [
          '',
          '',
          `Grand Total (${visibleRows.length} ${visibleRows.length === 1 ? 'project' : 'projects'})`,
          visibleTotals.openingQty,
          visibleTotals.inwardQty,
          visibleTotals.outwardQty,
          visibleTotals.availableStock,
          '',
        ]
      : null;

  // Level 2 export data
  const safeProjectCode = (selectedProject?.projectId || 'Project').replace(
    /[^A-Za-z0-9_-]/g,
    '_',
  );
  const projectSubtitleParts = projectSummary
    ? [
        `Item: ${summary.itemName} (${summary.itemCode})`,
        `Project: ${projectSummary.projectName} (${projectSummary.projectId})`,
        `Rows: ${visibleProjectRows.length}`,
      ]
    : [];
  if (filterSummary) projectSubtitleParts.push(filterSummary);
  if (projStatusFilter) projectSubtitleParts.push(`Status: ${projStatusFilter}`);
  if (projSearch.trim()) projectSubtitleParts.push(`Search: "${projSearch.trim()}"`);
  const projectExportSubtitle = `Generated on ${generatedDate} · ${projectSubtitleParts.join(' · ')}`;

  const projectExportRows: Array<Array<string | number>> = visibleProjectRows.map((r) => [
    r.projectName,
    r.itemName,
    formatVariantNoSku(r),
    r.openingQty,
    r.inwardQty,
    r.outwardQty,
    r.availableStock,
    r.unit || '—',
    r.status,
  ]);
  const projectTotalsRow: Array<string | number> | null =
    visibleProjectRows.length > 0
      ? [
          `Grand Total (${visibleProjectRows.length} ${visibleProjectRows.length === 1 ? 'row' : 'rows'})`,
          '',
          '',
          visibleProjectTotals.openingQty,
          visibleProjectTotals.inwardQty,
          visibleProjectTotals.outwardQty,
          visibleProjectTotals.availableStock,
          '',
          '',
        ]
      : null;

  const handleExportExcel = () => {
    if (isProjectView && projectSummary) {
      exportTableToExcel(
        `MagicBus_VariantStock_${safeCode}_${safeProjectCode}`,
        `Variant Stock - ${summary.itemCode}`.slice(0, 31),
        projectSummary.columns,
        projectExportRows,
        {
          title: `Magic Bus India Foundation — Variant-wise Stock Details: ${summary.itemName} (${summary.itemCode}) — ${projectSummary.projectName} (${projectSummary.projectId})`,
          subtitle: projectExportSubtitle,
          totalsRow: projectTotalsRow,
          numericColIndices: [3, 4, 5, 6],
          rowMeta: visibleProjectRows.map(() => 'data'),
        },
      );
      return;
    }

    exportTableToExcel(
      `MagicBus_ProjectStock_${safeCode}`,
      `Project Stock - ${summary.itemCode}`.slice(0, 31),
      summary.columns,
      exportRows,
      {
        title: `Magic Bus India Foundation — Project-wise Stock Summary: ${summary.itemName} (${summary.itemCode})`,
        subtitle: exportSubtitle,
        totalsRow,
        numericColIndices: [3, 4, 5, 6],
        rowMeta: visibleRows.map(() => 'data'),
      },
    );
  };

  const handleExportPdf = () => {
    if (isProjectView && projectSummary) {
      exportTableToPdf(
        `MagicBus_VariantStock_${safeCode}_${safeProjectCode}`,
        `Variant-wise Stock Details — ${summary.itemName} (${summary.itemCode})`,
        projectExportSubtitle,
        projectSummary.columns,
        projectExportRows,
        {
          totalsRow: projectTotalsRow,
          numericColIndices: [3, 4, 5, 6],
          rowMeta: visibleProjectRows.map(() => 'data'),
        },
      );
      return;
    }

    exportTableToPdf(
      `MagicBus_ProjectStock_${safeCode}`,
      `Project-wise Stock Summary — ${summary.itemName} (${summary.itemCode})`,
      exportSubtitle,
      summary.columns,
      exportRows,
      {
        totalsRow,
        numericColIndices: [3, 4, 5, 6],
        rowMeta: visibleRows.map(() => 'data'),
      },
    );
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="item-project-modal-title"
        onClick={onClose}
        className="no-print mb-modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-[#082B50]/60 p-3 sm:p-6 backdrop-blur-[2px]"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="mb-modal-dialog-in flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[#CBD5E1] bg-white shadow-2xl"
        >
          {/* Header — Magic Bus Navy Blue with subtle Gold accent */}
          <div className="flex items-start justify-between gap-4 border-b-2 border-[#F5B800] bg-[#082B50] px-5 py-4 text-white">
            <div className="min-w-0 flex-1">
              {isProjectView && projectSummary ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-300">
                    <button
                      type="button"
                      onClick={() => setSelectedProject(null)}
                      className="cursor-pointer hover:text-[#F5B800] hover:underline"
                    >
                      {summary.itemName} ({summary.itemCode})
                    </button>
                    <ChevronRight className="h-3 w-3 text-[#F5B800]" />
                    <span className="font-semibold uppercase tracking-wider text-[#F5B800]">
                      Item Variant Details
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <h2
                      id="item-project-modal-title"
                      className="text-lg font-bold leading-tight text-white"
                    >
                      {summary.itemName}
                    </h2>
                    <span className="inline-flex items-center rounded border border-[#F5B800]/50 bg-[#F5B800]/15 px-2 py-0.5 font-mono text-xs font-semibold text-[#F5B800]">
                      {summary.itemCode}
                    </span>
                    <span className="text-xs font-medium text-slate-300">under</span>
                    <span className="text-sm font-semibold text-white">
                      {projectSummary.projectName}
                    </span>
                    <span className="inline-flex items-center rounded border border-white/25 bg-white/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-100">
                      {projectSummary.projectId}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-200">
                    Showing only variants belonging to{' '}
                    <span className="font-semibold text-white">{summary.itemName}</span> under this
                    project. Each variant is calculated separately and never combined.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#F5B800]">
                    Project-wise Stock Summary
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <h2
                      id="item-project-modal-title"
                      className="text-lg font-bold leading-tight text-white"
                    >
                      {summary.itemName}
                    </h2>
                    <span className="inline-flex items-center rounded border border-[#F5B800]/50 bg-[#F5B800]/15 px-2 py-0.5 font-mono text-xs font-semibold text-[#F5B800]">
                      {summary.itemCode}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-200">
                    Category:{' '}
                    <span className="font-medium text-white">
                      {summary.categoryName || 'Uncategorized'}
                    </span>
                    {summary.unit ? (
                      <>
                        {' '}
                        · Unit: <span className="font-medium text-white">{summary.unit}</span>
                      </>
                    ) : null}{' '}
                    · Min Stock Level:{' '}
                    <span className="font-mono font-semibold text-[#F5B800]">
                      {formatQty(summary.minStockLevel)}
                    </span>
                  </p>
                </>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {isProjectView && (
                <button
                  type="button"
                  onClick={() => setSelectedProject(null)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/25 bg-white/10 px-2.5 text-xs font-semibold text-white transition hover:bg-white/20"
                >
                  <ArrowLeft className="h-3.5 w-3.5 text-[#F5B800]" />
                  Back
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close project-wise stock summary"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white transition hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Active Filters & Action Toolbar */}
          <div className="border-b border-[#E2E8F0] bg-[#F4F7FB] px-5 py-3">
            {filterSummary && (
              <p className="mb-2.5 text-[11px] font-medium text-[#334155]">
                Active Filters: <span className="text-[#082B50]">{filterSummary}</span>
              </p>
            )}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
                {isProjectView ? (
                  <>
                    <div className="relative w-full sm:max-w-xs">
                      <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                      <input
                        id="proj-item-var-search"
                        type="text"
                        value={projSearch}
                        onChange={(e) => setProjSearch(e.target.value)}
                        placeholder="Search variant, SKU, unit, or status..."
                        className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-xs text-[#0F2942] focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
                      />
                    </div>
                    <SearchableSelect
                      ariaLabel="Filter by stock status"
                      size="compact"
                      className="sm:w-40"
                      placeholder="All Status"
                      searchPlaceholder="Search status..."
                      value={projStatusFilter}
                      onChange={setProjStatusFilter}
                      options={[
                        { value: '', label: 'All Status' },
                        { value: 'In Stock', label: 'In Stock' },
                        { value: 'Low Stock', label: 'Low Stock' },
                        { value: 'Out of Stock', label: 'Out of Stock' },
                      ]}
                    />
                  </>
                ) : (
                  <div className="relative w-full sm:max-w-xs">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      id="item-proj-search"
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search project ID, name, or variant..."
                      className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-xs text-[#0F2942] focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
                    />
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrint}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#082B50] hover:bg-slate-50 whitespace-nowrap"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#082B50] hover:bg-slate-50 whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#15803D]" />
                  Export Excel
                </button>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#082B50] px-3.5 text-xs font-semibold text-white hover:bg-[#0E3F73] whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5 text-[#F5B800]" />
                  Export PDF
                </button>
              </div>
            </div>
          </div>

          {/* Scrollable Table Body */}
          <div className="min-h-0 flex-1 overflow-auto p-5">
            {isProjectView && projectSummary ? (
              <>
                <div className="overflow-x-auto rounded-lg border border-[#D8E2EE]">
                  <table
                    data-testid="project-item-variant-table"
                    className="w-full border-collapse text-left text-xs"
                  >
                    <thead>
                      <tr className="bg-[#0B2E59] text-white">
                        <th className="py-3 pl-3 pr-3 font-semibold whitespace-nowrap">
                          Project Name
                        </th>
                        <th className="py-3 pr-3 font-semibold whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleProjectSortToggle('itemName')}
                            className={`inline-flex items-center gap-1 hover:text-[#F5B800] ${
                              projSortField === 'itemName' ? 'text-[#F5B800]' : ''
                            }`}
                          >
                            <span>Item Name</span>
                            <ArrowUpDown className="h-3 w-3 shrink-0 opacity-80" />
                          </button>
                        </th>
                        <th className="py-3 pr-3 font-semibold whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleProjectSortToggle('variant')}
                            className={`inline-flex items-center gap-1 hover:text-[#F5B800] ${
                              projSortField === 'variant' ? 'text-[#F5B800]' : ''
                            }`}
                          >
                            <span>Variant</span>
                            <ArrowUpDown className="h-3 w-3 shrink-0 opacity-80" />
                          </button>
                        </th>
                        <th className="py-3 pr-3 text-right font-semibold whitespace-nowrap">
                          Opening Stock
                        </th>
                        <th className="py-3 pr-3 text-right font-semibold whitespace-nowrap">
                          Total Inward
                        </th>
                        <th className="py-3 pr-3 text-right font-semibold whitespace-nowrap">
                          Total Outward
                        </th>
                        <th className="py-3 pr-3 text-right font-semibold whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleProjectSortToggle('availableStock')}
                            className={`inline-flex items-center justify-end gap-1 hover:text-[#F5B800] ${
                              projSortField === 'availableStock' ? 'text-[#F5B800]' : ''
                            }`}
                          >
                            <span>Available Stock</span>
                            <ArrowUpDown className="h-3 w-3 shrink-0 opacity-80" />
                          </button>
                        </th>
                        <th className="py-3 pr-3 font-semibold whitespace-nowrap">Unit</th>
                        <th className="py-3 pl-2 pr-3 font-semibold whitespace-nowrap">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFF3F8]">
                      {visibleProjectRows.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-10 text-center text-[#5A6F87]">
                            No stock or variant records found for <strong>{summary.itemName}</strong>{' '}
                            under this project matching the selected filters.
                          </td>
                        </tr>
                      ) : (
                        visibleProjectRows.map((row, idx) => (
                          <tr
                            key={`${row.projectId}-${row.itemId || row.itemCode}-${row.variantId}-${row.variantSku}-${idx}`}
                            className="hover:bg-[#F4F7FB] align-top"
                          >
                            <td className="min-w-[160px] py-2.5 pl-3 pr-3 font-medium text-[#082B50]">
                              {row.projectName}
                            </td>
                            <td className="min-w-[170px] py-2.5 pr-3">
                              <div className="font-semibold text-[#0F2942]">{row.itemName}</div>
                              {row.itemCode && row.itemCode !== '-' && (
                                <div className="font-mono text-[10px] text-[#64748B]">
                                  {row.itemCode}
                                </div>
                              )}
                            </td>
                            <td className="min-w-[170px] py-2.5 pr-3 text-[#334155]">
                              {(() => {
                                const variantText = formatVariantNoSku(row);
                                return variantText && variantText !== 'N/A' ? (
                                  <span className="inline-block rounded bg-[#EEF3F9] px-1.5 py-0.5 text-[11px] font-medium text-[#082B50]">
                                    {variantText}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-[#64748B]">N/A</span>
                                );
                              })()}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0F2942] whitespace-nowrap">
                              {formatQty(row.openingQty)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0F2942] whitespace-nowrap">
                              {formatQty(row.inwardQty)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0F2942] whitespace-nowrap">
                              {formatQty(row.outwardQty)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono font-semibold tabular-nums text-[#082B50] whitespace-nowrap">
                              {formatQty(row.availableStock)}
                            </td>
                            <td className="py-2.5 pr-3 text-[#475569] whitespace-nowrap">
                              {row.unit || '—'}
                            </td>
                            <td className="py-2.5 pl-2 pr-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${getStatusBadgeClass(row.status)}`}
                              >
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {projectTotalsRow && (
                      <tfoot>
                        <tr
                          data-testid="project-item-variant-grand-total"
                          className="border-t-2 border-[#082B50]/30 bg-[#E8EFF7] font-bold text-[#082B50]"
                        >
                          <td className="py-2.5 pl-3 pr-3 whitespace-nowrap">
                            {projectTotalsRow[0]}
                          </td>
                          <td className="py-2.5 pr-3" />
                          <td className="py-2.5 pr-3" />
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatQty(visibleProjectTotals.openingQty)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatQty(visibleProjectTotals.inwardQty)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatQty(visibleProjectTotals.outwardQty)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatQty(visibleProjectTotals.availableStock)}
                          </td>
                          <td className="py-2.5 pr-3" />
                          <td className="py-2.5 pl-2 pr-3" />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
                <p className="mt-2.5 text-[11px] text-[#5A6F87]">
                  Available Stock = Opening Stock + Total Inward − Total Outward. Showing only
                  variants for <strong>{summary.itemName} ({summary.itemCode})</strong> under{' '}
                  <strong>{projectSummary.projectName}</strong>.
                </p>
              </>
            ) : (
              <>
                <div className="overflow-x-auto rounded-lg border border-[#D8E2EE]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="bg-[#0B2E59] text-white">
                        <th className="w-16 py-3 pl-3 pr-2 font-semibold whitespace-nowrap">
                          Sl. No.
                        </th>
                        <th className="py-3 pr-3 font-semibold whitespace-nowrap">Project ID</th>
                        <th className="py-3 pr-3 font-semibold whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortToggle('projectName')}
                            className={`inline-flex items-center gap-1 hover:text-[#F5B800] ${
                              sortField === 'projectName' ? 'text-[#F5B800]' : ''
                            }`}
                          >
                            <span>Project Name</span>
                            <ArrowUpDown className="h-3 w-3 shrink-0 opacity-80" />
                          </button>
                        </th>
                        <th className="py-3 pr-3 text-right font-semibold whitespace-nowrap">
                          Opening Stock
                        </th>
                        <th className="py-3 pr-3 text-right font-semibold whitespace-nowrap">
                          Inward Qty
                        </th>
                        <th className="py-3 pr-3 text-right font-semibold whitespace-nowrap">
                          Outward Qty
                        </th>
                        <th className="py-3 pr-3 text-right font-semibold whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortToggle('availableStock')}
                            className={`inline-flex items-center justify-end gap-1 hover:text-[#F5B800] ${
                              sortField === 'availableStock' ? 'text-[#F5B800]' : ''
                            }`}
                          >
                            <span>Available Stock</span>
                            <ArrowUpDown className="h-3 w-3 shrink-0 opacity-80" />
                          </button>
                        </th>
                        <th className="py-3 pl-2 pr-3 font-semibold whitespace-nowrap">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFF3F8]">
                      {visibleRows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-[#5A6F87]">
                            No projects have stock activity for this item matching the selected
                            filters.
                          </td>
                        </tr>
                      ) : (
                        visibleRows.map((row) => (
                          <tr key={row.projectId} className="hover:bg-[#F4F7FB] align-top">
                            <td className="py-2.5 pl-3 pr-2 tabular-nums text-[#5A6F87] whitespace-nowrap">
                              {row.slNo}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[#475569] whitespace-nowrap">
                              {row.projectId}
                            </td>
                            <td className="min-w-[180px] py-2.5 pr-3 font-medium text-[#082B50]">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedProject({
                                    projectId: row.projectId,
                                    projectName: row.projectName,
                                  })
                                }
                                title={`View variant-wise stock details for ${summary.itemName} under ${row.projectName}`}
                                className="group cursor-pointer text-left font-semibold text-[#082B50] underline decoration-[#082B50]/35 underline-offset-2 transition hover:text-[#0B2E59] hover:decoration-[#F5B800] focus:outline-none focus:ring-2 focus:ring-[#F5B800]/60 focus:rounded-sm"
                              >
                                <span>{row.projectName}</span>
                                <ChevronRight className="ml-0.5 inline-block h-3.5 w-3.5 align-middle text-[#082B50]/50 transition group-hover:translate-x-0.5 group-hover:text-[#F5B800]" />
                              </button>
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0F2942] whitespace-nowrap">
                              {formatQty(row.openingQty)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0F2942] whitespace-nowrap">
                              {formatQty(row.inwardQty)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0F2942] whitespace-nowrap">
                              {formatQty(row.outwardQty)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono font-semibold tabular-nums text-[#082B50] whitespace-nowrap">
                              {formatQty(row.availableStock)}
                            </td>
                            <td className="py-2.5 pl-2 pr-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${getStatusBadgeClass(row.status)}`}
                              >
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {totalsRow && (
                      <tfoot>
                        <tr
                          data-testid="item-project-grand-total"
                          className="border-t-2 border-[#082B50]/30 bg-[#E8EFF7] font-bold text-[#082B50]"
                        >
                          <td className="py-2.5 pl-3 pr-2" />
                          <td className="py-2.5 pr-3" />
                          <td className="py-2.5 pr-3 whitespace-nowrap">{totalsRow[2]}</td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatQty(visibleTotals.openingQty)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatQty(visibleTotals.inwardQty)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatQty(visibleTotals.outwardQty)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatQty(visibleTotals.availableStock)}
                          </td>
                          <td className="py-2.5 pl-2 pr-3" />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
                <p className="mt-2.5 text-[11px] text-[#5A6F87]">
                  Click any <strong>Project Name</strong> to view variant-wise stock details for{' '}
                  <strong>{summary.itemName}</strong> under that project. Available Stock = Opening
                  Stock + Inward Qty − Outward Qty.
                </p>
              </>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
            {isProjectView ? (
              <>
                <span className="text-xs text-[#5A6F87]">
                  Showing <strong className="text-[#082B50]">{visibleProjectRows.length}</strong>{' '}
                  {visibleProjectRows.length === 1 ? 'record' : 'records'} for{' '}
                  <strong className="text-[#082B50]">{summary.itemName}</strong>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedProject(null)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#082B50] px-4 text-xs font-semibold text-white transition hover:bg-[#0E3F73]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-[#F5B800]" />
                    Back to Project-wise Summary
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex h-9 items-center rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-xs font-medium text-[#082B50] transition hover:bg-slate-50"
                  >
                    Close
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="text-xs text-[#5A6F87]">
                  Showing <strong className="text-[#082B50]">{visibleRows.length}</strong>{' '}
                  {visibleRows.length === 1 ? 'project' : 'projects'}
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#082B50] px-4 text-xs font-semibold text-white transition hover:bg-[#0E3F73]"
                >
                  <ArrowLeft className="h-3.5 w-3.5 text-[#F5B800]" />
                  Back to Stock Summary Report
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Print-Only Drill-Down Table */}
      <section className="print-only-item-modal hidden" aria-hidden="true">
        {isProjectView && projectSummary ? (
          <>
            <div className="mb-2 border-b-2 border-[#082B50] pb-1.5">
              <h1 className="text-sm font-bold text-[#082B50]">
                Magic Bus India Foundation — Item Variant Stock Details
              </h1>
              <p className="text-[10px] font-semibold text-[#0B2E59]">
                {summary.itemName} ({summary.itemCode}) · {projectSummary.projectName} (
                {projectSummary.projectId})
              </p>
              <p className="text-[9px] text-slate-600">{projectExportSubtitle}</p>
            </div>
            <table>
              <thead>
                <tr className="bg-[#082B50] text-white">
                  {projectSummary.columns.map((col, idx) => (
                    <th
                      key={`pm-proj-${col}`}
                      className={idx >= 3 && idx <= 6 ? 'text-right' : 'text-left'}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleProjectRows.map((row, idx) => (
                  <tr
                    key={`pmr-proj-${row.projectId}-${row.itemId || row.itemCode}-${row.variantId}-${row.variantSku}-${idx}`}
                  >
                    <td>{row.projectName}</td>
                    <td>{row.itemName}</td>
                    <td>{formatVariantNoSku(row)}</td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(row.openingQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(row.inwardQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(row.outwardQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(row.availableStock)}
                    </td>
                    <td>{row.unit || '—'}</td>
                    <td>{row.status}</td>
                  </tr>
                ))}
              </tbody>
              {projectTotalsRow && (
                <tfoot>
                  <tr className="bg-[#E8EFF7] font-bold text-[#082B50]">
                    <td>{projectTotalsRow[0]}</td>
                    <td />
                    <td />
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(visibleProjectTotals.openingQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(visibleProjectTotals.inwardQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(visibleProjectTotals.outwardQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(visibleProjectTotals.availableStock)}
                    </td>
                    <td />
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </>
        ) : (
          <>
            <div className="mb-2 border-b-2 border-[#082B50] pb-1.5">
              <h1 className="text-sm font-bold text-[#082B50]">
                Magic Bus India Foundation — Project-wise Stock Summary
              </h1>
              <p className="text-[10px] font-semibold text-[#0B2E59]">
                {summary.itemName} ({summary.itemCode}) · Category:{' '}
                {summary.categoryName || 'Uncategorized'} · Min Stock Level:{' '}
                {formatQty(summary.minStockLevel)}
              </p>
              <p className="text-[9px] text-slate-600">{exportSubtitle}</p>
            </div>
            <table>
              <thead>
                <tr className="bg-[#082B50] text-white">
                  {summary.columns.map((col, idx) => (
                    <th
                      key={`pm-${col}`}
                      className={idx >= 3 && idx <= 6 ? 'text-right' : 'text-left'}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={`pmr-${row.projectId}`}>
                    <td>{row.slNo}</td>
                    <td className="font-mono">{row.projectId}</td>
                    <td>{row.projectName}</td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(row.openingQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(row.inwardQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(row.outwardQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(row.availableStock)}
                    </td>
                    <td>{row.status}</td>
                  </tr>
                ))}
              </tbody>
              {totalsRow && (
                <tfoot>
                  <tr className="bg-[#E8EFF7] font-bold text-[#082B50]">
                    <td />
                    <td />
                    <td>{totalsRow[2]}</td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(visibleTotals.openingQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(visibleTotals.inwardQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(visibleTotals.outwardQty)}
                    </td>
                    <td className="text-right font-mono tabular-nums">
                      {formatQty(visibleTotals.availableStock)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </>
        )}
      </section>
    </>
  );
}
