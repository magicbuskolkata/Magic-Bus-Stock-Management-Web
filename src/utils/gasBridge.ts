import type { OperatorIdentity } from '../types/inventory';

/**
 * Standalone Stock Management Google Apps Script bridge.
 * Designed for direct GitHub Pages -> Stock Apps Script Web App communication
 * using CORS-safe requests (no shared secrets, no Sheet IDs, no Folder IDs in frontend code).
 */

export interface GasMappedRequest {
  action: string;
  payload: Record<string, unknown>;
}

export interface GasHealthResult {
  ok: boolean;
  app?: string;
  version?: string;
  timezone?: string;
  service?: string;
  spreadsheetId?: string;
  spreadsheetName?: string;
  spreadsheetUrl?: string;
  databaseFolderId?: string;
  databaseFolderName?: string;
  rootFolderId?: string;
  rootFolderName?: string;
  folderVerified?: boolean;
  expectedSheets?: string[];
  sheetNames?: string[];
  missingSheets?: string[];
  matchedSheetCount?: number;
  headerAudit?: Record<
    string,
    {
      exists: boolean;
      actualHeaders: string[];
      missingHeaders: string[];
    }
  >;
  timestamp?: string;
  error?: string;
}

export interface GasCallOptions {
  preferGet?: boolean;
  fetchImpl?: typeof fetch;
}

const GAS_URL_KEY = 'mb_stock_gas_webapp_url';
const GAS_MODE_KEY = 'mb_stock_use_gas_backend';
const LEGACY_GAS_URL_KEY = 'mb_gas_webapp_url';
const LEGACY_GAS_MODE_KEY = 'mb_use_gas_backend';

declare global {
  interface Window {
    __MB_CONFIG__?: {
      appsScriptWebAppUrl?: string;
      useAppsScriptBackend?: boolean;
      databaseFolderId?: string;
      spreadsheetId?: string;
    };
    __MB_STOCK_CONFIG__?: {
      appsScriptWebAppUrl?: string;
      backendMode?: 'gas' | 'express';
    };
  }
}

function readEnvStockGasUrl(): string {
  try {
    const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
    return String(metaEnv?.VITE_STOCK_GAS_URL || '').trim();
  } catch {
    return '';
  }
}

function readEnvBackendMode(): 'gas' | 'express' | '' {
  try {
    const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
    const raw = String(metaEnv?.VITE_BACKEND_MODE || '').trim().toLowerCase();
    if (raw === 'gas' || raw === 'express') return raw;
    return '';
  } catch {
    return '';
  }
}

export function getDefaultStockGasUrl(): string {
  const envUrl = readEnvStockGasUrl();
  if (envUrl) return envUrl;
  if (typeof window !== 'undefined' && window.__MB_STOCK_CONFIG__?.appsScriptWebAppUrl) {
    return String(window.__MB_STOCK_CONFIG__.appsScriptWebAppUrl).trim();
  }
  return '';
}

export function isStaticGasDeployment(): boolean {
  if (readEnvBackendMode() === 'gas') return true;
  if (typeof window !== 'undefined' && window.__MB_STOCK_CONFIG__?.backendMode === 'gas') {
    return true;
  }
  return false;
}

export function validateGasWebAppUrl(rawUrl: string): {
  valid: boolean;
  cleanUrl: string;
  error?: string;
} {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) {
    return {
      valid: false,
      cleanUrl: '',
      error: 'Google Apps Script Web App URL is required.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    return {
      valid: false,
      cleanUrl,
      error: 'Invalid URL format. Paste a full https://script.google.com/macros/s/.../exec URL.',
    };
  }
  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      cleanUrl,
      error: 'Google Apps Script Web App URL must start with https://.',
    };
  }
  if (parsed.hostname !== 'script.google.com') {
    return {
      valid: false,
      cleanUrl,
      error: 'URL must point to script.google.com (Google Apps Script Web App deployment).',
    };
  }
  if (parsed.pathname.endsWith('/dev')) {
    return {
      valid: false,
      cleanUrl,
      error:
        'Test deployment URLs ending in "/dev" only work when logged into Google Apps Script. Deploy a Web App and use the "/exec" URL.',
    };
  }
  if (!parsed.pathname.startsWith('/macros/') || !parsed.pathname.endsWith('/exec')) {
    return {
      valid: false,
      cleanUrl,
      error:
        'Invalid Google Apps Script Web App URL. Expected https://script.google.com/macros/s/.../exec.',
    };
  }
  return { valid: true, cleanUrl };
}

export function getGasConfig(): { url: string; enabled: boolean } {
  const defaultUrl = getDefaultStockGasUrl();
  const staticGas = isStaticGasDeployment();

  if (typeof window === 'undefined') {
    return { url: defaultUrl, enabled: staticGas };
  }

  const storedUrl =
    window.localStorage.getItem(GAS_URL_KEY) ??
    window.localStorage.getItem(LEGACY_GAS_URL_KEY);
  const storedEnabled =
    window.localStorage.getItem(GAS_MODE_KEY) ??
    window.localStorage.getItem(LEGACY_GAS_MODE_KEY);

  const url = (storedUrl !== null && storedUrl.trim() ? storedUrl : defaultUrl).trim();
  const enabled = staticGas
    ? true
    : storedEnabled !== null
      ? storedEnabled === 'true'
      : Boolean(window.__MB_STOCK_CONFIG__?.backendMode === 'gas');

  return { url, enabled };
}

export function setGasConfig(url: string, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  const cleanUrl = url.trim();
  window.localStorage.setItem(GAS_URL_KEY, cleanUrl);
  window.localStorage.setItem(GAS_MODE_KEY, enabled ? 'true' : 'false');
  window.localStorage.setItem(LEGACY_GAS_URL_KEY, cleanUrl);
  window.localStorage.setItem(LEGACY_GAS_MODE_KEY, enabled ? 'true' : 'false');
}

export function hydrateGasConfigFromServer(conn?: {
  appsScriptWebAppUrl?: string;
  useAppsScriptBackend?: boolean;
}): void {
  if (typeof window === 'undefined' || !conn) return;
  const hasStoredMode =
    window.localStorage.getItem(GAS_MODE_KEY) !== null ||
    window.localStorage.getItem(LEGACY_GAS_MODE_KEY) !== null;
  const hasStoredUrl =
    window.localStorage.getItem(GAS_URL_KEY) !== null ||
    window.localStorage.getItem(LEGACY_GAS_URL_KEY) !== null;
  if (!hasStoredUrl && conn.appsScriptWebAppUrl) {
    const clean = String(conn.appsScriptWebAppUrl).trim();
    window.localStorage.setItem(GAS_URL_KEY, clean);
    window.localStorage.setItem(LEGACY_GAS_URL_KEY, clean);
  }
  if (!hasStoredMode && typeof conn.useAppsScriptBackend === 'boolean') {
    const val = conn.useAppsScriptBackend ? 'true' : 'false';
    window.localStorage.setItem(GAS_MODE_KEY, val);
    window.localStorage.setItem(LEGACY_GAS_MODE_KEY, val);
  }
}

export function mapRestCallToGasAction(
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
): GasMappedRequest | null {
  const upper = method.toUpperCase();
  const [cleanPath, queryString = ''] = path.split('?');
  const searchParams = new URLSearchParams(queryString);

  if (cleanPath === '/api/auth/request-otp' && upper === 'POST') {
    return { action: 'requestLoginOtp', payload: body || {} };
  }
  if (cleanPath === '/api/auth/verify-otp' && upper === 'POST') {
    return { action: 'verifyLoginOtp', payload: body || {} };
  }
  if (cleanPath === '/api/auth/login' && upper === 'POST') {
    return { action: 'login', payload: body || {} };
  }
  if (cleanPath === '/api/auth/logout' && upper === 'POST') {
    return { action: 'logout', payload: {} };
  }
  if (cleanPath === '/api/auth/me' && upper === 'GET') {
    return { action: 'me', payload: {} };
  }
  if (cleanPath === '/api/bootstrap' && upper === 'GET') {
    return { action: 'bootstrap', payload: {} };
  }
  if (cleanPath === '/api/stock-sync/pull' && upper === 'POST') {
    return { action: 'bootstrap', payload: {} };
  }

  // Master Data
  if (cleanPath === '/api/masters/items' && upper === 'POST') {
    return { action: 'createItem', payload: { data: body || {} } };
  }
  if (cleanPath.startsWith('/api/masters/items/') && upper === 'PUT') {
    const itemId = decodeURIComponent(cleanPath.slice('/api/masters/items/'.length));
    return { action: 'updateItem', payload: { itemId, data: body || {} } };
  }
  if (cleanPath === '/api/masters/variants' && upper === 'GET') {
    return {
      action: 'getVariants',
      payload: {
        itemId: searchParams.get('itemId') || '',
        activeOnly: searchParams.get('activeOnly') === 'true',
      },
    };
  }
  if (cleanPath === '/api/masters/variants' && upper === 'POST') {
    return { action: 'createVariant', payload: { data: body || {} } };
  }
  if (cleanPath.startsWith('/api/masters/variants/') && upper === 'PUT') {
    const variantId = decodeURIComponent(cleanPath.slice('/api/masters/variants/'.length));
    return { action: 'updateVariant', payload: { variantId, data: body || {} } };
  }
  if (cleanPath === '/api/masters/projects/import' && upper === 'POST') {
    return { action: 'importProjects', payload: { rows: (body?.rows as unknown[]) || [] } };
  }
  if (cleanPath === '/api/masters/projects' && upper === 'POST') {
    return { action: 'createProject', payload: { data: body || {} } };
  }
  if (cleanPath.startsWith('/api/masters/projects/') && upper === 'PUT') {
    const projectId = decodeURIComponent(cleanPath.slice('/api/masters/projects/'.length));
    return { action: 'updateProject', payload: { projectId, data: body || {} } };
  }
  if (cleanPath === '/api/masters/categories' && upper === 'POST') {
    return { action: 'createCategory', payload: { data: body || {} } };
  }
  if (cleanPath === '/api/masters/units' && upper === 'POST') {
    return { action: 'createUnit', payload: { data: body || {} } };
  }
  if (cleanPath === '/api/masters/employees' && upper === 'POST') {
    return { action: 'createEmployee', payload: { data: body || {} } };
  }
  if (cleanPath.startsWith('/api/masters/employees/') && upper === 'PUT') {
    const employeeId = decodeURIComponent(cleanPath.slice('/api/masters/employees/'.length));
    return { action: 'updateEmployee', payload: { employeeId, data: body || {} } };
  }
  if (cleanPath.startsWith('/api/masters/employees/') && upper === 'DELETE') {
    const employeeId = decodeURIComponent(cleanPath.slice('/api/masters/employees/'.length));
    return { action: 'deleteEmployee', payload: { employeeId } };
  }
  if (cleanPath === '/api/masters/locations' && upper === 'GET') {
    return {
      action: 'getLocations',
      payload: {
        activeOnly: searchParams.get('activeOnly') === 'true',
      },
    };
  }
  if (cleanPath === '/api/masters/locations' && upper === 'POST') {
    return { action: 'createLocation', payload: { data: body || {} } };
  }
  if (cleanPath.startsWith('/api/masters/locations/') && upper === 'PUT') {
    const locationId = decodeURIComponent(cleanPath.slice('/api/masters/locations/'.length));
    return { action: 'updateLocation', payload: { locationId, data: body || {} } };
  }

  // Opening Stock
  if (cleanPath === '/api/opening-stock' && upper === 'POST') {
    return { action: 'addOpeningStock', payload: { data: body || {} } };
  }
  if (cleanPath.startsWith('/api/opening-stock/') && upper === 'PUT') {
    const openingEntryId = decodeURIComponent(cleanPath.slice('/api/opening-stock/'.length));
    return { action: 'editOpeningStock', payload: { openingEntryId, data: body || {} } };
  }

  // Inward Stock / GRN
  if (cleanPath === '/api/inwards' && upper === 'GET') {
    return { action: 'getInwardsStock', payload: {} };
  }
  if (cleanPath === '/api/inwards' && upper === 'POST') {
    return { action: 'createInward', payload: { data: body || {} } };
  }
  const inwardStatusMatch = cleanPath.match(/^\/api\/inwards\/([^/]+)\/status$/);
  if (inwardStatusMatch && upper === 'PUT') {
    return {
      action: 'updateInwardStatus',
      payload: { inwardEntryId: decodeURIComponent(inwardStatusMatch[1]), data: body || {} },
    };
  }

  // Outward Stock / Issue
  if (cleanPath === '/api/outwards' && upper === 'GET') {
    return { action: 'getOutwardsStock', payload: {} };
  }
  if (cleanPath === '/api/outwards' && upper === 'POST') {
    return { action: 'createOutward', payload: { data: body || {} } };
  }
  if (cleanPath === '/api/outwards/sync-retry' && upper === 'POST') {
    return { action: 'upsertOutwards', payload: { entries: (body?.entries as unknown[]) || [] } };
  }
  const outwardActionMatch = cleanPath.match(/^\/api\/outwards\/([^/]+)\/action$/);
  if (outwardActionMatch && upper === 'PUT') {
    return {
      action: 'outwardAction',
      payload: { issueNumber: decodeURIComponent(outwardActionMatch[1]), data: body || {} },
    };
  }
  const outwardEditMatch = cleanPath.match(/^\/api\/outwards\/([^/]+)$/);
  if (outwardEditMatch && upper === 'PUT') {
    return {
      action: 'updateOutward',
      payload: { issueNumber: decodeURIComponent(outwardEditMatch[1]), data: body || {} },
    };
  }

  // Inter-Project Stock Transfers
  if (cleanPath === '/api/transfers' && upper === 'GET') {
    return { action: 'getInterProjectTransfers', payload: {} };
  }
  if (cleanPath === '/api/transfers' && upper === 'POST') {
    return { action: 'createTransfer', payload: { data: body || {} } };
  }
  if (cleanPath === '/api/transfers/sync-retry' && upper === 'POST') {
    return { action: 'upsertTransfers', payload: { entries: (body?.entries as unknown[]) || [] } };
  }
  const transferActionMatch = cleanPath.match(/^\/api\/transfers\/([^/]+)\/action$/);
  if (transferActionMatch && upper === 'PUT') {
    return {
      action: 'transferAction',
      payload: { transferNumber: decodeURIComponent(transferActionMatch[1]), data: body || {} },
    };
  }
  const transferEditMatch = cleanPath.match(/^\/api\/transfers\/([^/]+)$/);
  if (transferEditMatch && upper === 'PUT') {
    return {
      action: 'updateTransfer',
      payload: { transferNumber: decodeURIComponent(transferEditMatch[1]), data: body || {} },
    };
  }

  // Number generation, Documents, Ledger, Reports & Audit Logs
  if (cleanPath === '/api/numbers/next' && upper === 'POST') {
    return { action: 'generateNumber', payload: body || {} };
  }
  if (cleanPath === '/api/documents' && upper === 'POST') {
    return { action: 'uploadDocument', payload: body || {} };
  }
  if (cleanPath.startsWith('/api/documents/') && upper === 'GET') {
    const fileId = decodeURIComponent(cleanPath.slice('/api/documents/'.length));
    return { action: 'getDocument', payload: { fileId } };
  }
  if (cleanPath === '/api/instructions' && upper === 'GET') {
    return { action: 'getInstructions', payload: {} };
  }
  if (cleanPath === '/api/schema' && upper === 'GET') {
    return { action: 'getSchema', payload: {} };
  }
  if (cleanPath === '/api/audit-logs' && upper === 'GET') {
    return { action: 'getAuditLogs', payload: {} };
  }
  if (cleanPath === '/api/database/validate' && (upper === 'GET' || upper === 'POST')) {
    return { action: 'validateDatabase', payload: {} };
  }
  if (cleanPath === '/api/database/backup-validate' && upper === 'POST') {
    return { action: 'backupAndValidate', payload: {} };
  }
  if (cleanPath === '/api/stock-summary' && upper === 'GET') {
    return {
      action: 'getStockSummary',
      payload: {
        filter: {
          projectId: searchParams.get('projectId') || '',
          locationId: searchParams.get('locationId') || '',
          categoryName: searchParams.get('categoryName') || '',
          itemId: searchParams.get('itemId') || '',
        },
      },
    };
  }
  if (cleanPath === '/api/stock-summary/refresh' && upper === 'POST') {
    return { action: 'refreshStockSummary', payload: {} };
  }
  if (cleanPath === '/api/location-stock' && upper === 'GET') {
    return {
      action: 'getLocationStock',
      payload: {
        projectId: searchParams.get('projectId') || '',
        locationId: searchParams.get('locationId') || '',
        itemId: searchParams.get('itemId') || '',
        variantId: searchParams.get('variantId') || '',
        filter: {
          financialYear: searchParams.get('financialYear') || '',
          dateFrom: searchParams.get('dateFrom') || '',
          dateTo: searchParams.get('dateTo') || '',
          projectId: searchParams.get('projectId') || '',
          projectName: searchParams.get('projectName') || '',
          projectIdQuery: searchParams.get('projectIdQuery') || '',
          locationId: searchParams.get('locationId') || '',
          categoryName: searchParams.get('categoryName') || '',
          itemId: searchParams.get('itemId') || '',
          itemName: searchParams.get('itemName') || '',
          itemCode: searchParams.get('itemCode') || '',
          variantId: searchParams.get('variantId') || '',
          variantSku: searchParams.get('variantSku') || '',
          stockStatus: searchParams.get('stockStatus') || '',
        },
      },
    };
  }
  if (cleanPath === '/api/variant-stock' && upper === 'GET') {
    return {
      action: 'getVariantStock',
      payload: {
        projectId: searchParams.get('projectId') || '',
        locationId: searchParams.get('locationId') || '',
        itemId: searchParams.get('itemId') || '',
        variantId: searchParams.get('variantId') || '',
      },
    };
  }
  if (cleanPath === '/api/migration/assign-variant' && upper === 'POST') {
    return { action: 'assignHistoricalVariant', payload: body || {} };
  }
  if (cleanPath === '/api/stock-ledger' && upper === 'GET') {
    return {
      action: 'getStockLedger',
      payload: {
        filter: {
          projectId: searchParams.get('projectId') || '',
          locationId: searchParams.get('locationId') || '',
          categoryName: searchParams.get('categoryName') || '',
          itemId: searchParams.get('itemId') || '',
          variantId: searchParams.get('variantId') || '',
        },
      },
    };
  }
  if (cleanPath === '/api/reports' && upper === 'GET') {
    return {
      action: 'getReports',
      payload: {
        reportType: searchParams.get('reportType') || 'category-stock',
        filter: {
          projectId: searchParams.get('projectId') || '',
          locationId: searchParams.get('locationId') || '',
          financialYear: searchParams.get('financialYear') || '',
          projectName: searchParams.get('projectName') || '',
          projectIdQuery: searchParams.get('projectIdQuery') || '',
          categoryName: searchParams.get('categoryName') || '',
          itemId: searchParams.get('itemId') || '',
          itemName: searchParams.get('itemName') || '',
          itemCode: searchParams.get('itemCode') || '',
          variantId: searchParams.get('variantId') || '',
          variantSku: searchParams.get('variantSku') || '',
          stockStatus: searchParams.get('stockStatus') || '',
          brand: searchParams.get('brand') || '',
          size: searchParams.get('size') || '',
          color: searchParams.get('color') || '',
          dateFrom: searchParams.get('dateFrom') || '',
          dateTo: searchParams.get('dateTo') || '',
        },
      },
    };
  }

  // PDF Extraction & Drive Upload
  if (cleanPath === '/api/extract/po' && upper === 'POST') {
    return { action: 'extractPoPdf', payload: { files: (body?.files as unknown[]) || [] } };
  }
  if (cleanPath === '/api/extract/dispatch' && upper === 'POST') {
    return { action: 'extractDispatchPdf', payload: { files: (body?.files as unknown[]) || [] } };
  }

  // Users, Settings, Backups
  if (cleanPath === '/api/users' && upper === 'GET') {
    return { action: 'getUsers', payload: {} };
  }
  if (cleanPath === '/api/users' && upper === 'POST') {
    return { action: 'createUser', payload: { data: body || {} } };
  }
  if (cleanPath.startsWith('/api/users/') && upper === 'PUT') {
    const userId = decodeURIComponent(cleanPath.slice('/api/users/'.length));
    return { action: 'updateUser', payload: { userId, data: body || {} } };
  }
  if (cleanPath.startsWith('/api/users/') && upper === 'DELETE') {
    const userId = decodeURIComponent(cleanPath.slice('/api/users/'.length));
    return { action: 'deleteUser', payload: { userId, hardDelete: body?.hardDelete === true } };
  }
  if (cleanPath === '/api/settings' && upper === 'PUT') {
    return { action: 'updateSettings', payload: { data: body || {} } };
  }
  if (cleanPath === '/api/backups' && upper === 'POST') {
    return { action: 'dailyBackup', payload: body || {} };
  }
  if (cleanPath === '/api/backups/restore' && upper === 'POST') {
    return { action: 'restoreBackup', payload: body || {} };
  }

  return null;
}

function parseGasJsonText(text: string, httpStatus: number): Record<string, unknown> {
  const trimmed = String(text || '').trim();
  if (!trimmed) {
    throw new Error(`Google Apps Script returned an empty response (HTTP ${httpStatus}).`);
  }
  if (trimmed.startsWith('<')) {
    if (
      trimmed.toLowerCase().includes('accounts.google.com') ||
      trimmed.toLowerCase().includes('sign in')
    ) {
      throw new Error(
        'Google Apps Script requires sign-in (returned HTML login page). Redeploy Stock_Code.gs Web App with "Execute as: Me" and "Who has access: Anyone".',
      );
    }
    throw new Error(
      `Google Apps Script returned an HTML error page instead of JSON (HTTP ${httpStatus}). Verify the Web App deployment URL ends with "/exec" and uses "Who has access: Anyone".`,
    );
  }
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    throw new Error(`Invalid JSON returned by Google Apps Script: ${trimmed.slice(0, 180)}`);
  }
}

export function isGasAuthErrorMessage(msg: string): boolean {
  const lower = String(msg || '').toLowerCase();
  return (
    lower.includes('authentication required') ||
    lower.includes('session expired') ||
    lower.includes('session has been revoked') ||
    lower.includes('invalid session token') ||
    lower.includes('user access record no longer exists') ||
    lower.includes('not authorized to access') ||
    lower.includes('currently inactive') ||
    lower.includes('account is inactive')
  );
}

/**
 * Direct CORS-safe communication with the standalone Stock_Code.gs Google Apps Script Web App.
 * Uses text/plain POST payloads to prevent browser CORS preflight failures on GitHub Pages.
 * Never sends shared secrets from frontend code.
 */
export async function callGasWebApp<T>(
  gasUrl: string,
  mapped: GasMappedRequest,
  token: string | null,
  _operator?: OperatorIdentity,
  options?: GasCallOptions,
): Promise<T> {
  const check = validateGasWebAppUrl(gasUrl);
  if (!check.valid) {
    throw new Error(check.error);
  }

  const doFetch = options?.fetchImpl || fetch;
  const cleanToken = token ? String(token).trim() : '';

  let json: Record<string, unknown>;
  try {
    if (options?.preferGet) {
      const qs = new URLSearchParams({
        app: 'stock',
        action: mapped.action,
      });
      if (cleanToken) qs.set('token', cleanToken);
      for (const [k, v] of Object.entries(mapped.payload || {})) {
        if (v !== undefined && v !== null && typeof v !== 'object') {
          qs.set(k, String(v));
        }
      }
      const sep = check.cleanUrl.includes('?') ? '&' : '?';
      const res = await doFetch(`${check.cleanUrl}${sep}${qs.toString()}`, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
      });
      const text = await res.text();
      json = parseGasJsonText(text, res.status);
    } else {
      const requestBody: Record<string, unknown> = {
        app: 'stock',
        action: mapped.action,
        token: cleanToken,
        ...mapped.payload,
      };
      // Google Apps Script Web Apps require text/plain to avoid CORS preflight failures
      const res = await doFetch(check.cleanUrl, {
        method: 'POST',
        redirect: 'follow',
        cache: 'no-store',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(requestBody),
      });
      const text = await res.text();
      json = parseGasJsonText(text, res.status);
    }
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error(
        'Unable to reach the Stock Google Apps Script Web App (network or CORS restriction). Verify Stock_Code.gs is deployed as a Web App with "Execute as: Me" and "Who has access: Anyone".',
      );
    }
    throw err;
  }

  if (!json.ok) {
    const errMsg = String(json.error || 'Google Apps Script request failed.');
    throw new Error(errMsg);
  }

  return normalizeGasActionResponse<T>(mapped.action, json);
}

export function normalizeGasActionResponse<T>(
  action: string,
  json: Record<string, unknown>,
): T {
  if (action === 'requestLoginOtp') {
    return {
      ok: true,
      email: json.email,
      expiresInSeconds: json.expiresInSeconds,
      cooldownSeconds: json.cooldownSeconds,
      message: json.message,
    } as T;
  }
  if (action === 'login' || action === 'verifyLoginOtp') {
    return { ok: true, session: json.session, user: json.user } as T;
  }
  if (action === 'me') {
    return { ok: true, user: json.user } as T;
  }
  if (action === 'logout') {
    return { ok: true } as T;
  }
  if (action === 'extractPoPdf' || action === 'extractDispatchPdf') {
    return { documents: json.documents } as T;
  }
  if (action === 'bootstrap') {
    return json.data as T;
  }
  if (action === 'getInstructions') {
    return { instructions: json.instructions } as T;
  }
  if (action === 'getSchema') {
    return { schema: json.schema, expectedHeaders: json.expectedHeaders } as T;
  }
  if (action === 'getAuditLogs') {
    return { auditLogs: Array.isArray(json.auditLogs) ? json.auditLogs : [] } as T;
  }
  if (action === 'getUsers') {
    return { ok: true, users: Array.isArray(json.users) ? json.users : [] } as T;
  }
  if (action === 'getStockSummary' || action === 'refreshStockSummary') {
    return { stockSummary: json.stockSummary, sheetRows: json.sheetRows } as T;
  }
  if (action === 'getVariants') {
    return { variants: json.variants } as T;
  }
  if (action === 'getLocations') {
    return { locations: Array.isArray(json.locations) ? json.locations : [] } as T;
  }
  if (action === 'getLocationStock') {
    return { ok: true, ...json } as T;
  }
  if (action === 'getInwardsStock') {
    return {
      sheet: json.sheet || 'Inwards Stock',
      syncedFromSheet: true,
      inwardsStock: Array.isArray(json.inwardsStock) ? json.inwardsStock : [],
    } as T;
  }
  if (action === 'createInward' || action === 'updateInwardStatus') {
    const baseData = (json.data !== undefined ? json.data : json) as Record<string, unknown>;
    return {
      ...baseData,
      sheetName: 'Inwards Stock',
      sheetSynced: true,
    } as T;
  }
  if (action === 'getOutwardsStock') {
    return {
      sheet: json.sheet || 'Outwards Stock',
      syncedFromSheet: true,
      outwardsStock: Array.isArray(json.outwardsStock) ? json.outwardsStock : [],
    } as T;
  }
  if (
    action === 'createOutward' ||
    action === 'outwardAction' ||
    action === 'updateOutward' ||
    action === 'upsertOutwards'
  ) {
    const baseData = (json.data !== undefined ? json.data : json) as Record<string, unknown>;
    return {
      ...baseData,
      sheetName: 'Outwards Stock',
      sheetSynced: true,
      syncStatus: 'synced',
      databaseSaved: true,
    } as T;
  }
  if (action === 'getInterProjectTransfers') {
    return {
      sheet: json.sheet || 'Inter-Project Transfers',
      syncedFromSheet: true,
      interProjectTransfers: Array.isArray(json.interProjectTransfers)
        ? json.interProjectTransfers
        : [],
    } as T;
  }
  if (
    action === 'createTransfer' ||
    action === 'transferAction' ||
    action === 'updateTransfer' ||
    action === 'upsertTransfers'
  ) {
    const baseData = (json.data !== undefined ? json.data : json) as Record<string, unknown>;
    return {
      ...baseData,
      sheetName: 'Inter-Project Transfers',
      sheetSynced: true,
      syncStatus: 'synced',
      databaseSaved: true,
    } as T;
  }
  if (action === 'getVariantStock') {
    return json as T;
  }
  if (action === 'getStockLedger') {
    return { ledger: json.ledger } as T;
  }
  if (action === 'getReports') {
    return { report: json.report } as T;
  }
  if (action === 'getDocument') {
    return { document: json.document } as T;
  }
  if (action === 'generateNumber') {
    return { number: json.number } as T;
  }
  return (json.data !== undefined ? json.data : json) as T;
}

/**
 * Verifies the standalone Stock_Code.gs Web App health endpoint via direct POST
 * (keeps session token out of query strings).
 */
export async function testGasWebAppHealth(
  gasUrl: string,
  token?: string | null,
  options?: { fetchImpl?: typeof fetch },
): Promise<GasHealthResult> {
  const check = validateGasWebAppUrl(gasUrl);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }

  const doFetch = options?.fetchImpl || fetch;
  try {
    const res = await doFetch(check.cleanUrl, {
      method: 'POST',
      redirect: 'follow',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        app: 'stock',
        action: 'stockHealth',
        token: token ? String(token).trim() : '',
      }),
    });
    const text = await res.text();
    const parsed = parseGasJsonText(text, res.status);
    return parsed as unknown as GasHealthResult;
  } catch (err) {
    if (err instanceof TypeError) {
      return {
        ok: false,
        error:
          'Unable to connect to Google Apps Script Web App (network/CORS block). Ensure Stock_Code.gs is deployed as a Web App with "Execute as: Me" and "Who has access: Anyone".',
      };
    }
    return {
      ok: false,
      error: (err as Error).message || 'Health check failed.',
    };
  }
}
