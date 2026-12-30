import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  REMEMBER_ME_SESSION_TTL_MS,
  STANDARD_SESSION_TTL_MS,
  STOCK_AUTH_REQUIRED_MESSAGE,
  VALID_ROLES,
  authenticateSessionRequest,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  clearFailedLoginAttempts,
  createPersistentSession,
  createRequireAuthMiddleware,
  extractSessionToken,
  formatStaffNameFromEmail,
  getEnvGasSharedSecret,
  isAllowedStockEmail,
  isRateLimitedLogin,
  loadCredentials,
  needsInitialAdminSetup,
  recordFailedLoginAttempt,
  requireAnyGranularPermission,
  requireGranularPermission,
  requireModulePermission,
  requireRole,
  revokeSessionByToken,
  revokeUserSessions,
  sanitizeDatabaseForClient,
  sanitizeUserForClient,
  setUserPasswordHash,
  validatePasswordStrength,
  verifyUserCredentials,
  type AuthedRequest,
} from './server/auth';
import {
  ALL_LOCATIONS_VALUE,
  AUTH_ERROR_MESSAGES,
  GRANULAR_PERMISSION_KEYS,
  GRANULAR_PERMISSION_SHEET_HEADERS,
  aggregateActiveUserLocations,
  canUserAccessReportType,
  countActivePermissionAdmins,
  createEmptyModulePermissions,
  hasAnyGranularPermission,
  hasGranularPermission,
  isAllLocationsToken,
  isGlobalLocationAccess,
  isLocationIdAuthorized,
  mergeActiveUserPermissions,
  normalizeModulePermissions,
  normalizePermissionLevel,
  normalizeUserRole,
  resolveUserLocationScope,
} from './src/utils/userPermissions.ts';
import type { GranularPermissionKey, UserPermissionsMigrationLog } from './src/types/inventory';

function resolveScopedLocationQuery(
  sessionUser: NonNullable<AuthedRequest['sessionUser']>,
  requestedLocation: string,
  locationsDirectory: LocationMaster[],
): { ok: true; locationId?: string; isAllLocations: boolean } | { ok: false; error: string } {
  const scope = resolveUserLocationScope(sessionUser, locationsDirectory);
  if (!scope.hasValidLocation) {
    return { ok: false, error: AUTH_ERROR_MESSAGES.LOCATION_REQUIRED };
  }
  const cleanRequested = requestedLocation.trim();
  if (scope.isAllLocations) {
    return { ok: true, locationId: cleanRequested || undefined, isAllLocations: true };
  }
  if (cleanRequested && !isAllLocationsToken(cleanRequested)) {
    if (!isLocationIdAuthorized(scope, cleanRequested)) {
      return { ok: false, error: AUTH_ERROR_MESSAGES.LOCATION_DENIED };
    }
    return { ok: true, locationId: cleanRequested, isAllLocations: false };
  }
  // When user asks for blank or "All Locations", restrict strictly to their scoped DB subset.
  return { ok: true, locationId: undefined, isAllLocations: false };
}

function assertSessionLocationWriteAllowed(
  sessionUser: NonNullable<AuthedRequest['sessionUser']>,
  locationId: string | undefined | null,
  locationsDirectory: LocationMaster[],
  requiredPermission?: GranularPermissionKey,
): void {
  const scope = resolveUserLocationScope(sessionUser, locationsDirectory);
  if (!scope.hasValidLocation) {
    throw createHttpError(AUTH_ERROR_MESSAGES.LOCATION_REQUIRED, 403);
  }
  if (!isLocationIdAuthorized(scope, locationId)) {
    throw createHttpError(AUTH_ERROR_MESSAGES.LOCATION_DENIED, 403);
  }
  if (requiredPermission && !hasGranularPermission(sessionUser, requiredPermission, locationId)) {
    throw createHttpError(
      `Access denied. Missing "${requiredPermission}" permission for Location ID "${String(locationId || '').trim()}".`,
      403,
    );
  }
}

function scopeDatabaseForSession(
  db: StockDatabase,
  sessionUser: NonNullable<AuthedRequest['sessionUser']>,
): StockDatabase {
  const scope = resolveUserLocationScope(sessionUser, db.locations || []);
  const canView = (key: GranularPermissionKey) => hasGranularPermission(sessionUser, key);
  const filterByLoc = <T extends { locationId?: string }>(rows: T[], permKey: GranularPermissionKey): T[] => {
    if (!scope.hasValidLocation || !canView(permKey)) return [];
    if (scope.isAllLocations) return rows;
    return rows.filter(
      (r) => isLocationIdAuthorized(scope, r.locationId) && hasGranularPermission(sessionUser, permKey, r.locationId),
    );
  };
  const scopedTransfers = (() => {
    if (!scope.hasValidLocation || !canView('transfers.view')) return [];
    const rows = db.interProjectTransfers || [];
    if (scope.isAllLocations) return rows;
    return rows.filter(
      (r) =>
        (isLocationIdAuthorized(scope, r.sourceLocationId) && hasGranularPermission(sessionUser, 'transfers.view', r.sourceLocationId)) ||
        (isLocationIdAuthorized(scope, r.destinationLocationId) && hasGranularPermission(sessionUser, 'transfers.view', r.destinationLocationId)),
    );
  })();
  return {
    ...db,
    openingStock: filterByLoc(db.openingStock || [], 'opening.view'),
    inwardsStock: filterByLoc(db.inwardsStock || [], 'inwards.view'),
    outwardsStock: filterByLoc(db.outwardsStock || [], 'outwards.view'),
    interProjectTransfers: scopedTransfers,
    documents: canView('documents.view') ? (db.documents || []) : [],
    auditLogs: canView('audit.view') ? (db.auditLogs || []) : [],
    backups: canView('backups.manage') ? (db.backups || []) : [],
    users: canView('userPermissions.manage') ? (db.users || []) : [],
  };
}
import {
  appendAuditLog,
  createBackupSnapshot,
  ensureStorageDirectories,
  loadDatabase,
  resolveStoredDocumentPath,
  restoreFromBackupFile,
  runWithDbLock,
  saveUploadedDocumentFile,
} from './server/db';
import { GeminiUpstreamError } from './server/geminiRetry';
import { extractDispatchPdf, extractPurchaseOrderPdf } from './server/pdfExtractor';
import {
  STOCK_REGISTER_18_SHEETS,
  buildWorkbookBufferFromSheetsValueRanges,
  parseStockWorkbookToDatabase,
  summarizeDatabaseCounts,
} from './server/stockSheetSync';
import {
  DEFAULT_STOCK_GAS_URL,
  STOCK_DATABASE_FOLDER_ID,
  STOCK_SPREADSHEET_ID,
} from './server/stockDefaults';
import {
  DATABASE_SETUP_MD,
  DRIVE_SETUP_MD,
  GITHUB_DEPLOY_MD,
  USER_MANUAL_MD,
  getAppsScriptCode,
  getAppsScriptSetupGuide,
} from './server/appsScriptTemplate';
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
} from './src/utils/stockEngine';
import {
  formatDocumentFileName,
  generateMasterCode,
  generateNextRequisitionNo,
  generateNextSequence,
} from './src/utils/numberGenerator';
import {
  OUTWARDS_STOCK_SHEET_NAME,
  isDuplicateOutwardSubmission,
  isSafeDocumentLink,
  mergeOutwardsFromSheet,
  normalizeOutwardApprovalStatus,
  normalizeOutwardDispatchStatus,
  normalizeOutwardSyncStatus,
} from './src/utils/outwardSheetSync';
import {
  INTER_PROJECT_TRANSFERS_SHEET_NAME,
  MAX_TRANSFER_BATCH_LINES,
  buildDestinationReceiptReport,
  buildInTransitStockReport,
  buildItemVariantTransferHistory,
  buildPendingTransfersReport,
  buildProjectTransferReport,
  buildSourceTransferReport,
  canRolePerformTransferAction,
  getSafeDocumentHref,
  getTargetStatusForTransferAction,
  isTransferEditable,
  isValidTransferTransition,
  mergeTransfersFromSheet,
  normalizeTransferStatus,
  normalizeTransferSyncStatus,
  validateTransferBatchLines,
  validateTransferCandidate,
  type TransferWorkflowAction,
} from './src/utils/interProjectTransfer';
import {
  ACTIVE_LINKED_TRANSFER_STATUSES,
  buildDonorStockKey,
  calculateLineShortage,
  findDonorProjectsForItem,
  roundStockQty,
  summarizeLinkedTransfersForIssue,
  validateShortageAllocations,
  type PlannedTransferAllocation,
} from './src/utils/outwardShortageTransfer';
import {
  LOCATION_REQUIRED_MESSAGE,
  buildLocationIndex,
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
} from './src/utils/locationStock';
import {
  countEmployeeOutwardReferences,
  mergeEmployeesFromSheet,
  normalizeEmployeeId,
  normalizeEmployeeName,
  validateEmployeeCandidate,
} from './src/utils/employeeMaster';
import type {
  CategoryMaster,
  DocumentType,
  EmployeeMaster,
  InterProjectTransferEntry,
  InwardStockEntry,
  ItemMaster,
  LocationMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  SheetSyncStatus,
  StockDatabase,
  UnitMaster,
  UserAccount,
  UserRole,
  VariantMaster,
} from './src/types/inventory';

dotenv.config();

const requireAuth = createRequireAuthMiddleware(loadDatabase);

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
      throw new Error(
        `Please select a registered active variant for "${item.itemName}" instead of legacy placeholder.`,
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
      throw new Error(`Variant ID "${cleanId}" not found in Variant Master.`);
    }
  } else if (cleanSku) {
    matched = variants.find((v) => v.variantSku.toLowerCase() === cleanSku.toLowerCase());
    if (!matched) {
      throw new Error(`Variant SKU "${cleanSku}" not found in Variant Master.`);
    }
  }

  if (matched) {
    if (matched.itemId !== item.itemId) {
      throw new Error(
        `Variant "${matched.variantSku}" belongs to "${matched.itemName}", not "${item.itemName}".`,
      );
    }
    if (matched.activeStatus !== 'Active') {
      throw new Error(
        `Variant "${matched.variantSku}" is Inactive and cannot be used in new transactions.`,
      );
    }
    return { variantId: matched.variantId, variantSku: matched.variantSku };
  }

  if (item.variantTracking === 'Yes') {
    throw new Error(
      `Variant selection is required for "${item.itemName}" because Variant Tracking is enabled.`,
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
  if (!cleanId) {
    throw createHttpError(LOCATION_REQUIRED_MESSAGE, 400);
  }
  const locations = Array.isArray(db.locations) ? db.locations : [];
  const matched = locations.find(
    (loc) => loc.locationId === cleanId || loc.locationId.toLowerCase() === cleanId.toLowerCase(),
  );
  if (!matched) {
    throw createHttpError(
      `${LOCATION_REQUIRED_MESSAGE} ${label} "${cleanId}" was not found in Location Master.`,
      400,
    );
  }
  if (matched.activeStatus !== 'Active') {
    throw createHttpError(
      `${LOCATION_REQUIRED_MESSAGE} ${label} "${matched.locationName}" is Inactive and cannot be used in transactions.`,
      400,
    );
  }
  return { locationId: matched.locationId, locationName: matched.locationName };
}

function isValidStockGasUrl(rawUrl?: string): boolean {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'script.google.com' &&
      parsed.pathname.startsWith('/macros/') &&
      parsed.pathname.endsWith('/exec')
    );
  } catch {
    return false;
  }
}

async function postGasDirectLogin(
  gasUrl: string,
  email: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      app: 'stock',
      action: 'login',
      email,
    }),
    redirect: 'follow',
    signal: AbortSignal.timeout(25000),
  });
  const text = (await res.text()).trim();
  if (!res.ok || !text || text.startsWith('<')) {
    return {
      ok: false,
      code: 'SHEET_UNAVAILABLE',
      error: 'Unable to reach Stock Register User Permissions sheet. Please try again.',
    };
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      code: 'SHEET_UNAVAILABLE',
      error: 'Stock Register returned an invalid response. Please try again.',
    };
  }
}

const gasSessionTokenCache = new Map<string, { token: string; expiresAt: number }>();

async function ensureStockGasSessionToken(
  gasUrl: string,
  operatorEmail?: string,
  forceRefresh = false,
): Promise<string | undefined> {
  const cleanEmail = String(operatorEmail || '').trim().toLowerCase();
  if (!isAllowedStockEmail(cleanEmail)) {
    return undefined;
  }
  const cacheKey = `${gasUrl}::${cleanEmail}`;
  const cached = gasSessionTokenCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }
  try {
    const parsed = (await postGasDirectLogin(gasUrl, cleanEmail)) as {
      ok?: boolean;
      session?: { token?: string; expiresAt?: number };
    };
    const token = parsed.ok ? String(parsed.session?.token || '').trim() : '';
    if (token) {
      gasSessionTokenCache.set(cacheKey, {
        token,
        expiresAt:
          typeof parsed.session?.expiresAt === 'number'
            ? parsed.session.expiresAt
            : Date.now() + 5 * 60 * 60 * 1000,
      });
      return token;
    }
  } catch {
    // Ignore GAS login failure; caller handles error response
  }
  return undefined;
}

async function callStockGasAction<T = Record<string, unknown>>(
  gasUrl: string,
  action: string,
  payload: Record<string, unknown>,
  operator: { userId: string; userName: string; role: string; email?: string },
): Promise<T> {
  const sharedSecret = getEnvGasSharedSecret();
  const operatorEmail = operator.email || 'sanju.kumar@magicbusindia.org';

  const sendPost = async (token?: string) => {
    const res = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        app: 'stock',
        action,
        sharedSecret: sharedSecret || undefined,
        token: token || undefined,
        operator,
        ...payload,
      }),
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
    });
    const text = (await res.text()).trim();
    if (!res.ok || !text || text.startsWith('<')) {
      throw new Error(
        'Unable to store data in Stock Register sheet: Apps Script Web App returned an invalid response.',
      );
    }
    return JSON.parse(text) as { ok?: boolean; error?: string } & T;
  };

  let gasToken = sharedSecret ? undefined : await ensureStockGasSessionToken(gasUrl, operatorEmail);
  let parsed = await sendPost(gasToken);
  if (
    !parsed.ok &&
    !sharedSecret &&
    String(parsed.error || '').toLowerCase().includes('authentication required')
  ) {
    gasToken = await ensureStockGasSessionToken(gasUrl, operatorEmail, true);
    if (gasToken) {
      parsed = await sendPost(gasToken);
    }
  }
  if (!parsed.ok) {
    throw new Error(parsed.error || `Apps Script action "${action}" failed.`);
  }
  return parsed;
}

async function fetchStockBootstrapFromGas(
  gasUrl: string,
  operator: { userId: string; userName: string; role: string; email?: string } = {
    userId: 'USR-001',
    userName: 'Magic Bus Server Sync',
    role: 'Administrator',
    email: 'sanju.kumar@magicbusindia.org',
  },
): Promise<Record<string, unknown>> {
  const parsed = await callStockGasAction<{ data?: Record<string, unknown> }>(
    gasUrl,
    'bootstrap',
    {},
    operator,
  );
  if (!parsed.data) {
    throw new Error('Apps Script bootstrap returned no data.');
  }
  return parsed.data;
}

async function fetchInwardsFromGas(
  gasUrl: string,
  operator?: { userId: string; userName: string; role: string; email?: string },
): Promise<{
  inwardsStock: InwardStockEntry[];
  fullData?: Record<string, unknown>;
}> {
  const effectiveOp = operator || {
    userId: 'USR-001',
    userName: 'Magic Bus Server Sync',
    role: 'Administrator',
    email: 'sanju.kumar@magicbusindia.org',
  };
  try {
    const parsed = await callStockGasAction<{ inwardsStock?: InwardStockEntry[] }>(
      gasUrl,
      'getInwardsStock',
      {},
      effectiveOp,
    );
    if (Array.isArray(parsed.inwardsStock)) {
      return { inwardsStock: parsed.inwardsStock };
    }
  } catch {
    // Fallback to full bootstrap below
  }
  const fullData = await fetchStockBootstrapFromGas(gasUrl, effectiveOp);
  return {
    inwardsStock: Array.isArray(fullData.inwardsStock)
      ? (fullData.inwardsStock as InwardStockEntry[])
      : [],
    fullData,
  };
}

function mergeInwardExtraFields(
  remoteRows: InwardStockEntry[],
  localExisting: InwardStockEntry[],
): InwardStockEntry[] {
  const byEntryId = new Map(localExisting.map((r) => [r.inwardEntryId, r]));
  const byComposite = new Map(
    localExisting.map((r) => [`${r.grnNo}::${r.itemId}::${r.variantId || ''}`, r]),
  );
  return remoteRows.map((row) => {
    const prev =
      byEntryId.get(row.inwardEntryId) ||
      byComposite.get(`${row.grnNo}::${row.itemId}::${row.variantId || ''}`);
    if (!prev) return row;
    return {
      ...row,
      acceptedQuantity: row.acceptedQuantity ?? prev.acceptedQuantity,
      rejectedQuantity: row.rejectedQuantity ?? prev.rejectedQuantity,
      orderedQuantity: row.orderedQuantity ?? prev.orderedQuantity,
      variantId: row.variantId || prev.variantId,
      variantSku: row.variantSku || prev.variantSku,
      locationId: row.locationId || prev.locationId,
    };
  });
}

function createHttpError(message: string, statusCode: number): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

function getHttpErrorStatus(err: unknown, fallback = 400): number {
  const code = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof code === 'number' && code >= 400 && code < 600 ? code : fallback;
}

const RECENT_CLIENT_REQUESTS = new Map<string, number>();
const CLIENT_REQUEST_TTL_MS = 10 * 60 * 1000;

function pruneRecentClientRequests(nowMs: number) {
  for (const [k, exp] of RECENT_CLIENT_REQUESTS.entries()) {
    if (exp <= nowMs) RECENT_CLIENT_REQUESTS.delete(k);
  }
}

function claimClientRequestId(scope: string, userId: string, rawKey: unknown): string | null {
  const clean = String(rawKey || '').trim();
  if (!clean) return null;
  const nowMs = Date.now();
  pruneRecentClientRequests(nowMs);
  const key = `${scope}:${userId}:${clean.slice(0, 100)}`;
  if (RECENT_CLIENT_REQUESTS.has(key)) {
    throw createHttpError(
      'Duplicate submission blocked. This transaction has already been submitted.',
      409,
    );
  }
  RECENT_CLIENT_REQUESTS.set(key, nowMs + CLIENT_REQUEST_TTL_MS);
  return key;
}

function releaseClientRequestId(key: string | null) {
  if (key) RECENT_CLIENT_REQUESTS.delete(key);
}

function isValidIsoDateOrEmpty(raw: unknown): boolean {
  const clean = String(raw || '').trim();
  if (!clean) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  const parsed = Date.parse(`${clean}T00:00:00Z`);
  return Number.isFinite(parsed);
}

function enrichOutwardRows(db: StockDatabase): OutwardStockEntry[] {
  const projectNameMap = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
  const itemMap = new Map(db.items.map((i) => [i.itemId, i]));
  const empNameMap = new Map(db.employees.map((e) => [e.employeeId, e.employeeName]));
  const variantMap = new Map((db.variants || []).map((v) => [v.variantId, v]));
  const locNameMap = new Map((db.locations || []).map((l) => [l.locationId, l.locationName]));
  return (db.outwardsStock || []).map((row) => {
    const it = itemMap.get(row.itemId);
    const variant = row.variantId ? variantMap.get(row.variantId) : undefined;
    return {
      ...row,
      projectName: projectNameMap.get(row.projectId) || row.projectName,
      employeeName: empNameMap.get(row.employeeId) || row.employeeName,
      itemCode: it?.itemCode || row.itemCode,
      itemName: it?.itemName || row.itemName,
      categoryName: it?.categoryName || row.categoryName,
      unit: it?.unit || row.unit,
      variantSku: variant?.variantSku || row.variantSku,
      locationName: (row.locationId ? locNameMap.get(row.locationId) : undefined) || row.locationName,
      approvalStatus: normalizeOutwardApprovalStatus(row.approvalStatus),
      dispatchStatus: normalizeOutwardDispatchStatus(row.dispatchStatus),
    };
  });
}

async function fetchOutwardsFromGas(
  gasUrl: string,
  operator?: { userId: string; userName: string; role: string; email?: string },
): Promise<{
  outwardsStock: OutwardStockEntry[];
  fullData?: Record<string, unknown>;
}> {
  const effectiveOp = operator || {
    userId: 'USR-001',
    userName: 'Magic Bus Server Sync',
    role: 'Administrator',
    email: 'sanju.kumar@magicbusindia.org',
  };
  try {
    const parsed = await callStockGasAction<{ outwardsStock?: OutwardStockEntry[] }>(
      gasUrl,
      'getOutwardsStock',
      {},
      effectiveOp,
    );
    if (Array.isArray(parsed.outwardsStock)) {
      return { outwardsStock: parsed.outwardsStock };
    }
  } catch {
    // Fallback to full bootstrap below
  }
  const fullData = await fetchStockBootstrapFromGas(gasUrl, effectiveOp);
  return {
    outwardsStock: Array.isArray(fullData.outwardsStock)
      ? (fullData.outwardsStock as OutwardStockEntry[])
      : [],
    fullData,
  };
}

interface OutwardSheetSyncOutcome {
  synced: boolean;
  status: SheetSyncStatus;
  syncedAt?: string;
  error?: string;
  remoteRows?: OutwardStockEntry[];
  issueNumberMap?: Record<string, string>;
}

function findMatchingRemoteOutward(
  entry: OutwardStockEntry,
  remoteRows: OutwardStockEntry[],
): OutwardStockEntry | undefined {
  const byIssue = remoteRows.find(
    (r) => String(r.issueNumber || '').trim().toLowerCase() === entry.issueNumber.trim().toLowerCase(),
  );
  if (byIssue) return byIssue;
  const reqKey = String(entry.requisitionNo || '').trim().toLowerCase();
  if (!reqKey) return undefined;
  return remoteRows.find(
    (r) =>
      String(r.requisitionNo || '').trim().toLowerCase() === reqKey &&
      String(r.projectId || '').trim() === entry.projectId &&
      String(r.itemId || '').trim() === entry.itemId &&
      String(r.variantId || '').trim() === String(entry.variantId || '').trim(),
  );
}

async function syncOutwardsToGas(params: {
  gasUrl: string;
  entries: OutwardStockEntry[];
  operator: { userId: string; userName: string; role: string; email?: string };
  mode: 'create' | 'action' | 'edit' | 'retry';
  createPayload?: Record<string, unknown>;
  actionPayload?: Record<string, unknown>;
  editPayload?: Record<string, unknown>;
}): Promise<OutwardSheetSyncOutcome> {
  const { gasUrl, entries, operator, mode, createPayload, actionPayload, editPayload } = params;
  if (!entries.length) {
    return { synced: true, status: 'synced', syncedAt: new Date().toISOString() };
  }
  if (!isValidStockGasUrl(gasUrl)) {
    return {
      synced: false,
      status: 'pending',
      error: 'Google Apps Script Web App URL is not configured or invalid. Saved in database; retry after configuring Settings.',
    };
  }

  try {
    await callStockGasAction<{ data?: { count?: number; inserted?: number; updated?: number } }>(
      gasUrl,
      'upsertOutwards',
      { entries },
      operator,
    );
    return { synced: true, status: 'synced', syncedAt: new Date().toISOString() };
  } catch (primaryErr) {
    const primaryMsg = (primaryErr as Error).message || 'Google Sheets sync failed.';
    if (!primaryMsg.toLowerCase().includes('unsupported')) {
      return { synced: false, status: 'failed', error: primaryMsg };
    }

    // Compatibility fallback for already-deployed Code.gs versions prior to upsertOutwards
    try {
      const pulledBefore = await fetchOutwardsFromGas(gasUrl, operator);
      const remoteBefore = pulledBefore.outwardsStock || [];

      if (mode === 'edit' && entries.length === 1 && editPayload) {
        try {
          await callStockGasAction(
            gasUrl,
            'updateOutward',
            { issueNumber: entries[0].issueNumber, data: editPayload },
            operator,
          );
          return { synced: true, status: 'synced', syncedAt: new Date().toISOString() };
        } catch (editErr) {
          const editMsg = (editErr as Error).message || 'Failed to sync outward edit.';
          if (editMsg.toLowerCase().includes('unsupported')) {
            return {
              synced: false,
              status: 'failed',
              error:
                'Saved in database. Redeploy the updated Code.gs Web App as a new version to sync outward edits to Google Sheets, then retry.',
            };
          }
          return { synced: false, status: 'failed', error: editMsg };
        }
      }

      if (mode === 'action' && entries.length === 1 && actionPayload) {
        const target = entries[0];
        const remoteMatch = findMatchingRemoteOutward(target, remoteBefore);
        if (remoteMatch) {
          await callStockGasAction(
            gasUrl,
            'outwardAction',
            { issueNumber: remoteMatch.issueNumber, data: actionPayload },
            operator,
          );
          return {
            synced: true,
            status: 'synced',
            syncedAt: new Date().toISOString(),
            issueNumberMap:
              remoteMatch.issueNumber !== target.issueNumber
                ? { [target.issueNumber]: remoteMatch.issueNumber }
                : undefined,
          };
        }
        return {
          synced: false,
          status: 'failed',
          error:
            `Record ${target.issueNumber} is not yet in the "Outwards Stock" Google Sheet. Retry Sync to push it once Apps Script is up to date.`,
        };
      }

      const missingEntries = entries.filter((e) => !findMatchingRemoteOutward(e, remoteBefore));
      const issueNumberMap: Record<string, string> = {};
      for (const e of entries) {
        const existingRemote = findMatchingRemoteOutward(e, remoteBefore);
        if (existingRemote && existingRemote.issueNumber !== e.issueNumber) {
          issueNumberMap[e.issueNumber] = existingRemote.issueNumber;
        }
      }

      if (missingEntries.length > 0) {
        if (mode === 'create' && createPayload && missingEntries.length === entries.length) {
          await callStockGasAction(
            gasUrl,
            'createOutward',
            { data: createPayload },
            operator,
          );
        } else {
          for (const entry of missingEntries) {
            if (entry.dispatchStatus === 'Cancelled' && entry.approvalStatus === 'Pending') {
              continue;
            }
            const canDirect =
              entry.dispatchStatus === 'Dispatched' &&
              (operator.role === 'Administrator' || operator.role === 'Approver');
            await callStockGasAction(
              gasUrl,
              'createOutward',
              {
                data: {
                  requisitionNo: entry.requisitionNo,
                  requisitionDate: entry.requisitionDate,
                  projectId: entry.projectId,
                  employeeId: entry.employeeId,
                  dispatchDate: entry.dispatchDate || entry.requisitionDate,
                  receivedDate: entry.receivedDate || '',
                  documentLink: entry.documentLink || '',
                  confirmDispatchNow: canDirect,
                  remarks: entry.remarks || '',
                  lines: [
                    {
                      issueNumber: entry.issueNumber,
                      itemId: entry.itemId,
                      variantId: entry.variantId || undefined,
                      variantSku: entry.variantSku || undefined,
                      requiredQuantity: entry.requiredQuantity,
                      issuedQuantity: entry.issuedQuantity,
                      remarks: entry.remarks || '',
                    },
                  ],
                },
              },
              operator,
            );
          }
        }
      }

      const pulledAfter = await fetchOutwardsFromGas(gasUrl, operator);
      const remoteAfter = pulledAfter.outwardsStock || [];

      for (const entry of entries) {
        const matched = findMatchingRemoteOutward(entry, remoteAfter);
        if (!matched) {
          return {
            synced: false,
            status: 'failed',
            error: `Google Sheets did not confirm row ${entry.issueNumber}. Retry Sync or redeploy Code.gs.`,
            remoteRows: remoteAfter,
          };
        }
        if (matched.issueNumber !== entry.issueNumber) {
          issueNumberMap[entry.issueNumber] = matched.issueNumber;
        }
        const remoteApproval = normalizeOutwardApprovalStatus(matched.approvalStatus);
        const remoteDispatch = normalizeOutwardDispatchStatus(matched.dispatchStatus);
        if (entry.approvalStatus !== remoteApproval || entry.dispatchStatus !== remoteDispatch) {
          const desiredAction =
            entry.approvalStatus === 'Rejected'
              ? 'reject'
              : entry.dispatchStatus === 'Dispatched'
                ? 'dispatch'
                : entry.dispatchStatus === 'Cancelled'
                  ? 'cancel'
                  : entry.approvalStatus === 'Approved'
                    ? 'approve'
                    : null;
          if (desiredAction) {
            await callStockGasAction(
              gasUrl,
              'outwardAction',
              {
                issueNumber: matched.issueNumber,
                data: {
                  action: desiredAction,
                  issuedQuantity: entry.issuedQuantity,
                  dispatchDate: entry.dispatchDate || undefined,
                  receivedDate: entry.receivedDate || undefined,
                  remarks: entry.remarks,
                },
              },
              operator,
            );
          }
        }
      }

      return {
        synced: true,
        status: 'synced',
        syncedAt: new Date().toISOString(),
        remoteRows: remoteAfter,
        issueNumberMap: Object.keys(issueNumberMap).length > 0 ? issueNumberMap : undefined,
      };
    } catch (fallbackErr) {
      return {
        synced: false,
        status: 'failed',
        error: (fallbackErr as Error).message || primaryMsg,
      };
    }
  }
}

function applyOutwardSyncOutcomeToDb(
  db: StockDatabase,
  targetIssueNumbers: string[],
  outcome: OutwardSheetSyncOutcome,
): OutwardStockEntry[] {
  const targets = new Set(targetIssueNumbers);
  const remap = outcome.issueNumberMap || {};
  const updated: OutwardStockEntry[] = [];

  for (const row of db.outwardsStock) {
    if (!targets.has(row.issueNumber)) continue;
    if (remap[row.issueNumber] && remap[row.issueNumber] !== row.issueNumber) {
      const oldIssue = row.issueNumber;
      const newIssue = remap[oldIssue];
      const collision = db.outwardsStock.some((o) => o !== row && o.issueNumber === newIssue);
      if (!collision) {
        row.issueNumber = newIssue;
        if (row.documentLink) {
          db.documents.forEach((doc) => {
            if (doc.relatedTransactionId && doc.relatedTransactionId.includes(oldIssue)) {
              doc.relatedTransactionId = doc.relatedTransactionId.replace(oldIssue, newIssue);
            }
          });
        }
      }
    }
    row.sheetSyncStatus = outcome.status;
    row.sheetSyncError = outcome.synced ? undefined : outcome.error;
    if (outcome.synced && outcome.syncedAt) {
      row.lastSyncedAt = outcome.syncedAt;
    }
    updated.push({ ...row });
  }
  return updated;
}

function enrichTransferRows(db: StockDatabase): InterProjectTransferEntry[] {
  const projectNameMap = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
  const itemMap = new Map(db.items.map((i) => [i.itemId, i]));
  const variantMap = new Map((db.variants || []).map((v) => [v.variantId, v]));
  const locNameMap = new Map((db.locations || []).map((l) => [l.locationId, l.locationName]));
  return (db.interProjectTransfers || []).map((row) => {
    const it = itemMap.get(row.itemId);
    const variant = row.variantId ? variantMap.get(row.variantId) : undefined;
    return {
      ...row,
      sourceProjectName: projectNameMap.get(row.sourceProjectId) || row.sourceProjectName,
      destinationProjectName:
        projectNameMap.get(row.destinationProjectId) || row.destinationProjectName,
      sourceLocationName:
        (row.sourceLocationId ? locNameMap.get(row.sourceLocationId) : undefined) ||
        row.sourceLocationName,
      destinationLocationName:
        (row.destinationLocationId ? locNameMap.get(row.destinationLocationId) : undefined) ||
        row.destinationLocationName,
      itemCode: it?.itemCode || row.itemCode,
      itemName: it?.itemName || row.itemName,
      categoryName: it?.categoryName || row.categoryName,
      unit: it?.unit || row.unit,
      variantSku: variant?.variantSku || row.variantSku,
      status: normalizeTransferStatus(row.status),
    };
  });
}

interface TransferSheetSyncOutcome {
  synced: boolean;
  status: SheetSyncStatus;
  syncedAt?: string;
  error?: string;
}

async function fetchTransfersFromGas(
  gasUrl: string,
  operator?: { userId: string; userName: string; role: string; email?: string },
): Promise<{
  interProjectTransfers: InterProjectTransferEntry[] | null;
  supported: boolean;
  warning?: string;
}> {
  const effectiveOp = operator || {
    userId: 'USR-001',
    userName: 'Magic Bus Server Sync',
    role: 'Administrator',
    email: 'sanju.kumar@magicbusindia.org',
  };
  try {
    const parsed = await callStockGasAction<{
      interProjectTransfers?: InterProjectTransferEntry[];
    }>(gasUrl, 'getInterProjectTransfers', {}, effectiveOp);
    if (Array.isArray(parsed.interProjectTransfers)) {
      return { interProjectTransfers: parsed.interProjectTransfers, supported: true };
    }
  } catch (err) {
    const msg = (err as Error).message || '';
    if (!msg.toLowerCase().includes('unsupported')) {
      throw err;
    }
  }
  const fullData = await fetchStockBootstrapFromGas(gasUrl, effectiveOp);
  if (Array.isArray(fullData.interProjectTransfers)) {
    return {
      interProjectTransfers: fullData.interProjectTransfers as InterProjectTransferEntry[],
      supported: true,
    };
  }
  return {
    interProjectTransfers: null,
    supported: false,
    warning:
      'Deployed Google Apps Script does not yet expose the "Inter-Project Transfers" tab. Redeploy the updated Code.gs as a new version to enable live sheet sync.',
  };
}

async function syncTransfersToGas(params: {
  gasUrl: string;
  entries: InterProjectTransferEntry[];
  operator: { userId: string; userName: string; role: string; email?: string };
}): Promise<TransferSheetSyncOutcome> {
  const { gasUrl, entries, operator } = params;
  if (!entries.length) {
    return { synced: true, status: 'synced', syncedAt: new Date().toISOString() };
  }
  if (!isValidStockGasUrl(gasUrl)) {
    return {
      synced: false,
      status: 'pending',
      error:
        'Google Apps Script Web App URL is not configured or invalid. Saved in database; retry after configuring Settings.',
    };
  }
  try {
    await callStockGasAction<{ data?: { count?: number; inserted?: number; updated?: number } }>(
      gasUrl,
      'upsertTransfers',
      { entries },
      operator,
    );
    return { synced: true, status: 'synced', syncedAt: new Date().toISOString() };
  } catch (err) {
    const msg = (err as Error).message || 'Google Sheets sync failed.';
    if (msg.toLowerCase().includes('unsupported')) {
      return {
        synced: false,
        status: 'failed',
        error:
          'Saved in database. Redeploy the updated Code.gs Web App as a new version to create and sync the "Inter-Project Transfers" tab, then click Retry Sync.',
      };
    }
    return { synced: false, status: 'failed', error: msg };
  }
}

function applyTransferSyncOutcomeToDb(
  db: StockDatabase,
  targetTransferNumbers: string[],
  outcome: TransferSheetSyncOutcome,
): InterProjectTransferEntry[] {
  const targets = new Set(targetTransferNumbers);
  const updated: InterProjectTransferEntry[] = [];
  for (const row of db.interProjectTransfers || []) {
    if (!targets.has(row.transferNumber)) continue;
    row.sheetSyncStatus = outcome.status;
    row.sheetSyncError = outcome.synced ? undefined : outcome.error;
    if (outcome.synced && outcome.syncedAt) {
      row.lastSyncedAt = outcome.syncedAt;
    }
    updated.push({ ...row });
  }
  return updated;
}

async function startServer() {
  ensureStorageDirectories();
  loadDatabase();
  let hasInitialSheetSync = false;
  const pendingEmployeeDeleteIds = new Set<string>();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));

  // Ensure Stock and Auth API responses are never cached by browsers or proxies
  app.use('/api', (req, res, next) => {
    const p = req.path || '';
    if (p !== '/health' && p !== '/config' && p !== '/apps-script-proxy') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  // Safe authentication status check (never exposes user emails or secrets)
  app.get('/api/auth/status', (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const creds = loadCredentials();
    const sessionCheck = authenticateSessionRequest(req, loadDatabase);
    res.json({
      ok: true,
      authenticated: sessionCheck.ok,
      needsInitialSetup: needsInitialAdminSetup(db, creds),
    });
  });

  // Passwordless User Permissions sheet login: password setup step is not needed
  app.post('/api/auth/setup', (_req: AuthedRequest, res) => {
    res.status(403).json({
      error:
        'Password setup is disabled. Authorised @magicbusindia.org users can sign in directly if listed as Active in the User Permissions sheet.',
      code: 'SETUP_DISABLED',
    });
  });

  // Direct official @magicbusindia.org email sign-in verified against "User Permissions" sheet
  // Checks email availability, Active status, assigned Location, Role, and Permission from datasheet.
  app.post('/api/auth/login', async (req: AuthedRequest, res: Response) => {
    try {
      const { email, rememberMe } = (req.body || {}) as {
        email?: string;
        rememberMe?: boolean;
      };
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail) {
        res.status(400).json({
          error: AUTH_ERROR_MESSAGES.INVALID_DOMAIN,
          code: 'EMAIL_REQUIRED',
        });
        return;
      }

      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const domainRateKey = `${clientIp}::domain`;
      const rateStatus = isRateLimitedLogin(domainRateKey);
      if (rateStatus.limited) {
        await runWithDbLock((db) => {
          appendAuditLog(db, {
            userId: 'SYSTEM',
            userName: cleanEmail,
            action: 'LOGIN_RATE_LIMITED',
            entityType: 'Security',
            entityId: cleanEmail,
            details: `Login temporarily locked (${rateStatus.retryAfterSeconds}s remaining)`,
          });
        }).catch(() => {});
        res.status(429).json({
          error: `Too many failed sign-in attempts. Please wait ${Math.ceil(rateStatus.retryAfterSeconds / 60)} minute(s) before trying again.`,
          code: 'RATE_LIMITED',
        });
        return;
      }

      if (!isAllowedStockEmail(cleanEmail)) {
        recordFailedLoginAttempt(domainRateKey);
        await runWithDbLock((db) => {
          appendAuditLog(db, {
            userId: 'UNKNOWN',
            userName: cleanEmail,
            action: 'LOGIN_DENIED_DOMAIN',
            entityType: 'Security',
            entityId: cleanEmail,
            details: 'Blocked sign-in attempt from unauthorized email domain',
          });
        }).catch(() => {});
        res.status(403).json({
          error: AUTH_ERROR_MESSAGES.INVALID_DOMAIN,
          code: 'DOMAIN_NOT_ALLOWED',
        });
        return;
      }

      clearFailedLoginAttempts(domainRateKey);
      const dbSnapshot = loadDatabase();
      const gasUrl = String(dbSnapshot.settings?.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();

      // When connected to Stock Register Apps Script, verify email, Status, Location, Role & Permission
      // live against the "User Permissions" sheet and mirror the latest row into local session DB.
      let sheetVerifiedUser: UserAccount | null = null;
      if (isValidStockGasUrl(gasUrl)) {
        const gasRes = await postGasDirectLogin(gasUrl, cleanEmail);
        if (!gasRes.ok) {
          const code = String(gasRes.code || 'USER_NOT_REGISTERED');
          const status = code === 'SHEET_UNAVAILABLE' ? 502 : 403;
          await runWithDbLock((db) => {
            appendAuditLog(db, {
              userId: 'UNKNOWN',
              userName: cleanEmail,
              action:
                code === 'ACCOUNT_INACTIVE'
                  ? 'LOGIN_DENIED_INACTIVE'
                  : code === 'LOCATION_REQUIRED'
                    ? 'LOGIN_DENIED_NO_LOCATION'
                    : 'LOGIN_DENIED_UNREGISTERED',
              entityType: 'UserPermissions',
              entityId: cleanEmail,
              details: String(gasRes.error || 'Denied by User Permissions sheet'),
            });
          }).catch(() => {});
          res.status(status).json({
            ok: false,
            code,
            error: String(gasRes.error || AUTH_ERROR_MESSAGES.NOT_AUTHORIZED),
          });
          return;
        }
        const gasSession = gasRes.session as { token?: string; expiresAt?: number } | undefined;
        if (gasSession?.token) {
          gasSessionTokenCache.set(`${gasUrl}::${cleanEmail}`, {
            token: String(gasSession.token),
            expiresAt:
              typeof gasSession.expiresAt === 'number'
                ? gasSession.expiresAt
                : Date.now() + 5 * 60 * 60 * 1000,
          });
        }
        if (gasRes.user && typeof gasRes.user === 'object') {
          sheetVerifiedUser = gasRes.user as UserAccount;
        }
      }

      const creds = loadCredentials();
      const outcome = await runWithDbLock((db) => {
        const now = new Date().toISOString();
        if (!Array.isArray(db.users)) db.users = [];

        let liveUser = db.users.find(
          (u) => u.email.trim().toLowerCase() === cleanEmail,
        );

        if (sheetVerifiedUser) {
          const roleNorm = normalizeUserRole(sheetVerifiedUser.role);
          const permNorm = normalizePermissionLevel(sheetVerifiedUser.permission, roleNorm);
          const syncedRow: UserAccount = {
            userId: String(sheetVerifiedUser.userId || liveUser?.userId || `USR-${Date.now()}`),
            userName: String(sheetVerifiedUser.userName || liveUser?.userName || formatStaffNameFromEmail(cleanEmail)),
            email: cleanEmail,
            role: roleNorm,
            department: String(sheetVerifiedUser.department || liveUser?.department || ''),
            location: String(sheetVerifiedUser.location || '').trim(),
            locationName: String((sheetVerifiedUser as { locationName?: string }).locationName || liveUser?.locationName || '').trim(),
            permission: permNorm,
            customModules: Array.isArray(sheetVerifiedUser.customModules)
              ? sheetVerifiedUser.customModules
              : [],
            modulePermissions: sheetVerifiedUser.modulePermissions
              ? normalizeModulePermissions(sheetVerifiedUser.modulePermissions as Record<string, unknown>)
              : liveUser?.modulePermissions,
            locationPermissions: (sheetVerifiedUser as { locationPermissions?: UserAccount['locationPermissions'] }).locationPermissions
              ? (sheetVerifiedUser as { locationPermissions?: UserAccount['locationPermissions'] }).locationPermissions
              : liveUser?.locationPermissions,
            activeStatus: sheetVerifiedUser.activeStatus === 'Inactive' ? 'Inactive' : 'Active',
            lastLoginTime: now,
          };
          if (liveUser) {
            Object.assign(liveUser, syncedRow);
          } else {
            db.users.push(syncedRow);
            liveUser = syncedRow;
          }
        }

        const merged = mergeActiveUserPermissions(db.users || [], cleanEmail);
        if (!liveUser) {
          appendAuditLog(db, {
            userId: 'UNKNOWN',
            userName: cleanEmail,
            action: 'LOGIN_DENIED_UNREGISTERED',
            entityType: 'UserPermissions',
            entityId: cleanEmail,
            details: 'Blocked sign-in attempt: email is not registered in User Permissions',
          });
          return {
            status: 'unregistered' as const,
          };
        }

        if (merged.activeRows.length === 0 || liveUser.activeStatus === 'Inactive') {
          appendAuditLog(db, {
            userId: liveUser.userId,
            userName: liveUser.userName,
            action: 'LOGIN_DENIED_INACTIVE',
            entityType: 'UserPermissions',
            entityId: liveUser.userId,
            details: 'Blocked sign-in attempt by Inactive user',
          });
          return {
            status: 'inactive' as const,
          };
        }

        const roleNorm = normalizeUserRole(liveUser.role);
        const permNorm = normalizePermissionLevel(liveUser.permission, liveUser.role);
        const assignedLoc = merged.combinedLocation;
        const scope = resolveUserLocationScope(
          { role: roleNorm, permission: permNorm, location: assignedLoc },
          db.locations || [],
        );
        if (!scope.hasValidLocation) {
          appendAuditLog(db, {
            userId: liveUser.userId,
            userName: liveUser.userName,
            action: 'LOGIN_DENIED_NO_LOCATION',
            entityType: 'UserPermissions',
            entityId: liveUser.userId,
            details: assignedLoc
              ? `Blocked sign-in attempt: assigned Location ID(s) invalid or inactive in Location Master (${assignedLoc})`
              : 'Blocked sign-in attempt: active user has no assigned Location ID',
          });
          return {
            status: 'no_location' as const,
          };
        }

        liveUser.lastLoginTime = now;
        liveUser.role = roleNorm;
        liveUser.permission = permNorm;
        liveUser.location = scope.isAllLocations ? ALL_LOCATIONS_VALUE : scope.locationIds.join(', ');

        appendAuditLog(db, {
          userId: liveUser.userId,
          userName: liveUser.userName,
          action: 'USER_LOGIN',
          entityType: 'UserPermissions',
          entityId: liveUser.userId,
          details: `Signed in via User Permissions sheet (${roleNorm} / ${permNorm} / ${liveUser.location})`,
        });

        return {
          status: 'ok' as const,
          user: {
            ...sanitizeUserForClient(liveUser, creds),
            location: liveUser.location,
            modulePermissions: merged.modulePermissions,
            locationPermissions: merged.locationPermissions,
          },
        };
      });

      if (outcome.status === 'unregistered') {
        res.status(403).json({
          error: AUTH_ERROR_MESSAGES.NOT_AUTHORIZED,
          code: 'USER_NOT_REGISTERED',
        });
        return;
      }

      if (outcome.status === 'inactive') {
        res.status(403).json({
          error: AUTH_ERROR_MESSAGES.INACTIVE,
          code: 'ACCOUNT_INACTIVE',
        });
        return;
      }

      if (outcome.status === 'no_location') {
        res.status(403).json({
          error: AUTH_ERROR_MESSAGES.LOCATION_REQUIRED,
          code: 'LOCATION_REQUIRED',
        });
        return;
      }

      const remember = Boolean(rememberMe);
      const ttlMs = remember ? REMEMBER_ME_SESSION_TTL_MS : STANDARD_SESSION_TTL_MS;
      const { token, record } = createPersistentSession(outcome.user.userId, remember);
      res.setHeader(
        'Set-Cookie',
        buildSessionCookieHeader(req, token, Math.floor(ttlMs / 1000)),
      );
      res.json({
        ok: true,
        user: outcome.user,
        session: { expiresAt: record.expiresAt },
      });
    } catch (err) {
      res.status(401).json({ error: (err as Error).message || 'Authentication failed.' });
    }
  });

  app.post('/api/auth/logout', async (req: AuthedRequest, res) => {
    const authCheck = authenticateSessionRequest(req, loadDatabase);
    const { token } = extractSessionToken(req);
    if (token) {
      revokeSessionByToken(token);
    }
    if (authCheck.ok) {
      await runWithDbLock((db) => {
        appendAuditLog(db, {
          userId: authCheck.sessionUser.userId,
          userName: authCheck.sessionUser.userName,
          action: 'USER_LOGOUT',
          entityType: 'UserAccount',
          entityId: authCheck.sessionUser.userId,
          details: 'Signed out',
        });
      }).catch(() => {});
    }
    res.setHeader('Set-Cookie', buildClearSessionCookieHeader(req));
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({
      ok: true,
      user: {
        userId: req.sessionUser!.userId,
        userName: req.sessionUser!.userName,
        email: req.sessionUser!.email,
        role: req.sessionUser!.role,
        department: req.sessionUser!.department,
        location: req.sessionUser!.location,
        locationName: req.sessionUser!.locationName || '',
        permission: req.sessionUser!.permission,
        customModules: req.sessionUser!.customModules,
        modulePermissions: req.sessionUser!.modulePermissions,
        locationPermissions: req.sessionUser!.locationPermissions,
        expiresAt: req.sessionUser!.expiresAt,
      },
    });
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { currentPassword, newPassword } = (req.body || {}) as {
        currentPassword?: string;
        newPassword?: string;
      };
      const pwCheck = validatePasswordStrength(String(newPassword || ''));
      if (!pwCheck.valid) {
        res.status(400).json({ error: pwCheck.error });
        return;
      }

      const dbSnapshot = loadDatabase();
      const liveUser = dbSnapshot.users.find((u) => u.userId === req.sessionUser!.userId);
      if (!liveUser) {
        res.status(401).json({ error: 'Authenticated account not found.' });
        return;
      }

      const creds = loadCredentials();
      const hasExisting = Boolean(creds.users?.[liveUser.userId]?.passwordHash);
      if (hasExisting && !verifyUserCredentials(liveUser, String(currentPassword || ''), creds)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }

      setUserPasswordHash(liveUser.userId, String(newPassword), req.sessionUser!.userName);
      revokeUserSessions(liveUser.userId, req.sessionUser!.tokenHash);
      await runWithDbLock((db) => {
        appendAuditLog(db, {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.userName,
          action: 'CHANGE_PASSWORD',
          entityType: 'UserAccount',
          entityId: liveUser.userId,
          details: 'Updated own account password',
        });
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Bootstrap entire database state (authenticated staff only; hydrates live Google Sheet once per session or on ?sync=1)
  app.get('/api/bootstrap', requireAuth, async (req: AuthedRequest, res) => {
    try {
      let db = loadDatabase();
      const forceSync = String(req.query.sync || '') === '1';
      const gasUrl = String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
      if ((!hasInitialSheetSync || forceSync) && isValidStockGasUrl(gasUrl)) {
        try {
          const remoteData = await fetchStockBootstrapFromGas(gasUrl, req.sessionUser!);
          db = await runWithDbLock((liveDb) => {
            const mergedInwards = Array.isArray(remoteData.inwardsStock)
              ? mergeInwardExtraFields(
                  remoteData.inwardsStock as InwardStockEntry[],
                  liveDb.inwardsStock,
                )
              : liveDb.inwardsStock;
            const remoteUsers = Array.isArray(remoteData.users)
              ? (remoteData.users as UserAccount[])
              : [];
            const mergedUsers = remoteUsers.length > 0 ? [...remoteUsers] : [...liveDb.users];
            if (remoteUsers.length > 0) {
              for (const localUser of liveDb.users) {
                const exists = mergedUsers.some(
                  (ru) =>
                    ru.userId === localUser.userId ||
                    ru.email.trim().toLowerCase() === localUser.email.trim().toLowerCase(),
                );
                if (!exists && isAllowedStockEmail(localUser.email)) {
                  mergedUsers.push(localUser);
                }
              }
            }
            const mergedOutwards = Array.isArray(remoteData.outwardsStock)
              ? mergeOutwardsFromSheet(
                  liveDb.outwardsStock,
                  remoteData.outwardsStock as OutwardStockEntry[],
                )
              : liveDb.outwardsStock;
            const mergedTransfers = Array.isArray(remoteData.interProjectTransfers)
              ? mergeTransfersFromSheet(
                  liveDb.interProjectTransfers || [],
                  remoteData.interProjectTransfers as InterProjectTransferEntry[],
                )
              : liveDb.interProjectTransfers || [];
            const mergedLocationsBase = mergeLocationsFromSheet(
              liveDb.locations || [],
              Array.isArray(remoteData.locations) ? (remoteData.locations as LocationMaster[]) : [],
            );
            const mergedOpening = Array.isArray(remoteData.openingStock)
              ? (remoteData.openingStock as OpeningStockEntry[])
              : liveDb.openingStock;
            const mergedLocations =
              mergedLocationsBase.length > 0
                ? mergedLocationsBase
                : deriveLocationsFromDatabase({
                    openingStock: mergedOpening,
                    inwardsStock: mergedInwards,
                    outwardsStock: mergedOutwards,
                    interProjectTransfers: mergedTransfers,
                  });
            const mergedEmployees = mergeEmployeesFromSheet(
              liveDb.employees || [],
              Array.isArray(remoteData.employees) ? (remoteData.employees as EmployeeMaster[]) : [],
              { pendingDeleteIds: Array.from(pendingEmployeeDeleteIds) },
            );
            const next = {
              ...liveDb,
              ...remoteData,
              locations: mergedLocations,
              employees: mergedEmployees,
              users: mergedUsers,
              inwardsStock: mergedInwards,
              outwardsStock: mergedOutwards,
              interProjectTransfers: mergedTransfers,
              settings: {
                ...liveDb.settings,
                ...(typeof remoteData.settings === 'object' && remoteData.settings
                  ? (remoteData.settings as Partial<typeof liveDb.settings>)
                  : {}),
                databaseFolderId: liveDb.settings.databaseFolderId || STOCK_DATABASE_FOLDER_ID,
                spreadsheetId: liveDb.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
                appsScriptWebAppUrl: gasUrl,
              },
            };
            Object.assign(liveDb, next);
            return liveDb;
          });
          hasInitialSheetSync = true;
        } catch {
          // Graceful fallback to local JSON if offline
          hasInitialSheetSync = true;
        }
      }
      const sanitized = sanitizeDatabaseForClient(db, loadCredentials());
      const scoped = scopeDatabaseForSession(sanitized, req.sessionUser!);
      const canSeeSummary = hasAnyGranularPermission(req.sessionUser!, [
        'stockSummary.view',
        'dashboard.view',
        'stockRegister.view',
      ]);
      res.json({
        ...scoped,
        stockSummary: canSeeSummary ? buildStockSummaryRows(scoped) : [],
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/instructions', requireAuth, (_req: AuthedRequest, res) => {
    try {
      const db = loadDatabase();
      res.json({ instructions: db.instructions || [] });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/schema', requireAuth, (_req: AuthedRequest, res) => {
    res.json({
      expectedSheets: STOCK_REGISTER_18_SHEETS,
      sheetCount: STOCK_REGISTER_18_SHEETS.length,
    });
  });

  app.get('/api/stock-summary', requireAuth, requireAnyGranularPermission(['stockSummary.view', 'dashboard.view', 'stockRegister.view']), (req: AuthedRequest, res) => {
    try {
      const dateFrom = String(req.query.dateFrom || '').trim();
      const dateTo = String(req.query.dateTo || '').trim();
      if (!isValidIsoDateOrEmpty(dateFrom) || !isValidIsoDateOrEmpty(dateTo)) {
        res.status(400).json({ error: 'dateFrom and dateTo must be valid YYYY-MM-DD dates.' });
        return;
      }
      const db = loadDatabase();
      const locScope = resolveScopedLocationQuery(
        req.sessionUser!,
        String(req.query.locationId || ''),
        db.locations || [],
      );
      if (!locScope.ok) {
        res.status(403).json({ error: locScope.error });
        return;
      }
      const scopedDb = scopeDatabaseForSession(db, req.sessionUser!);
      const stockSummary = buildStockSummaryRows(scopedDb, {
        projectId: String(req.query.projectId || '') || undefined,
        locationId: locScope.locationId,
        categoryName: String(req.query.categoryName || '') || undefined,
        itemId: String(req.query.itemId || '') || undefined,
        variantId: String(req.query.variantId || '') || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      res.json({ stockSummary });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/variant-stock', requireAuth, requireAnyGranularPermission(['stockRegister.view', 'stockSummary.view']), (req: AuthedRequest, res) => {
    try {
      const projectId = String(req.query.projectId || '').trim();
      const itemId = String(req.query.itemId || '').trim();
      const variantId = String(req.query.variantId || '').trim();
      const locationId = String(req.query.locationId || '').trim();
      const dateFrom = String(req.query.dateFrom || '').trim();
      const dateTo = String(req.query.dateTo || '').trim();
      if (!projectId || !itemId) {
        res.status(400).json({ error: 'projectId and itemId are required.' });
        return;
      }
      if (!isValidIsoDateOrEmpty(dateFrom) || !isValidIsoDateOrEmpty(dateTo)) {
        res.status(400).json({ error: 'dateFrom and dateTo must be valid YYYY-MM-DD dates.' });
        return;
      }
      const db = loadDatabase();
      const locScope = resolveScopedLocationQuery(req.sessionUser!, locationId, db.locations || []);
      if (!locScope.ok) {
        res.status(403).json({ error: locScope.error });
        return;
      }
      const scopedDb = scopeDatabaseForSession(db, req.sessionUser!);
      const balance = calculateProjectItemStock(
        projectId,
        itemId,
        scopedDb.openingStock,
        scopedDb.inwardsStock,
        scopedDb.outwardsStock,
        dateFrom || undefined,
        dateTo || undefined,
        variantId,
        scopedDb.interProjectTransfers || [],
      );
      if (locScope.locationId) {
        const locBalance = calculateProjectLocationItemStock({
          projectId,
          locationIdOrName: locScope.locationId,
          itemId,
          variantId,
          openingStock: scopedDb.openingStock,
          inwardsStock: scopedDb.inwardsStock,
          outwardsStock: scopedDb.outwardsStock,
          interProjectTransfers: scopedDb.interProjectTransfers || [],
          locations: scopedDb.locations || [],
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        });
        res.json({
          ok: true,
          projectId,
          locationId: locBalance.location.locationId || locScope.locationId,
          locationName: locBalance.location.locationName,
          itemId,
          variantId,
          ...locBalance,
          overallProjectStock: balance.closingStock,
        });
        return;
      }
      res.json({ ok: true, projectId, itemId, variantId, ...balance });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/location-stock', requireAuth, requireAnyGranularPermission(['locationWiseReport.view', 'stockSummary.view', 'reports.view']), (req: AuthedRequest, res) => {
    try {
      const dateFrom = String(req.query.dateFrom || '').trim();
      const dateTo = String(req.query.dateTo || '').trim();
      if (!isValidIsoDateOrEmpty(dateFrom) || !isValidIsoDateOrEmpty(dateTo)) {
        res.status(400).json({ error: 'dateFrom and dateTo must be valid YYYY-MM-DD dates.' });
        return;
      }
      const projectId = String(req.query.projectId || '').trim();
      const requestedLocationId = String(req.query.locationId || '').trim();
      const itemId = String(req.query.itemId || '').trim();
      const variantId = String(req.query.variantId || '').trim();
      const mode = String(req.query.mode || '').trim().toLowerCase();
      const db = loadDatabase();
      const locScope = resolveScopedLocationQuery(
        req.sessionUser!,
        requestedLocationId,
        db.locations || [],
      );
      if (!locScope.ok) {
        res.status(403).json({ error: locScope.error });
        return;
      }
      const locationId = locScope.locationId || '';

      const scopedDb = scopeDatabaseForSession(db, req.sessionUser!);
      if (projectId && itemId && locationId && mode !== 'ledger') {
        const locBal = calculateProjectLocationItemStock({
          projectId,
          locationIdOrName: locationId,
          itemId,
          variantId: req.query.variantId !== undefined ? variantId : undefined,
          openingStock: scopedDb.openingStock,
          inwardsStock: scopedDb.inwardsStock,
          outwardsStock: scopedDb.outwardsStock,
          interProjectTransfers: scopedDb.interProjectTransfers || [],
          locations: scopedDb.locations || [],
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        });
        const overall = calculateProjectItemStock(
          projectId,
          itemId,
          scopedDb.openingStock,
          scopedDb.inwardsStock,
          scopedDb.outwardsStock,
          dateFrom || undefined,
          dateTo || undefined,
          req.query.variantId !== undefined ? variantId : undefined,
          scopedDb.interProjectTransfers || [],
        );
        res.json({
          ok: true,
          projectId,
          locationId: locBal.location.locationId || locationId,
          locationName: locBal.location.locationName,
          itemId,
          variantId,
          ...locBal,
          overallProjectStock: overall.closingStock,
        });
        return;
      }

      const rawStatus = String(req.query.stockStatus || '').trim();
      const stockStatus: LocationStockFilter['stockStatus'] =
        rawStatus === 'Healthy' || rawStatus === 'Low Stock' || rawStatus === 'Out of Stock'
          ? rawStatus
          : undefined;
      const rows = buildProjectLocationItemStockLedger(scopedDb, {
        financialYear: String(req.query.financialYear || '').trim() || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        projectId: projectId || undefined,
        projectName: String(req.query.projectName || '').trim() || undefined,
        projectIdQuery: String(req.query.projectIdQuery || '').trim() || undefined,
        locationId: locationId || undefined,
        categoryName: String(req.query.categoryName || '').trim() || undefined,
        itemId: itemId || undefined,
        itemName: String(req.query.itemName || '').trim() || undefined,
        itemCode: String(req.query.itemCode || '').trim() || undefined,
        variantId: variantId || undefined,
        variantSku: String(req.query.variantSku || '').trim() || undefined,
        stockStatus,
        search: String(req.query.search || '').trim() || undefined,
      });
      res.json({
        ok: true,
        rows,
        summaryCards: buildLocationStockSummaryCards(rows),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/stock-ledger', requireAuth, requireAnyGranularPermission(['stockRegister.view', 'transactionHistory.view', 'reports.view']), (req: AuthedRequest, res) => {
    try {
      const dateFrom = String(req.query.dateFrom || '').trim();
      const dateTo = String(req.query.dateTo || '').trim();
      if (!isValidIsoDateOrEmpty(dateFrom) || !isValidIsoDateOrEmpty(dateTo)) {
        res.status(400).json({ error: 'dateFrom and dateTo must be valid YYYY-MM-DD dates.' });
        return;
      }
      const db = loadDatabase();
      const locScope = resolveScopedLocationQuery(
        req.sessionUser!,
        String(req.query.locationId || ''),
        db.locations || [],
      );
      if (!locScope.ok) {
        res.status(403).json({ error: locScope.error });
        return;
      }
      const scopedDb = scopeDatabaseForSession(db, req.sessionUser!);
      const ledger = buildProjectItemStockLedger(scopedDb, {
        projectId: String(req.query.projectId || '') || undefined,
        locationId: locScope.locationId,
        categoryName: String(req.query.categoryName || '') || undefined,
        itemId: String(req.query.itemId || '') || undefined,
        variantId: String(req.query.variantId || '') || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      res.json({ ledger });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/reports', requireAuth, (req: AuthedRequest, res) => {
    try {
      const dateFrom = String(req.query.dateFrom || '').trim();
      const dateTo = String(req.query.dateTo || '').trim();
      if (!isValidIsoDateOrEmpty(dateFrom) || !isValidIsoDateOrEmpty(dateTo)) {
        res.status(400).json({ error: 'dateFrom and dateTo must be valid YYYY-MM-DD dates.' });
        return;
      }
      const db = loadDatabase();
      const reportType = String(req.query.reportType || 'category-stock');
      const wantsExport =
        String(req.query.export || '') === '1' ||
        String(req.query.format || '').trim().length > 0;
      if (wantsExport && !hasGranularPermission(req.sessionUser!, 'reports.export')) {
        res.status(403).json({
          error: 'Access denied. Reports Export permission is required.',
          code: 'FORBIDDEN',
        });
        return;
      }
      if (!canUserAccessReportType(req.sessionUser!, reportType)) {
        res.status(403).json({
          error: `Access denied. You do not have permission to view "${reportType}".`,
          code: 'FORBIDDEN',
        });
        return;
      }
      const locScope = resolveScopedLocationQuery(
        req.sessionUser!,
        String(req.query.locationId || ''),
        db.locations || [],
      );
      if (!locScope.ok) {
        res.status(403).json({ error: locScope.error });
        return;
      }
      const scopedDb = scopeDatabaseForSession(db, req.sessionUser!);
      const locationId = locScope.locationId;
      if (reportType === 'location-stock') {
        const rawStatus = String(req.query.stockStatus || '').trim();
        const stockStatus: LocationStockFilter['stockStatus'] =
          rawStatus === 'Healthy' || rawStatus === 'Low Stock' || rawStatus === 'Out of Stock'
            ? rawStatus
            : undefined;
        const rows = buildProjectLocationItemStockLedger(scopedDb, {
          financialYear: String(req.query.financialYear || '').trim() || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          projectId: String(req.query.projectId || '').trim() || undefined,
          projectName: String(req.query.projectName || '').trim() || undefined,
          projectIdQuery: String(req.query.projectIdQuery || '').trim() || undefined,
          locationId,
          categoryName: String(req.query.categoryName || '').trim() || undefined,
          itemId: String(req.query.itemId || '').trim() || undefined,
          itemName: String(req.query.itemName || '').trim() || undefined,
          itemCode: String(req.query.itemCode || '').trim() || undefined,
          variantId: String(req.query.variantId || '').trim() || undefined,
          variantSku: String(req.query.variantSku || '').trim() || undefined,
          stockStatus,
          search: String(req.query.search || '').trim() || undefined,
        });
        res.json({
          report: {
            title: 'location-stock',
            rows,
            summaryCards: buildLocationStockSummaryCards(rows),
          },
        });
        return;
      }
      const filter = {
        projectId: String(req.query.projectId || '') || undefined,
        locationId,
        categoryName: String(req.query.categoryName || '') || undefined,
        itemId: String(req.query.itemId || '') || undefined,
        variantId: String(req.query.variantId || '') || undefined,
        brand: String(req.query.brand || '') || undefined,
        size: String(req.query.size || '') || undefined,
        color: String(req.query.color || '') || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      };
      const transferFilter = {
        projectId: filter.projectId,
        sourceProjectId: String(req.query.sourceProjectId || '') || undefined,
        destinationProjectId: String(req.query.destinationProjectId || '') || undefined,
        locationId,
        sourceLocationId: String(req.query.sourceLocationId || '').trim() || undefined,
        destinationLocationId: String(req.query.destinationLocationId || '').trim() || undefined,
        locations: db.locations || [],
        categoryName: filter.categoryName,
        itemId: filter.itemId,
        variantId: filter.variantId,
        status: String(req.query.status || '') || undefined,
        dateFrom: filter.dateFrom,
        dateTo: filter.dateTo,
      };
      const transfers = enrichTransferRows(scopedDb);
      const projectNameById = new Map(scopedDb.projects.map((p) => [p.projectId, p.projectName]));
      let rows: unknown[] = [];
      if (reportType === 'category-stock') rows = buildCategoryStockSummary(scopedDb, filter);
      else if (reportType === 'item-stock') rows = buildItemStockSummary(scopedDb, filter);
      else if (reportType === 'item-size-stock') rows = buildItemSizeStockSummary(scopedDb, filter);
      else if (reportType === 'brand-stock') rows = buildBrandStockSummary(scopedDb, filter);
      else if (reportType === 'color-stock') rows = buildColorStockSummary(scopedDb, filter);
      else if (reportType === 'size-distribution') rows = buildSizeDistributionSummary(scopedDb, filter);
      else if (reportType === 'low-stock-variant') {
        rows = buildProjectItemStockLedger(scopedDb, filter).filter((r) => r.status !== 'Healthy');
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
        rows = buildProjectItemStockLedger(scopedDb, filter);
      }
      res.json({ report: { title: reportType, rows } });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/stock-summary/refresh',
    requireAuth,
    requireAnyGranularPermission(['stockSummary.view', 'opening.add', 'opening.edit', 'inwards.add', 'inwards.edit', 'outwards.add', 'outwards.edit', 'transfers.add', 'transfers.edit']),
    async (_req: AuthedRequest, res) => {
      try {
        const stockSummary = await runWithDbLock((db) => {
          const next = buildStockSummaryRows(db);
          db.stockSummary = next;
          return next;
        });
        res.json({ stockSummary });
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    },
  );

  // Serve stored document PDFs safely (authenticated Stock staff only)
  app.get('/api/documents/file/:encodedPath', requireAuth, requireGranularPermission('documents.view'), (req: AuthedRequest, res) => {
    let decoded = '';
    try {
      decoded = decodeURIComponent(req.params.encodedPath);
    } catch {
      res.status(400).json({ error: 'Invalid document path encoding.' });
      return;
    }
    const fullPath = resolveStoredDocumentPath(decoded);
    if (!fullPath) {
      res.status(404).json({ error: 'Document file not found.' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(fullPath);
  });

  // Master Data: Items
  app.post(
    '/api/masters/items',
    requireAuth,
    requireGranularPermission('items.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = req.body as Partial<ItemMaster>;
        if (!body.itemCode?.trim() || !body.itemName?.trim()) {
          res.status(400).json({ error: 'Item Code and Item Name are required.' });
          return;
        }
        const saved = await runWithDbLock( (db) => {
          const dup = db.items.find(
            (i) => i.itemCode.trim().toLowerCase() === body.itemCode!.trim().toLowerCase(),
          );
          if (dup) {
            throw new Error(`Duplicate Item Code "${body.itemCode}" already exists.`);
          }
          const cat = db.categories.find((c) => c.categoryId === body.categoryId);
          const item: ItemMaster = {
            itemId: generateMasterCode('ITM', db.items.map((i) => i.itemId)),
            itemCode: body.itemCode!.trim(),
            itemName: body.itemName!.trim(),
            categoryId: cat?.categoryId || body.categoryId || 'CAT-0001',
            categoryName: cat?.categoryName || body.categoryName || 'General',
            unit: body.unit || 'Nos',
            minStockLevel: Number(body.minStockLevel) || 0,
            reorderLevel: Number(body.reorderLevel) || 0,
            defaultRate: Number(body.defaultRate) || 0,
            activeStatus: body.activeStatus || 'Active',
            remarks: body.remarks || '',
            variantTracking: body.variantTracking === 'Yes' ? 'Yes' : 'No',
          };
          db.items.push(item);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'CREATE_ITEM',
            entityType: 'ItemMaster',
            entityId: item.itemId,
            details: `Added ${item.itemCode} (${item.itemName}, Variants: ${item.variantTracking})`,
          });
          return item;
        });
        res.json(saved);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  // Admin Historical Variant Migration Tool (explicitly assign Variant or LEGACY-UNSPECIFIED without auto-guessing)
  app.post(
    '/api/migration/assign-variant',
    requireAuth,
    requireGranularPermission('variants.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as {
          recordType?: 'OpeningStock' | 'InwardsStock' | 'OutwardsStock';
          recordId?: string;
          variantId?: string;
          auditReason?: string;
        };
        const recordType = body.recordType;
        const recordId = String(body.recordId || '').trim();
        const targetVariantId = String(body.variantId || '').trim();
        if (
          !recordType ||
          !['OpeningStock', 'InwardsStock', 'OutwardsStock'].includes(recordType) ||
          !recordId ||
          !targetVariantId
        ) {
          res.status(400).json({
            error: 'recordType (OpeningStock, InwardsStock, OutwardsStock), recordId, and variantId are required.',
          });
          return;
        }

        const result = await runWithDbLock((db) => {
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
            throw new Error(`${recordType} record "${recordId}" not found.`);
          }

          let nextVariantId = LEGACY_UNSPECIFIED_VARIANT_ID;
          let nextVariantSku = LEGACY_UNSPECIFIED_VARIANT_SKU;
          if (targetVariantId !== LEGACY_UNSPECIFIED_VARIANT_ID) {
            const matched = db.variants.find((v) => v.variantId === targetVariantId);
            if (!matched) {
              throw new Error(`Variant "${targetVariantId}" not found in Variant Master.`);
            }
            if (matched.itemId !== targetRecord.itemId) {
              throw new Error(
                `Variant "${matched.variantSku}" belongs to "${matched.itemName}", not "${targetRecord.itemName}".`,
              );
            }
            nextVariantId = matched.variantId;
            nextVariantSku = matched.variantSku;
          }

          const prevVariant = targetRecord.variantId || '(Unassigned)';
          targetRecord.variantId = nextVariantId;
          targetRecord.variantSku = nextVariantSku;
          targetRecord.modifiedBy = req.sessionUser!.userName;
          targetRecord.modificationTime = new Date().toISOString();
          db.stockSummary = buildStockSummaryRows(db);

          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'MIGRATE_HISTORICAL_VARIANT',
            entityType: recordType,
            entityId: recordId,
            details: `Assigned variant ${prevVariant} -> ${nextVariantSku} (${nextVariantId}). Reason: ${body.auditReason || 'Historical variant migration'}`,
          });
          return {
            ok: true,
            recordType,
            recordId,
            variantId: nextVariantId,
            variantSku: nextVariantSku,
          };
        });

        res.json(result);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/masters/items/:itemId',
    requireAuth,
    requireGranularPermission('items.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const { itemId } = req.params;
        const body = req.body as Partial<ItemMaster>;
        const updated = await runWithDbLock( (db) => {
          const idx = db.items.findIndex((i) => i.itemId === itemId);
          if (idx === -1) throw new Error('Item not found.');
          if (body.itemCode) {
            const dup = db.items.find(
              (i) =>
                i.itemId !== itemId &&
                i.itemCode.trim().toLowerCase() === body.itemCode!.trim().toLowerCase(),
            );
            if (dup) throw new Error(`Duplicate Item Code "${body.itemCode}".`);
          }
          const cat = body.categoryId
            ? db.categories.find((c) => c.categoryId === body.categoryId)
            : undefined;
          db.items[idx] = {
            ...db.items[idx],
            ...body,
            variantTracking:
              body.variantTracking !== undefined
                ? body.variantTracking === 'Yes'
                  ? 'Yes'
                  : 'No'
                : db.items[idx].variantTracking || 'No',
            categoryName: cat?.categoryName || body.categoryName || db.items[idx].categoryName,
          };
          (db.variants || []).forEach((v) => {
            if (v.itemId === itemId) {
              v.itemCode = db.items[idx].itemCode;
              v.itemName = db.items[idx].itemName;
            }
          });
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'UPDATE_ITEM',
            entityType: 'ItemMaster',
            entityId: itemId,
            details: `Updated ${db.items[idx].itemCode} (${db.items[idx].activeStatus}, Variants: ${db.items[idx].variantTracking})`,
          });
          return db.items[idx];
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  // Master Data: Variant Master
  app.get('/api/masters/variants', requireAuth, requireGranularPermission('variants.view'), (req: AuthedRequest, res) => {
    try {
      const db = loadDatabase();
      const itemId = String(req.query.itemId || '').trim();
      const activeOnly = String(req.query.activeOnly || '').toLowerCase() === 'true';
      const variants = (db.variants || []).filter((v) => {
        if (itemId && v.itemId !== itemId) return false;
        if (activeOnly && v.activeStatus !== 'Active') return false;
        return true;
      });
      res.json({ variants });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/masters/variants',
    requireAuth,
    requireGranularPermission('variants.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = req.body as Partial<VariantMaster>;
        if (!body.itemId?.trim()) {
          res.status(400).json({ error: 'Item ID is required.' });
          return;
        }
        const saved = await runWithDbLock((db) => {
          db.variants = db.variants || [];
          const item = db.items.find((i) => i.itemId === body.itemId!.trim());
          if (!item) throw new Error(`Item "${body.itemId}" not found in Item Master.`);

          const brand = String(body.brand || '').trim();
          const size = String(body.size || '').trim();
          const color = String(body.color || '').trim();
          const sleeveType = String(body.sleeveType || '').trim();
          const modelSpec = String(body.modelSpec || '').trim();
          const activeStatus = body.activeStatus === 'Inactive' ? 'Inactive' : 'Active';
          const variantSku =
            String(body.variantSku || '').trim() ||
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
          if (!check.valid) {
            throw new Error(check.reason || 'Invalid variant data.');
          }

          const variant: VariantMaster = {
            variantId: generateMasterCode(
              'VAR',
              db.variants.map((v) => v.variantId),
              4,
            ),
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
            remarks: String(body.remarks || '').trim(),
            createdBy: req.sessionUser!.userName,
            createdDate: new Date().toISOString().slice(0, 10),
          };
          db.variants.push(variant);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'CREATE_VARIANT',
            entityType: 'VariantMaster',
            entityId: variant.variantId,
            details: `Added variant ${variant.variantSku} for ${item.itemName}`,
          });
          return variant;
        });
        res.json(saved);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/masters/variants/:variantId',
    requireAuth,
    requireGranularPermission('variants.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const { variantId } = req.params;
        const body = req.body as Partial<VariantMaster>;
        const updated = await runWithDbLock((db) => {
          db.variants = db.variants || [];
          const idx = db.variants.findIndex((v) => v.variantId === variantId);
          if (idx === -1) throw new Error('Variant not found.');
          const cur = db.variants[idx];
          const item = db.items.find((i) => i.itemId === (body.itemId || cur.itemId));
          if (!item) throw new Error('Linked item not found.');

          const next: VariantMaster = {
            ...cur,
            itemId: item.itemId,
            itemCode: item.itemCode,
            itemName: item.itemName,
            variantSku:
              body.variantSku !== undefined ? String(body.variantSku).trim() : cur.variantSku,
            brand: body.brand !== undefined ? String(body.brand).trim() : cur.brand,
            size: body.size !== undefined ? String(body.size).trim() : cur.size,
            color: body.color !== undefined ? String(body.color).trim() : cur.color,
            sleeveType:
              body.sleeveType !== undefined ? String(body.sleeveType).trim() : cur.sleeveType,
            modelSpec:
              body.modelSpec !== undefined ? String(body.modelSpec).trim() : cur.modelSpec,
            activeStatus:
              body.activeStatus !== undefined
                ? body.activeStatus === 'Inactive'
                  ? 'Inactive'
                  : 'Active'
                : cur.activeStatus,
            remarks: body.remarks !== undefined ? String(body.remarks).trim() : cur.remarks,
          };

          const check = validateVariantCandidate({
            candidate: next,
            existingVariants: db.variants,
            excludeVariantId: variantId,
          });
          if (!check.valid) throw new Error(check.reason || 'Invalid variant update.');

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
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'UPDATE_VARIANT',
            entityType: 'VariantMaster',
            entityId: variantId,
            details: `Updated variant ${next.variantSku} (${next.activeStatus})`,
          });
          return next;
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  // Master Data: Projects (single + bulk Excel import from Funder List.xlsx)
  app.post(
    '/api/masters/projects',
    requireAuth,
    requireGranularPermission('projects.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = req.body as Partial<ProjectMaster>;
        if (!body.projectId?.trim() || !body.projectName?.trim()) {
          res.status(400).json({ error: 'Project ID and Project Name are required.' });
          return;
        }
        const saved = await runWithDbLock( (db) => {
          const exists = db.projects.find(
            (p) => p.projectId.toLowerCase() === body.projectId!.trim().toLowerCase(),
          );
          if (exists) throw new Error(`Project ID "${body.projectId}" already exists.`);
          const project: ProjectMaster = {
            projectId: body.projectId!.trim(),
            projectName: body.projectName!.trim(),
            funderCode: body.funderCode || '',
            funderName: body.funderName || '',
            sof: body.sof || '',
            location: body.location || '',
            projectedStartDate: body.projectedStartDate || '',
            projectedEndDate: body.projectedEndDate || '',
            department: body.department || '',
            center: body.center || '',
            outreachTarget: Number(body.outreachTarget) || 0,
            totalApprovedBudget: Number(body.totalApprovedBudget) || 0,
            currency: body.currency || 'INR',
            activeStatus: body.activeStatus || 'Active',
            remarks: body.remarks || '',
          };
          db.projects.push(project);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'CREATE_PROJECT',
            entityType: 'ProjectMaster',
            entityId: project.projectId,
            details: `Added project ${project.projectName}`,
          });
          return project;
        });
        res.json(saved);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/masters/projects/:projectId',
    requireAuth,
    requireGranularPermission('projects.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const { projectId } = req.params;
        const body = req.body as Partial<ProjectMaster>;
        const updated = await runWithDbLock( (db) => {
          const idx = db.projects.findIndex((p) => p.projectId === projectId);
          if (idx === -1) throw new Error('Project not found.');
          db.projects[idx] = {
            ...db.projects[idx],
            ...body,
            projectName:
              body.projectName !== undefined
                ? String(body.projectName).trim() || db.projects[idx].projectName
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
          (db.interProjectTransfers || []).forEach((tr) => {
            if (tr.sourceProjectId === projectId) tr.sourceProjectName = nextProjectName;
            if (tr.destinationProjectId === projectId) tr.destinationProjectName = nextProjectName;
          });
          db.documents.forEach((d) => {
            if (d.projectId === projectId) d.projectName = nextProjectName;
          });
          db.stockSummary = buildStockSummaryRows(db);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'UPDATE_PROJECT',
            entityType: 'ProjectMaster',
            entityId: projectId,
            details: `Updated project ${nextProjectName} (${db.projects[idx].activeStatus})`,
          });
          return db.projects[idx];
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/masters/projects/import',
    requireAuth,
    requireGranularPermission('projects.add'),
    async (req: AuthedRequest, res) => {
      try {
        const { rows } = req.body as { rows: Partial<ProjectMaster>[] };
        if (!Array.isArray(rows) || rows.length === 0) {
          res.status(400).json({ error: 'No project rows provided.' });
          return;
        }
        const summary = await runWithDbLock( (db) => {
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
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'IMPORT_PROJECTS_EXCEL',
            entityType: 'ProjectMaster',
            entityId: 'BULK',
            details: `Imported projects from Excel: ${added} added, ${updated} updated.`,
          });
          return { added, updated };
        });
        res.json(summary);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  // Categories, Units, Employees
  app.post(
    '/api/masters/categories',
    requireAuth,
    requireGranularPermission('categories.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = req.body as Partial<CategoryMaster>;
        if (!body.categoryName?.trim()) {
          res.status(400).json({ error: 'Category Name is required.' });
          return;
        }
        const saved = await runWithDbLock( (db) => {
          const cat: CategoryMaster = {
            categoryId: generateMasterCode('CAT', db.categories.map((c) => c.categoryId)),
            categoryName: body.categoryName!.trim(),
            description: body.description || '',
            activeStatus: body.activeStatus || 'Active',
          };
          db.categories.push(cat);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'CREATE_CATEGORY',
            entityType: 'CategoryMaster',
            entityId: cat.categoryId,
            details: `Added category ${cat.categoryName}`,
          });
          return cat;
        });
        res.json(saved);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/masters/units',
    requireAuth,
    requireGranularPermission('units.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = req.body as Partial<UnitMaster>;
        if (!body.unitCode?.trim() || !body.unitName?.trim()) {
          res.status(400).json({ error: 'Unit Code and Unit Name are required.' });
          return;
        }
        const saved = await runWithDbLock( (db) => {
          const dup = db.units.find(
            (u) => u.unitCode.toLowerCase() === body.unitCode!.trim().toLowerCase(),
          );
          if (dup) throw new Error(`Unit Code "${body.unitCode}" already exists.`);
          const unit: UnitMaster = {
            unitCode: body.unitCode!.trim(),
            unitName: body.unitName!.trim(),
            description: body.description || '',
            activeStatus: body.activeStatus || 'Active',
          };
          db.units.push(unit);
          return unit;
        });
        res.json(saved);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/masters/employees',
    requireAuth,
    requireGranularPermission('employees.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as Partial<EmployeeMaster>;
        const operator = req.sessionUser!;
        const { saved, gasUrl } = await runWithDbLock((db) => {
          db.employees = Array.isArray(db.employees) ? db.employees : [];
          const check = validateEmployeeCandidate({
            candidate: body,
            existingEmployees: db.employees,
          });
          if (!check.valid) {
            throw createHttpError(check.reason || 'Invalid employee details.', check.statusCode || 400);
          }
          const emp: EmployeeMaster = {
            employeeId: normalizeEmployeeId(body.employeeId),
            employeeName: normalizeEmployeeName(body.employeeName),
            designation: String(body.designation || '').trim(),
            department: String(body.department || '').trim(),
            location: String(body.location || '').trim(),
            contact: String(body.contact || '').trim(),
            activeStatus: body.activeStatus === 'Inactive' ? 'Inactive' : 'Active',
            remarks: String(body.remarks || '').trim(),
          };
          db.employees.push(emp);
          pendingEmployeeDeleteIds.delete(emp.employeeId.toLowerCase());
          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'CREATE_EMPLOYEE',
            entityType: 'EmployeeMaster',
            entityId: emp.employeeId,
            details: `Added employee ${emp.employeeName}`,
          });
          return {
            saved: { ...emp },
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
          };
        });
        let sheetSynced = false;
        let syncStatus: SheetSyncStatus = 'pending';
        let syncError: string | undefined;
        if (isValidStockGasUrl(gasUrl)) {
          try {
            await callStockGasAction(gasUrl, 'createEmployee', { data: saved }, operator);
            sheetSynced = true;
            syncStatus = 'synced';
          } catch (syncErr) {
            syncStatus = 'failed';
            syncError = (syncErr as Error).message || 'Unable to sync to Employee Master sheet.';
          }
        }
        res.status(201).json({
          ...saved,
          sheetSynced,
          syncStatus,
          syncError,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/masters/employees/:employeeId',
    requireAuth,
    requireGranularPermission('employees.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const employeeId = decodeURIComponent(req.params.employeeId || '').trim();
        const body = (req.body || {}) as Partial<EmployeeMaster>;
        const operator = req.sessionUser!;
        const { updated, gasUrl } = await runWithDbLock((db) => {
          db.employees = Array.isArray(db.employees) ? db.employees : [];
          const targetKey = normalizeEmployeeId(employeeId).toLowerCase();
          const idx = db.employees.findIndex(
            (e) => normalizeEmployeeId(e.employeeId).toLowerCase() === targetKey,
          );
          if (idx === -1) throw createHttpError('Employee not found.', 404);
          const cur = db.employees[idx];
          const nextName =
            body.employeeName !== undefined
              ? normalizeEmployeeName(body.employeeName)
              : cur.employeeName;
          const check = validateEmployeeCandidate({
            candidate: { ...cur, ...body, employeeId: cur.employeeId, employeeName: nextName },
            existingEmployees: db.employees,
            excludeEmployeeId: cur.employeeId,
          });
          if (!check.valid) {
            throw createHttpError(check.reason || 'Invalid employee update.', check.statusCode || 400);
          }
          const prevName = cur.employeeName;
          const next: EmployeeMaster = {
            employeeId: cur.employeeId,
            employeeName: nextName,
            designation:
              body.designation !== undefined ? String(body.designation).trim() : cur.designation || '',
            department:
              body.department !== undefined ? String(body.department).trim() : cur.department || '',
            location:
              body.location !== undefined ? String(body.location).trim() : cur.location || '',
            contact: body.contact !== undefined ? String(body.contact).trim() : cur.contact || '',
            activeStatus:
              body.activeStatus === 'Inactive'
                ? 'Inactive'
                : body.activeStatus === 'Active'
                  ? 'Active'
                  : cur.activeStatus || 'Active',
            remarks: body.remarks !== undefined ? String(body.remarks).trim() : cur.remarks || '',
          };
          db.employees[idx] = next;
          if (next.employeeName !== prevName) {
            db.outwardsStock.forEach((row) => {
              if (normalizeEmployeeId(row.employeeId).toLowerCase() === targetKey) {
                row.employeeName = next.employeeName;
              }
            });
          }
          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'UPDATE_EMPLOYEE',
            entityType: 'EmployeeMaster',
            entityId: next.employeeId,
            details: `Updated employee ${next.employeeName}`,
          });
          return {
            updated: { ...next },
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
          };
        });
        let sheetSynced = false;
        let syncStatus: SheetSyncStatus = 'pending';
        let syncError: string | undefined;
        if (isValidStockGasUrl(gasUrl)) {
          try {
            await callStockGasAction(
              gasUrl,
              'updateEmployee',
              { employeeId: updated.employeeId, data: updated },
              operator,
            );
            sheetSynced = true;
            syncStatus = 'synced';
          } catch (syncErr) {
            syncStatus = 'failed';
            syncError = (syncErr as Error).message || 'Unable to update Employee Master sheet.';
          }
        }
        res.json({
          ...updated,
          sheetSynced,
          syncStatus,
          syncError,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.delete(
    '/api/masters/employees/:employeeId',
    requireAuth,
    requireGranularPermission('employees.delete'),
    async (req: AuthedRequest, res) => {
      try {
        const employeeId = decodeURIComponent(req.params.employeeId || '').trim();
        const operator = req.sessionUser!;
        const { deleted, linkedOutwardCount, gasUrl } = await runWithDbLock((db) => {
          db.employees = Array.isArray(db.employees) ? db.employees : [];
          const targetKey = normalizeEmployeeId(employeeId).toLowerCase();
          const idx = db.employees.findIndex(
            (e) => normalizeEmployeeId(e.employeeId).toLowerCase() === targetKey,
          );
          if (idx === -1) throw createHttpError('Employee not found.', 404);
          const [removed] = db.employees.splice(idx, 1);
          const linkedCount = countEmployeeOutwardReferences(removed.employeeId, db.outwardsStock);
          pendingEmployeeDeleteIds.add(removed.employeeId.toLowerCase());
          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'DELETE_EMPLOYEE',
            entityType: 'EmployeeMaster',
            entityId: removed.employeeId,
            details: `Deleted employee ${removed.employeeName} (${linkedCount} linked outward record(s) preserved)`,
          });
          return {
            deleted: removed,
            linkedOutwardCount: linkedCount,
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
          };
        });
        let sheetSynced = false;
        let syncStatus: SheetSyncStatus = 'pending';
        let syncError: string | undefined;
        if (isValidStockGasUrl(gasUrl)) {
          try {
            await callStockGasAction(
              gasUrl,
              'deleteEmployee',
              { employeeId: deleted.employeeId },
              operator,
            );
            pendingEmployeeDeleteIds.delete(deleted.employeeId.toLowerCase());
            sheetSynced = true;
            syncStatus = 'synced';
          } catch (syncErr) {
            syncStatus = 'failed';
            syncError = (syncErr as Error).message || 'Unable to delete from Employee Master sheet.';
          }
        }
        res.json({
          ok: true,
          deletedEmployeeId: deleted.employeeId,
          deletedEmployeeName: deleted.employeeName,
          linkedOutwardCount,
          sheetSynced,
          syncStatus,
          syncError,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  // Location Master CRUD (Administrators manage; all authenticated roles can read)
  app.get('/api/masters/locations', requireAuth, requireGranularPermission('locations.view'), (req: AuthedRequest, res) => {
    try {
      const db = loadDatabase();
      const activeOnly = String(req.query.activeOnly || '').toLowerCase() === 'true';
      const locations = (db.locations || []).filter((loc) =>
        activeOnly ? loc.activeStatus === 'Active' : true,
      );
      res.json({ locations });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/masters/locations',
    requireAuth,
    requireGranularPermission('locations.add'),
    async (req: AuthedRequest, res) => {
      try {
        const b = (req.body || {}) as Partial<LocationMaster>;
        const operator = req.sessionUser!;
        const { saved, gasUrl } = await runWithDbLock((db) => {
          db.locations = Array.isArray(db.locations) ? db.locations : [];
          const cleanName = String(b.locationName || '').trim().replace(/\s+/g, ' ');
          const rawCode = String(b.locationCode || '').trim();
          const activeStatus = b.activeStatus === undefined ? 'Active' : b.activeStatus;
          const check = validateLocationCandidate({
            candidate: {
              locationName: cleanName,
              locationCode: rawCode ? normalizeLocationCode(rawCode) : '',
              locationType: String(b.locationType || '').trim(),
              address: String(b.address || '').trim(),
              city: String(b.city || '').trim(),
              state: String(b.state || '').trim(),
              activeStatus,
              remarks: String(b.remarks || '').trim(),
            },
            existingLocations: db.locations,
          });
          if (!check.valid) {
            throw createHttpError(check.reason || 'Invalid location data.', check.statusCode || 400);
          }
          const locationId = generateMasterCode(
            'LOC',
            db.locations.map((l) => l.locationId),
            4,
          );
          const locationCode = rawCode
            ? normalizeLocationCode(rawCode)
            : generateLocationCode(
                cleanName,
                db.locations.map((l) => l.locationCode),
              );
          const now = new Date().toISOString();
          const loc: LocationMaster = {
            locationId,
            locationCode: locationCode || locationId,
            locationName: cleanName,
            locationType: String(b.locationType || 'Other').trim().slice(0, 60) || 'Other',
            address: String(b.address || '').trim().slice(0, 300),
            city: String(b.city || '').trim().slice(0, 100),
            state: String(b.state || '').trim().slice(0, 100),
            activeStatus: activeStatus === 'Inactive' ? 'Inactive' : 'Active',
            remarks: String(b.remarks || '').trim().slice(0, 500),
            createdBy: operator.userName,
            createdAt: now,
          };
          db.locations.push(loc);
          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'CREATE_LOCATION',
            entityType: 'LocationMaster',
            entityId: loc.locationId,
            details: `Added location ${loc.locationName} (${loc.locationCode})`,
          });
          return {
            saved: { ...loc },
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
          };
        });
        if (isValidStockGasUrl(gasUrl)) {
          try {
            await callStockGasAction(gasUrl, 'createLocation', { data: saved }, operator);
          } catch {
            // Best-effort sheet sync; record is safely stored in local database
          }
        }
        res.status(201).json(saved);
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/masters/locations/:locationId',
    requireAuth,
    requireGranularPermission('locations.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const locationId = decodeURIComponent(req.params.locationId || '').trim();
        const b = (req.body || {}) as Partial<LocationMaster>;
        const operator = req.sessionUser!;
        const { updated, gasUrl } = await runWithDbLock((db) => {
          db.locations = Array.isArray(db.locations) ? db.locations : [];
          const idx = db.locations.findIndex((l) => l.locationId === locationId);
          if (idx === -1) throw createHttpError('Location not found.', 404);
          const cur = db.locations[idx];
          const nextName =
            b.locationName !== undefined
              ? String(b.locationName).trim().replace(/\s+/g, ' ')
              : cur.locationName;
          const nextCode =
            b.locationCode !== undefined
              ? normalizeLocationCode(String(b.locationCode)) || cur.locationCode
              : cur.locationCode;
          const nextStatus = b.activeStatus !== undefined ? b.activeStatus : cur.activeStatus;
          const check = validateLocationCandidate({
            candidate: {
              locationName: nextName,
              locationCode: nextCode,
              locationType: b.locationType !== undefined ? String(b.locationType).trim() : cur.locationType,
              address: b.address !== undefined ? String(b.address).trim() : cur.address,
              city: b.city !== undefined ? String(b.city).trim() : cur.city,
              state: b.state !== undefined ? String(b.state).trim() : cur.state,
              activeStatus: nextStatus,
              remarks: b.remarks !== undefined ? String(b.remarks).trim() : cur.remarks,
            },
            existingLocations: db.locations,
            excludeLocationId: locationId,
          });
          if (!check.valid) {
            throw createHttpError(check.reason || 'Invalid location update.', check.statusCode || 400);
          }
          const prevName = cur.locationName;
          const next: LocationMaster = {
            ...cur,
            locationName: nextName,
            locationCode: nextCode,
            locationType:
              b.locationType !== undefined
                ? String(b.locationType).trim().slice(0, 60) || cur.locationType || 'Other'
                : cur.locationType || 'Other',
            address: b.address !== undefined ? String(b.address).trim().slice(0, 300) : cur.address || '',
            city: b.city !== undefined ? String(b.city).trim().slice(0, 100) : cur.city || '',
            state: b.state !== undefined ? String(b.state).trim().slice(0, 100) : cur.state || '',
            activeStatus: nextStatus === 'Inactive' ? 'Inactive' : 'Active',
            remarks: b.remarks !== undefined ? String(b.remarks).trim().slice(0, 500) : cur.remarks || '',
            modifiedBy: operator.userName,
            modificationTime: new Date().toISOString(),
          };
          db.locations[idx] = next;
          if (nextName !== prevName) {
            db.openingStock.forEach((o) => {
              if (o.locationId === locationId) o.locationName = nextName;
            });
            db.inwardsStock.forEach((i) => {
              if (i.locationId === locationId) i.receivingLocation = nextName;
            });
            db.outwardsStock.forEach((o) => {
              if (o.locationId === locationId) o.locationName = nextName;
            });
            (db.interProjectTransfers || []).forEach((t) => {
              if (t.sourceLocationId === locationId) t.sourceLocationName = nextName;
              if (t.destinationLocationId === locationId) t.destinationLocationName = nextName;
            });
          }
          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'UPDATE_LOCATION',
            entityType: 'LocationMaster',
            entityId: locationId,
            details: `Updated location ${next.locationName} (${next.locationCode}, ${next.activeStatus})`,
          });
          return {
            updated: { ...next },
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
          };
        });
        if (isValidStockGasUrl(gasUrl)) {
          try {
            await callStockGasAction(
              gasUrl,
              'updateLocation',
              { locationId, data: updated },
              operator,
            );
          } catch {
            // Best-effort sheet sync
          }
        }
        res.json(updated);
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  // Opening Stock (multi-item batch + Excel import + admin-only edit with audit trail)
  app.post(
    '/api/opening-stock',
    requireAuth,
    requireGranularPermission('opening.add'),
    async (req: AuthedRequest, res) => {
      try {
        const { openingDate, projectId, locationId, lines, remarks } = req.body as {
          openingDate: string;
          projectId: string;
          locationId?: string;
          lines: Array<{
            itemId: string;
            locationId?: string;
            variantId?: string;
            variantSku?: string;
            itemQuantity: number;
            remarks?: string;
          }>;
          remarks?: string;
        };
        if (!openingDate || !projectId || !Array.isArray(lines) || lines.length === 0) {
          res.status(400).json({ error: 'Opening date, project, and at least one item are required.' });
          return;
        }
        const created = await runWithDbLock((db) => {
          const project = db.projects.find((p) => p.projectId === projectId);
          if (!project) throw createHttpError('Selected project not found.', 400);

          const inserted: OpeningStockEntry[] = [];
          const existingIds = db.openingStock.map((o) => o.openingEntryId);
          const now = new Date().toISOString();
          for (const line of lines) {
            const rawLoc =
              line.locationId !== undefined && String(line.locationId).trim() !== ''
                ? line.locationId
                : locationId;
            const loc = resolveActiveLocation(db, rawLoc, 'Location');
            assertSessionLocationWriteAllowed(req.sessionUser!, loc.locationId, db.locations || [], 'opening.add');
            const item = db.items.find((i) => i.itemId === line.itemId);
            if (!item) throw createHttpError(`Item ${line.itemId} not found.`, 400);
            const resolvedVariant = resolveLineVariant(db, item, line.variantId, line.variantSku);
            const qty = Number(line.itemQuantity);
            if (!Number.isFinite(qty) || qty < 0) {
              throw createHttpError(`Invalid opening quantity for ${item.itemName}.`, 400);
            }
            const entryId = generateMasterCode('OPN', existingIds);
            existingIds.push(entryId);
            inserted.push({
              openingEntryId: entryId,
              openingDate,
              projectId: project.projectId,
              projectName: project.projectName,
              itemId: item.itemId,
              itemCode: item.itemCode,
              itemName: item.itemName,
              categoryName: item.categoryName,
              itemQuantity: qty,
              unit: item.unit,
              remarks: line.remarks || remarks || '',
              enteredBy: req.sessionUser!.userName,
              entryTimestamp: now,
              variantId: resolvedVariant.variantId || undefined,
              variantSku: resolvedVariant.variantSku || undefined,
              locationId: loc.locationId,
              locationName: loc.locationName,
            });
          }
          db.openingStock.push(...inserted);

          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'ADD_OPENING_STOCK',
            entityType: 'OpeningStock',
            entityId: project.projectId,
            details: `Added ${inserted.length} opening stock line(s) for ${project.projectName}`,
          });
          return inserted;
        });
        res.json({ entries: created });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/opening-stock/:openingEntryId',
    requireAuth,
    requireGranularPermission('opening.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const { openingEntryId } = req.params;
        const { itemQuantity, locationId, remarks, auditReason } = req.body as {
          itemQuantity: number;
          locationId?: string;
          remarks?: string;
          auditReason?: string;
        };
        const updated = await runWithDbLock((db) => {
          const entry = db.openingStock.find((o) => o.openingEntryId === openingEntryId);
          if (!entry) throw createHttpError('Opening entry not found.', 404);
          assertSessionLocationWriteAllowed(req.sessionUser!, entry.locationId, db.locations || [], 'outwards.edit');
          const prevQty = entry.itemQuantity;
          const prevLocResolved = resolveEntryLocation(entry, db.locations || []);
          const prevLoc = prevLocResolved.isUnspecified
            ? 'Unspecified'
            : `${prevLocResolved.locationName} (${prevLocResolved.locationId || 'legacy'})`;
          const nextQty = Number(itemQuantity);
          if (!Number.isFinite(nextQty) || nextQty < 0) {
            throw createHttpError('Opening quantity must be 0 or positive.', 400);
          }
          // Location is mandatory on every edit (also enables assigning missing historical locations).
          const loc = resolveActiveLocation(db, locationId, 'Location');
          assertSessionLocationWriteAllowed(req.sessionUser!, loc.locationId, db.locations || [], 'outwards.add');
          const locationChanged =
            (prevLocResolved.locationId || '').toLowerCase() !== loc.locationId.toLowerCase();
          if (locationChanged || nextQty < prevQty) {
            const simulatedOpening = db.openingStock.map((o) =>
              o === entry
                ? { ...o, itemQuantity: nextQty, locationId: loc.locationId, locationName: loc.locationName }
                : o,
            );
            const oldLocRef = prevLocResolved.isUnspecified
              ? ''
              : prevLocResolved.locationId || prevLocResolved.locationName;
            const prevLocBalance = calculateProjectLocationItemStock({
              projectId: entry.projectId,
              locationIdOrName: oldLocRef,
              itemId: entry.itemId,
              variantId: entry.variantId || '',
              openingStock: simulatedOpening,
              inwardsStock: db.inwardsStock,
              outwardsStock: db.outwardsStock,
              interProjectTransfers: db.interProjectTransfers || [],
              locations: db.locations || [],
            }).closingStock;
            if (prevLocBalance < -1e-6 && !prevLocResolved.isUnspecified) {
              throw createHttpError(
                `Cannot update opening stock: balance at "${prevLocResolved.locationName}" would become negative (${prevLocBalance} ${entry.unit}).`,
                400,
              );
            }
          }

          entry.locationId = loc.locationId;
          entry.locationName = loc.locationName;
          entry.itemQuantity = nextQty;
          if (remarks !== undefined) entry.remarks = remarks;
          entry.modifiedBy = req.sessionUser!.userName;
          entry.modificationTime = new Date().toISOString();
          db.stockSummary = buildStockSummaryRows(db);

          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'EDIT_OPENING_STOCK',
            entityType: 'OpeningStock',
            entityId: openingEntryId,
            details: `Modified qty from ${prevQty} to ${nextQty}. Location: ${prevLoc} -> ${loc.locationName} (${loc.locationId}). Reason: ${auditReason || 'Admin correction'}`,
          });
          return entry;
        });
        res.json(updated);
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.delete(
    '/api/opening-stock/:openingEntryId',
    requireAuth,
    requireRole(['Administrator']),
    async (req: AuthedRequest, res) => {
      try {
        const { openingEntryId } = req.params;
        const rawReason = String(
          (req.body as { auditReason?: string } | undefined)?.auditReason ||
            req.query?.auditReason ||
            '',
        ).trim();
        const deleted = await runWithDbLock((db) => {
          const idx = db.openingStock.findIndex((o) => o.openingEntryId === openingEntryId);
          if (idx === -1) throw createHttpError('Opening entry not found.', 404);
          const entry = db.openingStock[idx];
          assertSessionLocationWriteAllowed(req.sessionUser!, entry.locationId, db.locations || [], 'outwards.edit');
          const resolvedLoc = resolveEntryLocation(entry, db.locations || []);
          const remainingOpening = db.openingStock.filter((_, i) => i !== idx);
          if (!resolvedLoc.isUnspecified) {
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
              throw createHttpError(
                `Cannot delete opening entry ${openingEntryId}: stock balance at "${resolvedLoc.locationName}" would become negative (${nextBal} ${entry.unit}).`,
                400,
              );
            }
          }
          db.openingStock.splice(idx, 1);
          db.stockSummary = buildStockSummaryRows(db);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'DELETE_OPENING_STOCK',
            entityType: 'OpeningStock',
            entityId: openingEntryId,
            details: `Deleted opening stock ${openingEntryId} (${entry.itemName}, qty: ${entry.itemQuantity} ${entry.unit}) at Location: ${resolvedLoc.locationName}${resolvedLoc.locationId ? ` (${resolvedLoc.locationId})` : ''}. Project: ${entry.projectId}. Reason: ${rawReason || 'Admin deletion'}`,
          });
          return { ...entry, locationName: resolvedLoc.locationName };
        });
        res.json({ ok: true, deleted });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  // Inward Stock / GRN (linked directly with "Inwards Stock" Google Sheet tab)
  app.get('/api/inwards', requireAuth, requireGranularPermission('inwards.view'), async (req: AuthedRequest, res) => {
    let db = loadDatabase();
    const gasUrl = String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
    let syncedFromSheet = false;

    if (isValidStockGasUrl(gasUrl)) {
      try {
        const fetched = await fetchInwardsFromGas(gasUrl, req.sessionUser!);
        db = await runWithDbLock((liveDb) => {
          if (fetched.fullData) {
            const remoteItems = Array.isArray(fetched.fullData.items)
              ? (fetched.fullData.items as ItemMaster[])
              : null;
            const remoteProjects = Array.isArray(fetched.fullData.projects)
              ? (fetched.fullData.projects as ProjectMaster[])
              : null;
            const remoteVariants = Array.isArray(fetched.fullData.variants)
              ? (fetched.fullData.variants as VariantMaster[])
              : null;
            if (remoteItems && remoteItems.length > 0) liveDb.items = remoteItems;
            if (remoteProjects && remoteProjects.length > 0) liveDb.projects = remoteProjects;
            if (remoteVariants && remoteVariants.length > 0) liveDb.variants = remoteVariants;
          }
          liveDb.inwardsStock = mergeInwardExtraFields(fetched.inwardsStock, liveDb.inwardsStock);
          liveDb.stockSummary = buildStockSummaryRows(liveDb);
          return liveDb;
        });
        syncedFromSheet = true;
      } catch {
        syncedFromSheet = false;
      }
    }

    const scopedDb = scopeDatabaseForSession(db, req.sessionUser!);
    const projectNameMap = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
    const itemMap = new Map(db.items.map((i) => [i.itemId, i]));
    const inwardsStock = scopedDb.inwardsStock.map((row) => {
      const it = itemMap.get(row.itemId);
      return {
        ...row,
        projectName: projectNameMap.get(row.projectId) || row.projectName,
        itemName: it?.itemName || row.itemName,
        unit: it?.unit || row.unit,
      };
    });
    res.json({ sheet: 'Inwards Stock', syncedFromSheet, inwardsStock });
  });

  app.post(
    '/api/inwards',
    requireAuth,
    requireGranularPermission('inwards.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = req.body as {
          grnDate: string;
          grnNo?: string;
          poNo: string;
          poDate: string;
          projectId: string;
          vendorName: string;
          vendorInvoiceNo: string;
          locationId?: string;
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

        if (!body.grnDate || !body.projectId || !Array.isArray(body.lines) || body.lines.length === 0) {
          res.status(400).json({ error: 'GRN date, project, and at least one item line are required.' });
          return;
        }

        const snapshot = loadDatabase();
        const project = snapshot.projects.find((p) => p.projectId === body.projectId);
        if (!project) throw createHttpError('Selected project not found.', 400);
        const loc = resolveActiveLocation(snapshot, body.locationId, 'Receiving Location');
        assertSessionLocationWriteAllowed(req.sessionUser!, loc.locationId, snapshot.locations || [], 'inwards.add');

        let grnNo =
          body.grnNo?.trim() ||
          generateNextSequence(
            'GRN',
            snapshot.inwardsStock.map((r) => r.grnNo),
            body.grnDate,
          );

        const stagedEntries: InwardStockEntry[] = [];
        const tempExistingIds = snapshot.inwardsStock.map((r) => r.inwardEntryId);
        const now = new Date().toISOString();

        for (const line of body.lines) {
          const item = snapshot.items.find((i) => i.itemId === line.itemId);
          if (!item) throw new Error(`Item ${line.itemId} not found.`);
          const resolvedVariant = resolveLineVariant(snapshot, item, line.variantId, line.variantSku);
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
              poNo: body.poNo || '',
              vendorInvoiceNo: body.vendorInvoiceNo || '',
              projectId: project.projectId,
              itemId: item.itemId,
              variantId: resolvedVariant.variantId,
            },
            [...snapshot.inwardsStock, ...stagedEntries],
          );
          if (dupCheck.duplicate) {
            throw new Error(dupCheck.reason || 'Duplicate inward transaction.');
          }

          const unitRate = Number(line.unitRate) || item.defaultRate || 0;
          const gstRate = Number(line.gstRate) || 0;
          const base = accQty * unitRate;
          const gstAmount = Number(((base * gstRate) / 100).toFixed(2));
          const lineAmount = Number((base + gstAmtFixed(gstAmount)).toFixed(2));

          const inwardId = generateMasterCode('INW', tempExistingIds);
          tempExistingIds.push(inwardId);
          stagedEntries.push({
            inwardEntryId: inwardId,
            grnDate: body.grnDate,
            grnNo,
            poNo: body.poNo || '',
            poDate: body.poDate || '',
            projectId: project.projectId,
            projectName: project.projectName,
            vendorName: body.vendorName || '',
            vendorInvoiceNo: body.vendorInvoiceNo || '',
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
            locationId: loc.locationId,
            receivingLocation: loc.locationName,
            documentLink: body.documentLink || '',
            postingStatus: body.postingStatus || 'Confirmed',
            enteredBy: req.sessionUser!.userName,
            entryTimestamp: now,
            remarks: line.remarks || body.remarks || '',
            variantId: resolvedVariant.variantId || undefined,
            variantSku: resolvedVariant.variantSku || undefined,
          });
        }

        function gstAmtFixed(v: number): number {
          return Number.isFinite(v) ? v : 0;
        }

        const gasUrl = String(snapshot.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
        let sheetSynced = false;
        let syncedRemoteRows: InwardStockEntry[] | null = null;

        if (isValidStockGasUrl(gasUrl)) {
          const gasRes = await callStockGasAction<{ data?: { grnNo?: string; count?: number } }>(
            gasUrl,
            'createInward',
            { data: { ...body, grnNo, locationId: loc.locationId, receivingLocation: loc.locationName } },
            {
              userId: req.sessionUser!.userId,
              userName: req.sessionUser!.userName,
              role: req.sessionUser!.role,
            },
          );
          if (gasRes.data?.grnNo) {
            grnNo = String(gasRes.data.grnNo).trim();
            stagedEntries.forEach((e) => {
              e.grnNo = grnNo;
            });
          }
          sheetSynced = true;
          try {
            const pulled = await fetchInwardsFromGas(gasUrl, req.sessionUser!);
            syncedRemoteRows = pulled.inwardsStock;
          } catch {
            syncedRemoteRows = null;
          }
        }

        const result = await runWithDbLock((db) => {
          if (syncedRemoteRows && syncedRemoteRows.length > 0) {
            db.inwardsStock = mergeInwardExtraFields(syncedRemoteRows, [
              ...db.inwardsStock,
              ...stagedEntries,
            ]);
          } else {
            db.inwardsStock.push(...stagedEntries);
          }
          db.stockSummary = buildStockSummaryRows(db);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: body.postingStatus === 'Confirmed' ? 'CONFIRM_GRN' : 'SAVE_GRN_DRAFT',
            entityType: 'InwardsStock',
            entityId: grnNo,
            details: `${body.postingStatus} GRN ${grnNo} (${stagedEntries.length} item lines) for ${project.projectName}${sheetSynced ? ' [Stored in Inwards Stock sheet]' : ''}`,
          });
          const entries = db.inwardsStock.filter((r) => r.grnNo === grnNo);
          return {
            grnNo,
            entries: entries.length > 0 ? entries : stagedEntries,
            sheetName: 'Inwards Stock',
            sheetSynced,
            spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          };
        });

        res.json(result);
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/inwards/:inwardEntryId',
    requireAuth,
    requireGranularPermission('inwards.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const { inwardEntryId } = req.params;
        const { locationId, receivedQuantity, acceptedQuantity, rejectedQuantity, remarks, auditReason } = (req.body || {}) as {
          locationId?: string;
          receivedQuantity?: number;
          acceptedQuantity?: number;
          rejectedQuantity?: number;
          remarks?: string;
          auditReason?: string;
        };

        const snapshot = loadDatabase();
        const existing = snapshot.inwardsStock.find((r) => r.inwardEntryId === inwardEntryId);
        if (!existing) {
          res.status(404).json({ error: 'Inward entry not found.' });
          return;
        }
        assertSessionLocationWriteAllowed(req.sessionUser!, existing.locationId, snapshot.locations || [], 'inwards.edit');
        if (existing.postingStatus === 'Confirmed' && req.sessionUser!.role !== 'Administrator') {
          res.status(403).json({ error: 'Only Administrators can edit a Confirmed GRN.' });
          return;
        }
        const loc = resolveActiveLocation(snapshot, locationId, 'Receiving Location');
        assertSessionLocationWriteAllowed(req.sessionUser!, loc.locationId, snapshot.locations || [], 'inwards.edit');

        const updated = await runWithDbLock((db) => {
          const entry = db.inwardsStock.find((r) => r.inwardEntryId === inwardEntryId);
          if (!entry) throw createHttpError('Inward entry not found.', 404);
          const prevLocResolved = resolveEntryLocation(entry, db.locations || []);
          const nextRec =
            receivedQuantity !== undefined ? Number(receivedQuantity) : entry.receivedQuantity;
          if (!Number.isFinite(nextRec) || nextRec <= 0) {
            throw createHttpError('Received quantity must be greater than 0.', 400);
          }
          const nextAcc =
            acceptedQuantity !== undefined
              ? Number(acceptedQuantity)
              : Math.min(entry.acceptedQuantity ?? entry.receivedQuantity, nextRec);
          if (!Number.isFinite(nextAcc) || nextAcc < 0 || nextAcc > nextRec) {
            throw createHttpError('Accepted quantity must be between 0 and Received quantity.', 400);
          }
          const nextRej =
            rejectedQuantity !== undefined
              ? Number(rejectedQuantity)
              : Number(Math.max(0, nextRec - nextAcc).toFixed(4));
          if (!Number.isFinite(nextRej) || nextRej < 0 || nextAcc + nextRej > nextRec + 0.0001) {
            throw createHttpError('Accepted + Rejected cannot exceed Received quantity.', 400);
          }

          if (
            entry.postingStatus === 'Confirmed' &&
            !prevLocResolved.isUnspecified &&
            ((prevLocResolved.locationId || '').toLowerCase() !== loc.locationId.toLowerCase() ||
              nextAcc < (entry.acceptedQuantity ?? entry.receivedQuantity))
          ) {
            const simulatedInwards = db.inwardsStock.map((r) =>
              r === entry
                ? {
                    ...r,
                    locationId: loc.locationId,
                    receivingLocation: loc.locationName,
                    receivedQuantity: nextRec,
                    acceptedQuantity: nextAcc,
                    rejectedQuantity: nextRej,
                  }
                : r,
            );
            const prevBal = calculateProjectLocationItemStock({
              projectId: entry.projectId,
              locationIdOrName: prevLocResolved.locationId || prevLocResolved.locationName,
              itemId: entry.itemId,
              variantId: entry.variantId || '',
              openingStock: db.openingStock,
              inwardsStock: simulatedInwards,
              outwardsStock: db.outwardsStock,
              interProjectTransfers: db.interProjectTransfers || [],
              locations: db.locations || [],
            }).closingStock;
            if (prevBal < -1e-6) {
              throw createHttpError(
                `Cannot update GRN ${entry.grnNo}: balance at "${prevLocResolved.locationName}" would become negative (${prevBal} ${entry.unit}).`,
                400,
              );
            }
          }

          entry.locationId = loc.locationId;
          entry.receivingLocation = loc.locationName;
          entry.receivedQuantity = nextRec;
          entry.acceptedQuantity = nextAcc;
          entry.rejectedQuantity = nextRej;
          const base = nextAcc * entry.unitRate;
          entry.gstAmount = Number(((base * entry.gstRate) / 100).toFixed(2));
          entry.lineAmount = Number((base + entry.gstAmount).toFixed(2));
          if (remarks !== undefined) entry.remarks = String(remarks);
          entry.modifiedBy = req.sessionUser!.userName;
          entry.modificationTime = new Date().toISOString();
          db.stockSummary = buildStockSummaryRows(db);

          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'EDIT_INWARD_STOCK',
            entityType: 'InwardsStock',
            entityId: entry.grnNo,
            details: `Edited ${entry.inwardEntryId} (${entry.itemName}). Location: ${prevLocResolved.locationName} -> ${loc.locationName} (${loc.locationId}). Accepted: ${nextAcc}/${nextRec}. Reason: ${auditReason || 'Update'}`,
          });
          return entry;
        });

        let sheetSynced = false;
        const gasUrl = String(snapshot.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
        if (isValidStockGasUrl(gasUrl)) {
          try {
            await callStockGasAction(
              gasUrl,
              'updateInwardStatus',
              {
                inwardEntryId,
                data: {
                  postingStatus: updated.postingStatus,
                  locationId: updated.locationId,
                  receivingLocation: updated.receivingLocation,
                  receivedQuantity: updated.receivedQuantity,
                  acceptedQuantity: updated.acceptedQuantity,
                  rejectedQuantity: updated.rejectedQuantity,
                  remarks: updated.remarks,
                },
              },
              {
                userId: req.sessionUser!.userId,
                userName: req.sessionUser!.userName,
                role: req.sessionUser!.role,
              },
            );
            sheetSynced = true;
          } catch {
            sheetSynced = false;
          }
        }

        res.json({
          ...updated,
          sheetName: 'Inwards Stock',
          sheetSynced,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/inwards/:inwardEntryId/status',
    requireAuth,
    requireGranularPermission('inwards.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const { inwardEntryId } = req.params;
        const { postingStatus, locationId, receivedQuantity, acceptedQuantity, rejectedQuantity, remarks } = req.body as {
          postingStatus: 'Draft' | 'Confirmed' | 'Cancelled';
          locationId?: string;
          receivedQuantity?: number;
          acceptedQuantity?: number;
          rejectedQuantity?: number;
          remarks?: string;
        };

        const snapshot = loadDatabase();
        const existing = snapshot.inwardsStock.find((r) => r.inwardEntryId === inwardEntryId);
        if (!existing) {
          res.status(400).json({ error: 'Inward entry not found.' });
          return;
        }
        assertSessionLocationWriteAllowed(req.sessionUser!, existing.locationId, snapshot.locations || [], 'inwards.edit');
        if (existing.postingStatus === 'Confirmed' && req.sessionUser!.role !== 'Administrator') {
          res.status(400).json({ error: 'Only Administrators can modify or cancel a Confirmed GRN.' });
          return;
        }

        let validatedLoc: { locationId: string; locationName: string } | undefined;
        if (postingStatus === 'Confirmed') {
          const candidateLocId =
            locationId !== undefined && String(locationId).trim() !== ''
              ? locationId
              : existing.locationId;
          validatedLoc = resolveActiveLocation(snapshot, candidateLocId, 'Receiving Location');
          assertSessionLocationWriteAllowed(req.sessionUser!, validatedLoc.locationId, snapshot.locations || [], 'inwards.edit');
        } else if (locationId !== undefined && String(locationId).trim() !== '') {
          validatedLoc = resolveActiveLocation(snapshot, locationId, 'Receiving Location');
          assertSessionLocationWriteAllowed(req.sessionUser!, validatedLoc.locationId, snapshot.locations || [], 'inwards.edit');
        }

        if (postingStatus === 'Cancelled' && existing.postingStatus === 'Confirmed') {
          const existingLoc = resolveEntryLocation(existing, snapshot.locations || []);
          if (!existingLoc.isUnspecified) {
            const simulatedInwards = snapshot.inwardsStock.map((r) =>
              r.inwardEntryId === inwardEntryId ? { ...r, postingStatus: 'Cancelled' as const } : r,
            );
            const nextBal = calculateProjectLocationItemStock({
              projectId: existing.projectId,
              locationIdOrName: existingLoc.locationId || existingLoc.locationName,
              itemId: existing.itemId,
              variantId: existing.variantId || '',
              openingStock: snapshot.openingStock,
              inwardsStock: simulatedInwards,
              outwardsStock: snapshot.outwardsStock,
              interProjectTransfers: snapshot.interProjectTransfers || [],
              locations: snapshot.locations || [],
            }).closingStock;
            if (nextBal < -1e-6) {
              res.status(400).json({
                error: `Cannot cancel Confirmed GRN ${existing.grnNo}: balance at "${existingLoc.locationName}" would become negative (${nextBal} ${existing.unit}).`,
              });
              return;
            }
          }
        }

        const gasUrl = String(snapshot.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
        let sheetSynced = false;
        if (isValidStockGasUrl(gasUrl)) {
          await callStockGasAction(
            gasUrl,
            'updateInwardStatus',
            {
              inwardEntryId,
              data: {
                ...(req.body || {}),
                ...(validatedLoc
                  ? { locationId: validatedLoc.locationId, receivingLocation: validatedLoc.locationName }
                  : {}),
              },
            },
            {
              userId: req.sessionUser!.userId,
              userName: req.sessionUser!.userName,
              role: req.sessionUser!.role,
            },
          );
          sheetSynced = true;
        }

        const updated = await runWithDbLock((db) => {
          const entry = db.inwardsStock.find((r) => r.inwardEntryId === inwardEntryId);
          if (!entry) throw new Error('Inward entry not found.');
          if (validatedLoc) {
            entry.locationId = validatedLoc.locationId;
            entry.receivingLocation = validatedLoc.locationName;
          }
          if (receivedQuantity !== undefined) {
            const q = Number(receivedQuantity);
            if (!Number.isFinite(q) || q <= 0) throw new Error('Quantity must be greater than 0.');
            entry.receivedQuantity = q;
          }
          if (acceptedQuantity !== undefined) {
            const a = Number(acceptedQuantity);
            if (!Number.isFinite(a) || a < 0 || a > entry.receivedQuantity) {
              throw new Error('Accepted quantity must be between 0 and Received quantity.');
            }
            entry.acceptedQuantity = a;
            entry.rejectedQuantity =
              rejectedQuantity !== undefined
                ? Number(rejectedQuantity)
                : Number(Math.max(0, entry.receivedQuantity - a).toFixed(4));
          } else if (receivedQuantity !== undefined && entry.acceptedQuantity === undefined) {
            entry.acceptedQuantity = entry.receivedQuantity;
            entry.rejectedQuantity = 0;
          }
          const billingQty = entry.acceptedQuantity ?? entry.receivedQuantity;
          const base = billingQty * entry.unitRate;
          entry.gstAmount = Number(((base * entry.gstRate) / 100).toFixed(2));
          entry.lineAmount = Number((base + entry.gstAmount).toFixed(2));
          entry.postingStatus = postingStatus;
          if (remarks !== undefined) entry.remarks = remarks;
          entry.modifiedBy = req.sessionUser!.userName;
          entry.modificationTime = new Date().toISOString();
          db.stockSummary = buildStockSummaryRows(db);
          const resolvedLoc = resolveEntryLocation(entry, db.locations || []);

          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: `INWARD_${postingStatus.toUpperCase()}`,
            entityType: 'InwardsStock',
            entityId: entry.grnNo,
            details: `Changed ${entry.inwardEntryId} (${entry.itemName}) status to ${postingStatus} at Location: ${resolvedLoc.locationName}${resolvedLoc.locationId ? ` (${resolvedLoc.locationId})` : ''}${sheetSynced ? ' [Updated in Inwards Stock sheet]' : ''}`,
          });
          return entry;
        });
        res.json({
          ...updated,
          sheetName: 'Inwards Stock',
          sheetSynced,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  // Outward Stock / Material Issue (live DB + bidirectional "Outwards Stock" Google Sheet sync)
  app.get('/api/outwards', requireAuth, requireGranularPermission('outwards.view'), async (req: AuthedRequest, res) => {
    let db = loadDatabase();
    const gasUrl = String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
    let syncedFromSheet = false;
    let syncWarning: string | undefined;

    if (isValidStockGasUrl(gasUrl)) {
      try {
        const fetched = await fetchOutwardsFromGas(gasUrl, req.sessionUser!);
        db = await runWithDbLock((liveDb) => {
          if (fetched.fullData) {
            const remoteItems = Array.isArray(fetched.fullData.items)
              ? (fetched.fullData.items as ItemMaster[])
              : null;
            const remoteProjects = Array.isArray(fetched.fullData.projects)
              ? (fetched.fullData.projects as ProjectMaster[])
              : null;
            const remoteEmployees = Array.isArray(fetched.fullData.employees)
              ? (fetched.fullData.employees as EmployeeMaster[])
              : null;
            const remoteVariants = Array.isArray(fetched.fullData.variants)
              ? (fetched.fullData.variants as VariantMaster[])
              : null;
            if (remoteItems && remoteItems.length > 0) liveDb.items = remoteItems;
            if (remoteProjects && remoteProjects.length > 0) liveDb.projects = remoteProjects;
            if (remoteEmployees && remoteEmployees.length > 0) {
              liveDb.employees = mergeEmployeesFromSheet(liveDb.employees || [], remoteEmployees, {
                pendingDeleteIds: Array.from(pendingEmployeeDeleteIds),
              });
            }
            if (remoteVariants && remoteVariants.length > 0) liveDb.variants = remoteVariants;
          }
          liveDb.outwardsStock = mergeOutwardsFromSheet(
            liveDb.outwardsStock,
            fetched.outwardsStock,
          );
          liveDb.stockSummary = buildStockSummaryRows(liveDb);
          return liveDb;
        });
        syncedFromSheet = true;
      } catch (err) {
        syncedFromSheet = false;
        syncWarning = (err as Error).message || 'Unable to refresh from Google Sheets; showing saved database records.';
      }
    }

    const outwardsStock = enrichOutwardRows(scopeDatabaseForSession(db, req.sessionUser!));
    res.json({
      sheet: OUTWARDS_STOCK_SHEET_NAME,
      syncedFromSheet,
      syncWarning,
      outwardsStock,
    });
  });

  app.post(
    '/api/outwards',
    requireAuth,
    requireGranularPermission('outwards.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as {
          requisitionNo?: string;
          requisitionDate: string;
          projectId: string;
          locationId?: string;
          employeeId: string;
          dispatchDate?: string;
          receivedDate?: string;
          documentLink?: string;
          confirmDispatchNow?: boolean;
          clientRequestId?: string;
          adminOverrideRequested?: boolean;
          remarks?: string;
          lines: Array<{
            itemId: string;
            variantId?: string;
            variantSku?: string;
            requiredQuantity: number;
            issuedQuantity: number;
            remarks?: string;
            transferAllocations?: Array<{
              sourceProjectId: string;
              sourceLocationId?: string;
              transferQuantity: number;
              remarks?: string;
            }>;
          }>;
        };

        const reqDate = String(body.requisitionDate || '').trim();
        const projId = String(body.projectId || '').trim();
        const empId = String(body.employeeId || '').trim();
        const rawDispDate = String(body.dispatchDate || '').trim();
        const rawRecDate = String(body.receivedDate || '').trim();
        const docLink = String(body.documentLink || '').trim();

        if (!reqDate || !projId || !empId || !Array.isArray(body.lines) || body.lines.length === 0) {
          res
            .status(400)
            .json({ error: 'Requisition date, project, employee, and at least one item line are required.' });
          return;
        }
        if (
          !isValidIsoDateOrEmpty(reqDate) ||
          !isValidIsoDateOrEmpty(rawDispDate) ||
          !isValidIsoDateOrEmpty(rawRecDate)
        ) {
          res.status(400).json({ error: 'Dates must be formatted as YYYY-MM-DD.' });
          return;
        }
        if (!isSafeDocumentLink(docLink)) {
          res
            .status(400)
            .json({ error: 'Document link must be an https://, http://, or internal /api/documents/ path.' });
          return;
        }

        const operator = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.userName,
          role: req.sessionUser!.role,
          email: req.sessionUser!.email,
        };

        const reqClaimKey = claimClientRequestId('outward_create', operator.userId, body.clientRequestId);
        let persisted;
        try {
        persisted = await runWithDbLock((db) => {
          const project = db.projects.find((p) => p.projectId === projId);
          if (!project) throw createHttpError('Selected project not found in Project Master.', 400);
          const loc = resolveActiveLocation(db, body.locationId, 'Receiving Location');
          assertSessionLocationWriteAllowed(req.sessionUser!, loc.locationId, db.locations || []);
          const emp = db.employees.find((e) => e.employeeId === empId);
          if (!emp) throw createHttpError('Selected employee not found in Employee Master.', 400);

          const hasAnyTransferAllocations = body.lines.some(
            (l) => Array.isArray(l.transferAllocations) && l.transferAllocations.length > 0,
          );
          const shouldDispatch = Boolean(body.confirmDispatchNow);
          if (shouldDispatch && hasAnyTransferAllocations) {
            throw createHttpError(
              'Save the requisition with shortage transfers first, or post the transfer before issuing.',
              400,
            );
          }

          db.interProjectTransfers = Array.isArray(db.interProjectTransfers)
            ? db.interProjectTransfers
            : [];

          const created: OutwardStockEntry[] = [];
          const createdTransfers: InterProjectTransferEntry[] = [];
          const tempIssueNumbers = db.outwardsStock.map((o) => o.issueNumber);
          const transferNumberPool = db.interProjectTransfers.map((t) => t.transferNumber);
          const allocatedByVariant = new Map<string, number>();
          const stagedByDonorKey = new Map<string, number>();
          const now = new Date().toISOString();
          const todayIso = now.slice(0, 10);
          const batchRequisitionNo =
            String(body.requisitionNo || '').trim() ||
            generateNextRequisitionNo(db.outwardsStock.map((o) => o.requisitionNo));

          for (const line of body.lines) {
            const itemId = String(line.itemId || '').trim();
            const item = db.items.find((i) => i.itemId === itemId);
            if (!item) throw createHttpError(`Item "${itemId}" not found in Item Master.`, 400);
            const resolvedVariant = resolveLineVariant(db, item, line.variantId, line.variantSku);

            const reqQty = Number(line.requiredQuantity);
            const issQty = Number(line.issuedQuantity ?? 0);
            if (!Number.isFinite(reqQty) || !Number.isFinite(issQty)) {
              throw createHttpError(`Invalid quantity values for "${item.itemName}".`, 400);
            }

            const issueNumber = generateNextSequence(
              'ISS',
              tempIssueNumbers,
              rawDispDate || reqDate,
            );
            tempIssueNumbers.push(issueNumber);

            const dupCheck = isDuplicateOutwardSubmission(
              {
                issueNumber,
                requisitionNo: batchRequisitionNo,
                documentLink: docLink,
                projectId: project.projectId,
                locationId: loc.locationId,
                itemId: item.itemId,
                variantId: resolvedVariant.variantId,
              },
              [...db.outwardsStock, ...created],
            );
            if (dupCheck.duplicate) {
              throw createHttpError(dupCheck.reason || 'Duplicate outward transaction detected.', 409);
            }

            const stock = calculateProjectLocationItemStock({
              projectId: project.projectId,
              locationIdOrName: loc.locationId,
              itemId: item.itemId,
              variantId: resolvedVariant.variantId,
              openingStock: db.openingStock,
              inwardsStock: db.inwardsStock,
              outwardsStock: db.outwardsStock,
              interProjectTransfers: db.interProjectTransfers,
              locations: db.locations || [],
            });
            const allocKey = `${item.itemId}::${resolvedVariant.variantId}`;
            const alreadyAllocated = allocatedByVariant.get(allocKey) || 0;
            const availableAfterBatch = Number((stock.closingStock - alreadyAllocated).toFixed(4));

            const check = validateOutwardDispatch({
              availableStock: availableAfterBatch,
              requiredQuantity: reqQty,
              issuedQuantity: issQty,
              enforceAvailableStock: shouldDispatch,
              allowNegativeOverride: false,
              adminOverrideRequested: false,
              userRole: operator.role,
              locationLabel: loc.locationName,
            });
            if (!check.valid) {
              throw createHttpError(
                `${item.itemName}${resolvedVariant.variantSku ? ` (${resolvedVariant.variantSku})` : ''}: ${check.reason}`,
                400,
              );
            }
            allocatedByVariant.set(allocKey, alreadyAllocated + issQty);

            // Validate and stage automatic inter-project shortage transfers if supplied
            const rawAllocations = Array.isArray(line.transferAllocations)
              ? line.transferAllocations
              : [];
            if (rawAllocations.length > 0) {
              if (rawAllocations.length > MAX_TRANSFER_BATCH_LINES) {
                throw createHttpError(
                  `A single outward line supports up to ${MAX_TRANSFER_BATCH_LINES} source project transfer allocations.`,
                  400,
                );
              }
              const shortageInfo = calculateLineShortage(availableAfterBatch, reqQty);
              const donors = findDonorProjectsForItem({
                destinationProjectId: project.projectId,
                destinationLocationId: loc.locationId,
                locations: db.locations || [],
                itemId: item.itemId,
                variantId: resolvedVariant.variantId,
                projects: db.projects,
                openingStock: db.openingStock,
                inwardsStock: db.inwardsStock,
                outwardsStock: db.outwardsStock,
                interProjectTransfers: db.interProjectTransfers,
                stagedByDonorKey,
              });
              const itemLabel = `${item.itemCode} — ${item.itemName}${resolvedVariant.variantSku ? ` [${resolvedVariant.variantSku}]` : ''}`;
              const allocCheck = validateShortageAllocations({
                destinationProjectId: project.projectId,
                destinationLocationId: loc.locationId,
                locations: db.locations || [],
                itemId: item.itemId,
                variantId: resolvedVariant.variantId,
                itemLabel,
                unit: item.unit,
                shortageQty: shortageInfo.shortageQty,
                allocations: rawAllocations,
                donors,
                existingActiveLinkedTransfers: [...db.interProjectTransfers, ...createdTransfers],
                relatedIssueNumber: issueNumber,
              });
              if (!allocCheck.valid) {
                throw createHttpError(
                  allocCheck.reason || `Invalid stock transfer allocation for ${itemLabel}.`,
                  allocCheck.statusCode || 400,
                );
              }

              const transferDate = isValidIsoDateOrEmpty(reqDate) && reqDate ? reqDate : todayIso;
              for (const alloc of allocCheck.normalized) {
                assertSessionLocationWriteAllowed(
                  req.sessionUser!,
                  alloc.sourceLocationId,
                  db.locations || [],
                  'transfers.add',
                );
                const transferNumber = generateNextSequence('TRF', transferNumberPool, transferDate);
                if (
                  transferNumberPool.some((n) => n.toLowerCase() === transferNumber.toLowerCase())
                ) {
                  throw createHttpError(`Duplicate Transfer Number ${transferNumber}.`, 409);
                }
                transferNumberPool.push(transferNumber);
                const donorKey = buildDonorStockKey(
                  alloc.sourceProjectId,
                  item.itemId,
                  resolvedVariant.variantId,
                  alloc.sourceLocationId || '',
                );
                stagedByDonorKey.set(
                  donorKey,
                  roundStockQty((stagedByDonorKey.get(donorKey) || 0) + alloc.transferQuantity),
                );
                createdTransfers.push({
                  transferNumber,
                  transferDate,
                  sourceProjectId: alloc.sourceProjectId,
                  sourceProjectName: alloc.sourceProjectName,
                  sourceLocationId: alloc.sourceLocationId || undefined,
                  sourceLocationName: alloc.sourceLocationName || undefined,
                  destinationProjectId: project.projectId,
                  destinationProjectName: project.projectName,
                  destinationLocationId: loc.locationId,
                  destinationLocationName: loc.locationName,
                  itemId: item.itemId,
                  itemCode: item.itemCode,
                  itemName: item.itemName,
                  categoryName: item.categoryName,
                  variantId: resolvedVariant.variantId || undefined,
                  variantSku: resolvedVariant.variantSku || undefined,
                  sourceAvailableQty: alloc.closingStock,
                  transferQuantity: alloc.transferQuantity,
                  unit: item.unit,
                  status: 'Received / Completed',
                  dispatchedBy: operator.userName,
                  dispatchDate: transferDate,
                  receivedBy: operator.userName,
                  receivedDate: transferDate,
                  approvedBy: operator.userName,
                  approvalDate: transferDate,
                  postedBy: operator.userName,
                  postedByEmail: operator.email,
                  postedAt: now,
                  submittedBy: operator.userName,
                  submittedAt: now,
                  documentLink: docLink,
                  remarks:
                    alloc.remarks ||
                    `Auto-posted for outward issue ${issueNumber} (shortage fulfilment)`,
                  createdBy: operator.userName,
                  createdByEmail: operator.email,
                  createdAt: now,
                  relatedIssueNumber: issueNumber,
                  sheetSyncStatus: 'pending',
                });
              }
            }

            const entry: OutwardStockEntry = {
              issueNumber,
              requisitionNo: batchRequisitionNo,
              requisitionDate: reqDate,
              projectId: project.projectId,
              projectName: project.projectName,
              employeeName: emp.employeeName,
              employeeId: emp.employeeId,
              itemId: item.itemId,
              itemCode: item.itemCode,
              itemName: item.itemName,
              categoryName: item.categoryName,
              variantId: resolvedVariant.variantId || undefined,
              variantSku: resolvedVariant.variantSku || undefined,
              requiredQuantity: reqQty,
              issuedQuantity: issQty,
              unit: item.unit,
              dispatchDate: shouldDispatch ? rawDispDate || reqDate : '',
              approvedBy: shouldDispatch ? operator.userName : '',
              approvalStatus: shouldDispatch ? 'Approved' : 'Pending',
              dispatchStatus: shouldDispatch ? 'Dispatched' : 'Draft',
              receivedDate: shouldDispatch ? rawRecDate : '',
              documentLink: docLink,
              enteredBy: operator.userName,
              entryTimestamp: now,
              createdByEmail: operator.email,
              postedBy: shouldDispatch ? operator.userName : undefined,
              postedByEmail: shouldDispatch ? operator.email : undefined,
              postedAt: shouldDispatch ? now : undefined,
              remarks: String(line.remarks ?? body.remarks ?? '').trim(),
              locationId: loc.locationId,
              locationName: loc.locationName,
              sheetSyncStatus: 'pending',
            };
            created.push(entry);
          }

          // Commit only after every outward line and transfer allocation passes validation
          db.outwardsStock.push(...created);
          for (const trf of createdTransfers) {
            db.interProjectTransfers.unshift(trf);
          }
          db.stockSummary = buildStockSummaryRows(db);

          if (docLink) {
            const linkedDoc = db.documents.find((d) => d.driveUrl === docLink);
            if (linkedDoc) {
              linkedDoc.reviewStatus = 'Posted';
              linkedDoc.relatedTransactionId = created.map((e) => e.issueNumber).join(', ');
              if (!linkedDoc.projectId) {
                linkedDoc.projectId = project.projectId;
                linkedDoc.projectName = project.projectName;
              }
            }
          }

          const createdTransferNumbers = createdTransfers.map((t) => t.transferNumber);
          const actorTag = `${operator.userName}${operator.email ? ` <${operator.email}>` : ''}`;
          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: shouldDispatch ? 'POST_MATERIAL_ISSUE' : 'CREATE_REQUISITION_DRAFT',
            entityType: 'OutwardsStock',
            entityId: created[0].issueNumber,
            details: `${shouldDispatch ? 'Posted' : 'Saved draft'} ${batchRequisitionNo} (${created.map((e) => e.issueNumber).join(', ')}) for ${project.projectName} to ${emp.employeeName} · Status: ${shouldDispatch ? 'Posted' : 'Draft'} · By: ${actorTag}${createdTransferNumbers.length > 0 ? ` · Linked transfers: ${createdTransferNumbers.join(', ')}` : ''}`,
          });

          for (const trf of createdTransfers) {
            appendAuditLog(db, {
              userId: operator.userId,
              userName: operator.userName,
              action: 'POST_TRANSFER',
              entityType: 'InterProjectTransfer',
              entityId: trf.transferNumber,
              details: `Auto-posted ${trf.transferNumber} (Posted) for ${trf.relatedIssueNumber}: ${trf.transferQuantity} ${trf.unit} of ${trf.itemCode} — ${trf.itemName}${trf.variantSku ? ` [${trf.variantSku}]` : ''} from ${trf.sourceProjectId} to ${trf.destinationProjectId} · By: ${actorTag}`,
            });
          }

          return {
            entries: created.map((e) => ({ ...e })),
            createdTransfers: createdTransfers.map((t) => ({ ...t })),
            transferNumbers: createdTransferNumbers,
            requisitionNo: batchRequisitionNo,
            shouldDispatch,
            locationId: loc.locationId,
            locationName: loc.locationName,
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
            spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          };
        });
        } catch (dbErr) {
          releaseClientRequestId(reqClaimKey);
          throw dbErr;
        }

        const syncOutcome = await syncOutwardsToGas({
          gasUrl: persisted.gasUrl,
          entries: persisted.entries,
          operator,
          mode: 'create',
          createPayload: {
            requisitionNo: persisted.requisitionNo,
            requisitionDate: reqDate,
            projectId: projId,
            locationId: persisted.locationId,
            locationName: persisted.locationName,
            employeeId: empId,
            dispatchDate: rawDispDate || reqDate,
            receivedDate: rawRecDate,
            documentLink: docLink,
            confirmDispatchNow: persisted.shouldDispatch,
            adminOverrideRequested: false,
            remarks: String(body.remarks || '').trim(),
            lines: persisted.entries.map((e) => ({
              issueNumber: e.issueNumber,
              itemId: e.itemId,
              variantId: e.variantId || undefined,
              variantSku: e.variantSku || undefined,
              requiredQuantity: e.requiredQuantity,
              issuedQuantity: e.issuedQuantity,
              remarks: e.remarks,
            })),
          },
        });

        const finalEntries = await runWithDbLock((db) => {
          const applied = applyOutwardSyncOutcomeToDb(
            db,
            persisted.entries.map((e) => e.issueNumber),
            syncOutcome,
          );
          if (!syncOutcome.synced) {
            appendAuditLog(db, {
              userId: operator.userId,
              userName: operator.userName,
              action: 'OUTWARD_SHEET_SYNC_FAILED',
              entityType: 'OutwardsStock',
              entityId: persisted.entries[0].issueNumber,
              details: `Saved in DB; Google Sheets sync ${syncOutcome.status}: ${syncOutcome.error || 'Unknown error'}`,
            });
          }
          return applied;
        });

        let finalTransfers: InterProjectTransferEntry[] = [];
        let transferSheetSynced: boolean | undefined;
        let transferSyncStatus: SheetSyncStatus | undefined;
        let transferSyncError: string | undefined;

        if (persisted.createdTransfers.length > 0) {
          const trfOutcome = await syncTransfersToGas({
            gasUrl: persisted.gasUrl,
            entries: persisted.createdTransfers,
            operator,
          });
          const updatedList = await runWithDbLock((db) =>
            applyTransferSyncOutcomeToDb(db, persisted.transferNumbers, trfOutcome),
          );
          const updatedByNo = new Map(updatedList.map((t) => [t.transferNumber, t]));
          finalTransfers = persisted.createdTransfers.map(
            (t) => updatedByNo.get(t.transferNumber) || t,
          );
          transferSheetSynced = trfOutcome.synced;
          transferSyncStatus = trfOutcome.status;
          transferSyncError = trfOutcome.synced ? undefined : trfOutcome.error;
        }

        res.status(201).json({
          entries: finalEntries,
          requisitionNo: persisted.requisitionNo,
          sheetName: OUTWARDS_STOCK_SHEET_NAME,
          databaseSaved: true,
          sheetSynced: syncOutcome.synced,
          syncStatus: syncOutcome.status,
          syncError: syncOutcome.synced ? undefined : syncOutcome.error,
          lastSyncedAt: syncOutcome.syncedAt,
          spreadsheetId: persisted.spreadsheetId,
          createdTransfers: finalTransfers,
          transferNumbers: persisted.transferNumbers,
          transferSheetName:
            finalTransfers.length > 0 ? INTER_PROJECT_TRANSFERS_SHEET_NAME : undefined,
          transferSheetSynced,
          transferSyncStatus,
          transferSyncError,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/outwards/sync-retry',
    requireAuth,
    requireAnyGranularPermission(['outwards.add', 'outwards.edit']),
    async (req: AuthedRequest, res) => {
      try {
        const requestedIssue = String((req.body as { issueNumber?: string } | undefined)?.issueNumber || '').trim();
        const snapshot = loadDatabase();
        const gasUrl = String(snapshot.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
        const operator = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.userName,
          role: req.sessionUser!.role,
          email: req.sessionUser!.email,
        };

        const userScope = resolveUserLocationScope(req.sessionUser!, snapshot.locations || []);
        const candidates = snapshot.outwardsStock.filter((row) => {
          if (requestedIssue) return row.issueNumber === requestedIssue;
          return (
            normalizeOutwardSyncStatus(row) !== 'synced' &&
            isLocationIdAuthorized(userScope, row.locationId)
          );
        });
        if (requestedIssue && candidates.length > 0 && !isLocationIdAuthorized(userScope, candidates[0].locationId)) {
          res.status(403).json({ error: AUTH_ERROR_MESSAGES.LOCATION_DENIED });
          return;
        }

        if (requestedIssue && candidates.length === 0) {
          res.status(404).json({ error: `Outward issue "${requestedIssue}" not found.` });
          return;
        }
        if (candidates.length === 0) {
          res.json({
            ok: true,
            attempted: 0,
            syncedCount: 0,
            failedCount: 0,
            syncStatus: 'synced' as SheetSyncStatus,
            sheetSynced: true,
            errors: [],
            outwardsStock: enrichOutwardRows(snapshot),
          });
          return;
        }

        let syncedCount = 0;
        let failedCount = 0;
        const errors: Array<{ issueNumber: string; error: string }> = [];

        const batchOutcome = await syncOutwardsToGas({
          gasUrl,
          entries: candidates.map((c) => ({ ...c })),
          operator,
          mode: 'retry',
        });

        const updatedDb = await runWithDbLock((db) => {
          applyOutwardSyncOutcomeToDb(
            db,
            candidates.map((c) => c.issueNumber),
            batchOutcome,
          );
          if (batchOutcome.synced) {
            syncedCount = candidates.length;
            appendAuditLog(db, {
              userId: operator.userId,
              userName: operator.userName,
              action: 'OUTWARD_SHEET_SYNC_RETRY',
              entityType: 'OutwardsStock',
              entityId: requestedIssue || 'BATCH',
              details: `Synced ${syncedCount} outward stock row(s) to "${OUTWARDS_STOCK_SHEET_NAME}"`,
            });
          } else {
            failedCount = candidates.length;
            candidates.forEach((c) => {
              errors.push({
                issueNumber: c.issueNumber,
                error: batchOutcome.error || 'Google Sheets sync failed.',
              });
            });
          }
          db.stockSummary = buildStockSummaryRows(db);
          return db;
        });

        res.json({
          ok: failedCount === 0,
          attempted: candidates.length,
          syncedCount,
          failedCount,
          sheetSynced: failedCount === 0,
          syncStatus: failedCount === 0 ? 'synced' : batchOutcome.status,
          syncError: failedCount > 0 ? batchOutcome.error : undefined,
          errors,
          outwardsStock: enrichOutwardRows(updatedDb),
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 500)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/outwards/:issueNumber/action',
    requireAuth,
    requireGranularPermission('outwards.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const issueNumber = decodeURIComponent(req.params.issueNumber);
        const {
          action,
          issuedQuantity,
          dispatchDate,
          receivedDate,
          remarks,
          clientRequestId,
          adminOverrideRequested,
        } = (req.body || {}) as {
          action: 'post' | 'dispatch' | 'approve' | 'reject' | 'cancel';
          issuedQuantity?: number;
          dispatchDate?: string;
          receivedDate?: string;
          remarks?: string;
          clientRequestId?: string;
          adminOverrideRequested?: boolean;
        };

        if (action === 'approve' || action === 'reject') {
          res.status(400).json({
            error: 'Approval workflow has been removed. Use direct posting (Print Preview → Submit) instead.',
          });
          return;
        }
        if (!['post', 'dispatch', 'cancel'].includes(String(action))) {
          res.status(400).json({ error: 'Action must be post, dispatch, or cancel.' });
          return;
        }
        if (!isValidIsoDateOrEmpty(dispatchDate) || !isValidIsoDateOrEmpty(receivedDate)) {
          res.status(400).json({ error: 'Dates must be formatted as YYYY-MM-DD.' });
          return;
        }

        const operator = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.userName,
          role: req.sessionUser!.role,
          email: req.sessionUser!.email,
        };
        const isPostAction = action === 'post' || action === 'dispatch';
        const actClaimKey = claimClientRequestId(`outward_action:${issueNumber}`, operator.userId, clientRequestId);

        let persisted;
        try {
        persisted = await runWithDbLock((db) => {
          const entry = db.outwardsStock.find((o) => o.issueNumber === issueNumber);
          if (!entry) throw createHttpError('Outward issue record not found.', 404);
          assertSessionLocationWriteAllowed(req.sessionUser!, entry.locationId, db.locations || []);

          if (action === 'cancel' && entry.dispatchStatus === 'Dispatched' && operator.role !== 'Administrator') {
            throw createHttpError('Only Administrators can reverse/cancel a posted issue.', 403);
          }

          let nextIssuedQty = entry.issuedQuantity;
          if (issuedQuantity !== undefined) {
            const parsedIss = Number(issuedQuantity);
            if (!Number.isFinite(parsedIss) || parsedIss < 0 || parsedIss > entry.requiredQuantity) {
              throw createHttpError(
                `Issued quantity must be between 0 and required quantity (${entry.requiredQuantity}).`,
                400,
              );
            }
            nextIssuedQty = parsedIss;
          }

          const now = new Date().toISOString();
          if (isPostAction) {
            if (entry.approvalStatus === 'Rejected') {
              throw createHttpError('Cannot post a cancelled/rejected issue.', 400);
            }
            if (entry.dispatchStatus === 'Cancelled') {
              throw createHttpError('Cannot post a cancelled issue.', 400);
            }
            if (entry.dispatchStatus === 'Dispatched') {
              throw createHttpError(`Issue ${entry.issueNumber} is already Posted.`, 400);
            }
            const entryLocResolved = resolveEntryLocation(entry, db.locations || []);
            if (entryLocResolved.isUnspecified) {
              throw createHttpError(LOCATION_REQUIRED_MESSAGE, 400);
            }
            const locCheck = resolveActiveLocation(
              db,
              entryLocResolved.locationId || entry.locationId,
              'Receiving Location',
            );
            const stock = calculateProjectLocationItemStock({
              projectId: entry.projectId,
              locationIdOrName: locCheck.locationId,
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
            if (!check.valid) throw createHttpError(check.reason || 'Posting blocked.', 400);

            entry.approvalStatus = 'Approved';
            entry.approvedBy = operator.userName;
            entry.locationId = locCheck.locationId;
            entry.locationName = locCheck.locationName;
            entry.issuedQuantity = nextIssuedQty;
            entry.dispatchStatus = 'Dispatched';
            entry.dispatchDate = String(dispatchDate || '').trim() || now.slice(0, 10);
            entry.postedBy = operator.userName;
            entry.postedByEmail = operator.email;
            entry.postedAt = now;
            if (receivedDate !== undefined) entry.receivedDate = String(receivedDate).trim();
          } else if (action === 'cancel') {
            entry.dispatchStatus = 'Cancelled';
          }

          if (remarks !== undefined) entry.remarks = String(remarks);
          entry.modifiedBy = operator.userName;
          entry.modificationTime = now;
          entry.sheetSyncStatus = 'pending';
          db.stockSummary = buildStockSummaryRows(db);
          const logLoc = resolveEntryLocation(entry, db.locations || []);
          const actorTag = `${operator.userName}${operator.email ? ` <${operator.email}>` : ''}`;

          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: isPostAction ? 'POST_MATERIAL_ISSUE' : `OUTWARD_${action.toUpperCase()}`,
            entityType: 'OutwardsStock',
            entityId: entry.issueNumber,
            details: `${isPostAction ? 'Posted' : action} ${entry.issueNumber} (${entry.itemName}, qty: ${entry.issuedQuantity}) at ${logLoc.locationName}${logLoc.locationId ? ` (${logLoc.locationId})` : ''} · Status: ${isPostAction ? 'Posted' : 'Cancelled'} · By: ${actorTag}`,
          });

          return {
            entry: { ...entry },
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
            spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          };
        });
        } catch (dbErr) {
          releaseClientRequestId(actClaimKey);
          throw dbErr;
        }

        const syncOutcome = await syncOutwardsToGas({
          gasUrl: persisted.gasUrl,
          entries: [persisted.entry],
          operator,
          mode: 'action',
          actionPayload: {
            action: isPostAction ? 'dispatch' : action,
            issuedQuantity: persisted.entry.issuedQuantity,
            dispatchDate: persisted.entry.dispatchDate || undefined,
            receivedDate: persisted.entry.receivedDate || undefined,
            remarks: persisted.entry.remarks,
            adminOverrideRequested: Boolean(adminOverrideRequested),
          },
        });

        const [finalEntry] = await runWithDbLock((db) => {
          const applied = applyOutwardSyncOutcomeToDb(db, [persisted.entry.issueNumber], syncOutcome);
          if (!syncOutcome.synced) {
            appendAuditLog(db, {
              userId: operator.userId,
              userName: operator.userName,
              action: 'OUTWARD_SHEET_SYNC_FAILED',
              entityType: 'OutwardsStock',
              entityId: persisted.entry.issueNumber,
              details: `Action "${action}" saved in DB; Google Sheets sync ${syncOutcome.status}: ${syncOutcome.error || 'Unknown error'}`,
            });
          }
          return applied;
        });

        res.json({
          ...(finalEntry || persisted.entry),
          sheetName: OUTWARDS_STOCK_SHEET_NAME,
          databaseSaved: true,
          sheetSynced: syncOutcome.synced,
          syncStatus: syncOutcome.status,
          syncError: syncOutcome.synced ? undefined : syncOutcome.error,
          lastSyncedAt: syncOutcome.syncedAt,
          spreadsheetId: persisted.spreadsheetId,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/outwards/:issueNumber/fulfil-transfers',
    requireAuth,
    requireGranularPermission('transfers.add'),
    async (req: AuthedRequest, res) => {
      try {
        const issueNumber = decodeURIComponent(req.params.issueNumber || '').trim();
        const body = (req.body || {}) as {
          allocations?: PlannedTransferAllocation[];
          transferDate?: string;
          remarks?: string;
        };
        const allocations = Array.isArray(body.allocations) ? body.allocations : [];
        if (allocations.length === 0) {
          res
            .status(400)
            .json({ error: 'Select at least one source project and transfer quantity.' });
          return;
        }
        if (allocations.length > MAX_TRANSFER_BATCH_LINES) {
          res.status(400).json({
            error: `A single request supports up to ${MAX_TRANSFER_BATCH_LINES} source project allocations.`,
          });
          return;
        }
        const todayIso = new Date().toISOString().slice(0, 10);
        const transferDate = String(body.transferDate || todayIso).trim();
        if (!isValidIsoDateOrEmpty(transferDate) || !transferDate) {
          res.status(400).json({ error: 'Transfer date must be formatted as YYYY-MM-DD.' });
          return;
        }
        const sharedRemarks = String(body.remarks || '').trim();
        const operator = req.sessionUser!;

        const persisted = await runWithDbLock((db) => {
          const issue = db.outwardsStock.find((o) => o.issueNumber === issueNumber);
          if (!issue) {
            throw createHttpError(`Outward issue "${issueNumber}" not found.`, 404);
          }
          assertSessionLocationWriteAllowed(req.sessionUser!, issue.locationId, db.locations || [], 'outwards.edit');
          if (issue.dispatchStatus !== 'Draft' || issue.approvalStatus === 'Rejected') {
            throw createHttpError(
              `Transfers can only be attached to open pending/approved outward requisitions (${issue.issueNumber} is ${issue.approvalStatus} / ${issue.dispatchStatus}).`,
              400,
            );
          }

          db.interProjectTransfers = Array.isArray(db.interProjectTransfers)
            ? db.interProjectTransfers
            : [];

          const issueLoc = resolveEntryLocation(issue, db.locations || []);
          if (issueLoc.isUnspecified || !issueLoc.locationId) {
            throw createHttpError(
              `Assign an active Receiving Location to outward issue ${issue.issueNumber} before creating shortage-fulfilment transfers.`,
              400,
            );
          }
          const stock = calculateProjectLocationItemStock({
            projectId: issue.projectId,
            locationIdOrName: issueLoc.locationId,
            itemId: issue.itemId,
            variantId: issue.variantId || '',
            openingStock: db.openingStock,
            inwardsStock: db.inwardsStock,
            outwardsStock: db.outwardsStock,
            interProjectTransfers: db.interProjectTransfers,
            locations: db.locations || [],
          });
          const summary = summarizeLinkedTransfersForIssue(
            issue,
            db.interProjectTransfers,
            stock.closingStock,
          );
          const rawShortage = calculateLineShortage(
            stock.closingStock,
            Math.max(issue.requiredQuantity, issue.issuedQuantity),
          ).shortageQty;
          const uncoveredShortage = roundStockQty(
            Math.max(0, rawShortage - summary.totalIncomingActiveQty),
          );

          const donors = findDonorProjectsForItem({
            destinationProjectId: issue.projectId,
            destinationLocationId: issueLoc.locationId,
            locations: db.locations || [],
            itemId: issue.itemId,
            variantId: issue.variantId || '',
            projects: db.projects,
            openingStock: db.openingStock,
            inwardsStock: db.inwardsStock,
            outwardsStock: db.outwardsStock,
            interProjectTransfers: db.interProjectTransfers,
          });
          const item = db.items.find((i) => i.itemId === issue.itemId);
          const itemCode = item?.itemCode || issue.itemCode;
          const itemName = item?.itemName || issue.itemName;
          const categoryName = item?.categoryName || issue.categoryName;
          const unit = item?.unit || issue.unit || 'Nos';
          const itemLabel = `${itemCode} — ${itemName}${issue.variantSku ? ` [${issue.variantSku}]` : ''}`;

          const check = validateShortageAllocations({
            destinationProjectId: issue.projectId,
            destinationLocationId: issueLoc.locationId,
            locations: db.locations || [],
            itemId: issue.itemId,
            variantId: issue.variantId || '',
            itemLabel,
            unit,
            shortageQty: uncoveredShortage,
            allocations,
            donors,
            existingActiveLinkedTransfers: db.interProjectTransfers,
            relatedIssueNumber: issue.issueNumber,
          });
          if (!check.valid) {
            throw createHttpError(
              check.reason || 'Invalid stock transfer allocation.',
              check.statusCode || 400,
            );
          }

          const destProject = db.projects.find((p) => p.projectId === issue.projectId);
          const destProjectName = destProject?.projectName || issue.projectName;
          const now = new Date().toISOString();
          const numberPool = db.interProjectTransfers.map((t) => t.transferNumber);
          const createdEntries: InterProjectTransferEntry[] = [];

          for (const alloc of check.normalized) {
            assertSessionLocationWriteAllowed(
              req.sessionUser!,
              alloc.sourceLocationId,
              db.locations || [],
              'transfers.add',
            );
            const transferNumber = generateNextSequence('TRF', numberPool, transferDate);
            if (numberPool.some((n) => n.toLowerCase() === transferNumber.toLowerCase())) {
              throw createHttpError(`Duplicate Transfer Number ${transferNumber}.`, 409);
            }
            numberPool.push(transferNumber);
            createdEntries.push({
              transferNumber,
              transferDate,
              sourceProjectId: alloc.sourceProjectId,
              sourceProjectName: alloc.sourceProjectName,
              sourceLocationId: alloc.sourceLocationId || undefined,
              sourceLocationName: alloc.sourceLocationName || undefined,
              destinationProjectId: issue.projectId,
              destinationProjectName: destProjectName,
              destinationLocationId: issueLoc.locationId,
              destinationLocationName: issueLoc.locationName,
              itemId: issue.itemId,
              itemCode,
              itemName,
              categoryName,
              variantId: issue.variantId || undefined,
              variantSku: issue.variantSku || undefined,
              sourceAvailableQty: alloc.closingStock,
              transferQuantity: alloc.transferQuantity,
              unit,
              status: 'Received / Completed',
              dispatchedBy: operator.userName,
              dispatchDate: transferDate,
              receivedBy: operator.userName,
              receivedDate: transferDate,
              approvedBy: operator.userName,
              approvalDate: transferDate,
              postedBy: operator.userName,
              postedByEmail: operator.email,
              postedAt: now,
              submittedBy: operator.userName,
              submittedAt: now,
              documentLink: issue.documentLink || '',
              remarks:
                alloc.remarks ||
                sharedRemarks ||
                `Auto-posted for outward issue ${issue.issueNumber} (shortage fulfilment)`,
              createdBy: operator.userName,
              createdByEmail: operator.email,
              createdAt: now,
              relatedIssueNumber: issue.issueNumber,
              sheetSyncStatus: 'pending',
            });
          }

          for (const entry of createdEntries) {
            db.interProjectTransfers.unshift(entry);
          }
          db.stockSummary = buildStockSummaryRows(db);

          const transferNumbers = createdEntries.map((e) => e.transferNumber);
          const actorTag = `${operator.userName}${operator.email ? ` <${operator.email}>` : ''}`;
          for (const entry of createdEntries) {
            appendAuditLog(db, {
              userId: operator.userId,
              userName: operator.userName,
              action: 'POST_TRANSFER',
              entityType: 'InterProjectTransfer',
              entityId: entry.transferNumber,
              details: `Auto-posted ${entry.transferNumber} (Posted) for ${issue.issueNumber}: ${entry.transferQuantity} ${entry.unit} of ${entry.itemCode} — ${entry.itemName}${entry.variantSku ? ` [${entry.variantSku}]` : ''} from ${entry.sourceProjectId} to ${entry.destinationProjectId} · By: ${actorTag}`,
            });
          }
          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'OUTWARD_LINK_TRANSFER',
            entityType: 'OutwardsStock',
            entityId: issue.issueNumber,
            details: `Linked ${transferNumbers.length} shortage-fulfilment transfer(s) to ${issue.issueNumber}: ${transferNumbers.join(', ')}`,
          });

          return {
            issueNumber: issue.issueNumber,
            entries: createdEntries.map((e) => ({ ...e })),
            transferNumbers,
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
            spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          };
        });

        const syncOutcome = await syncTransfersToGas({
          gasUrl: persisted.gasUrl,
          entries: persisted.entries,
          operator,
        });
        const updatedList = await runWithDbLock((db) =>
          applyTransferSyncOutcomeToDb(db, persisted.transferNumbers, syncOutcome),
        );
        const updatedByNo = new Map(updatedList.map((e) => [e.transferNumber, e]));
        const finalEntries = persisted.entries.map(
          (e) => updatedByNo.get(e.transferNumber) || e,
        );

        res.status(201).json({
          issueNumber: persisted.issueNumber,
          entries: finalEntries,
          transferNumbers: persisted.transferNumbers,
          count: finalEntries.length,
          sheetName: INTER_PROJECT_TRANSFERS_SHEET_NAME,
          databaseSaved: true,
          sheetSynced: syncOutcome.synced,
          syncStatus: syncOutcome.status,
          syncError: syncOutcome.synced ? undefined : syncOutcome.error,
          lastSyncedAt: syncOutcome.syncedAt,
          spreadsheetId: persisted.spreadsheetId,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/outwards/:issueNumber',
    requireAuth,
    requireGranularPermission('outwards.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const issueNumber = decodeURIComponent(req.params.issueNumber);
        const body = (req.body || {}) as {
          requisitionNo?: string;
          requisitionDate?: string;
          locationId?: string;
          requiredQuantity?: number;
          issuedQuantity?: number;
          dispatchDate?: string;
          receivedDate?: string;
          remarks?: string;
        };

        if (
          !isValidIsoDateOrEmpty(body.requisitionDate) ||
          !isValidIsoDateOrEmpty(body.dispatchDate) ||
          !isValidIsoDateOrEmpty(body.receivedDate)
        ) {
          res.status(400).json({ error: 'Dates must be formatted as YYYY-MM-DD.' });
          return;
        }

        const operator = {
          userId: req.sessionUser!.userId,
          userName: req.sessionUser!.userName,
          role: req.sessionUser!.role,
          email: req.sessionUser!.email,
        };

        const persisted = await runWithDbLock((db) => {
          const entry = db.outwardsStock.find((o) => o.issueNumber === issueNumber);
          if (!entry) throw createHttpError('Outward issue record not found.', 404);
          assertSessionLocationWriteAllowed(req.sessionUser!, entry.locationId, db.locations || []);

          const isFinalized = entry.dispatchStatus === 'Dispatched' || entry.dispatchStatus === 'Cancelled';
          const prevLocResolved = resolveEntryLocation(entry, db.locations || []);
          const allowFinalizedMissingLocFix =
            isFinalized &&
            prevLocResolved.isUnspecified &&
            operator.role === 'Administrator' &&
            body.locationId !== undefined;

          if (
            isFinalized &&
            (body.requiredQuantity !== undefined ||
              body.issuedQuantity !== undefined ||
              body.requisitionNo !== undefined ||
              body.requisitionDate !== undefined ||
              (body.locationId !== undefined && !allowFinalizedMissingLocFix))
          ) {
            throw createHttpError(
              `Only Received Date and Remarks can be edited after an issue is ${entry.dispatchStatus}.`,
              400,
            );
          }

          let nextLoc: { locationId: string; locationName: string } | undefined;
          if (!isFinalized) {
            // Location is mandatory on every edit of an open outward transaction.
            nextLoc = resolveActiveLocation(
              db,
              body.locationId !== undefined ? body.locationId : entry.locationId,
              'Receiving Location',
            );
            assertSessionLocationWriteAllowed(req.sessionUser!, nextLoc.locationId, db.locations || [], 'outwards.edit');
          } else if (allowFinalizedMissingLocFix) {
            nextLoc = resolveActiveLocation(db, body.locationId, 'Receiving Location');
            assertSessionLocationWriteAllowed(req.sessionUser!, nextLoc.locationId, db.locations || [], 'outwards.edit');
          }
          const effectiveLocId = nextLoc ? nextLoc.locationId : entry.locationId || '';

          const nextReqNo =
            body.requisitionNo !== undefined ? String(body.requisitionNo).trim() : entry.requisitionNo;
          if (!nextReqNo) throw createHttpError('Requisition No cannot be empty.', 400);
          if (
            nextReqNo.toLowerCase() !== entry.requisitionNo.toLowerCase() ||
            (nextLoc && nextLoc.locationId !== (entry.locationId || ''))
          ) {
            const others = db.outwardsStock.filter((o) => o !== entry);
            const dup = isDuplicateOutwardSubmission(
              {
                requisitionNo: nextReqNo,
                projectId: entry.projectId,
                locationId: effectiveLocId || undefined,
                itemId: entry.itemId,
                variantId: entry.variantId,
              },
              others,
            );
            if (dup.duplicate) throw createHttpError(dup.reason || 'Duplicate requisition entry.', 409);
          }

          const nextReqQty =
            body.requiredQuantity !== undefined ? Number(body.requiredQuantity) : entry.requiredQuantity;
          const nextIssQty =
            body.issuedQuantity !== undefined ? Number(body.issuedQuantity) : entry.issuedQuantity;
          if (!Number.isFinite(nextReqQty) || nextReqQty <= 0 || !Number.isFinite(nextIssQty) || nextIssQty < 0) {
            throw createHttpError('Required quantity must be > 0 and issued quantity must be >= 0.', 400);
          }
          if (!isFinalized) {
            const stock = calculateProjectLocationItemStock({
              projectId: entry.projectId,
              locationIdOrName: effectiveLocId,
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
              requiredQuantity: nextReqQty,
              issuedQuantity: nextIssQty,
              enforceAvailableStock: nextIssQty > 0,
              allowNegativeOverride: false,
              adminOverrideRequested: false,
              userRole: operator.role,
              locationLabel: stock.location.locationName,
            });
            if (!check.valid) throw createHttpError(check.reason || 'Invalid outward quantities.', 400);
          }

          entry.requisitionNo = nextReqNo;
          if (body.requisitionDate !== undefined && String(body.requisitionDate).trim()) {
            entry.requisitionDate = String(body.requisitionDate).trim();
          }
          if (!isFinalized) {
            if (nextLoc) {
              entry.locationId = nextLoc.locationId;
              entry.locationName = nextLoc.locationName;
            }
            entry.requiredQuantity = nextReqQty;
            entry.issuedQuantity = nextIssQty;
            if (body.dispatchDate !== undefined) entry.dispatchDate = String(body.dispatchDate).trim();
          } else if (allowFinalizedMissingLocFix && nextLoc) {
            entry.locationId = nextLoc.locationId;
            entry.locationName = nextLoc.locationName;
          }
          if (body.receivedDate !== undefined) entry.receivedDate = String(body.receivedDate).trim();
          if (body.remarks !== undefined) entry.remarks = String(body.remarks);
          entry.modifiedBy = operator.userName;
          entry.modificationTime = new Date().toISOString();
          entry.sheetSyncStatus = 'pending';
          db.stockSummary = buildStockSummaryRows(db);
          const finalLoc = resolveEntryLocation(entry, db.locations || []);

          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'UPDATE_OUTWARD',
            entityType: 'OutwardsStock',
            entityId: entry.issueNumber,
            details: `Updated ${entry.issueNumber} (Req: ${entry.requisitionNo}, Location: ${prevLocResolved.locationName} -> ${finalLoc.locationName}${finalLoc.locationId ? ` (${finalLoc.locationId})` : ''}, ReqQty: ${entry.requiredQuantity}, IssQty: ${entry.issuedQuantity})`,
          });

          return {
            entry: { ...entry },
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
            spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          };
        });

        const syncOutcome = await syncOutwardsToGas({
          gasUrl: persisted.gasUrl,
          entries: [persisted.entry],
          operator,
          mode: 'edit',
          editPayload: body as Record<string, unknown>,
        });

        const [finalEntry] = await runWithDbLock((db) =>
          applyOutwardSyncOutcomeToDb(db, [persisted.entry.issueNumber], syncOutcome),
        );

        res.json({
          ...(finalEntry || persisted.entry),
          sheetName: OUTWARDS_STOCK_SHEET_NAME,
          databaseSaved: true,
          sheetSynced: syncOutcome.synced,
          syncStatus: syncOutcome.status,
          syncError: syncOutcome.synced ? undefined : syncOutcome.error,
          lastSyncedAt: syncOutcome.syncedAt,
          spreadsheetId: persisted.spreadsheetId,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  // Next sequential number preview (GRN / ISS / TRF)
  app.post(
    '/api/numbers/next',
    requireAuth,
    requireAnyGranularPermission(['inwards.add', 'inwards.edit', 'outwards.add', 'outwards.edit', 'transfers.add', 'transfers.edit']),
    (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as { prefix?: string; date?: string };
        const prefix =
          body.prefix === 'ISS' ? 'ISS' : body.prefix === 'TRF' ? 'TRF' : 'GRN';
        const db = loadDatabase();
        const existing =
          prefix === 'ISS'
            ? db.outwardsStock.map((o) => o.issueNumber)
            : prefix === 'TRF'
              ? (db.interProjectTransfers || []).map((t) => t.transferNumber)
              : db.inwardsStock.map((i) => i.grnNo);
        const number = generateNextSequence(prefix, existing, body.date || new Date());
        res.json({ ok: true, number });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  // Supporting Document Upload (stores file safely on server and logs in Document Register)
  app.post(
    '/api/documents',
    requireAuth,
    requireGranularPermission('documents.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as {
          fileName?: string;
          base64?: string;
          base64Pdf?: string;
          documentType?: string;
          documentNumber?: string;
          documentDate?: string;
          projectId?: string;
          relatedTransactionId?: string;
          remarks?: string;
        };
        const rawFileName = String(body.fileName || '').trim();
        const rawBase64 = String(body.base64 || body.base64Pdf || '').trim();
        if (!rawFileName || !rawBase64) {
          res.status(400).json({ error: 'fileName and base64 file content are required.' });
          return;
        }
        const ext = path.extname(rawFileName).toLowerCase();
        const allowedExts = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.xlsx', '.docx']);
        if (!allowedExts.has(ext)) {
          res.status(400).json({
            error: 'Unsupported file type. Upload PDF, PNG, JPG, WEBP, XLSX, or DOCX.',
          });
          return;
        }
        const cleanB64 = rawBase64.includes(',') ? rawBase64.split(',')[1] : rawBase64;
        const approxBytes = Math.floor((cleanB64.length * 3) / 4);
        if (approxBytes <= 0 || approxBytes > 15 * 1024 * 1024) {
          res.status(400).json({ error: 'Uploaded file must be between 1 byte and 15 MB.' });
          return;
        }
        const folderByType: Record<DocumentType, string> = {
          'Purchase Order': 'Stock Management/Documents/Purchase Orders',
          GRN: 'Stock Management/Documents/GRN',
          Requisition: 'Stock Management/Documents/Requisitions',
          'Materials Dispatch': 'Stock Management/Documents/Materials Dispatch',
          'Inter-Project Transfer': 'Stock Management/Documents/Inter-Project Transfers',
        };
        const requestedType = String(body.documentType || 'Inter-Project Transfer').trim() as DocumentType;
        const documentType: DocumentType =
          requestedType in folderByType ? requestedType : 'Inter-Project Transfer';
        const folderSubpath = folderByType[documentType];

        const stored = saveUploadedDocumentFile({
          folderSubpath,
          fileName: rawFileName,
          base64Content: rawBase64,
        });

        const operator = req.sessionUser!;
        const docRecord = await runWithDbLock((db) => {
          const projectId = String(body.projectId || '').trim();
          const proj = projectId ? db.projects.find((p) => p.projectId === projectId) : undefined;
          const docId = generateMasterCode(
            'DOC',
            db.documents.map((d) => d.documentId),
          );
          const nowIso = new Date().toISOString();
          const rec = {
            documentId: docId,
            documentType,
            documentNumber: String(body.documentNumber || '').trim() || docId,
            documentDate: String(body.documentDate || nowIso.slice(0, 10)).trim(),
            projectId: proj?.projectId || projectId,
            projectName: proj?.projectName || '',
            relatedTransactionId: String(body.relatedTransactionId || '').trim(),
            originalFileName: path.basename(rawFileName),
            driveFileId: stored.fileId,
            driveUrl: stored.publicUrl,
            driveFolderPath: folderSubpath,
            uploadDate: nowIso,
            uploadedBy: operator.userName,
            extractionStatus: 'Manual' as const,
            reviewStatus: 'Pending Review' as const,
            remarks: String(body.remarks || '').trim(),
          };
          db.documents.unshift(rec);
          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'UPLOAD_DOCUMENT',
            entityType: 'DocumentRecord',
            entityId: docId,
            details: `Uploaded ${documentType} document "${rec.originalFileName}"`,
          });
          return rec;
        });

        res.status(201).json({
          ok: true,
          documentId: docRecord.documentId,
          fileId: stored.fileId,
          fileUrl: stored.publicUrl,
          document: docRecord,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  // Inter-Project Stock Transfers (linked to "Inter-Project Transfers" sheet)
  app.get('/api/transfers', requireAuth, requireGranularPermission('transfers.view'), async (req: AuthedRequest, res) => {
    try {
      const db = loadDatabase();
      const gasUrl = String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
      const spreadsheetId = db.settings.spreadsheetId || STOCK_SPREADSHEET_ID;
      let syncedFromSheet = false;
      let syncWarning: string | undefined;

      if (isValidStockGasUrl(gasUrl)) {
        try {
          const fetched = await fetchTransfersFromGas(gasUrl, req.sessionUser!);
          if (fetched.interProjectTransfers !== null) {
            await runWithDbLock((liveDb) => {
              liveDb.interProjectTransfers = mergeTransfersFromSheet(
                liveDb.interProjectTransfers || [],
                fetched.interProjectTransfers || [],
              );
              liveDb.stockSummary = buildStockSummaryRows(liveDb);
            });
            syncedFromSheet = true;
          } else if (fetched.warning) {
            syncWarning = fetched.warning;
          }
        } catch (err) {
          syncWarning = `Unable to reach "${INTER_PROJECT_TRANSFERS_SHEET_NAME}" Google Sheet: ${(err as Error).message}`;
        }
      }

      const freshDb = loadDatabase();
      res.json({
        sheet: INTER_PROJECT_TRANSFERS_SHEET_NAME,
        syncedFromSheet,
        syncWarning,
        interProjectTransfers: enrichTransferRows(scopeDatabaseForSession(freshDb, req.sessionUser!)),
        spreadsheetId,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/transfers',
    requireAuth,
    requireGranularPermission('transfers.add'),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as {
          transferDate?: string;
          sourceProjectId?: string;
          sourceLocationId?: string;
          destinationProjectId?: string;
          destinationLocationId?: string;
          itemId?: string;
          variantId?: string;
          variantSku?: string;
          transferQuantity?: number;
          dispatchedBy?: string;
          receivedBy?: string;
          remarks?: string;
          documentLink?: string;
          relatedIssueNumber?: string;
          postNow?: boolean;
          submitForApproval?: boolean;
          clientRequestId?: string;
          lines?: Array<{
            itemId?: string;
            variantId?: string;
            variantSku?: string;
            transferQuantity?: number;
            remarks?: string;
          }>;
        };
        const operator = req.sessionUser!;
        const transferDate = String(body.transferDate || new Date().toISOString().slice(0, 10)).trim();
        const sourceProjectId = String(body.sourceProjectId || '').trim();
        const destinationProjectId = String(body.destinationProjectId || '').trim();
        const documentLink = String(body.documentLink || '').trim();
        const relatedIssueNumber = String(body.relatedIssueNumber || '').trim().slice(0, 80);
        const postNow = Boolean(body.postNow) || Boolean(body.submitForApproval);
        const headerRemarks = String(body.remarks || '').trim();
        const dispatchedBy = String(body.dispatchedBy || '').trim();
        const receivedBy = String(body.receivedBy || '').trim();

        const hasLinesProp = Object.prototype.hasOwnProperty.call(body, 'lines');
        const rawLines = hasLinesProp
          ? Array.isArray(body.lines)
            ? body.lines
            : null
          : [
              {
                itemId: body.itemId,
                variantId: body.variantId,
                variantSku: body.variantSku,
                transferQuantity: body.transferQuantity,
                remarks: headerRemarks,
              },
            ];

        if (!rawLines || rawLines.length === 0) {
          res.status(400).json({ error: 'Add at least one item line to transfer.' });
          return;
        }
        if (rawLines.length > MAX_TRANSFER_BATCH_LINES) {
          res.status(400).json({
            error: `A single transfer submission supports up to ${MAX_TRANSFER_BATCH_LINES} item lines.`,
          });
          return;
        }
        if (documentLink && !isSafeDocumentLink(documentLink)) {
          res.status(400).json({
            error: 'Document Link must be a valid uploaded document path or http(s) URL.',
          });
          return;
        }

        const trfClaimKey = claimClientRequestId('transfer_create', operator.userId, body.clientRequestId);
        let persisted;
        try {
        persisted = await runWithDbLock((db) => {
          db.interProjectTransfers = Array.isArray(db.interProjectTransfers)
            ? db.interProjectTransfers
            : [];

          const sourceProject = db.projects.find((p) => p.projectId === sourceProjectId);
          if (!sourceProject) {
            throw createHttpError(`Source Project "${sourceProjectId}" not found in Project Master.`, 400);
          }
          const destProject = db.projects.find((p) => p.projectId === destinationProjectId);
          if (!destProject) {
            throw createHttpError(
              `Destination Project "${destinationProjectId}" not found in Project Master.`,
              400,
            );
          }
          const srcLoc = resolveActiveLocation(db, body.sourceLocationId, 'Source Location');
          const dstLoc = resolveActiveLocation(db, body.destinationLocationId, 'Destination Location');
          assertSessionLocationWriteAllowed(req.sessionUser!, srcLoc.locationId, db.locations || [], 'transfers.add');
          const locIndex = buildLocationIndex(db.locations || []);

          const multi = rawLines.length > 1;
          const resolvedLines: Array<{
            item: ItemMaster;
            resolvedVariant: { variantId: string; variantSku: string };
            transferQuantity: number;
            availableStock: number;
            remarks: string;
          }> = [];

          for (let i = 0; i < rawLines.length; i += 1) {
            const rawLine = rawLines[i] || {};
            const prefix = multi ? `Line ${i + 1}: ` : '';
            const itemId = String(rawLine.itemId || '').trim();
            if (!itemId) {
              throw createHttpError(`${prefix}Select an Item to transfer.`, 400);
            }
            const item = db.items.find((it) => it.itemId === itemId);
            if (!item) {
              throw createHttpError(`${prefix}Item "${itemId}" not found in Item Master.`, 400);
            }
            let resolvedVariant: { variantId: string; variantSku: string };
            try {
              resolvedVariant = resolveLineVariant(db, item, rawLine.variantId, rawLine.variantSku);
            } catch (varErr) {
              throw createHttpError(`${prefix}${(varErr as Error).message}`, 400);
            }
            const stock = calculateProjectLocationItemStock({
              projectId: sourceProject.projectId,
              locationIdOrName: srcLoc.locationId,
              itemId: item.itemId,
              variantId: resolvedVariant.variantId,
              openingStock: db.openingStock,
              inwardsStock: db.inwardsStock,
              outwardsStock: db.outwardsStock,
              interProjectTransfers: db.interProjectTransfers,
              locationIndex: locIndex,
            });
            const rawQty = rawLine.transferQuantity;
            const transferQuantity =
              rawQty === undefined || rawQty === null || String(rawQty).trim() === ''
                ? NaN
                : Number(rawQty);
            const lineRemarks =
              rawLine.remarks !== undefined && String(rawLine.remarks).trim() !== ''
                ? String(rawLine.remarks).trim()
                : headerRemarks;

            resolvedLines.push({
              item,
              resolvedVariant,
              transferQuantity,
              availableStock: stock.closingStock,
              remarks: lineRemarks,
            });
          }

          const batchValidation = validateTransferBatchLines({
            sourceProjectId: sourceProject.projectId,
            destinationProjectId: destProject.projectId,
            sourceLocationId: srcLoc.locationId,
            destinationLocationId: dstLoc.locationId,
            sourceLocationLabel: srcLoc.locationName,
            destinationLocationLabel: dstLoc.locationName,
            requireLocations: true,
            transferDate,
            documentLink,
            lines: resolvedLines.map((rl) => ({
              itemId: rl.item.itemId,
              itemLabel: `${rl.item.itemCode} — ${rl.item.itemName}${rl.resolvedVariant.variantSku ? ` [${rl.resolvedVariant.variantSku}]` : ''}`,
              variantTracking: rl.item.variantTracking,
              variantId: rl.resolvedVariant.variantId || undefined,
              transferQuantity: rl.transferQuantity,
              availableStock: rl.availableStock,
            })),
          });
          if (!batchValidation.valid) {
            throw createHttpError(batchValidation.reason || 'Invalid stock transfer request.', 400);
          }

          // Prevent duplicate submission reusing the same uploaded supporting document for the same route/item/variant
          if (documentLink) {
            for (let i = 0; i < resolvedLines.length; i += 1) {
              const rl = resolvedLines[i];
              const dupDoc = db.interProjectTransfers.find(
                (t) =>
                  t.status !== 'Rejected' &&
                  t.status !== 'Cancelled' &&
                  String(t.documentLink || '').trim() === documentLink &&
                  t.sourceProjectId === sourceProject.projectId &&
                  t.destinationProjectId === destProject.projectId &&
                  resolveEntryLocation({ locationId: t.sourceLocationId, locationName: t.sourceLocationName }, locIndex).key === srcLoc.locationId &&
                  resolveEntryLocation({ locationId: t.destinationLocationId, locationName: t.destinationLocationName }, locIndex).key === dstLoc.locationId &&
                  t.itemId === rl.item.itemId &&
                  String(t.variantId || '') === rl.resolvedVariant.variantId,
              );
              if (dupDoc) {
                const prefix = multi ? `Line ${i + 1}: ` : '';
                throw createHttpError(
                  `${prefix}Duplicate transfer detected: supporting document is already linked to ${dupDoc.transferNumber}.`,
                  409,
                );
              }
            }
          }

          // Prevent duplicate active transfers for the same linked outward issue, route, and item/variant
          if (relatedIssueNumber) {
            const relKey = relatedIssueNumber.toLowerCase();
            for (let i = 0; i < resolvedLines.length; i += 1) {
              const rl = resolvedLines[i];
              const dupLinked = db.interProjectTransfers.find(
                (t) =>
                  ACTIVE_LINKED_TRANSFER_STATUSES.has(normalizeTransferStatus(t.status)) &&
                  String(t.relatedIssueNumber || '').trim().toLowerCase() === relKey &&
                  t.sourceProjectId === sourceProject.projectId &&
                  t.destinationProjectId === destProject.projectId &&
                  resolveEntryLocation({ locationId: t.sourceLocationId, locationName: t.sourceLocationName }, locIndex).key === srcLoc.locationId &&
                  resolveEntryLocation({ locationId: t.destinationLocationId, locationName: t.destinationLocationName }, locIndex).key === dstLoc.locationId &&
                  t.itemId === rl.item.itemId &&
                  String(t.variantId || '') === rl.resolvedVariant.variantId,
              );
              if (dupLinked) {
                const prefix = multi ? `Line ${i + 1}: ` : '';
                throw createHttpError(
                  `${prefix}An active transfer (${dupLinked.transferNumber}) from ${sourceProject.projectId} (${srcLoc.locationName}) already exists for outward issue ${relatedIssueNumber}.`,
                  409,
                );
              }
            }
          }

          const now = new Date().toISOString();
          const initialStatus = postNow ? 'Received / Completed' : 'Draft';
          const safeDocHref = getSafeDocumentHref(documentLink) || '';
          const numberPool = db.interProjectTransfers.map((t) => t.transferNumber);
          const createdEntries: InterProjectTransferEntry[] = [];

          for (const rl of resolvedLines) {
            const transferNumber = generateNextSequence('TRF', numberPool, transferDate);
            if (numberPool.some((n) => n.toLowerCase() === transferNumber.toLowerCase())) {
              throw createHttpError(`Duplicate Transfer Number ${transferNumber}.`, 409);
            }
            numberPool.push(transferNumber);
            createdEntries.push({
              transferNumber,
              transferDate,
              sourceProjectId: sourceProject.projectId,
              sourceProjectName: sourceProject.projectName,
              sourceLocationId: srcLoc.locationId,
              sourceLocationName: srcLoc.locationName,
              destinationProjectId: destProject.projectId,
              destinationProjectName: destProject.projectName,
              destinationLocationId: dstLoc.locationId,
              destinationLocationName: dstLoc.locationName,
              itemId: rl.item.itemId,
              itemCode: rl.item.itemCode,
              itemName: rl.item.itemName,
              categoryName: rl.item.categoryName,
              variantId: rl.resolvedVariant.variantId || undefined,
              variantSku: rl.resolvedVariant.variantSku || undefined,
              sourceAvailableQty: rl.availableStock,
              transferQuantity: Number(rl.transferQuantity.toFixed(4)),
              unit: rl.item.unit,
              status: initialStatus,
              dispatchedBy: postNow ? dispatchedBy || operator.userName : dispatchedBy,
              dispatchDate: postNow ? transferDate : '',
              receivedBy: postNow ? receivedBy || operator.userName : receivedBy,
              receivedDate: postNow ? transferDate : '',
              approvedBy: postNow ? operator.userName : '',
              approvalDate: postNow ? transferDate : '',
              postedBy: postNow ? operator.userName : undefined,
              postedByEmail: postNow ? operator.email : undefined,
              postedAt: postNow ? now : undefined,
              submittedBy: postNow ? operator.userName : undefined,
              submittedAt: postNow ? now : undefined,
              documentLink: safeDocHref,
              remarks: rl.remarks,
              createdBy: operator.userName,
              createdByEmail: operator.email,
              createdAt: now,
              relatedIssueNumber: relatedIssueNumber || undefined,
              sheetSyncStatus: 'pending',
            });
          }

          // Commit all lines atomically after every line passed validation
          for (const entry of createdEntries) {
            db.interProjectTransfers.unshift(entry);
          }

          const createdNumbers = createdEntries.map((e) => e.transferNumber);
          if (safeDocHref && createdNumbers.length > 0) {
            const matchedDoc = db.documents.find(
              (d) => d.driveUrl === safeDocHref && !d.relatedTransactionId,
            );
            if (matchedDoc) {
              const joined = createdNumbers.join(', ');
              matchedDoc.relatedTransactionId =
                joined.length <= 120
                  ? joined
                  : `${createdNumbers[0]} – ${createdNumbers[createdNumbers.length - 1]}`;
              matchedDoc.documentNumber = createdNumbers[0];
              matchedDoc.reviewStatus = 'Posted';
            }
          }
          db.stockSummary = buildStockSummaryRows(db);
          const actorTag = `${operator.userName}${operator.email ? ` <${operator.email}>` : ''}`;

          for (const entry of createdEntries) {
            appendAuditLog(db, {
              userId: operator.userId,
              userName: operator.userName,
              action: postNow ? 'POST_TRANSFER' : 'CREATE_TRANSFER',
              entityType: 'InterProjectTransfer',
              entityId: entry.transferNumber,
              details: `${postNow ? 'Posted' : 'Created draft'} ${entry.transferNumber} (${postNow ? 'Posted' : 'Draft'}): ${entry.transferQuantity} ${entry.unit} of ${entry.itemCode} — ${entry.itemName}${entry.variantSku ? ` [${entry.variantSku}]` : ''} from ${sourceProject.projectId} (${srcLoc.locationName}) to ${destProject.projectId} (${dstLoc.locationName}) · By: ${actorTag}${multi ? ` [Batch of ${createdEntries.length}]` : ''}`,
            });
          }

          return {
            entries: createdEntries.map((e) => ({ ...e })),
            transferNumbers: createdNumbers,
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
            spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          };
        });
        } catch (dbErr) {
          releaseClientRequestId(trfClaimKey);
          throw dbErr;
        }

        const syncOutcome = await syncTransfersToGas({
          gasUrl: persisted.gasUrl,
          entries: persisted.entries,
          operator,
        });

        const updatedList = await runWithDbLock((db) =>
          applyTransferSyncOutcomeToDb(db, persisted.transferNumbers, syncOutcome),
        );
        const updatedByNo = new Map(updatedList.map((e) => [e.transferNumber, e]));
        const finalEntries = persisted.entries.map(
          (e) => updatedByNo.get(e.transferNumber) || e,
        );
        const primaryEntry = finalEntries[0];

        res.status(201).json({
          ...primaryEntry,
          entry: primaryEntry,
          entries: finalEntries,
          transferNumbers: persisted.transferNumbers,
          count: finalEntries.length,
          sheetName: INTER_PROJECT_TRANSFERS_SHEET_NAME,
          databaseSaved: true,
          sheetSynced: syncOutcome.synced,
          syncStatus: syncOutcome.status,
          syncError: syncOutcome.synced ? undefined : syncOutcome.error,
          lastSyncedAt: syncOutcome.syncedAt,
          spreadsheetId: persisted.spreadsheetId,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/transfers/sync-retry',
    requireAuth,
    requireAnyGranularPermission(['transfers.add', 'transfers.edit']),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as { transferNumber?: string };
        const singleNo = String(body.transferNumber || '').trim();
        const operator = req.sessionUser!;
        const db = loadDatabase();
        const gasUrl = String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim();
        const spreadsheetId = db.settings.spreadsheetId || STOCK_SPREADSHEET_ID;

        const allTransfers = db.interProjectTransfers || [];
        const userScope = resolveUserLocationScope(operator, db.locations || []);
        const targets = singleNo
          ? allTransfers.filter((t) => t.transferNumber === singleNo)
          : allTransfers.filter(
              (t) =>
                normalizeTransferSyncStatus(t) !== 'synced' &&
                (isLocationIdAuthorized(userScope, t.sourceLocationId) ||
                  isLocationIdAuthorized(userScope, t.destinationLocationId)),
            );
        if (
          singleNo &&
          targets.length > 0 &&
          !isLocationIdAuthorized(userScope, targets[0].sourceLocationId) &&
          !isLocationIdAuthorized(userScope, targets[0].destinationLocationId)
        ) {
          res.status(403).json({ error: AUTH_ERROR_MESSAGES.LOCATION_DENIED });
          return;
        }

        if (singleNo && targets.length === 0) {
          res.status(404).json({ error: `Transfer ${singleNo} not found.` });
          return;
        }
        if (targets.length === 0) {
          res.json({
            ok: true,
            sheetName: INTER_PROJECT_TRANSFERS_SHEET_NAME,
            attempted: 0,
            syncedCount: 0,
            failedCount: 0,
            sheetSynced: true,
            syncStatus: 'synced',
            spreadsheetId,
          });
          return;
        }

        const outcome = await syncTransfersToGas({
          gasUrl,
          entries: targets,
          operator,
        });

        await runWithDbLock((liveDb) => {
          applyTransferSyncOutcomeToDb(
            liveDb,
            targets.map((t) => t.transferNumber),
            outcome,
          );
          appendAuditLog(liveDb, {
            userId: operator.userId,
            userName: operator.userName,
            action: outcome.synced ? 'SYNC_TRANSFERS_SHEET' : 'SYNC_TRANSFERS_FAILED',
            entityType: 'InterProjectTransfer',
            entityId: singleNo || 'BATCH',
            details: outcome.synced
              ? `Synced ${targets.length} transfer(s) to "${INTER_PROJECT_TRANSFERS_SHEET_NAME}"`
              : `Sync failed for ${targets.length} transfer(s): ${outcome.error || 'Unknown error'}`,
          });
        });

        res.json({
          ok: outcome.synced,
          sheetName: INTER_PROJECT_TRANSFERS_SHEET_NAME,
          attempted: targets.length,
          syncedCount: outcome.synced ? targets.length : 0,
          failedCount: outcome.synced ? 0 : targets.length,
          sheetSynced: outcome.synced,
          syncStatus: outcome.status,
          syncError: outcome.synced ? undefined : outcome.error,
          lastSyncedAt: outcome.syncedAt,
          spreadsheetId,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 500)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/transfers/:transferNumber/action',
    requireAuth,
    requireGranularPermission('transfers.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const transferNumber = decodeURIComponent(req.params.transferNumber || '').trim();
        const body = (req.body || {}) as {
          action?: string;
          dispatchedBy?: string;
          dispatchDate?: string;
          receivedBy?: string;
          receivedDate?: string;
          reason?: string;
          remarks?: string;
          clientRequestId?: string;
        };
        const action = String(body.action || '').trim().toLowerCase() as TransferWorkflowAction;
        if (action === 'approve' || action === 'reject') {
          res.status(400).json({
            error: 'Approval workflow has been removed. Use direct posting (Print Preview → Submit) instead.',
          });
          return;
        }
        const validActions: TransferWorkflowAction[] = [
          'post',
          'submit',
          'dispatch',
          'receive',
          'cancel',
        ];
        if (!validActions.includes(action)) {
          res.status(400).json({ error: `Unsupported transfer action "${body.action || ''}".` });
          return;
        }
        const operator = req.sessionUser!;
        if (!canRolePerformTransferAction(operator.role, action)) {
          res.status(403).json({
            error: `Role "${operator.role}" is not authorized to ${action} inter-project transfers.`,
          });
          return;
        }
        if (!isValidIsoDateOrEmpty(body.dispatchDate) || !isValidIsoDateOrEmpty(body.receivedDate)) {
          res.status(400).json({ error: 'Dates must be formatted as YYYY-MM-DD.' });
          return;
        }

        const trfActClaimKey = claimClientRequestId(`transfer_action:${transferNumber}`, operator.userId, body.clientRequestId);
        let persisted;
        try {
        persisted = await runWithDbLock((db) => {
          const entry = (db.interProjectTransfers || []).find(
            (t) => t.transferNumber === transferNumber,
          );
          if (!entry) {
            throw createHttpError(`Transfer ${transferNumber} not found.`, 404);
          }
          const userScope = resolveUserLocationScope(req.sessionUser!, db.locations || []);
          if (!userScope.hasValidLocation) {
            throw createHttpError(AUTH_ERROR_MESSAGES.LOCATION_REQUIRED, 403);
          }
          const srcAllowed = isLocationIdAuthorized(userScope, entry.sourceLocationId);
          const dstAllowed = isLocationIdAuthorized(userScope, entry.destinationLocationId);
          if (action === 'receive') {
            if (!srcAllowed && !dstAllowed) {
              throw createHttpError(AUTH_ERROR_MESSAGES.LOCATION_DENIED, 403);
            }
          } else if (!srcAllowed) {
            throw createHttpError(AUTH_ERROR_MESSAGES.LOCATION_DENIED, 403);
          }
          const currentStatus = normalizeTransferStatus(entry.status);
          const effectiveAction: TransferWorkflowAction = action === 'submit' ? 'post' : action;
          const targetStatus = getTargetStatusForTransferAction(effectiveAction);
          if (!isValidTransferTransition(currentStatus, targetStatus)) {
            throw createHttpError(
              `Cannot perform "${effectiveAction}" on transfer ${transferNumber} while status is "${currentStatus}".`,
              409,
            );
          }

          const now = new Date().toISOString();
          const today = now.slice(0, 10);

          const needsSourceCheck =
            effectiveAction === 'dispatch' ||
            (effectiveAction === 'post' && currentStatus !== 'Dispatched / In Transit');

          if (needsSourceCheck) {
            const stock = calculateProjectLocationItemStock({
              projectId: entry.sourceProjectId,
              locationIdOrName: entry.sourceLocationId || entry.sourceLocationName || '',
              itemId: entry.itemId,
              variantId: entry.variantId || '',
              openingStock: db.openingStock,
              inwardsStock: db.inwardsStock,
              outwardsStock: db.outwardsStock,
              interProjectTransfers: db.interProjectTransfers || [],
              locations: db.locations || [],
            });
            if (entry.transferQuantity > stock.closingStock + 1e-6) {
              throw createHttpError(
                `Insufficient stock at ${entry.sourceProjectId} (${stock.location.locationName}). Available: ${stock.closingStock}, Transfer Qty: ${entry.transferQuantity}.`,
                400,
              );
            }
            entry.sourceAvailableQty = stock.closingStock;
          }

          if (effectiveAction === 'post') {
            entry.dispatchedBy =
              String(body.dispatchedBy || '').trim() || entry.dispatchedBy || operator.userName;
            entry.dispatchDate =
              entry.dispatchDate || String(body.dispatchDate || '').trim() || entry.transferDate || today;
            entry.receivedBy =
              String(body.receivedBy || '').trim() || entry.receivedBy || operator.userName;
            entry.receivedDate = String(body.receivedDate || '').trim() || today;
            entry.approvedBy = operator.userName;
            entry.approvalDate = today;
            entry.postedBy = operator.userName;
            entry.postedByEmail = operator.email;
            entry.postedAt = now;
            entry.submittedBy = entry.submittedBy || operator.userName;
            entry.submittedAt = entry.submittedAt || now;
          } else if (effectiveAction === 'dispatch') {
            entry.dispatchedBy =
              String(body.dispatchedBy || '').trim() || entry.dispatchedBy || operator.userName;
            entry.dispatchDate = String(body.dispatchDate || '').trim() || today;
          } else if (effectiveAction === 'receive') {
            entry.receivedBy =
              String(body.receivedBy || '').trim() || entry.receivedBy || operator.userName;
            entry.receivedDate = String(body.receivedDate || '').trim() || today;
            entry.postedBy = entry.postedBy || operator.userName;
            entry.postedByEmail = entry.postedByEmail || operator.email;
            entry.postedAt = entry.postedAt || now;
          } else if (effectiveAction === 'cancel') {
            const reason = String(body.reason || '').trim();
            entry.cancelledBy = operator.userName;
            entry.cancelledDate = today;
            entry.cancellationReason = reason || undefined;
            entry.statusReason = reason || undefined;
          }

          if (body.remarks !== undefined && String(body.remarks).trim()) {
            const extra = String(body.remarks).trim();
            entry.remarks =
              entry.remarks && effectiveAction === 'receive' && !entry.remarks.includes(extra)
                ? `${entry.remarks} | Receipt: ${extra}`
                : extra;
          }

          entry.status = targetStatus;
          entry.modifiedBy = operator.userName;
          entry.modificationTime = now;
          entry.sheetSyncStatus = 'pending';
          db.stockSummary = buildStockSummaryRows(db);
          const actorTag = `${operator.userName}${operator.email ? ` <${operator.email}>` : ''}`;

          const linkedNote =
            (effectiveAction === 'receive' || effectiveAction === 'post') && entry.relatedIssueNumber
              ? ` · Updated destination stock for linked outward issue ${entry.relatedIssueNumber}`
              : entry.relatedIssueNumber
                ? ` · For ${entry.relatedIssueNumber}`
                : '';

          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: `${effectiveAction.toUpperCase()}_TRANSFER`,
            entityType: 'InterProjectTransfer',
            entityId: transferNumber,
            details: `${transferNumber}: ${currentStatus} -> ${targetStatus === 'Received / Completed' ? 'Posted' : targetStatus} (${entry.transferQuantity} ${entry.unit}, ${entry.sourceProjectId} -> ${entry.destinationProjectId})${entry.statusReason ? ` · Reason: ${entry.statusReason}` : ''}${linkedNote} · By: ${actorTag}`,
          });

          return {
            entry: { ...entry },
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
            spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          };
        });
        } catch (dbErr) {
          releaseClientRequestId(trfActClaimKey);
          throw dbErr;
        }

        const syncOutcome = await syncTransfersToGas({
          gasUrl: persisted.gasUrl,
          entries: [persisted.entry],
          operator,
        });

        const [finalEntry] = await runWithDbLock((db) =>
          applyTransferSyncOutcomeToDb(db, [persisted.entry.transferNumber], syncOutcome),
        );

        res.json({
          ...(finalEntry || persisted.entry),
          entry: finalEntry || persisted.entry,
          sheetName: INTER_PROJECT_TRANSFERS_SHEET_NAME,
          databaseSaved: true,
          sheetSynced: syncOutcome.synced,
          syncStatus: syncOutcome.status,
          syncError: syncOutcome.synced ? undefined : syncOutcome.error,
          lastSyncedAt: syncOutcome.syncedAt,
          spreadsheetId: persisted.spreadsheetId,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/transfers/:transferNumber',
    requireAuth,
    requireGranularPermission('transfers.edit'),
    async (req: AuthedRequest, res) => {
      try {
        const transferNumber = decodeURIComponent(req.params.transferNumber || '').trim();
        const body = (req.body || {}) as {
          transferDate?: string;
          sourceProjectId?: string;
          sourceLocationId?: string;
          destinationProjectId?: string;
          destinationLocationId?: string;
          itemId?: string;
          variantId?: string;
          variantSku?: string;
          transferQuantity?: number;
          dispatchedBy?: string;
          receivedBy?: string;
          remarks?: string;
          documentLink?: string;
        };
        const operator = req.sessionUser!;
        if (body.documentLink !== undefined && body.documentLink && !isSafeDocumentLink(body.documentLink)) {
          res.status(400).json({
            error: 'Document Link must be a valid uploaded document path or http(s) URL.',
          });
          return;
        }

        const persisted = await runWithDbLock((db) => {
          const entry = (db.interProjectTransfers || []).find(
            (t) => t.transferNumber === transferNumber,
          );
          if (!entry) {
            throw createHttpError(`Transfer ${transferNumber} not found.`, 404);
          }
          const currentStatus = normalizeTransferStatus(entry.status);
          if (!isTransferEditable(currentStatus)) {
            throw createHttpError(
              `Transfer ${transferNumber} is "${currentStatus}". Completed, dispatched, rejected, or cancelled transfers cannot be modified.`,
              409,
            );
          }

          const nextSrcId =
            body.sourceProjectId !== undefined
              ? String(body.sourceProjectId).trim()
              : entry.sourceProjectId;
          const nextDstId =
            body.destinationProjectId !== undefined
              ? String(body.destinationProjectId).trim()
              : entry.destinationProjectId;
          const nextItemId =
            body.itemId !== undefined ? String(body.itemId).trim() : entry.itemId;
          const nextDate =
            body.transferDate !== undefined
              ? String(body.transferDate).trim()
              : entry.transferDate;
          const nextQty =
            body.transferQuantity !== undefined
              ? Number(body.transferQuantity)
              : entry.transferQuantity;
          const nextDocLink =
            body.documentLink !== undefined
              ? getSafeDocumentHref(body.documentLink) || ''
              : entry.documentLink;

          const sourceProject = db.projects.find((p) => p.projectId === nextSrcId);
          if (!sourceProject) throw createHttpError(`Source Project "${nextSrcId}" not found.`, 400);
          const destProject = db.projects.find((p) => p.projectId === nextDstId);
          if (!destProject) throw createHttpError(`Destination Project "${nextDstId}" not found.`, 400);
          const item = db.items.find((i) => i.itemId === nextItemId);
          if (!item) throw createHttpError(`Item "${nextItemId}" not found.`, 400);

          let resolvedVariant: { variantId: string; variantSku: string };
          try {
            resolvedVariant = resolveLineVariant(
              db,
              item,
              body.variantId !== undefined ? body.variantId : entry.variantId,
              body.variantSku !== undefined ? body.variantSku : entry.variantSku,
            );
          } catch (varErr) {
            throw createHttpError((varErr as Error).message, 400);
          }

          const hasLocUpdate =
            body.sourceLocationId !== undefined ||
            body.destinationLocationId !== undefined ||
            Boolean(entry.sourceLocationId) ||
            Boolean(entry.destinationLocationId);
          const nextSrcLocRaw =
            body.sourceLocationId !== undefined
              ? String(body.sourceLocationId).trim()
              : String(entry.sourceLocationId || '').trim();
          const nextDstLocRaw =
            body.destinationLocationId !== undefined
              ? String(body.destinationLocationId).trim()
              : String(entry.destinationLocationId || '').trim();
          const resolvedSrcLoc = hasLocUpdate
            ? resolveActiveLocation(db, nextSrcLocRaw, 'Source Location')
            : undefined;
          const resolvedDstLoc = hasLocUpdate
            ? resolveActiveLocation(db, nextDstLocRaw, 'Destination Location')
            : undefined;
          assertSessionLocationWriteAllowed(
            req.sessionUser!,
            entry.sourceLocationId,
            db.locations || [],
            'transfers.edit',
          );
          if (resolvedSrcLoc) {
            assertSessionLocationWriteAllowed(
              req.sessionUser!,
              resolvedSrcLoc.locationId,
              db.locations || [],
              'transfers.edit',
            );
          }

          const stock = calculateProjectLocationItemStock({
            projectId: sourceProject.projectId,
            locationIdOrName: resolvedSrcLoc
              ? resolvedSrcLoc.locationId
              : entry.sourceLocationId || entry.sourceLocationName || '',
            itemId: item.itemId,
            variantId: resolvedVariant.variantId,
            openingStock: db.openingStock,
            inwardsStock: db.inwardsStock,
            outwardsStock: db.outwardsStock,
            interProjectTransfers: db.interProjectTransfers || [],
            locations: db.locations || [],
          });
          const validation = validateTransferCandidate({
            sourceProjectId: sourceProject.projectId,
            destinationProjectId: destProject.projectId,
            sourceLocationId: resolvedSrcLoc?.locationId,
            destinationLocationId: resolvedDstLoc?.locationId,
            sourceLocationLabel: resolvedSrcLoc?.locationName,
            destinationLocationLabel: resolvedDstLoc?.locationName,
            requireLocations: hasLocUpdate,
            itemId: item.itemId,
            variantTracking: item.variantTracking,
            variantId: resolvedVariant.variantId,
            transferQuantity: nextQty,
            availableStock: stock.closingStock,
            documentLink: nextDocLink,
            transferDate: nextDate,
          });
          if (!validation.valid) {
            throw createHttpError(validation.reason || 'Invalid stock transfer update.', 400);
          }

          entry.transferDate = nextDate;
          entry.sourceProjectId = sourceProject.projectId;
          entry.sourceProjectName = sourceProject.projectName;
          entry.destinationProjectId = destProject.projectId;
          entry.destinationProjectName = destProject.projectName;
          if (resolvedSrcLoc) {
            entry.sourceLocationId = resolvedSrcLoc.locationId;
            entry.sourceLocationName = resolvedSrcLoc.locationName;
          }
          if (resolvedDstLoc) {
            entry.destinationLocationId = resolvedDstLoc.locationId;
            entry.destinationLocationName = resolvedDstLoc.locationName;
          }
          entry.itemId = item.itemId;
          entry.itemCode = item.itemCode;
          entry.itemName = item.itemName;
          entry.categoryName = item.categoryName;
          entry.unit = item.unit;
          entry.variantId = resolvedVariant.variantId || undefined;
          entry.variantSku = resolvedVariant.variantSku || undefined;
          entry.sourceAvailableQty = stock.closingStock;
          entry.transferQuantity = Number(nextQty.toFixed(4));
          if (body.dispatchedBy !== undefined) entry.dispatchedBy = String(body.dispatchedBy).trim();
          if (body.receivedBy !== undefined) entry.receivedBy = String(body.receivedBy).trim();
          if (body.remarks !== undefined) entry.remarks = String(body.remarks).trim();
          entry.documentLink = nextDocLink;
          entry.modifiedBy = operator.userName;
          entry.modificationTime = new Date().toISOString();
          entry.sheetSyncStatus = 'pending';
          db.stockSummary = buildStockSummaryRows(db);

          appendAuditLog(db, {
            userId: operator.userId,
            userName: operator.userName,
            action: 'UPDATE_TRANSFER',
            entityType: 'InterProjectTransfer',
            entityId: transferNumber,
            details: `Updated ${transferNumber} (${entry.transferQuantity} ${entry.unit}, ${entry.sourceProjectId} -> ${entry.destinationProjectId})`,
          });

          return {
            entry: { ...entry },
            gasUrl: String(db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
            spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          };
        });

        const syncOutcome = await syncTransfersToGas({
          gasUrl: persisted.gasUrl,
          entries: [persisted.entry],
          operator,
        });

        const [finalEntry] = await runWithDbLock((db) =>
          applyTransferSyncOutcomeToDb(db, [persisted.entry.transferNumber], syncOutcome),
        );

        res.json({
          ...(finalEntry || persisted.entry),
          entry: finalEntry || persisted.entry,
          sheetName: INTER_PROJECT_TRANSFERS_SHEET_NAME,
          databaseSaved: true,
          sheetSynced: syncOutcome.synced,
          syncStatus: syncOutcome.status,
          syncError: syncOutcome.synced ? undefined : syncOutcome.error,
          lastSyncedAt: syncOutcome.syncedAt,
          spreadsheetId: persisted.spreadsheetId,
        });
      } catch (err) {
        res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message });
      }
    },
  );

  // Multi-PDF Purchase Order Upload + Gemini OCR Extraction
  app.post(
    '/api/extract/po',
    requireAuth,
    requireAnyGranularPermission(['inwards.add', 'documents.add']),
    async (req: AuthedRequest, res) => {
      try {
        const { files } = req.body as {
          files: Array<{ fileName: string; base64Pdf: string }>;
        };
        if (!Array.isArray(files) || files.length === 0) {
          res.status(400).json({ error: 'Upload at least one Purchase Order PDF.' });
          return;
        }

        const db = loadDatabase();
        const extractedDocs = [];

        for (const file of files) {
          const stored = saveUploadedDocumentFile({
            folderSubpath: 'Stock Management/Documents/Purchase Orders',
            fileName: file.fileName,
            base64Content: file.base64Pdf,
          });

          const extracted = await extractPurchaseOrderPdf({
            fileName: file.fileName,
            base64Pdf: file.base64Pdf,
            storedFileId: stored.fileId,
            storedFileUrl: stored.publicUrl,
            projects: db.projects,
            items: db.items,
            variants: db.variants || [],
          });

          await runWithDbLock( (liveDb) => {
            const matchedProject = liveDb.projects.find(
              (p) => p.projectId === extracted.matchedProjectId,
            );
            const docId = generateMasterCode(
              'DOC',
              liveDb.documents.map((d) => d.documentId),
            );
            liveDb.documents.unshift({
              documentId: docId,
              documentType: 'Purchase Order',
              documentNumber: extracted.poNumber || 'UNPARSED',
              documentDate: extracted.poCreatedDate || new Date().toISOString().slice(0, 10),
              projectId: matchedProject?.projectId || '',
              projectName: matchedProject?.projectName || extracted.projectName || '',
              relatedTransactionId: extracted.poNumber || '',
              originalFileName: formatDocumentFileName(
                extracted.poNumber || file.fileName.replace(/\.pdf$/i, ''),
                matchedProject?.projectName || extracted.projectName || 'General',
                extracted.poCreatedDate || new Date().toISOString().slice(0, 10),
              ),
              driveFileId: stored.fileId,
              driveUrl: stored.publicUrl,
              driveFolderPath: 'Stock Management/Documents/Purchase Orders',
              uploadDate: new Date().toISOString().slice(0, 10),
              uploadedBy: req.sessionUser!.userName,
              extractionStatus:
                extracted.warnings.length > 0 ? 'Needs Review' : 'Extracted',
              reviewStatus: 'Pending Review',
              remarks: extracted.warnings.slice(0, 2).join('; '),
            });
          });

          extractedDocs.push(extracted);
        }

        res.json({ documents: extractedDocs });
      } catch (err) {
        const status = err instanceof GeminiUpstreamError ? err.statusCode : 500;
        res.status(status).json({ error: (err as Error).message });
      }
    },
  );

  // Multi-PDF Materials Dispatch / Requisition Upload + Gemini OCR Extraction
  app.post(
    '/api/extract/dispatch',
    requireAuth,
    requireAnyGranularPermission(['outwards.add', 'documents.add']),
    async (req: AuthedRequest, res) => {
      try {
        const { files } = req.body as {
          files: Array<{ fileName: string; base64Pdf: string }>;
        };
        if (!Array.isArray(files) || files.length === 0) {
          res.status(400).json({ error: 'Upload at least one Materials Dispatch / Requisition PDF.' });
          return;
        }

        const db = loadDatabase();
        const extractedDocs = [];

        for (const file of files) {
          const stored = saveUploadedDocumentFile({
            folderSubpath: 'Stock Management/Documents/Materials Dispatch',
            fileName: file.fileName,
            base64Content: file.base64Pdf,
          });

          const extracted = await extractDispatchPdf({
            fileName: file.fileName,
            base64Pdf: file.base64Pdf,
            storedFileId: stored.fileId,
            storedFileUrl: stored.publicUrl,
            projects: db.projects,
            items: db.items,
            employees: db.employees,
            variants: db.variants || [],
          });

          await runWithDbLock( (liveDb) => {
            const matchedProject = liveDb.projects.find(
              (p) => p.projectId === extracted.matchedProjectId,
            );
            const docId = generateMasterCode(
              'DOC',
              liveDb.documents.map((d) => d.documentId),
            );
            liveDb.documents.unshift({
              documentId: docId,
              documentType: 'Materials Dispatch',
              documentNumber: extracted.requisitionNo || 'REQ-SCAN',
              documentDate: extracted.requisitionDate || new Date().toISOString().slice(0, 10),
              projectId: matchedProject?.projectId || '',
              projectName: matchedProject?.projectName || extracted.projectName || '',
              relatedTransactionId: extracted.requisitionNo || '',
              originalFileName: formatDocumentFileName(
                extracted.requisitionNo || file.fileName.replace(/\.pdf$/i, ''),
                matchedProject?.projectName || extracted.projectName || 'General',
                extracted.requisitionDate || new Date().toISOString().slice(0, 10),
              ),
              driveFileId: stored.fileId,
              driveUrl: stored.publicUrl,
              driveFolderPath: 'Stock Management/Documents/Materials Dispatch',
              uploadDate: new Date().toISOString().slice(0, 10),
              uploadedBy: req.sessionUser!.userName,
              extractionStatus:
                extracted.warnings.length > 0 ? 'Needs Review' : 'Extracted',
              reviewStatus: 'Pending Review',
              remarks: extracted.warnings.slice(0, 2).join('; '),
            });
          });

          extractedDocs.push(extracted);
        }

        res.json({ documents: extractedDocs });
      } catch (err) {
        const status = err instanceof GeminiUpstreamError ? err.statusCode : 500;
        res.status(status).json({ error: (err as Error).message });
      }
    },
  );

  // Additional Granular CRUD Endpoints (DELETE / PUT for full module coverage)
  app.delete('/api/masters/items/:itemId', requireAuth, requireGranularPermission('items.delete'), async (req: AuthedRequest, res) => {
    try {
      const itemId = decodeURIComponent(req.params.itemId || '').trim();
      const result = await runWithDbLock((db) => {
        const idx = db.items.findIndex((i) => i.itemId === itemId);
        if (idx === -1) throw createHttpError('Item not found.', 404);
        db.items[idx] = { ...db.items[idx], activeStatus: 'Inactive' };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_ITEM', entityType: 'ItemMaster', entityId: itemId, details: `Deactivated item ${db.items[idx].itemName}` });
        return { itemId, deleted: true, activeStatus: 'Inactive' as const };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/masters/variants/:variantId', requireAuth, requireGranularPermission('variants.delete'), async (req: AuthedRequest, res) => {
    try {
      const variantId = decodeURIComponent(req.params.variantId || '').trim();
      const result = await runWithDbLock((db) => {
        const list = db.variants || [];
        const idx = list.findIndex((v) => v.variantId === variantId);
        if (idx === -1) throw createHttpError('Variant not found.', 404);
        list[idx] = { ...list[idx], activeStatus: 'Inactive' };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_VARIANT', entityType: 'VariantMaster', entityId: variantId, details: `Deactivated variant ${list[idx].variantSku}` });
        return { variantId, deleted: true, activeStatus: 'Inactive' as const };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.put('/api/masters/categories/:categoryId', requireAuth, requireGranularPermission('categories.edit'), async (req: AuthedRequest, res) => {
    try {
      const categoryId = decodeURIComponent(req.params.categoryId || '').trim();
      const body = (req.body || {}) as Partial<CategoryMaster>;
      const updated = await runWithDbLock((db) => {
        const idx = db.categories.findIndex((c) => c.categoryId === categoryId);
        if (idx === -1) throw createHttpError('Category not found.', 404);
        db.categories[idx] = {
          ...db.categories[idx],
          categoryName: body.categoryName !== undefined ? String(body.categoryName).trim() || db.categories[idx].categoryName : db.categories[idx].categoryName,
          description: body.description !== undefined ? String(body.description).trim() : db.categories[idx].description,
          activeStatus: body.activeStatus === 'Inactive' ? 'Inactive' : body.activeStatus === 'Active' ? 'Active' : db.categories[idx].activeStatus,
        };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'UPDATE_CATEGORY', entityType: 'CategoryMaster', entityId: categoryId, details: `Updated category ${db.categories[idx].categoryName}` });
        return db.categories[idx];
      });
      res.json(updated);
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/masters/categories/:categoryId', requireAuth, requireGranularPermission('categories.delete'), async (req: AuthedRequest, res) => {
    try {
      const categoryId = decodeURIComponent(req.params.categoryId || '').trim();
      const result = await runWithDbLock((db) => {
        const idx = db.categories.findIndex((c) => c.categoryId === categoryId);
        if (idx === -1) throw createHttpError('Category not found.', 404);
        db.categories[idx] = { ...db.categories[idx], activeStatus: 'Inactive' };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_CATEGORY', entityType: 'CategoryMaster', entityId: categoryId, details: `Deactivated category ${db.categories[idx].categoryName}` });
        return { categoryId, deleted: true, activeStatus: 'Inactive' as const };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.put('/api/masters/units/:unitCode', requireAuth, requireGranularPermission('units.edit'), async (req: AuthedRequest, res) => {
    try {
      const unitCode = decodeURIComponent(req.params.unitCode || '').trim();
      const body = (req.body || {}) as Partial<UnitMaster>;
      const updated = await runWithDbLock((db) => {
        const idx = db.units.findIndex((u) => u.unitCode.toLowerCase() === unitCode.toLowerCase());
        if (idx === -1) throw createHttpError('Unit not found.', 404);
        db.units[idx] = {
          ...db.units[idx],
          unitName: body.unitName !== undefined ? String(body.unitName).trim() || db.units[idx].unitName : db.units[idx].unitName,
          description: body.description !== undefined ? String(body.description).trim() : db.units[idx].description,
          activeStatus: body.activeStatus === 'Inactive' ? 'Inactive' : body.activeStatus === 'Active' ? 'Active' : db.units[idx].activeStatus,
        };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'UPDATE_UNIT', entityType: 'UnitMaster', entityId: unitCode, details: `Updated unit ${db.units[idx].unitName}` });
        return db.units[idx];
      });
      res.json(updated);
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/masters/units/:unitCode', requireAuth, requireGranularPermission('units.delete'), async (req: AuthedRequest, res) => {
    try {
      const unitCode = decodeURIComponent(req.params.unitCode || '').trim();
      const result = await runWithDbLock((db) => {
        const idx = db.units.findIndex((u) => u.unitCode.toLowerCase() === unitCode.toLowerCase());
        if (idx === -1) throw createHttpError('Unit not found.', 404);
        db.units[idx] = { ...db.units[idx], activeStatus: 'Inactive' };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_UNIT', entityType: 'UnitMaster', entityId: unitCode, details: `Deactivated unit ${unitCode}` });
        return { unitCode, deleted: true, activeStatus: 'Inactive' as const };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/masters/projects/:projectId', requireAuth, requireGranularPermission('projects.delete'), async (req: AuthedRequest, res) => {
    try {
      const projectId = decodeURIComponent(req.params.projectId || '').trim();
      const result = await runWithDbLock((db) => {
        const idx = db.projects.findIndex((p) => p.projectId === projectId);
        if (idx === -1) throw createHttpError('Project not found.', 404);
        db.projects[idx] = { ...db.projects[idx], activeStatus: 'Inactive' };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_PROJECT', entityType: 'ProjectMaster', entityId: projectId, details: `Deactivated project ${db.projects[idx].projectName}` });
        return { projectId, deleted: true, activeStatus: 'Inactive' as const };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/masters/locations/:locationId', requireAuth, requireGranularPermission('locations.delete'), async (req: AuthedRequest, res) => {
    try {
      const locationId = decodeURIComponent(req.params.locationId || '').trim();
      const result = await runWithDbLock((db) => {
        const list = db.locations || [];
        const idx = list.findIndex((l) => l.locationId === locationId);
        if (idx === -1) throw createHttpError('Location not found.', 404);
        list[idx] = { ...list[idx], activeStatus: 'Inactive', modifiedBy: req.sessionUser!.userName, modificationTime: new Date().toISOString() };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_LOCATION', entityType: 'LocationMaster', entityId: locationId, details: `Deactivated location ${list[idx].locationName}` });
        return { locationId, deleted: true, activeStatus: 'Inactive' as const };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/inwards/:inwardEntryId', requireAuth, requireGranularPermission('inwards.delete'), async (req: AuthedRequest, res) => {
    try {
      const inwardEntryId = decodeURIComponent(req.params.inwardEntryId || '').trim();
      const result = await runWithDbLock((db) => {
        const idx = db.inwardsStock.findIndex((r) => r.inwardEntryId === inwardEntryId);
        if (idx === -1) throw createHttpError('Inward entry not found.', 404);
        const entry = db.inwardsStock[idx];
        assertSessionLocationWriteAllowed(req.sessionUser!, entry.locationId, db.locations || [], 'inwards.delete');
        db.inwardsStock.splice(idx, 1);
        db.stockSummary = buildStockSummaryRows(db);
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_INWARD', entityType: 'InwardsStock', entityId: inwardEntryId, details: `Deleted inward ${entry.grnNo} (${entry.locationId || ''})` });
        return { inwardEntryId, deleted: true };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/outwards/:issueNumber', requireAuth, requireGranularPermission('outwards.delete'), async (req: AuthedRequest, res) => {
    try {
      const issueNumber = decodeURIComponent(req.params.issueNumber || '').trim();
      const result = await runWithDbLock((db) => {
        const idx = db.outwardsStock.findIndex((r) => r.issueNumber === issueNumber);
        if (idx === -1) throw createHttpError('Outward issue not found.', 404);
        const entry = db.outwardsStock[idx];
        assertSessionLocationWriteAllowed(req.sessionUser!, entry.locationId, db.locations || [], 'outwards.delete');
        db.outwardsStock.splice(idx, 1);
        db.stockSummary = buildStockSummaryRows(db);
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_OUTWARD', entityType: 'OutwardsStock', entityId: issueNumber, details: `Deleted outward ${issueNumber} (${entry.locationId || ''})` });
        return { issueNumber, deleted: true };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/transfers/:transferNumber', requireAuth, requireGranularPermission('transfers.delete'), async (req: AuthedRequest, res) => {
    try {
      const transferNumber = decodeURIComponent(req.params.transferNumber || '').trim();
      const result = await runWithDbLock((db) => {
        const list = db.interProjectTransfers || [];
        const idx = list.findIndex((t) => t.transferNumber === transferNumber);
        if (idx === -1) throw createHttpError('Transfer not found.', 404);
        const entry = list[idx];
        assertSessionLocationWriteAllowed(req.sessionUser!, entry.sourceLocationId, db.locations || [], 'transfers.delete');
        list.splice(idx, 1);
        db.stockSummary = buildStockSummaryRows(db);
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_TRANSFER', entityType: 'InterProjectTransfers', entityId: transferNumber, details: `Deleted transfer ${transferNumber} (${entry.sourceLocationId || ''})` });
        return { transferNumber, deleted: true };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.get('/api/documents', requireAuth, requireGranularPermission('documents.view'), (req: AuthedRequest, res) => {
    const db = loadDatabase();
    res.json({ ok: true, documents: db.documents || [] });
  });

  app.put('/api/documents/:documentId', requireAuth, requireGranularPermission('documents.edit'), async (req: AuthedRequest, res) => {
    try {
      const documentId = decodeURIComponent(req.params.documentId || '').trim();
      const body = (req.body || {}) as Partial<DocumentRecord>;
      const updated = await runWithDbLock((db) => {
        const idx = (db.documents || []).findIndex((d) => d.documentId === documentId);
        if (idx === -1) throw createHttpError('Document not found.', 404);
        db.documents[idx] = {
          ...db.documents[idx],
          documentNumber: body.documentNumber !== undefined ? String(body.documentNumber).trim() : db.documents[idx].documentNumber,
          reviewStatus: body.reviewStatus === 'Pending Review' || body.reviewStatus === 'Verified' || body.reviewStatus === 'Posted' ? body.reviewStatus : db.documents[idx].reviewStatus,
          remarks: body.remarks !== undefined ? String(body.remarks).trim() : db.documents[idx].remarks,
        };
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'UPDATE_DOCUMENT', entityType: 'DocumentRegister', entityId: documentId, details: `Updated document ${db.documents[idx].originalFileName}` });
        return db.documents[idx];
      });
      res.json(updated);
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  app.delete('/api/documents/:documentId', requireAuth, requireGranularPermission('documents.delete'), async (req: AuthedRequest, res) => {
    try {
      const documentId = decodeURIComponent(req.params.documentId || '').trim();
      const result = await runWithDbLock((db) => {
        const idx = (db.documents || []).findIndex((d) => d.documentId === documentId);
        if (idx === -1) throw createHttpError('Document not found.', 404);
        const [removed] = db.documents.splice(idx, 1);
        appendAuditLog(db, { userId: req.sessionUser!.userId, userName: req.sessionUser!.userName, action: 'DELETE_DOCUMENT', entityType: 'DocumentRegister', entityId: documentId, details: `Deleted document ${removed.originalFileName}` });
        return { documentId, deleted: true };
      });
      res.json({ ok: true, ...result });
    } catch (err) { res.status(getHttpErrorStatus(err, 400)).json({ error: (err as Error).message }); }
  });

  // User Access Management (Explicit userPermissions.manage permission required)
  app.get(
    '/api/users',
    requireAuth,
    requireGranularPermission('userPermissions.manage'),
    (_req: AuthedRequest, res) => {
      const db = loadDatabase();
      const creds = loadCredentials();
      res.json({
        ok: true,
        users: db.users.map((u) => sanitizeUserForClient(u, creds)),
        headers: GRANULAR_PERMISSION_SHEET_HEADERS,
      });
    },
  );

  app.post(
    '/api/users/migrate-permissions',
    requireAuth,
    requireGranularPermission('userPermissions.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const log = await runWithDbLock((db): UserPermissionsMigrationLog => {
          const existingFields = new Set<string>();
          let defaultedFalseCells = 0;
          const addedColumns: string[] = [];
          for (const u of db.users || []) {
            if (!u.modulePermissions) {
              u.modulePermissions = createEmptyModulePermissions();
              defaultedFalseCells += GRANULAR_PERMISSION_KEYS.length;
              for (const k of GRANULAR_PERMISSION_KEYS) {
                if (!existingFields.has(k)) {
                  existingFields.add(k);
                  addedColumns.push(k);
                }
              }
            } else {
              for (const k of GRANULAR_PERMISSION_KEYS) {
                if (!Object.prototype.hasOwnProperty.call(u.modulePermissions, k)) {
                  u.modulePermissions[k] = false;
                  defaultedFalseCells++;
                  if (!existingFields.has(k)) {
                    existingFields.add(k);
                    addedColumns.push(k);
                  }
                }
              }
            }
          }
          const result: UserPermissionsMigrationLog = {
            migratedAt: new Date().toISOString(),
            addedColumns,
            preservedRows: (db.users || []).length,
            defaultedFalseCells,
            alreadyUpToDate: defaultedFalseCells === 0,
            notes: [
              defaultedFalseCells === 0
                ? 'All user permission records already contain the latest granular CRUD permission columns.'
                : `Initialized ${defaultedFalseCells} missing permission flag(s) to FALSE across ${(db.users || []).length} user row(s) without overwriting existing data.`,
            ],
          };
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'USER_PERMISSIONS_MIGRATION',
            entityType: 'UserPermissions',
            entityId: 'SHEET_MIGRATION',
            details: result.notes[0],
          });
          return result;
        });
        res.json({ ok: true, migrationLog: log });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/users',
    requireAuth,
    requireGranularPermission('userPermissions.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const body = req.body as Partial<UserAccount> & { password?: string };
        if (!body.userName?.trim() || !body.email?.trim() || !body.role) {
          res.status(400).json({ error: 'Employee Name, Official Email ID, and Role are required.' });
          return;
        }
        const cleanEmail = body.email.trim().toLowerCase();
        if (!isAllowedStockEmail(cleanEmail)) {
          res.status(400).json({
            error: AUTH_ERROR_MESSAGES.INVALID_DOMAIN,
            code: 'DOMAIN_NOT_ALLOWED',
          });
          return;
        }
        if (!VALID_ROLES.has(body.role)) {
          res.status(400).json({ error: 'Invalid role selected.' });
          return;
        }
        const canonicalRole = normalizeUserRole(body.role);
        const permission = normalizePermissionLevel(body.permission, canonicalRole);
        const status = body.activeStatus === 'Inactive' ? 'Inactive' : 'Active';
        const location = String(body.location || '').trim();
        if (status === 'Active' && !location) {
          res.status(400).json({ error: AUTH_ERROR_MESSAGES.LOCATION_REQUIRED });
          return;
        }
        if (isAllLocationsToken(location) && !(canonicalRole === 'Admin' && permission === 'Full Access')) {
          res.status(400).json({ error: 'Only Admin users with Full Access can be assigned "All Locations".' });
          return;
        }

        const optionalPassword = body.password !== undefined ? String(body.password).trim() : '';
        if (optionalPassword) {
          const pwCheck = validatePasswordStrength(optionalPassword);
          if (!pwCheck.valid) {
            res.status(400).json({ error: pwCheck.error });
            return;
          }
        }

        const saved = await runWithDbLock((db) => {
          let normalizedLocation = location;
          let resolvedLocationName = String(body.locationName || '').trim();
          if (status === 'Active') {
            const locScope = resolveUserLocationScope(
              { role: canonicalRole, permission, location },
              db.locations || [],
            );
            if (!locScope.hasValidLocation || locScope.invalidTokens.length > 0) {
              throw new Error(
                locScope.invalidTokens.length > 0
                  ? `Invalid or inactive Location ID(s): ${locScope.invalidTokens.join(', ')}. Use active Location IDs from Location Master.`
                  : AUTH_ERROR_MESSAGES.LOCATION_REQUIRED,
              );
            }
            normalizedLocation = locScope.isAllLocations
              ? ALL_LOCATIONS_VALUE
              : locScope.locationIds.join(', ');
            if (locScope.isAllLocations) {
              resolvedLocationName = ALL_LOCATIONS_VALUE;
            } else {
              const nameMap = new Map(
                (db.locations || []).map((l) => [String(l.locationId || '').toLowerCase(), l.locationName || l.locationId]),
              );
              resolvedLocationName = locScope.locationIds
                .map((lid) => nameMap.get(lid.toLowerCase()) || lid)
                .join(', ');
            }
          }
          // Duplicate check: disallow exact same (email + location) active/inactive row collision
          const dup = db.users.find(
            (u) =>
              u.email.trim().toLowerCase() === cleanEmail &&
              String(u.location || '').trim().toLowerCase() === normalizedLocation.toLowerCase(),
          );
          if (dup) {
            throw new Error(`A permission row for "${cleanEmail}" at Location "${normalizedLocation}" already exists.`);
          }
          const explicitPerms = normalizeModulePermissions(
            body.modulePermissions as Record<string, unknown> | undefined,
          );
          const locPerms: UserAccount['locationPermissions'] = {};
          if (normalizedLocation && isAllLocationsToken(normalizedLocation)) {
            locPerms['*'] = { ...explicitPerms };
          } else {
            for (const lid of normalizedLocation.split(',').map((s) => s.trim()).filter(Boolean)) {
              locPerms[lid.toLowerCase()] = { ...explicitPerms };
            }
          }
          const now = new Date().toISOString();
          const actorEmail = req.sessionUser!.email || req.sessionUser!.userName;
          const user: UserAccount = {
            userId: generateMasterCode('USR', db.users.map((u) => u.userId), 3),
            userName: body.userName!.trim(),
            email: cleanEmail,
            role: canonicalRole,
            department: body.department || '',
            location: normalizedLocation,
            locationName: resolvedLocationName,
            permission,
            customModules: permission === 'Custom' && Array.isArray(body.customModules) ? body.customModules : [],
            modulePermissions: explicitPerms,
            locationPermissions: locPerms,
            activeStatus: status,
            addedDate: now,
            addedBy: actorEmail,
            modifiedDate: now,
            modifiedBy: actorEmail,
            remarks: String(body.remarks || '').trim(),
          };
          db.users.push(user);
          const nextCreds = optionalPassword
            ? setUserPasswordHash(user.userId, optionalPassword, req.sessionUser!.userName)
            : loadCredentials();
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'CREATE_USER',
            entityType: 'UserPermissions',
            entityId: user.userId,
            details: `Created user ${user.userName} (${user.role} / ${user.location})`,
          });
          return sanitizeUserForClient(user, nextCreds);
        });
        res.json(saved);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.put(
    '/api/users/:userId',
    requireAuth,
    requireGranularPermission('userPermissions.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const { userId } = req.params;
        const body = req.body as Partial<UserAccount>;
        const updated = await runWithDbLock((db) => {
          const idx = db.users.findIndex((u) => u.userId === userId);
          if (idx === -1) throw new Error('User not found.');
          const current = db.users[idx];
          const nextRole =
            body.role !== undefined
              ? VALID_ROLES.has(body.role)
                ? normalizeUserRole(body.role)
                : (() => {
                    throw new Error('Invalid role value.');
                  })()
              : normalizeUserRole(current.role);
          const nextStatus =
            body.activeStatus === 'Inactive'
              ? 'Inactive'
              : body.activeStatus === 'Active'
                ? 'Active'
                : current.activeStatus;
          const nextPermission =
            body.permission !== undefined
              ? normalizePermissionLevel(body.permission, nextRole)
              : normalizePermissionLevel(current.permission, nextRole);

          const nextModulePermissions =
            body.modulePermissions !== undefined
              ? normalizeModulePermissions(body.modulePermissions as Record<string, unknown>)
              : normalizeModulePermissions(current.modulePermissions as Record<string, unknown> | undefined);

          // Last-admin safeguard: cannot deactivate or remove userPermissions.manage from last active admin
          const currentWasPermAdmin = Boolean(
            current.activeStatus !== 'Inactive' &&
              current.modulePermissions?.['userPermissions.manage'] === true,
          );
          const nextIsPermAdmin =
            nextStatus !== 'Inactive' && nextModulePermissions['userPermissions.manage'] === true;
          if (currentWasPermAdmin && !nextIsPermAdmin) {
            const remaining = countActivePermissionAdmins(db.users, [userId]);
            if (remaining === 0) {
              throw new Error(
                'Safeguard: At least one active user with "User Permissions Manage" must remain.',
              );
            }
          }

          const nextEmail =
            body.email !== undefined ? String(body.email).trim().toLowerCase() || current.email : current.email;
          if (!isAllowedStockEmail(nextEmail)) {
            throw new Error(AUTH_ERROR_MESSAGES.INVALID_DOMAIN);
          }

          const rawNextLocation =
            body.location !== undefined
              ? String(body.location).trim()
              : String(current.location || '').trim();
          if (nextStatus === 'Active' && !rawNextLocation) {
            throw new Error(AUTH_ERROR_MESSAGES.LOCATION_REQUIRED);
          }
          if (isAllLocationsToken(rawNextLocation) && !(nextRole === 'Admin' && nextPermission === 'Full Access')) {
            throw new Error('Only Admin users with Full Access can be assigned "All Locations".');
          }
          let nextLocation = rawNextLocation;
          let nextLocationName = String(body.locationName ?? current.locationName ?? '').trim();
          if (nextStatus === 'Active') {
            const locScope = resolveUserLocationScope(
              { role: nextRole, permission: nextPermission, location: rawNextLocation },
              db.locations || [],
            );
            if (!locScope.hasValidLocation || locScope.invalidTokens.length > 0) {
              throw new Error(
                locScope.invalidTokens.length > 0
                  ? `Invalid or inactive Location ID(s): ${locScope.invalidTokens.join(', ')}. Use active Location IDs from Location Master.`
                  : AUTH_ERROR_MESSAGES.LOCATION_REQUIRED,
              );
            }
            nextLocation = locScope.isAllLocations
              ? ALL_LOCATIONS_VALUE
              : locScope.locationIds.join(', ');
            if (locScope.isAllLocations) {
              nextLocationName = ALL_LOCATIONS_VALUE;
            } else {
              const nameMap = new Map(
                (db.locations || []).map((l) => [String(l.locationId || '').toLowerCase(), l.locationName || l.locationId]),
              );
              nextLocationName = locScope.locationIds
                .map((lid) => nameMap.get(lid.toLowerCase()) || lid)
                .join(', ');
            }
          }

          const dupEmailLoc = db.users.find(
            (u) =>
              u.userId !== userId &&
              u.email.trim().toLowerCase() === nextEmail &&
              String(u.location || '').trim().toLowerCase() === nextLocation.toLowerCase(),
          );
          if (dupEmailLoc) {
            throw new Error(`A permission row for "${nextEmail}" at Location "${nextLocation}" already exists.`);
          }

          const locPerms: UserAccount['locationPermissions'] = {};
          if (nextLocation && isAllLocationsToken(nextLocation)) {
            locPerms['*'] = { ...nextModulePermissions };
          } else {
            for (const lid of nextLocation.split(',').map((s) => s.trim()).filter(Boolean)) {
              locPerms[lid.toLowerCase()] = { ...nextModulePermissions };
            }
          }

          const now = new Date().toISOString();
          const actorEmail = req.sessionUser!.email || req.sessionUser!.userName;
          const nextCustomModules =
            body.customModules !== undefined
              ? (nextPermission === 'Custom' && Array.isArray(body.customModules) ? body.customModules : [])
              : (current.customModules || []);

          db.users[idx] = {
            userId: current.userId,
            userName: body.userName !== undefined ? String(body.userName).trim() || current.userName : current.userName,
            email: nextEmail,
            role: nextRole,
            department: body.department !== undefined ? String(body.department).trim() : current.department,
            location: nextLocation,
            locationName: nextLocationName,
            permission: nextPermission,
            customModules: nextCustomModules,
            modulePermissions: nextModulePermissions,
            locationPermissions: locPerms,
            activeStatus: nextStatus,
            lastLoginTime: current.lastLoginTime,
            addedDate: current.addedDate || '',
            addedBy: current.addedBy || '',
            modifiedDate: now,
            modifiedBy: actorEmail,
            remarks: body.remarks !== undefined ? String(body.remarks).trim() : current.remarks || '',
          };

          // Always revoke target sessions immediately when permissions/status/location/email change
          revokeUserSessions(userId);

          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'UPDATE_USER',
            entityType: 'UserPermissions',
            entityId: userId,
            details: `Updated user ${db.users[idx].userName} (${db.users[idx].role} / ${db.users[idx].location} / ${db.users[idx].activeStatus})`,
          });
          return sanitizeUserForClient(db.users[idx], loadCredentials());
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.delete(
    '/api/users/:userId',
    requireAuth,
    requireGranularPermission('userPermissions.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const { userId } = req.params;
        const result = await runWithDbLock((db) => {
          const idx = db.users.findIndex((u) => u.userId === userId);
          if (idx === -1) throw new Error('User not found.');
          const current = db.users[idx];
          if (
            current.activeStatus !== 'Inactive' &&
            current.modulePermissions?.['userPermissions.manage'] === true
          ) {
            const remaining = countActivePermissionAdmins(db.users, [userId]);
            if (remaining === 0) {
              throw new Error(
                'Safeguard: At least one active user with "User Permissions Manage" must remain.',
              );
            }
          }
          revokeUserSessions(userId);
          const now = new Date().toISOString();
          const actorEmail = req.sessionUser!.email || req.sessionUser!.userName;
          db.users[idx] = {
            ...current,
            activeStatus: 'Inactive',
            modifiedDate: now,
            modifiedBy: actorEmail,
            remarks: `${current.remarks || ''} [Deactivated/deleted by ${actorEmail} on ${now.slice(0, 10)}]`.trim(),
          };
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'SOFT_DELETE_USER',
            entityType: 'UserPermissions',
            entityId: userId,
            details: `Deactivated/deleted user ${current.email}`,
          });
          return { userId, deleted: true, softDeleted: true, activeStatus: 'Inactive' as const };
        });
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/users/:userId/password',
    requireAuth,
    requireGranularPermission('userPermissions.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const { userId } = req.params;
        const { newPassword } = (req.body || {}) as { newPassword?: string };
        const pwCheck = validatePasswordStrength(String(newPassword || ''));
        if (!pwCheck.valid) {
          res.status(400).json({ error: pwCheck.error });
          return;
        }
        const updatedUser = await runWithDbLock((db) => {
          const user = db.users.find((u) => u.userId === userId);
          if (!user) throw new Error('User not found.');
          const nextCreds = setUserPasswordHash(userId, String(newPassword), req.sessionUser!.userName);
          revokeUserSessions(userId, userId === req.sessionUser!.userId ? req.sessionUser!.tokenHash : undefined);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'RESET_USER_PASSWORD',
            entityType: 'UserAccount',
            entityId: userId,
            details: `Reset password for ${user.userName} (${user.email})`,
          });
          return sanitizeUserForClient(user, nextCreds);
        });
        res.json({ ok: true, user: updatedUser });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  // Backups & Restore (Administrator only)
  app.post(
    '/api/backups',
    requireAuth,
    requireGranularPermission('backups.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const { notes } = (req.body || {}) as { notes?: string };
        const record = await runWithDbLock((db) => {
          const bkp = createBackupSnapshot(db, req.sessionUser!.userName, notes);
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'CREATE_BACKUP',
            entityType: 'BackupRecord',
            entityId: bkp.backupId,
            details: `Created backup ${bkp.filename}`,
          });
          return bkp;
        });
        res.json(record);
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/backups/restore',
    requireAuth,
    requireGranularPermission('backups.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const { filename } = req.body as { filename: string };
        if (!filename) {
          res.status(400).json({ error: 'Backup filename required.' });
          return;
        }

        const restored = restoreFromBackupFile(filename);
        if (!restored) {
          res.status(404).json({ error: 'Backup file not found.' });
          return;
        }
        await runWithDbLock((db) => {
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'RESTORE_BACKUP',
            entityType: 'BackupRecord',
            entityId: filename,
            details: `Restored Stock Register from ${filename}`,
          });
        });
        res.json({ ok: true });
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/stock-sync/pull',
    requireAuth,
    requireGranularPermission('settings.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as {
          spreadsheetId?: string;
          databaseFolderId?: string;
          appsScriptWebAppUrl?: string;
        };
        const current = loadDatabase();
        const spreadsheetId = String(
          body.spreadsheetId || current.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
        ).trim();
        const databaseFolderId = String(
          body.databaseFolderId || current.settings.databaseFolderId || STOCK_DATABASE_FOLDER_ID,
        ).trim();
        const gasUrl = String(
          body.appsScriptWebAppUrl ||
            current.settings.appsScriptWebAppUrl ||
            DEFAULT_STOCK_GAS_URL,
        ).trim();

        const idPattern = /^[a-zA-Z0-9_-]{10,128}$/;
        if (!idPattern.test(spreadsheetId) || !idPattern.test(databaseFolderId)) {
          res.status(400).json({ error: 'Invalid Google Sheet ID or Database Folder ID format.' });
          return;
        }

        const googleToken = String(req.headers['x-google-access-token'] || '').trim();

        if (isValidStockGasUrl(gasUrl)) {
          const parsed = await callStockGasAction<{ data?: typeof current }>(
            gasUrl,
            'bootstrap',
            {},
            req.sessionUser!,
          );
          if (!parsed.data) {
            res.status(502).json({ error: 'Apps Script bootstrap returned no data.' });
            return;
          }
          const updatedDb = await runWithDbLock((liveDb) => {
            const mergedInwards = Array.isArray(parsed.data?.inwardsStock)
              ? mergeInwardExtraFields(parsed.data.inwardsStock, liveDb.inwardsStock)
              : liveDb.inwardsStock;
            const mergedOutwards = Array.isArray(parsed.data?.outwardsStock)
              ? mergeOutwardsFromSheet(liveDb.outwardsStock, parsed.data.outwardsStock)
              : liveDb.outwardsStock;
            const mergedTransfers = Array.isArray(parsed.data?.interProjectTransfers)
              ? mergeTransfersFromSheet(
                  liveDb.interProjectTransfers || [],
                  parsed.data.interProjectTransfers,
                )
              : liveDb.interProjectTransfers || [];
            const mergedLocationsBase = mergeLocationsFromSheet(
              liveDb.locations || [],
              Array.isArray((parsed.data as Partial<StockDatabase>)?.locations)
                ? ((parsed.data as Partial<StockDatabase>).locations as LocationMaster[])
                : [],
            );
            const mergedOpening = Array.isArray(parsed.data?.openingStock)
              ? parsed.data.openingStock
              : liveDb.openingStock;
            const mergedLocations =
              mergedLocationsBase.length > 0
                ? mergedLocationsBase
                : deriveLocationsFromDatabase({
                    openingStock: mergedOpening,
                    inwardsStock: mergedInwards,
                    outwardsStock: mergedOutwards,
                    interProjectTransfers: mergedTransfers,
                  });
            const next = {
              ...liveDb,
              ...parsed.data,
              locations: mergedLocations,
              inwardsStock: mergedInwards,
              outwardsStock: mergedOutwards,
              interProjectTransfers: mergedTransfers,
              settings: {
                ...liveDb.settings,
                ...(parsed.data?.settings || {}),
                databaseFolderId,
                spreadsheetId,
                appsScriptWebAppUrl: gasUrl,
              },
            };
            next.stockSummary = buildStockSummaryRows(next);
            appendAuditLog(next, {
              userId: req.sessionUser!.userId,
              userName: req.sessionUser!.userName,
              action: 'SYNC_FROM_APPS_SCRIPT',
              entityType: 'StockDatabase',
              entityId: spreadsheetId,
              details: `Synced Stock Register (${spreadsheetId}) from Apps Script Web App`,
            });
            Object.assign(liveDb, next);
            return liveDb;
          });
          res.json({
            ok: true,
            source: 'apps-script',
            counts: summarizeDatabaseCounts(updatedDb),
            db: sanitizeDatabaseForClient(updatedDb, loadCredentials()),
          });
          return;
        }

        if (googleToken) {
          const authHeaders = { Authorization: `Bearer ${googleToken}` };
          const metaRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}?fields=id,name,mimeType&supportsAllDrives=true`,
            { headers: authHeaders },
          );
          if (metaRes.status === 401) {
            res.status(401).json({
              code: 'GOOGLE_AUTH_EXPIRED',
              error: 'Your Google authorization expired. Click "Authorize & Sync Google Sheet" to reconnect.',
            });
            return;
          }
          if (!metaRes.ok) {
            const errJson = (await metaRes.json().catch(() => ({}))) as {
              error?: { message?: string };
            };
            res.status(metaRes.status === 403 || metaRes.status === 404 ? metaRes.status : 502).json({
              code: 'GOOGLE_DRIVE_ERROR',
              error:
                errJson.error?.message ||
                `Unable to access Google Sheet "${spreadsheetId}" with your connected Google account (HTTP ${metaRes.status}).`,
            });
            return;
          }

          const meta = (await metaRes.json()) as { id?: string; name?: string; mimeType?: string };
          let workbookBuf: Buffer | null = null;

          if (meta.mimeType === 'application/vnd.google-apps.spreadsheet') {
            const exportApiRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/export?mimeType=${encodeURIComponent('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}`,
              { headers: authHeaders },
            );
            if (exportApiRes.ok) {
              workbookBuf = Buffer.from(await exportApiRes.arrayBuffer());
            } else {
              const ssMetaRes = await fetch(
                `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
                { headers: authHeaders },
              );
              if (!ssMetaRes.ok) {
                const errJson = (await ssMetaRes.json().catch(() => ({}))) as {
                  error?: { message?: string };
                };
                res.status(ssMetaRes.status).json({
                  code: 'GOOGLE_SHEETS_ERROR',
                  error:
                    errJson.error?.message ||
                    `Unable to read Google Sheet "${spreadsheetId}" via Sheets API (HTTP ${ssMetaRes.status}).`,
                });
                return;
              }
              const ssMeta = (await ssMetaRes.json()) as {
                sheets?: Array<{ properties?: { title?: string } }>;
              };
              const titles = (ssMeta.sheets || [])
                .map((s) => s.properties?.title)
                .filter((t): t is string => Boolean(t));
              if (titles.length === 0) {
                res.status(422).json({
                  error: `Google Sheet "${meta.name || spreadsheetId}" has no readable worksheets.`,
                });
                return;
              }
              const batchParams = new URLSearchParams();
              titles.forEach((title) => batchParams.append('ranges', `'${title.replace(/'/g, "''")}'`));
              const batchRes = await fetch(
                `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${batchParams.toString()}`,
                { headers: authHeaders },
              );
              if (!batchRes.ok) {
                res.status(batchRes.status).json({
                  error: `Failed to fetch worksheet rows from Google Sheet "${spreadsheetId}".`,
                });
                return;
              }
              const batchJson = (await batchRes.json()) as {
                valueRanges?: Array<{ range: string; values?: unknown[][] }>;
              };
              workbookBuf = buildWorkbookBufferFromSheetsValueRanges(batchJson.valueRanges || []);
            }
          } else {
            const mediaRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}?alt=media&supportsAllDrives=true`,
              { headers: authHeaders },
            );
            if (!mediaRes.ok) {
              res.status(mediaRes.status).json({
                error: `Unable to download spreadsheet file "${meta.name || spreadsheetId}" from Google Drive (HTTP ${mediaRes.status}).`,
              });
              return;
            }
            workbookBuf = Buffer.from(await mediaRes.arrayBuffer());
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

          const updatedDb = await runWithDbLock((liveDb) => {
            const synced = parseStockWorkbookToDatabase(workbookBuf!, liveDb, {
              databaseFolderId,
              spreadsheetId,
            });
            synced.outwardsStock = mergeOutwardsFromSheet(liveDb.outwardsStock, synced.outwardsStock);
            synced.interProjectTransfers = mergeTransfersFromSheet(
              liveDb.interProjectTransfers || [],
              synced.interProjectTransfers || [],
            );
            synced.stockSummary = buildStockSummaryRows(synced);
            appendAuditLog(synced, {
              userId: req.sessionUser!.userId,
              userName: req.sessionUser!.userName,
              action: 'SYNC_FROM_GOOGLE_WORKSPACE',
              entityType: 'StockDatabase',
              entityId: spreadsheetId,
              details: `Synced "${meta.name || spreadsheetId}" via Google Workspace (${folderName || databaseFolderId})`,
            });
            Object.assign(liveDb, synced);
            return liveDb;
          });

          res.json({
            ok: true,
            source: 'google-workspace',
            sheetName: meta.name || 'Stock Register',
            databaseFolderName: folderName || undefined,
            counts: summarizeDatabaseCounts(updatedDb),
            db: sanitizeDatabaseForClient(updatedDb, loadCredentials()),
          });
          return;
        }

        const exportUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/export?format=xlsx`;
        const upstream = await fetch(exportUrl, { method: 'GET', redirect: 'follow' });
        const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
        if (
          !upstream.ok ||
          upstream.url.includes('accounts.google.com') ||
          contentType.includes('text/html')
        ) {
          res.status(422).json({
            code: 'GOOGLE_AUTH_REQUIRED',
            error:
              `Google Sheet "${spreadsheetId}" is private. Click "Connect Google & Sync" to authorize read access directly, or deploy Code.gs as a Web App in Settings.`,
          });
          return;
        }

        const buf = Buffer.from(await upstream.arrayBuffer());
        const updatedDb = await runWithDbLock((liveDb) => {
          const synced = parseStockWorkbookToDatabase(buf, liveDb, {
            databaseFolderId,
            spreadsheetId,
          });
          synced.outwardsStock = mergeOutwardsFromSheet(liveDb.outwardsStock, synced.outwardsStock);
          synced.interProjectTransfers = mergeTransfersFromSheet(
            liveDb.interProjectTransfers || [],
            synced.interProjectTransfers || [],
          );
          synced.stockSummary = buildStockSummaryRows(synced);
          appendAuditLog(synced, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'SYNC_FROM_GOOGLE_SHEET',
            entityType: 'StockDatabase',
            entityId: spreadsheetId,
            details: `Synced Stock Register from Google Sheet ${spreadsheetId} (Folder ${databaseFolderId})`,
          });
          Object.assign(liveDb, synced);
          return liveDb;
        });

        res.json({
          ok: true,
          source: 'google-sheet-export',
          counts: summarizeDatabaseCounts(updatedDb),
          db: sanitizeDatabaseForClient(updatedDb, loadCredentials()),
        });
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    },
  );

  app.post(
    '/api/stock-sync/import-xlsx',
    requireAuth,
    requireGranularPermission('settings.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as {
          fileName?: string;
          base64Xlsx?: string;
          databaseFolderId?: string;
          spreadsheetId?: string;
        };
        if (!body.base64Xlsx) {
          res.status(400).json({ error: 'Select a Stock Register .xlsx file to import.' });
          return;
        }
        const cleanB64 = body.base64Xlsx.includes(',')
          ? body.base64Xlsx.split(',')[1]
          : body.base64Xlsx;
        const buf = Buffer.from(cleanB64, 'base64');
        const updatedDb = await runWithDbLock((liveDb) => {
          const synced = parseStockWorkbookToDatabase(buf, liveDb, {
            databaseFolderId:
              body.databaseFolderId || liveDb.settings.databaseFolderId || STOCK_DATABASE_FOLDER_ID,
            spreadsheetId:
              body.spreadsheetId || liveDb.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
          });
          synced.outwardsStock = mergeOutwardsFromSheet(liveDb.outwardsStock, synced.outwardsStock);
          synced.interProjectTransfers = mergeTransfersFromSheet(
            liveDb.interProjectTransfers || [],
            synced.interProjectTransfers || [],
          );
          synced.stockSummary = buildStockSummaryRows(synced);
          appendAuditLog(synced, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'IMPORT_STOCK_WORKBOOK',
            entityType: 'StockDatabase',
            entityId: synced.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
            details: `Updated Stock Register from workbook "${body.fileName || 'Stock Register.xlsx'}"`,
          });
          Object.assign(liveDb, synced);
          return liveDb;
        });
        res.json({
          ok: true,
          source: 'xlsx-upload',
          counts: summarizeDatabaseCounts(updatedDb),
          db: sanitizeDatabaseForClient(updatedDb, loadCredentials()),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  // Settings & Deployment Kit
  app.put(
    '/api/settings',
    requireAuth,
    requireGranularPermission('settings.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const updated = await runWithDbLock( (db) => {
          db.settings = { ...db.settings, ...req.body };
          appendAuditLog(db, {
            userId: req.sessionUser!.userId,
            userName: req.sessionUser!.userName,
            action: 'UPDATE_SETTINGS',
            entityType: 'AppSettings',
            entityId: 'GLOBAL',
            details: 'Updated system configuration',
          });
          return db.settings;
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  // Stock-only Apps Script connection config persistence & diagnostic proxy (authenticated Staff only)
  app.get('/api/stock-gas-connection', requireAuth, (_req: AuthedRequest, res) => {
    try {
      const db = loadDatabase();
      const url = db.settings.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL;
      res.json({
        appsScriptWebAppUrl: url,
        useAppsScriptBackend: Boolean(db.settings.useAppsScriptBackend && url),
        databaseFolderId: db.settings.databaseFolderId || STOCK_DATABASE_FOLDER_ID,
        spreadsheetId: db.settings.spreadsheetId || STOCK_SPREADSHEET_ID,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put(
    '/api/stock-gas-connection',
    requireAuth,
    requireGranularPermission('settings.manage'),
    async (req: AuthedRequest, res) => {
      try {
        const body = (req.body || {}) as {
          appsScriptWebAppUrl?: string;
          useAppsScriptBackend?: boolean;
          databaseFolderId?: string;
          spreadsheetId?: string;
        };
        const updated = await runWithDbLock((db) => {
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
          return {
            appsScriptWebAppUrl: db.settings.appsScriptWebAppUrl,
            useAppsScriptBackend: Boolean(db.settings.useAppsScriptBackend),
            databaseFolderId: db.settings.databaseFolderId,
            spreadsheetId: db.settings.spreadsheetId,
          };
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  const GAS_ACTION_ROLES: Record<string, UserRole[]> = {
    health: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    stockHealth: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    me: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    bootstrap: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getInstructions: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getSchema: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getStockSummary: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getVariantStock: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getVariants: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getInwardsStock: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getOutwardsStock: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getInterProjectTransfers: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getDocument: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getStockLedger: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getReports: ['Administrator', 'Stock Manager', 'Approver', 'Viewer'],
    getAuditLogs: ['Administrator', 'Stock Manager', 'Approver'],
    refreshStockSummary: ['Administrator', 'Stock Manager', 'Approver'],
    generateNumber: ['Administrator', 'Stock Manager', 'Approver'],
    createItem: ['Administrator', 'Stock Manager'],
    updateItem: ['Administrator', 'Stock Manager'],
    createVariant: ['Administrator', 'Stock Manager'],
    updateVariant: ['Administrator', 'Stock Manager'],
    createCategory: ['Administrator', 'Stock Manager'],
    createUnit: ['Administrator', 'Stock Manager'],
    createEmployee: ['Administrator', 'Stock Manager', 'Approver'],
    updateEmployee: ['Administrator', 'Stock Manager'],
    deleteEmployee: ['Administrator', 'Stock Manager'],
    addOpeningStock: ['Administrator', 'Stock Manager'],
    createInward: ['Administrator', 'Stock Manager'],
    updateInwardStatus: ['Administrator', 'Stock Manager'],
    extractPoPdf: ['Administrator', 'Stock Manager'],
    createOutward: ['Administrator', 'Stock Manager', 'Approver'],
    outwardAction: ['Administrator', 'Stock Manager', 'Approver'],
    updateOutward: ['Administrator', 'Stock Manager', 'Approver'],
    upsertOutwards: ['Administrator', 'Stock Manager', 'Approver'],
    createTransfer: ['Administrator', 'Stock Manager', 'Approver'],
    transferAction: ['Administrator', 'Stock Manager', 'Approver'],
    updateTransfer: ['Administrator', 'Stock Manager', 'Approver'],
    upsertTransfers: ['Administrator', 'Stock Manager', 'Approver'],
    uploadDocument: ['Administrator', 'Stock Manager', 'Approver'],
    extractDispatchPdf: ['Administrator', 'Stock Manager', 'Approver'],
    assignHistoricalVariant: ['Administrator'],
    createProject: ['Administrator'],
    updateProject: ['Administrator'],
    importProjects: ['Administrator'],
    editOpeningStock: ['Administrator'],
    createUser: ['Administrator'],
    updateUser: ['Administrator'],
    updateSettings: ['Administrator'],
    dailyBackup: ['Administrator'],
    restoreBackup: ['Administrator'],
  };

  app.post(
    '/api/stock-gas-proxy',
    requireAuth,
    async (req: AuthedRequest, res) => {
      try {
        const { gasUrl, method, body } = (req.body || {}) as {
          gasUrl?: string;
          method?: 'GET' | 'POST';
          body?: Record<string, unknown>;
        };
        const cleanUrl = String(gasUrl || '').trim();
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(cleanUrl);
        } catch {
          res.status(400).json({ ok: false, error: 'Invalid Google Apps Script Web App URL.' });
          return;
        }
        if (
          parsedUrl.protocol !== 'https:' ||
          parsedUrl.hostname !== 'script.google.com' ||
          !parsedUrl.pathname.startsWith('/macros/') ||
          !parsedUrl.pathname.endsWith('/exec')
        ) {
          res.status(400).json({
            ok: false,
            error:
              'Stock Apps Script Web App URL must be a valid https://script.google.com/macros/s/.../exec deployment URL.',
          });
          return;
        }

        const requestedAction = String((method || 'GET').toUpperCase() === 'GET' ? 'stockHealth' : body?.action || '').trim();
        const allowedForAction = GAS_ACTION_ROLES[requestedAction];
        if (!allowedForAction) {
          res.status(403).json({
            ok: false,
            error: `Apps Script action "${requestedAction || 'unknown'}" is not permitted via proxy.`,
            code: 'FORBIDDEN',
          });
          return;
        }
        if (!allowedForAction.includes(req.sessionUser!.role)) {
          res.status(403).json({
            ok: false,
            error: `Role "${req.sessionUser!.role}" cannot invoke "${requestedAction}".`,
            code: 'FORBIDDEN',
          });
          return;
        }

        const sharedSecret = getEnvGasSharedSecret();
        const postToGas = async (gasToken?: string) =>
          fetch(parsedUrl.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              app: 'stock',
              ...((method || 'GET').toUpperCase() === 'GET' ? { action: 'stockHealth' } : (body || {})),
              sharedSecret: sharedSecret || undefined,
              token: gasToken || undefined,
              operator: {
                userId: req.sessionUser!.userId,
                userName: req.sessionUser!.userName,
                email: req.sessionUser!.email,
                role: req.sessionUser!.role,
              },
            }),
            redirect: 'follow',
          });

        let gasToken = sharedSecret
          ? undefined
          : await ensureStockGasSessionToken(parsedUrl.toString(), req.sessionUser!.email);
        let upstream = await postToGas(gasToken);

        let text = (await upstream.text()).trim();
        if (upstream.url.includes('accounts.google.com') || text.startsWith('<')) {
          res.status(502).json({
            ok: false,
            code: 'HTML_SIGNIN_OR_PERMISSION',
            error:
              'Google Apps Script returned an HTML Sign-In/error page instead of JSON. Redeploy Code.gs with "Execute as: Me" and "Who has access: Anyone".',
          });
          return;
        }
        if (!upstream.ok) {
          res.status(502).json({
            ok: false,
            code: 'UPSTREAM_HTTP',
            error: `Google Apps Script returned HTTP ${upstream.status}. Verify deployment permissions and script version.`,
          });
          return;
        }
        try {
          let parsedJson = JSON.parse(text) as { ok?: boolean; error?: string };
          if (
            !parsedJson.ok &&
            !sharedSecret &&
            String(parsedJson.error || '').toLowerCase().includes('authentication required')
          ) {
            gasToken = await ensureStockGasSessionToken(
              parsedUrl.toString(),
              req.sessionUser!.email,
              true,
            );
            if (gasToken) {
              upstream = await postToGas(gasToken);
              text = (await upstream.text()).trim();
              if (upstream.ok && text && !text.startsWith('<')) {
                parsedJson = JSON.parse(text) as { ok?: boolean; error?: string };
              }
            }
          }
          res.json(parsedJson);
        } catch {
          res.status(502).json({
            ok: false,
            code: 'INVALID_JSON',
            error: `Google Apps Script returned invalid JSON: ${text.slice(0, 160)}`,
          });
        }
      } catch (err) {
        res.status(502).json({
          ok: false,
          code: 'PROXY_ERROR',
          error: err instanceof Error ? err.message : 'Unable to reach Stock Apps Script Web App.',
        });
      }
    },
  );

  app.get(
    '/api/deploy-bundle',
    requireAuth,
    requireGranularPermission('settings.manage'),
    (_req: AuthedRequest, res) => {
      res.json({
        appsScriptCode: getAppsScriptCode(),
        appsScriptSetupGuideMd: getAppsScriptSetupGuide(),
        databaseSetupMd: DATABASE_SETUP_MD,
        driveSetupMd: DRIVE_SETUP_MD,
        githubDeployMd: GITHUB_DEPLOY_MD,
        userManualMd: USER_MANUAL_MD,
      });
    },
  );

  app.get(
    '/api/download/Stock_Code.gs',
    requireAuth,
    requireGranularPermission('settings.manage'),
    (_req: AuthedRequest, res) => {
      const code = getAppsScriptCode();
      if (!code) {
        res.status(404).send('Stock_Code.gs not found.');
        return;
      }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="Stock_Code.gs"');
      res.send(code);
    },
  );

  app.get(
    '/api/download/Code.gs',
    requireAuth,
    requireGranularPermission('settings.manage'),
    (_req: AuthedRequest, res) => {
      const code = getAppsScriptCode();
      if (!code) {
        res.status(404).send('Stock_Code.gs not found.');
        return;
      }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="Stock_Code.gs"');
      res.send(code);
    },
  );

  app.get(
    '/api/download/APPS_SCRIPT_SETUP_GUIDE.md',
    requireAuth,
    requireGranularPermission('settings.manage'),
    (_req: AuthedRequest, res) => {
      const guide = getAppsScriptSetupGuide();
      if (!guide) {
        res.status(404).send('APPS_SCRIPT_SETUP_GUIDE.md not found.');
        return;
      }
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="APPS_SCRIPT_SETUP_GUIDE.md"');
      res.send(guide);
    },
  );

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'Magic Bus Stock Management System',
      timestamp: new Date().toISOString(),
    });
  });

  // Ensure any unknown /api/* route never falls through to Vite/SPA HTML
  app.use('/api', requireAuth, (_req: AuthedRequest, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  // When running under the Express full-stack server, advertise Express mode to the SPA
  // while keeping public/stock-config.js as 'gas' for static GitHub Pages builds.
  app.get('/stock-config.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('application/javascript').send(
      `window.__MB_STOCK_CONFIG__ = ${JSON.stringify({
        backendMode: 'express',
        appsScriptWebAppUrl: '',
      })};\n`,
    );
  });

  // Vite dev middleware or static dist
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Magic Bus Stock Register server listening on http://localhost:${port}`);
  });
}

startServer();
