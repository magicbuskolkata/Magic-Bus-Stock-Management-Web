import {
  STOCK_DATABASE_FOLDER_ID,
  STOCK_SPREADSHEET_ID,
  createSeedDatabase,
} from '../data/seedDatabase.ts';
import { getDefaultStockGasUrl } from './gasBridge';
import type {
  AuditLogEntry,
  BackupRecord,
  CategoryMaster,
  DocumentRecord,
  DocumentType,
  EmployeeMaster,
  ExtractedDispatchDocument,
  ExtractedPODocument,
  InwardStockEntry,
  ItemMaster,
  LocationMaster,
  OpeningStockEntry,
  OperatorIdentity,
  OutwardStockEntry,
  ProjectMaster,
  StockDatabase,
  UnitMaster,
  UserAccount,
  UserRole,
  VariantMaster,
} from '../types/inventory';
import {
  callGasWebApp,
  getGasConfig,
  setGasConfig,
  validateGasWebAppUrl,
} from './gasBridge';
import {
  buildDestinationReceiptReport,
  buildInTransitStockReport,
  buildItemVariantTransferHistory,
  buildPendingTransfersReport,
  buildProjectTransferReport,
  buildSourceTransferReport,
} from './interProjectTransfer';
import {
  countEmployeeOutwardReferences,
  normalizeEmployeeId,
  normalizeEmployeeName,
  validateEmployeeCandidate,
} from './employeeMaster';
import {
  formatDocumentFileName,
  generateMasterCode,
  generateNextRequisitionNo,
  generateNextSequence,
} from './numberGenerator';
import {
  AUTH_ERROR_MESSAGES,
  isOfficialMagicBusEmail,
  normalizeOfficialEmail,
  normalizePermissionLevel,
  normalizeUserRole,
} from './userPermissions.ts';
import {
  LEGACY_UNSPECIFIED_VARIANT_ID,
  LEGACY_UNSPECIFIED_VARIANT_SKU,
  buildBrandStockSummary,
  buildCategoryStockSummary,
  buildColorStockSummary,
  buildItemSizeStockSummary,
  buildItemStockSummary,
  buildProjectItemStockLedger,
  buildSizeDistributionSummary,
  buildStockSummaryRows,
  calculateProjectItemStock,
  generateVariantSku,
  isDuplicateInwardTransaction,
  validateOutwardDispatch,
  validateVariantCandidate,
} from './stockEngine';
import {
  LOCATION_REQUIRED_MESSAGE,
  buildLocationStockSummaryCards,
  buildProjectLocationItemStockLedger,
  calculateProjectLocationItemStock,
  deriveLocationsFromDatabase,
  generateLocationCode,
  mergeLocationsFromSheet,
  normalizeLocationCode,
  resolveEntryLocation,
  validateLocationCandidate,
  type LocationStockFilter,
} from './locationStock';
import {
  STOCK_REGISTER_18_SHEETS,
  buildWorkbookBytesFromSheetsValueRanges,
  decodeBase64ToUint8Array,
  parseStockWorkbookToDatabase,
  summarizeDatabaseCounts,
} from './stockWorkbookParser';

const LOCAL_DB_KEY = 'mb_stock_register_browser_db_v1';

export class BrowserApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = 'BrowserApiError';
    this.status = status;
    this.code = code;
  }
}

export type { OperatorIdentity };

export interface BrowserRequestContext {
  token?: string | null;
  googleToken?: string | null;
}

let memoryStorageJson: string | null = null;

function getStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadBrowserStockDb(): StockDatabase {
  const storage = getStorage();
  const raw = storage ? storage.getItem(LOCAL_DB_KEY) : memoryStorageJson;
  if (!raw) {
    const seed = createSeedDatabase();
    const json = JSON.stringify(seed);
    if (storage) storage.setItem(LOCAL_DB_KEY, json);
    else memoryStorageJson = json;
    return seed;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StockDatabase>;
    const seed = createSeedDatabase();
    return {
      ...seed,
      ...parsed,
      items: (parsed.items || seed.items || []).map((item) => ({
        ...item,
        variantTracking: item.variantTracking === 'Yes' ? 'Yes' : 'No',
      })),
      variants: Array.isArray(parsed.variants) ? parsed.variants : seed.variants || [],
      locations: Array.isArray(parsed.locations)
        ? parsed.locations
        : deriveLocationsFromDatabase({
            openingStock: parsed.openingStock || [],
            inwardsStock: parsed.inwardsStock || [],
            outwardsStock: parsed.outwardsStock || [],
            interProjectTransfers: parsed.interProjectTransfers || [],
          }),
      settings: { ...seed.settings, ...(parsed.settings || {}) },
    };
  } catch {
    const seed = createSeedDatabase();
    const json = JSON.stringify(seed);
    if (storage) storage.setItem(LOCAL_DB_KEY, json);
    else memoryStorageJson = json;
    return seed;
  }
}

export function saveBrowserStockDb(db: StockDatabase): void {
  const storage = getStorage();
  const json = JSON.stringify(db);
  if (storage) storage.setItem(LOCAL_DB_KEY, json);
  else memoryStorageJson = json;
}

function appendAudit(
  db: StockDatabase,
  operator: OperatorIdentity,
  action: string,
  entityType: string,
  entityId: string,
  details: string,
): void {
  const log: AuditLogEntry = {
    logId: generateMasterCode('LOG', db.auditLogs.map((l) => l.logId), 5),
    timestamp: new Date().toISOString(),
    userId: operator.userId,
    userName: operator.userName,
    action,
    entityType,
    entityId,
    details,
  };
  db.auditLogs.unshift(log);
  if (db.auditLogs.length > 500) {
    db.auditLogs = db.auditLogs.slice(0, 500);
  }
}

function assertRole(operator: OperatorIdentity, allowed: UserRole[]) {
  const operatorCanonical = normalizeUserRole(operator.role);
  const allowedCanonical = allowed.map((r) => normalizeUserRole(r));
  if (!allowedCanonical.includes(operatorCanonical)) {
    throw new BrowserApiError(
      `Role "${operator.role}" cannot perform this action. Required: ${allowed.join(' or ')}.`,
      403,
    );
  }
}

function resolveLineVariant(
  db: StockDatabase,
  item: ItemMaster,
  rawVariantId?: string,
  rawVariantSku?: string,
): { variantId: string; variantSku: string } {
  const cleanId = String(rawVariantId || '').trim();
  const cleanSku = String(rawVariantSku || '').trim();
  const variants = db.variants || [];

  if (cleanId === LEGACY_UNSPECIFIED_VARIANT_ID || cleanSku === LEGACY_UNSPECIFIED_VARIANT_SKU) {
    if (item.variantTracking === 'Yes') {
      throw new BrowserApiError(
        `Please select a registered active variant for "${item.itemName}" instead of legacy placeholder.`,
        400,
      );
    }
    return {
      variantId: LEGACY_UNSPECIFIED_VARIANT_ID,
      variantSku: LEGACY_UNSPECIFIED_VARIANT_SKU,
    };
  }

  let matched: VariantMaster | undefined;
  if (cleanId) {
    matched = variants.find((v) => v.variantId === cleanId);
    if (!matched) {
      throw new BrowserApiError(`Variant ID "${cleanId}" not found in Variant Master.`, 400);
    }
  } else if (cleanSku) {
    matched = variants.find((v) => v.variantSku.toLowerCase() === cleanSku.toLowerCase());
    if (!matched) {
      throw new BrowserApiError(`Variant SKU "${cleanSku}" not found in Variant Master.`, 400);
    }
  }

  if (matched) {
    if (matched.itemId !== item.itemId) {
      throw new BrowserApiError(
        `Variant "${matched.variantSku}" belongs to "${matched.itemName}", not "${item.itemName}".`,
        400,
      );
    }
    if (matched.activeStatus !== 'Active') {
      throw new BrowserApiError(
        `Variant "${matched.variantSku}" is Inactive and cannot be used in new transactions.`,
        400,
      );
    }
    return { variantId: matched.variantId, variantSku: matched.variantSku };
  }

  if (item.variantTracking === 'Yes') {
    throw new BrowserApiError(
      `Variant selection is required for "${item.itemName}" because Variant Tracking is enabled.`,
      400,
    );
  }
  return { variantId: '', variantSku: '' };
}

function resolveActiveLocation(
  db: StockDatabase,
  rawLocationId: unknown,
  label = 'Location',
): { locationId: string; locationName: string } {
  const cleanId = String(rawLocationId ?? '').trim();
  if (!cleanId) throw new BrowserApiError(LOCATION_REQUIRED_MESSAGE, 400);
  const matched = (db.locations || []).find(
    (loc) => loc.locationId.toLowerCase() === cleanId.toLowerCase(),
  );
  if (!matched) {
    throw new BrowserApiError(
      `${LOCATION_REQUIRED_MESSAGE} ${label} "${cleanId}" was not found in Location Master.`,
      400,
    );
  }
  if (matched.activeStatus !== 'Active') {
    throw new BrowserApiError(
      `${LOCATION_REQUIRED_MESSAGE} ${label} "${matched.locationName}" is Inactive and cannot be used in transactions.`,
      400,
    );
  }
  return { locationId: matched.locationId, locationName: matched.locationName };
}

export function handleBrowserStockRequest<T>(
  path: string,
  method = 'GET',
  body: Record<string, unknown> = {},
  operator: OperatorIdentity = {
    userId: 'USR-001',
    userName: 'Magic Bus Admin',
    role: 'Administrator',
  },
): T {
  const [cleanPath, queryString = ''] = path.split('?');
  const searchParams = new URLSearchParams(queryString);
  const upper = method.toUpperCase();
  const db = loadBrowserStockDb();

  if (
    (cleanPath === '/api/auth/login' ||
      cleanPath === '/api/auth/request-otp' ||
      cleanPath === '/api/auth/verify-otp') &&
    upper === 'POST'
  ) {
    throw new BrowserApiError(
      'Staff sign-in requires the authenticated server endpoint.',
      401,
      'SERVER_AUTH_REQUIRED',
    );
  }
  if (cleanPath === '/api/auth/logout' && upper === 'POST') {
    return { ok: true } as unknown as T;
  }
  if (!operator?.userId) {
    throw new BrowserApiError(
      'Authentication required. Direct public access to Magic Bus Stock Management System is disabled.',
      401,
      'AUTH_REQUIRED',
    );
  }
  if (cleanPath === '/api/auth/me' && upper === 'GET') {
    return { user: operator } as unknown as T;
  }

  if (cleanPath === '/api/bootstrap' && upper === 'GET') {
    return { ...db, stockSummary: buildStockSummaryRows(db) } as unknown as T;
  }
  if (cleanPath === '/api/instructions' && upper === 'GET') {
    return { instructions: db.instructions || [] } as unknown as T;
  }
  if (cleanPath === '/api/schema' && upper === 'GET') {
    return {
      expectedSheets: STOCK_REGISTER_18_SHEETS,
      sheetCount: STOCK_REGISTER_18_SHEETS.length,
    } as unknown as T;
  }
  const parseIsoDateParam = (raw: string | null, label: string): string | undefined => {
    const val = (raw || '').trim();
    if (!val) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      throw new BrowserApiError(`${label} must be a valid YYYY-MM-DD date.`, 400);
    }
    const [y, m, d] = val.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
      throw new BrowserApiError(`${label} must be a valid YYYY-MM-DD date.`, 400);
    }
    return val;
  };
  if ((cleanPath === '/api/stock-summary' && upper === 'GET') || (cleanPath === '/api/stock-summary/refresh' && upper === 'POST')) {
    const dateFrom = parseIsoDateParam(searchParams.get('dateFrom'), 'dateFrom');
    const dateTo = parseIsoDateParam(searchParams.get('dateTo'), 'dateTo');
    const stockSummary = buildStockSummaryRows(db, {
      projectId: searchParams.get('projectId') || undefined,
      locationId: (searchParams.get('locationId') || '').trim() || undefined,
      categoryName: searchParams.get('categoryName') || undefined,
      itemId: searchParams.get('itemId') || undefined,
      variantId: searchParams.get('variantId') || undefined,
      dateFrom,
      dateTo,
    });
    if (upper === 'POST') {
      db.stockSummary = stockSummary;
      saveBrowserStockDb(db);
    }
    return { stockSummary } as unknown as T;
  }
  if (cleanPath === '/api/variant-stock' && upper === 'GET') {
    const projectId = (searchParams.get('projectId') || '').trim();
    const itemId = (searchParams.get('itemId') || '').trim();
    const variantId = (searchParams.get('variantId') || '').trim();
    const dateFrom = parseIsoDateParam(searchParams.get('dateFrom'), 'dateFrom');
    const dateTo = parseIsoDateParam(searchParams.get('dateTo'), 'dateTo');
    if (!projectId || !itemId) {
      throw new BrowserApiError('projectId and itemId are required.', 400);
    }
    const balance = calculateProjectItemStock(
      projectId,
      itemId,
      db.openingStock,
      db.inwardsStock,
      db.outwardsStock,
      dateFrom,
      dateTo,
      variantId,
      db.interProjectTransfers || [],
    );
    const locIdParam = (searchParams.get('locationId') || '').trim();
    if (locIdParam) {
      const locBal = calculateProjectLocationItemStock({
        projectId,
        locationIdOrName: locIdParam,
        itemId,
        variantId,
        openingStock: db.openingStock,
        inwardsStock: db.inwardsStock,
        outwardsStock: db.outwardsStock,
        interProjectTransfers: db.interProjectTransfers || [],
        locations: db.locations || [],
        dateFrom,
        dateTo,
      });
      return { ok: true, projectId, locationId: locBal.location.locationId || locIdParam, locationName: locBal.location.locationName, itemId, variantId, ...locBal, overallProjectStock: balance.closingStock } as unknown as T;
    }
    return { ok: true, projectId, itemId, variantId, ...balance } as unknown as T;
  }
  if (cleanPath === '/api/location-stock' && upper === 'GET') {
    const projectId = (searchParams.get('projectId') || '').trim();
    const locationId = (searchParams.get('locationId') || '').trim();
    const itemId = (searchParams.get('itemId') || '').trim();
    const variantId = (searchParams.get('variantId') || '').trim();
    const mode = (searchParams.get('mode') || '').trim().toLowerCase();
    const dateFrom = parseIsoDateParam(searchParams.get('dateFrom'), 'dateFrom');
    const dateTo = parseIsoDateParam(searchParams.get('dateTo'), 'dateTo');
    if (projectId && itemId && locationId && mode !== 'ledger') {
      const vArg = searchParams.has('variantId') ? variantId : undefined;
      const locBal = calculateProjectLocationItemStock({
        projectId,
        locationIdOrName: locationId,
        itemId,
        variantId: vArg,
        openingStock: db.openingStock,
        inwardsStock: db.inwardsStock,
        outwardsStock: db.outwardsStock,
        interProjectTransfers: db.interProjectTransfers || [],
        locations: db.locations || [],
        dateFrom,
        dateTo,
      });
      const overall = calculateProjectItemStock(projectId, itemId, db.openingStock, db.inwardsStock, db.outwardsStock, dateFrom, dateTo, vArg, db.interProjectTransfers || []);
      return { ok: true, projectId, locationId: locBal.location.locationId || locationId, locationName: locBal.location.locationName, itemId, variantId, ...locBal, overallProjectStock: overall.closingStock } as unknown as T;
    }
    const rawStatus = (searchParams.get('stockStatus') || '').trim();
    const stockStatus: LocationStockFilter['stockStatus'] =
      rawStatus === 'Healthy' || rawStatus === 'Low Stock' || rawStatus === 'Out of Stock' ? rawStatus : undefined;
    const rows = buildProjectLocationItemStockLedger(db, {
      financialYear: (searchParams.get('financialYear') || '').trim() || undefined,
      dateFrom,
      dateTo,
      projectId: projectId || undefined,
      projectName: (searchParams.get('projectName') || '').trim() || undefined,
      projectIdQuery: (searchParams.get('projectIdQuery') || '').trim() || undefined,
      locationId: locationId || undefined,
      categoryName: (searchParams.get('categoryName') || '').trim() || undefined,
      itemId: itemId || undefined,
      itemName: (searchParams.get('itemName') || '').trim() || undefined,
      itemCode: (searchParams.get('itemCode') || '').trim() || undefined,
      variantId: variantId || undefined,
      variantSku: (searchParams.get('variantSku') || '').trim() || undefined,
      stockStatus,
      search: (searchParams.get('search') || '').trim() || undefined,
    });
    return { ok: true, rows, summaryCards: buildLocationStockSummaryCards(rows) } as unknown as T;
  }
  if (cleanPath === '/api/stock-ledger' && upper === 'GET') {
    const dateFrom = parseIsoDateParam(searchParams.get('dateFrom'), 'dateFrom');
    const dateTo = parseIsoDateParam(searchParams.get('dateTo'), 'dateTo');
    const ledger = buildProjectItemStockLedger(db, {
      projectId: searchParams.get('projectId') || undefined,
      locationId: (searchParams.get('locationId') || '').trim() || undefined,
      categoryName: searchParams.get('categoryName') || undefined,
      itemId: searchParams.get('itemId') || undefined,
      variantId: searchParams.get('variantId') || undefined,
      dateFrom,
      dateTo,
    });
    return { ledger } as unknown as T;
  }
  if (cleanPath === '/api/reports' && upper === 'GET') {
    const reportType = searchParams.get('reportType') || 'category-stock';
    const dateFrom = parseIsoDateParam(searchParams.get('dateFrom'), 'dateFrom');
    const dateTo = parseIsoDateParam(searchParams.get('dateTo'), 'dateTo');
    const locIdFilter = (searchParams.get('locationId') || '').trim() || undefined;
    if (reportType === 'location-stock') {
      const rawStatus = (searchParams.get('stockStatus') || '').trim();
      const stockStatus: LocationStockFilter['stockStatus'] =
        rawStatus === 'Healthy' || rawStatus === 'Low Stock' || rawStatus === 'Out of Stock' ? rawStatus : undefined;
      const rows = buildProjectLocationItemStockLedger(db, {
        financialYear: (searchParams.get('financialYear') || '').trim() || undefined,
        dateFrom,
        dateTo,
        projectId: searchParams.get('projectId') || undefined,
        projectName: (searchParams.get('projectName') || '').trim() || undefined,
        projectIdQuery: (searchParams.get('projectIdQuery') || '').trim() || undefined,
        locationId: locIdFilter,
        categoryName: searchParams.get('categoryName') || undefined,
        itemId: searchParams.get('itemId') || undefined,
        itemName: (searchParams.get('itemName') || '').trim() || undefined,
        itemCode: (searchParams.get('itemCode') || '').trim() || undefined,
        variantId: searchParams.get('variantId') || undefined,
        variantSku: (searchParams.get('variantSku') || '').trim() || undefined,
        stockStatus,
        search: (searchParams.get('search') || '').trim() || undefined,
      });
      return { report: { title: 'location-stock', rows, summaryCards: buildLocationStockSummaryCards(rows) } } as unknown as T;
    }
    const filter = {
      projectId: searchParams.get('projectId') || undefined,
      locationId: locIdFilter,
      categoryName: searchParams.get('categoryName') || undefined,
      itemId: searchParams.get('itemId') || undefined,
      variantId: searchParams.get('variantId') || undefined,
      brand: searchParams.get('brand') || undefined,
      size: searchParams.get('size') || undefined,
      color: searchParams.get('color') || undefined,
      dateFrom,
      dateTo,
    };
    const transferFilter = {
      projectId: filter.projectId,
      sourceProjectId: searchParams.get('sourceProjectId') || undefined,
      destinationProjectId: searchParams.get('destinationProjectId') || undefined,
      locationId: locIdFilter,
      sourceLocationId: (searchParams.get('sourceLocationId') || '').trim() || undefined,
      destinationLocationId: (searchParams.get('destinationLocationId') || '').trim() || undefined,
      locations: db.locations || [],
      categoryName: filter.categoryName,
      itemId: filter.itemId,
      variantId: filter.variantId,
      status: searchParams.get('status') || undefined,
      dateFrom,
      dateTo,
    };
    const transfers = db.interProjectTransfers || [];
    const projectNameById = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
    let rows: unknown[] = [];
    if (reportType === 'category-stock') rows = buildCategoryStockSummary(db, filter);
    else if (reportType === 'item-stock') rows = buildItemStockSummary(db, filter);
    else if (reportType === 'item-size-stock') rows = buildItemSizeStockSummary(db, filter);
    else if (reportType === 'brand-stock') rows = buildBrandStockSummary(db, filter);
    else if (reportType === 'color-stock') rows = buildColorStockSummary(db, filter);
    else if (reportType === 'size-distribution') rows = buildSizeDistributionSummary(db, filter);
    else if (reportType === 'low-stock-variant') {
      rows = buildProjectItemStockLedger(db, filter).filter((r) => r.status !== 'Healthy');
    } else if (reportType === 'project-transfers') {
      rows = buildProjectTransferReport(transfers, transferFilter, projectNameById);
    } else if (reportType === 'source-transfers') {
      rows = buildSourceTransferReport(transfers, transferFilter);
    } else if (reportType === 'destination-receipts') {
      rows = buildDestinationReceiptReport(transfers, transferFilter);
    } else if (reportType === 'pending-transfers') {
      rows = buildPendingTransfersReport(transfers, transferFilter);
    } else if (reportType === 'in-transit-stock') {
      rows = buildInTransitStockReport(transfers, transferFilter);
    } else if (reportType === 'item-variant-transfer-history') {
      rows = buildItemVariantTransferHistory(transfers, transferFilter);
    } else {
      rows = buildProjectItemStockLedger(db, filter);
    }
    return { report: { title: reportType, rows } } as unknown as T;
  }
  if (cleanPath === '/api/numbers/next' && upper === 'POST') {
    const prefix = body.prefix === 'ISS' ? 'ISS' : 'GRN';
    const existing =
      prefix === 'GRN'
        ? db.inwardsStock.map((i) => i.grnNo)
        : db.outwardsStock.map((o) => o.issueNumber);
    const number = generateNextSequence(prefix, existing, String(body.date || new Date().toISOString().slice(0, 10)));
    return { number } as unknown as T;
  }
  if (cleanPath === '/api/stock-gas-connection' && upper === 'GET') {
    const url = db.settings.appsScriptWebAppUrl || getGasConfig().url || getDefaultStockGasUrl();
    return {
      appsScriptWebAppUrl: url,
      useAppsScriptBackend: Boolean(db.settings.useAppsScriptBackend && url),
      databaseFolderId: db.settings.databaseFolderId || STOCK_DATABASE_FOLDER_ID,
      spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
    } as unknown as T;
  }
  if (cleanPath === '/api/stock-gas-connection' && upper === 'PUT') {
    assertRole(operator, ['Administrator']);
    if (body.appsScriptWebAppUrl !== undefined) {
      db.settings.appsScriptWebAppUrl = String(body.appsScriptWebAppUrl).trim();
    }
    if (body.useAppsScriptBackend !== undefined) {
      db.settings.useAppsScriptBackend = Boolean(body.useAppsScriptBackend);
    }
    if (body.databaseFolderId && String(body.databaseFolderId).trim()) {
      db.settings.databaseFolderId = String(body.databaseFolderId).trim();
    }
    if (body.spreadsheetId && String(body.spreadsheetId).trim()) {
      db.settings.spreadsheetId = String(body.spreadsheetId).trim();
    }
    setGasConfig(
      db.settings.appsScriptWebAppUrl || getDefaultStockGasUrl(),
      Boolean(db.settings.useAppsScriptBackend),
    );
    saveBrowserStockDb(db);
    return {
      appsScriptWebAppUrl: db.settings.appsScriptWebAppUrl,
      useAppsScriptBackend: Boolean(db.settings.useAppsScriptBackend),
      databaseFolderId: db.settings.databaseFolderId,
      spreadsheetId: db.settings.spreadsheetId,
    } as unknown as T;
  }

  // Items
  if (cleanPath === '/api/masters/items' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const b = body as Partial<ItemMaster>;
    if (!b.itemCode?.trim() || !b.itemName?.trim()) {
      throw new Error('Item Code and Item Name are required.');
    }
    const dup = db.items.find(
      (i) => i.itemCode.trim().toLowerCase() === b.itemCode!.trim().toLowerCase(),
    );
    if (dup) throw new Error(`Duplicate Item Code "${b.itemCode}" already exists.`);
    const cat = db.categories.find((c) => c.categoryId === b.categoryId);
    const item: ItemMaster = {
      itemId: generateMasterCode('ITM', db.items.map((i) => i.itemId)),
      itemCode: b.itemCode.trim(),
      itemName: b.itemName.trim(),
      categoryId: cat?.categoryId || b.categoryId || 'CAT-0001',
      categoryName: cat?.categoryName || b.categoryName || 'General',
      unit: b.unit || 'Nos',
      minStockLevel: Number(b.minStockLevel) || 0,
      reorderLevel: Number(b.reorderLevel) || 0,
      defaultRate: Number(b.defaultRate) || 0,
      activeStatus: b.activeStatus || 'Active',
      remarks: b.remarks || '',
      variantTracking: b.variantTracking === 'Yes' ? 'Yes' : 'No',
    };
    db.items.push(item);
    appendAudit(
      db,
      operator,
      'CREATE_ITEM',
      'ItemMaster',
      item.itemId,
      `Added ${item.itemCode} (${item.itemName}, Variants: ${item.variantTracking})`,
    );
    saveBrowserStockDb(db);
    return item as unknown as T;
  }

  if (cleanPath.startsWith('/api/masters/items/') && upper === 'PUT') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const itemId = decodeURIComponent(cleanPath.slice('/api/masters/items/'.length));
    const b = body as Partial<ItemMaster>;
    const idx = db.items.findIndex((i) => i.itemId === itemId);
    if (idx === -1) throw new Error('Item not found.');
    if (b.itemCode) {
      const dup = db.items.find(
        (i) => i.itemId !== itemId && i.itemCode.trim().toLowerCase() === b.itemCode!.trim().toLowerCase(),
      );
      if (dup) throw new Error(`Duplicate Item Code "${b.itemCode}".`);
    }
    const cat = b.categoryId ? db.categories.find((c) => c.categoryId === b.categoryId) : undefined;
    db.items[idx] = {
      ...db.items[idx],
      ...b,
      variantTracking:
        b.variantTracking !== undefined
          ? b.variantTracking === 'Yes'
            ? 'Yes'
            : 'No'
          : db.items[idx].variantTracking || 'No',
      categoryName: cat?.categoryName || b.categoryName || db.items[idx].categoryName,
    };
    (db.variants || []).forEach((v) => {
      if (v.itemId === itemId) {
        v.itemCode = db.items[idx].itemCode;
        v.itemName = db.items[idx].itemName;
      }
    });
    appendAudit(
      db,
      operator,
      'UPDATE_ITEM',
      'ItemMaster',
      itemId,
      `Updated ${db.items[idx].itemCode} (Variants: ${db.items[idx].variantTracking})`,
    );
    saveBrowserStockDb(db);
    return db.items[idx] as unknown as T;
  }

  // Variant Master CRUD
  if (cleanPath === '/api/masters/variants' && upper === 'GET') {
    const itemId = (searchParams.get('itemId') || '').trim();
    const activeOnly = (searchParams.get('activeOnly') || '').toLowerCase() === 'true';
    const variants = (db.variants || []).filter((v) => {
      if (itemId && v.itemId !== itemId) return false;
      if (activeOnly && v.activeStatus !== 'Active') return false;
      return true;
    });
    return { variants } as unknown as T;
  }

  if (cleanPath === '/api/masters/variants' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    db.variants = db.variants || [];
    const b = body as Partial<VariantMaster>;
    if (!b.itemId?.trim()) throw new BrowserApiError('Item ID is required.', 400);
    const item = db.items.find((i) => i.itemId === b.itemId!.trim());
    if (!item) throw new BrowserApiError(`Item "${b.itemId}" not found in Item Master.`, 400);

    const brand = String(b.brand || '').trim();
    const size = String(b.size || '').trim();
    const color = String(b.color || '').trim();
    const sleeveType = String(b.sleeveType || '').trim();
    const modelSpec = String(b.modelSpec || '').trim();
    const activeStatus = b.activeStatus === 'Inactive' ? 'Inactive' : 'Active';
    const variantSku =
      String(b.variantSku || '').trim() ||
      generateVariantSku(
        { itemCode: item.itemCode, brand, size, color, sleeveType, modelSpec },
        db.variants.map((v) => v.variantSku),
      );

    const check = validateVariantCandidate({
      candidate: {
        itemId: item.itemId,
        variantSku,
        brand,
        size,
        color,
        sleeveType,
        modelSpec,
        activeStatus,
      },
      existingVariants: db.variants,
    });
    if (!check.valid) throw new BrowserApiError(check.reason || 'Invalid variant data.', 400);

    const variant: VariantMaster = {
      variantId: generateMasterCode('VAR', db.variants.map((v) => v.variantId), 4),
      itemId: item.itemId,
      itemCode: item.itemCode,
      itemName: item.itemName,
      variantSku,
      brand,
      size,
      color,
      sleeveType,
      modelSpec,
      activeStatus,
      remarks: String(b.remarks || '').trim(),
      createdBy: operator.userName,
      createdDate: new Date().toISOString().slice(0, 10),
    };
    db.variants.push(variant);
    appendAudit(
      db,
      operator,
      'CREATE_VARIANT',
      'VariantMaster',
      variant.variantId,
      `Added variant ${variant.variantSku} for ${item.itemName}`,
    );
    saveBrowserStockDb(db);
    return variant as unknown as T;
  }

  if (cleanPath.startsWith('/api/masters/variants/') && upper === 'PUT') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    db.variants = db.variants || [];
    const variantId = decodeURIComponent(cleanPath.slice('/api/masters/variants/'.length));
    const idx = db.variants.findIndex((v) => v.variantId === variantId);
    if (idx === -1) throw new BrowserApiError('Variant not found.', 404);
    const cur = db.variants[idx];
    const b = body as Partial<VariantMaster>;
    const item = db.items.find((i) => i.itemId === (b.itemId || cur.itemId));
    if (!item) throw new BrowserApiError('Linked item not found.', 400);

    const next: VariantMaster = {
      ...cur,
      itemId: item.itemId,
      itemCode: item.itemCode,
      itemName: item.itemName,
      variantSku: b.variantSku !== undefined ? String(b.variantSku).trim() : cur.variantSku,
      brand: b.brand !== undefined ? String(b.brand).trim() : cur.brand,
      size: b.size !== undefined ? String(b.size).trim() : cur.size,
      color: b.color !== undefined ? String(b.color).trim() : cur.color,
      sleeveType: b.sleeveType !== undefined ? String(b.sleeveType).trim() : cur.sleeveType,
      modelSpec: b.modelSpec !== undefined ? String(b.modelSpec).trim() : cur.modelSpec,
      activeStatus:
        b.activeStatus !== undefined
          ? b.activeStatus === 'Inactive'
            ? 'Inactive'
            : 'Active'
          : cur.activeStatus,
      remarks: b.remarks !== undefined ? String(b.remarks).trim() : cur.remarks,
    };

    const check = validateVariantCandidate({
      candidate: next,
      existingVariants: db.variants,
      excludeVariantId: variantId,
    });
    if (!check.valid) throw new BrowserApiError(check.reason || 'Invalid variant update.', 400);

    db.variants[idx] = next;
    db.openingStock.forEach((o) => {
      if (o.variantId === variantId) o.variantSku = next.variantSku;
    });
    db.inwardsStock.forEach((i) => {
      if (i.variantId === variantId) i.variantSku = next.variantSku;
    });
    db.outwardsStock.forEach((o) => {
      if (o.variantId === variantId) o.variantSku = next.variantSku;
    });
    db.stockSummary = buildStockSummaryRows(db);
    appendAudit(
      db,
      operator,
      'UPDATE_VARIANT',
      'VariantMaster',
      variantId,
      `Updated variant ${next.variantSku} (${next.activeStatus})`,
    );
    saveBrowserStockDb(db);
    return next as unknown as T;
  }

  if (cleanPath === '/api/migration/assign-variant' && upper === 'POST') {
    assertRole(operator, ['Administrator']);
    const recordType = body.recordType as 'OpeningStock' | 'InwardsStock' | 'OutwardsStock';
    const recordId = String(body.recordId || '').trim();
    const targetVariantId = String(body.variantId || '').trim();
    const auditReason = String(body.auditReason || '').trim();
    if (
      !recordType ||
      !['OpeningStock', 'InwardsStock', 'OutwardsStock'].includes(recordType) ||
      !recordId ||
      !targetVariantId
    ) {
      throw new BrowserApiError(
        'recordType (OpeningStock, InwardsStock, OutwardsStock), recordId, and variantId are required.',
        400,
      );
    }

    db.variants = db.variants || [];
    let targetRecord: OpeningStockEntry | InwardStockEntry | OutwardStockEntry | undefined;
    if (recordType === 'OpeningStock') {
      targetRecord = db.openingStock.find((r) => r.openingEntryId === recordId);
    } else if (recordType === 'InwardsStock') {
      targetRecord = db.inwardsStock.find((r) => r.inwardEntryId === recordId);
    } else {
      targetRecord = db.outwardsStock.find((r) => r.issueNumber === recordId);
    }
    if (!targetRecord) {
      throw new BrowserApiError(`${recordType} record "${recordId}" not found.`, 404);
    }

    let nextVariantId = LEGACY_UNSPECIFIED_VARIANT_ID;
    let nextVariantSku = LEGACY_UNSPECIFIED_VARIANT_SKU;
    if (targetVariantId !== LEGACY_UNSPECIFIED_VARIANT_ID) {
      const matched = db.variants.find((v) => v.variantId === targetVariantId);
      if (!matched) throw new BrowserApiError(`Variant "${targetVariantId}" not found in Variant Master.`, 400);
      if (matched.itemId !== targetRecord.itemId) {
        throw new BrowserApiError(
          `Variant "${matched.variantSku}" belongs to "${matched.itemName}", not "${targetRecord.itemName}".`,
          400,
        );
      }
      nextVariantId = matched.variantId;
      nextVariantSku = matched.variantSku;
    }

    const prevVariant = targetRecord.variantId || '(Unassigned)';
    targetRecord.variantId = nextVariantId;
    targetRecord.variantSku = nextVariantSku;
    targetRecord.modifiedBy = operator.userName;
    targetRecord.modificationTime = new Date().toISOString();
    db.stockSummary = buildStockSummaryRows(db);
    appendAudit(
      db,
      operator,
      'MIGRATE_HISTORICAL_VARIANT',
      recordType,
      recordId,
      `Assigned variant ${prevVariant} -> ${nextVariantSku} (${nextVariantId}). Reason: ${auditReason || 'Historical variant migration'}`,
    );
    saveBrowserStockDb(db);
    return {
      ok: true,
      recordType,
      recordId,
      variantId: nextVariantId,
      variantSku: nextVariantSku,
    } as unknown as T;
  }

  // Projects
  if (cleanPath === '/api/masters/projects' && upper === 'POST') {
    assertRole(operator, ['Administrator']);
    const b = body as Partial<ProjectMaster>;
    if (!b.projectId?.trim() || !b.projectName?.trim()) {
      throw new Error('Project ID and Project Name are required.');
    }
    const exists = db.projects.find(
      (p) => p.projectId.toLowerCase() === b.projectId!.trim().toLowerCase(),
    );
    if (exists) throw new Error(`Project ID "${b.projectId}" already exists.`);
    const project: ProjectMaster = {
      projectId: b.projectId.trim(),
      projectName: b.projectName.trim(),
      funderCode: b.funderCode || '',
      funderName: b.funderName || '',
      sof: b.sof || '',
      location: b.location || '',
      projectedStartDate: b.projectedStartDate || '',
      projectedEndDate: b.projectedEndDate || '',
      department: b.department || '',
      center: b.center || '',
      outreachTarget: Number(b.outreachTarget) || 0,
      totalApprovedBudget: Number(b.totalApprovedBudget) || 0,
      currency: b.currency || 'INR',
      activeStatus: b.activeStatus || 'Active',
      remarks: b.remarks || '',
    };
    db.projects.push(project);
    appendAudit(db, operator, 'CREATE_PROJECT', 'ProjectMaster', project.projectId, `Added project ${project.projectName}`);
    saveBrowserStockDb(db);
    return project as unknown as T;
  }

  if (cleanPath === '/api/masters/projects/import' && upper === 'POST') {
    assertRole(operator, ['Administrator']);
    const rows = (body.rows as Partial<ProjectMaster>[]) || [];
    let added = 0;
    let updated = 0;
    const renamedProjects = new Map<string, string>();
    for (const row of rows) {
      if (!row.projectId?.trim() || !row.projectName?.trim()) continue;
      const idx = db.projects.findIndex(
        (p) => p.projectId.toLowerCase() === row.projectId!.trim().toLowerCase(),
      );
      const record: ProjectMaster = {
        projectId: row.projectId.trim(),
        projectName: row.projectName.trim(),
        funderCode: row.funderCode || '',
        funderName: row.funderName || '',
        sof: row.sof || '',
        location: row.location || '',
        projectedStartDate: row.projectedStartDate || '',
        projectedEndDate: row.projectedEndDate || '',
        department: row.department || '',
        center: row.center || '',
        outreachTarget: Number(row.outreachTarget) || 0,
        totalApprovedBudget: Number(row.totalApprovedBudget) || 0,
        currency: row.currency || 'INR',
        activeStatus: row.activeStatus || 'Active',
        remarks: row.remarks || '',
      };
      if (idx === -1) {
        db.projects.push(record);
        added += 1;
      } else {
        db.projects[idx] = { ...db.projects[idx], ...record };
        renamedProjects.set(db.projects[idx].projectId, db.projects[idx].projectName);
        updated += 1;
      }
    }
    if (renamedProjects.size > 0) {
      db.openingStock.forEach((o) => {
        const nextName = renamedProjects.get(o.projectId);
        if (nextName) o.projectName = nextName;
      });
      db.inwardsStock.forEach((i) => {
        const nextName = renamedProjects.get(i.projectId);
        if (nextName) i.projectName = nextName;
      });
      db.outwardsStock.forEach((o) => {
        const nextName = renamedProjects.get(o.projectId);
        if (nextName) o.projectName = nextName;
      });
      db.documents.forEach((d) => {
        const nextName = renamedProjects.get(d.projectId);
        if (nextName) d.projectName = nextName;
      });
      db.stockSummary = buildStockSummaryRows(db);
    }
    appendAudit(db, operator, 'IMPORT_PROJECTS_EXCEL', 'ProjectMaster', 'BULK', `Imported ${added} added, ${updated} updated`);
    saveBrowserStockDb(db);
    return { added, updated } as unknown as T;
  }

  if (cleanPath.startsWith('/api/masters/projects/') && upper === 'PUT') {
    assertRole(operator, ['Administrator']);
    const projectId = decodeURIComponent(cleanPath.slice('/api/masters/projects/'.length));
    const idx = db.projects.findIndex((p) => p.projectId === projectId);
    if (idx === -1) throw new Error('Project not found.');
    const incoming = body as Partial<ProjectMaster>;
    db.projects[idx] = {
      ...db.projects[idx],
      ...incoming,
      projectName:
        incoming.projectName !== undefined
          ? String(incoming.projectName).trim() || db.projects[idx].projectName
          : db.projects[idx].projectName,
    };
    const nextProjectName = db.projects[idx].projectName;
    db.openingStock.forEach((o) => {
      if (o.projectId === projectId) o.projectName = nextProjectName;
    });
    db.inwardsStock.forEach((i) => {
      if (i.projectId === projectId) i.projectName = nextProjectName;
    });
    db.outwardsStock.forEach((o) => {
      if (o.projectId === projectId) o.projectName = nextProjectName;
    });
    db.documents.forEach((d) => {
      if (d.projectId === projectId) d.projectName = nextProjectName;
    });
    db.stockSummary = buildStockSummaryRows(db);
    appendAudit(db, operator, 'UPDATE_PROJECT', 'ProjectMaster', projectId, `Updated project ${nextProjectName}`);
    saveBrowserStockDb(db);
    return db.projects[idx] as unknown as T;
  }

  // Categories, Units, Employees
  if (cleanPath === '/api/masters/categories' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const b = body as Partial<CategoryMaster>;
    if (!b.categoryName?.trim()) throw new Error('Category Name is required.');
    const cat: CategoryMaster = {
      categoryId: generateMasterCode('CAT', db.categories.map((c) => c.categoryId)),
      categoryName: b.categoryName.trim(),
      description: b.description || '',
      activeStatus: b.activeStatus || 'Active',
    };
    db.categories.push(cat);
    appendAudit(db, operator, 'CREATE_CATEGORY', 'CategoryMaster', cat.categoryId, `Added category ${cat.categoryName}`);
    saveBrowserStockDb(db);
    return cat as unknown as T;
  }

  if (cleanPath === '/api/masters/units' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const b = body as Partial<UnitMaster>;
    if (!b.unitCode?.trim() || !b.unitName?.trim()) throw new Error('Unit Code and Unit Name are required.');
    if (db.units.some((u) => u.unitCode.toLowerCase() === b.unitCode!.trim().toLowerCase())) {
      throw new Error(`Unit Code "${b.unitCode}" already exists.`);
    }
    const unit: UnitMaster = {
      unitCode: b.unitCode.trim(),
      unitName: b.unitName.trim(),
      description: b.description || '',
      activeStatus: b.activeStatus || 'Active',
    };
    db.units.push(unit);
    saveBrowserStockDb(db);
    return unit as unknown as T;
  }

  if (cleanPath === '/api/masters/employees' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager', 'Approver']);
    const b = body as Partial<EmployeeMaster>;
    const check = validateEmployeeCandidate({
      candidate: b,
      existingEmployees: db.employees || [],
    });
    if (!check.valid) {
      throw new BrowserApiError(check.reason || 'Invalid employee details.', check.statusCode || 400);
    }
    const emp: EmployeeMaster = {
      employeeId: normalizeEmployeeId(b.employeeId),
      employeeName: normalizeEmployeeName(b.employeeName),
      designation: String(b.designation || '').trim(),
      department: String(b.department || '').trim(),
      location: String(b.location || '').trim(),
      contact: String(b.contact || '').trim(),
      activeStatus: b.activeStatus === 'Inactive' ? 'Inactive' : 'Active',
      remarks: String(b.remarks || '').trim(),
    };
    db.employees.push(emp);
    appendAudit(db, operator, 'CREATE_EMPLOYEE', 'EmployeeMaster', emp.employeeId, `Added employee ${emp.employeeName}`);
    saveBrowserStockDb(db);
    return emp as unknown as T;
  }

  if (cleanPath.startsWith('/api/masters/employees/') && upper === 'PUT') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const targetId = decodeURIComponent(cleanPath.slice('/api/masters/employees/'.length));
    const normTarget = normalizeEmployeeId(targetId).toLowerCase();
    const idx = (db.employees || []).findIndex(
      (e) => normalizeEmployeeId(e.employeeId).toLowerCase() === normTarget,
    );
    if (idx === -1) {
      throw new BrowserApiError('Employee not found.', 404);
    }
    const cur = db.employees[idx];
    const b = body as Partial<EmployeeMaster>;
    const nextName =
      b.employeeName !== undefined ? normalizeEmployeeName(b.employeeName) : cur.employeeName;
    const check = validateEmployeeCandidate({
      candidate: { ...cur, ...b, employeeId: cur.employeeId, employeeName: nextName },
      existingEmployees: db.employees,
      excludeEmployeeId: cur.employeeId,
    });
    if (!check.valid) {
      throw new BrowserApiError(check.reason || 'Invalid employee update.', check.statusCode || 400);
    }
    const prevName = cur.employeeName;
    const updated: EmployeeMaster = {
      employeeId: cur.employeeId,
      employeeName: nextName,
      designation: b.designation !== undefined ? String(b.designation).trim() : cur.designation || '',
      department: b.department !== undefined ? String(b.department).trim() : cur.department || '',
      location: b.location !== undefined ? String(b.location).trim() : cur.location || '',
      contact: b.contact !== undefined ? String(b.contact).trim() : cur.contact || '',
      activeStatus:
        b.activeStatus === 'Inactive'
          ? 'Inactive'
          : b.activeStatus === 'Active'
            ? 'Active'
            : cur.activeStatus || 'Active',
      remarks: b.remarks !== undefined ? String(b.remarks).trim() : cur.remarks || '',
    };
    db.employees[idx] = updated;
    if (updated.employeeName !== prevName) {
      db.outwardsStock.forEach((row) => {
        if (normalizeEmployeeId(row.employeeId).toLowerCase() === normTarget) {
          row.employeeName = updated.employeeName;
        }
      });
    }
    appendAudit(
      db,
      operator,
      'UPDATE_EMPLOYEE',
      'EmployeeMaster',
      updated.employeeId,
      `Updated employee ${updated.employeeName}`,
    );
    saveBrowserStockDb(db);
    return updated as unknown as T;
  }

  if (cleanPath.startsWith('/api/masters/employees/') && upper === 'DELETE') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const targetId = decodeURIComponent(cleanPath.slice('/api/masters/employees/'.length));
    const normTarget = normalizeEmployeeId(targetId).toLowerCase();
    const idx = (db.employees || []).findIndex(
      (e) => normalizeEmployeeId(e.employeeId).toLowerCase() === normTarget,
    );
    if (idx === -1) {
      throw new BrowserApiError('Employee not found.', 404);
    }
    const [removed] = db.employees.splice(idx, 1);
    const linkedOutwardCount = countEmployeeOutwardReferences(removed.employeeId, db.outwardsStock);
    appendAudit(
      db,
      operator,
      'DELETE_EMPLOYEE',
      'EmployeeMaster',
      removed.employeeId,
      `Deleted employee ${removed.employeeName} (${linkedOutwardCount} linked outward record(s) preserved)`,
    );
    saveBrowserStockDb(db);
    return {
      ok: true,
      deletedEmployeeId: removed.employeeId,
      deletedEmployeeName: removed.employeeName,
      linkedOutwardCount,
    } as unknown as T;
  }

  // Location Master (Admin-only writes; authenticated reads)
  if (cleanPath === '/api/masters/locations' && upper === 'GET') {
    const activeOnly = searchParams.get('activeOnly') === 'true' || searchParams.get('activeOnly') === '1';
    const locations = (db.locations || []).filter((loc) =>
      activeOnly ? loc.activeStatus === 'Active' : true,
    );
    return { locations } as unknown as T;
  }

  if (cleanPath === '/api/masters/locations' && upper === 'POST') {
    assertRole(operator, ['Administrator']);
    const b = body as Partial<LocationMaster>;
    const check = validateLocationCandidate({
      candidate: b,
      existingLocations: db.locations || [],
    });
    if (!check.valid) {
      throw new BrowserApiError(check.reason || 'Invalid location details.', check.statusCode || 400);
    }
    const cleanName = String(b.locationName || '').trim().replace(/\s+/g, ' ');
    const requestedCode = String(b.locationCode || '').trim();
    const locationCode = requestedCode
      ? normalizeLocationCode(requestedCode)
      : generateLocationCode(cleanName, (db.locations || []).map((l) => l.locationCode));
    const now = new Date().toISOString();
    const created: LocationMaster = {
      locationId: generateMasterCode('LOC', (db.locations || []).map((l) => l.locationId), 4),
      locationCode,
      locationName: cleanName,
      locationType: String(b.locationType || '').trim() || 'Other',
      address: String(b.address || '').trim(),
      city: String(b.city || '').trim(),
      state: String(b.state || '').trim(),
      activeStatus: b.activeStatus === 'Inactive' ? 'Inactive' : 'Active',
      remarks: String(b.remarks || '').trim(),
      createdBy: operator.userName,
      createdAt: now,
    };
    db.locations = [...(db.locations || []), created];
    appendAudit(db, operator, 'CREATE_LOCATION', 'LocationMaster', created.locationId, `Created location ${created.locationName} (${created.locationCode})`);
    saveBrowserStockDb(db);
    return created as unknown as T;
  }

  if (cleanPath.startsWith('/api/masters/locations/') && upper === 'PUT') {
    assertRole(operator, ['Administrator']);
    const locationId = decodeURIComponent(cleanPath.slice('/api/masters/locations/'.length));
    const locations = db.locations || [];
    const idx = locations.findIndex((l) => l.locationId === locationId);
    if (idx === -1) throw new BrowserApiError('Location not found.', 404);
    const existing = locations[idx];
    const b = body as Partial<LocationMaster>;
    const nextName = b.locationName !== undefined ? String(b.locationName).trim().replace(/\s+/g, ' ') : existing.locationName;
    const nextCodeRaw = b.locationCode !== undefined ? String(b.locationCode).trim() : existing.locationCode;
    const check = validateLocationCandidate({
      candidate: { ...b, locationName: nextName, locationCode: nextCodeRaw },
      existingLocations: locations,
      excludeLocationId: locationId,
    });
    if (!check.valid) {
      throw new BrowserApiError(check.reason || 'Invalid location update.', check.statusCode || 400);
    }
    const nextCode = nextCodeRaw
      ? normalizeLocationCode(nextCodeRaw)
      : existing.locationCode || generateLocationCode(nextName, locations.map((l) => l.locationCode));
    const updated: LocationMaster = {
      ...existing,
      locationName: nextName,
      locationCode: nextCode,
      locationType: b.locationType !== undefined ? (String(b.locationType).trim() || 'Other') : existing.locationType,
      address: b.address !== undefined ? String(b.address).trim() : existing.address,
      city: b.city !== undefined ? String(b.city).trim() : existing.city,
      state: b.state !== undefined ? String(b.state).trim() : existing.state,
      activeStatus: b.activeStatus === 'Inactive' ? 'Inactive' : (b.activeStatus === 'Active' ? 'Active' : existing.activeStatus),
      remarks: b.remarks !== undefined ? String(b.remarks).trim() : existing.remarks,
      modifiedBy: operator.userName,
      modificationTime: new Date().toISOString(),
    };
    locations[idx] = updated;
    db.locations = locations;
    if (updated.locationName !== existing.locationName) {
      db.openingStock.forEach((r) => { if (r.locationId === locationId) r.locationName = updated.locationName; });
      db.inwardsStock.forEach((r) => { if (r.locationId === locationId) r.receivingLocation = updated.locationName; });
      db.outwardsStock.forEach((r) => { if (r.locationId === locationId) r.locationName = updated.locationName; });
      (db.interProjectTransfers || []).forEach((r) => {
        if (r.sourceLocationId === locationId) r.sourceLocationName = updated.locationName;
        if (r.destinationLocationId === locationId) r.destinationLocationName = updated.locationName;
      });
    }
    appendAudit(db, operator, 'UPDATE_LOCATION', 'LocationMaster', locationId, `Updated location ${updated.locationName} (${updated.activeStatus})`);
    saveBrowserStockDb(db);
    return updated as unknown as T;
  }

  // Opening Stock
  if (cleanPath === '/api/opening-stock' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const { openingDate, projectId, locationId, lines, remarks } = body as {
      openingDate: string;
      projectId: string;
      locationId?: string;
      lines: Array<{
        itemId: string;
        variantId?: string;
        variantSku?: string;
        itemQuantity: number;
        locationId?: string;
        remarks?: string;
      }>;
      remarks?: string;
    };
    const project = db.projects.find((p) => p.projectId === projectId);
    if (!project) throw new Error('Selected project not found.');
    const inserted: OpeningStockEntry[] = [];
    const now = new Date().toISOString();
    const existingIds = db.openingStock.map((o) => o.openingEntryId);
    for (const line of lines || []) {
      const item = db.items.find((i) => i.itemId === line.itemId);
      if (!item) throw new Error(`Item ${line.itemId} not found.`);
      const loc = resolveActiveLocation(db, line.locationId || locationId, 'Location');
      const resolvedVariant = resolveLineVariant(db, item, line.variantId, line.variantSku);
      const qty = Number(line.itemQuantity);
      if (!Number.isFinite(qty) || qty < 0) throw new Error(`Invalid opening quantity for ${item.itemName}.`);
      const entryId = generateMasterCode('OPN', existingIds);
      existingIds.push(entryId);
      inserted.push({
        openingEntryId: entryId,
        openingDate,
        projectId: project.projectId,
        projectName: project.projectName,
        locationId: loc.locationId,
        locationName: loc.locationName,
        itemId: item.itemId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        categoryName: item.categoryName,
        itemQuantity: qty,
        unit: item.unit,
        remarks: line.remarks || remarks || '',
        enteredBy: operator.userName,
        entryTimestamp: now,
        variantId: resolvedVariant.variantId || undefined,
        variantSku: resolvedVariant.variantSku || undefined,
      });
    }
    db.openingStock.push(...inserted);
    appendAudit(db, operator, 'ADD_OPENING_STOCK', 'OpeningStock', project.projectId, `Added ${inserted.length} opening stock line(s)`);
    saveBrowserStockDb(db);
    return { entries: inserted } as unknown as T;
  }

  if (cleanPath.startsWith('/api/opening-stock/') && upper === 'PUT') {
    assertRole(operator, ['Administrator']);
    const openingEntryId = decodeURIComponent(cleanPath.slice('/api/opening-stock/'.length));
    const entry = db.openingStock.find((o) => o.openingEntryId === openingEntryId);
    if (!entry) throw new Error('Opening entry not found.');
    const prevQty = entry.itemQuantity;
    const prevLocResolved = resolveEntryLocation(entry, db.locations || []);
    const nextQty = Number(body.itemQuantity);
    if (!Number.isFinite(nextQty) || nextQty < 0) throw new Error('Opening quantity must be 0 or positive.');
    const nextLoc = resolveActiveLocation(db, body.locationId, 'Location');
    if (
      !prevLocResolved.isUnspecified &&
      ((prevLocResolved.locationId || '').toLowerCase() !== nextLoc.locationId.toLowerCase() ||
        nextQty < prevQty)
    ) {
      const simulatedOpening = db.openingStock.map((o) =>
        o === entry
          ? { ...o, itemQuantity: nextQty, locationId: nextLoc.locationId, locationName: nextLoc.locationName }
          : o,
      );
      const prevBal = calculateProjectLocationItemStock({
        projectId: entry.projectId,
        locationIdOrName: prevLocResolved.locationId || prevLocResolved.locationName,
        itemId: entry.itemId,
        variantId: entry.variantId || '',
        openingStock: simulatedOpening,
        inwardsStock: db.inwardsStock,
        outwardsStock: db.outwardsStock,
        interProjectTransfers: db.interProjectTransfers || [],
        locations: db.locations || [],
      }).closingStock;
      if (prevBal < -1e-6) {
        throw new BrowserApiError(
          `Cannot update opening stock: balance at "${prevLocResolved.locationName}" would become negative (${prevBal} ${entry.unit}).`,
          400,
        );
      }
    }
    entry.locationId = nextLoc.locationId;
    entry.locationName = nextLoc.locationName;
    entry.itemQuantity = nextQty;
    if (body.remarks !== undefined) entry.remarks = String(body.remarks);
    entry.modifiedBy = operator.userName;
    entry.modificationTime = new Date().toISOString();
    appendAudit(
      db,
      operator,
      'EDIT_OPENING_STOCK',
      'OpeningStock',
      openingEntryId,
      `Modified qty from ${prevQty} to ${nextQty}. Location: ${prevLocResolved.locationName} -> ${nextLoc.locationName}. Reason: ${String(body.auditReason || 'Admin correction')}`,
    );
    saveBrowserStockDb(db);
    return entry as unknown as T;
  }

  if (cleanPath.startsWith('/api/opening-stock/') && upper === 'DELETE') {
    assertRole(operator, ['Administrator']);
    const openingEntryId = decodeURIComponent(cleanPath.slice('/api/opening-stock/'.length));
    const idx = db.openingStock.findIndex((o) => o.openingEntryId === openingEntryId);
    if (idx === -1) throw new BrowserApiError('Opening entry not found.', 404);
    const entry = db.openingStock[idx];
    const resolvedLoc = resolveEntryLocation(entry, db.locations || []);
    if (!resolvedLoc.isUnspecified) {
      const remainingOpening = db.openingStock.filter((_, i) => i !== idx);
      const nextBal = calculateProjectLocationItemStock({
        projectId: entry.projectId,
        locationIdOrName: resolvedLoc.locationId || resolvedLoc.locationName,
        itemId: entry.itemId,
        variantId: entry.variantId || '',
        openingStock: remainingOpening,
        inwardsStock: db.inwardsStock,
        outwardsStock: db.outwardsStock,
        interProjectTransfers: db.interProjectTransfers || [],
        locations: db.locations || [],
      }).closingStock;
      if (nextBal < -1e-6) {
        throw new BrowserApiError(
          `Cannot delete opening entry ${openingEntryId}: stock balance at "${resolvedLoc.locationName}" would become negative (${nextBal} ${entry.unit}).`,
          400,
        );
      }
    }
    db.openingStock.splice(idx, 1);
    appendAudit(
      db,
      operator,
      'DELETE_OPENING_STOCK',
      'OpeningStock',
      openingEntryId,
      `Deleted opening stock ${openingEntryId} (${entry.itemName}, qty: ${entry.itemQuantity}) at Location: ${resolvedLoc.locationName}.`,
    );
    saveBrowserStockDb(db);
    return { ok: true, deleted: { ...entry, locationName: resolvedLoc.locationName } } as unknown as T;
  }

  // Inward Stock
  if (cleanPath === '/api/inwards' && upper === 'GET') {
    const projNameMap = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
    const itemMapIn = new Map(db.items.map((i) => [i.itemId, i]));
    const locMapIn = new Map((db.locations || []).map((l) => [l.locationId, l.locationName]));
    const inwardsStock = db.inwardsStock.map((row) => {
      const it = itemMapIn.get(row.itemId);
      return {
        ...row,
        projectName: projNameMap.get(row.projectId) || row.projectName,
        itemName: it?.itemName || row.itemName,
        unit: it?.unit || row.unit,
        receivingLocation: (row.locationId && locMapIn.get(row.locationId)) || row.receivingLocation,
      };
    });
    return { sheet: 'Inwards Stock', inwardsStock } as unknown as T;
  }

  if (cleanPath === '/api/inwards' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const b = body as {
      grnDate: string;
      grnNo?: string;
      poNo: string;
      poDate: string;
      projectId: string;
      locationId?: string;
      vendorName: string;
      vendorInvoiceNo: string;
      receivingLocation?: string;
      documentLink?: string;
      postingStatus: 'Draft' | 'Confirmed';
      remarks?: string;
      lines: Array<{
        itemId: string;
        variantId?: string;
        variantSku?: string;
        orderedQuantity?: number;
        receivedQuantity: number;
        acceptedQuantity?: number;
        rejectedQuantity?: number;
        unitRate: number;
        gstRate: number;
        remarks?: string;
      }>;
    };
    const project = db.projects.find((p) => p.projectId === b.projectId);
    if (!project) throw new Error('Selected project not found.');
    const receivingLoc = resolveActiveLocation(db, b.locationId, 'Receiving Location');
    const grnNo =
      b.grnNo?.trim() ||
      generateNextSequence('GRN', db.inwardsStock.map((r) => r.grnNo), b.grnDate);
    const created: InwardStockEntry[] = [];
    const now = new Date().toISOString();
    for (const line of b.lines || []) {
      const item = db.items.find((i) => i.itemId === line.itemId);
      if (!item) throw new Error(`Item ${line.itemId} not found.`);
      const resolvedVariant = resolveLineVariant(db, item, line.variantId, line.variantSku);
      const recQty = Number(line.receivedQuantity);
      if (!Number.isFinite(recQty) || recQty <= 0) {
        throw new Error(`Received quantity for ${item.itemName} must be greater than 0.`);
      }
      const hasAcc =
        line.acceptedQuantity !== undefined &&
        line.acceptedQuantity !== null &&
        String(line.acceptedQuantity).trim() !== '';
      const accQty = hasAcc ? Number(line.acceptedQuantity) : recQty;
      if (!Number.isFinite(accQty) || accQty < 0 || accQty > recQty) {
        throw new Error(
          `Accepted quantity (${line.acceptedQuantity}) for ${item.itemName} must be between 0 and Received quantity (${recQty}).`,
        );
      }
      const hasRej =
        line.rejectedQuantity !== undefined &&
        line.rejectedQuantity !== null &&
        String(line.rejectedQuantity).trim() !== '';
      const rejQty = hasRej
        ? Number(line.rejectedQuantity)
        : Number(Math.max(0, recQty - accQty).toFixed(4));
      if (!Number.isFinite(rejQty) || rejQty < 0 || accQty + rejQty > recQty + 0.0001) {
        throw new Error(
          `Accepted (${accQty}) + Rejected (${rejQty}) cannot exceed Received (${recQty}) for ${item.itemName}.`,
        );
      }

      const dupCheck = isDuplicateInwardTransaction(
        {
          grnNo,
          poNo: b.poNo || '',
          vendorInvoiceNo: b.vendorInvoiceNo || '',
          projectId: project.projectId,
          itemId: item.itemId,
          variantId: resolvedVariant.variantId,
        },
        db.inwardsStock,
      );
      if (dupCheck.duplicate) throw new Error(dupCheck.reason || 'Duplicate inward transaction.');
      const unitRate = Number(line.unitRate) || item.defaultRate || 0;
      const gstRate = Number(line.gstRate) || 0;
      const base = accQty * unitRate;
      const gstAmount = Number(((base * gstRate) / 100).toFixed(2));
      const lineAmount = Number((base + gstAmount).toFixed(2));
      const entry: InwardStockEntry = {
        inwardEntryId: generateMasterCode('INW', db.inwardsStock.map((r) => r.inwardEntryId)),
        grnDate: b.grnDate,
        grnNo,
        poNo: b.poNo || '',
        poDate: b.poDate || '',
        projectId: project.projectId,
        projectName: project.projectName,
        vendorName: b.vendorName || '',
        vendorInvoiceNo: b.vendorInvoiceNo || '',
        itemId: item.itemId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        categoryName: item.categoryName,
        orderedQuantity: line.orderedQuantity ? Number(line.orderedQuantity) : undefined,
        receivedQuantity: recQty,
        acceptedQuantity: accQty,
        rejectedQuantity: rejQty,
        unit: item.unit,
        unitRate,
        gstRate,
        gstAmount,
        lineAmount,
        locationId: receivingLoc.locationId,
        receivingLocation: receivingLoc.locationName,
        documentLink: b.documentLink || '',
        postingStatus: b.postingStatus || 'Confirmed',
        enteredBy: operator.userName,
        entryTimestamp: now,
        remarks: line.remarks || b.remarks || '',
        variantId: resolvedVariant.variantId || undefined,
        variantSku: resolvedVariant.variantSku || undefined,
      };
      db.inwardsStock.push(entry);
      created.push(entry);
    }
    appendAudit(
      db,
      operator,
      b.postingStatus === 'Confirmed' ? 'CONFIRM_GRN' : 'SAVE_GRN_DRAFT',
      'InwardsStock',
      grnNo,
      `${b.postingStatus} GRN ${grnNo} (${created.length} line(s))`,
    );
    saveBrowserStockDb(db);
    return { grnNo, entries: created } as unknown as T;
  }

  const inwardEditMatch = cleanPath.match(/^\/api\/inwards\/([^/]+)$/);
  if (inwardEditMatch && upper === 'PUT') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const inwardEntryId = decodeURIComponent(inwardEditMatch[1]);
    const entry = db.inwardsStock.find((r) => r.inwardEntryId === inwardEntryId);
    if (!entry) throw new BrowserApiError('Inward entry not found.', 404);
    if (entry.postingStatus === 'Confirmed' && operator.role !== 'Administrator') {
      throw new BrowserApiError('Only Administrators can edit a Confirmed GRN.', 403);
    }
    const loc = resolveActiveLocation(db, body.locationId, 'Receiving Location');
    const prevLocResolved = resolveEntryLocation(entry, db.locations || []);
    const nextRec = body.receivedQuantity !== undefined ? Number(body.receivedQuantity) : entry.receivedQuantity;
    if (!Number.isFinite(nextRec) || nextRec <= 0) throw new BrowserApiError('Received quantity must be greater than 0.', 400);
    const nextAcc =
      body.acceptedQuantity !== undefined
        ? Number(body.acceptedQuantity)
        : Math.min(entry.acceptedQuantity ?? entry.receivedQuantity, nextRec);
    if (!Number.isFinite(nextAcc) || nextAcc < 0 || nextAcc > nextRec) {
      throw new BrowserApiError('Accepted quantity must be between 0 and Received quantity.', 400);
    }
    const nextRej =
      body.rejectedQuantity !== undefined
        ? Number(body.rejectedQuantity)
        : Number(Math.max(0, nextRec - nextAcc).toFixed(4));
    entry.locationId = loc.locationId;
    entry.receivingLocation = loc.locationName;
    entry.receivedQuantity = nextRec;
    entry.acceptedQuantity = nextAcc;
    entry.rejectedQuantity = nextRej;
    const base = nextAcc * entry.unitRate;
    entry.gstAmount = Number(((base * entry.gstRate) / 100).toFixed(2));
    entry.lineAmount = Number((base + entry.gstAmount).toFixed(2));
    if (body.remarks !== undefined) entry.remarks = String(body.remarks);
    entry.modifiedBy = operator.userName;
    entry.modificationTime = new Date().toISOString();
    appendAudit(
      db,
      operator,
      'EDIT_INWARD_STOCK',
      'InwardsStock',
      entry.grnNo,
      `Edited ${inwardEntryId}. Location: ${prevLocResolved.locationName} -> ${loc.locationName}.`,
    );
    saveBrowserStockDb(db);
    return entry as unknown as T;
  }

  const inwardMatch = cleanPath.match(/^\/api\/inwards\/([^/]+)\/status$/);
  if (inwardMatch && upper === 'PUT') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const inwardEntryId = decodeURIComponent(inwardMatch[1]);
    const entry = db.inwardsStock.find((r) => r.inwardEntryId === inwardEntryId);
    if (!entry) throw new Error('Inward entry not found.');
    if (entry.postingStatus === 'Confirmed' && operator.role !== 'Administrator') {
      throw new Error('Only Administrators can modify or cancel a Confirmed GRN.');
    }
    const postingStatus = body.postingStatus as 'Draft' | 'Confirmed' | 'Cancelled';
    if (postingStatus === 'Confirmed') {
      const loc = resolveActiveLocation(
        db,
        body.locationId !== undefined && String(body.locationId).trim() !== ''
          ? body.locationId
          : entry.locationId,
        'Receiving Location',
      );
      entry.locationId = loc.locationId;
      entry.receivingLocation = loc.locationName;
    } else if (body.locationId !== undefined && String(body.locationId).trim() !== '') {
      const loc = resolveActiveLocation(db, body.locationId, 'Receiving Location');
      entry.locationId = loc.locationId;
      entry.receivingLocation = loc.locationName;
    }
    if (body.receivedQuantity !== undefined) {
      const q = Number(body.receivedQuantity);
      if (!Number.isFinite(q) || q <= 0) throw new Error('Quantity must be greater than 0.');
      entry.receivedQuantity = q;
    }
    if (body.acceptedQuantity !== undefined) {
      const a = Number(body.acceptedQuantity);
      if (!Number.isFinite(a) || a < 0 || a > entry.receivedQuantity) {
        throw new Error('Accepted quantity must be between 0 and Received quantity.');
      }
      entry.acceptedQuantity = a;
      entry.rejectedQuantity =
        body.rejectedQuantity !== undefined
          ? Number(body.rejectedQuantity)
          : Number(Math.max(0, entry.receivedQuantity - a).toFixed(4));
    } else if (body.receivedQuantity !== undefined && entry.acceptedQuantity === undefined) {
      entry.acceptedQuantity = entry.receivedQuantity;
      entry.rejectedQuantity = 0;
    }
    const billingQty = entry.acceptedQuantity ?? entry.receivedQuantity;
    const base = billingQty * entry.unitRate;
    entry.gstAmount = Number(((base * entry.gstRate) / 100).toFixed(2));
    entry.lineAmount = Number((base + entry.gstAmount).toFixed(2));
    entry.postingStatus = postingStatus;
    if (body.remarks !== undefined) entry.remarks = String(body.remarks);
    entry.modifiedBy = operator.userName;
    entry.modificationTime = new Date().toISOString();
    appendAudit(db, operator, `INWARD_${postingStatus.toUpperCase()}`, 'InwardsStock', entry.grnNo, `Updated ${inwardEntryId} to ${postingStatus}`);
    saveBrowserStockDb(db);
    return entry as unknown as T;
  }

  // Outward Stock
  if (cleanPath === '/api/outwards' && upper === 'GET') {
    const projNameMap = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
    const itemMapOut = new Map(db.items.map((i) => [i.itemId, i]));
    const empNameMap = new Map(db.employees.map((e) => [e.employeeId, e.employeeName]));
    const locMapOut = new Map((db.locations || []).map((l) => [l.locationId, l.locationName]));
    const outwardsStock = db.outwardsStock.map((row) => {
      const it = itemMapOut.get(row.itemId);
      return {
        ...row,
        projectName: projNameMap.get(row.projectId) || row.projectName,
        employeeName: empNameMap.get(row.employeeId) || row.employeeName,
        itemName: it?.itemName || row.itemName,
        unit: it?.unit || row.unit,
        locationName: (row.locationId && locMapOut.get(row.locationId)) || row.locationName,
      };
    });
    return { sheet: 'Outwards Stock', outwardsStock } as unknown as T;
  }

  if (cleanPath === '/api/outwards' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager', 'Approver']);
    const b = body as {
      requisitionNo: string;
      requisitionDate: string;
      projectId: string;
      locationId?: string;
      employeeId: string;
      dispatchDate?: string;
      receivedDate?: string;
      documentLink?: string;
      confirmDispatchNow?: boolean;
      adminOverrideRequested?: boolean;
      remarks?: string;
      lines: Array<{
        itemId: string;
        variantId?: string;
        variantSku?: string;
        requiredQuantity: number;
        issuedQuantity: number;
        remarks?: string;
      }>;
    };
    const project = db.projects.find((p) => p.projectId === b.projectId);
    if (!project) throw new Error('Selected project not found.');
    const receivingLoc = resolveActiveLocation(db, b.locationId, 'Receiving Location');
    const emp = db.employees.find((e) => e.employeeId === b.employeeId);
    if (!emp) throw new Error('Selected employee not found.');
    const canApprove = operator.role === 'Administrator' || operator.role === 'Approver';
    const shouldDispatch = Boolean(b.confirmDispatchNow) && canApprove;
    const created: OutwardStockEntry[] = [];
    const allocatedByVariant = new Map<string, number>();
    const now = new Date().toISOString();
    const batchRequisitionNo =
      b.requisitionNo?.trim() ||
      generateNextRequisitionNo(db.outwardsStock.map((o) => o.requisitionNo));
    const existingIssueNos = db.outwardsStock.map((o) => o.issueNumber);

    for (const line of b.lines || []) {
      const item = db.items.find((i) => i.itemId === line.itemId);
      if (!item) throw new Error(`Item ${line.itemId} not found.`);
      const resolvedVariant = resolveLineVariant(db, item, line.variantId, line.variantSku);
      const stock = calculateProjectLocationItemStock({
        projectId: project.projectId,
        locationIdOrName: receivingLoc.locationId,
        itemId: item.itemId,
        variantId: resolvedVariant.variantId,
        openingStock: db.openingStock,
        inwardsStock: db.inwardsStock,
        outwardsStock: db.outwardsStock,
        interProjectTransfers: db.interProjectTransfers || [],
        locations: db.locations || [],
      });
      const allocKey = `${item.itemId}::${resolvedVariant.variantId}`;
      const alreadyAllocated = allocatedByVariant.get(allocKey) || 0;
      const availableAfterBatch = Number((stock.closingStock - alreadyAllocated).toFixed(4));
      const check = validateOutwardDispatch({
        availableStock: availableAfterBatch,
        requiredQuantity: Number(line.requiredQuantity),
        issuedQuantity: Number(line.issuedQuantity),
        enforceAvailableStock: shouldDispatch,
        allowNegativeOverride: false,
        adminOverrideRequested: false,
        userRole: operator.role,
        locationLabel: receivingLoc.locationName,
      });
      if (!check.valid) {
        throw new Error(
          `${item.itemName}${resolvedVariant.variantSku ? ` (${resolvedVariant.variantSku})` : ''}: ${check.reason}`,
        );
      }
      allocatedByVariant.set(allocKey, alreadyAllocated + Number(line.issuedQuantity));
      const issueNumber = generateNextSequence(
        'ISS',
        existingIssueNos,
        b.dispatchDate || b.requisitionDate,
      );
      existingIssueNos.push(issueNumber);
      created.push({
        issueNumber,
        requisitionNo: batchRequisitionNo,
        requisitionDate: b.requisitionDate,
        projectId: project.projectId,
        projectName: project.projectName,
        locationId: receivingLoc.locationId,
        locationName: receivingLoc.locationName,
        employeeName: emp.employeeName,
        employeeId: emp.employeeId,
        itemId: item.itemId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        categoryName: item.categoryName,
        requiredQuantity: Number(line.requiredQuantity),
        issuedQuantity: Number(line.issuedQuantity),
        unit: item.unit,
        dispatchDate: shouldDispatch ? b.dispatchDate || b.requisitionDate : '',
        approvedBy: shouldDispatch ? operator.userName : '',
        approvalStatus: shouldDispatch ? 'Approved' : 'Pending',
        dispatchStatus: shouldDispatch ? 'Dispatched' : 'Draft',
        receivedDate: shouldDispatch ? b.receivedDate || '' : '',
        documentLink: b.documentLink || '',
        enteredBy: operator.userName,
        entryTimestamp: now,
        remarks: line.remarks || b.remarks || '',
        variantId: resolvedVariant.variantId || undefined,
        variantSku: resolvedVariant.variantSku || undefined,
      });
    }
    db.outwardsStock.push(...created);
    appendAudit(
      db,
      operator,
      shouldDispatch ? 'DISPATCH_MATERIAL' : 'CREATE_REQUISITION_DRAFT',
      'OutwardsStock',
      created[0]?.issueNumber || 'OUT',
      `${shouldDispatch ? 'Dispatched' : 'Staged'} (${created.length} line(s)) for ${project.projectName} @ ${receivingLoc.locationName}`,
    );
    saveBrowserStockDb(db);
    return { requisitionNo: batchRequisitionNo, entries: created } as unknown as T;
  }

  const outwardMatch = cleanPath.match(/^\/api\/outwards\/([^/]+)\/action$/);
  if (outwardMatch && upper === 'PUT') {
    assertRole(operator, ['Administrator', 'Approver', 'Stock Manager']);
    const issueNumber = decodeURIComponent(outwardMatch[1]);
    const entry = db.outwardsStock.find((o) => o.issueNumber === issueNumber);
    if (!entry) throw new Error('Outward issue record not found.');
    const action = body.action as 'approve' | 'reject' | 'dispatch' | 'cancel';
    if ((action === 'approve' || action === 'reject') && operator.role !== 'Approver' && operator.role !== 'Administrator') {
      throw new Error('Only Approvers or Administrators can approve/reject requisitions.');
    }
    if (action === 'cancel' && entry.dispatchStatus === 'Dispatched' && operator.role !== 'Administrator') {
      throw new Error('Only Administrators can reverse/cancel a dispatched issue.');
    }
    const nextIssuedQty = body.issuedQuantity !== undefined ? Number(body.issuedQuantity) : entry.issuedQuantity;
    if (action === 'approve') {
      entry.issuedQuantity = nextIssuedQty;
      entry.approvalStatus = 'Approved';
      entry.approvedBy = operator.userName;
    } else if (action === 'reject') {
      entry.issuedQuantity = nextIssuedQty;
      entry.approvalStatus = 'Rejected';
      entry.dispatchStatus = 'Cancelled';
      entry.approvedBy = operator.userName;
    } else if (action === 'dispatch') {
      if (entry.approvalStatus === 'Rejected') throw new Error('Cannot dispatch a rejected requisition.');
      if (entry.dispatchStatus === 'Dispatched') {
        throw new Error(`Issue ${entry.issueNumber} is already Dispatched.`);
      }
      if (entry.approvalStatus === 'Pending' && operator.role !== 'Approver' && operator.role !== 'Administrator') {
        throw new Error('Requisition must be approved by an Approver before dispatch.');
      }
      const stock = calculateProjectLocationItemStock({
        projectId: entry.projectId,
        locationIdOrName: entry.locationId || entry.locationName || '',
        itemId: entry.itemId,
        variantId: entry.variantId || '',
        openingStock: db.openingStock,
        inwardsStock: db.inwardsStock,
        outwardsStock: db.outwardsStock,
        interProjectTransfers: db.interProjectTransfers || [],
        locations: db.locations || [],
      });
      const check = validateOutwardDispatch({
        availableStock: stock.closingStock,
        requiredQuantity: entry.requiredQuantity,
        issuedQuantity: nextIssuedQty,
        enforceAvailableStock: true,
        allowNegativeOverride: false,
        adminOverrideRequested: false,
        userRole: operator.role,
        locationLabel: stock.location.locationName,
      });
      if (!check.valid) throw new Error(check.reason || 'Dispatch blocked.');
      entry.issuedQuantity = nextIssuedQty;
      if (entry.approvalStatus === 'Pending') {
        entry.approvalStatus = 'Approved';
        entry.approvedBy = operator.userName;
      }
      entry.dispatchStatus = 'Dispatched';
      entry.dispatchDate = String(body.dispatchDate || new Date().toISOString().slice(0, 10));
      if (body.receivedDate) entry.receivedDate = String(body.receivedDate);
    } else if (action === 'cancel') {
      entry.dispatchStatus = 'Cancelled';
    }
    if (body.remarks !== undefined) entry.remarks = String(body.remarks);
    entry.modifiedBy = operator.userName;
    entry.modificationTime = new Date().toISOString();
    appendAudit(db, operator, `OUTWARD_${action.toUpperCase()}`, 'OutwardsStock', entry.issueNumber, `${action} on ${entry.issueNumber}`);
    saveBrowserStockDb(db);
    return entry as unknown as T;
  }

  // Users
  if (cleanPath === '/api/users' && upper === 'GET') {
    return { users: db.users } as unknown as T;
  }

  if (cleanPath === '/api/users' && upper === 'POST') {
    assertRole(operator, ['Administrator']);
    const b = body as Partial<UserAccount>;
    const cleanEmail = normalizeOfficialEmail(b.email || '');
    if (!b.userName?.trim() || !cleanEmail || !b.role) {
      throw new Error('Name, Email, and Role are required.');
    }
    if (!isOfficialMagicBusEmail(cleanEmail)) {
      throw new BrowserApiError(AUTH_ERROR_MESSAGES.INVALID_DOMAIN, 400);
    }
    if (db.users.some((u) => normalizeOfficialEmail(u.email) === cleanEmail)) {
      throw new Error(`User with email ${cleanEmail} already exists.`);
    }
    const now = new Date().toISOString();
    const role = normalizeUserRole(b.role);
    const user: UserAccount = {
      userId: generateMasterCode('USR', db.users.map((u) => u.userId), 3),
      userName: b.userName.trim(),
      email: cleanEmail,
      role,
      location: String(b.location || 'All Locations').trim(),
      permission: normalizePermissionLevel(b.permission, role),
      customModules: Array.isArray(b.customModules) ? b.customModules : [],
      department: b.department || '',
      activeStatus: b.activeStatus || 'Active',
      addedDate: now,
      addedBy: operator.email || operator.userName,
      modifiedDate: now,
      modifiedBy: operator.email || operator.userName,
      remarks: b.remarks || '',
    };
    db.users.push(user);
    appendAudit(db, operator, 'CREATE_USER', 'UserAccount', user.userId, `Created user ${user.userName}`);
    saveBrowserStockDb(db);
    return user as unknown as T;
  }

  if (cleanPath.startsWith('/api/users/') && upper === 'PUT') {
    assertRole(operator, ['Administrator']);
    const userId = decodeURIComponent(cleanPath.slice('/api/users/'.length));
    const idx = db.users.findIndex((u) => u.userId === userId);
    if (idx === -1) throw new Error('User not found.');
    const patch = body as Partial<UserAccount>;
    if (patch.email !== undefined) {
      const cleanEmail = normalizeOfficialEmail(patch.email);
      if (!isOfficialMagicBusEmail(cleanEmail)) {
        throw new BrowserApiError(AUTH_ERROR_MESSAGES.INVALID_DOMAIN, 400);
      }
      if (db.users.some((u, i) => i !== idx && normalizeOfficialEmail(u.email) === cleanEmail)) {
        throw new Error(`User with email ${cleanEmail} already exists.`);
      }
      patch.email = cleanEmail;
    }
    db.users[idx] = {
      ...db.users[idx],
      ...patch,
      modifiedDate: new Date().toISOString(),
      modifiedBy: operator.email || operator.userName,
    };
    appendAudit(db, operator, 'UPDATE_USER', 'UserAccount', userId, `Updated user ${db.users[idx].userName}`);
    saveBrowserStockDb(db);
    return db.users[idx] as unknown as T;
  }

  if (cleanPath.startsWith('/api/users/') && upper === 'DELETE') {
    assertRole(operator, ['Administrator']);
    const userId = decodeURIComponent(cleanPath.slice('/api/users/'.length));
    const idx = db.users.findIndex((u) => u.userId === userId);
    if (idx === -1) throw new Error('User not found.');
    db.users[idx] = {
      ...db.users[idx],
      activeStatus: 'Inactive',
      modifiedDate: new Date().toISOString(),
      modifiedBy: operator.email || operator.userName,
    };
    appendAudit(db, operator, 'DELETE_USER', 'UserAccount', userId, `Soft-deleted user ${db.users[idx].userName}`);
    saveBrowserStockDb(db);
    return { ok: true, user: db.users[idx] } as unknown as T;
  }

  // Settings & Backups
  if (cleanPath === '/api/settings' && upper === 'PUT') {
    assertRole(operator, ['Administrator']);
    db.settings = { ...db.settings, ...(body as Partial<StockDatabase['settings']>) };
    appendAudit(db, operator, 'UPDATE_SETTINGS', 'AppSettings', 'GLOBAL', 'Updated system settings');
    saveBrowserStockDb(db);
    return db.settings as unknown as T;
  }

  if (cleanPath === '/api/backups' && upper === 'POST') {
    assertRole(operator, ['Administrator']);
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `StockRegister_Snapshot_${ts}.json`;
    const record: BackupRecord = {
      backupId: generateMasterCode('BKP', db.backups.map((b) => b.backupId), 4),
      filename,
      createdAt: new Date().toISOString(),
      createdBy: operator.userName,
      totalRecords:
        db.items.length +
        (db.variants?.length || 0) +
        db.projects.length +
        db.openingStock.length +
        db.inwardsStock.length +
        db.outwardsStock.length,
      status: 'Success',
      notes: String(body.notes || 'Browser storage snapshot'),
    };
    db.backups.unshift(record);
    const storage = getStorage();
    if (storage) {
      storage.setItem(`mb_stock_bkp_${filename}`, JSON.stringify(db));
    }
    appendAudit(db, operator, 'CREATE_BACKUP', 'BackupRecord', record.backupId, `Created ${filename}`);
    saveBrowserStockDb(db);
    return record as unknown as T;
  }

  if (cleanPath === '/api/backups/restore' && upper === 'POST') {
    assertRole(operator, ['Administrator']);
    const filename = String(body.filename || '');
    const storage = getStorage();
    const raw = storage?.getItem(`mb_stock_bkp_${filename}`);
    if (!raw) throw new Error('Backup snapshot not found in browser storage.');
    const restored = JSON.parse(raw) as StockDatabase;
    appendAudit(restored, operator, 'RESTORE_BACKUP', 'BackupRecord', filename, `Restored from ${filename}`);
    saveBrowserStockDb(restored);
    return { ok: true } as unknown as T;
  }

  // Documents
  if (cleanPath === '/api/documents' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const today = new Date().toISOString().slice(0, 10);
    const docId = generateMasterCode('DOC', db.documents.map((d) => d.documentId), 4);
    const project = db.projects.find((p) => p.projectId === String(body.projectId || ''));
    const docType = (String(body.documentType || 'Purchase Order') as DocumentType);
    const docNo = String(body.documentNumber || docId);
    const record: DocumentRecord = {
      documentId: docId,
      documentType: docType,
      documentNumber: docNo,
      documentDate: String(body.documentDate || today),
      projectId: project?.projectId || String(body.projectId || ''),
      projectName: project?.projectName || String(body.projectName || ''),
      relatedTransactionId: String(body.relatedTransactionId || ''),
      originalFileName: String(
        body.originalFileName ||
          body.fileName ||
          formatDocumentFileName(docNo, project?.projectName || 'General', String(body.documentDate || today)),
      ),
      driveFileId: String(body.driveFileId || `local-${docId}`),
      driveUrl: String(body.driveUrl || ''),
      driveFolderPath: String(body.driveFolderPath || 'Magic Bus Stock Management System/Documents'),
      uploadDate: new Date().toISOString(),
      uploadedBy: operator.userName,
      extractionStatus: 'Manual',
      reviewStatus: 'Pending Review',
      remarks: String(body.remarks || 'Saved in browser storage'),
    };
    db.documents.unshift(record);
    appendAudit(db, operator, 'UPLOAD_DOCUMENT', 'DocumentRecord', record.documentId, `Recorded ${record.originalFileName}`);
    saveBrowserStockDb(db);
    return { document: record } as unknown as T;
  }

  if (cleanPath.startsWith('/api/documents/') && upper === 'GET') {
    const fileId = decodeURIComponent(cleanPath.slice('/api/documents/'.length));
    const found = db.documents.find((d) => d.driveFileId === fileId || d.documentId === fileId);
    if (!found) {
      throw new BrowserApiError(`Document "${fileId}" not found.`, 404);
    }
    return { document: found } as unknown as T;
  }

  if (cleanPath === '/api/deploy-bundle' && upper === 'GET') {
    return {
      appsScriptCode: '// Download Code.gs from repository root or Express server (/api/download/Code.gs).',
      appsScriptSetupGuideMd: '# See APPS_SCRIPT_SETUP_GUIDE.md in repository root for step-by-step Stock Code.gs deployment.',
      databaseSetupMd: '# Stock Register Google Sheet ID: 16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA',
      driveSetupMd: '# Stock Management Database Folder ID: 1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA',
      githubDeployMd: '# Automated deployment via .github/workflows/deploy.yml to GitHub Pages.',
      userManualMd: '# Magic Bus Stock Management System — Masters -> Opening Stock -> Inward GRN -> Outward Issue -> Stock Register -> Reports.',
    } as unknown as T;
  }

  throw new BrowserApiError(`Unsupported browser API operation: ${upper} ${cleanPath}`, 404, 'BROWSER_ROUTE_NOT_FOUND');
}

function resolveGasSyncUrl(db: StockDatabase, bodyUrl?: unknown): string {
  const candidates = [
    typeof bodyUrl === 'string' ? bodyUrl : '',
    db.settings.appsScriptWebAppUrl || '',
    getGasConfig().url || '',
    getDefaultStockGasUrl(),
  ];
  for (const raw of candidates) {
    const check = validateGasWebAppUrl(raw);
    if (check.valid) return check.cleanUrl;
  }
  return '';
}

export async function handleBrowserStockRequestAsync<T>(
  path: string,
  method = 'GET',
  body: Record<string, unknown> = {},
  operator: OperatorIdentity = {
    userId: 'USR-001',
    userName: 'Magic Bus Admin',
    role: 'Administrator',
  },
  context?: BrowserRequestContext,
): Promise<T> {
  const [cleanPath] = path.split('?');
  const upper = method.toUpperCase();
  const db = loadBrowserStockDb();

  // Offline / static host: Import Stock Register (.xlsx) directly in browser
  if (cleanPath === '/api/stock-sync/import-xlsx' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const base64Xlsx = String(body.base64Xlsx || '').trim();
    if (!base64Xlsx) {
      throw new BrowserApiError('Select a Stock Register .xlsx file to import.', 400);
    }
    const bytes = decodeBase64ToUint8Array(base64Xlsx);
    const databaseFolderId = String(
      body.databaseFolderId || db.settings.databaseFolderId || STOCK_DATABASE_FOLDER_ID,
    ).trim();
    const spreadsheetId = String(
      body.spreadsheetId || db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
    ).trim();

    const synced = parseStockWorkbookToDatabase(bytes, db, {
      databaseFolderId,
      spreadsheetId,
    });
    const fileName = String(body.fileName || 'Stock Register.xlsx');
    appendAudit(
      synced,
      operator,
      'IMPORT_STOCK_WORKBOOK',
      'StockDatabase',
      synced.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
      `Updated Stock Register from workbook "${fileName}"`,
    );
    saveBrowserStockDb(synced);
    return {
      ok: true,
      source: 'xlsx-upload',
      sheetName: fileName,
      counts: summarizeDatabaseCounts(synced),
      db: synced,
    } as unknown as T;
  }

  // Offline / static host: Pull live Stock Register from Google Workspace OAuth or Apps Script Web App
  if (cleanPath === '/api/stock-sync/pull' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const spreadsheetId = String(
      body.spreadsheetId || db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
    ).trim();
    const databaseFolderId = String(
      body.databaseFolderId || db.settings.databaseFolderId || STOCK_DATABASE_FOLDER_ID,
    ).trim();
    const idPattern = /^[a-zA-Z0-9_-]{10,128}$/;

    const googleToken = String(context?.googleToken || '').trim();
    const gasUrl = resolveGasSyncUrl(db, body.appsScriptWebAppUrl);

    // 1. If user authorized Google Workspace OAuth directly in browser, pull live Sheet/Drive data
    if (googleToken) {
      if (!idPattern.test(spreadsheetId) || !idPattern.test(databaseFolderId)) {
        throw new BrowserApiError('Invalid Google Sheet ID or Database Folder ID format.', 400);
      }
      const authHeaders = { Authorization: `Bearer ${googleToken}` };
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}?fields=id,name,mimeType&supportsAllDrives=true`,
        { headers: authHeaders },
      );
      if (metaRes.status === 401) {
        throw new BrowserApiError(
          'Your Google authorization expired. Click "Connect Google & Sync" to reconnect.',
          401,
          'GOOGLE_AUTH_EXPIRED',
        );
      }
      if (!metaRes.ok) {
        const errJson = (await metaRes.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new BrowserApiError(
          errJson.error?.message ||
            `Unable to access Google Sheet "${spreadsheetId}" with your connected Google account (HTTP ${metaRes.status}).`,
          metaRes.status === 403 || metaRes.status === 404 ? metaRes.status : 502,
          'GOOGLE_DRIVE_ERROR',
        );
      }

      const meta = (await metaRes.json()) as { id?: string; name?: string; mimeType?: string };
      let workbookBytes: Uint8Array | null = null;

      if (meta.mimeType === 'application/vnd.google-apps.spreadsheet') {
        const exportApiRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/export?mimeType=${encodeURIComponent('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}`,
          { headers: authHeaders },
        );
        if (exportApiRes.ok) {
          workbookBytes = new Uint8Array(await exportApiRes.arrayBuffer());
        } else {
          const ssMetaRes = await fetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
            { headers: authHeaders },
          );
          if (!ssMetaRes.ok) {
            const errJson = (await ssMetaRes.json().catch(() => ({}))) as { error?: { message?: string } };
            throw new BrowserApiError(
              errJson.error?.message ||
                `Unable to read Google Sheet "${spreadsheetId}" via Sheets API (HTTP ${ssMetaRes.status}).`,
              ssMetaRes.status,
              'GOOGLE_SHEETS_ERROR',
            );
          }
          const ssMeta = (await ssMetaRes.json()) as {
            sheets?: Array<{ properties?: { title?: string } }>;
          };
          const titles = (ssMeta.sheets || [])
            .map((s) => s.properties?.title)
            .filter((t): t is string => Boolean(t));
          if (titles.length === 0) {
            throw new BrowserApiError(
              `Google Sheet "${meta.name || spreadsheetId}" has no readable worksheets.`,
              422,
            );
          }
          const batchParams = new URLSearchParams();
          titles.forEach((title) => batchParams.append('ranges', `'${title.replace(/'/g, "''")}'`));
          const batchRes = await fetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${batchParams.toString()}`,
            { headers: authHeaders },
          );
          if (!batchRes.ok) {
            throw new BrowserApiError(
              `Failed to fetch worksheet rows from Google Sheet "${spreadsheetId}".`,
              batchRes.status,
            );
          }
          const batchJson = (await batchRes.json()) as {
            valueRanges?: Array<{ range: string; values?: unknown[][] }>;
          };
          workbookBytes = buildWorkbookBytesFromSheetsValueRanges(batchJson.valueRanges || []);
        }
      } else {
        const mediaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}?alt=media&supportsAllDrives=true`,
          { headers: authHeaders },
        );
        if (!mediaRes.ok) {
          throw new BrowserApiError(
            `Unable to download spreadsheet file "${meta.name || spreadsheetId}" from Google Drive (HTTP ${mediaRes.status}).`,
            mediaRes.status,
          );
        }
        workbookBytes = new Uint8Array(await mediaRes.arrayBuffer());
      }

      let folderName = '';
      try {
        const folderRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(databaseFolderId)}?fields=id,name&supportsAllDrives=true`,
          { headers: authHeaders },
        );
        if (folderRes.ok) {
          const folderMeta = (await folderRes.json()) as { name?: string };
          folderName = folderMeta.name || '';
        }
      } catch {
        // Folder metadata lookup is informational only
      }

      const synced = parseStockWorkbookToDatabase(workbookBytes, db, {
        databaseFolderId,
        spreadsheetId,
      });
      appendAudit(
        synced,
        operator,
        'SYNC_FROM_GOOGLE_WORKSPACE',
        'StockDatabase',
        spreadsheetId,
        `Synced "${meta.name || spreadsheetId}" via Google Workspace (${folderName || databaseFolderId})`,
      );
      saveBrowserStockDb(synced);
      return {
        ok: true,
        source: 'google-workspace',
        sheetName: meta.name || 'Stock Register',
        databaseFolderName: folderName || undefined,
        counts: summarizeDatabaseCounts(synced),
        db: synced,
      } as unknown as T;
    }

    // 2. Try Apps Script Web App directly via browser fetch
    let gasFailureDetail = '';
    if (gasUrl) {
      try {
        const remoteDb = await callGasWebApp<StockDatabase>(
          gasUrl,
          { action: 'bootstrap', payload: {} },
          context?.token || null,
          operator,
        );
        if (remoteDb && typeof remoteDb === 'object' && Array.isArray(remoteDb.items)) {
          const mergedRemoteLocations = mergeLocationsFromSheet(
            db.locations || [],
            Array.isArray(remoteDb.locations) ? remoteDb.locations : [],
          );
          const next: StockDatabase = {
            ...db,
            ...remoteDb,
            locations:
              mergedRemoteLocations.length > 0
                ? mergedRemoteLocations
                : deriveLocationsFromDatabase({
                    openingStock: remoteDb.openingStock || db.openingStock || [],
                    inwardsStock: remoteDb.inwardsStock || db.inwardsStock || [],
                    outwardsStock: remoteDb.outwardsStock || db.outwardsStock || [],
                    interProjectTransfers: remoteDb.interProjectTransfers || db.interProjectTransfers || [],
                  }),
            settings: {
              ...db.settings,
              ...(remoteDb.settings || {}),
              databaseFolderId,
              spreadsheetId,
              appsScriptWebAppUrl: gasUrl,
            },
          };
          appendAudit(
            next,
            operator,
            'SYNC_FROM_APPS_SCRIPT',
            'StockDatabase',
            spreadsheetId,
            `Synced Stock Register (${spreadsheetId}) from Apps Script Web App`,
          );
          saveBrowserStockDb(next);
          return {
            ok: true,
            source: 'apps-script',
            sheetName: 'Stock Register (Apps Script)',
            counts: summarizeDatabaseCounts(next),
            db: next,
          } as unknown as T;
        }
      } catch (gasErr) {
        gasFailureDetail = (gasErr as Error).message || '';
      }
    }

    // 3. No live Google OAuth token or working GAS endpoint -> trigger Google Workspace sign-in flow
    throw new BrowserApiError(
      gasFailureDetail
        ? `Google Sheet "${spreadsheetId}" could not be synced automatically (${gasFailureDetail}). Click "Connect Google & Sync Sheet" to authorize Google Sheets access directly, or use "Import Stock Register (.xlsx)" in Settings.`
        : `Google Sheet "${spreadsheetId}" requires Google Workspace authorization. Click "Connect Google & Sync Sheet" to authorize read access, or use "Import Stock Register (.xlsx)" in Settings.`,
      422,
      'GOOGLE_AUTH_REQUIRED',
    );
  }

  // Offline / static host: PO PDF Upload & Extraction (delegates to GAS if configured, else stages editable PO card + Document Register entry)
  if (cleanPath === '/api/extract/po' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const files = Array.isArray(body.files)
      ? (body.files as Array<{ fileName?: string; base64Pdf?: string }>)
      : [];
    if (files.length === 0) {
      throw new BrowserApiError('Select at least one Purchase Order PDF file.', 400);
    }

    const gasUrl = resolveGasSyncUrl(db);
    if (gasUrl) {
      try {
        const res = await callGasWebApp<{ documents?: ExtractedPODocument[] }>(
          gasUrl,
          { action: 'extractPoPdf', payload: { files } },
          context?.token || null,
          operator,
        );
        if (res && Array.isArray(res.documents)) {
          return { documents: res.documents } as unknown as T;
        }
      } catch {
        // Fall through to browser Document Register staging
      }
    }

    const today = new Date().toISOString().slice(0, 10);
    const defaultProject = db.projects.find((p) => p.activeStatus === 'Active') || db.projects[0];
    const documents: ExtractedPODocument[] = files.map((file, idx) => {
      const fileName = String(file.fileName || `Purchase_Order_${idx + 1}.pdf`);
      const docId = generateMasterCode('DOC', db.documents.map((d) => d.documentId), 4);
      const poGuess = fileName.match(/PO[\s_-]*(\d+)/i)?.[0]?.replace(/\s+/g, '') || '';
      const record: DocumentRecord = {
        documentId: docId,
        documentType: 'Purchase Order',
        documentNumber: poGuess || docId,
        documentDate: today,
        projectId: defaultProject?.projectId || '',
        projectName: defaultProject?.projectName || '',
        relatedTransactionId: '',
        originalFileName: fileName,
        driveFileId: `local-${docId}`,
        driveUrl: '',
        driveFolderPath: 'Magic Bus Stock Management System/Documents/PO',
        uploadDate: new Date().toISOString(),
        uploadedBy: operator.userName,
        extractionStatus: 'Needs Review',
        reviewStatus: 'Pending Review',
        remarks: 'Staged from browser upload (review and post GRN lines manually)',
      };
      db.documents.unshift(record);
      return {
        fileName,
        storedFileId: record.driveFileId,
        storedFileUrl: '',
        poNumber: poGuess,
        poCreatedDate: today,
        vendorName: '',
        vendorAddress: '',
        projectName: defaultProject?.projectName || '',
        matchedProjectId: defaultProject?.projectId || '',
        funderName: defaultProject?.funderName || '',
        department: defaultProject?.department || '',
        projectPeriod: '',
        budgetLine: '',
        placeOfDelivery: defaultProject?.location || '',
        overallConfidence: 'Low',
        warnings: [
          'Running in browser offline mode: document staged to Document Register. Verify header fields and map item quantities manually before posting GRN.',
        ],
        items: [
          {
            lineNumber: 1,
            itemName: '',
            itemVariant: '',
            matchedItemId: '',
            matchedItemCode: '',
            matchedVariantId: '',
            matchedVariantSku: '',
            orderedQuantity: 1,
            receivedQuantity: 1,
            acceptedQuantity: 1,
            rejectedQuantity: 0,
            unit: 'Nos',
            unitPrice: 0,
            gstRate: 18,
            gstAmount: 0,
            lineAmount: 0,
            confidence: 'Low',
            notes: 'Map item from Item Master',
          },
        ],
      };
    });

    appendAudit(
      db,
      operator,
      'STAGE_PO_DOCUMENT',
      'DocumentRecord',
      db.documents[0]?.documentId || 'DOC',
      `Staged ${documents.length} Purchase Order PDF(s) in browser mode`,
    );
    saveBrowserStockDb(db);
    return { documents } as unknown as T;
  }

  // Offline / static host: Dispatch PDF Upload & Extraction (delegates to GAS if configured, else stages editable Dispatch card + Document Register entry)
  if (cleanPath === '/api/extract/dispatch' && upper === 'POST') {
    assertRole(operator, ['Administrator', 'Stock Manager']);
    const files = Array.isArray(body.files)
      ? (body.files as Array<{ fileName?: string; base64Pdf?: string }>)
      : [];
    if (files.length === 0) {
      throw new BrowserApiError('Select at least one Materials Dispatch PDF file.', 400);
    }

    const gasUrl = resolveGasSyncUrl(db);
    if (gasUrl) {
      try {
        const res = await callGasWebApp<{ documents?: ExtractedDispatchDocument[] }>(
          gasUrl,
          { action: 'extractDispatchPdf', payload: { files } },
          context?.token || null,
          operator,
        );
        if (res && Array.isArray(res.documents)) {
          return { documents: res.documents } as unknown as T;
        }
      } catch {
        // Fall through to browser Document Register staging
      }
    }

    const today = new Date().toISOString().slice(0, 10);
    const defaultProject = db.projects.find((p) => p.activeStatus === 'Active') || db.projects[0];
    const defaultEmp = db.employees.find((e) => e.activeStatus === 'Active') || db.employees[0];
    const documents: ExtractedDispatchDocument[] = files.map((file, idx) => {
      const fileName = String(file.fileName || `Dispatch_Note_${idx + 1}.pdf`);
      const docId = generateMasterCode('DOC', db.documents.map((d) => d.documentId), 4);
      const reqGuess = fileName.match(/REQ[\s_-]*(\d+)/i)?.[0]?.replace(/\s+/g, '') || '';
      const record: DocumentRecord = {
        documentId: docId,
        documentType: 'Materials Dispatch',
        documentNumber: reqGuess || docId,
        documentDate: today,
        projectId: defaultProject?.projectId || '',
        projectName: defaultProject?.projectName || '',
        relatedTransactionId: '',
        originalFileName: fileName,
        driveFileId: `local-${docId}`,
        driveUrl: '',
        driveFolderPath: 'Magic Bus Stock Management System/Documents/Dispatch',
        uploadDate: new Date().toISOString(),
        uploadedBy: operator.userName,
        extractionStatus: 'Needs Review',
        reviewStatus: 'Pending Review',
        remarks: 'Staged from browser upload (review and post outward issue lines manually)',
      };
      db.documents.unshift(record);
      return {
        fileName,
        storedFileId: record.driveFileId,
        storedFileUrl: '',
        requisitionNo: reqGuess,
        requisitionDate: today,
        employeeName: defaultEmp?.employeeName || '',
        employeeId: defaultEmp?.employeeId || '',
        matchedEmployeeId: defaultEmp?.employeeId || '',
        projectName: defaultProject?.projectName || '',
        matchedProjectId: defaultProject?.projectId || '',
        supervisor: '',
        approvedBy: '',
        receivedDate: today,
        dispatchDate: today,
        signatureInfo: '',
        overallConfidence: 'Low',
        warnings: [
          'Running in browser offline mode: document staged to Document Register. Verify Project/Employee and map issued quantities manually before dispatching.',
        ],
        items: [
          {
            serialNumber: 1,
            itemName: '',
            itemVariant: '',
            matchedItemId: '',
            matchedItemCode: '',
            matchedVariantId: '',
            matchedVariantSku: '',
            requiredQuantity: 1,
            issuedQuantity: 1,
            unit: 'Nos',
            confidence: 'Low',
            notes: 'Map item from Item Master',
          },
        ],
      };
    });

    appendAudit(
      db,
      operator,
      'STAGE_DISPATCH_DOCUMENT',
      'DocumentRecord',
      db.documents[0]?.documentId || 'DOC',
      `Staged ${documents.length} Material Dispatch PDF(s) in browser mode`,
    );
    saveBrowserStockDb(db);
    return { documents } as unknown as T;
  }

  if (
    typeof window !== 'undefined' &&
    (cleanPath === '/api/inwards' || /^\/api\/inwards\/([^/]+)\/status$/.test(cleanPath)) &&
    (upper === 'POST' || upper === 'PUT')
  ) {
    const gasUrl = resolveGasSyncUrl(db);
    if (gasUrl) {
      const statusMatch = cleanPath.match(/^\/api\/inwards\/([^/]+)\/status$/);
      const action = statusMatch ? 'updateInwardStatus' : 'createInward';
      const payload = statusMatch
        ? { inwardEntryId: decodeURIComponent(statusMatch[1]), data: body }
        : { data: body };
      const gasRes = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ app: 'stock', action, operator, ...payload }),
      });
      const gasText = (await gasRes.text()).trim();
      if (!gasRes.ok || !gasText || gasText.startsWith('<')) {
        throw new BrowserApiError(
          'Unable to store data in "Inwards Stock" sheet: Google Apps Script returned an invalid response.',
          502,
        );
      }
      const gasJson = JSON.parse(gasText) as { ok?: boolean; error?: string; data?: Record<string, unknown> };
      if (!gasJson.ok) {
        throw new BrowserApiError(
          gasJson.error || 'Failed to save inward GRN to "Inwards Stock" sheet.',
          400,
        );
      }
      const nextBody =
        !statusMatch && gasJson.data?.grnNo
          ? { ...body, grnNo: String(gasJson.data.grnNo) }
          : body;
      const localRes = handleBrowserStockRequest<Record<string, unknown>>(
        path,
        method,
        nextBody,
        operator,
      );
      return {
        ...localRes,
        sheetName: 'Inwards Stock',
        sheetSynced: true,
      } as unknown as T;
    }
  }

  return handleBrowserStockRequest<T>(path, method, body, operator);
}

