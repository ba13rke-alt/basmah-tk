import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  Check,
  Fingerprint,
  Globe,
  LogOut,
  Moon,
  ScanFace,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { BiometricUnlockOverlay, type BiometricPhase } from './BiometricUnlockOverlay';
import { useAppearance, useI18n } from '../lib/appearance';
import { LANGUAGE_OPTIONS } from '../lib/i18n';
import { verifyDeviceBiometric, type BiometricLockConfig } from '../lib/biometricLock';

interface AppLockScreenProps {
  config: BiometricLockConfig;
  displayName: string;
  email: string;
  orgName?: string;
  onUnlocked: () => void;
  onSwitchAccount: () => Promise<void>;
}

const SPRING_SOFT = { type: 'spring' as const, stiffness: 360, damping: 30 };

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'B';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function getFirstName(name: string, email: string): string {
  const trimmed = name.trim();
  if (trimmed) return trimmed.split(/\s+/)[0];
  return email.split('@')[0] || '';
}

function maskEmail(email: string): string {
  const parts = email.split('@');
  if (parts.length !== 2) return email;
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0] || ''}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

export const AppLockScreen: React.FC<AppLockScreenProps> = ({
  config,
  displayName,
  email,
  orgName,
  onUnlocked,
  onSwitchAccount,
}) => {
  const { active: appearance, toggleThemeQuick } = useAppearance();
  const { lang, dir, meta, t, fmt, setLanguageQuick } = useI18n();
  const isRtl = dir === 'rtl';
  const isDark = appearance.theme === 'dark';

  const [bioPhase, setBioPhase] = useState<BiometricPhase>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);
  const cancelledRef = useRef(false);

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  useEffect(() => {
    return () => clearTimers();
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleUnlock = async () => {
    if (verifying || bioPhase !== 'idle') return;
    setStatusMessage('');
    setVerifying(true);
    cancelledRef.current = false;
    clearTimers();

    setBioPhase('scanning');

    try {
      if (config.hasHardwareAuth && config.credentialId) {
        // Trigger real device WebAuthn prompt (Face ID / Touch ID / Android Biometric)
        const result = await verifyDeviceBiometric(config);
        if (cancelledRef.current) return;

        if (!result.ok) {
          setBioPhase('idle');
          setVerifying(false);
          if (result.cancelled) {
            setStatusMessage(t.settings.bioCancelled);
          }
          return;
        }

        setBioPhase('processing');
        const t1 = window.setTimeout(() => {
          if (cancelledRef.current) return;
          setBioPhase('unlocked');
        }, 420);
        const t2 = window.setTimeout(() => {
          if (cancelledRef.current) return;
          setBioPhase('wave');
        }, 980);
        timersRef.current = [t1, t2];
      } else {
        // Assistant mode (desktop / preview iframe without hardware biometrics)
        const t1 = window.setTimeout(() => {
          if (cancelledRef.current) return;
          setBioPhase('processing');
        }, 950);
        const t2 = window.setTimeout(() => {
          if (cancelledRef.current) return;
          setBioPhase('unlocked');
        }, 1480);
        const t3 = window.setTimeout(() => {
          if (cancelledRef.current) return;
          setBioPhase('wave');
        }, 2020);
        timersRef.current = [t1, t2, t3];
      }
    } catch {
      if (!cancelledRef.current) {
        setBioPhase('idle');
        setVerifying(false);
        setStatusMessage(t.settings.bioCancelled);
      }
    }
  };

  const handleCancel = () => {
    cancelledRef.current = true;
    clearTimers();
    setBioPhase('idle');
    setVerifying(false);
    setStatusMessage(t.settings.bioCancelled);
  };

  const handleWaveComplete = () => {
    clearTimers();
    setBioPhase('idle');
    setVerifying(false);
    onUnlocked();
  };

  const firstName = getFirstName(displayName, email);

  return (
    <MotionConfig reducedMotion="user">
      <div
        dir={dir}
        className="min-h-screen bg-[var(--bg-surface)] flex flex-col overflow-x-clip"
      >
        {/* Curved Deep Indigo Header matching AuthOnboarding */}
        <div className="relative overflow-hidden bg-gradient-to-br from-[#0B1230] via-[#1B2256] to-[#3B2F8F] px-6 pt-5 pb-20 sm:px-10 sm:pt-7 sm:pb-24 text-white">
          <motion.div
            aria-hidden="true"
            animate={{ x: [0, 16, 0], y: [0, -8, 0], scale: [1, 1.08, 1] }}
            transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute -top-12 -right-12 h-48 w-48 rounded-full bg-[#6D5DFC]/35 blur-3xl"
          />
          <motion.div
            aria-hidden="true"
            animate={{ x: [0, -14, 0], y: [0, 10, 0], scale: [1, 1.12, 1] }}
            transition={{ duration: 13, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute bottom-0 -left-10 h-44 w-44 rounded-full bg-[#38BDF8]/25 blur-3xl"
          />

          {/* Top bar */}
          <div className="relative z-20 flex items-center justify-between gap-3 max-w-lg mx-auto">
            <BrandLogo variant="light" size="md" />

            <div className="flex items-center gap-2 shrink-0">
              <div className="relative" ref={langMenuRef}>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => setLangMenuOpen((v) => !v)}
                  aria-expanded={langMenuOpen}
                  aria-haspopup="listbox"
                  className="h-9 px-2.5 rounded-full border border-white/20 bg-white/10 backdrop-blur-md text-white hover:bg-white/18 inline-flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer"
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
                className="h-9 w-9 rounded-full border border-white/20 bg-white/10 backdrop-blur-md text-white hover:bg-white/18 flex items-center justify-center transition-colors cursor-pointer"
              >
                {isDark ? (
                  <Sun className="h-4 w-4 text-amber-300" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </motion.button>
            </div>
          </div>

          {/* User Avatar & Greeting */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING_SOFT}
            className="relative z-10 mt-10 max-w-lg mx-auto text-center"
          >
            <div className="mx-auto h-20 w-20 rounded-full p-[3px] bg-gradient-to-tr from-[#6D5DFC] via-[#A78BFA] to-[#38BDF8] shadow-[0_10px_32px_rgba(56,189,248,0.35)]">
              <div className="h-full w-full rounded-full bg-[#0F1736] flex items-center justify-center text-2xl font-bold text-white">
                {getInitials(displayName || email)}
              </div>
            </div>

            <h1
              className="mt-4 text-2xl sm:text-3xl font-bold tracking-tight text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {fmt(t.dashboard.welcome, { name: firstName })}
            </h1>

            <p className="mt-1.5 text-xs text-indigo-100/80 font-mono" dir="ltr">
              {maskEmail(email)}
            </p>
            {orgName && (
              <p className="mt-1 text-xs font-medium text-indigo-200/90">{orgName}</p>
            )}
          </motion.div>

          {/* Curved Wave Divider */}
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

        {/* Clean Overlapping Unlock Sheet */}
        <div className="relative z-10 flex-1 flex flex-col justify-between px-6 pt-6 pb-8 sm:px-10 bg-[var(--bg-surface)]">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...SPRING_SOFT, delay: 0.06 }}
            className="max-w-sm w-full mx-auto flex flex-col items-center text-center"
          >
            {/* Status chip */}
            <div
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold mb-6 border ${
                config.hasHardwareAuth
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                  : 'bg-[var(--accent-soft)] border-[var(--accent)]/25 text-[var(--accent-text)]'
              }`}
            >
              {config.hasHardwareAuth ? (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Fingerprint className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {config.hasHardwareAuth
                  ? t.settings.bioHardwareActive
                  : t.settings.bioAssistantActive}
              </span>
            </div>

            {/* Tap target biometric orb */}
            <motion.button
              type="button"
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.94 }}
              onClick={handleUnlock}
              disabled={verifying}
              aria-label={t.settings.bioUnlockBtn}
              className="relative h-24 w-24 rounded-full flex items-center justify-center bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 shadow-[0_14px_34px_-12px_rgba(109,93,252,0.45)] cursor-pointer disabled:opacity-60 mb-6"
            >
              <motion.span
                aria-hidden="true"
                animate={{ scale: [1, 1.18, 1], opacity: [0.35, 0, 0.35] }}
                transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute inset-0 rounded-full border-2 border-[var(--accent)]/40"
              />
              <ScanFace className="h-11 w-11 stroke-[1.75]" />
            </motion.button>

            <h2
              className="text-lg font-bold text-[var(--text-primary)]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {t.settings.bioTitle}
            </h2>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              {t.settings.bioQuickReady}
            </p>

            {/* Primary Unlock Button */}
            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.98 }}
              onClick={handleUnlock}
              disabled={verifying}
              className="mt-6 w-full h-12 inline-flex items-center justify-center gap-2.5 px-6 rounded-2xl bg-[var(--accent)] text-white text-sm font-semibold hover:bg-[var(--accent-hover)] transition-colors shadow-[0_10px_24px_-8px_rgba(109,93,252,0.55)] disabled:opacity-60 cursor-pointer"
            >
              <ScanFace className="h-5 w-5 shrink-0" />
              {t.settings.bioUnlockBtn}
            </motion.button>

            {/* Cancelled / feedback message */}
            <AnimatePresence>
              {statusMessage && (
                <motion.p
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  className="mt-3 text-xs font-medium text-amber-600 dark:text-amber-400"
                >
                  {statusMessage}
                </motion.p>
              )}
            </AnimatePresence>

            {/* Switch account / sign out link */}
            <button
              type="button"
              onClick={() => void onSwitchAccount()}
              className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              {t.settings.bioSwitchAccount}
            </button>
          </motion.div>

          <p className="mt-8 text-[11px] text-[var(--text-muted)] text-center">
            {t.brandTagline}
          </p>
        </div>

        {/* Full Scanning -> Processing -> Unlocked -> Liquid Wave Reveal */}
        <BiometricUnlockOverlay
          phase={bioPhase}
          onCancel={handleCancel}
          onWaveComplete={handleWaveComplete}
        />
      </div>
    </MotionConfig>
  );
};
