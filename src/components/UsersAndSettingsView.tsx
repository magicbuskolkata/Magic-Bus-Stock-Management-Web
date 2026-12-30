import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  Edit3,
  ExternalLink,
  MapPin,
  PlugZap,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Tag,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import type {
  CanonicalUserRole,
  GranularPermissionGroupKey,
  GranularPermissionKey,
  GranularPermissionRecord,
  OperatorIdentity,
  StockDatabase,
  UserAccount,
  UserPermissionLevel,
  UserPermissionsMigrationLog,
  UserRole,
} from '../types/inventory';
import { ApiError, apiRequest, fileToBase64, getGasSessionToken } from '../utils/apiClient';
import {
  ALL_LOCATIONS_VALUE,
  AUTH_ERROR_MESSAGES,
  CANONICAL_ROLES,
  GRANULAR_PERMISSION_KEYS,
  PERMISSION_LEVELS,
  buildTemplatePermissionsForRole,
  countActivePermissionAdmins,
  createEmptyModulePermissions,
  getGranularPermissionGroups,
  hasGranularPermission,
  isOfficialMagicBusEmail,
  normalizeModulePermissions,
  normalizeOfficialEmail,
  normalizePermissionLevel,
  normalizeUserRole,
  summarizeUserPermissionCount,
} from '../utils/userPermissions';
import { SearchableSelect } from './SearchableSelect';
import {
  getDefaultStockGasUrl,
  getGasConfig,
  setGasConfig,
  testGasWebAppHealth,
  validateGasWebAppUrl,
  type GasHealthResult,
} from '../utils/gasBridge';
import {
  connectGoogleWorkspaceForSync,
  disconnectGoogleWorkspace,
  subscribeGoogleSyncAccount,
  type ConnectedGoogleAccount,
} from '../utils/googleWorkspaceSync';
import {
  getVariantDisplayLabel,
  LEGACY_UNSPECIFIED_VARIANT_ID,
} from '../utils/stockEngine';

interface UsersViewProps {
  db: StockDatabase;
  userRole: UserRole;
  currentUser?: OperatorIdentity;
  currentUserId?: string;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
}

interface UserFormState {
  userName: string;
  email: string;
  location: string;
  role: CanonicalUserRole;
  permission: UserPermissionLevel;
  activeStatus: 'Active' | 'Inactive';
  department: string;
  remarks: string;
  modulePermissions: GranularPermissionRecord;
}

const PERMISSION_GROUPS = getGranularPermissionGroups();

function createDefaultForm(defaultLocation: string): UserFormState {
  return {
    userName: '',
    email: '',
    location: defaultLocation,
    role: 'Store Officer',
    permission: 'Custom',
    activeStatus: 'Active',
    department: '',
    remarks: '',
    modulePermissions: createEmptyModulePermissions(),
  };
}

export function UsersManagementView({
  db,
  userRole: _userRole,
  currentUser,
  currentUserId,
  onRefresh,
  onNotify,
}: UsersViewProps) {
  const canManage = hasGranularPermission(currentUser, 'userPermissions.manage');
  const canViewAudit = hasGranularPermission(currentUser, 'audit.view');

  const locationOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string }>();
    for (const loc of db.locations || []) {
      if (loc.activeStatus === 'Inactive') continue;
      const id = String(loc.locationId || '').trim();
      if (!id) continue;
      const name = String(loc.locationName || '').trim();
      map.set(id, { value: id, label: name ? `${id} — ${name}` : id });
    }
    return Array.from(map.values()).sort((a, b) => a.value.localeCompare(b.value));
  }, [db.locations]);

  const locationLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const loc of db.locations || []) {
      const id = String(loc.locationId || '').trim();
      const name = String(loc.locationName || '').trim();
      if (id) map.set(id.toLowerCase(), name ? `${id} — ${name}` : id);
    }
    return map;
  }, [db.locations]);

  const formatUserLocationLabel = (raw?: string | null): string => {
    const clean = String(raw || '').trim();
    if (!clean) return '—';
    if (clean.toLowerCase() === ALL_LOCATIONS_VALUE.toLowerCase() || clean.toLowerCase() === 'all') {
      return ALL_LOCATIONS_VALUE;
    }
    return clean
      .split(/[,;]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((tok) => locationLabelMap.get(tok.toLowerCase()) || tok)
      .join(', ');
  };

  const filterLocationOptions = useMemo(() => {
    const fromUsers = db.users.map((u) => String(u.location || '').trim()).filter(Boolean);
    const ids = locationOptions.map((o) => o.value);
    return Array.from(new Set([ALL_LOCATIONS_VALUE, ...ids, ...fromUsers])).sort(
      (a, b) => {
        if (a === ALL_LOCATIONS_VALUE) return -1;
        if (b === ALL_LOCATIONS_VALUE) return 1;
        return a.localeCompare(b);
      },
    );
  }, [db.users, locationOptions]);

  const [searchQuery, setSearchQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Inactive'>('All');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [form, setForm] = useState<UserFormState>(() =>
    createDefaultForm(locationOptions[0]?.value || ''),
  );
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<UserAccount | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationLog, setMigrationLog] = useState<UserPermissionsMigrationLog | null>(null);

  const kpiStats = useMemo(() => {
    const total = db.users.length;
    const active = db.users.filter((u) => u.activeStatus === 'Active').length;
    const inactive = total - active;
    return { total, active, inactive };
  }, [db.users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.users.filter((u) => {
      if (q) {
        const hay = `${u.userName} ${u.email} ${u.userId} ${u.location || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (locationFilter) {
        const locVal = String(u.location || ALL_LOCATIONS_VALUE).trim();
        if (locVal.toLowerCase() !== locationFilter.toLowerCase()) return false;
      }
      if (roleFilter) {
        if (normalizeUserRole(u.role) !== roleFilter) return false;
      }
      if (statusFilter !== 'All' && u.activeStatus !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [db.users, searchQuery, locationFilter, roleFilter, statusFilter]);

  const openAddModal = () => {
    setEditingUser(null);
    setForm(createDefaultForm(locationOptions[0]?.value || ''));
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (u: UserAccount) => {
    const canonicalRole = normalizeUserRole(u.role);
    const perm = normalizePermissionLevel(u.permission, u.role);
    setEditingUser(u);
    setForm({
      userName: u.userName || '',
      email: u.email || '',
      location: String(u.location || '').trim(),
      role: canonicalRole,
      permission: perm,
      activeStatus: u.activeStatus || 'Active',
      department: u.department || '',
      remarks: u.remarks || '',
      modulePermissions: normalizeModulePermissions(u.modulePermissions),
    });
    setFormError('');
    setModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
    setEditingUser(null);
    setFormError('');
  };

  const togglePermissionFlag = (key: GranularPermissionKey) => {
    setForm((prev) => ({
      ...prev,
      modulePermissions: {
        ...prev.modulePermissions,
        [key]: prev.modulePermissions[key] !== true,
      },
    }));
  };

  const setGroupPermissions = (groupKey: GranularPermissionGroupKey, value: boolean) => {
    const grp = PERMISSION_GROUPS.find((g) => g.group === groupKey);
    if (!grp) return;
    setForm((prev) => {
      const next = { ...prev.modulePermissions };
      for (const mod of grp.modules) {
        for (const f of mod.fields) {
          next[f.key] = value;
        }
      }
      return { ...prev, modulePermissions: next };
    });
  };

  const setAllPermissions = (value: boolean) => {
    const next = createEmptyModulePermissions();
    for (const k of GRANULAR_PERMISSION_KEYS) {
      next[k] = value;
    }
    setForm((prev) => ({ ...prev, modulePermissions: next }));
  };

  const handleApplyRoleTemplate = () => {
    const template = buildTemplatePermissionsForRole(form.role, form.permission);
    setForm((prev) => ({ ...prev, modulePermissions: template }));
  };

  const handleMigrateSheet = async () => {
    setMigrating(true);
    try {
      const res = await apiRequest<{ ok?: boolean; migration?: UserPermissionsMigrationLog }>(
        '/api/users/migrate-permissions',
        { method: 'POST' },
      );
      if (res?.migration) {
        setMigrationLog(res.migration);
        onNotify(
          'success',
          res.migration.idempotentNoOp
            ? 'User Permissions sheet is already up to date (all 76 columns verified).'
            : `Migration complete: added ${res.migration.addedColumns.length} column(s), initialized ${res.migration.initializedCells} cell(s) to FALSE.`,
        );
      } else {
        onNotify('success', 'User Permissions sheet verified.');
      }
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message || 'Migration failed.');
    } finally {
      setMigrating(false);
    }
  };

  const canAssignAllLocations = form.role === 'Admin' && form.permission === 'Full Access';
  const editingIsLastPermAdmin = Boolean(
    editingUser &&
      editingUser.activeStatus !== 'Inactive' &&
      editingUser.modulePermissions?.['userPermissions.manage'] === true &&
      countActivePermissionAdmins(db.users, [editingUser.userId]) === 0,
  );

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanName = form.userName.trim();
    const cleanEmail = normalizeOfficialEmail(form.email);
    const cleanLocation = form.location.trim();

    if (!cleanName) {
      setFormError('Employee Name is required.');
      return;
    }
    if (!isOfficialMagicBusEmail(cleanEmail)) {
      setFormError(AUTH_ERROR_MESSAGES.INVALID_DOMAIN);
      return;
    }
    if (!cleanLocation) {
      setFormError(AUTH_ERROR_MESSAGES.LOCATION_REQUIRED);
      return;
    }
    if (cleanLocation === ALL_LOCATIONS_VALUE && !canAssignAllLocations) {
      setFormError('Only Admin users with Full Access can be assigned "All Locations".');
      return;
    }
    if (
      editingIsLastPermAdmin &&
      (form.activeStatus === 'Inactive' ||
        form.modulePermissions['userPermissions.manage'] !== true)
    ) {
      setFormError(
        'At least one active user with User Permissions Manage enabled must remain in the system.',
      );
      return;
    }

    const payload = {
      userName: cleanName,
      email: cleanEmail,
      location: cleanLocation,
      role: form.role,
      permission: form.role === 'Viewer' ? 'Read Only' : form.permission,
      activeStatus: form.activeStatus,
      department: form.department.trim(),
      remarks: form.remarks.trim(),
      modulePermissions: normalizeModulePermissions(form.modulePermissions),
    };

    setSaving(true);
    try {
      if (editingUser) {
        await apiRequest(`/api/users/${encodeURIComponent(editingUser.userId)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Updated access permissions for ${cleanName}.`);
      } else {
        await apiRequest('/api/users', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Authorised user ${cleanName} (${cleanEmail}) added.`);
      }
      setModalOpen(false);
      setEditingUser(null);
      await onRefresh();
    } catch (err) {
      const msg = (err as Error).message || 'Unable to save user record.';
      setFormError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async (u: UserAccount) => {
    const nextStatus = u.activeStatus === 'Active' ? 'Inactive' : 'Active';
    try {
      await apiRequest(`/api/users/${encodeURIComponent(u.userId)}`, {
        method: 'PUT',
        body: JSON.stringify({ activeStatus: nextStatus }),
      });
      onNotify(
        'success',
        nextStatus === 'Inactive'
          ? `${u.userName} deactivated. Active sessions revoked immediately.`
          : `${u.userName} reactivated.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/users/${encodeURIComponent(deleteTarget.userId)}`, {
        method: 'DELETE',
      });
      onNotify(
        'success',
        `${deleteTarget.userName} marked Inactive (soft-deleted) to preserve audit history.`,
      );
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D8E2EE] bg-white p-5">
        <div>
          <h1 className="text-xl font-bold text-[#0B2E59]">
            User Access Management &amp; Audit Trail
          </h1>
          <p className="mt-0.5 text-xs text-[#5A6F87]">
            Official <span className="font-mono font-semibold text-[#0B2E59]">@magicbusindia.org</span> accounts, location-based access control, roles &amp; permissions synced to <span className="font-semibold">User Permissions</span>
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={migrating}
              onClick={handleMigrateSheet}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#D8E2EE] bg-white px-3.5 text-xs font-semibold text-[#0B2E59] transition-colors hover:bg-[#F4F7FB] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${migrating ? 'animate-spin' : ''}`} />
              <span>{migrating ? 'Checking Sheet...' : 'Migrate Sheet Columns'}</span>
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#12417A]"
            >
              <UserPlus className="h-4 w-4 text-[#F5B800]" />
              <span>Add User Permission</span>
            </button>
          </div>
        )}
      </div>

      {migrationLog && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#15803D]/30 bg-[#E7F5EC] px-4 py-2.5 text-xs text-[#0B2E59]"
        >
          <span>
            <strong className="text-[#15803D]">Sheet Migration Status:</strong>{' '}
            {migrationLog.idempotentNoOp
              ? `All 76 columns verified in "${migrationLog.sheetName}". No changes needed (${migrationLog.existingRowsPreserved} row(s) preserved).`
              : `Added ${migrationLog.addedColumns.length} missing column(s) to "${migrationLog.sheetName}", initialized ${migrationLog.initializedCells} blank boolean cell(s) to FALSE, and preserved ${migrationLog.existingRowsPreserved} existing row(s).`}
          </span>
          <button
            type="button"
            onClick={() => setMigrationLog(null)}
            className="text-xs font-semibold text-[#0B2E59] underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[#5A6F87]">Total Users</p>
            <Users className="h-4 w-4 text-[#0B2E59]" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#0B2E59]">{kpiStats.total}</p>
        </div>
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[#5A6F87]">Active Users</p>
            <UserCheck className="h-4 w-4 text-[#15803D]" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#15803D]">{kpiStats.active}</p>
        </div>
        <div className="rounded-xl border border-[#D8E2EE] bg-white p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[#5A6F87]">Inactive Users</p>
            <UserX className="h-4 w-4 text-[#DC2626]" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#DC2626]">{kpiStats.inactive}</p>
        </div>
      </div>

      {/* Registered Users Table & Filters */}
      <section className="rounded-2xl border border-[#D8E2EE] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8E2EE] pb-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0B2E59]">
            <Shield className="h-4 w-4 text-[#12417A]" />
            <span>Authorized Staff Directory ({filteredUsers.length})</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#5A6F87]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or email..."
                aria-label="Search users by name or email"
                className="h-9 w-52 rounded-lg border border-[#D8E2EE] bg-white pr-3 pl-8 text-xs focus:border-[#12417A] focus:outline-none"
              />
            </div>
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              aria-label="Filter by location"
              className="h-9 rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs text-[#0F2942] focus:border-[#12417A] focus:outline-none"
            >
              <option value="">All Assigned Locations</option>
              {filterLocationOptions.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label="Filter by role"
              className="h-9 rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs text-[#0F2942] focus:border-[#12417A] focus:outline-none"
            >
              <option value="">All Roles</option>
              {CANONICAL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'All' | 'Active' | 'Inactive')
              }
              aria-label="Filter by status"
              className="h-9 rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs text-[#0F2942] focus:border-[#12417A] focus:outline-none"
            >
              <option value="All">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#D8E2EE] text-[#5A6F87]">
                <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Employee</th>
                <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Official Email ID</th>
                <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Location</th>
                <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Role</th>
                <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Permission</th>
                <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Status</th>
                <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Last Updated</th>
                {canManage && (
                  <th className="py-2.5 text-right font-semibold whitespace-nowrap">Actions</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td
                    colSpan={canManage ? 8 : 7}
                    className="py-8 text-center text-xs text-[#5A6F87]"
                  >
                    No user accounts match the current search and filter criteria.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isSelf = Boolean(currentUserId && u.userId === currentUserId);
                  const canonicalRole = normalizeUserRole(u.role);
                  const perm = normalizePermissionLevel(u.permission, u.role);
                  const updatedStamp = u.modifiedDate || u.addedDate || u.lastLoginTime || '';
                  return (
                    <tr key={u.userId} className="hover:bg-[#F4F7FB]/60">
                      <td className="py-3 pr-3">
                        <span className="block font-semibold text-[#0B2E59] whitespace-nowrap">
                          {u.userName}
                        </span>
                        <span className="block font-mono text-[10.5px] text-[#5A6F87] whitespace-nowrap">
                          {u.userId}
                          {u.department ? ` · ${u.department}` : ''}
                        </span>
                      </td>
                      <td
                        className="py-3 pr-3 text-[#0F2942] max-w-[240px] truncate"
                        title={u.email}
                      >
                        {u.email}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-[#0F2942]">
                          <MapPin className="h-3.5 w-3.5 text-[#5A6F87] shrink-0" />
                          <span>{formatUserLocationLabel(u.location)}</span>
                        </span>
                      </td>
                      <td className="py-3 pr-3 font-medium text-[#0B2E59] whitespace-nowrap">
                        {canonicalRole}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        {(() => {
                          const counts = summarizeUserPermissionCount(u.modulePermissions);
                          return (
                            <>
                              <span className="font-semibold text-[#0B2E59] tabular-nums">
                                {counts.granted}/{counts.total}
                              </span>
                              <span className="ml-1.5 text-[10.5px] text-[#5A6F87]">flags</span>
                            </>
                          );
                        })()}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold ${
                            u.activeStatus === 'Active'
                              ? 'border-[#15803D]/25 bg-[#E7F5EC] text-[#15803D]'
                              : 'border-[#DC2626]/30 bg-[#FDECEC] text-[#DC2626]'
                          }`}
                        >
                          {u.activeStatus}
                        </span>
                      </td>
                      <td className="py-3 pr-3 font-mono text-[11px] text-[#5A6F87] whitespace-nowrap">
                        {updatedStamp ? updatedStamp.slice(0, 10) : '—'}
                      </td>
                      {canManage && (
                        <td className="py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(u)}
                              title={`Edit ${u.userName}`}
                              aria-label={`Edit ${u.userName}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#D8E2EE] bg-white text-[#0B2E59] hover:bg-[#F4F7FB]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => handleStatusToggle(u)}
                              title={
                                isSelf
                                  ? 'You cannot deactivate your own active account'
                                  : u.activeStatus === 'Active'
                                    ? `Deactivate ${u.userName}`
                                    : `Activate ${u.userName}`
                              }
                              aria-label={
                                u.activeStatus === 'Active'
                                  ? `Deactivate ${u.userName}`
                                  : `Activate ${u.userName}`
                              }
                              className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors disabled:opacity-40 ${
                                u.activeStatus === 'Active'
                                  ? 'border-[#D8E2EE] bg-white text-[#B45309] hover:bg-[#FEF6E0]'
                                  : 'border-[#15803D]/30 bg-[#E7F5EC] text-[#15803D] hover:bg-[#D7EFE6]'
                              }`}
                            >
                              <Power className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => setDeleteTarget(u)}
                              title={
                                isSelf
                                  ? 'You cannot delete your own active account'
                                  : `Delete (deactivate) ${u.userName}`
                              }
                              aria-label={`Delete ${u.userName}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#D8E2EE] bg-white text-[#DC2626] hover:bg-[#FDECEC] disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add / Edit User Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-modal-title"
          className="fixed inset-0 z-[1300] flex items-center justify-center bg-[#082B50]/60 p-4"
        >
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-[#D8E2EE] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#D8E2EE] pb-3">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[#0B2E59]" />
                <h2 id="user-modal-title" className="text-base font-bold text-[#0B2E59]">
                  {editingUser ? `Edit User — ${editingUser.userName}` : 'Add Authorized User'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close modal"
                className="rounded-md p-1 text-[#5A6F87] hover:bg-[#F4F7FB] hover:text-[#0B2E59]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="mt-4 space-y-4">
              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-[#DC2626]/35 bg-[#FDECEC] px-3 py-2 text-xs text-[#991B1B]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="u-name" className="mb-1 block text-xs font-semibold text-[#0F2942]">
                    Employee Name *
                  </label>
                  <input
                    id="u-name"
                    required
                    value={form.userName}
                    onChange={(e) => setForm({ ...form, userName: e.target.value })}
                    placeholder="Full name"
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] px-3 text-xs focus:border-[#12417A] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="u-email" className="mb-1 block text-xs font-semibold text-[#0F2942]">
                    Official Email ID *
                  </label>
                  <input
                    id="u-email"
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="name@magicbusindia.org"
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] px-3 text-xs focus:border-[#12417A] focus:outline-none"
                  />
                  <p className="mt-1 text-[10.5px] text-[#5A6F87]">
                    Must end with @magicbusindia.org
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="u-role" className="mb-1 block text-xs font-semibold text-[#0F2942]">
                    Role *
                  </label>
                  <select
                    id="u-role"
                    value={form.role}
                    onChange={(e) => {
                      const nextRole = e.target.value as CanonicalUserRole;
                      setForm((prev) => {
                        const nextPerm = nextRole === 'Viewer' ? 'Read Only' : prev.permission;
                        const allowAll = nextRole === 'Admin' && nextPerm === 'Full Access';
                        const nextLoc =
                          !allowAll && prev.location === ALL_LOCATIONS_VALUE
                            ? locationOptions[0]?.value || ''
                            : prev.location;
                        return { ...prev, role: nextRole, permission: nextPerm, location: nextLoc };
                      });
                    }}
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs focus:border-[#12417A] focus:outline-none"
                  >
                    {CANONICAL_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="u-perm" className="mb-1 block text-xs font-semibold text-[#0F2942]">
                    Permission *
                  </label>
                  <select
                    id="u-perm"
                    value={form.role === 'Viewer' ? 'Read Only' : form.permission}
                    disabled={form.role === 'Viewer'}
                    onChange={(e) => {
                      const nextPerm = e.target.value as UserPermissionLevel;
                      setForm((prev) => {
                        const allowAll = prev.role === 'Admin' && nextPerm === 'Full Access';
                        const nextLoc =
                          !allowAll && prev.location === ALL_LOCATIONS_VALUE
                            ? locationOptions[0]?.value || ''
                            : prev.location;
                        return { ...prev, permission: nextPerm, location: nextLoc };
                      });
                    }}
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs focus:border-[#12417A] focus:outline-none disabled:bg-slate-50"
                  >
                    {PERMISSION_LEVELS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="u-location" className="mb-1 block text-xs font-semibold text-[#0F2942]">
                    Assigned Location *
                  </label>
                  <select
                    id="u-location"
                    required
                    value={form.location}
                    onChange={(e) => setForm({ ...form, location: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs focus:border-[#12417A] focus:outline-none"
                  >
                    <option value="">Select Location</option>
                    {canAssignAllLocations && (
                      <option value={ALL_LOCATIONS_VALUE}>{ALL_LOCATIONS_VALUE}</option>
                    )}
                    {locationOptions.map((loc) => (
                      <option key={loc.value} value={loc.value}>
                        {loc.label}
                      </option>
                    ))}
                    {form.location &&
                      form.location !== ALL_LOCATIONS_VALUE &&
                      !locationOptions.some((o) => o.value === form.location) && (
                        <option value={form.location}>{form.location}</option>
                      )}
                  </select>
                </div>
                <div>
                  <label htmlFor="u-status" className="mb-1 block text-xs font-semibold text-[#0F2942]">
                    Status *
                  </label>
                  <select
                    id="u-status"
                    value={form.activeStatus}
                    disabled={Boolean(editingUser && currentUserId && editingUser.userId === currentUserId)}
                    onChange={(e) =>
                      setForm({ ...form, activeStatus: e.target.value as 'Active' | 'Inactive' })
                    }
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs focus:border-[#12417A] focus:outline-none disabled:bg-slate-50"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              {/* Grouped Module-Wise CRUD Permission Matrix */}
              <div className="space-y-3 rounded-xl border border-[#D8E2EE] bg-[#F4F7FB] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D8E2EE] pb-3">
                  <div>
                    <p className="text-xs font-bold text-[#0B2E59]">
                      Module-Wise CRUD Permission Matrix
                    </p>
                    <p className="text-[11px] text-[#5A6F87]">
                      Every checkbox is strictly independent — Add does not grant View/Edit/Delete; Export is independent of View.{' '}
                      <span className="font-semibold text-[#0B2E59] tabular-nums">
                        ({summarizeUserPermissionCount(form.modulePermissions).granted}/{GRANULAR_PERMISSION_KEYS.length} enabled)
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleApplyRoleTemplate}
                      className="rounded-md border border-[#0B2E59]/25 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0B2E59] hover:bg-[#FEF6E0]"
                    >
                      Apply {form.role} Template
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllPermissions(true)}
                      className="rounded-md border border-[#D8E2EE] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0F2942] hover:bg-slate-100"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllPermissions(false)}
                      className="rounded-md border border-[#D8E2EE] bg-white px-2.5 py-1 text-[11px] font-medium text-[#DC2626] hover:bg-[#FDECEC]"
                    >
                      Clear All
                    </button>
                  </div>
                </div>

                {PERMISSION_GROUPS.map((grp) => (
                  <div
                    key={grp.group}
                    className="rounded-lg border border-[#D8E2EE] bg-white p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                      <div>
                        <p className="text-xs font-bold text-[#0B2E59]">{grp.title}</p>
                        <p className="text-[10.5px] text-[#5A6F87]">{grp.description}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setGroupPermissions(grp.group, true)}
                          className="rounded border border-[#D8E2EE] bg-[#F4F7FB] px-2 py-0.5 text-[10.5px] font-semibold text-[#0B2E59] hover:bg-[#E2EBF6]"
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          onClick={() => setGroupPermissions(grp.group, false)}
                          className="rounded border border-[#D8E2EE] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#5A6F87] hover:bg-[#FDECEC] hover:text-[#DC2626]"
                        >
                          Clear All
                        </button>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {grp.modules.map((mod) => (
                        <div
                          key={mod.moduleKey}
                          className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-[180px] flex-1">
                            <p className="text-xs font-semibold text-[#0F2942]">
                              {mod.moduleLabel}
                            </p>
                            {mod.description && (
                              <p className="text-[10.5px] text-[#5A6F87]">{mod.description}</p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            {mod.fields.map((field) => {
                              const checked = form.modulePermissions[field.key] === true;
                              const isLockedLastAdminFlag =
                                editingIsLastPermAdmin && field.key === 'userPermissions.manage';
                              const actionLabel =
                                field.action === 'view'
                                  ? 'View'
                                  : field.action === 'add'
                                    ? 'Add'
                                    : field.action === 'edit'
                                      ? 'Edit'
                                      : field.action === 'delete'
                                        ? 'Delete'
                                        : field.action === 'export'
                                          ? 'Export'
                                          : 'Manage';
                              return (
                                <label
                                  key={field.key}
                                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                                    checked
                                      ? 'border-[#0B2E59]/40 bg-[#EFF5FC] text-[#0B2E59]'
                                      : 'border-[#D8E2EE] bg-white text-[#5A6F87]'
                                  } ${isLockedLastAdminFlag ? 'opacity-60 cursor-not-allowed' : ''}`}
                                  title={field.columnHeader}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={isLockedLastAdminFlag}
                                    onChange={() => togglePermissionFlag(field.key)}
                                    aria-label={field.label}
                                  />
                                  <span>{actionLabel}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                {editingIsLastPermAdmin && (
                  <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                    This is the last active user with <strong>User Permissions Manage</strong>. Deactivating or removing that permission is locked to prevent admin lockout.
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="u-dept" className="mb-1 block text-xs font-semibold text-[#0F2942]">
                    Department
                  </label>
                  <input
                    id="u-dept"
                    value={form.department}
                    onChange={(e) => setForm({ ...form, department: e.target.value })}
                    placeholder="Operations / Store"
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] px-3 text-xs focus:border-[#12417A] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="u-remarks" className="mb-1 block text-xs font-semibold text-[#0F2942]">
                    Remarks
                  </label>
                  <input
                    id="u-remarks"
                    value={form.remarks}
                    onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                    placeholder="Optional access notes"
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] px-3 text-xs focus:border-[#12417A] focus:outline-none"
                  />
                </div>
              </div>

              {editingUser && (
                <p className="rounded-lg border border-[#F5B800]/50 bg-[#FEF6E0] px-3 py-2 text-[11px] text-[#0B2E59]">
                  Changing a user&rsquo;s email, role, permission, location, or status immediately revokes their active sessions so the new policy applies right away.
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-[#D8E2EE] pt-4">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={saving}
                  className="h-9 rounded-lg border border-[#D8E2EE] bg-white px-4 text-xs font-semibold text-[#0F2942] hover:bg-[#F4F7FB]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingUser ? 'Save Changes' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Soft-Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-user-title"
          className="fixed inset-0 z-[1300] flex items-center justify-center bg-[#082B50]/60 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#D8E2EE] bg-white p-6 shadow-2xl">
            <h2 id="delete-user-title" className="text-base font-bold text-[#0B2E59]">
              Confirm User Removal
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#5A6F87]">
              Mark <span className="font-semibold text-[#0F2942]">{deleteTarget.userName}</span> ({deleteTarget.email}) as <span className="font-semibold text-[#DC2626]">Inactive</span>? Their active sessions will be revoked immediately, and their row remains in <span className="font-semibold">User Permissions</span> for audit history.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="h-9 rounded-lg border border-[#D8E2EE] bg-white px-4 text-xs font-semibold text-[#0F2942] hover:bg-[#F4F7FB]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="h-9 rounded-lg bg-[#DC2626] px-4 text-xs font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {deleting ? 'Removing...' : 'Deactivate & Remove Access'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audit Trail */}
      {canViewAudit && (
      <section className="rounded-2xl border border-[#D8E2EE] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#0B2E59]">System Audit Trail</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#D8E2EE] text-[#5A6F87]">
                <th className="py-2 pr-3 font-medium">Timestamp</th>
                <th className="py-2 pr-3 font-medium">User</th>
                <th className="py-2 pr-3 font-medium">Action</th>
                <th className="py-2 pr-3 font-medium">Entity</th>
                <th className="py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {db.auditLogs.slice(0, 40).map((log) => (
                <tr key={log.logId}>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#5A6F87]">
                    {log.timestamp.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-2 pr-3 font-medium text-[#0F2942]">{log.userName}</td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#12417A]">{log.action}</td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#5A6F87]">
                    {log.entityType} · {log.entityId}
                  </td>
                  <td className="py-2 text-[#0F2942]">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      )}
    </div>
  );
}

interface SettingsViewProps {
  db: StockDatabase;
  userRole: UserRole;
  currentUser?: OperatorIdentity;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function SettingsView({
  db,
  userRole: _userRole,
  currentUser,
  onRefresh,
  onNotify,
}: SettingsViewProps) {
  const isAdmin = hasGranularPermission(currentUser, 'settings.manage');
  const canManageBackups = hasGranularPermission(currentUser, 'backups.manage');
  const [settings, setSettings] = useState(() => ({
    ...db.settings,
    appsScriptWebAppUrl:
      db.settings.appsScriptWebAppUrl || getGasConfig().url || getDefaultStockGasUrl(),
    databaseFolderId: db.settings.databaseFolderId || '',
    spreadsheetId: db.settings.spreadsheetId || '',
  }));
  const [useGasBackend, setUseGasBackend] = useState<boolean>(() => getGasConfig().enabled);
  const [testingGas, setTestingGas] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [importingXlsx, setImportingXlsx] = useState(false);
  const [googleAccount, setGoogleAccount] = useState<ConnectedGoogleAccount | null>(null);
  const [needsGoogleAuth, setNeedsGoogleAuth] = useState(false);
  const workbookInputRef = useRef<HTMLInputElement | null>(null);
  const [gasHealth, setGasHealth] = useState<GasHealthResult | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return subscribeGoogleSyncAccount(setGoogleAccount);
  }, []);
  const [bundle, setBundle] = useState<{
    appsScriptCode: string;
    appsScriptSetupGuideMd: string;
    databaseSetupMd: string;
    driveSetupMd: string;
    githubDeployMd: string;
    userManualMd: string;
  } | null>(null);
  const [docTab, setDocTab] = useState<
    'gas' | 'setup' | 'db' | 'drive' | 'github' | 'manual'
  >('gas');

  useEffect(() => {
    setSettings({
      ...db.settings,
      appsScriptWebAppUrl:
        db.settings.appsScriptWebAppUrl || getGasConfig().url || getDefaultStockGasUrl(),
      databaseFolderId: db.settings.databaseFolderId || '',
      spreadsheetId: db.settings.spreadsheetId || '',
    });
  }, [db.settings]);

  useEffect(() => {
    if (!isAdmin) return;
    apiRequest<typeof bundle>('/api/deploy-bundle')
      .then(setBundle)
      .catch(() => {});
  }, [isAdmin]);

  const handleTestGasConnection = async () => {
    const url = settings.appsScriptWebAppUrl.trim();
    const check = validateGasWebAppUrl(url);
    if (!check.valid) {
      const errMsg = check.error || 'Enter a valid Google Apps Script Web App URL first.';
      setGasHealth({ ok: false, error: errMsg });
      onNotify('error', errMsg);
      return;
    }
    setTestingGas(true);
    setGasHealth(null);
    try {
      const health = await testGasWebAppHealth(check.cleanUrl, getGasSessionToken());
      if (!health.ok) {
        const errMsg = health.error || 'Health check failed.';
        setGasHealth({ ...health, ok: false, error: errMsg });
        onNotify('error', `Connection failed: ${errMsg}`);
        return;
      }

      const expectedSheetId = (settings.spreadsheetId || '').trim();
      const expectedFolderId = (settings.databaseFolderId || '').trim();
      if (!health.spreadsheetId || !health.databaseFolderId) {
        const ununifiedMsg =
          'This Apps Script deployment does not serve the standalone Stock_Code.gs backend yet (it did not return Stock spreadsheetId/databaseFolderId). Replace the script with apps_script/Stock_Code.gs and deploy a New Version.';
        setGasHealth({ ...health, ok: false, error: ununifiedMsg });
        onNotify('error', ununifiedMsg);
        return;
      }
      if (expectedSheetId && health.spreadsheetId !== expectedSheetId) {
        const mismatch = `Connected GAS returned Spreadsheet ID "${health.spreadsheetId}", expected "${expectedSheetId}".`;
        setGasHealth({ ...health, ok: false, error: mismatch });
        onNotify('error', mismatch);
        return;
      }
      if (expectedFolderId && health.databaseFolderId !== expectedFolderId) {
        const mismatch = `Connected GAS returned Database Folder ID "${health.databaseFolderId}", expected "${expectedFolderId}".`;
        setGasHealth({ ...health, ok: false, error: mismatch });
        onNotify('error', mismatch);
        return;
      }

      setGasHealth(health);
      const count = health.matchedSheetCount ?? health.sheetNames?.length ?? 18;
      const expectedCount = health.expectedSheets?.length ?? 18;
      onNotify(
        'success',
        `Connected to "${health.spreadsheetName || 'Stock Register'}" (${count}/${expectedCount} sheets verified).`,
      );
    } catch (err) {
      const msg = (err as Error).message || 'Unable to verify Apps Script connection.';
      setGasHealth({ ok: false, error: msg });
      onNotify('error', `Connection failed: ${msg}`);
    } finally {
      setTestingGas(false);
    }
  };

  const runSheetSyncPull = async (explicitGoogleToken?: string) => {
    const res = await apiRequest<{
      ok?: boolean;
      sheetName?: string;
      db?: StockDatabase;
      counts?: {
        items: number;
        projects: number;
        openingStock: number;
        inwardsStock: number;
        outwardsStock: number;
      };
    }>('/api/stock-sync/pull', {
      method: 'POST',
      headers: explicitGoogleToken
        ? { 'X-Google-Access-Token': explicitGoogleToken }
        : undefined,
      body: JSON.stringify({
        databaseFolderId: settings.databaseFolderId || '',
        spreadsheetId: settings.spreadsheetId || '',
        appsScriptWebAppUrl: settings.appsScriptWebAppUrl,
      }),
    });
    setNeedsGoogleAuth(false);
    await onRefresh();
    const c = res.counts;
    onNotify(
      'success',
      c
        ? `${res.sheetName || 'Stock Register'} synced: ${c.items} items, ${c.projects} projects, ${c.openingStock} opening, ${c.inwardsStock} GRNs, ${c.outwardsStock} issues.`
        : 'Stock Register synced with linked Google Sheet.',
    );
  };

  const handleSyncFromLinkedSheet = async () => {
    setSyncingSheet(true);
    try {
      await runSheetSyncPull();
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'GOOGLE_AUTH_REQUIRED' || err.code === 'GOOGLE_AUTH_EXPIRED')
      ) {
        setNeedsGoogleAuth(true);
      } else {
        onNotify('error', (err as Error).message);
      }
    } finally {
      setSyncingSheet(false);
    }
  };

  const handleConnectGoogleAndSync = async () => {
    setSyncingSheet(true);
    try {
      const { accessToken } = await connectGoogleWorkspaceForSync();
      await runSheetSyncPull(accessToken);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSyncingSheet(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    await disconnectGoogleWorkspace();
    onNotify('success', 'Disconnected Google Workspace sync session.');
  };

  const handleImportStockWorkbook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingXlsx(true);
    try {
      const base64Xlsx = await fileToBase64(file);
      const res = await apiRequest<{
        ok: boolean;
        counts: {
          items: number;
          projects: number;
          openingStock: number;
          inwardsStock: number;
          outwardsStock: number;
        };
      }>('/api/stock-sync/import-xlsx', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          base64Xlsx,
          databaseFolderId: settings.databaseFolderId || '',
          spreadsheetId: settings.spreadsheetId || '',
        }),
      });
      await onRefresh();
      onNotify(
        'success',
        `Updated Stock Management System from "${file.name}" (${res.counts.items} items, ${res.counts.projects} projects, ${res.counts.openingStock} opening, ${res.counts.inwardsStock} GRNs, ${res.counts.outwardsStock} issues).`,
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setImportingXlsx(false);
      e.target.value = '';
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = settings.appsScriptWebAppUrl.trim();
    if (useGasBackend) {
      const check = validateGasWebAppUrl(cleanUrl);
      if (!check.valid) {
        const errMsg =
          check.error || 'Enter a valid Google Apps Script Web App URL before enabling Live GAS Backend.';
        setGasHealth({ ok: false, error: errMsg });
        onNotify('error', errMsg);
        return;
      }
    }

    setSaving(true);
    try {
      const payloadToSave = {
        ...settings,
        appsScriptWebAppUrl: cleanUrl,
        useAppsScriptBackend: useGasBackend,
      };

      if (useGasBackend) {
        const health = await testGasWebAppHealth(cleanUrl, getGasSessionToken());
        if (!health.ok) {
          const errMsg = health.error || 'Apps Script health check failed.';
          setGasHealth({ ...health, ok: false, error: errMsg });
          onNotify('error', `Cannot enable Live GAS Backend: ${errMsg}`);
          return;
        }
        const expectedSheetId = (settings.spreadsheetId || '').trim();
        const expectedFolderId = (settings.databaseFolderId || '').trim();
        if (!health.spreadsheetId || !health.databaseFolderId) {
          const errMsg =
            'This Web App deployment does not serve the standalone Stock_Code.gs backend yet. Deploy apps_script/Stock_Code.gs and publish a New Version before enabling Live GAS Backend.';
          setGasHealth({ ...health, ok: false, error: errMsg });
          onNotify('error', errMsg);
          return;
        }
        if (
          (expectedSheetId && health.spreadsheetId !== expectedSheetId) ||
          (expectedFolderId && health.databaseFolderId !== expectedFolderId)
        ) {
          const errMsg = `Stock ID mismatch: connected GAS reported Sheet "${health.spreadsheetId}" and Folder "${health.databaseFolderId}".`;
          setGasHealth({ ...health, ok: false, error: errMsg });
          onNotify('error', errMsg);
          return;
        }
        setGasHealth(health);
        setGasConfig(cleanUrl, true);
        // Save connection pointer on Express host (if running) so refreshes & restarts retain GAS mode
        await apiRequest('/api/stock-gas-connection', {
          method: 'PUT',
          body: JSON.stringify({
            appsScriptWebAppUrl: cleanUrl,
            useAppsScriptBackend: true,
            databaseFolderId: payloadToSave.databaseFolderId,
            spreadsheetId: payloadToSave.spreadsheetId,
          }),
        }).catch(() => {});
        // Write settings directly into live Google Sheet System Settings tab
        await apiRequest('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(payloadToSave),
        });
        onNotify(
          'success',
          'System settings saved and verified. Live Google Apps Script backend enabled.',
        );
      } else {
        setGasConfig(cleanUrl, false);
        await apiRequest('/api/stock-gas-connection', {
          method: 'PUT',
          body: JSON.stringify({
            appsScriptWebAppUrl: cleanUrl,
            useAppsScriptBackend: false,
            databaseFolderId: payloadToSave.databaseFolderId,
            spreadsheetId: payloadToSave.spreadsheetId,
          }),
        }).catch(() => {});
        await apiRequest('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(payloadToSave),
        });
        onNotify('success', 'System settings updated.');
      }

      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadDirect = async (
    filename: 'Stock_Code.gs' | 'APPS_SCRIPT_SETUP_GUIDE.md',
    cachedContent?: string,
  ) => {
    if (cachedContent) {
      downloadTextFile(filename, cachedContent);
      return;
    }
    try {
      const res = await fetch(`/api/download/${filename}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!res.ok) {
        onNotify('error', `Unable to download ${filename} (HTTP ${res.status}).`);
        return;
      }
      downloadTextFile(filename, await res.text());
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleCreateBackup = async () => {
    try {
      const bkp = await apiRequest<{ filename: string }>('/api/backups', {
        method: 'POST',
        body: JSON.stringify({ notes: 'Manual administrator snapshot' }),
      });
      onNotify('success', `Backup created: ${bkp.filename}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleRestoreBackup = async (filename: string) => {
    try {
      await apiRequest('/api/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ filename }),
      });
      onNotify('success', `Restored Stock Register from ${filename}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const [migModuleFilter, setMigModuleFilter] = useState<
    'All' | 'OpeningStock' | 'InwardsStock' | 'OutwardsStock'
  >('All');
  const [migItemFilter, setMigItemFilter] = useState('');
  const [migReason, setMigReason] = useState('Historical variant classification');
  const [migSelections, setMigSelections] = useState<Record<string, string>>({});
  const [migSubmittingKey, setMigSubmittingKey] = useState<string | null>(null);

  const unvariantedRecords = useMemo(() => {
    const projectMap = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
    const rows: Array<{
      key: string;
      recordType: 'OpeningStock' | 'InwardsStock' | 'OutwardsStock';
      recordId: string;
      refNo: string;
      date: string;
      projectId: string;
      projectName: string;
      itemId: string;
      itemCode: string;
      itemName: string;
      qty: number;
      unit: string;
    }> = [];

    for (const op of db.openingStock) {
      if (!String(op.variantId || '').trim()) {
        rows.push({
          key: `OpeningStock:${op.openingEntryId}`,
          recordType: 'OpeningStock',
          recordId: op.openingEntryId,
          refNo: op.openingEntryId,
          date: op.openingDate,
          projectId: op.projectId,
          projectName: projectMap.get(op.projectId) || op.projectName,
          itemId: op.itemId,
          itemCode: op.itemCode,
          itemName: op.itemName,
          qty: op.itemQuantity,
          unit: op.unit,
        });
      }
    }
    for (const inw of db.inwardsStock) {
      if (!String(inw.variantId || '').trim()) {
        rows.push({
          key: `InwardsStock:${inw.inwardEntryId}`,
          recordType: 'InwardsStock',
          recordId: inw.inwardEntryId,
          refNo: inw.grnNo,
          date: inw.grnDate,
          projectId: inw.projectId,
          projectName: projectMap.get(inw.projectId) || inw.projectName,
          itemId: inw.itemId,
          itemCode: inw.itemCode,
          itemName: inw.itemName,
          qty: inw.receivedQuantity,
          unit: inw.unit,
        });
      }
    }
    for (const out of db.outwardsStock) {
      if (!String(out.variantId || '').trim()) {
        rows.push({
          key: `OutwardsStock:${out.issueNumber}`,
          recordType: 'OutwardsStock',
          recordId: out.issueNumber,
          refNo: out.issueNumber,
          date: out.dispatchDate || out.requisitionDate,
          projectId: out.projectId,
          projectName: projectMap.get(out.projectId) || out.projectName,
          itemId: out.itemId,
          itemCode: out.itemCode,
          itemName: out.itemName,
          qty: out.issuedQuantity,
          unit: out.unit,
        });
      }
    }
    return rows;
  }, [db.openingStock, db.inwardsStock, db.outwardsStock, db.projects]);

  const filteredMigrationRows = useMemo(
    () =>
      unvariantedRecords.filter(
        (r) =>
          (migModuleFilter === 'All' || r.recordType === migModuleFilter) &&
          (!migItemFilter || r.itemId === migItemFilter),
      ),
    [unvariantedRecords, migModuleFilter, migItemFilter],
  );

  const handleAssignHistoricalVariant = async (row: (typeof unvariantedRecords)[number]) => {
    const selectedVariantId =
      migSelections[row.key] || LEGACY_UNSPECIFIED_VARIANT_ID;
    setMigSubmittingKey(row.key);
    try {
      await apiRequest('/api/migration/assign-variant', {
        method: 'POST',
        body: JSON.stringify({
          recordType: row.recordType,
          recordId: row.recordId,
          variantId: selectedVariantId,
          auditReason: migReason.trim() || 'Historical variant migration',
        }),
      });
      onNotify(
        'success',
        `Assigned ${selectedVariantId} to ${row.recordType} ${row.refNo} (${row.itemName}).`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setMigSubmittingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5">
        <h1 className="text-xl font-bold text-[#0B2E59]">
          Settings, Backup &amp; Deployment Package
        </h1>
        <p className="text-xs text-slate-500">
          Configure Drive folders, run immutable backups/restores, and download Google Apps Script &amp; GitHub Pages setup files
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSaveSettings}
          className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-[#0B2E59]">Environment &amp; Control Rules</h2>
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-[11px] text-slate-700 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-all">
                <span className="font-semibold text-slate-900">Google Sheet (&ldquo;Stock Register&rdquo;):</span>{' '}
                <span className="font-mono">{settings.spreadsheetId || 'Configured in Apps Script'}</span>
              </p>
              {settings.spreadsheetId && (
                <a
                  href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(settings.spreadsheetId)}/edit`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#1E3A8A] hover:underline whitespace-nowrap shrink-0"
                >
                  <span>Open Sheet</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-all">
                <span className="font-semibold text-slate-900">Database Folder ID:</span>{' '}
                <span className="font-mono">{settings.databaseFolderId || 'Configured in Apps Script'}</span>
              </p>
              {settings.databaseFolderId && (
                <a
                  href={`https://drive.google.com/drive/folders/${encodeURIComponent(settings.databaseFolderId)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#1E3A8A] hover:underline whitespace-nowrap shrink-0"
                >
                  <span>Open Folder</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-blue-200/70">
              <button
                type="button"
                onClick={handleConnectGoogleAndSync}
                disabled={syncingSheet}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3 text-[11px] font-semibold text-white hover:bg-[#12417A] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingSheet ? 'animate-spin' : ''}`} />
                <span>
                  {syncingSheet
                    ? 'Syncing...'
                    : googleAccount?.connected
                      ? 'Sync via Connected Google Account'
                      : 'Connect Google & Sync Sheet'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleSyncFromLinkedSheet}
                disabled={syncingSheet}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingSheet ? 'animate-spin' : ''}`} />
                <span>Sync via GAS / Public Link</span>
              </button>
              <button
                type="button"
                onClick={() => workbookInputRef.current?.click()}
                disabled={importingXlsx}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{importingXlsx ? 'Importing...' : 'Import Stock Register (.xlsx)'}</span>
              </button>
              <input
                ref={workbookInputRef}
                type="file"
                accept=".xlsx,.xls"
                onChange={handleImportStockWorkbook}
                className="hidden"
              />
            </div>
            {googleAccount?.connected && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/90 px-2.5 py-1.5 text-[11px] text-emerald-800 border border-emerald-200">
                <span>
                  Authorized for Google Sheets &amp; Drive sync as{' '}
                  <span className="font-semibold">{googleAccount.email}</span>
                </span>
                <button
                  type="button"
                  onClick={handleDisconnectGoogle}
                  className="font-semibold text-slate-600 hover:text-slate-900 underline"
                >
                  Disconnect
                </button>
              </div>
            )}
            {needsGoogleAuth && !googleAccount?.connected && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                This Google Sheet is private. Click <span className="font-semibold">Connect Google &amp; Sync Sheet</span> above to grant temporary read permission from your Google account and pull live rows right away.
              </p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="s-db-folder" className="mb-1 block text-xs font-medium text-slate-700">
                Database Folder ID
              </label>
              <input
                id="s-db-folder"
                disabled={!isAdmin}
                value={settings.databaseFolderId || ''}
                onChange={(e) => setSettings({ ...settings, databaseFolderId: e.target.value.trim() })}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
            <div>
              <label htmlFor="s-sheet-id" className="mb-1 block text-xs font-medium text-slate-700">
                Google Sheet ID (&ldquo;Stock Register&rdquo;)
              </label>
              <input
                id="s-sheet-id"
                disabled={!isAdmin}
                value={settings.spreadsheetId || ''}
                onChange={(e) => setSettings({ ...settings, spreadsheetId: e.target.value.trim() })}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
          </div>
          <div>
            <label htmlFor="s-org" className="mb-1 block text-xs font-medium text-slate-700">
              Organization Name
            </label>
            <input
              id="s-org"
              disabled={!isAdmin}
              value={settings.organizationName}
              onChange={(e) => setSettings({ ...settings, organizationName: e.target.value })}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label htmlFor="s-drive" className="mb-1 block text-xs font-medium text-slate-700">
              Google Drive Root Folder Name
            </label>
            <input
              id="s-drive"
              disabled={!isAdmin}
              value={settings.driveRootFolder}
              onChange={(e) => setSettings({ ...settings, driveRootFolder: e.target.value })}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label htmlFor="s-gas" className="mb-1 block text-xs font-medium text-slate-700">
              Google Apps Script Web App URL
            </label>
            <div className="flex gap-2">
              <input
                id="s-gas"
                disabled={!isAdmin}
                value={settings.appsScriptWebAppUrl}
                onChange={(e) => setSettings({ ...settings, appsScriptWebAppUrl: e.target.value })}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
              <button
                type="button"
                disabled={testingGas || !settings.appsScriptWebAppUrl.trim()}
                onClick={handleTestGasConnection}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <PlugZap className="h-3.5 w-3.5 text-[#1E3A8A]" />
                {testingGas ? 'Testing...' : 'Test Connection'}
              </button>
            </div>
            {gasHealth && (
              <div
                role="region"
                aria-label="Apps Script Connection Status"
                className={`mt-2.5 rounded-lg border p-3 text-[11px] space-y-1.5 ${
                  gasHealth.ok
                    ? 'border-emerald-200 bg-emerald-50/70 text-slate-800'
                    : 'border-red-200 bg-red-50/80 text-red-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className="flex items-center gap-1.5">
                    {gasHealth.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-red-700 shrink-0" />
                    )}
                    <span>
                      Connection Status: {gasHealth.ok ? 'Connected' : 'Connection Failed'}
                    </span>
                  </span>
                  {gasHealth.folderVerified && (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                      Folder Verified
                    </span>
                  )}
                </div>

                {gasHealth.ok ? (
                  <div className="grid gap-1 pt-1 text-[11px] text-slate-700">
                    <p>
                      <span className="font-semibold text-slate-900">Backend Service:</span>{' '}
                      {gasHealth.service || 'Magic Bus Stock Management GAS Backend'}
                    </p>
                    <p>
                      <span className="font-semibold text-slate-900">Spreadsheet Name:</span>{' '}
                      {gasHealth.spreadsheetName || 'Stock Register'}
                    </p>
                    <p className="break-all">
                      <span className="font-semibold text-slate-900">Spreadsheet ID:</span>{' '}
                      <span className="font-mono">{gasHealth.spreadsheetId}</span>
                    </p>
                    <p className="break-all">
                      <span className="font-semibold text-slate-900">Database Folder ID:</span>{' '}
                      <span className="font-mono">{gasHealth.databaseFolderId}</span>
                      {gasHealth.databaseFolderName ? ` (${gasHealth.databaseFolderName})` : ''}
                    </p>
                    {gasHealth.sheetNames && gasHealth.sheetNames.length > 0 && (
                      <p>
                        <span className="font-semibold text-slate-900">
                          Available Sheets ({gasHealth.sheetNames.length}
                          {gasHealth.expectedSheets ? ` / ${gasHealth.expectedSheets.length} expected` : ''}):
                        </span>{' '}
                        <span className="font-mono text-[10px] text-slate-600">
                          {gasHealth.sheetNames.join(', ')}
                        </span>
                      </p>
                    )}
                    {gasHealth.missingSheets && gasHealth.missingSheets.length > 0 && (
                      <p className="text-amber-800">
                        <span className="font-semibold">Missing Sheets:</span>{' '}
                        {gasHealth.missingSheets.join(', ')} — run{' '}
                        <span className="font-mono">setupEnvironment()</span> in Apps Script.
                      </p>
                    )}
                    {gasHealth.headerAudit &&
                      Object.entries(gasHealth.headerAudit).some(([, v]) => v.exists && v.missingHeaders.length > 0) && (
                        <p className="text-amber-800">
                          <span className="font-semibold">Header Audit Warnings:</span>{' '}
                          {Object.entries(gasHealth.headerAudit)
                            .filter(([, v]) => v.exists && v.missingHeaders.length > 0)
                            .map(([sheet, v]) => `${sheet} (missing: ${v.missingHeaders.join(', ')})`)
                            .join('; ')}
                        </p>
                      )}
                    {gasHealth.timestamp && (
                      <p>
                        <span className="font-semibold text-slate-900">
                          Last Successful Connection:
                        </span>{' '}
                        <span className="font-mono">
                          {gasHealth.timestamp.slice(0, 19).replace('T', ' ')} UTC
                        </span>
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-red-800">{gasHealth.error}</p>
                )}
              </div>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={useGasBackend}
              onChange={(e) => setUseGasBackend(e.target.checked)}
            />
            Use Google Apps Script Live Backend (Google Sheets &amp; Drive API)
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={settings.autoBackupEnabled}
              onChange={(e) => setSettings({ ...settings, autoBackupEnabled: e.target.checked })}
            />
            Enable daily automated snapshot schedule
          </label>
          {isAdmin && (
            <button
              type="submit"
              disabled={saving}
              className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          )}
        </form>

        {/* Backup & Recovery */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-[#0B2E59]">Backup &amp; Recovery</h2>
              <p className="text-xs text-slate-500">
                Immutable timestamped snapshots — never overwrites live register during backup
              </p>
            </div>
            {canManageBackups && (
              <button
                type="button"
                onClick={handleCreateBackup}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
              >
                <DatabaseBackup className="h-4 w-4 shrink-0" />
                Run Backup Now
              </button>
            )}
          </div>

          <div className="max-h-60 overflow-y-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2 font-medium">Backup File</th>
                  <th className="py-2 pr-2 font-medium">Records</th>
                  <th className="py-2 pr-2 font-medium">Status</th>
                  {canManageBackups && <th className="py-2 text-right font-medium">Restore</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.backups.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      No backup snapshots created yet. Click &ldquo;Run Backup Now&rdquo; to create one.
                    </td>
                  </tr>
                ) : (
                  db.backups.map((b) => (
                    <tr key={b.backupId}>
                      <td className="py-2 pr-2 font-mono text-[11px] text-slate-800">
                        {b.filename}
                        <span className="block text-slate-500">
                          {b.createdAt.slice(0, 19).replace('T', ' ')} · {b.createdBy}
                        </span>
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums">{b.totalRecords}</td>
                      <td className="py-2 pr-2 text-emerald-700">{b.status}</td>
                      {canManageBackups && (
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleRestoreBackup(b.filename)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] hover:bg-slate-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Historical Variant Migration Tool (Administrator Only) */}
      {isAdmin && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Tag className="h-4 w-4 text-[#1E3A8A]" />
                <h2 className="text-sm font-semibold text-[#0B2E59]">
                  Historical Variant Migration Tool
                </h2>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  {unvariantedRecords.length} un-varianted historical record(s)
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Explicitly classify historical Opening, Inward, or Outward transactions without auto-guessing — assign an active Item Variant or tag as LEGACY-UNSPECIFIED.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="mig-mod" className="mb-1 block text-xs font-medium text-slate-600">
                Module Filter
              </label>
              <SearchableSelect
                id="mig-mod"
                ariaLabel="Module Filter"
                size="compact"
                emptyValue="All"
                placeholder="All Modules"
                searchPlaceholder="Search module..."
                value={migModuleFilter}
                onChange={(val) =>
                  setMigModuleFilter(
                    (val || 'All') as 'All' | 'OpeningStock' | 'InwardsStock' | 'OutwardsStock',
                  )
                }
                options={[
                  { value: 'All', label: 'All Modules' },
                  { value: 'OpeningStock', label: 'Opening Stock' },
                  { value: 'InwardsStock', label: 'Inwards Stock (GRN)' },
                  { value: 'OutwardsStock', label: 'Outwards Stock (Issue)' },
                ]}
              />
            </div>
            <div>
              <label htmlFor="mig-item" className="mb-1 block text-xs font-medium text-slate-600">
                Item Filter
              </label>
              <SearchableSelect
                id="mig-item"
                ariaLabel="Item Filter"
                size="compact"
                placeholder="All Items"
                searchPlaceholder="Search item code or name..."
                value={migItemFilter}
                onChange={setMigItemFilter}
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
            </div>
            <div>
              <label htmlFor="mig-reason" className="mb-1 block text-xs font-medium text-slate-600">
                Audit Trail Reason
              </label>
              <input
                id="mig-reason"
                value={migReason}
                onChange={(e) => setMigReason(e.target.value)}
                placeholder="Reason logged in Audit Trail..."
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
          </div>

          <div className="max-h-80 overflow-x-auto overflow-y-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2 font-medium">Module</th>
                  <th className="py-2 pr-2 font-medium">Ref / Doc No</th>
                  <th className="py-2 pr-2 font-medium">Date</th>
                  <th className="py-2 pr-2 font-medium">Project</th>
                  <th className="py-2 pr-2 font-medium">Item</th>
                  <th className="py-2 pr-2 text-right font-medium">Qty</th>
                  <th className="py-2 pr-2 font-medium">Assign Variant / Legacy Tag</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMigrationRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-slate-500">
                      All matching records already have a Variant ID or LEGACY-UNSPECIFIED tag assigned.
                    </td>
                  </tr>
                ) : (
                  filteredMigrationRows.slice(0, 50).map((row) => {
                    const itemVariants = (db.variants || []).filter(
                      (v) => v.itemId === row.itemId && v.activeStatus === 'Active',
                    );
                    const selectedVal =
                      migSelections[row.key] ?? LEGACY_UNSPECIFIED_VARIANT_ID;
                    return (
                      <tr key={row.key} className="hover:bg-slate-50">
                        <td className="py-2 pr-2 font-mono text-[11px] text-slate-700">
                          {row.recordType}
                        </td>
                        <td className="py-2 pr-2 font-mono text-slate-800">{row.refNo}</td>
                        <td className="py-2 pr-2 font-mono text-slate-500">{row.date}</td>
                        <td className="py-2 pr-2 text-slate-700">
                          {row.projectId && (
                            <span className="font-mono text-slate-500">{row.projectId}</span>
                          )}
                          {row.projectId ? ' — ' : ''}
                          {row.projectName}
                        </td>
                        <td className="py-2 pr-2 font-medium text-slate-900">
                          {row.itemCode} — {row.itemName}
                        </td>
                        <td className="py-2 pr-2 text-right font-mono tabular-nums text-slate-800">
                          {row.qty} {row.unit}
                        </td>
                        <td className="py-2 pr-2">
                          <select
                            aria-label={`Variant assignment for ${row.refNo}`}
                            value={selectedVal}
                            onChange={(e) =>
                              setMigSelections((prev) => ({
                                ...prev,
                                [row.key]: e.target.value,
                              }))
                            }
                            className="h-8 w-56 rounded border border-slate-300 bg-white px-2 text-xs"
                          >
                            <option value={LEGACY_UNSPECIFIED_VARIANT_ID}>
                              LEGACY-UNSPECIFIED (Keep Historical Tag)
                            </option>
                            {itemVariants.map((v) => (
                              <option key={v.variantId} value={v.variantId}>
                                {getVariantDisplayLabel(v)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            disabled={migSubmittingKey === row.key}
                            onClick={() => handleAssignHistoricalVariant(row)}
                            className="rounded-md bg-[#0B2E59] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#12417A] disabled:opacity-50"
                          >
                            {migSubmittingKey === row.key ? 'Saving...' : 'Assign'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Google Apps Script & Deployment Kit */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0B2E59]">
              Google Apps Script Backend &amp; Deployment Documentation
            </h2>
            <p className="text-xs text-slate-500">
              Download standalone Stock_Code.gs backend, Apps Script Web App Setup Guide, Drive setup, GitHub Pages guide, and User Manual
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleDownloadDirect('Stock_Code.gs', bundle?.appsScriptCode)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4 shrink-0" />
              Download Stock_Code.gs
            </button>
            <button
              type="button"
              onClick={() =>
                handleDownloadDirect('APPS_SCRIPT_SETUP_GUIDE.md', bundle?.appsScriptSetupGuideMd)
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4 shrink-0" />
              Download Setup Guide
            </button>
          </div>
        </div>

        {bundle && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    ['gas', 'Stock_Code.gs'],
                    ['setup', 'Apps Script Setup'],
                    ['db', 'Database Setup'],
                    ['drive', 'Drive Setup'],
                    ['github', 'GitHub Pages'],
                    ['manual', 'User Manual'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setDocTab(k)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                      docTab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  const map = {
                    gas: ['Stock_Code.gs', bundle.appsScriptCode],
                    setup: ['APPS_SCRIPT_SETUP_GUIDE.md', bundle.appsScriptSetupGuideMd],
                    db: ['DATABASE_SETUP.md', bundle.databaseSetupMd],
                    drive: ['DRIVE_SETUP.md', bundle.driveSetupMd],
                    github: ['GITHUB_PAGES_DEPLOY.md', bundle.githubDeployMd],
                    manual: ['USER_MANUAL.md', bundle.userManualMd],
                  };
                  const [fname, content] = map[docTab];
                  downloadTextFile(fname, content);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Download Active Tab
              </button>
            </div>

            <pre className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-100">
              {docTab === 'gas'
                ? bundle.appsScriptCode
                : docTab === 'setup'
                  ? bundle.appsScriptSetupGuideMd
                  : docTab === 'db'
                    ? bundle.databaseSetupMd
                    : docTab === 'drive'
                      ? bundle.driveSetupMd
                      : docTab === 'github'
                        ? bundle.githubDeployMd
                        : bundle.userManualMd}
            </pre>
          </>
        )}
      </section>
    </div>
  );
}
