import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  Building2,
  Check,
  Clock,
  FileSpreadsheet,
  Globe,
  LogOut,
  Moon,
  Package,
  ScanFace,
  ShieldCheck,
  Sun,
  UserCheck,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { ErrorBanner } from './UIPrimitives';
import { PWAInstallButton } from './PWAInstallButton';
import { BiometricUnlockOverlay, type BiometricPhase } from './BiometricUnlockOverlay';
import { useAppearance, useI18n } from '../lib/appearance';
import { LANGUAGE_OPTIONS } from '../lib/i18n';
import { loadBiometricLockConfig, verifyDeviceBiometric } from '../lib/biometricLock';
import heroWaveLight from '../assets/images/hero_wave_light_1798035458608.jpg';
import heroWaveDark from '../assets/images/hero_wave_dark_1798035457979.jpg';
import {
  formatDeviceLimit,
  formatEmployeeLimit,
  OFFICIAL_PLANS,
  orgSchema,
  type Plan,
} from '../types/models';
import {
  fetchAllPlans,
  generateOrgCodeCandidate,
  registerOrganization,
} from '../lib/firestoreService';
import { formatReadableError } from '../lib/firebase';

const SPRING_SOFT = { type: 'spring' as const, stiffness: 360, damping: 32, mass: 0.9 };
const SPRING_SNAPPY = { type: 'spring' as const, stiffness: 460, damping: 34 };
const STAGGER_CONTAINER = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.05, delayChildren: 0.03 },
  },
};
const STAGGER_ITEM = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.32, ease: [0.16, 1, 0.3, 1] as const },
  },
};

const TIMEZONES = [
  { value: 'Asia/Riyadh', label: 'الرياض / Riyadh (UTC+3)' },
  { value: 'Asia/Dubai', label: 'دبي / Dubai (UTC+4)' },
  { value: 'Asia/Kuwait', label: 'الكويت / Kuwait (UTC+3)' },
  { value: 'Asia/Qatar', label: 'الدوحة / Doha (UTC+3)' },
  { value: 'Asia/Bahrain', label: 'المنامة / Manama (UTC+3)' },
  { value: 'Asia/Amman', label: 'عمّان / Amman (UTC+3)' },
  { value: 'Africa/Cairo', label: 'القاهرة / Cairo (UTC+2)' },
  { value: 'Africa/Casablanca', label: 'Casablanca (UTC+1)' },
  { value: 'Asia/Baghdad', label: 'بغداد / Baghdad (UTC+3)' },
];

export interface PendingOrgRegistration {
  name: string;
  code: string;
  contactPhone: string;
  industry: string;
  timezone: string;
  planId: string;
  planName: string;
}

interface AuthOnboardingProps {
  mode: 'sign_in' | 'register_org';
  userEmail?: string;
  userDisplayName?: string;
  userUid?: string;
  signingIn?: boolean;
  externalError?: string;
  initialDraft?: PendingOrgRegistration | null;
  onGoogleSignIn: () => Promise<void>;
  onQuickBiometricSignIn?: (loginHint?: string) => Promise<void>;
  onStartRegistrationWithGoogle: (draft: PendingOrgRegistration) => Promise<void>;
  onEmployeeSignInWithGoogle?: (orgCode: string) => Promise<void>;
  onOpenAdminPortal?: () => void;
  onDismissExternalError?: () => void;
  onSignOut: () => Promise<void>;
  onOrgCreated: (orgId: string) => Promise<void>;
}

const EMP_TAB_KEY = 'basmah_emp_pending_tab';
const EMP_CODE_KEY = 'basmah_emp_org_code';
const REG_CODE_KEY = 'basmah_reg_org_code';

function readSessionValue(key: string): string {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(key) || '' : '';
  } catch {
    return '';
  }
}

function writeSessionValue(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage errors
  }
}

function clearEmployeeSessionState(): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(EMP_TAB_KEY);
      window.sessionStorage.removeItem(EMP_CODE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export const AuthOnboarding: React.FC<AuthOnboardingProps> = ({
  mode,
  userEmail,
  userDisplayName,
  userUid,
  signingIn = false,
  externalError = '',
  initialDraft = null,
  onGoogleSignIn,
  onQuickBiometricSignIn,
  onStartRegistrationWithGoogle,
  onEmployeeSignInWithGoogle,
  onOpenAdminPortal,
  onDismissExternalError,
  onSignOut,
  onOrgCreated,
}) => {
  const { active: appearance, toggleThemeQuick } = useAppearance();
  const { lang, dir, meta, t, fmt, setLanguageQuick } = useI18n();
  const isRtl = dir === 'rtl';
  const isDark = appearance.theme === 'dark';

  const [activeTab, setActiveTab] = useState<'login' | 'register' | 'employee'>(() => {
    if (readSessionValue(EMP_TAB_KEY) === 'employee') return 'employee';
    return mode === 'register_org' || initialDraft ? 'register' : 'login';
  });
  const [empOrgCode, setEmpOrgCode] = useState(() => readSessionValue(EMP_CODE_KEY));
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);

  const [bioPhase, setBioPhase] = useState<BiometricPhase>('idle');
  const [bioHintNotice, setBioHintNotice] = useState('');
  const bioTimersRef = useRef<number[]>([]);
  const savedBio = loadBiometricLockConfig();

  const [name, setName] = useState(initialDraft?.name || '');
  const [code, setCode] = useState(() => {
    if (initialDraft?.code) {
      writeSessionValue(REG_CODE_KEY, initialDraft.code);
      return initialDraft.code;
    }
    const stored = readSessionValue(REG_CODE_KEY);
    if (stored && /^[A-Z0-9_-]{2,40}$/.test(stored)) return stored;
    const generated = generateOrgCodeCandidate();
    writeSessionValue(REG_CODE_KEY, generated);
    return generated;
  });
  const [contactPhone, setContactPhone] = useState(initialDraft?.contactPhone || '');
  const [industry, setIndustry] = useState(initialDraft?.industry || '');
  const [timezone, setTimezone] = useState(initialDraft?.timezone || 'Asia/Riyadh');

  const [plans, setPlans] = useState<Plan[]>(OFFICIAL_PLANS);
  const [plansLoading, setPlansLoading] = useState(false);
  const [plansError, setPlansError] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState<string>(
    initialDraft?.planId || OFFICIAL_PLANS[0].id,
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [imageError, setImageError] = useState(false);

  const clearBioTimers = () => {
    bioTimersRef.current.forEach((id) => window.clearTimeout(id));
    bioTimersRef.current = [];
  };

  useEffect(() => {
    return () => clearBioTimers();
  }, []);

  useEffect(() => {
    if (mode === 'register_org') {
      const keepEmployee = readSessionValue(EMP_TAB_KEY) === 'employee';
      setActiveTab((prev) => (keepEmployee || prev === 'employee' ? 'employee' : 'register'));
    }
  }, [mode]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    let active = true;
    setPlansLoading(true);
    setPlansError('');
    fetchAllPlans(true)
      .then((list) => {
        if (!active) return;
        const effective =
          list.length > 0
            ? [...list].sort((a, b) => a.priceMonthly - b.priceMonthly)
            : OFFICIAL_PLANS;
        setPlans(effective);
        setSelectedPlanId((prev) =>
          prev && effective.some((p) => p.id === prev) ? prev : effective[0].id,
        );
      })
      .catch(() => {
        if (!active) return;
        setPlans(OFFICIAL_PLANS);
        setPlansError('');
      })
      .finally(() => {
        if (active) setPlansLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedPlan = plans.find((p) => p.id === selectedPlanId);

  const handleFaceIdSignIn = async () => {
    if (signingIn || bioPhase !== 'idle') return;
    setError('');
    setBioHintNotice('');
    clearBioTimers();

    const cfg = loadBiometricLockConfig();
    if (!cfg?.enabled) {
      // Honest UX: don't run a fake face scan and then ambush the user with Google's account picker
      setBioHintNotice(t.settings.bioQuickSignInFirst);
      return;
    }

    setBioPhase('scanning');

    try {
      if (cfg.hasHardwareAuth && cfg.credentialId) {
        const result = await verifyDeviceBiometric(cfg);
        if (!result.ok) {
          setBioPhase('idle');
          if (result.cancelled) setBioHintNotice(t.settings.bioCancelled);
          return;
        }
        setBioPhase('processing');
        const t1 = window.setTimeout(() => {
          setBioPhase('idle');
          if (onQuickBiometricSignIn) {
            void onQuickBiometricSignIn(cfg.userEmail);
          } else {
            void onGoogleSignIn();
          }
        }, 480);
        bioTimersRef.current = [t1];
      } else {
        const t1 = window.setTimeout(() => {
          setBioPhase('processing');
        }, 900);
        const t2 = window.setTimeout(() => {
          setBioPhase('idle');
          if (onQuickBiometricSignIn) {
            void onQuickBiometricSignIn(cfg.userEmail);
          } else {
            void onGoogleSignIn();
          }
        }, 1500);
        bioTimersRef.current = [t1, t2];
      }
    } catch {
      setBioPhase('idle');
      setBioHintNotice(t.settings.bioCancelled);
    }
  };

  const handleCancelBio = () => {
    clearBioTimers();
    setBioPhase('idle');
    setBioHintNotice(t.settings.bioCancelled);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const parsed = orgSchema.safeParse({ name, code, contactPhone, industry, timezone });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check your inputs');
      return;
    }

    const planId = selectedPlan ? selectedPlan.id : 'pending_selection';
    const planName = selectedPlan ? selectedPlan.name : t.auth.noPlansTitle;

    const draft: PendingOrgRegistration = {
      ...parsed.data,
      contactPhone: parsed.data.contactPhone || '',
      industry: parsed.data.industry || '',
      planId,
      planName,
    };

    if (mode === 'sign_in' || !userUid || !userEmail) {
      await onStartRegistrationWithGoogle(draft);
      return;
    }

    setSubmitting(true);
    try {
      const orgId = await registerOrganization({
        uid: userUid,
        email: userEmail,
        displayName: userDisplayName || userEmail.split('@')[0] || 'Admin',
        ...draft,
      });
      try {
        window.sessionStorage.removeItem(REG_CODE_KEY);
      } catch {
        // Ignore storage errors
      }
      await onOrgCreated(orgId);
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmployeeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleaned = empOrgCode
      .replace(/[\u2010-\u2015]/g, '-')
      .replace(/\s+/g, '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9_-]{2,40}$/.test(cleaned)) {
      setError('أدخل رمز الشركة الصحيح (أحرف إنجليزية وأرقام فقط، مثل MADAR-SA).');
      return;
    }
    if (!onEmployeeSignInWithGoogle) {
      setError('تسجيل دخول الموظفين غير متاح حالياً.');
      return;
    }
    writeSessionValue(EMP_TAB_KEY, 'employee');
    writeSessionValue(EMP_CODE_KEY, cleaned);
    await onEmployeeSignInWithGoogle(cleaned);
  };

  const slideDir = isRtl ? 24 : -24;

  const topControls = (
    <div className="flex items-center gap-2 shrink-0">
      <PWAInstallButton compact />

      {/* Quick Language Picker Dropdown */}
      <div className="relative" ref={langMenuRef}>
        <motion.button
          type="button"
          whileTap={{ scale: 0.94 }}
          onClick={() => setLangMenuOpen((v) => !v)}
          aria-expanded={langMenuOpen}
          aria-haspopup="listbox"
          className="h-9 px-2.5 rounded-full border border-white/20 bg-white/10 backdrop-blur-md text-white hover:bg-white/18 inline-flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <Globe className="h-4 w-4 shrink-0 text-indigo-200" />
          <span className="hidden sm:inline">{meta.nativeName}</span>
        </motion.button>

        <AnimatePresence>
          {langMenuOpen && (
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.96 }}
              transition={{ duration: 0.16 }}
              role="listbox"
              className={`absolute top-11 z-40 w-48 app-card p-1.5 shadow-2xl ${
                isRtl ? 'left-0' : 'right-0'
              }`}
            >
              {LANGUAGE_OPTIONS.map((opt) => {
                const selected = opt.code === lang;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setLanguageQuick(opt.code);
                      setLangMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2 app-radius-btn flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <span dir={opt.dir}>{opt.nativeName}</span>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <motion.button
        type="button"
        whileTap={{ scale: 0.9 }}
        onClick={toggleThemeQuick}
        title={isDark ? t.themeLight : t.themeDark}
        aria-label={isDark ? t.themeLightTitle : t.themeDarkTitle}
        className="h-9 w-9 rounded-full border border-white/20 bg-white/10 backdrop-blur-md text-white hover:bg-white/18 flex items-center justify-center transition-colors cursor-pointer overflow-hidden"
      >
        <AnimatePresence mode="wait" initial={false}>
          {isDark ? (
            <motion.span
              key="sun"
              initial={{ rotate: -60, opacity: 0, scale: 0.6 }}
              animate={{ rotate: 0, opacity: 1, scale: 1 }}
              exit={{ rotate: 60, opacity: 0, scale: 0.6 }}
              transition={{ duration: 0.2 }}
              className="inline-flex"
            >
              <Sun className="h-4 w-4 text-amber-300" />
            </motion.span>
          ) : (
            <motion.span
              key="moon"
              initial={{ rotate: 60, opacity: 0, scale: 0.6 }}
              animate={{ rotate: 0, opacity: 1, scale: 1 }}
              exit={{ rotate: -60, opacity: 0, scale: 0.6 }}
              transition={{ duration: 0.2 }}
              className="inline-flex"
            >
              <Moon className="h-4 w-4" />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>

      {mode === 'register_org' && (
        <motion.button
          type="button"
          whileTap={{ scale: 0.95 }}
          onClick={() => {
            clearEmployeeSessionState();
            void onSignOut();
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-white/90 hover:text-white px-3 py-1.5 rounded-full border border-white/20 bg-white/10 hover:bg-white/18 cursor-pointer whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" />
          {t.signOut}
        </motion.button>
      )}
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div
        dir={dir}
        className="min-h-screen bg-[var(--bg-surface)] lg:bg-[var(--bg-canvas)] grid lg:grid-cols-12 items-stretch overflow-x-clip"
      >
        {/* Form Column — Video-inspired curved dark indigo top header + crisp overlapping white/dark sheet */}
        <div className="lg:col-span-6 flex flex-col min-h-screen bg-[var(--bg-surface)]">
          {/* Rich Curved Hero Header matching video frame 00:00 */}
          <div className="relative overflow-hidden bg-gradient-to-br from-[#0B1230] via-[#1B2256] to-[#3B2F8F] px-6 pt-5 pb-14 sm:px-10 sm:pt-7 sm:pb-16 text-white">
            {/* Soft animated floating ambient glow orbs */}
            <motion.div
              aria-hidden="true"
              animate={{ x: [0, 18, 0], y: [0, -10, 0], scale: [1, 1.08, 1] }}
              transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
              className="pointer-events-none absolute -top-12 -right-12 h-48 w-48 rounded-full bg-[#6D5DFC]/35 blur-3xl"
            />
            <motion.div
              aria-hidden="true"
              animate={{ x: [0, -14, 0], y: [0, 12, 0], scale: [1, 1.12, 1] }}
              transition={{ duration: 13, repeat: Infinity, ease: 'easeInOut' }}
              className="pointer-events-none absolute bottom-0 -left-10 h-44 w-44 rounded-full bg-[#38BDF8]/25 blur-3xl"
            />

            {/* Top bar */}
            <div className="relative z-20 flex items-center justify-between gap-3">
              <BrandLogo variant="light" size="md" />
              {topControls}
            </div>

            {/* Greeting headline matching video frame 00:00 ("Welcome Back / Pick up right where you left off.") */}
            <div className="relative z-10 mt-8 sm:mt-10 max-w-lg mx-auto">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`hero-${activeTab}-${lang}`}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                >
                  <h1
                    className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight"
                    style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
                  >
                    {activeTab === 'employee'
                      ? dir === 'rtl'
                        ? 'دخول الموظف'
                        : 'Employee Portal'
                      : mode === 'sign_in' && activeTab === 'login'
                        ? t.auth.welcomeBack
                        : t.auth.registerHeading}
                  </h1>
                  <p className="mt-2 text-sm text-indigo-100/85 leading-relaxed">
                    {activeTab === 'employee'
                      ? dir === 'rtl'
                        ? 'سجّل حضورك وانصرافك داخل نطاق الشركة الجغرافي أو أرسل طلب تصحيح بصمة عند انقطاع الإنترنت.'
                        : 'Check in/out within your company GPS radius or request a punch correction when offline.'
                      : mode === 'sign_in' && activeTab === 'login'
                        ? t.auth.welcomeSubtitle
                        : mode === 'register_org'
                          ? t.auth.registerDescLinked
                          : t.auth.registerDescUnlinked}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Signature curved wave transition into the form sheet */}
            <svg
              aria-hidden="true"
              viewBox="0 0 1440 120"
              preserveAspectRatio="none"
              className="pointer-events-none absolute -bottom-px inset-x-0 w-full h-10 sm:h-12"
            >
              <path
                d="M0,45 C320,120 720,0 1080,68 C1260,100 1370,85 1440,60 L1440,120 L0,120 Z"
                fill="var(--bg-surface)"
              />
            </svg>
          </div>

          {/* Crisp Rounded Sheet Body */}
          <div className="relative z-10 flex-1 flex flex-col justify-between px-6 pt-3 pb-7 sm:px-10 sm:pb-10 bg-[var(--bg-surface)]">
            <div className="max-w-lg w-full mx-auto">
              <AnimatePresence>
                {(error || externalError) && (
                  <motion.div
                    initial={{ opacity: 0, y: -8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.2 }}
                    className="mb-4"
                  >
                    <ErrorBanner
                      message={error || externalError}
                      onDismiss={() => {
                        setError('');
                        onDismissExternalError?.();
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Animated Sliding Segmented Tabs (Company Login | Employee | Register Company) */}
              <div
                className={`relative mb-6 grid p-1 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] gap-0.5 ${
                  mode === 'sign_in' ? 'grid-cols-3' : 'grid-cols-2'
                }`}
              >
                {mode === 'sign_in' && (
                  <button
                    type="button"
                    onClick={() => {
                      clearEmployeeSessionState();
                      setActiveTab('login');
                      setError('');
                      onDismissExternalError?.();
                    }}
                    className={`relative z-10 py-2.5 px-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap truncate ${
                      activeTab === 'login'
                        ? 'text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {activeTab === 'login' && (
                      <motion.span
                        layoutId="auth-tab-thumb"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-0 -z-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-sm"
                      />
                    )}
                    {t.auth.tabLogin}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    writeSessionValue(EMP_TAB_KEY, 'employee');
                    setActiveTab('employee');
                    setError('');
                    onDismissExternalError?.();
                  }}
                  className={`relative z-10 py-2.5 px-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap truncate ${
                    activeTab === 'employee'
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {activeTab === 'employee' && (
                    <motion.span
                      layoutId="auth-tab-thumb"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 -z-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-sm"
                    />
                  )}
                  {dir === 'rtl' ? 'موظف' : 'Employee'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearEmployeeSessionState();
                    setActiveTab('register');
                    setError('');
                    onDismissExternalError?.();
                  }}
                  className={`relative z-10 py-2.5 px-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap truncate ${
                    activeTab === 'register'
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {activeTab === 'register' && (
                    <motion.span
                      layoutId="auth-tab-thumb"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 -z-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-sm"
                    />
                  )}
                  {t.auth.tabRegister}
                </button>
              </div>

              <AnimatePresence mode="wait" initial={false}>
                {mode === 'sign_in' && activeTab === 'login' ? (
                  <motion.div
                    key={`panel-login-${lang}`}
                    initial={{ opacity: 0, x: slideDir, scale: 0.985 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: -slideDir, scale: 0.985 }}
                    transition={SPRING_SOFT}
                  >
                    <motion.div variants={STAGGER_CONTAINER} initial="hidden" animate="visible">
                      {/* Primary Google Button matching video "Log In" blue/accent pill */}
                      <motion.button
                        variants={STAGGER_ITEM}
                        type="button"
                        onClick={onGoogleSignIn}
                        disabled={signingIn}
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.98 }}
                        className="w-full h-12 inline-flex items-center justify-center gap-3 px-6 rounded-2xl bg-[var(--accent)] text-white text-sm font-semibold hover:bg-[var(--accent-hover)] transition-colors shadow-[0_10px_24px_-8px_rgba(109,93,252,0.55)] disabled:opacity-60 cursor-pointer"
                      >
                        <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#ffffff"
                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                          />
                          <path
                            fill="#34D399"
                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                          />
                          <path
                            fill="#FBBF24"
                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                          />
                          <path
                            fill="#60A5FA"
                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                          />
                        </svg>
                        {signingIn ? t.auth.signingInBtn : t.auth.googleSignInBtn}
                      </motion.button>

                      {/* Divider */}
                      <motion.div
                        variants={STAGGER_ITEM}
                        className="my-4 flex items-center gap-3 text-[11px] text-[var(--text-muted)]"
                      >
                        <span className="h-px flex-1 bg-[var(--border-hairline)]" />
                        <span>{t.auth.orContinue}</span>
                        <span className="h-px flex-1 bg-[var(--border-hairline)]" />
                      </motion.div>

                      {/* Secondary Face ID / Biometric Button matching video frame 00:00 */}
                      <motion.button
                        variants={STAGGER_ITEM}
                        type="button"
                        onClick={handleFaceIdSignIn}
                        disabled={signingIn || bioPhase !== 'idle'}
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.98 }}
                        className="w-full h-12 inline-flex items-center justify-center gap-2.5 px-6 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-subtle)]/55 hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                      >
                        <ScanFace
                          className="h-5 w-5 shrink-0"
                          style={{ color: 'var(--accent-text)' }}
                        />
                        {t.auth.faceIdBtn}
                      </motion.button>

                      <motion.p
                        variants={STAGGER_ITEM}
                        className="mt-2.5 text-[11px] font-medium text-center leading-relaxed"
                        style={{ color: bioHintNotice ? '#d97706' : 'var(--accent-text)' }}
                      >
                        {bioHintNotice
                          ? bioHintNotice
                          : savedBio?.enabled && savedBio.userEmail
                            ? dir === 'rtl'
                              ? `مرتبط بـ ${savedBio.userEmail} — للدخول دون اختيار حساب استخدم «قفل التطبيق» بدلاً من تسجيل الخروج الكامل.`
                              : `Linked to ${savedBio.userEmail} — use Lock App instead of full sign out to skip picking an account.`
                            : t.settings.bioQuickSignInFirst}
                      </motion.p>

                      <motion.p
                        variants={STAGGER_ITEM}
                        className="mt-3 text-xs text-[var(--text-muted)] text-center leading-relaxed"
                      >
                        {t.auth.loginNote}
                      </motion.p>

                      {/* Quick switch link matching video bottom "New here? Sign up" */}
                      <motion.div variants={STAGGER_ITEM} className="mt-5 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('register');
                            setError('');
                          }}
                          className="text-xs font-semibold hover:underline cursor-pointer"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          {t.auth.noAccountYet}
                        </button>
                      </motion.div>

                      {/* Compact 3-feature strip */}
                      <motion.div
                        variants={STAGGER_ITEM}
                        className={`mt-7 pt-6 border-t border-[var(--border-hairline)] grid grid-cols-3 gap-3 ${
                          isRtl ? 'text-right' : 'text-left'
                        }`}
                      >
                        <div>
                          <Clock
                            className="h-4 w-4 mb-1.5"
                            style={{ color: 'var(--accent-text)' }}
                          />
                          <h3 className="text-[11px] font-bold text-[var(--text-primary)]">
                            {t.auth.feat1Title}
                          </h3>
                          <p className="mt-0.5 text-[10px] text-[var(--text-muted)] leading-snug line-clamp-2">
                            {t.auth.feat1Desc}
                          </p>
                        </div>
                        <div>
                          <FileSpreadsheet
                            className="h-4 w-4 mb-1.5"
                            style={{ color: 'var(--accent-text)' }}
                          />
                          <h3 className="text-[11px] font-bold text-[var(--text-primary)]">
                            {t.auth.feat2Title}
                          </h3>
                          <p className="mt-0.5 text-[10px] text-[var(--text-muted)] leading-snug line-clamp-2">
                            {t.auth.feat2Desc}
                          </p>
                        </div>
                        <div>
                          <ShieldCheck
                            className="h-4 w-4 mb-1.5"
                            style={{ color: 'var(--accent-text)' }}
                          />
                          <h3 className="text-[11px] font-bold text-[var(--text-primary)]">
                            {t.auth.feat3Title}
                          </h3>
                          <p className="mt-0.5 text-[10px] text-[var(--text-muted)] leading-snug line-clamp-2">
                            {t.auth.feat3Desc}
                          </p>
                        </div>
                      </motion.div>
                    </motion.div>
                  </motion.div>
                ) : activeTab === 'employee' ? (
                  <motion.div
                    key={`panel-employee-${lang}`}
                    initial={{ opacity: 0, x: slideDir, scale: 0.985 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: -slideDir, scale: 0.985 }}
                    transition={SPRING_SOFT}
                  >
                    <form onSubmit={(e) => void handleEmployeeSubmit(e)} className="space-y-4">
                      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-4 flex items-start gap-3">
                        <div
                          className="h-9 w-9 rounded-xl flex items-center justify-center shrink-0"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                        >
                          <UserCheck className="h-5 w-5" />
                        </div>
                        <div className="text-xs leading-relaxed text-[var(--text-secondary)]">
                          <div className="font-bold text-[var(--text-primary)] mb-0.5">
                            {dir === 'rtl' ? 'دخول خاص بالموظفين فقط' : 'Dedicated Employee Sign-In'}
                          </div>
                          {dir === 'rtl'
                            ? 'أدخل رمز الشركة الذي أرسله لك صاحب العمل، ثم سجّل الدخول بنفس البريد الإلكتروني المضاف في بياناتك.'
                            : 'Enter your company code, then sign in with the exact Google email added by your employer.'}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="emp-org-code"
                          className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5"
                        >
                          {dir === 'rtl' ? 'رمز الشركة (إنجليزي) *' : 'Company code *'}
                        </label>
                        <input
                          id="emp-org-code"
                          type="text"
                          required
                          dir="ltr"
                          value={empOrgCode}
                          onChange={(e) => {
                            const next = e.target.value
                              .replace(/[\u2010-\u2015]/g, '-')
                              .toUpperCase()
                              .replace(/[^A-Z0-9_-]/g, '');
                            setEmpOrgCode(next);
                            writeSessionValue(EMP_CODE_KEY, next);
                          }}
                          placeholder="BT-7K4M9Q"
                          className="w-full h-12 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3.5 text-sm font-mono font-semibold text-[var(--text-primary)] tracking-normal focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25"
                        />
                      </div>

                      <motion.button
                        type="submit"
                        disabled={signingIn}
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.98 }}
                        className="w-full h-12 inline-flex items-center justify-center gap-2.5 rounded-2xl bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors shadow-[0_10px_24px_-8px_rgba(109,93,252,0.5)] disabled:opacity-60 cursor-pointer"
                      >
                        <UserCheck className="h-4 w-4" />
                        {signingIn
                          ? dir === 'rtl'
                            ? 'جارٍ التحقق والدخول...'
                            : 'Verifying...'
                          : mode === 'register_org' && userEmail
                            ? dir === 'rtl'
                              ? 'ربط حسابي كموظف في الشركة'
                              : 'Link my employee account'
                            : dir === 'rtl'
                              ? 'دخول الموظف بحساب Google'
                              : 'Employee Sign In with Google'}
                      </motion.button>

                      {mode === 'register_org' && userEmail && (
                        <p className="text-[11px] text-center text-[var(--text-muted)]">
                          {dir === 'rtl'
                            ? `الحساب المتصل حالياً: ${userEmail}`
                            : `Connected as: ${userEmail}`}
                        </p>
                      )}
                    </form>
                  </motion.div>
                ) : (
                  <motion.div
                    key={`panel-register-${lang}`}
                    initial={{ opacity: 0, x: -slideDir, scale: 0.985 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: slideDir, scale: 0.985 }}
                    transition={SPRING_SOFT}
                  >
                    <motion.div variants={STAGGER_CONTAINER} initial="hidden" animate="visible">
                      {mode === 'register_org' && userEmail && (
                        <motion.div
                          variants={STAGGER_ITEM}
                          className="flex items-center gap-2 text-xs text-[var(--text-muted)] mb-3"
                        >
                          <span>{fmt(t.auth.helloUser, { name: userDisplayName || '' })}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono" dir="ltr">
                            {userEmail}
                          </span>
                        </motion.div>
                      )}

                      <motion.div
                        variants={STAGGER_ITEM}
                        className="mb-4 grid grid-cols-3 gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 text-center text-[11px] font-medium text-[var(--text-secondary)]"
                      >
                        <div>{t.auth.step1}</div>
                        <div className="border-x border-[var(--border-hairline)]">
                          {t.auth.step2}
                        </div>
                        <div style={{ color: 'var(--accent-text)' }}>{t.auth.step3}</div>
                      </motion.div>

                      <motion.form
                        variants={STAGGER_ITEM}
                        onSubmit={handleRegisterSubmit}
                        className="space-y-3.5"
                      >
                        <div>
                          <label
                            className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5"
                            htmlFor="org-name"
                          >
                            {t.auth.orgNameLabel}
                          </label>
                          <input
                            id="org-name"
                            type="text"
                            required
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder={t.auth.orgNamePlaceholder}
                            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25"
                          />
                        </div>

                        <div className="grid sm:grid-cols-2 gap-3">
                          <div>
                            <label
                              className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5"
                              htmlFor="org-code"
                            >
                              {t.auth.orgCodeLabel}
                            </label>
                            <input
                              id="org-code"
                              type="text"
                              readOnly
                              required
                              dir="ltr"
                              value={code}
                              className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-sm font-mono font-bold text-[var(--accent-text)] select-all cursor-default focus:outline-none"
                            />
                            <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                              {dir === 'rtl'
                                ? 'رمز موحّد ثابت يُنشأ تلقائيًا لشركتك ولا يتغير.'
                                : 'Auto-assigned permanent unique code for your company.'}
                            </p>
                          </div>
                          <div>
                            <label
                              className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5"
                              htmlFor="org-phone"
                            >
                              {t.auth.orgPhoneLabel}
                            </label>
                            <input
                              id="org-phone"
                              type="tel"
                              dir="ltr"
                              value={contactPhone}
                              onChange={(e) => setContactPhone(e.target.value)}
                              placeholder="05XXXXXXXX"
                              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3.5 py-2.5 text-sm font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25"
                            />
                          </div>
                        </div>

                        <div className="grid sm:grid-cols-2 gap-3">
                          <div>
                            <label
                              className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5"
                              htmlFor="org-tz"
                            >
                              {t.auth.timezoneLabel}
                            </label>
                            <select
                              id="org-tz"
                              value={timezone}
                              onChange={(e) => setTimezone(e.target.value)}
                              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25"
                            >
                              {TIMEZONES.map((tz) => (
                                <option key={tz.value} value={tz.value}>
                                  {tz.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label
                              className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5"
                              htmlFor="org-ind"
                            >
                              {t.auth.industryLabel}
                            </label>
                            <input
                              id="org-ind"
                              type="text"
                              value={industry}
                              onChange={(e) => setIndustry(e.target.value)}
                              placeholder={t.auth.industryPlaceholder}
                              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25"
                            />
                          </div>
                        </div>

                        {/* Subscription Plan Picker */}
                        <div className="pt-1">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] mb-2">
                            <Package
                              className="h-3.5 w-3.5"
                              style={{ color: 'var(--accent-text)' }}
                            />
                            <span>{t.auth.pickPlan}</span>
                          </div>

                          {plansLoading ? (
                            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 text-xs text-[var(--text-muted)]">
                              {t.auth.loadingPlans}
                            </div>
                          ) : plansError ? (
                            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                              {t.auth.plansError}
                            </div>
                          ) : plans.length === 0 ? (
                            <div
                              className={`rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-3.5 ${
                                isRtl ? 'text-right' : 'text-left'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-[var(--text-primary)]">
                                  {t.auth.noPlansTitle}
                                </span>
                                <Check
                                  className="h-4 w-4 shrink-0"
                                  style={{ color: 'var(--accent-text)' }}
                                />
                              </div>
                              <p className="mt-1 text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t.auth.noPlansDesc}
                              </p>
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {plans.map((plan) => {
                                const selected = selectedPlanId === plan.id;
                                return (
                                  <motion.button
                                    key={plan.id}
                                    type="button"
                                    whileHover={{ y: -2 }}
                                    whileTap={{ scale: 0.98 }}
                                    onClick={() => setSelectedPlanId(plan.id)}
                                    className={`relative rounded-2xl border p-3.5 transition-colors cursor-pointer ${
                                      isRtl ? 'text-right' : 'text-left'
                                    } ${
                                      selected
                                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/70'
                                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                                    }`}
                                  >
                                    {selected && (
                                      <motion.span
                                        layoutId="selected-plan-ring"
                                        transition={SPRING_SNAPPY}
                                        className="absolute inset-0 rounded-2xl border-2 border-[var(--accent)] pointer-events-none"
                                      />
                                    )}
                                    <div className="flex items-start justify-between gap-2">
                                      <span className="text-sm font-bold text-[var(--text-primary)]">
                                        {plan.name}
                                      </span>
                                      {selected && (
                                        <motion.span
                                          initial={{ scale: 0, rotate: -30 }}
                                          animate={{ scale: 1, rotate: 0 }}
                                          transition={SPRING_SNAPPY}
                                          className="inline-flex shrink-0 mt-0.5"
                                        >
                                          <Check
                                            className="h-4 w-4"
                                            style={{ color: 'var(--accent-text)' }}
                                          />
                                        </motion.span>
                                      )}
                                    </div>
                                    <div className="mt-1.5 text-base font-bold text-[var(--accent-text)] tabular-nums">
                                      {plan.priceMonthly}{' '}
                                      <span className="text-[11px] font-normal text-[var(--text-muted)]">
                                        {fmt(t.auth.perDays, {
                                          currency: plan.currency,
                                          days: plan.durationDays,
                                        })}
                                      </span>
                                    </div>
                                    <div className="mt-1 text-[11px] text-[var(--text-secondary)] tabular-nums">
                                      {plan.maxEmployees >= 100000
                                        ? t.auth.unlimitedEmployees
                                        : fmt(t.auth.upToEmployees, {
                                            n: formatEmployeeLimit(plan.maxEmployees),
                                          })}{' '}
                                      ·{' '}
                                      {plan.maxDevices >= 5000
                                        ? t.auth.unlimitedDevices
                                        : fmt(t.auth.devicesLabel, {
                                            n: formatDeviceLimit(plan.maxDevices),
                                          })}
                                    </div>
                                  </motion.button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <motion.button
                          type="submit"
                          disabled={submitting || signingIn}
                          whileHover={{ y: -1 }}
                          whileTap={{ scale: 0.98 }}
                          className="w-full h-12 inline-flex items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors shadow-[0_10px_24px_-8px_rgba(109,93,252,0.5)] disabled:opacity-60 cursor-pointer"
                        >
                          <Building2 className="h-4 w-4" />
                          {submitting || signingIn
                            ? t.auth.submitSending
                            : mode === 'sign_in'
                              ? t.auth.submitLinkGoogle
                              : t.auth.submitRequest}
                        </motion.button>

                        {mode === 'sign_in' && (
                          <div className="text-center pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab('login');
                                setError('');
                              }}
                              className="text-xs font-semibold hover:underline cursor-pointer"
                              style={{ color: 'var(--accent-text)' }}
                            >
                              {t.auth.alreadyHaveAccount}
                            </button>
                          </div>
                        )}

                        <p className="text-[11px] text-[var(--text-muted)] text-center leading-relaxed">
                          {t.auth.registerNote}
                        </p>
                      </motion.form>
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="mt-6 flex flex-col items-center gap-2 text-center">
              <p className="text-[11px] text-[var(--text-muted)]">
                {t.brandTagline}
              </p>
              {onOpenAdminPortal && (
                <button
                  type="button"
                  onClick={onOpenAdminPortal}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{dir === 'rtl' ? 'دخول الإدارة' : 'Admin Portal'}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Desktop Visual Column — animated frosted glass ribbon wave */}
        <div
          className={`hidden lg:flex lg:col-span-6 relative overflow-hidden items-end bg-[var(--bg-canvas)] border-[var(--border-hairline)] ${
            isRtl ? 'border-r' : 'border-l'
          }`}
        >
          {!imageError ? (
            <AnimatePresence mode="sync" initial={false}>
              <motion.img
                key={isDark ? 'dark' : 'light'}
                src={isDark ? heroWaveDark : heroWaveLight}
                alt={t.brand}
                referrerPolicy="no-referrer"
                onError={() => setImageError(true)}
                initial={{ scale: 1.06, opacity: 0 }}
                animate={{
                  scale: [1.02, 1.075, 1.02],
                  y: [0, -10, 0],
                  x: [0, 8, 0],
                  opacity: 1,
                }}
                exit={{ opacity: 0 }}
                transition={{
                  opacity: { duration: 0.45, ease: 'easeOut' },
                  scale: { duration: 14, repeat: Infinity, ease: 'easeInOut' },
                  y: { duration: 12, repeat: Infinity, ease: 'easeInOut' },
                  x: { duration: 16, repeat: Infinity, ease: 'easeInOut' },
                }}
                className="absolute inset-0 h-full w-full object-cover will-change-transform"
              />
            </AnimatePresence>
          ) : (
            <div
              className="absolute inset-0"
              style={{
                background: isDark
                  ? 'linear-gradient(135deg, #0c0e16, #1b1f30)'
                  : 'linear-gradient(135deg, #f4f5fa, #e7e4fc)',
              }}
            />
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background: isDark
                ? 'linear-gradient(to top, rgba(12,14,22,0.92) 0%, rgba(12,14,22,0.35) 55%, transparent 100%)'
                : 'linear-gradient(to top, rgba(244,245,250,0.95) 0%, rgba(244,245,250,0.3) 55%, transparent 100%)',
            }}
          />
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 p-12 max-w-lg"
          >
            <h2
              className="text-2xl font-bold leading-snug text-[var(--text-primary)]"
              style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
            >
              {t.auth.visualHeading}
            </h2>
            <p className="mt-3 text-sm text-[var(--text-secondary)] leading-relaxed">
              {t.auth.visualDesc}
            </p>
          </motion.div>
        </div>

        {/* Biometric Face ID Scan HUD Overlay matching video frames 00:01–00:06 */}
        <BiometricUnlockOverlay phase={bioPhase} onCancel={handleCancelBio} />
      </div>
    </MotionConfig>
  );
};
