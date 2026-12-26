import React, { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../lib/appearance';
import { Building2, Check, Copy, Download, MapPin, Pencil, Plus, RefreshCw, Search, Trash2, Users } from 'lucide-react';
import {
  ConfirmModal,
  EmptyState,
  ErrorBanner,
  Modal,
  PageHeader,
  SuccessBanner,
} from '../components/UIPrimitives';
import {
  assignOrgCode,
  deleteDepartment,
  deleteEmployee,
  saveDepartment,
  saveEmployee,
  syncEmployeeInvite,
  syncOrgCode,
} from '../lib/firestoreService';
import { formatReadableError } from '../lib/firebase';
import { downloadCsv } from '../lib/exportUtils';
import {
  departmentSchema,
  employeeSchema,
  formatEmployeeLimit,
  UNLIMITED_EMPLOYEES,
  type Department,
  type Employee,
  type GeofenceLocation,
  type Organization,
  type Shift,
} from '../types/models';

interface EmployeesViewProps {
  org: Organization;
  employees: Employee[];
  departments: Department[];
  shifts: Shift[];
  geofences: GeofenceLocation[];
  onReload: () => Promise<void>;
  onOrgCodeChanged?: (newCode: string) => void;
}

export const EmployeesView: React.FC<EmployeesViewProps> = ({
  org,
  employees,
  departments,
  shifts,
  geofences,
  onReload,
  onOrgCodeChanged,
}) => {
  const { t, fmt } = useI18n();
  const [tab, setTab] = useState<'employees' | 'departments'>('employees');
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  // Employee modal
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [empForm, setEmpForm] = useState({
    employeeCode: '',
    deviceUserId: '',
    fullName: '',
    departmentId: '',
    shiftId: '',
    geofenceId: '',
    jobTitle: '',
    phone: '',
    email: '',
    hireDate: '',
    status: 'active' as 'active' | 'inactive',
  });

  // Department modal
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deptForm, setDeptForm] = useState({
    name: '',
    code: '',
    managerName: '',
    description: '',
  });

  const [confirmDelete, setConfirmDelete] = useState<{
    type: 'employee' | 'department';
    id: string;
    label: string;
    email?: string;
  } | null>(null);
  const [copiedEmpId, setCopiedEmpId] = useState<string | null>(null);
  const [copiedOrgCode, setCopiedOrgCode] = useState(false);
  const [codeSyncState, setCodeSyncState] = useState<'idle' | 'syncing' | 'ok' | 'error'>('idle');
  const [codeSyncError, setCodeSyncError] = useState('');

  const ensureCodeSynced = async (showBanner = false) => {
    setCodeSyncState('syncing');
    setCodeSyncError('');
    const res = await syncOrgCode(org);
    if (res.ok) {
      setCodeSyncState('ok');
      if (showBanner) setSuccess(`رمز الشركة (${res.code}) مفعّل وجاهز لدخول الموظفين.`);
    } else {
      setCodeSyncState('error');
      setCodeSyncError(res.error || 'تعذّر تفعيل رمز الشركة.');
      if (showBanner) setError(res.error || 'تعذّر تفعيل رمز الشركة.');
    }
    return res;
  };

  useEffect(() => {
    void ensureCodeSynced(false);
  }, [org.id, org.code, org.name]);

  const handleCopyOrgCode = async () => {
    const cleanCode = org.code.trim().toUpperCase();
    await ensureCodeSynced(false);
    try {
      await navigator.clipboard.writeText(cleanCode);
      setCopiedOrgCode(true);
      setSuccess(`تم نسخ رمز الشركة: ${cleanCode}`);
      window.setTimeout(() => setCopiedOrgCode(false), 2000);
    } catch {
      setError(`تعذّر النسخ التلقائي — رمز الشركة هو: ${cleanCode}`);
    }
  };

  const handleGenerateUniqueCode = async () => {
    setCodeSyncState('syncing');
    setCodeSyncError('');
    setError('');
    setSuccess('');
    try {
      const nextCode = await assignOrgCode({ org });
      onOrgCodeChanged?.(nextCode);
      setCodeSyncState('ok');
      setSuccess(`تم توليد وتفعيل رمز فريد جديد لشركتك: ${nextCode}`);
    } catch (err) {
      const message = formatReadableError(err);
      setCodeSyncState('error');
      setCodeSyncError(message);
      setError(message);
    }
  };

  const handleCopyEmployeeAccess = async (emp: Employee) => {
    setError('');
    const codeRes = await ensureCodeSynced(false);
    if (emp.email?.trim()) {
      try {
        await syncEmployeeInvite(org.id, emp.id, {
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          email: emp.email,
          status: emp.status,
        });
      } catch (err) {
        setError(formatReadableError(err));
        return;
      }
    }
    const cleanCode = codeRes.code || org.code.trim().toUpperCase();
    const text = [
      `بيانات دخولك إلى بصمة تك (${org.name}):`,
      `رمز الشركة: ${cleanCode}`,
      `البريد الإلكتروني المعتمد: ${emp.email || '—'}`,
      `الرقم الوظيفي: ${emp.employeeCode}`,
      `ادخل من تبويب «موظف» وأدخل رمز الشركة ثم سجّل بحساب Google المعتمد.`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedEmpId(emp.id);
      setSuccess(
        codeRes.ok
          ? `تم تفعيل ونسخ بيانات دخول الموظف «${emp.fullName}». أرسلها له عبر واتساب.`
          : `تم نسخ بيانات «${emp.fullName}» لكن تعذّر تفعيل رمز الشركة: ${codeRes.error || ''}`,
      );
      window.setTimeout(() => setCopiedEmpId((prev) => (prev === emp.id ? null : prev)), 2200);
    } catch {
      setError('تعذّر النسخ التلقائي — رمز الشركة هو: ' + cleanCode);
    }
  };

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s.name])), [shifts]);
  const geofenceMap = useMemo(() => new Map(geofences.map((g) => [g.id, g])), [geofences]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((e) => {
      if (deptFilter !== 'all' && e.departmentId !== deptFilter) return false;
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.fullName.toLowerCase().includes(q) ||
        e.employeeCode.toLowerCase().includes(q) ||
        (e.deviceUserId || '').toLowerCase().includes(q) ||
        (e.jobTitle || '').toLowerCase().includes(q)
      );
    });
  }, [employees, search, deptFilter, statusFilter]);

  const filteredDepartments = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return departments;
    return departments.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.code.toLowerCase().includes(q) ||
        (d.managerName || '').toLowerCase().includes(q),
    );
  }, [departments, search]);

  const openNewEmployee = () => {
    setEditingEmp(null);
    setEmpForm({
      employeeCode: '',
      deviceUserId: '',
      fullName: '',
      departmentId: departments[0]?.id || '',
      shiftId: shifts[0]?.id || '',
      geofenceId: '',
      jobTitle: '',
      phone: '',
      email: '',
      hireDate: new Date().toISOString().slice(0, 10),
      status: 'active',
    });
    setEmpModalOpen(true);
  };

  const openEditEmployee = (emp: Employee) => {
    setEditingEmp(emp);
    setEmpForm({
      employeeCode: emp.employeeCode,
      deviceUserId: emp.deviceUserId || '',
      fullName: emp.fullName,
      departmentId: emp.departmentId,
      shiftId: emp.shiftId,
      geofenceId: emp.geofenceId || '',
      jobTitle: emp.jobTitle || '',
      phone: emp.phone || '',
      email: emp.email || '',
      hireDate: emp.hireDate || '',
      status: emp.status,
    });
    setEmpModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!editingEmp && org.maxEmployees < UNLIMITED_EMPLOYEES && employees.length >= org.maxEmployees) {
      setError(`وصلت إلى الحد الأقصى للموظفين في باقتك الحالية (${org.maxEmployees}). تواصل مع مدير المنصة للترقية.`);
      return;
    }

    const parsed = employeeSchema.safeParse(empForm);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'تحقق من بيانات الموظف');
      return;
    }

    // Duplicate employeeCode guard
    const dupCode = employees.find(
      (item) =>
        item.employeeCode.toLowerCase() === parsed.data.employeeCode.toLowerCase() &&
        item.id !== editingEmp?.id,
    );
    if (dupCode) {
      setError(`الرقم الوظيفي ${parsed.data.employeeCode} مستخدم لموظف آخر (${dupCode.fullName}).`);
      return;
    }

    setBusy(true);
    try {
      await saveEmployee(org.id, parsed.data, editingEmp?.id, editingEmp?.email);
      if (parsed.data.email?.trim()) {
        await syncOrgCode(org);
      }
      await onReload();
      setEmpModalOpen(false);
      setSuccess(editingEmp ? 'تم تحديث بيانات الموظف.' : 'تمت إضافة الموظف بنجاح.');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const openNewDept = () => {
    setEditingDept(null);
    setDeptForm({ name: '', code: '', managerName: '', description: '' });
    setDeptModalOpen(true);
  };

  const openEditDept = (dept: Department) => {
    setEditingDept(dept);
    setDeptForm({
      name: dept.name,
      code: dept.code,
      managerName: dept.managerName || '',
      description: dept.description || '',
    });
    setDeptModalOpen(true);
  };

  const handleSaveDept = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    const parsed = departmentSchema.safeParse(deptForm);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'تحقق من بيانات القسم');
      return;
    }

    setBusy(true);
    try {
      await saveDepartment(org.id, parsed.data, editingDept?.id);
      await onReload();
      setDeptModalOpen(false);
      setSuccess(editingDept ? 'تم تحديث بيانات القسم.' : 'تمت إضافة القسم بنجاح.');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    setError('');
    try {
      if (confirmDelete.type === 'employee') {
        await deleteEmployee(org.id, confirmDelete.id, confirmDelete.email);
        setSuccess('تم حذف الموظف.');
      } else {
        await deleteDepartment(org.id, confirmDelete.id);
        setSuccess('تم حذف القسم.');
      }
      await onReload();
      setConfirmDelete(null);
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const exportEmployeesCsv = () => {
    downloadCsv(
      `employees_${org.code}_${new Date().toISOString().slice(0, 10)}.csv`,
      ['الرقم الوظيفي', 'معرف الجهاز', 'الاسم', 'القسم', 'جدول الدوام', 'الموقع المسموح', 'المسمى', 'الجوال', 'الحالة'],
      filteredEmployees.map((e) => [
        e.employeeCode,
        e.deviceUserId || '',
        e.fullName,
        deptMap.get(e.departmentId) || 'غير محدد',
        shiftMap.get(e.shiftId) || 'غير محدد',
        e.geofenceId ? geofenceMap.get(e.geofenceId)?.name || 'موقع محذوف' : 'جميع المواقع المفعّلة',
        e.jobTitle || '',
        e.phone || '',
        e.status === 'active' ? 'نشط' : 'غير نشط',
      ]),
    );
  };

  return (
    <div>
      <PageHeader
        title={t.pages.employeesTitle}
        subtitle={fmt(t.pages.employeesSubtitle, {
          used: employees.length,
          max: formatEmployeeLimit(org.maxEmployees),
          depts: departments.length,
        })}
        actions={
          <>
            {tab === 'employees' && employees.length > 0 && (
              <button
                type="button"
                onClick={exportEmployeesCsv}
                className="inline-flex items-center gap-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                تصدير CSV
              </button>
            )}
            <button
              type="button"
              onClick={tab === 'employees' ? openNewEmployee : openNewDept}
              className="inline-flex items-center gap-2 app-radius-btn bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              {tab === 'employees' ? 'إضافة موظف' : 'إضافة قسم'}
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {success && <SuccessBanner message={success} onDismiss={() => setSuccess('')} />}

      {tab === 'employees' && (
        <div className="mb-4 app-card p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">رمز الشركة لدخول الموظفين:</span>
              <span
                dir="ltr"
                className="font-mono font-bold text-sm px-2.5 py-0.5 rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)] tracking-wide select-all"
              >
                {org.code.trim().toUpperCase()}
              </span>
              {codeSyncState === 'ok' && (
                <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  مفعّل وجاهز
                </span>
              )}
              {codeSyncState === 'syncing' && (
                <span className="text-[11px] text-[var(--text-muted)]">جارٍ التحقق...</span>
              )}
              {codeSyncState === 'error' && (
                <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  غير مفعّل
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-muted)] leading-relaxed">
              {codeSyncError
                ? codeSyncError
                : 'رمز ثابت خاص بشركتك لا يتغير — يستخدمه الموظف مع بريده الإلكتروني المضاف في بياناته لتسجيل الدخول من تبويب «موظف».'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {codeSyncState === 'error' && (
              <button
                type="button"
                onClick={() => void handleGenerateUniqueCode()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 app-radius-btn border border-[var(--accent)]/35 bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent-text)] hover:opacity-90 cursor-pointer whitespace-nowrap"
              >
                إصلاح الرمز
              </button>
            )}
            <button
              type="button"
              disabled={codeSyncState === 'syncing'}
              onClick={() => void ensureCodeSynced(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${codeSyncState === 'syncing' ? 'animate-spin' : ''}`} />
              تحديث الحالة
            </button>
            <button
              type="button"
              onClick={() => void handleCopyOrgCode()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 app-radius-btn bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              {copiedOrgCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              نسخ الرمز
            </button>
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="mb-5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 app-radius-btn self-start">
          <button
            type="button"
            onClick={() => setTab('employees')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'employees'
                ? 'bg-[var(--bg-surface)] text-[#0B1F3A] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            الموظفون ({employees.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('departments')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'departments'
                ? 'bg-[var(--bg-surface)] text-[#0B1F3A] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            الأقسام ({departments.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:w-64">
            <Search className="h-4 w-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                tab === 'employees'
                  ? 'ابحث بالاسم، الرقم، أو معرف البصمة...'
                  : 'ابحث باسم القسم أو رمزه...'
              }
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] pr-9 pl-3 py-2 text-sm text-[var(--text-primary)] focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            />
          </div>

          {tab === 'employees' && (
            <>
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-emerald-600 focus:outline-none"
              >
                <option value="all">كل الأقسام</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-emerald-600 focus:outline-none"
              >
                <option value="all">كل الحالات</option>
                <option value="active">نشط</option>
                <option value="inactive">غير نشط</option>
              </select>
            </>
          )}
        </div>
      </div>

      {tab === 'employees' ? (
        filteredEmployees.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title={employees.length === 0 ? 'لا يوجد موظفون مضافون بعد' : 'لا توجد نتائج مطابقة للبحث'}
            description={
              employees.length === 0
                ? 'أضف أول موظف واربطه بالقسم وجدول الدوام ومعرف جهاز البصمة (إن وجد).'
                : 'جرّب تغيير كلمة البحث أو إعادة ضبط فلاتر القسم والحالة.'
            }
            action={
              employees.length === 0 ? (
                <button
                  type="button"
                  onClick={openNewEmployee}
                  className="px-4 py-2 app-radius-btn bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  إضافة أول موظف
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card overflow-x-auto">
            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/80 text-xs font-semibold text-[var(--text-secondary)]">
                  <th className="py-3 px-4 whitespace-nowrap">الرقم الوظيفي</th>
                  <th className="py-3 px-4 whitespace-nowrap">اسم الموظف</th>
                  <th className="py-3 px-4 whitespace-nowrap">معرف الجهاز</th>
                  <th className="py-3 px-4 whitespace-nowrap">القسم</th>
                  <th className="py-3 px-4 whitespace-nowrap">جدول الدوام</th>
                  <th className="py-3 px-4 whitespace-nowrap">الموقع</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredEmployees.map((emp) => {
                  const assignedGeo = emp.geofenceId ? geofenceMap.get(emp.geofenceId) : undefined;
                  return (
                  <tr key={emp.id} className="hover:bg-[var(--bg-subtle)]/60 transition-colors">
                    <td className="py-3 px-4 font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                      {emp.employeeCode}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#0B1F3A]">{emp.fullName}</div>
                      {emp.jobTitle && (
                        <div className="text-xs text-[var(--text-muted)]">{emp.jobTitle}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                      {emp.deviceUserId || '—'}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)] whitespace-nowrap">
                      {deptMap.get(emp.departmentId) || 'غير محدد'}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)] whitespace-nowrap">
                      {shiftMap.get(emp.shiftId) || 'غير محدد'}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)] whitespace-nowrap">
                      {emp.geofenceId ? (
                        <span className={`inline-flex items-center gap-1 text-xs ${assignedGeo?.isActive === false ? 'text-amber-600 dark:text-amber-400' : ''}`}>
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          {assignedGeo ? assignedGeo.name : 'موقع محذوف'}
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">كل المواقع</span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-xs font-medium ${
                          emp.status === 'active' ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {emp.status === 'active' ? 'نشط' : 'غير نشط'}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-left">
                      <div className="inline-flex items-center gap-1">
                        {emp.email && (
                          <button
                            type="button"
                            onClick={() => void handleCopyEmployeeAccess(emp)}
                            className="p-1.5 app-radius-btn text-[var(--accent-text)] hover:bg-[var(--accent-soft)] cursor-pointer"
                            title="نسخ بيانات دخول الموظف"
                          >
                            {copiedEmpId === emp.id ? (
                              <Check className="h-4 w-4" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditEmployee(emp)}
                          className="p-1.5 app-radius-btn text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[#0B1F3A] cursor-pointer"
                          title="تعديل"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDelete({
                              type: 'employee',
                              id: emp.id,
                              label: emp.fullName,
                              email: emp.email,
                            })
                          }
                          className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                          title="حذف"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : filteredDepartments.length === 0 ? (
        <EmptyState
          icon={<Building2 className="h-6 w-6" />}
          title="لا توجد أقسام مضافة بعد"
          description="أنشئ أقسام الشركة (مثل الإدارة، المبيعات، التشغيل) لتنظيم الموظفين وتقارير الغياب."
          action={
            <button
              type="button"
              onClick={openNewDept}
              className="px-4 py-2 app-radius-btn bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              إضافة أول قسم
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredDepartments.map((dept) => {
            const count = employees.filter((e) => e.departmentId === dept.id).length;
            return (
              <div
                key={dept.id}
                className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#0B1F3A]">{dept.name}</h3>
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                        <span className="font-mono">{dept.code}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{count} موظف</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditDept(dept)}
                        className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[#0B1F3A] cursor-pointer"
                        title="تعديل"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            type: 'department',
                            id: dept.id,
                            label: dept.name,
                          })
                        }
                        className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                        title="حذف"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  {dept.managerName && (
                    <p className="mt-3 text-xs text-[var(--text-secondary)]">المدير المباشر: {dept.managerName}</p>
                  )}
                  {dept.description && (
                    <p className="mt-1.5 text-xs text-[var(--text-muted)] leading-relaxed">{dept.description}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Employee Modal */}
      <Modal
        open={empModalOpen}
        title={editingEmp ? 'تعديل بيانات الموظف' : 'إضافة موظف جديد'}
        onClose={() => setEmpModalOpen(false)}
      >
        <form onSubmit={handleSaveEmployee} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                الاسم الكامل *
              </label>
              <input
                type="text"
                required
                value={empForm.fullName}
                onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                الرقم الوظيفي (إنجليزي) *
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={empForm.employeeCode}
                onChange={(e) => setEmpForm({ ...empForm, employeeCode: e.target.value })}
                placeholder="EMP-101"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                معرف المستخدم بجهاز البصمة (ZKTeco ID)
              </label>
              <input
                type="text"
                dir="ltr"
                value={empForm.deviceUserId}
                onChange={(e) => setEmpForm({ ...empForm, deviceUserId: e.target.value })}
                placeholder="1001"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">المسمى الوظيفي</label>
              <input
                type="text"
                value={empForm.jobTitle}
                onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">القسم</label>
              <select
                value={empForm.departmentId}
                onChange={(e) => setEmpForm({ ...empForm, departmentId: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-emerald-600 focus:outline-none"
              >
                <option value="">بدون قسم محدد</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">جدول الدوام</label>
              <select
                value={empForm.shiftId}
                onChange={(e) => setEmpForm({ ...empForm, shiftId: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-emerald-600 focus:outline-none"
              >
                <option value="">بدون جدول محدد</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)] mb-1">
              <MapPin className="h-4 w-4 text-[var(--accent-text)]" />
              موقع العمل المسموح (النطاق الجغرافي)
            </label>
            <select
              value={empForm.geofenceId}
              onChange={(e) => setEmpForm({ ...empForm, geofenceId: e.target.value })}
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-emerald-600 focus:outline-none"
            >
              <option value="">جميع المواقع المفعّلة في الشركة</option>
              {geofences.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.radiusMeters} م){!g.isActive ? ' — متوقف' : ''}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-[var(--text-muted)] leading-relaxed">
              {geofences.length === 0
                ? 'لا توجد مواقع مضافة بعد — يمكنك إضافة مواقع وفروع الشركة من قسم «الموقع والطلبات».'
                : 'عند تحديد موقع معيّن لن يتمكن الموظف من تسجيل حضوره أو انصرافه إلا داخل هذا النطاق فقط.'}
            </p>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">الجوال</label>
              <input
                type="text"
                dir="ltr"
                value={empForm.phone}
                onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">تاريخ التعيين</label>
              <input
                type="date"
                value={empForm.hireDate}
                onChange={(e) => setEmpForm({ ...empForm, hireDate: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">الحالة</label>
              <select
                value={empForm.status}
                onChange={(e) =>
                  setEmpForm({ ...empForm, status: e.target.value as 'active' | 'inactive' })
                }
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-emerald-600 focus:outline-none"
              >
                <option value="active">نشط</option>
                <option value="inactive">غير نشط</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
              البريد الإلكتروني للموظف (لدخول الموظف عبر Google)
            </label>
            <input
              type="email"
              dir="ltr"
              value={empForm.email}
              onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })}
              placeholder="employee@gmail.com"
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-[var(--text-muted)] leading-relaxed">
              يستخدم الموظف هذا البريد مع رمز الشركة <span className="font-mono font-semibold text-[var(--accent-text)]" dir="ltr">{org.code}</span> لتسجيل الدخول من تبويب «موظف» وتسجيل الحضور بالموقع الجغرافي.
            </p>
          </div>

          <div className="pt-3 flex items-center justify-end gap-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setEmpModalOpen(false)}
              className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 app-radius-btn bg-[var(--accent)] text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : editingEmp ? 'حفظ التعديلات' : 'إضافة الموظف'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Department Modal */}
      <Modal
        open={deptModalOpen}
        title={editingDept ? 'تعديل القسم' : 'إضافة قسم جديد'}
        onClose={() => setDeptModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveDept} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">اسم القسم *</label>
            <input
              type="text"
              required
              value={deptForm.name}
              onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
              placeholder="مثال: الموارد البشرية"
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">رمز القسم (إنجليزي) *</label>
            <input
              type="text"
              required
              dir="ltr"
              value={deptForm.code}
              onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value.toUpperCase() })}
              placeholder="HR"
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">المدير المباشر</label>
            <input
              type="text"
              value={deptForm.managerName}
              onChange={(e) => setDeptForm({ ...deptForm, managerName: e.target.value })}
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">وصف مختصر</label>
            <textarea
              rows={2}
              value={deptForm.description}
              onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })}
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div className="pt-3 flex items-center justify-end gap-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setDeptModalOpen(false)}
              className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 app-radius-btn bg-[var(--accent)] text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : 'حفظ القسم'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={!!confirmDelete}
        title={confirmDelete?.type === 'employee' ? 'حذف الموظف' : 'حذف القسم'}
        message={`هل أنت متأكد من حذف "${confirmDelete?.label}"؟ لا يمكن التراجع عن هذا الإجراء.`}
        busy={busy}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
};
