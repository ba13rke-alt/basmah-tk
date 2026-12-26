import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  History,
  Package,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { addDays } from '../lib/attendanceEngine';
import { downloadCsv } from '../lib/exportUtils';
import {
  assignOrgCode,
  ensureUniqueOrgCodesForAll,
  fetchAdminLoginLogs,
  fetchAllOrganizations,
  fetchAllPlans,
  findAvailableOrgCode,
  saveOfficialPlans,
  savePlan,
  syncAllOrgCodes,
  syncOrgCode,
  updateOrganizationSubscription,
} from '../lib/firestoreService';
import { formatReadableError } from '../lib/firebase';
import {
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  Modal,
  PageHeader,
  SuccessBanner,
} from '../components/UIPrimitives';
import {
  formatDeviceLimit,
  formatEmployeeLimit,
  OFFICIAL_PLANS,
  planSchema,
  type AdminLoginLog,
  type Organization,
  type Plan,
  type SubscriptionStatus,
} from '../types/models';

const SUB_LABELS: Record<SubscriptionStatus, { label: string; textClass: string }> = {
  pending: { label: 'بانتظار التفعيل', textClass: 'text-amber-700' },
  trial: { label: 'تجريبي', textClass: 'text-sky-700' },
  active: { label: 'نشط', textClass: 'text-[var(--accent-text)]' },
  expired: { label: 'منتهي', textClass: 'text-rose-700' },
  suspended: { label: 'معلّق', textClass: 'text-rose-700' },
};

export type AdminSection = 'orgs' | 'plans' | 'login_logs';

function formatLogTimestamp(raw: unknown): string {
  if (!raw) return '—';
  let date: Date | null = null;
  if (raw instanceof Date) {
    date = raw;
  } else if (typeof raw === 'object' && raw !== null && 'toDate' in raw && typeof (raw as { toDate?: unknown }).toDate === 'function') {
    date = (raw as { toDate: () => Date }).toDate();
  } else if (typeof raw === 'string' || typeof raw === 'number') {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date || Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('ar-SA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 16);
  }
}

function summarizeDevice(ua?: string): string {
  if (!ua) return 'غير معروف';
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iOS/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'macOS'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'متصفح';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua) && !/Edg\//i.test(ua)
      ? 'Chrome'
      : /Safari\//i.test(ua) && !/Chrome\//i.test(ua)
        ? 'Safari'
        : /Firefox\//i.test(ua)
          ? 'Firefox'
          : '';
  return browser ? `${os} · ${browser}` : os;
}

interface PlatformAdminViewProps {
  section?: AdminSection;
  onSectionChange?: (section: AdminSection) => void;
}

export const PlatformAdminView: React.FC<PlatformAdminViewProps> = ({
  section,
  onSectionChange,
}) => {
  const [internalTab, setInternalTab] = useState<AdminSection>('orgs');
  const isControlled = section !== undefined;
  const tab: AdminSection = isControlled ? section : internalTab;
  const setTab = (next: AdminSection) => {
    if (onSectionChange) onSectionChange(next);
    if (!isControlled) setInternalTab(next);
  };
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loginLogs, setLoginLogs] = useState<AdminLoginLog[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'active' | 'trial' | 'inactive'>('all');
  const [loginFilter, setLoginFilter] = useState<'all' | 'success' | 'unauthorized_attempt'>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [orgCodeSyncMap, setOrgCodeSyncMap] = useState<
    Record<string, { ok: boolean; code: string; error?: string }>
  >({});

  // Edit org subscription modal
  const [editingOrg, setEditingOrg] = useState<Organization | null>(null);
  const [subForm, setSubForm] = useState({
    code: '',
    planId: 'trial_default',
    planName: '',
    maxEmployees: 25,
    maxDevices: 5,
    subscriptionStatus: 'active' as SubscriptionStatus,
    subscriptionEndsAt: '',
  });

  // Plan modal
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [planForm, setPlanForm] = useState({
    name: '',
    code: '',
    priceMonthly: 0,
    currency: 'SAR',
    maxEmployees: 50,
    maxDevices: 5,
    durationDays: 30,
    description: '',
    isActive: true,
  });

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [orgList, planList, logsList] = await Promise.all([
        fetchAllOrganizations(),
        fetchAllPlans(false),
        fetchAdminLoginLogs(50),
      ]);
      setOrgs(orgList);
      setPlans(planList);
      setLoginLogs(logsList);
      if (orgList.length > 0) {
        void syncAllOrgCodes(orgList).then((res) => {
          setOrgCodeSyncMap(res.results);
          if (res.failed > 0) {
            const details = res.failedItems
              .map((item) => `${item.code}: ${item.error}`)
              .join(' | ');
            setError(`تعذّر تفعيل ${res.failed} رمز شركة: ${details}`);
          }
        });
      } else {
        setOrgCodeSyncMap({});
      }
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const availablePlans = plans.length > 0 ? plans : OFFICIAL_PLANS;

  const openEditOrg = (o: Organization, activateMode = false) => {
    const matchedPlan =
      plans.find((p) => p.id === o.planId) || OFFICIAL_PLANS.find((p) => p.id === o.planId);
    const today = new Date().toISOString().slice(0, 10);
    const durationDays = matchedPlan?.durationDays || 30;
    setEditingOrg(o);
    setSubForm({
      code: (o.code || '').trim().toUpperCase(),
      planId: o.planId,
      planName: matchedPlan?.name || o.planName,
      maxEmployees: activateMode && matchedPlan ? matchedPlan.maxEmployees : o.maxEmployees,
      maxDevices: activateMode && matchedPlan ? matchedPlan.maxDevices : o.maxDevices,
      subscriptionStatus: activateMode ? 'active' : o.subscriptionStatus,
      subscriptionEndsAt: activateMode ? addDays(today, durationDays) : o.subscriptionEndsAt,
    });
  };

  const applyPlanToOrgForm = (planId: string) => {
    const selected = availablePlans.find((p) => p.id === planId);
    if (!selected) {
      setSubForm((prev) => ({ ...prev, planId }));
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    setSubForm((prev) => ({
      ...prev,
      planId: selected.id,
      planName: selected.name,
      maxEmployees: selected.maxEmployees,
      maxDevices: selected.maxDevices,
      subscriptionEndsAt:
        editingOrg?.subscriptionStatus === 'pending'
          ? addDays(today, selected.durationDays)
          : prev.subscriptionEndsAt,
    }));
  };

  const handleSyncOfficialPlans = async () => {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await saveOfficialPlans(OFFICIAL_PLANS);
      setSuccess('تم حفظ واعتماد الباقات الرسمية الثلاث (الأساسية 125 · الثانوية 250 · البلاتينية 550) في قاعدة البيانات.');
      await loadData();
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncAllOrgCodes = async () => {
    if (orgs.length === 0) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const res = await syncAllOrgCodes(orgs);
      setOrgCodeSyncMap(res.results);
      if (res.failed === 0) {
        setSuccess(`تم تفعيل ومزامنة جميع رموز الشركات بنجاح (${res.synced} / ${orgs.length}).`);
      } else {
        const details = res.failedItems
          .map((item) => `${item.code}: ${item.error}`)
          .join(' | ');
        setError(`تم تفعيل ${res.synced} رمز وتعذّر ${res.failed}: ${details}`);
      }
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAssignUniqueCodesForAll = async () => {
    if (orgs.length === 0) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const res = await ensureUniqueOrgCodesForAll(orgs);
      setOrgCodeSyncMap(res.results);
      if (Object.keys(res.updatedCodes).length > 0) {
        setOrgs((prev) =>
          prev.map((o) =>
            res.updatedCodes[o.id] ? { ...o, code: res.updatedCodes[o.id] } : o,
          ),
        );
      }
      if (res.failed === 0) {
        setSuccess(
          `تم توحيد وتفعيل رموز فريدة لكل الشركات: تم توليد ${res.assigned} رمز جديد فريد · و${res.kept} شركة برمز فريد مفعّل.`,
        );
      } else {
        const details = res.failedItems
          .map((item) => `${item.code}: ${item.error}`)
          .join(' | ');
        setError(`تم توليد ${res.assigned} رمز وتفعيل ${res.kept}، وتعذّر ${res.failed}: ${details}`);
      }
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyOrgCode = async (o: Organization) => {
    const cleanCode = (o.code || '').trim().toUpperCase();
    try {
      await navigator.clipboard.writeText(cleanCode);
      setCopiedCodeId(o.id);
      setSuccess(`تم نسخ رمز الشركة «${o.name}»: ${cleanCode}`);
      window.setTimeout(() => setCopiedCodeId((prev) => (prev === o.id ? null : prev)), 2000);
    } catch {
      setError(`رمز الشركة هو: ${cleanCode}`);
    }
  };

  const handleSaveOrgSub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrg) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const desiredCode = subForm.code
        .trim()
        .replace(/[\u2010-\u2015]/g, '-')
        .toUpperCase();
      const oldCode = (editingOrg.code || '')
        .trim()
        .replace(/[\u2010-\u2015]/g, '-')
        .toUpperCase();

      await updateOrganizationSubscription({
        orgId: editingOrg.id,
        planId: subForm.planId,
        planName: subForm.planName.trim() || 'باقة مخصصة',
        maxEmployees: Number(subForm.maxEmployees),
        maxDevices: Number(subForm.maxDevices),
        subscriptionStatus: subForm.subscriptionStatus,
        subscriptionEndsAt: subForm.subscriptionEndsAt,
      });

      let finalCode = oldCode;
      if (desiredCode && desiredCode !== oldCode) {
        finalCode = await assignOrgCode({
          org: editingOrg,
          newCode: desiredCode,
        });
      } else {
        const syncRes = await syncOrgCode({
          id: editingOrg.id,
          name: editingOrg.name,
          code: oldCode,
        });
        if (!syncRes.ok) {
          throw new Error(syncRes.error || 'تعذّر تفعيل رمز الشركة الحالي. اضغط «توليد» لاختيار رمز فريد.');
        }
      }

      setEditingOrg(null);
      setSuccess(`تم تحديث اشتراك "${editingOrg.name}" وتفعيل الرمز الفريد (${finalCode}).`);
      await loadData();
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const openNewPlan = () => {
    setEditingPlan(null);
    setPlanForm({
      name: '',
      code: '',
      priceMonthly: 0,
      currency: 'SAR',
      maxEmployees: 50,
      maxDevices: 5,
      durationDays: 30,
      description: '',
      isActive: true,
    });
    setPlanModalOpen(true);
  };

  const openEditPlan = (p: Plan) => {
    setEditingPlan(p);
    setPlanForm({
      name: p.name,
      code: p.code,
      priceMonthly: p.priceMonthly,
      currency: p.currency,
      maxEmployees: p.maxEmployees,
      maxDevices: p.maxDevices,
      durationDays: p.durationDays,
      description: p.description || '',
      isActive: p.isActive,
    });
    setPlanModalOpen(true);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const parsed = planSchema.safeParse({
      ...planForm,
      priceMonthly: Number(planForm.priceMonthly),
      maxEmployees: Number(planForm.maxEmployees),
      maxDevices: Number(planForm.maxDevices),
      durationDays: Number(planForm.durationDays),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'تحقق من بيانات الباقة');
      return;
    }
    setBusy(true);
    try {
      await savePlan(parsed.data, editingPlan?.id);
      setPlanModalOpen(false);
      setSuccess(editingPlan ? 'تم تحديث الباقة.' : 'تم إنشاء الباقة بنجاح.');
      await loadData();
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const pendingCount = orgs.filter((o) => o.subscriptionStatus === 'pending').length;
  const activeCount = orgs.filter((o) => o.subscriptionStatus === 'active').length;
  const trialCount = orgs.filter((o) => o.subscriptionStatus === 'trial').length;
  const expiredCount = orgs.filter(
    (o) => o.subscriptionStatus === 'expired' || o.subscriptionStatus === 'suspended',
  ).length;

  const filteredOrgs = orgs.filter((o) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'pending') return o.subscriptionStatus === 'pending';
    if (statusFilter === 'active') return o.subscriptionStatus === 'active';
    if (statusFilter === 'trial') return o.subscriptionStatus === 'trial';
    return o.subscriptionStatus === 'expired' || o.subscriptionStatus === 'suspended';
  });

  const successLoginCount = loginLogs.filter((l) => l.status === 'success').length;
  const unauthLoginCount = loginLogs.filter((l) => l.status === 'unauthorized_attempt').length;
  const filteredLoginLogs = loginLogs.filter((l) =>
    loginFilter === 'all' ? true : l.status === loginFilter,
  );

  const handleExportLoginLogs = () => {
    downloadCsv(
      `admin-login-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      ['التاريخ والوقت', 'الحالة', 'البريد الإلكتروني', 'الاسم', 'طريقة الدخول', 'المسار', 'الجهاز'],
      filteredLoginLogs.map((l) => [
        formatLogTimestamp(l.createdAt),
        l.status === 'success' ? 'دخول ناجح' : 'محاولة غير مصرح بها',
        l.email,
        l.displayName,
        l.method === 'google' ? 'Google' : 'بريد وكلمة مرور',
        l.path,
        summarizeDevice(l.userAgentSummary),
      ]),
    );
  };

  return (
    <div>
      <PageHeader
        title={
          isControlled
            ? tab === 'orgs'
              ? 'المؤسسات والاشتراكات'
              : tab === 'plans'
                ? 'الباقات والخطط'
                : 'سجل تسجيل دخول الإدارة'
            : 'لوحة مدير المنصة'
        }
        subtitle={
          isControlled
            ? tab === 'orgs'
              ? 'متابعة جميع المؤسسات المسجّلة وتعديل حالات الاشتراكات وتواريخ الانتهاء والحدود'
              : tab === 'plans'
                ? 'إنشاء وتعديل باقات الاشتراك المعتمدة لتخصيصها للشركات والمؤسسات'
                : 'تتبع عمليات تسجيل الدخول الناجحة والمحاولات غير المصرح بها إلى بوابة الإدارة (/admin)'
            : 'إدارة جميع المؤسسات المسجّلة والباقات وحالات الاشتراكات وسجل دخول الإدارة'
        }
        actions={
          <>
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="inline-flex items-center gap-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              تحديث
            </button>
            {tab === 'orgs' && orgs.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleAssignUniqueCodesForAll}
                  disabled={busy || loading}
                  className="inline-flex items-center gap-2 app-radius-btn bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <ShieldCheck className="h-4 w-4" />
                  توليد رموز فريدة لكل شركة
                </button>
                <button
                  type="button"
                  onClick={handleSyncAllOrgCodes}
                  disabled={busy || loading}
                  className="inline-flex items-center gap-2 app-radius-btn border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-4 py-2 text-sm font-medium text-[var(--accent-text)] hover:opacity-90 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  مزامنة الرموز
                </button>
              </>
            )}
            {tab === 'login_logs' && filteredLoginLogs.length > 0 && (
              <button
                type="button"
                onClick={handleExportLoginLogs}
                className="inline-flex items-center gap-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                تصدير CSV
              </button>
            )}
            {tab === 'plans' && (
              <>
                <button
                  type="button"
                  onClick={handleSyncOfficialPlans}
                  disabled={busy}
                  className="inline-flex items-center gap-2 app-radius-btn border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-4 py-2 text-sm font-medium text-[var(--accent-text)] hover:bg-emerald-100 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  اعتماد الباقات الرسمية (3)
                </button>
                <button
                  type="button"
                  onClick={openNewPlan}
                  className="inline-flex items-center gap-2 app-radius-btn bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  إضافة باقة
                </button>
              </>
            )}
          </>
        }
      />

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {success && <SuccessBanner message={success} onDismiss={() => setSuccess('')} />}

      {/* KPI Strip */}
      {tab !== 'login_logs' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <button
            type="button"
            onClick={() => {
              setTab('orgs');
              setStatusFilter('all');
            }}
            className={`text-right bg-[var(--bg-surface)] border app-radius-card p-4 cursor-pointer transition-colors ${
              statusFilter === 'all' && tab === 'orgs' ? 'border-[#0B1F3A]/40' : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="text-xs text-[var(--text-muted)]">إجمالي المؤسسات</div>
            <div className="mt-1.5 text-2xl font-bold text-[#0B1F3A] tabular-nums">{orgs.length}</div>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('orgs');
              setStatusFilter('pending');
            }}
            className={`text-right bg-[var(--bg-surface)] border app-radius-card p-4 cursor-pointer transition-colors ${
              statusFilter === 'pending' && tab === 'orgs' ? 'border-amber-500/60' : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="text-xs text-[var(--text-muted)]">طلبات بانتظار التفعيل</div>
            <div className="mt-1.5 text-2xl font-bold text-amber-700 tabular-nums">{pendingCount}</div>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('orgs');
              setStatusFilter('active');
            }}
            className={`text-right bg-[var(--bg-surface)] border app-radius-card p-4 cursor-pointer transition-colors ${
              statusFilter === 'active' && tab === 'orgs' ? 'border-[var(--accent)]/60' : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="text-xs text-[var(--text-muted)]">اشتراكات نشطة</div>
            <div className="mt-1.5 text-2xl font-bold text-[var(--accent-text)] tabular-nums">{activeCount}</div>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('orgs');
              setStatusFilter('inactive');
            }}
            className={`text-right bg-[var(--bg-surface)] border app-radius-card p-4 cursor-pointer transition-colors ${
              statusFilter === 'inactive' && tab === 'orgs' ? 'border-rose-500/60' : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="text-xs text-[var(--text-muted)]">منتهية / معلّقة</div>
            <div className="mt-1.5 text-2xl font-bold text-rose-700 tabular-nums">{expiredCount}</div>
          </button>
        </div>
      )}

      {/* Tabs (shown only when used standalone without sidebar navigation) */}
      {!isControlled && (
        <div className="mb-5 inline-flex items-center gap-1 p-1 bg-slate-200/70 app-radius-btn">
          <button
            type="button"
            onClick={() => setTab('orgs')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'orgs' ? 'bg-[var(--bg-surface)] text-[#0B1F3A] shadow-xs' : 'text-[var(--text-secondary)]'
            }`}
          >
            المؤسسات ({orgs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('plans')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'plans' ? 'bg-[var(--bg-surface)] text-[#0B1F3A] shadow-xs' : 'text-[var(--text-secondary)]'
            }`}
          >
            الباقات ({plans.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('login_logs')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'login_logs' ? 'bg-[var(--bg-surface)] text-[#0B1F3A] shadow-xs' : 'text-[var(--text-secondary)]'
            }`}
          >
            سجل الدخول ({loginLogs.length})
          </button>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : tab === 'orgs' ? (
        orgs.length === 0 ? (
          <EmptyState
            icon={<Building2 className="h-6 w-6" />}
            title="لا توجد مؤسسات مسجّلة بعد"
            description="ستظهر هنا كل مؤسسة تقوم بالتسجيل وطلب الاشتراك عبر الصفحة الرئيسية."
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { id: 'all', label: `الكل (${orgs.length})` },
                { id: 'pending', label: `بانتظار التفعيل (${pendingCount})` },
                { id: 'active', label: `نشطة (${activeCount})` },
                { id: 'trial', label: `تجريبية (${trialCount})` },
                { id: 'inactive', label: `منتهية / معلّقة (${expiredCount})` },
              ].map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setStatusFilter(chip.id as typeof statusFilter)}
                  className={`px-3 py-1.5 app-radius-btn border font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    statusFilter === chip.id
                      ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                      : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {filteredOrgs.length === 0 ? (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-8 text-center text-sm text-[var(--text-muted)]">
                لا توجد مؤسسات مطابقة لهذه الحالة حاليًا.
              </div>
            ) : (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card overflow-x-auto">
                <table className="w-full text-sm text-right border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/80 text-xs font-semibold text-[var(--text-secondary)]">
                      <th className="py-3 px-4 whitespace-nowrap">المؤسسة</th>
                      <th className="py-3 px-4 whitespace-nowrap">المالك والتواصل</th>
                      <th className="py-3 px-4 whitespace-nowrap">الباقة المطلوبة</th>
                      <th className="py-3 px-4 whitespace-nowrap">الحدود</th>
                      <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                      <th className="py-3 px-4 whitespace-nowrap">تاريخ الانتهاء / الطلب</th>
                      <th className="py-3 px-4 whitespace-nowrap text-left">إدارة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {filteredOrgs.map((o) => {
                      const st = SUB_LABELS[o.subscriptionStatus];
                      const isPending = o.subscriptionStatus === 'pending';
                      return (
                        <tr
                          key={o.id}
                          className={isPending ? 'bg-amber-500/10/40 hover:bg-amber-500/10/70' : 'hover:bg-[var(--bg-subtle)]/60'}
                        >
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#0B1F3A]">{o.name}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-[var(--text-muted)]" dir="ltr">
                              <span>{o.code}</span>
                              <button
                                type="button"
                                onClick={() => void handleCopyOrgCode(o)}
                                title="نسخ رمز الشركة"
                                className="inline-flex items-center justify-center rounded p-0.5 hover:bg-[var(--bg-subtle)] hover:text-[var(--accent-text)] cursor-pointer"
                              >
                                {copiedCodeId === o.id ? (
                                  <Check className="h-3 w-3 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                              {orgCodeSyncMap[o.id]?.ok === true && (
                                <span dir="rtl" className="text-[10px] font-sans font-semibold text-emerald-600 dark:text-emerald-400">
                                  مفعّل
                                </span>
                              )}
                              {orgCodeSyncMap[o.id]?.ok === false && (
                                <span
                                  dir="rtl"
                                  title={orgCodeSyncMap[o.id]?.error || ''}
                                  className="text-[10px] font-sans font-semibold text-rose-600 dark:text-rose-400"
                                >
                                  غير مفعّل
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono text-xs text-[var(--text-secondary)]" dir="ltr">
                              {o.ownerEmail}
                            </div>
                            {o.contactPhone && (
                              <div className="font-mono text-[11px] text-[var(--text-muted)] mt-0.5" dir="ltr">
                                {o.contactPhone}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs text-[var(--text-primary)]">{o.planName}</td>
                          <td className="py-3 px-4 text-xs text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                            {formatEmployeeLimit(o.maxEmployees)} موظف · {formatDeviceLimit(o.maxDevices)} جهاز
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className={`text-xs font-semibold ${st.textClass}`}>{st.label}</span>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-[var(--text-secondary)] whitespace-nowrap">
                            {o.subscriptionEndsAt}
                          </td>
                          <td className="py-3 px-4 text-left whitespace-nowrap">
                            {isPending ? (
                              <button
                                type="button"
                                onClick={() => openEditOrg(o, true)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 app-radius-btn bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                تفعيل الاشتراك
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEditOrg(o)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 app-radius-btn border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                تعديل الاشتراك
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )
      ) : tab === 'plans' ? (
        plans.length === 0 ? (
          <EmptyState
            icon={<Package className="h-6 w-6" />}
            title="الباقات الرسمية جاهزة للاعتماد"
            description="الأساسية (أقل من 5 موظفين · 125 ر.س) · الثانوية (حتى 25 موظفًا · 250 ر.س) · البلاتينية (بدون حد · 550 ر.س)."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={handleSyncOfficialPlans}
                  disabled={busy}
                  className="px-4 py-2 app-radius-btn bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer"
                >
                  اعتماد الباقات الرسمية الثلاث
                </button>
                <button
                  type="button"
                  onClick={openNewPlan}
                  className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] text-sm font-medium hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  إضافة باقة مخصصة
                </button>
              </div>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {plans.map((p) => (
              <div key={p.id} className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-base font-bold text-[#0B1F3A]">{p.name}</h3>
                    <p className="text-xs font-mono text-[var(--text-muted)] mt-0.5">{p.code}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditPlan(p)}
                    className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    title="تعديل"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-4 text-2xl font-bold text-[#0B1F3A] tabular-nums">
                  {p.priceMonthly} <span className="text-xs font-normal text-[var(--text-muted)]">{p.currency} / {p.durationDays} يومًا</span>
                </div>
                {p.description && <p className="mt-2 text-xs text-[var(--text-secondary)]">{p.description}</p>}
                <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] space-y-1.5 text-xs text-[var(--text-secondary)] tabular-nums">
                  <div>الحد الأقصى للموظفين: <strong>{formatEmployeeLimit(p.maxEmployees)}</strong></div>
                  <div>الحد الأقصى للأجهزة: <strong>{formatDeviceLimit(p.maxDevices)}</strong></div>
                  <div>الحالة: <strong className={p.isActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'}>{p.isActive ? 'متاحة' : 'مخفية'}</strong></div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : null}

      {!loading && tab === 'login_logs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">إجمالي السجل</div>
              <div className="mt-1 text-xl font-bold text-[var(--text-primary)] tabular-nums">{loginLogs.length}</div>
            </div>
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">دخول ناجح</div>
              <div className="mt-1 text-xl font-bold text-[var(--accent-text)] tabular-nums">{successLoginCount}</div>
            </div>
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">غير مصرح به</div>
              <div className="mt-1 text-xl font-bold text-rose-600 dark:text-rose-400 tabular-nums">{unauthLoginCount}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {[
              { id: 'all', label: `الكل (${loginLogs.length})` },
              { id: 'success', label: `دخول ناجح (${successLoginCount})` },
              { id: 'unauthorized_attempt', label: `محاولات غير مصرح بها (${unauthLoginCount})` },
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setLoginFilter(chip.id as typeof loginFilter)}
                className={`px-3 py-1.5 app-radius-btn border font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  loginFilter === chip.id
                    ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                    : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {filteredLoginLogs.length === 0 ? (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title="لا توجد عمليات دخول مسجّلة بعد"
              description="سيتم تسجيل كل عملية دخول ناجحة أو محاولة غير مصرح بها إلى بوابة الإدارة (/admin) تلقائياً."
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card overflow-x-auto">
                <table className="w-full text-sm text-right border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/80 text-xs font-semibold text-[var(--text-secondary)]">
                      <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                      <th className="py-3 px-4 whitespace-nowrap">الحساب</th>
                      <th className="py-3 px-4 whitespace-nowrap">طريقة الدخول</th>
                      <th className="py-3 px-4 whitespace-nowrap">الجهاز / المتصفح</th>
                      <th className="py-3 px-4 whitespace-nowrap">المسار</th>
                      <th className="py-3 px-4 whitespace-nowrap">التاريخ والوقت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {filteredLoginLogs.map((log) => {
                      const ok = log.status === 'success';
                      return (
                        <tr key={log.id} className="hover:bg-[var(--bg-subtle)]/60">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                                ok ? 'text-[var(--accent-text)]' : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {ok ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                              {ok ? 'دخول ناجح' : 'غير مصرح'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-[var(--text-primary)] text-xs">{log.displayName}</div>
                            <div className="font-mono text-[11px] text-[var(--text-muted)]" dir="ltr">
                              {log.email}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                            {log.method === 'google' ? 'Google' : 'بريد وكلمة مرور'}
                          </td>
                          <td className="py-3 px-4 text-xs text-[var(--text-secondary)] whitespace-nowrap" dir="ltr">
                            {summarizeDevice(log.userAgentSummary)}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-[var(--text-muted)] whitespace-nowrap" dir="ltr">
                            {log.path}
                          </td>
                          <td className="py-3 px-4 text-xs text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                            {formatLogTimestamp(log.createdAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card List */}
              <div className="md:hidden space-y-2.5">
                {filteredLoginLogs.map((log) => {
                  const ok = log.status === 'success';
                  return (
                    <div
                      key={log.id}
                      className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            ok ? 'text-[var(--accent-text)]' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {ok ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                          {ok ? 'دخول ناجح' : 'محاولة غير مصرح بها'}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          {formatLogTimestamp(log.createdAt)}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                          {log.displayName}
                        </div>
                        <div className="font-mono text-xs text-[var(--text-muted)] truncate" dir="ltr">
                          {log.email}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)]">
                        <span>{log.method === 'google' ? 'Google' : 'بريد وكلمة مرور'}</span>
                        <span dir="ltr">{summarizeDevice(log.userAgentSummary)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Edit Org Subscription Modal */}
      <Modal
        open={!!editingOrg}
        title={editingOrg ? `إدارة اشتراك: ${editingOrg.name}` : ''}
        onClose={() => setEditingOrg(null)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveOrgSub} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
              رمز الشركة الفريد (لدخول الموظفين)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                required
                dir="ltr"
                value={subForm.code}
                onChange={(e) =>
                  setSubForm({
                    ...subForm,
                    code: e.target.value
                      .replace(/[\u2010-\u2015]/g, '-')
                      .toUpperCase()
                      .replace(/[^A-Z0-9_-]/g, ''),
                  })
                }
                placeholder="BT-7K4M9Q"
                className="flex-1 app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono font-semibold"
              />
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const reserved = new Set(
                    orgs
                      .filter((item) => item.id !== editingOrg?.id)
                      .map((item) => (item.code || '').trim().toLowerCase()),
                  );
                  const fresh = await findAvailableOrgCode(reserved, true);
                  setSubForm((prev) => ({ ...prev, code: fresh }));
                }}
                className="px-3 py-2 app-radius-btn border border-[var(--accent)]/35 bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent-text)] hover:opacity-90 cursor-pointer whitespace-nowrap"
              >
                توليد رمز
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              رمز موحّد وفريد لا يتكرر لأي شركة أخرى — يستخدمه موظفو هذه الشركة فقط لتسجيل الدخول.
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">اختر من الباقات</label>
            <select
              value={subForm.planId}
              onChange={(e) => applyPlanToOrgForm(e.target.value)}
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            >
              <option value="trial_default">تجريبية / مخصصة</option>
              {availablePlans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.priceMonthly} {p.currency} ({formatEmployeeLimit(p.maxEmployees)} موظف · {formatDeviceLimit(p.maxDevices)} جهاز)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">اسم الباقة الظاهر</label>
            <input
              type="text"
              required
              value={subForm.planName}
              onChange={(e) => setSubForm({ ...subForm, planName: e.target.value })}
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">الحد الأقصى للموظفين</label>
              <input
                type="number"
                min={1}
                max={100000}
                value={subForm.maxEmployees}
                onChange={(e) => setSubForm({ ...subForm, maxEmployees: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">الحد الأقصى للأجهزة</label>
              <input
                type="number"
                min={1}
                max={5000}
                value={subForm.maxDevices}
                onChange={(e) => setSubForm({ ...subForm, maxDevices: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">حالة الاشتراك</label>
              <select
                value={subForm.subscriptionStatus}
                onChange={(e) =>
                  setSubForm({ ...subForm, subscriptionStatus: e.target.value as SubscriptionStatus })
                }
                className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="pending">بانتظار التفعيل</option>
                <option value="trial">تجريبي</option>
                <option value="active">نشط</option>
                <option value="expired">منتهي</option>
                <option value="suspended">معلّق</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">تاريخ الانتهاء</label>
              <input
                type="date"
                required
                value={subForm.subscriptionEndsAt}
                onChange={(e) => setSubForm({ ...subForm, subscriptionEndsAt: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="pt-3 flex justify-end gap-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setEditingOrg(null)}
              className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] text-sm text-[var(--text-secondary)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 app-radius-btn bg-[#0B1F3A] text-sm font-medium text-white hover:bg-[#112C52] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : 'حفظ الاشتراك'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Plan Modal */}
      <Modal
        open={planModalOpen}
        title={editingPlan ? 'تعديل الباقة' : 'إضافة باقة جديدة'}
        onClose={() => setPlanModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSavePlan} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">اسم الباقة *</label>
              <input
                type="text"
                required
                value={planForm.name}
                onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                placeholder="الأعمال"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">رمز الباقة *</label>
              <input
                type="text"
                required
                dir="ltr"
                value={planForm.code}
                onChange={(e) => setPlanForm({ ...planForm, code: e.target.value.toUpperCase() })}
                placeholder="BUSINESS"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">السعر</label>
              <input
                type="number"
                min={0}
                value={planForm.priceMonthly}
                onChange={(e) => setPlanForm({ ...planForm, priceMonthly: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">العملة</label>
              <input
                type="text"
                dir="ltr"
                value={planForm.currency}
                onChange={(e) => setPlanForm({ ...planForm, currency: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">المدة (يوم)</label>
              <input
                type="number"
                min={1}
                value={planForm.durationDays}
                onChange={(e) => setPlanForm({ ...planForm, durationDays: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">الحد الأقصى للموظفين</label>
              <input
                type="number"
                min={1}
                value={planForm.maxEmployees}
                onChange={(e) => setPlanForm({ ...planForm, maxEmployees: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">الحد الأقصى للأجهزة</label>
              <input
                type="number"
                min={1}
                value={planForm.maxDevices}
                onChange={(e) => setPlanForm({ ...planForm, maxDevices: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={planForm.isActive}
              onChange={(e) => setPlanForm({ ...planForm, isActive: e.target.checked })}
              className="h-4 w-4 rounded border-[var(--border-strong)] text-emerald-600"
            />
            <span>الباقة متاحة ونشطة للتخصيص</span>
          </label>

          <div className="pt-3 flex justify-end gap-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setPlanModalOpen(false)}
              className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] text-sm text-[var(--text-secondary)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 app-radius-btn bg-[var(--accent)] text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : 'حفظ الباقة'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
