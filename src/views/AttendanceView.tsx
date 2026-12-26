import React, { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../lib/appearance';
import {
  ClipboardList,
  Edit3,
  Moon,
  Plus,
  RefreshCw,
  Search,
  UserX,
} from 'lucide-react';
import {
  addDays,
  ARABIC_WEEKDAYS,
  computeDailyAttendance,
  currentMonthStr,
  formatMinutesAr,
  getMonthDates,
  getWeekdayIndex,
  STATUS_LABELS_AR,
  todayDateStr,
} from '../lib/attendanceEngine';
import {
  addManualPunchAndRecalculate,
  correctAttendanceRecord,
  fetchOrgPunchesByDateRange,
  fetchOrgRecordsByDateRange,
  generateAbsentRecordsForDate,
  recalculateAttendanceForDateRange,
  syncMissingAttendanceFromPunches,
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
import type {
  AttendanceRecord,
  AttendanceStatus,
  Department,
  Employee,
  Organization,
  Shift,
} from '../types/models';

interface AttendanceViewProps {
  org: Organization;
  uid: string;
  userEmail: string;
  employees: Employee[];
  departments: Department[];
  shifts: Shift[];
  onDataChanged: () => Promise<void>;
}

export const AttendanceView: React.FC<AttendanceViewProps> = ({
  org,
  uid,
  userEmail,
  employees,
  departments,
  shifts,
  onDataChanged,
}) => {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState<'daily' | 'monthly'>('daily');
  const [selectedDate, setSelectedDate] = useState(todayDateStr());
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr());
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AttendanceStatus>('all');

  // Manual punch modal
  const [punchModalOpen, setPunchModalOpen] = useState(false);
  const [punchForm, setPunchForm] = useState({
    employeeId: '',
    localDate: todayDateStr(),
    punchTime: '08:00',
    punchType: 'auto' as 'check_in' | 'check_out' | 'auto',
    note: '',
  });

  // Correction modal
  const [correcting, setCorrecting] = useState<AttendanceRecord | null>(null);
  const [corrForm, setCorrForm] = useState({
    period1In: '',
    period1Out: '',
    period2In: '',
    period2Out: '',
    workedMinutes: 0,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    overtimeMinutes: 0,
    status: 'corrected' as AttendanceStatus,
    reason: '',
  });

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);

  const loadRecords = async () => {
    setLoading(true);
    setError('');
    try {
      let from = selectedDate;
      let to = selectedDate;
      if (viewMode === 'monthly') {
        const dates = getMonthDates(selectedMonth);
        from = dates[0] || `${selectedMonth}-01`;
        to = dates[dates.length - 1] || `${selectedMonth}-31`;
      }
      let data = await fetchOrgRecordsByDateRange(org.id, from, to);
      if (employees.length > 0) {
        const synced = await syncMissingAttendanceFromPunches({
          orgId: org.id,
          fromDate: from,
          toDate: to,
          employees,
          shifts,
          existingRecords: data,
        });
        if (synced > 0) {
          data = await fetchOrgRecordsByDateRange(org.id, from, to);
          void onDataChanged();
        }
      }
      data.sort((a, b) =>
        a.workDate === b.workDate
          ? a.employeeName.localeCompare(b.employeeName, 'ar')
          : b.workDate.localeCompare(a.workDate),
      );
      setRecords(data);
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setLoading(false);
    }
  };

  const shiftsSignature = useMemo(
    () =>
      shifts
        .map(
          (s) =>
            `${s.id}:${s.period1Start}-${s.period1End}:${s.period2Start || ''}-${s.period2End || ''}:${s.graceMinutes}:${s.earlyLeaveToleranceMinutes}:${s.overtimeAfterMinutes}:${s.deductGraceFromLate}:${s.dedupeMinutes}:${s.workDays.join(',')}`,
        )
        .join('|'),
    [shifts],
  );

  useEffect(() => {
    loadRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org.id, viewMode, selectedDate, selectedMonth, employees.length, shiftsSignature]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (deptFilter !== 'all' && r.departmentId !== deptFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.employeeName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q)
      );
    });
  }, [records, search, deptFilter, statusFilter]);

  const monthlyTotals = useMemo(() => {
    return filtered.reduce(
      (acc, r) => {
        acc.worked += r.workedMinutes;
        acc.late += r.lateMinutes;
        acc.overtime += r.overtimeMinutes;
        if (r.status === 'absent') acc.absentDays++;
        return acc;
      },
      { worked: 0, late: 0, overtime: 0, absentDays: 0 },
    );
  }, [filtered]);

  const handleManualPunch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const emp = employees.find((item) => item.id === punchForm.employeeId);
    if (!emp) {
      setError('اختر الموظف أولًا.');
      return;
    }
    const shift = shiftMap.get(emp.shiftId);
    if (!shift) {
      setError('يجب ربط الموظف بجدول دوام قبل تسجيل بصمة يدوية.');
      return;
    }

    setBusy(true);
    try {
      await addManualPunchAndRecalculate({
        orgId: org.id,
        uid,
        employee: emp,
        shift,
        localDate: punchForm.localDate,
        punchTime: punchForm.punchTime,
        punchType: punchForm.punchType,
        note: punchForm.note,
      });
      setPunchModalOpen(false);
      setSuccess(`تم تسجيل البصمة اليدوية وإعادة حساب سجل ${emp.fullName}.`);
      await loadRecords();
      await onDataChanged();
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateAbsent = async () => {
    setError('');
    setSuccess('');
    if (employees.length === 0 || shifts.length === 0) {
      setError('أضف الموظفين وجداول الدوام أولًا قبل احتساب الغياب.');
      return;
    }
    setBusy(true);
    try {
      const punches = await fetchOrgPunchesByDateRange(org.id, selectedDate, selectedDate);
      const count = await generateAbsentRecordsForDate({
        orgId: org.id,
        date: selectedDate,
        employees,
        shifts,
        existingRecords: records,
        punches,
      });
      await loadRecords();
      await onDataChanged();
      setSuccess(
        count > 0
          ? `تم إنشاء ${count} سجل يومي (غياب / إجازة أسبوعية) لتاريخ ${selectedDate}.`
          : `جميع الموظفين النشطين لديهم سجلات محفوظة لتاريخ ${selectedDate}.`,
      );
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRecalculateAll = async () => {
    setError('');
    setSuccess('');
    if (employees.length === 0) {
      setError('لا يوجد موظفون لإعادة الاحتساب.');
      return;
    }
    setBusy(true);
    try {
      let from = selectedDate;
      let to = selectedDate;
      if (viewMode === 'monthly') {
        const dates = getMonthDates(selectedMonth);
        from = dates[0] || `${selectedMonth}-01`;
        to = dates[dates.length - 1] || `${selectedMonth}-31`;
      }
      const updated = await recalculateAttendanceForDateRange({
        orgId: org.id,
        fromDate: from,
        toDate: to,
        employees,
        shifts,
        existingRecords: records,
      });
      await loadRecords();
      await onDataChanged();
      setSuccess(
        updated > 0
          ? `تمت إعادة احتساب ${updated} سجل وفق قواعد الدوام والتأخير والإضافي الصحيحة.`
          : 'جميع السجلات محدّثة ودقيقة بالفعل.',
      );
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAutoCalcCorrection = () => {
    if (!correcting) return;
    const shift = shiftMap.get(correcting.shiftId);
    const cleanTime = (val: string) => {
      const m = val.trim().match(/^(\d{2}:\d{2})/);
      return m ? m[1] : '';
    };
    const p1In = cleanTime(corrForm.period1In);
    const p1Out = cleanTime(corrForm.period1Out);
    const p2In = cleanTime(corrForm.period2In);
    const p2Out = cleanTime(corrForm.period2Out);

    if (shift) {
      const punches: Array<{ localDateTime: string; punchType: 'check_in' | 'check_out' }> = [];
      if (p1In) punches.push({ localDateTime: `${correcting.workDate} ${p1In}:00`, punchType: 'check_in' });
      if (p1Out) {
        const outDate = p1In && p1Out <= p1In ? addDays(correcting.workDate, 1) : correcting.workDate;
        punches.push({ localDateTime: `${outDate} ${p1Out}:00`, punchType: 'check_out' });
      }
      if (p2In) {
        const in2Date = p1Out && p2In < p1Out ? addDays(correcting.workDate, 1) : correcting.workDate;
        punches.push({ localDateTime: `${in2Date} ${p2In}:00`, punchType: 'check_in' });
      }
      if (p2Out) {
        const base = p2In && p2Out <= p2In ? addDays(correcting.workDate, 1) : correcting.workDate;
        punches.push({ localDateTime: `${base} ${p2Out}:00`, punchType: 'check_out' });
      }
      const computed = computeDailyAttendance(shift, correcting.workDate, punches);
      setCorrForm((prev) => ({
        ...prev,
        workedMinutes: computed.workedMinutes,
        lateMinutes: computed.lateMinutes,
        earlyLeaveMinutes: computed.earlyLeaveMinutes,
        overtimeMinutes: computed.overtimeMinutes,
      }));
      return;
    }

    const toMin = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return h * 60 + m;
    };
    let worked = 0;
    if (p1In && p1Out) {
      let d = toMin(p1Out) - toMin(p1In);
      if (d < 0) d += 1440;
      worked += d;
    }
    if (p2In && p2Out) {
      let d = toMin(p2Out) - toMin(p2In);
      if (d < 0) d += 1440;
      worked += d;
    }
    setCorrForm((prev) => ({
      ...prev,
      workedMinutes: Math.min(1440, Math.max(0, worked)),
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
    }));
  };

  const openCorrection = (rec: AttendanceRecord) => {
    setCorrecting(rec);
    setCorrForm({
      period1In: rec.period1In || '',
      period1Out: rec.period1Out || '',
      period2In: rec.period2In || '',
      period2Out: rec.period2Out || '',
      workedMinutes: rec.workedMinutes,
      lateMinutes: rec.lateMinutes,
      earlyLeaveMinutes: rec.earlyLeaveMinutes,
      overtimeMinutes: rec.overtimeMinutes,
      status: 'corrected',
      reason: rec.correctionReason || '',
    });
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correcting) return;
    setError('');
    setSuccess('');
    if (!corrForm.reason.trim()) {
      setError('يجب كتابة سبب التصحيح لحفظه في سجل التدقيق.');
      return;
    }
    setBusy(true);
    try {
      await correctAttendanceRecord({
        orgId: org.id,
        uid,
        userEmail,
        record: correcting,
        updates: corrForm,
      });
      setCorrecting(null);
      setSuccess('تم حفظ تصحيح السجل وتوثيقه في سجل التدقيق.');
      await loadRecords();
      await onDataChanged();
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={t.pages.attendanceTitle}
        subtitle={t.pages.attendanceSubtitle}
        actions={
          <>
            <button
              type="button"
              onClick={handleRecalculateAll}
              disabled={busy || loading}
              className="inline-flex items-center gap-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              title="إعادة احتساب ساعات العمل والتأخير والإضافي لجميع السجلات"
            >
              <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
              إعادة الاحتساب
            </button>
            {viewMode === 'daily' && (
              <button
                type="button"
                onClick={handleGenerateAbsent}
                disabled={busy || loading}
                className="inline-flex items-center gap-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <UserX className="h-4 w-4" />
                احتساب غياب اليوم
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPunchForm({
                  employeeId: employees[0]?.id || '',
                  localDate: selectedDate,
                  punchTime: '08:00',
                  punchType: 'auto',
                  note: '',
                });
                setPunchModalOpen(true);
              }}
              className="inline-flex items-center gap-2 app-radius-btn bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              تسجيل بصمة يدوية
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {success && <SuccessBanner message={success} onDismiss={() => setSuccess('')} />}

      {/* Toolbar */}
      <div className="mb-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 app-radius-btn">
            <button
              type="button"
              onClick={() => setViewMode('daily')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                viewMode === 'daily' ? 'bg-[var(--bg-surface)] text-[#0B1F3A] shadow-xs' : 'text-[var(--text-secondary)]'
              }`}
            >
              سجل يومي
            </button>
            <button
              type="button"
              onClick={() => setViewMode('monthly')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                viewMode === 'monthly' ? 'bg-[var(--bg-surface)] text-[#0B1F3A] shadow-xs' : 'text-[var(--text-secondary)]'
              }`}
            >
              سجل شهري
            </button>
          </div>

          {viewMode === 'daily' ? (
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
            />
          ) : (
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
            />
          )}

          <button
            type="button"
            onClick={loadRecords}
            disabled={loading}
            className="p-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            title="تحديث"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:w-56">
            <Search className="h-4 w-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الموظف أو الرقم..."
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] pr-9 pl-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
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
            onChange={(e) => setStatusFilter(e.target.value as 'all' | AttendanceStatus)}
            className="app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
          >
            <option value="all">كل الحالات</option>
            <option value="present">حاضر</option>
            <option value="late">متأخر</option>
            <option value="absent">غائب</option>
            <option value="incomplete">ناقص بصمة</option>
            <option value="corrected">مصحّح يدويًا</option>
            <option value="off_day">إجازة أسبوعية</option>
          </select>
        </div>
      </div>

      {/* Summary strip */}
      {filtered.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[var(--text-secondary)] tabular-nums px-1">
          <span>عدد السجلات: <strong className="text-[#0B1F3A]">{filtered.length}</strong></span>
          <span aria-hidden="true">·</span>
          <span>إجمالي العمل: <strong className="text-[#0B1F3A]">{formatMinutesAr(monthlyTotals.worked)}</strong></span>
          <span aria-hidden="true">·</span>
          <span>التأخير: <strong className="text-amber-700">{formatMinutesAr(monthlyTotals.late)}</strong></span>
          <span aria-hidden="true">·</span>
          <span>الإضافي: <strong className="text-[var(--accent-text)]">{formatMinutesAr(monthlyTotals.overtime)}</strong></span>
          <span aria-hidden="true">·</span>
          <span>الغياب: <strong className="text-rose-600 dark:text-rose-300">{monthlyTotals.absentDays}</strong></span>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-6 w-6" />}
          title="لا توجد سجلات حضور لهذه الفترة"
          description="سجّل بصمة يدوية، أو استورد ملف ZKTeco، أو استخدم زر «احتساب غياب اليوم» لإنشاء سجلات الموظفين."
        />
      ) : (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/80 text-xs font-semibold text-[var(--text-secondary)]">
                <th className="py-3 px-4 whitespace-nowrap">التاريخ</th>
                <th className="py-3 px-4 whitespace-nowrap">الموظف</th>
                <th className="py-3 px-4 whitespace-nowrap">القسم</th>
                <th className="py-3 px-4 whitespace-nowrap">الفترة 1</th>
                <th className="py-3 px-4 whitespace-nowrap">الفترة 2</th>
                <th className="py-3 px-4 whitespace-nowrap">العمل</th>
                <th className="py-3 px-4 whitespace-nowrap">التأخير</th>
                <th className="py-3 px-4 whitespace-nowrap">الإضافي</th>
                <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                <th className="py-3 px-4 whitespace-nowrap text-left">تصحيح</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filtered.map((rec) => {
                const st = STATUS_LABELS_AR[rec.status];
                const recShift = shiftMap.get(rec.shiftId);
                const weekdayIdx = getWeekdayIndex(rec.workDate);
                const weekdayLabel = ARABIC_WEEKDAYS[weekdayIdx]?.label || '';
                const isOffDayWork =
                  rec.workedMinutes > 0 &&
                  rec.scheduledMinutes === 0 &&
                  Boolean(recShift) &&
                  !recShift!.workDays.includes(weekdayIdx);
                return (
                  <tr key={rec.id} className="hover:bg-[var(--bg-subtle)]/60">
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-[var(--text-secondary)] whitespace-nowrap">
                      {rec.workDate}
                      {rec.isOvernight && (
                        <Moon className="inline h-3 w-3 text-indigo-600 mr-1" aria-label="شيفت ليلي" />
                      )}
                      {weekdayLabel && (
                        <div className="text-[10px] font-sans text-[var(--text-muted)]">
                          {weekdayLabel}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-semibold text-[#0B1F3A]">{rec.employeeName}</div>
                      <div className="text-[11px] text-[var(--text-muted)] font-mono">
                        {rec.employeeCode} · {rec.shiftName || ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                      {deptMap.get(rec.departmentId) || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-[var(--text-secondary)] whitespace-nowrap" dir="ltr">
                      <span className={rec.period1In ? 'font-bold text-emerald-600 dark:text-emerald-400' : ''}>
                        {rec.period1In || '—'}
                      </span>{' '}
                      /{' '}
                      <span className={rec.period1Out ? 'font-bold text-rose-600 dark:text-rose-400' : ''}>
                        {rec.period1Out || '—'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-[var(--text-secondary)] whitespace-nowrap" dir="ltr">
                      {rec.period2In || rec.period2Out ? (
                        <>
                          <span className={rec.period2In ? 'font-bold text-emerald-600 dark:text-emerald-400' : ''}>
                            {rec.period2In || '—'}
                          </span>{' '}
                          /{' '}
                          <span className={rec.period2Out ? 'font-bold text-rose-600 dark:text-rose-400' : ''}>
                            {rec.period2Out || '—'}
                          </span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-[var(--text-primary)] whitespace-nowrap">
                      <div>{formatMinutesAr(rec.workedMinutes)}</div>
                      {rec.scheduledMinutes > 0 && (
                        <div className="text-[10px] font-sans text-[var(--text-muted)]">
                          الأساسي: {formatMinutesAr(rec.scheduledMinutes)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-amber-700 whitespace-nowrap">
                      {rec.lateMinutes > 0 ? formatMinutesAr(rec.lateMinutes) : '—'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-[var(--accent-text)] whitespace-nowrap">
                      <div>{rec.overtimeMinutes > 0 ? formatMinutesAr(rec.overtimeMinutes) : '—'}</div>
                      {isOffDayWork && rec.overtimeMinutes > 0 && (
                        <div className="text-[10px] font-sans text-amber-600 dark:text-amber-400">
                          كامل اليوم إضافي
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className={`text-xs font-medium ${st.textClass}`}>
                        {st.label}
                      </span>
                      {isOffDayWork && (
                        <div className="text-[10px] text-amber-600 dark:text-amber-400">
                          عمل يوم إجازة
                        </div>
                      )}
                      {rec.isCorrected && (
                        <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[140px]">
                          {rec.correctionReason}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-left whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openCorrection(rec)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 app-radius-btn border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        تعديل
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Manual Punch Modal */}
      <Modal
        open={punchModalOpen}
        title="تسجيل بصمة حضور / انصراف يدوية"
        onClose={() => setPunchModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleManualPunch} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">الموظف *</label>
            <select
              required
              value={punchForm.employeeId}
              onChange={(e) => setPunchForm({ ...punchForm, employeeId: e.target.value })}
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            >
              <option value="">اختر الموظف...</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName} ({emp.employeeCode})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">التاريخ *</label>
              <input
                type="date"
                required
                value={punchForm.localDate}
                onChange={(e) => setPunchForm({ ...punchForm, localDate: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">الوقت *</label>
              <input
                type="time"
                required
                value={punchForm.punchTime}
                onChange={(e) => setPunchForm({ ...punchForm, punchTime: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">نوع الحركة</label>
            <select
              value={punchForm.punchType}
              onChange={(e) =>
                setPunchForm({
                  ...punchForm,
                  punchType: e.target.value as 'check_in' | 'check_out' | 'auto',
                })
              }
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            >
              <option value="auto">تحديد تلقائي حسب جدول الدوام</option>
              <option value="check_in">دخول</option>
              <option value="check_out">خروج</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">ملاحظة</label>
            <input
              type="text"
              value={punchForm.note}
              onChange={(e) => setPunchForm({ ...punchForm, note: e.target.value })}
              placeholder="سبب الإضافة اليدوية (اختياري)"
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>
          <div className="pt-3 flex justify-end gap-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setPunchModalOpen(false)}
              className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] text-sm text-[var(--text-secondary)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 app-radius-btn bg-[var(--accent)] text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : 'حفظ واحتساب'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Correction Modal */}
      <Modal
        open={!!correcting}
        title={correcting ? `تصحيح سجل ${correcting.employeeName} — ${correcting.workDate}` : ''}
        onClose={() => setCorrecting(null)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveCorrection} className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">دخول 1</label>
              <input
                type="text"
                dir="ltr"
                value={corrForm.period1In}
                onChange={(e) => setCorrForm({ ...corrForm, period1In: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">خروج 1</label>
              <input
                type="text"
                dir="ltr"
                value={corrForm.period1Out}
                onChange={(e) => setCorrForm({ ...corrForm, period1Out: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">دخول 2</label>
              <input
                type="text"
                dir="ltr"
                value={corrForm.period2In}
                onChange={(e) => setCorrForm({ ...corrForm, period2In: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">خروج 2</label>
              <input
                type="text"
                dir="ltr"
                value={corrForm.period2Out}
                onChange={(e) => setCorrForm({ ...corrForm, period2Out: e.target.value })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleAutoCalcCorrection}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-xs font-semibold text-[var(--accent-text)] hover:opacity-85 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              احتساب الدقائق تلقائياً من الأوقات
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">دقائق العمل</label>
              <input
                type="number"
                min={0}
                max={1440}
                value={corrForm.workedMinutes}
                onChange={(e) => setCorrForm({ ...corrForm, workedMinutes: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">التأخير (د)</label>
              <input
                type="number"
                min={0}
                max={1440}
                value={corrForm.lateMinutes}
                onChange={(e) => setCorrForm({ ...corrForm, lateMinutes: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">خروج مبكر (د)</label>
              <input
                type="number"
                min={0}
                max={1440}
                value={corrForm.earlyLeaveMinutes}
                onChange={(e) =>
                  setCorrForm({ ...corrForm, earlyLeaveMinutes: Number(e.target.value) })
                }
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">الإضافي (د)</label>
              <input
                type="number"
                min={0}
                max={1440}
                value={corrForm.overtimeMinutes}
                onChange={(e) =>
                  setCorrForm({ ...corrForm, overtimeMinutes: Number(e.target.value) })
                }
                className="w-full app-radius-btn border border-[var(--border-strong)] px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">الحالة الجديدة</label>
            <select
              value={corrForm.status}
              onChange={(e) =>
                setCorrForm({ ...corrForm, status: e.target.value as AttendanceStatus })
              }
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            >
              <option value="corrected">مصحّح يدويًا</option>
              <option value="present">حاضر</option>
              <option value="late">متأخر</option>
              <option value="absent">غائب</option>
              <option value="incomplete">ناقص بصمة</option>
              <option value="off_day">إجازة أسبوعية</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
              سبب التصحيح (إلزامي لسجل التدقيق) *
            </label>
            <textarea
              required
              rows={2}
              value={corrForm.reason}
              onChange={(e) => setCorrForm({ ...corrForm, reason: e.target.value })}
              placeholder="مثال: تعذّر قراءة البصمة / مهمة عمل خارجية معتمدة"
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>

          <div className="pt-3 flex justify-end gap-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setCorrecting(null)}
              className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] text-sm text-[var(--text-secondary)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 app-radius-btn bg-[#0B1F3A] text-sm font-medium text-white hover:bg-[#112C52] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : 'حفظ التصحيح وتوثيقه'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
