import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileText,
  FileUp,
  Plus,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { getGasConfig } from '../utils/gasBridge';
import type {
  ExtractedPODocument,
  InwardStockEntry,
  OperatorIdentity,
  StockDatabase,
  UserRole,
} from '../types/inventory';
import { ApiError, apiRequest, fileToBase64 } from '../utils/apiClient';
import { connectGoogleWorkspaceForSync } from '../utils/googleWorkspaceSync';
import {
  LOCATION_REQUIRED_MESSAGE,
  UNSPECIFIED_LOCATION_FILTER,
  UNSPECIFIED_LOCATION_LABEL,
  buildLocationIndex,
  countMissingLocationRecords,
  findLocationByIdOrName,
  formatLocationLabel,
  matchesLocationFilter,
  resolveEntryLocation,
} from '../utils/locationHelpers';
import {
  formatProjectLabel,
  getEffectiveInwardAcceptedQty,
  getEffectiveInwardRejectedQty,
  getPoReceiptSummary,
  getVariantDisplayLabel,
  LEGACY_UNSPECIFIED_VARIANT_ID,
} from '../utils/stockEngine';
import { hasGranularPermission, isAdminRole, normalizeUserRole } from '../utils/userPermissions';
import { SearchableSelect } from './SearchableSelect';

interface InwardStockViewProps {
  db: StockDatabase;
  userRole: UserRole;
  currentUser?: OperatorIdentity;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
}

export function InwardStockView({
  db,
  userRole,
  currentUser,
  onRefresh,
  onNotify,
}: InwardStockViewProps) {
  const canonicalRole = normalizeUserRole(userRole);
  const legacyCanEdit = canonicalRole === 'Admin' || canonicalRole === 'Store Manager' || canonicalRole === 'Store Officer';
  const legacyIsAdmin = isAdminRole(userRole);
  const canView = currentUser ? hasGranularPermission(currentUser, 'inwards.view') : true;
  const canAdd = currentUser ? hasGranularPermission(currentUser, 'inwards.add') : legacyCanEdit;
  const canEditRow = currentUser ? hasGranularPermission(currentUser, 'inwards.edit') : legacyCanEdit;
  const canDeleteRow = currentUser ? hasGranularPermission(currentUser, 'inwards.delete') : legacyCanEdit;
  const canEdit = canAdd;
  const isAdmin = currentUser ? canEditRow && canDeleteRow : legacyIsAdmin;
  const showRowActions = canEditRow || canDeleteRow;

  const [mode, setMode] = useState<'manual' | 'pdf'>('manual');
  const [saving, setSaving] = useState(false);

  // Manual Inward state
  const [grnDate, setGrnDate] = useState(new Date().toISOString().slice(0, 10));
  const [poNo, setPoNo] = useState('');
  const [poDate, setPoDate] = useState('');
  const [projectId, setProjectId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorInvoiceNo, setVendorInvoiceNo] = useState('');
  const [locationId, setLocationId] = useState('');
  const [locationError, setLocationError] = useState('');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<
    Array<{
      itemId: string;
      variantId: string;
      orderedQuantity: string;
      receivedQuantity: string;
      acceptedQuantity: string;
      rejectedQuantity: string;
      acceptedTouched: boolean;
      unitRate: string;
      gstRate: string;
    }>
  >([
    {
      itemId: '',
      variantId: '',
      orderedQuantity: '',
      receivedQuantity: '',
      acceptedQuantity: '',
      rejectedQuantity: '0',
      acceptedTouched: false,
      unitRate: '',
      gstRate: '18',
    },
  ]);

  // Multi-PDF PO extraction staging
  const [extracting, setExtracting] = useState(false);
  const [extractedPOs, setExtractedPOs] = useState<ExtractedPODocument[]>([]);
  const [poAcceptedByLine, setPoAcceptedByLine] = useState<Record<string, number>>({});
  const [poLocationByDoc, setPoLocationByDoc] = useState<Record<string, string>>({});
  const [poLocationErrorByDoc, setPoLocationErrorByDoc] = useState<Record<string, string>>({});
  const [filterLocation, setFilterLocation] = useState('');
  const [pendingCancelEntryId, setPendingCancelEntryId] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<InwardStockEntry | null>(null);
  const [editLocationId, setEditLocationId] = useState('');
  const [editLocationError, setEditLocationError] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [editAuditReason, setEditAuditReason] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [flashConfirmation, setFlashConfirmation] = useState<{
    id: number;
    title: string;
    detail: string;
    referenceNo: string;
    statusLabel: string;
    sheetLabel: string;
  } | null>(null);
  const hasMountSyncedRef = useRef(false);

  useEffect(() => {
    if (!flashConfirmation) return;
    const timer = window.setTimeout(() => {
      setFlashConfirmation((cur) => (cur?.id === flashConfirmation.id ? null : cur));
    }, 15000);
    return () => window.clearTimeout(timer);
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
          inwardsStock?: unknown[];
        }>('/api/inwards');
        if (active && res.syncedFromSheet) {
          await onRefresh();
        }
      } catch {
        // Keep current view state if background sync fails
      }
    })();
    return () => {
      active = false;
    };
  }, [onRefresh]);

  const projectMap = useMemo(
    () => new Map(db.projects.map((p) => [p.projectId, p])),
    [db.projects],
  );

  const itemMap = useMemo(
    () => new Map(db.items.map((i) => [i.itemId, i])),
    [db.items],
  );

  const variantMap = useMemo(
    () => new Map((db.variants || []).map((v) => [v.variantId, v])),
    [db.variants],
  );

  const locationIndex = useMemo(() => buildLocationIndex(db.locations), [db.locations]);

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

  const getPoDocKey = (doc: ExtractedPODocument) =>
    doc.storedFileUrl || `${doc.fileName}::${doc.poNumber}::${doc.poCreatedDate}`;

  const missingLocationCount = useMemo(
    () => countMissingLocationRecords(db.inwardsStock, locationIndex),
    [db.inwardsStock, locationIndex],
  );

  const filteredInwards = useMemo(() => {
    const list = filterLocation
      ? db.inwardsStock.filter((row) => matchesLocationFilter(row, filterLocation, locationIndex))
      : db.inwardsStock;
    return [...list].reverse();
  }, [db.inwardsStock, filterLocation, locationIndex]);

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

  const itemOptions = useMemo(
    () =>
      db.items
        .filter((i) => i.activeStatus === 'Active')
        .map((i) => ({
          value: i.itemId,
          label: `${i.itemCode} — ${i.itemName}`,
          sublabel: `${i.categoryName} · ₹${i.defaultRate}`,
        })),
    [db.items],
  );

  const handleManualSubmit = async (postingStatus: 'Draft' | 'Confirmed') => {
    if (!projectId) {
      onNotify('error', 'Select a Project from Project Master.');
      return;
    }
    if (!locationId) {
      setLocationError(LOCATION_REQUIRED_MESSAGE);
      onNotify('error', LOCATION_REQUIRED_MESSAGE);
      return;
    }
    setLocationError('');
    const populated = lines.filter((l) => l.itemId && Number(l.receivedQuantity) > 0);
    if (populated.length === 0) {
      onNotify('error', 'Enter at least one item with received quantity > 0.');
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
      const rec = Number(l.receivedQuantity);
      const acc = l.acceptedQuantity === '' ? rec : Number(l.acceptedQuantity);
      const rej = l.rejectedQuantity === '' ? Math.max(0, rec - acc) : Number(l.rejectedQuantity);
      if (!Number.isFinite(acc) || acc < 0 || acc > rec) {
        onNotify(
          'error',
          `Accepted quantity (${acc}) for "${item?.itemName || l.itemId}" must be between 0 and Received quantity (${rec}).`,
        );
        return;
      }
      if (!Number.isFinite(rej) || rej < 0 || acc + rej > rec + 0.0001) {
        onNotify(
          'error',
          `Accepted (${acc}) + Rejected (${rej}) cannot exceed Received (${rec}) for "${item?.itemName || l.itemId}".`,
        );
        return;
      }
    }

    const validLines = populated.map((l) => {
      const rec = Number(l.receivedQuantity);
      const acc = l.acceptedQuantity === '' ? rec : Number(l.acceptedQuantity);
      const rej = l.rejectedQuantity === '' ? Math.max(0, rec - acc) : Number(l.rejectedQuantity);
      return {
        itemId: l.itemId,
        variantId: l.variantId || undefined,
        orderedQuantity: l.orderedQuantity ? Number(l.orderedQuantity) : undefined,
        receivedQuantity: rec,
        acceptedQuantity: acc,
        rejectedQuantity: rej,
        unitRate: Number(l.unitRate) || 0,
        gstRate: Number(l.gstRate) || 0,
      };
    });

    setSaving(true);
    try {
      const res = await apiRequest<{
        grnNo: string;
        sheetName?: string;
        sheetSynced?: boolean;
      }>('/api/inwards', {
        method: 'POST',
        body: JSON.stringify({
          grnDate,
          poNo,
          poDate,
          projectId,
          vendorName,
          vendorInvoiceNo,
          locationId,
          postingStatus,
          remarks,
          lines: validLines,
        }),
      });
      const targetSheet = res.sheetName || 'Inwards Stock';
      const totalAcceptedQty = validLines.reduce((sum, l) => sum + l.acceptedQuantity, 0);
      const projLabel = formatProjectLabel(projectId, projectMap.get(projectId)?.projectName);
      const summaryMsg = `${postingStatus === 'Confirmed' ? 'Inward Stock Posted' : 'Draft GRN Saved'}: ${res.grnNo} (${validLines.length} ${validLines.length === 1 ? 'line' : 'lines'}, ${totalAcceptedQty} accepted qty) for ${projLabel}${
        res.sheetSynced !== false ? ` · Stored in "${targetSheet}" sheet` : ''
      }.`;
      setFlashConfirmation({
        id: Date.now(),
        title:
          postingStatus === 'Confirmed'
            ? 'Inward Stock Posted & Stock Balance Updated'
            : 'Inward GRN Saved as Draft',
        referenceNo: res.grnNo,
        statusLabel: postingStatus,
        sheetLabel:
          res.sheetSynced !== false ? `Stored in "${targetSheet}" sheet` : 'Saved in Stock Register',
        detail: `${validLines.length} ${validLines.length === 1 ? 'item line' : 'item lines'} (${totalAcceptedQty} accepted qty) recorded for ${projLabel}.`,
      });
      onNotify('success', summaryMsg);
      setPoNo('');
      setPoDate('');
      setVendorInvoiceNo('');
      setRemarks('');
      setLines([
        {
          itemId: '',
          variantId: '',
          orderedQuantity: '',
          receivedQuantity: '',
          acceptedQuantity: '',
          rejectedQuantity: '0',
          acceptedTouched: false,
          unitRate: '',
          gstRate: '18',
        },
      ]);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handlePoPdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
      const res = await apiRequest<{ documents: ExtractedPODocument[] }>('/api/extract/po', {
        method: 'POST',
        body: JSON.stringify({ files }),
      });
      setExtractedPOs((prev) => [...res.documents, ...prev]);
      setPoLocationByDoc((prev) => {
        const next = { ...prev };
        for (const doc of res.documents) {
          const key = getPoDocKey(doc);
          if (next[key]) continue;
          const matched = doc.placeOfDelivery
            ? findLocationByIdOrName(doc.placeOfDelivery, locationIndex)
            : undefined;
          if (matched && matched.activeStatus === 'Active') {
            next[key] = matched.locationId;
          }
        }
        return next;
      });
      onNotify(
        'success',
        `Extracted ${res.documents.length} Purchase Order PDF(s). Review and confirm actual GRN quantities before posting.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setExtracting(false);
      e.target.value = '';
    }
  };

  const handlePostExtractedPo = async (docIdx: number, postingStatus: 'Draft' | 'Confirmed') => {
    const doc = extractedPOs[docIdx];
    if (!doc.matchedProjectId) {
      onNotify('error', 'Match a Project from Project Master before saving GRN.');
      return;
    }
    const docKey = getPoDocKey(doc);
    const selectedPoLocationId = poLocationByDoc[docKey] || '';
    if (!selectedPoLocationId) {
      setPoLocationErrorByDoc((prev) => ({ ...prev, [docKey]: LOCATION_REQUIRED_MESSAGE }));
      onNotify('error', LOCATION_REQUIRED_MESSAGE);
      return;
    }
    setPoLocationErrorByDoc((prev) => {
      const next = { ...prev };
      delete next[docKey];
      return next;
    });
    const validLines = doc.items.filter((it) => it.matchedItemId && it.receivedQuantity > 0);
    if (validLines.length === 0) {
      onNotify('error', 'Map at least one item to Item Master with received quantity > 0.');
      return;
    }

    for (const it of validLines) {
      const item = db.items.find((i) => i.itemId === it.matchedItemId);
      if (item?.variantTracking === 'Yes' && !it.matchedVariantId) {
        onNotify('error', `Select a Variant for "${item.itemName}" before saving GRN.`);
        return;
      }
      const lineKey = `${doc.fileName}::${it.lineNumber}`;
      const acc =
        poAcceptedByLine[lineKey] !== undefined ? poAcceptedByLine[lineKey] : it.receivedQuantity;
      if (acc < 0 || acc > it.receivedQuantity) {
        onNotify(
          'error',
          `Accepted qty (${acc}) cannot exceed Received qty (${it.receivedQuantity}) for ${it.itemName}.`,
        );
        return;
      }
    }

    setSaving(true);
    try {
      const res = await apiRequest<{
        grnNo: string;
        sheetName?: string;
        sheetSynced?: boolean;
      }>('/api/inwards', {
        method: 'POST',
        body: JSON.stringify({
          grnDate: new Date().toISOString().slice(0, 10),
          poNo: doc.poNumber,
          poDate: doc.poCreatedDate,
          projectId: doc.matchedProjectId,
          vendorName: doc.vendorName,
          vendorInvoiceNo: `${doc.poNumber}-INV`,
          locationId: selectedPoLocationId,
          documentLink: doc.storedFileUrl,
          postingStatus,
          remarks: `From PO PDF (${doc.fileName})`,
          lines: validLines.map((it) => {
            const lineKey = `${doc.fileName}::${it.lineNumber}`;
            const acc =
              poAcceptedByLine[lineKey] !== undefined
                ? poAcceptedByLine[lineKey]
                : it.receivedQuantity;
            const rej = Math.max(0, Number((it.receivedQuantity - acc).toFixed(4)));
            return {
              itemId: it.matchedItemId,
              variantId: it.matchedVariantId || undefined,
              orderedQuantity: it.orderedQuantity,
              receivedQuantity: it.receivedQuantity,
              acceptedQuantity: acc,
              rejectedQuantity: rej,
              unitRate: it.unitPrice,
              gstRate: it.gstRate,
            };
          }),
        }),
      });
      const targetSheet = res.sheetName || 'Inwards Stock';
      const totalAcceptedQty = validLines.reduce((sum, it) => {
        const lineKey = `${doc.fileName}::${it.lineNumber}`;
        const acc =
          poAcceptedByLine[lineKey] !== undefined
            ? poAcceptedByLine[lineKey]
            : it.receivedQuantity;
        return sum + acc;
      }, 0);
      const projLabel = formatProjectLabel(
        doc.matchedProjectId,
        projectMap.get(doc.matchedProjectId)?.projectName || doc.projectName,
      );
      setFlashConfirmation({
        id: Date.now(),
        title:
          postingStatus === 'Confirmed'
            ? 'PO GRN Posted & Stock Balance Updated'
            : 'PO GRN Saved as Draft',
        referenceNo: res.grnNo,
        statusLabel: postingStatus,
        sheetLabel:
          res.sheetSynced !== false ? `Stored in "${targetSheet}" sheet` : 'Saved in Stock Register',
        detail: `PO ${doc.poNumber} · ${validLines.length} ${validLines.length === 1 ? 'line' : 'lines'} (${totalAcceptedQty} accepted qty) recorded for ${projLabel}.`,
      });
      onNotify(
        'success',
        `Recorded ${res.grnNo} (${postingStatus}) against PO ${doc.poNumber}${
          res.sheetSynced !== false ? ` & stored in "${targetSheet}" sheet` : ''
        }.`,
      );
      setExtractedPOs((prev) => prev.filter((_, i) => i !== docIdx));
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openEditInwardModal = (row: InwardStockEntry) => {
    setEditingEntry(row);
    setEditLocationId(row.locationId || '');
    setEditLocationError('');
    setEditRemarks(row.remarks || '');
    setEditAuditReason('');
  };

  const handleSaveEditInward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    if (!editLocationId) {
      setEditLocationError(LOCATION_REQUIRED_MESSAGE);
      onNotify('error', LOCATION_REQUIRED_MESSAGE);
      return;
    }
    setEditLocationError('');
    setSavingEdit(true);
    try {
      await apiRequest(`/api/inwards/${encodeURIComponent(editingEntry.inwardEntryId)}`, {
        method: 'PUT',
        body: JSON.stringify({
          locationId: editLocationId,
          remarks: editRemarks,
          auditReason: editAuditReason.trim() || 'Location / details updated',
        }),
      });
      onNotify('success', `Updated inward entry ${editingEntry.grnNo} (${editingEntry.inwardEntryId}).`);
      setEditingEntry(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleStatusChange = async (
    inwardEntryId: string,
    postingStatus: 'Confirmed' | 'Cancelled',
  ) => {
    if (postingStatus === 'Confirmed') {
      const targetRow = db.inwardsStock.find((r) => r.inwardEntryId === inwardEntryId);
      if (targetRow && resolveEntryLocation(targetRow, locationIndex).isUnspecified) {
        onNotify('error', LOCATION_REQUIRED_MESSAGE);
        openEditInwardModal(targetRow);
        return;
      }
    }
    try {
      const res = await apiRequest<{ grnNo?: string; sheetName?: string; sheetSynced?: boolean }>(
        `/api/inwards/${encodeURIComponent(inwardEntryId)}/status`,
        {
          method: 'PUT',
          body: JSON.stringify({ postingStatus }),
        },
      );
      const targetSheet = res.sheetName || 'Inwards Stock';
      setFlashConfirmation({
        id: Date.now(),
        title:
          postingStatus === 'Confirmed'
            ? 'Draft GRN Confirmed & Stock Balance Updated'
            : 'GRN Entry Cancelled',
        referenceNo: res.grnNo || inwardEntryId,
        statusLabel: postingStatus,
        sheetLabel:
          res.sheetSynced !== false
            ? `Updated in "${targetSheet}" sheet`
            : 'Updated in Stock Register',
        detail: `Inward entry ${inwardEntryId} status changed to ${postingStatus}.`,
      });
      onNotify(
        'success',
        `Updated ${inwardEntryId} to ${postingStatus}${
          res.sheetSynced !== false ? ` in "${targetSheet}" sheet` : ''
        }.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleSyncInwardsSheet = async (explicitGoogleToken?: string) => {
    setSyncingSheet(true);
    try {
      const res = await apiRequest<{
        ok?: boolean;
        sheetName?: string;
        counts?: { inwardsStock: number };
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
        res.counts?.inwardsStock !== undefined
          ? `${res.counts.inwardsStock} Inwards Stock rows`
          : 'latest rows';
      onNotify('success', `Synced "Inwards Stock" sheet from Stock Register (${countText}).`);
    } catch (err) {
      if (
        !explicitGoogleToken &&
        err instanceof ApiError &&
        (err.code === 'GOOGLE_AUTH_REQUIRED' || err.code === 'GOOGLE_AUTH_EXPIRED')
      ) {
        try {
          const { accessToken } = await connectGoogleWorkspaceForSync();
          await handleSyncInwardsSheet(accessToken);
        } catch (authErr) {
          onNotify('error', (authErr as Error).message);
        }
      } else {
        onNotify('error', (err as Error).message);
      }
    } finally {
      setSyncingSheet(false);
    }
  };

  const linkedSpreadsheetId = db.settings.spreadsheetId || '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-[#0B2E59]">Inward Stock &amp; GRN Entry</h1>
            <p className="text-xs text-slate-500">
              Stock increases only upon Confirmed GRN receipt · Supports partial &amp; multi-lot PO receipts
            </p>
          </div>

          {canEdit && (
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setMode('manual')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  mode === 'manual' ? 'bg-white text-[#0B2E59] font-semibold shadow-sm' : 'text-slate-600 hover:text-[#0B2E59]'
                }`}
              >
                Manual GRN Entry
              </button>
              <button
                type="button"
                onClick={() => setMode('pdf')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  mode === 'pdf' ? 'bg-white text-[#0B2E59] font-semibold shadow-sm' : 'text-slate-600 hover:text-[#0B2E59]'
                }`}
              >
                Upload PO PDF(s) (OCR)
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-[11px] text-slate-700">
          <div className="min-w-0">
            <span className="font-semibold text-slate-900">Linked Sheet:</span>{' '}
            <span className="font-mono text-[#1E3A8A]">Inwards Stock</span>{' '}
            <span className="text-slate-500">
              (Stock Register ·{' '}
              {db.inwardsStock.length === 1 ? '1 row' : `${db.inwardsStock.length} rows`})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEdit && (
              <button
                type="button"
                onClick={() => handleSyncInwardsSheet()}
                disabled={syncingSheet}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2.5 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3 w-3 ${syncingSheet ? 'animate-spin' : ''}`} />
                <span>{syncingSheet ? 'Syncing...' : 'Sync Inwards Stock'}</span>
              </button>
            )}
            <a
              href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(linkedSpreadsheetId)}/edit`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 whitespace-nowrap"
            >
              <span>Open &ldquo;Inwards Stock&rdquo; Sheet</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </div>

      {/* Multi-PDF PO Upload & Editable Review */}
      {canEdit && mode === 'pdf' && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-5">
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
            <FileUp className="h-8 w-8 text-[#1E3A8A]" />
            <h2 className="mt-2 text-sm font-semibold text-[#0B2E59]">
              Upload Purchase Order PDFs (Single or Multiple)
            </h2>
            <p className="mt-1 max-w-lg text-xs text-slate-500">
              Supports text-based, scanned, and multi-page POs (such as PO0002305 format). PO quantities
              are staged for review and never added to stock until actual GRN receipt is confirmed.
            </p>
            <label className="mt-4 inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A]">
              <FileText className="h-4 w-4" />
              <span>{extracting ? 'Extracting with OCR...' : 'Select PO PDF File(s)'}</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                multiple
                disabled={extracting}
                onChange={handlePoPdfUpload}
                className="hidden"
              />
            </label>
          </div>

          {extractedPOs.map((doc, docIdx) => (
            <div
              key={`${doc.fileName}-${docIdx}`}
              className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#0B2E59]">
                    {doc.fileName} · PO #{doc.poNumber || 'Unparsed'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Extraction Confidence: <strong className="text-slate-800">{doc.overallConfidence}</strong> ·
                    Project:{' '}
                    <strong className="text-slate-800">
                      {doc.matchedProjectId
                        ? formatProjectLabel(
                            doc.matchedProjectId,
                            projectMap.get(doc.matchedProjectId)?.projectName || doc.projectName,
                          )
                        : doc.projectName || 'Unmatched'}
                    </strong>{' '}
                    · Vendor: {doc.vendorName || 'Unknown'} · Funder:{' '}
                    {(doc.matchedProjectId && projectMap.get(doc.matchedProjectId)?.funderName) ||
                      doc.funderName ||
                      'N/A'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExtractedPOs((prev) => prev.filter((_, i) => i !== docIdx))}
                  className="text-xs text-slate-500 hover:text-red-600"
                >
                  Discard
                </button>
              </div>

              {doc.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>Verification Needed Before Posting</span>
                  </div>
                  <ul className="mt-1 list-disc pl-5 space-y-0.5">
                    {doc.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">PO Number</label>
                  <input
                    value={doc.poNumber}
                    onChange={(e) =>
                      setExtractedPOs((prev) =>
                        prev.map((d, i) => (i === docIdx ? { ...d, poNumber: e.target.value } : d)),
                      )
                    }
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">PO Date</label>
                  <input
                    type="date"
                    value={doc.poCreatedDate}
                    onChange={(e) =>
                      setExtractedPOs((prev) =>
                        prev.map((d, i) =>
                          i === docIdx ? { ...d, poCreatedDate: e.target.value } : d,
                        ),
                      )
                    }
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Vendor Name</label>
                  <input
                    value={doc.vendorName}
                    onChange={(e) =>
                      setExtractedPOs((prev) =>
                        prev.map((d, i) => (i === docIdx ? { ...d, vendorName: e.target.value } : d)),
                      )
                    }
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                  />
                </div>
                <div>
                  <SearchableSelect
                    label="Matched Project"
                    required
                    options={projectOptions}
                    value={doc.matchedProjectId}
                    onChange={(val) => {
                      const linkedProj = projectMap.get(val);
                      setExtractedPOs((prev) =>
                        prev.map((d, i) =>
                          i === docIdx
                            ? {
                                ...d,
                                matchedProjectId: val,
                                projectName: linkedProj ? linkedProj.projectName : '',
                                funderName: linkedProj?.funderName || d.funderName,
                                department: linkedProj?.department || d.department,
                              }
                            : d,
                        ),
                      );
                    }}
                    placeholder="Match project..."
                  />
                </div>
                <div>
                  <SearchableSelect
                    label="Receiving Location"
                    required
                    options={activeLocationOptions}
                    value={poLocationByDoc[getPoDocKey(doc)] || ''}
                    onChange={(val) => {
                      const key = getPoDocKey(doc);
                      setPoLocationByDoc((prev) => ({ ...prev, [key]: val }));
                      if (val) {
                        setPoLocationErrorByDoc((prev) => {
                          const next = { ...prev };
                          delete next[key];
                          return next;
                        });
                      }
                    }}
                    error={poLocationErrorByDoc[getPoDocKey(doc)]}
                    placeholder="Select active location..."
                  />
                  {doc.placeOfDelivery && (
                    <p className="mt-1 truncate text-[10px] text-slate-500" title={doc.placeOfDelivery}>
                      PO hint: {doc.placeOfDelivery}
                    </p>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2 font-medium">#</th>
                      <th className="py-2 pr-2 font-medium">Extracted Item</th>
                      <th className="py-2 pr-2 font-medium">Map to Item Master *</th>
                      <th className="py-2 pr-2 font-medium">Variant</th>
                      <th className="py-2 pr-2 text-right font-medium">PO Qty</th>
                      <th className="py-2 pr-2 text-right font-medium">Already Recv</th>
                      <th className="py-2 pr-2 text-right font-medium">Recv Now</th>
                      <th className="py-2 pr-2 text-right font-medium">Accepted</th>
                      <th className="py-2 pr-2 text-right font-medium">Rate (₹)</th>
                      <th className="py-2 pr-2 text-right font-medium">GST %</th>
                      <th className="py-2 font-medium">Confidence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {doc.items.map((line, lIdx) => {
                      const prevReceipt =
                        doc.poNumber && line.matchedItemId
                          ? getPoReceiptSummary(
                              doc.poNumber,
                              line.matchedItemId,
                              db.inwardsStock,
                              line.matchedVariantId || undefined,
                            )
                          : { totalReceived: 0 };
                      const lineVariants = getVariantOptionsForItem(line.matchedItemId);
                      const matchedItem = db.items.find((i) => i.itemId === line.matchedItemId);
                      const lineKey = `${doc.fileName}::${line.lineNumber}`;
                      const acceptedVal =
                        poAcceptedByLine[lineKey] !== undefined
                          ? poAcceptedByLine[lineKey]
                          : line.receivedQuantity;
                      return (
                        <tr
                          key={lIdx}
                          className={!line.matchedItemId ? 'bg-amber-50/60' : undefined}
                        >
                          <td className="py-2 pr-2 font-mono">{line.lineNumber}</td>
                          <td className="py-2 pr-2">
                            <span className="font-medium text-slate-900">{line.itemName}</span>
                            {line.itemVariant && (
                              <span className="block text-[11px] text-slate-500">
                                {line.itemVariant}
                              </span>
                            )}
                          </td>
                          <td className="min-w-[180px] py-2 pr-2">
                            <select
                              aria-label={`Map line ${line.lineNumber} to Item Master`}
                              value={line.matchedItemId}
                              onChange={(e) =>
                                setExtractedPOs((prev) =>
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
                              aria-label={`Select variant for PO line ${line.lineNumber}`}
                              value={line.matchedVariantId || ''}
                              disabled={lineVariants.length === 0}
                              onChange={(e) =>
                                setExtractedPOs((prev) =>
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
                          <td className="py-2 pr-2 text-right font-mono tabular-nums">
                            {line.orderedQuantity} {line.unit}
                          </td>
                          <td className="py-2 pr-2 text-right font-mono tabular-nums text-slate-500">
                            {prevReceipt.totalReceived}
                          </td>
                          <td className="py-2 pr-2 text-right">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              aria-label={`Received qty for line ${line.lineNumber}`}
                              value={line.receivedQuantity}
                              onChange={(e) => {
                                const rec = Number(e.target.value);
                                setExtractedPOs((prev) =>
                                  prev.map((d, i) =>
                                    i === docIdx
                                      ? {
                                          ...d,
                                          items: d.items.map((it, j) =>
                                            j === lIdx ? { ...it, receivedQuantity: rec } : it,
                                          ),
                                        }
                                      : d,
                                  ),
                                );
                                setPoAcceptedByLine((prev) => ({
                                  ...prev,
                                  [lineKey]: rec,
                                }));
                              }}
                              className="h-8 w-20 rounded border border-slate-300 px-2 text-right font-mono text-xs"
                            />
                          </td>
                          <td className="py-2 pr-2 text-right">
                            <input
                              type="number"
                              min={0}
                              max={line.receivedQuantity}
                              step="any"
                              aria-label={`Accepted qty for line ${line.lineNumber}`}
                              value={acceptedVal}
                              onChange={(e) =>
                                setPoAcceptedByLine((prev) => ({
                                  ...prev,
                                  [lineKey]: Number(e.target.value),
                                }))
                              }
                              className="h-8 w-20 rounded border border-slate-300 px-2 text-right font-mono text-xs"
                            />
                          </td>
                          <td className="py-2 pr-2 text-right">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={line.unitPrice}
                              onChange={(e) =>
                                setExtractedPOs((prev) =>
                                  prev.map((d, i) =>
                                    i === docIdx
                                      ? {
                                          ...d,
                                          items: d.items.map((it, j) =>
                                            j === lIdx
                                              ? { ...it, unitPrice: Number(e.target.value) }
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
                          <td className="py-2 pr-2 text-right font-mono">{line.gstRate}%</td>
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
                  onClick={() => handlePostExtractedPo(docIdx, 'Draft')}
                  className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Save as Draft GRN
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handlePostExtractedPo(docIdx, 'Confirmed')}
                  className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap"
                >
                  Confirm GRN &amp; Update Stock
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Manual GRN Entry */}
      {canEdit && mode === 'manual' && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[#0B2E59]">Record Goods Receipt Note (GRN)</h2>

          <div className="grid gap-4 md:grid-cols-4">
            <div>
              <label htmlFor="inw-grn-date" className="mb-1.5 block text-xs font-medium text-slate-700">
                GRN Date *
              </label>
              <input
                id="inw-grn-date"
                type="date"
                value={grnDate}
                onChange={(e) => setGrnDate(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <SearchableSelect
                id="inw-project"
                label="Project"
                required
                options={projectOptions}
                value={projectId}
                onChange={setProjectId}
                placeholder="Search project..."
              />
            </div>
            <div>
              <label htmlFor="inw-po" className="mb-1.5 block text-xs font-medium text-slate-700">
                PO Number
              </label>
              <input
                id="inw-po"
                value={poNo}
                onChange={(e) => setPoNo(e.target.value)}
                placeholder="e.g. PO0002305"
                className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
            <div>
              <label htmlFor="inw-po-date" className="mb-1.5 block text-xs font-medium text-slate-700">
                PO Date
              </label>
              <input
                id="inw-po-date"
                type="date"
                value={poDate}
                onChange={(e) => setPoDate(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label htmlFor="inw-vendor" className="mb-1.5 block text-xs font-medium text-slate-700">
                Vendor Name
              </label>
              <input
                id="inw-vendor"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder="Supplier legal name"
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label htmlFor="inw-inv" className="mb-1.5 block text-xs font-medium text-slate-700">
                Vendor Invoice No
              </label>
              <input
                id="inw-inv"
                value={vendorInvoiceNo}
                onChange={(e) => setVendorInvoiceNo(e.target.value)}
                placeholder="INV-2026-001"
                className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
            <div>
              <SearchableSelect
                id="inw-loc"
                label="Receiving Location"
                required
                options={activeLocationOptions}
                value={locationId}
                onChange={(val) => {
                  setLocationId(val);
                  if (val) setLocationError('');
                }}
                error={locationError}
                placeholder="Select active location..."
              />
            </div>
            <div>
              <label htmlFor="inw-rem" className="mb-1.5 block text-xs font-medium text-slate-700">
                Remarks
              </label>
              <input
                id="inw-rem"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
          </div>

          <div className="space-y-3">
            {lines.map((line, idx) => {
              const selectedItem = db.items.find((i) => i.itemId === line.itemId);
              const variantOpts = getVariantOptionsForItem(line.itemId);
              const requiresVariant = selectedItem?.variantTracking === 'Yes';
              const showVariantSelect = requiresVariant || variantOpts.length > 0;
              const poHist =
                poNo && line.itemId
                  ? getPoReceiptSummary(
                      poNo,
                      line.itemId,
                      db.inwardsStock,
                      line.variantId || undefined,
                    )
                  : null;
              return (
                <div
                  key={idx}
                  className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3"
                >
                  <div className="grid items-end gap-3 md:grid-cols-12">
                    <div className={showVariantSelect ? 'md:col-span-4' : 'md:col-span-6'}>
                      <SearchableSelect
                        label="Item"
                        required
                        options={itemOptions}
                        value={line.itemId}
                        onChange={(val) => {
                          const it = db.items.find((i) => i.itemId === val);
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? {
                                    ...l,
                                    itemId: val,
                                    variantId: '',
                                    unitRate: it ? String(it.defaultRate) : l.unitRate,
                                  }
                                : l,
                            ),
                          );
                        }}
                        placeholder="Select item..."
                      />
                    </div>
                    {showVariantSelect && (
                      <div className="md:col-span-4">
                        <SearchableSelect
                          label={requiresVariant ? 'Variant' : 'Variant (Opt.)'}
                          required={requiresVariant}
                          options={variantOpts}
                          value={line.variantId}
                          onChange={(val) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, variantId: val } : l)),
                            )
                          }
                          placeholder={
                            variantOpts.length === 0 ? 'Add variants in Variant Master' : 'Select variant...'
                          }
                        />
                      </div>
                    )}
                    <div className="md:col-span-2">
                      <label
                        htmlFor={`inw-po-qty-${idx}`}
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        PO Qty (Opt.)
                      </label>
                      <input
                        id={`inw-po-qty-${idx}`}
                        type="number"
                        min={0}
                        value={line.orderedQuantity}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, orderedQuantity: e.target.value } : l,
                            ),
                          )
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs"
                      />
                    </div>
                    <div className={showVariantSelect ? 'md:col-span-1 flex justify-end' : 'md:col-span-3 flex justify-end'}>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Remove inward line ${idx + 1}`}
                          className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid items-end gap-3 md:grid-cols-12">
                    <div className="md:col-span-3">
                      <label
                        htmlFor={`inw-recv-qty-${idx}`}
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        Received Qty *
                      </label>
                      <input
                        id={`inw-recv-qty-${idx}`}
                        type="number"
                        min={0}
                        step="any"
                        value={line.receivedQuantity}
                        onChange={(e) => {
                          const nextRec = e.target.value;
                          setLines((prev) =>
                            prev.map((l, i) => {
                              if (i !== idx) return l;
                              if (!l.acceptedTouched) {
                                return {
                                  ...l,
                                  receivedQuantity: nextRec,
                                  acceptedQuantity: nextRec,
                                  rejectedQuantity: '0',
                                };
                              }
                              const recNum = Number(nextRec) || 0;
                              const accNum = Number(l.acceptedQuantity) || 0;
                              return {
                                ...l,
                                receivedQuantity: nextRec,
                                rejectedQuantity: String(Math.max(0, Number((recNum - accNum).toFixed(4)))),
                              };
                            }),
                          );
                        }}
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label
                        htmlFor={`inw-acc-qty-${idx}`}
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        Accepted Qty * <span className="font-normal text-slate-500">(Adds Stock)</span>
                      </label>
                      <input
                        id={`inw-acc-qty-${idx}`}
                        type="number"
                        min={0}
                        step="any"
                        value={line.acceptedQuantity}
                        onChange={(e) => {
                          const nextAcc = e.target.value;
                          setLines((prev) =>
                            prev.map((l, i) => {
                              if (i !== idx) return l;
                              const recNum = Number(l.receivedQuantity) || 0;
                              const accNum = Number(nextAcc) || 0;
                              return {
                                ...l,
                                acceptedTouched: true,
                                acceptedQuantity: nextAcc,
                                rejectedQuantity: String(Math.max(0, Number((recNum - accNum).toFixed(4)))),
                              };
                            }),
                          );
                        }}
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label
                        htmlFor={`inw-rej-qty-${idx}`}
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        Rejected Qty
                      </label>
                      <input
                        id={`inw-rej-qty-${idx}`}
                        type="number"
                        min={0}
                        step="any"
                        value={line.rejectedQuantity}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, rejectedQuantity: e.target.value } : l,
                            ),
                          )
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label
                        htmlFor={`inw-rate-${idx}`}
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        Rate (₹)
                      </label>
                      <input
                        id={`inw-rate-${idx}`}
                        type="number"
                        min={0}
                        value={line.unitRate}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, unitRate: e.target.value } : l)),
                          )
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label
                        htmlFor={`inw-gst-${idx}`}
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        GST %
                      </label>
                      <input
                        id={`inw-gst-${idx}`}
                        type="number"
                        min={0}
                        value={line.gstRate}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, gstRate: e.target.value } : l)),
                          )
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs"
                      />
                    </div>
                  </div>
                  {poHist && poHist.receiptCount > 0 && (
                    <p className="text-[11px] text-[#1E3A8A]">
                      Previously accepted against {poNo}: {poHist.totalReceived}{' '}
                      {selectedItem?.unit} ({poHist.grnNumbers.join(', ')})
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() =>
                setLines((prev) => [
                  ...prev,
                  {
                    itemId: '',
                    variantId: '',
                    orderedQuantity: '',
                    receivedQuantity: '',
                    acceptedQuantity: '',
                    rejectedQuantity: '0',
                    acceptedTouched: false,
                    unitRate: '',
                    gstRate: '18',
                  },
                ])
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Line
            </button>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleManualSubmit('Draft')}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleManualSubmit('Confirmed')}
                className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap"
              >
                {saving ? 'Posting...' : 'Confirm GRN & Post Stock'}
              </button>
            </div>
          </div>
        </section>
      )}

      {flashConfirmation && (
        <div
          role="status"
          aria-live="polite"
          data-testid="inward-confirmation-flash"
          className="flex items-start justify-between gap-3 rounded-2xl border border-[#15803D]/40 border-l-4 border-l-[#15803D] bg-[#E7F5EC] px-5 py-4 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#15803D] text-white">
              <CheckCircle2 className="h-4.5 w-4.5" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold text-[#0B2E59]">{flashConfirmation.title}</p>
                <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0B2E59] ring-1 ring-[#15803D]/30">
                  {flashConfirmation.referenceNo}
                </span>
                <span className="rounded-md bg-[#15803D]/15 px-2 py-0.5 text-[11px] font-semibold text-[#15803D]">
                  {flashConfirmation.statusLabel}
                </span>
              </div>
              <p className="text-xs text-[#0F2942]">
                {flashConfirmation.detail}{' '}
                <span className="font-medium text-[#15803D]">{flashConfirmation.sheetLabel}.</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFlashConfirmation(null)}
            aria-label="Dismiss inward confirmation"
            className="shrink-0 rounded-lg p-1 text-[#5A6F87] hover:bg-white/70 hover:text-[#0B2E59]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Inward Stock Register Table */}
      {!canView ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-xs text-amber-900">
          <p className="font-bold">Inward Stock History Hidden (Add-Only Mode)</p>
          <p className="mt-1 text-amber-800">
            You do not have <span className="font-semibold">Inward Stock View</span> permission. Existing GRN records are hidden, but you can record new stock entries above if enabled.
          </p>
        </section>
      ) : (
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5">
        {missingLocationCount > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>{missingLocationCount}</strong> historical inward GRN record
                {missingLocationCount === 1 ? ' is' : 's are'} missing a Receiving Location. Edit
                them to assign an active Location.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setFilterLocation(UNSPECIFIED_LOCATION_FILTER)}
              className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              Show Missing Location
            </button>
          </div>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-[#0B2E59]">
            Inwards Stock &amp; GRN History ({filteredInwards.length})
          </h2>
          <SearchableSelect
            ariaLabel="Filter inwards by location"
            size="xs"
            menuAlign="right"
            className="sm:w-56"
            placeholder="All Locations"
            searchPlaceholder="Search location..."
            value={filterLocation}
            onChange={setFilterLocation}
            options={[
              { value: '', label: 'All Locations' },
              { value: UNSPECIFIED_LOCATION_FILTER, label: UNSPECIFIED_LOCATION_LABEL },
              ...(db.locations || []).map((l) => ({
                value: l.locationId,
                label: l.locationName,
                keywords: `${l.locationId} ${l.locationCode || ''} ${l.locationName}`,
              })),
            ]}
          />
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-3 font-medium">GRN No</th>
                <th className="py-2.5 pr-3 font-medium">GRN Date</th>
                <th className="py-2.5 pr-3 font-medium">PO No</th>
                <th className="py-2.5 pr-3 font-medium">Project</th>
                <th className="py-2.5 pr-3 font-medium">Location</th>
                <th className="py-2.5 pr-3 font-medium">Vendor / Invoice</th>
                <th className="py-2.5 pr-3 font-medium">Item</th>
                <th className="py-2.5 pr-3 font-medium">Variant</th>
                <th className="py-2.5 pr-3 text-right font-medium">Recv / Accepted</th>
                <th className="py-2.5 pr-3 text-right font-medium">Line Amount</th>
                <th className="py-2.5 pr-3 font-medium">Status</th>
                {showRowActions && <th className="py-2.5 text-right font-medium">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredInwards.length === 0 && (
                <tr>
                  <td
                    colSpan={showRowActions ? 12 : 11}
                    className="py-8 text-center text-xs text-slate-500"
                  >
                    {db.inwardsStock.length === 0
                      ? 'No GRN entries recorded yet. Submit a manual GRN, upload a PO PDF, or sync from "Inwards Stock".'
                      : 'No GRN entries match the selected location filter.'}
                  </td>
                </tr>
              )}
              {filteredInwards.map((row) => {
                const linkedItem = itemMap.get(row.itemId);
                const displayUnit = linkedItem?.unit || row.unit;
                const resolvedLoc = resolveEntryLocation(row, locationIndex);
                const variantObj = row.variantId ? variantMap.get(row.variantId) : undefined;
                const variantDisplay =
                  row.variantId === LEGACY_UNSPECIFIED_VARIANT_ID
                    ? 'LEGACY-UNSPECIFIED'
                    : variantObj
                      ? getVariantDisplayLabel(variantObj)
                      : row.variantSku || '—';
                const accQty = getEffectiveInwardAcceptedQty(row);
                const rejQty = getEffectiveInwardRejectedQty(row);
                return (
                <tr key={row.inwardEntryId} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                    {row.grnNo}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">
                    {row.grnDate}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">
                    {row.poNo || '—'}
                  </td>
                  <td
                    className="py-2.5 pr-3 text-slate-700 max-w-[260px] truncate"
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
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    {resolvedLoc.isUnspecified ? (
                      <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {resolvedLoc.locationName}
                      </span>
                    ) : (
                      <span className="text-slate-700">{resolvedLoc.locationName}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600">
                    {row.vendorName || '—'}
                    {row.vendorInvoiceNo ? ` · ${row.vendorInvoiceNo}` : ''}
                  </td>
                  <td className="py-2.5 pr-3 font-medium text-slate-900 whitespace-nowrap">
                    {linkedItem?.itemName || row.itemName}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-[#1E3A8A]">
                    {variantDisplay}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                    <span>
                      {accQty} / {row.receivedQuantity} {displayUnit}
                    </span>
                    {row.orderedQuantity !== undefined && row.orderedQuantity > 0 && (
                      <span className="block text-[11px] text-slate-500">
                        PO: {row.orderedQuantity} {displayUnit}
                      </span>
                    )}
                    {rejQty > 0 && (
                      <span className="block text-[11px] text-red-600">Rej: {rejQty}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                    ₹{row.lineAmount.toLocaleString('en-IN')}
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    <span
                      className={`font-medium ${
                        row.postingStatus === 'Confirmed'
                          ? 'text-emerald-700'
                          : row.postingStatus === 'Draft'
                            ? 'text-amber-700'
                            : 'text-slate-400'
                      }`}
                    >
                      {row.postingStatus}
                    </span>
                  </td>
                  {showRowActions && (
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {canEditRow && (row.postingStatus === 'Draft' || isAdmin) && (
                          <button
                            type="button"
                            onClick={() => openEditInwardModal(row)}
                            aria-label={`Edit GRN ${row.inwardEntryId}`}
                            title="Edit / Assign Location"
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100"
                          >
                            <Edit3 className="h-3 w-3" />
                            Edit
                          </button>
                        )}
                        {canEditRow && row.postingStatus === 'Draft' && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(row.inwardEntryId, 'Confirmed')}
                            aria-label={`Confirm GRN ${row.inwardEntryId}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[#1E3A8A] px-2 py-1 text-[11px] font-medium text-[#1E3A8A] hover:bg-blue-50"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            Confirm
                          </button>
                        )}
                        {canDeleteRow &&
                          row.postingStatus !== 'Cancelled' &&
                          (row.postingStatus === 'Draft' || isAdmin) && (
                            <button
                              type="button"
                              onClick={() => setPendingCancelEntryId(row.inwardEntryId)}
                              aria-label={`Cancel GRN ${row.inwardEntryId}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-600 hover:bg-red-50 hover:text-red-700"
                            >
                              <XCircle className="h-3 w-3" />
                              Cancel
                            </button>
                          )}
                      </div>
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      )}

      {editingEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Inward GRN Entry"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveEditInward}
            className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#0B2E59]">
                  Edit Inward GRN ({editingEntry.grnNo})
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {editingEntry.inwardEntryId} · {editingEntry.itemName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                aria-label="Close edit inward modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <SearchableSelect
                id="edit-inw-location"
                label="Receiving Location"
                required
                options={activeLocationOptions}
                value={editLocationId}
                onChange={(val) => {
                  setEditLocationId(val);
                  if (val) setEditLocationError('');
                }}
                error={editLocationError}
                placeholder="Select active location..."
              />
            </div>
            <div>
              <label htmlFor="edit-inw-remarks" className="mb-1 block text-xs font-medium text-slate-700">
                Remarks
              </label>
              <input
                id="edit-inw-remarks"
                value={editRemarks}
                onChange={(e) => setEditRemarks(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <label htmlFor="edit-inw-reason" className="mb-1 block text-xs font-medium text-slate-700">
                Audit Reason
              </label>
              <input
                id="edit-inw-reason"
                value={editAuditReason}
                onChange={(e) => setEditAuditReason(e.target.value)}
                placeholder="Reason for updating location or remarks"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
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

      {pendingCancelEntryId && (() => {
        const cancelRow = db.inwardsStock.find((r) => r.inwardEntryId === pendingCancelEntryId);
        const cancelLoc = cancelRow ? resolveEntryLocation(cancelRow, locationIndex) : null;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm GRN Cancellation"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#0B2E59]">Confirm GRN Cancellation</h2>
              <p className="text-xs text-slate-600">
                Are you sure you want to cancel inward entry{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {cancelRow?.grnNo || pendingCancelEntryId}
                </span>{' '}
                (<span className="font-mono">{pendingCancelEntryId}</span>)? This action will be
                permanently recorded in the Audit Log and excluded from stock balances.
              </p>
              {cancelRow && cancelLoc && (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div>
                    <dt className="text-[11px] text-slate-500">Project</dt>
                    <dd className="font-medium text-slate-900">
                      {formatProjectLabel(
                        cancelRow.projectId,
                        projectMap.get(cancelRow.projectId)?.projectName || cancelRow.projectName,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">Receiving Location</dt>
                    <dd className={`font-semibold ${cancelLoc.isUnspecified ? 'text-amber-700' : 'text-[#082B50]'}`}>
                      {cancelLoc.locationName}
                      {cancelLoc.locationCode ? ` (${cancelLoc.locationCode})` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">Item</dt>
                    <dd className="font-medium text-slate-900">{cancelRow.itemName}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">Accepted / Recv Qty</dt>
                    <dd className="font-mono font-semibold text-slate-900">
                      {getEffectiveInwardAcceptedQty(cancelRow)} / {cancelRow.receivedQuantity}{' '}
                      {itemMap.get(cancelRow.itemId)?.unit || cancelRow.unit}
                    </dd>
                  </div>
                </dl>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingCancelEntryId(null)}
                  className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Keep Record
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const id = pendingCancelEntryId;
                    setPendingCancelEntryId(null);
                    await handleStatusChange(id, 'Cancelled');
                  }}
                  className="h-9 rounded-lg bg-red-600 px-4 text-xs font-medium text-white hover:bg-red-700"
                >
                  Confirm Cancel GRN
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
