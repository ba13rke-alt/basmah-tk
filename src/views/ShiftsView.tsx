import React, { useMemo, useState } from 'react';
import { useI18n } from '../lib/appearance';
import { CalendarClock, Moon, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  ARABIC_WEEKDAYS,
  computeDailyAttendance,
  detectCrossesMidnight,
  formatMinutesAr,
} from '../lib/attendanceEngine';
import {
  ConfirmModal,
  EmptyState,
  ErrorBanner,
  Modal,
  PageHeader,
  SuccessBanner,
} from '../components/UIPrimitives';
import { deleteShift, saveShift } from '../lib/firestoreService';
import { formatReadableError } from '../lib/firebase';
import { shiftSchema, TIME_HHMM_REGEX, type Organization, type Shift } from '../types/models';

interface ShiftsViewProps {
  org: Organization;
  shifts: Shift[];
  onReload: () => Promise<void>;
}

const DEFAULT_FORM = {
  name: '',
  mode: 'single' as 'single' | 'split',
  period1Start: '08:00',
  period1End: '16:00',
  period2Start: '17:00',
  period2End: '21:00',
  graceMinutes: 15,
  earlyLeaveToleranceMinutes: 5,
  overtimeAfterMinutes: 30,
  deductGraceFromLate: false,
  dedupeMinutes: 2,
  workDays: [0, 1, 2, 3, 4],
};

export const ShiftsView: React.FC<ShiftsViewProps> = ({ org, shifts, onReload }) => {
  const { t } = useI18n();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Shift | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Shift | null>(null);

  // Interactive calculator preview inside modal
  const [simIn1, setSimIn1] = useState('08:18');
  const [simOut1, setSimOut1] = useState('16:40');
  const [simIn2, setSimIn2] = useState('17:12');
  const [simOut2, setSimOut2] = useState('21:25');

  const isMidnightPreview = useMemo(
    () =>
      detectCrossesMidnight({
        mode: form.mode,
        period1Start: form.period1Start,
        period1End: form.period1End,
        period2Start: form.mode === 'split' ? form.period2Start : '',
        period2End: form.mode === 'split' ? form.period2End : '',
      }),
    [form.mode, form.period1Start, form.period1End, form.period2Start, form.period2End],
  );

  const liveSimulation = useMemo(() => {
    try {
      const workDate = '2026-12-22'; // Tuesday (matches default work days)
      const draft: Shift = {
        ...form,
        id: 'preview',
        name: form.name || 'معاينة',
        period2Start: form.mode === 'split' ? form.period2Start : '',
        period2End: form.mode === 'split' ? form.period2End : '',
        crossesMidnight: isMidnightPreview,
        workDays: form.workDays.length > 0 ? form.workDays : [2],
      };
      if (!TIME_HHMM_REGEX.test(simIn1) || !TIME_HHMM_REGEX.test(simOut1)) return null;
      const punches = [
        { localDateTime: `${workDate} ${simIn1}:00` },
        {
          localDateTime: `${
            simOut1 <= simIn1 && form.mode === 'single' ? '2026-12-23' : workDate
          } ${simOut1}:00`,
        },
      ];
      if (form.mode === 'split' && TIME_HHMM_REGEX.test(simIn2) && TIME_HHMM_REGEX.test(simOut2)) {
        punches.push({ localDateTime: `${workDate} ${simIn2}:00` });
        punches.push({
          localDateTime: `${simOut2 <= simIn2 ? '2026-12-23' : workDate} ${simOut2}:00`,
        });
      }
      return computeDailyAttendance({ ...draft, workDays: [0, 1, 2, 3, 4, 5, 6] }, workDate, punches);
    } catch {
      return null;
    }
  }, [form, isMidnightPreview, simIn1, simOut1, simIn2, simOut2]);

  const openNew = () => {
    setEditing(null);
    setForm(DEFAULT_FORM);
    setSimIn1('08:18');
    setSimOut1('16:40');
    setModalOpen(true);
  };

  const openEdit = (shift: Shift) => {
    setEditing(shift);
    setForm({
      name: shift.name,
      mode: shift.mode,
      period1Start: shift.period1Start,
      period1End: shift.period1End,
      period2Start: shift.period2Start || '17:00',
      period2End: shift.period2End || '21:00',
      graceMinutes: shift.graceMinutes,
      earlyLeaveToleranceMinutes: shift.earlyLeaveToleranceMinutes,
      overtimeAfterMinutes: shift.overtimeAfterMinutes,
      deductGraceFromLate: shift.deductGraceFromLate,
      dedupeMinutes: shift.dedupeMinutes,
      workDays: shift.workDays,
    });
    setSimIn1(shift.period1Start);
    setSimOut1(shift.period1End);
    setSimIn2(shift.period2Start || '17:00');
    setSimOut2(shift.period2End || '21:00');
    setModalOpen(true);
  };

  const toggleWorkDay = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      workDays: prev.workDays.includes(idx)
        ? prev.workDays.filter((d) => d !== idx)
        : [...prev.workDays, idx].sort((a, b) => a - b),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (form.mode === 'split') {
      if (!TIME_HHMM_REGEX.test(form.period2Start) || !TIME_HHMM_REGEX.test(form.period2End)) {
        setError('يرجى تحديد وقت بداية ونهاية الفترة الثانية بصيغة صحيحة (HH:MM).');
        return;
      }
    }

    const parsed = shiftSchema.safeParse({
      ...form,
      graceMinutes: Number(form.graceMinutes),
      earlyLeaveToleranceMinutes: Number(form.earlyLeaveToleranceMinutes),
      overtimeAfterMinutes: Number(form.overtimeAfterMinutes),
      dedupeMinutes: Number(form.dedupeMinutes),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'تحقق من إعدادات جدول الدوام');
      return;
    }

    const crossesMidnight = detectCrossesMidnight({
      mode: parsed.data.mode,
      period1Start: parsed.data.period1Start,
      period1End: parsed.data.period1End,
      period2Start: parsed.data.mode === 'split' ? parsed.data.period2Start : '',
      period2End: parsed.data.mode === 'split' ? parsed.data.period2End : '',
    });

    setBusy(true);
    try {
      await saveShift(
        org.id,
        {
          ...parsed.data,
          period2Start: parsed.data.mode === 'split' ? parsed.data.period2Start : '',
          period2End: parsed.data.mode === 'split' ? parsed.data.period2End : '',
          crossesMidnight,
        },
        editing?.id,
      );
      await onReload();
      setModalOpen(false);
      setSuccess(editing ? 'تم تحديث جدول الدوام.' : 'تم إنشاء جدول الدوام بنجاح.');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    setError('');
    try {
      await deleteShift(org.id, confirmDelete.id);
      await onReload();
      setConfirmDelete(null);
      setSuccess('تم حذف جدول الدوام.');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={t.pages.shiftsTitle}
        subtitle={t.pages.shiftsSubtitle}
        actions={
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-2 app-radius-btn bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            إضافة جدول دوام
          </button>
        }
      />

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {success && <SuccessBanner message={success} onDismiss={() => setSuccess('')} />}

      {shifts.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-6 w-6" />}
          title="لا توجد جداول دوام بعد"
          description="أضف جدولًا صباحيًا، مسائيًا، ليليًا (يعبر منتصف الليل)، أو دوام فترتين مع تحديد فترة السماح والإضافي."
          action={
            <button
              type="button"
              onClick={openNew}
              className="px-4 py-2 app-radius-btn bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              إنشاء أول جدول دوام
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {shifts.map((shift) => (
            <div
              key={shift.id}
              className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-5 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-[#0B1F3A]">{shift.name}</h3>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                      <span>{shift.mode === 'split' ? 'فترتان' : 'فترة واحدة'}</span>
                      {shift.crossesMidnight && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-indigo-700 font-medium">
                            <Moon className="h-3 w-3" />
                            يعبر منتصف الليل
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(shift)}
                      className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[#0B1F3A] cursor-pointer"
                      title="تعديل"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(shift)}
                      className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                      title="حذف"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[var(--border-hairline)] space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)] text-xs">الفترة الأولى</span>
                    <span className="font-mono tabular-nums font-medium text-[var(--text-primary)]" dir="ltr">
                      {shift.period1Start} → {shift.period1End}
                    </span>
                  </div>
                  {shift.mode === 'split' && (
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--text-muted)] text-xs">الفترة الثانية</span>
                      <span className="font-mono tabular-nums font-medium text-[var(--text-primary)]" dir="ltr">
                        {shift.period2Start} → {shift.period2End}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)] text-xs">فترة السماح</span>
                    <span className="tabular-nums text-xs text-[var(--text-secondary)]">
                      {shift.graceMinutes} دقيقة
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)] text-xs">بدء احتساب الإضافي</span>
                    <span className="tabular-nums text-xs text-[var(--text-secondary)]">
                      بعد {shift.overtimeAfterMinutes} دقيقة
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                أيام العمل:{' '}
                <span className="text-[var(--text-primary)] font-medium">
                  {shift.workDays.map((d) => ARABIC_WEEKDAYS[d]?.short).join(' · ')}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Shift Form + Live Calculator Preview */}
      <Modal
        open={modalOpen}
        title={editing ? 'تعديل جدول الدوام' : 'إنشاء جدول دوام جديد'}
        onClose={() => setModalOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-5">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">اسم الجدول *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="مثال: الشيفت الليلي للأمن"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">نظام الفترات</label>
              <select
                value={form.mode}
                onChange={(e) => setForm({ ...form, mode: e.target.value as 'single' | 'split' })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-emerald-600 focus:outline-none"
              >
                <option value="single">فترة واحدة (صباحي / مسائي / ليلي)</option>
                <option value="split">فترتان (دوام مجزّأ)</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">بداية الفترة الأولى *</label>
              <input
                type="time"
                required
                value={form.period1Start}
                onChange={(e) => {
                  setForm({ ...form, period1Start: e.target.value });
                  setSimIn1(e.target.value);
                }}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">نهاية الفترة الأولى *</label>
              <input
                type="time"
                required
                value={form.period1End}
                onChange={(e) => {
                  setForm({ ...form, period1End: e.target.value });
                  setSimOut1(e.target.value);
                }}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          {form.mode === 'split' && (
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">بداية الفترة الثانية *</label>
                <input
                  type="time"
                  required
                  value={form.period2Start}
                  onChange={(e) => {
                    setForm({ ...form, period2Start: e.target.value });
                    setSimIn2(e.target.value);
                  }}
                  className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">نهاية الفترة الثانية *</label>
                <input
                  type="time"
                  required
                  value={form.period2End}
                  onChange={(e) => {
                    setForm({ ...form, period2End: e.target.value });
                    setSimOut2(e.target.value);
                  }}
                  className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>
          )}

          {isMidnightPreview && (
            <div className="app-radius-btn bg-indigo-50 border border-indigo-200 px-3.5 py-2.5 text-xs text-indigo-800 flex items-center gap-2">
              <Moon className="h-4 w-4 shrink-0" />
              <span>تم اكتشاف شيفت يعبر منتصف الليل تلقائيًا — سيتم ربط بصمات الانصراف في اليوم التالي بنفس يوم العمل.</span>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">السماح (دقائق)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={form.graceMinutes}
                onChange={(e) => setForm({ ...form, graceMinutes: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">سماح المبكر (د)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={form.earlyLeaveToleranceMinutes}
                onChange={(e) =>
                  setForm({ ...form, earlyLeaveToleranceMinutes: Number(e.target.value) })
                }
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">عتبة الإضافي (د)</label>
              <input
                type="number"
                min={0}
                max={240}
                value={form.overtimeAfterMinutes}
                onChange={(e) => setForm({ ...form, overtimeAfterMinutes: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">منع تكرار (د)</label>
              <input
                type="number"
                min={0}
                max={30}
                value={form.dedupeMinutes}
                onChange={(e) => setForm({ ...form, dedupeMinutes: Number(e.target.value) })}
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={form.deductGraceFromLate}
              onChange={(e) => setForm({ ...form, deductGraceFromLate: e.target.checked })}
              className="h-4 w-4 rounded border-[var(--border-strong)] text-emerald-600 focus:ring-emerald-600"
            />
            <span>خصم فترة السماح من دقائق التأخير عند تجاوزها (بدلًا من احتساب التأخير من وقت بداية الوردية)</span>
          </label>

          <div>
            <span className="block text-sm font-medium text-[var(--text-primary)] mb-2">أيام العمل الأسبوعية</span>
            <div className="flex flex-wrap gap-2">
              {ARABIC_WEEKDAYS.map((day) => {
                const selected = form.workDays.includes(day.index);
                return (
                  <button
                    key={day.index}
                    type="button"
                    onClick={() => toggleWorkDay(day.index)}
                    className={`px-3 py-1.5 app-radius-btn text-xs font-medium border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Minute Accuracy Tester */}
          <div className="pt-4 border-t border-[var(--border-hairline)]">
            <h4 className="text-xs font-bold text-[#0B1F3A] mb-2">
              مختبر دقة الدقائق (معاينة فورية قبل الحفظ)
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <input
                type="time"
                aria-label="دخول 1"
                value={simIn1}
                onChange={(e) => setSimIn1(e.target.value)}
                className="app-radius-btn border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="time"
                aria-label="خروج 1"
                value={simOut1}
                onChange={(e) => setSimOut1(e.target.value)}
                className="app-radius-btn border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-mono"
              />
              {form.mode === 'split' && (
                <>
                  <input
                    type="time"
                    aria-label="دخول 2"
                    value={simIn2}
                    onChange={(e) => setSimIn2(e.target.value)}
                    className="app-radius-btn border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-mono"
                  />
                  <input
                    type="time"
                    aria-label="خروج 2"
                    value={simOut2}
                    onChange={(e) => setSimOut2(e.target.value)}
                    className="app-radius-btn border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-mono"
                  />
                </>
              )}
            </div>
            {liveSimulation && (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] tabular-nums">
                <span>ساعات العمل: <strong className="text-[#0B1F3A]">{formatMinutesAr(liveSimulation.workedMinutes)}</strong> ({liveSimulation.workedMinutes} د)</span>
                <span aria-hidden="true">·</span>
                <span>التأخير: <strong className="text-amber-700">{liveSimulation.lateMinutes} د</strong></span>
                <span aria-hidden="true">·</span>
                <span>الخروج المبكر: <strong>{liveSimulation.earlyLeaveMinutes} د</strong></span>
                <span aria-hidden="true">·</span>
                <span>الإضافي: <strong className="text-[var(--accent-text)]">{liveSimulation.overtimeMinutes} د</strong></span>
              </div>
            )}
          </div>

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
              className="px-5 py-2 app-radius-btn bg-[var(--accent)] text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : editing ? 'حفظ التعديلات' : 'إنشاء الجدول'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={!!confirmDelete}
        title="حذف جدول الدوام"
        message={`هل أنت متأكد من حذف "${confirmDelete?.name}"؟`}
        busy={busy}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
};
