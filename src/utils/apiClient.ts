import {
  callGasWebApp,
  getGasConfig,
  isGasAuthErrorMessage,
  isStaticGasDeployment,
  mapRestCallToGasAction,
} from './gasBridge';
import { getGoogleAccessToken } from './googleWorkspaceSync';
import { isOfficialMagicBusEmail } from './userPermissions';
import { hasCoreStockCollections, normalizeStockDatabase } from './stockDbNormalize';
import type { OperatorIdentity, UserAccount, UserRole } from '../types/inventory';

let activeStorageMode: 'express' | 'gas' = isStaticGasDeployment() ? 'gas' : 'express';
let inMemoryOperator: OperatorIdentity | null = null;
// Session token stays in JS memory unless the user explicitly checks "Remember Me".
const REMEMBERED_EMAIL_KEY = 'mb_stock_remembered_email';
const REMEMBERED_GAS_SESSION_KEY = 'mb_stock_remembered_gas_session';
let inMemoryGasToken: string | null = null;
let inMemoryGasExpiresAt: number | null = null;
let inMemoryPrefetchedBootstrap: unknown = null;
let unauthorizedHandler: (() => void) | null = null;

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted iframe)
  }
  return null;
}

export function getRememberedLoginEmail(): string {
  const storage = getSafeLocalStorage();
  if (!storage) return '';
  try {
    const raw = String(storage.getItem(REMEMBERED_EMAIL_KEY) || '').trim().toLowerCase();
    return raw && isOfficialMagicBusEmail(raw) ? raw : '';
  } catch {
    return '';
  }
}

export function setRememberedLoginEmail(email: string | null): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    const clean = String(email || '').trim().toLowerCase();
    if (clean && isOfficialMagicBusEmail(clean)) {
      storage.setItem(REMEMBERED_EMAIL_KEY, clean);
    } else {
      storage.removeItem(REMEMBERED_EMAIL_KEY);
    }
  } catch {
    // Ignore storage write errors
  }
}

function readPersistedGasSession(): { token: string; expiresAt: number | null } | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(REMEMBERED_GAS_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; expiresAt?: unknown };
    const token = typeof parsed?.token === 'string' ? parsed.token.trim() : '';
    const expiresAt =
      typeof parsed?.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
        ? parsed.expiresAt
        : null;
    if (!token || (expiresAt !== null && Date.now() >= expiresAt)) {
      storage.removeItem(REMEMBERED_GAS_SESSION_KEY);
      return null;
    }
    return { token, expiresAt };
  } catch {
    storage.removeItem(REMEMBERED_GAS_SESSION_KEY);
    return null;
  }
}

function writePersistedGasSession(
  token: string | null,
  expiresAt: number | null,
  remember: boolean,
): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    if (remember && token) {
      storage.setItem(
        REMEMBERED_GAS_SESSION_KEY,
        JSON.stringify({ token, expiresAt }),
      );
    } else {
      storage.removeItem(REMEMBERED_GAS_SESSION_KEY);
    }
  } catch {
    // Ignore storage write errors
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function getStockStorageMode(): 'express' | 'gas' {
  return activeStorageMode;
}

export function getGasSessionToken(): string | null {
  if (!inMemoryGasToken) {
    const restored = readPersistedGasSession();
    if (restored) {
      inMemoryGasToken = restored.token;
      inMemoryGasExpiresAt = restored.expiresAt;
    }
  }
  if (!inMemoryGasToken) return null;
  if (inMemoryGasExpiresAt && Date.now() >= inMemoryGasExpiresAt) {
    inMemoryGasToken = null;
    inMemoryGasExpiresAt = null;
    inMemoryOperator = null;
    writePersistedGasSession(null, null, false);
    return null;
  }
  return inMemoryGasToken;
}

export function setGasSessionToken(
  token: string | null,
  expiresAt?: number | null,
  remember = false,
): void {
  inMemoryGasToken = token ? String(token).trim() : null;
  inMemoryGasExpiresAt =
    inMemoryGasToken && typeof expiresAt === 'number' && Number.isFinite(expiresAt)
      ? expiresAt
      : null;
  writePersistedGasSession(inMemoryGasToken, inMemoryGasExpiresAt, remember);
}

export function getOperatorIdentity(): OperatorIdentity | null {
  return inMemoryOperator;
}

export function setOperatorIdentity(identity: OperatorIdentity | null): void {
  inMemoryOperator = identity ? { ...identity } : null;
}

export function consumePrefetchedBootstrap<T>(): T | null {
  const payload = inMemoryPrefetchedBootstrap as T | null;
  inMemoryPrefetchedBootstrap = null;
  return payload;
}

export function clearClientSessionState(): void {
  inMemoryOperator = null;
  inMemoryGasToken = null;
  inMemoryGasExpiresAt = null;
  inMemoryPrefetchedBootstrap = null;
  if (typeof window !== 'undefined') {
    const legacyKeys = [
      REMEMBERED_GAS_SESSION_KEY,
      'mb_stock_session_token',
      'mb_stock_operator_role',
      'mb_stock_operator_name',
      'mb_stock_operator_id',
    ];
    for (const k of legacyKeys) {
      try {
        window.localStorage.removeItem(k);
        window.sessionStorage.removeItem(k);
      } catch {
        // Ignore storage errors
      }
    }
  }
}

export interface AuthStatusResponse {
  ok: boolean;
  authenticated: boolean;
  needsInitialSetup: boolean;
}

export interface AuthSessionResponse {
  ok?: boolean;
  user: UserAccount;
  session?: { token?: string; expiresAt?: number; ttlSeconds?: number };
  bootstrap?: unknown;
}

export const STOCK_AUTH_REQUIRED_MESSAGE =
  'Authentication required. Direct public access to Magic Bus Stock Management System is disabled.';

function shouldUseDirectGas(): boolean {
  const cfg = getGasConfig();
  return isStaticGasDeployment() || cfg.enabled;
}

async function handleDirectGasRequest<T>(
  url: string,
  method: string,
  bodyObj?: Record<string, unknown>,
): Promise<T> {
  const gasConfig = getGasConfig();
  const [cleanPath] = url.split('?');

  if (cleanPath === '/api/auth/status' && method === 'GET') {
    const token = getGasSessionToken();
    return {
      ok: true,
      authenticated: Boolean(token),
      needsInitialSetup: false,
    } as T;
  }

  if (!gasConfig.url) {
    throw new ApiError(
      'Standalone Google Apps Script backend URL is not configured. Set VITE_STOCK_GAS_URL or enter your deployed Stock_Code.gs Web App URL in Settings.',
      400,
      'GAS_URL_MISSING',
    );
  }

  if (cleanPath === '/api/stock-gas-connection' && method === 'GET') {
    return {
      ok: true,
      appsScriptWebAppUrl: gasConfig.url,
      useAppsScriptBackend: true,
    } as T;
  }

  const mapped = mapRestCallToGasAction(url, method, bodyObj);
  if (!mapped) {
    throw new ApiError(
      `Operation "${method} ${cleanPath}" requires a server endpoint that is not available on static GitHub Pages hosting.`,
      501,
      'GAS_ROUTE_UNMAPPED',
    );
  }

  const isPublicAuthAction = mapped.action === 'login' || mapped.action === 'logout';
  const token = getGasSessionToken();

  if (!isPublicAuthAction && !token) {
    clearClientSessionState();
    if (unauthorizedHandler) unauthorizedHandler();
    throw new ApiError(STOCK_AUTH_REQUIRED_MESSAGE, 401, 'AUTH_REQUIRED');
  }

  activeStorageMode = 'gas';
  try {
    const result = await callGasWebApp<T>(gasConfig.url, mapped, token);
    return result;
  } catch (err) {
    const message = (err as Error).message || 'Apps Script operation failed.';
    if (!isPublicAuthAction && isGasAuthErrorMessage(message)) {
      clearClientSessionState();
      if (unauthorizedHandler) unauthorizedHandler();
      throw new ApiError(message, 401, 'SESSION_INVALID');
    }
    throw new ApiError(message, mapped.action === 'login' ? 403 : 400);
  }
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();

  let bodyObj: Record<string, unknown> | undefined;
  if (typeof options.body === 'string' && options.body.trim()) {
    try {
      bodyObj = JSON.parse(options.body) as Record<string, unknown>;
    } catch {
      bodyObj = undefined;
    }
  }

  // Standalone GAS mode (GitHub Pages or user-enabled direct Stock_Code.gs mode):
  // zero reliance on Express routes or /api/stock-gas-proxy.
  if (shouldUseDirectGas()) {
    const [cleanPath] = url.split('?');
    const isExpressOnlyHostMeta =
      cleanPath === '/api/stock-sync/import-xlsx' ||
      cleanPath === '/api/deploy-bundle' ||
      cleanPath === '/api/stock-gas-connection';

    if (isStaticGasDeployment() || !isExpressOnlyHostMeta) {
      if (isStaticGasDeployment() && isExpressOnlyHostMeta) {
        if (cleanPath === '/api/stock-gas-connection' && method === 'GET') {
          return handleDirectGasRequest<T>(url, method, bodyObj);
        }
        throw new ApiError(
          `"${cleanPath}" is only available when running the full-stack server. In GitHub Pages mode, manage data directly via the standalone Stock Apps Script backend.`,
          501,
          'STATIC_HOST_UNSUPPORTED',
        );
      }
      return handleDirectGasRequest<T>(url, method, bodyObj);
    }
  }

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const googleToken = headers.get('X-Google-Access-Token') || getGoogleAccessToken();
  if (googleToken && !headers.has('X-Google-Access-Token')) {
    headers.set('X-Google-Access-Token', googleToken);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });

  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `Request failed with status ${res.status}`;
    const errCode =
      typeof parsed === 'object' && parsed !== null && 'code' in parsed
        ? String((parsed as { code: unknown }).code)
        : undefined;

    if (res.status === 401 && url !== '/api/auth/login' && url !== '/api/auth/setup') {
      clearClientSessionState();
      if (unauthorizedHandler) {
        unauthorizedHandler();
      }
    }
    throw new ApiError(errMsg, res.status, errCode);
  }

  activeStorageMode = 'express';
  return parsed as T;
}

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return apiRequest<AuthStatusResponse>('/api/auth/status');
}

export async function fetchCurrentUser(): Promise<OperatorIdentity | null> {
  try {
    const res = await apiRequest<{ ok: boolean; user: OperatorIdentity }>('/api/auth/me');
    if (res?.user) {
      setOperatorIdentity(res.user);
      return res.user;
    }
    return null;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      clearClientSessionState();
      return null;
    }
    throw err;
  }
}

export function isAllowedStockEmail(email: string): boolean {
  return isOfficialMagicBusEmail(email);
}

export async function loginWithCredentials(payload: {
  email: string;
  rememberMe?: boolean;
}): Promise<UserAccount> {
  const includeBootstrap = shouldUseDirectGas();
  const res = await apiRequest<AuthSessionResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: String(payload.email || '').trim().toLowerCase(),
      rememberMe: Boolean(payload.rememberMe),
      ...(includeBootstrap ? { includeBootstrap: true } : {}),
    }),
  });
  if (res.session?.token) {
    setGasSessionToken(
      res.session.token,
      res.session.expiresAt ?? null,
      Boolean(payload.rememberMe),
    );
  }
  if (res.bootstrap && hasCoreStockCollections(res.bootstrap)) {
    const normalized = normalizeStockDatabase(res.bootstrap);
    inMemoryPrefetchedBootstrap = normalized;
  } else {
    inMemoryPrefetchedBootstrap = null;
  }
  setOperatorIdentity({
    userId: res.user.userId,
    userName: res.user.userName,
    email: res.user.email,
    role: res.user.role as UserRole,
    department: res.user.department,
    location: res.user.location,
    locationName: res.user.locationName,
    permission: res.user.permission,
    customModules: res.user.customModules,
    modulePermissions: res.user.modulePermissions,
    locationPermissions: res.user.locationPermissions,
  });
  return res.user;
}

export async function logoutStaffSession(): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } finally {
    clearClientSessionState();
  }
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read file ${file.name}`));
    reader.readAsDataURL(file);
  });
}
