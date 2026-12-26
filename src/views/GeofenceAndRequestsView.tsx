import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Clock,
  Crosshair,
  ExternalLink,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ConfirmModal,
  EmptyState,
  ErrorBanner,
  Modal,
  PageHeader,
  SuccessBanner,
} from '../components/UIPrimitives';
import {
  deleteGeofence,
  fetchOrgGeofences,
  markAllNotificationsRead,
  markNotificationRead,
  reviewCorrectionRequest,
  saveGeofence,
  syncOrgCode,
} from '../lib/firestoreService';
import { formatReadableError } from '../lib/firebase';
import {
  buildGoogleMapsUrl,
  formatDistance,
  getCurrentGpsPosition,
} from '../lib/geoUtils';
import {
  geofenceSchema,
  type CorrectionRequest,
  type Employee,
  type GeofenceLocation,
  type Organization,
  type OwnerNotification,
  type Shift,
} from '../types/models';

export type GeofenceTab = 'locations' | 'requests' | 'alerts';

interface GeofenceAndRequestsViewProps {
  org: Organization;
  uid: string;
  userEmail: string;
  employees: Employee[];
  shifts: Shift[];
  correctionRequests: CorrectionRequest[];
  notifications: OwnerNotification[];
  initialTab?: GeofenceTab;
  onReloadWorkspace: () => Promise<void>;
}

function formatNotifTime(ts: unknown): string {
  try {
    const sec = (ts as { seconds?: number } | undefined)?.seconds;
    if (!sec) return 'الآن';
    const date = new Date(sec * 1000);
    return date.toLocaleString('ar-SA', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '—';
  }
}

export const GeofenceAndRequestsView: React.FC<GeofenceAndRequestsViewProps> = ({
  org,
  uid,
  userEmail,
  employees,
  shifts,
  correctionRequests,
  notifications,
  initialTab = 'locations',
  onReloadWorkspace,
}) => {
  const [tab, setTab] = useState<GeofenceTab>(initialTab);
  const [geofences, setGeofences] = useState<GeofenceLocation[]>([]);
  const [loadingGeo, setLoadingGeo] = useState(true);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Geofence modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGeo, setEditingGeo] = useState<GeofenceLocation | null>(null);
  const [geoForm, setGeoForm] = useState({
    name: '',
    latitude: '',
    longitude: '',
    radiusMeters: 150,
    addressNote: '',
    isActive: true,
  });
  const [confirmDelete, setConfirmDelete] = useState<GeofenceLocation | null>(null);

  // Requests filter & owner note draft
  const [reqFilter, setReqFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending');
  const [noteByReq, setNoteByReq] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadGeofences = async () => {
    setLoadingGeo(true);
    try {
      const list = await fetchOrgGeofences(org.id);
      setGeofences(list);
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setLoadingGeo(false);
    }
  };

  useEffect(() => {
    void loadGeofences();
    void syncOrgCode(org);
  }, [org.id]);

  const pendingCount = useMemo(
    () => correctionRequests.filter((r) => r.status === 'pending').length,
    [correctionRequests],
  );
  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications],
  );

  const filteredRequests = useMemo(() => {
    if (reqFilter === 'all') return correctionRequests;
    return correctionRequests.filter((r) => r.status === reqFilter);
  }, [correctionRequests, reqFilter]);

  const employeeMap = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);

  const openNewGeofence = () => {
    setEditingGeo(null);
    setGeoForm({
      name: '',
      latitude: '',
      longitude: '',
      radiusMeters: 150,
      addressNote: '',
      isActive: true,
    });
    setModalOpen(true);
  };

  const openEditGeofence = (geo: GeofenceLocation) => {
    setEditingGeo(geo);
    setGeoForm({
      name: geo.name,
      latitude: String(geo.latitude),
      longitude: String(geo.longitude),
      radiusMeters: geo.radiusMeters,
      addressNote: geo.addressNote || '',
      isActive: geo.isActive,
    });
    setModalOpen(true);
  };

  const handleCaptureGps = async () => {
    setLocating(true);
    setError('');
    try {
      const pos = await getCurrentGpsPosition();
      setGeoForm((prev) => ({
        ...prev,
        latitude: String(pos.latitude),
        longitude: String(pos.longitude),
      }));
      setSuccess(`تم التقاط موقعك الحالي بنجاح (دقة تقريبية ±${pos.accuracy} م).`);
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setLocating(false);
    }
  };

  const handleSaveGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    const parsed = geofenceSchema.safeParse({
      name: geoForm.name,
      latitude: Number(geoForm.latitude),
      longitude: Number(geoForm.longitude),
      radiusMeters: Number(geoForm.radiusMeters),
      addressNote: geoForm.addressNote,
      isActive: geoForm.isActive,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'تحقق من بيانات الموقع الجغرافي.');
      return;
    }

    setBusy(true);
    try {
      await saveGeofence(org.id, parsed.data, editingGeo?.id);
      await Promise.all([loadGeofences(), onReloadWorkspace()]);
      setModalOpen(false);
      setSuccess(editingGeo ? 'تم تحديث الموقع والنطاق بنجاح.' : 'تم حفظ الموقع الجغرافي بنجاح.');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGeofence = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    setError('');
    try {
      await deleteGeofence(org.id, confirmDelete.id);
      await Promise.all([loadGeofences(), onReloadWorkspace()]);
      setConfirmDelete(null);
      setSuccess('تم حذف الموقع الجغرافي.');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReviewRequest = async (
    req: CorrectionRequest,
    decision: 'approved' | 'rejected',
  ) => {
    setReviewingId(req.id);
    setError('');
    setSuccess('');
    try {
      const emp = employeeMap.get(req.employeeId) || null;
      const shift = emp ? shiftMap.get(emp.shiftId) || null : null;
      await reviewCorrectionRequest({
        orgId: org.id,
        uid,
        userEmail,
        request: req,
        decision,
        ownerNote: noteByReq[req.id] || '',
        employee: emp,
        shift,
      });
      await onReloadWorkspace();
      setSuccess(
        decision === 'approved'
          ? `تمت الموافقة على طلب ${req.employeeName} وإضافة البصمة إلى السجل اليومي.`
          : `تم رفض طلب ${req.employeeName}.`,
      );
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setReviewingId(null);
    }
  };

  const handleMarkAllRead = async () => {
    const unreadIds = notifications.filter((n) => !n.isRead).map((n) => n.id);
    await markAllNotificationsRead(org.id, unreadIds);
    setSuccess('تم تحديد جميع الإشعارات كمقروءة.');
  };

  return (
    <div className="space-y-5 min-w-0">
      <PageHeader
        title="الموقع الجغرافي وطلبات التصحيح"
        subtitle="حدّد نطاق حضور الموظفين عبر GPS، واستلم إشعارات فورية، ووافق أو ارفض طلبات تصحيح البصمة"
        actions={
          tab === 'locations' ? (
            <button
              type="button"
              onClick={openNewGeofence}
              className="inline-flex items-center gap-2 app-radius-btn bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              إضافة موقع عمل
            </button>
          ) : tab === 'alerts' && unreadNotifCount > 0 ? (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              className="inline-flex items-center gap-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
            >
              <CheckCheck className="h-4 w-4" />
              تحديد الكل كمقروء
            </button>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {success && <SuccessBanner message={success} onDismiss={() => setSuccess('')} />}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setTab('locations')}
          className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'locations'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <MapPin className="h-4 w-4 shrink-0" style={{ color: tab === 'locations' ? 'var(--accent-text)' : undefined }} />
          <span>النطاق الجغرافي ({geofences.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('requests')}
          className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'requests'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Clock className="h-4 w-4 shrink-0" style={{ color: tab === 'requests' ? 'var(--accent-text)' : undefined }} />
          <span>طلبات التصحيح</span>
          {pendingCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500 text-white tabular-nums leading-none">
              {pendingCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setTab('alerts')}
          className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'alerts'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Bell className="h-4 w-4 shrink-0" style={{ color: tab === 'alerts' ? 'var(--accent-text)' : undefined }} />
          <span>الإشعارات الفورية</span>
          {unreadNotifCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500 text-white tabular-nums leading-none">
              {unreadNotifCount}
            </span>
          )}
        </button>
      </div>

      {/* Quick Company Code Banner for employee onboarding */}
      <div className="app-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            رمز الشركة لدخول الموظفين من الجوال
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-muted)] leading-relaxed">
            أضف بريد كل موظف في صفحة «الموظفون»، ثم أرسل له رمز الشركة ليدخل عبر تبويب «موظف» ويسجّل حضوره داخل النطاق.
          </p>
        </div>
        <div
          dir="ltr"
          className="px-3.5 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] font-mono text-sm font-bold text-[var(--accent-text)] tracking-wider shrink-0 self-start sm:self-center"
        >
          {org.code}
        </div>
      </div>

      {/* TAB 1: GEOFENCE LOCATIONS */}
      {tab === 'locations' && (
        loadingGeo ? (
          <div className="app-card p-8 text-center text-sm text-[var(--text-muted)]">
            جارٍ تحميل مواقع العمل...
          </div>
        ) : geofences.length === 0 ? (
          <EmptyState
            icon={<MapPin className="h-6 w-6" />}
            title="لم تحدد موقع عمل بعد"
            description="أضف موقع شركتك أو فرعك وحدد المسافة المسموحة بالأمتار حتى يتمكن الموظفون من تسجيل الحضور والانصراف داخل النطاق فقط."
            action={
              <button
                type="button"
                onClick={openNewGeofence}
                className="px-5 py-2.5 app-radius-btn bg-[var(--accent)] text-white text-sm font-semibold hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                تحديد أول موقع عمل
              </button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {geofences.map((geo) => (
              <div key={geo.id} className="app-card p-5 flex flex-col justify-between gap-4 min-w-0">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-[var(--text-primary)] truncate">
                        {geo.name}
                      </h3>
                      <span
                        className={`inline-block mt-1 text-xs font-semibold ${
                          geo.isActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {geo.isActive ? 'مفعّل للموظفين' : 'متوقف مؤقتاً'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditGeofence(geo)}
                        className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                        title="تعديل"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(geo)}
                        className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                        title="حذف"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {geo.addressNote && (
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {geo.addressNote}
                    </p>
                  )}

                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">النطاق المسموح</span>
                      <span className="font-bold text-[var(--accent-text)] tabular-nums">
                        {formatDistance(geo.radiusMeters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">الإحداثيات</span>
                      <span dir="ltr" className="font-mono text-[11px] text-[var(--text-primary)] tabular-nums truncate">
                        {geo.latitude.toFixed(5)}, {geo.longitude.toFixed(5)}
                      </span>
                    </div>
                  </div>
                </div>

                <a
                  href={buildGoogleMapsUrl(geo.latitude, geo.longitude)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 py-2 px-3 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  فتح الموقع على خرائط Google
                </a>
              </div>
            ))}
          </div>
        )
      )}

      {/* TAB 2: CORRECTION REQUESTS */}
      {tab === 'requests' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['pending', 'قيد الانتظار'],
                ['approved', 'مقبولة'],
                ['rejected', 'مرفوضة'],
                ['all', 'الكل'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setReqFilter(key)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                  reqFilter === key
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredRequests.length === 0 ? (
            <EmptyState
              icon={<Clock className="h-6 w-6" />}
              title="لا توجد طلبات تصحيح في هذا القسم"
              description="عندما يرسل موظف طلب تصحيح بصمة (بسبب انقطاع الإنترنت أو غيره) سيظهر هنا فوراً للموافقة أو الرفض."
            />
          ) : (
            <div className="space-y-3">
              {filteredRequests.map((req) => {
                const isPending = req.status === 'pending';
                const actionLabel = req.punchType === 'check_in' ? 'تسجيل حضور' : 'تسجيل انصراف';
                const statusBadge =
                  req.status === 'approved'
                    ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                    : req.status === 'rejected'
                      ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
                const statusLabel =
                  req.status === 'approved' ? 'مقبول' : req.status === 'rejected' ? 'مرفوض' : 'بانتظار قرارك';

                return (
                  <div key={req.id} className="app-card p-4 sm:p-5 space-y-3.5 min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                            {req.employeeName}
                          </h3>
                          <span className="text-xs font-mono text-[var(--text-muted)]">
                            {req.employeeCode}
                          </span>
                          {req.isOfflineSubmission && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              <WifiOff className="h-3.5 w-3.5" />
                              أُرسل بدون نت
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          <span
                            className={
                              req.punchType === 'check_in'
                                ? 'font-bold text-emerald-600 dark:text-emerald-400'
                                : 'font-bold text-rose-600 dark:text-rose-400'
                            }
                          >
                            {actionLabel}
                          </span>{' '}
                          · يوم{' '}
                          <span className="font-mono font-semibold" dir="ltr">{req.workDate}</span> · الساعة{' '}
                          <span className="font-mono font-bold text-[var(--text-primary)]" dir="ltr">
                            {req.requestedTime}
                          </span>
                        </p>
                      </div>

                      <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${statusBadge}`}>
                        {statusLabel}
                      </span>
                    </div>

                    <div className="rounded-xl bg-[var(--bg-subtle)]/75 border border-[var(--border-hairline)] p-3 text-xs text-[var(--text-primary)] leading-relaxed">
                      <span className="font-semibold text-[var(--text-muted)]">سبب الطلب: </span>
                      {req.reason}
                    </div>

                    {typeof req.latitude === 'number' && typeof req.longitude === 'number' && (
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
                        {typeof req.distanceMeters === 'number' && (
                          <span>المسافة وقت الطلب: {formatDistance(req.distanceMeters)}</span>
                        )}
                        <a
                          href={buildGoogleMapsUrl(req.latitude, req.longitude)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--accent-text)] font-semibold hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          عرض الموقع وقت الطلب
                        </a>
                      </div>
                    )}

                    {isPending ? (
                      <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          value={noteByReq[req.id] || ''}
                          onChange={(e) =>
                            setNoteByReq((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          placeholder="ملاحظة للموظف (اختياري)..."
                          className="flex-1 min-w-0 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={reviewingId === req.id}
                            onClick={() => void handleReviewRequest(req, 'approved')}
                            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 app-radius-btn bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                          >
                            <Check className="h-4 w-4" />
                            موافقة
                          </button>
                          <button
                            type="button"
                            disabled={reviewingId === req.id}
                            onClick={() => void handleReviewRequest(req, 'rejected')}
                            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 app-radius-btn border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                          >
                            <X className="h-4 w-4" />
                            رفض
                          </button>
                        </div>
                      </div>
                    ) : (
                      (req.ownerNote || req.reviewedAt) && (
                        <div className="text-[11px] text-[var(--text-muted)] pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                          <span>{req.ownerNote ? `ملاحظة الإدارة: ${req.ownerNote}` : 'تمت المراجعة'}</span>
                          {req.reviewedAt && (
                            <span className="font-mono" dir="ltr">{req.reviewedAt}</span>
                          )}
                        </div>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: LIVE OWNER NOTIFICATIONS */}
      {tab === 'alerts' && (
        notifications.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-6 w-6" />}
            title="لا توجد إشعارات بعد"
            description="بمجرد تسجيل أي موظف حضور أو انصراف من الجوال أو إرسال طلب تصحيح، سيصلك إشعار فوري هنا."
          />
        ) : (
          <div className="app-card divide-y divide-[var(--border-hairline)] overflow-hidden">
            {notifications.map((n) => (
              <div
                key={n.id}
                onClick={() => {
                  if (!n.isRead) void markNotificationRead(org.id, n.id);
                  if (n.type === 'correction_request') setTab('requests');
                }}
                className={`p-4 flex items-start gap-3 transition-colors cursor-pointer ${
                  n.isRead ? 'bg-[var(--bg-surface)]' : 'bg-[var(--accent-soft)]/50'
                } hover:bg-[var(--bg-subtle)]`}
              >
                <div
                  className="h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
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
                    <Clock className="h-4 w-4" />
                  ) : (
                    <MapPin className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] leading-relaxed">
                    {n.summary}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                    <span>{formatNotifTime(n.createdAt)}</span>
                    {!n.isRead && (
                      <span className="font-bold text-[var(--accent-text)]">جديد</span>
                    )}
                    {n.type === 'correction_request' && (
                      <span className="text-[var(--accent-text)]">اضغط للمراجعة</span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* Add/Edit Geofence Modal */}
      <Modal
        open={modalOpen}
        title={editingGeo ? 'تعديل الموقع الجغرافي' : 'إضافة موقع عمل ونطاق حضور'}
        onClose={() => setModalOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveGeofence} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
              اسم الموقع أو الفرع *
            </label>
            <input
              type="text"
              required
              value={geoForm.name}
              onChange={(e) => setGeoForm({ ...geoForm, name: e.target.value })}
              placeholder="مثال: الفرع الرئيسي - الرياض"
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <button
            type="button"
            disabled={locating}
            onClick={() => void handleCaptureGps()}
            className="w-full h-11 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            <Crosshair className="h-4 w-4" />
            {locating ? 'جارٍ التقاط موقعك عبر GPS...' : 'التقاط موقعي الحالي تلقائياً'}
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                خط العرض (Latitude) *
              </label>
              <input
                type="number"
                step="any"
                required
                dir="ltr"
                value={geoForm.latitude}
                onChange={(e) => setGeoForm({ ...geoForm, latitude: e.target.value })}
                placeholder="24.713600"
                className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-sm font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                خط الطول (Longitude) *
              </label>
              <input
                type="number"
                step="any"
                required
                dir="ltr"
                value={geoForm.longitude}
                onChange={(e) => setGeoForm({ ...geoForm, longitude: e.target.value })}
                placeholder="46.675300"
                className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-sm font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-[var(--text-primary)]">نطاق السماح (المسافة بالأمتار)</span>
              <span className="text-[var(--accent-text)] font-bold tabular-nums">
                {formatDistance(geoForm.radiusMeters)}
              </span>
            </div>
            <input
              type="range"
              min={30}
              max={2000}
              step={10}
              value={geoForm.radiusMeters}
              onChange={(e) => setGeoForm({ ...geoForm, radiusMeters: Number(e.target.value) })}
              className="w-full accent-[var(--accent)]"
            />
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>30 م (دقيق جداً)</span>
              <span>500 م</span>
              <span>2 كم</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
              وصف العنوان (اختياري)
            </label>
            <input
              type="text"
              value={geoForm.addressNote}
              onChange={(e) => setGeoForm({ ...geoForm, addressNote: e.target.value })}
              placeholder="مثال: طريق الملك فهد، الدور الثاني"
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm text-[var(--text-primary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={geoForm.isActive}
              onChange={(e) => setGeoForm({ ...geoForm, isActive: e.target.checked })}
              className="h-4 w-4 rounded accent-[var(--accent)]"
            />
            <span>تفعيل هذا النطاق لتسجيل حضور وانصراف الموظفين</span>
          </label>

          <div className="pt-3 flex items-center justify-end gap-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 app-radius-btn bg-[var(--accent)] text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : editingGeo ? 'حفظ التعديلات' : 'حفظ الموقع'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={!!confirmDelete}
        title="حذف الموقع الجغرافي"
        message={`هل أنت متأكد من حذف موقع «${confirmDelete?.name}»؟`}
        busy={busy}
        onConfirm={() => void handleDeleteGeofence()}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
};
