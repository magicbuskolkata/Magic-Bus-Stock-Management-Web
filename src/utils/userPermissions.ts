import type {
  CanonicalUserRole,
  GranularPermissionAction,
  GranularPermissionGroupKey,
  GranularPermissionKey,
  GranularPermissionRecord,
  LocationPermissionMap,
  PermissionModuleKey,
  UserAccount,
  UserPermissionLevel,
  UserRole,
} from '../types/inventory';

export const ALLOWED_EMAIL_DOMAIN = 'magicbusindia.org';
export const ALL_LOCATIONS_VALUE = 'All Locations';

export const AUTH_ERROR_MESSAGES = {
  INVALID_DOMAIN: 'Please use your official @magicbusindia.org email ID.',
  NOT_AUTHORIZED:
    'Your email ID is not authorized to access the Magic Bus Stock Management System. Please contact the Administrator.',
  INACTIVE: 'Your account is currently inactive. Please contact the Administrator.',
  LOCATION_REQUIRED: 'A valid assigned Location is required for every active user.',
  LOCATION_DENIED:
    'Access denied. Your account is restricted to its assigned Location.',
  FORBIDDEN: 'Access denied. Your role or permission level does not allow this action.',
} as const;

export const USER_PERMISSION_SHEET_NAME = 'User Permissions';
export const USER_PERMISSION_HEADERS = [
  'User ID',
  'Employee Name',
  'Email ID',
  'Location',
  'Role',
  'Permission',
  'Status',
  'Added Date',
  'Added By',
  'Modified Date',
  'Modified By',
  'Remarks',
] as const;

export const CANONICAL_ROLES: CanonicalUserRole[] = [
  'Admin',
  'Store Manager',
  'Store Officer',
  'Viewer',
];

export const PERMISSION_LEVELS: UserPermissionLevel[] = [
  'Full Access',
  'Read Only',
  'Custom',
];

export const PERMISSION_MODULES: Array<{
  key: PermissionModuleKey;
  label: string;
  description: string;
}> = [
  { key: 'dashboard', label: 'Dashboard', description: 'View stock overview and KPIs' },
  { key: 'masters', label: 'Masters', description: 'Manage items, variants, projects, employees, locations' },
  { key: 'opening', label: 'Opening Stock', description: 'View and record opening stock balances' },
  { key: 'inwards', label: 'Inwards / GRN', description: 'Record and confirm GRN / inward stock' },
  { key: 'outwards', label: 'Outwards / Issue', description: 'Create, approve, and dispatch material issues' },
  { key: 'transfers', label: 'Transfers', description: 'Create and process inter-project stock transfers' },
  { key: 'reports', label: 'Reports & Ledger', description: 'View and export stock summaries and reports' },
  { key: 'documents', label: 'Documents', description: 'Upload and view PO/GRN/dispatch documents' },
  { key: 'users', label: 'User Access', description: 'Manage user accounts and permissions' },
  { key: 'settings', label: 'Settings', description: 'Configure system settings' },
  { key: 'audit', label: 'Audit Trail', description: 'View activity and security audit logs' },
  { key: 'backups', label: 'Backup & Restore', description: 'Run and restore backups' },
];

const MODULE_KEY_SET = new Set<string>(PERMISSION_MODULES.map((m) => m.key));
const MODULES_TAG_REGEX = /\s*\[MODULES:([^\]]*)\]\s*/i;

export function normalizeOfficialEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

export function isOfficialMagicBusEmail(email: string): boolean {
  const clean = normalizeOfficialEmail(email);
  return /^[a-z0-9._%+-]+@magicbusindia\.org$/i.test(clean);
}

export function normalizeUserRole(role?: string | null): CanonicalUserRole {
  const clean = String(role || '').trim().toLowerCase();
  if (clean === 'admin' || clean === 'administrator') return 'Admin';
  if (clean === 'store manager' || clean === 'stock manager' || clean === 'approver') {
    return 'Store Manager';
  }
  if (clean === 'store officer') return 'Store Officer';
  return 'Viewer';
}

export function isAdminRole(role?: string | null): boolean {
  return normalizeUserRole(role) === 'Admin';
}

export function isReadOnlyUser(user: {
  role?: string | null;
  permission?: UserPermissionLevel | string | null;
}): boolean {
  if (normalizeUserRole(user.role) === 'Viewer') return true;
  return String(user.permission || '').trim().toLowerCase() === 'read only';
}

export function normalizePermissionLevel(
  permission?: string | null,
  role?: string | null,
): UserPermissionLevel {
  const clean = String(permission || '').trim().toLowerCase();
  if (clean === 'full access') return 'Full Access';
  if (clean === 'read only') return 'Read Only';
  if (clean === 'custom') return 'Custom';
  return normalizeUserRole(role) === 'Viewer' ? 'Read Only' : 'Full Access';
}

export function parseRemarksAndModules(rawRemarks?: string | null): {
  remarks: string;
  customModules: PermissionModuleKey[];
} {
  const text = String(rawRemarks || '');
  const match = text.match(MODULES_TAG_REGEX);
  if (!match) {
    return { remarks: text.trim(), customModules: [] };
  }
  const modules = match[1]
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is PermissionModuleKey => MODULE_KEY_SET.has(s));
  const cleanRemarks = text.replace(MODULES_TAG_REGEX, ' ').replace(/\s+/g, ' ').trim();
  return { remarks: cleanRemarks, customModules: Array.from(new Set(modules)) };
}

export function encodeRemarksWithModules(
  remarks: string,
  permission: UserPermissionLevel,
  customModules?: PermissionModuleKey[],
): string {
  const cleanRemarks = String(remarks || '').replace(MODULES_TAG_REGEX, ' ').trim();
  if (permission !== 'Custom') return cleanRemarks;
  const uniqueModules = Array.from(
    new Set(
      (customModules || []).filter((m): m is PermissionModuleKey => MODULE_KEY_SET.has(m)),
    ),
  );
  if (uniqueModules.length === 0) return cleanRemarks;
  const tag = `[MODULES:${uniqueModules.join(',')}]`;
  return cleanRemarks ? `${cleanRemarks} ${tag}` : tag;
}

export interface LocationDirectoryEntry {
  locationId?: string | null;
  locationCode?: string | null;
  locationName?: string | null;
  activeStatus?: string | null;
}

export interface UserLocationScope {
  isAllLocations: boolean;
  locationIds: string[];
  locationIdSet: Set<string>;
  hasValidLocation: boolean;
  invalidTokens: string[];
}

export function isAllLocationsToken(raw?: string | null): boolean {
  const clean = String(raw || '').trim().toLowerCase();
  return clean === ALL_LOCATIONS_VALUE.toLowerCase() || clean === 'all';
}

export function parseAssignedLocationTokens(rawLocation?: string | null): string[] {
  const raw = String(rawLocation || '').trim();
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;|\r\n]+/)) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Aggregates all active permission rows matching the same email ID so a user
 * with multiple rows in "User Permissions" receives every explicitly assigned
 * Location ID. Inactive-only accounts are flagged distinctly.
 */
export function aggregateActiveUserLocations<
  T extends { email?: string | null; activeStatus?: string | null; location?: string | null },
>(
  rows: T[],
  email: string,
): {
  activeRows: T[];
  inactiveRows: T[];
  combinedLocation: string;
  hasExplicitAll: boolean;
} {
  const target = normalizeOfficialEmail(email);
  const matching = (rows || []).filter(
    (row) => normalizeOfficialEmail(String(row.email || '')) === target,
  );
  const activeRows = matching.filter(
    (row) => String(row.activeStatus || 'Active').trim().toLowerCase() !== 'inactive',
  );
  const inactiveRows = matching.filter(
    (row) => String(row.activeStatus || 'Active').trim().toLowerCase() === 'inactive',
  );

  const tokens: string[] = [];
  const seen = new Set<string>();
  let hasExplicitAll = false;

  for (const row of activeRows) {
    for (const token of parseAssignedLocationTokens(row.location)) {
      if (isAllLocationsToken(token)) {
        hasExplicitAll = true;
      } else {
        const key = token.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          tokens.push(token);
        }
      }
    }
  }

  return {
    activeRows,
    inactiveRows,
    combinedLocation: hasExplicitAll ? ALL_LOCATIONS_VALUE : tokens.join(', '),
    hasExplicitAll,
  };
}

/**
 * Global access is granted ONLY when an active Admin with Full Access has an
 * explicit "ALL" or "All Locations" assignment. Blank location NEVER grants
 * all-location access.
 */
export function isGlobalLocationAccess(user: {
  role?: UserRole | string | null;
  permission?: UserPermissionLevel | string | null;
  location?: string | null;
}): boolean {
  const canonicalRole = normalizeUserRole(user.role);
  const perm = normalizePermissionLevel(user.permission, user.role);
  const loc = String(user.location || '').trim();
  if (!loc) return false;
  return canonicalRole === 'Admin' && perm === 'Full Access' && isAllLocationsToken(loc);
}

/**
 * Resolves a user's authorized Location IDs strictly against Location Master.
 * Location ID is the primary identifier. When no Location Master entries are
 * supplied, tokens are validated strictly as non-empty IDs (except ALL tokens
 * which are only honored for Admin + Full Access).
 */
export function resolveUserLocationScope(
  user?: {
    role?: UserRole | string | null;
    permission?: UserPermissionLevel | string | null;
    location?: string | null;
  } | null,
  locationsDirectory?: LocationDirectoryEntry[],
): UserLocationScope {
  if (!user) {
    return {
      isAllLocations: false,
      locationIds: [],
      locationIdSet: new Set(),
      hasValidLocation: false,
      invalidTokens: [],
    };
  }
  if (isGlobalLocationAccess(user)) {
    return {
      isAllLocations: true,
      locationIds: [],
      locationIdSet: new Set(),
      hasValidLocation: true,
      invalidTokens: [],
    };
  }

  const tokens = parseAssignedLocationTokens(user.location);
  if (tokens.length === 0) {
    return {
      isAllLocations: false,
      locationIds: [],
      locationIdSet: new Set(),
      hasValidLocation: false,
      invalidTokens: [],
    };
  }

  const dir = Array.isArray(locationsDirectory) ? locationsDirectory : [];
  const activeById = new Map<string, string>();
  if (dir.length > 0) {
    for (const loc of dir) {
      const lid = String(loc.locationId || '').trim();
      const status = String(loc.activeStatus || 'Active').trim().toLowerCase();
      if (lid && status !== 'inactive') {
        activeById.set(lid.toLowerCase(), lid);
      }
    }
  }

  const locationIds: string[] = [];
  const locationIdSet = new Set<string>();
  const invalidTokens: string[] = [];

  for (const token of tokens) {
    const key = token.toLowerCase();
    if (isAllLocationsToken(token)) {
      // Non-Admin or Read Only users cannot receive global access via ALL token.
      invalidTokens.push(token);
      continue;
    }
    if (dir.length > 0) {
      const canonicalId = activeById.get(key);
      if (canonicalId) {
        if (!locationIdSet.has(canonicalId.toLowerCase())) {
          locationIdSet.add(canonicalId.toLowerCase());
          locationIds.push(canonicalId);
        }
      } else {
        invalidTokens.push(token);
      }
    } else if (!locationIdSet.has(key)) {
      locationIdSet.add(key);
      locationIds.push(token);
    }
  }

  return {
    isAllLocations: false,
    locationIds,
    locationIdSet,
    hasValidLocation: locationIds.length > 0,
    invalidTokens,
  };
}

export function isLocationIdAuthorized(
  scope: UserLocationScope,
  recordLocationId?: string | null,
): boolean {
  if (!scope.hasValidLocation) return false;
  if (scope.isAllLocations) return true;
  const cleanId = String(recordLocationId || '').trim().toLowerCase();
  if (!cleanId) return false;
  return scope.locationIdSet.has(cleanId);
}

export function filterAuthorizedLocations<T extends LocationDirectoryEntry>(
  locations: T[],
  scope: UserLocationScope,
  options?: { activeOnly?: boolean },
): T[] {
  const activeOnly = Boolean(options?.activeOnly);
  return (locations || []).filter((loc) => {
    if (activeOnly && String(loc.activeStatus || 'Active').trim().toLowerCase() === 'inactive') {
      return false;
    }
    if (!scope.hasValidLocation) return false;
    if (scope.isAllLocations) return true;
    const lid = String(loc.locationId || '').trim().toLowerCase();
    return Boolean(lid && scope.locationIdSet.has(lid));
  });
}

export function getAllowedModuleSet(user: {
  role?: UserRole | string | null;
  permission?: UserPermissionLevel | string | null;
  customModules?: PermissionModuleKey[];
}): Set<PermissionModuleKey> {
  const role = normalizeUserRole(user.role);
  const perm = normalizePermissionLevel(user.permission, user.role);

  if (perm === 'Custom' && Array.isArray(user.customModules)) {
    return new Set(
      user.customModules.filter((m): m is PermissionModuleKey => MODULE_KEY_SET.has(m)),
    );
  }

  if (role === 'Admin') {
    if (perm === 'Read Only') {
      return new Set(['dashboard', 'masters', 'opening', 'inwards', 'outwards', 'transfers', 'reports', 'documents', 'audit']);
    }
    return new Set(PERMISSION_MODULES.map((m) => m.key));
  }
  if (role === 'Store Manager') {
    return new Set(['dashboard', 'masters', 'opening', 'inwards', 'outwards', 'transfers', 'reports', 'documents', 'audit']);
  }
  if (role === 'Store Officer') {
    return new Set(['dashboard', 'opening', 'inwards', 'outwards', 'transfers', 'reports', 'documents']);
  }
  return new Set(['dashboard', 'reports', 'documents']);
}

export function canUserAccessModule(
  user: Pick<UserAccount, 'role' | 'permission' | 'customModules'>,
  moduleKey: PermissionModuleKey,
  mode: 'read' | 'write' = 'read',
): boolean {
  if (mode === 'write' && isReadOnlyUser(user)) {
    return false;
  }
  const allowed = getAllowedModuleSet(user);
  return allowed.has(moduleKey);
}

export function canUserManageUsers(
  user: Pick<UserAccount, 'role' | 'permission' | 'customModules'>,
): boolean {
  if (isReadOnlyUser(user)) return false;
  const role = normalizeUserRole(user.role);
  const perm = normalizePermissionLevel(user.permission, user.role);
  if (role === 'Admin' && perm === 'Full Access') return true;
  if (perm === 'Custom' && (user.customModules || []).includes('users')) return true;
  return false;
}

/**
 * Primary-ID location matcher. Matches strictly against assigned Location ID(s)
 * validated against Location Master. Location Name is NOT accepted as an access
 * control identifier.
 */
export function matchesAssignedLocation(
  assignedLocation: string | undefined | null,
  recordLocationId?: string | null,
  _recordLocationName?: string | null,
  locationsDirectory?: LocationDirectoryEntry[],
): boolean {
  const assignedTokens = parseAssignedLocationTokens(assignedLocation);
  if (assignedTokens.length === 0) return false;
  if (assignedTokens.some((tok) => isAllLocationsToken(tok))) return true;

  const idClean = String(recordLocationId || '').trim().toLowerCase();
  if (!idClean) return false;

  const dir = Array.isArray(locationsDirectory) ? locationsDirectory : [];
  const validIds = new Set<string>();
  if (dir.length > 0) {
    for (const loc of dir) {
      const lid = String(loc.locationId || '').trim().toLowerCase();
      const status = String(loc.activeStatus || 'Active').trim().toLowerCase();
      if (lid && status !== 'inactive') {
        validIds.add(lid);
      }
    }
    if (!validIds.has(idClean)) return false;
    return assignedTokens.some((tok) => {
      const t = tok.toLowerCase();
      return validIds.has(t) && t === idClean;
    });
  }

  return assignedTokens.some((tok) => tok.toLowerCase() === idClean);
}

/* ============================================================================
 * Granular Location-Based & Module-Wise CRUD Permission System
 * ============================================================================
 * Every permission flag is independent and strictly boolean (TRUE / FALSE):
 *   - Add does NOT grant View, Edit, or Delete.
 *   - Edit does NOT grant View, Add, or Delete.
 *   - Delete does NOT grant View, Add, or Edit.
 *   - View does NOT grant Add, Edit, Delete, or Export.
 *   - Blank or invalid Location ID NEVER grants access.
 */

export interface GranularPermissionFieldDef {
  key: GranularPermissionKey;
  columnHeader: string;
  group: GranularPermissionGroupKey;
  moduleKey: string;
  moduleLabel: string;
  action: GranularPermissionAction;
  label: string;
}

export interface GranularModuleGroupDef {
  group: GranularPermissionGroupKey;
  title: string;
  description: string;
  modules: Array<{
    moduleKey: string;
    moduleLabel: string;
    description: string;
    fields: GranularPermissionFieldDef[];
  }>;
}

function crudFields(
  group: GranularPermissionGroupKey,
  moduleKey: string,
  moduleLabel: string,
  headerPrefix: string,
): GranularPermissionFieldDef[] {
  return (['view', 'add', 'edit', 'delete'] as const).map((action) => {
    const cap = action.charAt(0).toUpperCase() + action.slice(1);
    return {
      key: `${moduleKey}.${action}` as GranularPermissionKey,
      columnHeader: `${headerPrefix} ${cap}`,
      group,
      moduleKey,
      moduleLabel,
      action,
      label: `${moduleLabel} — ${cap}`,
    };
  });
}

export const GRANULAR_PERMISSION_FIELDS: readonly GranularPermissionFieldDef[] = [
  // Dashboard
  {
    key: 'dashboard.view',
    columnHeader: 'Dashboard View',
    group: 'dashboard',
    moduleKey: 'dashboard',
    moduleLabel: 'Dashboard',
    action: 'view',
    label: 'Dashboard — View',
  },
  // Master Modules
  ...crudFields('masters', 'items', 'Item Master', 'Item Master'),
  ...crudFields('masters', 'variants', 'Variant Master', 'Variant Master'),
  ...crudFields('masters', 'categories', 'Category Master', 'Category Master'),
  ...crudFields('masters', 'projects', 'Project Master', 'Project Master'),
  ...crudFields('masters', 'locations', 'Location Master', 'Location Master'),
  ...crudFields('masters', 'units', 'Unit Master', 'Unit Master'),
  ...crudFields('masters', 'employees', 'Employee Master', 'Employee Master'),
  // Stock Transaction Modules
  ...crudFields('transactions', 'opening', 'Opening Stock', 'Opening Stock'),
  ...crudFields('transactions', 'inwards', 'Inward Stock', 'Inward Stock'),
  ...crudFields('transactions', 'outwards', 'Outward Stock', 'Outward Stock'),
  ...crudFields('transactions', 'transfers', 'Inter-Project Transfers', 'Inter-Project Transfer'),
  // Documents & Reports
  ...crudFields('reports', 'documents', 'Document Register', 'Document Register'),
  {
    key: 'stockSummary.view',
    columnHeader: 'Stock Summary View',
    group: 'reports',
    moduleKey: 'stockSummary',
    moduleLabel: 'Stock Summary',
    action: 'view',
    label: 'Stock Summary — View',
  },
  {
    key: 'stockRegister.view',
    columnHeader: 'Stock Register View',
    group: 'reports',
    moduleKey: 'stockRegister',
    moduleLabel: 'Stock Register',
    action: 'view',
    label: 'Stock Register — View',
  },
  {
    key: 'reports.view',
    columnHeader: 'Reports View',
    group: 'reports',
    moduleKey: 'reports',
    moduleLabel: 'Reports',
    action: 'view',
    label: 'Reports — View',
  },
  {
    key: 'reports.export',
    columnHeader: 'Reports Export',
    group: 'reports',
    moduleKey: 'reports',
    moduleLabel: 'Reports',
    action: 'export',
    label: 'Reports — Export',
  },
  {
    key: 'transactionHistory.view',
    columnHeader: 'Transaction History View',
    group: 'reports',
    moduleKey: 'transactionHistory',
    moduleLabel: 'Transaction History',
    action: 'view',
    label: 'Transaction History — View',
  },
  {
    key: 'lowStockReport.view',
    columnHeader: 'Low Stock Report View',
    group: 'reports',
    moduleKey: 'lowStockReport',
    moduleLabel: 'Low Stock Report',
    action: 'view',
    label: 'Low Stock Report — View',
  },
  {
    key: 'zeroStockReport.view',
    columnHeader: 'Zero Stock Report View',
    group: 'reports',
    moduleKey: 'zeroStockReport',
    moduleLabel: 'Zero Stock Report',
    action: 'view',
    label: 'Zero Stock Report — View',
  },
  {
    key: 'projectWiseReport.view',
    columnHeader: 'Project-wise Stock Report View',
    group: 'reports',
    moduleKey: 'projectWiseReport',
    moduleLabel: 'Project-wise Stock Report',
    action: 'view',
    label: 'Project-wise Stock Report — View',
  },
  {
    key: 'itemWiseReport.view',
    columnHeader: 'Item-wise Stock Report View',
    group: 'reports',
    moduleKey: 'itemWiseReport',
    moduleLabel: 'Item-wise Stock Report',
    action: 'view',
    label: 'Item-wise Stock Report — View',
  },
  {
    key: 'locationWiseReport.view',
    columnHeader: 'Location-wise Stock Report View',
    group: 'reports',
    moduleKey: 'locationWiseReport',
    moduleLabel: 'Location-wise Stock Report',
    action: 'view',
    label: 'Location-wise Stock Report — View',
  },
  // Administration & System
  {
    key: 'userPermissions.manage',
    columnHeader: 'User Permissions Manage',
    group: 'admin',
    moduleKey: 'userPermissions',
    moduleLabel: 'User Permissions',
    action: 'manage',
    label: 'User Permissions — Manage',
  },
  {
    key: 'audit.view',
    columnHeader: 'Audit Trail View',
    group: 'admin',
    moduleKey: 'audit',
    moduleLabel: 'Audit Trail',
    action: 'view',
    label: 'Audit Trail — View',
  },
  {
    key: 'settings.manage',
    columnHeader: 'Settings Manage',
    group: 'admin',
    moduleKey: 'settings',
    moduleLabel: 'Settings',
    action: 'manage',
    label: 'Settings — Manage',
  },
  {
    key: 'backups.manage',
    columnHeader: 'Backup & Restore',
    group: 'admin',
    moduleKey: 'backups',
    moduleLabel: 'Backup & Restore',
    action: 'manage',
    label: 'Backup & Restore — Manage',
  },
] as const;

export const GRANULAR_PERMISSION_KEYS: readonly GranularPermissionKey[] =
  GRANULAR_PERMISSION_FIELDS.map((f) => f.key);

export const GRANULAR_PERMISSION_SHEET_HEADERS: readonly string[] = [
  'User ID',
  'User Email',
  'User Name',
  'Role',
  'Location ID',
  'Location Name',
  ...GRANULAR_PERMISSION_FIELDS.map((f) => f.columnHeader),
  'User Status',
  'Permission',
  'Remarks',
  'Created By',
  'Created Date',
  'Modified By',
  'Modified Date',
] as const;

export const GRANULAR_MODULE_DESCRIPTIONS: Record<string, string> = {
  dashboard: 'Overview KPIs, stock trends, and quick insights',
  items: 'Item master catalog, codes, reorder levels, and units',
  variants: 'Item variants (brand, size, color, sleeve, SKU)',
  categories: 'Item category classification',
  projects: 'Projects, funders, budgets, and timelines',
  locations: 'Stores, warehouses, and hub Location IDs',
  units: 'Units of measurement (Nos, Pcs, Box, etc.)',
  employees: 'Staff directory for material requisitions & issues',
  opening: 'Opening stock baseline entries per location',
  inwards: 'GRN / inward stock receipts and status confirmations',
  outwards: 'Material issues, requisitions, and direct dispatches',
  transfers: 'Inter-project and inter-location stock transfers',
  documents: 'PO, GRN, requisition, and dispatch document register',
  stockSummary: 'Consolidated stock balance summary',
  stockRegister: 'Item-wise stock ledger and movement register',
  reports: 'General reports access and Excel/PDF export permission',
  transactionHistory: 'Audit movement & transaction history views',
  lowStockReport: 'Below-minimum and reorder alert report',
  zeroStockReport: 'Zero / out-of-stock report',
  projectWiseReport: 'Project-wise closing stock report',
  itemWiseReport: 'Item-wise stock breakdown report',
  locationWiseReport: 'Location-wise stock distribution report',
  userPermissions: 'Manage users, Location IDs, and module CRUD permissions',
  audit: 'View system activity and security audit logs',
  settings: 'System configuration and Google Sheets connection settings',
  backups: 'Create and restore database backups',
};

export function getGranularPermissionGroups(): GranularModuleGroupDef[] {
  const groupMeta: Array<{
    group: GranularPermissionGroupKey;
    title: string;
    description: string;
  }> = [
    {
      group: 'dashboard',
      title: 'Dashboard Permissions',
      description: 'Control visibility of the main stock dashboard.',
    },
    {
      group: 'masters',
      title: 'Master Permissions',
      description: 'Independent View, Add, Edit, and Delete rights for every master module.',
    },
    {
      group: 'transactions',
      title: 'Stock Transaction Permissions',
      description: 'Independent View, Add, Edit, and Delete rights for all stock entries.',
    },
    {
      group: 'reports',
      title: 'Reports and Documents',
      description: 'Report views, Excel/PDF exports, and Document Register CRUD rights.',
    },
    {
      group: 'admin',
      title: 'Administration & System',
      description: 'Restrict user access management, audit logs, settings, and backups.',
    },
  ];

  return groupMeta.map((meta) => {
    const byModule = new Map<
      string,
      { moduleKey: string; moduleLabel: string; description: string; fields: GranularPermissionFieldDef[] }
    >();
    for (const field of GRANULAR_PERMISSION_FIELDS) {
      if (field.group !== meta.group) continue;
      let entry = byModule.get(field.moduleKey);
      if (!entry) {
        entry = {
          moduleKey: field.moduleKey,
          moduleLabel: field.moduleLabel,
          description: GRANULAR_MODULE_DESCRIPTIONS[field.moduleKey] || '',
          fields: [],
        };
        byModule.set(field.moduleKey, entry);
      }
      entry.fields.push(field);
    }
    return {
      ...meta,
      modules: Array.from(byModule.values()),
    };
  });
}

export function createEmptyModulePermissions(): GranularPermissionRecord {
  const out: GranularPermissionRecord = {};
  for (const key of GRANULAR_PERMISSION_KEYS) {
    out[key] = false;
  }
  return out;
}

export function createFullModulePermissions(): GranularPermissionRecord {
  const out: GranularPermissionRecord = {};
  for (const key of GRANULAR_PERMISSION_KEYS) {
    out[key] = true;
  }
  return out;
}

export function parseSheetBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  const s = String(value ?? '').trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1';
}

export function normalizeModulePermissions(
  input?: Record<string, unknown> | null,
): GranularPermissionRecord {
  const out = createEmptyModulePermissions();
  if (!input || typeof input !== 'object') return out;
  for (const key of GRANULAR_PERMISSION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(input, key)) {
      out[key] = parseSheetBoolean(input[key]);
    }
  }
  return out;
}

export function hasExplicitModulePermissions(
  user?: { modulePermissions?: GranularPermissionRecord | null } | null,
): boolean {
  return Boolean(
    user &&
      user.modulePermissions &&
      typeof user.modulePermissions === 'object' &&
      Object.keys(user.modulePermissions).length > 0,
  );
}

/**
 * Generates an explicit template when an Administrator chooses a role preset in
 * the UI (or for seed Admin creation). NEVER invoked implicitly during login
 * or sheet migration.
 */
export function buildTemplatePermissionsForRole(
  role?: UserRole | string | null,
  permissionLevel?: UserPermissionLevel | string | null,
): GranularPermissionRecord {
  const canonical = normalizeUserRole(role);
  const level = normalizePermissionLevel(permissionLevel, role);
  const out = createEmptyModulePermissions();

  if (canonical === 'Admin' && level === 'Full Access') {
    return createFullModulePermissions();
  }
  if (canonical === 'Viewer' || level === 'Read Only') {
    out['dashboard.view'] = true;
    out['stockSummary.view'] = true;
    out['stockRegister.view'] = true;
    out['reports.view'] = true;
    out['transactionHistory.view'] = true;
    out['lowStockReport.view'] = true;
    out['zeroStockReport.view'] = true;
    out['projectWiseReport.view'] = true;
    out['itemWiseReport.view'] = true;
    out['locationWiseReport.view'] = true;
    out['documents.view'] = true;
    if (canonical === 'Admin' || canonical === 'Store Manager') {
      out['items.view'] = true;
      out['variants.view'] = true;
      out['categories.view'] = true;
      out['projects.view'] = true;
      out['locations.view'] = true;
      out['units.view'] = true;
      out['employees.view'] = true;
      out['opening.view'] = true;
      out['inwards.view'] = true;
      out['outwards.view'] = true;
      out['transfers.view'] = true;
      out['audit.view'] = true;
    }
    return out;
  }
  if (canonical === 'Store Manager') {
    for (const key of GRANULAR_PERMISSION_KEYS) {
      if (
        key === 'userPermissions.manage' ||
        key === 'settings.manage' ||
        key === 'backups.manage'
      ) {
        out[key] = false;
      } else {
        out[key] = true;
      }
    }
    return out;
  }
  // Store Officer template
  out['dashboard.view'] = true;
  out['items.view'] = true;
  out['variants.view'] = true;
  out['categories.view'] = true;
  out['projects.view'] = true;
  out['locations.view'] = true;
  out['units.view'] = true;
  out['employees.view'] = true;
  out['opening.view'] = true;
  out['opening.add'] = true;
  out['opening.edit'] = true;
  out['inwards.view'] = true;
  out['inwards.add'] = true;
  out['inwards.edit'] = true;
  out['outwards.view'] = true;
  out['outwards.add'] = true;
  out['outwards.edit'] = true;
  out['transfers.view'] = true;
  out['transfers.add'] = true;
  out['transfers.edit'] = true;
  out['documents.view'] = true;
  out['documents.add'] = true;
  out['documents.edit'] = true;
  out['stockSummary.view'] = true;
  out['stockRegister.view'] = true;
  out['reports.view'] = true;
  out['reports.export'] = true;
  out['transactionHistory.view'] = true;
  out['lowStockReport.view'] = true;
  out['zeroStockReport.view'] = true;
  out['projectWiseReport.view'] = true;
  out['itemWiseReport.view'] = true;
  out['locationWiseReport.view'] = true;
  return out;
}

/**
 * Merges multiple active User Permissions rows belonging to the same email into
 * both a combined modulePermission map (for UI visibility) and a strict
 * per-Location-ID map (for backend location+module authorization).
 */
export function mergeActiveUserPermissions<
  T extends {
    email?: string | null;
    activeStatus?: string | null;
    location?: string | null;
    role?: UserRole | string | null;
    permission?: UserPermissionLevel | string | null;
    modulePermissions?: GranularPermissionRecord | null;
  },
>(
  rows: T[],
  email: string,
): {
  activeRows: T[];
  inactiveRows: T[];
  combinedLocation: string;
  hasExplicitAll: boolean;
  modulePermissions: GranularPermissionRecord;
  locationPermissions: LocationPermissionMap;
} {
  const agg = aggregateActiveUserLocations(rows, email);
  const combined = createEmptyModulePermissions();
  const locationPermissions: LocationPermissionMap = {};

  for (const row of agg.activeRows) {
    const rowPerms = normalizeModulePermissions(row.modulePermissions);
    for (const key of GRANULAR_PERMISSION_KEYS) {
      if (rowPerms[key] === true) {
        combined[key] = true;
      }
    }
    const tokens = parseAssignedLocationTokens(row.location);
    for (const token of tokens) {
      const locKey = isAllLocationsToken(token) ? '*' : token.toLowerCase();
      if (!locationPermissions[locKey]) {
        locationPermissions[locKey] = createEmptyModulePermissions();
      }
      for (const key of GRANULAR_PERMISSION_KEYS) {
        if (rowPerms[key] === true) {
          locationPermissions[locKey][key] = true;
        }
      }
    }
  }

  return {
    activeRows: agg.activeRows,
    inactiveRows: agg.inactiveRows,
    combinedLocation: agg.combinedLocation,
    hasExplicitAll: agg.hasExplicitAll,
    modulePermissions: combined,
    locationPermissions,
  };
}

/**
 * Strict independent permission check.
 * - Never grants access based on role name or email domain alone.
 * - Never infers View from Add/Edit/Delete, Edit from Delete, or Export from View.
 * - When targetLocationId is supplied, validates BOTH the Location ID AND the
 *   specific permission flag for that Location ID in locationPermissions.
 */
export function hasGranularPermission(
  user: {
    modulePermissions?: GranularPermissionRecord | null;
    locationPermissions?: LocationPermissionMap | null;
    location?: string | null;
    role?: UserRole | string | null;
    permission?: UserPermissionLevel | string | null;
  } | null | undefined,
  permKey: GranularPermissionKey,
  targetLocationId?: string | null,
): boolean {
  if (!user) return false;
  const perms = user.modulePermissions;
  if (!perms || typeof perms !== 'object') {
    return false;
  }
  if (perms[permKey] !== true) {
    return false;
  }
  const cleanLoc = String(targetLocationId || '').trim().toLowerCase();
  if (!cleanLoc) return true;

  const locMap = user.locationPermissions;
  if (!locMap || typeof locMap !== 'object' || Object.keys(locMap).length === 0) {
    return isGlobalLocationAccess(user);
  }
  if (locMap['*'] && locMap['*'][permKey] === true && isGlobalLocationAccess(user)) {
    return true;
  }
  return Boolean(locMap[cleanLoc] && locMap[cleanLoc][permKey] === true);
}

/**
 * Returns true if the user has ANY of the specified granular permission keys.
 */
export function hasAnyGranularPermission(
  user: Parameters<typeof hasGranularPermission>[0],
  permKeys: GranularPermissionKey[],
  targetLocationId?: string | null,
): boolean {
  return permKeys.some((key) => hasGranularPermission(user, key, targetLocationId));
}

export function canUserAccessReportType(
  user: Parameters<typeof hasGranularPermission>[0],
  reportType: string,
): boolean {
  const key = String(reportType || '').trim().toLowerCase();
  if (key === 'low-stock') {
    return hasAnyGranularPermission(user, ['lowStockReport.view', 'reports.view']);
  }
  if (key === 'zero-stock') {
    return hasAnyGranularPermission(user, ['zeroStockReport.view', 'reports.view']);
  }
  if (key === 'project-stock') {
    return hasAnyGranularPermission(user, ['projectWiseReport.view', 'reports.view']);
  }
  if (key === 'item-stock') {
    return hasAnyGranularPermission(user, ['itemWiseReport.view', 'reports.view']);
  }
  if (key === 'location-stock' || key === 'location-summary') {
    return hasAnyGranularPermission(user, ['locationWiseReport.view', 'reports.view']);
  }
  if (key === 'stock-summary' || key === 'category-stock' || key === 'item-size-stock' || key === 'brand-stock' || key === 'color-stock') {
    return hasAnyGranularPermission(user, ['stockSummary.view', 'reports.view']);
  }
  if (key === 'stock-register' || key === 'stock-ledger' || key === 'variant-stock') {
    return hasAnyGranularPermission(user, ['stockRegister.view', 'reports.view']);
  }
  if (key === 'transaction-history' || key === 'movement-history' || key === 'issue-register' || key === 'inward-register' || key === 'opening-register' || key === 'transfer-register') {
    return hasAnyGranularPermission(user, ['transactionHistory.view', 'reports.view']);
  }
  return hasGranularPermission(user, 'reports.view');
}

export function countActivePermissionAdmins(
  users: Array<{
    userId?: string;
    email?: string;
    activeStatus?: string | null;
    modulePermissions?: GranularPermissionRecord | null;
  }>,
  excludingUserIds?: string[],
): number {
  const exclude = new Set((excludingUserIds || []).map((id) => String(id).trim()));
  let count = 0;
  for (const u of users || []) {
    if (u.userId && exclude.has(String(u.userId).trim())) continue;
    if (String(u.activeStatus || 'Active').trim().toLowerCase() === 'inactive') continue;
    if (u.modulePermissions && u.modulePermissions['userPermissions.manage'] === true) {
      count++;
    }
  }
  return count;
}

export function isPermissionManagedAdmin(
  user: Parameters<typeof hasGranularPermission>[0],
): boolean {
  return hasGranularPermission(user, 'userPermissions.manage');
}

export function getMasterPermissionPrefix(tab: string): 'items' | 'variants' | 'categories' | 'projects' | 'locations' | 'units' | 'employees' {
  switch (tab) {
    case 'variants': return 'variants';
    case 'categories': return 'categories';
    case 'projects': return 'projects';
    case 'locations': return 'locations';
    case 'units': return 'units';
    case 'employees': return 'employees';
    default: return 'items';
  }
}

export function summarizeUserPermissionCount(perms?: GranularPermissionRecord | null): {
  granted: number;
  total: number;
} {
  let granted = 0;
  for (const key of GRANULAR_PERMISSION_KEYS) {
    if (perms && perms[key] === true) granted++;
  }
  return { granted, total: GRANULAR_PERMISSION_KEYS.length };
}

