import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUpRight,
  Building2,
  Eye,
  EyeOff,
  History,
  LogOut,
  MailCheck,
  Moon,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  type User,
} from 'firebase/auth';
import { auth, formatReadableError } from '../lib/firebase';
import { useAppearance } from '../lib/appearance';
import { PLATFORM_ADMIN_EMAIL } from '../types/models';
import { BrandLogo } from './BrandLogo';
import { ErrorBanner, SuccessBanner } from './UIPrimitives';
import { PlatformAdminView, type AdminSection } from '../views/PlatformAdminView';

const SPRING_DOCK = { type: 'spring' as const, stiffness: 460, damping: 34 };

interface PlatformAdminPortalProps {
  user: User | null;
  isPlatformAdmin: boolean;
  signingIn: boolean;
  error: string;
  onDismissError: () => void;
  onGoogleSignIn: () => Promise<void>;
  onEmailSignIn: (email: string, password: string) => Promise<void>;
  onRefreshUser: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onOpenSubscriberPortal: () => void;
}

const ADMIN_NAV: { id: AdminSection; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'orgs', label: 'المؤسسات والاشتراكات', icon: Building2 },
  { id: 'plans', label: 'الباقات والخطط', icon: Package },
  { id: 'login_logs', label: 'سجل دخول الإدارة', icon: History },
];

export const PlatformAdminPortal: React.FC<PlatformAdminPortalProps> = ({
  user,
  isPlatformAdmin,
  signingIn,
  error,
  onDismissError,
  onGoogleSignIn,
  onEmailSignIn,
  onRefreshUser,
  onSignOut,
  onOpenSubscriberPortal,
}) => {
  const [section, setSection] = useState<AdminSection>('orgs');
  const { active: appearance, toggleThemeQuick } = useAppearance();
  const isDark = appearance.theme === 'dark';

  const [email, setEmail] = useState(PLATFORM_ADMIN_EMAIL);
  const [password, setPassword] = useState('');
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [isSetupMode, setIsSetupMode] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const activeError = localError || error;
  const dismissActiveError = () => {
    setLocalError('');
    onDismissError();
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setLocalError('أدخل البريد الإلكتروني وكلمة المرور.');
      return;
    }
    if (isSetupMode) {
      if (trimmedEmail.toLowerCase() !== PLATFORM_ADMIN_EMAIL.toLowerCase()) {
        setLocalError(`البريد المعتمد لمدير المنصة هو ${PLATFORM_ADMIN_EMAIL} فقط.`);
        return;
      }
      if (password.length < 6) {
        setLocalError('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
        return;
      }
      setBusyAction(true);
      try {
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        await sendEmailVerification(cred.user);
        setNotice('تم إنشاء حساب المدير وإرسال رابط توثيق إلى بريدك الإلكتروني.');
      } catch (err) {
        setLocalError(formatReadableError(err));
      } finally {
        setBusyAction(false);
      }
      return;
    }
    await onEmailSignIn(trimmedEmail, password);
  };

  const handleResetPassword = async () => {
    setLocalError('');
    setNotice('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setLocalError('أدخل البريد الإلكتروني أولاً لإرسال رابط إعادة تعيين كلمة المرور.');
      return;
    }
    setBusyAction(true);
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      setNotice('تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.');
    } catch (err) {
      setLocalError(formatReadableError(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleSendVerification = async () => {
    if (!user) return;
    setLocalError('');
    setNotice('');
    setBusyAction(true);
    try {
      await sendEmailVerification(user);
      setNotice('تم إرسال رابط توثيق البريد الإلكتروني. افتحه ثم اضغط "تحديث حالة التوثيق".');
    } catch (err) {
      setLocalError(formatReadableError(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleCheckVerified = async () => {
    setLocalError('');
    setNotice('');
    setBusyAction(true);
    try {
      await onRefreshUser();
    } catch (err) {
      setLocalError(formatReadableError(err));
    } finally {
      setBusyAction(false);
    }
  };

  // 1) Unauthenticated dedicated admin sign-in screen (Email/Password via Firebase Auth + Google)
  if (!user) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-[#071529] text-white flex flex-col items-center justify-center p-6"
      >
        <div className="w-full max-w-md bg-[#0B1F3A] border border-white/10 rounded-2xl p-8">
          <div className="flex items-center justify-between gap-4 pb-6 border-b border-white/10">
            <BrandLogo variant="light" size="md" />
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300 whitespace-nowrap">
              <ShieldCheck className="h-3.5 w-3.5" />
              إدارة المنصة
            </span>
          </div>

          <h1
            className="mt-6 text-2xl font-bold text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            بوابة مدير المنصة
          </h1>
          <p className="mt-2 text-sm text-slate-300 leading-relaxed">
            شاشة إدارية منفصلة ومخصّصة لمدير منصة بصمة تك لإدارة المؤسسات المسجّلة والباقات وحالات الاشتراكات وتواريخ الانتهاء.
          </p>

          {activeError && (
            <div className="mt-5">
              <ErrorBanner message={activeError} onDismiss={dismissActiveError} />
            </div>
          )}
          {notice && (
            <div className="mt-5">
              <SuccessBanner message={notice} onDismiss={() => setNotice('')} />
            </div>
          )}

          <p className="mt-2 text-xs text-slate-300">
            البريد المعتمد للإدارة:{' '}
            <span className="font-mono text-emerald-300" dir="ltr">
              {PLATFORM_ADMIN_EMAIL}
            </span>
          </p>

          <button
            type="button"
            onClick={onGoogleSignIn}
            disabled={signingIn || busyAction}
            className="mt-6 w-full inline-flex items-center justify-center gap-3 px-5 py-3.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-500 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#ffffff"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#D1FAE5"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FDE68A"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#BFDBFE"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            {signingIn ? 'جارٍ تسجيل الدخول...' : 'تسجيل الدخول عبر Google'}
          </button>

          <p className="mt-3 text-[11px] text-slate-400 text-center leading-relaxed">
            يدعم الدخول المباشر بحساب Google الموثّق (<span className="font-mono" dir="ltr">{PLATFORM_ADMIN_EMAIL}</span>) دون الحاجة لأي إعداد إضافي.
          </p>

          <div className="mt-5 pt-4 border-t border-white/10">
            <button
              type="button"
              onClick={() => {
                setShowEmailForm((prev) => !prev);
                setLocalError('');
                setNotice('');
              }}
              className="w-full text-center text-xs font-medium text-slate-300 hover:text-emerald-300 transition-colors cursor-pointer"
            >
              {showEmailForm
                ? 'إخفاء الدخول بالبريد وكلمة المرور'
                : 'أو الدخول بالبريد الإلكتروني وكلمة المرور'}
            </button>

            {showEmailForm && (
              <form onSubmit={handleEmailSubmit} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="admin-email" className="block text-xs font-medium text-slate-200 mb-1.5">
                    البريد الإلكتروني للمدير
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    autoComplete="username"
                    required
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={PLATFORM_ADMIN_EMAIL}
                    className="w-full rounded-xl border border-white/15 bg-[#071529] px-3.5 py-2.5 text-sm font-mono text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="admin-password" className="block text-xs font-medium text-slate-200">
                      كلمة المرور
                    </label>
                    {!isSetupMode && (
                      <button
                        type="button"
                        onClick={handleResetPassword}
                        disabled={busyAction || signingIn}
                        className="text-[11px] font-medium text-emerald-300 hover:text-emerald-200 cursor-pointer"
                      >
                        إعادة تعيين؟
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                      required
                      dir="ltr"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-white/15 bg-[#071529] pl-10 pr-3.5 py-2.5 text-sm font-mono text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      className="absolute inset-y-0 left-0 flex items-center px-3 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={signingIn || busyAction}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-white/20 bg-white/10 text-white text-sm font-semibold hover:bg-white/15 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {signingIn || busyAction
                    ? 'جارٍ المعالجة...'
                    : isSetupMode
                      ? 'إنشاء حساب المدير وإرسال التوثيق'
                      : 'دخول بالبريد وكلمة المرور'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsSetupMode((prev) => !prev);
                    setLocalError('');
                    setNotice('');
                  }}
                  className="w-full text-center text-[11px] font-medium text-slate-300 hover:text-emerald-300 transition-colors cursor-pointer"
                >
                  {isSetupMode
                    ? 'لديك كلمة مرور مفعّلة؟ العودة لتسجيل الدخول'
                    : 'أول دخول بكلمة مرور؟ إنشاء وتفعيل حساب المدير'}
                </button>
              </form>
            )}
          </div>

          <div className="mt-6 pt-5 border-t border-white/10 text-center">
            <button
              type="button"
              onClick={onOpenSubscriberPortal}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>الانتقال إلى بوابة المشتركين</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2) Signed in with the admin email, but email is not verified yet
  const isUnverifiedAdminEmail =
    !user.emailVerified &&
    user.email?.toLowerCase() === PLATFORM_ADMIN_EMAIL.toLowerCase();

  if (isUnverifiedAdminEmail) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-[#071529] text-white flex flex-col items-center justify-center p-6"
      >
        <div className="w-full max-w-md bg-[#0B1F3A] border border-white/10 rounded-2xl p-8 text-center">
          <div className="mx-auto w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center text-amber-300">
            <MailCheck className="h-6 w-6" />
          </div>
          <h1
            className="mt-5 text-xl font-bold text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            يلزم توثيق البريد الإلكتروني للمدير
          </h1>
          <p className="mt-2 text-sm text-slate-300 leading-relaxed">
            لحماية لوحة مدير المنصة، تتطلب قواعد الأمان توثيق البريد الإلكتروني قبل منح صلاحيات الإدارة.
          </p>
          <p className="mt-3 text-xs font-mono text-slate-300 break-all" dir="ltr">
            {user.email}
          </p>

          {activeError && (
            <div className="mt-4 text-right">
              <ErrorBanner message={activeError} onDismiss={dismissActiveError} />
            </div>
          )}
          {notice && (
            <div className="mt-4 text-right">
              <SuccessBanner message={notice} onDismiss={() => setNotice('')} />
            </div>
          )}

          <div className="mt-6 space-y-2.5">
            <button
              type="button"
              onClick={handleSendVerification}
              disabled={busyAction}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-500 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <MailCheck className="h-4 w-4" />
              إرسال رابط التوثيق إلى البريد
            </button>
            <button
              type="button"
              onClick={handleCheckVerified}
              disabled={busyAction}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 bg-white/5 text-slate-200 text-sm font-medium hover:bg-white/10 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${busyAction ? 'animate-spin' : ''}`} />
              تحديث حالة التوثيق
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-white/10 text-slate-300 text-xs font-medium hover:bg-white/10 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              تسجيل الخروج
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3) Signed in as a non-admin account
  if (!isPlatformAdmin) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-[#071529] text-white flex flex-col items-center justify-center p-6"
      >
        <div className="w-full max-w-md bg-[#0B1F3A] border border-white/10 rounded-2xl p-8 text-center">
          <div className="mx-auto w-12 h-12 rounded-xl bg-rose-500/15 border border-rose-400/25 flex items-center justify-center text-rose-300">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1
            className="mt-5 text-xl font-bold text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            غير مصرح بالوصول إلى بوابة المدير
          </h1>
          <p className="mt-2 text-sm text-slate-300 leading-relaxed">
            الحساب المسجّل حالياً غير مخوّل بفتح لوحة مدير المنصة. سجّل الدخول بحساب المدير المعتمد{' '}
            <span className="font-mono text-emerald-300" dir="ltr">
              {PLATFORM_ADMIN_EMAIL}
            </span>{' '}
            أو انتقل إلى بوابة المشتركين.
          </p>
          <p className="mt-3 text-xs font-mono text-slate-400 break-all" dir="ltr">
            الحساب الحالي: {user.email || 'بدون بريد إلكتروني'}
          </p>

          <div className="mt-7 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={async () => {
                await onSignOut();
                await onGoogleSignIn();
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-500 transition-colors cursor-pointer whitespace-nowrap"
            >
              تبديل الحساب عبر Google
            </button>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={onOpenSubscriberPortal}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-white/15 bg-white/5 text-white text-sm font-medium hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                بوابة المشتركين
                <ArrowUpRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-white/15 text-slate-200 text-sm font-medium hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogOut className="h-4 w-4" />
                تسجيل الخروج
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 4) Verified Platform Admin standalone shell
  const currentLabel =
    ADMIN_NAV.find((item) => item.id === section)?.label || 'المؤسسات والاشتراكات';

  const handleSelectSection = (next: AdminSection) => {
    setSection(next);
  };

  return (
    <div dir="rtl" className="min-h-screen w-full max-w-full overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)] flex">
      {/* Desktop Sidebar ONLY (never shown on mobile) */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        <div className="flex flex-col h-full bg-[var(--bg-surface)] text-[var(--text-primary)] border-l border-[var(--border-hairline)]">
          <div className="px-5 py-5 border-b border-[var(--border-hairline)]">
            <BrandLogo variant="auto" size="md" />
            <div
              className="mt-2 flex items-center gap-1.5 text-[11px] font-semibold"
              style={{ color: 'var(--accent-text)' }}
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>بوابة مدير المنصة</span>
            </div>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
            {ADMIN_NAV.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectSection(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 app-radius-btn text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'text-white'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                  style={active ? { backgroundColor: 'var(--accent)' } : undefined}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="px-4 py-4 border-t border-[var(--border-hairline)] space-y-2">
            <div className="px-2">
              <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                مدير المنصة
              </p>
              <p className="text-[11px] text-[var(--text-muted)] font-mono truncate" dir="ltr">
                {user.email}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSubscriberPortal}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 app-radius-btn text-xs font-medium text-[var(--text-secondary)] border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
              فتح بوابة المشتركين
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 app-radius-btn text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              تسجيل الخروج
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Native Top Bar (no hamburger sidebar trigger on mobile) */}
        <header className="sticky top-0 z-30 h-16 bg-[var(--bg-surface)]/85 backdrop-blur-xl border-b border-[var(--border-hairline)] px-4 sm:px-6 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <div className="lg:hidden flex items-center gap-2.5 min-w-0">
              <BrandLogo variant="auto" size="sm" showMarkOnly />
              <div className="min-w-0 leading-tight">
                <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                  {currentLabel}
                </div>
                <div
                  className="text-[11px] font-medium truncate flex items-center gap-1"
                  style={{ color: 'var(--accent-text)' }}
                >
                  <ShieldCheck className="h-3 w-3 shrink-0" />
                  <span>بوابة مدير المنصة</span>
                </div>
              </div>
            </div>

            <div className="hidden lg:flex items-center gap-2 text-sm min-w-0">
              <span className="text-[var(--text-muted)] whitespace-nowrap">إدارة المنصة</span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-[var(--text-primary)] truncate">
                {currentLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className="hidden md:inline font-mono text-xs text-[var(--text-muted)]"
              dir="ltr"
            >
              /admin
            </span>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={toggleThemeQuick}
              aria-label={isDark ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن'}
              className="h-9 w-9 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-center transition-colors cursor-pointer overflow-hidden"
            >
              <AnimatePresence mode="wait" initial={false}>
                {isDark ? (
                  <motion.span
                    key="sun"
                    initial={{ rotate: -60, opacity: 0, scale: 0.6 }}
                    animate={{ rotate: 0, opacity: 1, scale: 1 }}
                    exit={{ rotate: 60, opacity: 0, scale: 0.6 }}
                    transition={{ duration: 0.18 }}
                    className="inline-flex"
                  >
                    <Sun className="h-4 w-4 text-amber-400" />
                  </motion.span>
                ) : (
                  <motion.span
                    key="moon"
                    initial={{ rotate: 60, opacity: 0, scale: 0.6 }}
                    animate={{ rotate: 0, opacity: 1, scale: 1 }}
                    exit={{ rotate: -60, opacity: 0, scale: 0.6 }}
                    transition={{ duration: 0.18 }}
                    className="inline-flex"
                  >
                    <Moon className="h-4 w-4" />
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
            <button
              type="button"
              onClick={onOpenSubscriberPortal}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 app-btn-secondary text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <span>بوابة المشتركين</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 overflow-x-clip p-4 sm:p-6 lg:p-8 pb-28 lg:pb-10 max-w-[1440px] w-full mx-auto">
          {activeError && <ErrorBanner message={activeError} onDismiss={dismissActiveError} />}
          <PlatformAdminView section={section} onSectionChange={setSection} />
        </main>

        {/* Sleek Floating Glass Bottom Navigation Dock on Mobile (zero sidebar drawer) */}
        <nav
          aria-label="التنقل السريع للإدارة"
          className="lg:hidden fixed bottom-3 left-3 right-3 z-50 flex justify-center pointer-events-none no-print"
        >
          <div className="pointer-events-auto w-full max-w-md h-16 px-1 rounded-[22px] bg-[var(--bg-surface)]/88 backdrop-blur-2xl border border-[var(--border-hairline)] shadow-[0_12px_36px_-10px_rgba(0,0,0,0.28)] grid grid-cols-5 items-center gap-0.5">
            <button
              type="button"
              onClick={() => handleSelectSection('orgs')}
              className="relative h-12 flex flex-col items-center justify-center gap-0.5 rounded-2xl cursor-pointer select-none min-w-0"
              style={{
                color: section === 'orgs' ? 'var(--accent-text)' : 'var(--text-muted)',
              }}
            >
              {section === 'orgs' && (
                <motion.span
                  layoutId="admin-dock-pill"
                  transition={SPRING_DOCK}
                  className="absolute inset-0.5 rounded-2xl -z-10"
                  style={{ backgroundColor: 'var(--accent-soft)' }}
                />
              )}
              <Building2 className="h-4 w-4 sm:h-5 sm:w-5" />
              <span className="text-[10px] font-semibold truncate max-w-full px-0.5">المؤسسات</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectSection('plans')}
              className="relative h-12 flex flex-col items-center justify-center gap-0.5 rounded-2xl cursor-pointer select-none min-w-0"
              style={{
                color: section === 'plans' ? 'var(--accent-text)' : 'var(--text-muted)',
              }}
            >
              {section === 'plans' && (
                <motion.span
                  layoutId="admin-dock-pill"
                  transition={SPRING_DOCK}
                  className="absolute inset-0.5 rounded-2xl -z-10"
                  style={{ backgroundColor: 'var(--accent-soft)' }}
                />
              )}
              <Package className="h-4 w-4 sm:h-5 sm:w-5" />
              <span className="text-[10px] font-semibold truncate max-w-full px-0.5">الباقات</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectSection('login_logs')}
              className="relative h-12 flex flex-col items-center justify-center gap-0.5 rounded-2xl cursor-pointer select-none min-w-0"
              style={{
                color: section === 'login_logs' ? 'var(--accent-text)' : 'var(--text-muted)',
              }}
            >
              {section === 'login_logs' && (
                <motion.span
                  layoutId="admin-dock-pill"
                  transition={SPRING_DOCK}
                  className="absolute inset-0.5 rounded-2xl -z-10"
                  style={{ backgroundColor: 'var(--accent-soft)' }}
                />
              )}
              <History className="h-4 w-4 sm:h-5 sm:w-5" />
              <span className="text-[10px] font-semibold truncate max-w-full px-0.5">السجل</span>
            </button>

            <button
              type="button"
              onClick={onOpenSubscriberPortal}
              className="relative h-12 flex flex-col items-center justify-center gap-0.5 rounded-2xl text-[var(--text-muted)] cursor-pointer select-none min-w-0"
            >
              <ArrowUpRight className="h-4 w-4 sm:h-5 sm:w-5" />
              <span className="text-[10px] font-semibold truncate max-w-full px-0.5">المشتركين</span>
            </button>

            <button
              type="button"
              onClick={onSignOut}
              className="relative h-12 flex flex-col items-center justify-center gap-0.5 rounded-2xl text-rose-600 dark:text-rose-400 cursor-pointer select-none min-w-0"
            >
              <LogOut className="h-4 w-4 sm:h-5 sm:w-5" />
              <span className="text-[10px] font-semibold truncate max-w-full px-0.5">خروج</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  );
};
