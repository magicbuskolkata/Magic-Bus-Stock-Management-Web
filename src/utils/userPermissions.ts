import type {
  CanonicalUserRole,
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

export function isGlobalLocationAccess(user: {
  role?: UserRole | string | null;
  permission?: UserPermissionLevel | string | null;
  location?: string | null;
}): boolean {
  const canonicalRole = normalizeUserRole(user.role);
  const perm = normalizePermissionLevel(user.permission, user.role);
  const loc = String(user.location || '').trim().toLowerCase();
  return (
    canonicalRole === 'Admin' &&
    perm === 'Full Access' &&
    (!loc || loc === ALL_LOCATIONS_VALUE.toLowerCase() || loc === 'all')
  );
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

export function matchesAssignedLocation(
  assignedLocation: string | undefined | null,
  recordLocationId?: string | null,
  recordLocationName?: string | null,
  locationsDirectory?: Array<{ locationId?: string; locationName?: string; locationCode?: string }>,
): boolean {
  const assignedRaw = String(assignedLocation || '').trim().toLowerCase();
  if (!assignedRaw) return false;
  if (assignedRaw === ALL_LOCATIONS_VALUE.toLowerCase() || assignedRaw === 'all') return true;

  const assignedTokens = assignedRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const candidates = new Set<string>();
  const idClean = String(recordLocationId || '').trim().toLowerCase();
  const nameClean = String(recordLocationName || '').trim().toLowerCase();
  if (idClean) candidates.add(idClean);
  if (nameClean) candidates.add(nameClean);

  if (locationsDirectory && locationsDirectory.length > 0) {
    for (const loc of locationsDirectory) {
      const lid = String(loc.locationId || '').trim().toLowerCase();
      const lname = String(loc.locationName || '').trim().toLowerCase();
      const lcode = String(loc.locationCode || '').trim().toLowerCase();
      if (
        (idClean && (idClean === lid || idClean === lcode)) ||
        (nameClean && (nameClean === lname || nameClean === lcode))
      ) {
        if (lid) candidates.add(lid);
        if (lname) candidates.add(lname);
        if (lcode) candidates.add(lcode);
      }
    }
  }

  return assignedTokens.some((token) => candidates.has(token));
}
