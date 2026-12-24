import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Printer, SlidersHorizontal, X } from 'lucide-react';
import type { ConsolidatedStockSummary } from '../utils/interProjectTransfer';
import type { ReportCategorySection } from '../utils/reportBuilders';
import { formatRequisitionDate, MAGIC_BUS_LOGO_SRC } from '../utils/requisitionForm';

export interface StockSummaryPrintMeta {
  generatedDate: string;
  financialYear?: string;
  periodLabel?: string;
  projectLabel?: string;
  locationLabel?: string;
  categoryLabel?: string;
  itemLabel?: string;
  statusLabel?: string;
  variantFilterLabel?: string;
  searchLabel?: string;
  subtitleNote?: string;
}

interface StockSummaryPrintModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  columns: string[];
  sections: ReportCategorySection[];
  grandTotalRow: Array<string | number> | null;
  totalItems: number;
  meta: StockSummaryPrintMeta;
  consolidatedSummary?: ConsolidatedStockSummary | null;
  defaultPreparedBy?: string;
}

function formatQty(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('en-IN', { maximumFractionDigits: 4 });
}

function getStatusClass(statusText: string): string {
  const normalized = statusText.trim().toLowerCase();
  if (normalized === 'out of stock') {
    return 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]';
  }
  if (normalized === 'low stock') {
    return 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]';
  }
  return 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]';
}

interface ComputedStats {
  opening: number;
  inward: number;
  outward: number;
  available: number;
  inStockCount: number;
  lowStockCount: number;
  outOfStockCount: number;
}

function computeSummaryStats(
  sections: ReportCategorySection[],
  grandTotalRow: Array<string | number> | null,
): ComputedStats {
  let inStockCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let openingSum = 0;
  let inwardSum = 0;
  let outwardSum = 0;
  let availableSum = 0;

  for (const sec of sections) {
    for (const row of sec.rows) {
      openingSum += Number(row[3]) || 0;
      inwardSum += Number(row[4]) || 0;
      outwardSum += Number(row[5]) || 0;
      availableSum += Number(row[6]) || 0;
      const status = String(row[7] || '').trim().toLowerCase();
      if (status === 'out of stock') outOfStockCount += 1;
      else if (status === 'low stock') lowStockCount += 1;
      else inStockCount += 1;
    }
  }

  return {
    opening: grandTotalRow ? Number(grandTotalRow[3]) || 0 : openingSum,
    inward: grandTotalRow ? Number(grandTotalRow[4]) || 0 : inwardSum,
    outward: grandTotalRow ? Number(grandTotalRow[5]) || 0 : outwardSum,
    available: grandTotalRow ? Number(grandTotalRow[6]) || 0 : availableSum,
    inStockCount,
    lowStockCount,
    outOfStockCount,
  };
}

interface StockSummaryPrintSheetProps {
  title: string;
  columns: string[];
  sections: ReportCategorySection[];
  grandTotalRow: Array<string | number> | null;
  totalItems: number;
  meta: StockSummaryPrintMeta;
  stats: ComputedStats;
  consolidatedSummary?: ConsolidatedStockSummary | null;
  orientation: 'portrait' | 'landscape';
  preparedBy: string;
  verifiedBy: string;
  note: string;
}

function StockSummaryPrintSheet({
  title,
  columns,
  sections,
  grandTotalRow,
  totalItems,
  meta,
  stats,
  consolidatedSummary,
  orientation,
  preparedBy,
  verifiedBy,
  note,
}: StockSummaryPrintSheetProps) {
  const formattedGenerated = formatRequisitionDate(meta.generatedDate) || meta.generatedDate;
  const statusBreakdown = [
    stats.inStockCount > 0 ? `In Stock: ${stats.inStockCount}` : '',
    stats.lowStockCount > 0 ? `Low: ${stats.lowStockCount}` : '',
    stats.outOfStockCount > 0 ? `Out: ${stats.outOfStockCount}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const extraFilterParts = [
    meta.categoryLabel ? `Category: ${meta.categoryLabel}` : '',
    meta.itemLabel ? `Item: ${meta.itemLabel}` : '',
    meta.variantFilterLabel || '',
    meta.statusLabel ? `Status: ${meta.statusLabel}` : '',
    meta.searchLabel ? `Search: "${meta.searchLabel}"` : '',
  ].filter(Boolean);

  return (
    <div
      data-testid="stock-summary-print-sheet"
      className={`stock-summary-print-sheet mx-auto w-full bg-white px-7 py-6 text-[11px] leading-[1.38] text-[#0F2942] print:max-w-none print:px-1 print:py-1 ${
        orientation === 'landscape' ? 'max-w-[1060px]' : 'max-w-[794px]'
      }`}
    >
      {/* Executive Magic Bus Branded Letterhead */}
      <header className="mb-3.5 flex items-center justify-between gap-4 border-b-[3px] border-[#F5B800] pb-2.5 print:mb-2.5 print:pb-2">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#0B2E59]">
            Magic Bus India Foundation
          </p>
          <h1 className="mt-0.5 text-[20px] font-extrabold tracking-tight text-[#082B50] print:text-[18px]">
            {title}
          </h1>
          <p className="mt-0.5 text-[10px] text-[#5A6F87]">
            Childhood to Livelihood · Category-wise Consolidated Inventory Position
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <div className="hidden text-right text-[9.5px] leading-snug text-[#5A6F87] sm:block print:block">
            <p className="font-bold uppercase tracking-[0.08em] text-[#0B2E59]">
              Generated On
            </p>
            <p className="font-mono text-[10.5px] font-semibold text-[#0F2942]">
              {formattedGenerated}
            </p>
            <p className="mt-0.5 text-[9px] text-[#64748B]">
              A4 {orientation === 'landscape' ? 'Landscape' : 'Portrait'}
            </p>
          </div>
          <img
            src={MAGIC_BUS_LOGO_SRC}
            alt="Magic Bus — Childhood to Livelihood"
            className="h-[58px] w-[58px] shrink-0 object-contain print:h-[52px] print:w-[52px]"
          />
        </div>
      </header>

      {/* Structured Metadata & Scope Grid */}
      <section className="mb-3 grid grid-cols-12 border border-[#CBD5E1] bg-[#F8FAFC] text-[10px] print:mb-2.5 print:text-[9.5px]">
        <div className="col-span-6 border-r border-[#CBD5E1] px-3 py-2">
          <dl className="space-y-0.5">
            <div className="grid grid-cols-[92px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Project Scope</dt>
              <dd className="font-semibold text-[#0F2942]">
                {meta.projectLabel || 'All Projects'}
              </dd>
            </div>
            <div className="grid grid-cols-[92px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Location</dt>
              <dd className="font-medium text-[#0F2942]">
                {meta.locationLabel || 'All Locations'}
              </dd>
            </div>
          </dl>
        </div>
        <div className="col-span-6 px-3 py-2">
          <dl className="space-y-0.5">
            <div className="grid grid-cols-[96px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Report Period</dt>
              <dd className="font-semibold text-[#0F2942]">
                {meta.periodLabel
                  ? meta.periodLabel.startsWith('FY ')
                    ? meta.periodLabel
                    : [meta.financialYear ? `FY ${meta.financialYear}` : '', meta.periodLabel]
                        .filter(Boolean)
                        .join(' · ')
                  : meta.financialYear
                    ? `FY ${meta.financialYear}`
                    : 'All Dates'}
              </dd>
            </div>
            <div className="grid grid-cols-[96px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Filters Applied</dt>
              <dd className="font-medium text-[#334155]">
                {extraFilterParts.length > 0 ? extraFilterParts.join(' · ') : 'None (Full Summary)'}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Executive KPI Summary Strip */}
      <section className="mb-3 grid grid-cols-4 divide-x divide-[#CBD5E1] border border-[#0B2E59]/30 bg-white print:mb-2.5 print:break-inside-avoid">
        <div className="px-3 py-2">
          <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-[#5A6F87]">
            Scope Summary
          </p>
          <p className="mt-0.5 text-[13.5px] font-extrabold tabular-nums text-[#082B50]">
            {totalItems} <span className="text-[10px] font-semibold text-[#5A6F87]">Items</span>
          </p>
          <p className="mt-0.5 text-[8.5px] text-[#5A6F87]">
            {sections.length} categor{sections.length === 1 ? 'y' : 'ies'}
            {statusBreakdown ? ` · ${statusBreakdown}` : ''}
          </p>
        </div>
        <div className="px-3 py-2">
          <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-[#5A6F87]">
            Opening Stock
          </p>
          <p className="mt-0.5 font-mono text-[14px] font-bold tabular-nums text-[#0F2942]">
            {formatQty(stats.opening)}
          </p>
          <p className="mt-0.5 text-[8.5px] text-[#64748B]">Brought forward balance</p>
        </div>
        <div className="px-3 py-2">
          <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-[#5A6F87]">
            Movement (In / Out)
          </p>
          <p className="mt-0.5 font-mono text-[12.5px] font-bold tabular-nums">
            <span className="text-[#15803D]">+{formatQty(stats.inward)}</span>
            <span className="mx-1 text-[#94A3B8]">/</span>
            <span className="text-[#B45309]">−{formatQty(stats.outward)}</span>
          </p>
          <p className="mt-0.5 text-[8.5px] text-[#64748B]">Inward Qty vs Outward Qty</p>
        </div>
        <div className="bg-[#EEF3F9] px-3 py-2">
          <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-[#0B2E59]">
            Available Stock
          </p>
          <p className="mt-0.5 font-mono text-[14.5px] font-extrabold tabular-nums text-[#082B50]">
            {formatQty(stats.available)}
          </p>
          <p className="mt-0.5 text-[8.5px] text-[#5A6F87]">Opening + Inward − Outward</p>
        </div>
      </section>

      {/* Main Category-wise Grouped Inventory Table */}
      <table className="mb-2.5 w-full border-collapse border border-[#0B2E59] text-[10px] print:mb-2 print:text-[9px]">
        <thead>
          <tr className="bg-[#0B2E59] text-white">
            <th className="w-[6%] border border-[#0B2E59] px-1.5 py-1.5 text-center font-semibold uppercase tracking-wide">
              {columns[0] || 'Sl.'}
            </th>
            <th className="w-[12%] border border-[#0B2E59] px-2 py-1.5 text-left font-semibold uppercase tracking-wide">
              {columns[1] || 'Item Code'}
            </th>
            <th className="w-[30%] border border-[#0B2E59] px-2 py-1.5 text-left font-semibold uppercase tracking-wide">
              {columns[2] || 'Item Name'}
            </th>
            <th className="w-[10%] border border-[#0B2E59] px-2 py-1.5 text-right font-semibold uppercase tracking-wide">
              {columns[3] || 'Opening'}
            </th>
            <th className="w-[10%] border border-[#0B2E59] px-2 py-1.5 text-right font-semibold uppercase tracking-wide">
              {columns[4] || 'Inward'}
            </th>
            <th className="w-[10%] border border-[#0B2E59] px-2 py-1.5 text-right font-semibold uppercase tracking-wide">
              {columns[5] || 'Outward'}
            </th>
            <th className="w-[11%] border border-[#0B2E59] px-2 py-1.5 text-right font-semibold uppercase tracking-wide">
              {columns[6] || 'Available'}
            </th>
            <th className="w-[11%] border border-[#0B2E59] px-1.5 py-1.5 text-center font-semibold uppercase tracking-wide">
              {columns[7] || 'Status'}
            </th>
          </tr>
        </thead>
        {sections.length === 0 ? (
          <tbody>
            <tr>
              <td
                colSpan={8}
                className="border border-[#CBD5E1] px-4 py-8 text-center text-[11px] text-[#64748B]"
              >
                No inventory items match the currently selected filters.
              </td>
            </tr>
          </tbody>
        ) : (
          sections.map((section) => (
            <tbody key={`ss-print-${section.categoryName}`}>
              <tr className="bg-[#EEF3F9]">
                <td
                  colSpan={8}
                  className="border border-[#CBD5E1] border-l-[3px] border-l-[#0B2E59] px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.06em] text-[#082B50]"
                >
                  {section.categoryName}{' '}
                  <span className="font-medium normal-case tracking-normal text-[#5A6F87]">
                    ({section.rows.length} {section.rows.length === 1 ? 'item' : 'items'})
                  </span>
                </td>
              </tr>
              {section.rows.map((row, rIdx) => {
                const statusText = String(row[7] || '');
                return (
                  <tr
                    key={`ss-row-${section.categoryName}-${rIdx}`}
                    className={rIdx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'}
                  >
                    <td className="border border-[#CBD5E1] px-1.5 py-1 text-center font-mono tabular-nums text-[#5A6F87]">
                      {String(row[0] ?? rIdx + 1)}
                    </td>
                    <td className="border border-[#CBD5E1] px-2 py-1 text-left font-mono font-medium text-[#0B2E59]">
                      {String(row[1] || '')}
                    </td>
                    <td className="border border-[#CBD5E1] px-2 py-1 text-left font-medium text-[#0F2942]">
                      {String(row[2] || '')}
                    </td>
                    <td className="border border-[#CBD5E1] px-2 py-1 text-right font-mono tabular-nums text-[#334155]">
                      {formatQty(row[3])}
                    </td>
                    <td className="border border-[#CBD5E1] px-2 py-1 text-right font-mono tabular-nums text-[#15803D]">
                      {formatQty(row[4])}
                    </td>
                    <td className="border border-[#CBD5E1] px-2 py-1 text-right font-mono tabular-nums text-[#B45309]">
                      {formatQty(row[5])}
                    </td>
                    <td className="border border-[#CBD5E1] px-2 py-1 text-right font-mono font-bold tabular-nums text-[#082B50]">
                      {formatQty(row[6])}
                    </td>
                    <td className="border border-[#CBD5E1] px-1.5 py-1 text-center">
                      <span
                        className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[8.5px] font-semibold leading-none ${getStatusClass(statusText)}`}
                      >
                        {statusText}
                      </span>
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-[#F1F5F9] font-semibold text-[#0B2E59]">
                <td
                  colSpan={3}
                  className="border border-[#CBD5E1] px-2.5 py-1 text-right text-[9.5px] uppercase tracking-wide"
                >
                  Subtotal — {section.categoryName}
                </td>
                <td className="border border-[#CBD5E1] px-2 py-1 text-right font-mono tabular-nums">
                  {formatQty(section.subtotalRow[3])}
                </td>
                <td className="border border-[#CBD5E1] px-2 py-1 text-right font-mono tabular-nums">
                  {formatQty(section.subtotalRow[4])}
                </td>
                <td className="border border-[#CBD5E1] px-2 py-1 text-right font-mono tabular-nums">
                  {formatQty(section.subtotalRow[5])}
                </td>
                <td className="border border-[#CBD5E1] px-2 py-1 text-right font-mono font-bold tabular-nums text-[#082B50]">
                  {formatQty(section.subtotalRow[6])}
                </td>
                <td className="border border-[#CBD5E1] px-1.5 py-1 text-center text-[8.5px] text-[#64748B]">
                  —
                </td>
              </tr>
            </tbody>
          ))
        )}
        {grandTotalRow && sections.length > 0 && (
          <tfoot>
            <tr className="border-t-2 border-[#0B2E59] bg-[#E8EEF5] font-extrabold text-[#082B50]">
              <td
                colSpan={3}
                className="border border-[#0B2E59]/40 px-2.5 py-1.5 text-right text-[10px] uppercase tracking-wide"
              >
                Grand Total ({totalItems} {totalItems === 1 ? 'Item' : 'Items'})
              </td>
              <td className="border border-[#0B2E59]/40 px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(grandTotalRow[3])}
              </td>
              <td className="border border-[#0B2E59]/40 px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(grandTotalRow[4])}
              </td>
              <td className="border border-[#0B2E59]/40 px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(grandTotalRow[5])}
              </td>
              <td className="border border-[#0B2E59]/40 px-2 py-1.5 text-right font-mono tabular-nums">
                {formatQty(grandTotalRow[6])}
              </td>
              <td className="border border-[#0B2E59]/40 px-1.5 py-1.5 text-center text-[8.5px] text-[#5A6F87]">
                —
              </td>
            </tr>
          </tfoot>
        )}
      </table>

      {/* Formula / Reconciliation Strip */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#D8E2EE] pb-2 text-[9px] text-[#5A6F87] print:mb-2.5 print:break-inside-avoid">
        <span>
          <strong className="text-[#0B2E59]">Formula:</strong> Available Stock = Opening Stock +
          Inward Qty − Outward Qty (transfers included once per scope).
        </span>
        {consolidatedSummary && (
          <span className="inline-flex items-center gap-1 font-semibold text-[#0F2942]">
            {consolidatedSummary.isBalanced && (
              <CheckCircle2 className="h-3 w-3 text-[#15803D]" />
            )}
            Org-wide check: On-Hand {formatQty(consolidatedSummary.totalOnHandQty)} + Transit{' '}
            {formatQty(consolidatedSummary.totalInTransitQty)} ={' '}
            {formatQty(consolidatedSummary.totalConsolidatedQty)} (
            {consolidatedSummary.isBalanced ? 'Balanced' : 'Verify Ledger'})
          </span>
        )}
      </div>

      {/* Optional Report Note */}
      {note.trim() && (
        <div className="mb-3 border-l-[3px] border-[#F5B800] bg-[#FEFCE8] px-3 py-1.5 text-[9.5px] text-[#334155] print:mb-2.5 print:break-inside-avoid">
          <span className="font-bold uppercase tracking-wide text-[#0B2E59]">Note: </span>
          <span>{note.trim()}</span>
        </div>
      )}

      {/* 2-Column Official Verification & Sign-Off Block */}
      <div className="mb-3 flex items-start justify-between gap-16 pt-1 text-[9.5px] print:mb-2.5 print:break-inside-avoid">
        <div className="w-full max-w-[260px]">
          <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-[#0B2E59]">
            Prepared By
          </p>
          <div className="mt-7 h-[1px] w-full bg-[#0B2E59]" />
          <p className="mt-1 truncate font-semibold text-[#0F2942]">
            {preparedBy.trim() || 'Stock Coordinator / Admin'}
          </p>
          <p className="text-[8.5px] text-[#64748B]">Date: {formattedGenerated}</p>
        </div>
        <div className="w-full max-w-[260px]">
          <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-[#0B2E59]">
            Verified By
          </p>
          <div className="mt-7 h-[1px] w-full bg-[#0B2E59]" />
          <p className="mt-1 truncate font-semibold text-[#0F2942]">
            {verifiedBy.trim() || 'Store / Operations In-Charge'}
          </p>
          <p className="text-[8.5px] text-[#64748B]">Date: ____ / ____ / ________</p>
        </div>
      </div>

      {/* Quiet Official Footer */}
      <footer className="flex items-center justify-between border-t border-[#D8E2EE] pt-1.5 text-[8.5px] text-[#64748B]">
        <span>Magic Bus India Foundation · Stock Management System</span>
        <span className="font-semibold tracking-wide text-[#0B2E59]">Move. Learn. Grow.</span>
      </footer>
    </div>
  );
}

export function StockSummaryPrintModal({
  open,
  onClose,
  title,
  columns,
  sections,
  grandTotalRow,
  totalItems,
  meta,
  consolidatedSummary,
  defaultPreparedBy = '',
}: StockSummaryPrintModalProps) {
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [showDetailsEditor, setShowDetailsEditor] = useState(false);
  const [preparedBy, setPreparedBy] = useState(defaultPreparedBy);
  const [verifiedBy, setVerifiedBy] = useState('');
  const [note, setNote] = useState('');

  const stats = useMemo(
    () => computeSummaryStats(sections, grandTotalRow),
    [sections, grandTotalRow],
  );

  useEffect(() => {
    if (!open) return;
    setShowDetailsEditor(false);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const clearPrintClasses = () => {
      document.body.classList.remove(
        'printing-stock-summary',
        'printing-stock-summary-landscape',
      );
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('afterprint', clearPrintClasses);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('afterprint', clearPrintClasses);
      clearPrintClasses();
    };
  }, [open, onClose]);

  if (!open) return null;

  const handlePrint = () => {
    document.body.classList.add('printing-stock-summary');
    if (orientation === 'landscape') {
      document.body.classList.add('printing-stock-summary-landscape');
    } else {
      document.body.classList.remove('printing-stock-summary-landscape');
    }
    window.setTimeout(() => {
      window.print();
      window.setTimeout(() => {
        document.body.classList.remove(
          'printing-stock-summary',
          'printing-stock-summary-landscape',
        );
      }, 600);
    }, 60);
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Stock Summary Report Print Preview"
        className="mb-modal-backdrop-in no-print fixed inset-0 z-50 flex items-center justify-center bg-[#082B50]/70 p-3 backdrop-blur-[2px] sm:p-5"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          className={`mb-modal-dialog-in flex max-h-[95vh] w-full flex-col overflow-hidden rounded-2xl bg-[#E8EEF5] shadow-2xl ${
            orientation === 'landscape' ? 'max-w-6xl' : 'max-w-4xl'
          }`}
        >
          {/* Branded Navy & Gold Toolbar */}
          <div className="mb-gold-rule-b flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[#082B50] px-5 py-3 text-white">
            <div className="min-w-0">
              <h2 className="text-sm font-bold tracking-tight">
                {title} — Print Preview
              </h2>
              <p className="text-[11px] text-blue-100/80">
                A4 {orientation === 'landscape' ? 'landscape' : 'portrait'} · {totalItems}{' '}
                {totalItems === 1 ? 'item' : 'items'} across {sections.length} categor
                {sections.length === 1 ? 'y' : 'ies'} · Full filtered report
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex overflow-hidden rounded-lg border border-white/25 bg-white/10 p-0.5 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setOrientation('portrait')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    orientation === 'portrait'
                      ? 'bg-white text-[#082B50] font-semibold'
                      : 'text-white/90 hover:text-white'
                  }`}
                >
                  Portrait
                </button>
                <button
                  type="button"
                  onClick={() => setOrientation('landscape')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    orientation === 'landscape'
                      ? 'bg-white text-[#082B50] font-semibold'
                      : 'text-white/90 hover:text-white'
                  }`}
                >
                  Landscape
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowDetailsEditor((v) => !v)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                  showDetailsEditor
                    ? 'border-[#F5B800] bg-[#12417A] text-[#F5B800]'
                    : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Sign-off &amp; Notes
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#F5B800] px-4 text-xs font-bold text-[#082B50] shadow-sm transition hover:bg-[#E0A800]"
              >
                <Printer className="h-3.5 w-3.5" />
                Print Report
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close stock summary print preview"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/20 text-white hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Optional Sign-Off & Notes Editor */}
          {showDetailsEditor && (
            <div className="grid shrink-0 gap-3 border-b border-slate-200 bg-white px-5 py-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="ss-print-prepared"
                  className="mb-1 block text-[11px] font-medium text-slate-600"
                >
                  Prepared By
                </label>
                <input
                  id="ss-print-prepared"
                  type="text"
                  value={preparedBy}
                  onChange={(e) => setPreparedBy(e.target.value)}
                  placeholder="Stock Coordinator / Admin"
                  className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-[#0B2E59] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="ss-print-verified"
                  className="mb-1 block text-[11px] font-medium text-slate-600"
                >
                  Verified By
                </label>
                <input
                  id="ss-print-verified"
                  type="text"
                  value={verifiedBy}
                  onChange={(e) => setVerifiedBy(e.target.value)}
                  placeholder="Store / Operations In-Charge"
                  className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-[#0B2E59] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="ss-print-note"
                  className="mb-1 block text-[11px] font-medium text-slate-600"
                >
                  Report Note (Optional)
                </label>
                <input
                  id="ss-print-note"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Audit / verification note"
                  className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-[#0B2E59] focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Scrollable Paper Preview Area */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            <div
              className={`mx-auto rounded-sm border border-[#CBD5E1] bg-white shadow-xl ${
                orientation === 'landscape' ? 'max-w-[1060px]' : 'max-w-[794px]'
              }`}
            >
              <StockSummaryPrintSheet
                title={title}
                columns={columns}
                sections={sections}
                grandTotalRow={grandTotalRow}
                totalItems={totalItems}
                meta={meta}
                stats={stats}
                consolidatedSummary={consolidatedSummary}
                orientation={orientation}
                preparedBy={preparedBy}
                verifiedBy={verifiedBy}
                note={note}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Print-Only Copy */}
      <section aria-hidden="true" className="print-only-stock-summary hidden bg-white">
        <StockSummaryPrintSheet
          title={title}
          columns={columns}
          sections={sections}
          grandTotalRow={grandTotalRow}
          totalItems={totalItems}
          meta={meta}
          stats={stats}
          consolidatedSummary={consolidatedSummary}
          orientation={orientation}
          preparedBy={preparedBy}
          verifiedBy={verifiedBy}
          note={note}
        />
      </section>
    </>
  );
}
