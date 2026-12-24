import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  ExternalLink,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Shield,
  Tag,
  Upload,
  UserPlus,
} from 'lucide-react';
import type { StockDatabase, UserRole } from '../types/inventory';
import { ApiError, apiRequest, fileToBase64, getGasSessionToken, isAllowedStockEmail } from '../utils/apiClient';
import { SearchableSelect } from './SearchableSelect';
import {
  getDefaultStockGasUrl,
  getGasConfig,
  setGasConfig,
  testGasWebAppHealth,
  validateGasWebAppUrl,
  type GasHealthResult,
} from '../utils/gasBridge';
import {
  connectGoogleWorkspaceForSync,
  disconnectGoogleWorkspace,
  subscribeGoogleSyncAccount,
  type ConnectedGoogleAccount,
} from '../utils/googleWorkspaceSync';
import {
  getVariantDisplayLabel,
  LEGACY_UNSPECIFIED_VARIANT_ID,
} from '../utils/stockEngine';

interface UsersViewProps {
  db: StockDatabase;
  userRole: UserRole;
  currentUserId?: string;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
}

export function UsersManagementView({
  db,
  userRole,
  currentUserId,
  onRefresh,
  onNotify,
}: UsersViewProps) {
  const isAdmin = userRole === 'Administrator';
  const [form, setForm] = useState({
    userName: '',
    email: '',
    role: 'Stock Manager' as UserRole,
    department: '',
  });
  const [saving, setSaving] = useState(false);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = form.email.trim().toLowerCase();
    if (!isAllowedStockEmail(cleanEmail)) {
      onNotify(
        'error',
        'Please enter a valid email address for the user account.',
      );
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({ ...form, email: cleanEmail }),
      });
      setForm({ userName: '', email: '', role: 'Stock Manager', department: '' });
      onNotify('success', 'Authorised user account added.');
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (userId: string, role: UserRole) => {
    try {
      await apiRequest(`/api/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify({ role }),
      });
      onNotify('success', 'Updated user role.');
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleStatusToggle = async (userId: string, currentStatus: 'Active' | 'Inactive') => {
    const nextStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';
    try {
      await apiRequest(`/api/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify({ activeStatus: nextStatus }),
      });
      onNotify('success', `User marked ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#D8E2EE] bg-white p-5">
        <h1 className="text-xl font-bold text-[#0B2E59]">User Management &amp; Audit Trail</h1>
        <p className="text-xs text-[#5A6F87]">
          Authorised user accounts, role-based access control (Administrator, Stock Manager, Approver, Viewer) &amp; activity logs
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {isAdmin && (
          <form
            onSubmit={handleCreateUser}
            className="rounded-2xl border border-[#D8E2EE] bg-white p-5 space-y-3 lg:col-span-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0B2E59]">
              <UserPlus className="h-4 w-4 text-[#12417A]" />
              <span>Add User Account</span>
            </div>
            <div>
              <label htmlFor="u-name" className="mb-1 block text-xs font-medium text-[#0F2942]">
                Full Name *
              </label>
              <input
                id="u-name"
                required
                value={form.userName}
                onChange={(e) => setForm({ ...form, userName: e.target.value })}
                className="h-9 w-full rounded-lg border border-[#D8E2EE] px-3 text-xs focus:border-[#12417A] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="u-email" className="mb-1 block text-xs font-medium text-[#0F2942]">
                Email ID *
              </label>
              <input
                id="u-email"
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="name@example.com"
                className="h-9 w-full rounded-lg border border-[#D8E2EE] px-3 text-xs focus:border-[#12417A] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-[#5A6F87]">
                Any valid email address (no password needed)
              </p>
            </div>
            <div>
              <label htmlFor="u-role" className="mb-1 block text-xs font-medium text-[#0F2942]">
                Role *
              </label>
              <select
                id="u-role"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
                className="h-9 w-full rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs focus:border-[#12417A] focus:outline-none"
              >
                <option value="Administrator">Administrator</option>
                <option value="Stock Manager">Stock Manager</option>
                <option value="Approver">Approver</option>
                <option value="Viewer">Viewer</option>
              </select>
            </div>
            <div>
              <label htmlFor="u-dept" className="mb-1 block text-xs font-medium text-[#0F2942]">
                Department
              </label>
              <input
                id="u-dept"
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                className="h-9 w-full rounded-lg border border-[#D8E2EE] px-3 text-xs focus:border-[#12417A] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="h-9 w-full rounded-lg bg-[#0B2E59] text-xs font-semibold text-white hover:bg-[#12417A] disabled:opacity-50"
            >
              {saving ? 'Creating...' : 'Create User'}
            </button>
          </form>
        )}

        <section
          className={`rounded-2xl border border-[#D8E2EE] bg-white p-5 ${
            isAdmin ? 'lg:col-span-8' : 'lg:col-span-12'
          }`}
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0B2E59]">
            <Shield className="h-4 w-4 text-[#12417A]" />
            <span>Registered Users</span>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#D8E2EE] text-[#5A6F87]">
                  <th className="py-2 pr-2 font-medium">Staff Member</th>
                  <th className="py-2 pr-2 font-medium">Email</th>
                  <th className="py-2 pr-2 font-medium">Role</th>
                  <th className="py-2 pr-2 font-medium whitespace-nowrap">Department</th>
                  <th className="py-2 text-right font-medium whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.users.map((u) => {
                  const isSelf = currentUserId && u.userId === currentUserId;
                  return (
                    <tr key={u.userId}>
                      <td className="py-2.5 pr-2">
                        <span className="block font-semibold text-[#0B2E59] whitespace-nowrap">
                          {u.userName}
                        </span>
                        <span className="block font-mono text-[10.5px] text-[#5A6F87] whitespace-nowrap">
                          {u.userId}
                          {u.lastLoginTime ? ` · ${u.lastLoginTime.slice(0, 10)}` : ''}
                        </span>
                      </td>
                      <td className="py-2.5 pr-2 text-[#5A6F87] max-w-[220px] truncate" title={u.email}>
                        {u.email}
                      </td>
                      <td className="py-2.5 pr-2">
                        {isAdmin ? (
                          <select
                            aria-label={`Role for ${u.userName}`}
                            value={u.role}
                            onChange={(e) => handleRoleChange(u.userId, e.target.value as UserRole)}
                            className="h-8 rounded border border-[#D8E2EE] bg-white px-2 text-[11px]"
                          >
                            <option value="Administrator">Administrator</option>
                            <option value="Stock Manager">Stock Manager</option>
                            <option value="Approver">Approver</option>
                            <option value="Viewer">Viewer</option>
                          </select>
                        ) : (
                          u.role
                        )}
                      </td>
                      <td className="py-2.5 pr-2 text-[#5A6F87] whitespace-nowrap">
                        {u.department || '—'}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        {isAdmin ? (
                          <button
                            type="button"
                            disabled={Boolean(isSelf)}
                            title={
                              isSelf
                                ? 'You cannot deactivate your own active Administrator account'
                                : `Click to mark ${u.activeStatus === 'Active' ? 'Inactive' : 'Active'}`
                            }
                            onClick={() => handleStatusToggle(u.userId, u.activeStatus)}
                            className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap disabled:opacity-60 ${
                              u.activeStatus === 'Active'
                                ? 'border-[#15803D]/25 bg-[#E7F5EC] text-[#15803D] hover:bg-[#D7EFE6]'
                                : 'border-[#DC2626]/30 bg-[#FDECEC] text-[#DC2626] hover:bg-[#FADEDE]'
                            }`}
                          >
                            {u.activeStatus}
                          </button>
                        ) : (
                          <span
                            className={
                              u.activeStatus === 'Active' ? 'text-[#15803D] font-medium' : 'text-[#DC2626] font-medium'
                            }
                          >
                            {u.activeStatus}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Audit Trail */}
      <section className="rounded-2xl border border-[#D8E2EE] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#0B2E59]">System Audit Trail</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#D8E2EE] text-[#5A6F87]">
                <th className="py-2 pr-3 font-medium">Timestamp</th>
                <th className="py-2 pr-3 font-medium">User</th>
                <th className="py-2 pr-3 font-medium">Action</th>
                <th className="py-2 pr-3 font-medium">Entity</th>
                <th className="py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {db.auditLogs.slice(0, 40).map((log) => (
                <tr key={log.logId}>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#5A6F87]">
                    {log.timestamp.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-2 pr-3 font-medium text-[#0F2942]">{log.userName}</td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#12417A]">{log.action}</td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#5A6F87]">
                    {log.entityType} · {log.entityId}
                  </td>
                  <td className="py-2 text-[#0F2942]">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

interface SettingsViewProps {
  db: StockDatabase;
  userRole: UserRole;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function SettingsView({
  db,
  userRole,
  onRefresh,
  onNotify,
}: SettingsViewProps) {
  const isAdmin = userRole === 'Administrator';
  const [settings, setSettings] = useState(() => ({
    ...db.settings,
    appsScriptWebAppUrl:
      db.settings.appsScriptWebAppUrl || getGasConfig().url || getDefaultStockGasUrl(),
    databaseFolderId: db.settings.databaseFolderId || '',
    spreadsheetId: db.settings.spreadsheetId || '',
  }));
  const [useGasBackend, setUseGasBackend] = useState<boolean>(() => getGasConfig().enabled);
  const [testingGas, setTestingGas] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [importingXlsx, setImportingXlsx] = useState(false);
  const [googleAccount, setGoogleAccount] = useState<ConnectedGoogleAccount | null>(null);
  const [needsGoogleAuth, setNeedsGoogleAuth] = useState(false);
  const workbookInputRef = useRef<HTMLInputElement | null>(null);
  const [gasHealth, setGasHealth] = useState<GasHealthResult | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return subscribeGoogleSyncAccount(setGoogleAccount);
  }, []);
  const [bundle, setBundle] = useState<{
    appsScriptCode: string;
    appsScriptSetupGuideMd: string;
    databaseSetupMd: string;
    driveSetupMd: string;
    githubDeployMd: string;
    userManualMd: string;
  } | null>(null);
  const [docTab, setDocTab] = useState<
    'gas' | 'setup' | 'db' | 'drive' | 'github' | 'manual'
  >('gas');

  useEffect(() => {
    setSettings({
      ...db.settings,
      appsScriptWebAppUrl:
        db.settings.appsScriptWebAppUrl || getGasConfig().url || getDefaultStockGasUrl(),
      databaseFolderId: db.settings.databaseFolderId || '',
      spreadsheetId: db.settings.spreadsheetId || '',
    });
  }, [db.settings]);

  useEffect(() => {
    if (!isAdmin) return;
    apiRequest<typeof bundle>('/api/deploy-bundle')
      .then(setBundle)
      .catch(() => {});
  }, [isAdmin]);

  const handleTestGasConnection = async () => {
    const url = settings.appsScriptWebAppUrl.trim();
    const check = validateGasWebAppUrl(url);
    if (!check.valid) {
      const errMsg = check.error || 'Enter a valid Google Apps Script Web App URL first.';
      setGasHealth({ ok: false, error: errMsg });
      onNotify('error', errMsg);
      return;
    }
    setTestingGas(true);
    setGasHealth(null);
    try {
      const health = await testGasWebAppHealth(check.cleanUrl, getGasSessionToken());
      if (!health.ok) {
        const errMsg = health.error || 'Health check failed.';
        setGasHealth({ ...health, ok: false, error: errMsg });
        onNotify('error', `Connection failed: ${errMsg}`);
        return;
      }

      const expectedSheetId = (settings.spreadsheetId || '').trim();
      const expectedFolderId = (settings.databaseFolderId || '').trim();
      if (!health.spreadsheetId || !health.databaseFolderId) {
        const ununifiedMsg =
          'This Apps Script deployment does not serve the standalone Stock_Code.gs backend yet (it did not return Stock spreadsheetId/databaseFolderId). Replace the script with apps_script/Stock_Code.gs and deploy a New Version.';
        setGasHealth({ ...health, ok: false, error: ununifiedMsg });
        onNotify('error', ununifiedMsg);
        return;
      }
      if (expectedSheetId && health.spreadsheetId !== expectedSheetId) {
        const mismatch = `Connected GAS returned Spreadsheet ID "${health.spreadsheetId}", expected "${expectedSheetId}".`;
        setGasHealth({ ...health, ok: false, error: mismatch });
        onNotify('error', mismatch);
        return;
      }
      if (expectedFolderId && health.databaseFolderId !== expectedFolderId) {
        const mismatch = `Connected GAS returned Database Folder ID "${health.databaseFolderId}", expected "${expectedFolderId}".`;
        setGasHealth({ ...health, ok: false, error: mismatch });
        onNotify('error', mismatch);
        return;
      }

      setGasHealth(health);
      const count = health.matchedSheetCount ?? health.sheetNames?.length ?? 18;
      const expectedCount = health.expectedSheets?.length ?? 18;
      onNotify(
        'success',
        `Connected to "${health.spreadsheetName || 'Stock Register'}" (${count}/${expectedCount} sheets verified).`,
      );
    } catch (err) {
      const msg = (err as Error).message || 'Unable to verify Apps Script connection.';
      setGasHealth({ ok: false, error: msg });
      onNotify('error', `Connection failed: ${msg}`);
    } finally {
      setTestingGas(false);
    }
  };

  const runSheetSyncPull = async (explicitGoogleToken?: string) => {
    const res = await apiRequest<{
      ok?: boolean;
      sheetName?: string;
      db?: StockDatabase;
      counts?: {
        items: number;
        projects: number;
        openingStock: number;
        inwardsStock: number;
        outwardsStock: number;
      };
    }>('/api/stock-sync/pull', {
      method: 'POST',
      headers: explicitGoogleToken
        ? { 'X-Google-Access-Token': explicitGoogleToken }
        : undefined,
      body: JSON.stringify({
        databaseFolderId: settings.databaseFolderId || '',
        spreadsheetId: settings.spreadsheetId || '',
        appsScriptWebAppUrl: settings.appsScriptWebAppUrl,
      }),
    });
    setNeedsGoogleAuth(false);
    await onRefresh();
    const c = res.counts;
    onNotify(
      'success',
      c
        ? `${res.sheetName || 'Stock Register'} synced: ${c.items} items, ${c.projects} projects, ${c.openingStock} opening, ${c.inwardsStock} GRNs, ${c.outwardsStock} issues.`
        : 'Stock Register synced with linked Google Sheet.',
    );
  };

  const handleSyncFromLinkedSheet = async () => {
    setSyncingSheet(true);
    try {
      await runSheetSyncPull();
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'GOOGLE_AUTH_REQUIRED' || err.code === 'GOOGLE_AUTH_EXPIRED')
      ) {
        setNeedsGoogleAuth(true);
      } else {
        onNotify('error', (err as Error).message);
      }
    } finally {
      setSyncingSheet(false);
    }
  };

  const handleConnectGoogleAndSync = async () => {
    setSyncingSheet(true);
    try {
      const { accessToken } = await connectGoogleWorkspaceForSync();
      await runSheetSyncPull(accessToken);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSyncingSheet(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    await disconnectGoogleWorkspace();
    onNotify('success', 'Disconnected Google Workspace sync session.');
  };

  const handleImportStockWorkbook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingXlsx(true);
    try {
      const base64Xlsx = await fileToBase64(file);
      const res = await apiRequest<{
        ok: boolean;
        counts: {
          items: number;
          projects: number;
          openingStock: number;
          inwardsStock: number;
          outwardsStock: number;
        };
      }>('/api/stock-sync/import-xlsx', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          base64Xlsx,
          databaseFolderId: settings.databaseFolderId || '',
          spreadsheetId: settings.spreadsheetId || '',
        }),
      });
      await onRefresh();
      onNotify(
        'success',
        `Updated Stock Management System from "${file.name}" (${res.counts.items} items, ${res.counts.projects} projects, ${res.counts.openingStock} opening, ${res.counts.inwardsStock} GRNs, ${res.counts.outwardsStock} issues).`,
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setImportingXlsx(false);
      e.target.value = '';
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = settings.appsScriptWebAppUrl.trim();
    if (useGasBackend) {
      const check = validateGasWebAppUrl(cleanUrl);
      if (!check.valid) {
        const errMsg =
          check.error || 'Enter a valid Google Apps Script Web App URL before enabling Live GAS Backend.';
        setGasHealth({ ok: false, error: errMsg });
        onNotify('error', errMsg);
        return;
      }
    }

    setSaving(true);
    try {
      const payloadToSave = {
        ...settings,
        appsScriptWebAppUrl: cleanUrl,
        useAppsScriptBackend: useGasBackend,
      };

      if (useGasBackend) {
        const health = await testGasWebAppHealth(cleanUrl, getGasSessionToken());
        if (!health.ok) {
          const errMsg = health.error || 'Apps Script health check failed.';
          setGasHealth({ ...health, ok: false, error: errMsg });
          onNotify('error', `Cannot enable Live GAS Backend: ${errMsg}`);
          return;
        }
        const expectedSheetId = (settings.spreadsheetId || '').trim();
        const expectedFolderId = (settings.databaseFolderId || '').trim();
        if (!health.spreadsheetId || !health.databaseFolderId) {
          const errMsg =
            'This Web App deployment does not serve the standalone Stock_Code.gs backend yet. Deploy apps_script/Stock_Code.gs and publish a New Version before enabling Live GAS Backend.';
          setGasHealth({ ...health, ok: false, error: errMsg });
          onNotify('error', errMsg);
          return;
        }
        if (
          (expectedSheetId && health.spreadsheetId !== expectedSheetId) ||
          (expectedFolderId && health.databaseFolderId !== expectedFolderId)
        ) {
          const errMsg = `Stock ID mismatch: connected GAS reported Sheet "${health.spreadsheetId}" and Folder "${health.databaseFolderId}".`;
          setGasHealth({ ...health, ok: false, error: errMsg });
          onNotify('error', errMsg);
          return;
        }
        setGasHealth(health);
        setGasConfig(cleanUrl, true);
        // Save connection pointer on Express host (if running) so refreshes & restarts retain GAS mode
        await apiRequest('/api/stock-gas-connection', {
          method: 'PUT',
          body: JSON.stringify({
            appsScriptWebAppUrl: cleanUrl,
            useAppsScriptBackend: true,
            databaseFolderId: payloadToSave.databaseFolderId,
            spreadsheetId: payloadToSave.spreadsheetId,
          }),
        }).catch(() => {});
        // Write settings directly into live Google Sheet System Settings tab
        await apiRequest('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(payloadToSave),
        });
        onNotify(
          'success',
          'System settings saved and verified. Live Google Apps Script backend enabled.',
        );
      } else {
        setGasConfig(cleanUrl, false);
        await apiRequest('/api/stock-gas-connection', {
          method: 'PUT',
          body: JSON.stringify({
            appsScriptWebAppUrl: cleanUrl,
            useAppsScriptBackend: false,
            databaseFolderId: payloadToSave.databaseFolderId,
            spreadsheetId: payloadToSave.spreadsheetId,
          }),
        }).catch(() => {});
        await apiRequest('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(payloadToSave),
        });
        onNotify('success', 'System settings updated.');
      }

      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadDirect = async (
    filename: 'Stock_Code.gs' | 'APPS_SCRIPT_SETUP_GUIDE.md',
    cachedContent?: string,
  ) => {
    if (cachedContent) {
      downloadTextFile(filename, cachedContent);
      return;
    }
    try {
      const res = await fetch(`/api/download/${filename}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!res.ok) {
        onNotify('error', `Unable to download ${filename} (HTTP ${res.status}).`);
        return;
      }
      downloadTextFile(filename, await res.text());
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleCreateBackup = async () => {
    try {
      const bkp = await apiRequest<{ filename: string }>('/api/backups', {
        method: 'POST',
        body: JSON.stringify({ notes: 'Manual administrator snapshot' }),
      });
      onNotify('success', `Backup created: ${bkp.filename}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleRestoreBackup = async (filename: string) => {
    try {
      await apiRequest('/api/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ filename }),
      });
      onNotify('success', `Restored Stock Register from ${filename}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const [migModuleFilter, setMigModuleFilter] = useState<
    'All' | 'OpeningStock' | 'InwardsStock' | 'OutwardsStock'
  >('All');
  const [migItemFilter, setMigItemFilter] = useState('');
  const [migReason, setMigReason] = useState('Historical variant classification');
  const [migSelections, setMigSelections] = useState<Record<string, string>>({});
  const [migSubmittingKey, setMigSubmittingKey] = useState<string | null>(null);

  const unvariantedRecords = useMemo(() => {
    const projectMap = new Map(db.projects.map((p) => [p.projectId, p.projectName]));
    const rows: Array<{
      key: string;
      recordType: 'OpeningStock' | 'InwardsStock' | 'OutwardsStock';
      recordId: string;
      refNo: string;
      date: string;
      projectId: string;
      projectName: string;
      itemId: string;
      itemCode: string;
      itemName: string;
      qty: number;
      unit: string;
    }> = [];

    for (const op of db.openingStock) {
      if (!String(op.variantId || '').trim()) {
        rows.push({
          key: `OpeningStock:${op.openingEntryId}`,
          recordType: 'OpeningStock',
          recordId: op.openingEntryId,
          refNo: op.openingEntryId,
          date: op.openingDate,
          projectId: op.projectId,
          projectName: projectMap.get(op.projectId) || op.projectName,
          itemId: op.itemId,
          itemCode: op.itemCode,
          itemName: op.itemName,
          qty: op.itemQuantity,
          unit: op.unit,
        });
      }
    }
    for (const inw of db.inwardsStock) {
      if (!String(inw.variantId || '').trim()) {
        rows.push({
          key: `InwardsStock:${inw.inwardEntryId}`,
          recordType: 'InwardsStock',
          recordId: inw.inwardEntryId,
          refNo: inw.grnNo,
          date: inw.grnDate,
          projectId: inw.projectId,
          projectName: projectMap.get(inw.projectId) || inw.projectName,
          itemId: inw.itemId,
          itemCode: inw.itemCode,
          itemName: inw.itemName,
          qty: inw.receivedQuantity,
          unit: inw.unit,
        });
      }
    }
    for (const out of db.outwardsStock) {
      if (!String(out.variantId || '').trim()) {
        rows.push({
          key: `OutwardsStock:${out.issueNumber}`,
          recordType: 'OutwardsStock',
          recordId: out.issueNumber,
          refNo: out.issueNumber,
          date: out.dispatchDate || out.requisitionDate,
          projectId: out.projectId,
          projectName: projectMap.get(out.projectId) || out.projectName,
          itemId: out.itemId,
          itemCode: out.itemCode,
          itemName: out.itemName,
          qty: out.issuedQuantity,
          unit: out.unit,
        });
      }
    }
    return rows;
  }, [db.openingStock, db.inwardsStock, db.outwardsStock, db.projects]);

  const filteredMigrationRows = useMemo(
    () =>
      unvariantedRecords.filter(
        (r) =>
          (migModuleFilter === 'All' || r.recordType === migModuleFilter) &&
          (!migItemFilter || r.itemId === migItemFilter),
      ),
    [unvariantedRecords, migModuleFilter, migItemFilter],
  );

  const handleAssignHistoricalVariant = async (row: (typeof unvariantedRecords)[number]) => {
    const selectedVariantId =
      migSelections[row.key] || LEGACY_UNSPECIFIED_VARIANT_ID;
    setMigSubmittingKey(row.key);
    try {
      await apiRequest('/api/migration/assign-variant', {
        method: 'POST',
        body: JSON.stringify({
          recordType: row.recordType,
          recordId: row.recordId,
          variantId: selectedVariantId,
          auditReason: migReason.trim() || 'Historical variant migration',
        }),
      });
      onNotify(
        'success',
        `Assigned ${selectedVariantId} to ${row.recordType} ${row.refNo} (${row.itemName}).`,
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setMigSubmittingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5">
        <h1 className="text-xl font-bold text-[#0B2E59]">
          Settings, Backup &amp; Deployment Package
        </h1>
        <p className="text-xs text-slate-500">
          Configure Drive folders, run immutable backups/restores, and download Google Apps Script &amp; GitHub Pages setup files
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSaveSettings}
          className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-[#0B2E59]">Environment &amp; Control Rules</h2>
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-[11px] text-slate-700 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-all">
                <span className="font-semibold text-slate-900">Google Sheet (&ldquo;Stock Register&rdquo;):</span>{' '}
                <span className="font-mono">{settings.spreadsheetId || 'Configured in Apps Script'}</span>
              </p>
              {settings.spreadsheetId && (
                <a
                  href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(settings.spreadsheetId)}/edit`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#1E3A8A] hover:underline whitespace-nowrap shrink-0"
                >
                  <span>Open Sheet</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-all">
                <span className="font-semibold text-slate-900">Database Folder ID:</span>{' '}
                <span className="font-mono">{settings.databaseFolderId || 'Configured in Apps Script'}</span>
              </p>
              {settings.databaseFolderId && (
                <a
                  href={`https://drive.google.com/drive/folders/${encodeURIComponent(settings.databaseFolderId)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#1E3A8A] hover:underline whitespace-nowrap shrink-0"
                >
                  <span>Open Folder</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-blue-200/70">
              <button
                type="button"
                onClick={handleConnectGoogleAndSync}
                disabled={syncingSheet}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3 text-[11px] font-semibold text-white hover:bg-[#12417A] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingSheet ? 'animate-spin' : ''}`} />
                <span>
                  {syncingSheet
                    ? 'Syncing...'
                    : googleAccount?.connected
                      ? 'Sync via Connected Google Account'
                      : 'Connect Google & Sync Sheet'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleSyncFromLinkedSheet}
                disabled={syncingSheet}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingSheet ? 'animate-spin' : ''}`} />
                <span>Sync via GAS / Public Link</span>
              </button>
              <button
                type="button"
                onClick={() => workbookInputRef.current?.click()}
                disabled={importingXlsx}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-[11px] font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{importingXlsx ? 'Importing...' : 'Import Stock Register (.xlsx)'}</span>
              </button>
              <input
                ref={workbookInputRef}
                type="file"
                accept=".xlsx,.xls"
                onChange={handleImportStockWorkbook}
                className="hidden"
              />
            </div>
            {googleAccount?.connected && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/90 px-2.5 py-1.5 text-[11px] text-emerald-800 border border-emerald-200">
                <span>
                  Authorized for Google Sheets &amp; Drive sync as{' '}
                  <span className="font-semibold">{googleAccount.email}</span>
                </span>
                <button
                  type="button"
                  onClick={handleDisconnectGoogle}
                  className="font-semibold text-slate-600 hover:text-slate-900 underline"
                >
                  Disconnect
                </button>
              </div>
            )}
            {needsGoogleAuth && !googleAccount?.connected && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                This Google Sheet is private. Click <span className="font-semibold">Connect Google &amp; Sync Sheet</span> above to grant temporary read permission from your Google account and pull live rows right away.
              </p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="s-db-folder" className="mb-1 block text-xs font-medium text-slate-700">
                Database Folder ID
              </label>
              <input
                id="s-db-folder"
                disabled={!isAdmin}
                value={settings.databaseFolderId || ''}
                onChange={(e) => setSettings({ ...settings, databaseFolderId: e.target.value.trim() })}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
            <div>
              <label htmlFor="s-sheet-id" className="mb-1 block text-xs font-medium text-slate-700">
                Google Sheet ID (&ldquo;Stock Register&rdquo;)
              </label>
              <input
                id="s-sheet-id"
                disabled={!isAdmin}
                value={settings.spreadsheetId || ''}
                onChange={(e) => setSettings({ ...settings, spreadsheetId: e.target.value.trim() })}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
            </div>
          </div>
          <div>
            <label htmlFor="s-org" className="mb-1 block text-xs font-medium text-slate-700">
              Organization Name
            </label>
            <input
              id="s-org"
              disabled={!isAdmin}
              value={settings.organizationName}
              onChange={(e) => setSettings({ ...settings, organizationName: e.target.value })}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label htmlFor="s-drive" className="mb-1 block text-xs font-medium text-slate-700">
              Google Drive Root Folder Name
            </label>
            <input
              id="s-drive"
              disabled={!isAdmin}
              value={settings.driveRootFolder}
              onChange={(e) => setSettings({ ...settings, driveRootFolder: e.target.value })}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label htmlFor="s-gas" className="mb-1 block text-xs font-medium text-slate-700">
              Google Apps Script Web App URL
            </label>
            <div className="flex gap-2">
              <input
                id="s-gas"
                disabled={!isAdmin}
                value={settings.appsScriptWebAppUrl}
                onChange={(e) => setSettings({ ...settings, appsScriptWebAppUrl: e.target.value })}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 font-mono text-xs"
              />
              <button
                type="button"
                disabled={testingGas || !settings.appsScriptWebAppUrl.trim()}
                onClick={handleTestGasConnection}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <PlugZap className="h-3.5 w-3.5 text-[#1E3A8A]" />
                {testingGas ? 'Testing...' : 'Test Connection'}
              </button>
            </div>
            {gasHealth && (
              <div
                role="region"
                aria-label="Apps Script Connection Status"
                className={`mt-2.5 rounded-lg border p-3 text-[11px] space-y-1.5 ${
                  gasHealth.ok
                    ? 'border-emerald-200 bg-emerald-50/70 text-slate-800'
                    : 'border-red-200 bg-red-50/80 text-red-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className="flex items-center gap-1.5">
                    {gasHealth.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-red-700 shrink-0" />
                    )}
                    <span>
                      Connection Status: {gasHealth.ok ? 'Connected' : 'Connection Failed'}
                    </span>
                  </span>
                  {gasHealth.folderVerified && (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                      Folder Verified
                    </span>
                  )}
                </div>

                {gasHealth.ok ? (
                  <div className="grid gap-1 pt-1 text-[11px] text-slate-700">
                    <p>
                      <span className="font-semibold text-slate-900">Backend Service:</span>{' '}
                      {gasHealth.service || 'Magic Bus Stock Management GAS Backend'}
                    </p>
                    <p>
                      <span className="font-semibold text-slate-900">Spreadsheet Name:</span>{' '}
                      {gasHealth.spreadsheetName || 'Stock Register'}
                    </p>
                    <p className="break-all">
                      <span className="font-semibold text-slate-900">Spreadsheet ID:</span>{' '}
                      <span className="font-mono">{gasHealth.spreadsheetId}</span>
                    </p>
                    <p className="break-all">
                      <span className="font-semibold text-slate-900">Database Folder ID:</span>{' '}
                      <span className="font-mono">{gasHealth.databaseFolderId}</span>
                      {gasHealth.databaseFolderName ? ` (${gasHealth.databaseFolderName})` : ''}
                    </p>
                    {gasHealth.sheetNames && gasHealth.sheetNames.length > 0 && (
                      <p>
                        <span className="font-semibold text-slate-900">
                          Available Sheets ({gasHealth.sheetNames.length}
                          {gasHealth.expectedSheets ? ` / ${gasHealth.expectedSheets.length} expected` : ''}):
                        </span>{' '}
                        <span className="font-mono text-[10px] text-slate-600">
                          {gasHealth.sheetNames.join(', ')}
                        </span>
                      </p>
                    )}
                    {gasHealth.missingSheets && gasHealth.missingSheets.length > 0 && (
                      <p className="text-amber-800">
                        <span className="font-semibold">Missing Sheets:</span>{' '}
                        {gasHealth.missingSheets.join(', ')} — run{' '}
                        <span className="font-mono">setupEnvironment()</span> in Apps Script.
                      </p>
                    )}
                    {gasHealth.headerAudit &&
                      Object.entries(gasHealth.headerAudit).some(([, v]) => v.exists && v.missingHeaders.length > 0) && (
                        <p className="text-amber-800">
                          <span className="font-semibold">Header Audit Warnings:</span>{' '}
                          {Object.entries(gasHealth.headerAudit)
                            .filter(([, v]) => v.exists && v.missingHeaders.length > 0)
                            .map(([sheet, v]) => `${sheet} (missing: ${v.missingHeaders.join(', ')})`)
                            .join('; ')}
                        </p>
                      )}
                    {gasHealth.timestamp && (
                      <p>
                        <span className="font-semibold text-slate-900">
                          Last Successful Connection:
                        </span>{' '}
                        <span className="font-mono">
                          {gasHealth.timestamp.slice(0, 19).replace('T', ' ')} UTC
                        </span>
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-red-800">{gasHealth.error}</p>
                )}
              </div>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={useGasBackend}
              onChange={(e) => setUseGasBackend(e.target.checked)}
            />
            Use Google Apps Script Live Backend (Google Sheets &amp; Drive API)
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={settings.autoBackupEnabled}
              onChange={(e) => setSettings({ ...settings, autoBackupEnabled: e.target.checked })}
            />
            Enable daily automated snapshot schedule
          </label>
          {isAdmin && (
            <button
              type="submit"
              disabled={saving}
              className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          )}
        </form>

        {/* Backup & Recovery */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-[#0B2E59]">Backup &amp; Recovery</h2>
              <p className="text-xs text-slate-500">
                Immutable timestamped snapshots — never overwrites live register during backup
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={handleCreateBackup}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
              >
                <DatabaseBackup className="h-4 w-4 shrink-0" />
                Run Backup Now
              </button>
            )}
          </div>

          <div className="max-h-60 overflow-y-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2 font-medium">Backup File</th>
                  <th className="py-2 pr-2 font-medium">Records</th>
                  <th className="py-2 pr-2 font-medium">Status</th>
                  {isAdmin && <th className="py-2 text-right font-medium">Restore</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.backups.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      No backup snapshots created yet. Click &ldquo;Run Backup Now&rdquo; to create one.
                    </td>
                  </tr>
                ) : (
                  db.backups.map((b) => (
                    <tr key={b.backupId}>
                      <td className="py-2 pr-2 font-mono text-[11px] text-slate-800">
                        {b.filename}
                        <span className="block text-slate-500">
                          {b.createdAt.slice(0, 19).replace('T', ' ')} · {b.createdBy}
                        </span>
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums">{b.totalRecords}</td>
                      <td className="py-2 pr-2 text-emerald-700">{b.status}</td>
                      {isAdmin && (
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleRestoreBackup(b.filename)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] hover:bg-slate-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Historical Variant Migration Tool (Administrator Only) */}
      {isAdmin && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Tag className="h-4 w-4 text-[#1E3A8A]" />
                <h2 className="text-sm font-semibold text-[#0B2E59]">
                  Historical Variant Migration Tool
                </h2>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  {unvariantedRecords.length} un-varianted historical record(s)
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Explicitly classify historical Opening, Inward, or Outward transactions without auto-guessing — assign an active Item Variant or tag as LEGACY-UNSPECIFIED.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="mig-mod" className="mb-1 block text-xs font-medium text-slate-600">
                Module Filter
              </label>
              <SearchableSelect
                id="mig-mod"
                ariaLabel="Module Filter"
                size="compact"
                emptyValue="All"
                placeholder="All Modules"
                searchPlaceholder="Search module..."
                value={migModuleFilter}
                onChange={(val) =>
                  setMigModuleFilter(
                    (val || 'All') as 'All' | 'OpeningStock' | 'InwardsStock' | 'OutwardsStock',
                  )
                }
                options={[
                  { value: 'All', label: 'All Modules' },
                  { value: 'OpeningStock', label: 'Opening Stock' },
                  { value: 'InwardsStock', label: 'Inwards Stock (GRN)' },
                  { value: 'OutwardsStock', label: 'Outwards Stock (Issue)' },
                ]}
              />
            </div>
            <div>
              <label htmlFor="mig-item" className="mb-1 block text-xs font-medium text-slate-600">
                Item Filter
              </label>
              <SearchableSelect
                id="mig-item"
                ariaLabel="Item Filter"
                size="compact"
                placeholder="All Items"
                searchPlaceholder="Search item code or name..."
                value={migItemFilter}
                onChange={setMigItemFilter}
                options={[
                  { value: '', label: 'All Items' },
                  ...db.items.map((it) => ({
                    value: it.itemId,
                    label: `${it.itemCode} — ${it.itemName}`,
                    sublabel: it.categoryName || undefined,
                    keywords: `${it.itemCode} ${it.itemName} ${it.itemId}`,
                  })),
                ]}
              />
            </div>
            <div>
              <label htmlFor="mig-reason" className="mb-1 block text-xs font-medium text-slate-600">
                Audit Trail Reason
              </label>
              <input
                id="mig-reason"
                value={migReason}
                onChange={(e) => setMigReason(e.target.value)}
                placeholder="Reason logged in Audit Trail..."
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
          </div>

          <div className="max-h-80 overflow-x-auto overflow-y-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2 font-medium">Module</th>
                  <th className="py-2 pr-2 font-medium">Ref / Doc No</th>
                  <th className="py-2 pr-2 font-medium">Date</th>
                  <th className="py-2 pr-2 font-medium">Project</th>
                  <th className="py-2 pr-2 font-medium">Item</th>
                  <th className="py-2 pr-2 text-right font-medium">Qty</th>
                  <th className="py-2 pr-2 font-medium">Assign Variant / Legacy Tag</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMigrationRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-slate-500">
                      All matching records already have a Variant ID or LEGACY-UNSPECIFIED tag assigned.
                    </td>
                  </tr>
                ) : (
                  filteredMigrationRows.slice(0, 50).map((row) => {
                    const itemVariants = (db.variants || []).filter(
                      (v) => v.itemId === row.itemId && v.activeStatus === 'Active',
                    );
                    const selectedVal =
                      migSelections[row.key] ?? LEGACY_UNSPECIFIED_VARIANT_ID;
                    return (
                      <tr key={row.key} className="hover:bg-slate-50">
                        <td className="py-2 pr-2 font-mono text-[11px] text-slate-700">
                          {row.recordType}
                        </td>
                        <td className="py-2 pr-2 font-mono text-slate-800">{row.refNo}</td>
                        <td className="py-2 pr-2 font-mono text-slate-500">{row.date}</td>
                        <td className="py-2 pr-2 text-slate-700">
                          {row.projectId && (
                            <span className="font-mono text-slate-500">{row.projectId}</span>
                          )}
                          {row.projectId ? ' — ' : ''}
                          {row.projectName}
                        </td>
                        <td className="py-2 pr-2 font-medium text-slate-900">
                          {row.itemCode} — {row.itemName}
                        </td>
                        <td className="py-2 pr-2 text-right font-mono tabular-nums text-slate-800">
                          {row.qty} {row.unit}
                        </td>
                        <td className="py-2 pr-2">
                          <select
                            aria-label={`Variant assignment for ${row.refNo}`}
                            value={selectedVal}
                            onChange={(e) =>
                              setMigSelections((prev) => ({
                                ...prev,
                                [row.key]: e.target.value,
                              }))
                            }
                            className="h-8 w-56 rounded border border-slate-300 bg-white px-2 text-xs"
                          >
                            <option value={LEGACY_UNSPECIFIED_VARIANT_ID}>
                              LEGACY-UNSPECIFIED (Keep Historical Tag)
                            </option>
                            {itemVariants.map((v) => (
                              <option key={v.variantId} value={v.variantId}>
                                {getVariantDisplayLabel(v)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            disabled={migSubmittingKey === row.key}
                            onClick={() => handleAssignHistoricalVariant(row)}
                            className="rounded-md bg-[#0B2E59] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#12417A] disabled:opacity-50"
                          >
                            {migSubmittingKey === row.key ? 'Saving...' : 'Assign'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Google Apps Script & Deployment Kit */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0B2E59]">
              Google Apps Script Backend &amp; Deployment Documentation
            </h2>
            <p className="text-xs text-slate-500">
              Download standalone Stock_Code.gs backend, Apps Script Web App Setup Guide, Drive setup, GitHub Pages guide, and User Manual
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleDownloadDirect('Stock_Code.gs', bundle?.appsScriptCode)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4 shrink-0" />
              Download Stock_Code.gs
            </button>
            <button
              type="button"
              onClick={() =>
                handleDownloadDirect('APPS_SCRIPT_SETUP_GUIDE.md', bundle?.appsScriptSetupGuideMd)
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4 shrink-0" />
              Download Setup Guide
            </button>
          </div>
        </div>

        {bundle && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    ['gas', 'Stock_Code.gs'],
                    ['setup', 'Apps Script Setup'],
                    ['db', 'Database Setup'],
                    ['drive', 'Drive Setup'],
                    ['github', 'GitHub Pages'],
                    ['manual', 'User Manual'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setDocTab(k)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                      docTab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  const map = {
                    gas: ['Stock_Code.gs', bundle.appsScriptCode],
                    setup: ['APPS_SCRIPT_SETUP_GUIDE.md', bundle.appsScriptSetupGuideMd],
                    db: ['DATABASE_SETUP.md', bundle.databaseSetupMd],
                    drive: ['DRIVE_SETUP.md', bundle.driveSetupMd],
                    github: ['GITHUB_PAGES_DEPLOY.md', bundle.githubDeployMd],
                    manual: ['USER_MANUAL.md', bundle.userManualMd],
                  };
                  const [fname, content] = map[docTab];
                  downloadTextFile(fname, content);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Download Active Tab
              </button>
            </div>

            <pre className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-100">
              {docTab === 'gas'
                ? bundle.appsScriptCode
                : docTab === 'setup'
                  ? bundle.appsScriptSetupGuideMd
                  : docTab === 'db'
                    ? bundle.databaseSetupMd
                    : docTab === 'drive'
                      ? bundle.driveSetupMd
                      : docTab === 'github'
                        ? bundle.githubDeployMd
                        : bundle.userManualMd}
            </pre>
          </>
        )}
      </section>
    </div>
  );
}
