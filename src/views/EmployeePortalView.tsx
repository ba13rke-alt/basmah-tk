import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Crosshair,
  History,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  RefreshCw,
  Send,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { ErrorBanner, SuccessBanner } from '../components/UIPrimitives';
import {
  fetchEmployeeAttendanceRecords,
  fetchEmployeeById,
  fetchEmployeeCorrectionRequests,
  fetchOrgGeofences,
  fetchOrgMember,
  fetchShiftById,
  submitCorrectionRequest,
  submitEmployeeGpsPunchAndNotify,
} from '../lib/firestoreService';
import {
  addDays,
  evaluateShiftPunchAccess,
  formatMinutesAr,
  todayDateStr,
} from '../lib/attendanceEngine';
import { formatReadableError } from '../lib/firebase';
import {
  findNearestGeofence,
  formatDistance,
  getCurrentGpsPosition,
  isLikelyNetworkError,
  loadOfflineCorrections,
  queueOfflineCorrection,
  removeOfflineCorrection,
  type GeofenceCheckResult,
  type GpsPosition,
  type OfflineCorrectionItem,
} from '../lib/geoUtils';
import { useAppearance, useI18n } from '../lib/appearance';
import {
  correctionRequestSchema,
  type AttendanceRecord,
  type CorrectionRequest,
  type Employee,
  type GeofenceLocation,
  type Organization,
  type Shift,
  type UserProfile,
} from '../types/models';

type EmployeeTab = 'checkin' | 'correction' | 'history';

interface EmployeePortalViewProps {
  org: Organization;
  profile: UserProfile;
  userUid: string;
  biometricEnabled?: boolean;
  onLockApp?: () => void;
  onSignOut: () => Promise<void>;
}

const SPRING_DOCK = { type: 'spring' as const, stiffness: 460, damping: 34 };

function currentHHMM(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export const EmployeePortalView: React.FC<EmployeePortalViewProps> = ({
  org,
  profile,
  userUid,
  biometricEnabled = false,
  onLockApp,
  onSignOut,
}) => {
  const { active, toggleThemeQuick } = useAppearance();
  const { dir } = useI18n();
  const [tab, setTab] = useState<EmployeeTab>('checkin');
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [now, setNow] = useState(() => new Date());

  const [loading, setLoading] = useState(true);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [geofences, setGeofences] = useState<GeofenceLocation[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [requests, setRequests] = useState<CorrectionRequest[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<OfflineCorrectionItem[]>([]);

  const [gpsPos, setGpsPos] = useState<GpsPosition | null>(null);
  const [gpsError, setGpsError] = useState('');
  const [locating, setLocating] = useState(false);

  const [punching, setPunching] = useState<'check_in' | 'check_out' | null>(null);
  const punchInFlightRef = useRef(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [syncingOffline, setSyncingOffline] = useState(false);

  // Correction form
  const [corrForm, setCorrForm] = useState({
    workDate: todayDateStr(),
    requestedTime: currentHHMM(),
    punchType: 'check_in' as 'check_in' | 'check_out',
    reason: '',
  });
  const [submittingCorr, setSubmittingCorr] = useState(false);

  // Live clock tick (every second while open)
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Online / Offline events
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const loadPortalData = useCallback(async () => {
    setLoading(true);
    setError('');
    setOfflineQueue(loadOfflineCorrections(org.id));
    try {
      const member = await fetchOrgMember(org.id, userUid);
      if (!member?.employeeId) {
        setError('لم يتم ربط حسابك بملف موظف نشط. تواصل مع صاحب الشركة.');
        setLoading(false);
        return;
      }
      const emp = await fetchEmployeeById(org.id, member.employeeId);
      if (!emp) {
        setError('ملفك الوظيفي غير موجود أو تم حذفه. تواصل مع صاحب الشركة.');
        setLoading(false);
        return;
      }
      setEmployee(emp);

      const today = todayDateStr();
      const monthStart = addDays(today, -29);
      const [loadedShift, geos, recs, reqs] = await Promise.all([
        fetchShiftById(org.id, emp.shiftId),
        fetchOrgGeofences(org.id),
        fetchEmployeeAttendanceRecords(org.id, emp.id, monthStart, today),
        fetchEmployeeCorrectionRequests(org.id, emp.id),
      ]);
      setShift(loadedShift);
      setGeofences(geos);
      setRecords(recs);
      setRequests(reqs);
    } catch (err) {
      if (!isLikelyNetworkError(err)) {
        setError(formatReadableError(err));
      }
    } finally {
      setLoading(false);
    }
  }, [org.id, userUid]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  const checkLocation = useCallback(async () => {
    setLocating(true);
    setGpsError('');
    try {
      const pos = await getCurrentGpsPosition();
      setGpsPos(pos);
    } catch (err) {
      setGpsError(formatReadableError(err));
    } finally {
      setLocating(false);
    }
  }, []);

  // Automatically read GPS once geofences are loaded
  useEffect(() => {
    if (geofences.some((g) => g.isActive) && !gpsPos && !locating) {
      void checkLocation();
    }
  }, [geofences, gpsPos, locating, checkLocation]);

  // Flush queued offline corrections when online
  const syncOfflineQueue = useCallback(async () => {
    const queued = loadOfflineCorrections(org.id);
    if (queued.length === 0 || !navigator.onLine) return;
    setSyncingOffline(true);
    let sent = 0;
    try {
      for (const item of queued) {
        try {
          await submitCorrectionRequest({
            orgId: item.orgId,
            uid: userUid,
            employee: {
              id: item.employeeId,
              fullName: item.employeeName,
              employeeCode: item.employeeCode,
            },
            workDate: item.workDate,
            requestedTime: item.requestedTime,
            punchType: item.punchType,
            reason: item.reason,
            isOfflineSubmission: true,
            latitude: item.latitude,
            longitude: item.longitude,
            distanceMeters: item.distanceMeters,
          });
          removeOfflineCorrection(item.localId);
          sent++;
        } catch (err) {
          if (isLikelyNetworkError(err)) break;
        }
      }
      setOfflineQueue(loadOfflineCorrections(org.id));
      if (sent > 0) {
        setSuccess(`تم إرسال ${sent} طلب تصحيح محفوظ بدون نت إلى صاحب الشركة.`);
        if (employee) {
          const reqs = await fetchEmployeeCorrectionRequests(org.id, employee.id);
          setRequests(reqs);
        }
      }
    } finally {
      setSyncingOffline(false);
    }
  }, [org.id, userUid, employee]);

  useEffect(() => {
    if (isOnline && offlineQueue.length > 0 && employee) {
      void syncOfflineQueue();
    }
  }, [isOnline, offlineQueue.length, employee, syncOfflineQueue]);

  const assignedGeofence = useMemo(() => {
    if (!employee?.geofenceId) return null;
    return geofences.find((g) => g.id === employee.geofenceId) || null;
  }, [employee?.geofenceId, geofences]);

  const activeGeofences = useMemo(() => {
    if (employee?.geofenceId) {
      return assignedGeofence && assignedGeofence.isActive ? [assignedGeofence] : [];
    }
    return geofences.filter((g) => g.isActive);
  }, [employee?.geofenceId, assignedGeofence, geofences]);

  const geoCheck: GeofenceCheckResult | null = useMemo(() => {
    if (!gpsPos || activeGeofences.length === 0) return null;
    return findNearestGeofence(gpsPos.latitude, gpsPos.longitude, activeGeofences);
  }, [gpsPos, activeGeofences]);

  const todayRecord = useMemo(() => {
    const today = todayDateStr();
    return records.find((r) => r.workDate === today) || null;
  }, [records]);

  const nowMinuteKey = Math.floor(now.getTime() / 60000);
  const punchAccess = useMemo(
    () =>
      evaluateShiftPunchAccess({
        shift,
        now: new Date(nowMinuteKey * 60000),
        records,
      }),
    [shift, records, nowMinuteKey],
  );

  const summary = useMemo(() => {
    const present = records.filter((r) => r.status === 'present' || r.status === 'corrected').length;
    const late = records.filter((r) => r.status === 'late').length;
    const workedMinutes = records.reduce((acc, r) => acc + (r.workedMinutes || 0), 0);
    return { present, late, workedMinutes };
  }, [records]);

  const handleGpsPunch = async (punchType: 'check_in' | 'check_out') => {
    if (!employee || punchInFlightRef.current) return;
    setError('');
    setSuccess('');

    if (punchType === 'check_in' && !punchAccess.canCheckIn) {
      setError(
        punchAccess.bannerMessage ||
          punchAccess.checkInBlockedReason ||
          'تسجيل الحضور غير متاح خارج وقت الدوام.',
      );
      return;
    }
    if (punchType === 'check_out' && !punchAccess.canCheckOut) {
      setError(
        punchAccess.bannerMessage ||
          punchAccess.checkOutBlockedReason ||
          'تسجيل الانصراف غير متاح خارج وقت الدوام.',
      );
      return;
    }

    if (!navigator.onLine) {
      // Offer quick offline correction flow
      setCorrForm({
        workDate: todayDateStr(),
        requestedTime: currentHHMM(),
        punchType,
        reason: 'تعذر تسجيل البصمة بسبب عدم توفر الإنترنت',
      });
      setTab('correction');
      setError('أنت غير متصل بالإنترنت حالياً — يمكنك حفظ طلب تصحيح بصمة ليُرسل فور عودة النت.');
      return;
    }

    if (activeGeofences.length === 0) {
      setError(
        employee.geofenceId
          ? 'الموقع المخصّص لك متوقف أو غير متوفر حالياً. تواصل مع صاحب الشركة لتحديث موقعك.'
          : 'لم يحدد صاحب الشركة موقعاً جغرافياً بعد. تواصل معه لإضافة نطاق العمل.',
      );
      return;
    }

    // Synchronous double-tap lock before async GPS/Firestore work
    punchInFlightRef.current = true;
    setPunching(punchType);
    const activePeriod = punchAccess.periodIndex;
    try {
      const freshPos = await getCurrentGpsPosition();
      setGpsPos(freshPos);
      const result = findNearestGeofence(freshPos.latitude, freshPos.longitude, activeGeofences);
      if (!result || !result.isInside) {
        const distTxt = result ? formatDistance(result.distanceMeters) : 'غير معروفة';
        const allowedTxt = result ? formatDistance(result.geofence.radiusMeters) : '';
        setError(
          `أنت خارج نطاق العمل المسموح حالياً (${distTxt} عن «${result?.geofence.name || 'الموقع'}»، والمسموح ${allowedTxt}).`,
        );
        return;
      }

      const saved = await submitEmployeeGpsPunchAndNotify({
        orgId: org.id,
        uid: userUid,
        employee,
        shift,
        punchType,
        latitude: freshPos.latitude,
        longitude: freshPos.longitude,
        distanceMeters: result.distanceMeters,
        geofenceName: result.geofence.name,
      });

      // Immediately lock the pressed button optimistically before reloading from server
      setRecords((prev) => {
        const idx = prev.findIndex((r) => r.workDate === saved.workDate);
        const fieldKey =
          activePeriod === 2
            ? punchType === 'check_in'
              ? 'period2In'
              : 'period2Out'
            : punchType === 'check_in'
              ? 'period1In'
              : 'period1Out';
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], [fieldKey]: saved.punchTime };
          return next;
        }
        return [
          {
            id: saved.recordId,
            employeeId: employee.id,
            employeeName: employee.fullName,
            employeeCode: employee.employeeCode,
            departmentId: employee.departmentId || '',
            shiftId: shift?.id || employee.shiftId || '',
            shiftName: shift?.name || '',
            workDate: saved.workDate,
            isOvernight: Boolean(shift?.crossesMidnight),
            [fieldKey]: saved.punchTime,
            scheduledMinutes: 0,
            workedMinutes: 0,
            lateMinutes: 0,
            earlyLeaveMinutes: 0,
            overtimeMinutes: 0,
            status: 'incomplete',
            isCorrected: false,
          },
          ...prev,
        ];
      });

      const actionLabel = punchType === 'check_in' ? 'الحضور' : 'الانصراف';
      setSuccess(
        `تم تسجيل ${actionLabel} بنجاح الساعة ${saved.punchTime} وإقفال الزر لمنع التكرار.`,
      );
      await loadPortalData();
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        setCorrForm({
          workDate: todayDateStr(),
          requestedTime: currentHHMM(),
          punchType,
          reason: 'انقطاع الإنترنت أثناء تسجيل البصمة',
        });
        setTab('correction');
        setError('ضعف أو انقطاع في الإنترنت — تم تحويلك لخانة طلب تصحيح البصمة لحفظه بدون نت.');
      } else {
        const readable = formatReadableError(err);
        setError(readable);
        if (readable.includes('مسبقاً') || readable.includes('مقفل')) {
          void loadPortalData();
        }
      }
    } finally {
      punchInFlightRef.current = false;
      setPunching(null);
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!employee) return;
    setError('');
    setSuccess('');

    const parsed = correctionRequestSchema.safeParse(corrForm);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'تحقق من بيانات الطلب.');
      return;
    }

    const baseItem = {
      orgId: org.id,
      employeeId: employee.id,
      employeeName: employee.fullName,
      employeeCode: employee.employeeCode,
      workDate: parsed.data.workDate,
      requestedTime: parsed.data.requestedTime,
      punchType: parsed.data.punchType,
      reason: parsed.data.reason,
      latitude: gpsPos?.latitude,
      longitude: gpsPos?.longitude,
      distanceMeters: geoCheck?.distanceMeters,
    };

    if (!navigator.onLine) {
      queueOfflineCorrection(baseItem);
      setOfflineQueue(loadOfflineCorrections(org.id));
      setCorrForm((prev) => ({ ...prev, reason: '' }));
      setSuccess('تم حفظ طلب التصحيح على جهازك وسيُرسل تلقائياً لصاحب الشركة فور توفر الإنترنت.');
      return;
    }

    setSubmittingCorr(true);
    try {
      await submitCorrectionRequest({
        orgId: org.id,
        uid: userUid,
        employee,
        workDate: parsed.data.workDate,
        requestedTime: parsed.data.requestedTime,
        punchType: parsed.data.punchType,
        reason: parsed.data.reason,
        isOfflineSubmission: false,
        latitude: gpsPos?.latitude,
        longitude: gpsPos?.longitude,
        distanceMeters: geoCheck?.distanceMeters,
      });
      setCorrForm((prev) => ({ ...prev, reason: '' }));
      setSuccess('تم إرسال طلب تصحيح البصمة إلى صاحب الشركة للموافقة أو الرفض.');
      const reqs = await fetchEmployeeCorrectionRequests(org.id, employee.id);
      setRequests(reqs);
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        queueOfflineCorrection(baseItem);
        setOfflineQueue(loadOfflineCorrections(org.id));
        setCorrForm((prev) => ({ ...prev, reason: '' }));
        setSuccess('لا يوجد اتصال بالإنترنت — حُفظ الطلب محلياً وسيُرسل تلقائياً عند عودة الشبكة.');
      } else {
        setError(formatReadableError(err));
      }
    } finally {
      setSubmittingCorr(false);
    }
  };

  const timeString = now.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const dateString = now.toLocaleDateString('ar-SA', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div dir={dir} className="min-h-screen w-full max-w-full overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      {/* Native Top Bar */}
      <header className="sticky top-0 z-30 h-16 bg-[var(--bg-surface)]/88 backdrop-blur-xl border-b border-[var(--border-hairline)] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandLogo variant="auto" size="sm" showMarkOnly />
          <div className="min-w-0 leading-tight">
            <div className="text-sm font-bold text-[var(--text-primary)] truncate">
              {employee?.fullName || profile.displayName}
            </div>
            <div className="text-[11px] text-[var(--text-muted)] truncate">
              {org.name} · بوابة الموظف
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            title={isOnline ? 'متصل' : 'بدون نت'}
            className={`h-8 w-8 rounded-full flex items-center justify-center ${
              isOnline
                ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            }`}
          >
            {isOnline ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
          </span>

          <button
            type="button"
            onClick={toggleThemeQuick}
            aria-label="تبديل المظهر"
            className="h-8 w-8 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
          >
            {active.theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>

          {biometricEnabled && onLockApp && (
            <button
              type="button"
              onClick={onLockApp}
              title="قفل التطبيق بالبصمة"
              aria-label="قفل التطبيق بالبصمة"
              className="h-8 w-8 rounded-full border border-[var(--border-hairline)] bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center justify-center cursor-pointer"
            >
              <Lock className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => void onSignOut()}
            title="تسجيل الخروج"
            aria-label="تسجيل الخروج"
            className="h-8 w-8 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-rose-600 dark:text-rose-400 flex items-center justify-center cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-lg mx-auto px-4 py-5 pb-28 space-y-4">
        {!isOnline && (
          <div className="rounded-2xl border border-amber-500/35 bg-amber-500/12 p-3 flex items-center gap-2.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>أنت بدون إنترنت — يمكنك حفظ طلب تصحيح بصمة وسيُرسل تلقائياً عند عودة الشبكة.</span>
          </div>
        )}

        {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
        {success && <SuccessBanner message={success} onDismiss={() => setSuccess('')} />}

        {loading ? (
          <div className="app-card p-10 text-center text-sm text-[var(--text-muted)]">
            جارٍ تحميل بياناتك الوظيفية...
          </div>
        ) : !employee ? (
          <div className="app-card p-6 text-center space-y-3">
            <AlertCircle className="h-8 w-8 text-amber-500 mx-auto" />
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              لم يتم العثور على ملفك الوظيفي
            </p>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="px-4 py-2 app-btn-secondary text-xs font-semibold cursor-pointer"
            >
              تسجيل الخروج
            </button>
          </div>
        ) : (
          <>
            {/* TAB 1: GPS CHECK-IN / CHECK-OUT */}
            {tab === 'checkin' && (
              <div className="space-y-4">
                {/* Live Clock Hero */}
                <div className="rounded-3xl bg-gradient-to-br from-[#0B1230] via-[#1B2256] to-[#3B2F8F] p-6 text-white text-center shadow-lg">
                  <div className="text-xs text-indigo-100/80">{dateString}</div>
                  <div
                    dir="ltr"
                    className="mt-1.5 text-4xl font-bold font-mono tabular-nums tracking-wide"
                  >
                    {timeString}
                  </div>
                  {shift && (
                    <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-medium text-indigo-50">
                      <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {shift.name}:{' '}
                        <span dir="ltr" className="font-mono">
                          {shift.period1Start} - {shift.period1End}
                        </span>
                        {shift.mode === 'split' && shift.period2Start && shift.period2End && (
                          <>
                            {' · '}
                            <span dir="ltr" className="font-mono">
                              {shift.period2Start} - {shift.period2End}
                            </span>
                          </>
                        )}
                      </span>
                    </div>
                  )}
                </div>

                {/* Geofence Status Card */}
                <div className="app-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <MapPin
                        className="h-4 w-4 shrink-0"
                        style={{ color: geoCheck?.isInside ? '#059669' : 'var(--accent-text)' }}
                      />
                      <span className="text-sm font-bold text-[var(--text-primary)]">
                        التحقق من النطاق الجغرافي
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={locating}
                      onClick={() => void checkLocation()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-subtle)] text-xs font-semibold text-[var(--accent-text)] hover:opacity-85 disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${locating ? 'animate-spin' : ''}`} />
                      تحديث الموقع
                    </button>
                  </div>

                  {activeGeofences.length === 0 ? (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                      {employee.geofenceId
                        ? assignedGeofence && !assignedGeofence.isActive
                          ? `موقعك المخصّص «${assignedGeofence.name}» متوقف حالياً. تواصل مع صاحب الشركة لتفعيله أو تغيير موقعك.`
                          : 'الموقع المخصّص لك غير متاح حالياً. تواصل مع صاحب الشركة لتعيين موقع جديد.'
                        : 'لم يضف صاحب الشركة موقع عمل جغرافي بعد. يمكنك إرسال طلب تصحيح من تبويب «طلب تصحيح» عند الحاجة.'}
                    </div>
                  ) : gpsError ? (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                      {gpsError}
                    </div>
                  ) : geoCheck ? (
                    <div
                      className={`rounded-xl border p-3.5 flex items-start gap-3 ${
                        geoCheck.isInside
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                          : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {geoCheck.isInside ? (
                        <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" />
                      ) : (
                        <Crosshair className="h-5 w-5 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 text-xs leading-relaxed">
                        <div className="font-bold">
                          {geoCheck.isInside
                            ? `أنت داخل نطاق «${geoCheck.geofence.name}»`
                            : `أنت خارج نطاق «${geoCheck.geofence.name}»`}
                        </div>
                        <div className="mt-0.5 opacity-90 tabular-nums">
                          المسافة الحالية: {formatDistance(geoCheck.distanceMeters)} · النطاق المسموح:{' '}
                          {formatDistance(geoCheck.geofence.radiusMeters)}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-[var(--text-muted)] flex items-center gap-2">
                      <Crosshair className="h-4 w-4 animate-pulse" />
                      <span>جارٍ تحديد موقعك عبر GPS...</span>
                    </div>
                  )}
                </div>

                {/* Outside-Shift / Off-Day Lock Notice */}
                {punchAccess.hasShift && !punchAccess.isInsideShiftWindow && (
                  <div className="rounded-2xl border border-slate-300/80 dark:border-slate-700/80 bg-slate-100/90 dark:bg-slate-800/70 p-3.5 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    <Lock className="h-4 w-4 shrink-0 mt-0.5 text-slate-500 dark:text-slate-400" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        {punchAccess.isOffDay ? 'اليوم إجازة أسبوعية' : 'خارج وقت الدوام'}
                      </div>
                      <p className="opacity-90">{punchAccess.bannerMessage}</p>
                      {punchAccess.allowedWindowLabel && (
                        <p className="text-[11px] font-mono opacity-80" dir="ltr">
                          {punchAccess.allowedWindowLabel}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Big Tactile Check-in / Check-out Buttons */}
                <div className="grid grid-cols-2 gap-3">
                  <motion.button
                    type="button"
                    whileTap={punchAccess.canCheckIn ? { scale: 0.97 } : undefined}
                    disabled={punching !== null || !punchAccess.canCheckIn}
                    onClick={() => void handleGpsPunch('check_in')}
                    className={`h-28 rounded-3xl flex flex-col items-center justify-center gap-1.5 font-bold text-sm transition-colors select-none px-2 text-center ${
                      punchAccess.canCheckIn
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg cursor-pointer disabled:opacity-60'
                        : punchAccess.alreadyCheckedIn && punchAccess.isInsideShiftWindow
                          ? 'bg-emerald-500/12 text-emerald-700/75 dark:text-emerald-300/70 border border-emerald-500/25 opacity-70 shadow-none cursor-not-allowed'
                          : 'bg-slate-200/85 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 border border-[var(--border-hairline)] opacity-60 shadow-none cursor-not-allowed'
                    }`}
                  >
                    {punchAccess.canCheckIn ? (
                      <LogIn className="h-7 w-7" />
                    ) : punchAccess.alreadyCheckedIn && punchAccess.isInsideShiftWindow ? (
                      <CheckCircle2 className="h-7 w-7" />
                    ) : (
                      <Lock className="h-6 w-6" />
                    )}
                    <span>{punching === 'check_in' ? 'جارٍ التسجيل...' : 'تسجيل حضور'}</span>
                    {!punchAccess.canCheckIn && punchAccess.checkInBlockedReason && (
                      <span className="text-[11px] font-medium leading-tight opacity-90">
                        {punchAccess.checkInBlockedReason}
                      </span>
                    )}
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={punchAccess.canCheckOut ? { scale: 0.97 } : undefined}
                    disabled={punching !== null || !punchAccess.canCheckOut}
                    onClick={() => void handleGpsPunch('check_out')}
                    className={`h-28 rounded-3xl flex flex-col items-center justify-center gap-1.5 font-bold text-sm transition-colors select-none px-2 text-center ${
                      punchAccess.canCheckOut
                        ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-lg cursor-pointer disabled:opacity-60'
                        : punchAccess.alreadyCheckedOut && punchAccess.isInsideShiftWindow
                          ? 'bg-rose-500/12 text-rose-700/75 dark:text-rose-300/70 border border-rose-500/25 opacity-70 shadow-none cursor-not-allowed'
                          : 'bg-slate-200/85 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 border border-[var(--border-hairline)] opacity-60 shadow-none cursor-not-allowed'
                    }`}
                  >
                    {punchAccess.canCheckOut ? (
                      <LogOut className="h-7 w-7" />
                    ) : punchAccess.alreadyCheckedOut && punchAccess.isInsideShiftWindow ? (
                      <CheckCircle2 className="h-7 w-7" />
                    ) : (
                      <Lock className="h-6 w-6" />
                    )}
                    <span>{punching === 'check_out' ? 'جارٍ التسجيل...' : 'تسجيل انصراف'}</span>
                    {!punchAccess.canCheckOut && punchAccess.checkOutBlockedReason && (
                      <span className="text-[11px] font-medium leading-tight opacity-90">
                        {punchAccess.checkOutBlockedReason}
                      </span>
                    )}
                  </motion.button>
                </div>

                {/* Today Status Snapshot */}
                <div className="app-card p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-[var(--text-muted)]">بصمتك اليوم</div>
                    <div className="mt-1 flex items-center gap-3 text-sm font-bold font-mono tabular-nums" dir="ltr">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {todayRecord?.period1In || '--:--'}
                      </span>
                      <span className="text-[var(--text-muted)]">→</span>
                      <span className="text-rose-600 dark:text-rose-400">
                        {todayRecord?.period1Out || '--:--'}
                      </span>
                    </div>
                    {shift?.mode === 'split' && (todayRecord?.period2In || todayRecord?.period2Out) && (
                      <div className="mt-0.5 flex items-center gap-3 text-xs font-bold font-mono tabular-nums" dir="ltr">
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {todayRecord?.period2In || '--:--'}
                        </span>
                        <span className="text-[var(--text-muted)]">→</span>
                        <span className="text-rose-600 dark:text-rose-400">
                          {todayRecord?.period2Out || '--:--'}
                        </span>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('correction')}
                    className="px-3 py-2 rounded-xl border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                  >
                    لا يوجد نت؟ اطلب تصحيح
                  </button>
                </div>
              </div>
            )}

            {/* TAB 2: PUNCH CORRECTION REQUEST (OFFLINE SUPPORTED) */}
            {tab === 'correction' && (
              <div className="space-y-4">
                <form onSubmit={(e) => void handleSubmitCorrection(e)} className="app-card p-5 space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-[var(--text-primary)]">
                      طلب تصحيح بصمة
                    </h2>
                    <p className="mt-1 text-xs text-[var(--text-muted)] leading-relaxed">
                      إذا تعذّر تسجيل البصمة بسبب انقطاع الإنترنت، أرسل طلباً هنا (أو احفظه بدون نت ليُرسل تلقائياً) ليراجعه صاحب الشركة.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                        نوع الحركة
                      </label>
                      <select
                        value={corrForm.punchType}
                        onChange={(e) =>
                          setCorrForm({
                            ...corrForm,
                            punchType: e.target.value as 'check_in' | 'check_out',
                          })
                        }
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        <option value="check_in">حضور</option>
                        <option value="check_out">انصراف</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                        الوقت
                      </label>
                      <input
                        type="time"
                        required
                        dir="ltr"
                        value={corrForm.requestedTime}
                        onChange={(e) => setCorrForm({ ...corrForm, requestedTime: e.target.value })}
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2.5 text-sm font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                      تاريخ اليوم
                    </label>
                    <input
                      type="date"
                      required
                      dir="ltr"
                      value={corrForm.workDate}
                      onChange={(e) => setCorrForm({ ...corrForm, workDate: e.target.value })}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2.5 text-sm font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                      سبب طلب التصحيح *
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={corrForm.reason}
                      onChange={(e) => setCorrForm({ ...corrForm, reason: e.target.value })}
                      placeholder="مثال: لم يتوفر إنترنت وقت بداية الدوام داخل المقر..."
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submittingCorr}
                    className="w-full h-11 rounded-2xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                  >
                    <Send className="h-4 w-4" />
                    {submittingCorr
                      ? 'جارٍ الإرسال...'
                      : isOnline
                        ? 'إرسال الطلب لصاحب الشركة'
                        : 'حفظ الطلب بدون نت (يُرسل تلقائياً)'}
                  </button>
                </form>

                {/* Offline Pending Outbox */}
                {offlineQueue.length > 0 && (
                  <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-800 dark:text-amber-300">
                        طلبات محفوظة بانتظار الإنترنت ({offlineQueue.length})
                      </span>
                      {isOnline && (
                        <button
                          type="button"
                          disabled={syncingOffline}
                          onClick={() => void syncOfflineQueue()}
                          className="text-xs font-bold text-[var(--accent-text)] underline cursor-pointer"
                        >
                          {syncingOffline ? 'جارٍ الإرسال...' : 'إرسال الآن'}
                        </button>
                      )}
                    </div>
                    {offlineQueue.map((item) => (
                      <div key={item.localId} className="text-xs text-[var(--text-secondary)]">
                        <span
                          className={
                            item.punchType === 'check_in'
                              ? 'font-bold text-emerald-600 dark:text-emerald-400'
                              : 'font-bold text-rose-600 dark:text-rose-400'
                          }
                        >
                          {item.punchType === 'check_in' ? 'حضور' : 'انصراف'}
                        </span>{' '}
                        · {item.workDate} {item.requestedTime}
                      </div>
                    ))}
                  </div>
                )}

                {/* Previous Requests */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-bold text-[var(--text-muted)] px-1">
                    طلباتي السابقة ({requests.length})
                  </h3>
                  {requests.length === 0 ? (
                    <div className="app-card p-6 text-center text-xs text-[var(--text-muted)]">
                      لا توجد طلبات تصحيح مرسلة بعد.
                    </div>
                  ) : (
                    requests.map((req) => {
                      const badge =
                        req.status === 'approved'
                          ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                          : req.status === 'rejected'
                            ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
                      const label =
                        req.status === 'approved' ? 'تمت الموافقة' : req.status === 'rejected' ? 'مرفوض' : 'بانتظار الموافقة';
                      return (
                        <div key={req.id} className="app-card p-4 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[var(--text-primary)]">
                              <span
                                className={
                                  req.punchType === 'check_in'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }
                              >
                                {req.punchType === 'check_in' ? 'حضور' : 'انصراف'}
                              </span>{' '}
                              ·{' '}
                              <span dir="ltr" className="font-mono">{req.workDate} {req.requestedTime}</span>
                            </span>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${badge}`}>
                              {label}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--text-secondary)]">{req.reason}</p>
                          {req.ownerNote && (
                            <p className="text-[11px] text-[var(--accent-text)] font-medium">
                              رد صاحب الشركة: {req.ownerNote}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: EMPLOYEE ATTENDANCE HISTORY */}
            {tab === 'history' && (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="app-card p-3.5 text-center">
                    <div className="text-xs text-[var(--text-muted)]">أيام الحضور</div>
                    <div className="mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {summary.present}
                    </div>
                  </div>
                  <div className="app-card p-3.5 text-center">
                    <div className="text-xs text-[var(--text-muted)]">التأخير</div>
                    <div className="mt-1 text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                      {summary.late}
                    </div>
                  </div>
                  <div className="app-card p-3.5 text-center">
                    <div className="text-xs text-[var(--text-muted)]">الساعات</div>
                    <div className="mt-1 text-lg font-bold text-[var(--accent-text)] tabular-nums">
                      {formatMinutesAr(summary.workedMinutes)}
                    </div>
                  </div>
                </div>

                {records.length === 0 ? (
                  <div className="app-card p-8 text-center text-xs text-[var(--text-muted)]">
                    لا توجد سجلات حضور مسجلة خلال آخر 30 يوماً.
                  </div>
                ) : (
                  <div className="app-card divide-y divide-[var(--border-hairline)] overflow-hidden">
                    {records.map((rec) => (
                      <div key={rec.id} className="p-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-bold font-mono text-[var(--text-primary)]" dir="ltr">
                            {rec.workDate}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono text-[var(--text-muted)]" dir="ltr">
                            {rec.period1In || '--:--'} → {rec.period1Out || '--:--'}
                          </div>
                        </div>
                        <div className="text-left shrink-0">
                          <div className="text-xs font-bold text-[var(--text-primary)] tabular-nums">
                            {formatMinutesAr(rec.workedMinutes)}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {rec.status === 'present'
                              ? 'حاضر'
                              : rec.status === 'late'
                                ? `متأخر ${rec.lateMinutes} د`
                                : rec.status === 'corrected'
                                  ? 'مصحّح'
                                  : rec.status === 'incomplete'
                                    ? 'بصمة ناقصة'
                                    : rec.status === 'absent'
                                      ? 'غائب'
                                      : 'إجازة'}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {/* Floating Glass Bottom Navigation Dock */}
      <nav
        aria-label="تنقل بوابة الموظف"
        className="fixed bottom-3 left-3 right-3 z-50 flex justify-center pointer-events-none"
      >
        <div className="pointer-events-auto w-full max-w-sm h-16 px-1.5 rounded-[22px] bg-[var(--bg-surface)]/90 backdrop-blur-2xl border border-[var(--border-hairline)] shadow-[0_12px_36px_-10px_rgba(0,0,0,0.28)] grid grid-cols-3 items-center gap-1">
          {(
            [
              { id: 'checkin', label: 'الحضور', icon: MapPin },
              { id: 'correction', label: 'طلب تصحيح', icon: Clock },
              { id: 'history', label: 'سجلي', icon: History },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const activeTab = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className="relative h-12 w-full min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-2xl cursor-pointer select-none"
                style={{
                  color: activeTab ? 'var(--accent-text)' : 'var(--text-muted)',
                }}
              >
                {activeTab && (
                  <motion.span
                    layoutId="employee-dock-pill"
                    transition={SPRING_DOCK}
                    className="absolute inset-0.5 rounded-2xl -z-10"
                    style={{ backgroundColor: 'var(--accent-soft)' }}
                  />
                )}
                <Icon className="h-5 w-5 shrink-0" />
                <span className="text-[11px] font-semibold truncate max-w-full leading-tight">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
