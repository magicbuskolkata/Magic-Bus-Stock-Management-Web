import {
  callGasWebApp,
  getGasConfig,
  isGasAuthErrorMessage,
  isStaticGasDeployment,
  mapRestCallToGasAction,
} from './gasBridge';
import { getGoogleAccessToken } from './googleWorkspaceSync';
import { isOfficialMagicBusEmail } from './userPermissions';
import type { OperatorIdentity, UserAccount, UserRole } from '../types/inventory';

let activeStorageMode: 'express' | 'gas' = isStaticGasDeployment() ? 'gas' : 'express';
let inMemoryOperator: OperatorIdentity | null = null;
// Session token is kept strictly in JS memory — never persisted in localStorage/sessionStorage.
let inMemoryGasToken: string | null = null;
let inMemoryGasExpiresAt: number | null = null;
let unauthorizedHandler: (() => void) | null = null;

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
  if (!inMemoryGasToken) return null;
  if (inMemoryGasExpiresAt && Date.now() >= inMemoryGasExpiresAt) {
    inMemoryGasToken = null;
    inMemoryGasExpiresAt = null;
    inMemoryOperator = null;
    return null;
  }
  return inMemoryGasToken;
}

export function setGasSessionToken(token: string | null, expiresAt?: number | null): void {
  inMemoryGasToken = token ? String(token).trim() : null;
  inMemoryGasExpiresAt =
    inMemoryGasToken && typeof expiresAt === 'number' && Number.isFinite(expiresAt)
      ? expiresAt
      : null;
}

export function getOperatorIdentity(): OperatorIdentity | null {
  return inMemoryOperator;
}

export function setOperatorIdentity(identity: OperatorIdentity | null): void {
  inMemoryOperator = identity ? { ...identity } : null;
}

export function clearClientSessionState(): void {
  inMemoryOperator = null;
  inMemoryGasToken = null;
  inMemoryGasExpiresAt = null;
  if (typeof window !== 'undefined') {
    const legacyKeys = [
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

  const isPublicAuthAction =
    mapped.action === 'requestLoginOtp' ||
    mapped.action === 'verifyLoginOtp' ||
    mapped.action === 'login' ||
    mapped.action === 'logout';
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
    throw new ApiError(
      message,
      mapped.action === 'login' ||
        mapped.action === 'verifyLoginOtp' ||
        mapped.action === 'requestLoginOtp'
        ? 403
        : 400,
    );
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

    if (
      res.status === 401 &&
      url !== '/api/auth/login' &&
      url !== '/api/auth/request-otp' &&
      url !== '/api/auth/verify-otp' &&
      url !== '/api/auth/setup'
    ) {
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

export interface OtpRequestResponse {
  ok: boolean;
  email: string;
  expiresInSeconds: number;
  cooldownSeconds: number;
  message: string;
}

export async function requestLoginOtp(email: string): Promise<OtpRequestResponse> {
  return apiRequest<OtpRequestResponse>('/api/auth/request-otp', {
    method: 'POST',
    body: JSON.stringify({
      email: String(email || '').trim().toLowerCase(),
    }),
  });
}

export async function verifyLoginOtp(payload: {
  email: string;
  otp: string;
  rememberMe?: boolean;
}): Promise<UserAccount> {
  const res = await apiRequest<AuthSessionResponse>('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({
      email: String(payload.email || '').trim().toLowerCase(),
      otp: String(payload.otp || '').trim(),
      rememberMe: Boolean(payload.rememberMe),
    }),
  });
  if (res.session?.token) {
    setGasSessionToken(res.session.token, res.session.expiresAt ?? null);
  }
  setOperatorIdentity({
    userId: res.user.userId,
    userName: res.user.userName,
    email: res.user.email,
    role: res.user.role as UserRole,
    department: res.user.department,
    location: res.user.location,
    permission: res.user.permission,
    customModules: res.user.customModules,
  });
  return res.user;
}

export async function loginWithCredentials(payload: {
  email: string;
  otp?: string;
  rememberMe?: boolean;
}): Promise<UserAccount> {
  return verifyLoginOtp({
    email: payload.email,
    otp: payload.otp || '',
    rememberMe: payload.rememberMe,
  });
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
