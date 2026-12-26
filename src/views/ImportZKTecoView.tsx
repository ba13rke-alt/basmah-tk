import React, { useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/appearance';
import { CheckCircle2, FileUp, History, Trash2, UploadCloud } from 'lucide-react';
import { parseZKTecoContent, type PreviewRowStatus, type ZKTecoParseSummary } from '../lib/zktecoParser';
import { commitImportAndRecalculate, fetchExistingPunchIds } from '../lib/firestoreService';
import { formatReadableError } from '../lib/firebase';
import { ErrorBanner, PageHeader, SuccessBanner } from '../components/UIPrimitives';
import type { Device, Employee, ImportBatch, Organization, Shift } from '../types/models';

interface ImportZKTecoViewProps {
  org: Organization;
  uid: string;
  userEmail: string;
  employees: Employee[];
  shifts: Shift[];
  devices: Device[];
  importBatches: ImportBatch[];
  onReload: () => Promise<void>;
}

const PREVIEW_LABELS: Record<PreviewRowStatus, { label: string; textClass: string }> = {
  new: { label: 'جديد — جاهز للاستيراد', textClass: 'text-[var(--accent-text)] font-medium' },
  duplicate_in_file: { label: 'مكرر داخل الملف', textClass: 'text-amber-700' },
  duplicate_in_db: { label: 'موجود مسبقًا بقاعدة البيانات', textClass: 'text-amber-700' },
  unmatched: { label: 'موظف غير مطابق', textClass: 'text-rose-600 dark:text-rose-300' },
  error: { label: 'خطأ في السطر', textClass: 'text-rose-600 dark:text-rose-300' },
};

export const ImportZKTecoView: React.FC<ImportZKTecoViewProps> = ({
  org,
  uid,
  userEmail,
  employees,
  shifts,
  devices,
  importBatches,
  onReload,
}) => {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [fileName, setFileName] = useState('');
  const [summary, setSummary] = useState<ZKTecoParseSummary | null>(null);
  const [filterStatus, setFilterStatus] = useState<'all' | PreviewRowStatus>('all');
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setError('');
    setSuccess('');
    setSummary(null);

    const lowerName = file.name.toLowerCase();
    const allowedExts = ['.dat', '.txt', '.csv', '.tsv'];
    if (!allowedExts.some((ext) => lowerName.endsWith(ext))) {
      setError('صيغة الملف غير مدعومة. الصيغ المسموحة فقط: .dat, .txt, .csv, .tsv');
      if (fileRef.current) fileRef.current.value = '';
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError('حجم الملف يتجاوز 10 ميجابايت. قسّم الملف إلى دفعات أصغر.');
      if (fileRef.current) fileRef.current.value = '';
      return;
    }

    setParsing(true);
    setFileName(file.name);
    try {
      const text = await file.text();
      // First pass to discover min/max dates so we only query Firestore for relevant range
      const roughPass = parseZKTecoContent(text, employees, new Set());
      const validDates = roughPass.rows
        .map((r) => r.localDate)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort();

      let existingIds = new Set<string>();
      if (validDates.length > 0) {
        existingIds = await fetchExistingPunchIds(
          org.id,
          validDates[0],
          validDates[validDates.length - 1],
        );
      }

      const finalSummary = parseZKTecoContent(text, employees, existingIds);
      setSummary(finalSummary);
      setFilterStatus('all');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const filteredRows = useMemo(() => {
    if (!summary) return [];
    if (filterStatus === 'all') return summary.rows;
    return summary.rows.filter((r) => r.status === filterStatus);
  }, [summary, filterStatus]);

  const handleCommit = async () => {
    if (!summary) return;
    const newRows = summary.rows.filter(
      (r) => r.status === 'new' && r.matchedEmployee && r.punchDocId,
    );
    if (newRows.length === 0) {
      setError('لا توجد بصمات جديدة صالحة للاستيراد (جميع السجلات مكررة أو غير مطابقة).');
      return;
    }

    setCommitting(true);
    setError('');
    setSuccess('');
    try {
      const device = devices.find((d) => d.id === selectedDeviceId) || null;
      const result = await commitImportAndRecalculate({
        orgId: org.id,
        uid,
        userEmail,
        fileName,
        device,
        totalRows: summary.totalRows,
        duplicateCount: summary.duplicateCount,
        unmatchedCount: summary.unmatchedCount,
        errorCount: summary.errorCount,
        newPunches: newRows.map((r) => ({
          docId: r.punchDocId!,
          employee: r.matchedEmployee!,
          deviceUserId: r.deviceUserId,
          localDateTime: r.localDateTime,
          localDate: r.localDate,
          punchTime: r.punchTime,
          punchType: r.punchType,
        })),
        employees,
        shifts,
      });
      await onReload();
      setSummary(null);
      setFileName('');
      setSuccess(
        `تم استيراد ${result.savedPunches} بصمة جديدة وتحديث ${result.updatedRecords} سجل حضور بنجاح (دون تكرار).`,
      );
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={t.pages.importTitle}
        subtitle={t.pages.importSubtitle}
      />

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {success && <SuccessBanner message={success} onDismiss={() => setSuccess('')} />}

      {employees.length === 0 && (
        <div className="mb-5 app-radius-card border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-200">
          تنبيه: لا يوجد موظفون مضافون في مؤسستك بعد. أضف الموظفين مع تعبئة «معرف المستخدم بجهاز البصمة» حتى يتمكن النظام من مطابقة أسطر الملف تلقائيًا.
        </div>
      )}

      {/* Upload Box */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-6 mb-6">
        <div className="grid md:grid-cols-12 gap-5 items-end">
          <div className="md:col-span-4">
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1.5">
              ربط الدفعة بجهاز بصمة (اختياري)
            </label>
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2.5 text-sm"
            >
              <option value="">بدون تحديد جهاز</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.model})
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-[var(--text-muted)]">
              عند اختيار جهاز، سيُسجَّل وقت آخر استيراد ملف في صفحة الأجهزة بوضوح.
            </p>
          </div>

          <div className="md:col-span-8">
            <input
              ref={fileRef}
              type="file"
              accept=".dat,.txt,.csv,.tsv"
              className="hidden"
              id="zkteco-file-input"
              onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
            />
            <label
              htmlFor="zkteco-file-input"
              className="flex flex-col sm:flex-row items-center justify-between gap-4 app-radius-card border-2 border-dashed border-[var(--border-strong)] hover:border-emerald-600 bg-[var(--bg-subtle)]/70 hover:bg-[var(--accent-soft)] px-6 py-5 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3.5 text-right">
                <div className="h-11 w-11 app-radius-card bg-[#0B1F3A] text-white flex items-center justify-center shrink-0">
                  <UploadCloud className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-[#0B1F3A]">
                    {parsing ? 'جارٍ تحليل الملف وفحص التكرار...' : 'اختر ملف بصمة ZKTeco للمعاينة'}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] mt-0.5">
                    الصيغ المدعومة: attlog.dat · TXT · CSV · TSV (الحد الأقصى 10MB)
                  </div>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 px-4 py-2 app-radius-btn bg-[var(--accent)] text-white text-xs font-semibold whitespace-nowrap shrink-0">
                <FileUp className="h-4 w-4" />
                اختيار ملف
              </span>
            </label>
          </div>
        </div>
      </div>

      {/* Preview Table */}
      {summary && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card overflow-hidden mb-6">
          <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#0B1F3A]">
                معاينة الملف: <span className="font-mono text-sm font-normal">{fileName}</span>
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] tabular-nums">
                <span>الإجمالي: <strong>{summary.totalRows}</strong></span>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--accent-text)]">جديد: <strong>{summary.newCount}</strong></span>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700">مكرر (سيتم تجاهله): <strong>{summary.duplicateCount}</strong></span>
                <span aria-hidden="true">·</span>
                <span className="text-rose-600 dark:text-rose-300">غير مطابق: <strong>{summary.unmatchedCount}</strong></span>
                <span aria-hidden="true">·</span>
                <span className="text-rose-600 dark:text-rose-300">أخطاء: <strong>{summary.errorCount}</strong></span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as 'all' | PreviewRowStatus)}
                className="app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
              >
                <option value="all">عرض كل الأسطر ({summary.totalRows})</option>
                <option value="new">الجديد فقط ({summary.newCount})</option>
                <option value="duplicate_in_db">مكرر في القاعدة</option>
                <option value="duplicate_in_file">مكرر في الملف</option>
                <option value="unmatched">غير مطابق ({summary.unmatchedCount})</option>
                <option value="error">الأخطاء ({summary.errorCount})</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setSummary(null);
                  setFileName('');
                }}
                className="p-2 app-radius-btn border border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                title="إلغاء المعاينة"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleCommit}
                disabled={committing || summary.newCount === 0}
                className="inline-flex items-center gap-2 app-radius-btn bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="h-4 w-4" />
                {committing
                  ? 'جارٍ الحفظ وإعادة الحساب...'
                  : `تأكيد استيراد ${summary.newCount} بصمة جديدة`}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[460px]">
            <table className="w-full text-xs text-right border-collapse">
              <thead className="sticky top-0 bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-[var(--text-secondary)] font-semibold">
                <tr>
                  <th className="py-2.5 px-4 whitespace-nowrap">#</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">معرف الجهاز</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">الموظف المطابق</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">التاريخ والوقت</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">ملاحظة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredRows.slice(0, 300).map((row) => {
                  const lbl = PREVIEW_LABELS[row.status];
                  return (
                    <tr key={`${row.lineNumber}_${row.rawLine.slice(0, 12)}`}>
                      <td className="py-2 px-4 font-mono tabular-nums text-[var(--text-muted)]">
                        {row.lineNumber}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-[var(--text-primary)]">
                        {row.deviceUserId || '—'}
                      </td>
                      <td className="py-2 px-4 text-[var(--text-primary)]">
                        {row.matchedEmployee
                          ? `${row.matchedEmployee.fullName} (${row.matchedEmployee.employeeCode})`
                          : '—'}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-[var(--text-secondary)]" dir="ltr">
                        {row.localDateTime || '—'}
                      </td>
                      <td className={`py-2 px-4 whitespace-nowrap ${lbl.textClass}`}>
                        {lbl.label}
                      </td>
                      <td className="py-2 px-4 text-[var(--text-muted)] max-w-xs truncate">
                        {row.reason || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredRows.length > 300 && (
              <p className="px-4 py-3 text-xs text-[var(--text-muted)] bg-[var(--bg-subtle)] border-t border-[var(--border-hairline)]">
                تم عرض أول 300 سطر في المعاينة لتحسين الأداء؛ سيتم استيراد جميع السجلات الجديدة ({summary.newCount}) عند التأكيد.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Import History */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-6">
        <div className="flex items-center gap-2 mb-4">
          <History className="h-4 w-4 text-[#0B1F3A]" />
          <h2 className="text-base font-bold text-[#0B1F3A]">سجل الدفعات المستوردة</h2>
        </div>

        {importBatches.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)] py-6 text-center">
            لم يتم استيراد أي ملف حضور بعد.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3">اسم الملف</th>
                  <th className="py-2.5 px-3">الإجمالي</th>
                  <th className="py-2.5 px-3">الجديد</th>
                  <th className="py-2.5 px-3">المكرر الممنوع</th>
                  <th className="py-2.5 px-3">غير مطابق</th>
                  <th className="py-2.5 px-3">أخطاء</th>
                  <th className="py-2.5 px-3">الجهاز</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
                {importBatches.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-primary)]">{b.fileName}</td>
                    <td className="py-2.5 px-3">{b.totalRows}</td>
                    <td className="py-2.5 px-3 text-[var(--accent-text)] font-semibold">{b.newCount}</td>
                    <td className="py-2.5 px-3 text-amber-700">{b.duplicateCount}</td>
                    <td className="py-2.5 px-3 text-rose-600 dark:text-rose-300">{b.unmatchedCount}</td>
                    <td className="py-2.5 px-3 text-rose-600 dark:text-rose-300">{b.errorCount}</td>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-muted)]">{b.deviceSerial || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
