import type {
  ActiveStatus,
  InterProjectTransferEntry,
  InwardStockEntry,
  LocationMaster,
  OpeningStockEntry,
  OutwardStockEntry,
} from '../types/inventory';

export const LOCATION_MASTER_SHEET_NAME = 'Location Master' as const;

export const LOCATION_MASTER_HEADERS = [
  'Location ID',
  'Location Code',
  'Location Name',
  'Location Type',
  'Address',
  'City',
  'State',
  'Active Status',
  'Remarks',
  'Created By',
  'Created Timestamp',
  'Modified By',
  'Modification Time',
] as const;

export type LocationMasterHeader = (typeof LOCATION_MASTER_HEADERS)[number];

export const LOCATION_TYPE_OPTIONS = [
  'Head Office',
  'Regional Office',
  'Warehouse / Store',
  'Livelihood Centre',
  'School / Field Centre',
  'Partner Site',
  'Other',
] as const;

export const UNSPECIFIED_LOCATION_ID = '' as const;
export const UNSPECIFIED_LOCATION_FILTER = '__UNSPECIFIED__' as const;
export const UNSPECIFIED_LOCATION_LABEL = 'Unspecified Location (Historical)' as const;
export const LOCATION_REQUIRED_MESSAGE =
  'Location is mandatory. Please select a Location before proceeding.' as const;

export interface LocationIndex {
  list: LocationMaster[];
  byId: Map<string, LocationMaster>;
  byIdLower: Map<string, LocationMaster>;
  byCodeLower: Map<string, LocationMaster>;
  byNormName: Map<string, LocationMaster>;
}

export interface ResolvedLocation {
  key: string;
  locationId: string;
  locationName: string;
  locationCode: string;
  isUnspecified: boolean;
}

export interface LocationRefInput {
  locationId?: string | null;
  locationName?: string | null;
  receivingLocation?: string | null;
}

export function normalizeLocationName(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeLocationCode(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
}

export function generateLocationCode(name: string, existingCodes: Iterable<string> = []): string {
  const taken = new Set<string>();
  for (const c of existingCodes) {
    const clean = String(c || '').trim().toUpperCase();
    if (clean) taken.add(clean);
  }
  const words = String(name || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let base = '';
  if (words.length >= 2) {
    base = `${words[0].slice(0, 6)}-${words
      .slice(1, 3)
      .map((w) => w.slice(0, 3))
      .join('')}`;
  } else if (words.length === 1) {
    base = words[0].slice(0, 12);
  }
  base = normalizeLocationCode(base) || 'LOC';
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function buildLocationIndex(locations?: LocationMaster[] | null): LocationIndex {
  const list = Array.isArray(locations) ? locations : [];
  const byId = new Map<string, LocationMaster>();
  const byIdLower = new Map<string, LocationMaster>();
  const byCodeLower = new Map<string, LocationMaster>();
  const byNormName = new Map<string, LocationMaster>();

  for (const loc of list) {
    const id = String(loc.locationId || '').trim();
    const code = String(loc.locationCode || '').trim();
    const norm = normalizeLocationName(loc.locationName);
    if (id) {
      byId.set(id, loc);
      byIdLower.set(id.toLowerCase(), loc);
    }
    if (code) {
      byCodeLower.set(code.toLowerCase(), loc);
    }
    if (norm && !byNormName.has(norm)) {
      byNormName.set(norm, loc);
    }
  }

  return { list, byId, byIdLower, byCodeLower, byNormName };
}

export function findLocationByIdOrName(
  rawIdOrName: string | null | undefined,
  indexOrList: LocationIndex | LocationMaster[] | undefined,
): LocationMaster | undefined {
  const raw = String(rawIdOrName || '').trim();
  if (!raw) return undefined;
  const index = Array.isArray(indexOrList) || !indexOrList
    ? buildLocationIndex(indexOrList)
    : indexOrList;
  return (
    index.byId.get(raw) ||
    index.byIdLower.get(raw.toLowerCase()) ||
    index.byCodeLower.get(raw.toLowerCase()) ||
    index.byNormName.get(normalizeLocationName(raw))
  );
}

/**
 * Resolves a transaction record's location to a canonical key and display name.
 * - Matches by `locationId` first, then bridges legacy non-empty names case-insensitively.
 * - NEVER fabricates or assigns a location for blank historical records; they remain
 *   under `Unspecified Location (Historical)` (`key: ''`, `isUnspecified: true`).
 */
export function resolveEntryLocation(
  ref: LocationRefInput | null | undefined,
  indexOrList?: LocationIndex | LocationMaster[] | null,
): ResolvedLocation {
  const index =
    indexOrList && !Array.isArray(indexOrList)
      ? indexOrList
      : buildLocationIndex(indexOrList);
  const rawId = String(ref?.locationId || '').trim();
  const rawName = String(ref?.locationName ?? ref?.receivingLocation ?? '')
    .trim()
    .replace(/\s+/g, ' ');

  if (rawId) {
    const byId = index.byId.get(rawId) || index.byIdLower.get(rawId.toLowerCase());
    if (byId) {
      return {
        key: byId.locationId,
        locationId: byId.locationId,
        locationName: byId.locationName,
        locationCode: byId.locationCode || '',
        isUnspecified: false,
      };
    }
    if (rawName) {
      const byName = index.byNormName.get(normalizeLocationName(rawName));
      if (byName) {
        return {
          key: byName.locationId,
          locationId: byName.locationId,
          locationName: byName.locationName,
          locationCode: byName.locationCode || '',
          isUnspecified: false,
        };
      }
    }
    return {
      key: rawId,
      locationId: rawId,
      locationName: rawName || rawId,
      locationCode: '',
      isUnspecified: false,
    };
  }

  if (rawName) {
    const norm = normalizeLocationName(rawName);
    if (norm === normalizeLocationName(UNSPECIFIED_LOCATION_LABEL)) {
      return {
        key: '',
        locationId: '',
        locationName: UNSPECIFIED_LOCATION_LABEL,
        locationCode: '',
        isUnspecified: true,
      };
    }
    const byName = index.byNormName.get(norm);
    if (byName) {
      return {
        key: byName.locationId,
        locationId: byName.locationId,
        locationName: byName.locationName,
        locationCode: byName.locationCode || '',
        isUnspecified: false,
      };
    }
    return {
      key: `NAME::${norm}`,
      locationId: '',
      locationName: rawName,
      locationCode: '',
      isUnspecified: false,
    };
  }

  return {
    key: '',
    locationId: '',
    locationName: UNSPECIFIED_LOCATION_LABEL,
    locationCode: '',
    isUnspecified: true,
  };
}

export function matchesLocationFilter(
  ref: LocationRefInput | null | undefined,
  filterValue: string | null | undefined,
  indexOrList?: LocationIndex | LocationMaster[] | null,
): boolean {
  const cleanFilter = String(filterValue || '').trim();
  if (!cleanFilter || cleanFilter.toUpperCase() === 'ALL') return true;
  const index =
    indexOrList && !Array.isArray(indexOrList)
      ? indexOrList
      : buildLocationIndex(indexOrList);
  const resolved = resolveEntryLocation(ref, index);
  if (cleanFilter === UNSPECIFIED_LOCATION_FILTER) {
    return resolved.isUnspecified;
  }
  const target =
    index.byId.get(cleanFilter) ||
    index.byIdLower.get(cleanFilter.toLowerCase()) ||
    index.byNormName.get(normalizeLocationName(cleanFilter));
  if (target) {
    return resolved.key === target.locationId;
  }
  return (
    resolved.key === cleanFilter ||
    resolved.locationId.toLowerCase() === cleanFilter.toLowerCase() ||
    normalizeLocationName(resolved.locationName) === normalizeLocationName(cleanFilter)
  );
}

export function formatLocationLabel(loc?: Pick<LocationMaster, 'locationCode' | 'locationName' | 'locationId'> | null): string {
  if (!loc) return UNSPECIFIED_LOCATION_LABEL;
  const name = String(loc.locationName || '').trim();
  const code = String(loc.locationCode || '').trim();
  if (name && code && name.toUpperCase() !== code.toUpperCase()) {
    return `${name} (${code})`;
  }
  return name || code || String(loc.locationId || '').trim() || UNSPECIFIED_LOCATION_LABEL;
}

function countUpperChars(str: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch >= 'A' && ch <= 'Z') count += 1;
  }
  return count;
}

/**
 * Discovers real Location Master entries strictly from existing non-empty
 * location values already stored in database transactions (primarily
 * `inwardsStock.receivingLocation`). Deduplicates case-insensitively and
 * NEVER mutates historical records or invents locations for blank rows.
 */
export function deriveLocationsFromDatabase(db: {
  openingStock?: OpeningStockEntry[];
  inwardsStock?: InwardStockEntry[];
  outwardsStock?: OutwardStockEntry[];
  interProjectTransfers?: InterProjectTransferEntry[];
}): LocationMaster[] {
  const bestLabelByNorm = new Map<string, string>();
  const register = (raw?: string | null) => {
    const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    const norm = normalizeLocationName(cleaned);
    if (!norm || norm === '-' || norm === '—' || norm === 'n/a' || norm === 'na') return;
    if (norm === normalizeLocationName(UNSPECIFIED_LOCATION_LABEL)) return;
    const existing = bestLabelByNorm.get(norm);
    if (!existing || countUpperChars(cleaned) > countUpperChars(existing)) {
      bestLabelByNorm.set(norm, cleaned);
    }
  };

  for (const inw of db.inwardsStock || []) {
    register(inw.receivingLocation);
  }
  for (const op of db.openingStock || []) {
    register(op.locationName);
  }
  for (const out of db.outwardsStock || []) {
    register(out.locationName);
  }
  for (const tr of db.interProjectTransfers || []) {
    register(tr.sourceLocationName);
    register(tr.destinationLocationName);
  }

  const sortedNames = Array.from(bestLabelByNorm.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  );

  const usedCodes = new Set<string>();
  return sortedNames.map((name, idx) => {
    const locationId = `LOC-${String(idx + 1).padStart(4, '0')}`;
    const locationCode = generateLocationCode(name, usedCodes);
    usedCodes.add(locationCode);
    const lower = name.toLowerCase();
    const locationType = lower.includes('head office')
      ? 'Head Office'
      : lower.includes('office')
        ? 'Regional Office'
        : lower.includes('livelihood') || lower.includes('lh center') || lower.includes('lh centre')
          ? 'Livelihood Centre'
          : lower.includes('school') || lower.includes('center') || lower.includes('centre')
            ? 'School / Field Centre'
            : lower.includes('warehouse') || lower.includes('store') || lower.includes('godown')
              ? 'Warehouse / Store'
              : 'Other';
    return {
      locationId,
      locationCode,
      locationName: name,
      locationType,
      address: '',
      city: '',
      state: '',
      activeStatus: 'Active' as ActiveStatus,
      remarks: 'Discovered from existing Stock Register records',
      createdBy: 'System',
      createdAt: '',
    };
  });
}

export function mergeLocationsFromSheet(
  localLocations: LocationMaster[] = [],
  remoteLocations: LocationMaster[] = [],
): LocationMaster[] {
  if (!Array.isArray(remoteLocations) || remoteLocations.length === 0) {
    return Array.isArray(localLocations) ? [...localLocations] : [];
  }
  const merged: LocationMaster[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

  for (const raw of remoteLocations) {
    const id = String(raw.locationId || '').trim();
    const name = String(raw.locationName || '').trim().replace(/\s+/g, ' ');
    if (!id && !name) continue;
    const norm = normalizeLocationName(name);
    if (id && seenIds.has(id.toLowerCase())) continue;
    if (norm && seenNames.has(norm)) continue;
    if (id) seenIds.add(id.toLowerCase());
    if (norm) seenNames.add(norm);
    merged.push({
      locationId: id || `LOC-${String(merged.length + 1).padStart(4, '0')}`,
      locationCode: String(raw.locationCode || '').trim() || id,
      locationName: name || id,
      locationType: String(raw.locationType || '').trim() || 'Other',
      address: String(raw.address || '').trim(),
      city: String(raw.city || '').trim(),
      state: String(raw.state || '').trim(),
      activeStatus: String(raw.activeStatus || 'Active').trim().toLowerCase() === 'inactive' ? 'Inactive' : 'Active',
      remarks: String(raw.remarks || '').trim(),
      createdBy: String(raw.createdBy || '').trim() || undefined,
      createdAt: String(raw.createdAt || '').trim() || undefined,
      modifiedBy: String(raw.modifiedBy || '').trim() || undefined,
      modificationTime: String(raw.modificationTime || '').trim() || undefined,
    });
  }

  for (const local of localLocations || []) {
    const id = String(local.locationId || '').trim();
    const norm = normalizeLocationName(local.locationName);
    if (id && seenIds.has(id.toLowerCase())) continue;
    if (norm && seenNames.has(norm)) continue;
    if (id) seenIds.add(id.toLowerCase());
    if (norm) seenNames.add(norm);
    merged.push(local);
  }

  return merged;
}

export function validateLocationCandidate(params: {
  candidate: {
    locationName?: string;
    locationCode?: string;
    locationType?: string;
    address?: string;
    city?: string;
    state?: string;
    activeStatus?: string;
    remarks?: string;
  };
  existingLocations: LocationMaster[];
  excludeLocationId?: string;
}): { valid: boolean; reason?: string; statusCode?: 400 | 409 } {
  const { candidate, existingLocations, excludeLocationId } = params;
  const name = String(candidate.locationName || '').trim().replace(/\s+/g, ' ');
  if (!name) {
    return { valid: false, statusCode: 400, reason: 'Location Name is required.' };
  }
  if (name.length > 160) {
    return { valid: false, statusCode: 400, reason: 'Location Name must be 160 characters or fewer.' };
  }
  if (normalizeLocationName(name) === normalizeLocationName(UNSPECIFIED_LOCATION_LABEL)) {
    return { valid: false, statusCode: 400, reason: 'That location name is reserved for historical records.' };
  }

  const code = String(candidate.locationCode || '').trim();
  if (code && code.length > 32) {
    return { valid: false, statusCode: 400, reason: 'Location Code must be 32 characters or fewer.' };
  }

  const statusRaw = candidate.activeStatus;
  if (statusRaw !== undefined && statusRaw !== 'Active' && statusRaw !== 'Inactive') {
    return { valid: false, statusCode: 400, reason: 'Active Status must be Active or Inactive.' };
  }

  const normName = normalizeLocationName(name);
  const dupName = (existingLocations || []).find(
    (loc) =>
      loc.locationId !== excludeLocationId &&
      normalizeLocationName(loc.locationName) === normName,
  );
  if (dupName) {
    return {
      valid: false,
      statusCode: 409,
      reason: `Location "${name}" already exists (${dupName.locationId}).`,
    };
  }

  if (code) {
    const codeLower = code.toLowerCase();
    const dupCode = (existingLocations || []).find(
      (loc) =>
        loc.locationId !== excludeLocationId &&
        String(loc.locationCode || '').trim().toLowerCase() === codeLower,
    );
    if (dupCode) {
      return {
        valid: false,
        statusCode: 409,
        reason: `Location Code "${code}" is already assigned to "${dupCode.locationName}" (${dupCode.locationId}).`,
      };
    }
  }

  return { valid: true };
}

/**
 * Parses an Indian Financial Year string (e.g. `2026-27` or `2026-2027` or `FY 2026-27`)
 * into `{ dateFrom: 'YYYY-04-01', dateTo: 'YYYY+1-03-31' }`.
 */
export function getFinancialYearDateRange(
  fy?: string | null,
): { dateFrom: string; dateTo: string } | null {
  const clean = String(fy || '').trim().replace(/^FY\s*/i, '');
  if (!clean) return null;
  const match = clean.match(/^(\d{4})\s*[-–/]\s*(\d{2}|\d{4})$/);
  if (!match) return null;
  const startYear = Number(match[1]);
  if (!Number.isFinite(startYear) || startYear < 2000 || startYear > 2100) return null;
  const endPart = match[2].length === 2 ? Number(`${String(startYear).slice(0, 2)}${match[2]}`) : Number(match[2]);
  const endYear = endPart === startYear + 1 ? endPart : startYear + 1;
  return {
    dateFrom: `${startYear}-04-01`,
    dateTo: `${endYear}-03-31`,
  };
}

export function dateToFinancialYear(dateStr?: string | null): string | null {
  const clean = String(dateStr || '').trim().slice(0, 10);
  const match = clean.match(/^(\d{4})-(\d{2})-/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return null;
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function collectAvailableFinancialYears(db: {
  openingStock?: Array<{ openingDate?: string }>;
  inwardsStock?: Array<{ grnDate?: string }>;
  outwardsStock?: Array<{ dispatchDate?: string; requisitionDate?: string }>;
  interProjectTransfers?: Array<{ transferDate?: string; dispatchDate?: string; receivedDate?: string }>;
}): string[] {
  const set = new Set<string>();
  const currentFy = dateToFinancialYear(new Date().toISOString().slice(0, 10));
  if (currentFy) set.add(currentFy);

  const add = (d?: string) => {
    const fy = dateToFinancialYear(d);
    if (fy) set.add(fy);
  };
  for (const op of db.openingStock || []) add(op.openingDate);
  for (const inw of db.inwardsStock || []) add(inw.grnDate);
  for (const out of db.outwardsStock || []) add(out.dispatchDate || out.requisitionDate);
  for (const tr of db.interProjectTransfers || []) {
    add(tr.transferDate);
    add(tr.dispatchDate);
    add(tr.receivedDate);
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function validateMandatoryLocation(
  rawLocationId: unknown,
  locations?: LocationMaster[] | LocationIndex | null,
): { valid: boolean; location?: LocationMaster; error?: string } {
  const cleanId = String(rawLocationId ?? '').trim();
  if (!cleanId) {
    return { valid: false, error: LOCATION_REQUIRED_MESSAGE };
  }
  const index =
    locations && !Array.isArray(locations) ? locations : buildLocationIndex(locations);
  const matched =
    index.byId.get(cleanId) || index.byIdLower.get(cleanId.toLowerCase());
  if (!matched) {
    return {
      valid: false,
      error: `${LOCATION_REQUIRED_MESSAGE} Selected location "${cleanId}" was not found in Location Master.`,
    };
  }
  if (matched.activeStatus !== 'Active') {
    return {
      valid: false,
      error: `${LOCATION_REQUIRED_MESSAGE} Location "${matched.locationName}" is Inactive.`,
    };
  }
  return { valid: true, location: matched };
}

export function countMissingLocationRecords(
  entries: LocationRefInput[] | null | undefined,
  indexOrList?: LocationIndex | LocationMaster[] | null,
): number {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  const index =
    indexOrList && !Array.isArray(indexOrList)
      ? indexOrList
      : buildLocationIndex(indexOrList);
  let count = 0;
  for (const entry of entries) {
    if (resolveEntryLocation(entry, index).isUnspecified) {
      count += 1;
    }
  }
  return count;
}
