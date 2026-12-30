import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, Edit3, FileSpreadsheet, Plus, Search, Trash2 } from 'lucide-react';
import type { OpeningStockEntry, OperatorIdentity, StockDatabase, UserRole } from '../types/inventory';
import { apiRequest } from '../utils/apiClient';
import { exportTableToExcel, parseOpeningStockFromExcel } from '../utils/excelAndPdf';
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
  getVariantDisplayLabel,
  LEGACY_UNSPECIFIED_VARIANT_ID,
} from '../utils/stockEngine';
import { hasGranularPermission, isAdminRole, normalizeUserRole } from '../utils/userPermissions';
import { SearchableSelect } from './SearchableSelect';

interface OpeningStockViewProps {
  db: StockDatabase;
  userRole: UserRole;
  currentUser?: OperatorIdentity;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
}

export function OpeningStockView({
  db,
  userRole,
  currentUser,
  onRefresh,
  onNotify,
}: OpeningStockViewProps) {
  const canonicalRole = normalizeUserRole(userRole);
  const legacyCanCreate = canonicalRole === 'Admin' || canonicalRole === 'Store Manager' || canonicalRole === 'Store Officer';
  const legacyIsAdmin = isAdminRole(userRole);
  const canView = currentUser ? hasGranularPermission(currentUser, 'opening.view') : true;
  const canAdd = currentUser ? hasGranularPermission(currentUser, 'opening.add') : legacyCanCreate;
  const canEdit = currentUser ? hasGranularPermission(currentUser, 'opening.edit') : legacyIsAdmin;
  const canDelete = currentUser ? hasGranularPermission(currentUser, 'opening.delete') : legacyIsAdmin;
  const canExport = currentUser ? hasGranularPermission(currentUser, 'reports.export') : true;
  const canCreate = canAdd;
  const isAdmin = canEdit || canDelete;

  const [openingDate, setOpeningDate] = useState('2026-04-01');
  const [projectId, setProjectId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [locationError, setLocationError] = useState('');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<
    Array<{ itemId: string; variantId: string; itemQuantity: string; remarks: string }>
  >([{ itemId: '', variantId: '', itemQuantity: '', remarks: '' }]);
  const [saving, setSaving] = useState(false);

  // Admin edit modal
  const [editingEntry, setEditingEntry] = useState<OpeningStockEntry | null>(null);
  const [editQty, setEditQty] = useState('');
  const [editLocationId, setEditLocationId] = useState('');
  const [editLocationError, setEditLocationError] = useState('');
  const [editReason, setEditReason] = useState('');

  // Admin delete confirmation modal
  const [deletingEntry, setDeletingEntry] = useState<OpeningStockEntry | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [filterProject, setFilterProject] = useState('');
  const [filterLocation, setFilterLocation] = useState('');
  const [filterItem, setFilterItem] = useState('');
  const [ledgerSearch, setLedgerSearch] = useState('');

  const projectMap = useMemo(
    () => new Map(db.projects.map((p) => [p.projectId, p])),
    [db.projects],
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

  const missingLocationCount = useMemo(
    () => countMissingLocationRecords(db.openingStock, locationIndex),
    [db.openingStock, locationIndex],
  );

  const filteredOpeningEntries = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return db.openingStock.filter((entry) => {
      if (filterProject && entry.projectId !== filterProject) return false;
      if (filterLocation && !matchesLocationFilter(entry, filterLocation, locationIndex)) return false;
      if (filterItem && entry.itemId !== filterItem) return false;
      if (!q) return true;
      const liveProjName = projectMap.get(entry.projectId)?.projectName || entry.projectName;
      const locLabel = resolveEntryLocation(entry, locationIndex).locationName;
      const variantLabel = entry.variantId
        ? getVariantDisplayLabel(variantMap.get(entry.variantId))
        : '';
      return `${entry.openingEntryId} ${entry.projectId} ${liveProjName} ${locLabel} ${entry.itemCode} ${entry.itemName} ${entry.variantSku || ''} ${variantLabel} ${entry.remarks}`
        .toLowerCase()
        .includes(q);
    });
  }, [db.openingStock, filterProject, filterLocation, filterItem, ledgerSearch, projectMap, variantMap, locationIndex]);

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
          sublabel: `${i.categoryName} · Unit: ${i.unit}`,
        })),
    [db.items],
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

  const handleAddLine = () => {
    setLines((prev) => [...prev, { itemId: '', variantId: '', itemQuantity: '', remarks: '' }]);
  };

  const handleRemoveLine = (idx: number) => {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
    const populatedLines = lines.filter((l) => l.itemId && l.itemQuantity !== '');
    if (populatedLines.length === 0) {
      onNotify('error', 'Add at least one item with an opening quantity.');
      return;
    }
    for (const l of populatedLines) {
      const item = db.items.find((i) => i.itemId === l.itemId);
      if (item?.variantTracking === 'Yes' && !l.variantId) {
        onNotify(
          'error',
          `Select a Variant for "${item.itemName}" because Variant Tracking is enabled.`,
        );
        return;
      }
    }
    const validLines = populatedLines.map((l) => ({
      itemId: l.itemId,
      variantId: l.variantId || undefined,
      itemQuantity: Number(l.itemQuantity),
      remarks: l.remarks,
    }));
    setSaving(true);
    try {
      await apiRequest('/api/opening-stock', {
        method: 'POST',
        body: JSON.stringify({ openingDate, projectId, locationId, remarks, lines: validLines }),
      });
      onNotify('success', `Saved ${validLines.length} opening stock line(s).`);
      setLines([{ itemId: '', variantId: '', itemQuantity: '', remarks: '' }]);
      setRemarks('');
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaving(true);
    try {
      const rows = await parseOpeningStockFromExcel(file);
      if (rows.length === 0) {
        throw new Error('No valid opening stock rows found in Excel.');
      }

      // Group by Project + Location + Date
      const grouped = new Map<
        string,
        {
          openingDate: string;
          projectId: string;
          locationId: string;
          lines: Array<{
            itemId: string;
            variantId?: string;
            variantSku?: string;
            itemQuantity: number;
            remarks: string;
          }>;
        }
      >();
      let unmatched = 0;
      let missingLocationRows = 0;

      for (const r of rows) {
        const proj = db.projects.find(
          (p) =>
            p.projectId.toLowerCase() === r.projectIdOrName.toLowerCase() ||
            p.projectName.toLowerCase() === r.projectIdOrName.toLowerCase(),
        );
        const item = db.items.find(
          (i) =>
            i.itemCode.toLowerCase() === r.itemCodeOrName.toLowerCase() ||
            i.itemId.toLowerCase() === r.itemCodeOrName.toLowerCase() ||
            i.itemName.toLowerCase() === r.itemCodeOrName.toLowerCase(),
        );
        const rowLoc = r.locationIdOrName
          ? findLocationByIdOrName(r.locationIdOrName, locationIndex)
          : undefined;
        const resolvedLocId =
          rowLoc && rowLoc.activeStatus === 'Active'
            ? rowLoc.locationId
            : !r.locationIdOrName
              ? locationId
              : '';
        if (!resolvedLocId) {
          missingLocationRows += 1;
          unmatched += 1;
          continue;
        }
        if (!proj || !item) {
          unmatched += 1;
          continue;
        }
        let matchedVariantId: string | undefined;
        let matchedVariantSku: string | undefined;
        if (r.variantIdOrSku) {
          const needle = r.variantIdOrSku.trim().toLowerCase();
          const v = (db.variants || []).find(
            (cand) =>
              cand.itemId === item.itemId &&
              (cand.variantId.toLowerCase() === needle || cand.variantSku.toLowerCase() === needle),
          );
          if (v) {
            matchedVariantId = v.variantId;
            matchedVariantSku = v.variantSku;
          } else {
            matchedVariantSku = r.variantIdOrSku.trim();
          }
        }
        const key = `${proj.projectId}::${resolvedLocId}::${r.openingDate}`;
        const grp = grouped.get(key) || {
          openingDate: r.openingDate,
          projectId: proj.projectId,
          locationId: resolvedLocId,
          lines: [],
        };
        grp.lines.push({
          itemId: item.itemId,
          variantId: matchedVariantId,
          variantSku: matchedVariantSku,
          itemQuantity: r.quantity,
          remarks: r.remarks,
        });
        grouped.set(key, grp);
      }

      if (grouped.size === 0) {
        throw new Error(
          missingLocationRows > 0
            ? `${LOCATION_REQUIRED_MESSAGE} (${missingLocationRows} row(s) missing a valid active Location.)`
            : 'No rows matched valid Project, Item, and active Location. Select a default Location above or include an active Location column in Excel.',
        );
      }

      let importedLines = 0;
      for (const grp of grouped.values()) {
        await apiRequest('/api/opening-stock', {
          method: 'POST',
          body: JSON.stringify(grp),
        });
        importedLines += grp.lines.length;
      }

      onNotify(
        'success',
        `Imported ${importedLines} opening stock entries.${
          unmatched > 0
            ? ` (${unmatched} skipped${missingLocationRows > 0 ? `, including ${missingLocationRows} without valid Location` : ''})`
            : ''
        }`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
      e.target.value = '';
    }
  };

  const handleAdminEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    if (!editLocationId) {
      setEditLocationError(LOCATION_REQUIRED_MESSAGE);
      onNotify('error', LOCATION_REQUIRED_MESSAGE);
      return;
    }
    setEditLocationError('');
    if (!editReason.trim()) {
      onNotify('error', 'Audit trail reason is required to modify opening stock.');
      return;
    }
    try {
      await apiRequest(`/api/opening-stock/${encodeURIComponent(editingEntry.openingEntryId)}`, {
        method: 'PUT',
        body: JSON.stringify({
          itemQuantity: Number(editQty),
          locationId: editLocationId,
          auditReason: editReason,
        }),
      });
      onNotify('success', `Updated ${editingEntry.openingEntryId} with audit trail.`);
      setEditingEntry(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingEntry) return;
    setDeleting(true);
    try {
      const locInfo = resolveEntryLocation(deletingEntry, locationIndex);
      await apiRequest(`/api/opening-stock/${encodeURIComponent(deletingEntry.openingEntryId)}`, {
        method: 'DELETE',
        body: JSON.stringify({ auditReason: deleteReason.trim() || 'Admin deletion' }),
      });
      onNotify(
        'success',
        `Deleted opening entry ${deletingEntry.openingEntryId} (Location: ${locInfo.locationName}).`,
      );
      setDeletingEntry(null);
      setDeleteReason('');
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-[#0B2E59]">Opening Stock Register</h1>
          <p className="text-xs text-slate-500">
            Project-wise initial stock balances · Edits restricted to Administrators with mandatory audit log
          </p>
        </div>
        {canCreate && (
          <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0">
            <FileSpreadsheet className="h-4 w-4 text-[#1E3A8A]" />
            <span>Import Opening Stock (.xlsx)</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleExcelImport}
              className="hidden"
            />
          </label>
        )}
      </div>

      {canCreate && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-[#0B2E59]">
            Record Project-wise Opening Stock (Multi-Item)
          </h2>

          <div className="grid gap-4 md:grid-cols-4">
            <div>
              <label htmlFor="op-date" className="mb-1.5 block text-xs font-medium text-slate-700">
                Opening Date *
              </label>
              <input
                id="op-date"
                type="date"
                required
                value={openingDate}
                onChange={(e) => setOpeningDate(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div>
              <SearchableSelect
                id="op-project"
                label="Project"
                required
                options={projectOptions}
                value={projectId}
                onChange={setProjectId}
                placeholder="Select project..."
              />
            </div>
            <div>
              <SearchableSelect
                id="op-location"
                label="Location"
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
              <label htmlFor="op-remarks" className="mb-1.5 block text-xs font-medium text-slate-700">
                Transaction Remarks
              </label>
              <input
                id="op-remarks"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="e.g. FY 2026-27 carry-forward"
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
          </div>

          <div className="space-y-2">
            {lines.map((line, idx) => {
              const selectedItem = db.items.find((i) => i.itemId === line.itemId);
              const variantOpts = getVariantOptionsForItem(line.itemId);
              const requiresVariant = selectedItem?.variantTracking === 'Yes';
              const showVariantSelect = requiresVariant || variantOpts.length > 0;
              return (
                <div
                  key={idx}
                  className="grid items-end gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 md:grid-cols-12"
                >
                  <div className={showVariantSelect ? 'md:col-span-4' : 'md:col-span-6'}>
                    <SearchableSelect
                      label="Item"
                      required={idx === 0}
                      options={itemOptions}
                      value={line.itemId}
                      onChange={(val) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, itemId: val, variantId: '' } : l)),
                        )
                      }
                      placeholder="Select item..."
                    />
                  </div>
                  {showVariantSelect && (
                    <div className="md:col-span-3">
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
                          variantOpts.length === 0 ? 'No variants created' : 'Select variant...'
                        }
                      />
                    </div>
                  )}
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Quantity {selectedItem ? `(${selectedItem.unit})` : ''}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={line.itemQuantity}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, itemQuantity: e.target.value } : l)),
                        )
                      }
                      placeholder="0"
                      className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs"
                    />
                  </div>
                  <div className={showVariantSelect ? 'md:col-span-2' : 'md:col-span-3'}>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Line Remarks
                    </label>
                    <input
                      value={line.remarks}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, remarks: e.target.value } : l)),
                        )
                      }
                      className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs"
                    />
                  </div>
                  <div className="flex justify-end md:col-span-1">
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveLine(idx)}
                        aria-label={`Remove line ${idx + 1}`}
                        className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleAddLine}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Item Line
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 rounded-lg bg-[#0B2E59] px-5 text-xs font-medium text-white hover:bg-[#12417A] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Opening Stock'}
            </button>
          </div>
        </form>
      )}

      {/* Opening Stock Ledger */}
      {!canView ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-xs text-amber-900">
          <p className="font-bold">Opening Stock List Hidden (Add-Only Mode)</p>
          <p className="mt-1 text-amber-800">
            You do not have <span className="font-semibold">Opening Stock View</span> permission. Existing records are hidden, but you can submit new entries using the form above if enabled.
          </p>
        </section>
      ) : (
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5">
        {missingLocationCount > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>{missingLocationCount}</strong> historical opening stock record
                {missingLocationCount === 1 ? ' is' : 's are'} missing a Location. Edit them to
                assign an active Location.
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
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-[#0B2E59]">
            Opening Stock Entries ({filteredOpeningEntries.length})
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <SearchableSelect
              ariaLabel="Filter opening stock by project"
              size="xs"
              className="w-48 sm:w-52"
              placeholder="All Projects"
              searchPlaceholder="Search project..."
              value={filterProject}
              onChange={setFilterProject}
              options={[
                { value: '', label: 'All Projects' },
                ...db.projects.map((p) => ({
                  value: p.projectId,
                  label: `${p.projectId} — ${p.projectName}`,
                  keywords: `${p.projectId} ${p.projectName}`,
                })),
              ]}
            />
            <SearchableSelect
              ariaLabel="Filter opening stock by location"
              size="xs"
              className="w-44"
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
            <SearchableSelect
              ariaLabel="Filter opening stock by item"
              size="xs"
              className="w-48 sm:w-52"
              placeholder="All Items"
              searchPlaceholder="Search item..."
              value={filterItem}
              onChange={setFilterItem}
              options={[
                { value: '', label: 'All Items' },
                ...db.items.map((it) => ({
                  value: it.itemId,
                  label: `${it.itemCode} — ${it.itemName}`,
                  sublabel: it.categoryName || undefined,
                  keywords: `${it.itemCode} ${it.itemName} ${it.itemId}`,
                })),
              ]}
            />
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="Search opening..."
                aria-label="Search Opening Stock"
                className="h-8 w-44 rounded-lg border border-slate-300 pl-8 pr-2.5 text-xs"
              />
            </div>
            {canExport && (
              <button
                type="button"
                onClick={() =>
                  exportTableToExcel(
                    'MagicBus_Opening_Stock',
                    'Opening Stock',
                    ['Entry ID', 'Opening Date', 'Project ID', 'Project Name', 'Location ID', 'Location Name', 'Item Code', 'Item Name', 'Variant SKU', 'Quantity', 'Unit', 'Entered By', 'Remarks'],
                    filteredOpeningEntries.map((e) => {
                      const loc = resolveEntryLocation(e, locationIndex);
                      return [
                        e.openingEntryId,
                        e.openingDate,
                        e.projectId,
                        projectMap.get(e.projectId)?.projectName || e.projectName,
                        loc.locationId,
                        loc.locationName,
                        e.itemCode,
                        e.itemName,
                        e.variantSku || variantMap.get(e.variantId || '')?.variantSku || '',
                        e.itemQuantity,
                        e.unit,
                        e.enteredBy,
                        e.remarks,
                      ];
                    }),
                  )
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 text-emerald-700" />
                Export Excel
              </button>
            )}
          </div>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-3 font-medium">Entry ID</th>
                <th className="py-2.5 pr-3 font-medium">Opening Date</th>
                <th className="py-2.5 pr-3 font-medium">Project</th>
                <th className="py-2.5 pr-3 font-medium">Location</th>
                <th className="py-2.5 pr-3 font-medium">Item Code</th>
                <th className="py-2.5 pr-3 font-medium">Item Name</th>
                <th className="py-2.5 pr-3 font-medium">Variant</th>
                <th className="py-2.5 pr-3 text-right font-medium">Quantity</th>
                <th className="py-2.5 pr-3 font-medium">Entered By</th>
                <th className="py-2.5 pr-3 font-medium">Remarks</th>
                {isAdmin && <th className="py-2.5 text-right font-medium">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOpeningEntries.map((entry, idx) => {
                const variantObj = entry.variantId ? variantMap.get(entry.variantId) : undefined;
                const resolvedLoc = resolveEntryLocation(entry, locationIndex);
                const variantDisplay =
                  entry.variantId === LEGACY_UNSPECIFIED_VARIANT_ID
                    ? 'LEGACY-UNSPECIFIED'
                    : variantObj
                      ? getVariantDisplayLabel(variantObj)
                      : entry.variantSku || '—';
                const rowKey = entry.openingEntryId
                  ? `${entry.openingEntryId}-${idx}`
                  : `${entry.projectId}-${entry.itemId}-${entry.variantId || ''}-${entry.openingDate}-${entry.locationId || ''}-${idx}`;
                const editLabel = entry.openingEntryId
                  ? `Edit opening entry ${entry.openingEntryId}`
                  : `Edit opening entry ${entry.projectId} ${entry.itemCode || entry.itemName} row ${idx + 1}`;
                return (
                <tr key={rowKey} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-mono text-slate-600">{entry.openingEntryId || '—'}</td>
                  <td className="py-2.5 pr-3 font-mono text-slate-600">{entry.openingDate}</td>
                  <td className="py-2.5 pr-3 text-slate-800">
                    <span className="font-mono text-slate-500">{entry.projectId}</span> ·{' '}
                    {projectMap.get(entry.projectId)?.projectName || entry.projectName}
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    {resolvedLoc.isUnspecified ? (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {resolvedLoc.locationName}
                      </span>
                    ) : (
                      <span className="text-slate-700">{resolvedLoc.locationName}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-700">{entry.itemCode}</td>
                  <td className="py-2.5 pr-3 font-medium text-slate-900">{entry.itemName}</td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-[#1E3A8A]">
                    {variantDisplay}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-medium text-slate-900">
                    {entry.itemQuantity} {entry.unit}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600">
                    {entry.enteredBy}
                    {entry.modifiedBy && (
                      <span className="block text-[11px] text-amber-700">
                        Edited by {entry.modifiedBy}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-500">{entry.remarks}</td>
                  {isAdmin && (
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEntry(entry);
                              setEditQty(String(entry.itemQuantity));
                              setEditLocationId(entry.locationId || '');
                              setEditLocationError('');
                              setEditReason('');
                            }}
                            aria-label={editLabel}
                            title="Edit / Assign Location"
                            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeletingEntry(entry);
                              setDeleteReason('');
                            }}
                            aria-label={`Delete opening entry ${entry.openingEntryId}`}
                            title="Delete Opening Entry"
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
          aria-label="Edit Opening Entry"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleAdminEditSave}
            className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-6 space-y-4"
          >
            <h2 className="text-base font-semibold text-[#0B2E59]">
              Audit-Controlled Opening Edit ({editingEntry.openingEntryId})
            </h2>
            <p className="text-xs text-slate-600">
              {formatProjectLabel(
                editingEntry.projectId,
                projectMap.get(editingEntry.projectId)?.projectName || editingEntry.projectName,
              )}{' '}
              · {editingEntry.itemName}
            </p>
            <div>
              <label htmlFor="edit-op-qty" className="mb-1 block text-xs font-medium text-slate-700">
                Corrected Quantity ({editingEntry.unit})
              </label>
              <input
                id="edit-op-qty"
                type="number"
                min={0}
                required
                value={editQty}
                onChange={(e) => setEditQty(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
            <div>
              <SearchableSelect
                id="edit-op-location"
                label="Location"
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
              <label htmlFor="edit-op-reason" className="mb-1 block text-xs font-medium text-slate-700">
                Audit Reason <span className="text-red-600">*</span>
              </label>
              <input
                id="edit-op-reason"
                required
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="State verification reason for audit log"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-medium text-white hover:bg-[#12417A]"
              >
                Save Correction
              </button>
            </div>
          </form>
        </div>
      )}

      {deletingEntry && (() => {
        const delLoc = resolveEntryLocation(deletingEntry, locationIndex);
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm Delete Opening Stock"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#0B2E59]">
                Confirm Delete Opening Stock
              </h2>
              <p className="text-xs text-slate-600">
                Are you sure you want to permanently delete opening stock entry{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {deletingEntry.openingEntryId}
                </span>
                ? This action will be recorded in the Audit Log.
              </p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div>
                  <dt className="text-[11px] text-slate-500">Project</dt>
                  <dd className="font-medium text-slate-900">
                    {formatProjectLabel(
                      deletingEntry.projectId,
                      projectMap.get(deletingEntry.projectId)?.projectName || deletingEntry.projectName,
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Location</dt>
                  <dd className={`font-semibold ${delLoc.isUnspecified ? 'text-amber-700' : 'text-[#082B50]'}`}>
                    {delLoc.locationName}
                    {delLoc.locationCode ? ` (${delLoc.locationCode})` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Item</dt>
                  <dd className="font-medium text-slate-900">{deletingEntry.itemName}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Quantity</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {deletingEntry.itemQuantity} {deletingEntry.unit}
                  </dd>
                </div>
              </dl>
              <div>
                <label htmlFor="delete-op-reason" className="mb-1 block text-xs font-medium text-slate-700">
                  Audit Reason
                </label>
                <input
                  id="delete-op-reason"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Optional reason for deleting this entry"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeletingEntry(null)}
                  className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Keep Record
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="h-9 rounded-lg bg-red-600 px-4 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {deleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
