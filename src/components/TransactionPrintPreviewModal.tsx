import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, CheckCircle2, Loader2, Printer, ShieldCheck } from 'lucide-react';
import { MAGIC_BUS_LOGO_SRC } from '../utils/requisitionForm';

export interface OutwardPreviewLine {
  issueNumber?: string;
  itemName: string;
  itemCode?: string;
  categoryName?: string;
  variantSku?: string;
  variantLabel?: string;
  availableStock: number;
  requiredQuantity: number;
  issuedQuantity: number;
  unit: string;
}

export interface OutwardPrintPreviewPayload {
  mode: 'outward';
  clientRequestId: string;
  title?: string;
  issueNumbersLabel: string;
  requisitionNo: string;
  requisitionDate: string;
  projectId: string;
  projectName: string;
  employeeName: string;
  employeeId: string;
  receivingLocation: string;
  dispatchDate: string;
  remarks: string;
  postedByName: string;
  postedByEmail: string;
  postingDateTime: string;
  lines: OutwardPreviewLine[];
}

export interface TransferPreviewLine {
  transferNumber?: string;
  itemName: string;
  itemCode?: string;
  variantSku?: string;
  variantLabel?: string;
  availableQty: number;
  transferQuantity: number;
  unit: string;
}

export interface TransferPrintPreviewPayload {
  mode: 'transfer';
  clientRequestId: string;
  title?: string;
  transferNumbersLabel: string;
  transferDate: string;
  sourceProjectId: string;
  sourceProjectName: string;
  sourceLocation: string;
  destinationProjectId: string;
  destinationProjectName: string;
  destinationLocation: string;
  remarks: string;
  postedByName: string;
  postedByEmail: string;
  postingDateTime: string;
  lines: TransferPreviewLine[];
}

export type TransactionPrintPreviewData =
  | OutwardPrintPreviewPayload
  | TransferPrintPreviewPayload;

interface TransactionPrintPreviewModalProps {
  data: TransactionPrintPreviewData | null;
  submitting: boolean;
  error?: string | null;
  onBack: () => void;
  onSubmit: () => Promise<void> | void;
}

function formatQty(val: number): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(4)));
}

function PostingPreviewSheet({ data }: { data: TransactionPrintPreviewData }) {
  const isOutward = data.mode === 'outward';
  const heading =
    data.title ||
    (isOutward ? 'Material Issue Slip' : 'Stock Transfer Slip');
  const subtitle = isOutward
    ? 'Childhood to Livelihood · Material Issue Posting Preview'
    : 'Childhood to Livelihood · Inter-Project Stock Transfer Posting Preview';

  const totalOutwardRequired = isOutward
    ? data.lines.reduce((s, l) => s + (Number(l.requiredQuantity) || 0), 0)
    : 0;
  const totalOutwardIssued = isOutward
    ? data.lines.reduce((s, l) => s + (Number(l.issuedQuantity) || 0), 0)
    : 0;
  const totalTransferQty = !isOutward
    ? data.lines.reduce((s, l) => s + (Number(l.transferQuantity) || 0), 0)
    : 0;

  return (
    <div
      data-testid="posting-preview-sheet"
      className="posting-preview-sheet mx-auto w-full max-w-[794px] bg-white px-7 py-6 text-[12px] leading-[1.4] text-[#0F2942] print:max-w-none print:px-2 print:py-1"
    >
      {/* Magic Bus Branded Letterhead */}
      <header className="mb-4 flex items-center justify-between gap-4 border-b-[3px] border-[#F5B800] pb-3 print:mb-3 print:pb-2">
        <div className="min-w-0">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#0B2E59]">
            Magic Bus India Foundation
          </p>
          <h1 className="mt-0.5 text-[21px] font-extrabold tracking-tight text-[#082B50] print:text-[18px]">
            {heading}
          </h1>
          <p className="mt-0.5 text-[10.5px] text-[#5A6F87]">{subtitle}</p>
        </div>
        <img
          src={MAGIC_BUS_LOGO_SRC}
          alt="Magic Bus — Childhood to Livelihood"
          className="h-[62px] w-[62px] shrink-0 object-contain print:h-[54px] print:w-[54px]"
        />
      </header>

      {/* Metadata Grid */}
      {isOutward ? (
        <section className="mb-4 grid grid-cols-12 border border-[#CBD5E1] bg-[#F8FAFC] text-[11px] print:mb-3 print:text-[10.5px]">
          <div className="col-span-7 border-r border-[#CBD5E1] px-3 py-2.5">
            <p className="mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
              Project &amp; Recipient Details
            </p>
            <dl className="space-y-1.5">
              <div className="grid grid-cols-[120px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Project Name</dt>
                <dd className="font-semibold text-[#0F2942]">{data.projectName || '—'}</dd>
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Project ID</dt>
                <dd className="font-mono font-semibold text-[#0B2E59]">{data.projectId || '—'}</dd>
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Issue To / Employee</dt>
                <dd className="font-semibold text-[#0F2942]">{data.employeeName || '—'}</dd>
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Employee ID</dt>
                <dd className="font-mono font-medium text-[#0F2942]">{data.employeeId || '—'}</dd>
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Receiving Location</dt>
                <dd className="font-medium text-[#0F2942]">{data.receivingLocation || '—'}</dd>
              </div>
            </dl>
          </div>
          <div className="col-span-5 px-3 py-2.5">
            <p className="mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
              Document Details
            </p>
            <dl className="space-y-1.5">
              <div className="grid grid-cols-[132px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Issue Number</dt>
                <dd className="font-mono font-bold text-[#082B50] break-words">
                  {data.issueNumbersLabel || 'Auto-assigned on submit'}
                </dd>
              </div>
              <div className="grid grid-cols-[132px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Requisition No</dt>
                <dd className="font-mono font-semibold text-[#0F2942]">
                  {data.requisitionNo || '—'}
                </dd>
              </div>
              <div className="grid grid-cols-[132px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Requisition Date</dt>
                <dd className="font-medium text-[#0F2942]">{data.requisitionDate || '—'}</dd>
              </div>
              <div className="grid grid-cols-[132px_1fr] gap-2">
                <dt className="text-[#5A6F87] whitespace-nowrap">Issue / Dispatch Date</dt>
                <dd className="font-semibold text-[#0F2942]">{data.dispatchDate || '—'}</dd>
              </div>
            </dl>
          </div>
        </section>
      ) : (
        <section className="mb-4 grid grid-cols-12 border border-[#CBD5E1] bg-[#F8FAFC] text-[11px] print:mb-3 print:text-[10.5px]">
          <div className="col-span-6 border-r border-[#CBD5E1] px-3 py-2.5">
            <p className="mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
              Source (Deduct Stock)
            </p>
            <dl className="space-y-1.5">
              <div className="grid grid-cols-[92px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Project</dt>
                <dd className="font-semibold text-[#0F2942]">
                  {data.sourceProjectName || '—'}
                  {data.sourceProjectId ? (
                    <span className="ml-1 font-mono text-[10px] text-[#0B2E59]">
                      ({data.sourceProjectId})
                    </span>
                  ) : null}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Location</dt>
                <dd className="font-medium text-[#0F2942]">{data.sourceLocation || '—'}</dd>
              </div>
            </dl>
          </div>
          <div className="col-span-6 px-3 py-2.5">
            <p className="mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#15803D]">
              Destination (Add Stock)
            </p>
            <dl className="space-y-1.5">
              <div className="grid grid-cols-[92px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Project</dt>
                <dd className="font-semibold text-[#0F2942]">
                  {data.destinationProjectName || '—'}
                  {data.destinationProjectId ? (
                    <span className="ml-1 font-mono text-[10px] text-[#0B2E59]">
                      ({data.destinationProjectId})
                    </span>
                  ) : null}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-2">
                <dt className="text-[#5A6F87]">Location</dt>
                <dd className="font-medium text-[#0F2942]">{data.destinationLocation || '—'}</dd>
              </div>
            </dl>
          </div>
          <div className="col-span-12 flex flex-wrap items-center justify-between gap-3 border-t border-[#CBD5E1] bg-white px-3 py-2">
            <div>
              <span className="text-[#5A6F87]">Transfer Number: </span>
              <span className="font-mono font-bold text-[#082B50]">
                {data.transferNumbersLabel || 'Auto-assigned on submit'}
              </span>
            </div>
            <div>
              <span className="text-[#5A6F87]">Transfer Date: </span>
              <span className="font-semibold text-[#0F2942]">{data.transferDate || '—'}</span>
            </div>
          </div>
        </section>
      )}

      {/* Line Items Table */}
      <section className="mb-4">
        <p className="mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
          {isOutward ? 'Material Issue Line Items' : 'Stock Transfer Line Items'}
        </p>
        <div className="overflow-x-auto border border-[#CBD5E1]">
          {isOutward ? (
            <table className="w-full border-collapse text-left text-[11px] print:text-[10px]">
              <thead>
                <tr className="bg-[#0B2E59] text-white">
                  <th className="border-r border-[#12417A] px-2.5 py-2 font-semibold">#</th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 font-semibold">Item Name</th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 font-semibold">Category</th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 font-semibold">Variant</th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 text-right font-semibold">
                    Available Stock
                  </th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 text-right font-semibold">
                    Required Qty
                  </th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 text-right font-semibold">
                    Issued Qty
                  </th>
                  <th className="px-2.5 py-2 font-semibold">Unit</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line, idx) => (
                  <tr
                    key={`${line.issueNumber || ''}-${line.itemName}-${idx}`}
                    className={idx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'}
                  >
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 font-mono text-[#5A6F87]">
                      {idx + 1}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2">
                      <div className="font-semibold text-[#0F2942]">{line.itemName}</div>
                      {line.itemCode ? (
                        <div className="font-mono text-[9.5px] text-[#5A6F87]">{line.itemCode}</div>
                      ) : null}
                      {line.issueNumber ? (
                        <div className="font-mono text-[9.5px] text-[#0B2E59]">
                          {line.issueNumber}
                        </div>
                      ) : null}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-[#334155]">
                      {line.categoryName || '—'}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-[#334155]">
                      {line.variantLabel || line.variantSku || 'Standard'}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right font-mono tabular-nums text-[#334155]">
                      {formatQty(line.availableStock)}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right font-mono tabular-nums text-[#0F2942]">
                      {formatQty(line.requiredQuantity)}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right font-mono font-bold tabular-nums text-[#0B2E59]">
                      {formatQty(line.issuedQuantity)}
                    </td>
                    <td className="border-t border-[#CBD5E1] px-2.5 py-2 text-[#334155]">
                      {line.unit || 'Nos'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#FEF6E0] font-bold text-[#082B50]">
                  <td
                    colSpan={5}
                    className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right uppercase tracking-wide text-[10px]"
                  >
                    Total ({data.lines.length} {data.lines.length === 1 ? 'item' : 'items'})
                  </td>
                  <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right font-mono tabular-nums">
                    {formatQty(totalOutwardRequired)}
                  </td>
                  <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right font-mono tabular-nums">
                    {formatQty(totalOutwardIssued)}
                  </td>
                  <td className="border-t border-[#CBD5E1] px-2.5 py-2" />
                </tr>
              </tfoot>
            </table>
          ) : (
            <table className="w-full border-collapse text-left text-[11px] print:text-[10px]">
              <thead>
                <tr className="bg-[#0B2E59] text-white">
                  <th className="border-r border-[#12417A] px-2.5 py-2 font-semibold">#</th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 font-semibold">Item Name</th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 font-semibold">Variant</th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 text-right font-semibold">
                    Available Quantity
                  </th>
                  <th className="border-r border-[#12417A] px-2.5 py-2 text-right font-semibold">
                    Transfer Quantity
                  </th>
                  <th className="px-2.5 py-2 font-semibold">Unit</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line, idx) => (
                  <tr
                    key={`${line.transferNumber || ''}-${line.itemName}-${idx}`}
                    className={idx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'}
                  >
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 font-mono text-[#5A6F87]">
                      {idx + 1}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2">
                      <div className="font-semibold text-[#0F2942]">{line.itemName}</div>
                      {line.itemCode ? (
                        <div className="font-mono text-[9.5px] text-[#5A6F87]">{line.itemCode}</div>
                      ) : null}
                      {line.transferNumber ? (
                        <div className="font-mono text-[9.5px] text-[#0B2E59]">
                          {line.transferNumber}
                        </div>
                      ) : null}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-[#334155]">
                      {line.variantLabel || line.variantSku || 'Standard'}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right font-mono tabular-nums text-[#334155]">
                      {formatQty(line.availableQty)}
                    </td>
                    <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right font-mono font-bold tabular-nums text-[#0B2E59]">
                      {formatQty(line.transferQuantity)}
                    </td>
                    <td className="border-t border-[#CBD5E1] px-2.5 py-2 text-[#334155]">
                      {line.unit || 'Nos'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#FEF6E0] font-bold text-[#082B50]">
                  <td
                    colSpan={4}
                    className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right uppercase tracking-wide text-[10px]"
                  >
                    Total ({data.lines.length} {data.lines.length === 1 ? 'item' : 'items'})
                  </td>
                  <td className="border-t border-r border-[#CBD5E1] px-2.5 py-2 text-right font-mono tabular-nums">
                    {formatQty(totalTransferQty)}
                  </td>
                  <td className="border-t border-[#CBD5E1] px-2.5 py-2" />
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </section>

      {/* Remarks */}
      <section className="mb-4 border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2.5 text-[11px]">
        <p className="mb-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
          Remarks
        </p>
        <p className="whitespace-pre-wrap text-[#334155]">
          {String(data.remarks || '').trim() || '—'}
        </p>
      </section>

      {/* Posting Accountability Block (Read-Only, Server-Recorded) */}
      <section className="grid grid-cols-1 gap-3 border-t-2 border-[#0B2E59] bg-[#F4F7FB] px-3.5 py-3 text-[11px] sm:grid-cols-2">
        <div>
          <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
            Posted By
          </p>
          <p className="mt-0.5 font-bold text-[#0F2942]">{data.postedByName || '—'}</p>
          <p className="font-mono text-[10.5px] text-[#5A6F87]">
            {data.postedByEmail || 'Authenticated user'}
          </p>
        </div>
        <div>
          <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#0B2E59]">
            Posting Date and Time
          </p>
          <p className="mt-0.5 font-mono font-semibold text-[#0F2942]">
            {data.postingDateTime}
          </p>
          <p className="text-[10px] text-[#5A6F87]">
            Finalized server-side upon clicking Submit.
          </p>
        </div>
      </section>

      <footer className="mt-4 flex items-center justify-between border-t border-[#D8E2EE] pt-2 text-[9.5px] text-[#5A6F87]">
        <span>Magic Bus Stock Management System</span>
        <span>Ref: {data.clientRequestId}</span>
      </footer>
    </div>
  );
}

export function TransactionPrintPreviewModal({
  data,
  submitting,
  error,
  onBack,
  onSubmit,
}: TransactionPrintPreviewModalProps) {
  const titleId = useId();
  const submitGuardRef = useRef(false);
  const [localSubmitting, setLocalSubmitting] = useState(false);

  const isBusy = submitting || localSubmitting;

  useEffect(() => {
    if (!data) {
      submitGuardRef.current = false;
      setLocalSubmitting(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [data, isBusy, onBack]);

  useEffect(() => {
    if (!submitting) {
      submitGuardRef.current = false;
      setLocalSubmitting(false);
    }
  }, [submitting]);

  if (!data) return null;

  const handlePrint = () => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    document.body.classList.add('printing-posting-preview');
    const cleanup = () => {
      document.body.classList.remove('printing-posting-preview');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.requestAnimationFrame(() => {
      window.print();
      window.setTimeout(cleanup, 1500);
    });
  };

  const handleSubmit = async () => {
    if (isBusy || submitGuardRef.current) return;
    submitGuardRef.current = true;
    setLocalSubmitting(true);
    try {
      await onSubmit();
    } finally {
      submitGuardRef.current = false;
      setLocalSubmitting(false);
    }
  };

  const modalTitle =
    data.mode === 'outward'
      ? 'Material Issue — Print Preview'
      : 'Stock Transfer — Print Preview';

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="mb-modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[1px] sm:p-5 no-print"
      >
        <div className="mb-modal-dialog-in flex max-h-[94vh] w-full max-w-[900px] flex-col overflow-hidden rounded-xl border border-[#D8E2EE] bg-white shadow-2xl">
          {/* Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[#F5B800] bg-[#0B2E59] px-5 py-3 text-white">
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-bold tracking-tight">
                {modalTitle}
              </h2>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-200">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#F5B800]" />
                Review all details before posting. No stock has been deducted yet.
              </p>
            </div>
            <button
              type="button"
              onClick={onBack}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 disabled:opacity-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back / Edit
            </button>
          </div>

          {/* Scrollable Sheet Preview */}
          <div className="flex-1 overflow-y-auto bg-[#E9EFF6] p-3 sm:p-5">
            {error ? (
              <div
                role="alert"
                className="mx-auto mb-3 max-w-[794px] rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800"
              >
                {error}
              </div>
            ) : null}
            <div className="mx-auto max-w-[794px] rounded-md border border-[#CBD5E1] bg-white shadow-md">
              <PostingPreviewSheet data={data} />
            </div>
          </div>

          {/* Footer Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D8E2EE] bg-white px-5 py-3">
            <p className="text-[11px] text-[#5A6F87]">
              Clicking <span className="font-semibold text-[#0B2E59]">Submit</span> immediately
              posts this transaction as <span className="font-semibold text-[#15803D]">Posted</span>{' '}
              and updates stock balances.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onBack}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8E2EE] bg-white px-4 py-2 text-xs font-semibold text-[#0F2942] transition hover:bg-slate-50 disabled:opacity-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back / Edit
              </button>
              <button
                type="button"
                onClick={handlePrint}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0B2E59] bg-white px-4 py-2 text-xs font-semibold text-[#0B2E59] transition hover:bg-[#F4F7FB] disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B2E59] px-5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#12417A] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Posting…
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#F5B800]" />
                    Submit
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated A4 portrait print container portaled onto document.body */}
      {typeof document !== 'undefined'
        ? createPortal(
            <div className="print-only-posting-preview hidden">
              <PostingPreviewSheet data={data} />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
