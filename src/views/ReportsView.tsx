import React, { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../lib/appearance';
import { CalendarDays, Download, FileBarChart2, Printer, User } from 'lucide-react';
import {
  addDays,
  ARABIC_WEEKDAYS,
  formatMinutesAr,
  getWeekdayIndex,
  STATUS_LABELS_AR,
  todayDateStr,
} from '../lib/attendanceEngine';
import { fetchOrgRecordsByDateRange } from '../lib/firestoreService';
import { formatReadableError } from '../lib/firebase';
import { downloadCsv } from '../lib/exportUtils';
import { BrandLogo } from '../components/BrandLogo';
import { EmptyState, ErrorBanner, LoadingSkeleton, PageHeader } from '../components/UIPrimitives';
import basmahLogoIcon from '../assets/images/basmah_logo_icon_1798131019462.jpg';
import type { AttendanceRecord, Department, Employee, Organization } from '../types/models';

type ReportType = 'summary' | 'daily' | 'absence' | 'late' | 'overtime';

interface ReportsViewProps {
  org: Organization;
  departments: Department[];
  employees: Employee[];
}

export const ReportsView: React.FC<ReportsViewProps> = ({ org, departments, employees }) => {
  const { t } = useI18n();
  const today = todayDateStr();
  const [fromDate, setFromDate] = useState(addDays(today, -30));
  const [toDate, setToDate] = useState(today);
  const [deptFilter, setDeptFilter] = useState('all');
  const [employeeFilter, setEmployeeFilter] = useState('all');
  const [reportType, setReportType] = useState<ReportType>('summary');
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);

  const availableEmployees = useMemo(() => {
    return employees
      .filter((emp) => deptFilter === 'all' || emp.departmentId === deptFilter)
      .slice()
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
  }, [employees, deptFilter]);

  const selectedEmployee = useMemo(
    () => (employeeFilter === 'all' ? null : employees.find((e) => e.id === employeeFilter) || null),
    [employees, employeeFilter],
  );

  useEffect(() => {
    if (employeeFilter !== 'all' && !availableEmployees.some((e) => e.id === employeeFilter)) {
      setEmployeeFilter('all');
    }
  }, [availableEmployees, employeeFilter]);

  const loadReport = async () => {
    if (!fromDate || !toDate) return;
    setLoading(true);
    setError('');
    try {
      const start = fromDate <= toDate ? fromDate : toDate;
      const end = fromDate <= toDate ? toDate : fromDate;
      const data = await fetchOrgRecordsByDateRange(org.id, start, end);
      data.sort((a, b) =>
        a.workDate === b.workDate
          ? a.employeeName.localeCompare(b.employeeName, 'ar')
          : a.workDate.localeCompare(b.workDate),
      );
      setRecords(data);
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org.id, fromDate, toDate]);

  const filtered = useMemo(() => {
    return records.filter((r) => {
      if (deptFilter !== 'all' && r.departmentId !== deptFilter) return false;
      if (employeeFilter !== 'all' && r.employeeId !== employeeFilter) return false;
      if (reportType === 'absence') return r.status === 'absent';
      if (reportType === 'late') return r.lateMinutes > 0;
      if (reportType === 'overtime') return r.overtimeMinutes > 0;
      return true;
    });
  }, [records, deptFilter, employeeFilter, reportType]);

  const employeeSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeCode: string;
        employeeName: string;
        department: string;
        presentDays: number;
        absentDays: number;
        lateDays: number;
        workedMinutes: number;
        lateMinutes: number;
        earlyMinutes: number;
        overtimeMinutes: number;
      }
    >();

    for (const r of filtered) {
      if (!map.has(r.employeeId)) {
        map.set(r.employeeId, {
          employeeCode: r.employeeCode,
          employeeName: r.employeeName,
          department: deptMap.get(r.departmentId) || '—',
          presentDays: 0,
          absentDays: 0,
          lateDays: 0,
          workedMinutes: 0,
          lateMinutes: 0,
          earlyMinutes: 0,
          overtimeMinutes: 0,
        });
      }
      const row = map.get(r.employeeId)!;
      if (r.status === 'present' || r.status === 'corrected' || r.status === 'late') {
        row.presentDays++;
      }
      if (r.status === 'absent') row.absentDays++;
      if (r.lateMinutes > 0) row.lateDays++;
      row.workedMinutes += r.workedMinutes;
      row.lateMinutes += r.lateMinutes;
      row.earlyMinutes += r.earlyLeaveMinutes;
      row.overtimeMinutes += r.overtimeMinutes;
    }

    return Array.from(map.values()).sort((a, b) =>
      a.employeeName.localeCompare(b.employeeName, 'ar'),
    );
  }, [filtered, deptMap]);

  const totals = useMemo(
    () =>
      filtered.reduce(
        (acc, r) => {
          acc.worked += r.workedMinutes;
          acc.late += r.lateMinutes;
          acc.early += r.earlyLeaveMinutes;
          acc.overtime += r.overtimeMinutes;
          if (r.status === 'present' || r.status === 'corrected' || r.status === 'late') {
            acc.present++;
          }
          if (r.status === 'absent') acc.absent++;
          if (r.lateMinutes > 0) acc.lateDays++;
          return acc;
        },
        { worked: 0, late: 0, early: 0, overtime: 0, present: 0, absent: 0, lateDays: 0 },
      ),
    [filtered],
  );

  const reportTitles: Record<ReportType, string> = {
    summary: 'التقرير الشامل للحضور والانصراف (ملخص الموظفين)',
    daily: 'التقرير التفصيلي اليومي للحضور والانصراف',
    absence: 'تقرير الغياب',
    late: 'تقرير التأخير',
    overtime: 'تقرير العمل الإضافي',
  };

  const applyQuickRange = (preset: 'today' | '7d' | 'month' | '30d') => {
    const end = todayDateStr();
    if (preset === 'today') {
      setFromDate(end);
      setToDate(end);
    } else if (preset === '7d') {
      setFromDate(addDays(end, -6));
      setToDate(end);
    } else if (preset === 'month') {
      setFromDate(`${end.slice(0, 7)}-01`);
      setToDate(end);
    } else {
      setFromDate(addDays(end, -29));
      setToDate(end);
    }
  };

  const handleEmployeeChange = (value: string) => {
    setEmployeeFilter(value);
    if (value !== 'all' && reportType === 'summary') {
      setReportType('daily');
    }
  };

  const handleExportCsv = () => {
    const empSuffix = selectedEmployee ? `_${selectedEmployee.employeeCode}` : '';
    if (reportType === 'summary') {
      downloadCsv(
        `report_${reportType}${empSuffix}_${fromDate}_${toDate}.csv`,
        [
          'الرقم الوظيفي',
          'الموظف',
          'القسم',
          'أيام الحضور',
          'أيام الغياب',
          'مرات التأخير',
          'دقائق العمل',
          'دقائق التأخير',
          'خروج مبكر (د)',
          'دقائق الإضافي',
        ],
        employeeSummary.map((r) => [
          r.employeeCode,
          r.employeeName,
          r.department,
          r.presentDays,
          r.absentDays,
          r.lateDays,
          r.workedMinutes,
          r.lateMinutes,
          r.earlyMinutes,
          r.overtimeMinutes,
        ]),
      );
    } else {
      downloadCsv(
        `report_${reportType}${empSuffix}_${fromDate}_${toDate}.csv`,
        [
          'التاريخ',
          'اليوم',
          'الرقم الوظيفي',
          'الموظف',
          'القسم',
          'الوردية',
          'دخول 1',
          'خروج 1',
          'العمل (د)',
          'التأخير (د)',
          'الإضافي (د)',
          'الحالة',
        ],
        filtered.map((r) => [
          r.workDate,
          ARABIC_WEEKDAYS[getWeekdayIndex(r.workDate)]?.label || '',
          r.employeeCode,
          r.employeeName,
          deptMap.get(r.departmentId) || '—',
          r.shiftName || '—',
          r.period1In || '—',
          r.period1Out || '—',
          r.workedMinutes,
          r.lateMinutes,
          r.overtimeMinutes,
          STATUS_LABELS_AR[r.status]?.label || r.status,
        ]),
      );
    }
  };

  const handlePrintPdf = () => {
    const prevTitle = document.title;
    const empPart = selectedEmployee ? ` - ${selectedEmployee.fullName}` : '';
    document.title = `تقرير بصمة تك${empPart} (${fromDate} إلى ${toDate})`;
    window.print();
    window.setTimeout(() => {
      document.title = prevTitle;
    }, 300);
  };

  const issuedAt = new Date().toLocaleString('ar-SA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const displayStart = fromDate <= toDate ? fromDate : toDate;
  const displayEnd = fromDate <= toDate ? toDate : fromDate;

  return (
    <div className="relative">
      {/* Centered App Logo Watermark on EVERY printed PDF page */}
      <div className="print-watermark" aria-hidden="true">
        <div className="flex flex-col items-center justify-center opacity-[0.06]">
          <div className="h-52 w-52 rounded-[44px] overflow-hidden bg-[#060B21]">
            <img
              src={basmahLogoIcon}
              alt=""
              className="h-full w-full object-cover scale-[1.08]"
            />
          </div>
          <span
            className="mt-3 text-4xl font-bold tracking-tight text-[#0B1F3A]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            بصمة تك
          </span>
        </div>
      </div>

      <div className="print-content-layer">
        <PageHeader
          title={t.pages.reportsTitle}
          subtitle={t.pages.reportsSubtitle}
          actions={
            <>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filtered.length === 0}
                className="inline-flex items-center gap-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                تصدير CSV
              </button>
              <button
                type="button"
                onClick={handlePrintPdf}
                disabled={filtered.length === 0}
                className="inline-flex items-center gap-2 app-radius-btn bg-[#0B1F3A] px-4 py-2 text-sm font-medium text-white hover:bg-[#112C52] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Printer className="h-4 w-4" />
                تصدير PDF / طباعة
              </button>
            </>
          }
        />

        {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}

        {/* Filter Controls */}
        <div className="mb-6 app-card p-4 space-y-3.5 no-print">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[var(--bg-subtle)] app-radius-btn self-start">
              {(
                [
                  { id: 'summary', label: 'ملخص الموظفين' },
                  { id: 'daily', label: 'تفصيلي يومي' },
                  { id: 'absence', label: 'الغياب' },
                  { id: 'late', label: 'التأخير' },
                  { id: 'overtime', label: 'الإضافي' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setReportType(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    reportType === tab.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[var(--text-muted)] ml-1 inline-flex items-center gap-1">
                <CalendarDays className="h-3.5 w-3.5" />
                فترة سريعة:
              </span>
              {(
                [
                  { id: 'today', label: 'اليوم' },
                  { id: '7d', label: '7 أيام' },
                  { id: 'month', label: 'هذا الشهر' },
                  { id: '30d', label: '30 يوم' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyQuickRange(p.id)}
                  className="px-2.5 py-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer font-medium"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[var(--border-hairline)]">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                من يوم
              </label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                إلى يوم
              </label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                القسم
              </label>
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-sm"
              >
                <option value="all">كل الأقسام</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1 inline-flex items-center gap-1">
                <User className="h-3 w-3" />
                الموظف
              </label>
              <select
                value={employeeFilter}
                onChange={(e) => handleEmployeeChange(e.target.value)}
                className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-sm"
              >
                <option value="all">كل الموظفين ({availableEmployees.length})</option>
                {availableEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({emp.employeeCode})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Executive Print-only Header with Centered App Logo */}
        <div className="print-only mb-5 border-t-[4px] border-[#0B1F3A] pt-4 pb-3 border-b border-slate-300">
          <div className="grid grid-cols-3 items-center gap-4">
            {/* Right: Organization Info */}
            <div className="text-right space-y-0.5">
              <div className="text-base font-bold text-[#0B1F3A]">{org.name}</div>
              <div className="text-[11px] text-slate-600 font-mono">
                رمز المنشأة: {org.code}
              </div>
              <div className="text-[11px] text-slate-600">
                القسم: {deptFilter === 'all' ? 'جميع الأقسام' : deptMap.get(deptFilter) || '—'}
              </div>
            </div>

            {/* Center: App Brand Logo */}
            <div className="flex flex-col items-center justify-center text-center">
              <BrandLogo variant="dark" size="lg" />
              <span className="mt-1 text-[10px] font-medium text-slate-500">
                منصة إدارة الحضور والانصراف السحابية
              </span>
            </div>

            {/* Left: Period & Metadata */}
            <div className="text-left space-y-0.5 text-[11px] text-slate-600">
              <div className="font-bold text-[#0B1F3A]">
                الفترة: <span dir="ltr" className="font-mono">{displayStart}</span> —{' '}
                <span dir="ltr" className="font-mono">{displayEnd}</span>
              </div>
              <div>
                النطاق:{' '}
                <strong className="text-slate-800">
                  {selectedEmployee ? `${selectedEmployee.fullName} (${selectedEmployee.employeeCode})` : 'جميع الموظفين'}
                </strong>
              </div>
              <div>تاريخ الإصدار: {issuedAt}</div>
            </div>
          </div>

          <div className="mt-4 bg-[#f1f5f9] border border-slate-300 rounded-md py-2 px-4 text-center">
            <h2 className="text-base font-bold text-[#0B1F3A]">
              {reportTitles[reportType]}
              {selectedEmployee ? ` — ${selectedEmployee.fullName}` : ''}
            </h2>
          </div>

          {selectedEmployee && (
            <div className="mt-3 grid grid-cols-4 gap-2 text-[11px] border border-slate-300 rounded-md p-2.5 bg-white">
              <div>
                <span className="text-slate-500">اسم الموظف: </span>
                <strong className="text-[#0B1F3A]">{selectedEmployee.fullName}</strong>
              </div>
              <div>
                <span className="text-slate-500">الرقم الوظيفي: </span>
                <strong className="font-mono text-[#0B1F3A]">{selectedEmployee.employeeCode}</strong>
              </div>
              <div>
                <span className="text-slate-500">القسم: </span>
                <strong className="text-[#0B1F3A]">
                  {deptMap.get(selectedEmployee.departmentId) || '—'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">المسمى الوظيفي: </span>
                <strong className="text-[#0B1F3A]">{selectedEmployee.jobTitle || '—'}</strong>
              </div>
            </div>
          )}
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 print:grid-cols-4 gap-3 mb-5 print-avoid-break">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-4 print-kpi-card">
            <div className="text-xs text-[var(--text-muted)]">إجمالي الساعات المسجّلة</div>
            <div className="mt-1.5 text-xl font-bold text-[var(--text-primary)] tabular-nums">
              {formatMinutesAr(totals.worked)}
            </div>
          </div>
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-4 print-kpi-card">
            <div className="text-xs text-[var(--text-muted)]">إجمالي التأخير</div>
            <div className="mt-1.5 text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
              {formatMinutesAr(totals.late)}
            </div>
          </div>
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-4 print-kpi-card">
            <div className="text-xs text-[var(--text-muted)]">إجمالي العمل الإضافي</div>
            <div className="mt-1.5 text-xl font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
              {formatMinutesAr(totals.overtime)}
            </div>
          </div>
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-4 print-kpi-card">
            <div className="text-xs text-[var(--text-muted)]">إجمالي أيام الغياب</div>
            <div className="mt-1.5 text-xl font-bold text-rose-600 dark:text-rose-400 tabular-nums">
              {totals.absent}
            </div>
          </div>
        </div>

        {loading ? (
          <LoadingSkeleton rows={6} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<FileBarChart2 className="h-6 w-6" />}
            title="لا توجد بيانات مطابقة لهذا التقرير"
            description="جرّب توسيع النطاق الزمني أو اختيار قسم أو موظف آخر."
          />
        ) : (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card overflow-x-auto print-sheet">
            {reportType === 'summary' ? (
              <table className="w-full text-sm text-right border-collapse print-table">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/80 text-xs font-semibold text-[var(--text-secondary)]">
                    <th className="py-3 px-4 whitespace-nowrap">الرقم</th>
                    <th className="py-3 px-4 whitespace-nowrap">الموظف</th>
                    <th className="py-3 px-4 whitespace-nowrap">القسم</th>
                    <th className="py-3 px-4 whitespace-nowrap">أيام الحضور</th>
                    <th className="py-3 px-4 whitespace-nowrap">أيام الغياب</th>
                    <th className="py-3 px-4 whitespace-nowrap">مرات التأخير</th>
                    <th className="py-3 px-4 whitespace-nowrap">إجمالي العمل</th>
                    <th className="py-3 px-4 whitespace-nowrap">التأخير</th>
                    <th className="py-3 px-4 whitespace-nowrap">الإضافي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
                  {employeeSummary.map((row) => (
                    <tr key={row.employeeCode}>
                      <td className="py-2.5 px-4 font-mono text-xs text-[var(--text-secondary)]">
                        {row.employeeCode}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-[var(--text-primary)]">
                        {row.employeeName}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-[var(--text-secondary)]">
                        {row.department}
                      </td>
                      <td className="py-2.5 px-4">{row.presentDays}</td>
                      <td className="py-2.5 px-4 text-rose-600 dark:text-rose-400">
                        {row.absentDays}
                      </td>
                      <td className="py-2.5 px-4 text-amber-600 dark:text-amber-400">
                        {row.lateDays}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs">
                        {formatMinutesAr(row.workedMinutes)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-amber-600 dark:text-amber-400">
                        {row.lateMinutes > 0 ? formatMinutesAr(row.lateMinutes) : '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-indigo-600 dark:text-indigo-400">
                        {row.overtimeMinutes > 0 ? formatMinutesAr(row.overtimeMinutes) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[var(--border-strong)] bg-[var(--bg-subtle)] text-xs font-bold tabular-nums">
                    <td colSpan={3} className="py-2.5 px-4">
                      الإجمالي ({employeeSummary.length} موظف)
                    </td>
                    <td className="py-2.5 px-4">{totals.present}</td>
                    <td className="py-2.5 px-4 text-rose-600 dark:text-rose-400">{totals.absent}</td>
                    <td className="py-2.5 px-4 text-amber-600 dark:text-amber-400">{totals.lateDays}</td>
                    <td className="py-2.5 px-4 font-mono">{formatMinutesAr(totals.worked)}</td>
                    <td className="py-2.5 px-4 font-mono text-amber-600 dark:text-amber-400">
                      {formatMinutesAr(totals.late)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-indigo-600 dark:text-indigo-400">
                      {formatMinutesAr(totals.overtime)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            ) : (
              <table className="w-full text-sm text-right border-collapse print-table">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/80 text-xs font-semibold text-[var(--text-secondary)]">
                    <th className="py-3 px-4 whitespace-nowrap">التاريخ</th>
                    <th className="py-3 px-4 whitespace-nowrap">الرقم</th>
                    <th className="py-3 px-4 whitespace-nowrap">الموظف</th>
                    <th className="py-3 px-4 whitespace-nowrap">القسم</th>
                    <th className="py-3 px-4 whitespace-nowrap">الفترة 1</th>
                    <th className="py-3 px-4 whitespace-nowrap">الفترة 2</th>
                    <th className="py-3 px-4 whitespace-nowrap">العمل</th>
                    <th className="py-3 px-4 whitespace-nowrap">التأخير</th>
                    <th className="py-3 px-4 whitespace-nowrap">الإضافي</th>
                    <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
                  {filtered.map((r) => {
                    const dayLabel = ARABIC_WEEKDAYS[getWeekdayIndex(r.workDate)]?.label || '';
                    return (
                      <tr key={r.id}>
                        <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">
                          <div>{r.workDate}</div>
                          {dayLabel && (
                            <div className="text-[10px] font-sans text-[var(--text-muted)]">
                              {dayLabel}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-[var(--text-secondary)]">
                          {r.employeeCode}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-[var(--text-primary)]">
                          <div>{r.employeeName}</div>
                          {r.shiftName && (
                            <div className="text-[10px] font-normal text-[var(--text-muted)]">
                              {r.shiftName}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-[var(--text-secondary)]">
                          {deptMap.get(r.departmentId) || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap" dir="ltr">
                          <span className={r.period1In ? 'font-bold text-emerald-600' : ''}>
                            {r.period1In || '—'}
                          </span>{' '}
                          /{' '}
                          <span className={r.period1Out ? 'font-bold text-rose-600' : ''}>
                            {r.period1Out || '—'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap" dir="ltr">
                          {r.period2In || r.period2Out ? (
                            <>
                              <span className={r.period2In ? 'font-bold text-emerald-600' : ''}>
                                {r.period2In || '—'}
                              </span>{' '}
                              /{' '}
                              <span className={r.period2Out ? 'font-bold text-rose-600' : ''}>
                                {r.period2Out || '—'}
                              </span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">
                          {formatMinutesAr(r.workedMinutes)}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-amber-600 dark:text-amber-400 whitespace-nowrap">
                          {r.lateMinutes > 0 ? formatMinutesAr(r.lateMinutes) : '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                          {r.overtimeMinutes > 0 ? formatMinutesAr(r.overtimeMinutes) : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-xs font-medium whitespace-nowrap ${
                            STATUS_LABELS_AR[r.status]?.textClass || ''
                          }`}
                        >
                          {STATUS_LABELS_AR[r.status]?.label || r.status}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[var(--border-strong)] bg-[var(--bg-subtle)] text-xs font-bold tabular-nums">
                    <td colSpan={6} className="py-2.5 px-4">
                      الإجمالي ({filtered.length} سجل)
                    </td>
                    <td className="py-2.5 px-4 font-mono">{formatMinutesAr(totals.worked)}</td>
                    <td className="py-2.5 px-4 font-mono text-amber-600 dark:text-amber-400">
                      {formatMinutesAr(totals.late)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-indigo-600 dark:text-indigo-400">
                      {formatMinutesAr(totals.overtime)}
                    </td>
                    <td className="py-2.5 px-4 text-rose-600 dark:text-rose-400">
                      غياب: {totals.absent}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        )}

        {/* Executive Print-only Signature & Verification Footer */}
        <div className="print-only mt-8 pt-4 border-t border-slate-300 print-avoid-break">
          <div className="grid grid-cols-3 gap-8 text-center text-xs text-slate-700">
            <div>
              <div className="font-bold text-[#0B1F3A]">إعداد: مسؤول الموارد البشرية</div>
              <div className="mt-10 border-b border-dashed border-slate-400 w-3/4 mx-auto" />
            </div>
            <div>
              <div className="font-bold text-[#0B1F3A]">مراجعة: مدير القسم</div>
              <div className="mt-10 border-b border-dashed border-slate-400 w-3/4 mx-auto" />
            </div>
            <div>
              <div className="font-bold text-[#0B1F3A]">اعتماد: المدير العام / صاحب المنشأة</div>
              <div className="mt-10 border-b border-dashed border-slate-400 w-3/4 mx-auto" />
            </div>
          </div>
          <div className="mt-5 flex items-center justify-between text-[10px] text-slate-500">
            <span>صدر هذا التقرير إلكترونياً عبر منصة بصمة تك</span>
            <span>{org.name} · تاريخ الإصدار: {issuedAt}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
