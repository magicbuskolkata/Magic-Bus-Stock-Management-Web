import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  BookOpenCheck,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileArchive,
  FolderKanban,
  Home,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  Menu,
  Package,
  PackagePlus,
  RefreshCw,
  Settings,
  Tags,
  User,
  Users,
  X,
} from 'lucide-react';
import type { OperatorIdentity, StockDatabase } from '../types/inventory';
import { verifySettingsPassword } from '../utils/settingsLock';
import {
  canUserAccessModule,
  canUserManageUsers,
  filterAuthorizedLocations,
  hasAnyGranularPermission,
  hasGranularPermission,
  isLocationIdAuthorized,
  resolveUserLocationScope,
} from '../utils/userPermissions';
import {
  ApiError,
  consumePrefetchedBootstrap,
  fetchCurrentUser,
  getGasSessionToken,
  apiRequest,
} from '../utils/apiClient';
import {
  getGasConfig,
  hydrateGasConfigFromServer,
  isStaticGasDeployment,
  setGasConfig,
  testGasWebAppHealth,
  validateGasWebAppUrl,
} from '../utils/gasBridge';
import {
  connectGoogleWorkspaceForSync,
  subscribeGoogleSyncAccount,
  type ConnectedGoogleAccount,
} from '../utils/googleWorkspaceSync';
import { StockErrorBoundary } from './StockErrorBoundary';
import { normalizeStockDatabase } from '../utils/stockDbNormalize';
import { buildStockSummaryRows } from '../utils/stockEngine';
import type { MasterTab } from './MastersView';
import type { ReportKey } from '../utils/reportBuilders';

const DashboardView = lazy(() =>
  import('./DashboardView').then((m) => ({ default: m.DashboardView })),
);
const MastersView = lazy(() =>
  import('./MastersView').then((m) => ({ default: m.MastersView })),
);
const OpeningStockView = lazy(() =>
  import('./OpeningStockView').then((m) => ({ default: m.OpeningStockView })),
);
const InwardStockView = lazy(() =>
  import('./InwardStockView').then((m) => ({ default: m.InwardStockView })),
);
const OutwardStockView = lazy(() =>
  import('./OutwardStockView').then((m) => ({ default: m.OutwardStockView })),
);
const LocationStockView = lazy(() =>
  import('./LocationStockView').then((m) => ({ default: m.LocationStockView })),
);
const ReportsView = lazy(() =>
  import('./ReportsView').then((m) => ({ default: m.ReportsView })),
);
const DocumentRegisterView = lazy(() =>
  import('./DocumentRegisterView').then((m) => ({ default: m.DocumentRegisterView })),
);
const UsersManagementView = lazy(() =>
  import('./UsersAndSettingsView').then((m) => ({ default: m.UsersManagementView })),
);
const SettingsView = lazy(() =>
  import('./UsersAndSettingsView').then((m) => ({ default: m.SettingsView })),
);

export type StockNavKey =
  | 'dashboard'
  | 'item-master'
  | 'variant-master'
  | 'project-master'
  | 'category-master'
  | 'location-master'
  | 'employee-master'
  | 'units-master'
  | 'opening-stock'
  | 'inwards'
  | 'outwards'
  | 'stock-register'
  | 'location-stock'
  | 'documents'
  | 'reports'
  | 'users'
  | 'settings';

export const STOCK_NAV_ITEMS: Array<{
  key: StockNavKey;
  label: string;
  group: string;
  icon: typeof LayoutDashboard;
}> = [
  { key: 'dashboard', label: 'Stock Dashboard', group: 'Overview', icon: LayoutDashboard },
  { key: 'location-stock', label: 'Location Stock', group: 'Overview', icon: MapPin },
  { key: 'item-master', label: 'Item Master', group: 'Masters', icon: Package },
  { key: 'variant-master', label: 'Variant Master', group: 'Masters', icon: Layers },
  { key: 'project-master', label: 'Project Master', group: 'Masters', icon: Briefcase },
  { key: 'category-master', label: 'Category Master', group: 'Masters', icon: Tags },
  { key: 'location-master', label: 'Location Master', group: 'Masters', icon: MapPin },
  { key: 'employee-master', label: 'Employee Master', group: 'Masters', icon: FolderKanban },
  { key: 'opening-stock', label: 'Opening Stock', group: 'Inventory', icon: PackagePlus },
  { key: 'inwards', label: 'Inward Stock / GRN', group: 'Inventory', icon: ArrowDownLeft },
  { key: 'outwards', label: 'Outward Stock / Material Issue', group: 'Inventory', icon: ArrowUpRight },
  { key: 'stock-register', label: 'Stock Register', group: 'Registers & Audit', icon: BookOpenCheck },
  { key: 'documents', label: 'Document Register', group: 'Registers & Audit', icon: FileArchive },
  { key: 'reports', label: 'Reports', group: 'Registers & Audit', icon: BarChart3 },
  { key: 'users', label: 'User Access Management', group: 'Administration', icon: Users },
  { key: 'settings', label: 'Settings', group: 'Administration', icon: Settings },
];

const MASTER_TAB_MAP: Partial<Record<StockNavKey, MasterTab>> = {
  'item-master': 'items',
  'variant-master': 'variants',
  'project-master': 'projects',
  'category-master': 'categories',
  'location-master': 'locations',
  'employee-master': 'employees',
  'units-master': 'units',
};

const REVERSE_MASTER_MAP: Record<MasterTab, StockNavKey> = {
  items: 'item-master',
  variants: 'variant-master',
  projects: 'project-master',
  categories: 'category-master',
  locations: 'location-master',
  employees: 'employee-master',
  units: 'units-master',
};


interface StockManagementWorkspaceProps {
  sessionUser: OperatorIdentity;
  activeSection: StockNavKey;
  onSelectSection: (section: StockNavKey) => void;
  onNavigateHome: () => void;
  onLogout: () => Promise<void>;
}

const BUDGET_DASHBOARD_HOME_URL = 'https://magicbuskolkata.github.io/Budget-Dashboard/';

export function StockManagementWorkspace({
  sessionUser: initialSessionUser,
  activeSection,
  onSelectSection,
  onNavigateHome,
  onLogout,
}: StockManagementWorkspaceProps) {
  const [liveSessionUser, setLiveSessionUser] = useState<OperatorIdentity>(initialSessionUser);
  useEffect(() => {
    setLiveSessionUser(initialSessionUser);
  }, [initialSessionUser]);
  const sessionUser = liveSessionUser;
  const [db, setDb] = useState<StockDatabase | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; type: 'success' | 'error'; msg: string } | null>(
    null,
  );
  const [variantItemFilter, setVariantItemFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [dashboardSubTab, setDashboardSubTab] = useState<'overview' | 'insights'>('overview');
  const [outwardNavTarget, setOutwardNavTarget] = useState<{
    section: 'regular' | 'transfer';
    query: string;
  } | null>(null);
  const [transferTabActive, setTransferTabActive] = useState(false);
  const [moreModulesOpen, setMoreModulesOpen] = useState(false);
  const [initialReportKey, setInitialReportKey] = useState<ReportKey | undefined>(undefined);
  const [signingOut, setSigningOut] = useState(false);
  const [settingsUnlocked, setSettingsUnlocked] = useState(false);
  const [settingsLockPromptOpen, setSettingsLockPromptOpen] = useState(false);
  const [settingsPasswordInput, setSettingsPasswordInput] = useState('');
  const [settingsPasswordVisible, setSettingsPasswordVisible] = useState(false);
  const [settingsPasswordError, setSettingsPasswordError] = useState<string | null>(null);
  const [settingsVerifying, setSettingsVerifying] = useState(false);

  const openSettingsLockPrompt = useCallback(() => {
    setSettingsPasswordInput('');
    setSettingsPasswordVisible(false);
    setSettingsPasswordError(null);
    setSettingsLockPromptOpen(true);
  }, []);

  const handleCloseSettingsLockPrompt = useCallback(() => {
    setSettingsLockPromptOpen(false);
    setSettingsPasswordInput('');
    setSettingsPasswordVisible(false);
    setSettingsPasswordError(null);
  }, []);

  const handleRequestSettingsAccess = useCallback(() => {
    setTransferTabActive(false);
    if (settingsUnlocked) {
      onSelectSection('settings');
      return;
    }
    openSettingsLockPrompt();
  }, [onSelectSection, openSettingsLockPrompt, settingsUnlocked]);

  const handleUnlockSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsPasswordInput) {
      setSettingsPasswordError('Please enter the Settings password.');
      return;
    }
    setSettingsVerifying(true);
    setSettingsPasswordError(null);
    try {
      const ok = await verifySettingsPassword(settingsPasswordInput);
      if (!ok) {
        setSettingsPasswordError('Incorrect password. Please try again.');
        return;
      }
      setSettingsUnlocked(true);
      setSettingsLockPromptOpen(false);
      setSettingsPasswordInput('');
      setSettingsPasswordVisible(false);
      onSelectSection(activeSection === 'users' ? 'users' : 'settings');
    } catch (err) {
      setSettingsPasswordError((err as Error).message || 'Unable to verify password.');
    } finally {
      setSettingsVerifying(false);
    }
  };

  const handleOpenTransferTab = useCallback(
    (transferNumber: string) => {
      setTransferTabActive(true);
      setOutwardNavTarget({ section: 'transfer', query: transferNumber });
      onSelectSection('outwards');
    },
    [onSelectSection],
  );

  const handleOpenOutwardIssue = useCallback(
    (issueNumber: string) => {
      setTransferTabActive(false);
      setOutwardNavTarget({ section: 'regular', query: issueNumber });
      onSelectSection('outwards');
    },
    [onSelectSection],
  );

  const handleOpenReport = useCallback(
    (reportKey: ReportKey) => {
      setInitialReportKey(reportKey);
      onSelectSection('reports');
    },
    [onSelectSection],
  );

  const operatorRole = sessionUser.role;

  const locationScope = useMemo(
    () => resolveUserLocationScope(sessionUser, db?.locations || []),
    [sessionUser, db?.locations],
  );

  const authorizedLocations = useMemo(
    () => filterAuthorizedLocations(db?.locations || [], locationScope),
    [db?.locations, locationScope],
  );

  const scopedDb = useMemo<StockDatabase | null>(() => {
    if (!db) return null;
    if (locationScope.isAllLocations) return db;
    if (!locationScope.hasValidLocation) {
      return {
        ...db,
        openingStock: [],
        inwardsStock: [],
        outwardsStock: [],
        interProjectTransfers: [],
        stockSummary: [],
      };
    }
    const scopedBase: StockDatabase = {
      ...db,
      openingStock: (db.openingStock || []).filter((r) =>
        isLocationIdAuthorized(locationScope, r.locationId),
      ),
      inwardsStock: (db.inwardsStock || []).filter((r) =>
        isLocationIdAuthorized(locationScope, r.locationId),
      ),
      outwardsStock: (db.outwardsStock || []).filter((r) =>
        isLocationIdAuthorized(locationScope, r.locationId),
      ),
      interProjectTransfers: (db.interProjectTransfers || []).filter(
        (r) =>
          isLocationIdAuthorized(locationScope, r.sourceLocationId) ||
          isLocationIdAuthorized(locationScope, r.destinationLocationId),
      ),
      stockSummary: [],
    };
    const summaryFilter =
      locationScope.locationIds.length === 1
        ? { locationId: locationScope.locationIds[0] }
        : {};
    return {
      ...scopedBase,
      stockSummary: buildStockSummaryRows(scopedBase, summaryFilter),
    };
  }, [db, locationScope]);

  const scopedViewDb = useMemo<StockDatabase | null>(() => {
    if (!scopedDb) return null;
    if (locationScope.isAllLocations) return scopedDb;
    return {
      ...scopedDb,
      locations: authorizedLocations,
    };
  }, [scopedDb, authorizedLocations, locationScope.isAllLocations]);

  const authorizedLocationIds = useMemo(
    () => (locationScope.isAllLocations ? undefined : locationScope.locationIds),
    [locationScope.isAllLocations, locationScope.locationIds],
  );

  const notify = useCallback((type: 'success' | 'error', msg: string) => {
    const id = Date.now() + Math.random();
    setToast({ id, type, msg });
    window.setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 9000);
  }, []);

  const [syncing, setSyncing] = useState(false);
  const [googleAccount, setGoogleAccount] = useState<ConnectedGoogleAccount | null>(null);
  const [needsGoogleAuthPrompt, setNeedsGoogleAuthPrompt] = useState(false);

  useEffect(() => {
    return subscribeGoogleSyncAccount(setGoogleAccount);
  }, []);

  const [recoveryUrl, setRecoveryUrl] = useState(() => getGasConfig().url);
  const [recoveringGas, setRecoveringGas] = useState(false);

  const loadBootstrap = useCallback(async (forceFresh = false) => {
    setLoading(true);
    setLoadError(null);
    try {
      if (!forceFresh) {
        const prefetched = normalizeStockDatabase(consumePrefetchedBootstrap<unknown>());
        if (prefetched) {
          setDb(prefetched);
          return;
        }
      }

      if (
        !isStaticGasDeployment() &&
        typeof window !== 'undefined' &&
        localStorage.getItem('mb_stock_use_gas_backend') === null &&
        localStorage.getItem('mb_use_gas_backend') === null
      ) {
        try {
          const conn = await apiRequest<{
            appsScriptWebAppUrl?: string;
            useAppsScriptBackend?: boolean;
          }>('/api/stock-gas-connection');
          hydrateGasConfigFromServer(conn);
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            throw err;
          }
          // Host connection metadata optional if unavailable
        }
      }

      const activeGas = getGasConfig();
      if (activeGas.url) {
        setRecoveryUrl(activeGas.url);
      }

      const rawData = await apiRequest<unknown>('/api/bootstrap');
      const normalized = normalizeStockDatabase(rawData);
      if (!normalized) {
        throw new Error('Stock Register returned an unexpected response format. Please retry.');
      }
      setDb(normalized);
      if (forceFresh) {
        fetchCurrentUser()
          .then((fresh) => {
            if (fresh) setLiveSessionUser(fresh);
          })
          .catch(() => {});
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setDb(null);
        return;
      }
      if (getGasConfig().enabled) {
        setDb(null);
      }
      setLoadError((err as Error).message || 'Failed to load Stock Register data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap, sessionUser.userId]);

  const handleLogoutClick = async () => {
    setSigningOut(true);
    setSettingsUnlocked(false);
    setSettingsLockPromptOpen(false);
    setSettingsPasswordInput('');
    setDb(null);
    try {
      await onLogout();
    } finally {
      setSigningOut(false);
    }
  };

  const handleRecoveryTestAndConnect = async () => {
    const check = validateGasWebAppUrl(recoveryUrl);
    if (!check.valid) {
      setLoadError(check.error || 'Enter a valid Google Apps Script Web App URL.');
      return;
    }
    setRecoveringGas(true);
    try {
      const health = await testGasWebAppHealth(check.cleanUrl, getGasSessionToken());
      if (!health.ok) {
        setLoadError(health.error || 'Google Apps Script health check failed.');
        return;
      }
      if (!health.spreadsheetId || !health.databaseFolderId) {
        setLoadError(
          'This Apps Script deployment does not serve the standalone Stock_Code.gs backend yet. Deploy apps_script/Stock_Code.gs and publish a New Version.',
        );
        return;
      }
      setGasConfig(check.cleanUrl, true);
      await apiRequest('/api/stock-gas-connection', {
        method: 'PUT',
        body: JSON.stringify({
          appsScriptWebAppUrl: check.cleanUrl,
          useAppsScriptBackend: true,
        }),
      }).catch(() => {});
      await loadBootstrap();
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setRecoveringGas(false);
    }
  };

  const handleDisableLiveGasMode = async () => {
    setGasConfig(recoveryUrl.trim(), false);
    await apiRequest('/api/stock-gas-connection', {
      method: 'PUT',
      body: JSON.stringify({
        appsScriptWebAppUrl: recoveryUrl.trim(),
        useAppsScriptBackend: false,
      }),
    }).catch(() => {});
    await loadBootstrap();
  };

  const executeStockSyncPull = useCallback(
    async (explicitGoogleToken?: string) => {
      const res = await apiRequest<{
        ok?: boolean;
        sheetName?: string;
        db?: StockDatabase;
      }>('/api/stock-sync/pull', {
        method: 'POST',
        headers: explicitGoogleToken
          ? { 'X-Google-Access-Token': explicitGoogleToken }
          : undefined,
        body: JSON.stringify({
          databaseFolderId: db?.settings?.databaseFolderId,
          spreadsheetId: db?.settings?.spreadsheetId,
          appsScriptWebAppUrl: db?.settings?.appsScriptWebAppUrl,
        }),
      });
      setNeedsGoogleAuthPrompt(false);
      if (res && 'db' in res && res.db) {
        const syncedDb = normalizeStockDatabase(res.db);
        if (syncedDb) {
          setDb(syncedDb);
          notify(
            'success',
            `Synced "${res.sheetName || 'Stock Register'}" (${syncedDb.items.length} items, ${syncedDb.projects.length} projects, ${syncedDb.openingStock.length} opening, ${syncedDb.inwardsStock.length} GRNs, ${syncedDb.outwardsStock.length} issues).`,
          );
        } else {
          await loadBootstrap();
          notify('success', 'Stock Management System synced with Google Apps Script.');
        }
      } else {
        await loadBootstrap();
        notify('success', 'Stock Management System synced with Google Apps Script.');
      }
    },
    [
      db?.settings?.appsScriptWebAppUrl,
      db?.settings?.databaseFolderId,
      db?.settings?.spreadsheetId,
      loadBootstrap,
      notify,
    ],
  );

  const handleSyncStockData = async () => {
    setSyncing(true);
    try {
      await executeStockSyncPull();
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'GOOGLE_AUTH_REQUIRED' || err.code === 'GOOGLE_AUTH_EXPIRED')
      ) {
        setNeedsGoogleAuthPrompt(true);
        setToast(null);
      } else {
        notify('error', (err as Error).message);
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleAuthorizeAndSyncGoogle = async () => {
    setSyncing(true);
    try {
      const { accessToken } = await connectGoogleWorkspaceForSync();
      await executeStockSyncPull(accessToken);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  const navigateFromChild = (target: string) => {
    if (target === 'masters') {
      onSelectSection('item-master');
      return;
    }
    onSelectSection(target as StockNavKey);
  };

  if (!db) {
    const gasCfg = getGasConfig();
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F4F7F9] px-4 py-12 text-center">
        <div className="w-full max-w-lg rounded-xl border border-[#DFE6EF] bg-white p-8 shadow-sm text-left">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-lg bg-[#F5B800] p-0.5">
                <img
                  src="./assets/aistudio/MBIF_LOGO_2cd8502c.jpg"
                  alt="Magic Bus Logo"
                  className="h-full w-full rounded-md object-cover"
                />
              </div>
              <p className="text-xs font-bold tracking-wide text-[#0B2E59]">
                MAGIC BUS INDIA FOUNDATION
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onNavigateHome}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D8E2EE] px-2.5 text-xs font-medium text-[#0F2942] hover:bg-[#F4F7FB]"
              >
                <Home className="h-3.5 w-3.5" />
                <span>Home</span>
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={handleLogoutClick}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D8E2EE] px-2.5 text-xs font-medium text-[#DC2626] hover:bg-[#FDECEC]"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
          <h1 className="mt-4 text-lg font-bold text-[#0B2E59]">
            Magic Bus Stock Management System
          </h1>
          {loading ? (
            <p className="mt-3 text-sm text-[#5A6F87]">
              {gasCfg.enabled
                ? 'Connecting to live Google Apps Script Stock Register...'
                : 'Loading Stock Register...'}
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <div
                role="alert"
                className="rounded-lg border border-[#DC2626]/35 bg-[#FDECEC] px-3.5 py-3 text-xs text-[#991B1B] space-y-1"
              >
                <p className="font-semibold">
                  {gasCfg.enabled
                    ? 'Live Google Apps Script Connection Failed'
                    : 'Stock Register Connection Error'}
                </p>
                <p>{loadError || 'Unable to connect to Stock Register.'}</p>
                {gasCfg.enabled && (
                  <p className="text-[11px] text-[#991B1B]/85">
                    Local/demo data is hidden while Live Google Apps Script Backend is enabled.
                  </p>
                )}
              </div>

              {gasCfg.enabled && (
                <div className="space-y-2 rounded-lg border border-[#D8E2EE] bg-[#F4F7FB] p-3">
                  <label
                    htmlFor="gas-recovery-url"
                    className="block text-[11px] font-semibold text-[#0F2942]"
                  >
                    Stock Google Apps Script Web App URL
                  </label>
                  <input
                    id="gas-recovery-url"
                    value={recoveryUrl}
                    onChange={(e) => setRecoveryUrl(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="h-9 w-full rounded-lg border border-[#D8E2EE] bg-white px-3 font-mono text-xs"
                  />
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={recoveringGas}
                      onClick={handleRecoveryTestAndConnect}
                      className="h-8 rounded-lg bg-[#0B2E59] px-3 text-xs font-semibold text-white hover:bg-[#12417A] disabled:opacity-50"
                    >
                      {recoveringGas ? 'Verifying...' : 'Test & Reconnect'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDisableLiveGasMode}
                      className="h-8 rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-medium text-[#0F2942] hover:bg-slate-100"
                    >
                      Disable Live GAS Mode
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => loadBootstrap(true)}
                className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A]"
              >
                Retry Connection
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const canViewDashboard = hasGranularPermission(sessionUser, 'dashboard.view');
  const canAccessStockRegister = hasGranularPermission(sessionUser, 'stockRegister.view');
  const canAccessOpening = hasAnyGranularPermission(sessionUser, ['opening.view', 'opening.add']);
  const canAccessInwards = hasAnyGranularPermission(sessionUser, ['inwards.view', 'inwards.add']);
  const canAccessOutwards = hasAnyGranularPermission(sessionUser, ['outwards.view', 'outwards.add']);
  const canAccessTransfers = hasAnyGranularPermission(sessionUser, ['transfers.view', 'transfers.add']);
  const canAccessReports = hasAnyGranularPermission(sessionUser, [
    'reports.view',
    'stockSummary.view',
    'stockRegister.view',
    'history.view',
    'lowStock.view',
    'zeroStock.view',
    'projectStock.view',
    'itemStock.view',
    'locationStock.view',
  ]);
  const canAccessLocationStock = hasGranularPermission(sessionUser, 'locationStock.view');
  const canAccessDocuments = hasGranularPermission(sessionUser, 'documents.view');
  const canViewUserManagement =
    hasGranularPermission(sessionUser, 'userPermissions.manage') ||
    hasGranularPermission(sessionUser, 'audit.view') ||
    canUserManageUsers(sessionUser) ||
    canUserAccessModule(sessionUser, 'audit', 'read');
  const canAccessSettingsArea =
    hasGranularPermission(sessionUser, 'settings.manage') ||
    hasGranularPermission(sessionUser, 'backups.manage') ||
    canViewUserManagement;

  const primaryNavItems: Array<{
    id: string;
    label: string;
    icon: typeof LayoutDashboard;
    isActive: boolean;
    locked?: boolean;
    visible: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      isActive: activeSection === 'dashboard',
      visible: canViewDashboard,
      onClick: () => {
        setTransferTabActive(false);
        setDashboardSubTab('overview');
        onSelectSection('dashboard');
      },
    },
    {
      id: 'stock-register',
      label: 'Stock Register',
      icon: BookOpenCheck,
      isActive: activeSection === 'stock-register',
      visible: canAccessStockRegister,
      onClick: () => {
        setTransferTabActive(false);
        onSelectSection('stock-register');
      },
    },
    {
      id: 'inwards',
      label: 'Add Stock',
      icon: PackagePlus,
      isActive: activeSection === 'inwards',
      visible: canAccessInwards,
      onClick: () => {
        setTransferTabActive(false);
        onSelectSection('inwards');
      },
    },
    {
      id: 'outwards',
      label: 'Issue Material',
      icon: ArrowUpRight,
      isActive: activeSection === 'outwards' && !transferTabActive,
      visible: canAccessOutwards,
      onClick: () => handleOpenOutwardIssue(''),
    },
    {
      id: 'stock-transfer',
      label: 'Stock Transfer',
      icon: ArrowLeftRight,
      isActive: activeSection === 'outwards' && transferTabActive,
      visible: canAccessTransfers,
      onClick: () => handleOpenTransferTab(''),
    },
    {
      id: 'reports',
      label: 'Reports',
      icon: BarChart3,
      isActive: activeSection === 'reports',
      visible: canAccessReports,
      onClick: () => {
        setTransferTabActive(false);
        onSelectSection('reports');
      },
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      isActive: activeSection === 'settings' || activeSection === 'users',
      locked: !settingsUnlocked,
      visible: canAccessSettingsArea,
      onClick: handleRequestSettingsAccess,
    },
  ].filter((item) => item.visible);

  const secondaryNavItems: Array<{
    key: StockNavKey;
    label: string;
    icon: typeof LayoutDashboard;
    visible: boolean;
  }> = [
    { key: 'opening-stock', label: 'Opening Stock', icon: ArrowDownLeft, visible: canAccessOpening },
    { key: 'location-stock', label: 'Location Stock', icon: MapPin, visible: canAccessLocationStock },
    { key: 'item-master', label: 'Item Master', icon: Package, visible: hasAnyGranularPermission(sessionUser, ['items.view', 'items.add', 'units.view', 'units.add']) },
    { key: 'variant-master', label: 'Variant Master', icon: Layers, visible: hasAnyGranularPermission(sessionUser, ['variants.view', 'variants.add']) },
    { key: 'project-master', label: 'Project Master', icon: Briefcase, visible: hasAnyGranularPermission(sessionUser, ['projects.view', 'projects.add']) },
    { key: 'category-master', label: 'Category Master', icon: Tags, visible: hasAnyGranularPermission(sessionUser, ['categories.view', 'categories.add']) },
    { key: 'location-master', label: 'Location Master', icon: MapPin, visible: hasAnyGranularPermission(sessionUser, ['locations.view', 'locations.add']) },
    { key: 'employee-master', label: 'Employee Master', icon: FolderKanban, visible: hasAnyGranularPermission(sessionUser, ['employees.view', 'employees.add']) },
    { key: 'documents', label: 'Documents', icon: FileArchive, visible: canAccessDocuments },
  ].filter((item) => item.visible);

  const isSectionAllowed = (() => {
    switch (activeSection) {
      case 'dashboard':
        return canViewDashboard;
      case 'stock-register':
        return canAccessStockRegister;
      case 'opening-stock':
        return canAccessOpening;
      case 'inwards':
        return canAccessInwards;
      case 'outwards':
        return canAccessOutwards || canAccessTransfers;
      case 'location-stock':
        return canAccessLocationStock;
      case 'reports':
        return canAccessReports;
      case 'documents':
        return canAccessDocuments;
      case 'item-master':
        return hasAnyGranularPermission(sessionUser, ['items.view', 'items.add', 'items.edit', 'items.delete']);
      case 'variant-master':
        return hasAnyGranularPermission(sessionUser, ['variants.view', 'variants.add', 'variants.edit', 'variants.delete']);
      case 'project-master':
        return hasAnyGranularPermission(sessionUser, ['projects.view', 'projects.add', 'projects.edit', 'projects.delete']);
      case 'category-master':
        return hasAnyGranularPermission(sessionUser, ['categories.view', 'categories.add', 'categories.edit', 'categories.delete']);
      case 'location-master':
        return hasAnyGranularPermission(sessionUser, ['locations.view', 'locations.add', 'locations.edit', 'locations.delete']);
      case 'employee-master':
        return hasAnyGranularPermission(sessionUser, ['employees.view', 'employees.add', 'employees.edit', 'employees.delete']);
      case 'units-master':
        return hasAnyGranularPermission(sessionUser, ['units.view', 'units.add', 'units.edit', 'units.delete']);
      case 'users':
        return canViewUserManagement;
      case 'settings':
        return canAccessSettingsArea;
      default:
        return false;
    }
  })();

  const isSecondaryActive = secondaryNavItems.some(
    (item) =>
      activeSection === item.key ||
      (activeSection === 'units-master' && item.key === 'item-master'),
  );
  const showSecondaryItems = moreModulesOpen || isSecondaryActive;

  const masterControlledTab = MASTER_TAB_MAP[activeSection];
  const displayFirstName =
    String(sessionUser.userName || sessionUser.role || 'Staff')
      .trim()
      .split(/\s+/)[0] || 'Staff';

  return (
    <div className="mb-stock-canvas flex min-h-screen flex-col text-[#0F2942]">
      {/* Magic Bus Deep Navy Top Header Bar with Gold Bottom Rule */}
      <header className="no-print mb-gold-rule-b sticky top-0 z-40 flex h-16 w-full items-center justify-between gap-3 bg-[#0B2E59] px-3 text-white shadow-sm lg:px-5">
        {/* Left: Mobile Drawer Trigger + Official Yellow Magic Bus Logo + Foundation Name */}
        <div className="flex min-w-0 items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open stock modules menu"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white hover:bg-white/20 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              setTransferTabActive(false);
              onSelectSection('dashboard');
              setDashboardSubTab('overview');
            }}
            className="flex items-center gap-3 text-left"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#F5B800] p-0.5 shadow-sm ring-1 ring-white/25">
              <img
                src="./assets/aistudio/MBIF_LOGO_2cd8502c.jpg"
                alt="Magic Bus Logo"
                className="h-full w-full rounded-md object-cover"
              />
            </span>
            <span className="hidden h-8 w-px bg-white/25 sm:block" aria-hidden="true" />
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-extrabold tracking-tight text-white sm:text-base">
                Magic Bus India Foundation
              </span>
              <span className="hidden truncate text-[11px] font-medium text-[#FEF6E0]/90 sm:block">
                Childhood to Livelihood
              </span>
            </span>
          </button>
        </div>

        {/* Right: Home Pill, Sync Data, Welcome User */}
        <div className="flex items-center gap-2 shrink-0 sm:gap-2.5">
          {googleAccount?.connected && (
            <span
              title={`Google Workspace connected: ${googleAccount.email}`}
              className="hidden rounded-md border border-[#F5B800]/40 bg-[#12417A] px-2.5 py-1 text-[11px] font-medium text-[#FEF6E0] whitespace-nowrap xl:inline"
            >
              {googleAccount.email}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              window.location.assign(BUDGET_DASHBOARD_HOME_URL);
            }}
            aria-label="Home"
            title="Go to Budget Dashboard"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/40 bg-transparent px-3 text-xs font-semibold text-white transition-colors hover:border-[#F5B800] hover:bg-white/10 whitespace-nowrap"
          >
            <Home className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Home</span>
          </button>
          <button
            type="button"
            onClick={handleSyncStockData}
            disabled={syncing}
            title="Sync data from linked Stock Register Google Sheet / Apps Script"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/25 bg-[#12417A] px-2.5 text-xs font-semibold text-white transition-colors hover:border-[#F5B800] hover:bg-[#195092] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#F5B800] ${syncing ? 'animate-spin' : ''}`} />
            <span className="hidden md:inline">{syncing ? 'Syncing...' : 'Sync Data'}</span>
          </button>
          <span className="hidden h-6 w-px bg-white/25 sm:block" aria-hidden="true" />
          <div
            title={`${sessionUser.userName} (${sessionUser.role})`}
            className="hidden items-center gap-2 text-xs font-medium text-white md:flex whitespace-nowrap"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#0B2E59]">
              <User className="h-3.5 w-3.5" />
            </span>
            <span>Welcome, {displayFirstName}</span>
          </div>
          <button
            type="button"
            disabled={signingOut}
            onClick={handleLogoutClick}
            title="Sign out of Stock Management System"
            aria-label="Sign Out"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-2.5 text-xs font-semibold text-white transition-colors hover:border-[#F87171]/60 hover:bg-[#DC2626]/30 disabled:opacity-50 whitespace-nowrap sm:hidden"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Body Split: Deep Navy Left Sidebar + Main Workspace Column */}
      <div className="flex flex-1 min-w-0">
        {/* Deep Navy Left Sidebar (Desktop lg+) */}
        <aside
          aria-label="Stock Management Modules"
          className={`no-print hidden shrink-0 flex-col justify-between bg-[#0B2E59] text-white transition-all duration-150 lg:sticky lg:top-16 lg:flex lg:h-[calc(100vh-4rem)] ${
            sidebarCollapsed ? 'w-[70px]' : 'w-[228px]'
          }`}
        >
          <div className="flex flex-1 flex-col overflow-y-auto px-2.5 py-3">
            {/* Compact Collapse Header */}
            <div
              className={`mb-2 flex items-center gap-2 border-b border-white/15 pb-2.5 ${
                sidebarCollapsed ? 'justify-center' : 'justify-between px-1.5'
              }`}
            >
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[#F5B800]">Stock Management</p>
                  <p className="truncate text-[11px] text-white/70">{sessionUser.role}</p>
                </div>
              )}
              <button
                type="button"
                onClick={() => setSidebarCollapsed((v) => !v)}
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/20 bg-white/10 text-white hover:bg-white/20"
              >
                {sidebarCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5" />
                ) : (
                  <ChevronLeft className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {/* Primary Mockup Navigation Items */}
            <nav aria-label="Stock Workspace Navigation" className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  window.location.assign(BUDGET_DASHBOARD_HOME_URL);
                }}
                aria-label="Digital Workspace"
                title="Go to Budget Dashboard"
                className={`mb-2 flex w-full items-center gap-2.5 rounded-lg border border-[#F5B800]/60 bg-[#F5B800]/15 px-3 py-2.5 text-left text-xs font-bold text-[#F5B800] transition-colors hover:border-[#F5B800] hover:bg-[#F5B800]/25 ${
                  sidebarCollapsed ? 'justify-center px-1.5' : ''
                }`}
              >
                <Home className="h-4 w-4 shrink-0 text-[#F5B800]" />
                {!sidebarCollapsed && (
                  <span className="flex-1 truncate">Digital Workspace</span>
                )}
              </button>
              {primaryNavItems.map((item) => {
                const Icon = item.icon;
                const isLocked = 'locked' in item && Boolean(item.locked);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.onClick}
                    aria-label={isLocked ? `${item.label} (Locked)` : item.label}
                    title={isLocked ? `${item.label} (Password required)` : item.label}
                    aria-current={item.isActive ? 'page' : undefined}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs transition-colors ${
                      sidebarCollapsed ? 'justify-center px-1.5 relative' : ''
                    } ${
                      item.isActive
                        ? 'bg-[#F5B800] font-bold text-[#082B50] shadow-xs'
                        : 'font-medium text-white/90 hover:bg-[#12417A] hover:text-white'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        item.isActive ? 'text-[#082B50]' : 'text-[#FEF6E0]/85'
                      }`}
                    />
                    {!sidebarCollapsed && (
                      <span className="flex-1 truncate">{item.label}</span>
                    )}
                    {isLocked && (
                      <Lock
                        aria-hidden="true"
                        className={
                          sidebarCollapsed
                            ? 'absolute right-1.5 top-1.5 h-2.5 w-2.5 text-[#F5B800]'
                            : `h-3.5 w-3.5 shrink-0 ${
                                item.isActive ? 'text-[#082B50]/80' : 'text-[#F5B800]'
                              }`
                        }
                      />
                    )}
                  </button>
                );
              })}

              {/* Secondary Modules (Masters, Opening, Location Stock, Documents, Users) */}
              <div className="pt-3 mt-3 border-t border-white/15">
                {!sidebarCollapsed ? (
                  <button
                    type="button"
                    onClick={() => setMoreModulesOpen((v) => !v)}
                    aria-expanded={showSecondaryItems}
                    className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-semibold tracking-wide text-[#F5B800]/90 hover:text-[#F5B800]"
                  >
                    <span>Masters &amp; Modules</span>
                    <ChevronRight
                      className={`h-3.5 w-3.5 transition-transform ${
                        showSecondaryItems ? 'rotate-90' : ''
                      }`}
                    />
                  </button>
                ) : null}

                {(showSecondaryItems || sidebarCollapsed) && (
                  <div className="mt-1 space-y-0.5">
                    {secondaryNavItems.map((item) => {
                      const Icon = item.icon;
                      const isActive =
                        activeSection === item.key ||
                        (activeSection === 'units-master' && item.key === 'item-master');
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            setTransferTabActive(false);
                            onSelectSection(item.key);
                          }}
                          aria-label={item.label}
                          title={item.label}
                          aria-current={isActive ? 'page' : undefined}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                            sidebarCollapsed ? 'justify-center px-1.5' : ''
                          } ${
                            isActive
                              ? 'bg-[#F5B800] font-bold text-[#082B50]'
                              : 'font-medium text-white/80 hover:bg-[#12417A] hover:text-white'
                          }`}
                        >
                          <Icon
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActive ? 'text-[#082B50]' : 'text-white/70'
                            }`}
                          />
                          {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </nav>
          </div>

          {/* Bottom Logout Button */}
          <div className="border-t border-white/15 p-2.5">
            <button
              type="button"
              disabled={signingOut}
              onClick={handleLogoutClick}
              title="Logout"
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold text-white/90 transition-colors hover:bg-[#DC2626]/25 hover:text-white disabled:opacity-50 ${
                sidebarCollapsed ? 'justify-center px-1.5' : ''
              }`}
            >
              <LogOut className="h-4 w-4 shrink-0 text-[#F5B800]" />
              {!sidebarCollapsed && <span>{signingOut ? 'Logging Out...' : 'Logout'}</span>}
            </button>
          </div>
        </aside>

        {/* Tablet & Mobile Stock Drawer (< lg) */}
        {mobileMenuOpen && (
          <div className="no-print fixed inset-0 z-[1150] flex lg:hidden">
            <div
              className="fixed inset-0 bg-[#082B50]/70"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-10 flex w-72 flex-col justify-between bg-[#0B2E59] text-white shadow-2xl">
              <div className="flex-1 overflow-y-auto px-3 py-4">
                <div className="mb-3 flex items-center justify-between border-b border-white/15 pb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#F5B800] p-0.5">
                      <img
                        src="./assets/aistudio/MBIF_LOGO_2cd8502c.jpg"
                        alt="Magic Bus Logo"
                        className="h-full w-full rounded-md object-cover"
                      />
                    </span>
                    <div>
                      <p className="text-xs font-bold text-white">{sessionUser.userName}</p>
                      <p className="text-[11px] text-[#FEF6E0]/80">{sessionUser.role}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-label="Close stock modules menu"
                    className="rounded-lg p-1.5 text-white/80 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <nav aria-label="Stock Mobile Navigation" className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      window.location.assign(BUDGET_DASHBOARD_HOME_URL);
                    }}
                    aria-label="Digital Workspace"
                    title="Go to Budget Dashboard"
                    className="mb-2 flex w-full items-center gap-2.5 rounded-lg border border-[#F5B800]/60 bg-[#F5B800]/15 px-3 py-2.5 text-left text-xs font-bold text-[#F5B800] transition-colors hover:border-[#F5B800] hover:bg-[#F5B800]/25"
                  >
                    <Home className="h-4 w-4 shrink-0 text-[#F5B800]" />
                    <span className="flex-1 truncate">Digital Workspace</span>
                  </button>
                  {primaryNavItems.map((item) => {
                    const Icon = item.icon;
                    const isLocked = 'locked' in item && Boolean(item.locked);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          item.onClick();
                          setMobileMenuOpen(false);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs ${
                          item.isActive
                            ? 'bg-[#F5B800] font-bold text-[#082B50]'
                            : 'font-medium text-white/90 hover:bg-[#12417A]'
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            item.isActive ? 'text-[#082B50]' : 'text-[#FEF6E0]/85'
                          }`}
                        />
                        <span className="flex-1">{item.label}</span>
                        {isLocked && (
                          <Lock
                            aria-hidden="true"
                            className={`h-3.5 w-3.5 shrink-0 ${
                              item.isActive ? 'text-[#082B50]/80' : 'text-[#F5B800]'
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}

                  <div className="pt-3 mt-3 border-t border-white/15 space-y-0.5">
                    <p className="px-3 pb-1 text-[11px] font-semibold text-[#F5B800]">
                      Masters &amp; Modules
                    </p>
                    {secondaryNavItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeSection === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            setTransferTabActive(false);
                            onSelectSection(item.key);
                            setMobileMenuOpen(false);
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs ${
                            isActive
                              ? 'bg-[#F5B800] font-bold text-[#082B50]'
                              : 'font-medium text-white/80 hover:bg-[#12417A]'
                          }`}
                        >
                          <Icon
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActive ? 'text-[#082B50]' : 'text-white/70'
                            }`}
                          />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </nav>
              </div>
              <div className="border-t border-white/15 bg-[#082B50] p-3 text-xs space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onNavigateHome();
                  }}
                  className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-white/25 bg-white/10 font-medium text-white"
                >
                  <Home className="h-3.5 w-3.5" />
                  <span>Home</span>
                </button>
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={handleLogoutClick}
                  className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#DC2626]/90 font-semibold text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{signingOut ? 'Logging Out...' : 'Logout'}</span>
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Workspace Content Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {needsGoogleAuthPrompt && (
            <div className="no-print mx-4 mt-4 lg:mx-6">
              <div
                role="region"
                aria-label="Google Sheet Sync Authorization"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#0B2E59]/20 bg-white px-4 py-3 text-xs text-[#0F2942] shadow-2xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-[#0B2E59]">
                    Google Sheet permission needed to pull live Stock Register rows
                  </p>
                  <p className="mt-0.5 text-[#5A6F87]">
                    Connect your Google account once to read Sheet{' '}
                    <span className="font-mono">{db.settings?.spreadsheetId || ''}</span>, or import an{' '}
                    <span className="font-mono">.xlsx</span> export in Settings.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleAuthorizeAndSyncGoogle}
                    disabled={syncing}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3 text-xs font-semibold text-white hover:bg-[#12417A] disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    <span>{syncing ? 'Connecting...' : 'Connect Google & Sync Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNeedsGoogleAuthPrompt(false);
                      onSelectSection('settings');
                    }}
                    className="inline-flex h-8 items-center rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-semibold text-[#0B2E59] hover:bg-[#F4F7FB] whitespace-nowrap"
                  >
                    Open Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => setNeedsGoogleAuthPrompt(false)}
                    aria-label="Dismiss Google sync prompt"
                    className="p-1 text-[#5A6F87] hover:text-[#0B2E59]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {toast && (
            <div
              data-testid="flash-toast"
              className="no-print fixed top-20 right-4 left-4 z-[1200] sm:left-auto sm:w-full sm:max-w-md"
            >
              <div
                role={toast.type === 'error' ? 'alert' : 'status'}
                aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
                className={`flex items-start gap-3 rounded-xl border px-4 py-3.5 shadow-xl ring-1 ring-[#0B2E59]/10 transition-all duration-200 ${
                  toast.type === 'success'
                    ? 'border-[#15803D]/40 bg-[#E7F5EC] text-[#0B2E59]'
                    : 'border-[#DC2626]/40 bg-[#FDECEC] text-[#7F1D1D]'
                }`}
              >
                <div
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                    toast.type === 'success'
                      ? 'bg-[#15803D] text-white'
                      : 'bg-[#DC2626] text-white'
                  }`}
                >
                  {toast.type === 'success' ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <AlertCircle className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-xs font-bold tracking-wide uppercase ${
                      toast.type === 'success' ? 'text-[#15803D]' : 'text-[#991B1B]'
                    }`}
                  >
                    {toast.type === 'success' ? 'Confirmation' : 'Action Required'}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed font-medium text-[#0F2942]">
                    {toast.msg}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setToast(null)}
                  aria-label="Dismiss notification"
                  className="shrink-0 rounded-md p-1 text-[#5A6F87] hover:bg-white/60 hover:text-[#0B2E59]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 lg:p-6">
            <StockErrorBoundary
              key={activeSection}
              scope="module"
              onReset={() => onSelectSection('dashboard')}
              onSignOut={handleLogoutClick}
            >
            <Suspense
              fallback={
                <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-[#D8E2EE] bg-white p-8 text-center shadow-xs">
                  <div className="h-8 w-8 animate-spin rounded-full border-3 border-[#D8E2EE] border-t-[#0B2E59]" />
                  <p className="mt-3 text-xs font-semibold text-[#0B2E59]">Loading module...</p>
                </div>
              }
            >
            {!locationScope.hasValidLocation &&
              activeSection !== 'settings' &&
              activeSection !== 'users' &&
              !masterControlledTab && (
                <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div>
                    <p className="font-bold">No Authorized Location ID Assigned</p>
                    <p className="mt-0.5 text-amber-800">
                      Your email (<span className="font-mono">{sessionUser.email}</span>) does not have a valid active Location ID in <span className="font-semibold">User Permissions</span>. Location-specific stock records, entries, and reports are hidden until an Administrator assigns an active Location ID from Location Master.
                    </p>
                  </div>
                </div>
              )}
            {!isSectionAllowed && (
              <div className="mx-auto mt-8 max-w-lg rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center text-sm text-amber-900">
                <p className="font-bold">Access Restricted</p>
                <p className="mt-1.5 text-xs text-amber-800">
                  Your account (<span className="font-mono">{sessionUser.email}</span>) does not have permission to access this module. Contact an administrator to update your <span className="font-semibold">User Permissions</span>.
                </p>
              </div>
            )}
            {isSectionAllowed && activeSection === 'dashboard' && scopedViewDb && (
              <DashboardView
                db={scopedViewDb}
                currentUser={sessionUser}
                onNavigate={navigateFromChild}
                activeTab={dashboardSubTab}
                onTabChange={setDashboardSubTab}
                projectFilter={projectFilter}
                onProjectFilterChange={setProjectFilter}
                searchQuery={globalSearchQuery}
                onSearchQueryChange={setGlobalSearchQuery}
                onOpenTransferTab={handleOpenTransferTab}
                onOpenOutwardIssue={handleOpenOutwardIssue}
                onOpenReport={handleOpenReport}
              />
            )}
            {isSectionAllowed && masterControlledTab && (
              <MastersView
                db={db}
                userRole={operatorRole}
                currentUser={sessionUser}
                onRefresh={() => loadBootstrap(true)}
                onNotify={notify}
                controlledTab={masterControlledTab}
                onTabChange={(tab) => onSelectSection(REVERSE_MASTER_MAP[tab])}
                initialVariantItemId={variantItemFilter}
                onVariantItemFilterChange={setVariantItemFilter}
              />
            )}
            {isSectionAllowed && activeSection === 'opening-stock' && scopedViewDb && (
              <OpeningStockView
                db={scopedViewDb}
                userRole={operatorRole}
                currentUser={sessionUser}
                onRefresh={() => loadBootstrap(true)}
                onNotify={notify}
              />
            )}
            {isSectionAllowed && activeSection === 'inwards' && scopedViewDb && (
              <InwardStockView
                db={scopedViewDb}
                userRole={operatorRole}
                currentUser={sessionUser}
                onRefresh={() => loadBootstrap(true)}
                onNotify={notify}
              />
            )}
            {isSectionAllowed && activeSection === 'outwards' && scopedDb && (
              <OutwardStockView
                db={scopedDb}
                userRole={operatorRole}
                currentUser={sessionUser}
                authorizedLocationIds={authorizedLocationIds}
                onRefresh={() => loadBootstrap(true)}
                onNotify={notify}
                initialSection={outwardNavTarget?.section}
                initialFocusQuery={outwardNavTarget?.query}
                onClearInitialFocus={() => setOutwardNavTarget(null)}
              />
            )}
            {isSectionAllowed && activeSection === 'location-stock' && scopedViewDb && (
              <LocationStockView db={scopedViewDb} currentUser={sessionUser} />
            )}
            {isSectionAllowed && activeSection === 'stock-register' && scopedViewDb && (
              <ReportsView
                key="stock-register-summary"
                db={scopedViewDb}
                currentUser={sessionUser}
                fixedReportKey="stock-summary"
                onOpenTransferTab={handleOpenTransferTab}
                onOpenOutwardIssue={handleOpenOutwardIssue}
              />
            )}
            {isSectionAllowed && activeSection === 'reports' && scopedViewDb && (
              <ReportsView
                key="reports-all"
                db={scopedViewDb}
                currentUser={sessionUser}
                initialReportKey={initialReportKey}
                onClearInitialReportKey={() => setInitialReportKey(undefined)}
                onOpenTransferTab={handleOpenTransferTab}
                onOpenOutwardIssue={handleOpenOutwardIssue}
              />
            )}
            {isSectionAllowed && activeSection === 'documents' && (
              <DocumentRegisterView db={db} currentUser={sessionUser} />
            )}
            {isSectionAllowed && (activeSection === 'settings' || activeSection === 'users') &&
              (settingsUnlocked ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DFE6EF] bg-white px-3 py-2.5 shadow-xs">
                    <div role="tablist" aria-label="Settings sections" className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeSection !== 'users' || !canViewUserManagement}
                        onClick={() => onSelectSection('settings')}
                        className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors ${
                          activeSection !== 'users' || !canViewUserManagement
                            ? 'bg-[#0B2E59] text-white shadow-xs'
                            : 'text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0B2E59]'
                        }`}
                      >
                        <Settings
                          className={`h-3.5 w-3.5 ${
                            activeSection !== 'users' || !canViewUserManagement
                              ? 'text-[#F5B800]'
                              : 'text-[#64748B]'
                          }`}
                        />
                        Settings &amp; Backup
                      </button>
                      {canViewUserManagement && (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activeSection === 'users'}
                          onClick={() => onSelectSection('users')}
                          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors ${
                            activeSection === 'users'
                              ? 'bg-[#0B2E59] text-white shadow-xs'
                              : 'text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0B2E59]'
                          }`}
                        >
                          <Users
                            className={`h-3.5 w-3.5 ${
                              activeSection === 'users' ? 'text-[#F5B800]' : 'text-[#64748B]'
                            }`}
                          />
                          User Access Management
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsUnlocked(false);
                        notify('success', 'Settings locked.');
                        onSelectSection('dashboard');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0B2E59] shadow-xs transition-colors hover:border-[#0B2E59] hover:bg-[#F8FAFC]"
                    >
                      <Lock className="h-3.5 w-3.5 text-[#0B2E59]" />
                      Lock Settings
                    </button>
                  </div>
                  {activeSection === 'users' && canViewUserManagement ? (
                    <UsersManagementView
                      db={db}
                      userRole={operatorRole}
                      currentUser={sessionUser}
                      currentUserId={sessionUser.userId}
                      onRefresh={() => loadBootstrap(true)}
                      onNotify={notify}
                    />
                  ) : (
                    <SettingsView
                      db={db}
                      userRole={operatorRole}
                      currentUser={sessionUser}
                      onRefresh={() => loadBootstrap(true)}
                      onNotify={notify}
                    />
                  )}
                </div>
              ) : (
                <div className="mx-auto mt-10 max-w-md rounded-2xl border border-[#DFE6EF] bg-white p-8 text-center shadow-sm">
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[#0B2E59] text-[#F5B800]">
                    <Lock className="h-6 w-6" />
                  </div>
                  <h2 className="text-lg font-extrabold text-[#0B2E59]">Settings Locked</h2>
                  <p className="mt-1.5 text-xs text-[#64748B]">
                    Enter the password to access System Settings and User Access Management.
                  </p>
                  <button
                    type="button"
                    onClick={openSettingsLockPrompt}
                    className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#0B2E59] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#12417A]"
                  >
                    <Lock className="h-3.5 w-3.5 text-[#F5B800]" />
                    Enter Password to Unlock
                  </button>
                </div>
              ))}
            </Suspense>
            </StockErrorBoundary>
          </main>

          {/* Deep Navy Footer Bar with Gold Top Rule */}
          <footer className="no-print mb-gold-rule-t mt-auto flex flex-wrap items-center justify-between gap-2 bg-[#0B2E59] px-5 py-3 text-xs text-white">
            <p className="italic font-medium text-[#FEF6E0]">Together for a brighter future</p>
            <p className="font-medium text-white/90">
              Magic Bus India Foundation <span className="mx-1.5 text-[#F5B800]">|</span> Stock Management System
            </p>
          </footer>
        </div>
      </div>

      {/* Password Lock Modal for Settings */}
      {settingsLockPromptOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#082B50]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-lock-title"
          onClick={handleCloseSettingsLockPrompt}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#DFE6EF] bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B2E59] text-[#F5B800]">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <h2 id="settings-lock-title" className="text-base font-extrabold text-[#0B2E59]">
                    Settings Locked
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Enter password to unlock Settings.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseSettingsLockPrompt}
                aria-label="Close password dialog"
                className="rounded-lg p-1 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0B2E59]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUnlockSettingsSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="settings-unlock-password"
                  className="mb-1.5 block text-xs font-semibold text-[#0F2942]"
                >
                  Settings Password
                </label>
                <div className="relative">
                  <input
                    id="settings-unlock-password"
                    type={settingsPasswordVisible ? 'text' : 'password'}
                    autoFocus
                    autoComplete="off"
                    value={settingsPasswordInput}
                    onChange={(e) => {
                      setSettingsPasswordInput(e.target.value);
                      if (settingsPasswordError) setSettingsPasswordError(null);
                    }}
                    placeholder="Enter password"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white py-2.5 pl-3 pr-10 text-sm text-[#0F2942] outline-none transition-colors focus:border-[#0B2E59] focus:ring-2 focus:ring-[#0B2E59]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setSettingsPasswordVisible((v) => !v)}
                    aria-label={settingsPasswordVisible ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#64748B] hover:text-[#0B2E59]"
                  >
                    {settingsPasswordVisible ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {settingsPasswordError && (
                  <p role="alert" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[#DC2626]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{settingsPasswordError}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCloseSettingsLockPrompt}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={settingsVerifying}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B2E59] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#12417A] disabled:opacity-60"
                >
                  <Lock className="h-3.5 w-3.5 text-[#F5B800]" />
                  {settingsVerifying ? 'Checking...' : 'Unlock Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
