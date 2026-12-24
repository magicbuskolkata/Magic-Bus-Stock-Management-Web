import { useEffect, useState } from 'react';
import { Printer, SlidersHorizontal, X } from 'lucide-react';
import {
  computeRequisitionTotals,
  DEFAULT_RECIPIENT_LOCATION,
  DEFAULT_RECIPIENT_TITLE,
  DEFAULT_REQUISITION_MIN_ROWS,
  formatEmployeeNameAndId,
  MAGIC_BUS_LOGO_SRC,
  padRequisitionRows,
  type RequisitionFormData,
} from '../utils/requisitionForm';

interface RequisitionFormModalProps {
  data: RequisitionFormData | null;
  onClose: () => void;
}

function RequisitionLetterSheet({ data }: { data: RequisitionFormData }) {
  const rows = padRequisitionRows(data.lines, data.minRows ?? DEFAULT_REQUISITION_MIN_ROWS);
  const totals = computeRequisitionTotals(data.lines);
  const empText = formatEmployeeNameAndId(data.employeeName, data.employeeId);
  const recipientTitle = data.recipientTitle.trim() || DEFAULT_RECIPIENT_TITLE;
  const recipientLocation = data.recipientLocation.trim() || DEFAULT_RECIPIENT_LOCATION;
  const cleanRemarks = String(data.remarks || '').trim();

  return (
    <div
      data-testid="requisition-letter-sheet"
      className="requisition-letter-sheet mx-auto w-full max-w-[794px] bg-white px-8 py-6 text-[12px] leading-[1.4] text-[#0F2942] print:max-w-none print:px-3 print:py-1"
    >
      {/* Top Executive Branded Letterhead */}
      <header className="mb-4 flex items-center justify-between gap-4 border-b-[3px] border-[#F5B800] pb-3 print:mb-3 print:pb-2">
        <div className="min-w-0">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#0B2E59]">
            Magic Bus India Foundation
          </p>
          <h1 className="mt-0.5 text-[21px] font-extrabold tracking-tight text-[#082B50] print:text-[19px]">
            Material Requisition Form
          </h1>
          <p className="mt-0.5 text-[10.5px] text-[#5A6F87]">
            Childhood to Livelihood · Issue Material Authorization &amp; Store Slip
          </p>
        </div>
        <img
          src={MAGIC_BUS_LOGO_SRC}
          alt="Magic Bus — Childhood to Livelihood"
          className="h-[66px] w-[66px] shrink-0 object-contain print:h-[58px] print:w-[58px]"
        />
      </header>

      {/* Structured Two-Column Metadata Grid */}
      <section className="mb-3.5 grid grid-cols-12 border border-[#CBD5E1] bg-[#F8FAFC] text-[11px] print:mb-2.5 print:text-[10.5px]">
        <div className="col-span-7 border-r border-[#CBD5E1] px-3 py-2.5 print:py-2">
          <p className="mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
            Requested By
          </p>
          <dl className="space-y-1">
            <div className="grid grid-cols-[108px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Emp. Name &amp; ID</dt>
              <dd className="border-b border-[#CBD5E1] pb-0.5 font-semibold text-[#0F2942]">
                {empText || '\u00A0'}
              </dd>
            </div>
            <div className="grid grid-cols-[108px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Designation</dt>
              <dd className="border-b border-[#CBD5E1] pb-0.5 font-medium text-[#0F2942]">
                {String(data.employeeDesignation || '').trim() || '\u00A0'}
              </dd>
            </div>
            <div className="grid grid-cols-[108px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Project ID</dt>
              <dd className="border-b border-[#CBD5E1] pb-0.5 font-mono font-semibold text-[#0B2E59]">
                {data.projectId || '\u00A0'}
              </dd>
            </div>
            <div className="grid grid-cols-[108px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Project Name</dt>
              <dd className="font-medium leading-snug text-[#0F2942]">
                {data.projectName || '\u00A0'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="col-span-5 px-3 py-2.5 print:py-2">
          <p className="mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
            Requisition Details
          </p>
          <dl className="space-y-1">
            <div className="grid grid-cols-[96px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Requisition No</dt>
              <dd className="border-b border-[#CBD5E1] pb-0.5 font-mono font-bold text-[#082B50]">
                {data.requisitionNo || '\u00A0'}
              </dd>
            </div>
            <div className="grid grid-cols-[96px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Requisition Date</dt>
              <dd className="border-b border-[#CBD5E1] pb-0.5 font-semibold text-[#0F2942]">
                {data.requisitionDate || '\u00A0'}
              </dd>
            </div>
            <div className="grid grid-cols-[96px_1fr] gap-1.5">
              <dt className="text-[#5A6F87]">Location</dt>
              <dd className="font-medium leading-snug text-[#0F2942]">
                {recipientLocation || '\u00A0'}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Addressee & Subject Accent Strip */}
      <section className="mb-3 border-l-[3px] border-[#F5B800] pl-3 text-[11px] leading-[1.45] print:mb-2.5 print:text-[10.5px]">
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="font-bold text-[#0B2E59]">To:</span>
          <span className="font-semibold text-[#0F2942]">{recipientTitle}</span>
          <span className="text-[#5A6F87]">·</span>
          <span className="text-[#334155]">{recipientLocation}</span>
        </div>
        <p className="mt-0.5 font-bold text-[#082B50]">
          Sub: Request to issue the materials listed below – reg.
        </p>
        <p className="mt-0.5 text-[#334155]">
          Dear Sir/Madam, please approve and issue the following materials for authorized project
          activities:
        </p>
      </section>

      {/* 5-Column Branded Table with Dedicated Variant Details Column */}
      <table className="mb-2.5 w-full border-collapse border border-[#0B2E59] text-[10.5px] print:mb-2 print:text-[10px]">
        <thead>
          <tr className="bg-[#0B2E59] text-white">
            <th className="w-[7%] border border-[#0B2E59] px-1.5 py-1.5 text-center font-semibold uppercase tracking-wide print:py-1">
              S.No
            </th>
            <th className="w-[31%] border border-[#0B2E59] px-2.5 py-1.5 text-left font-semibold uppercase tracking-wide print:py-1">
              Particulars
            </th>
            <th className="w-[30%] border border-[#0B2E59] px-2.5 py-1.5 text-left font-semibold uppercase tracking-wide print:py-1">
              Variant Details
            </th>
            <th className="w-[16%] border border-[#0B2E59] px-2 py-1.5 text-right font-semibold uppercase tracking-wide print:py-1">
              Qty (Require)
            </th>
            <th className="w-[16%] border border-[#0B2E59] px-2 py-1.5 text-right font-semibold uppercase tracking-wide print:py-1">
              Qty (Issue)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const variantText = row.isBlank
              ? ''
              : String(row.variantDetails || row.variantAttributes || '').trim() || '—';
            return (
              <tr
                key={row.serialNo}
                className="h-[21px] even:bg-[#F8FAFC] print:h-[19px]"
              >
                <td className="border border-[#CBD5E1] px-1.5 py-0.5 text-center font-medium tabular-nums text-[#5A6F87]">
                  {row.serialNo}
                </td>
                <td className="border border-[#CBD5E1] px-2.5 py-0.5 text-left font-medium text-[#0F2942]">
                  {row.particulars || row.itemName}
                </td>
                <td
                  className={`border border-[#CBD5E1] px-2.5 py-0.5 text-left ${
                    variantText === '—' ? 'text-[#94A3B8]' : 'text-[#334155]'
                  }`}
                >
                  {variantText}
                </td>
                <td className="border border-[#CBD5E1] px-2 py-0.5 text-right font-medium tabular-nums text-[#0F2942]">
                  {row.requiredQtyDisplay}
                </td>
                <td className="border border-[#CBD5E1] px-2 py-0.5 text-right font-medium tabular-nums text-[#0B2E59]">
                  {row.issuedQtyDisplay}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="bg-[#EEF3F9] font-bold text-[#082B50]">
            <td
              colSpan={3}
              className="border border-[#0B2E59]/40 px-2.5 py-1 text-left text-[10px] uppercase tracking-wide"
            >
              Summary · {totals.itemCount}{' '}
              {totals.itemCount === 1 ? 'Item Line' : 'Item Lines'}
              {totals.variantLineCount > 0
                ? ` · ${totals.variantLineCount} With Variant Details`
                : ''}
            </td>
            <td className="border border-[#0B2E59]/40 px-2 py-1 text-right font-mono text-[10px] tabular-nums">
              {totals.totalRequiredDisplay}
            </td>
            <td className="border border-[#0B2E59]/40 px-2 py-1 text-right font-mono text-[10px] tabular-nums">
              {totals.totalIssuedDisplay}
            </td>
          </tr>
        </tfoot>
      </table>

      {/* Optional Remarks / Reference Note */}
      {cleanRemarks && (
        <div className="mb-2.5 border-b border-[#D8E2EE] pb-1.5 text-[10.5px] text-[#334155] print:mb-2">
          <span className="font-bold uppercase tracking-wide text-[#0B2E59]">Remarks: </span>
          <span>{cleanRemarks}</span>
        </div>
      )}

      {/* Declaration */}
      <p className="mb-3.5 text-[10.5px] text-[#334155] print:mb-3">
        Kindly approve the same and issue the materials. I confirm accountability for proper
        receipt, safekeeping, and project utilization of all issued items.
      </p>

      {/* 3-Column Approval Signatures Row */}
      <div className="mb-3.5 grid grid-cols-3 gap-6 text-[10.5px] print:mb-3 print:break-inside-avoid">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#0B2E59]">
            Requested By
          </p>
          <div className="mt-8 flex h-[18px] items-end gap-1 print:mt-7">
            <span className="shrink-0 text-[10px] font-medium leading-none text-[#5A6F87]">
              Sign:
            </span>
            <span className="flex-1 border-b border-[#0B2E59]" />
          </div>
          <p className="mt-1 truncate text-[10px] font-medium text-[#334155]">
            {data.employeeName || 'Employee Signature'}
          </p>
          {String(data.employeeDesignation || '').trim() && (
            <p className="truncate text-[9px] text-[#5A6F87]">
              {String(data.employeeDesignation).trim()}
            </p>
          )}
        </div>

        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#0B2E59]">
            Supervisor
          </p>
          <div className="mt-8 flex h-[18px] items-end print:mt-7">
            <span className="w-full border-b border-[#0B2E59]" />
          </div>
          <p className="mt-1 text-[10px] text-[#5A6F87]">Name &amp; Signature</p>
        </div>

        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#0B2E59]">
            Approved By
          </p>
          <div className="mt-8 flex h-[18px] items-end print:mt-7">
            <span className="w-full border-b border-[#0B2E59]" />
          </div>
          <p className="mt-1 truncate text-[10px] font-medium text-[#334155]">
            {data.approvedBy || 'Authorized Approver'}
          </p>
        </div>
      </div>

      {/* Bottom 2-Column Handover & Dispatch Box */}
      <div className="grid grid-cols-2 border border-[#0B2E59] text-[10.5px] print:break-inside-avoid">
        <div className="flex min-h-[70px] flex-col justify-between border-r border-[#0B2E59] print:min-h-[64px]">
          <div className="border-b border-[#0B2E59]/30 bg-[#EEF3F9] px-3 py-1 text-center text-[10px] font-bold uppercase tracking-[0.08em] text-[#082B50]">
            Received Date &amp; Sign
          </div>
          <div className="px-3 pb-1.5 pt-6 text-center text-[10px] text-[#334155]">
            {data.receivedDate ? (
              <span className="font-semibold text-[#0F2942]">Date: {data.receivedDate}</span>
            ) : (
              <span className="text-[#94A3B8]">Date: ____ / ____ / ________</span>
            )}
          </div>
        </div>
        <div className="flex min-h-[70px] flex-col justify-between print:min-h-[64px]">
          <div className="border-b border-[#0B2E59]/30 bg-[#EEF3F9] px-3 py-1 text-center text-[10px] font-bold uppercase tracking-[0.08em] text-[#082B50]">
            Dispatch Date &amp; Sign
          </div>
          <div className="px-3 pb-1.5 pt-6 text-center text-[10px] text-[#334155]">
            {data.isDispatched && data.dispatchDate ? (
              <span className="font-semibold text-[#0F2942]">Date: {data.dispatchDate}</span>
            ) : (
              <span className="text-[#94A3B8]">Date: ____ / ____ / ________</span>
            )}
          </div>
        </div>
      </div>

      {/* Quiet Official Footer */}
      <footer className="mt-3 flex items-center justify-between border-t border-[#D8E2EE] pt-1.5 text-[9px] text-[#64748B] print:mt-2">
        <span>Magic Bus India Foundation · Stock Management System</span>
        <span className="font-medium tracking-wide text-[#0B2E59]">Move. Learn. Grow.</span>
      </footer>
    </div>
  );
}

export function RequisitionFormModal({ data, onClose }: RequisitionFormModalProps) {
  const [showHeaderOptions, setShowHeaderOptions] = useState(false);
  const [customReqNo, setCustomReqNo] = useState('');
  const [customEmpDesignation, setCustomEmpDesignation] = useState('');
  const [customRecipientTitle, setCustomRecipientTitle] = useState(DEFAULT_RECIPIENT_TITLE);
  const [customRecipientLocation, setCustomRecipientLocation] = useState(
    DEFAULT_RECIPIENT_LOCATION,
  );
  const [customRemarks, setCustomRemarks] = useState('');

  useEffect(() => {
    if (!data) return;
    setCustomReqNo(data.requisitionNo || '');
    setCustomEmpDesignation(data.employeeDesignation || '');
    setCustomRecipientTitle(data.recipientTitle || DEFAULT_RECIPIENT_TITLE);
    setCustomRecipientLocation(data.recipientLocation || DEFAULT_RECIPIENT_LOCATION);
    setCustomRemarks(data.remarks || '');
    setShowHeaderOptions(false);
  }, [data]);

  useEffect(() => {
    if (!data) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    const handleAfterPrint = () => {
      document.body.classList.remove('printing-requisition-form');
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('printing-requisition-form');
    };
  }, [data, onClose]);

  if (!data) return null;

  const effectiveData: RequisitionFormData = {
    ...data,
    requisitionNo: customReqNo,
    employeeDesignation: customEmpDesignation.trim() || undefined,
    recipientTitle: customRecipientTitle,
    recipientLocation: customRecipientLocation,
    remarks: customRemarks,
  };

  const totals = computeRequisitionTotals(data.lines);

  const handlePrint = () => {
    document.body.classList.add('printing-requisition-form');
    window.setTimeout(() => {
      window.print();
      window.setTimeout(() => {
        document.body.classList.remove('printing-requisition-form');
      }, 600);
    }, 60);
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Material Requisition Form Print Preview"
        className="mb-modal-backdrop-in no-print fixed inset-0 z-50 flex items-center justify-center bg-[#082B50]/70 p-3 backdrop-blur-[2px] sm:p-5"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="mb-modal-dialog-in flex max-h-[95vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-[#E8EEF5] shadow-2xl">
          {/* Navy & Gold Modal Toolbar */}
          <div className="mb-gold-rule-b flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[#082B50] px-5 py-3 text-white">
            <div className="min-w-0">
              <h2 className="text-sm font-bold tracking-tight">
                Material Requisition Form — Print Preview
              </h2>
              <p className="text-[11px] text-blue-100/80">
                A4 portrait · {totals.itemCount}{' '}
                {totals.itemCount === 1 ? 'item line' : 'item lines'} · {totals.variantLineCount}{' '}
                with variant details · Padded to{' '}
                {Math.max(data.minRows ?? DEFAULT_REQUISITION_MIN_ROWS, data.lines.length)} rows
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowHeaderOptions((v) => !v)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                  showHeaderOptions
                    ? 'border-[#F5B800] bg-[#12417A] text-[#F5B800]'
                    : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Edit Header
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#F5B800] px-4 text-xs font-bold text-[#082B50] shadow-sm transition hover:bg-[#E0A800]"
              >
                <Printer className="h-3.5 w-3.5" />
                Print Requisition Form
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close requisition form preview"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/20 text-white hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Optional Header & Remarks Override Strip */}
          {showHeaderOptions && (
            <div className="grid shrink-0 gap-3 border-b border-slate-200 bg-white px-5 py-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label
                  htmlFor="req-modal-number"
                  className="mb-1 block text-[11px] font-medium text-slate-600"
                >
                  Requisition No
                </label>
                <input
                  id="req-modal-number"
                  type="text"
                  value={customReqNo}
                  onChange={(e) => setCustomReqNo(e.target.value)}
                  placeholder="Leave blank to fill by hand"
                  className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-[#0B2E59] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="req-modal-emp-designation"
                  className="mb-1 block text-[11px] font-medium text-slate-600"
                >
                  Emp. Designation
                </label>
                <input
                  id="req-modal-emp-designation"
                  type="text"
                  value={customEmpDesignation}
                  onChange={(e) => setCustomEmpDesignation(e.target.value)}
                  placeholder="e.g., Youth Mentor"
                  className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-[#0B2E59] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="req-modal-recipient"
                  className="mb-1 block text-[11px] font-medium text-slate-600"
                >
                  To (Designation)
                </label>
                <input
                  id="req-modal-recipient"
                  type="text"
                  value={customRecipientTitle}
                  onChange={(e) => setCustomRecipientTitle(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-[#0B2E59] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="req-modal-location"
                  className="mb-1 block text-[11px] font-medium text-slate-600"
                >
                  Location / City
                </label>
                <input
                  id="req-modal-location"
                  type="text"
                  value={customRecipientLocation}
                  onChange={(e) => setCustomRecipientLocation(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-[#0B2E59] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="req-modal-remarks"
                  className="mb-1 block text-[11px] font-medium text-slate-600"
                >
                  Remarks (Optional)
                </label>
                <input
                  id="req-modal-remarks"
                  type="text"
                  value={customRemarks}
                  onChange={(e) => setCustomRemarks(e.target.value)}
                  placeholder="Purpose / approval note"
                  className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-[#0B2E59] focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Scrollable Paper Preview Area */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            <div className="mx-auto max-w-[794px] rounded-sm border border-[#CBD5E1] bg-white shadow-xl">
              <RequisitionLetterSheet data={effectiveData} />
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated A4 Portrait Print-Only Copy */}
      <section aria-hidden="true" className="print-only-requisition-form hidden bg-white">
        <RequisitionLetterSheet data={effectiveData} />
      </section>
    </>
  );
}
