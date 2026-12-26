import React, { useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  Bell,
  BellOff,
  Check,
  ChevronLeft,
  ChevronRight,
  Globe,
  Lock,
  LogOut,
  Moon,
  Palette,
  ScanFace,
  Shield,
  ShieldCheck,
  Sun,
  Volume2,
} from 'lucide-react';
import {
  ACCENT_OPTIONS,
  TEXT_SIZE_OPTIONS,
  UI_STYLE_OPTIONS,
  useAppearance,
  useI18n,
  type AppearanceSettings,
} from '../lib/appearance';
import { LANGUAGE_OPTIONS, getLanguageMeta } from '../lib/i18n';
import {
  clearBiometricLockConfig,
  enrollDeviceBiometric,
  loadBiometricLockConfig,
  saveBiometricLockConfig,
  type BiometricLockConfig,
} from '../lib/biometricLock';
import { formatDeviceLimit, formatEmployeeLimit, type Organization, type UserProfile } from '../types/models';

type SettingsSection = 'hub' | 'appearance' | 'language' | 'security' | 'notifications' | 'account';

interface SettingsViewProps {
  org: Organization;
  profile: UserProfile;
  userUid: string;
  userEmail: string;
  employeeCount: number;
  deviceCount: number;
  shiftCount: number;
  onToggleBrowserNotifications: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onLockNow?: () => void;
  onBiometricConfigChange?: (config: BiometricLockConfig | null) => void;
}

const SPRING_PANEL = { type: 'spring' as const, stiffness: 360, damping: 32, mass: 0.9 };
const SPRING_SNAP = { type: 'spring' as const, stiffness: 460, damping: 32 };

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'B';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0]}${parts[1][0]}`;
}

const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: () => void;
  ariaLabel: string;
  isRtl: boolean;
}> = ({ checked, onChange, ariaLabel, isRtl }) => {
  const xOffset = checked ? (isRtl ? -22 : 22) : isRtl ? -2 : 2;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={onChange}
      className="relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer"
      style={{
        backgroundColor: checked ? 'var(--accent)' : 'var(--bg-subtle)',
        border: '1px solid var(--border-strong)',
      }}
    >
      <motion.span
        animate={{ x: xOffset }}
        transition={SPRING_SNAP}
        className="inline-block h-5 w-5 rounded-full bg-white shadow"
      />
    </button>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  org,
  profile,
  userUid,
  userEmail,
  employeeCount,
  deviceCount,
  shiftCount,
  onToggleBrowserNotifications,
  onSignOut,
  onLockNow,
  onBiometricConfigChange,
}) => {
  const { saved, active, previewSettings, commitSettings, discardPreview } = useAppearance();
  const { dir, t, fmt } = useI18n();
  const isRtl = dir === 'rtl';
  const [section, setSection] = useState<SettingsSection>('hub');
  const [justSaved, setJustSaved] = useState(false);

  const [bioConfig, setBioConfig] = useState<BiometricLockConfig | null>(() =>
    loadBiometricLockConfig(userUid),
  );
  const [bioBusy, setBioBusy] = useState(false);
  const [bioFeedback, setBioFeedback] = useState<{
    kind: 'success' | 'warning';
    text: string;
  } | null>(null);

  const ForwardChevron = isRtl ? ChevronLeft : ChevronRight;
  const BackChevron = isRtl ? ChevronRight : ChevronLeft;

  const handleToggleBiometric = async () => {
    if (bioBusy) return;
    setBioFeedback(null);

    if (bioConfig?.enabled) {
      clearBiometricLockConfig();
      setBioConfig(null);
      onBiometricConfigChange?.(null);
      setBioFeedback({ kind: 'success', text: t.settings.bioDisabled });
      return;
    }

    setBioBusy(true);
    try {
      const result = await enrollDeviceBiometric({
        userUid,
        userEmail,
        displayName: profile.displayName,
        lockOnBackground: true,
      });
      if (!result.ok || !result.config) {
        setBioFeedback({ kind: 'warning', text: t.settings.bioCancelled });
        return;
      }
      setBioConfig(result.config);
      onBiometricConfigChange?.(result.config);
      setBioFeedback({
        kind: 'success',
        text:
          result.mode === 'webauthn'
            ? t.settings.bioEnrolledHardware
            : t.settings.bioEnrolledAssistant,
      });
    } finally {
      setBioBusy(false);
    }
  };

  const handleToggleLockOnBackground = () => {
    if (!bioConfig) return;
    const next: BiometricLockConfig = {
      ...bioConfig,
      lockOnBackground: !bioConfig.lockOnBackground,
      updatedAt: Date.now(),
    };
    saveBiometricLockConfig(next);
    setBioConfig(next);
    onBiometricConfigChange?.(next);
  };

  const handleDisableBiometric = () => {
    clearBiometricLockConfig();
    setBioConfig(null);
    onBiometricConfigChange?.(null);
    setBioFeedback({ kind: 'success', text: t.settings.bioDisabled });
  };

  const changeCount = useMemo(() => {
    let count = 0;
    const keys: Array<keyof AppearanceSettings> = [
      'theme',
      'accent',
      'textSize',
      'uiStyle',
      'language',
      'alertAttendance',
      'alertLate',
      'alertDeviceOffline',
      'alertSound',
    ];
    for (const k of keys) {
      if (active[k] !== saved[k]) count += 1;
    }
    return count;
  }, [active, saved]);

  const updateField = <K extends keyof AppearanceSettings>(
    key: K,
    value: AppearanceSettings[K],
  ) => {
    setJustSaved(false);
    previewSettings({ ...active, [key]: value });
  };

  const handleSave = () => {
    commitSettings(active);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2600);
  };

  const activeAccentLabel = t.accentLabels[active.accent];
  const activeStyleLabel = t.uiStyleLabels[active.uiStyle];
  const activeSizeLabel = t.textSizeLabels[active.textSize];
  const activeLangMeta = getLanguageMeta(active.language);

  const slideOffset = isRtl ? -22 : 22;

  const headerBack = section !== 'hub' && (
    <motion.button
      type="button"
      whileTap={{ scale: 0.96 }}
      onClick={() => setSection('hub')}
      className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] mb-4 cursor-pointer"
    >
      <BackChevron className="h-4 w-4" />
      {t.settings.backToSettings}
    </motion.button>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="max-w-2xl mx-auto pb-24 overflow-x-clip">
        {headerBack}

        <AnimatePresence mode="wait" initial={false}>
          {section === 'hub' && (
            <motion.div
              key="settings-hub"
              initial={{ opacity: 0, x: -slideOffset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: slideOffset }}
              transition={SPRING_PANEL}
              className="space-y-6"
            >
              {/* Profile Summary Card */}
              <div className="app-card p-6 text-center">
                <div
                  className="mx-auto h-20 w-20 rounded-full flex items-center justify-center text-2xl font-bold text-white"
                  style={{
                    background: 'linear-gradient(135deg, var(--accent), var(--accent-hover))',
                  }}
                >
                  {getInitials(profile.displayName)}
                </div>
                <h1
                  className="mt-4 text-2xl font-bold text-[var(--text-primary)]"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {profile.displayName}
                </h1>
                <p className="mt-0.5 text-xs text-[var(--text-muted)] font-mono" dir="ltr">
                  {profile.email}
                </p>

                <div
                  className={`mt-6 pt-5 border-t border-[var(--border-hairline)] grid grid-cols-3 divide-x divide-[var(--border-hairline)] ${
                    isRtl ? 'divide-x-reverse' : ''
                  }`}
                >
                  <div className="px-2">
                    <div className="text-xl font-bold text-[var(--text-primary)] tabular-nums">
                      {employeeCount}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {t.settings.employeeUnit}
                    </div>
                  </div>
                  <div className="px-2">
                    <div className="text-xl font-bold text-[var(--text-primary)] tabular-nums">
                      {deviceCount}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {t.settings.deviceUnit}
                    </div>
                  </div>
                  <div className="px-2">
                    <div className="text-xl font-bold text-[var(--text-primary)] tabular-nums">
                      {shiftCount}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {t.settings.shiftUnit}
                    </div>
                  </div>
                </div>
              </div>

              {/* Dark Mode Featured Toggle Card */}
              <div className="app-card p-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className="h-11 w-11 app-radius-btn flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  >
                    {active.theme === 'dark' ? (
                      <Moon className="h-5 w-5" />
                    ) : (
                      <Sun className="h-5 w-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[var(--text-primary)]">
                      {active.theme === 'dark' ? t.themeDark : t.themeLight}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5">
                      {active.theme === 'dark' ? t.themeDarkDesc : t.themeLightDesc}
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={active.theme === 'dark'}
                  onChange={() => updateField('theme', active.theme === 'dark' ? 'light' : 'dark')}
                  ariaLabel={t.themeDark}
                  isRtl={isRtl}
                />
              </div>

              {/* Personalization Group (Appearance + Language matching video frame 00:03) */}
              <div className="space-y-2">
                <h2 className="text-xs font-semibold text-[var(--text-muted)] px-2">
                  {t.settings.personalization}
                </h2>
                <div className="app-card divide-y divide-[var(--border-hairline)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setSection('appearance')}
                    className={`w-full px-5 py-4 flex items-center justify-between gap-3 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className="h-10 w-10 app-radius-btn flex items-center justify-center shrink-0"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        <Palette className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          {t.settings.appearanceTitle}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] truncate">
                          {activeAccentLabel} · {activeSizeLabel} · {activeStyleLabel}
                        </div>
                      </div>
                    </div>
                    <ForwardChevron className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setSection('language')}
                    className={`w-full px-5 py-4 flex items-center justify-between gap-3 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className="h-10 w-10 app-radius-btn flex items-center justify-center shrink-0"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        <Globe className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          {t.settings.languageTitle}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] truncate">
                          {activeLangMeta.nativeName}
                        </div>
                      </div>
                    </div>
                    <ForwardChevron className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                  </button>
                </div>
              </div>

              {/* Alerts Group */}
              <div className="space-y-2">
                <h2 className="text-xs font-semibold text-[var(--text-muted)] px-2">
                  {t.settings.alertsGroup}
                </h2>
                <div className="app-card divide-y divide-[var(--border-hairline)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setSection('notifications')}
                    className={`w-full px-5 py-4 flex items-center justify-between gap-3 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className="h-10 w-10 app-radius-btn flex items-center justify-center shrink-0"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        {profile.notificationsEnabled ? (
                          <Bell className="h-5 w-5" />
                        ) : (
                          <BellOff className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          {t.settings.notificationsTitle}
                        </div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {profile.notificationsEnabled
                            ? t.settings.notificationsOn
                            : t.settings.notificationsOff}
                        </div>
                      </div>
                    </div>
                    <ForwardChevron className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                  </button>
                </div>
              </div>

              {/* Account & Organization Group */}
              <div className="space-y-2">
                <h2 className="text-xs font-semibold text-[var(--text-muted)] px-2">
                  {t.settings.accountGroup}
                </h2>
                <div className="app-card divide-y divide-[var(--border-hairline)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      setBioFeedback(null);
                      setSection('security');
                    }}
                    className={`w-full px-5 py-4 flex items-center justify-between gap-3 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className="h-10 w-10 app-radius-btn flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: bioConfig?.enabled
                            ? 'rgba(16,185,129,0.14)'
                            : 'var(--accent-soft)',
                          color: bioConfig?.enabled ? '#10b981' : 'var(--accent-text)',
                        }}
                      >
                        <ScanFace className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          {t.settings.bioTitle}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] truncate">
                          {bioConfig?.enabled
                            ? bioConfig.hasHardwareAuth
                              ? t.settings.bioHardwareActive
                              : t.settings.bioAssistantActive
                            : t.settings.bioSubtitle}
                        </div>
                      </div>
                    </div>
                    <ForwardChevron className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setSection('account')}
                    className={`w-full px-5 py-4 flex items-center justify-between gap-3 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className="h-10 w-10 app-radius-btn flex items-center justify-center shrink-0"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        <Shield className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          {t.settings.subscriptionTitle}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] truncate">
                          {org.name} · {t.subStatus[org.subscriptionStatus]}
                        </div>
                      </div>
                    </div>
                    <ForwardChevron className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={onSignOut}
                    className={`w-full px-5 py-4 flex items-center justify-between gap-3 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="h-10 w-10 app-radius-btn flex items-center justify-center shrink-0 bg-rose-500/10 text-rose-600 dark:text-rose-400">
                        <LogOut className="h-5 w-5" />
                      </div>
                      <span className="text-sm font-semibold text-rose-600 dark:text-rose-400">
                        {t.signOut}
                      </span>
                    </div>
                  </button>
                </div>
              </div>

              <AnimatePresence>
                {justSaved && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="text-center text-xs font-medium text-emerald-600 dark:text-emerald-400"
                  >
                    {t.settings.savedToast}
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {section === 'language' && (
            <motion.div
              key="settings-language"
              initial={{ opacity: 0, x: slideOffset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -slideOffset }}
              transition={SPRING_PANEL}
              className="space-y-6"
            >
              <div>
                <h1
                  className="text-2xl font-bold text-[var(--text-primary)]"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {t.settings.languageTitle}
                </h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {t.settings.languageHeroSubtitle}
                </p>
              </div>

              {/* Greeting Hero Card matching video frames 00:11–00:12 */}
              <div className="app-card px-6 py-9 text-center overflow-hidden">
                <div className="h-14 flex items-center justify-center">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeLangMeta.code}
                      initial={{ opacity: 0, y: 12, scale: 0.94 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -12, scale: 0.94 }}
                      transition={SPRING_SNAP}
                      className="text-4xl font-bold tracking-tight"
                      style={{
                        color: 'var(--accent-text)',
                        fontFamily: 'var(--font-display)',
                      }}
                    >
                      {activeLangMeta.greeting}
                    </motion.div>
                  </AnimatePresence>
                </div>
                <p className="mt-2 text-xs text-[var(--text-muted)]">
                  {t.settings.langPreviewHint}
                </p>
              </div>

              {/* Language List matching video frames 00:11–00:12 */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-semibold text-[var(--text-muted)] px-2">
                  {t.settings.allLanguages}
                </h2>
                <div className="app-card divide-y divide-[var(--border-hairline)] overflow-hidden">
                  {LANGUAGE_OPTIONS.map((opt) => {
                    const selected = active.language === opt.code;
                    return (
                      <motion.button
                        key={opt.code}
                        type="button"
                        whileTap={{ scale: 0.99 }}
                        onClick={() => updateField('language', opt.code)}
                        className={`w-full px-5 py-4 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-soft)]/55'
                            : 'hover:bg-[var(--bg-surface-hover)]'
                        } ${isRtl ? 'text-right' : 'text-left'}`}
                      >
                        <div className="min-w-0">
                          <div
                            className="text-sm font-semibold text-[var(--text-primary)]"
                            dir={opt.dir}
                          >
                            {opt.nativeName}
                          </div>
                          <div className="text-xs text-[var(--text-muted)] mt-0.5 flex items-center gap-2">
                            <span>{opt.englishName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="uppercase font-mono text-[10px]">{opt.dir}</span>
                          </div>
                        </div>

                        <div className="shrink-0 flex items-center justify-center h-6 w-6">
                          <AnimatePresence mode="wait">
                            {selected ? (
                              <motion.span
                                key="check"
                                initial={{ scale: 0, rotate: -35 }}
                                animate={{ scale: 1, rotate: 0 }}
                                exit={{ scale: 0 }}
                                transition={SPRING_SNAP}
                                className="h-6 w-6 rounded-full flex items-center justify-center text-white"
                                style={{ backgroundColor: 'var(--accent)' }}
                              >
                                <Check className="h-3.5 w-3.5 stroke-[2.8]" />
                              </motion.span>
                            ) : (
                              <span
                                key="empty"
                                className="h-5 w-5 rounded-full border border-[var(--border-strong)]"
                              />
                            )}
                          </AnimatePresence>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {section === 'appearance' && (
            <motion.div
              key="settings-appearance"
              initial={{ opacity: 0, x: slideOffset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -slideOffset }}
              transition={SPRING_PANEL}
              className="space-y-6"
            >
              <div>
                <h1
                  className="text-2xl font-bold text-[var(--text-primary)]"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {t.settings.appearanceTitle}
                </h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {t.settings.appearanceSubtitle}
                </p>
              </div>

              {/* Live Preview Card */}
              <div className="app-card p-5 space-y-3">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {t.settings.livePreview}
                </div>
                <div className="app-subtle p-3.5 text-sm text-[var(--text-primary)] max-w-[85%]">
                  {t.settings.previewBubble}
                </div>
                <div className="flex justify-end">
                  <div
                    className="px-4 py-2 text-xs font-semibold text-white app-radius-btn"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    {t.settings.previewBtn}
                  </div>
                </div>
              </div>

              {/* Dark Mode Row */}
              <div className="app-card p-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {active.theme === 'dark' ? (
                    <Moon className="h-5 w-5" style={{ color: 'var(--accent-text)' }} />
                  ) : (
                    <Sun className="h-5 w-5" style={{ color: 'var(--accent-text)' }} />
                  )}
                  <div>
                    <div className="text-sm font-bold text-[var(--text-primary)]">
                      {t.themeDark}
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">{t.themeDarkShort}</div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={active.theme === 'dark'}
                  onChange={() => updateField('theme', active.theme === 'dark' ? 'light' : 'dark')}
                  ariaLabel={t.themeDark}
                  isRtl={isRtl}
                />
              </div>

              {/* Theme Color Swatches */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">
                    {t.settings.themeColor}
                  </span>
                  <span className="text-xs font-semibold" style={{ color: 'var(--accent-text)' }}>
                    {activeAccentLabel}
                  </span>
                </div>
                <div className="app-card p-5 flex items-center justify-between gap-2 flex-wrap">
                  {ACCENT_OPTIONS.map((opt) => {
                    const selected = active.accent === opt.id;
                    return (
                      <motion.button
                        key={opt.id}
                        type="button"
                        whileTap={{ scale: 0.9 }}
                        onClick={() => updateField('accent', opt.id)}
                        title={t.accentLabels[opt.id]}
                        aria-label={t.accentLabels[opt.id]}
                        className={`h-11 w-11 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                          selected
                            ? 'scale-110 ring-2 ring-offset-2 ring-offset-[var(--bg-surface)]'
                            : 'hover:scale-105'
                        }`}
                        style={{
                          backgroundColor: opt.swatch,
                          ...(selected ? { outlineColor: opt.swatch } : {}),
                        }}
                      >
                        {selected && <Check className="h-5 w-5 text-white stroke-[2.5]" />}
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* Text Size */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">
                    {t.settings.textSize}
                  </span>
                  <span className="text-xs font-semibold" style={{ color: 'var(--accent-text)' }}>
                    {activeSizeLabel}
                  </span>
                </div>
                <div className="app-card p-2 grid grid-cols-4 gap-2">
                  {TEXT_SIZE_OPTIONS.map((opt) => {
                    const selected = active.textSize === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateField('textSize', opt.id)}
                        className={`py-3.5 app-radius-btn font-bold transition-colors cursor-pointer ${opt.sampleClass} ${
                          selected
                            ? 'text-white'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                        style={selected ? { backgroundColor: 'var(--accent)' } : undefined}
                      >
                        Aa
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* UI Corner Style */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">
                    {t.settings.uiStyle}
                  </span>
                  <span className="text-xs font-semibold" style={{ color: 'var(--accent-text)' }}>
                    {activeStyleLabel}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {UI_STYLE_OPTIONS.map((opt) => {
                    const selected = active.uiStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateField('uiStyle', opt.id)}
                        className={`p-4 border transition-colors text-center cursor-pointer bg-[var(--bg-surface)] ${
                          selected
                            ? 'border-[var(--accent)]'
                            : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                        }`}
                        style={{
                          borderRadius: opt.radiusPx,
                          ...(selected ? { backgroundColor: 'var(--accent-soft)' } : {}),
                        }}
                      >
                        <div
                          className="mx-auto mb-2.5 h-8 w-14 border-2"
                          style={{
                            borderRadius: opt.radiusPx,
                            borderColor: selected ? 'var(--accent)' : 'var(--border-strong)',
                          }}
                        />
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {t.uiStyleLabels[opt.id]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {section === 'security' && (
            <motion.div
              key="settings-security"
              initial={{ opacity: 0, x: slideOffset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -slideOffset }}
              transition={SPRING_PANEL}
              className="space-y-6"
            >
              <div>
                <h1
                  className="text-2xl font-bold text-[var(--text-primary)]"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {t.settings.bioTitle}
                </h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {t.settings.bioSubtitle}
                </p>
              </div>

              {/* Hero Enable/Disable Biometric Toggle Card */}
              <div className="app-card p-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className="h-11 w-11 app-radius-btn flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: bioConfig?.enabled
                        ? 'rgba(16,185,129,0.14)'
                        : 'var(--accent-soft)',
                      color: bioConfig?.enabled ? '#10b981' : 'var(--accent-text)',
                    }}
                  >
                    <ScanFace className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[var(--text-primary)]">
                      {t.settings.bioEnableLabel}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                      {t.settings.bioEnableDesc}
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={Boolean(bioConfig?.enabled)}
                  onChange={() => void handleToggleBiometric()}
                  ariaLabel={t.settings.bioEnableLabel}
                  isRtl={isRtl}
                />
              </div>

              {/* Inline feedback toast */}
              <AnimatePresence>
                {bioFeedback && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className={`rounded-2xl border px-4 py-3 text-xs font-medium leading-relaxed ${
                      bioFeedback.kind === 'success'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {bioFeedback.text}
                  </motion.div>
                )}
              </AnimatePresence>

              {bioConfig?.enabled && (
                <div className="space-y-4">
                  {/* Hardware vs Assistant status badge */}
                  <div
                    className={`app-card p-4 flex items-center gap-3 border ${
                      bioConfig.hasHardwareAuth
                        ? 'border-emerald-500/25 bg-emerald-500/5'
                        : 'border-[var(--accent)]/25 bg-[var(--accent-soft)]/35'
                    }`}
                  >
                    <ShieldCheck
                      className={`h-5 w-5 shrink-0 ${
                        bioConfig.hasHardwareAuth
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-[var(--accent-text)]'
                      }`}
                    />
                    <span className="text-xs font-semibold text-[var(--text-primary)] leading-relaxed">
                      {bioConfig.hasHardwareAuth
                        ? t.settings.bioHardwareActive
                        : t.settings.bioAssistantActive}
                    </span>
                  </div>

                  {/* Auto-lock in background toggle */}
                  <div className="app-card px-5 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {t.settings.bioBackgroundLabel}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                        {t.settings.bioBackgroundDesc}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={bioConfig.lockOnBackground}
                      onChange={handleToggleLockOnBackground}
                      ariaLabel={t.settings.bioBackgroundLabel}
                      isRtl={isRtl}
                    />
                  </div>

                  {/* Actions: Test lock now + Disable */}
                  <div className="grid sm:grid-cols-2 gap-3">
                    {onLockNow && (
                      <button
                        type="button"
                        onClick={onLockNow}
                        className="h-11 px-4 rounded-2xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <Lock className="h-4 w-4" />
                        {t.settings.bioLockNow}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleDisableBiometric}
                      className="h-11 px-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <LogOut className="h-4 w-4" />
                      {t.settings.bioReset}
                    </button>
                  </div>
                </div>
              )}

              <p className="text-xs text-[var(--text-muted)] leading-relaxed px-1">
                {t.settings.bioHintFirstLogin}
              </p>
            </motion.div>
          )}

          {section === 'notifications' && (
            <motion.div
              key="settings-notifications"
              initial={{ opacity: 0, x: slideOffset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -slideOffset }}
              transition={SPRING_PANEL}
              className="space-y-6"
            >
              <div>
                <h1
                  className="text-2xl font-bold text-[var(--text-primary)]"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {t.settings.notificationsTitle}
                </h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {t.settings.notificationsSubtitle}
                </p>
              </div>

              <div className="app-card p-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className="h-10 w-10 app-radius-btn flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  >
                    {profile.notificationsEnabled ? (
                      <Bell className="h-5 w-5" />
                    ) : (
                      <BellOff className="h-5 w-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[var(--text-primary)]">
                      {t.settings.browserNotifications}
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      {profile.notificationsEnabled
                        ? t.settings.browserNotificationsOn
                        : t.settings.browserNotificationsOff}
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={profile.notificationsEnabled}
                  onChange={onToggleBrowserNotifications}
                  ariaLabel={t.settings.browserNotifications}
                  isRtl={isRtl}
                />
              </div>

              <div className="space-y-2">
                <h2 className="text-xs font-semibold text-[var(--text-muted)] px-2">
                  {t.settings.systemAlerts}
                </h2>
                <div className="app-card divide-y divide-[var(--border-hairline)]">
                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {t.settings.alertAttendanceTitle}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {t.settings.alertAttendanceDesc}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={active.alertAttendance}
                      onChange={() => updateField('alertAttendance', !active.alertAttendance)}
                      ariaLabel={t.settings.alertAttendanceTitle}
                      isRtl={isRtl}
                    />
                  </div>

                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {t.settings.alertLateTitle}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {t.settings.alertLateDesc}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={active.alertLate}
                      onChange={() => updateField('alertLate', !active.alertLate)}
                      ariaLabel={t.settings.alertLateTitle}
                      isRtl={isRtl}
                    />
                  </div>

                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {t.settings.alertOfflineTitle}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {t.settings.alertOfflineDesc}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={active.alertDeviceOffline}
                      onChange={() => updateField('alertDeviceOffline', !active.alertDeviceOffline)}
                      ariaLabel={t.settings.alertOfflineTitle}
                      isRtl={isRtl}
                    />
                  </div>

                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <Volume2 className="h-4 w-4 text-[var(--text-muted)]" />
                      <div>
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          {t.settings.alertSoundTitle}
                        </div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {t.settings.alertSoundDesc}
                        </div>
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={active.alertSound}
                      onChange={() => updateField('alertSound', !active.alertSound)}
                      ariaLabel={t.settings.alertSoundTitle}
                      isRtl={isRtl}
                    />
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {section === 'account' && (
            <motion.div
              key="settings-account"
              initial={{ opacity: 0, x: slideOffset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -slideOffset }}
              transition={SPRING_PANEL}
              className="space-y-6"
            >
              <div>
                <h1
                  className="text-2xl font-bold text-[var(--text-primary)]"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {t.settings.subscriptionTitle}
                </h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {t.settings.subscriptionSubtitle}
                </p>
              </div>

              <div className="app-card divide-y divide-[var(--border-hairline)] text-sm">
                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <span className="text-[var(--text-secondary)]">{t.settings.orgName}</span>
                  <span className="font-semibold text-[var(--text-primary)]">{org.name}</span>
                </div>
                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <span className="text-[var(--text-secondary)]">{t.settings.currentPlan}</span>
                  <span className="font-semibold" style={{ color: 'var(--accent-text)' }}>
                    {org.planName || org.planId}
                  </span>
                </div>
                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <span className="text-[var(--text-secondary)]">{t.settings.status}</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {t.subStatus[org.subscriptionStatus]}
                  </span>
                </div>
                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <span className="text-[var(--text-secondary)]">{t.settings.expiryDate}</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {org.subscriptionEndsAt}
                  </span>
                </div>
                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <span className="text-[var(--text-secondary)]">{t.settings.employeesLimit}</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {employeeCount} / {formatEmployeeLimit(org.maxEmployees)}
                  </span>
                </div>
                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <span className="text-[var(--text-secondary)]">{t.settings.devicesLimit}</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {deviceCount} / {formatDeviceLimit(org.maxDevices)}
                  </span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Animated Floating bottom Unsaved Changes bar matching video frames 00:03–00:19 */}
        <AnimatePresence>
          {changeCount > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 28, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.96 }}
              transition={SPRING_SNAP}
              className="fixed bottom-24 lg:bottom-6 inset-x-4 z-40 flex justify-center pointer-events-none no-print"
            >
              <div className="pointer-events-auto w-full max-w-lg app-card px-4 py-3 shadow-2xl flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap">
                  {changeCount === 1
                    ? t.settings.unsavedOne
                    : fmt(t.settings.unsavedMany, { n: changeCount })}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={discardPreview}
                    className="px-3 py-1.5 app-btn-secondary text-xs font-medium cursor-pointer whitespace-nowrap"
                  >
                    {t.settings.discard}
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    className="px-4 py-1.5 app-btn-primary text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    {t.settings.saveChanges}
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
};
