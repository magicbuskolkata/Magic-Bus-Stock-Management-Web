import { useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AuditLogEntry,
  InterProjectTransferEntry,
  TransferStatus,
} from '../types/inventory';
import {
  formatTransferDisplayStatus,
  formatTransferSyncStatusLabel,
  getSafeDocumentHref,
  normalizeTransferStatus,
  normalizeTransferSyncStatus,
} from '../utils/interProjectTransfer';
import { UNSPECIFIED_LOCATION_LABEL } from '../utils/locationHelpers';
import { formatProjectLabel } from '../utils/stockEngine';

interface TransferDetailModalProps {
  transfer: InterProjectTransferEntry | null;
  onClose: () => void;
  projectNameById?: Map<string, string>;
  auditLogs?: AuditLogEntry[];
  onOpenTransferTab?: (transferNumber: string) => void;
  onOpenOutwardIssue?: (issueNumber: string) => void;
}

function formatQty(value: number | undefined): string {
  const num = Number(value) || 0;
  return num.toLocaleString('en-IN', { maximumFractionDigits: 4 });
}

function formatTimestamp(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const parsed = new Date(clean);
  if (Number.isNaN(parsed.getTime())) return clean;
  return parsed.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStatusPresentation(status: TransferStatus): {
  textClass: string;
  icon: typeof CheckCircle2;
} {
  switch (status) {
    case 'Received / Completed':
      return { textClass: 'text-[#15803D]', icon: CheckCircle2 };
    case 'Dispatched / In Transit':
      return { textClass: 'text-[#4338CA]', icon: Truck };
    case 'Approved':
      return { textClass: 'text-[#12417A]', icon: CheckCircle2 };
    case 'Pending Approval':
      return { textClass: 'text-[#B45309]', icon: Clock };
    case 'Rejected':
    case 'Cancelled':
      return { textClass: 'text-[#DC2626]', icon: XCircle };
    default:
      return { textClass: 'text-[#475569]', icon: Clock };
  }
}

export function TransferDetailModal({
  transfer,
  onClose,
  projectNameById,
  auditLogs = [],
  onOpenTransferTab,
  onOpenOutwardIssue,
}: TransferDetailModalProps) {
  useEffect(() => {
    if (!transfer) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [transfer, onClose]);

  const matchingLogs = useMemo(() => {
    if (!transfer) return [];
    const targetNo = String(transfer.transferNumber || '').trim();
    if (!targetNo) return [];
    return [...auditLogs]
      .filter((log) => {
        if (log.entityId === targetNo) return true;
        if (
          (log.entityType === 'InterProjectTransfer' ||
            log.entityType === 'Inter-Project Transfer' ||
            log.action.toUpperCase().includes('TRANSFER')) &&
          String(log.details || '').includes(targetNo)
        ) {
          return true;
        }
        return false;
      })
      .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
  }, [transfer, auditLogs]);

  if (!transfer) return null;

  const status = normalizeTransferStatus(transfer.status);
  const statusUi = getStatusPresentation(status);
  const StatusIcon = statusUi.icon;
  const syncLabel = formatTransferSyncStatusLabel(normalizeTransferSyncStatus(transfer));
  const safeDocHref = getSafeDocumentHref(transfer.documentLink);
  const sourceLabel = formatProjectLabel(
    transfer.sourceProjectId,
    projectNameById?.get(transfer.sourceProjectId) || transfer.sourceProjectName,
  );
  const destLabel = formatProjectLabel(
    transfer.destinationProjectId,
    projectNameById?.get(transfer.destinationProjectId) || transfer.destinationProjectName,
  );
  const rejectionOrCancelReason =
    transfer.rejectionReason || transfer.cancellationReason || transfer.statusReason || '';

  return (
    <div
      className="no-print mb-modal-backdrop-in fixed inset-0 z-[1300] flex items-center justify-center bg-[#0B2E59]/45 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfer-detail-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="mb-modal-dialog-in flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#D8E2EE] bg-white shadow-xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#D8E2EE] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5A6F87]">
                <ArrowLeftRight className="h-3.5 w-3.5 text-[#12417A]" />
                Inter-Project Stock Transfer
              </span>
              <span className={`inline-flex items-center gap-1 text-xs font-semibold ${statusUi.textClass}`}>
                <StatusIcon className="h-3.5 w-3.5" />
                {formatTransferDisplayStatus(status)}
              </span>
            </div>
            <h3
              id="transfer-detail-modal-title"
              className="mt-1 font-mono text-lg font-bold tracking-tight text-[#0B2E59]"
            >
              {transfer.transferNumber}
            </h3>
            {transfer.relatedIssueNumber && (
              <p className="mt-1 text-xs text-[#475569]">
                Original Outward Issue:{' '}
                {onOpenOutwardIssue ? (
                  <button
                    type="button"
                    onClick={() => {
                      const issueNo = transfer.relatedIssueNumber!;
                      onClose();
                      onOpenOutwardIssue(issueNo);
                    }}
                    className="font-mono font-semibold text-[#12417A] underline decoration-[#12417A]/35 underline-offset-2 hover:text-[#0B2E59] hover:decoration-[#0B2E59]"
                  >
                    {transfer.relatedIssueNumber}
                  </button>
                ) : (
                  <span className="font-mono font-semibold text-[#12417A]">
                    {transfer.relatedIssueNumber}
                  </span>
                )}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transfer details"
            className="shrink-0 rounded-lg p-1.5 text-[#5A6F87] transition-colors hover:bg-[#F4F7FB] hover:text-[#0B2E59]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Route Strip */}
          <div className="grid gap-3 bg-[#F8FAFC] px-4 py-3 text-xs sm:grid-cols-[1fr_auto_1fr] sm:items-center">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[#5A6F87]">Source Project &amp; Location (Deducted on Posting)</p>
              <p className="mt-0.5 break-words font-semibold text-[#0B2E59]">{sourceLabel}</p>
              <p className={`mt-0.5 text-[11px] ${transfer.sourceLocationName || transfer.sourceLocationId ? 'text-[#12417A]' : 'italic text-[#5A6F87]'}`}>
                {transfer.sourceLocationName || transfer.sourceLocationId || UNSPECIFIED_LOCATION_LABEL}
              </p>
            </div>
            <ArrowRight className="hidden h-4 w-4 shrink-0 text-[#5A6F87] sm:block" />
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[#5A6F87]">Destination Project &amp; Location (Added on Posting)</p>
              <p className="mt-0.5 break-words font-semibold text-[#0B2E59]">{destLabel}</p>
              <p className={`mt-0.5 text-[11px] ${transfer.destinationLocationName || transfer.destinationLocationId ? 'text-[#12417A]' : 'italic text-[#5A6F87]'}`}>
                {transfer.destinationLocationName || transfer.destinationLocationId || UNSPECIFIED_LOCATION_LABEL}
              </p>
            </div>
          </div>

          {/* Item & Quantity Key-Value Grid */}
          <dl className="grid grid-cols-1 divide-y divide-[#EFF3F8] border-y border-[#D8E2EE] text-xs sm:grid-cols-2 sm:divide-y-0">
            <div className="py-2.5 sm:border-b sm:border-r sm:border-[#EFF3F8] sm:pr-4">
              <dt className="text-[11px] text-[#5A6F87]">Item</dt>
              <dd className="mt-0.5 font-semibold text-[#0B2E59]">
                {transfer.itemCode} — {transfer.itemName}
              </dd>
              <dd className="mt-0.5 font-mono text-[11px] text-[#5A6F87]">
                Item ID: {transfer.itemId} · Category: {transfer.categoryName || '—'}
              </dd>
            </div>
            <div className="py-2.5 sm:border-b sm:border-[#EFF3F8] sm:pl-4">
              <dt className="text-[11px] text-[#5A6F87]">Variant</dt>
              <dd className="mt-0.5 font-mono font-semibold text-[#0B2E59]">
                {transfer.variantSku || '—'}
              </dd>
              <dd className="mt-0.5 font-mono text-[11px] text-[#5A6F87]">
                Variant ID: {transfer.variantId || 'Not variant-tracked'}
              </dd>
            </div>
            <div className="py-2.5 sm:border-b sm:border-r sm:border-[#EFF3F8] sm:pr-4">
              <dt className="text-[11px] text-[#5A6F87]">Transfer Quantity</dt>
              <dd className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#0B2E59]">
                {formatQty(transfer.transferQuantity)} {transfer.unit}
              </dd>
              <dd className="mt-0.5 text-[11px] text-[#5A6F87]">
                Source available snapshot:{' '}
                <span className="font-mono tabular-nums">
                  {formatQty(transfer.sourceAvailableQty)} {transfer.unit}
                </span>
              </dd>
            </div>
            <div className="py-2.5 sm:border-b sm:border-[#EFF3F8] sm:pl-4">
              <dt className="text-[11px] text-[#5A6F87]">Transfer Date &amp; Sync</dt>
              <dd className="mt-0.5 font-mono font-semibold tabular-nums text-[#0B2E59]">
                {transfer.transferDate || '—'}
              </dd>
              <dd className="mt-0.5 text-[11px] text-[#5A6F87]">Sheet sync: {syncLabel}</dd>
            </div>
            <div className="py-2.5 sm:col-span-2">
              <dt className="text-[11px] text-[#5A6F87]">Stock Effect</dt>
              <dd className="mt-0.5 text-[#0F2942]">
                {status === 'Received / Completed'
                  ? `Posted directly: deducted from ${transfer.sourceProjectId} and added to ${transfer.destinationProjectId} on ${formatTimestamp(transfer.postedAt || transfer.receivedDate || transfer.dispatchDate || transfer.transferDate)}.`
                  : status === 'Dispatched / In Transit'
                    ? `Deducted from ${transfer.sourceProjectId} on ${transfer.dispatchDate || transfer.transferDate}. Currently held in transit (excluded from available stock of both projects until receipt confirmation).`
                    : 'Not yet posted. No deduction or addition has been applied to either project.'}
              </dd>
            </div>
          </dl>

          {/* Workflow Milestones */}
          <div>
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#12417A]">
              Workflow Milestones
            </h4>
            <div className="grid grid-cols-2 divide-y divide-[#EFF3F8] border-y border-[#D8E2EE] text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <div className="py-2.5 pr-3">
                <p className="text-[11px] text-[#5A6F87]">Created</p>
                <p className="mt-0.5 font-medium text-[#0B2E59]">{transfer.createdBy || '—'}</p>
                {transfer.createdByEmail && (
                  <p className="mt-0.5 truncate text-[10px] text-[#5A6F87]">{transfer.createdByEmail}</p>
                )}
                <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#5A6F87]">
                  {formatTimestamp(transfer.createdAt)}
                </p>
              </div>
              <div className="py-2.5 pl-3 sm:px-3">
                <p className="text-[11px] text-[#5A6F87]">Posted</p>
                <p className="mt-0.5 font-medium text-[#0B2E59]">
                  {status === 'Received / Completed'
                    ? transfer.postedBy || transfer.receivedBy || transfer.dispatchedBy || transfer.approvedBy || '—'
                    : '—'}
                </p>
                {status === 'Received / Completed' && transfer.postedByEmail && (
                  <p className="mt-0.5 truncate text-[10px] text-[#5A6F87]">{transfer.postedByEmail}</p>
                )}
                <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#5A6F87]">
                  {status === 'Received / Completed'
                    ? formatTimestamp(transfer.postedAt || transfer.receivedDate || transfer.dispatchDate)
                    : '—'}
                </p>
              </div>
              <div className="col-span-2 py-2.5 sm:col-span-1 sm:pl-3">
                <p className="text-[11px] text-[#5A6F87]">Status</p>
                <p className={`mt-0.5 font-semibold ${statusUi.textClass}`}>
                  {formatTransferDisplayStatus(status)}
                </p>
                {transfer.transferNumber && (
                  <p className="mt-0.5 font-mono text-[10px] text-[#5A6F87]">
                    Ref: {transfer.transferNumber}
                  </p>
                )}
              </div>
            </div>

            {(transfer.rejectedBy || transfer.cancelledBy || rejectionOrCancelReason) && (
              <div className="mt-2.5 flex items-start gap-2 bg-[#FDECEC] px-3 py-2 text-xs text-[#9B2C2C]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div>
                  <p className="font-semibold">
                    {transfer.rejectedBy
                      ? `Rejected by ${transfer.rejectedBy}`
                      : transfer.cancelledBy
                        ? `Cancelled by ${transfer.cancelledBy}`
                        : status}{' '}
                    {(transfer.rejectedDate || transfer.cancelledDate) && (
                      <span className="font-mono text-[11px] font-normal">
                        · {formatTimestamp(transfer.rejectedDate || transfer.cancelledDate)}
                      </span>
                    )}
                  </p>
                  {rejectionOrCancelReason && (
                    <p className="mt-0.5 text-[#7F1D1D]">Reason: {rejectionOrCancelReason}</p>
                  )}
                </div>
              </div>
            )}

            {transfer.modifiedBy && (
              <p className="mt-2 text-[11px] text-[#5A6F87]">
                Last modified by <span className="font-medium text-[#0F2942]">{transfer.modifiedBy}</span>{' '}
                on <span className="font-mono tabular-nums">{formatTimestamp(transfer.modificationTime)}</span>
              </p>
            )}
          </div>

          {/* Remarks & Supporting Document */}
          {(transfer.remarks || safeDocHref) && (
            <div className="grid gap-3 border-t border-[#EFF3F8] pt-3 text-xs sm:grid-cols-2">
              <div>
                <p className="text-[11px] font-medium text-[#5A6F87]">Remarks</p>
                <p className="mt-0.5 break-words text-[#0F2942]">{transfer.remarks || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#5A6F87]">Supporting Document</p>
                {safeDocHref ? (
                  <a
                    href={safeDocHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1.5 font-medium text-[#12417A] hover:underline"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Open attached document</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <p className="mt-0.5 text-[#5A6F87]">—</p>
                )}
              </div>
            </div>
          )}

          {/* Audit Trail */}
          <div>
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#12417A]">
              Audit Trail ({matchingLogs.length})
            </h4>
            {matchingLogs.length === 0 ? (
              <p className="border-t border-[#EFF3F8] py-3 text-xs text-[#5A6F87]">
                No audit log entries recorded for this transfer yet.
              </p>
            ) : (
              <ul className="divide-y divide-[#EFF3F8] border-y border-[#D8E2EE]">
                {matchingLogs.map((log) => (
                  <li key={log.logId} className="py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[#12417A]">
                        {log.action}
                      </span>
                      <span className="text-[11px] text-[#5A6F87]">
                        {log.userName} ·{' '}
                        <span className="font-mono tabular-nums">{formatTimestamp(log.timestamp)}</span>
                      </span>
                    </div>
                    <p className="mt-1 text-[#0F2942]">{log.details}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#D8E2EE] bg-[#FAFBFD] px-5 py-3">
          {onOpenTransferTab && (
            <button
              type="button"
              onClick={() => {
                const targetNo = transfer.transferNumber;
                onClose();
                onOpenTransferTab(targetNo);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#12417A]/40 bg-white px-3.5 text-xs font-semibold text-[#0B2E59] hover:bg-[#E8F1FC] whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-[#12417A]" />
              Open in Transfers
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
