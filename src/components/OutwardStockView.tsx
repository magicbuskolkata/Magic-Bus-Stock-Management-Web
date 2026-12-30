import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  FileText,
  FileUp,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { getGasConfig } from '../utils/gasBridge';
import type {
  ExtractedDispatchDocument,
  InterProjectTransferEntry,
  OperatorIdentity,
  OutwardStockEntry,
  SheetSyncStatus,
  StockDatabase,
  UserRole,
} from '../types/inventory';
import { ApiError, apiRequest, fileToBase64 } from '../utils/apiClient';
import { connectGoogleWorkspaceForSync } from '../utils/googleWorkspaceSync';
import {
  INTER_PROJECT_TRANSFERS_SHEET_NAME,
  formatTransferSyncStatusLabel,
  normalizeTransferStatus,
} from '../utils/interProjectTransfer';
import {
  LOCATION_REQUIRED_MESSAGE,
  UNSPECIFIED_LOCATION_FILTER,
  UNSPECIFIED_LOCATION_LABEL,
  buildLocationIndex,
  calculateProjectLocationItemStock,
  countMissingLocationRecords,
  formatLocationLabel,
  matchesLocationFilter,
  resolveEntryLocation,
} from '../utils/locationStock';
import { generateNextRequisitionNo } from '../utils/numberGenerator';
import {
  OUTWARDS_STOCK_SHEET_NAME,
  formatApprovalStatusLabel,
  formatOutwardDisplayStatus,
  formatOutwardSyncStatusLabel,
  getSafeDocumentHref,
  normalizeOutwardSyncStatus,
} from '../utils/outwardSheetSync';
import {
  ACTIVE_LINKED_TRANSFER_STATUSES,
  buildDonorStockKey,
  calculateLineShortage,
  computeAllocationTotals,
  findDonorProjectsForItem,
  roundStockQty,
  summarizeLinkedTransfersForIssue,
  type PlannedTransferAllocation,
} from '../utils/outwardShortageTransfer';
import {
  buildRequisitionFormFromEntries,
  DEFAULT_RECIPIENT_LOCATION,
  DEFAULT_RECIPIENT_TITLE,
  DEFAULT_REQUISITION_MIN_ROWS,
  formatQuantityWithUnit,
  formatRequisitionDate,
  formatVariantDetails,
  type RequisitionFormData,
} from '../utils/requisitionForm';
import {
  calculateProjectItemStock,
  formatProjectLabel,
  getVariantDisplayLabel,
  LEGACY_UNSPECIFIED_VARIANT_ID,
} from '../utils/stockEngine';
import { EMPLOYEE_MASTER_SHEET_NAME } from '../utils/employeeMaster';
import {
  computeIssueVariantAvailability,
  formatOtherProjectsSummary,
  getEffectiveIssueDate,
} from '../utils/issueVariantAvailability';
import { hasGranularPermission, isAdminRole, normalizeUserRole } from '../utils/userPermissions';
import { ProjectTransferPanel } from './ProjectTransferPanel';
import { QuickAddEmployeeModal, type EmployeeSyncMeta } from './QuickAddEmployeeModal';
import { RequisitionFormModal } from './RequisitionFormModal';
import { SearchableSelect } from './SearchableSelect';
import { SelectDonorStockModal } from './SelectDonorStockModal';
import {
  TransactionPrintPreviewModal,
  type OutwardPrintPreviewPayload,
} from './TransactionPrintPreviewModal';

interface OutwardDraftLine {
  id: string;
  itemId: string;
  variantId: string;
  requiredQuantity: string;
  issuedQuantity: string;
  transferAllocations: PlannedTransferAllocation[];
}

let outwardLineCounter = 0;
function createEmptyOutwardLine(): OutwardDraftLine {
  outwardLineCounter += 1;
  return {
    id: `out-line-${outwardLineCounter}-${Date.now()}`,
    itemId: '',
    variantId: '',
    requiredQuantity: '',
    issuedQuantity: '',
    transferAllocations: [],
  };
}

function clampAllocationsToShortage(
  allocations: PlannedTransferAllocation[],
  maxShortage: number,
): PlannedTransferAllocation[] {
  let remaining = roundStockQty(Math.max(0, maxShortage));
  if (remaining <= 1e-6 || allocations.length === 0) return [];
  const next: PlannedTransferAllocation[] = [];
  for (const alloc of allocations) {
    if (remaining <= 1e-6) break;
    const qty = roundStockQty(Math.min(Math.max(0, Number(alloc.transferQuantity) || 0), remaining));
    if (qty > 1e-6) {
      next.push({ ...alloc, transferQuantity: qty });
      remaining = roundStockQty(Math.max(0, remaining - qty));
    }
  }
  return next;
}

interface OutwardStockViewProps {
  db: StockDatabase;
  userRole: UserRole;
  currentUser?: OperatorIdentity;
  authorizedLocationIds?: string[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
  initialSection?: 'regular' | 'transfer';
  initialFocusQuery?: string;
  onClearInitialFocus?: () => void;
}

function makeClientRequestId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatPostingTimestampNow(): string {
  return new Date().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function OutwardStockView({
  db,
  userRole,
  currentUser,
  authorizedLocationIds,
  onRefresh,
  onNotify,
  initialSection,
  initialFocusQuery,
  onClearInitialFocus,
}: OutwardStockViewProps) {
  const canonicalRole = normalizeUserRole(userRole);
  const legacyCanCreate =
    canonicalRole === 'Admin' ||
    canonicalRole === 'Store Manager' ||
    canonicalRole === 'Store Officer';
  const legacyIsAdmin = isAdminRole(userRole);
  const canViewOutwards = currentUser ? hasGranularPermission(currentUser, 'outwards.view') : true;
  const canAddOutwards = currentUser ? hasGranularPermission(currentUser, 'outwards.add') : legacyCanCreate;
  const canEditOutwards = currentUser ? hasGranularPermission(currentUser, 'outwards.edit') : legacyCanCreate;
  const canDeleteOutwards = currentUser ? hasGranularPermission(currentUser, 'outwards.delete') : legacyIsAdmin;
  const canAccessTransfers = currentUser
    ? hasGranularPermission(currentUser, 'transfers.view') ||
      hasGranularPermission(currentUser, 'transfers.add') ||
      hasGranularPermission(currentUser, 'transfers.edit') ||
      hasGranularPermission(currentUser, 'transfers.delete')
    : true;
  const canAccessRegular = canViewOutwards || canAddOutwards || canEditOutwards || canDeleteOutwards;
  const canCreate = canAddOutwards;
  const isAdmin = currentUser ? canEditOutwards && canDeleteOutwards : legacyIsAdmin;

  const [activeSection, setActiveSection] = useState<'regular' | 'transfer'>(() => {
    if (initialSection === 'transfer' && canAccessTransfers) return 'transfer';
    if (initialSection === 'regular' && canAccessRegular) return 'regular';
    if (canAccessRegular) return 'regular';
    return 'transfer';
  });
  const [transferFocusQuery, setTransferFocusQuery] = useState(
    initialSection === 'transfer' && initialFocusQuery ? initialFocusQuery : '',
  );
  const [mode, setMode] = useState<'manual' | 'pdf'>('manual');
  const [saving, setSaving] = useState(false);

  const activeTransferCount = useMemo(
    () =>
      (db.interProjectTransfers || []).filter(
        (t) =>
          t.status === 'Pending Approval' ||
          t.status === 'Approved' ||
          t.status === 'Dispatched / In Transit',
      ).length,
    [db.interProjectTransfers],
  );

  // Manual Outward form
  const [requisitionNo, setRequisitionNo] = useState('');
  const [requisitionDate, setRequisitionDate] = useState(new Date().toISOString().slice(0, 10));
  const [projectId, setProjectId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [locationError, setLocationError] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [dispatchDate, setDispatchDate] = useState(new Date().toISOString().slice(0, 10));
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<OutwardDraftLine[]>(() => [createEmptyOutwardLine()]);
  const [showOtherVariantsByLine, setShowOtherVariantsByLine] = useState<Record<string, boolean>>({});
  const effectiveAsOfDate = getEffectiveIssueDate(dispatchDate, requisitionDate);
  const [donorModalTarget, setDonorModalTarget] = useState<
    | { mode: 'plan'; lineId: string }
    | { mode: 'create'; issueNumber: string }
    | null
  >(null);
  const [creatingFulfilTransfers, setCreatingFulfilTransfers] = useState(false);
  const [requisitionModalData, setRequisitionModalData] = useState<RequisitionFormData | null>(null);
  const [quickAddEmpOpen, setQuickAddEmpOpen] = useState(false);
  const [quickAddEmpSeedName, setQuickAddEmpSeedName] = useState('');

  // Multi-PDF Dispatch extraction staging
  const [extracting, setExtracting] = useState(false);
  const [extractedDocs, setExtractedDocs] = useState<ExtractedDispatchDocument[]>([]);
  const [dispatchLocationByDoc, setDispatchLocationByDoc] = useState<Record<string, string>>({});
  const [dispatchLocationErrorByDoc, setDispatchLocationErrorByDoc] = useState<Record<string, string>>({});
  const [pendingConfirm, setPendingConfirm] = useState<{
    issueNumber: string;
    action: 'cancel';
  } | null>(null);
  const [postingPreview, setPostingPreview] = useState<OutwardPrintPreviewPayload | null>(null);
  const [postingPreviewError, setPostingPreviewError] = useState<string | null>(null);
  const pendingPostActionRef = useRef<
    | {
        kind: 'manual';
        clientRequestId: string;
        validLines: Array<{
          itemId: string;
          variantId?: string;
          requiredQuantity: number;
          issuedQuantity: number;
          transferAllocations?: Array<{
            sourceProjectId: string;
            sourceLocationId?: string;
            sourceLocationName?: string;
            transferQuantity: number;
          }>;
        }>;
      }
    | {
        kind: 'pdf';
        clientRequestId: string;
        docIdx: number;
        doc: ExtractedDispatchDocument;
        docKey: string;
        docLocationId: string;
        validLines: ExtractedDispatchDocument['items'];
      }
    | {
        kind: 'row';
        clientRequestId: string;
        issueNumber: string;
      }
    | null
  >(null);
  const hasMountSyncedRef = useRef(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [retryingSyncKey, setRetryingSyncKey] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState(
    initialSection === 'regular' && initialFocusQuery ? initialFocusQuery : '',
  );
  useEffect(() => {
    if (!initialSection) return;
    setActiveSection(initialSection);
    if (initialSection === 'transfer') {
      setTransferFocusQuery(initialFocusQuery || '');
    } else if (initialFocusQuery !== undefined) {
      setSearchQuery(initialFocusQuery);
    }
    onClearInitialFocus?.();
  }, [initialSection, initialFocusQuery, onClearInitialFocus]);
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'posted' | 'draft' | 'cancelled' | 'unsynced'
  >('all');
  const [locationFilter, setLocationFilter] = useState<string>('');
  const [sortField, setSortField] = useState<
    | 'entryTimestamp'
    | 'issueNumber'
    | 'requisitionNo'
    | 'requisitionDate'
    | 'projectName'
    | 'employeeName'
    | 'itemName'
    | 'categoryName'
    | 'requiredQuantity'
    | 'issuedQuantity'
    | 'dispatchDate'
    | 'approvalStatus'
    | 'dispatchStatus'
    | 'enteredBy'
    | 'sheetSyncStatus'
  >('entryTimestamp');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [editingRow, setEditingRow] = useState<OutwardStockEntry | null>(null);
  const [editForm, setEditForm] = useState({
    requisitionNo: '',
    requisitionDate: '',
    locationId: '',
    requiredQuantity: '',
    issuedQuantity: '',
    dispatchDate: '',
    receivedDate: '',
    remarks: '',
  });
  const [editLocationError, setEditLocationError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [flashConfirmation, setFlashConfirmation] = useState<{
    id: number;
    title: string;
    issueNumber: string;
    projectName: string;
    employeeName: string;
    itemLineCount: number;
    totalIssuedQuantity: number;
    workflowStatusLabel: string;
    databaseSaveStatus: string;
    syncStatus: SheetSyncStatus;
    syncError?: string;
    retryIssueNumber?: string;
    primaryIssueNumber?: string;
    linkedTransferNumbers?: string[];
    transferSyncStatus?: SheetSyncStatus;
    transferSyncError?: string;
  } | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!flashConfirmation) return;
    const raf = window.requestAnimationFrame(() => {
      flashRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    const hasLinkedTransfers =
      Array.isArray(flashConfirmation.linkedTransferNumbers) &&
      flashConfirmation.linkedTransferNumbers.length > 0;
    if (hasLinkedTransfers) {
      return () => window.cancelAnimationFrame(raf);
    }
    const delayMs = flashConfirmation.syncStatus === 'synced' ? 15000 : 30000;
    const timer = window.setTimeout(() => {
      setFlashConfirmation((cur) => (cur?.id === flashConfirmation.id ? null : cur));
    }, delayMs);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [flashConfirmation]);

  useEffect(() => {
    if (hasMountSyncedRef.current) return;
    hasMountSyncedRef.current = true;
    let active = true;
    (async () => {
      try {
        const res = await apiRequest<{
          sheet?: string;
          syncedFromSheet?: boolean;
          syncWarning?: string;
          outwardsStock?: OutwardStockEntry[];
        }>('/api/outwards');
        if (!active) return;
        if (res.syncedFromSheet) {
          setSyncWarning(null);
          await onRefresh();
        } else if (res.syncWarning) {
          setSyncWarning(res.syncWarning);
        }
      } catch {
        // Keep current live database records visible if background sync fails
      }
    })();
    return () => {
      active = false;
    };
  }, [onRefresh]);

  const resolveSyncStatus = (res: {
    sheetSynced?: boolean;
    syncStatus?: SheetSyncStatus;
  }): SheetSyncStatus => {
    if (res.sheetSynced === true) return 'synced';
    if (res.syncStatus === 'pending') return 'pending';
    return 'failed';
  };

  const projectMap = useMemo(
    () => new Map(db.projects.map((p) => [p.projectId, p])),
    [db.projects],
  );

  const itemMap = useMemo(
    () => new Map(db.items.map((i) => [i.itemId, i])),
    [db.items],
  );

  const employeeMap = useMemo(
    () => new Map(db.employees.map((e) => [e.employeeId, e])),
    [db.employees],
  );

  const variantMap = useMemo(
    () => new Map((db.variants || []).map((v) => [v.variantId, v])),
    [db.variants],
  );

  const nextRequisitionNo = useMemo(
    () => generateNextRequisitionNo(db.outwardsStock.map((o) => o.requisitionNo)),
    [db.outwardsStock],
  );

  const getVariantOptionsForItem = (itemId: string) => {
    if (!itemId) return [];
    return (db.variants || [])
      .filter((v) => v.itemId === itemId && v.activeStatus === 'Active')
      .map((v) => ({
        value: v.variantId,
        label: v.variantSku,
        sublabel: [v.brand, v.size, v.color, v.sleeveType, v.modelSpec].filter(Boolean).join(' · '),
      }));
  };

  const projectOptions = useMemo(
    () =>
      db.projects
        .filter((p) => p.activeStatus === 'Active')
        .map((p) => ({
          value: p.projectId,
          label: formatProjectLabel(p.projectId, p.projectName),
          sublabel: `${p.location} · ${p.funderName}`,
        })),
    [db.projects],
  );

  const employeeOptions = useMemo(
    () =>
      db.employees
        .filter((e) => e.activeStatus === 'Active')
        .map((e) => ({
          value: e.employeeId,
          label: `${e.employeeName} (${e.employeeId})`,
          sublabel: `${e.designation} · ${e.location}`,
        })),
    [db.employees],
  );

  const itemOptions = useMemo(
    () =>
      db.items
        .filter((i) => i.activeStatus === 'Active')
        .map((i) => ({
          value: i.itemId,
          label: `${i.itemCode} — ${i.itemName}`,
          sublabel: `${i.categoryName} · Unit: ${i.unit}`,
        })),
    [db.items],
  );

  const locationIndex = useMemo(
    () => buildLocationIndex(db.locations || []),
    [db.locations],
  );

  const missingLocationCount = useMemo(
    () => countMissingLocationRecords(db.outwardsStock, locationIndex),
    [db.outwardsStock, locationIndex],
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
    if (activeLocationOptions.length === 1 && !locationId) {
      setLocationId(activeLocationOptions[0].value);
    } else if (
      locationId &&
      !activeLocationOptions.some((opt) => opt.value === locationId)
    ) {
      setLocationId(activeLocationOptions.length === 1 ? activeLocationOptions[0].value : '');
    }
  }, [activeLocationOptions, locationId]);

  const openDraftRequisitionForm = () => {
    const selectedProject = projectMap.get(projectId);
    const selectedEmployee = employeeMap.get(employeeId);
    const selectedLoc = locationIndex.byId.get(locationId);
    const draftLines = lines
      .filter((line) => line.itemId)
      .map((line) => {
        const item = itemMap.get(line.itemId);
        const variant = line.variantId ? variantMap.get(line.variantId) : undefined;
        const itemName = item?.itemName || '';
        const unit = item?.unit || '';
        const variantDetails = variant ? formatVariantDetails(variant) : '';
        const issuedNum = Number(line.issuedQuantity);
        const hasIssued = Number.isFinite(issuedNum) && issuedNum > 0;
        return {
          itemName,
          variantAttributes: variantDetails,
          variantDetails,
          particulars: itemName,
          requiredQty: line.requiredQuantity,
          issuedQty: hasIssued ? issuedNum : null,
          unit,
          requiredQtyDisplay: formatQuantityWithUnit(line.requiredQuantity, unit),
          issuedQtyDisplay: hasIssued ? formatQuantityWithUnit(issuedNum, unit) : '',
        };
      });

    setRequisitionModalData({
      requisitionNo: requisitionNo.trim() || nextRequisitionNo,
      requisitionDate: formatRequisitionDate(requisitionDate),
      employeeName: selectedEmployee?.employeeName || '',
      employeeId: selectedEmployee?.employeeId || employeeId,
      employeeDesignation: String(selectedEmployee?.designation || '').trim() || undefined,
      projectId: selectedProject?.projectId || projectId,
      projectName: selectedProject?.projectName || '',
      recipientTitle: DEFAULT_RECIPIENT_TITLE,
      recipientLocation:
        selectedLoc?.city || selectedLoc?.locationName || DEFAULT_RECIPIENT_LOCATION,
      remarks: remarks.trim() || undefined,
      lines: draftLines,
      minRows: DEFAULT_REQUISITION_MIN_ROWS,
    });
  };

  const openSavedRequisitionForm = (targetEntry: OutwardStockEntry) => {
    setRequisitionModalData(
      buildRequisitionFormFromEntries(db.outwardsStock, {
        targetEntry,
        projectMap,
        employeeMap,
        itemMap,
        variantMap,
      }),
    );
  };

  const getDispatchDocKey = (doc: ExtractedDispatchDocument) =>
    doc.storedFileUrl || `${doc.fileName}::${doc.requisitionNo}::${doc.requisitionDate}`;

  const getProjectAvailable = (
    projId: string,
    itemId: string,
    variantId?: string,
    asOfDate?: string,
  ) => {
    if (!projId || !itemId) return 0;
    const item = db.items.find((i) => i.itemId === itemId);
    const hasVariants =
      item?.variantTracking === 'Yes' || (db.variants || []).some((v) => v.itemId === itemId);
    if (hasVariants && !variantId) return 0;
    return calculateProjectItemStock(
      projId,
      itemId,
      db.openingStock,
      db.inwardsStock,
      db.outwardsStock,
      undefined,
      asOfDate,
      variantId || '',
      db.interProjectTransfers || [],
    ).closingStock;
  };

  const getLocationAvailable = (
    projId: string,
    locIdOrName: string,
    itemId: string,
    variantId?: string,
    allowUnspecified = false,
    asOfDate?: string,
  ) => {
    if (!projId || !itemId || (!allowUnspecified && !locIdOrName)) return 0;
    const item = db.items.find((i) => i.itemId === itemId);
    const hasVariants =
      item?.variantTracking === 'Yes' || (db.variants || []).some((v) => v.itemId === itemId);
    if (hasVariants && !variantId) return 0;
    return calculateProjectLocationItemStock({
      projectId: projId,
      locationIdOrName: locIdOrName,
      itemId,
      variantId: variantId || '',
      openingStock: db.openingStock,
      inwardsStock: db.inwardsStock,
      outwardsStock: db.outwardsStock,
      interProjectTransfers: db.interProjectTransfers || [],
      locationIndex,
      dateTo: asOfDate,
    }).closingStock;
  };

  const openLinkedTransfers = (issueNumber: string) => {
    setTransferFocusQuery(issueNumber);
    setActiveSection('transfer');
  };

  const openOutwardFromTransfer = (issueNumber: string) => {
    setSearchQuery(issueNumber);
    setStatusFilter('all');
    setLocationFilter('');
    setActiveSection('regular');
  };

  const pruneUnavailableVariantsForContext = (
    nextProjectId: string,
    nextAsOfDate?: string,
  ) => {
    setShowOtherVariantsByLine({});
    setLines((prev) =>
      prev.map((l) => {
        const clearedTransfers =
          l.transferAllocations.length > 0 ? [] : l.transferAllocations;
        if (!l.itemId || !l.variantId) {
          return clearedTransfers !== l.transferAllocations
            ? { ...l, transferAllocations: clearedTransfers }
            : l;
        }
        if (!nextProjectId) {
          return { ...l, variantId: '', transferAllocations: [] };
        }
        const availCheck = computeIssueVariantAvailability({
          projectId: nextProjectId,
          locationId,
          itemId: l.itemId,
          asOfDate: nextAsOfDate,
          variants: db.variants || [],
          projects: db.projects,
          locations: db.locations || [],
          locationIndex,
          openingStock: db.openingStock,
          inwardsStock: db.inwardsStock,
          outwardsStock: db.outwardsStock,
          interProjectTransfers: db.interProjectTransfers || [],
        });
        const stillAvailable = availCheck.currentProjectAvailable.some(
          (row) => row.variantId === l.variantId,
        );
        if (!stillAvailable) {
          return { ...l, variantId: '', transferAllocations: [] };
        }
        return clearedTransfers !== l.transferAllocations
          ? { ...l, transferAllocations: clearedTransfers }
          : l;
      }),
    );
  };

  const handleProjectChange = (nextProjectId: string) => {
    setProjectId(nextProjectId);
    pruneUnavailableVariantsForContext(nextProjectId, effectiveAsOfDate);
  };

  const handleRequisitionDateChange = (nextReqDate: string) => {
    setRequisitionDate(nextReqDate);
    pruneUnavailableVariantsForContext(
      projectId,
      getEffectiveIssueDate(dispatchDate, nextReqDate),
    );
  };

  const handleDispatchDateChange = (nextDispDate: string) => {
    setDispatchDate(nextDispDate);
    pruneUnavailableVariantsForContext(
      projectId,
      getEffectiveIssueDate(nextDispDate, requisitionDate),
    );
  };

  const handleLocationChange = (nextLocationId: string) => {
    setLocationId(nextLocationId);
    if (nextLocationId) setLocationError('');
    setLines((prev) =>
      prev.map((l) =>
        l.transferAllocations.length > 0 ? { ...l, transferAllocations: [] } : l,
      ),
    );
  };

  const handleConfirmPlanAllocations = (
    lineId: string,
    allocations: PlannedTransferAllocation[],
  ) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const shouldAutoFillIssued =
          allocations.length > 0 &&
          (l.issuedQuantity === '' || Number(l.issuedQuantity) === 0) &&
          Number(l.requiredQuantity) > 0;
        return {
          ...l,
          transferAllocations: allocations,
          issuedQuantity: shouldAutoFillIssued ? l.requiredQuantity : l.issuedQuantity,
        };
      }),
    );
    setDonorModalTarget(null);
  };

  const handleConfirmCreateTransfersForIssue = async (
    issueNumber: string,
    allocations: PlannedTransferAllocation[],
  ) => {
    if (allocations.length === 0) return;
    setCreatingFulfilTransfers(true);
    try {
      const res = await apiRequest<{
        issueNumber?: string;
        entries?: InterProjectTransferEntry[];
        transferNumbers?: string[];
        count?: number;
        sheetSynced?: boolean;
        syncStatus?: SheetSyncStatus;
        syncError?: string;
      }>(`/api/outwards/${encodeURIComponent(issueNumber)}/fulfil-transfers`, {
        method: 'POST',
        body: JSON.stringify({
          allocations: allocations.map((a) => ({
            sourceProjectId: a.sourceProjectId,
            sourceLocationId: a.sourceLocationId || undefined,
            sourceLocationName: a.sourceLocationName || undefined,
            transferQuantity: a.transferQuantity,
          })),
        }),
      });
      const trfNos = Array.isArray(res.transferNumbers) ? res.transferNumbers : [];
      const trfSyncStatus = resolveSyncStatus(res);
      const issue = db.outwardsStock.find((o) => o.issueNumber === issueNumber);
      const projLabel = issue
        ? formatProjectLabel(issue.projectId, projectMap.get(issue.projectId)?.projectName || issue.projectName)
        : '';
      const empLabel = issue
        ? employeeMap.get(issue.employeeId)?.employeeName || issue.employeeName
        : '';

      setFlashConfirmation({
        id: Date.now(),
        title: `Created ${trfNos.length} Inter-Project Stock Transfer${trfNos.length === 1 ? '' : 's'}`,
        issueNumber,
        primaryIssueNumber: issueNumber,
        projectName: projLabel || '—',
        employeeName: empLabel || '—',
        itemLineCount: 1,
        totalIssuedQuantity: issue?.issuedQuantity || 0,
        workflowStatusLabel: 'Transfers Posted',
        databaseSaveStatus: 'Saved to Database',
        syncStatus: trfSyncStatus,
        syncError: trfSyncStatus === 'synced' ? undefined : res.syncError,
        linkedTransferNumbers: trfNos,
        transferSyncStatus: trfSyncStatus,
        transferSyncError: trfSyncStatus === 'synced' ? undefined : res.syncError,
      });

      if (trfSyncStatus === 'synced') {
        onNotify(
          'success',
          `Created ${trfNos.join(', ')} for ${issueNumber}. Approve, dispatch, and receive the transfer(s) to update stock availability.`,
        );
      } else {
        onNotify(
          'error',
          `Created ${trfNos.join(', ')} in database; "${INTER_PROJECT_TRANSFERS_SHEET_NAME}" sync pending/failed.`,
        );
      }
      setDonorModalTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setCreatingFulfilTransfers(false);
    }
  };

  const executeManualPost = async (
    validLines: Array<{
      itemId: string;
      variantId?: string;
      requiredQuantity: number;
      issuedQuantity: number;
      transferAllocations?: Array<{
        sourceProjectId: string;
        sourceLocationId?: string;
        sourceLocationName?: string;
        transferQuantity: number;
      }>;
    }>,
    confirmDispatchNow: boolean,
    clientRequestId: string,
  ): Promise<boolean> => {
    setSaving(true);
    setPostingPreviewError(null);
    try {
      const res = await apiRequest<{
        entries?: OutwardStockEntry[];
        requisitionNo?: string;
        databaseSaved?: boolean;
        sheetSynced?: boolean;
        syncStatus?: SheetSyncStatus;
        syncError?: string;
        createdTransfers?: InterProjectTransferEntry[];
        transferNumbers?: string[];
        transferSheetSynced?: boolean;
        transferSyncStatus?: SheetSyncStatus;
        transferSyncError?: string;
      }>('/api/outwards', {
        method: 'POST',
        body: JSON.stringify({
          requisitionNo,
          requisitionDate,
          projectId,
          locationId,
          employeeId,
          dispatchDate,
          confirmDispatchNow,
          clientRequestId,
          remarks,
          lines: validLines,
        }),
      });
      const created = Array.isArray(res.entries) ? res.entries : [];
      const createdTrfNumbers = Array.isArray(res.transferNumbers) ? res.transferNumbers : [];
      const primaryIssueNumber = created.length > 0 ? created[0].issueNumber : undefined;
      const issueRef =
        created.length > 0
          ? created.map((e) => e.issueNumber).join(', ')
          : res.requisitionNo || requisitionNo.trim() || 'Outward Issue';
      const isPosted =
        created.length > 0 ? created[0].dispatchStatus === 'Dispatched' : confirmDispatchNow;
      const lineCount = created.length > 0 ? created.length : validLines.length;
      const totalIssuedQty =
        created.length > 0
          ? created.reduce((sum, e) => sum + e.issuedQuantity, 0)
          : validLines.reduce((sum, l) => sum + l.issuedQuantity, 0);
      const projLabel = formatProjectLabel(projectId, projectMap.get(projectId)?.projectName);
      const empLabel = employeeMap.get(employeeId)?.employeeName || employeeId;
      const syncStatus = resolveSyncStatus(res);
      const syncLabel = formatOutwardSyncStatusLabel(syncStatus);
      const trfSyncStatus =
        createdTrfNumbers.length > 0
          ? resolveSyncStatus({
              sheetSynced: res.transferSheetSynced,
              syncStatus: res.transferSyncStatus,
            })
          : undefined;

      setFlashConfirmation({
        id: Date.now(),
        title: isPosted
          ? 'Material Issue Posted & Stock Balance Updated'
          : createdTrfNumbers.length > 0
            ? `Outward Draft Saved & ${createdTrfNumbers.length} Transfer${createdTrfNumbers.length === 1 ? '' : 's'} Posted`
            : 'Material Issue Draft Saved',
        issueNumber: issueRef,
        primaryIssueNumber,
        projectName: projLabel,
        employeeName: empLabel,
        itemLineCount: lineCount,
        totalIssuedQuantity: totalIssuedQty,
        workflowStatusLabel: isPosted ? 'Posted' : 'Draft',
        databaseSaveStatus: 'Saved to Database',
        syncStatus,
        syncError: syncStatus === 'synced' ? undefined : res.syncError,
        retryIssueNumber: created.length === 1 ? created[0].issueNumber : undefined,
        linkedTransferNumbers: createdTrfNumbers.length > 0 ? createdTrfNumbers : undefined,
        transferSyncStatus: trfSyncStatus,
        transferSyncError: trfSyncStatus === 'synced' ? undefined : res.transferSyncError,
      });

      if (syncStatus === 'synced' && (!trfSyncStatus || trfSyncStatus === 'synced')) {
        setSyncWarning(null);
        onNotify(
          'success',
          `${isPosted ? 'Posted' : 'Saved'} ${issueRef}${createdTrfNumbers.length > 0 ? ` with transfer(s) ${createdTrfNumbers.join(', ')}` : ''} for ${projLabel}. Google Sheets: ${syncLabel}.`,
        );
      } else {
        setSyncWarning(null);
        onNotify(
          'error',
          `Saved ${issueRef}${createdTrfNumbers.length > 0 ? ` and ${createdTrfNumbers.length} transfer(s)` : ''} to database; Google Sheets sync failed or pending.`,
        );
      }

      setRequisitionNo('');
      setRemarks('');
      setLines([createEmptyOutwardLine()]);
      setShowOtherVariantsByLine({});
      await onRefresh();
      return true;
    } catch (err) {
      const msg = (err as Error).message;
      setPostingPreviewError(msg);
      onNotify('error', msg);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleManualSubmit = async (confirmDispatchNow: boolean) => {
    if (!locationId) {
      setLocationError(LOCATION_REQUIRED_MESSAGE);
      onNotify('error', LOCATION_REQUIRED_MESSAGE);
      return;
    }
    setLocationError('');
    if (!projectId || !employeeId) {
      onNotify('error', 'Select Project and Employee.');
      return;
    }
    const populated = lines.filter((l) => l.itemId && Number(l.requiredQuantity) > 0);
    if (populated.length === 0) {
      onNotify('error', 'Add at least one item with Required Quantity > 0.');
      return;
    }
    for (const l of populated) {
      const item = db.items.find((i) => i.itemId === l.itemId);
      if (item?.variantTracking === 'Yes' && !l.variantId) {
        onNotify(
          'error',
          `Select a Variant for "${item.itemName}" because Variant Tracking is enabled.`,
        );
        return;
      }
    }
    if (confirmDispatchNow && cannotDirectDispatch) {
      onNotify(
        'error',
        'Insufficient available stock — negative stock is not allowed. Save as a Draft first or transfer stock in before posting.',
      );
      return;
    }
    const validLines = populated.map((l) => ({
      itemId: l.itemId,
      variantId: l.variantId || undefined,
      requiredQuantity: Number(l.requiredQuantity),
      issuedQuantity: Number(l.issuedQuantity) || 0,
      transferAllocations:
        l.transferAllocations.length > 0
          ? l.transferAllocations.map((a) => ({
              sourceProjectId: a.sourceProjectId,
              sourceLocationId: a.sourceLocationId || undefined,
              sourceLocationName: a.sourceLocationName || undefined,
              transferQuantity: a.transferQuantity,
            }))
          : undefined,
    }));

    const clientRequestId = makeClientRequestId('ISS');
    if (!confirmDispatchNow) {
      await executeManualPost(validLines, false, clientRequestId);
      return;
    }

    const previewLines = populated.map((l) => {
      const item = itemMap.get(l.itemId);
      const variantObj = l.variantId ? variantMap.get(l.variantId) : undefined;
      const avail = getLocationAvailable(projectId, locationId, l.itemId, l.variantId);
      return {
        itemName: item?.itemName || l.itemId,
        itemCode: item?.itemCode,
        categoryName: item?.categoryName,
        variantSku: variantObj?.variantSku,
        variantLabel: variantObj ? getVariantDisplayLabel(variantObj) : undefined,
        availableStock: avail,
        requiredQuantity: Number(l.requiredQuantity) || 0,
        issuedQuantity: Number(l.issuedQuantity) || 0,
        unit: item?.unit || 'Nos',
      };
    });

    const projObj = projectMap.get(projectId);
    const empObj = employeeMap.get(employeeId);
    const locObj = locationIndex.byId.get(locationId);
    pendingPostActionRef.current = { kind: 'manual', clientRequestId, validLines };
    setPostingPreviewError(null);
    setPostingPreview({
      mode: 'outward',
      clientRequestId,
      title: 'Material Issue Slip',
      issueNumbersLabel:
        previewLines.length > 1
          ? `Auto-assigned on submit (${previewLines.length} lines)`
          : 'Auto-assigned on submit',
      requisitionNo: requisitionNo.trim() || 'Auto-assigned on submit',
      requisitionDate,
      projectId,
      projectName: projObj?.projectName || projectId,
      employeeName: empObj?.employeeName || employeeId,
      employeeId,
      receivingLocation: locObj ? formatLocationLabel(locObj) : locationId,
      dispatchDate,
      remarks: remarks.trim(),
      postedByName: currentUser?.userName || 'Operator',
      postedByEmail: currentUser?.email || '',
      postingDateTime: formatPostingTimestampNow(),
      lines: previewLines,
    });
  };

  const handleDispatchPdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setExtracting(true);
    try {
      const files = await Promise.all(
        Array.from(fileList).map(async (f) => ({
          fileName: f.name,
          base64Pdf: await fileToBase64(f),
        })),
      );
      const res = await apiRequest<{ documents: ExtractedDispatchDocument[] }>(
        '/api/extract/dispatch',
        {
          method: 'POST',
          body: JSON.stringify({ files }),
        },
      );
      setExtractedDocs((prev) => [...res.documents, ...prev]);
      onNotify(
        'success',
        `Extracted ${res.documents.length} Material Dispatch PDF(s). Verify stock & issued quantities before posting.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setExtracting(false);
      e.target.value = '';
    }
  };

  const executeExtractedDispatchPost = async (
    docIdx: number,
    doc: ExtractedDispatchDocument,
    docKey: string,
    docLocationId: string,
    validLines: ExtractedDispatchDocument['items'],
    confirmDispatchNow: boolean,
    clientRequestId: string,
  ): Promise<boolean> => {
    setSaving(true);
    setPostingPreviewError(null);
    try {
      const res = await apiRequest<{
        entries?: OutwardStockEntry[];
        requisitionNo?: string;
        databaseSaved?: boolean;
        sheetSynced?: boolean;
        syncStatus?: SheetSyncStatus;
        syncError?: string;
      }>('/api/outwards', {
        method: 'POST',
        body: JSON.stringify({
          requisitionNo: doc.requisitionNo,
          requisitionDate: doc.requisitionDate || new Date().toISOString().slice(0, 10),
          projectId: doc.matchedProjectId,
          locationId: docLocationId,
          employeeId: doc.matchedEmployeeId,
          dispatchDate: doc.dispatchDate || new Date().toISOString().slice(0, 10),
          receivedDate: doc.receivedDate,
          documentLink: doc.storedFileUrl,
          confirmDispatchNow,
          clientRequestId,
          remarks: `From Dispatch PDF (${doc.fileName})${
            doc.supervisor ? ` · Supervisor: ${doc.supervisor}` : ''
          }`,
          lines: validLines.map((it) => ({
            itemId: it.matchedItemId,
            variantId: it.matchedVariantId || undefined,
            requiredQuantity: it.requiredQuantity,
            issuedQuantity: it.issuedQuantity,
          })),
        }),
      });
      const created = Array.isArray(res.entries) ? res.entries : [];
      const issueRef =
        created.length > 0
          ? created.map((e) => e.issueNumber).join(', ')
          : res.requisitionNo || doc.requisitionNo || 'Dispatch';
      const isPosted =
        created.length > 0 ? created[0].dispatchStatus === 'Dispatched' : confirmDispatchNow;
      const lineCount = created.length > 0 ? created.length : validLines.length;
      const totalIssuedQty =
        created.length > 0
          ? created.reduce((sum, e) => sum + e.issuedQuantity, 0)
          : validLines.reduce((sum, it) => sum + it.issuedQuantity, 0);
      const projLabel = formatProjectLabel(
        doc.matchedProjectId,
        projectMap.get(doc.matchedProjectId)?.projectName || doc.projectName,
      );
      const empLabel = employeeMap.get(doc.matchedEmployeeId)?.employeeName || doc.employeeName;
      const syncStatus = resolveSyncStatus(res);
      const syncLabel = formatOutwardSyncStatusLabel(syncStatus);

      setFlashConfirmation({
        id: Date.now(),
        title: isPosted
          ? 'Dispatch PDF Posted & Stock Balance Updated'
          : 'Dispatch PDF Draft Saved',
        issueNumber: issueRef,
        projectName: projLabel,
        employeeName: empLabel,
        itemLineCount: lineCount,
        totalIssuedQuantity: totalIssuedQty,
        workflowStatusLabel: isPosted ? 'Posted' : 'Draft',
        databaseSaveStatus: 'Saved to Database',
        syncStatus,
        syncError: syncStatus === 'synced' ? undefined : res.syncError,
        retryIssueNumber: created.length === 1 ? created[0].issueNumber : undefined,
      });

      if (syncStatus === 'synced') {
        setSyncWarning(null);
        onNotify(
          'success',
          `${isPosted ? 'Posted' : 'Saved'} ${issueRef} (${totalIssuedQty} issued qty). Google Sheets: ${syncLabel}.`,
        );
      } else {
        setSyncWarning(null);
        onNotify(
          'error',
          `Saved ${issueRef} to database; "${OUTWARDS_STOCK_SHEET_NAME}" sync failed. See Retry Sync below.`,
        );
      }

      setExtractedDocs((prev) => prev.filter((_, i) => i !== docIdx));
      setDispatchLocationByDoc((prev) => {
        const next = { ...prev };
        delete next[docKey];
        return next;
      });
      await onRefresh();
      return true;
    } catch (err) {
      const msg = (err as Error).message;
      setPostingPreviewError(msg);
      onNotify('error', msg);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handlePostExtractedDispatch = async (docIdx: number, confirmDispatchNow: boolean) => {
    const doc = extractedDocs[docIdx];
    const docKey = getDispatchDocKey(doc);
    const docLocationId = dispatchLocationByDoc[docKey] || '';
    if (!docLocationId) {
      setDispatchLocationErrorByDoc((prev) => ({ ...prev, [docKey]: LOCATION_REQUIRED_MESSAGE }));
      onNotify('error', LOCATION_REQUIRED_MESSAGE);
      return;
    }
    setDispatchLocationErrorByDoc((prev) => {
      const next = { ...prev };
      delete next[docKey];
      return next;
    });
    if (!doc.matchedProjectId || !doc.matchedEmployeeId) {
      onNotify('error', 'Select Matched Project and Employee before saving.');
      return;
    }
    const validLines = doc.items.filter((it) => it.matchedItemId && it.requiredQuantity > 0);
    if (validLines.length === 0) {
      onNotify('error', 'Map at least one item to Item Master.');
      return;
    }

    for (const it of validLines) {
      const item = db.items.find((i) => i.itemId === it.matchedItemId);
      if (item?.variantTracking === 'Yes' && !it.matchedVariantId) {
        onNotify('error', `Select a Variant for "${item.itemName}" before saving dispatch.`);
        return;
      }
      if (confirmDispatchNow) {
        const locAvail = getLocationAvailable(
          doc.matchedProjectId,
          docLocationId,
          it.matchedItemId,
          it.matchedVariantId,
        );
        const qtyToIssue = Number(it.issuedQuantity) || 0;
        if (qtyToIssue > locAvail + 1e-6) {
          const locName = locationIndex.byId.get(docLocationId)?.locationName || 'selected location';
          onNotify(
            'error',
            `Insufficient stock for "${item?.itemName || it.itemName}" at ${locName} (available: ${locAvail}, issued: ${qtyToIssue}). Save as Draft instead.`,
          );
          return;
        }
      }
    }

    const clientRequestId = makeClientRequestId('ISS');
    if (!confirmDispatchNow) {
      await executeExtractedDispatchPost(docIdx, doc, docKey, docLocationId, validLines, false, clientRequestId);
      return;
    }

    const projObj = projectMap.get(doc.matchedProjectId);
    const empObj = employeeMap.get(doc.matchedEmployeeId);
    const locObj = locationIndex.byId.get(docLocationId);
    pendingPostActionRef.current = {
      kind: 'pdf',
      clientRequestId,
      docIdx,
      doc,
      docKey,
      docLocationId,
      validLines,
    };
    setPostingPreviewError(null);
    setPostingPreview({
      mode: 'outward',
      clientRequestId,
      title: 'Material Issue Slip',
      issueNumbersLabel:
        validLines.length > 1
          ? `Auto-assigned on submit (${validLines.length} lines)`
          : 'Auto-assigned on submit',
      requisitionNo: doc.requisitionNo || 'Auto-assigned on submit',
      requisitionDate: doc.requisitionDate || new Date().toISOString().slice(0, 10),
      projectId: doc.matchedProjectId,
      projectName: projObj?.projectName || doc.projectName || doc.matchedProjectId,
      employeeName: empObj?.employeeName || doc.employeeName || doc.matchedEmployeeId,
      employeeId: doc.matchedEmployeeId,
      receivingLocation: locObj ? formatLocationLabel(locObj) : docLocationId,
      dispatchDate: doc.dispatchDate || new Date().toISOString().slice(0, 10),
      remarks: `From Dispatch PDF (${doc.fileName})${doc.supervisor ? ` · Supervisor: ${doc.supervisor}` : ''}`,
      postedByName: currentUser?.userName || 'Operator',
      postedByEmail: currentUser?.email || '',
      postingDateTime: formatPostingTimestampNow(),
      lines: validLines.map((it) => {
        const item = itemMap.get(it.matchedItemId);
        const variantObj = it.matchedVariantId ? variantMap.get(it.matchedVariantId) : undefined;
        return {
          itemName: item?.itemName || it.itemName,
          itemCode: item?.itemCode,
          categoryName: item?.categoryName,
          variantSku: variantObj?.variantSku,
          variantLabel: variantObj ? getVariantDisplayLabel(variantObj) : undefined,
          availableStock: getLocationAvailable(
            doc.matchedProjectId,
            docLocationId,
            it.matchedItemId,
            it.matchedVariantId,
          ),
          requiredQuantity: Number(it.requiredQuantity) || 0,
          issuedQuantity: Number(it.issuedQuantity) || 0,
          unit: item?.unit || it.unit || 'Nos',
        };
      }),
    });
  };

  const handleOutwardAction = async (
    issueNumber: string,
    action: 'post' | 'cancel',
    clientRequestId?: string,
  ): Promise<boolean> => {
    if (action === 'post') {
      const targetRow = db.outwardsStock.find((o) => o.issueNumber === issueNumber);
      if (targetRow && resolveEntryLocation(targetRow, locationIndex).isUnspecified) {
        onNotify('error', LOCATION_REQUIRED_MESSAGE);
        openEditModal(targetRow);
        return false;
      }
      setSaving(true);
      setPostingPreviewError(null);
    }
    try {
      const updated = await apiRequest<
        OutwardStockEntry & {
          databaseSaved?: boolean;
          sheetSynced?: boolean;
          syncStatus?: SheetSyncStatus;
          syncError?: string;
        }
      >(`/api/outwards/${encodeURIComponent(issueNumber)}/action`, {
        method: 'PUT',
        body: JSON.stringify({
          action,
          ...(clientRequestId ? { clientRequestId } : {}),
        }),
      });
      const actionTitleMap = {
        post: 'Material Issue Posted & Stock Balance Updated',
        cancel: 'Material Issue Cancelled',
      };
      const statusLabelMap = {
        post: 'Posted',
        cancel: 'Cancelled',
      };
      const resolvedIssue = updated.issueNumber || issueNumber;
      const projLabel = formatProjectLabel(
        updated.projectId,
        (updated.projectId && projectMap.get(updated.projectId)?.projectName) ||
          updated.projectName,
      );
      const empLabel =
        (updated.employeeId && employeeMap.get(updated.employeeId)?.employeeName) ||
        updated.employeeName ||
        '';
      const syncStatus = resolveSyncStatus(updated);
      const syncLabel = formatOutwardSyncStatusLabel(syncStatus);

      setFlashConfirmation({
        id: Date.now(),
        title: actionTitleMap[action],
        issueNumber: resolvedIssue,
        projectName: projLabel,
        employeeName: empLabel,
        itemLineCount: 1,
        totalIssuedQuantity: Number(updated.issuedQuantity) || 0,
        workflowStatusLabel: statusLabelMap[action],
        databaseSaveStatus: 'Saved to Database',
        syncStatus,
        syncError: syncStatus === 'synced' ? undefined : updated.syncError,
        retryIssueNumber: resolvedIssue,
      });

      if (syncStatus === 'synced') {
        setSyncWarning(null);
        onNotify(
          'success',
          `Issue ${resolvedIssue} marked as ${statusLabelMap[action]}. Google Sheets: ${syncLabel}.`,
        );
      } else {
        setSyncWarning(null);
        onNotify(
          'error',
          `Issue ${resolvedIssue} updated in database (${statusLabelMap[action]}); Google Sheets sync failed. See Retry Sync below.`,
        );
      }
      await onRefresh();
      return true;
    } catch (err) {
      const msg = (err as Error).message;
      if (action === 'post') setPostingPreviewError(msg);
      onNotify('error', msg);
      return false;
    } finally {
      if (action === 'post') setSaving(false);
    }
  };

  const openRowPostingPreview = (row: OutwardStockEntry) => {
    const rowLoc = resolveEntryLocation(row, locationIndex);
    if (rowLoc.isUnspecified) {
      onNotify('error', LOCATION_REQUIRED_MESSAGE);
      openEditModal(row);
      return;
    }
    const avail = getLocationAvailable(
      row.projectId,
      rowLoc.locationId || rowLoc.locationName,
      row.itemId,
      row.variantId || '',
      false,
    );
    const linkedItem = itemMap.get(row.itemId);
    const variantObj = row.variantId ? variantMap.get(row.variantId) : undefined;
    const clientRequestId = makeClientRequestId('ISS-POST');
    pendingPostActionRef.current = {
      kind: 'row',
      clientRequestId,
      issueNumber: row.issueNumber,
    };
    setPostingPreviewError(null);
    setPostingPreview({
      mode: 'outward',
      clientRequestId,
      title: 'Material Issue Slip',
      issueNumbersLabel: row.issueNumber,
      requisitionNo: row.requisitionNo || '—',
      requisitionDate: row.requisitionDate || '—',
      projectId: row.projectId,
      projectName: projectMap.get(row.projectId)?.projectName || row.projectName || row.projectId,
      employeeName: employeeMap.get(row.employeeId)?.employeeName || row.employeeName || row.employeeId,
      employeeId: row.employeeId,
      receivingLocation: rowLoc.locationName,
      dispatchDate: row.dispatchDate || new Date().toISOString().slice(0, 10),
      remarks: row.remarks || '',
      postedByName: currentUser?.userName || 'Operator',
      postedByEmail: currentUser?.email || '',
      postingDateTime: formatPostingTimestampNow(),
      lines: [
        {
          issueNumber: row.issueNumber,
          itemName: linkedItem?.itemName || row.itemName,
          itemCode: linkedItem?.itemCode || row.itemCode,
          categoryName: linkedItem?.categoryName || row.categoryName,
          variantSku: variantObj?.variantSku || row.variantSku,
          variantLabel: variantObj ? getVariantDisplayLabel(variantObj) : undefined,
          availableStock: avail,
          requiredQuantity: Number(row.requiredQuantity) || 0,
          issuedQuantity: Number(row.issuedQuantity) || 0,
          unit: linkedItem?.unit || row.unit || 'Nos',
        },
      ],
    });
  };

  const handleConfirmPostingPreview = async () => {
    const pending = pendingPostActionRef.current;
    if (!pending) return;
    let ok = false;
    if (pending.kind === 'manual') {
      ok = await executeManualPost(pending.validLines, true, pending.clientRequestId);
    } else if (pending.kind === 'pdf') {
      ok = await executeExtractedDispatchPost(
        pending.docIdx,
        pending.doc,
        pending.docKey,
        pending.docLocationId,
        pending.validLines,
        true,
        pending.clientRequestId,
      );
    } else {
      ok = await handleOutwardAction(pending.issueNumber, 'post', pending.clientRequestId);
    }
    if (ok) {
      pendingPostActionRef.current = null;
      setPostingPreview(null);
      setPostingPreviewError(null);
    }
  };

  const openEditModal = (row: OutwardStockEntry) => {
    setEditingRow(row);
    setEditLocationError('');
    setEditForm({
      requisitionNo: row.requisitionNo || '',
      requisitionDate: row.requisitionDate || '',
      locationId: row.locationId || '',
      requiredQuantity: String(row.requiredQuantity ?? ''),
      issuedQuantity: String(row.issuedQuantity ?? ''),
      dispatchDate: row.dispatchDate || '',
      receivedDate: row.receivedDate || '',
      remarks: row.remarks || '',
    });
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    const isFinalized =
      editingRow.dispatchStatus === 'Dispatched' || editingRow.dispatchStatus === 'Cancelled';
    const isMissingHistoricalLoc = resolveEntryLocation(editingRow, locationIndex).isUnspecified;
    const canFixFinalizedMissingLoc = isFinalized && isMissingHistoricalLoc && isAdmin;

    if (!isFinalized || canFixFinalizedMissingLoc) {
      if (!editForm.locationId) {
        setEditLocationError(LOCATION_REQUIRED_MESSAGE);
        onNotify('error', LOCATION_REQUIRED_MESSAGE);
        return;
      }
      setEditLocationError('');
    }

    const payload = isFinalized
      ? {
          ...(canFixFinalizedMissingLoc ? { locationId: editForm.locationId } : {}),
          receivedDate: editForm.receivedDate.trim(),
          remarks: editForm.remarks,
        }
      : {
          requisitionNo: editForm.requisitionNo.trim(),
          requisitionDate: editForm.requisitionDate.trim(),
          locationId: editForm.locationId,
          requiredQuantity: Number(editForm.requiredQuantity),
          issuedQuantity: Number(editForm.issuedQuantity),
          dispatchDate: editForm.dispatchDate.trim(),
          receivedDate: editForm.receivedDate.trim(),
          remarks: editForm.remarks,
        };

    setSavingEdit(true);
    try {
      const updated = await apiRequest<
        OutwardStockEntry & {
          databaseSaved?: boolean;
          sheetSynced?: boolean;
          syncStatus?: SheetSyncStatus;
          syncError?: string;
        }
      >(`/api/outwards/${encodeURIComponent(editingRow.issueNumber)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      const resolvedIssue = updated.issueNumber || editingRow.issueNumber;
      const projLabel = formatProjectLabel(
        updated.projectId || editingRow.projectId,
        projectMap.get(updated.projectId || editingRow.projectId)?.projectName ||
          updated.projectName ||
          editingRow.projectName,
      );
      const empLabel =
        employeeMap.get(updated.employeeId || editingRow.employeeId)?.employeeName ||
        updated.employeeName ||
        editingRow.employeeName;
      const syncStatus = resolveSyncStatus(updated);
      const syncLabel = formatOutwardSyncStatusLabel(syncStatus);
      const workflowStatusLabel = formatOutwardDisplayStatus(updated);

      setFlashConfirmation({
        id: Date.now(),
        title: 'Outward Stock Record Updated',
        issueNumber: resolvedIssue,
        projectName: projLabel,
        employeeName: empLabel,
        itemLineCount: 1,
        totalIssuedQuantity: Number(updated.issuedQuantity) || 0,
        workflowStatusLabel,
        databaseSaveStatus: 'Saved to Database',
        syncStatus,
        syncError: syncStatus === 'synced' ? undefined : updated.syncError,
        retryIssueNumber: resolvedIssue,
      });

      if (syncStatus === 'synced') {
        setSyncWarning(null);
        onNotify('success', `Updated ${resolvedIssue}. Google Sheets: ${syncLabel}.`);
      } else {
        setSyncWarning(null);
        onNotify(
          'error',
          `Updated ${resolvedIssue} in database; Google Sheets sync failed. See Retry Sync below.`,
        );
      }
      setEditingRow(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRetrySync = async (issueNumber?: string) => {
    const key = issueNumber || 'ALL';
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
        errors?: Array<{ issueNumber: string; error: string }>;
      }>('/api/outwards/sync-retry', {
        method: 'POST',
        body: JSON.stringify(issueNumber ? { issueNumber } : {}),
      });
      await onRefresh();
      const syncedCount = res.syncedCount ?? (res.sheetSynced ? 1 : 0);
      const failedCount = res.failedCount ?? 0;
      const errMsg = res.syncError || res.errors?.[0]?.error;

      if (res.sheetSynced === true && failedCount === 0) {
        setSyncWarning(null);
        setFlashConfirmation((cur) =>
          cur && (!issueNumber || cur.retryIssueNumber === issueNumber || cur.issueNumber.includes(issueNumber))
            ? { ...cur, syncStatus: 'synced', syncError: undefined }
            : cur,
        );
        onNotify(
          'success',
          issueNumber
            ? `${issueNumber} synced to "${OUTWARDS_STOCK_SHEET_NAME}" (Synced Successfully).`
            : `Synced ${syncedCount} pending/failed outward row(s) to "${OUTWARDS_STOCK_SHEET_NAME}".`,
        );
      } else {
        const nextStatus: SheetSyncStatus = res.syncStatus === 'pending' ? 'pending' : 'failed';
        setSyncWarning(errMsg || 'Google Sheets sync retry did not complete.');
        setFlashConfirmation((cur) =>
          cur && (!issueNumber || cur.retryIssueNumber === issueNumber || cur.issueNumber.includes(issueNumber))
            ? { ...cur, syncStatus: nextStatus, syncError: errMsg }
            : cur,
        );
        onNotify(
          'error',
          `Google Sheets sync retry failed (${failedCount || 1} remaining).${errMsg ? ` ${errMsg}` : ' Records remain safely saved in the database.'}`,
        );
      }
    } catch (err) {
      const msg = (err as Error).message;
      setSyncWarning(msg);
      onNotify('error', `Sync retry failed: ${msg}`);
    } finally {
      setRetryingSyncKey(null);
    }
  };

  const syncCounts = useMemo(() => {
    let synced = 0;
    let pending = 0;
    let failed = 0;
    for (const row of db.outwardsStock) {
      const st = normalizeOutwardSyncStatus(row);
      if (st === 'synced') synced += 1;
      else if (st === 'failed') failed += 1;
      else pending += 1;
    }
    return { synced, pending, failed, unsynced: pending + failed };
  }, [db.outwardsStock]);

  const registerCounts = useMemo(() => {
    let draft = 0;
    let posted = 0;
    for (const row of db.outwardsStock) {
      const display = formatOutwardDisplayStatus(row);
      if (display === 'Posted') posted += 1;
      else if (display === 'Draft') draft += 1;
    }
    return { draft, posted };
  }, [db.outwardsStock]);

  const handleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'entryTimestamp' || field === 'requisitionDate' || field === 'dispatchDate' ? 'desc' : 'asc');
    }
  };

  const filteredSortedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = db.outwardsStock.filter((row) => {
      const display = formatOutwardDisplayStatus(row);
      if (statusFilter === 'posted') {
        if (display !== 'Posted') return false;
      } else if (statusFilter === 'draft') {
        if (display !== 'Draft') return false;
      } else if (statusFilter === 'cancelled') {
        if (display !== 'Cancelled') return false;
      } else if (statusFilter === 'unsynced') {
        if (normalizeOutwardSyncStatus(row) === 'synced') return false;
      }

      if (locationFilter && !matchesLocationFilter(row, locationFilter, locationIndex)) {
        return false;
      }

      if (!q) return true;
      const linkedProj = projectMap.get(row.projectId)?.projectName || row.projectName || '';
      const linkedEmp = employeeMap.get(row.employeeId)?.employeeName || row.employeeName || '';
      const linkedItem = itemMap.get(row.itemId);
      const linkedLoc = resolveEntryLocation(row, locationIndex).locationName;
      const haystack = [
        row.issueNumber,
        row.requisitionNo,
        row.requisitionDate,
        row.projectId,
        linkedProj,
        linkedLoc,
        row.employeeId,
        linkedEmp,
        linkedItem?.itemCode || row.itemCode,
        linkedItem?.itemName || row.itemName,
        linkedItem?.categoryName || row.categoryName,
        row.variantSku,
        row.enteredBy,
        row.approvedBy,
        row.remarks,
        formatApprovalStatusLabel(row.approvalStatus),
        row.dispatchStatus,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    const compareStr = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'issueNumber':
          cmp = compareStr(a.issueNumber || '', b.issueNumber || '');
          break;
        case 'requisitionNo':
          cmp = compareStr(a.requisitionNo || '', b.requisitionNo || '');
          break;
        case 'requisitionDate':
          cmp = compareStr(a.requisitionDate || '', b.requisitionDate || '');
          break;
        case 'projectName':
          cmp = compareStr(
            formatProjectLabel(a.projectId, projectMap.get(a.projectId)?.projectName || a.projectName),
            formatProjectLabel(b.projectId, projectMap.get(b.projectId)?.projectName || b.projectName),
          );
          break;
        case 'employeeName':
          cmp = compareStr(
            employeeMap.get(a.employeeId)?.employeeName || a.employeeName || '',
            employeeMap.get(b.employeeId)?.employeeName || b.employeeName || '',
          );
          break;
        case 'itemName':
          cmp = compareStr(
            itemMap.get(a.itemId)?.itemName || a.itemName || '',
            itemMap.get(b.itemId)?.itemName || b.itemName || '',
          );
          break;
        case 'categoryName':
          cmp = compareStr(
            itemMap.get(a.itemId)?.categoryName || a.categoryName || '',
            itemMap.get(b.itemId)?.categoryName || b.categoryName || '',
          );
          break;
        case 'requiredQuantity':
          cmp = (Number(a.requiredQuantity) || 0) - (Number(b.requiredQuantity) || 0);
          break;
        case 'issuedQuantity':
          cmp = (Number(a.issuedQuantity) || 0) - (Number(b.issuedQuantity) || 0);
          break;
        case 'dispatchDate':
          cmp = compareStr(a.dispatchDate || '', b.dispatchDate || '');
          break;
        case 'approvalStatus':
          cmp = compareStr(formatApprovalStatusLabel(a.approvalStatus), formatApprovalStatusLabel(b.approvalStatus));
          break;
        case 'dispatchStatus':
          cmp = compareStr(a.dispatchStatus || '', b.dispatchStatus || '');
          break;
        case 'enteredBy':
          cmp = compareStr(a.enteredBy || '', b.enteredBy || '');
          break;
        case 'sheetSyncStatus':
          cmp = compareStr(normalizeOutwardSyncStatus(a), normalizeOutwardSyncStatus(b));
          break;
        case 'entryTimestamp':
        default:
          cmp = compareStr(a.entryTimestamp || a.issueNumber || '', b.entryTimestamp || b.issueNumber || '');
          break;
      }
      if (cmp !== 0) return cmp * dir;
      return compareStr(a.issueNumber || '', b.issueNumber || '') * dir;
    });
  }, [db.outwardsStock, searchQuery, statusFilter, locationFilter, locationIndex, sortField, sortDir, projectMap, employeeMap, itemMap]);

  const handleSyncOutwardsSheet = async (explicitGoogleToken?: string) => {
    setSyncingSheet(true);
    let pushedCount = 0;
    let pushFailedCount = 0;
    let pushErrorMsg = '';
    try {
      // 1. Push any pending/failed local database transactions back to Google Sheets first
      if (canCreate && syncCounts.unsynced > 0) {
        try {
          const pushRes = await apiRequest<{
            syncedCount?: number;
            failedCount?: number;
            sheetSynced?: boolean;
            syncError?: string;
          }>('/api/outwards/sync-retry', {
            method: 'POST',
            body: JSON.stringify({}),
          });
          pushedCount = pushRes.syncedCount || 0;
          pushFailedCount = pushRes.failedCount || 0;
          pushErrorMsg = pushRes.syncError || '';
        } catch (pushErr) {
          pushFailedCount = syncCounts.unsynced;
          pushErrorMsg = (pushErr as Error).message;
        }
      }

      // 2. Pull latest "Outwards Stock" sheet rows and safely merge without overwriting unsynced/newer local rows
      const res = await apiRequest<{
        ok?: boolean;
        sheetName?: string;
        counts?: { outwardsStock: number };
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
      const countText =
        res.counts?.outwardsStock !== undefined
          ? `${res.counts.outwardsStock} Outwards Stock ${res.counts.outwardsStock === 1 ? 'row' : 'rows'}`
          : 'latest rows';

      if (pushFailedCount > 0) {
        setSyncWarning(
          `${pushFailedCount} local outward row(s) could not be pushed to "${OUTWARDS_STOCK_SHEET_NAME}" and were preserved safely in the database.${pushErrorMsg ? ` ${pushErrorMsg}` : ''}`,
        );
        onNotify(
          'error',
          `Pulled latest sheet (${countText}), but ${pushFailedCount} local outward row(s) failed to push to Google Sheets and remain saved locally.`,
        );
      } else {
        setSyncWarning(null);
        const pushNote = pushedCount > 0 ? `Pushed ${pushedCount} local row(s) and refreshed ` : 'Synced ';
        onNotify('success', `${pushNote}"${OUTWARDS_STOCK_SHEET_NAME}" (${countText}).`);
      }
    } catch (err) {
      if (
        !explicitGoogleToken &&
        err instanceof ApiError &&
        (err.code === 'GOOGLE_AUTH_REQUIRED' || err.code === 'GOOGLE_AUTH_EXPIRED')
      ) {
        try {
          const { accessToken } = await connectGoogleWorkspaceForSync();
          await handleSyncOutwardsSheet(accessToken);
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

  const linkedSpreadsheetId = db.settings.spreadsheetId || '';
  const hasOverStockLine =
    Boolean(projectId && locationId) &&
    lines.some((line) => {
      if (!line.itemId) return false;
      const targetRaw = line.issuedQuantity === '' ? line.requiredQuantity : line.issuedQuantity;
      if (targetRaw === '') return false;
      const targetNum = Number(targetRaw);
      if (!Number.isFinite(targetNum) || targetNum <= 0) return false;
      const item = db.items.find((i) => i.itemId === line.itemId);
      const variantOpts = getVariantOptionsForItem(line.itemId);
      const waitingVariant =
        (item?.variantTracking === 'Yes' || variantOpts.length > 0) && !line.variantId;
      if (waitingVariant) return false;
      return (
        targetNum >
        getLocationAvailable(
          projectId,
          locationId,
          line.itemId,
          line.variantId,
          false,
          effectiveAsOfDate,
        ) +
          1e-6
      );
    });

  const totalPlannedTransfers = lines.reduce((sum, l) => sum + l.transferAllocations.length, 0);
  const cannotDirectDispatch = hasOverStockLine || totalPlannedTransfers > 0;
  const selectedLocationName = locationIndex.byId.get(locationId)?.locationName || '';

  // Build resolved modal props for whichever row or existing outward issue opened SelectDonorStockModal
  const resolvedDonorModal = useMemo(() => {
    if (!donorModalTarget) return null;
    if (donorModalTarget.mode === 'plan') {
      const targetLine = lines.find((l) => l.id === donorModalTarget.lineId);
      if (!targetLine || !projectId || !locationId || !targetLine.itemId) return null;
      const item = itemMap.get(targetLine.itemId);
      if (!item) return null;
      const variant = targetLine.variantId ? variantMap.get(targetLine.variantId) : undefined;
      const avail = getLocationAvailable(
        projectId,
        locationId,
        targetLine.itemId,
        targetLine.variantId,
        false,
        effectiveAsOfDate,
      );
      const reqNum = Number(targetLine.requiredQuantity) || 0;
      const shortage = calculateLineShortage(avail, reqNum);
      const stagedByDonorKey = new Map<string, number>();
      for (const other of lines) {
        if (other.id === targetLine.id || !other.itemId) continue;
        for (const alloc of other.transferAllocations) {
          const key = buildDonorStockKey(
            alloc.sourceProjectId,
            other.itemId,
            other.variantId,
            alloc.sourceLocationId,
          );
          stagedByDonorKey.set(
            key,
            roundStockQty((stagedByDonorKey.get(key) || 0) + (Number(alloc.transferQuantity) || 0)),
          );
        }
      }
      const donors = findDonorProjectsForItem({
        destinationProjectId: projectId,
        destinationLocationId: locationId,
        locations: db.locations || [],
        itemId: targetLine.itemId,
        variantId: targetLine.variantId || '',
        projects: db.projects,
        openingStock: db.openingStock,
        inwardsStock: db.inwardsStock,
        outwardsStock: db.outwardsStock,
        interProjectTransfers: db.interProjectTransfers || [],
        stagedByDonorKey,
        asOfDate: effectiveAsOfDate,
      });
      return {
        mode: 'plan' as const,
        lineId: targetLine.id,
        destinationProjectId: projectId,
        destinationProjectName: projectMap.get(projectId)?.projectName || '',
        destinationLocationName: selectedLocationName,
        itemCode: item.itemCode,
        itemName: item.itemName,
        categoryName: item.categoryName,
        variantSku: variant?.variantSku,
        unit: item.unit,
        availableStock: avail,
        requiredQuantity: reqNum,
        shortageQuantity: shortage.shortageQty,
        alreadyIncomingQty: 0,
        donors,
        initialAllocations: targetLine.transferAllocations,
        lockedSourceProjectIds: undefined as ReadonlySet<string> | undefined,
      };
    }

    const issue = db.outwardsStock.find((o) => o.issueNumber === donorModalTarget.issueNumber);
    if (!issue) return null;
    const item = itemMap.get(issue.itemId);
    const variant = issue.variantId ? variantMap.get(issue.variantId) : undefined;
    const issueLoc = resolveEntryLocation(issue, locationIndex);
    const avail = getLocationAvailable(
      issue.projectId,
      issueLoc.isUnspecified ? '' : issueLoc.locationId || issueLoc.locationName,
      issue.itemId,
      issue.variantId || '',
      issueLoc.isUnspecified,
    );
    const transfers = db.interProjectTransfers || [];
    const summary = summarizeLinkedTransfersForIssue(issue, transfers, avail);
    const rawShortage = calculateLineShortage(
      avail,
      Math.max(issue.requiredQuantity, issue.issuedQuantity),
    ).shortageQty;
    const uncoveredShortage = roundStockQty(
      Math.max(0, rawShortage - summary.totalIncomingActiveQty),
    );
    const lockedSources = new Set<string>();
    const issueKey = issue.issueNumber.toLowerCase();
    for (const t of transfers) {
      if (
        ACTIVE_LINKED_TRANSFER_STATUSES.has(normalizeTransferStatus(t.status)) &&
        String(t.relatedIssueNumber || '').trim().toLowerCase() === issueKey &&
        t.itemId === issue.itemId &&
        String(t.variantId || '') === String(issue.variantId || '')
      ) {
        if (issueLoc.locationId) {
          const srcLoc = resolveEntryLocation(
            { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
            locationIndex,
          );
          lockedSources.add(`${t.sourceProjectId}::${srcLoc.key}`);
        } else {
          lockedSources.add(t.sourceProjectId);
        }
      }
    }
    const donors = findDonorProjectsForItem({
      destinationProjectId: issue.projectId,
      destinationLocationId: issueLoc.locationId || undefined,
      locations: db.locations || [],
      itemId: issue.itemId,
      variantId: issue.variantId || '',
      projects: db.projects,
      openingStock: db.openingStock,
      inwardsStock: db.inwardsStock,
      outwardsStock: db.outwardsStock,
      interProjectTransfers: transfers,
    });
    return {
      mode: 'create' as const,
      issueNumber: issue.issueNumber,
      destinationProjectId: issue.projectId,
      destinationProjectName: projectMap.get(issue.projectId)?.projectName || issue.projectName,
      destinationLocationName: issueLoc.isUnspecified ? '' : issueLoc.locationName,
      itemCode: item?.itemCode || issue.itemCode,
      itemName: item?.itemName || issue.itemName,
      categoryName: item?.categoryName || issue.categoryName,
      variantSku: variant?.variantSku || issue.variantSku,
      unit: item?.unit || issue.unit || 'Nos',
      availableStock: avail,
      requiredQuantity: issue.requiredQuantity,
      shortageQuantity: uncoveredShortage,
      alreadyIncomingQty: summary.totalIncomingActiveQty,
      donors,
      initialAllocations: [] as PlannedTransferAllocation[],
      lockedSourceProjectIds: lockedSources,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [donorModalTarget, lines, projectId, locationId, selectedLocationName, locationIndex, db, itemMap, variantMap, projectMap]);

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-[#0B2E59]">Outward Stock &amp; Material Issue</h1>
            <p className="text-xs text-slate-500">
              {activeSection === 'transfer'
                ? 'Move stock between projects and locations · Review Print Preview and Submit to post directly'
                : 'Review Print Preview and click Submit to post directly · Tracks project-wise available balance'}
            </p>
          </div>

          {activeSection === 'regular' && canCreate && (
            <div className="flex w-full flex-wrap gap-1 rounded-lg bg-slate-100 p-1 sm:w-auto sm:flex-nowrap">
              <button
                type="button"
                onClick={() => setMode('manual')}
                className={`flex-1 rounded-md px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap sm:flex-initial sm:px-3 sm:text-xs ${
                  mode === 'manual' ? 'bg-white text-[#0B2E59] font-semibold shadow-sm' : 'text-slate-600 hover:text-[#0B2E59]'
                }`}
              >
                Manual Material Issue
              </button>
              <button
                type="button"
                onClick={() => setMode('pdf')}
                className={`flex-1 rounded-md px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap sm:flex-initial sm:px-3 sm:text-xs ${
                  mode === 'pdf' ? 'bg-white text-[#0B2E59] font-semibold shadow-sm' : 'text-slate-600 hover:text-[#0B2E59]'
                }`}
              >
                Upload Dispatch PDF(s) (OCR)
              </button>
            </div>
          )}
        </div>

        {/* Two-option Module Switcher: Regular Material Issue vs Project Stock Transfer */}
        <div
          role="tablist"
          aria-label="Outward stock operation mode"
          className="grid w-full grid-cols-1 gap-1.5 rounded-xl border border-slate-200 bg-slate-100/90 p-1 sm:inline-grid sm:w-auto sm:grid-cols-2 sm:self-start"
        >
          {canAccessRegular && (
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'regular'}
              onClick={() => setActiveSection('regular')}
              className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeSection === 'regular'
                  ? 'bg-[#0B2E59] text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white/70 hover:text-slate-900'
              }`}
            >
              <Send
                className={`h-3.5 w-3.5 ${
                  activeSection === 'regular' ? 'text-[#F5B800]' : 'text-slate-500'
                }`}
              />
              <span>Regular Material Issue</span>
            </button>
          )}
          {canAccessTransfers && (
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'transfer'}
              onClick={() => setActiveSection('transfer')}
              className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeSection === 'transfer'
                  ? 'bg-[#0B2E59] text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white/70 hover:text-slate-900'
              }`}
            >
              <ArrowLeftRight
                className={`h-3.5 w-3.5 ${
                  activeSection === 'transfer' ? 'text-[#F5B800]' : 'text-slate-500'
                }`}
              />
              <span>Project Stock Transfer</span>
              {activeTransferCount > 0 && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    activeSection === 'transfer'
                      ? 'bg-[#F5B800] text-[#0B2E59]'
                      : 'bg-[#E8F1FC] text-[#0B2E59]'
                  }`}
                >
                  {activeTransferCount}
                </span>
              )}
            </button>
          )}
        </div>

        {activeSection === 'regular' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-[11px] text-slate-700">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              <span className="font-semibold text-slate-900">Linked Sheet:</span>{' '}
              <span className="font-mono text-[#1E3A8A]">{OUTWARDS_STOCK_SHEET_NAME}</span>{' '}
              <span className="text-slate-500">
                (Stock Register ·{' '}
                {db.outwardsStock.length === 1 ? '1 row' : `${db.outwardsStock.length} rows`})
              </span>
            </span>
            {db.outwardsStock.length > 0 && syncCounts.unsynced === 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
                <CheckCircle2 className="h-3 w-3" />
                Synced Successfully
              </span>
            )}
            {syncCounts.pending > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                <Clock className="h-3 w-3" />
                Synchronization Pending ({syncCounts.pending})
              </span>
            )}
            {syncCounts.failed > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 font-semibold text-red-800">
                <AlertTriangle className="h-3 w-3" />
                Synchronization Failed ({syncCounts.failed})
              </span>
            )}
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {canCreate && syncCounts.unsynced > 0 && (
              <button
                type="button"
                onClick={() => handleRetrySync()}
                disabled={retryingSyncKey !== null || syncingSheet}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3 w-3 ${retryingSyncKey === 'ALL' ? 'animate-spin' : ''}`} />
                <span>
                  {retryingSyncKey === 'ALL'
                    ? 'Retrying...'
                    : `Retry Sync (${syncCounts.unsynced})`}
                </span>
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={() => handleSyncOutwardsSheet()}
                disabled={syncingSheet || retryingSyncKey !== null}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2.5 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3 w-3 ${syncingSheet ? 'animate-spin' : ''}`} />
                <span>{syncingSheet ? 'Syncing...' : 'Sync Outwards Stock'}</span>
              </button>
            )}
            <a
              href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(linkedSpreadsheetId)}/edit`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 whitespace-nowrap"
            >
              <span>Open &ldquo;{OUTWARDS_STOCK_SHEET_NAME}&rdquo; Sheet</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
        )}
        {activeSection === 'regular' && syncWarning && !(flashConfirmation && flashConfirmation.syncStatus !== 'synced') && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-[11px] text-amber-900"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>{syncWarning}</span>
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

      {activeSection === 'transfer' ? (
        <ProjectTransferPanel
          db={db}
          userRole={userRole}
          currentUser={currentUser}
          authorizedLocationIds={authorizedLocationIds}
          onRefresh={onRefresh}
          onNotify={onNotify}
          initialSearch={transferFocusQuery}
          onClearInitialSearch={() => setTransferFocusQuery('')}
          onOpenOutwardIssue={openOutwardFromTransfer}
        />
      ) : (
        <>
      {/* Multi-PDF Requisition / Dispatch Upload */}
      {canCreate && mode === 'pdf' && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-5">
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
            <FileUp className="h-8 w-8 text-[#1E3A8A]" />
            <h2 className="mt-2 text-sm font-semibold text-[#0B2E59]">
              Upload Materials Dispatch / Requisition PDFs (Single or Multiple)
            </h2>
            <p className="mt-1 max-w-lg text-xs text-slate-500">
              Extracts employee, project, and required vs. issued quantities. Review Print Preview
              and click Submit to post directly.
            </p>
            <label className="mt-4 inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A]">
              <FileText className="h-4 w-4" />
              <span>{extracting ? 'Extracting with OCR...' : 'Select Dispatch PDF(s)'}</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                multiple
                disabled={extracting}
                onChange={handleDispatchPdfUpload}
                className="hidden"
              />
            </label>
          </div>

          {extractedDocs.map((doc, docIdx) => {
            const docKey = getDispatchDocKey(doc);
            const docLocationId = dispatchLocationByDoc[docKey] || '';
            const docHasOverLimit =
              Boolean(doc.matchedProjectId && docLocationId) &&
              doc.items.some((line) => {
                if (!line.matchedItemId || line.issuedQuantity <= 0) return false;
                return (
                  line.issuedQuantity >
                  getLocationAvailable(
                    doc.matchedProjectId,
                    docLocationId,
                    line.matchedItemId,
                    line.matchedVariantId,
                  ) +
                    1e-6
                );
              });
            return (
            <div
              key={`${doc.fileName}-${docIdx}`}
              className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#0B2E59]">
                    {doc.fileName} · Req #{doc.requisitionNo || 'Unparsed'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Confidence: <strong className="text-slate-800">{doc.overallConfidence}</strong> ·
                    Project:{' '}
                    <strong className="text-slate-800">
                      {doc.matchedProjectId
                        ? formatProjectLabel(
                            doc.matchedProjectId,
                            projectMap.get(doc.matchedProjectId)?.projectName || doc.projectName,
                          )
                        : doc.projectName || 'Unmatched'}
                    </strong>{' '}
                    · Supervisor: {doc.supervisor || 'N/A'} · Approved By: {doc.approvedBy || 'Pending'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExtractedDocs((prev) => prev.filter((_, i) => i !== docIdx))}
                  className="text-xs text-slate-500 hover:text-red-600"
                >
                  Discard
                </button>
              </div>

              {doc.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>Verification Required</span>
                  </div>
                  <ul className="mt-1 list-disc pl-5 space-y-0.5">
                    {doc.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                <div className="min-w-0">
                  <SearchableSelect
                    label="Matched Project"
                    required
                    options={projectOptions}
                    value={doc.matchedProjectId}
                    onChange={(val) => {
                      const linkedProj = projectMap.get(val);
                      setExtractedDocs((prev) =>
                        prev.map((d, i) =>
                          i === docIdx
                            ? {
                                ...d,
                                matchedProjectId: val,
                                projectName: linkedProj ? linkedProj.projectName : '',
                              }
                            : d,
                        ),
                      );
                    }}
                    placeholder="Match project..."
                  />
                </div>
                <div className="min-w-0">
                  <SearchableSelect
                    label="Receiving Location"
                    required
                    options={activeLocationOptions}
                    value={docLocationId}
                    onChange={(val) => {
                      setDispatchLocationByDoc((prev) => ({ ...prev, [docKey]: val }));
                      if (val) {
                        setDispatchLocationErrorByDoc((prev) => {
                          const next = { ...prev };
                          delete next[docKey];
                          return next;
                        });
                      }
                    }}
                    error={dispatchLocationErrorByDoc[docKey]}
                    placeholder="Select location..."
                  />
                </div>
                <div className="min-w-0">
                  <SearchableSelect
                    label="Matched Employee"
                    required
                    options={employeeOptions}
                    value={doc.matchedEmployeeId}
                    onChange={(val) =>
                      setExtractedDocs((prev) =>
                        prev.map((d, i) => (i === docIdx ? { ...d, matchedEmployeeId: val } : d)),
                      )
                    }
                    placeholder="Match employee..."
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Requisition Date
                  </label>
                  <input
                    type="date"
                    value={doc.requisitionDate}
                    onChange={(e) =>
                      setExtractedDocs((prev) =>
                        prev.map((d, i) =>
                          i === docIdx ? { ...d, requisitionDate: e.target.value } : d,
                        ),
                      )
                    }
                    className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2 font-medium">S.No</th>
                      <th className="py-2 pr-2 font-medium">Extracted Item</th>
                      <th className="py-2 pr-2 font-medium">Item Master *</th>
                      <th className="py-2 pr-2 font-medium">Variant</th>
                      <th className="py-2 pr-2 text-right font-medium">Variant Stock</th>
                      <th className="py-2 pr-2 text-right font-medium">Required Qty</th>
                      <th className="py-2 pr-2 text-right font-medium">Issued Qty</th>
                      <th className="py-2 font-medium">Confidence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {doc.items.map((line, lIdx) => {
                      const avail = getLocationAvailable(
                        doc.matchedProjectId,
                        docLocationId,
                        line.matchedItemId,
                        line.matchedVariantId,
                      );
                      const lineVariants = getVariantOptionsForItem(line.matchedItemId);
                      const matchedItem = db.items.find((i) => i.itemId === line.matchedItemId);
                      const overLimit =
                        Boolean(doc.matchedProjectId && docLocationId && line.matchedItemId) &&
                        line.issuedQuantity > 0 &&
                        line.issuedQuantity > avail + 1e-6;
                      return (
                        <tr
                          key={lIdx}
                          className={!line.matchedItemId || overLimit ? 'bg-amber-50/60' : undefined}
                        >
                          <td className="py-2 pr-2 font-mono">{line.serialNumber}</td>
                          <td className="py-2 pr-2 font-medium text-slate-900">{line.itemName}</td>
                          <td className="min-w-[180px] py-2 pr-2">
                            <select
                              aria-label={`Map dispatch line ${line.serialNumber} to Item Master`}
                              value={line.matchedItemId}
                              onChange={(e) =>
                                setExtractedDocs((prev) =>
                                  prev.map((d, i) =>
                                    i === docIdx
                                      ? {
                                          ...d,
                                          items: d.items.map((it, j) =>
                                            j === lIdx
                                              ? {
                                                  ...it,
                                                  matchedItemId: e.target.value,
                                                  matchedVariantId: '',
                                                }
                                              : it,
                                          ),
                                        }
                                      : d,
                                  ),
                                )
                              }
                              className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs"
                            >
                              <option value="">-- Select Item Master --</option>
                              {db.items.map((it) => (
                                <option key={it.itemId} value={it.itemId}>
                                  {it.itemCode} — {it.itemName}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="min-w-[160px] py-2 pr-2">
                            <select
                              aria-label={`Select variant for dispatch line ${line.serialNumber}`}
                              value={line.matchedVariantId || ''}
                              disabled={lineVariants.length === 0}
                              onChange={(e) =>
                                setExtractedDocs((prev) =>
                                  prev.map((d, i) =>
                                    i === docIdx
                                      ? {
                                          ...d,
                                          items: d.items.map((it, j) =>
                                            j === lIdx
                                              ? { ...it, matchedVariantId: e.target.value }
                                              : it,
                                          ),
                                        }
                                      : d,
                                  ),
                                )
                              }
                              className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs disabled:bg-slate-100"
                            >
                              <option value="">
                                {matchedItem?.variantTracking === 'Yes'
                                  ? '-- Variant Required --'
                                  : '-- No Variant --'}
                              </option>
                              {lineVariants.map((v) => (
                                <option key={v.value} value={v.value}>
                                  {v.label} {v.sublabel ? `(${v.sublabel})` : ''}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td
                            className={`py-2 pr-2 text-right font-mono tabular-nums ${
                              overLimit ? 'font-semibold text-amber-700' : 'text-slate-700'
                            }`}
                          >
                            {docLocationId ? avail : 'Select loc'}
                          </td>
                          <td className="py-2 pr-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={line.requiredQuantity}
                              onChange={(e) =>
                                setExtractedDocs((prev) =>
                                  prev.map((d, i) =>
                                    i === docIdx
                                      ? {
                                          ...d,
                                          items: d.items.map((it, j) =>
                                            j === lIdx
                                              ? { ...it, requiredQuantity: Number(e.target.value) }
                                              : it,
                                          ),
                                        }
                                      : d,
                                  ),
                                )
                              }
                              className="h-8 w-20 rounded border border-slate-300 px-2 text-right font-mono text-xs"
                            />
                          </td>
                          <td className="py-2 pr-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={line.issuedQuantity}
                              onChange={(e) =>
                                setExtractedDocs((prev) =>
                                  prev.map((d, i) =>
                                    i === docIdx
                                      ? {
                                          ...d,
                                          items: d.items.map((it, j) =>
                                            j === lIdx
                                              ? { ...it, issuedQuantity: Number(e.target.value) }
                                              : it,
                                          ),
                                        }
                                      : d,
                                  ),
                                )
                              }
                              className="h-8 w-20 rounded border border-slate-300 px-2 text-right font-mono text-xs"
                            />
                          </td>
                          <td className="py-2 text-slate-700">{line.confidence}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handlePostExtractedDispatch(docIdx, false)}
                  className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={saving || !docLocationId || docHasOverLimit}
                  title={
                    !docLocationId
                      ? 'Select a Receiving Location first'
                      : docHasOverLimit
                        ? 'Insufficient stock at selected location'
                        : 'Open print preview before posting'
                  }
                  onClick={() => handlePostExtractedDispatch(docIdx, true)}
                  className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Approve &amp; Confirm Dispatch
                </button>
              </div>
            </div>
            );
          })}
        </section>
      )}
      )}

      {/* Manual Outward Entry */}
      {canCreate && mode === 'manual' && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#0B2E59]">
              Record Material Requisition / Dispatch
            </h2>
            <span className="text-[11px] text-slate-500">
              Issue Number is generated automatically per item line on save
            </span>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
            <div className="min-w-0">
              <SearchableSelect
                id="out-project"
                label="Project"
                required
                options={projectOptions}
                value={projectId}
                onChange={handleProjectChange}
                placeholder="Select project..."
              />
            </div>
            <div className="min-w-0">
              <SearchableSelect
                id="out-location"
                label="Receiving Location"
                required
                options={activeLocationOptions}
                value={locationId}
                onChange={handleLocationChange}
                error={locationError}
                placeholder="Select location..."
              />
            </div>
            <div className="min-w-0">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="out-emp" className="block text-xs font-medium text-slate-700">
                  Issued To (Employee)<span className="ml-0.5 text-red-600">*</span>
                </label>
                {canCreate && (
                  <button
                    type="button"
                    id="out-emp-add-btn"
                    onClick={() => {
                      setQuickAddEmpSeedName('');
                      setQuickAddEmpOpen(true);
                    }}
                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#082B50] transition hover:bg-[#E8F1FC]"
                  >
                    <Plus className="h-3 w-3" />
                    Add New
                  </button>
                )}
              </div>
              <SearchableSelect
                id="out-emp"
                ariaLabel="Issued To (Employee)"
                required
                options={employeeOptions}
                value={employeeId}
                onChange={setEmployeeId}
                placeholder="Select employee..."
                noResultsText="Employee not listed"
                onCreateOption={
                  canCreate
                    ? (query) => {
                        setQuickAddEmpSeedName(query);
                        setQuickAddEmpOpen(true);
                      }
                    : undefined
                }
                createOptionLabel="Add New Employee"
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="out-req-no" className="mb-1.5 block text-xs font-medium text-slate-700">
                Requisition No
              </label>
              <input
                id="out-req-no"
                value={requisitionNo}
                onChange={(e) => setRequisitionNo(e.target.value)}
                placeholder={`Auto: ${nextRequisitionNo} (or manual)`}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="out-req-date" className="mb-1.5 block text-xs font-medium text-slate-700">
                Requisition Date *
              </label>
              <input
                id="out-req-date"
                type="date"
                value={requisitionDate}
                onChange={(e) => handleRequisitionDateChange(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="out-disp-date" className="mb-1.5 block text-xs font-medium text-slate-700">
                Dispatch Date
              </label>
              <input
                id="out-disp-date"
                type="date"
                value={dispatchDate}
                onChange={(e) => handleDispatchDateChange(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label htmlFor="out-remarks" className="mb-1.5 block text-xs font-medium text-slate-700">
                Remarks
              </label>
              <input
                id="out-remarks"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Cluster / training batch purpose"
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {lines.map((line, idx) => {
              const item = db.items.find((i) => i.itemId === line.itemId);
              const selectedVariant = line.variantId ? variantMap.get(line.variantId) : undefined;
              const requiresVariant = item?.variantTracking === 'Yes';
              const variantAvailability = computeIssueVariantAvailability({
                projectId,
                locationId,
                itemId: line.itemId,
                asOfDate: effectiveAsOfDate,
                variants: db.variants || [],
                projects: db.projects,
                locations: db.locations || [],
                locationIndex,
                openingStock: db.openingStock,
                inwardsStock: db.inwardsStock,
                outwardsStock: db.outwardsStock,
                interProjectTransfers: db.interProjectTransfers || [],
              });
              const showingOtherProjects = Boolean(showOtherVariantsByLine[line.id]);
              const showVariantSelect =
                requiresVariant || variantAvailability.hasAnyActiveVariants;
              const waitingVariant = showVariantSelect && !line.variantId;
              const avail = getLocationAvailable(
                projectId,
                locationId,
                line.itemId,
                line.variantId,
                false,
                effectiveAsOfDate,
              );
              const projectAvail = getProjectAvailable(
                projectId,
                line.itemId,
                line.variantId,
                effectiveAsOfDate,
              );
              const reqNum = Number(line.requiredQuantity);
              const issuedNum = Number(line.issuedQuantity);
              const canCheckStock = Boolean(projectId && locationId && line.itemId) && !waitingVariant;
              const shortageInfo = canCheckStock && line.requiredQuantity !== '' && Number.isFinite(reqNum) && reqNum > 0
                ? calculateLineShortage(avail, reqNum)
                : { availableStock: avail, usableAvailable: Math.max(0, avail), requiredQuantity: 0, shortageQty: 0, hasShortage: false };
              const overStock =
                canCheckStock &&
                line.issuedQuantity !== '' &&
                Number.isFinite(issuedNum) &&
                issuedNum > 0 &&
                issuedNum > avail + 1e-6;
              const allocTotals = computeAllocationTotals(
                shortageInfo.shortageQty,
                line.transferAllocations,
              );
              const unitLabel = item?.unit || '';
              const effectiveDateLabel = effectiveAsOfDate
                ? formatRequisitionDate(effectiveAsOfDate)
                : 'selected date';
              const displayedVariantOptions = !projectId
                ? []
                : showingOtherProjects
                  ? variantAvailability.otherProjectsAvailable.map((row) => ({
                      value: row.variantId,
                      label: row.variantSku,
                      sublabel: [
                        row.attributesLabel,
                        `Other projects: ${row.otherProjectsTotalStock}${unitLabel ? ` ${unitLabel}` : ''} (${formatOtherProjectsSummary(row.otherProjectStocks)})`,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    }))
                  : variantAvailability.currentProjectAvailable.map((row) => ({
                      value: row.variantId,
                      label: row.variantSku,
                      sublabel: [
                        row.attributesLabel,
                        row.locationClosingStock !== null &&
                        Math.abs(row.locationClosingStock - row.projectClosingStock) > 1e-6
                          ? `Loc: ${row.locationClosingStock} · Project: ${row.projectClosingStock}${unitLabel ? ` ${unitLabel}` : ''}`
                          : `Avail: ${row.projectClosingStock}${unitLabel ? ` ${unitLabel}` : ''}`,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    }));
              const hasOtherProjectVariants =
                variantAvailability.otherProjectsAvailable.length > 0;
              const canOfferOtherProjectsToggle = Boolean(
                projectId &&
                  line.itemId &&
                  (showingOtherProjects ||
                    (hasOtherProjectVariants &&
                      (variantAvailability.currentProjectAvailable.length === 0 ||
                        variantAvailability.otherProjectsOnlyCount > 0))),
              );
              const selectedOtherProjectRow =
                showingOtherProjects && line.variantId
                  ? variantAvailability.otherProjectsAvailable.find(
                      (row) => row.variantId === line.variantId,
                    )
                  : undefined;
              const toggleLineOtherVariants = (nextShow: boolean) => {
                setShowOtherVariantsByLine((prev) => ({ ...prev, [line.id]: nextShow }));
                const allowedRows = nextShow
                  ? variantAvailability.otherProjectsAvailable
                  : variantAvailability.currentProjectAvailable;
                if (
                  line.variantId &&
                  !allowedRows.some((row) => row.variantId === line.variantId)
                ) {
                  setLines((prev) =>
                    prev.map((l, i) =>
                      i === idx ? { ...l, variantId: '', transferAllocations: [] } : l,
                    ),
                  );
                }
              };
              const alternateActionLabel = canOfferOtherProjectsToggle
                ? showingOtherProjects
                  ? `Show current project only (${variantAvailability.currentProjectAvailable.length})`
                  : `All available variants (${variantAvailability.otherProjectsAvailable.length} in other projects)`
                : undefined;
              const variantPlaceholder = !projectId
                ? 'Select project first...'
                : !variantAvailability.hasAnyActiveVariants
                  ? 'No variants created'
                  : showingOtherProjects
                    ? variantAvailability.otherProjectsAvailable.length === 0
                      ? 'No stock in other projects'
                      : 'Select other-project variant...'
                    : variantAvailability.currentProjectAvailable.length === 0
                      ? hasOtherProjectVariants
                        ? 'No stock here — view other projects'
                        : 'No variants in stock'
                      : 'Select available variant...';
              const variantNoResultsText = !projectId
                ? 'Select a project first to check available variants'
                : showingOtherProjects
                  ? `No variants available in other projects on ${effectiveDateLabel}`
                  : `No variants in stock for this project on ${effectiveDateLabel}`;
              return (
                <div
                  key={line.id}
                  data-testid={`outward-line-${idx}`}
                  data-shortage={shortageInfo.hasShortage ? 'true' : 'false'}
                  className={`space-y-2.5 rounded-lg border p-3 transition-colors ${
                    shortageInfo.hasShortage
                      ? 'border-amber-300 bg-amber-50/40'
                      : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  <div className="grid items-start gap-3 md:grid-cols-12">
                    <div
                      className={`min-w-0 ${
                        showVariantSelect
                          ? 'md:col-span-3'
                          : lines.length > 1
                            ? 'md:col-span-5'
                            : 'md:col-span-6'
                      }`}
                    >
                      <SearchableSelect
                        label="Item"
                        required
                        options={itemOptions}
                        value={line.itemId}
                        onChange={(val) => {
                          setShowOtherVariantsByLine((prev) => {
                            if (!prev[line.id]) return prev;
                            const next = { ...prev };
                            delete next[line.id];
                            return next;
                          });
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, itemId: val, variantId: '', transferAllocations: [] }
                                : l,
                            ),
                          );
                        }}
                        placeholder="Select item..."
                      />
                    </div>
                    {showVariantSelect && (
                      <div className="min-w-0 md:col-span-3">
                        <div className="mb-1.5 flex h-4 items-center justify-between gap-1.5">
                          <label className="block truncate text-xs font-medium leading-4 text-slate-700">
                            {requiresVariant ? 'Variant' : 'Variant (Opt.)'}
                            {requiresVariant && <span className="ml-0.5 text-red-600">*</span>}
                          </label>
                          {canOfferOtherProjectsToggle && (
                            <button
                              type="button"
                              onClick={() => toggleLineOtherVariants(!showingOtherProjects)}
                              className={`flex h-4 shrink-0 items-center whitespace-nowrap rounded px-1.5 text-[10px] font-semibold leading-none transition ${
                                showingOtherProjects
                                  ? 'bg-[#082B50] text-white hover:bg-[#0E3F73]'
                                  : 'bg-[#EEF4FF] text-[#0B2E59] hover:bg-[#DCE8FC]'
                              }`}
                            >
                              {showingOtherProjects ? 'Current project' : 'All available'}
                            </button>
                          )}
                        </div>
                        <SearchableSelect
                          ariaLabel={requiresVariant ? 'Variant' : 'Variant (Opt.)'}
                          required={requiresVariant}
                          disabled={!projectId}
                          options={displayedVariantOptions}
                          value={line.variantId}
                          noResultsText={variantNoResultsText}
                          onAlternateAction={
                            canOfferOtherProjectsToggle
                              ? () => toggleLineOtherVariants(!showingOtherProjects)
                              : undefined
                          }
                          alternateActionLabel={alternateActionLabel}
                          onChange={(val) =>
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx ? { ...l, variantId: val, transferAllocations: [] } : l,
                              ),
                            )
                          }
                          placeholder={variantPlaceholder}
                        />
                        {projectId &&
                          line.itemId &&
                          !showingOtherProjects &&
                          variantAvailability.hasAnyActiveVariants &&
                          variantAvailability.currentProjectAvailable.length === 0 && (
                            <div className="mt-1 text-[10px] leading-snug">
                              {hasOtherProjectVariants ? (
                                <button
                                  type="button"
                                  onClick={() => toggleLineOtherVariants(true)}
                                  className="text-left font-medium text-amber-800 underline decoration-amber-400 underline-offset-2 hover:text-amber-950"
                                >
                                  No stock on {effectiveDateLabel}. Show all available variants ({variantAvailability.otherProjectsAvailable.length} in other projects)
                                </button>
                              ) : (
                                <span className="text-slate-500">
                                  No variants in stock on {effectiveDateLabel}.
                                </span>
                              )}
                            </div>
                          )}
                        {showingOtherProjects && (
                          <p className="mt-1 text-[10px] leading-snug text-[#0B2E59]">
                            {selectedOtherProjectRow
                              ? `Other projects (${effectiveDateLabel}): ${selectedOtherProjectRow.otherProjectsTotalStock}${unitLabel ? ` ${unitLabel}` : ''} (${formatOtherProjectsSummary(selectedOtherProjectRow.otherProjectStocks)})`
                              : `Showing only variants available in other projects on ${effectiveDateLabel}.`}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="md:col-span-2">
                      <span className="mb-1.5 block text-xs font-medium leading-4 text-slate-600">
                        Available Stock
                      </span>
                      <div
                        className={`flex h-10 items-center rounded-lg border px-3 font-mono text-xs tabular-nums ${
                          shortageInfo.hasShortage || overStock
                            ? 'border-amber-300 bg-amber-50 font-semibold text-amber-800'
                            : 'border-slate-200 bg-white text-slate-800'
                        }`}
                      >
                        {!projectId || !line.itemId
                          ? '—'
                          : !locationId
                            ? 'Select location'
                            : waitingVariant
                              ? 'Select variant'
                              : `${avail} ${unitLabel}`}
                      </div>
                      {canCheckStock && Math.abs(projectAvail - avail) > 1e-6 && (
                        <p className="mt-1 text-[10px] text-slate-500 tabular-nums">
                          Overall project: {projectAvail} {unitLabel}
                        </p>
                      )}
                    </div>
                    <div className="md:col-span-2">
                      <label
                        htmlFor={`out-req-qty-${idx}`}
                        className="mb-1.5 block text-xs font-medium leading-4 text-slate-700"
                      >
                        Required Qty *
                      </label>
                      <input
                        id={`out-req-qty-${idx}`}
                        type="number"
                        min={0}
                        step="any"
                        value={line.requiredQuantity}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          const nextReqNum = Number(nextVal);
                          setLines((prev) =>
                            prev.map((l, i) => {
                              if (i !== idx) return l;
                              if (l.transferAllocations.length === 0) {
                                return { ...l, requiredQuantity: nextVal };
                              }
                              const nextShortage =
                                canCheckStock && Number.isFinite(nextReqNum) && nextReqNum > 0
                                  ? calculateLineShortage(avail, nextReqNum).shortageQty
                                  : 0;
                              return {
                                ...l,
                                requiredQuantity: nextVal,
                                transferAllocations: clampAllocationsToShortage(
                                  l.transferAllocations,
                                  nextShortage,
                                ),
                              };
                            }),
                          );
                        }}
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div
                      className={
                        showVariantSelect && lines.length > 1 ? 'md:col-span-1' : 'md:col-span-2'
                      }
                    >
                      <label
                        htmlFor={`out-iss-qty-${idx}`}
                        className="mb-1.5 block text-xs font-medium leading-4 text-slate-700"
                      >
                        Issued Qty *
                      </label>
                      <input
                        id={`out-iss-qty-${idx}`}
                        type="number"
                        min={0}
                        step="any"
                        value={line.issuedQuantity}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, issuedQuantity: e.target.value } : l,
                            ),
                          )
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs tabular-nums"
                      />
                    </div>
                    {lines.length > 1 && (
                      <div className="flex justify-end md:col-span-1 md:pt-5">
                        <button
                          type="button"
                          onClick={() => {
                            setShowOtherVariantsByLine((prev) => {
                              if (!prev[line.id]) return prev;
                              const next = { ...prev };
                              delete next[line.id];
                              return next;
                            });
                            setLines((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          aria-label={`Remove outward line ${idx + 1}`}
                          className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {shortageInfo.hasShortage && (
                    <div
                      data-testid={`outward-line-shortage-${idx}`}
                      className="space-y-2 border-t border-amber-200/80 pt-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-amber-900">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                          <span className="font-semibold">Stock shortage at selected location:</span>
                          <span className="tabular-nums">
                            Available at Selected Location{' '}
                            <span className="font-mono font-semibold">
                              {shortageInfo.availableStock} {unitLabel}
                            </span>
                          </span>
                          <span className="text-amber-600">·</span>
                          <span className="tabular-nums">
                            Required{' '}
                            <span className="font-mono font-semibold">
                              {shortageInfo.requiredQuantity} {unitLabel}
                            </span>
                          </span>
                          <span className="text-amber-600">·</span>
                          <span className="tabular-nums">
                            Shortfall{' '}
                            <span className="font-mono font-bold text-amber-800">
                              {shortageInfo.shortageQty} {unitLabel}
                            </span>
                          </span>
                        </p>
                        <button
                          type="button"
                          onClick={() => setDonorModalTarget({ mode: 'plan', lineId: line.id })}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#1E3A8A]/40 bg-white px-3 text-xs font-semibold text-[#1E3A8A] whitespace-nowrap hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12417A]"
                        >
                          <ArrowLeftRight className="h-3.5 w-3.5" />
                          Select Stock from Other Projects
                        </button>
                      </div>

                      {line.transferAllocations.length > 0 && (
                        <div
                          data-testid={`outward-line-allocations-${idx}`}
                          className="space-y-1.5 border-t border-amber-200/70 pt-2 text-[11px] text-slate-700"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-semibold text-[#0B2E59]">
                                Planned transfers ({line.transferAllocations.length})
                              </span>
                              <span className="text-amber-300" aria-hidden="true">
                                ·
                              </span>
                              <span
                                className={`font-semibold tabular-nums ${
                                  allocTotals.isFullyCovered ? 'text-emerald-700' : 'text-amber-800'
                                }`}
                              >
                                Allocated {allocTotals.totalAllocated} {unitLabel} · Remaining{' '}
                                {allocTotals.remainingShortage} {unitLabel}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <button
                                type="button"
                                onClick={() => setDonorModalTarget({ mode: 'plan', lineId: line.id })}
                                className="font-semibold text-[#1E3A8A] hover:underline whitespace-nowrap"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.id === line.id ? { ...l, transferAllocations: [] } : l,
                                    ),
                                  )
                                }
                                className="font-medium text-slate-600 hover:text-red-700 hover:underline whitespace-nowrap"
                              >
                                Clear
                              </button>
                            </div>
                          </div>
                          <ul className="space-y-0.5 border-t border-amber-200/40 pt-1">
                            {line.transferAllocations.map((alloc) => {
                              const donorLocSuffix = alloc.sourceLocationName
                                ? ` · ${alloc.sourceLocationName}`
                                : '';
                              const donorLabel = `${
                                alloc.sourceProjectName
                                  ? `${alloc.sourceProjectId} — ${alloc.sourceProjectName}`
                                  : alloc.sourceProjectId
                              }${donorLocSuffix}`;
                              return (
                                <li
                                  key={`${alloc.sourceProjectId}::${alloc.sourceLocationId || ''}`}
                                  className="flex items-baseline justify-between gap-3"
                                >
                                  <span className="min-w-0 truncate text-slate-700" title={donorLabel}>
                                    <span className="font-mono text-slate-600">
                                      {alloc.sourceProjectId}
                                    </span>
                                    {alloc.sourceProjectName ? ` — ${alloc.sourceProjectName}` : ''}
                                    {donorLocSuffix && (
                                      <span className="text-[#1E3A8A]">{donorLocSuffix}</span>
                                    )}
                                  </span>
                                  <span className="shrink-0 font-mono font-semibold tabular-nums text-[#1E3A8A] whitespace-nowrap">
                                    {alloc.transferQuantity} {unitLabel}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {item && (
                    <div
                      data-testid={`outward-line-meta-${idx}`}
                      className="grid gap-2 border-t border-slate-200/80 pt-2 text-[11px] text-slate-600 sm:grid-cols-2 lg:grid-cols-5"
                    >
                      <div className="min-w-0 truncate">
                        <span className="text-slate-400">Item Code:</span>{' '}
                        <span className="font-mono font-medium text-slate-800">{item.itemCode}</span>
                      </div>
                      <div className="min-w-0 truncate" title={item.itemName}>
                        <span className="text-slate-400">Item Name:</span>{' '}
                        <span className="font-medium text-slate-800">{item.itemName}</span>
                      </div>
                      <div className="min-w-0 truncate" title={item.categoryName}>
                        <span className="text-slate-400">Category:</span>{' '}
                        <span className="font-medium text-slate-800">{item.categoryName}</span>
                      </div>
                      <div className="min-w-0 truncate">
                        <span className="text-slate-400">Unit:</span>{' '}
                        <span className="font-medium text-slate-800">{item.unit}</span>
                      </div>
                      <div className="min-w-0 truncate">
                        <span className="text-slate-400">Variant SKU:</span>{' '}
                        <span className="font-mono font-medium text-[#1E3A8A]">
                          {selectedVariant
                            ? selectedVariant.variantSku
                            : showVariantSelect
                              ? 'Not selected'
                              : '—'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {cannotDirectDispatch && (
            <p
              role="status"
              data-testid="outward-shortfall-notice"
              className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>
                {totalPlannedTransfers > 0
                  ? `Direct dispatch is disabled while inter-project stock transfer${totalPlannedTransfers === 1 ? ' is' : 's are'} attached. Submit as a Pending Requisition to create ${totalPlannedTransfers} linked transfer${totalPlannedTransfers === 1 ? '' : 's'}, then dispatch once receipt is confirmed.`
                  : 'Direct dispatch is disabled when issued quantity exceeds available stock. Use "Select Stock from Other Projects" above or submit as a Pending Requisition.'}
              </span>
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, createEmptyOutwardLine()])}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Item Line
              </button>
              <button
                type="button"
                onClick={openDraftRequisitionForm}
                data-testid="open-draft-requisition-form-btn"
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-[#0B2E59]/35 bg-[#F4F7FB] px-3 text-xs font-semibold text-[#0B2E59] whitespace-nowrap hover:border-[#0B2E59] hover:bg-[#E8EFF7]"
              >
                <Printer className="h-3.5 w-3.5" />
                Requisition Form
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleManualSubmit(false)}
                className={`h-10 shrink-0 rounded-lg px-4 text-xs font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 ${
                  cannotDirectDispatch
                    ? 'bg-[#0B2E59] text-white hover:bg-[#12417A]'
                    : 'border border-slate-300 bg-white font-medium text-slate-700 hover:bg-slate-50'
                }`}
              >
                {saving && cannotDirectDispatch
                  ? 'Saving...'
                  : totalPlannedTransfers > 0
                    ? `Save Draft & Post ${totalPlannedTransfers} Transfer${totalPlannedTransfers === 1 ? '' : 's'}`
                    : 'Save as Draft'}
              </button>
              <button
                type="button"
                disabled={saving || !locationId || cannotDirectDispatch}
                title={
                  !locationId
                    ? 'Select a Receiving Location first'
                    : cannotDirectDispatch
                      ? 'Unavailable while stock at selected location is insufficient'
                      : 'Open Print Preview before posting'
                }
                onClick={() => handleManualSubmit(true)}
                className={`h-10 shrink-0 rounded-lg px-4 text-xs font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 ${
                  cannotDirectDispatch
                    ? 'border border-slate-300 bg-slate-100 text-slate-500'
                    : 'bg-[#0B2E59] text-white hover:bg-[#12417A]'
                }`}
              >
                {saving && !cannotDirectDispatch ? 'Posting...' : 'Approve and Confirm Dispatch'}
              </button>
            </div>
          </div>
        </section>
      )}

      {flashConfirmation && (
        <div
          ref={flashRef}
          role="status"
          aria-live="polite"
          data-testid="outward-confirmation-flash"
          className={`flex items-start justify-between gap-3 rounded-2xl border border-l-4 px-5 py-4 shadow-sm ${
            flashConfirmation.syncStatus === 'synced'
              ? 'border-[#15803D]/40 border-l-[#15803D] bg-[#E7F5EC]'
              : flashConfirmation.syncStatus === 'pending'
                ? 'border-amber-300 border-l-amber-500 bg-amber-50'
                : 'border-red-300 border-l-red-600 bg-red-50'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white ${
                flashConfirmation.syncStatus === 'synced'
                  ? 'bg-[#15803D]'
                  : flashConfirmation.syncStatus === 'pending'
                    ? 'bg-amber-600'
                    : 'bg-red-600'
              }`}
            >
              {flashConfirmation.syncStatus === 'synced' ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : flashConfirmation.syncStatus === 'pending' ? (
                <Clock className="h-4 w-4" />
              ) : (
                <AlertTriangle className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold text-[#0B2E59]">{flashConfirmation.title}</p>
                <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0B2E59] ring-1 ring-slate-300">
                  {flashConfirmation.workflowStatusLabel}
                </span>
              </div>
              <dl className="grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Issue Number
                  </dt>
                  <dd className="font-mono font-semibold text-[#0B2E59] break-all">
                    {flashConfirmation.issueNumber}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Project Name
                  </dt>
                  <dd className="font-medium text-[#0B2E59]">{flashConfirmation.projectName}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Employee Name
                  </dt>
                  <dd className="font-medium text-[#0B2E59]">{flashConfirmation.employeeName}</dd>
                </div>
                <div className="flex gap-5">
                  <div>
                    <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      Item Lines
                    </dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#0B2E59]">
                      {flashConfirmation.itemLineCount}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      Total Issued Qty
                    </dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#0B2E59]">
                      {flashConfirmation.totalIssuedQuantity}
                    </dd>
                  </div>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Database Save Status
                  </dt>
                  <dd className="font-semibold text-[#15803D]">
                    {flashConfirmation.databaseSaveStatus}
                  </dd>
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Google Sheets Sync Status
                  </dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <span
                      className={`font-semibold ${
                        flashConfirmation.syncStatus === 'synced'
                          ? 'text-[#15803D]'
                          : flashConfirmation.syncStatus === 'pending'
                            ? 'text-amber-800'
                            : 'text-red-700'
                      }`}
                    >
                      {formatOutwardSyncStatusLabel(flashConfirmation.syncStatus)}
                    </span>
                    {flashConfirmation.syncStatus !== 'synced' &&
                      canCreate &&
                      flashConfirmation.workflowStatusLabel !== 'Transfers Posted' && (
                      <button
                        type="button"
                        disabled={retryingSyncKey !== null || syncingSheet}
                        onClick={() => handleRetrySync(flashConfirmation.retryIssueNumber)}
                        className="inline-flex h-6 items-center gap-1 rounded border border-slate-400 bg-white px-2 text-[11px] font-semibold text-[#0B2E59] hover:bg-slate-50 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${retryingSyncKey !== null ? 'animate-spin' : ''}`}
                        />
                        Retry Sync
                      </button>
                    )}
                  </dd>
                  {flashConfirmation.syncStatus !== 'synced' && flashConfirmation.syncError && (
                    <p className="mt-0.5 text-[11px] text-red-800">
                      {flashConfirmation.syncError}
                    </p>
                  )}
                </div>
                {flashConfirmation.linkedTransferNumbers &&
                  flashConfirmation.linkedTransferNumbers.length > 0 && (
                    <div className="sm:col-span-2 lg:col-span-4 border-t border-slate-300/60 pt-2">
                      <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        Linked Inter-Project Transfer{flashConfirmation.linkedTransferNumbers.length === 1 ? '' : 's'}
                      </dt>
                      <dd className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span className="font-mono font-semibold text-[#0B2E59] break-all">
                          {flashConfirmation.linkedTransferNumbers.join(', ')}
                        </span>
                        {flashConfirmation.transferSyncStatus && (
                          <span
                            className={`text-[11px] font-medium ${
                              flashConfirmation.transferSyncStatus === 'synced'
                                ? 'text-[#15803D]'
                                : flashConfirmation.transferSyncStatus === 'pending'
                                  ? 'text-amber-800'
                                  : 'text-red-700'
                            }`}
                          >
                            ({formatTransferSyncStatusLabel(flashConfirmation.transferSyncStatus)})
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            openLinkedTransfers(
                              flashConfirmation.primaryIssueNumber ||
                                flashConfirmation.linkedTransferNumbers![0],
                            )
                          }
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#1E3A8A]/40 bg-white px-2.5 text-[11px] font-semibold text-[#1E3A8A] whitespace-nowrap hover:bg-blue-50"
                        >
                          <ArrowLeftRight className="h-3 w-3" />
                          Open in Project Stock Transfer
                        </button>
                      </dd>
                    </div>
                  )}
              </dl>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {flashConfirmation.primaryIssueNumber && (
              <button
                type="button"
                onClick={() => {
                  const matched = db.outwardsStock.find(
                    (entry) => entry.issueNumber === flashConfirmation.primaryIssueNumber,
                  );
                  if (matched) openSavedRequisitionForm(matched);
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#0B2E59]/30 bg-white px-2.5 text-[11px] font-semibold text-[#0B2E59] whitespace-nowrap hover:bg-slate-50"
              >
                <Printer className="h-3.5 w-3.5" />
                Print Form
              </button>
            )}
            <button
              type="button"
              onClick={() => setFlashConfirmation(null)}
              aria-label="Dismiss outward confirmation"
              className="shrink-0 rounded-lg p-1 text-[#5A6F87] hover:bg-white/70 hover:text-[#0B2E59]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Outward Stock & Requisition Queue Table */}
      {!canViewOutwards ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-xs text-amber-900">
          <p className="font-bold">Material Issue Register Hidden (Add-Only Mode)</p>
          <p className="mt-1 text-amber-800">
            You do not have <span className="font-semibold">Outward Stock View</span> permission. Existing material issues are hidden, but you can submit new issues above if enabled.
          </p>
        </section>
      ) : (
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
        {missingLocationCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>{missingLocationCount}</strong> historical outward record
                {missingLocationCount === 1 ? ' is' : 's are'} missing a Receiving Location. Edit
                them to assign an active Location.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setLocationFilter(UNSPECIFIED_LOCATION_FILTER)}
              className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              Show Missing Location
            </button>
          </div>
        )}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#0B2E59]">
              Outwards Stock &amp; Requisition Register
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Live database records · Total:{' '}
              <span className="font-mono font-semibold text-slate-700 tabular-nums">
                {db.outwardsStock.length}
              </span>{' '}
              · Posted:{' '}
              <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                {registerCounts.posted}
              </span>{' '}
              · Draft:{' '}
              <span className="font-mono font-semibold text-amber-700 tabular-nums">
                {registerCounts.draft}
              </span>
            </p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search issue, req, project, item..."
                aria-label="Search outward stock register"
                className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#12417A] focus:outline-none"
              />
            </div>
            <SearchableSelect
              ariaLabel="Filter outward stock by receiving location"
              size="compact"
              className="sm:w-48"
              placeholder="All Locations"
              searchPlaceholder="Search location..."
              value={locationFilter}
              onChange={setLocationFilter}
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
            <SearchableSelect
              ariaLabel="Filter outward stock by status"
              size="compact"
              menuAlign="right"
              className="sm:w-52"
              emptyValue="all"
              placeholder="All Statuses"
              searchPlaceholder="Search status..."
              value={statusFilter}
              onChange={(val) => setStatusFilter((val || 'all') as typeof statusFilter)}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'posted', label: 'Posted' },
                { value: 'draft', label: 'Draft' },
                { value: 'cancelled', label: 'Cancelled' },
                { value: 'unsynced', label: 'Sync Pending / Failed' },
              ]}
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                {(
                  [
                    ['issueNumber', 'Issue Number', 'left'],
                      ['requisitionNo', 'Requisition No', 'left'],
                      ['requisitionDate', 'Requisition Date', 'left'],
                      ['projectName', 'Project Name', 'left'],
                    ] as const
                  ).map(([field, label]) => (
                    <th
                      key={field}
                      aria-sort={
                        sortField === field
                          ? sortDir === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                      className="py-2.5 pr-3 font-medium whitespace-nowrap"
                    >
                      <button
                        type="button"
                        onClick={() => handleSort(field)}
                        className="inline-flex items-center gap-1 hover:text-[#0B2E59]"
                      >
                        <span>{label}</span>
                        <ArrowUpDown className="h-3 w-3 opacity-60" />
                      </button>
                    </th>
                  ))}
                <th className="py-2.5 pr-3 font-medium whitespace-nowrap">Receiving Location</th>
                {(
                  [
                    ['employeeName', 'Employee Name', 'left'],
                    ['itemName', 'Item Name', 'left'],
                    ['categoryName', 'Category Name', 'left'],
                  ] as const
                ).map(([field, label]) => (
                  <th
                    key={field}
                    aria-sort={
                      sortField === field
                        ? sortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                    className="py-2.5 pr-3 font-medium whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(field)}
                      className="inline-flex items-center gap-1 hover:text-[#0B2E59]"
                    >
                      <span>{label}</span>
                      <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                ))}
                <th className="py-2.5 pr-3 font-medium whitespace-nowrap">Variant SKU</th>
                <th
                  aria-sort={
                    sortField === 'requiredQuantity'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-2.5 pr-3 text-right font-medium whitespace-nowrap"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('requiredQuantity')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#0B2E59]"
                  >
                    <span>Required Quantity</span>
                    <ArrowUpDown className="h-3 w-3 opacity-60" />
                  </button>
                </th>
                <th
                  aria-sort={
                    sortField === 'issuedQuantity'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-2.5 pr-3 text-right font-medium whitespace-nowrap"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('issuedQuantity')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#0B2E59]"
                  >
                    <span>Issued Quantity</span>
                    <ArrowUpDown className="h-3 w-3 opacity-60" />
                  </button>
                </th>
                <th
                  aria-sort={
                    sortField === 'dispatchDate'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-2.5 pr-3 font-medium whitespace-nowrap"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('dispatchDate')}
                    className="inline-flex items-center gap-1 hover:text-[#0B2E59]"
                  >
                    <span>Issue Date / Dispatch Date</span>
                    <ArrowUpDown className="h-3 w-3 opacity-60" />
                  </button>
                </th>
                <th
                  aria-sort={
                    sortField === 'dispatchStatus'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-2.5 pr-3 font-medium whitespace-nowrap"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('dispatchStatus')}
                    className="inline-flex items-center gap-1 hover:text-[#0B2E59]"
                  >
                    <span>Status</span>
                    <ArrowUpDown className="h-3 w-3 opacity-60" />
                  </button>
                </th>
                <th className="py-2.5 pr-3 font-medium whitespace-nowrap">
                  Stock / Transfers
                </th>
                <th
                  aria-sort={
                    sortField === 'enteredBy'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-2.5 pr-3 font-medium whitespace-nowrap"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('enteredBy')}
                    className="inline-flex items-center gap-1 hover:text-[#0B2E59]"
                  >
                    <span>Posted By</span>
                    <ArrowUpDown className="h-3 w-3 opacity-60" />
                  </button>
                </th>
                <th
                  aria-sort={
                    sortField === 'sheetSyncStatus'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-2.5 pr-3 font-medium whitespace-nowrap"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('sheetSyncStatus')}
                    className="inline-flex items-center gap-1 hover:text-[#0B2E59]"
                  >
                    <span>Sheet Sync</span>
                    <ArrowUpDown className="h-3 w-3 opacity-60" />
                  </button>
                </th>
                <th className="py-2.5 text-right font-medium whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredSortedRows.map((row) => {
                const linkedItem = itemMap.get(row.itemId);
                const displayUnit = linkedItem?.unit || row.unit;
                const displayCode = linkedItem?.itemCode || row.itemCode;
                const displayCategory = linkedItem?.categoryName || row.categoryName || '—';
                const variantObj = row.variantId ? variantMap.get(row.variantId) : undefined;
                const variantDisplay =
                  row.variantId === LEGACY_UNSPECIFIED_VARIANT_ID
                    ? 'LEGACY-UNSPECIFIED'
                    : variantObj
                      ? variantObj.variantSku || getVariantDisplayLabel(variantObj)
                      : row.variantSku || '—';
                const safeDocHref = getSafeDocumentHref(row.documentLink);
                const rowSyncStatus = normalizeOutwardSyncStatus(row);
                const rowSyncLabel = formatOutwardSyncStatusLabel(rowSyncStatus);
                const rowSyncTitle =
                  row.sheetSyncError ||
                  (row.lastSyncedAt ? `Last synced: ${row.lastSyncedAt}` : rowSyncLabel);
                const modifiedHint = row.modifiedBy
                  ? `Modified by ${row.modifiedBy}${row.modificationTime ? ` at ${row.modificationTime}` : ''}`
                  : row.entryTimestamp
                    ? `Entered at ${row.entryTimestamp}`
                    : undefined;
                const rowLoc = resolveEntryLocation(row, locationIndex);
                const currentAvail = getLocationAvailable(
                  row.projectId,
                  rowLoc.isUnspecified ? '' : rowLoc.locationId || rowLoc.locationName,
                  row.itemId,
                  row.variantId || '',
                  rowLoc.isUnspecified,
                );
                const linkedSummary = summarizeLinkedTransfersForIssue(
                  row,
                  db.interProjectTransfers || [],
                  currentAvail,
                );
                const isOpenIssue =
                  row.dispatchStatus === 'Draft' && row.approvalStatus !== 'Rejected';
                const rawRowShortage = isOpenIssue
                  ? calculateLineShortage(
                      currentAvail,
                      Math.max(row.requiredQuantity, row.issuedQuantity),
                    ).shortageQty
                  : 0;
                const uncoveredRowShortage = roundStockQty(
                  Math.max(0, rawRowShortage - linkedSummary.totalIncomingActiveQty),
                );
                const dispatchBlockedByStock =
                  isOpenIssue && row.issuedQuantity > currentAvail + 1e-6;
                const linkedStatusParts: string[] = [];
                const pendingOrApprovedQty = roundStockQty(
                  linkedSummary.draftQty +
                    linkedSummary.pendingApprovalQty +
                    linkedSummary.approvedQty,
                );
                if (linkedSummary.inTransitQty > 1e-6) {
                  linkedStatusParts.push(`${linkedSummary.inTransitQty} in transit`);
                }
                if (pendingOrApprovedQty > 1e-6) {
                  linkedStatusParts.push(`${pendingOrApprovedQty} pending`);
                }
                if (linkedSummary.receivedQty > 1e-6) {
                  linkedStatusParts.push(`${linkedSummary.receivedQty} received`);
                }
                return (
                  <tr key={row.issueNumber} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <span>{row.issueNumber}</span>
                        {safeDocHref && (
                          <a
                            href={safeDocHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open attached dispatch document"
                            aria-label={`Open document for ${row.issueNumber}`}
                            className="text-[#1E3A8A] hover:text-[#1D4ED8]"
                          >
                            <FileText className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-700 whitespace-nowrap">
                      {row.requisitionNo || '—'}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">
                      {row.requisitionDate || '—'}
                    </td>
                    <td
                      className="py-2.5 pr-3 text-slate-700 max-w-[240px] truncate"
                      title={formatProjectLabel(
                        row.projectId,
                        projectMap.get(row.projectId)?.projectName || row.projectName,
                      )}
                    >
                      {row.projectId && (
                        <span className="font-mono text-slate-500">{row.projectId}</span>
                      )}
                      {row.projectId ? ' — ' : ''}
                      {projectMap.get(row.projectId)?.projectName || row.projectName}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-slate-700">
                      {rowLoc.isUnspecified ? (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {rowLoc.locationName}
                        </span>
                      ) : (
                        <span>{rowLoc.locationName}</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700 whitespace-nowrap">
                      {employeeMap.get(row.employeeId)?.employeeName || row.employeeName}
                      <span className="block font-mono text-[11px] text-slate-500">
                        {row.employeeId}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-900 whitespace-nowrap">
                      <span className="font-medium">{linkedItem?.itemName || row.itemName}</span>
                      {displayCode && (
                        <span className="block font-mono text-[11px] text-slate-500">
                          {displayCode}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">
                      {displayCategory}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#1E3A8A] whitespace-nowrap">
                      {variantDisplay}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {row.requiredQuantity} {displayUnit}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {row.issuedQuantity} {displayUnit}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">
                      {row.dispatchDate || '—'}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {(() => {
                        const displaySt = formatOutwardDisplayStatus(row);
                        return (
                          <span
                            className={`font-semibold ${
                              displaySt === 'Posted'
                                ? 'text-emerald-700'
                                : displaySt === 'Cancelled'
                                  ? 'text-slate-400'
                                  : 'text-amber-700'
                            }`}
                          >
                            {displaySt}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-[11px]">
                      {isOpenIssue ? (
                        <div>
                          <span className="font-mono tabular-nums text-slate-700">
                            Avail: {currentAvail} {displayUnit}
                          </span>
                          <span className="text-slate-300"> · </span>
                          {linkedSummary.isReadyToDispatch ? (
                            <span className="font-semibold text-emerald-700">
                              Ready to dispatch
                            </span>
                          ) : (
                            <span className="font-semibold tabular-nums text-amber-700">
                              Short {linkedSummary.shortageRemaining} {displayUnit}
                            </span>
                          )}
                          {linkedSummary.hasAnyLinked && (
                            <button
                              type="button"
                              onClick={() => openLinkedTransfers(row.issueNumber)}
                              className="mt-0.5 block text-left font-medium text-[#1E3A8A] tabular-nums hover:underline"
                            >
                              {linkedSummary.transfers.length}{' '}
                              {linkedSummary.transfers.length === 1 ? 'transfer' : 'transfers'}
                              {linkedStatusParts.length > 0
                                ? ` · ${linkedStatusParts.join(', ')}`
                                : ''}
                            </button>
                          )}
                        </div>
                      ) : linkedSummary.hasAnyLinked ? (
                        <button
                          type="button"
                          onClick={() => openLinkedTransfers(row.issueNumber)}
                          className="font-mono text-[11px] font-medium text-[#1E3A8A] hover:underline"
                        >
                          {linkedSummary.transfers
                            .slice(0, 2)
                            .map((t) => t.transferNumber)
                            .join(', ')}
                          {linkedSummary.transfers.length > 2
                            ? ` +${linkedSummary.transfers.length - 2}`
                            : ''}
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td
                      className="py-2.5 pr-3 text-slate-600 whitespace-nowrap"
                      title={
                        [row.postedByEmail || row.createdByEmail, modifiedHint]
                          .filter(Boolean)
                          .join(' · ') || undefined
                      }
                    >
                      {row.postedBy || row.enteredBy || '—'}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap" title={rowSyncTitle}>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                          rowSyncStatus === 'synced'
                            ? 'bg-emerald-50 text-emerald-700'
                            : rowSyncStatus === 'failed'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {rowSyncStatus === 'synced' ? (
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                        ) : rowSyncStatus === 'failed' ? (
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                        ) : (
                          <Clock className="h-3 w-3 shrink-0" />
                        )}
                        <span>{rowSyncLabel}</span>
                      </span>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openSavedRequisitionForm(row)}
                          aria-label={`Print requisition form for ${row.issueNumber}`}
                          title="Preview & Print Requisition Letter"
                          className="inline-flex items-center gap-1 rounded border border-[#0B2E59]/30 bg-white px-2 py-1 text-[11px] font-medium text-[#0B2E59] hover:bg-[#F4F7FB]"
                        >
                          <Printer className="h-3 w-3" />
                          Form
                        </button>
                        {(canCreate || canEditOutwards || canDeleteOutwards) && (
                          <>
                            {canAddOutwards && isOpenIssue && uncoveredRowShortage > 1e-6 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDonorModalTarget({ mode: 'create', issueNumber: row.issueNumber })
                                }
                                aria-label={`Select stock from other projects for ${row.issueNumber}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[#1E3A8A]/40 bg-white px-2 py-1 text-[11px] font-medium text-[#1E3A8A] whitespace-nowrap hover:bg-blue-50"
                              >
                                <ArrowLeftRight className="h-3 w-3" />
                                Select Stock from Other Projects
                              </button>
                            )}
                            {canAddOutwards &&
                              row.dispatchStatus === 'Draft' &&
                              row.approvalStatus !== 'Rejected' && (
                                <button
                                  type="button"
                                  disabled={dispatchBlockedByStock}
                                  title={
                                    dispatchBlockedByStock
                                      ? `Insufficient stock (available ${currentAvail} ${displayUnit}, issued ${row.issuedQuantity} ${displayUnit}). Transfer stock first.`
                                      : 'Open Print Preview & Post directly'
                                  }
                                  onClick={() => openRowPostingPreview(row)}
                                  aria-label={`Post ${row.issueNumber}`}
                                  className="inline-flex items-center gap-1 rounded-md bg-[#0B2E59] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#12417A] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                                >
                                  <Send className="h-3 w-3" />
                                  Post / Preview
                                </button>
                              )}
                            {canEditOutwards && (
                              <button
                                type="button"
                                onClick={() => openEditModal(row)}
                                aria-label={`Edit ${row.issueNumber}`}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100"
                              >
                                <Edit3 className="h-3 w-3" />
                                Edit
                              </button>
                            )}
                            {canDeleteOutwards &&
                              row.dispatchStatus !== 'Cancelled' &&
                              (row.dispatchStatus === 'Draft' || isAdmin) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingConfirm({
                                      issueNumber: row.issueNumber,
                                      action: 'cancel',
                                    })
                                  }
                                  aria-label={`Cancel ${row.issueNumber}`}
                                  className="rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                                >
                                  Cancel
                                </button>
                              )}
                            {rowSyncStatus !== 'synced' && (
                              <button
                                type="button"
                                disabled={retryingSyncKey !== null || syncingSheet}
                                onClick={() => handleRetrySync(row.issueNumber)}
                                aria-label={`Retry sync for ${row.issueNumber}`}
                                className="inline-flex items-center gap-1 rounded border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${
                                    retryingSyncKey === row.issueNumber ? 'animate-spin' : ''
                                  }`}
                                />
                                Retry Sync
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {db.outwardsStock.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-10 text-center text-xs text-slate-500">
            No outward stock transactions found. Create your first material issue.
          </div>
        )}
        {db.outwardsStock.length > 0 && filteredSortedRows.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-8 text-center text-xs text-slate-500">
            No outward stock transactions match the current search or filter.
          </div>
        )}
      </section>

      {editingRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Outward Stock Record"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleEditSubmit}
            className="w-full max-w-lg rounded-2xl border border-slate-200/90 bg-white p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#0B2E59]">
                  Edit Outward Stock Record
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-slate-800">
                    {editingRow.issueNumber}
                  </span>{' '}
                  ·{' '}
                  {formatProjectLabel(
                    editingRow.projectId,
                    projectMap.get(editingRow.projectId)?.projectName || editingRow.projectName,
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                aria-label="Close edit outward modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(editingRow.dispatchStatus === 'Dispatched' ||
              editingRow.dispatchStatus === 'Cancelled') && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                {isAdmin && resolveEntryLocation(editingRow, locationIndex).isUnspecified
                  ? `This ${editingRow.dispatchStatus} record is missing a historical Receiving Location. Assign an active Location, or update Received Date and Remarks.`
                  : `This record is ${editingRow.dispatchStatus}. Only Received Date and Remarks can be updated.`}
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <SearchableSelect
                  id="edit-out-location"
                  label="Receiving Location"
                  required
                  options={activeLocationOptions}
                  value={editForm.locationId}
                  disabled={
                    (editingRow.dispatchStatus === 'Dispatched' ||
                      editingRow.dispatchStatus === 'Cancelled') &&
                    !(isAdmin && resolveEntryLocation(editingRow, locationIndex).isUnspecified)
                  }
                  onChange={(val) => {
                    setEditForm((f) => ({ ...f, locationId: val }));
                    if (val) setEditLocationError('');
                  }}
                  error={editLocationError}
                  placeholder="Select active location..."
                />
              </div>
              <div>
                <label
                  htmlFor="edit-out-req-no"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Requisition No *
                </label>
                <input
                  id="edit-out-req-no"
                  required
                  disabled={
                    editingRow.dispatchStatus === 'Dispatched' ||
                    editingRow.dispatchStatus === 'Cancelled'
                  }
                  value={editForm.requisitionNo}
                  onChange={(e) => setEditForm((f) => ({ ...f, requisitionNo: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-out-req-date"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Requisition Date
                </label>
                <input
                  id="edit-out-req-date"
                  type="date"
                  disabled={
                    editingRow.dispatchStatus === 'Dispatched' ||
                    editingRow.dispatchStatus === 'Cancelled'
                  }
                  value={editForm.requisitionDate}
                  onChange={(e) => setEditForm((f) => ({ ...f, requisitionDate: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-out-req-qty"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Required Quantity *
                </label>
                <input
                  id="edit-out-req-qty"
                  type="number"
                  min={0}
                  step="any"
                  required
                  disabled={
                    editingRow.dispatchStatus === 'Dispatched' ||
                    editingRow.dispatchStatus === 'Cancelled'
                  }
                  value={editForm.requiredQuantity}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, requiredQuantity: e.target.value }))
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-out-iss-qty"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Issued Quantity *
                </label>
                <input
                  id="edit-out-iss-qty"
                  type="number"
                  min={0}
                  step="any"
                  required
                  disabled={
                    editingRow.dispatchStatus === 'Dispatched' ||
                    editingRow.dispatchStatus === 'Cancelled'
                  }
                  value={editForm.issuedQuantity}
                  onChange={(e) => setEditForm((f) => ({ ...f, issuedQuantity: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-out-disp-date"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Issue / Dispatch Date
                </label>
                <input
                  id="edit-out-disp-date"
                  type="date"
                  disabled={
                    editingRow.dispatchStatus === 'Dispatched' ||
                    editingRow.dispatchStatus === 'Cancelled'
                  }
                  value={editForm.dispatchDate}
                  onChange={(e) => setEditForm((f) => ({ ...f, dispatchDate: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-out-rec-date"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Received Date
                </label>
                <input
                  id="edit-out-rec-date"
                  type="date"
                  value={editForm.receivedDate}
                  onChange={(e) => setEditForm((f) => ({ ...f, receivedDate: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="edit-out-remarks"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Remarks
                </label>
                <textarea
                  id="edit-out-remarks"
                  rows={2}
                  value={editForm.remarks}
                  onChange={(e) => setEditForm((f) => ({ ...f, remarks: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] disabled:opacity-50"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {pendingConfirm && (() => {
        const confirmRow = db.outwardsStock.find((o) => o.issueNumber === pendingConfirm.issueNumber);
        const confirmLoc = confirmRow ? resolveEntryLocation(confirmRow, locationIndex) : null;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm Outward Action"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#0B2E59]">
                Confirm Cancellation
              </h2>
              <p className="text-xs text-slate-600">
                Confirm cancelling material issue{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {pendingConfirm.issueNumber}
                </span>
                ? This change will be recorded in the Audit Log and synced to &ldquo;
                {OUTWARDS_STOCK_SHEET_NAME}&rdquo;.
              </p>
              {confirmRow && confirmLoc && (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div>
                    <dt className="text-[11px] text-slate-500">Project</dt>
                    <dd className="font-medium text-slate-900">
                      {formatProjectLabel(
                        confirmRow.projectId,
                        projectMap.get(confirmRow.projectId)?.projectName || confirmRow.projectName,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">Receiving Location</dt>
                    <dd className={`font-semibold ${confirmLoc.isUnspecified ? 'text-amber-700' : 'text-[#082B50]'}`}>
                      {confirmLoc.locationName}
                      {confirmLoc.locationCode ? ` (${confirmLoc.locationCode})` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">Item</dt>
                    <dd className="font-medium text-slate-900">{confirmRow.itemName}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">Issued / Req Qty</dt>
                    <dd className="font-mono font-semibold text-slate-900">
                      {confirmRow.issuedQuantity} / {confirmRow.requiredQuantity}{' '}
                      {itemMap.get(confirmRow.itemId)?.unit || confirmRow.unit}
                    </dd>
                  </div>
                </dl>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingConfirm(null)}
                  className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Keep Record
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const { issueNumber, action } = pendingConfirm;
                    setPendingConfirm(null);
                    await handleOutwardAction(issueNumber, action);
                  }}
                  className="h-9 rounded-lg bg-red-600 px-4 text-xs font-medium text-white hover:bg-red-700"
                >
                  Confirm Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {resolvedDonorModal && (
        <SelectDonorStockModal
          open
          onClose={() => {
            if (!creatingFulfilTransfers) setDonorModalTarget(null);
          }}
          mode={resolvedDonorModal.mode}
          issueNumber={resolvedDonorModal.mode === 'create' ? resolvedDonorModal.issueNumber : undefined}
          destinationProjectId={resolvedDonorModal.destinationProjectId}
          destinationProjectName={resolvedDonorModal.destinationProjectName}
          destinationLocationName={resolvedDonorModal.destinationLocationName}
          itemCode={resolvedDonorModal.itemCode}
          itemName={resolvedDonorModal.itemName}
          categoryName={resolvedDonorModal.categoryName}
          variantSku={resolvedDonorModal.variantSku}
          unit={resolvedDonorModal.unit}
          availableStock={resolvedDonorModal.availableStock}
          requiredQuantity={resolvedDonorModal.requiredQuantity}
          shortageQuantity={resolvedDonorModal.shortageQuantity}
          alreadyIncomingQty={resolvedDonorModal.alreadyIncomingQty}
          donors={resolvedDonorModal.donors}
          initialAllocations={resolvedDonorModal.initialAllocations}
          lockedSourceProjectIds={resolvedDonorModal.lockedSourceProjectIds}
          submitting={creatingFulfilTransfers}
          onConfirm={(allocations) => {
            if (resolvedDonorModal.mode === 'plan') {
              handleConfirmPlanAllocations(resolvedDonorModal.lineId, allocations);
            } else {
              return handleConfirmCreateTransfersForIssue(
                resolvedDonorModal.issueNumber,
                allocations,
              );
            }
          }}
        />
      )}
        </>
      )}
      <RequisitionFormModal
        data={requisitionModalData}
        onClose={() => setRequisitionModalData(null)}
      />
      <TransactionPrintPreviewModal
        data={postingPreview}
        submitting={saving}
        error={postingPreviewError}
        onBack={() => {
          if (saving) return;
          pendingPostActionRef.current = null;
          setPostingPreview(null);
          setPostingPreviewError(null);
        }}
        onSubmit={handleConfirmPostingPreview}
      />
      <QuickAddEmployeeModal
        open={quickAddEmpOpen}
        mode="create"
        initialEmployeeName={quickAddEmpSeedName}
        existingEmployees={db.employees}
        onClose={() => setQuickAddEmpOpen(false)}
        onSaved={async (savedEmployee, syncMeta: EmployeeSyncMeta) => {
          await onRefresh();
          setEmployeeId(savedEmployee.employeeId);
          if (syncMeta.sheetSynced) {
            onNotify(
              'success',
              `Added ${savedEmployee.employeeName} (${savedEmployee.employeeId}) to database & ${EMPLOYEE_MASTER_SHEET_NAME} sheet.`,
            );
          } else if (syncMeta.syncError) {
            onNotify(
              'success',
              `Added ${savedEmployee.employeeName} (${savedEmployee.employeeId}) to database and selected. Sheet sync pending: ${syncMeta.syncError}`,
            );
          } else {
            onNotify(
              'success',
              `Added ${savedEmployee.employeeName} (${savedEmployee.employeeId}) and selected.`,
            );
          }
        }}
      />
    </div>
  );
}
