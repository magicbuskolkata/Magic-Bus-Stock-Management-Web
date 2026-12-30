import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  FileText,
  FileUp,
  History,
  MapPin,
  PackageCheck,
  RefreshCw,
  Search,
  Send,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { getGasConfig } from '../utils/gasBridge';
import type {
  InterProjectTransferEntry,
  OperatorIdentity,
  SheetSyncStatus,
  StockDatabase,
  TransferStatus,
  UserRole,
} from '../types/inventory';
import { ApiError, apiRequest, fileToBase64 } from '../utils/apiClient';
import { connectGoogleWorkspaceForSync } from '../utils/googleWorkspaceSync';
import {
  INTER_PROJECT_TRANSFERS_SHEET_NAME,
  MAX_TRANSFER_BATCH_LINES,
  type TransferWorkflowAction,
  buildSequentialTransferNumbers,
  buildTransferSummaryMetrics,
  canRolePerformTransferAction,
  formatTransferDisplayStatus,
  formatTransferSyncStatusLabel,
  getSafeDocumentHref,
  getTransferLineKey,
  isSafeDocumentLink,
  isTransferEditable,
  normalizeTransferStatus,
  normalizeTransferSyncStatus,
  validateTransferBatchLines,
  validateTransferCandidate,
} from '../utils/interProjectTransfer';
import {
  UNSPECIFIED_LOCATION_FILTER,
  UNSPECIFIED_LOCATION_LABEL,
  buildLocationIndex,
  calculateProjectLocationItemStock,
  formatLocationLabel,
  matchesLocationFilter,
  resolveEntryLocation,
} from '../utils/locationStock';
import { generateNextSequence } from '../utils/numberGenerator';
import { formatProjectLabel } from '../utils/stockEngine';
import { hasGranularPermission, normalizeUserRole } from '../utils/userPermissions';
import { SearchableSelect } from './SearchableSelect';
import { type TransferDraftLine, TransferLineItemsEditor } from './TransferLineItemsEditor';
import {
  TransactionPrintPreviewModal,
  type TransferPrintPreviewPayload,
} from './TransactionPrintPreviewModal';

let transferDraftLineCounter = 0;
function createEmptyTransferLine(): TransferDraftLine {
  transferDraftLineCounter += 1;
  return {
    id: `trf-line-${transferDraftLineCounter}`,
    itemId: '',
    variantId: '',
    transferQuantity: '',
  };
}

function formatTransferNumberRange(numbers: string[]): string {
  if (numbers.length <= 1) return numbers[0] || '';
  const first = numbers[0];
  const last = numbers[numbers.length - 1];
  const firstParts = first.split('/');
  const lastParts = last.split('/');
  if (
    firstParts.length === 3 &&
    lastParts.length === 3 &&
    firstParts[0] === lastParts[0] &&
    firstParts[1] === lastParts[1]
  ) {
    return `${first} – ${lastParts[2]}`;
  }
  return `${first} – ${last}`;
}

interface ProjectTransferPanelProps {
  db: StockDatabase;
  userRole: UserRole;
  currentUser?: OperatorIdentity;
  authorizedLocationIds?: string[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
  initialSearch?: string;
  onClearInitialSearch?: () => void;
  onOpenOutwardIssue?: (issueNumber: string) => void;
}

function makeTransferClientRequestId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatTransferPostingNow(): string {
  return new Date().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

interface TransferMutationResponse extends Partial<InterProjectTransferEntry> {
  entry?: InterProjectTransferEntry;
  entries?: InterProjectTransferEntry[];
  transferNumbers?: string[];
  count?: number;
  sheetName?: string;
  databaseSaved?: boolean;
  sheetSynced?: boolean;
  syncStatus?: SheetSyncStatus;
  syncError?: string;
  lastSyncedAt?: string;
}

interface TransferFlashState {
  title: string;
  transferNumber: string;
  transferNumbers: string[];
  lineCount: number;
  sourceLabel: string;
  destinationLabel: string;
  itemLabel: string;
  variantSku?: string;
  quantity: number;
  unit: string;
  status: TransferStatus;
  syncStatus: SheetSyncStatus;
  syncError?: string;
}

type SortKey =
  | 'transferNumber'
  | 'transferDate'
  | 'sourceProjectId'
  | 'destinationProjectId'
  | 'itemName'
  | 'transferQuantity'
  | 'status';

const ALL_STATUSES: TransferStatus[] = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Dispatched / In Transit',
  'Received / Completed',
  'Rejected',
  'Cancelled',
];

function statusBadgeClass(status: TransferStatus): string {
  switch (status) {
    case 'Draft':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    case 'Pending Approval':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Approved':
      return 'bg-blue-50 text-[#1E3A8A] border-blue-200';
    case 'Dispatched / In Transit':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'Received / Completed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Rejected':
      return 'bg-red-50 text-red-800 border-red-200';
    case 'Cancelled':
      return 'bg-slate-100 text-slate-500 border-slate-200 line-through';
  }
}

function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number(value.toFixed(4)).toLocaleString('en-IN');
}

function formatTimestamp(raw?: string): string {
  if (!raw) return '—';
  const trimmed = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return trimmed;
  return new Date(parsed).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function ProjectTransferPanel({
  db,
  userRole,
  currentUser,
  authorizedLocationIds,
  onRefresh,
  onNotify,
  initialSearch,
  onClearInitialSearch,
  onOpenOutwardIssue,
}: ProjectTransferPanelProps) {
  const canonicalRole = normalizeUserRole(userRole);
  const legacyCanCreate =
    canonicalRole === 'Admin' ||
    canonicalRole === 'Store Manager' ||
    canonicalRole === 'Store Officer';
  const canViewTransfers = currentUser ? hasGranularPermission(currentUser, 'transfers.view') : true;
  const canAddTransfers = currentUser ? hasGranularPermission(currentUser, 'transfers.add') : legacyCanCreate;
  const canEditTransfers = currentUser ? hasGranularPermission(currentUser, 'transfers.edit') : legacyCanCreate;
  const canDeleteTransfers = currentUser ? hasGranularPermission(currentUser, 'transfers.delete') : legacyCanCreate;
  const canCreate = canAddTransfers;

  const transfers = useMemo(
    () => (Array.isArray(db.interProjectTransfers) ? db.interProjectTransfers : []),
    [db.interProjectTransfers],
  );
  const metrics = useMemo(() => buildTransferSummaryMetrics(transfers), [transfers]);

  const projectNameById = useMemo(
    () => new Map(db.projects.map((p) => [p.projectId, p.projectName])),
    [db.projects],
  );

  // Create form state
  const [transferDate, setTransferDate] = useState(todayIso);
  const [previewTransferNo, setPreviewTransferNo] = useState('');
  const [sourceProjectId, setSourceProjectId] = useState('');
  const [sourceLocationId, setSourceLocationId] = useState('');
  const [destinationProjectId, setDestinationProjectId] = useState('');
  const [destinationLocationId, setDestinationLocationId] = useState('');
  const [lines, setLines] = useState<TransferDraftLine[]>(() => [createEmptyTransferLine()]);
  const [dispatchedBy, setDispatchedBy] = useState('');
  const [receivedBy, setReceivedBy] = useState('');
  const [remarks, setRemarks] = useState('');
  const [documentLink, setDocumentLink] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Sync & feedback state
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [retryingSyncKey, setRetryingSyncKey] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [flashConfirmation, setFlashConfirmation] = useState<TransferFlashState | null>(null);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);

  // Register filters & sorting
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [projectFilter, setProjectFilter] = useState<string>('');
  const [locationFilter, setLocationFilter] = useState<string>('');
  const [search, setSearch] = useState(initialSearch || '');
  const [sortKey, setSortKey] = useState<SortKey>('transferDate');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 12;

  useEffect(() => {
    if (!initialSearch) return;
    setSearch(initialSearch);
    setStatusFilter('');
    setProjectFilter('');
    setLocationFilter('');
    setPage(1);
    onClearInitialSearch?.();
  }, [initialSearch, onClearInitialSearch]);

  // Modals
  const [editTarget, setEditTarget] = useState<InterProjectTransferEntry | null>(null);
  const [editForm, setEditForm] = useState({
    transferDate: '',
    sourceProjectId: '',
    sourceLocationId: '',
    destinationProjectId: '',
    destinationLocationId: '',
    itemId: '',
    variantId: '',
    transferQuantity: '',
    dispatchedBy: '',
    receivedBy: '',
    remarks: '',
    documentLink: '',
    uploadedFileName: '',
  });
  const [editUploadingDoc, setEditUploadingDoc] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [receiveModal, setReceiveModal] = useState<{
    entry: InterProjectTransferEntry;
    receivedBy: string;
    receivedDate: string;
    remarks: string;
  } | null>(null);

  const [reasonModal, setReasonModal] = useState<{
    entry: InterProjectTransferEntry;
    action: 'cancel';
    reason: string;
  } | null>(null);

  const [historyTarget, setHistoryTarget] = useState<InterProjectTransferEntry | null>(null);

  const [postingPreview, setPostingPreview] = useState<TransferPrintPreviewPayload | null>(null);
  const [postingPreviewError, setPostingPreviewError] = useState<string | null>(null);
  const pendingTransferPostRef = useRef<
    | {
        kind: 'create';
        clientRequestId: string;
        batchLines: Array<{
          itemId: string;
          variantId?: string;
          variantSku?: string;
          transferQuantity: number;
        }>;
      }
    | {
        kind: 'row';
        clientRequestId: string;
        entry: InterProjectTransferEntry;
      }
    | null
  >(null);

  // Auto-preview next Transfer Number whenever date or transfer count changes
  useEffect(() => {
    const fallback = generateNextSequence(
      'TRF',
      transfers.map((t) => t.transferNumber),
      transferDate || new Date(),
    );
    setPreviewTransferNo(fallback);
    if (!canCreate) return;
    let cancelled = false;
    apiRequest<{ ok?: boolean; number?: string }>('/api/numbers/next', {
      method: 'POST',
      body: JSON.stringify({ prefix: 'TRF', date: transferDate || todayIso() }),
    })
      .then((res) => {
        if (!cancelled && res.number) setPreviewTransferNo(res.number);
      })
      .catch(() => {
        // Keep local sequential preview; final unique number is assigned on server save
      });
    return () => {
      cancelled = true;
    };
  }, [canCreate, transferDate, transfers]);

  // Select options
  const projectOptions = useMemo(
    () =>
      db.projects
        .filter((p) => p.activeStatus === 'Active')
        .map((p) => ({
          value: p.projectId,
          label: formatProjectLabel(p.projectId, p.projectName),
          sublabel: [p.location, p.funderName].filter(Boolean).join(' · '),
        })),
    [db.projects],
  );

  const itemOptions = useMemo(
    () =>
      db.items
        .filter((i) => i.activeStatus === 'Active')
        .map((i) => ({
          value: i.itemId,
          label: `${i.itemCode} — ${i.itemName}`,
          sublabel: `${i.categoryName} · Unit: ${i.unit}${i.variantTracking === 'Yes' ? ' · Variant-Tracked' : ''}`,
        })),
    [db.items],
  );

  const employeeSuggestions = useMemo(
    () =>
      db.employees
        .filter((e) => e.activeStatus === 'Active')
        .map((e) => ({
          id: e.employeeId,
          name: e.employeeName,
          label: `${e.employeeName} (${e.employeeId})`,
        })),
    [db.employees],
  );

  const getVariantOptionsForItem = useCallback(
    (targetItemId: string) => {
      if (!targetItemId) return [];
      return (db.variants || [])
        .filter((v) => v.itemId === targetItemId && v.activeStatus === 'Active')
        .map((v) => ({
          value: v.variantId,
          label: v.variantSku,
          sublabel: [v.brand, v.size, v.color, v.sleeveType, v.modelSpec]
            .filter(Boolean)
            .join(' · '),
        }));
    },
    [db.variants],
  );

  const locationIndex = useMemo(
    () => buildLocationIndex(db.locations || []),
    [db.locations],
  );

  const authorizedLocationIdSet = useMemo(() => {
    if (!authorizedLocationIds) return null;
    return new Set(authorizedLocationIds.map((id) => String(id).trim().toLowerCase()).filter(Boolean));
  }, [authorizedLocationIds]);

  const authorizedLocationsList = useMemo(() => {
    const all = db.locations || [];
    if (!authorizedLocationIdSet) return all;
    return all.filter((l) => authorizedLocationIdSet.has(String(l.locationId || '').trim().toLowerCase()));
  }, [db.locations, authorizedLocationIdSet]);

  const activeLocationOptions = useMemo(
    () =>
      (db.locations || [])
        .filter((l) => l.activeStatus === 'Active')
        .map((l) => ({
          value: l.locationId,
          label: formatLocationLabel(l),
          sublabel: [l.locationType, l.city, l.state].filter(Boolean).join(' · '),
        })),
    [db.locations],
  );

  const authorizedSourceLocationOptions = useMemo(
    () =>
      authorizedLocationsList
        .filter((l) => l.activeStatus === 'Active')
        .map((l) => ({
          value: l.locationId,
          label: formatLocationLabel(l),
          sublabel: [l.locationType, l.city, l.state].filter(Boolean).join(' · '),
        })),
    [authorizedLocationsList],
  );

  useEffect(() => {
    if (authorizedSourceLocationOptions.length === 1 && !sourceLocationId) {
      setSourceLocationId(authorizedSourceLocationOptions[0].value);
    } else if (
      sourceLocationId &&
      !authorizedSourceLocationOptions.some((opt) => opt.value === sourceLocationId)
    ) {
      setSourceLocationId(
        authorizedSourceLocationOptions.length === 1 ? authorizedSourceLocationOptions[0].value : '',
      );
    }
  }, [authorizedSourceLocationOptions, sourceLocationId]);

  const getLocationDisplay = useCallback(
    (locId?: string, locName?: string): string => {
      if (!locId && !locName) return '';
      const resolved = resolveEntryLocation({ locationId: locId, locationName: locName }, locationIndex);
      return resolved.isUnspecified ? '' : resolved.locationName;
    },
    [locationIndex],
  );

  const getSourceAvailable = useCallback(
    (projId: string, targetItemId: string, targetVariantId?: string, locId?: string): number => {
      const effectiveLocId = locId !== undefined ? locId : sourceLocationId;
      if (!projId || !effectiveLocId || !targetItemId) return 0;
      const item = db.items.find((i) => i.itemId === targetItemId);
      const hasVariants =
        item?.variantTracking === 'Yes' ||
        (db.variants || []).some((v) => v.itemId === targetItemId && v.activeStatus === 'Active');
      if (hasVariants && !targetVariantId) return 0;
      return calculateProjectLocationItemStock({
        projectId: projId,
        locationIdOrName: effectiveLocId,
        itemId: targetItemId,
        variantId: targetVariantId || '',
        openingStock: db.openingStock,
        inwardsStock: db.inwardsStock,
        outwardsStock: db.outwardsStock,
        interProjectTransfers: transfers,
        locationIndex,
      }).closingStock;
    },
    [
      sourceLocationId,
      db.items,
      db.variants,
      db.openingStock,
      db.inwardsStock,
      db.outwardsStock,
      transfers,
      locationIndex,
    ],
  );

  const getPendingReservedQty = useCallback(
    (
      projId: string,
      targetItemId: string,
      targetVariantId?: string,
      excludeTransferNumber?: string,
      locId?: string,
    ): number => {
      const effectiveLocId = locId !== undefined ? locId : sourceLocationId;
      if (!projId || !effectiveLocId || !targetItemId) return 0;
      const targetLocKey = resolveEntryLocation({ locationId: effectiveLocId }, locationIndex).key;
      let total = 0;
      for (const t of transfers) {
        if (excludeTransferNumber && t.transferNumber === excludeTransferNumber) continue;
        const st = normalizeTransferStatus(t.status);
        if (st !== 'Draft' && st !== 'Pending Approval' && st !== 'Approved') continue;
        if (t.sourceProjectId !== projId || t.itemId !== targetItemId) continue;
        if (String(t.variantId || '') !== String(targetVariantId || '')) continue;
        const tLocKey = resolveEntryLocation(
          { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
          locationIndex,
        ).key;
        if (tLocKey !== targetLocKey) continue;
        total += Number(t.transferQuantity) || 0;
      }
      return Number(total.toFixed(4));
    },
    [transfers, sourceLocationId, locationIndex],
  );

  // Multi-line derived validation & sequential preview for create form
  const isSameProject =
    Boolean(sourceProjectId) &&
    Boolean(destinationProjectId) &&
    sourceProjectId === destinationProjectId;
  const isSameRoute =
    isSameProject &&
    Boolean(sourceLocationId) &&
    Boolean(destinationLocationId) &&
    sourceLocationId === destinationLocationId;
  const isSameProjectCrossLocation =
    isSameProject &&
    Boolean(sourceLocationId) &&
    Boolean(destinationLocationId) &&
    sourceLocationId !== destinationLocationId;

  const existingTransferNumbers = useMemo(
    () => transfers.map((t) => t.transferNumber),
    [transfers],
  );

  const previewNumbers = useMemo(
    () =>
      buildSequentialTransferNumbers(
        previewTransferNo,
        lines.length,
        (pool) => generateNextSequence('TRF', pool, transferDate || new Date()),
        existingTransferNumbers,
      ),
    [previewTransferNo, lines.length, transferDate, existingTransferNumbers],
  );

  const duplicateLineMap = useMemo(() => {
    const seen = new Map<string, number>();
    const dups = new Map<number, number>();
    lines.forEach((line, idx) => {
      if (!line.itemId) return;
      const item = db.items.find((i) => i.itemId === line.itemId);
      const variantOpts = getVariantOptionsForItem(line.itemId);
      const requiresVariant = item?.variantTracking === 'Yes' || variantOpts.length > 0;
      if (requiresVariant && !line.variantId) return;
      const key = getTransferLineKey(line.itemId, line.variantId);
      const first = seen.get(key);
      if (first !== undefined) {
        dups.set(idx, first);
      } else {
        seen.set(key, idx + 1);
      }
    });
    return dups;
  }, [lines, db.items, getVariantOptionsForItem]);

  const hasAnyDuplicate = duplicateLineMap.size > 0;

  const hasAnyOverdraft = useMemo(() => {
    if (!sourceProjectId || !sourceLocationId) return false;
    return lines.some((line, idx) => {
      if (!line.itemId || duplicateLineMap.has(idx)) return false;
      const item = db.items.find((i) => i.itemId === line.itemId);
      const variantOpts = getVariantOptionsForItem(line.itemId);
      const requiresVariant = item?.variantTracking === 'Yes' || variantOpts.length > 0;
      if (requiresVariant && !line.variantId) return false;
      const qty = line.transferQuantity.trim() === '' ? NaN : Number(line.transferQuantity);
      if (!Number.isFinite(qty)) return false;
      return qty > getSourceAvailable(sourceProjectId, line.itemId, line.variantId, sourceLocationId);
    });
  }, [sourceProjectId, sourceLocationId, lines, duplicateLineMap, db.items, getVariantOptionsForItem, getSourceAvailable]);

  const isFormDirty = Boolean(
    sourceProjectId ||
      sourceLocationId ||
      destinationProjectId ||
      destinationLocationId ||
      lines.length > 1 ||
      lines.some((l) => Boolean(l.itemId || l.variantId || l.transferQuantity)) ||
      dispatchedBy ||
      receivedBy ||
      remarks ||
      documentLink,
  );

  // Selected entities for edit modal
  const editItem = useMemo(
    () => db.items.find((i) => i.itemId === editForm.itemId) || null,
    [db.items, editForm.itemId],
  );
  const editVariantOptions = useMemo(
    () => getVariantOptionsForItem(editForm.itemId),
    [getVariantOptionsForItem, editForm.itemId],
  );
  const editRequiresVariant =
    editItem?.variantTracking === 'Yes' || editVariantOptions.length > 0;
  const editAvailableQty = useMemo(
    () =>
      getSourceAvailable(
        editForm.sourceProjectId,
        editForm.itemId,
        editForm.variantId,
        editForm.sourceLocationId,
      ),
    [
      getSourceAvailable,
      editForm.sourceProjectId,
      editForm.sourceLocationId,
      editForm.itemId,
      editForm.variantId,
    ],
  );

  const handleAddLine = () => {
    setLines((prev) =>
      prev.length >= MAX_TRANSFER_BATCH_LINES ? prev : [...prev, createEmptyTransferLine()],
    );
    setFormError(null);
  };

  const handleRemoveLine = (id: string) => {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.id !== id)));
    setFormError(null);
  };

  const handleUpdateLine = (id: string, patch: Partial<Omit<TransferDraftLine, 'id'>>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    setFormError(null);
  };

  const resetCreateForm = () => {
    setSourceProjectId('');
    setSourceLocationId('');
    setDestinationProjectId('');
    setDestinationLocationId('');
    setLines([createEmptyTransferLine()]);
    setDispatchedBy('');
    setReceivedBy('');
    setRemarks('');
    setDocumentLink('');
    setUploadedFileName('');
    setFormError(null);
  };

  const buildFlash = (
    title: string,
    res: TransferMutationResponse,
    fallback?: Partial<InterProjectTransferEntry>,
  ): TransferFlashState => {
    const entries =
      Array.isArray(res.entries) && res.entries.length > 0
        ? res.entries
        : [res.entry || (res as InterProjectTransferEntry)];
    const entry = entries[0];
    const numbers = entries
      .map((e) => e.transferNumber)
      .filter((n): n is string => Boolean(n));
    const resolvedNumbers =
      numbers.length > 0
        ? numbers
        : [fallback?.transferNumber || previewTransferNo].filter(Boolean);
    const srcId = entry.sourceProjectId || fallback?.sourceProjectId || '';
    const dstId = entry.destinationProjectId || fallback?.destinationProjectId || '';
    const srcName =
      projectNameById.get(srcId) || entry.sourceProjectName || fallback?.sourceProjectName || '';
    const dstName =
      projectNameById.get(dstId) ||
      entry.destinationProjectName ||
      fallback?.destinationProjectName ||
      '';
    const syncStatus: SheetSyncStatus =
      res.sheetSynced === true
        ? 'synced'
        : res.syncStatus === 'failed' || entry.sheetSyncStatus === 'failed'
          ? 'failed'
          : 'pending';

    const srcLocText = getLocationDisplay(
      entry.sourceLocationId || fallback?.sourceLocationId,
      entry.sourceLocationName || fallback?.sourceLocationName,
    );
    const dstLocText = getLocationDisplay(
      entry.destinationLocationId || fallback?.destinationLocationId,
      entry.destinationLocationName || fallback?.destinationLocationName,
    );
    const srcRoute = `${formatProjectLabel(srcId, srcName)}${srcLocText ? ` (${srcLocText})` : ''}`;
    const dstRoute = `${formatProjectLabel(dstId, dstName)}${dstLocText ? ` (${dstLocText})` : ''}`;

    if (entries.length > 1) {
      const previewItems = entries.slice(0, 3).map((e) => {
        const sku = e.variantSku ? ` [${e.variantSku}]` : '';
        return `${e.itemCode} — ${e.itemName}${sku} (${formatQty(Number(e.transferQuantity || 0))} ${e.unit || ''})`.trim();
      });
      const extra = entries.length > 3 ? ` +${entries.length - 3} more` : '';
      const totalQty = entries.reduce(
        (sum, e) => Number((sum + (Number(e.transferQuantity) || 0)).toFixed(4)),
        0,
      );
      const uniqueUnits = new Set(entries.map((e) => e.unit).filter(Boolean));
      const unitLabel = uniqueUnits.size === 1 ? Array.from(uniqueUnits)[0] : 'total qty';
      return {
        title,
        transferNumber: formatTransferNumberRange(resolvedNumbers),
        transferNumbers: resolvedNumbers,
        lineCount: entries.length,
        sourceLabel: srcRoute,
        destinationLabel: dstRoute,
        itemLabel: `${previewItems.join(', ')}${extra}`,
        quantity: totalQty,
        unit: unitLabel,
        status: normalizeTransferStatus(entry.status || fallback?.status || 'Draft'),
        syncStatus,
        syncError: syncStatus === 'synced' ? undefined : res.syncError || entry.sheetSyncError,
      };
    }

    return {
      title,
      transferNumber: resolvedNumbers[0] || '',
      transferNumbers: resolvedNumbers,
      lineCount: 1,
      sourceLabel: srcRoute,
      destinationLabel: dstRoute,
      itemLabel: `${entry.itemCode || fallback?.itemCode || ''} — ${entry.itemName || fallback?.itemName || ''}`.trim(),
      variantSku: entry.variantSku || fallback?.variantSku || undefined,
      quantity: Number(entry.transferQuantity ?? fallback?.transferQuantity ?? 0),
      unit: entry.unit || fallback?.unit || 'Nos',
      status: normalizeTransferStatus(entry.status || fallback?.status || 'Draft'),
      syncStatus,
      syncError: syncStatus === 'synced' ? undefined : res.syncError || entry.sheetSyncError,
    };
  };

  const uploadSupportingDocument = async (
    file: File,
    context: { documentNumber: string; documentDate: string; projectId: string },
  ): Promise<{ fileUrl: string; fileName: string }> => {
    const maxBytes = 15 * 1024 * 1024;
    if (file.size <= 0 || file.size > maxBytes) {
      throw new Error('Supporting document must be between 1 byte and 15 MB.');
    }
    const base64 = await fileToBase64(file);
    const res = await apiRequest<{ ok?: boolean; fileUrl?: string; documentId?: string }>(
      '/api/documents',
      {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          base64,
          documentType: 'Inter-Project Transfer',
          documentNumber: context.documentNumber,
          documentDate: context.documentDate,
          projectId: context.projectId,
        }),
      },
    );
    if (!res.fileUrl || !isSafeDocumentLink(res.fileUrl)) {
      throw new Error('Document upload did not return a valid file link.');
    }
    return { fileUrl: res.fileUrl, fileName: file.name };
  };

  const handleCreateDocUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingDoc(true);
    setFormError(null);
    try {
      const uploaded = await uploadSupportingDocument(file, {
        documentNumber: previewTransferNo,
        documentDate: transferDate || todayIso(),
        projectId: sourceProjectId,
      });
      setDocumentLink(uploaded.fileUrl);
      setUploadedFileName(uploaded.fileName);
      onNotify('success', `Uploaded supporting document "${uploaded.fileName}".`);
    } catch (err) {
      const msg = (err as Error).message;
      setFormError(msg);
      onNotify('error', msg);
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleEditDocUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editTarget) return;
    setEditUploadingDoc(true);
    setEditError(null);
    try {
      const uploaded = await uploadSupportingDocument(file, {
        documentNumber: editTarget.transferNumber,
        documentDate: editForm.transferDate || editTarget.transferDate || todayIso(),
        projectId: editForm.sourceProjectId || editTarget.sourceProjectId,
      });
      setEditForm((prev) => ({
        ...prev,
        documentLink: uploaded.fileUrl,
        uploadedFileName: uploaded.fileName,
      }));
      onNotify('success', `Uploaded supporting document "${uploaded.fileName}".`);
    } catch (err) {
      const msg = (err as Error).message;
      setEditError(msg);
      onNotify('error', msg);
    } finally {
      setEditUploadingDoc(false);
    }
  };

  const executeTransferCreate = async (
    batchLines: Array<{
      itemId: string;
      variantId?: string;
      variantSku?: string;
      transferQuantity: number;
    }>,
    postNow: boolean,
    clientRequestId: string,
  ): Promise<boolean> => {
    setSaving(true);
    setPostingPreviewError(null);
    try {
      const res = await apiRequest<TransferMutationResponse>('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({
          transferDate,
          sourceProjectId,
          sourceLocationId,
          destinationProjectId,
          destinationLocationId,
          dispatchedBy: dispatchedBy.trim(),
          receivedBy: receivedBy.trim(),
          remarks: remarks.trim(),
          documentLink: documentLink.trim(),
          postNow,
          clientRequestId,
          lines: batchLines.map((bl) => ({
            itemId: bl.itemId,
            variantId: bl.variantId,
            variantSku: bl.variantSku,
            transferQuantity: bl.transferQuantity,
          })),
        }),
      });
      const createdCount =
        Array.isArray(res.entries) && res.entries.length > 0
          ? res.entries.length
          : batchLines.length;
      const flashTitle =
        createdCount > 1
          ? postNow
            ? `${createdCount} Stock Transfers Posted & Balances Updated`
            : `${createdCount} Transfers Saved as Draft`
          : postNow
            ? 'Stock Transfer Posted & Balances Updated'
            : 'Transfer Saved as Draft';
      const flash = buildFlash(flashTitle, res);
      setFlashConfirmation(flash);
      resetCreateForm();
      await onRefresh();
      const subject =
        flash.lineCount > 1
          ? `${flash.lineCount} transfers (${flash.transferNumber})`
          : flash.transferNumber;
      if (flash.syncStatus === 'synced') {
        setSyncWarning(null);
        onNotify(
          'success',
          `${subject} ${postNow ? 'posted' : 'saved'} and synced to "${INTER_PROJECT_TRANSFERS_SHEET_NAME}".`,
        );
      } else {
        onNotify(
          'success',
          `${subject} saved to database. Google Sheets sync ${flash.syncStatus === 'failed' ? 'failed' : 'is pending'} — use Retry Sync when ready.`,
        );
      }
      return true;
    } catch (err) {
      const msg = (err as Error).message;
      setFormError(msg);
      setPostingPreviewError(msg);
      onNotify('error', msg);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSubmit = async (postNow: boolean) => {
    setFormError(null);
    if (!sourceLocationId || !destinationLocationId) {
      const msg = 'Select both Source Location and Destination Location.';
      setFormError(msg);
      onNotify('error', msg);
      return;
    }
    const batchLines = lines.map((line) => {
      const item = db.items.find((i) => i.itemId === line.itemId);
      const variantOpts = getVariantOptionsForItem(line.itemId);
      const variant = (db.variants || []).find((v) => v.variantId === line.variantId);
      const requiresVariant = item?.variantTracking === 'Yes' || variantOpts.length > 0;
      const qty = line.transferQuantity.trim() === '' ? NaN : Number(line.transferQuantity);
      return {
        itemId: line.itemId,
        itemName: item?.itemName || line.itemId,
        itemCode: item?.itemCode,
        unit: item?.unit || 'Nos',
        itemLabel: item
          ? `${item.itemCode} — ${item.itemName}${variant?.variantSku ? ` [${variant.variantSku}]` : ''}`
          : undefined,
        variantTracking: (requiresVariant ? 'Yes' : 'No') as 'Yes' | 'No',
        variantId: line.variantId || undefined,
        variantSku: variant?.variantSku || undefined,
        variantLabel: variant ? [variant.size, variant.color, variant.variantSku].filter(Boolean).join(' · ') : undefined,
        transferQuantity: qty,
        availableStock: getSourceAvailable(sourceProjectId, line.itemId, line.variantId, sourceLocationId),
      };
    });

    const check = validateTransferBatchLines({
      sourceProjectId,
      destinationProjectId,
      sourceLocationId,
      destinationLocationId,
      sourceLocationLabel: getLocationDisplay(sourceLocationId),
      destinationLocationLabel: getLocationDisplay(destinationLocationId),
      transferDate,
      documentLink: documentLink.trim() || undefined,
      lines: batchLines,
    });
    if (!check.valid) {
      setFormError(check.reason || 'Please check the transfer details.');
      onNotify('error', check.reason || 'Please check the transfer details.');
      return;
    }

    const clientRequestId = makeTransferClientRequestId('TRF');
    if (!postNow) {
      await executeTransferCreate(batchLines, false, clientRequestId);
      return;
    }

    const existingNumbers = transfers.map((t) => t.transferNumber);
    const previewNumbers = buildSequentialTransferNumbers(
      previewTransferNo ||
        generateNextSequence('TRF', existingNumbers, transferDate || new Date()),
      batchLines.length,
      (pool) => generateNextSequence('TRF', pool, transferDate || new Date()),
      existingNumbers,
    );
    pendingTransferPostRef.current = {
      kind: 'create',
      clientRequestId,
      batchLines: batchLines.map((bl) => ({
        itemId: bl.itemId,
        variantId: bl.variantId,
        variantSku: bl.variantSku,
        transferQuantity: bl.transferQuantity,
      })),
    };
    setPostingPreviewError(null);
    setPostingPreview({
      mode: 'transfer',
      clientRequestId,
      title: 'Stock Transfer Slip',
      transferNumbersLabel: formatTransferNumberRange(previewNumbers) || 'Auto-assigned on submit',
      transferDate,
      sourceProjectId,
      sourceProjectName: projectNameById.get(sourceProjectId) || sourceProjectId,
      sourceLocation: getLocationDisplay(sourceLocationId) || sourceLocationId,
      destinationProjectId,
      destinationProjectName: projectNameById.get(destinationProjectId) || destinationProjectId,
      destinationLocation: getLocationDisplay(destinationLocationId) || destinationLocationId,
      remarks: remarks.trim(),
      postedByName: currentUser?.userName || 'Operator',
      postedByEmail: currentUser?.email || '',
      postingDateTime: formatTransferPostingNow(),
      lines: batchLines.map((bl, idx) => ({
        transferNumber: previewNumbers[idx],
        itemName: bl.itemName,
        itemCode: bl.itemCode,
        variantSku: bl.variantSku,
        variantLabel: bl.variantLabel,
        availableQty: bl.availableStock,
        transferQuantity: bl.transferQuantity,
        unit: bl.unit,
      })),
    });
  };

  const openEditModal = (entry: InterProjectTransferEntry) => {
    setEditTarget(entry);
    setEditError(null);
    setEditForm({
      transferDate: entry.transferDate || todayIso(),
      sourceProjectId: entry.sourceProjectId,
      sourceLocationId: entry.sourceLocationId || '',
      destinationProjectId: entry.destinationProjectId,
      destinationLocationId: entry.destinationLocationId || '',
      itemId: entry.itemId,
      variantId: entry.variantId || '',
      transferQuantity: String(entry.transferQuantity),
      dispatchedBy: entry.dispatchedBy || '',
      receivedBy: entry.receivedBy || '',
      remarks: entry.remarks || '',
      documentLink: entry.documentLink || '',
      uploadedFileName: '',
    });
  };

  const handleEditSave = async () => {
    if (!editTarget) return;
    setEditError(null);
    if (!editForm.sourceLocationId || !editForm.destinationLocationId) {
      setEditError('Select both Source Location and Destination Location.');
      return;
    }
    const qty = Number(editForm.transferQuantity);
    const check = validateTransferCandidate({
      sourceProjectId: editForm.sourceProjectId,
      destinationProjectId: editForm.destinationProjectId,
      sourceLocationId: editForm.sourceLocationId,
      destinationLocationId: editForm.destinationLocationId,
      sourceLocationLabel: getLocationDisplay(editForm.sourceLocationId),
      destinationLocationLabel: getLocationDisplay(editForm.destinationLocationId),
      itemId: editForm.itemId,
      variantTracking: editItem?.variantTracking,
      variantId: editForm.variantId || undefined,
      transferQuantity: qty,
      availableStock: editAvailableQty,
      documentLink: editForm.documentLink.trim() || undefined,
      transferDate: editForm.transferDate,
    });
    if (!check.valid) {
      setEditError(check.reason || 'Please check the transfer details.');
      return;
    }
    const editVariant = (db.variants || []).find((v) => v.variantId === editForm.variantId);
    setEditSaving(true);
    try {
      const res = await apiRequest<TransferMutationResponse>(
        `/api/transfers/${encodeURIComponent(editTarget.transferNumber)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            transferDate: editForm.transferDate,
            sourceProjectId: editForm.sourceProjectId,
            sourceLocationId: editForm.sourceLocationId,
            destinationProjectId: editForm.destinationProjectId,
            destinationLocationId: editForm.destinationLocationId,
            itemId: editForm.itemId,
            variantId: editForm.variantId || '',
            variantSku: editVariant?.variantSku || '',
            transferQuantity: qty,
            dispatchedBy: editForm.dispatchedBy.trim(),
            receivedBy: editForm.receivedBy.trim(),
            remarks: editForm.remarks.trim(),
            documentLink: editForm.documentLink.trim(),
          }),
        },
      );
      const flash = buildFlash('Transfer Updated', res, editTarget);
      setFlashConfirmation(flash);
      setEditTarget(null);
      await onRefresh();
      onNotify('success', `${flash.transferNumber} updated in database.`);
    } catch (err) {
      setEditError((err as Error).message);
    } finally {
      setEditSaving(false);
    }
  };

  const runWorkflowAction = async (
    entry: InterProjectTransferEntry,
    action: TransferWorkflowAction,
    payload: Record<string, string> = {},
  ): Promise<boolean> => {
    const busyKey = `${entry.transferNumber}:${action}`;
    setActionBusyKey(busyKey);
    if (action === 'post') setPostingPreviewError(null);
    try {
      const res = await apiRequest<TransferMutationResponse>(
        `/api/transfers/${encodeURIComponent(entry.transferNumber)}/action`,
        {
          method: 'PUT',
          body: JSON.stringify({ action, ...payload }),
        },
      );
      const titles: Record<TransferWorkflowAction, string> = {
        post: 'Stock Transfer Posted & Balances Updated',
        submit: 'Stock Transfer Posted & Balances Updated',
        approve: 'Stock Transfer Posted & Balances Updated',
        reject: 'Transfer Cancelled',
        dispatch: 'Transfer Dispatched — Now In Transit',
        receive: 'Receipt Confirmed — Transfer Posted',
        cancel: 'Transfer Cancelled',
      };
      const flash = buildFlash(titles[action], res, entry);
      setFlashConfirmation(flash);
      await onRefresh();
      onNotify(
        'success',
        `${entry.transferNumber}: ${titles[action]}${flash.syncStatus === 'synced' ? ' (Synced to sheet)' : flash.syncStatus === 'failed' ? ' (Saved locally; sheet sync failed)' : ' (Saved locally; sheet sync pending)'}.`,
      );
      return true;
    } catch (err) {
      const msg = (err as Error).message;
      if (action === 'post') setPostingPreviewError(msg);
      onNotify('error', msg);
      return false;
    } finally {
      setActionBusyKey(null);
    }
  };

  const openRowPostingPreview = (entry: InterProjectTransferEntry) => {
    const clientRequestId = makeTransferClientRequestId('TRF-POST');
    const avail = getSourceAvailable(
      entry.sourceProjectId,
      entry.itemId,
      entry.variantId || '',
      entry.sourceLocationId || '',
    );
    pendingTransferPostRef.current = {
      kind: 'row',
      clientRequestId,
      entry,
    };
    setPostingPreviewError(null);
    setPostingPreview({
      mode: 'transfer',
      clientRequestId,
      title: 'Stock Transfer Slip',
      transferNumbersLabel: entry.transferNumber,
      transferDate: entry.transferDate || todayIso(),
      sourceProjectId: entry.sourceProjectId,
      sourceProjectName: projectNameById.get(entry.sourceProjectId) || entry.sourceProjectName || entry.sourceProjectId,
      sourceLocation:
        getLocationDisplay(entry.sourceLocationId, entry.sourceLocationName) ||
        UNSPECIFIED_LOCATION_LABEL,
      destinationProjectId: entry.destinationProjectId,
      destinationProjectName:
        projectNameById.get(entry.destinationProjectId) ||
        entry.destinationProjectName ||
        entry.destinationProjectId,
      destinationLocation:
        getLocationDisplay(entry.destinationLocationId, entry.destinationLocationName) ||
        UNSPECIFIED_LOCATION_LABEL,
      remarks: entry.remarks || '',
      postedByName: currentUser?.userName || 'Operator',
      postedByEmail: currentUser?.email || '',
      postingDateTime: formatTransferPostingNow(),
      lines: [
        {
          transferNumber: entry.transferNumber,
          itemName: entry.itemName,
          itemCode: entry.itemCode,
          variantSku: entry.variantSku,
          availableQty: avail,
          transferQuantity: Number(entry.transferQuantity) || 0,
          unit: entry.unit || 'Nos',
        },
      ],
    });
  };

  const handleConfirmTransferPostingPreview = async () => {
    const pending = pendingTransferPostRef.current;
    if (!pending) return;
    let ok = false;
    if (pending.kind === 'create') {
      ok = await executeTransferCreate(pending.batchLines, true, pending.clientRequestId);
    } else {
      ok = await runWorkflowAction(pending.entry, 'post', {
        clientRequestId: pending.clientRequestId,
      });
    }
    if (ok) {
      pendingTransferPostRef.current = null;
      setPostingPreview(null);
      setPostingPreviewError(null);
    }
  };

  const handleRetrySync = async (transferNumber?: string) => {
    const key = transferNumber || 'ALL';
    setRetryingSyncKey(key);
    try {
      const res = await apiRequest<{
        ok?: boolean;
        attempted?: number;
        syncedCount?: number;
        failedCount?: number;
        sheetSynced?: boolean;
        syncStatus?: SheetSyncStatus;
        syncError?: string;
      }>('/api/transfers/sync-retry', {
        method: 'POST',
        body: JSON.stringify(transferNumber ? { transferNumber } : {}),
      });
      await onRefresh();
      if (res.sheetSynced) {
        setSyncWarning(null);
        setFlashConfirmation((prev) => {
          if (!prev) return prev;
          if (!transferNumber || prev.transferNumbers.includes(transferNumber)) {
            return { ...prev, syncStatus: 'synced', syncError: undefined };
          }
          return prev;
        });
        onNotify(
          'success',
          `Synced ${res.syncedCount || 0} transfer(s) to "${INTER_PROJECT_TRANSFERS_SHEET_NAME}".`,
        );
      } else {
        const msg = res.syncError || 'Google Sheets did not confirm the synchronization.';
        setSyncWarning(
          `Could not sync transfer(s) to "${INTER_PROJECT_TRANSFERS_SHEET_NAME}". All records remain safely saved in the database. ${msg}`,
        );
        setFlashConfirmation((prev) => {
          if (!prev) return prev;
          if (!transferNumber || prev.transferNumbers.includes(transferNumber)) {
            return { ...prev, syncStatus: 'failed', syncError: msg };
          }
          return prev;
        });
        onNotify('error', `Sync failed (records preserved locally): ${msg}`);
      }
    } catch (err) {
      const msg = (err as Error).message;
      setSyncWarning(msg);
      onNotify('error', msg);
    } finally {
      setRetryingSyncKey(null);
    }
  };

  const handleSyncTransfersSheet = async (explicitGoogleToken?: string) => {
    setSyncingSheet(true);
    try {
      let pushedCount = 0;
      let pushFailedCount = 0;
      let pushErrorMsg = '';

      if (metrics.unsynced > 0) {
        try {
          const pushRes = await apiRequest<{
            syncedCount?: number;
            failedCount?: number;
            sheetSynced?: boolean;
            syncError?: string;
          }>('/api/transfers/sync-retry', {
            method: 'POST',
            body: JSON.stringify({}),
          });
          pushedCount = pushRes.syncedCount || 0;
          pushFailedCount = pushRes.failedCount || 0;
          pushErrorMsg = pushRes.syncError || '';
        } catch (pushErr) {
          pushFailedCount = metrics.unsynced;
          pushErrorMsg = (pushErr as Error).message;
        }
      }

      const res = await apiRequest<{
        ok?: boolean;
        counts?: { interProjectTransfers?: number };
      }>('/api/stock-sync/pull', {
        method: 'POST',
        headers: explicitGoogleToken
          ? { 'X-Google-Access-Token': explicitGoogleToken }
          : undefined,
        body: JSON.stringify({
          databaseFolderId: db.settings.databaseFolderId || '',
          spreadsheetId: db.settings.spreadsheetId || '',
          appsScriptWebAppUrl: db.settings.appsScriptWebAppUrl || getGasConfig().url,
        }),
      });
      await onRefresh();
      const count = res.counts?.interProjectTransfers;
      const countText =
        count !== undefined
          ? `${count} ${count === 1 ? 'row' : 'rows'}`
          : 'latest rows';

      if (pushFailedCount > 0) {
        setSyncWarning(
          `${pushFailedCount} local transfer(s) could not be pushed to "${INTER_PROJECT_TRANSFERS_SHEET_NAME}" and were preserved safely in the database.${pushErrorMsg ? ` ${pushErrorMsg}` : ''}`,
        );
        onNotify(
          'error',
          `Refreshed workbook (${countText}), but ${pushFailedCount} local transfer(s) remain unsynced.`,
        );
      } else {
        setSyncWarning(null);
        const note = pushedCount > 0 ? `Pushed ${pushedCount} row(s) and synced ` : 'Synced ';
        onNotify('success', `${note}"${INTER_PROJECT_TRANSFERS_SHEET_NAME}" (${countText}).`);
      }
    } catch (err) {
      if (
        !explicitGoogleToken &&
        err instanceof ApiError &&
        (err.code === 'GOOGLE_AUTH_REQUIRED' || err.code === 'GOOGLE_AUTH_EXPIRED')
      ) {
        try {
          const { accessToken } = await connectGoogleWorkspaceForSync();
          await handleSyncTransfersSheet(accessToken);
        } catch (authErr) {
          const msg = (authErr as Error).message;
          setSyncWarning(msg);
          onNotify('error', msg);
        }
      } else {
        const msg = (err as Error).message;
        setSyncWarning(msg);
        onNotify('error', `Sync failed (no local records were discarded): ${msg}`);
      }
    } finally {
      setSyncingSheet(false);
    }
  };

  // Filtered and sorted register
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = transfers.filter((t) => {
      const st = normalizeTransferStatus(t.status);
      if (statusFilter && st !== statusFilter) return false;
      if (
        projectFilter &&
        t.sourceProjectId !== projectFilter &&
        t.destinationProjectId !== projectFilter
      ) {
        return false;
      }
      if (
        locationFilter &&
        !matchesLocationFilter(
          { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
          locationFilter,
          locationIndex,
        ) &&
        !matchesLocationFilter(
          { locationId: t.destinationLocationId, locationName: t.destinationLocationName },
          locationFilter,
          locationIndex,
        )
      ) {
        return false;
      }
      if (!q) return true;
      const srcName = projectNameById.get(t.sourceProjectId) || t.sourceProjectName;
      const dstName = projectNameById.get(t.destinationProjectId) || t.destinationProjectName;
      return `${t.transferNumber} ${t.relatedIssueNumber || ''} ${t.transferDate} ${t.sourceProjectId} ${srcName} ${t.sourceLocationName || ''} ${t.destinationProjectId} ${dstName} ${t.destinationLocationName || ''} ${t.itemId} ${t.itemCode} ${t.itemName} ${t.categoryName} ${t.variantId || ''} ${t.variantSku || ''} ${t.dispatchedBy} ${t.receivedBy} ${t.approvedBy} ${t.remarks} ${st}`
        .toLowerCase()
        .includes(q);
    });

    return [...list].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      let cmp = 0;
      if (typeof av === 'number' && typeof bv === 'number') {
        cmp = av - bv;
      } else {
        cmp = String(av || '').localeCompare(String(bv || ''));
      }
      if (cmp === 0) {
        cmp = String(a.transferNumber || '').localeCompare(String(b.transferNumber || ''));
      }
      return sortAsc ? cmp : -cmp;
    });
  }, [transfers, statusFilter, projectFilter, locationFilter, locationIndex, search, sortKey, sortAsc, projectNameById]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filteredRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((p) => !p);
    else {
      setSortKey(key);
      setSortAsc(key === 'transferDate' ? false : true);
    }
  };

  const toggleStatusCard = (status: string) => {
    setStatusFilter((prev) => (prev === status ? '' : status));
    setPage(1);
  };

  const historyAuditLogs = useMemo(() => {
    if (!historyTarget) return [];
    return (db.auditLogs || [])
      .filter((log) => log.entityId === historyTarget.transferNumber)
      .slice()
      .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
  }, [db.auditLogs, historyTarget]);

  const linkedSpreadsheetId = db.settings.spreadsheetId || '';
  const safeCreateDocHref = getSafeDocumentHref(documentLink);
  const safeEditDocHref = getSafeDocumentHref(editForm.documentLink);

  return (
    <div className="min-w-0 space-y-6">
      <datalist id="transfer-employees-datalist">
        {employeeSuggestions.map((emp) => (
          <option key={emp.id} value={emp.name}>
            {emp.label}
          </option>
        ))}
      </datalist>

      {/* Linked Google Sheet Bar */}
      <div className="min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-[11px] text-slate-700">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              <span className="font-semibold text-slate-900">Linked Sheet:</span>{' '}
              <span className="font-mono text-[#1E3A8A]">{INTER_PROJECT_TRANSFERS_SHEET_NAME}</span>{' '}
              <span className="text-slate-500">
                (Stock Register · {transfers.length === 1 ? '1 row' : `${transfers.length} rows`})
              </span>
            </span>
            {transfers.length > 0 && metrics.unsynced === 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
                <CheckCircle2 className="h-3 w-3" />
                Synced Successfully
              </span>
            )}
            {metrics.pendingSync > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                <Clock className="h-3 w-3" />
                Synchronization Pending ({metrics.pendingSync})
              </span>
            )}
            {metrics.failedSync > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 font-semibold text-red-800">
                <AlertTriangle className="h-3 w-3" />
                Synchronization Failed ({metrics.failedSync})
              </span>
            )}
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {canCreate && metrics.unsynced > 0 && (
              <button
                type="button"
                onClick={() => handleRetrySync()}
                disabled={retryingSyncKey !== null || syncingSheet}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3 w-3 ${retryingSyncKey === 'ALL' ? 'animate-spin' : ''}`}
                />
                <span>
                  {retryingSyncKey === 'ALL' ? 'Retrying...' : `Retry Sync (${metrics.unsynced})`}
                </span>
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={() => handleSyncTransfersSheet()}
                disabled={syncingSheet || retryingSyncKey !== null}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2.5 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3 w-3 ${syncingSheet ? 'animate-spin' : ''}`} />
                <span>{syncingSheet ? 'Syncing...' : 'Sync Transfers Sheet'}</span>
              </button>
            )}
            <a
              href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(linkedSpreadsheetId)}/edit`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 whitespace-nowrap"
            >
              <span>Open &ldquo;{INTER_PROJECT_TRANSFERS_SHEET_NAME}&rdquo; Sheet</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {syncWarning && !(flashConfirmation && flashConfirmation.syncStatus !== 'synced') && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-[11px] text-amber-900"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span className="break-words">{syncWarning}</span>
            </div>
            <button
              type="button"
              onClick={() => setSyncWarning(null)}
              aria-label="Dismiss sync warning"
              className="shrink-0 rounded p-0.5 text-amber-700 hover:bg-amber-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => toggleStatusCard('')}
          className={`rounded-xl border bg-white p-3.5 text-left transition-colors ${
            statusFilter === ''
              ? 'border-[#1E3A8A] ring-1 ring-[#1E3A8A]/20'
              : 'border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <p className="text-[11px] font-medium text-slate-500">Total Transfers</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{metrics.total}</p>
        </button>
        <button
          type="button"
          onClick={() => toggleStatusCard('Received / Completed')}
          className={`rounded-xl border bg-white p-3.5 text-left transition-colors ${
            statusFilter === 'Received / Completed'
              ? 'border-emerald-600 ring-1 ring-emerald-600/20'
              : 'border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <p className="text-[11px] font-medium text-emerald-700">Posted</p>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold tabular-nums text-emerald-900">
              {metrics.completedCount}
            </span>
            <span className="text-[11px] font-semibold tabular-nums text-emerald-700">
              {formatQty(metrics.completedQty)} qty
            </span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => toggleStatusCard('Draft')}
          className={`rounded-xl border bg-white p-3.5 text-left transition-colors ${
            statusFilter === 'Draft'
              ? 'border-[#1E3A8A] ring-1 ring-[#1E3A8A]/20'
              : 'border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <p className="text-[11px] font-medium text-slate-500">Draft</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-slate-700">{metrics.draft}</p>
        </button>
        <button
          type="button"
          onClick={() => toggleStatusCard('Dispatched / In Transit')}
          data-testid="kpi-in-transit"
          className={`rounded-xl border bg-white p-3.5 text-left transition-colors ${
            statusFilter === 'Dispatched / In Transit'
              ? 'border-indigo-600 ring-1 ring-indigo-600/20'
              : metrics.inTransitCount > 0
                ? 'border-indigo-200 bg-indigo-50/30 hover:border-indigo-300'
                : 'border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <p className="text-[11px] font-medium text-indigo-700">In Transit (Legacy)</p>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold tabular-nums text-indigo-900">
              {metrics.inTransitCount}
            </span>
            <span className="text-[11px] font-semibold tabular-nums text-indigo-700">
              {formatQty(metrics.inTransitQty)} qty
            </span>
          </div>
        </button>
      </div>

      {/* Confirmation Flash */}
      {flashConfirmation && (
        <div
          data-testid="transfer-confirmation-flash"
          role="status"
          className={`rounded-2xl border p-4 ${
            flashConfirmation.syncStatus === 'synced'
              ? 'border-emerald-300 bg-emerald-50/80'
              : 'border-amber-300 bg-amber-50/80'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {flashConfirmation.syncStatus === 'synced' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                ) : flashConfirmation.syncStatus === 'failed' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                ) : (
                  <Clock className="h-4 w-4 shrink-0 text-amber-700" />
                )}
                <h3 className="text-sm font-bold text-[#0B2E59]">{flashConfirmation.title}</h3>
                <span className="rounded bg-white px-2 py-0.5 font-mono text-xs font-semibold text-[#0B2E59] border border-slate-200">
                  {flashConfirmation.transferNumber}
                </span>
              </div>
              <div className="grid items-start gap-x-5 gap-y-2 text-xs text-slate-700 sm:grid-cols-2 lg:grid-cols-12">
                <div className="min-w-0 lg:col-span-4">
                  <span className="text-slate-500">Route: </span>
                  <span className="font-medium text-slate-900 break-words">
                    {flashConfirmation.sourceLabel} → {flashConfirmation.destinationLabel}
                  </span>
                </div>
                <div className="min-w-0 lg:col-span-3">
                  <span className="text-slate-500">
                    {flashConfirmation.lineCount > 1
                      ? `Items (${flashConfirmation.lineCount}): `
                      : 'Item: '}
                  </span>
                  <span className="font-medium text-slate-900 break-words">
                    {flashConfirmation.itemLabel}
                    {flashConfirmation.variantSku ? ` (${flashConfirmation.variantSku})` : ''}
                  </span>
                </div>
                <div className="min-w-0 lg:col-span-2">
                  <span className="text-slate-500">Quantity: </span>
                  <span className="font-semibold tabular-nums text-slate-900">
                    {formatQty(flashConfirmation.quantity)} {flashConfirmation.unit}
                  </span>
                  <span className="mx-1.5 text-slate-300">·</span>
                  <span className="font-medium text-slate-900">
                    {formatTransferDisplayStatus(flashConfirmation.status)}
                  </span>
                </div>
                <div className="flex flex-wrap items-start content-start gap-1.5 lg:col-span-3 lg:justify-end">
                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800 whitespace-nowrap">
                    Saved to Database
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                      flashConfirmation.syncStatus === 'synced'
                        ? 'bg-emerald-100 text-emerald-800'
                        : flashConfirmation.syncStatus === 'failed'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {formatTransferSyncStatusLabel(flashConfirmation.syncStatus)}
                  </span>
                </div>
              </div>
              {flashConfirmation.syncStatus !== 'synced' && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-amber-900">
                  <span className="break-words">
                    {flashConfirmation.syncError ||
                      `This record is saved safely in the database and queued for "${INTER_PROJECT_TRANSFERS_SHEET_NAME}".`}
                  </span>
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() =>
                        handleRetrySync(
                          flashConfirmation.transferNumbers.length === 1
                            ? flashConfirmation.transferNumbers[0]
                            : undefined,
                        )
                      }
                      disabled={retryingSyncKey !== null}
                      className="inline-flex h-6 items-center gap-1 rounded border border-amber-500 bg-white px-2 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${
                          retryingSyncKey ===
                          (flashConfirmation.transferNumbers.length === 1
                            ? flashConfirmation.transferNumbers[0]
                            : 'ALL')
                            ? 'animate-spin'
                            : ''
                        }`}
                      />
                      Retry Sync
                    </button>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFlashConfirmation(null)}
              aria-label="Dismiss confirmation"
              className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/70 hover:text-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Project Stock Transfer Creation Form */}
      {canCreate && (
        <section className="min-w-0 rounded-2xl border border-slate-200/90 bg-white p-5 space-y-5">
          <div className="flex flex-col gap-2 border-b border-slate-200 pb-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-bold text-[#0B2E59]">Project Stock Transfer Form</h2>
              <p className="text-xs text-slate-500">
                Source stock decreases and destination stock increases immediately on Submit ·
                Consolidated stock remains unchanged
              </p>
            </div>
            {isFormDirty && (
              <button
                type="button"
                onClick={resetCreateForm}
                className="self-start rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 sm:self-auto"
              >
                Reset Form
              </button>
            )}
          </div>

          {/* Row 1: Transfer No, Date, Source Project, Destination Project */}
          <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-[215px_156px_minmax(0,1fr)_minmax(0,1fr)]">
            <div className="min-w-0">
              <label
                htmlFor="trf-number"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                Transfer Number
              </label>
              <input
                id="trf-number"
                type="text"
                readOnly
                title={
                  previewNumbers.length > 1
                    ? `${previewNumbers[0]} to ${previewNumbers[previewNumbers.length - 1]}`
                    : previewNumbers[0] || previewTransferNo
                }
                value={formatTransferNumberRange(previewNumbers) || previewTransferNo}
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-xs font-semibold text-[#0B2E59]"
              />
              <p className="mt-1 text-[10px] text-slate-400">
                {previewNumbers.length > 1
                  ? `${previewNumbers.length} sequential numbers on save`
                  : 'Auto-generated on save'}
              </p>
            </div>

            <div className="min-w-0">
              <label htmlFor="trf-date" className="mb-1.5 block text-xs font-medium text-slate-700">
                Transfer Date <span className="text-red-600">*</span>
              </label>
              <input
                id="trf-date"
                type="date"
                value={transferDate}
                onChange={(e) => setTransferDate(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
              />
            </div>

            <div className="min-w-0">
              <SearchableSelect
                id="trf-source-project"
                label="Source Project"
                placeholder="Select source project (ID — Name)..."
                options={projectOptions}
                value={sourceProjectId}
                onChange={(val) => {
                  setSourceProjectId(val);
                  setFormError(null);
                }}
                required
              />
            </div>

            <div className="min-w-0">
              <SearchableSelect
                id="trf-dest-project"
                label="Destination Project"
                placeholder="Select destination project (ID — Name)..."
                options={projectOptions}
                value={destinationProjectId}
                onChange={(val) => {
                  setDestinationProjectId(val);
                  setFormError(null);
                }}
                required
              />
            </div>
          </div>

          {/* Row 1b: Source Location & Destination Location */}
          <div className="grid min-w-0 gap-4 md:grid-cols-2">
            <div className="min-w-0">
              <SearchableSelect
                id="trf-source-location"
                label="Source Location"
                placeholder="Select active source location..."
                options={authorizedSourceLocationOptions}
                value={sourceLocationId}
                onChange={(val) => {
                  setSourceLocationId(val);
                  setFormError(null);
                }}
                required
              />
            </div>
            <div className="min-w-0">
              <SearchableSelect
                id="trf-dest-location"
                label="Destination Location"
                placeholder="Select active destination location..."
                options={activeLocationOptions}
                value={destinationLocationId}
                onChange={(val) => {
                  setDestinationLocationId(val);
                  setFormError(null);
                }}
                required
              />
              {isSameRoute && (
                <p className="mt-1 text-[11px] font-medium text-red-600">
                  Source and Destination cannot be the exact same Project and Location.
                </p>
              )}
              {isSameProjectCrossLocation && (
                <p className="mt-1 text-[11px] font-medium text-[#1E3A8A]">
                  Same-project transfer between two different locations is allowed.
                </p>
              )}
            </div>
          </div>

          {/* Row 2: Multi-Line Item Rows */}
          <TransferLineItemsEditor
            lines={lines}
            sourceProjectId={sourceProjectId}
            sourceLocationId={sourceLocationId}
            sourceLocationLabel={getLocationDisplay(sourceLocationId)}
            items={db.items}
            variants={db.variants || []}
            itemOptions={itemOptions}
            getVariantOptionsForItem={getVariantOptionsForItem}
            getSourceAvailable={getSourceAvailable}
            getPendingReservedQty={getPendingReservedQty}
            previewNumbers={previewNumbers}
            duplicateLineMap={duplicateLineMap}
            disabled={saving}
            onAddLine={handleAddLine}
            onRemoveLine={handleRemoveLine}
            onUpdateLine={handleUpdateLine}
          />

          {/* Row 3: Shared Transfer Details (Dispatched By, Received By, Remarks) */}
          <div className="grid min-w-0 gap-4 sm:grid-cols-3">

            <div className="min-w-0">
              <label
                htmlFor="trf-dispatched-by"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                Dispatched By
              </label>
              <input
                id="trf-dispatched-by"
                type="text"
                list="transfer-employees-datalist"
                value={dispatchedBy}
                onChange={(e) => setDispatchedBy(e.target.value)}
                placeholder="Select or enter sender name"
                className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="trf-received-by"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                Received By
              </label>
              <input
                id="trf-received-by"
                type="text"
                list="transfer-employees-datalist"
                value={receivedBy}
                onChange={(e) => setReceivedBy(e.target.value)}
                placeholder="Select or enter receiver name"
                className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="trf-remarks"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                Remarks
              </label>
              <input
                id="trf-remarks"
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Challan ref, transfer purpose..."
                className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
              />
            </div>
          </div>

          {/* Row 4: Supporting Document Upload */}
          <div className="flex flex-col gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-xs font-semibold text-[#1E3A8A] hover:bg-blue-50">
                <FileUp className="h-3.5 w-3.5" />
                <span>{uploadingDoc ? 'Uploading...' : 'Upload Supporting Document'}</span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
                  disabled={uploadingDoc || saving}
                  onChange={handleCreateDocUpload}
                  className="hidden"
                />
              </label>
              <span className="text-[11px] text-slate-500">
                PDF, PNG, JPG, WEBP, XLSX, or DOCX (max 15 MB)
                {lines.length > 1 ? ` · Shared across all ${lines.length} lines` : ''}
              </span>
            </div>

            <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-md sm:justify-end">
              {documentLink ? (
                <div className="flex min-w-0 items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-900">
                  <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                  <span className="truncate font-medium">
                    {uploadedFileName || documentLink.split('/').pop() || 'Attached Document'}
                  </span>
                  {safeCreateDocHref && (
                    <a
                      href={safeCreateDocHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 font-semibold text-[#1E3A8A] hover:underline"
                    >
                      View
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDocumentLink('');
                      setUploadedFileName('');
                    }}
                    aria-label="Remove supporting document"
                    className="shrink-0 rounded p-0.5 text-emerald-800 hover:bg-emerald-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <input
                  type="url"
                  aria-label="Supporting document link"
                  value={documentLink}
                  onChange={(e) => setDocumentLink(e.target.value)}
                  placeholder="Or paste https:// document link..."
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none"
                />
              )}
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{formError}</span>
            </div>
          )}

          {/* Submit Buttons */}
          <div className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-3 sm:flex sm:items-center sm:justify-end sm:gap-2.5">
            <button
              type="button"
              disabled={saving || uploadingDoc || isSameRoute || hasAnyOverdraft || hasAnyDuplicate}
              onClick={() => handleCreateSubmit(false)}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>
                {saving
                  ? 'Saving...'
                  : lines.length > 1
                    ? `Save Draft (${lines.length})`
                    : 'Save as Draft'}
              </span>
            </button>
            <button
              type="button"
              disabled={saving || uploadingDoc || isSameRoute || hasAnyOverdraft || hasAnyDuplicate}
              onClick={() => handleCreateSubmit(true)}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#0B2E59] px-5 text-xs font-semibold text-white hover:bg-[#0B2E59] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5 text-[#F5B800]" />
              <span>
                {saving
                  ? 'Posting...'
                  : lines.length > 1
                    ? `Confirm Stock Transfer (${lines.length})`
                    : 'Confirm Stock Transfer'}
              </span>
            </button>
          </div>
        </section>
      )}
      )}

      {/* Transfer Register */}
      {!canViewTransfers ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-xs text-amber-900">
          <p className="font-bold">Stock Transfer Register Hidden (Add-Only Mode)</p>
          <p className="mt-1 text-amber-800">
            You do not have <span className="font-semibold">Inter-Project Transfer View</span> permission. Existing transfers are hidden, but you can create new transfers above if enabled.
          </p>
        </section>
      ) : (
      <section className="min-w-0 rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
        <div className="flex flex-col gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B2E59]">
              Inter-Project Stock Transfer Register
            </h2>
            <p className="text-xs text-slate-500">
              Showing {filteredRows.length} of {transfers.length} transfer record(s) · Workflow:
              Confirm Stock Transfer → Print Preview → Submit → Directly Posted
            </p>
          </div>

          <div className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-[180px_240px_220px_minmax(200px,1fr)]">
            <SearchableSelect
              ariaLabel="Filter transfers by status"
              size="compact"
              placeholder="All Statuses"
              searchPlaceholder="Search status..."
              value={statusFilter}
              onChange={(val) => {
                setStatusFilter(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Statuses' },
                ...ALL_STATUSES.map((st) => ({
                  value: st,
                  label: st === 'Received / Completed' ? 'Posted' : st,
                })),
              ]}
            />

            <SearchableSelect
              ariaLabel="Filter transfers by project"
              size="compact"
              placeholder="All Projects"
              searchPlaceholder="Search project ID or name..."
              value={projectFilter}
              onChange={(val) => {
                setProjectFilter(val);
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

            <SearchableSelect
              ariaLabel="Filter transfers by location"
              size="compact"
              placeholder="All Locations"
              searchPlaceholder="Search location..."
              value={locationFilter}
              onChange={(val) => {
                setLocationFilter(val);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Locations' },
                { value: UNSPECIFIED_LOCATION_FILTER, label: UNSPECIFIED_LOCATION_LABEL },
                ...authorizedLocationsList.map((l) => ({
                  value: l.locationId,
                  label: l.locationName,
                  keywords: `${l.locationId} ${l.locationCode || ''} ${l.locationName}`,
                })),
              ]}
            />

            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                aria-label="Search inter-project transfers"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search TRF #, project, location, item..."
                className="h-9 w-full min-w-0 rounded-lg border border-slate-300 pl-8 pr-3 text-xs text-slate-800"
              />
            </div>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-12 text-center">
            <Truck className="h-8 w-8 text-slate-300" />
            <p className="mt-2.5 text-sm font-medium text-slate-700">
              {transfers.length === 0
                ? 'No inter-project stock transfers found. Create your first stock transfer.'
                : 'No transfers match your current filters.'}
            </p>
            {transfers.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('');
                  setProjectFilter('');
                  setLocationFilter('');
                  setSearch('');
                  setPage(1);
                }}
                className="mt-3 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 pr-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('transferNumber')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Transfer # / Date
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-2.5 pr-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('sourceProjectId')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Source → Destination
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-2.5 pr-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('itemName')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Item &amp; Variant
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-2.5 pr-3 text-right font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('transferQuantity')}
                      className="inline-flex items-center justify-end gap-1 hover:text-slate-900"
                    >
                      Qty
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-2.5 pr-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('status')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Status
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-2.5 pr-3 font-medium whitespace-nowrap">People</th>
                  <th className="py-2.5 pr-3 font-medium whitespace-nowrap">Doc</th>
                  <th className="py-2.5 pr-3 font-medium whitespace-nowrap">Sheet Sync</th>
                  <th className="py-2.5 text-right font-medium whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRows.map((row) => {
                  const status = normalizeTransferStatus(row.status);
                  const syncStatus = normalizeTransferSyncStatus(row);
                  const srcName = projectNameById.get(row.sourceProjectId) || row.sourceProjectName;
                  const dstName =
                    projectNameById.get(row.destinationProjectId) || row.destinationProjectName;
                  const docHref = getSafeDocumentHref(row.documentLink);
                  const isBusy = actionBusyKey?.startsWith(`${row.transferNumber}:`) ?? false;
                  const reasonText =
                    row.statusReason || row.rejectionReason || row.cancellationReason || '';

                  return (
                    <tr key={row.transferNumber} className="align-top hover:bg-slate-50/80">
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span className="font-mono font-semibold text-[#0B2E59]">
                          {row.transferNumber}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-slate-500">
                          {row.transferDate}
                        </span>
                        {row.relatedIssueNumber && (
                          onOpenOutwardIssue ? (
                            <button
                              type="button"
                              onClick={() => onOpenOutwardIssue(row.relatedIssueNumber!)}
                              className="mt-0.5 block font-mono text-[10px] font-medium text-[#1E3A8A] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#12417A]"
                            >
                              For {row.relatedIssueNumber}
                            </button>
                          ) : (
                            <span className="mt-0.5 block font-mono text-[10px] font-medium text-[#1E3A8A]">
                              For {row.relatedIssueNumber}
                            </span>
                          )
                        )}
                      </td>

                      <td className="py-3 pr-3 max-w-[280px]">
                        <div className="truncate font-medium text-slate-800" title={formatProjectLabel(row.sourceProjectId, srcName)}>
                          {formatProjectLabel(row.sourceProjectId, srcName)}
                        </div>
                        <div className="flex items-center gap-1 truncate text-[10px] text-slate-500">
                          <MapPin className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                          <span className="truncate">
                            {getLocationDisplay(row.sourceLocationId, row.sourceLocationName) ||
                              UNSPECIFIED_LOCATION_LABEL}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-700">
                          <ArrowRight className="h-3 w-3 shrink-0 text-[#1E3A8A]" />
                          <span className="truncate font-medium" title={formatProjectLabel(row.destinationProjectId, dstName)}>
                            {formatProjectLabel(row.destinationProjectId, dstName)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 pl-4 truncate text-[10px] text-slate-500">
                          <MapPin className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                          <span className="truncate">
                            {getLocationDisplay(row.destinationLocationId, row.destinationLocationName) ||
                              UNSPECIFIED_LOCATION_LABEL}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 pr-3 max-w-[220px]">
                        <div className="font-medium text-slate-900">
                          <span className="font-mono text-[11px] text-slate-500">
                            {row.itemCode}
                          </span>{' '}
                          {row.itemName}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          <span>{row.categoryName}</span>
                          {row.variantSku && (
                            <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1E3A8A]">
                              {row.variantSku}
                            </span>
                          )}
                        </div>
                        {row.remarks && (
                          <p className="mt-0.5 truncate text-[10px] text-slate-400" title={row.remarks}>
                            {row.remarks}
                          </p>
                        )}
                      </td>

                      <td className="py-3 pr-3 text-right whitespace-nowrap">
                        <span className="font-mono font-bold tabular-nums text-slate-900">
                          {formatQty(row.transferQuantity)}
                        </span>{' '}
                        <span className="text-[11px] text-slate-500">{row.unit}</span>
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(status)}`}
                        >
                          {formatTransferDisplayStatus(status)}
                        </span>
                        {reasonText && (
                          <span
                            className="mt-1 block max-w-[160px] truncate text-[10px] text-slate-500"
                            title={reasonText}
                          >
                            {reasonText}
                          </span>
                        )}
                      </td>

                      <td
                        className="py-3 pr-3 text-[11px] text-slate-600 whitespace-nowrap"
                        title={row.postedByEmail || row.createdByEmail || undefined}
                      >
                        <div>
                          <span className="text-slate-400">Posted:</span>{' '}
                          {status === 'Received / Completed'
                            ? row.postedBy || row.receivedBy || row.dispatchedBy || row.createdBy || '—'
                            : '—'}
                        </div>
                        <div>
                          <span className="text-slate-400">By:</span> {row.createdBy || '—'}
                        </div>
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        {docHref ? (
                          <a
                            href={docHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-[#1E3A8A] hover:underline"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>View</span>
                          </a>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <span
                            title={row.sheetSyncError || undefined}
                            className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              syncStatus === 'synced'
                                ? 'bg-emerald-50 text-emerald-800'
                                : syncStatus === 'failed'
                                  ? 'bg-red-50 text-red-800'
                                  : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {syncStatus === 'synced'
                              ? 'Synced'
                              : syncStatus === 'failed'
                                ? 'Failed'
                                : 'Pending'}
                          </span>
                          {canCreate && syncStatus !== 'synced' && (
                            <button
                              type="button"
                              onClick={() => handleRetrySync(row.transferNumber)}
                              disabled={retryingSyncKey !== null}
                              title={`Retry syncing ${row.transferNumber}`}
                              aria-label={`Retry sync for ${row.transferNumber}`}
                              className="rounded p-1 text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${
                                  retryingSyncKey === row.transferNumber ? 'animate-spin' : ''
                                }`}
                              />
                            </button>
                          )}
                        </div>
                      </td>

                      <td className="py-3 text-right align-top whitespace-nowrap">
                        <div className="flex flex-col items-end gap-1">
                          {(((status === 'Draft' ||
                            status === 'Pending Approval' ||
                            status === 'Approved') &&
                            canAddTransfers &&
                            canRolePerformTransferAction(userRole, 'post')) ||
                            (status === 'Dispatched / In Transit' &&
                              canEditTransfers &&
                              canRolePerformTransferAction(userRole, 'receive'))) && (
                            <div className="inline-flex flex-nowrap items-center justify-end gap-1">
                              {(status === 'Draft' ||
                                status === 'Pending Approval' ||
                                status === 'Approved') &&
                                canAddTransfers &&
                                canRolePerformTransferAction(userRole, 'post') && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => openRowPostingPreview(row)}
                                    className="inline-flex items-center gap-1 rounded-md bg-[#0B2E59] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#12417A] disabled:opacity-50"
                                  >
                                    <Send className="h-3 w-3 text-[#F5B800]" />
                                    Confirm &amp; Post
                                  </button>
                                )}

                              {status === 'Dispatched / In Transit' &&
                                canEditTransfers &&
                                canRolePerformTransferAction(userRole, 'receive') && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      setReceiveModal({
                                        entry: row,
                                        receivedBy: row.receivedBy || '',
                                        receivedDate: todayIso(),
                                        remarks: '',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                                  >
                                    <PackageCheck className="h-3 w-3" />
                                    Confirm Receipt
                                  </button>
                                )}
                            </div>
                          )}

                          <div className="inline-flex flex-nowrap items-center justify-end gap-1">
                            {canEditTransfers && isTransferEditable(status) && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openEditModal(row)}
                                title={`Edit ${row.transferNumber}`}
                                aria-label={`Edit ${row.transferNumber}`}
                                className="rounded-md border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {canDeleteTransfers &&
                              (status === 'Draft' ||
                                status === 'Pending Approval' ||
                                status === 'Approved') &&
                              canRolePerformTransferAction(userRole, 'cancel') && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setReasonModal({ entry: row, action: 'cancel', reason: '' })
                                  }
                                  title={`Cancel ${row.transferNumber}`}
                                  aria-label={`Cancel ${row.transferNumber}`}
                                  className="rounded-md border border-slate-300 bg-white p-1 text-slate-600 hover:border-red-300 hover:text-red-700 disabled:opacity-50"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                </button>
                              )}

                            <button
                              type="button"
                              onClick={() => setHistoryTarget(row)}
                              title={`View history for ${row.transferNumber}`}
                              aria-label={`History for ${row.transferNumber}`}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <History className="h-3 w-3" />
                              History
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-xs text-slate-600">
            <span>
              Page {currentPage} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Edit Modal (Draft / Pending Approval only) */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => !editSaving && setEditTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-transfer-title"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 id="edit-transfer-title" className="text-base font-bold text-[#0B2E59]">
                  Edit Transfer {editTarget.transferNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  Current status: {formatTransferDisplayStatus(editTarget.status)} · Only unposted
                  Draft transfers can be edited
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Close edit modal"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="edit-trf-date" className="mb-1 block text-xs font-medium text-slate-700">
                  Transfer Date *
                </label>
                <input
                  id="edit-trf-date"
                  type="date"
                  value={editForm.transferDate}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, transferDate: e.target.value }))
                  }
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="edit-trf-qty" className="mb-1 block text-xs font-medium text-slate-700">
                  Transfer Quantity * (Available:{' '}
                  {editForm.sourceProjectId &&
                  editForm.sourceLocationId &&
                  editForm.itemId &&
                  (!editRequiresVariant || editForm.variantId)
                    ? `${formatQty(editAvailableQty)} ${editItem?.unit || ''}`
                    : '—'}
                  )
                </label>
                <input
                  id="edit-trf-qty"
                  type="number"
                  min="0.0001"
                  step="any"
                  value={editForm.transferQuantity}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, transferQuantity: e.target.value }))
                  }
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
              <div className="min-w-0">
                <SearchableSelect
                  id="edit-trf-src"
                  label="Source Project"
                  options={projectOptions}
                  value={editForm.sourceProjectId}
                  onChange={(val) =>
                    setEditForm((prev) => ({ ...prev, sourceProjectId: val }))
                  }
                  required
                />
              </div>
              <div className="min-w-0">
                <SearchableSelect
                  id="edit-trf-dst"
                  label="Destination Project"
                  options={projectOptions}
                  value={editForm.destinationProjectId}
                  onChange={(val) =>
                    setEditForm((prev) => ({ ...prev, destinationProjectId: val }))
                  }
                  required
                />
              </div>
              <div className="min-w-0">
                <SearchableSelect
                  id="edit-trf-src-loc"
                  label="Source Location"
                  options={authorizedSourceLocationOptions}
                  value={editForm.sourceLocationId}
                  onChange={(val) =>
                    setEditForm((prev) => ({ ...prev, sourceLocationId: val }))
                  }
                  placeholder="Select source location..."
                  required
                />
              </div>
              <div className="min-w-0">
                <SearchableSelect
                  id="edit-trf-dst-loc"
                  label="Destination Location"
                  options={activeLocationOptions}
                  value={editForm.destinationLocationId}
                  onChange={(val) =>
                    setEditForm((prev) => ({ ...prev, destinationLocationId: val }))
                  }
                  placeholder="Select destination location..."
                  required
                />
              </div>
              <div className="min-w-0">
                <SearchableSelect
                  id="edit-trf-item"
                  label="Item Name"
                  options={itemOptions}
                  value={editForm.itemId}
                  onChange={(val) =>
                    setEditForm((prev) => ({ ...prev, itemId: val, variantId: '' }))
                  }
                  required
                />
              </div>
              <div className="min-w-0">
                <SearchableSelect
                  id="edit-trf-variant"
                  label="Variant"
                  placeholder={
                    editVariantOptions.length === 0 ? 'Not variant-tracked' : 'Select variant...'
                  }
                  options={editVariantOptions}
                  value={editForm.variantId}
                  onChange={(val) => setEditForm((prev) => ({ ...prev, variantId: val }))}
                  disabled={!editForm.itemId || editVariantOptions.length === 0}
                  required={editItem?.variantTracking === 'Yes'}
                />
              </div>
              <div>
                <label htmlFor="edit-trf-disp" className="mb-1 block text-xs font-medium text-slate-700">
                  Dispatched By
                </label>
                <input
                  id="edit-trf-disp"
                  type="text"
                  list="transfer-employees-datalist"
                  value={editForm.dispatchedBy}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, dispatchedBy: e.target.value }))
                  }
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="edit-trf-recv" className="mb-1 block text-xs font-medium text-slate-700">
                  Received By
                </label>
                <input
                  id="edit-trf-recv"
                  type="text"
                  list="transfer-employees-datalist"
                  value={editForm.receivedBy}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, receivedBy: e.target.value }))
                  }
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="edit-trf-remarks" className="mb-1 block text-xs font-medium text-slate-700">
                  Remarks
                </label>
                <input
                  id="edit-trf-remarks"
                  type="text"
                  value={editForm.remarks}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, remarks: e.target.value }))
                  }
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-xs font-semibold text-[#1E3A8A] hover:bg-blue-50">
                  <FileUp className="h-3.5 w-3.5" />
                  <span>{editUploadingDoc ? 'Uploading...' : 'Replace / Upload Document'}</span>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
                    disabled={editUploadingDoc || editSaving}
                    onChange={handleEditDocUpload}
                    className="hidden"
                  />
                </label>
                {safeEditDocHref && (
                  <a
                    href={safeEditDocHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A8A] hover:underline"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {editForm.uploadedFileName || 'Current Document'}
                  </a>
                )}
              </div>
            </div>

            {editError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {editError}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button
                type="button"
                disabled={editSaving}
                onClick={() => setEditTarget(null)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={editSaving || editUploadingDoc}
                onClick={handleEditSave}
                className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#0B2E59] disabled:opacity-50"
              >
                {editSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Confirmation Modal */}
      {receiveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setReceiveModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="receive-transfer-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="receive-transfer-title" className="text-base font-bold text-[#0B2E59]">
                  Confirm Receipt · {receiveModal.entry.transferNumber}
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  <strong>
                    {formatQty(receiveModal.entry.transferQuantity)} {receiveModal.entry.unit}
                  </strong>{' '}
                  will clear from In-Transit and be added to{' '}
                  <strong>
                    {formatProjectLabel(
                      receiveModal.entry.destinationProjectId,
                      projectNameById.get(receiveModal.entry.destinationProjectId) ||
                        receiveModal.entry.destinationProjectName,
                    )}
                  </strong>
                  . Completed transfers cannot be modified.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiveModal(null)}
                aria-label="Close receipt dialog"
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="recv-by-input" className="mb-1 block text-xs font-medium text-slate-700">
                  Received By
                </label>
                <input
                  id="recv-by-input"
                  type="text"
                  list="transfer-employees-datalist"
                  value={receiveModal.receivedBy}
                  onChange={(e) =>
                    setReceiveModal((prev) =>
                      prev ? { ...prev, receivedBy: e.target.value } : prev,
                    )
                  }
                  placeholder="Leave blank to record your name"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="recv-date-input" className="mb-1 block text-xs font-medium text-slate-700">
                  Received Date
                </label>
                <input
                  id="recv-date-input"
                  type="date"
                  value={receiveModal.receivedDate}
                  onChange={(e) =>
                    setReceiveModal((prev) =>
                      prev ? { ...prev, receivedDate: e.target.value } : prev,
                    )
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="recv-remarks-input" className="mb-1 block text-xs font-medium text-slate-700">
                  Receipt Remarks (optional)
                </label>
                <input
                  id="recv-remarks-input"
                  type="text"
                  value={receiveModal.remarks}
                  onChange={(e) =>
                    setReceiveModal((prev) => (prev ? { ...prev, remarks: e.target.value } : prev))
                  }
                  placeholder="Condition on arrival / receiving note"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setReceiveModal(null)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const data = receiveModal;
                  setReceiveModal(null);
                  await runWorkflowAction(data.entry, 'receive', {
                    receivedBy: data.receivedBy.trim(),
                    receivedDate: data.receivedDate,
                    remarks: data.remarks.trim(),
                  });
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <PackageCheck className="h-3.5 w-3.5" />
                Confirm Receipt
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject / Cancel Reason Modal */}
      {reasonModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setReasonModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reason-transfer-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <h3 id="reason-transfer-title" className="text-base font-bold text-[#0B2E59]">
              Cancel Transfer {reasonModal.entry.transferNumber}
            </h3>
            <p className="text-xs text-slate-600">
              This transfer has not been posted, so neither Source nor Destination stock will
              change. This action is logged in the audit trail.
            </p>
            <div>
              <label htmlFor="trf-reason-input" className="mb-1 block text-xs font-medium text-slate-700">
                Reason
              </label>
              <textarea
                id="trf-reason-input"
                rows={3}
                value={reasonModal.reason}
                onChange={(e) =>
                  setReasonModal((prev) => (prev ? { ...prev, reason: e.target.value } : prev))
                }
                placeholder="Enter reason for cancellation..."
                className="w-full rounded-lg border border-slate-300 p-2.5 text-xs focus:border-[#2563EB] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReasonModal(null)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Keep Transfer
              </button>
              <button
                type="button"
                onClick={async () => {
                  const data = reasonModal;
                  setReasonModal(null);
                  await runWorkflowAction(data.entry, data.action, {
                    reason: data.reason.trim(),
                  });
                }}
                className="h-9 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700"
              >
                Confirm Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audit History Modal */}
      {historyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setHistoryTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="history-transfer-title"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h3 id="history-transfer-title" className="text-base font-bold text-[#0B2E59]">
                  Transfer Audit History · {historyTarget.transferNumber}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {formatProjectLabel(
                    historyTarget.sourceProjectId,
                    projectNameById.get(historyTarget.sourceProjectId) ||
                      historyTarget.sourceProjectName,
                  )}{' '}
                  ({getLocationDisplay(historyTarget.sourceLocationId, historyTarget.sourceLocationName) ||
                    UNSPECIFIED_LOCATION_LABEL}){' '}
                  →{' '}
                  {formatProjectLabel(
                    historyTarget.destinationProjectId,
                    projectNameById.get(historyTarget.destinationProjectId) ||
                      historyTarget.destinationProjectName,
                  )}{' '}
                  ({getLocationDisplay(historyTarget.destinationLocationId, historyTarget.destinationLocationName) ||
                    UNSPECIFIED_LOCATION_LABEL})
                </p>
                {historyTarget.relatedIssueNumber && (
                  <p className="mt-1 text-[11px] text-slate-600">
                    Linked Outward Issue:{' '}
                    {onOpenOutwardIssue ? (
                      <button
                        type="button"
                        onClick={() => {
                          const targetIssue = historyTarget.relatedIssueNumber!;
                          setHistoryTarget(null);
                          onOpenOutwardIssue(targetIssue);
                        }}
                        className="font-mono font-semibold text-[#1E3A8A] hover:underline"
                      >
                        {historyTarget.relatedIssueNumber}
                      </button>
                    ) : (
                      <span className="font-mono font-semibold text-[#1E3A8A]">
                        {historyTarget.relatedIssueNumber}
                      </span>
                    )}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                aria-label="Close history modal"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-2">
              <div>
                <span className="text-slate-500">Item:</span>{' '}
                <span className="font-semibold text-slate-900">
                  {historyTarget.itemCode} — {historyTarget.itemName}
                </span>
                <span className="block font-mono text-[11px] text-slate-500">
                  ID: {historyTarget.itemId}
                  {historyTarget.variantId ? ` · Variant: ${historyTarget.variantId} (${historyTarget.variantSku || ''})` : ''}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Quantity:</span>{' '}
                <span className="font-semibold tabular-nums text-slate-900">
                  {formatQty(historyTarget.transferQuantity)} {historyTarget.unit}
                </span>
                <span className="block text-[11px] text-slate-500">
                  Source Available Snapshot: {formatQty(historyTarget.sourceAvailableQty)}{' '}
                  {historyTarget.unit}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Status:</span>{' '}
                <span className="font-semibold text-slate-900">
                  {formatTransferDisplayStatus(normalizeTransferStatus(historyTarget.status))}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Sheet Sync:</span>{' '}
                <span className="font-semibold text-slate-900">
                  {formatTransferSyncStatusLabel(normalizeTransferSyncStatus(historyTarget))}
                </span>
              </div>
            </div>

            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#12417A]">
                Workflow Milestones
              </h4>
              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <span className="text-[11px] text-slate-500">Created</span>
                  <p className="font-medium text-slate-900">{historyTarget.createdBy || '—'}</p>
                  {historyTarget.createdByEmail && (
                    <p className="truncate text-[11px] text-slate-500">{historyTarget.createdByEmail}</p>
                  )}
                  <p className="text-[11px] text-slate-500">
                    {formatTimestamp(historyTarget.createdAt)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <span className="text-[11px] text-slate-500">Posted</span>
                  <p className="font-medium text-slate-900">
                    {normalizeTransferStatus(historyTarget.status) === 'Received / Completed'
                      ? historyTarget.postedBy ||
                        historyTarget.receivedBy ||
                        historyTarget.dispatchedBy ||
                        historyTarget.approvedBy ||
                        '—'
                      : '—'}
                  </p>
                  {normalizeTransferStatus(historyTarget.status) === 'Received / Completed' &&
                    historyTarget.postedByEmail && (
                      <p className="truncate text-[11px] text-slate-500">
                        {historyTarget.postedByEmail}
                      </p>
                    )}
                  <p className="text-[11px] text-slate-500">
                    {normalizeTransferStatus(historyTarget.status) === 'Received / Completed'
                      ? formatTimestamp(
                          historyTarget.postedAt ||
                            historyTarget.receivedDate ||
                            historyTarget.dispatchDate,
                        )
                      : '—'}
                  </p>
                </div>
                {(historyTarget.rejectedBy || historyTarget.cancelledBy) && (
                  <div className="rounded-lg border border-red-200 bg-red-50/60 p-2.5 sm:col-span-2">
                    <span className="text-[11px] text-red-700">
                      {historyTarget.rejectedBy ? 'Rejected' : 'Cancelled'}
                    </span>
                    <p className="font-medium text-slate-900">
                      {historyTarget.rejectedBy || historyTarget.cancelledBy} ·{' '}
                      {formatTimestamp(historyTarget.rejectedDate || historyTarget.cancelledDate)}
                    </p>
                    {(historyTarget.rejectionReason ||
                      historyTarget.cancellationReason ||
                      historyTarget.statusReason) && (
                      <p className="mt-0.5 text-[11px] text-slate-700">
                        Reason:{' '}
                        {historyTarget.rejectionReason ||
                          historyTarget.cancellationReason ||
                          historyTarget.statusReason}
                      </p>
                    )}
                  </div>
                )}
                {historyTarget.modifiedBy && (
                  <div className="rounded-lg border border-slate-200 p-2.5 sm:col-span-2">
                    <span className="text-[11px] text-slate-500">Last Modified</span>
                    <p className="font-medium text-slate-900">
                      {historyTarget.modifiedBy} · {formatTimestamp(historyTarget.modificationTime)}
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#12417A]">
                Audit Trail Entries ({historyAuditLogs.length})
              </h4>
              {historyAuditLogs.length === 0 ? (
                <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
                  No audit trail entries recorded for this transfer yet.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {historyAuditLogs.map((log) => (
                    <li key={log.logId} className="p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-[#1E3A8A]">
                          {log.action}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {log.userName} · {formatTimestamp(log.timestamp)}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-700">{log.details}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex justify-end border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      <TransactionPrintPreviewModal
        data={postingPreview}
        submitting={saving || actionBusyKey !== null}
        error={postingPreviewError}
        onBack={() => {
          if (saving || actionBusyKey !== null) return;
          pendingTransferPostRef.current = null;
          setPostingPreview(null);
          setPostingPreviewError(null);
        }}
        onSubmit={handleConfirmTransferPostingPreview}
      />
    </div>
  );
}
