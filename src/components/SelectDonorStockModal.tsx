import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  autoAllocateShortage,
  computeAllocationTotals,
  roundStockQty,
  type DonorProjectStockOption,
  type PlannedTransferAllocation,
} from '../utils/outwardShortageTransfer';
import { formatProjectLabel } from '../utils/stockEngine';

const QTY_EPSILON = 1e-6;

export interface SelectDonorStockModalProps {
  open: boolean;
  onClose: () => void;
  mode: 'plan' | 'create';
  issueNumber?: string;
  destinationProjectId: string;
  destinationProjectName: string;
  destinationLocationName?: string;
  itemCode: string;
  itemName: string;
  categoryName?: string;
  variantSku?: string;
  unit: string;
  availableStock: number;
  requiredQuantity: number;
  shortageQuantity: number;
  alreadyIncomingQty?: number;
  donors: DonorProjectStockOption[];
  initialAllocations?: PlannedTransferAllocation[];
  lockedSourceProjectIds?: ReadonlySet<string>;
  submitting?: boolean;
  onConfirm: (allocations: PlannedTransferAllocation[]) => void | Promise<void>;
}

function getDonorRowKey(donor: { donorKey?: string; projectId: string; locationId?: string }): string {
  return donor.donorKey || (donor.locationId ? `${donor.projectId}::${donor.locationId}` : donor.projectId);
}

function getAllocRowKey(alloc: { sourceProjectId: string; sourceLocationId?: string }): string {
  return alloc.sourceLocationId ? `${alloc.sourceProjectId}::${alloc.sourceLocationId}` : alloc.sourceProjectId;
}

function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = roundStockQty(value);
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function SelectDonorStockModal({
  open,
  onClose,
  mode,
  issueNumber,
  destinationProjectId,
  destinationProjectName,
  destinationLocationName,
  itemCode,
  itemName,
  categoryName,
  variantSku,
  unit,
  availableStock,
  requiredQuantity,
  shortageQuantity,
  alreadyIncomingQty = 0,
  donors,
  initialAllocations = [],
  lockedSourceProjectIds,
  submitting = false,
  onConfirm,
}: SelectDonorStockModalProps) {
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [qtyInputs, setQtyInputs] = useState<Record<string, string>>({});

  // Re-initialize selection draft whenever the modal opens
  useEffect(() => {
    if (!open) return;
    setSearch('');
    const nextSelected = new Set<string>();
    const nextInputs: Record<string, string> = {};
    for (const alloc of initialAllocations || []) {
      const key = getAllocRowKey(alloc);
      const qty = roundStockQty(Number(alloc.transferQuantity));
      if (!alloc.sourceProjectId || qty <= QTY_EPSILON) continue;
      if (lockedSourceProjectIds?.has(key) || lockedSourceProjectIds?.has(alloc.sourceProjectId)) continue;
      nextSelected.add(key);
      nextInputs[key] = formatQty(qty);
    }
    setSelectedIds(nextSelected);
    setQtyInputs(nextInputs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  const donorById = useMemo(
    () => new Map(donors.map((d) => [getDonorRowKey(d), d])),
    [donors],
  );

  const parsedAllocations = useMemo<PlannedTransferAllocation[]>(() => {
    const list: PlannedTransferAllocation[] = [];
    for (const rowKey of selectedIds) {
      const donor = donorById.get(rowKey);
      if (!donor) continue;
      if (lockedSourceProjectIds?.has(rowKey) || (!donor.locationId && lockedSourceProjectIds?.has(donor.projectId))) continue;
      const raw = qtyInputs[rowKey] ?? '';
      const qty = roundStockQty(Number(raw));
      if (raw !== '' && Number.isFinite(qty) && qty > QTY_EPSILON) {
        list.push({
          sourceProjectId: donor.projectId,
          sourceProjectName: donor.projectName,
          ...(donor.locationId
            ? { sourceLocationId: donor.locationId, sourceLocationName: donor.locationName || donor.location }
            : {}),
          availableStock: donor.allocatableStock,
          transferQuantity: qty,
        });
      }
    }
    return list;
  }, [selectedIds, qtyInputs, donorById, lockedSourceProjectIds]);

  const rowErrors = useMemo(() => {
    const map = new Map<string, string>();
    for (const projId of selectedIds) {
      const donor = donorById.get(projId);
      if (!donor) continue;
      const raw = (qtyInputs[projId] ?? '').trim();
      if (!raw) {
        map.set(projId, 'Enter a quantity.');
        continue;
      }
      const qty = Number(raw);
      if (!Number.isFinite(qty) || qty <= 0) {
        map.set(projId, 'Must be greater than 0.');
        continue;
      }
      if (qty > donor.allocatableStock + QTY_EPSILON) {
        map.set(projId, `Max ${formatQty(donor.allocatableStock)} ${unit}`);
      }
    }
    return map;
  }, [selectedIds, qtyInputs, donorById, unit]);

  const totals = useMemo(
    () => computeAllocationTotals(shortageQuantity, parsedAllocations),
    [shortageQuantity, parsedAllocations],
  );

  const filteredDonors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return donors;
    return donors.filter((d) =>
      `${d.projectId} ${d.projectName} ${d.location} ${d.funderName}`.toLowerCase().includes(q),
    );
  }, [donors, search]);

  const hasFreeDonors = useMemo(
    () =>
      donors.some((d) => {
        const key = getDonorRowKey(d);
        const locked = lockedSourceProjectIds?.has(key) || (!d.locationId && lockedSourceProjectIds?.has(d.projectId));
        return d.allocatableStock > QTY_EPSILON && !locked;
      }),
    [donors, lockedSourceProjectIds],
  );

  if (!open) return null;

  const isDonorLocked = (donor: DonorProjectStockOption) => {
    const key = getDonorRowKey(donor);
    return Boolean(
      lockedSourceProjectIds?.has(key) || (!donor.locationId && lockedSourceProjectIds?.has(donor.projectId)),
    );
  };

  const toggleProject = (donor: DonorProjectStockOption) => {
    const key = getDonorRowKey(donor);
    if (isDonorLocked(donor) || donor.allocatableStock <= QTY_EPSILON) {
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
        setQtyInputs((inputs) => {
          const copy = { ...inputs };
          delete copy[key];
          return copy;
        });
      } else {
        next.add(key);
        const autoQty = roundStockQty(Math.min(donor.allocatableStock, totals.remainingShortage));
        setQtyInputs((inputs) => ({
          ...inputs,
          [key]: autoQty > QTY_EPSILON ? formatQty(autoQty) : '',
        }));
      }
      return next;
    });
  };

  const handleQtyChange = (donor: DonorProjectStockOption, value: string) => {
    const key = getDonorRowKey(donor);
    if (isDonorLocked(donor)) return;
    setQtyInputs((prev) => ({ ...prev, [key]: value }));
    const parsed = Number(value);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (value.trim() !== '' && Number.isFinite(parsed) && parsed > 0) {
        next.add(key);
      } else if (value.trim() === '') {
        next.delete(key);
      }
      return next;
    });
  };

  const handleAutoFill = () => {
    const plan = autoAllocateShortage(donors, shortageQuantity, lockedSourceProjectIds);
    const nextSelected = new Set<string>();
    const nextInputs: Record<string, string> = {};
    for (const entry of plan) {
      const key = getAllocRowKey(entry);
      nextSelected.add(key);
      nextInputs[key] = formatQty(entry.transferQuantity);
    }
    setSelectedIds(nextSelected);
    setQtyInputs(nextInputs);
  };

  const handleClear = () => {
    setSelectedIds(new Set());
    setQtyInputs({});
  };

  const hasRowError = rowErrors.size > 0;
  const hasOverAllocation = totals.overAllocatedQty > QTY_EPSILON;
  const selectedCount = parsedAllocations.length;
  const canClearExistingPlan =
    mode === 'plan' && initialAllocations.length > 0 && selectedIds.size === 0;
  const canSubmit =
    !submitting &&
    !hasRowError &&
    !hasOverAllocation &&
    (selectedCount > 0 || canClearExistingPlan);

  const handleConfirm = async () => {
    if (!canSubmit) return;
    await onConfirm(parsedAllocations);
  };

  const destinationLabel = formatProjectLabel(destinationProjectId, destinationProjectName);

  const submitLabel = submitting
    ? 'Creating Transfers...'
    : canClearExistingPlan
      ? 'Remove Allocations'
      : mode === 'create'
        ? selectedCount > 1
          ? `Confirm & Create ${selectedCount} Transfers`
          : 'Confirm & Create Transfer'
        : selectedCount > 0
          ? `Confirm Allocation (${selectedCount})`
          : 'Confirm Allocation';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="select-donor-stock-title"
        data-testid="select-donor-stock-modal"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 shrink-0 text-[#0B2E59]" />
              <h3
                id="select-donor-stock-title"
                className="text-base font-bold text-[#0B2E59]"
              >
                Select Stock from Other Projects / Locations
              </h3>
            </div>
            <p className="mt-1 truncate text-xs text-slate-600" title={`${itemCode} — ${itemName}`}>
              <span className="font-mono font-medium text-slate-800">{itemCode}</span> —{' '}
              <span className="font-semibold text-slate-900">{itemName}</span>
              {variantSku && (
                <span className="font-mono text-[#12417A]"> · {variantSku}</span>
              )}
              {categoryName && <span className="text-slate-400"> · {categoryName}</span>}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-slate-500" title={destinationLabel}>
              Destination: <span className="font-medium text-slate-700">{destinationLabel}</span>
              {destinationLocationName && (
                <span className="font-medium text-[#0B2E59]"> · {destinationLocationName}</span>
              )}
              {issueNumber && (
                <span className="font-mono text-[#1E3A8A]"> · {issueNumber}</span>
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close donor project selector"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12417A] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-3">
          <dl className="grid grid-cols-2 gap-y-2 text-xs sm:grid-cols-5 sm:divide-x sm:divide-slate-200">
            <div className="sm:pr-3">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                Available
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-800">
                {formatQty(availableStock)}{' '}
                <span className="font-sans text-[11px] font-normal text-slate-500">{unit}</span>
              </dd>
            </div>
            <div className="sm:px-3">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                Required
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {formatQty(requiredQuantity)}{' '}
                <span className="font-sans text-[11px] font-normal text-slate-500">{unit}</span>
              </dd>
            </div>
            <div className="sm:px-3">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                {alreadyIncomingQty > QTY_EPSILON ? 'Uncovered Shortage' : 'Shortage'}
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-amber-700">
                {formatQty(shortageQuantity)}{' '}
                <span className="font-sans text-[11px] font-normal text-amber-700/80">{unit}</span>
              </dd>
            </div>
            <div className="sm:px-3">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                Allocated
              </dt>
              <dd
                data-testid="donor-modal-allocated"
                className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#1E3A8A]"
              >
                {formatQty(totals.totalAllocated)}{' '}
                <span className="font-sans text-[11px] font-normal text-slate-500">{unit}</span>
              </dd>
            </div>
            <div className="sm:pl-3">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                Remaining
              </dt>
              <dd
                data-testid="donor-modal-remaining"
                className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                  hasOverAllocation
                    ? 'text-red-700'
                    : totals.isFullyCovered
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                }`}
              >
                {formatQty(totals.remainingShortage)}{' '}
                <span className="font-sans text-[11px] font-normal opacity-80">{unit}</span>
              </dd>
            </div>
          </dl>
          {alreadyIncomingQty > QTY_EPSILON && (
            <p className="mt-2 text-[11px] text-slate-600">
              <span className="font-mono font-semibold tabular-nums text-slate-800">
                {formatQty(alreadyIncomingQty)} {unit}
              </span>{' '}
              already covered by active linked transfer(s) for this issue.
            </p>
          )}
        </div>

        {/* Search & Quick Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects by ID, name, or location..."
              aria-label="Search source projects"
              className="h-10 w-full rounded-lg border border-slate-300 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#12417A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting || !hasFreeDonors || shortageQuantity <= QTY_EPSILON}
              onClick={handleAutoFill}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-[#1E3A8A]/30 bg-blue-50/70 px-3 text-xs font-semibold text-[#1E3A8A] whitespace-nowrap hover:bg-blue-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12417A] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Auto-Fill Shortage
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                disabled={submitting}
                onClick={handleClear}
                className="inline-flex h-10 shrink-0 items-center rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12417A] disabled:opacity-50"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Donor Table */}
        <div className="flex-1 overflow-y-auto px-5 py-2">
          {donors.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No other projects currently hold available stock for{' '}
              <span className="font-semibold text-slate-700">{itemName}</span>
              {variantSku ? (
                <>
                  {' '}
                  (<span className="font-mono text-[#1E3A8A]">{variantSku}</span>)
                </>
              ) : null}
              . You can still submit this as a Pending Requisition and transfer stock later.
            </div>
          ) : filteredDonors.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No projects match &ldquo;{search.trim()}&rdquo;.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500">
                    <th className="w-12 py-2.5 pr-2 text-center whitespace-nowrap">Select</th>
                    <th className="py-2.5 pr-3 whitespace-nowrap">Project &amp; Location</th>
                    <th className="py-2.5 pr-3 text-right whitespace-nowrap">Available Stock</th>
                    <th className="w-40 py-2.5 text-right whitespace-nowrap">
                      Required Transfer Qty
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDonors.map((donor) => {
                    const rowKey = getDonorRowKey(donor);
                    const isLocked = isDonorLocked(donor);
                    const isUnavailable = donor.allocatableStock <= QTY_EPSILON;
                    const isDisabled = isLocked || isUnavailable || submitting;
                    const isChecked = selectedIds.has(rowKey);
                    const inputVal = qtyInputs[rowKey] ?? '';
                    const errorMsg = rowErrors.get(rowKey);
                    const locDisplay = donor.locationName || donor.location;
                    const label = `${formatProjectLabel(donor.projectId, donor.projectName)}${locDisplay ? ` — ${locDisplay}` : ''}`;
                    const reservedTotal = roundStockQty(
                      donor.openOutgoingQty + donor.stagedElsewhereQty,
                    );

                    return (
                      <tr
                        key={rowKey}
                        className={`transition-colors ${
                          isChecked
                            ? 'bg-blue-50/40'
                            : isDisabled
                              ? 'bg-slate-50/60 opacity-65'
                              : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-3 pr-2 text-center align-middle">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isDisabled}
                            onChange={() => toggleProject(donor)}
                            aria-label={`Select ${label}`}
                            className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A] disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="py-3 pr-3 align-middle">
                          <div className="font-medium text-slate-900" title={label}>
                            <span className="font-mono text-slate-500">{donor.projectId}</span> —{' '}
                            {donor.projectName}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                            {locDisplay && (
                              <span className="font-medium text-[#1E3A8A]">{locDisplay}</span>
                            )}
                            {donor.isSameProject && (
                              <span className="font-medium text-emerald-700">
                                Same project · other location
                              </span>
                            )}
                            {donor.activeStatus !== 'Active' && (
                              <span className="text-amber-700">{donor.activeStatus}</span>
                            )}
                            {isLocked && (
                              <span className="font-medium text-amber-700">
                                Active transfer already linked
                              </span>
                            )}
                            {!isLocked && donor.openOutgoingQty > QTY_EPSILON && (
                              <span className="text-slate-500 tabular-nums">
                                {formatQty(donor.openOutgoingQty)} {unit} in open transfers
                              </span>
                            )}
                            {!isLocked && donor.stagedElsewhereQty > QTY_EPSILON && (
                              <span className="text-slate-500 tabular-nums">
                                {formatQty(donor.stagedElsewhereQty)} {unit} staged on another line
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-right align-middle whitespace-nowrap">
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {formatQty(donor.allocatableStock)} {unit}
                          </span>
                          {reservedTotal > QTY_EPSILON && (
                            <span className="block font-mono text-[10px] tabular-nums text-slate-400">
                              of {formatQty(donor.closingStock)} {unit}
                            </span>
                          )}
                        </td>
                        <td className="py-3 text-right align-middle">
                          <div className="inline-flex flex-col items-end">
                            <input
                              type="number"
                              min={0}
                              max={donor.allocatableStock}
                              step="any"
                              disabled={isDisabled}
                              value={inputVal}
                              placeholder="0"
                              onChange={(e) => handleQtyChange(donor, e.target.value)}
                              aria-label={`Transfer quantity from ${donor.projectId}`}
                              className={`h-9 w-28 rounded-lg border px-2.5 text-right font-mono text-xs tabular-nums focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-100 ${
                                errorMsg
                                  ? 'border-red-400 bg-red-50/40 text-red-900 focus:ring-red-200'
                                  : isChecked
                                    ? 'border-[#1E3A8A] bg-white text-slate-900 focus:ring-[#1E3A8A]/20'
                                    : 'border-slate-300 bg-white text-slate-800 focus:border-[#12417A] focus:ring-[#1E3A8A]/20'
                              }`}
                            />
                            {errorMsg && (
                              <span className="mt-0.5 text-[10px] font-medium text-red-700">
                                {errorMsg}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-5 py-3.5">
          <div className="min-w-0 flex-1 text-xs">
            {hasRowError ? (
              <p className="flex items-center gap-1.5 font-medium text-red-700">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>Correct highlighted transfer quantities before confirming.</span>
              </p>
            ) : hasOverAllocation ? (
              <p className="flex items-center gap-1.5 font-medium text-red-700">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Allocated total exceeds shortage by{' '}
                  <span className="font-mono tabular-nums">
                    {formatQty(totals.overAllocatedQty)} {unit}
                  </span>
                  .
                </span>
              </p>
            ) : selectedCount === 0 ? (
              <p className="text-slate-500">
                {canClearExistingPlan
                  ? 'Confirm to remove the staged transfer allocations from this item row.'
                  : 'Select one or more source projects. Stock transfers remain in Pending Approval until approved, dispatched, and received.'}
              </p>
            ) : totals.isFullyCovered ? (
              <p className="flex items-center gap-1.5 font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Shortage fully covered across {selectedCount}{' '}
                  {selectedCount === 1 ? 'project' : 'projects'}.
                </span>
              </p>
            ) : (
              <p className="flex items-center gap-1.5 font-medium text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Partial allocation —{' '}
                  <span className="font-mono tabular-nums">
                    {formatQty(totals.remainingShortage)} {unit}
                  </span>{' '}
                  shortage remaining.
                </span>
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-10 shrink-0 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12417A] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleConfirm}
              className="h-10 shrink-0 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#12417A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12417A] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
