import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
} from 'lucide-react';
import type { UserAccount } from '../types/inventory';
import {
  isAllowedStockEmail,
  requestLoginOtp,
  verifyLoginOtp,
} from '../utils/apiClient';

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
  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!isAllowedStockEmail(cleanEmail)) {
      setErrorMsg('Please use your official @magicbusindia.org email ID.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await requestLoginOtp(cleanEmail);
      setEmail(cleanEmail);
      setOtp('');
      setStep('otp');
      setCooldownSeconds(Math.max(15, Number(res.cooldownSeconds || 45)));
      setInfoMsg(
        res.message || `A 6-digit verification code has been sent to ${cleanEmail}.`,
      );
    } catch (err) {
      setErrorMsg(
        (err as Error).message ||
          'Unable to send verification code. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldownSeconds > 0 || resending) return;
    setErrorMsg(null);
    setInfoMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!isAllowedStockEmail(cleanEmail)) {
      setStep('email');
      setErrorMsg('Please use your official @magicbusindia.org email ID.');
      return;
    }

    setResending(true);
    try {
      const res = await requestLoginOtp(cleanEmail);
      setOtp('');
      setCooldownSeconds(Math.max(15, Number(res.cooldownSeconds || 45)));
      setInfoMsg(
        res.message || `A new 6-digit verification code has been sent to ${cleanEmail}.`,
      );
    } catch (err) {
      setErrorMsg(
        (err as Error).message ||
          'Unable to resend verification code. Please try again.',
      );
    } finally {
      setResending(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanOtp = otp.replace(/\D/g, '').slice(0, 6);

    if (!isAllowedStockEmail(cleanEmail)) {
      setStep('email');
      setErrorMsg('Please use your official @magicbusindia.org email ID.');
      return;
    }
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMsg(
        'Please enter the 6-digit verification code sent to your official @magicbusindia.org email ID.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const user = await verifyLoginOtp({
        email: cleanEmail,
        otp: cleanOtp,
        rememberMe,
      });
      onAuthenticated(user);
    } catch (err) {
      setErrorMsg(
        (err as Error).message ||
          'Invalid or expired verification code. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangeEmail = () => {
    setStep('email');
    setOtp('');
    setInfoMsg(null);
    setErrorMsg(null);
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
                {step === 'email'
                  ? 'Sign in with your official @magicbusindia.org email account.'
                  : 'Enter the 6-digit verification code sent to your official email.'}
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

            {infoMsg && (
              <div
                role="status"
                className="mt-5 flex items-start gap-2.5 rounded-lg border border-[#16A34A]/30 bg-[#F0FDF4] px-3.5 py-3 text-xs font-medium text-[#166534]"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
                <span>{infoMsg}</span>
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

            {step === 'email' ? (
              <form onSubmit={handleRequestOtp} className="mt-6 space-y-4">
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
                  <span>{submitting ? 'Sending Code...' : 'Send Verification Code'}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="mt-6 space-y-4">
                <div className="flex items-center justify-between rounded-lg border border-[#D8E2EE] bg-[#F8FAFD] px-3.5 py-2.5 text-xs">
                  <span className="truncate font-semibold text-[#0F2942]" title={email}>
                    {email}
                  </span>
                  <button
                    type="button"
                    onClick={handleChangeEmail}
                    className="ml-3 shrink-0 font-semibold text-[#0B2E59] hover:underline"
                  >
                    Change email
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="staff-otp"
                    className="mb-1.5 block text-xs font-semibold text-[#0F2942]"
                  >
                    6-Digit Verification Code *
                  </label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#5A6F87]" />
                    <input
                      id="staff-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      autoFocus
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Enter 6-digit code"
                      className="h-11 w-full rounded-lg border border-[#D8E2EE] bg-[#F8FAFD] pl-10 pr-3.5 text-sm font-semibold tracking-[0.25em] text-[#0F2942] placeholder:font-normal placeholder:tracking-normal placeholder:text-[#5A6F87]/75 focus:border-[#0B2E59] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#F5B800]/35"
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
                  <button
                    type="button"
                    disabled={cooldownSeconds > 0 || resending}
                    onClick={handleResendOtp}
                    className="text-xs font-semibold text-[#0B2E59] hover:underline disabled:cursor-not-allowed disabled:text-[#5A6F87] disabled:no-underline"
                  >
                    {resending
                      ? 'Resending...'
                      : cooldownSeconds > 0
                        ? `Resend in ${cooldownSeconds}s`
                        : 'Resend Code'}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={submitting || otp.length !== 6}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B2E59] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#12417A] disabled:opacity-60"
                >
                  <span>{submitting ? 'Verifying...' : 'Verify & Sign In'}</span>
                </button>
              </form>
            )}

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
