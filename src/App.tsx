import { useCallback, useEffect, useState } from 'react';
import type { OperatorIdentity, UserAccount } from './types/inventory';
import {
  clearClientSessionState,
  fetchAuthStatus,
  fetchCurrentUser,
  logoutStaffSession,
  setOperatorIdentity,
  setUnauthorizedHandler,
} from './utils/apiClient';
import { StockLoginView } from './components/StockLoginView';
import {
  STOCK_NAV_ITEMS,
  StockManagementWorkspace,
  type StockNavKey,
} from './components/StockManagementWorkspace';

function readInitialSection(): StockNavKey {
  if (typeof window === 'undefined') {
    return 'dashboard';
  }
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('section') as StockNavKey | null;
  if (
    raw &&
    (STOCK_NAV_ITEMS.some((i) => i.key === raw) || raw === 'units-master')
  ) {
    return raw;
  }
  if (window.location.hash === '#settings') {
    return 'settings';
  }
  return 'dashboard';
}

export default function App() {
  const [stockSection, setStockSection] = useState<StockNavKey>(readInitialSection);
  const [sessionUser, setSessionUser] = useState<OperatorIdentity | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [restrictionNotice, setRestrictionNotice] = useState<string | null>(null);

  const syncSectionUrl = useCallback((nextSection: StockNavKey, replace = false) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.hash = '';
    url.searchParams.delete('app');
    if (nextSection === 'dashboard') {
      url.searchParams.delete('section');
    } else {
      url.searchParams.set('section', nextSection);
    }
    if (replace) {
      window.history.replaceState({ section: nextSection }, '', url.toString());
    } else {
      window.history.pushState({ section: nextSection }, '', url.toString());
    }
  }, []);

  const verifyStaffSession = useCallback(async (showSpinner: boolean) => {
    if (showSpinner) {
      setAuthChecking(true);
    }
    try {
      const status = await fetchAuthStatus();
      setNeedsInitialSetup(Boolean(status.needsInitialSetup));
      if (!status.authenticated) {
        clearClientSessionState();
        setSessionUser(null);
        return false;
      }
      const user = await fetchCurrentUser();
      if (user) {
        setSessionUser(user);
        setNeedsInitialSetup(false);
        setRestrictionNotice(null);
        return true;
      }
      setSessionUser(null);
      return false;
    } catch {
      setSessionUser(null);
      return false;
    } finally {
      if (showSpinner) {
        setAuthChecking(false);
      }
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionUser(null);
      setRestrictionNotice('Your staff session expired. Sign in with your registered email to continue.');
      fetchAuthStatus()
        .then((s) => setNeedsInitialSetup(Boolean(s.needsInitialSetup)))
        .catch(() => setNeedsInitialSetup(false));
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    verifyStaffSession(true);
  }, [verifyStaffSession]);

  useEffect(() => {
    const onPopState = () => {
      setStockSection(readInitialSection());
      verifyStaffSession(false);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        verifyStaffSession(true);
      }
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [verifyStaffSession]);

  const handleSelectStockSection = useCallback(
    (nextSection: StockNavKey) => {
      if (!sessionUser) {
        setRestrictionNotice('Sign in with your registered email to continue.');
        return;
      }
      setStockSection(nextSection);
      syncSectionUrl(nextSection);
    },
    [sessionUser, syncSectionUrl],
  );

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
    setNeedsInitialSetup(false);
    setRestrictionNotice(null);
    setAuthChecking(false);
  }, []);

  const handleLogout = useCallback(async () => {
    await logoutStaffSession().catch(() => {
      clearClientSessionState();
    });
    setSessionUser(null);
    setNeedsInitialSetup(false);
    setRestrictionNotice(null);
    setStockSection('dashboard');
    syncSectionUrl('dashboard', true);
  }, [syncSectionUrl]);

  if (sessionUser) {
    return (
      <StockManagementWorkspace
        sessionUser={sessionUser}
        activeSection={stockSection}
        onSelectSection={handleSelectStockSection}
        onNavigateHome={() => handleSelectStockSection('dashboard')}
        onLogout={handleLogout}
      />
    );
  }

  if (authChecking) {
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
          <p className="text-xs text-[#5A6F87]">Verifying authorised staff session...</p>
        </div>
      </div>
    );
  }

  return (
    <StockLoginView
      needsInitialSetup={needsInitialSetup}
      restrictionNotice={restrictionNotice}
      onAuthenticated={handleAuthenticated}
      onNavigateHome={() => setRestrictionNotice(null)}
    />
  );
}
