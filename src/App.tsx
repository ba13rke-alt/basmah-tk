/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  auth,
  createQuickGoogleProvider,
  formatReadableError,
  googleProvider,
  testConnection,
} from './lib/firebase';
import {
  ensureUserProfile,
  fetchAuditLogs,
  fetchImportBatches,
  fetchOrganization,
  fetchOrgDepartments,
  fetchOrgDevices,
  fetchOrgEmployees,
  fetchOrgGeofences,
  fetchOrgRecordsByDateRange,
  fetchOrgShifts,
  joinOrganizationAsEmployee,
  markAllNotificationsRead,
  markNotificationRead,
  recordAdminLoginEvent,
  registerOrganization,
  subscribeOwnerCorrectionRequests,
  subscribeOwnerNotifications,
  syncOrgCode,
  updateNotificationPreference,
} from './lib/firestoreService';
import { showDeviceDefaultNotification } from './lib/geoUtils';
import {
  sendTestOwnerPush,
  syncOwnerPushSubscription,
  unsubscribeOwnerPush,
} from './lib/webPush';
import { addDays, todayDateStr } from './lib/attendanceEngine';
import { AppShell, type NavRoute } from './components/AppShell';
import { AppLockScreen } from './components/AppLockScreen';
import { AuthOnboarding, type PendingOrgRegistration } from './components/AuthOnboarding';
import { BrandLogo } from './components/BrandLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PlatformAdminPortal } from './components/PlatformAdminPortal';
import { OfflineIndicator } from './components/PWAInstallButton';
import { SubscriptionGate } from './components/SubscriptionGate';
import { ErrorBanner } from './components/UIPrimitives';
import { BiometricUnlockOverlay, type BiometricPhase } from './components/BiometricUnlockOverlay';
import { AppearanceProvider, useI18n } from './lib/appearance';
import {
  clearBiometricLockConfig,
  loadBiometricLockConfig,
  saveBiometricLockConfig,
  type BiometricLockConfig,
} from './lib/biometricLock';
import { DashboardView } from './views/DashboardView';
import { EmployeesView } from './views/EmployeesView';
import { ShiftsView } from './views/ShiftsView';
import { AttendanceView } from './views/AttendanceView';
import { ImportZKTecoView } from './views/ImportZKTecoView';
import { ReportsView } from './views/ReportsView';
import { DevicesView } from './views/DevicesView';
import { SettingsView } from './views/SettingsView';
import { GeofenceAndRequestsView, type GeofenceTab } from './views/GeofenceAndRequestsView';
import { EmployeePortalView } from './views/EmployeePortalView';
import {
  PLATFORM_ADMIN_EMAIL,
  type AttendanceRecord,
  type AuditLog,
  type CorrectionRequest,
  type Department,
  type Device,
  type Employee,
  type GeofenceLocation,
  type ImportBatch,
  type Organization,
  type OwnerNotification,
  type Shift,
  type UserProfile,
} from './types/models';

function isAdminPathname(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

function MainApp({ onTriggerUnlock }: { onTriggerUnlock: () => void }) {
  const { dir, t } = useI18n();
  const [pathname, setPathname] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/',
  );
  const isAdminRoute = isAdminPathname(pathname);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [, setAuthTick] = useState(0);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [route, setRoute] = useState<NavRoute>('dashboard');

  const [signingIn, setSigningIn] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [dataLoading, setDataLoading] = useState(false);
  const [allowAdminHome, setAllowAdminHome] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<PendingOrgRegistration | null>(null);
  const pendingDraftRef = useRef<PendingOrgRegistration | null>(null);
  const pendingEmpOrgCodeRef = useRef<string | null>(null);

  const [lockConfig, setLockConfig] = useState<BiometricLockConfig | null>(null);
  const [isAppLocked, setIsAppLocked] = useState(false);
  const justSignedInRef = useRef(false);
  const hiddenAtRef = useRef<number | null>(null);

  const [departments, setDepartments] = useState<Department[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [geofences, setGeofences] = useState<GeofenceLocation[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [weeklyRecords, setWeeklyRecords] = useState<AttendanceRecord[]>([]);
  const [importBatches, setImportBatches] = useState<ImportBatch[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [correctionRequests, setCorrectionRequests] = useState<CorrectionRequest[]>([]);
  const [ownerNotifications, setOwnerNotifications] = useState<OwnerNotification[]>([]);
  const [geofenceInitialTab, setGeofenceInitialTab] = useState<GeofenceTab>('locations');
  const [liveToast, setLiveToast] = useState<OwnerNotification | null>(null);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const notifBootstrappedRef = useRef(false);
  const pushActiveRef = useRef(false);

  const isPlatformAdmin =
    !!user?.emailVerified &&
    user.email?.toLowerCase() === PLATFORM_ADMIN_EMAIL.toLowerCase();

  const navigatePath = useCallback((nextPath: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
    setGlobalError('');
  }, []);

  useEffect(() => {
    const handlePopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setGlobalError('');
      if (!fbUser) {
        setProfile(null);
        setOrg(null);
        setLockConfig(null);
        setIsAppLocked(false);
        justSignedInRef.current = false;
      } else {
        const cfg = loadBiometricLockConfig(fbUser.uid);
        if (cfg && (!cfg.userEmail || !cfg.displayName)) {
          const enriched: BiometricLockConfig = {
            ...cfg,
            userEmail: cfg.userEmail || fbUser.email || undefined,
            displayName: cfg.displayName || fbUser.displayName || undefined,
          };
          saveBiometricLockConfig(enriched);
          setLockConfig(enriched);
        } else {
          setLockConfig(cfg);
        }
        if (cfg?.enabled && !justSignedInRef.current) {
          setIsAppLocked(true);
        }
        justSignedInRef.current = false;
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Auto-lock when returning to the app after 30+ seconds in the background
  useEffect(() => {
    if (!user) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      if (document.visibilityState === 'visible' && hiddenAtRef.current !== null) {
        const elapsed = Date.now() - hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (elapsed >= 30_000) {
          const cfg = loadBiometricLockConfig(user.uid);
          if (cfg?.enabled && cfg.lockOnBackground) {
            setLockConfig(cfg);
            setIsAppLocked(true);
          }
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [user]);

  useEffect(() => {
    if (!isAdminRoute && user && isPlatformAdmin && !allowAdminHome) {
      navigatePath('/admin');
    }
  }, [isAdminRoute, user, isPlatformAdmin, allowAdminHome, navigatePath]);

  useEffect(() => {
    if (isAdminRoute || !user || (isPlatformAdmin && !allowAdminHome)) return;

    let cancelled = false;
    (async () => {
      try {
        const userProf = await ensureUserProfile({
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || user.email?.split('@')[0] || 'مستخدم',
        });
        if (cancelled) return;
        setProfile(userProf);

        if (userProf.organizationId) {
          pendingDraftRef.current = null;
          setPendingDraft(null);
          const loadedOrg = await fetchOrganization(userProf.organizationId);
          if (cancelled) return;
          setOrg(loadedOrg);
          setRoute('dashboard');
        } else if (pendingDraftRef.current) {
          const draft = pendingDraftRef.current;
          pendingDraftRef.current = null;
          const newOrgId = await registerOrganization({
            uid: user.uid,
            email: user.email || '',
            displayName: userProf.displayName,
            ...draft,
          });
          if (cancelled) return;
          try {
            window.sessionStorage.removeItem('basmah_reg_org_code');
          } catch {
            // Ignore storage errors
          }
          setPendingDraft(null);
          const [loadedOrg, updatedProf] = await Promise.all([
            fetchOrganization(newOrgId),
            ensureUserProfile({
              uid: user.uid,
              email: user.email || '',
              displayName: userProf.displayName,
            }),
          ]);
          if (cancelled) return;
          setProfile(updatedProf);
          setOrg(loadedOrg);
          setRoute('dashboard');
        } else if (pendingEmpOrgCodeRef.current) {
          const empCode = pendingEmpOrgCodeRef.current;
          pendingEmpOrgCodeRef.current = null;
          const joined = await joinOrganizationAsEmployee({
            uid: user.uid,
            email: user.email || '',
            displayName: userProf.displayName,
            orgCode: empCode,
          });
          if (cancelled) return;
          const [loadedOrg, updatedProf] = await Promise.all([
            fetchOrganization(joined.orgId),
            ensureUserProfile({
              uid: user.uid,
              email: user.email || '',
              displayName: userProf.displayName,
            }),
          ]);
          if (cancelled) return;
          try {
            window.sessionStorage.removeItem('basmah_emp_pending_tab');
            window.sessionStorage.removeItem('basmah_emp_org_code');
          } catch {
            // Ignore storage errors
          }
          setProfile(updatedProf);
          setOrg(loadedOrg);
          setRoute('dashboard');
        } else {
          setOrg(null);
        }
      } catch (err) {
        if (!cancelled) setGlobalError(formatReadableError(err));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAdminRoute, user, isPlatformAdmin, allowAdminHome]);

  const loadOrgWorkspace = useCallback(async (orgId: string) => {
    setDataLoading(true);
    setGlobalError('');
    try {
      const today = todayDateStr();
      const weekStart = addDays(today, -6);
      const [depts, shs, emps, geos, devs, recs, batches, logs] = await Promise.all([
        fetchOrgDepartments(orgId),
        fetchOrgShifts(orgId),
        fetchOrgEmployees(orgId),
        fetchOrgGeofences(orgId),
        fetchOrgDevices(orgId),
        fetchOrgRecordsByDateRange(orgId, weekStart, today),
        fetchImportBatches(orgId),
        fetchAuditLogs(orgId),
      ]);
      setDepartments(depts);
      setShifts(shs);
      setEmployees(emps);
      setGeofences(geos);
      setDevices(devs);
      setWeeklyRecords(recs);
      setImportBatches(batches);
      setAuditLogs(logs);
    } catch (err) {
      setGlobalError(formatReadableError(err));
    } finally {
      setDataLoading(false);
    }
  }, []);

  const isOrgAllowed =
    org?.subscriptionStatus === 'active' || org?.subscriptionStatus === 'trial';
  const isEmployeeRole = profile?.role === 'employee';

  useEffect(() => {
    if (!isAdminRoute && org?.id && isOrgAllowed && !isEmployeeRole) {
      loadOrgWorkspace(org.id);
    }
  }, [isAdminRoute, org?.id, isOrgAllowed, isEmployeeRole, loadOrgWorkspace]);

  useEffect(() => {
    if (!isAdminRoute && org?.id && !isEmployeeRole) {
      void syncOrgCode(org).then((res) => {
        if (!res.ok) {
          console.warn('Org code sync warning:', res.code, res.error);
        }
      });
    }
  }, [isAdminRoute, org?.id, org?.code, org?.name, isEmployeeRole]);

  // Keep owner device subscribed to real Web Push (delivers alerts even when app is closed)
  useEffect(() => {
    const canSyncPush =
      !isAdminRoute &&
      !!org?.id &&
      !!user &&
      isOrgAllowed &&
      !isEmployeeRole &&
      profile?.notificationsEnabled !== false &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted';

    if (!canSyncPush || !org?.id || !user) {
      pushActiveRef.current = false;
      return;
    }

    let cancelled = false;
    void syncOwnerPushSubscription(org.id, user).then((res) => {
      if (!cancelled) {
        pushActiveRef.current = res.active;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isAdminRoute, org?.id, user, isOrgAllowed, isEmployeeRole, profile?.notificationsEnabled]);

  // Real-time Owner Notifications & Correction Requests listeners (bounded queries)
  useEffect(() => {
    if (isAdminRoute || !org?.id || !isOrgAllowed || isEmployeeRole) {
      setOwnerNotifications([]);
      setCorrectionRequests([]);
      seenNotifIdsRef.current.clear();
      notifBootstrappedRef.current = false;
      return;
    }

    const unsubNotifs = subscribeOwnerNotifications(org.id, (items) => {
      setOwnerNotifications(items);
      if (!notifBootstrappedRef.current) {
        items.forEach((n) => seenNotifIdsRef.current.add(n.id));
        notifBootstrappedRef.current = true;
        return;
      }
      const newestUnread = items.find((n) => !n.isRead && !seenNotifIdsRef.current.has(n.id));
      items.forEach((n) => seenNotifIdsRef.current.add(n.id));
      if (newestUnread) {
        setLiveToast(newestUnread);
        if (profile?.notificationsEnabled !== false && !pushActiveRef.current) {
          void showDeviceDefaultNotification({
            title: 'بصمة تك — إشعار فوري',
            body: newestUnread.summary,
            tag: `basmah-${newestUnread.id}`,
            silent: false,
          });
        }
        window.setTimeout(() => {
          setLiveToast((curr) => (curr?.id === newestUnread.id ? null : curr));
        }, 7000);
      }
    });

    const unsubReqs = subscribeOwnerCorrectionRequests(org.id, (items) => {
      setCorrectionRequests(items);
    });

    return () => {
      unsubNotifs();
      unsubReqs();
    };
  }, [isAdminRoute, org?.id, isOrgAllowed, isEmployeeRole, profile?.notificationsEnabled]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setGlobalError('');
    justSignedInRef.current = true;
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const signedUser = cred.user;
      const isAdminEmail =
        signedUser.email?.toLowerCase() === PLATFORM_ADMIN_EMAIL.toLowerCase();
      if (signedUser.emailVerified && (isAdminRoute || isAdminEmail)) {
        void recordAdminLoginEvent({
          uid: signedUser.uid,
          email: signedUser.email || '',
          displayName: signedUser.displayName || signedUser.email?.split('@')[0] || 'مدير المنصة',
          method: 'google',
          status: isAdminEmail ? 'success' : 'unauthorized_attempt',
          path: typeof window !== 'undefined' ? window.location.pathname : '/admin',
        });
      }
      onTriggerUnlock();
    } catch (err) {
      justSignedInRef.current = false;
      setGlobalError(formatReadableError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleQuickBiometricSignIn = async (loginHint?: string) => {
    setSigningIn(true);
    setGlobalError('');
    justSignedInRef.current = true;
    try {
      await signInWithPopup(auth, createQuickGoogleProvider(loginHint));
      onTriggerUnlock();
    } catch (err) {
      justSignedInRef.current = false;
      setGlobalError(formatReadableError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleStartRegistrationWithGoogle = async (draft: PendingOrgRegistration) => {
    setSigningIn(true);
    setGlobalError('');
    pendingDraftRef.current = draft;
    pendingEmpOrgCodeRef.current = null;
    setPendingDraft(draft);
    justSignedInRef.current = true;
    try {
      await signInWithPopup(auth, googleProvider);
      onTriggerUnlock();
    } catch (err) {
      justSignedInRef.current = false;
      pendingDraftRef.current = null;
      setGlobalError(formatReadableError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleEmployeeSignInWithGoogle = async (orgCode: string) => {
    setSigningIn(true);
    setGlobalError('');
    pendingDraftRef.current = null;
    setPendingDraft(null);
    justSignedInRef.current = true;
    try {
      if (user && profile) {
        const joined = await joinOrganizationAsEmployee({
          uid: user.uid,
          email: user.email || '',
          displayName: profile.displayName,
          orgCode,
        });
        const [loadedOrg, updatedProf] = await Promise.all([
          fetchOrganization(joined.orgId),
          ensureUserProfile({
            uid: user.uid,
            email: user.email || '',
            displayName: profile.displayName,
          }),
        ]);
        try {
          window.sessionStorage.removeItem('basmah_emp_pending_tab');
          window.sessionStorage.removeItem('basmah_emp_org_code');
        } catch {
          // Ignore storage errors
        }
        setProfile(updatedProf);
        setOrg(loadedOrg);
        onTriggerUnlock();
      } else {
        pendingEmpOrgCodeRef.current = orgCode;
        await signInWithPopup(auth, googleProvider);
        onTriggerUnlock();
      }
    } catch (err) {
      justSignedInRef.current = false;
      pendingEmpOrgCodeRef.current = null;
      setGlobalError(formatReadableError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleRefreshOrgStatus = async () => {
    if (!org?.id) return;
    setGlobalError('');
    try {
      const updated = await fetchOrganization(org.id);
      setOrg(updated);
    } catch (err) {
      setGlobalError(formatReadableError(err));
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    setSigningIn(true);
    setGlobalError('');
    justSignedInRef.current = true;
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const signedUser = cred.user;
      const isAdminEmail =
        signedUser.email?.toLowerCase() === PLATFORM_ADMIN_EMAIL.toLowerCase();
      if (signedUser.emailVerified && (isAdminRoute || isAdminEmail)) {
        void recordAdminLoginEvent({
          uid: signedUser.uid,
          email: signedUser.email || '',
          displayName: signedUser.displayName || signedUser.email?.split('@')[0] || 'مدير المنصة',
          method: 'email_password',
          status: isAdminEmail ? 'success' : 'unauthorized_attempt',
          path: typeof window !== 'undefined' ? window.location.pathname : '/admin',
        });
      }
      onTriggerUnlock();
    } catch (err) {
      justSignedInRef.current = false;
      setGlobalError(formatReadableError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleRefreshUser = async () => {
    const current = auth.currentUser;
    if (!current) return;
    await current.reload();
    await current.getIdToken(true);
    setUser(auth.currentUser);
    setAuthTick((n) => n + 1);
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setOrg(null);
    setProfile(null);
    setLockConfig(null);
    setIsAppLocked(false);
    justSignedInRef.current = false;
    setDepartments([]);
    setShifts([]);
    setEmployees([]);
    setGeofences([]);
    setDevices([]);
    setWeeklyRecords([]);
    setImportBatches([]);
    setAuditLogs([]);
    setOwnerNotifications([]);
    setCorrectionRequests([]);
    setLiveToast(null);
    seenNotifIdsRef.current.clear();
    notifBootstrappedRef.current = false;
    pendingDraftRef.current = null;
    pendingEmpOrgCodeRef.current = null;
    try {
      window.sessionStorage.removeItem('basmah_emp_pending_tab');
      window.sessionStorage.removeItem('basmah_emp_org_code');
      window.sessionStorage.removeItem('basmah_reg_org_code');
    } catch {
      // Ignore storage errors
    }
    setPendingDraft(null);
    setAllowAdminHome(false);
    setRoute('dashboard');
  };

  const handleSwitchAccountFromLock = async () => {
    clearBiometricLockConfig();
    await handleSignOut();
  };

  const handleOrgCreated = async (orgId: string) => {
    const [loadedOrg, updatedProfile] = await Promise.all([
      fetchOrganization(orgId),
      user
        ? ensureUserProfile({
            uid: user.uid,
            email: user.email || '',
            displayName: user.displayName || 'مستخدم',
          })
        : Promise.resolve(null),
    ]);
    if (updatedProfile) setProfile(updatedProfile);
    setOrg(loadedOrg);
    setRoute('dashboard');
  };

  const handleToggleNotifications = async () => {
    if (!profile || !user) return;
    setGlobalError('');
    try {
      const next = !profile.notificationsEnabled;
      if (next) {
        if (typeof window !== 'undefined' && 'Notification' in window) {
          const perm = await Notification.requestPermission();
          if (perm !== 'granted') {
            setGlobalError('لم يتم منح إذن الإشعارات في المتصفح. يمكنك تفعيله لاحقًا من إعدادات المتصفح.');
            return;
          }
        }
        let sentViaPush = false;
        if (org?.id && !isEmployeeRole) {
          const res = await syncOwnerPushSubscription(org.id, user);
          pushActiveRef.current = res.active;
          if (res.active) {
            sentViaPush = await sendTestOwnerPush(org.id);
          }
        }
        if (!sentViaPush) {
          void showDeviceDefaultNotification({
            title: 'بصمة تك',
            body: 'تم تفعيل الإشعارات بنجاح بنغمة الجهاز الافتراضية.',
            tag: 'basmah-enabled',
            silent: false,
          });
        }
      } else {
        if (org?.id && !isEmployeeRole) {
          await unsubscribeOwnerPush(org.id, user);
        }
        pushActiveRef.current = false;
      }
      await updateNotificationPreference(user.uid, next);
      setProfile({ ...profile, notificationsEnabled: next });
    } catch (err) {
      setGlobalError(formatReadableError(err));
    }
  };

  if (!authReady) {
    return (
      <div
        dir={dir}
        className="min-h-screen bg-[var(--bg-canvas)] flex flex-col items-center justify-center gap-4 text-[var(--text-primary)]"
      >
        <BrandLogo variant="auto" size="lg" />
        <p className="text-sm text-[var(--text-secondary)]">{t.checkingSession}</p>
      </div>
    );
  }

  // Quick-unlock biometric assistant lock screen protecting an already-authenticated session
  if (user && isAppLocked && lockConfig) {
    return (
      <>
        <AppLockScreen
          config={lockConfig}
          displayName={profile?.displayName || user.displayName || user.email?.split('@')[0] || ''}
          email={user.email || ''}
          orgName={org?.name}
          onUnlocked={() => setIsAppLocked(false)}
          onSwitchAccount={handleSwitchAccountFromLock}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Separate Platform Admin Portal (/admin) — also auto-opens immediately when verified admin signs in on /
  if (isAdminRoute || (user && isPlatformAdmin && !allowAdminHome)) {
    return (
      <>
        <PlatformAdminPortal
          user={user}
          isPlatformAdmin={isPlatformAdmin}
          signingIn={signingIn}
          error={globalError}
          onDismissError={() => setGlobalError('')}
          onGoogleSignIn={handleGoogleSignIn}
          onEmailSignIn={handleEmailSignIn}
          onRefreshUser={handleRefreshUser}
          onSignOut={handleSignOut}
          onOpenSubscriberPortal={() => {
            setAllowAdminHome(true);
            navigatePath('/');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!user) {
    return (
      <>
        <AuthOnboarding
          mode="sign_in"
          signingIn={signingIn}
          externalError={globalError}
          initialDraft={pendingDraft}
          onGoogleSignIn={handleGoogleSignIn}
          onQuickBiometricSignIn={handleQuickBiometricSignIn}
          onStartRegistrationWithGoogle={handleStartRegistrationWithGoogle}
          onEmployeeSignInWithGoogle={handleEmployeeSignInWithGoogle}
          onOpenAdminPortal={() => navigatePath('/admin')}
          onDismissExternalError={() => setGlobalError('')}
          onSignOut={handleSignOut}
          onOrgCreated={handleOrgCreated}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!profile) {
    return (
      <div dir={dir} className="min-h-screen bg-[var(--bg-canvas)] flex flex-col items-center justify-center gap-4 p-6 text-[var(--text-primary)]">
        <BrandLogo variant="auto" size="lg" />
        {globalError ? (
          <div className="w-full max-w-md space-y-3">
            <ErrorBanner message={globalError} onDismiss={() => setGlobalError('')} />
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full px-4 py-2.5 app-btn-secondary text-sm font-medium cursor-pointer"
            >
              {t.signOut}
            </button>
          </div>
        ) : (
          <p className="text-sm text-[var(--text-secondary)]">{t.loadingAccount}</p>
        )}
      </div>
    );
  }

  if (!org) {
    return (
      <>
        <AuthOnboarding
          mode="register_org"
          userUid={user.uid}
          userEmail={user.email || ''}
          userDisplayName={profile.displayName}
          externalError={globalError}
          initialDraft={pendingDraft}
          onGoogleSignIn={handleGoogleSignIn}
          onStartRegistrationWithGoogle={handleStartRegistrationWithGoogle}
          onEmployeeSignInWithGoogle={handleEmployeeSignInWithGoogle}
          onOpenAdminPortal={() => navigatePath('/admin')}
          onDismissExternalError={() => setGlobalError('')}
          onSignOut={handleSignOut}
          onOrgCreated={handleOrgCreated}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!isOrgAllowed) {
    return (
      <>
        <SubscriptionGate
          org={org}
          onRefresh={handleRefreshOrgStatus}
          onSignOut={handleSignOut}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Dedicated Employee Mobile Portal (strictly isolated from Owner Dashboard)
  if (isEmployeeRole) {
    return (
      <>
        <EmployeePortalView
          org={org}
          profile={profile}
          userUid={user.uid}
          biometricEnabled={Boolean(lockConfig?.enabled)}
          onLockApp={() => {
            const cfg = loadBiometricLockConfig(user.uid);
            if (cfg?.enabled) {
              setLockConfig(cfg);
              setIsAppLocked(true);
            }
          }}
          onSignOut={handleSignOut}
        />
        <OfflineIndicator />
      </>
    );
  }

  const refreshWorkspace = async () => {
    await loadOrgWorkspace(org.id);
  };

  const pendingRequestsCount = correctionRequests.filter((r) => r.status === 'pending').length;

  return (
    <>
      <AppShell
        route={route}
        onNavigate={setRoute}
        org={org}
        profile={profile}
        biometricEnabled={Boolean(lockConfig?.enabled)}
        pendingRequestsCount={pendingRequestsCount}
        notifications={ownerNotifications}
        onOpenNotification={(n) => {
          if (!n.isRead) void markNotificationRead(org.id, n.id);
          setGeofenceInitialTab(n.type === 'correction_request' ? 'requests' : 'alerts');
          setRoute('geofence');
        }}
        onMarkAllNotificationsRead={() => {
          const unreadIds = ownerNotifications.filter((n) => !n.isRead).map((n) => n.id);
          void markAllNotificationsRead(org.id, unreadIds);
        }}
        onLockApp={() => {
          const cfg = loadBiometricLockConfig(user.uid);
          if (cfg?.enabled) {
            setLockConfig(cfg);
            setIsAppLocked(true);
          }
        }}
        onSignOut={handleSignOut}
      >
        {liveToast && (
          <div
            onClick={() => {
              if (!liveToast.isRead) void markNotificationRead(org.id, liveToast.id);
              setGeofenceInitialTab(liveToast.type === 'correction_request' ? 'requests' : 'alerts');
              setLiveToast(null);
              setRoute('geofence');
            }}
            className="mb-4 rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-4 py-3 flex items-center justify-between gap-3 shadow-md cursor-pointer"
          >
            <div className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] leading-snug">
              {liveToast.summary}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLiveToast(null);
              }}
              className="text-xs font-bold text-[var(--accent-text)] shrink-0 cursor-pointer"
            >
              إخفاء
            </button>
          </div>
        )}

        {globalError && <ErrorBanner message={globalError} onDismiss={() => setGlobalError('')} />}

        {route === 'dashboard' && (
          <DashboardView
            orgName={org.name}
            userName={profile.displayName}
            deviceCount={devices.length}
            employees={employees}
            shifts={shifts}
            weeklyRecords={weeklyRecords}
            auditLogs={auditLogs}
            loading={dataLoading}
            onRefresh={refreshWorkspace}
            onNavigate={setRoute}
          />
        )}

        {org && route === 'employees' && (
          <EmployeesView
            org={org}
            employees={employees}
            departments={departments}
            shifts={shifts}
            geofences={geofences}
            onReload={refreshWorkspace}
            onOrgCodeChanged={(newCode) =>
              setOrg((prev) => (prev ? { ...prev, code: newCode } : prev))
            }
          />
        )}

        {org && route === 'shifts' && (
          <ShiftsView org={org} shifts={shifts} onReload={refreshWorkspace} />
        )}

        {org && route === 'attendance' && (
          <AttendanceView
            org={org}
            uid={user.uid}
            userEmail={user.email || ''}
            employees={employees}
            departments={departments}
            shifts={shifts}
            onDataChanged={refreshWorkspace}
          />
        )}

        {org && route === 'geofence' && (
          <GeofenceAndRequestsView
            org={org}
            uid={user.uid}
            userEmail={user.email || ''}
            employees={employees}
            shifts={shifts}
            correctionRequests={correctionRequests}
            notifications={ownerNotifications}
            initialTab={geofenceInitialTab}
            onReloadWorkspace={refreshWorkspace}
          />
        )}

        {org && route === 'import' && (
          <ImportZKTecoView
            org={org}
            uid={user.uid}
            userEmail={user.email || ''}
            employees={employees}
            shifts={shifts}
            devices={devices}
            importBatches={importBatches}
            onReload={refreshWorkspace}
          />
        )}

        {org && route === 'reports' && (
          <ReportsView org={org} departments={departments} employees={employees} />
        )}

        {org && route === 'devices' && (
          <DevicesView
            org={org}
            uid={user.uid}
            userEmail={user.email || ''}
            employees={employees}
            shifts={shifts}
            devices={devices}
            onReload={refreshWorkspace}
          />
        )}

        {org && route === 'settings' && (
          <SettingsView
            org={org}
            profile={profile}
            userUid={user.uid}
            userEmail={user.email || ''}
            employeeCount={employees.length}
            deviceCount={devices.length}
            shiftCount={shifts.length}
            onToggleBrowserNotifications={handleToggleNotifications}
            onSignOut={handleSignOut}
            onBiometricConfigChange={setLockConfig}
            onLockNow={() => {
              const cfg = loadBiometricLockConfig(user.uid);
              if (cfg?.enabled) {
                setLockConfig(cfg);
                setIsAppLocked(true);
              }
            }}
          />
        )}
      </AppShell>
      <OfflineIndicator />
    </>
  );
}

export default function App() {
  const [unlockPhase, setUnlockPhase] = useState<BiometricPhase>('idle');
  const unlockTimerRef = useRef<number | null>(null);

  const handleTriggerUnlock = useCallback(() => {
    if (unlockTimerRef.current) {
      window.clearTimeout(unlockTimerRef.current);
    }
    setUnlockPhase('unlocked');
    unlockTimerRef.current = window.setTimeout(() => {
      setUnlockPhase('wave');
    }, 580);
  }, []);

  useEffect(() => {
    return () => {
      if (unlockTimerRef.current) window.clearTimeout(unlockTimerRef.current);
    };
  }, []);

  return (
    <ErrorBoundary>
      <AppearanceProvider>
        <MainApp onTriggerUnlock={handleTriggerUnlock} />
        <BiometricUnlockOverlay
          phase={unlockPhase}
          onWaveComplete={() => setUnlockPhase('idle')}
        />
      </AppearanceProvider>
    </ErrorBoundary>
  );
}
