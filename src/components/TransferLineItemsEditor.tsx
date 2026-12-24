import { Plus, Trash2 } from 'lucide-react';
import type { ItemMaster, VariantMaster } from '../types/inventory';
import { MAX_TRANSFER_BATCH_LINES } from '../utils/interProjectTransfer';
import { SearchableSelect, type SelectOption } from './SearchableSelect';

export interface TransferDraftLine {
  id: string;
  itemId: string;
  variantId: string;
  transferQuantity: string;
}

interface TransferLineItemsEditorProps {
  lines: TransferDraftLine[];
  sourceProjectId: string;
  sourceLocationId: string;
  sourceLocationLabel?: string;
  items: ItemMaster[];
  variants: VariantMaster[];
  itemOptions: SelectOption[];
  getVariantOptionsForItem: (itemId: string) => SelectOption[];
  getSourceAvailable: (projectId: string, itemId: string, variantId?: string) => number;
  getPendingReservedQty: (projectId: string, itemId: string, variantId?: string) => number;
  previewNumbers: string[];
  duplicateLineMap: Map<number, number>;
  disabled?: boolean;
  onAddLine: () => void;
  onRemoveLine: (id: string) => void;
  onUpdateLine: (id: string, patch: Partial<Omit<TransferDraftLine, 'id'>>) => void;
}

function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number(value.toFixed(4)).toLocaleString('en-IN');
}

export function TransferLineItemsEditor({
  lines,
  sourceProjectId,
  sourceLocationId,
  sourceLocationLabel,
  items,
  variants,
  itemOptions,
  getVariantOptionsForItem,
  getSourceAvailable,
  getPendingReservedQty,
  previewNumbers,
  duplicateLineMap,
  disabled = false,
  onAddLine,
  onRemoveLine,
  onUpdateLine,
}: TransferLineItemsEditorProps) {
  const totalQty = lines.reduce((sum, line) => {
    const n = line.transferQuantity.trim() === '' ? 0 : Number(line.transferQuantity);
    return Number.isFinite(n) && n > 0 ? Number((sum + n).toFixed(4)) : sum;
  }, 0);

  const selectedUnits = new Set(
    lines
      .map((l) => items.find((i) => i.itemId === l.itemId)?.unit)
      .filter((u): u is string => Boolean(u)),
  );
  const sharedUnit = selectedUnits.size === 1 ? Array.from(selectedUnits)[0] : '';

  return (
    <div className="min-w-0 space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#12417A]">
          Transfer Item Lines
        </h3>
        <p className="text-xs text-slate-500 tabular-nums">
          <span>
            {lines.length === 1 ? '1 item line' : `${lines.length} item lines`}
          </span>
          {totalQty > 0 && (
            <>
              <span aria-hidden="true" className="mx-1.5 text-slate-300">
                ·
              </span>
              <span className="font-medium text-slate-700">
                Total: {formatQty(totalQty)} {sharedUnit || 'qty'}
              </span>
            </>
          )}
        </p>
      </div>

      <div className="divide-y divide-slate-200 border-y border-slate-200">
        {lines.map((line, idx) => {
          const lineItem = items.find((i) => i.itemId === line.itemId) || null;
          const variantOpts = getVariantOptionsForItem(line.itemId);
          const requiresVariant =
            lineItem?.variantTracking === 'Yes' || variantOpts.length > 0;
          const lineVariant = variants.find((v) => v.variantId === line.variantId) || null;
          const readyForStock = Boolean(
            sourceProjectId && sourceLocationId && line.itemId && (!requiresVariant || line.variantId),
          );
          const availableQty = readyForStock
            ? getSourceAvailable(sourceProjectId, line.itemId, line.variantId)
            : 0;
          const pendingReserved = readyForStock
            ? getPendingReservedQty(sourceProjectId, line.itemId, line.variantId)
            : 0;
          const parsedQty =
            line.transferQuantity.trim() === '' ? NaN : Number(line.transferQuantity);
          const firstDupLine = duplicateLineMap.get(idx);
          const isDuplicate = firstDupLine !== undefined;
          const isOverdraft =
            readyForStock &&
            !isDuplicate &&
            Number.isFinite(parsedQty) &&
            parsedQty > availableQty;
          const linePreviewNo = previewNumbers[idx] || '';

          return (
            <div
              key={line.id}
              data-testid={`transfer-line-${idx}`}
              className="min-w-0 space-y-2.5 py-3.5"
            >
              {lines.length > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-semibold text-slate-800">Line {idx + 1}</span>
                    {linePreviewNo && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono text-[11px] font-medium text-[#1E3A8A]">
                          {linePreviewNo}
                        </span>
                      </>
                    )}
                    {isDuplicate && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-medium text-red-600">
                          Duplicate of Line {firstDupLine}
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemoveLine(line.id)}
                    aria-label={`Remove item line ${idx + 1}`}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 transition-colors hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove</span>
                  </button>
                </div>
              )}

              <div className="grid min-w-0 items-start gap-3 md:grid-cols-12">
                <div className="min-w-0 md:col-span-4">
                  <SearchableSelect
                    id={`trf-item-${idx}`}
                    label="Item Name"
                    placeholder="Select item from Item Master..."
                    options={itemOptions}
                    value={line.itemId}
                    onChange={(val) =>
                      onUpdateLine(line.id, { itemId: val, variantId: '' })
                    }
                    disabled={disabled}
                    required
                  />
                </div>

                <div className="min-w-0 md:col-span-3">
                  <SearchableSelect
                    id={`trf-variant-${idx}`}
                    label="Variant"
                    placeholder={
                      !line.itemId
                        ? 'Select an item first'
                        : variantOpts.length === 0
                          ? 'Not variant-tracked'
                          : 'Select variant SKU...'
                    }
                    options={variantOpts}
                    value={line.variantId}
                    onChange={(val) => onUpdateLine(line.id, { variantId: val })}
                    disabled={disabled || !line.itemId || variantOpts.length === 0}
                    required={lineItem?.variantTracking === 'Yes'}
                  />
                </div>

                <div className="min-w-0 md:col-span-2">
                  <span
                    title={
                      sourceLocationLabel
                        ? `Available at ${sourceLocationLabel}`
                        : 'Source Project & Location Available Quantity'
                    }
                    className="mb-1.5 block truncate text-xs font-medium text-slate-700"
                  >
                    Available Qty
                  </span>
                  <div
                    data-testid={`trf-source-available-${idx}`}
                    className={`flex h-10 items-center justify-between gap-1.5 rounded-xl border px-3 ${
                      readyForStock
                        ? availableQty > 0
                          ? 'border-[#BDD6DC] bg-[#E8F1FC]/75 text-[#0B2E59]'
                          : 'border-red-200 bg-red-50/70 text-red-800'
                        : 'border-slate-200 bg-slate-50 text-slate-400'
                    }`}
                  >
                    <span className="truncate font-mono text-sm font-bold tabular-nums">
                      {readyForStock
                        ? formatQty(availableQty)
                        : sourceProjectId && !sourceLocationId
                          ? 'Select loc'
                          : '—'}
                    </span>
                    <span className="shrink-0 text-xs font-medium">
                      {lineItem?.unit || 'Unit'}
                    </span>
                  </div>
                  {sourceProjectId && !sourceLocationId && (
                    <p className="mt-1 text-[11px] leading-snug text-slate-500">
                      Select source location
                    </p>
                  )}
                  {pendingReserved > 0 && (
                    <p className="mt-1 text-[11px] leading-snug text-amber-700">
                      {formatQty(pendingReserved)} {lineItem?.unit || ''} in open transfers
                    </p>
                  )}
                </div>

                <div className="min-w-0 md:col-span-3">
                  <label
                    htmlFor={`trf-qty-${idx}`}
                    className="mb-1.5 block truncate text-xs font-medium text-slate-700"
                  >
                    Transfer Quantity <span className="text-red-600">*</span>
                  </label>
                  <input
                    id={`trf-qty-${idx}`}
                    type="number"
                    min="0.0001"
                    step="any"
                    disabled={disabled}
                    value={line.transferQuantity}
                    onChange={(e) =>
                      onUpdateLine(line.id, { transferQuantity: e.target.value })
                    }
                    placeholder="Enter quantity"
                    className={`h-10 w-full rounded-xl border bg-white px-3 text-sm tabular-nums text-slate-900 focus:outline-none focus:ring-2 disabled:bg-slate-100 disabled:text-slate-500 ${
                      isDuplicate || isOverdraft
                        ? 'border-red-400 focus:border-red-500 focus:ring-red-200'
                        : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/20'
                    }`}
                  />
                  {isDuplicate && (
                    <p className="mt-1 text-[11px] font-medium text-red-600">
                      Already added on Line {firstDupLine}. Combine qty or pick another item.
                    </p>
                  )}
                  {isOverdraft && (
                    <p className="mt-1 text-[11px] font-medium text-red-600">
                      Exceeds available stock ({formatQty(availableQty)}).
                    </p>
                  )}
                </div>
              </div>

              {(lines.length === 1 || Boolean(lineItem)) && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-slate-50/90 px-3 py-2 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="min-w-0">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      Item ID
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-xs font-semibold text-slate-800">
                      {lineItem?.itemId || '—'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      Item Code
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-xs font-semibold text-slate-800">
                      {lineItem?.itemCode || '—'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      Category Name
                    </span>
                    <span className="mt-0.5 block truncate text-xs font-semibold text-slate-800">
                      {lineItem?.categoryName || '—'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      Unit
                    </span>
                    <span className="mt-0.5 block truncate text-xs font-semibold text-slate-800">
                      {lineItem?.unit || '—'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      Variant ID
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-xs font-semibold text-[#1E3A8A]">
                      {lineVariant?.variantId || '—'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      Variant SKU
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-xs font-semibold text-[#1E3A8A]">
                      {lineVariant?.variantSku || '—'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-2 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={onAddLine}
          disabled={disabled || lines.length >= MAX_TRANSFER_BATCH_LINES}
          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-[#1E3A8A]/35 bg-white px-4 text-xs font-semibold text-[#1E3A8A] transition-colors hover:border-[#1E3A8A] hover:bg-blue-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Item Line</span>
        </button>
        {lines.length > 1 && (
          <p className="text-[11px] text-slate-500">
            Each item line is saved with its own sequential Transfer Number for approval, dispatch, and receipt tracking.
          </p>
        )}
      </div>
    </div>
  );
}
