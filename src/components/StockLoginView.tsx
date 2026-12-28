import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Lock,
  Mail,
} from 'lucide-react';
import type { UserAccount } from '../types/inventory';
import {
  isAllowedStockEmail,
  loginWithCredentials,
} from '../utils/apiClient';

interface GoogleAccountsIdApi {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    hosted_domain?: string;
    auto_select?: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      theme?: string;
      size?: string;
      width?: number;
      text?: string;
      shape?: string;
    },
  ) => void;
}

function readConfiguredGoogleOAuthClientId(): string {
  const fromWindow =
    typeof window !== 'undefined'
      ? (window as unknown as { __MB_STOCK_CONFIG__?: { googleOAuthClientId?: string } })
          .__MB_STOCK_CONFIG__?.googleOAuthClientId || ''
      : '';
  const fromEnv = (import.meta.env?.VITE_GOOGLE_OAUTH_CLIENT_ID as string | undefined) || '';
  return (fromWindow || fromEnv).trim();
}

interface StockLoginViewProps {
  needsInitialSetup?: boolean;
  restrictionNotice?: string | null;
  onAuthenticated: (user: UserAccount) => void;
  onNavigateHome?: () => void;
}

export function StockLoginView({
  restrictionNotice,
  onAuthenticated,
}: StockLoginViewProps) {
  const [email, setEmail] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gisReady, setGisReady] = useState(false);
  const googleButtonRef = useRef<HTMLDivElement | null>(null);
  const oauthClientId = readConfiguredGoogleOAuthClientId();

  useEffect(() => {
    if (!oauthClientId || typeof window === 'undefined') return;
    let cancelled = false;

    const initGoogleButton = () => {
      if (cancelled || !googleButtonRef.current) return;
      const gsi = (window as unknown as { google?: { accounts?: { id?: GoogleAccountsIdApi } } })
        .google?.accounts?.id;
      if (!gsi) return;

      gsi.initialize({
        client_id: oauthClientId,
        hosted_domain: 'magicbusindia.org',
        auto_select: false,
        callback: async (response) => {
          const idToken = String(response?.credential || '').trim();
          if (!idToken) {
            setErrorMsg('Google Sign-In did not return a valid ID token. Please try again.');
            return;
          }
          setErrorMsg(null);
          setSubmitting(true);
          try {
            const user = await loginWithCredentials({
              email: '',
              idToken,
              rememberMe,
            });
            onAuthenticated(user);
          } catch (err) {
            setErrorMsg(
              (err as Error).message ||
                'Unable to verify your Google account.',
            );
          } finally {
            setSubmitting(false);
          }
        },
      });

      googleButtonRef.current.replaceChildren();
      gsi.renderButton(googleButtonRef.current, {
        theme: 'outline',
        size: 'large',
        width: 320,
        text: 'signin_with',
        shape: 'rectangular',
      });
      setGisReady(true);
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existingScript) {
      if ((window as unknown as { google?: { accounts?: { id?: GoogleAccountsIdApi } } }).google?.accounts?.id) {
        initGoogleButton();
      } else {
        existingScript.addEventListener('load', initGoogleButton, { once: true });
      }
      return () => {
        cancelled = true;
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = initGoogleButton;
    script.onerror = () => {
      if (!cancelled) {
        setGisReady(false);
      }
    };
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [oauthClientId, onAuthenticated, rememberMe]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!isAllowedStockEmail(cleanEmail)) {
      setErrorMsg('Please use your official @magicbusindia.org email ID.');
      return;
    }

    setSubmitting(true);
    try {
      const user = await loginWithCredentials({
        email: cleanEmail,
        rememberMe,
      });
      onAuthenticated(user);
    } catch (err) {
      setErrorMsg(
        (err as Error).message ||
          'Unable to verify email address. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7FB] text-[#0F2942] flex items-center justify-center p-0 sm:p-6 lg:p-10">
      <div className="relative flex w-full max-w-5xl flex-col overflow-hidden bg-white shadow-xl sm:rounded-2xl sm:border sm:border-[#D8E2EE] lg:min-h-[620px] lg:flex-row">
        {/* Left Navy Brand Panel with Gold Swoosh Curve */}
        <aside className="relative flex w-full flex-col justify-between overflow-hidden bg-[#0B2E59] px-6 pt-8 pb-8 text-white lg:w-[50%] lg:px-10 lg:pt-10 lg:pb-0">
          <svg
            aria-hidden="true"
            viewBox="0 0 120 640"
            preserveAspectRatio="none"
            className="pointer-events-none hidden lg:block absolute top-0 right-[-1px] h-full w-20 z-10"
          >
            <path d="M58,0 C2,160 112,440 24,640 L120,640 L120,0 Z" fill="#F5B800" />
            <path d="M84,0 C28,168 122,452 46,640 L120,640 L120,0 Z" fill="#FFFFFF" />
          </svg>

          <div className="relative z-20 flex flex-col items-center text-center lg:pr-12">
            <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-2xl border-2 border-[#F5B800] bg-[#F5B800] p-1 shadow-lg">
              <img
                src="./assets/aistudio/MBIF_LOGO_2cd8502c.jpg"
                alt="Magic Bus India Foundation Logo"
                className="h-full w-full rounded-xl object-cover"
              />
            </div>

            <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-white sm:text-[1.75rem] leading-tight">
              Magic Bus
              <span className="block sm:whitespace-nowrap">Stock Management System</span>
            </h1>
            <p className="mt-2.5 text-sm italic font-medium text-[#FEF6E0]">
              Together for a brighter future
            </p>
            <div className="mt-4 h-1 w-14 rounded-full bg-[#F5B800]" aria-hidden="true" />
          </div>

          <div className="relative z-20 mt-6 -mx-6 -mb-8 lg:mx-[-2.5rem] lg:mb-0 lg:mt-6 lg:pr-10">
            <div className="relative aspect-[16/9] w-full overflow-hidden lg:aspect-[16/8.8]">
              <img
                src="./assets/aistudio/magic_bus_hero_children.jpg"
                alt="Magic Bus children smiling together"
                className="h-full w-full object-cover object-top"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-[#0B2E59] to-transparent"
              />
            </div>
          </div>
        </aside>

        {/* Right Crisp White Login Form Panel */}
        <main className="flex flex-1 flex-col items-center justify-center bg-white px-6 py-10 sm:px-12 lg:px-14">
          <div className="w-full max-w-sm">
            <div className="flex flex-col items-center text-center">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0B2E59] text-[#F5B800] shadow-xs">
                  <Lock className="h-4.5 w-4.5" />
                </span>
                <h2 className="text-2xl font-extrabold tracking-tight text-[#0B2E59]">
                  Staff Login
                </h2>
              </div>
              <p className="mt-2 text-xs text-[#5A6F87]">
                Sign in with your official @magicbusindia.org email account.
              </p>
            </div>

            {restrictionNotice && (
              <div
                role="alert"
                data-testid="stock-access-restriction"
                className="mt-5 flex items-start gap-2.5 rounded-lg border border-[#F5B800]/60 bg-[#FEF6E0] px-3.5 py-3 text-xs font-semibold text-[#0B2E59]"
              >
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                <span>{restrictionNotice}</span>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="mt-5 flex items-start gap-2.5 rounded-lg border border-[#DC2626]/35 bg-[#FDECEC] px-3.5 py-3 text-xs font-medium text-[#991B1B]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
                <span>{errorMsg}</span>
              </div>
            )}

            {oauthClientId && (
              <div className="mt-6 flex flex-col items-center gap-3">
                <div
                  ref={googleButtonRef}
                  data-testid="google-signin-button"
                  className="flex min-h-[42px] w-full justify-center"
                />
                {!gisReady && (
                  <p className="text-xs text-[#5A6F87]">Loading Google Sign-In...</p>
                )}
                <div className="flex w-full items-center gap-3 pt-1">
                  <div className="h-px flex-1 bg-[#E6EDF5]" />
                  <span className="text-[11px] font-medium uppercase tracking-wider text-[#5A6F87]">
                    or email ID
                  </span>
                  <div className="h-px flex-1 bg-[#E6EDF5]" />
                </div>
              </div>
            )}

            <form onSubmit={handleLoginSubmit} className={`${oauthClientId ? 'mt-4' : 'mt-6'} space-y-4`}>
              <div>
                <label
                  htmlFor="staff-email"
                  className="mb-1.5 block text-xs font-semibold text-[#0F2942]"
                >
                  Official Email ID *
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#5A6F87]" />
                  <input
                    id="staff-email"
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@magicbusindia.org"
                    className="h-11 w-full rounded-lg border border-[#D8E2EE] bg-[#F8FAFD] pl-10 pr-3.5 text-sm text-[#0F2942] placeholder:text-[#5A6F87]/75 focus:border-[#0B2E59] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#F5B800]/35"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#5A6F87]">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 rounded border-[#D8E2EE] text-[#0B2E59] focus:ring-[#0B2E59]"
                  />
                  <span>Remember Me</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B2E59] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#12417A] disabled:opacity-60"
              >
                <span>{submitting ? 'Verifying...' : 'Login'}</span>
              </button>
            </form>

            <div className="mt-8 border-t border-[#E6EDF5] pt-5 text-center space-y-1">
              <p className="text-xs font-bold tracking-wide text-[#0B2E59]">
                Magic Bus India Foundation
              </p>
              <p className="text-[11px] text-[#5A6F87]">
                Authorised @magicbusindia.org staff accounts only
              </p>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
