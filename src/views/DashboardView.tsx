import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CalendarClock,
  ClipboardList,
  Clock,
  Cpu,
  FileBarChart2,
  FileUp,
  RefreshCw,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import {
  addDays,
  ARABIC_WEEKDAYS,
  formatMinutesAr,
  getWeekdayIndex,
  todayDateStr,
} from '../lib/attendanceEngine';
import { useAppearance, useI18n } from '../lib/appearance';
import { EmptyState, LoadingSkeleton } from '../components/UIPrimitives';
import type { NavRoute } from '../components/AppShell';
import type { AttendanceRecord, AuditLog, Employee, Shift } from '../types/models';
import heroWaveLight from '../assets/images/hero_wave_light_1798035458608.jpg';
import heroWaveDark from '../assets/images/hero_wave_dark_1798035457979.jpg';

const ACCENT_HEX: Record<string, string> = {
  violet: '#6D5DFC',
  ocean: '#2F7CF6',
  cyan: '#0891B2',
  emerald: '#059669',
  rose: '#E11D74',
  amber: '#D97706',
};

const WEEKDAYS_BY_LANG: Record<string, string[]> = {
  ar: ARABIC_WEEKDAYS.map((w) => w.short),
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ur: ['اتوار', 'پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ'],
  fr: ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'],
  es: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'],
  hi: ['रवि', 'सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि'],
};

const DURATION_UNITS: Record<string, { h: string; m: string }> = {
  ar: { h: 'س', m: 'د' },
  en: { h: 'h', m: 'm' },
  ur: { h: 'گھنٹے', m: 'منٹ' },
  fr: { h: 'h', m: 'min' },
  es: { h: 'h', m: 'min' },
  hi: { h: 'घं', m: 'मि' },
};

function formatDuration(minutes: number, lang: string): string {
  if (lang === 'ar') return formatMinutesAr(minutes);
  const units = DURATION_UNITS[lang] || DURATION_UNITS.en;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}${units.m}`;
  if (m === 0) return `${h}${units.h}`;
  return `${h}${units.h} ${m}${units.m}`;
}

interface DashboardViewProps {
  orgName: string;
  userName: string;
  deviceCount: number;
  employees: Employee[];
  shifts: Shift[];
  weeklyRecords: AttendanceRecord[];
  auditLogs: AuditLog[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNavigate: (r: NavRoute) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  orgName,
  userName,
  deviceCount,
  employees,
  shifts,
  weeklyRecords,
  auditLogs,
  loading,
  onRefresh,
  onNavigate,
}) => {
  const { active } = useAppearance();
  const { lang, dir, t, fmt } = useI18n();
  const isDark = active.theme === 'dark';
  const isRtl = dir === 'rtl';
  const accentHex = ACCENT_HEX[active.accent] || '#6D5DFC';
  const firstName = userName.trim().split(/\s+/)[0] || '';

  const today = todayDateStr();
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'active').length,
    [employees],
  );

  const todayStats = useMemo(() => {
    const todays = weeklyRecords.filter((r) => r.workDate === today);
    let present = 0;
    let late = 0;
    let absent = 0;
    let incomplete = 0;
    let workedMinutes = 0;
    let lateMinutes = 0;
    let overtimeMinutes = 0;

    for (const r of todays) {
      if (r.status === 'present' || r.status === 'corrected') present++;
      else if (r.status === 'late') {
        present++;
        late++;
      } else if (r.status === 'absent') absent++;
      else if (r.status === 'incomplete') incomplete++;

      workedMinutes += r.workedMinutes;
      lateMinutes += r.lateMinutes;
      overtimeMinutes += r.overtimeMinutes;
    }

    return {
      totalRecorded: todays.length,
      present,
      late,
      absent,
      incomplete,
      workedMinutes,
      lateMinutes,
      overtimeMinutes,
    };
  }, [weeklyRecords, today]);

  const weeklyChartData = useMemo(() => {
    const days: Array<Record<string, string | number>> = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDays(today, -i);
      const dayIdx = getWeekdayIndex(d);
      const dayList = WEEKDAYS_BY_LANG[lang] || WEEKDAYS_BY_LANG.en;
      const dayShort = dayList[dayIdx] || d.slice(5);
      const recs = weeklyRecords.filter((r) => r.workDate === d);
      days.push({
        date: d,
        day: `${dayShort} ${d.slice(8)}`,
        [t.dashboard.present]: recs.filter((r) => r.status === 'present' || r.status === 'corrected').length,
        [t.dashboard.late]: recs.filter((r) => r.status === 'late').length,
        [t.dashboard.absent]: recs.filter((r) => r.status === 'absent').length,
      });
    }
    return days;
  }, [weeklyRecords, today, lang, t.dashboard.present, t.dashboard.late, t.dashboard.absent]);

  const hasWeeklyData = weeklyRecords.length > 0;

  const quickActions: Array<{
    route: NavRoute;
    label: string;
    hint: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { route: 'attendance', label: t.nav.shortAttendance, hint: t.dashboard.qaAttendanceHint, icon: ClipboardList },
    { route: 'employees', label: t.nav.shortEmployees, hint: fmt(t.dashboard.qaEmployeesActive, { n: activeEmployees }), icon: Users },
    { route: 'shifts', label: t.nav.shortShifts, hint: fmt(t.dashboard.qaShiftsCount, { n: shifts.length }), icon: CalendarClock },
    { route: 'import', label: t.nav.shortImport, hint: t.dashboard.qaImportHint, icon: FileUp },
    { route: 'reports', label: t.nav.shortReports, hint: t.dashboard.qaReportsHint, icon: FileBarChart2 },
    { route: 'devices', label: t.nav.shortDevices, hint: fmt(t.dashboard.qaDevicesCount, { n: deviceCount }), icon: Cpu },
  ];

  return (
    <div className="space-y-6">
      {/* Sleek Glass Ribbon Hero */}
      <section className="relative overflow-hidden app-card min-h-[210px] sm:min-h-[235px] flex flex-col justify-between p-6 sm:p-8">
        <img
          src={isDark ? heroWaveDark : heroWaveLight}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none opacity-90"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background: isDark
              ? 'linear-gradient(to top, rgba(20,23,36,0.92) 0%, rgba(20,23,36,0.45) 55%, rgba(20,23,36,0.18) 100%)'
              : 'linear-gradient(to top, rgba(255,255,255,0.94) 0%, rgba(255,255,255,0.48) 55%, rgba(255,255,255,0.14) 100%)',
          }}
        />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <div className="text-xs font-medium text-[var(--text-secondary)]">
            <span>{orgName}</span>
            <span className="mx-2 text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{today}</span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 app-btn-secondary text-xs font-medium disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t.refresh}
          </button>
        </div>

        <div className="relative z-10 mt-6 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-5">
          <div>
            <h1
              className="text-3xl sm:text-4xl font-bold text-[var(--text-primary)] tracking-tight"
              style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
            >
              {fmt(t.dashboard.welcome, { name: firstName }).trim()}
            </h1>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              {t.dashboard.heroSubtitle}
            </p>
          </div>

          <div
            className={`flex items-center divide-x divide-[var(--border-strong)]/60 ${
              isRtl ? 'divide-x-reverse' : ''
            }`}
          >
            <div className={`${isRtl ? 'pl-5' : 'pr-5'} text-center`}>
              <div className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
                {todayStats.present}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">{t.dashboard.present}</div>
            </div>
            <div className="px-5 text-center">
              <div className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
                {todayStats.late}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">{t.dashboard.late}</div>
            </div>
            <div className={`${isRtl ? 'pr-5' : 'pl-5'} text-center`}>
              <div className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
                {activeEmployees}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">{t.dashboard.employee}</div>
            </div>
          </div>
        </div>
      </section>

      {loading && employees.length === 0 ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <>
          {/* 2x3 Quick Action Grid */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3.5">
            {quickActions.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.route}
                  type="button"
                  onClick={() => onNavigate(item.route)}
                  className={`app-card app-card-hover px-4 py-4 flex items-center gap-3.5 cursor-pointer ${
                    isRtl ? 'text-right' : 'text-left'
                  }`}
                >
                  <div
                    className="h-10 w-10 app-radius-btn flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {item.label}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] truncate tabular-nums">
                      {item.hint}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="app-card p-5">
              <div className="flex items-center justify-between text-[var(--text-secondary)] text-xs font-medium">
                <span>{t.dashboard.todayAttendance}</span>
                <UserCheck className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-3 text-3xl font-bold text-[var(--text-primary)] tabular-nums">
                {todayStats.present}
                <span className={`text-base font-normal text-[var(--text-muted)] ${isRtl ? 'mr-1.5' : 'ml-1.5'}`}>
                  / {activeEmployees}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                {activeEmployees === 0
                  ? t.dashboard.noActiveEmployees
                  : fmt(t.dashboard.recordedToday, { n: todayStats.totalRecorded })}
              </p>
            </div>

            <div className="app-card p-5">
              <div className="flex items-center justify-between text-[var(--text-secondary)] text-xs font-medium">
                <span>{t.dashboard.lateCases}</span>
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-3 text-3xl font-bold text-[var(--text-primary)] tabular-nums">
                {todayStats.late}
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-muted)] tabular-nums">
                {fmt(t.dashboard.totalLate, { t: formatDuration(todayStats.lateMinutes, lang) })}
              </p>
            </div>

            <div className="app-card p-5">
              <div className="flex items-center justify-between text-[var(--text-secondary)] text-xs font-medium">
                <span>{t.dashboard.todayAbsence}</span>
                <UserMinus className="h-4 w-4 text-rose-500" />
              </div>
              <div className="mt-3 text-3xl font-bold text-[var(--text-primary)] tabular-nums">
                {todayStats.absent}
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-muted)] tabular-nums">
                {fmt(t.dashboard.incompletePunches, { n: todayStats.incomplete })}
              </p>
            </div>

            <div className="app-card p-5">
              <div className="flex items-center justify-between text-[var(--text-secondary)] text-xs font-medium">
                <span>{t.dashboard.workedAndOvertime}</span>
                <Clock className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
              </div>
              <div className="mt-3 text-3xl font-bold text-[var(--text-primary)] tabular-nums">
                {formatDuration(todayStats.workedMinutes, lang)}
              </div>
              <p className="mt-1.5 text-xs text-emerald-600 dark:text-emerald-400 tabular-nums">
                {fmt(t.dashboard.overtimeToday, { t: formatDuration(todayStats.overtimeMinutes, lang) })}
              </p>
            </div>
          </div>

          {/* Chart & Recent Activity */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <div className="xl:col-span-8 app-card p-6">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h2 className="text-base font-bold text-[var(--text-primary)]">
                    {t.dashboard.weeklyChartTitle}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    {t.dashboard.weeklyChartSubtitle}
                  </p>
                </div>
              </div>

              {!hasWeeklyData ? (
                <EmptyState
                  icon={<CalendarClock className="h-6 w-6" />}
                  title={t.dashboard.noWeeklyDataTitle}
                  description={t.dashboard.noWeeklyDataDesc}
                  action={
                    <button
                      type="button"
                      onClick={() => onNavigate('import')}
                      className="px-4 py-2 app-btn-primary text-sm font-medium cursor-pointer"
                    >
                      {t.dashboard.importFileBtn}
                    </button>
                  }
                />
              ) : (
                <div className="h-72 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={weeklyChartData}
                      margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={isDark ? 'rgba(255,255,255,0.08)' : '#E2E5F0'}
                        vertical={false}
                      />
                      <XAxis
                        dataKey="day"
                        tick={{ fontSize: 12, fill: isDark ? '#A6AEC8' : '#50566E' }}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 12, fill: isDark ? '#A6AEC8' : '#50566E' }}
                      />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '12px',
                          border: isDark
                            ? '1px solid rgba(255,255,255,0.12)'
                            : '1px solid #E2E5F0',
                          backgroundColor: isDark ? '#141724' : '#FFFFFF',
                          color: isDark ? '#F4F5FA' : '#101424',
                          fontSize: '12px',
                          direction: dir,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                      <Bar dataKey={t.dashboard.present} fill={accentHex} radius={[6, 6, 0, 0]} />
                      <Bar dataKey={t.dashboard.late} fill="#F59E0B" radius={[6, 6, 0, 0]} />
                      <Bar dataKey={t.dashboard.absent} fill="#EF4444" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="xl:col-span-4 app-card p-6 flex flex-col">
              <h2 className="text-base font-bold text-[var(--text-primary)] mb-1">
                {t.dashboard.recentLogsTitle}
              </h2>
              <p className="text-xs text-[var(--text-muted)] mb-4">
                {t.dashboard.recentLogsSubtitle}
              </p>
              {auditLogs.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)] py-8 text-center">
                  {t.dashboard.noLogsYet}
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border-hairline)] -mx-2 flex-1">
                  {auditLogs.slice(0, 7).map((log) => (
                    <li key={log.id} className="px-2 py-3">
                      <p className="text-sm text-[var(--text-primary)] leading-snug">
                        {log.summary}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <span className="font-mono truncate">
                          {log.performedByEmail || t.dashboard.systemUser}
                        </span>
                        {log.reason && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{log.reason}</span>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
