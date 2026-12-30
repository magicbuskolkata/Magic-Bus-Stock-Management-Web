import type { AppSettings, StockDatabase } from '../types/inventory';

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asStr(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return String(value);
}

function asDateStr(value: unknown): string {
  const s = asStr(value).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return s;
}

function asNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function unwrapCandidate(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let obj = raw as Record<string, unknown>;
  if (obj.ok === false) return null;

  for (let i = 0; i < 3; i += 1) {
    const hasCoreArrays =
      Array.isArray(obj.items) ||
      Array.isArray(obj.projects) ||
      Array.isArray(obj.openingStock) ||
      Array.isArray(obj.inwardsStock) ||
      Array.isArray(obj.outwardsStock);
    if (hasCoreArrays) return obj;

    if (obj.db && typeof obj.db === 'object' && !Array.isArray(obj.db)) {
      obj = obj.db as Record<string, unknown>;
      continue;
    }
    if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
      obj = obj.data as Record<string, unknown>;
      continue;
    }
    if (obj.bootstrap && typeof obj.bootstrap === 'object' && !Array.isArray(obj.bootstrap)) {
      obj = obj.bootstrap as Record<string, unknown>;
      continue;
    }
    break;
  }
  return obj;
}

export function hasCoreStockCollections(raw: unknown): boolean {
  const obj = unwrapCandidate(raw);
  if (!obj) return false;
  return (
    Array.isArray(obj.items) &&
    Array.isArray(obj.projects) &&
    Array.isArray(obj.openingStock) &&
    Array.isArray(obj.inwardsStock) &&
    Array.isArray(obj.outwardsStock)
  );
}

export function normalizeAppSettings(rawSettings: unknown): AppSettings {
  const s = asRecord(rawSettings);
  return {
    organizationName: asStr(s.organizationName, 'Magic Bus India Foundation'),
    driveRootFolder: asStr(s.driveRootFolder, ''),
    databaseFolderId: asStr(s.databaseFolderId, ''),
    spreadsheetId: asStr(s.spreadsheetId, ''),
    appsScriptWebAppUrl: asStr(s.appsScriptWebAppUrl, ''),
    useAppsScriptBackend: Boolean(s.useAppsScriptBackend),
    autoBackupEnabled: s.autoBackupEnabled !== false,
    allowAdminNegativeOverride: Boolean(s.allowAdminNegativeOverride),
    lastBackupAt: s.lastBackupAt ? asStr(s.lastBackupAt) : undefined,
  };
}

/**
 * Safely normalizes any StockDatabase payload returned by Express or Google Apps Script
 * so missing keys, missing `settings`, null cells, or numeric values from Google Sheets
 * can never throw uncaught render errors and blank the app after login.
 */
export function normalizeStockDatabase(raw: unknown): StockDatabase | null {
  const obj = unwrapCandidate(raw);
  if (!obj) return null;

  const hasAnyRecognizedKey =
    'items' in obj ||
    'projects' in obj ||
    'categories' in obj ||
    'openingStock' in obj ||
    'inwardsStock' in obj ||
    'outwardsStock' in obj ||
    'settings' in obj ||
    'locations' in obj ||
    'users' in obj;

  if (!hasAnyRecognizedKey) return null;

  const items = asArray<Record<string, unknown>>(obj.items).map((it) => {
    const r = asRecord(it);
    return {
      ...r,
      itemId: asStr(r.itemId),
      itemCode: asStr(r.itemCode),
      itemName: asStr(r.itemName),
      categoryId: asStr(r.categoryId),
      categoryName: asStr(r.categoryName),
      unit: asStr(r.unit, 'Nos'),
      minStockLevel: asNum(r.minStockLevel),
      reorderLevel: asNum(r.reorderLevel),
      defaultRate: asNum(r.defaultRate),
      activeStatus: asStr(r.activeStatus, 'Active') === 'Inactive' ? 'Inactive' : 'Active',
      remarks: asStr(r.remarks),
      variantTracking: asStr(r.variantTracking, 'No') === 'Yes' ? 'Yes' : 'No',
    };
  }) as StockDatabase['items'];

  const variants = asArray<Record<string, unknown>>(obj.variants).map((v) => {
    const r = asRecord(v);
    return {
      ...r,
      variantId: asStr(r.variantId),
      itemId: asStr(r.itemId),
      itemCode: asStr(r.itemCode),
      itemName: asStr(r.itemName),
      variantSku: asStr(r.variantSku),
      brand: asStr(r.brand),
      size: asStr(r.size),
      color: asStr(r.color),
      sleeveType: asStr(r.sleeveType),
      modelSpec: asStr(r.modelSpec),
      unit: asStr(r.unit),
      activeStatus: asStr(r.activeStatus, 'Active') === 'Inactive' ? 'Inactive' : 'Active',
      remarks: asStr(r.remarks),
      createdBy: asStr(r.createdBy),
      createdDate: asStr(r.createdDate),
    };
  }) as unknown as NonNullable<StockDatabase['variants']>;

  const projects = asArray<Record<string, unknown>>(obj.projects).map((p) => {
    const r = asRecord(p);
    return {
      ...r,
      projectId: asStr(r.projectId),
      projectName: asStr(r.projectName),
      funderCode: asStr(r.funderCode),
      funderName: asStr(r.funderName),
      sof: asStr(r.sof),
      location: asStr(r.location),
      projectedStartDate: asDateStr(r.projectedStartDate),
      projectedEndDate: asDateStr(r.projectedEndDate),
      department: asStr(r.department),
      center: asStr(r.center),
      outreachTarget: asNum(r.outreachTarget),
      totalApprovedBudget: asNum(r.totalApprovedBudget),
      currency: asStr(r.currency, 'INR'),
      activeStatus: asStr(r.activeStatus, 'Active') === 'Inactive' ? 'Inactive' : 'Active',
      remarks: asStr(r.remarks),
    };
  }) as StockDatabase['projects'];

  const categories = asArray<Record<string, unknown>>(obj.categories).map((c) => {
    const r = asRecord(c);
    return {
      ...r,
      categoryId: asStr(r.categoryId),
      categoryName: asStr(r.categoryName),
      description: asStr(r.description),
      activeStatus: asStr(r.activeStatus, 'Active') === 'Inactive' ? 'Inactive' : 'Active',
    };
  }) as StockDatabase['categories'];

  const units = asArray<Record<string, unknown>>(obj.units).map((u) => {
    const r = asRecord(u);
    return {
      ...r,
      unitCode: asStr(r.unitCode),
      unitName: asStr(r.unitName),
      description: asStr(r.description),
      activeStatus: asStr(r.activeStatus, 'Active') === 'Inactive' ? 'Inactive' : 'Active',
    };
  }) as StockDatabase['units'];

  const employees = asArray<Record<string, unknown>>(obj.employees).map((e) => {
    const r = asRecord(e);
    return {
      ...r,
      employeeId: asStr(r.employeeId),
      employeeName: asStr(r.employeeName),
      designation: asStr(r.designation),
      department: asStr(r.department),
      location: asStr(r.location),
      contact: asStr(r.contact),
      activeStatus: asStr(r.activeStatus, 'Active') === 'Inactive' ? 'Inactive' : 'Active',
      remarks: asStr(r.remarks),
    };
  }) as StockDatabase['employees'];

  const locations = asArray<Record<string, unknown>>(obj.locations).map((l) => {
    const r = asRecord(l);
    return {
      ...r,
      locationId: asStr(r.locationId),
      locationCode: asStr(r.locationCode),
      locationName: asStr(r.locationName),
      locationType: asStr(r.locationType, 'Other'),
      address: asStr(r.address),
      city: asStr(r.city),
      state: asStr(r.state),
      activeStatus: asStr(r.activeStatus, 'Active') === 'Inactive' ? 'Inactive' : 'Active',
      remarks: asStr(r.remarks),
    };
  }) as NonNullable<StockDatabase['locations']>;

  const openingStock = asArray<Record<string, unknown>>(obj.openingStock).map((o) => {
    const r = asRecord(o);
    return {
      ...r,
      openingEntryId: asStr(r.openingEntryId),
      openingDate: asDateStr(r.openingDate),
      projectId: asStr(r.projectId),
      projectName: asStr(r.projectName),
      itemId: asStr(r.itemId),
      itemCode: asStr(r.itemCode),
      itemName: asStr(r.itemName),
      categoryName: asStr(r.categoryName),
      itemQuantity: asNum(r.itemQuantity),
      unit: asStr(r.unit),
      remarks: asStr(r.remarks),
      enteredBy: asStr(r.enteredBy),
      entryTimestamp: asStr(r.entryTimestamp),
      variantId: r.variantId ? asStr(r.variantId) : undefined,
      variantSku: r.variantSku ? asStr(r.variantSku) : undefined,
      locationId: r.locationId ? asStr(r.locationId) : undefined,
      locationName: r.locationName ? asStr(r.locationName) : undefined,
    };
  }) as StockDatabase['openingStock'];

  const inwardsStock = asArray<Record<string, unknown>>(obj.inwardsStock).map((i) => {
    const r = asRecord(i);
    return {
      ...r,
      inwardEntryId: asStr(r.inwardEntryId),
      grnNo: asStr(r.grnNo),
      grnDate: asDateStr(r.grnDate),
      poNo: asStr(r.poNo),
      poDate: asDateStr(r.poDate),
      vendorName: asStr(r.vendorName),
      vendorInvoiceNo: asStr(r.vendorInvoiceNo),
      projectId: asStr(r.projectId),
      projectName: asStr(r.projectName),
      itemId: asStr(r.itemId),
      itemCode: asStr(r.itemCode),
      itemName: asStr(r.itemName),
      categoryName: asStr(r.categoryName),
      unit: asStr(r.unit),
      receivedQuantity: asNum(r.receivedQuantity),
      acceptedQuantity: r.acceptedQuantity !== undefined && r.acceptedQuantity !== '' && r.acceptedQuantity !== null ? asNum(r.acceptedQuantity) : undefined,
      rejectedQuantity: r.rejectedQuantity !== undefined && r.rejectedQuantity !== '' && r.rejectedQuantity !== null ? asNum(r.rejectedQuantity) : undefined,
      unitRate: asNum(r.unitRate),
      lineAmount: asNum(r.lineAmount),
      postingStatus: asStr(r.postingStatus, 'Draft'),
      receivingLocation: asStr(r.receivingLocation),
      locationId: r.locationId ? asStr(r.locationId) : undefined,
      locationName: r.locationName ? asStr(r.locationName) : undefined,
      variantId: r.variantId ? asStr(r.variantId) : undefined,
      variantSku: r.variantSku ? asStr(r.variantSku) : undefined,
      enteredBy: asStr(r.enteredBy),
      entryTimestamp: asStr(r.entryTimestamp),
      remarks: asStr(r.remarks),
    };
  }) as unknown as StockDatabase['inwardsStock'];

  const outwardsStock = asArray<Record<string, unknown>>(obj.outwardsStock).map((o) => {
    const r = asRecord(o);
    return {
      ...r,
      issueNumber: asStr(r.issueNumber),
      requisitionNo: asStr(r.requisitionNo),
      requisitionDate: asDateStr(r.requisitionDate),
      dispatchDate: asDateStr(r.dispatchDate),
      projectId: asStr(r.projectId),
      projectName: asStr(r.projectName),
      employeeId: asStr(r.employeeId),
      employeeName: asStr(r.employeeName),
      itemId: asStr(r.itemId),
      itemCode: asStr(r.itemCode),
      itemName: asStr(r.itemName),
      categoryName: asStr(r.categoryName),
      unit: asStr(r.unit),
      requiredQuantity: asNum(r.requiredQuantity),
      issuedQuantity: asNum(r.issuedQuantity),
      approvalStatus: asStr(r.approvalStatus),
      dispatchStatus: asStr(r.dispatchStatus, 'Draft'),
      enteredBy: asStr(r.enteredBy),
      postedBy: r.postedBy ? asStr(r.postedBy) : undefined,
      postedByEmail: r.postedByEmail ? asStr(r.postedByEmail) : undefined,
      postedAt: r.postedAt ? asStr(r.postedAt) : undefined,
      locationId: r.locationId ? asStr(r.locationId) : undefined,
      locationName: r.locationName ? asStr(r.locationName) : undefined,
      variantId: r.variantId ? asStr(r.variantId) : undefined,
      variantSku: r.variantSku ? asStr(r.variantSku) : undefined,
      remarks: asStr(r.remarks),
    };
  }) as StockDatabase['outwardsStock'];

  const interProjectTransfers = asArray<Record<string, unknown>>(obj.interProjectTransfers).map(
    (t) => {
      const r = asRecord(t);
      return {
        ...r,
        transferNumber: asStr(r.transferNumber),
        transferDate: asDateStr(r.transferDate),
        dispatchDate: asDateStr(r.dispatchDate),
        receivedDate: asDateStr(r.receivedDate),
        sourceProjectId: asStr(r.sourceProjectId),
        sourceProjectName: asStr(r.sourceProjectName),
        destinationProjectId: asStr(r.destinationProjectId),
        destinationProjectName: asStr(r.destinationProjectName),
        sourceLocationId: asStr(r.sourceLocationId),
        sourceLocationName: asStr(r.sourceLocationName),
        destinationLocationId: asStr(r.destinationLocationId),
        destinationLocationName: asStr(r.destinationLocationName),
        itemId: asStr(r.itemId),
        itemCode: asStr(r.itemCode),
        itemName: asStr(r.itemName),
        categoryName: asStr(r.categoryName),
        unit: asStr(r.unit),
        variantId: r.variantId ? asStr(r.variantId) : undefined,
        variantSku: r.variantSku ? asStr(r.variantSku) : undefined,
        transferQuantity: asNum(r.transferQuantity),
        status: asStr(r.status, 'Draft'),
        remarks: asStr(r.remarks),
      };
    },
  ) as NonNullable<StockDatabase['interProjectTransfers']>;

  const users = asArray<Record<string, unknown>>(obj.users).map((u) => {
    const r = asRecord(u);
    return {
      ...r,
      userId: asStr(r.userId),
      userName: asStr(r.userName),
      email: asStr(r.email),
      role: asStr(r.role, 'Viewer'),
      department: asStr(r.department),
      location: asStr(r.location),
      permission: r.permission ? asStr(r.permission) : undefined,
      customModules: Array.isArray(r.customModules) ? r.customModules.map((m) => asStr(m)) : [],
      activeStatus: asStr(r.activeStatus, 'Active') === 'Inactive' ? 'Inactive' : 'Active',
      remarks: asStr(r.remarks),
    };
  }) as StockDatabase['users'];

  return {
    instructions: asArray(obj.instructions),
    items,
    variants,
    projects,
    categories,
    units,
    employees,
    locations,
    openingStock,
    inwardsStock,
    outwardsStock,
    interProjectTransfers,
    stockSummary: Array.isArray(obj.stockSummary)
      ? (obj.stockSummary as StockDatabase['stockSummary'])
      : undefined,
    documents: asArray(obj.documents),
    users,
    auditLogs: asArray(obj.auditLogs),
    backups: asArray(obj.backups),
    settings: normalizeAppSettings(obj.settings),
  };
}
