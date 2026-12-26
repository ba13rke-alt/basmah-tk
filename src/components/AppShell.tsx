import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell,
  Building2,
  CalendarClock,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Cpu,
  FileBarChart2,
  FileUp,
  Home,
  LayoutGrid,
  Lock,
  LogOut,
  MapPin,
  Moon,
  ScanFace,
  Settings,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';
import { useAppearance, useI18n } from '../lib/appearance';
import type { Organization, OwnerNotification, UserProfile } from '../types/models';

export type NavRoute =
  | 'dashboard'
  | 'employees'
  | 'shifts'
  | 'attendance'
  | 'geofence'
  | 'reports'
  | 'import'
  | 'devices'
  | 'settings';

const NAV_ICONS: Record<NavRoute, React.FC<{ className?: string }>> = {
  dashboard: Home,
  attendance: ClipboardList,
  employees: Users,
  geofence: MapPin,
  shifts: CalendarClock,
  import: FileUp,
  reports: FileBarChart2,
  devices: Cpu,
  settings: Settings,
};

const NAV_ORDER: NavRoute[] = [
  'dashboard',
  'attendance',
  'employees',
  'geofence',
  'shifts',
  'import',
  'reports',
  'devices',
  'settings',
];

const MORE_SHEET_ROUTES: NavRoute[] = ['geofence', 'shifts', 'import', 'reports', 'devices'];

const SPRING_DOCK = { type: 'spring' as const, stiffness: 460, damping: 34 };
const SPRING_SHEET = { type: 'spring' as const, stiffness: 360, damping: 34, mass: 0.9 };

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'B';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0]}${parts[1][0]}`;
}

interface AppShellProps {
  route: NavRoute;
  onNavigate: (r: NavRoute) => void;
  org: Organization;
  profile: UserProfile;
  biometricEnabled?: boolean;
  pendingRequestsCount?: number;
  notifications?: OwnerNotification[];
  onOpenNotification?: (n: OwnerNotification) => void;
  onMarkAllNotificationsRead?: () => void;
  onLockApp?: () => void;
  onSignOut: () => Promise<void>;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  route,
  onNavigate,
  org,
  profile,
  biometricEnabled = false,
  pendingRequestsCount = 0,
  notifications = [],
  onOpenNotification,
  onMarkAllNotificationsRead,
  onLockApp,
  onSignOut,
  children,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [exitModalOpen, setExitModalOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const { active, toggleThemeQuick } = useAppearance();
  const { dir, t } = useI18n();
  const isRtl = dir === 'rtl';
  const ForwardChevron = isRtl ? ChevronLeft : ChevronRight;
  const unreadNotifCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const navLabels: Record<NavRoute, string> = {
    dashboard: t.nav.dashboard,
    attendance: t.nav.attendance,
    employees: t.nav.employees,
    geofence: t.nav.geofence,
    shifts: t.nav.shifts,
    import: t.nav.import,
    reports: t.nav.reports,
    devices: t.nav.devices,
    settings: t.nav.settings,
  };

  const navShortLabels: Record<NavRoute, string> = {
    dashboard: t.nav.shortDashboard,
    attendance: t.nav.shortAttendance,
    employees: t.nav.shortEmployees,
    geofence: t.nav.shortGeofence,
    shifts: t.nav.shortShifts,
    import: t.nav.shortImport,
    reports: t.nav.shortReports,
    devices: t.nav.shortDevices,
    settings: t.nav.shortSettings,
  };

  const currentLabel = navLabels[route] || t.nav.dashboard;
  const isMoreRouteActive = MORE_SHEET_ROUTES.includes(route);

  const handleNav = (id: NavRoute) => {
    onNavigate(id);
    setMoreOpen(false);
  };

  const handleRequestSignOut = () => {
    setMoreOpen(false);
    if (biometricEnabled && onLockApp) {
      setExitModalOpen(true);
      return;
    }
    void onSignOut();
  };

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreOpen]);

  const mobileTabs: Array<{
    id: NavRoute | 'more';
    label: string;
    icon: React.FC<{ className?: string }>;
    isActive: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'dashboard',
      label: navShortLabels.dashboard,
      icon: Home,
      isActive: !moreOpen && route === 'dashboard',
      onClick: () => handleNav('dashboard'),
    },
    {
      id: 'attendance',
      label: navShortLabels.attendance,
      icon: ClipboardList,
      isActive: !moreOpen && route === 'attendance',
      onClick: () => handleNav('attendance'),
    },
    {
      id: 'employees',
      label: navShortLabels.employees,
      icon: Users,
      isActive: !moreOpen && route === 'employees',
      onClick: () => handleNav('employees'),
    },
    {
      id: 'more',
      label: t.nav.shortMore,
      icon: LayoutGrid,
      isActive: moreOpen || isMoreRouteActive,
      onClick: () => setMoreOpen((v) => !v),
    },
    {
      id: 'settings',
      label: navShortLabels.settings,
      icon: Settings,
      isActive: !moreOpen && route === 'settings',
      onClick: () => handleNav('settings'),
    },
  ];

  return (
    <div dir={dir} className="min-h-screen w-full max-w-full overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)] flex">
      {/* Desktop Sidebar ONLY (never shown on mobile) */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        <div
          className={`flex flex-col h-full bg-[var(--bg-surface)] text-[var(--text-primary)] ${
            isRtl ? 'border-l' : 'border-r'
          } border-[var(--border-hairline)]`}
        >
          <div className="px-5 py-5 flex items-center justify-between border-b border-[var(--border-hairline)]">
            <BrandLogo variant="auto" size="md" />
          </div>

          {org && (
            <div className="px-5 py-4 border-b border-[var(--border-hairline)]">
              <div className="flex items-center gap-2 text-xs">
                <Building2
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--accent-text)' }}
                />
                <span className="truncate font-semibold text-[var(--text-primary)]">{org.name}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <span>{t.subStatus[org.subscriptionStatus]}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{org.subscriptionEndsAt}</span>
              </div>
            </div>
          )}

          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
            {NAV_ORDER.map((id) => {
              const Icon = NAV_ICONS[id];
              const activeRoute = route === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleNav(id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 app-radius-btn text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    activeRoute
                      ? 'text-white'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                  style={activeRoute ? { backgroundColor: 'var(--accent)' } : undefined}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate flex-1 text-start">{navLabels[id]}</span>
                  {id === 'geofence' && pendingRequestsCount > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums leading-none ${
                        activeRoute ? 'bg-white text-[var(--accent)]' : 'bg-amber-500 text-white'
                      }`}
                    >
                      {pendingRequestsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="px-4 py-4 border-t border-[var(--border-hairline)] space-y-2.5">
            <button
              type="button"
              onClick={() => handleNav('settings')}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 app-radius-btn hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer ${
                isRtl ? 'text-right' : 'text-left'
              }`}
            >
              <div
                className="h-9 w-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 text-white"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {getInitials(profile.displayName)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {profile.displayName}
                </p>
                <p className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                  {profile.email}
                </p>
              </div>
            </button>
            {biometricEnabled && onLockApp && (
              <button
                type="button"
                onClick={onLockApp}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 app-radius-btn text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)] hover:opacity-90 transition-opacity cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5" />
                {dir === 'rtl' ? 'قفل التطبيق بالبصمة' : 'Lock with Biometrics'}
              </button>
            )}
            <button
              type="button"
              onClick={handleRequestSignOut}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 app-radius-btn text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              {t.signOut}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Native Top Bar (no hamburger sidebar trigger on mobile) */}
        <header className="sticky top-0 z-30 h-16 bg-[var(--bg-surface)]/85 backdrop-blur-xl border-b border-[var(--border-hairline)] px-4 sm:px-6 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            {/* Mobile shows crisp BrandLogo mark + current page; Desktop shows Org / Route breadcrumb */}
            <div className="lg:hidden flex items-center gap-2.5 min-w-0">
              <BrandLogo variant="auto" size="sm" showMarkOnly />
              <div className="min-w-0 leading-tight">
                <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                  {currentLabel}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">{org.name}</div>
              </div>
            </div>

            <div className="hidden lg:flex items-center gap-2 text-sm min-w-0">
              <span className="text-[var(--text-muted)] whitespace-nowrap">{org.name}</span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-[var(--text-primary)] truncate">
                {currentLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />

            {/* Live Notification Bell for Owner */}
            <div className="relative" ref={notifRef}>
              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="الإشعارات الفورية"
                title="الإشعارات الفورية"
                className="relative h-9 w-9 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-center transition-colors cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums leading-none shadow-sm">
                    {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                  </span>
                )}
              </motion.button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.96 }}
                    transition={{ duration: 0.16 }}
                    className={`absolute top-11 z-50 w-80 max-w-[calc(100vw-24px)] app-card shadow-2xl overflow-hidden ${
                      isRtl ? 'left-0' : 'right-0'
                    }`}
                  >
                    <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--text-primary)]">
                        إشعارات الحضور الفورية
                      </span>
                      {unreadNotifCount > 0 && onMarkAllNotificationsRead && (
                        <button
                          type="button"
                          onClick={onMarkAllNotificationsRead}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          قراءة الكل
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                          لا توجد إشعارات حضور جديدة بعد.
                        </div>
                      ) : (
                        notifications.slice(0, 8).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              onOpenNotification?.(n);
                            }}
                            className={`w-full p-3 flex items-start gap-2.5 text-start hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer ${
                              n.isRead ? '' : 'bg-[var(--accent-soft)]/45'
                            }`}
                          >
                            <span
                              className="h-7 w-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                              style={{
                                backgroundColor:
                                  n.type === 'correction_request'
                                    ? 'rgba(245, 158, 11, 0.16)'
                                    : n.type === 'check_in'
                                      ? 'rgba(16, 185, 129, 0.16)'
                                      : 'rgba(225, 29, 72, 0.16)',
                                color:
                                  n.type === 'correction_request'
                                    ? '#d97706'
                                    : n.type === 'check_in'
                                      ? '#059669'
                                      : '#e11d48',
                              }}
                            >
                              {n.type === 'correction_request' ? (
                                <Clock className="h-3.5 w-3.5" />
                              ) : (
                                <MapPin className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <span className="min-w-0 flex-1 text-[11px] leading-relaxed text-[var(--text-primary)]">
                              {n.summary}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        handleNav('geofence');
                      }}
                      className="w-full py-2.5 text-center text-xs font-semibold text-[var(--accent-text)] border-t border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      عرض الموقع وطلبات التصحيح
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={toggleThemeQuick}
              title={active.theme === 'dark' ? t.themeLight : t.themeDark}
              aria-label={active.theme === 'dark' ? t.themeLightTitle : t.themeDarkTitle}
              className="h-9 w-9 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-center transition-colors cursor-pointer overflow-hidden"
            >
              <AnimatePresence mode="wait" initial={false}>
                {active.theme === 'dark' ? (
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
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={() => handleNav('settings')}
              title={t.profileAndSettings}
              aria-label={t.profileAndSettings}
              className="h-9 w-9 rounded-full flex items-center justify-center text-xs font-bold text-white cursor-pointer shrink-0 shadow-sm"
              style={{
                background: 'linear-gradient(135deg, var(--accent), var(--accent-hover))',
              }}
            >
              {getInitials(profile.displayName)}
            </motion.button>
          </div>
        </header>

        <main className="flex-1 min-w-0 overflow-x-clip p-4 sm:p-6 lg:p-8 pb-28 lg:pb-10 max-w-[1440px] w-full mx-auto">
          {children}
        </main>

        {/* Mobile Bottom Sheet ("More" menu replacing the sidebar completely) */}
        <AnimatePresence>
          {moreOpen && (
            <div className="lg:hidden fixed inset-0 z-40 no-print" role="dialog" aria-modal="true">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="fixed inset-0 bg-black/45 backdrop-blur-[3px]"
                onClick={() => setMoreOpen(false)}
                aria-hidden="true"
              />
              <motion.div
                initial={{ y: '100%', opacity: 0.8 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: '100%', opacity: 0.8 }}
                transition={SPRING_SHEET}
                className="fixed left-3 right-3 bottom-[84px] mx-auto max-w-md max-h-[70vh] overflow-y-auto rounded-[26px] bg-[var(--bg-surface)]/96 backdrop-blur-xl border border-[var(--border-hairline)] shadow-2xl p-4 space-y-4"
              >
                {/* Grab handle */}
                <div className="flex justify-center pt-0.5">
                  <span className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
                </div>

                {/* Sheet header */}
                <div className="flex items-center justify-between gap-3 px-1">
                  <div className="min-w-0">
                    <div className="text-base font-bold text-[var(--text-primary)]">
                      {t.nav.shortMore}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] truncate">
                      {t.nav.moreSubtitle}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMoreOpen(false)}
                    aria-label={t.closeMenu}
                    className="h-8 w-8 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* 2x2 Action Grid for secondary routes */}
                <div className="grid grid-cols-2 gap-2.5">
                  {MORE_SHEET_ROUTES.map((id) => {
                    const Icon = NAV_ICONS[id];
                    const isActive = route === id;
                    return (
                      <motion.button
                        key={id}
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={() => handleNav(id)}
                        className={`p-3.5 rounded-2xl border flex flex-col gap-2.5 transition-colors cursor-pointer ${
                          isRtl ? 'text-right' : 'text-left'
                        } ${
                          isActive
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <div
                            className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: isActive ? 'var(--accent)' : 'var(--accent-soft)',
                              color: isActive ? '#ffffff' : 'var(--accent-text)',
                            }}
                          >
                            <Icon className="h-5 w-5" />
                          </div>
                          {id === 'geofence' && pendingRequestsCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold tabular-nums leading-none">
                              {pendingRequestsCount}
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                          {navLabels[id]}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>

                {/* Organization & Account quick row */}
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 divide-y divide-[var(--border-hairline)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => handleNav('settings')}
                    className={`w-full px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--bg-subtle)] ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Building2
                        className="h-4 w-4 shrink-0"
                        style={{ color: 'var(--accent-text)' }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                          {org.name}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {t.subStatus[org.subscriptionStatus]} ·{' '}
                          <span className="font-mono tabular-nums">{org.subscriptionEndsAt}</span>
                        </div>
                      </div>
                    </div>
                    <ForwardChevron className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                  </button>

                  {biometricEnabled && onLockApp && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        onLockApp();
                      }}
                      className={`w-full px-4 py-3 flex items-center gap-3 text-[var(--accent-text)] hover:bg-[var(--accent-soft)]/50 transition-colors cursor-pointer ${
                        isRtl ? 'text-right' : 'text-left'
                      }`}
                    >
                      <Lock className="h-4 w-4 shrink-0" />
                      <span className="text-xs font-semibold">
                        {dir === 'rtl' ? 'قفل التطبيق بالبصمة (دخول سريع)' : 'Lock with Biometrics'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleRequestSignOut}
                    className={`w-full px-4 py-3 flex items-center gap-3 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <LogOut className="h-4 w-4 shrink-0" />
                    <span className="text-xs font-semibold">{t.signOut}</span>
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Smart Lock vs Full Sign Out Modal when Biometrics are enabled */}
        <AnimatePresence>
          {exitModalOpen && (
            <div
              className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 backdrop-blur-[3px] p-4 no-print"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setExitModalOpen(false);
              }}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: 10 }}
                transition={{ duration: 0.2 }}
                role="dialog"
                aria-modal="true"
                className="w-full max-w-sm app-card p-5 shadow-2xl space-y-4"
              >
                <div className="flex items-start gap-3">
                  <div
                    className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  >
                    <ScanFace className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-[var(--text-primary)]">
                      {dir === 'rtl' ? 'قفل التطبيق أم خروج كامل؟' : 'Lock app or sign out?'}
                    </h3>
                    <p className="mt-1 text-xs text-[var(--text-secondary)] leading-relaxed">
                      {dir === 'rtl'
                        ? 'للدخول لاحقاً بالبصمة فوراً دون اختيار حساب Google، اختر «قفل بالبصمة».'
                        : 'To reopen instantly with biometrics without choosing a Google account, lock the app instead.'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setExitModalOpen(false);
                      onLockApp?.();
                    }}
                    className="w-full h-11 rounded-2xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Lock className="h-4 w-4" />
                    {dir === 'rtl' ? 'قفل بالبصمة (دخول سريع لاحقاً)' : 'Lock with Biometrics'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExitModalOpen(false);
                      void onSignOut();
                    }}
                    className="w-full h-11 rounded-2xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    {dir === 'rtl' ? 'خروج كامل من حساب Google' : 'Full Google Sign Out'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setExitModalOpen(false)}
                    className="w-full h-9 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {dir === 'rtl' ? 'إلغاء' : 'Cancel'}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Sleek Floating Glass Bottom Navigation Dock (iOS style) */}
        <nav
          aria-label={t.quickNav}
          className="lg:hidden fixed bottom-3 left-3 right-3 z-50 flex justify-center pointer-events-none no-print"
        >
          <div className="pointer-events-auto w-full max-w-md h-16 px-1.5 rounded-[22px] bg-[var(--bg-surface)]/88 backdrop-blur-2xl border border-[var(--border-hairline)] shadow-[0_12px_36px_-10px_rgba(0,0,0,0.28)] grid grid-cols-5 items-center gap-0.5">
            {mobileTabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={tab.onClick}
                  className="relative h-12 w-full min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-2xl cursor-pointer select-none"
                  style={{
                    color: tab.isActive ? 'var(--accent-text)' : 'var(--text-muted)',
                  }}
                >
                  {tab.isActive && (
                    <motion.span
                      layoutId="mobile-dock-pill"
                      transition={SPRING_DOCK}
                      className="absolute inset-0.5 rounded-2xl -z-10"
                      style={{ backgroundColor: 'var(--accent-soft)' }}
                    />
                  )}
                  <motion.span
                    animate={{ scale: tab.isActive ? 1.06 : 1, y: tab.isActive ? -1 : 0 }}
                    transition={SPRING_DOCK}
                    className="inline-flex shrink-0"
                  >
                    <Icon className="h-5 w-5" />
                  </motion.span>
                  <span className="text-[10px] font-semibold truncate max-w-full px-1 leading-tight">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
};
