import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { OperatorIdentity, UserAccount } from './types/inventory';
import {
  clearClientSessionState,
  fetchAuthStatus,
  fetchCurrentUser,
  logoutStaffSession,
  setOperatorIdentity,
  setUnauthorizedHandler,
} from './utils/apiClient';
import { StockErrorBoundary } from './components/StockErrorBoundary';
import { StockLoginView } from './components/StockLoginView';
import {
  STOCK_NAV_ITEMS,
  StockManagementWorkspace,
  type StockNavKey,
} from './components/StockManagementWorkspace';
import './index.css';

function readInitialSection(): StockNavKey {
  if (typeof window === 'undefined') return 'dashboard';
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('section') as StockNavKey | null;
  if (
    raw &&
    (STOCK_NAV_ITEMS.some((i) => i.key === raw) || raw === 'units-master')
  ) {
    return raw;
  }
  return 'dashboard';
}

function StandaloneStockApp() {
  const [section, setSection] = useState<StockNavKey>(readInitialSection);
  const [sessionUser, setSessionUser] = useState<OperatorIdentity | null>(null);
  const [checking, setChecking] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const syncSectionUrl = useCallback((next: StockNavKey, replace = false) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (next === 'dashboard') {
      url.searchParams.delete('section');
    } else {
      url.searchParams.set('section', next);
    }
    if (replace) {
      window.history.replaceState({ section: next }, '', url.toString());
    } else {
      window.history.pushState({ section: next }, '', url.toString());
    }
  }, []);

  useEffect(() => {
    let active = true;
    setUnauthorizedHandler(() => {
      if (!active) return;
      setSessionUser(null);
      setNotice('Your staff session expired. Sign in with your registered email to continue.');
    });

    (async () => {
      try {
        const status = await fetchAuthStatus();
        if (!status.authenticated) {
          clearClientSessionState();
          if (active) setSessionUser(null);
          return;
        }
        const user = await fetchCurrentUser();
        if (active) {
          setSessionUser(user);
          setNotice(null);
        }
      } catch {
        if (active) setSessionUser(null);
      } finally {
        if (active) setChecking(false);
      }
    })();

    return () => {
      active = false;
      setUnauthorizedHandler(null);
    };
  }, []);

  const handleAuthenticated = useCallback((user: UserAccount) => {
    const identity: OperatorIdentity = {
      userId: user.userId,
      userName: user.userName,
      email: user.email,
      role: user.role,
      department: user.department,
      location: user.location,
      permission: user.permission,
      customModules: user.customModules,
    };
    setOperatorIdentity(identity);
    setSessionUser(identity);
    setNotice(null);
    setChecking(false);
  }, []);

  const handleLogout = useCallback(async () => {
    await logoutStaffSession().catch(() => {
      clearClientSessionState();
    });
    setSessionUser(null);
    setNotice(null);
    setSection('dashboard');
    syncSectionUrl('dashboard', true);
  }, [syncSectionUrl]);

  const handleSelectSection = useCallback(
    (next: StockNavKey) => {
      if (!sessionUser) {
        setNotice('Sign in with your registered email to continue.');
        return;
      }
      setSection(next);
      syncSectionUrl(next);
    },
    [sessionUser, syncSectionUrl],
  );

  if (sessionUser) {
    return (
      <StockManagementWorkspace
        sessionUser={sessionUser}
        activeSection={section}
        onSelectSection={handleSelectSection}
        onNavigateHome={() => handleSelectSection('dashboard')}
        onLogout={handleLogout}
      />
    );
  }

  if (checking) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F4F7FB] px-4 text-center">
        <div className="w-full max-w-sm rounded-xl border border-[#D8E2EE] bg-white p-8 shadow-sm space-y-3">
          <div className="mx-auto flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl bg-[#F5B800] p-1 shadow-sm">
            <img
              src="./assets/aistudio/MBIF_LOGO_2cd8502c.jpg"
              alt="Magic Bus Logo"
              className="h-full w-full rounded-lg object-cover"
            />
          </div>
          <p className="text-xs font-bold tracking-wider text-[#B45309]">
            MAGIC BUS INDIA FOUNDATION
          </p>
          <h1 className="text-base font-bold text-[#0B2E59]">
            Stock Management System
          </h1>
          <p className="text-xs text-[#5A6F87]">Preparing staff sign-in...</p>
        </div>
      </div>
    );
  }

  return (
    <StockLoginView
      restrictionNotice={notice}
      onAuthenticated={handleAuthenticated}
      onNavigateHome={() => {
        setNotice(null);
      }}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StockErrorBoundary scope="app">
      <StandaloneStockApp />
    </StockErrorBoundary>
  </StrictMode>,
);
