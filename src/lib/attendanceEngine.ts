import type { AttendanceStatus, Shift } from '../types/models';

export interface PunchInput {
  localDateTime: string; // "YYYY-MM-DD HH:mm" or "YYYY-MM-DD HH:mm:ss"
  punchType?: 'check_in' | 'check_out' | 'auto';
}

export interface ShiftWindow {
  startMin: number; // absolute UTC-epoch minute
  endMin: number;   // absolute UTC-epoch minute
  scheduledDuration: number;
}

export interface ComputedAttendance {
  workDate: string;
  isOvernight: boolean;
  period1In: string;
  period1Out: string;
  period2In: string;
  period2Out: string;
  scheduledMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  status: AttendanceStatus;
  matchedPunchCount: number;
}

/**
 * Pure calendar UTC minute conversion — completely immune to browser DST shifts.
 * Example: "2026-12-22 22:07" -> integer minutes since Unix epoch in wall-clock space.
 */
export function parseLocalDateTimeToMinutes(dateTimeStr: string): number {
  const clean = dateTimeStr.trim().replace('T', ' ');
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) {
    throw new Error(`صيغة التاريخ والوقت غير صالحة: ${dateTimeStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const ms = Date.UTC(year, month, day, hour, minute, 0, 0);
  return Math.floor(ms / 60000);
}

export function dateStrToDayStartMinutes(dateStr: string): number {
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`صيغة التاريخ غير صالحة: ${dateStr}`);
  }
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0);
  return Math.floor(ms / 60000);
}

export function parseHHMM(hhmm: string): number {
  const match = hhmm.trim().match(/^(\d{2}):(\d{2})$/);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function getWeekdayIndex(dateStr: string): number {
  const ms = dateStrToDayStartMinutes(dateStr) * 60000;
  return new Date(ms).getUTCDay(); // 0 = Sun ... 6 = Sat
}

export function formatMinutesToClock(absMinutes: number, referenceDateStr?: string): string {
  const d = new Date(absMinutes * 60000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  if (!referenceDateStr) return `${hh}:${mm}`;
  const yyyy = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const punchDate = `${yyyy}-${mo}-${dd}`;
  if (punchDate !== referenceDateStr) {
    return `${hh}:${mm} (${dd}/${mo})`;
  }
  return `${hh}:${mm}`;
}

export function detectCrossesMidnight(shift: Pick<Shift, 'mode' | 'period1Start' | 'period1End' | 'period2Start' | 'period2End'>): boolean {
  const p1Start = parseHHMM(shift.period1Start);
  const p1End = parseHHMM(shift.period1End);
  if (p1End <= p1Start) return true;
  if (shift.mode === 'split' && shift.period2Start && shift.period2End) {
    const p2Start = parseHHMM(shift.period2Start);
    const p2End = parseHHMM(shift.period2End);
    if (p2Start < p1End) return true;
    if (p2End <= p2Start) return true;
  }
  return false;
}

export function buildShiftWindows(shift: Shift, workDate: string): ShiftWindow[] {
  const day0 = dateStrToDayStartMinutes(workDate);
  const p1StartRel = parseHHMM(shift.period1Start);
  const p1EndRel = parseHHMM(shift.period1End);
  const p1EndAdj = p1EndRel <= p1StartRel ? p1EndRel + 1440 : p1EndRel;

  const windows: ShiftWindow[] = [
    {
      startMin: day0 + p1StartRel,
      endMin: day0 + p1EndAdj,
      scheduledDuration: p1EndAdj - p1StartRel,
    },
  ];

  if (shift.mode === 'split' && shift.period2Start && shift.period2End) {
    let p2StartRel = parseHHMM(shift.period2Start);
    let p2EndRel = parseHHMM(shift.period2End);
    if (p2StartRel < p1EndAdj) {
      // Handle split shift wrapping into next calendar day
      if (p2StartRel + 1440 >= p1EndAdj && p1EndAdj >= 1440) {
        p2StartRel += 1440;
        p2EndRel += 1440;
      } else if (p2StartRel < p1StartRel) {
        p2StartRel += 1440;
        p2EndRel += 1440;
      }
    }
    if (p2EndRel <= p2StartRel) {
      p2EndRel += 1440;
    }
    windows.push({
      startMin: day0 + p2StartRel,
      endMin: day0 + p2EndRel,
      scheduledDuration: p2EndRel - p2StartRel,
    });
  }

  return windows;
}

/**
 * Remove accidental double-taps within `dedupeMinutes` (strictly keeping earliest punch).
 */
export function deduplicatePunches(punches: PunchInput[], dedupeMinutes: number): number[] {
  return deduplicatePunchEntries(punches, dedupeMinutes).map((entry) => entry.absMin);
}

interface DedupedPunchEntry {
  absMin: number;
  punchType: 'check_in' | 'check_out' | 'auto';
}

function deduplicatePunchEntries(
  punches: PunchInput[],
  dedupeMinutes: number,
): DedupedPunchEntry[] {
  const sorted: DedupedPunchEntry[] = punches
    .map((p) => ({
      absMin: parseLocalDateTimeToMinutes(p.localDateTime),
      punchType: (p.punchType || 'auto') as 'check_in' | 'check_out' | 'auto',
    }))
    .sort((a, b) => a.absMin - b.absMin);

  if (sorted.length === 0) return [];
  const result: DedupedPunchEntry[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i].absMin - result[result.length - 1].absMin;
    if (gap > dedupeMinutes) {
      result.push(sorted[i]);
    }
  }
  return result;
}

function calcLateMinutes(
  actualIn: number,
  scheduledStart: number,
  scheduledEnd: number,
  graceMinutes: number,
  deductGraceFromLate: boolean,
): number {
  // If punch started at/after shift end, do not charge absurd full-shift lateness
  if (actualIn >= scheduledEnd) return 0;
  const diff = actualIn - scheduledStart;
  if (diff <= graceMinutes) return 0;
  return deductGraceFromLate ? diff - graceMinutes : diff;
}

function calcEarlyLeaveMinutes(
  actualOut: number,
  scheduledStart: number,
  scheduledEnd: number,
  earlyLeaveToleranceMinutes: number,
): number {
  // If punch ended at/before shift start, it did not leave early from an active shift
  if (actualOut <= scheduledStart) return 0;
  const diff = scheduledEnd - actualOut;
  if (diff <= earlyLeaveToleranceMinutes) return 0;
  return diff;
}

function calcOvertimeMinutes(
  actualIn: number,
  actualOut: number,
  w: ShiftWindow,
  graceMinutes: number,
  overtimeAfterMinutes: number,
): number {
  // Out-of-shift punch pair starting after shift end or ending before shift start
  if (actualIn >= w.endMin || actualOut <= w.startMin) return 0;
  const extraAfterEnd = actualOut - w.endMin;
  if (extraAfterEnd <= 0 || extraAfterEnd < overtimeAfterMinutes) return 0;

  const worked = Math.max(0, actualOut - actualIn);
  // If employee arrived within grace period, credit full time past scheduled end.
  // If employee arrived late past grace, require completing scheduled duration before crediting overtime.
  if (actualIn > w.startMin + graceMinutes) {
    const netExtra = worked - w.scheduledDuration;
    if (netExtra <= 0 || netExtra < overtimeAfterMinutes) return 0;
    return Math.min(extraAfterEnd, netExtra, worked);
  }
  return Math.min(extraAfterEnd, worked);
}

/**
 * Computes exact minute-level daily attendance for a given workDate and Shift.
 * Properly handles:
 * - Single-period day shifts
 * - Overnight / night shifts crossing midnight (e.g. 22:00 -> 06:00)
 * - Split two-period shifts (e.g. 09:00-13:00 & 17:00-21:00, or period 2 crossing midnight)
 * - Grace period boundaries, early leave, overtime threshold, single check-out punches,
 *   out-of-shift punch protection, and double-tap suppression.
 */
export function computeDailyAttendance(
  shift: Shift,
  workDate: string,
  allPunches: PunchInput[],
): ComputedAttendance {
  const weekday = getWeekdayIndex(workDate);
  const isWorkDay = shift.workDays.includes(weekday);
  const windows = buildShiftWindows(shift, workDate);
  const isOvernight = detectCrossesMidnight(shift);
  const scheduledMinutes = isWorkDay
    ? windows.reduce((sum, w) => sum + w.scheduledDuration, 0)
    : 0;

  const firstStart = windows[0].startMin;
  const lastEnd = windows[windows.length - 1].endMin;

  // Match window safely captures early arrivals (up to 3h before shift)
  // and late checkouts (up to 6h after shift end, next morning for night shifts).
  const captureStart = firstStart - 180;
  const captureEnd = lastEnd + 360;

  const dedupedEntries = deduplicatePunchEntries(allPunches, shift.dedupeMinutes).filter(
    (entry) => entry.absMin >= captureStart && entry.absMin <= captureEnd,
  );

  if (dedupedEntries.length === 0) {
    return {
      workDate,
      isOvernight,
      period1In: '',
      period1Out: '',
      period2In: '',
      period2Out: '',
      scheduledMinutes,
      workedMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      status: isWorkDay ? 'absent' : 'off_day',
      matchedPunchCount: 0,
    };
  }

  let period1In = '';
  let period1Out = '';
  let period2In = '';
  let period2Out = '';
  let workedMinutes = 0;
  let lateMinutes = 0;
  let earlyLeaveMinutes = 0;
  let overtimeMinutes = 0;
  let incomplete = false;

  if (shift.mode === 'single' || windows.length === 1) {
    const w = windows[0];
    if (dedupedEntries.length >= 2) {
      const inMin = dedupedEntries[0].absMin;
      const outMin = dedupedEntries[dedupedEntries.length - 1].absMin;
      period1In = formatMinutesToClock(inMin, workDate);
      period1Out = formatMinutesToClock(outMin, workDate);
      workedMinutes = Math.max(0, outMin - inMin);
      lateMinutes = isWorkDay
        ? calcLateMinutes(inMin, w.startMin, w.endMin, shift.graceMinutes, shift.deductGraceFromLate)
        : 0;
      earlyLeaveMinutes = isWorkDay && inMin < w.endMin
        ? calcEarlyLeaveMinutes(outMin, w.startMin, w.endMin, shift.earlyLeaveToleranceMinutes)
        : 0;
      overtimeMinutes = isWorkDay
        ? calcOvertimeMinutes(inMin, outMin, w, shift.graceMinutes, shift.overtimeAfterMinutes)
        : workedMinutes;
    } else {
      const only = dedupedEntries[0];
      incomplete = true;
      if (only.punchType === 'check_out') {
        period1Out = formatMinutesToClock(only.absMin, workDate);
      } else {
        period1In = formatMinutesToClock(only.absMin, workDate);
        lateMinutes = isWorkDay
          ? calcLateMinutes(only.absMin, w.startMin, w.endMin, shift.graceMinutes, shift.deductGraceFromLate)
          : 0;
      }
    }
  } else {
    // Split (two-period) shift: partition punches around midpoint of gap between Period 1 end and Period 2 start
    const w1 = windows[0];
    const w2 = windows[1];
    const splitBoundary = Math.floor((w1.endMin + w2.startMin) / 2);

    const p1Punches = dedupedEntries.filter((e) => e.absMin <= splitBoundary);
    const p2Punches = dedupedEntries.filter((e) => e.absMin > splitBoundary);

    if (p1Punches.length > 0) {
      if (p1Punches.length >= 2) {
        const in1 = p1Punches[0].absMin;
        const out1 = p1Punches[p1Punches.length - 1].absMin;
        period1In = formatMinutesToClock(in1, workDate);
        period1Out = formatMinutesToClock(out1, workDate);
        workedMinutes += Math.max(0, out1 - in1);
        if (isWorkDay) {
          lateMinutes += calcLateMinutes(in1, w1.startMin, w1.endMin, shift.graceMinutes, shift.deductGraceFromLate);
          if (in1 < w1.endMin) {
            earlyLeaveMinutes += calcEarlyLeaveMinutes(out1, w1.startMin, w1.endMin, shift.earlyLeaveToleranceMinutes);
          }
          overtimeMinutes += calcOvertimeMinutes(in1, out1, w1, shift.graceMinutes, shift.overtimeAfterMinutes);
        }
      } else {
        const only1 = p1Punches[0];
        incomplete = true;
        if (only1.punchType === 'check_out') {
          period1Out = formatMinutesToClock(only1.absMin, workDate);
        } else {
          period1In = formatMinutesToClock(only1.absMin, workDate);
          if (isWorkDay) {
            lateMinutes += calcLateMinutes(only1.absMin, w1.startMin, w1.endMin, shift.graceMinutes, shift.deductGraceFromLate);
          }
        }
      }
    } else if (isWorkDay) {
      incomplete = true;
    }

    if (p2Punches.length > 0) {
      if (p2Punches.length >= 2) {
        const in2 = p2Punches[0].absMin;
        const out2 = p2Punches[p2Punches.length - 1].absMin;
        period2In = formatMinutesToClock(in2, workDate);
        period2Out = formatMinutesToClock(out2, workDate);
        workedMinutes += Math.max(0, out2 - in2);
        if (isWorkDay) {
          lateMinutes += calcLateMinutes(in2, w2.startMin, w2.endMin, shift.graceMinutes, shift.deductGraceFromLate);
          if (in2 < w2.endMin) {
            earlyLeaveMinutes += calcEarlyLeaveMinutes(out2, w2.startMin, w2.endMin, shift.earlyLeaveToleranceMinutes);
          }
          overtimeMinutes += calcOvertimeMinutes(in2, out2, w2, shift.graceMinutes, shift.overtimeAfterMinutes);
        }
      } else {
        const only2 = p2Punches[0];
        incomplete = true;
        if (only2.punchType === 'check_out') {
          period2Out = formatMinutesToClock(only2.absMin, workDate);
        } else {
          period2In = formatMinutesToClock(only2.absMin, workDate);
          if (isWorkDay) {
            lateMinutes += calcLateMinutes(only2.absMin, w2.startMin, w2.endMin, shift.graceMinutes, shift.deductGraceFromLate);
          }
        }
      }
    } else if (isWorkDay) {
      incomplete = true;
    }

    if (!isWorkDay) {
      overtimeMinutes = workedMinutes;
    }
  }

  let status: AttendanceStatus;
  if (!isWorkDay) {
    status = incomplete ? 'incomplete' : 'present';
  } else if (incomplete) {
    status = 'incomplete';
  } else if (lateMinutes > 0) {
    status = 'late';
  } else {
    status = 'present';
  }

  const clampedWorked = Math.min(1440, Math.max(0, workedMinutes));
  return {
    workDate,
    isOvernight,
    period1In,
    period1Out,
    period2In,
    period2Out,
    scheduledMinutes: Math.min(1440, Math.max(0, scheduledMinutes)),
    workedMinutes: clampedWorked,
    lateMinutes: Math.min(1440, Math.max(0, lateMinutes)),
    earlyLeaveMinutes: Math.min(1440, Math.max(0, earlyLeaveMinutes)),
    overtimeMinutes: Math.min(clampedWorked, 1440, Math.max(0, overtimeMinutes)),
    status,
    matchedPunchCount: dedupedEntries.length,
  };
}

/**
 * Determine which shift workDate a given punch belongs to (crucial for overnight morning checkouts).
 */
export function resolvePunchWorkDate(shift: Shift, punchLocalDateTime: string): string {
  const punchDate = punchLocalDateTime.trim().slice(0, 10);
  if (!detectCrossesMidnight(shift)) {
    return punchDate;
  }
  const prevDate = addDays(punchDate, -1);
  const prevWindows = buildShiftWindows(shift, prevDate);
  const punchMin = parseLocalDateTimeToMinutes(punchLocalDateTime);
  const prevEnd = prevWindows[prevWindows.length - 1].endMin;
  // If punch falls before the previous night's shift end + 6h checkout buffer, assign it to previous night shift
  if (punchMin <= prevEnd + 360) {
    const prevStart = prevWindows[0].startMin;
    if (punchMin >= prevStart - 180) {
      return prevDate;
    }
  }
  return punchDate;
}

export function addDays(dateStr: string, delta: number): string {
  const ms = (dateStrToDayStartMinutes(dateStr) + delta * 1440) * 60000;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentMonthStr(): string {
  return todayDateStr().slice(0, 7);
}

export function getMonthDates(yearMonth: string): string[] {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return [];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const list: string[] = [];
  for (let d = 1; d <= days; d++) {
    list.push(`${yStr}-${mStr}-${String(d).padStart(2, '0')}`);
  }
  return list;
}

export function formatMinutesAr(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins} د`;
  if (mins === 0) return `${hrs} س`;
  return `${hrs} س ${mins} د`;
}

export function formatMinutesHHMM(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export const ARABIC_WEEKDAYS = [
  { index: 0, label: 'الأحد', short: 'أحد' },
  { index: 1, label: 'الإثنين', short: 'إثنين' },
  { index: 2, label: 'الثلاثاء', short: 'ثلاثاء' },
  { index: 3, label: 'الأربعاء', short: 'أربعاء' },
  { index: 4, label: 'الخميس', short: 'خميس' },
  { index: 5, label: 'الجمعة', short: 'جمعة' },
  { index: 6, label: 'السبت', short: 'سبت' },
];

export const STATUS_LABELS_AR: Record<AttendanceStatus, { label: string; colorClass: string; textClass: string }> = {
  present: { label: 'حاضر', colorClass: 'bg-emerald-600/10', textClass: 'text-emerald-700' },
  late: { label: 'متأخر', colorClass: 'bg-amber-500/10', textClass: 'text-amber-700' },
  absent: { label: 'غائب', colorClass: 'bg-rose-600/10', textClass: 'text-rose-700' },
  incomplete: { label: 'ناقص بصمة', colorClass: 'bg-sky-600/10', textClass: 'text-sky-700' },
  off_day: { label: 'إجازة أسبوعية', colorClass: 'bg-slate-200/70', textClass: 'text-slate-600' },
  corrected: { label: 'مصحّح يدويًا', colorClass: 'bg-indigo-600/10', textClass: 'text-indigo-700' },
};

export function makePunchDocId(deviceOrEmpCode: string, localDateTime: string): string {
  const safeCode = deviceOrEmpCode.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  const safeDt = localDateTime.trim().replace(/[^0-9]/g, '').slice(0, 14);
  return `p_${safeCode}_${safeDt}`;
}

export function makeRecordDocId(employeeId: string, workDate: string): string {
  const safeEmp = employeeId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return `r_${safeEmp}_${workDate}`;
}

export interface ShiftPunchAccess {
  hasShift: boolean;
  isOffDay: boolean;
  isInsideShiftWindow: boolean;
  workDate: string;
  periodIndex: 1 | 2;
  canCheckIn: boolean;
  canCheckOut: boolean;
  checkInBlockedReason: string;
  checkOutBlockedReason: string;
  alreadyCheckedIn: boolean;
  alreadyCheckedOut: boolean;
  recordedInTime: string;
  recordedOutTime: string;
  bannerMessage: string;
  allowedWindowLabel: string;
}

const EARLY_IN_BUFFER_MIN = 30;
const LATE_OUT_BUFFER_MIN = 30;

function formatHHMMFromAbs(absMinutes: number): string {
  const d = new Date(absMinutes * 60000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface MinimalAttendanceRecord {
  workDate: string;
  period1In?: string;
  period1Out?: string;
  period2In?: string;
  period2Out?: string;
}

/**
 * Evaluates whether an employee is currently allowed to check in or check out
 * based on their assigned shift hours/workDays and existing punches for that shift period.
 */
export function evaluateShiftPunchAccess(params: {
  shift: Shift | null;
  now: Date;
  records: MinimalAttendanceRecord[];
}): ShiftPunchAccess {
  const { shift, now, records } = params;
  const pad = (n: number) => String(n).padStart(2, '0');
  const localDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const localTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const nowMin = parseLocalDateTimeToMinutes(`${localDate} ${localTime}`);

  const findRecord = (workDate: string) => records.find((r) => r.workDate === workDate) || null;

  // Fallback when no shift is assigned yet: allow punching during the day, but block duplicates.
  if (!shift) {
    const rec = findRecord(localDate);
    const inTime = rec?.period1In || '';
    const outTime = rec?.period1Out || '';
    const alreadyIn = Boolean(inTime);
    const alreadyOut = Boolean(outTime);
    return {
      hasShift: false,
      isOffDay: false,
      isInsideShiftWindow: true,
      workDate: localDate,
      periodIndex: 1,
      canCheckIn: !alreadyIn,
      canCheckOut: !alreadyOut,
      checkInBlockedReason: alreadyIn ? `مقفل · تم التسجيل (${inTime})` : '',
      checkOutBlockedReason: alreadyOut ? `مقفل · تم التسجيل (${outTime})` : '',
      alreadyCheckedIn: alreadyIn,
      alreadyCheckedOut: alreadyOut,
      recordedInTime: inTime,
      recordedOutTime: outTime,
      bannerMessage: '',
      allowedWindowLabel: '',
    };
  }

  const candidateDates = detectCrossesMidnight(shift)
    ? [addDays(localDate, -1), localDate]
    : [localDate];

  // Look for an active period window covering `nowMin`
  for (const candidateDate of candidateDates) {
    const weekday = getWeekdayIndex(candidateDate);
    if (!shift.workDays.includes(weekday)) continue;

    const windows = buildShiftWindows(shift, candidateDate);
    for (let idx = 0; idx < windows.length; idx++) {
      const w = windows[idx];
      const periodIndex = (idx + 1) as 1 | 2;
      const inWindowStart = w.startMin - EARLY_IN_BUFFER_MIN;
      const inWindowEnd = w.endMin;
      const outWindowStart = w.startMin;
      const outWindowEnd = w.endMin + LATE_OUT_BUFFER_MIN;

      const insideCombined = nowMin >= inWindowStart && nowMin <= outWindowEnd;
      if (!insideCombined) continue;

      const rec = findRecord(candidateDate);
      const inTime = (periodIndex === 1 ? rec?.period1In : rec?.period2In) || '';
      const outTime = (periodIndex === 1 ? rec?.period1Out : rec?.period2Out) || '';
      const alreadyIn = Boolean(inTime);
      const alreadyOut = Boolean(outTime);

      const inAllowedTime = nowMin >= inWindowStart && nowMin <= inWindowEnd;
      const outAllowedTime = nowMin >= outWindowStart && nowMin <= outWindowEnd;

      const canCheckIn = inAllowedTime && !alreadyIn;
      const canCheckOut = outAllowedTime && !alreadyOut;

      let checkInBlockedReason = '';
      if (alreadyIn) {
        checkInBlockedReason = `مقفل · تم التسجيل (${inTime})`;
      } else if (!inAllowedTime) {
        checkInBlockedReason = `انتهى وقت الدخول`;
      }

      let checkOutBlockedReason = '';
      if (alreadyOut) {
        checkOutBlockedReason = `مقفل · تم التسجيل (${outTime})`;
      } else if (nowMin < outWindowStart) {
        checkOutBlockedReason = `يبدأ الساعة ${formatHHMMFromAbs(outWindowStart)}`;
      } else if (!outAllowedTime) {
        checkOutBlockedReason = `انتهى وقت الخروج`;
      }

      const periodLabel = shift.mode === 'split' ? (periodIndex === 1 ? 'الفترة الأولى' : 'الفترة الثانية') : 'الدوام';
      return {
        hasShift: true,
        isOffDay: false,
        isInsideShiftWindow: true,
        workDate: candidateDate,
        periodIndex,
        canCheckIn,
        canCheckOut,
        checkInBlockedReason,
        checkOutBlockedReason,
        alreadyCheckedIn: alreadyIn,
        alreadyCheckedOut: alreadyOut,
        recordedInTime: inTime,
        recordedOutTime: outTime,
        bannerMessage: '',
        allowedWindowLabel: `${periodLabel}: ${formatHHMMFromAbs(w.startMin)} - ${formatHHMMFromAbs(w.endMin)}`,
      };
    }
  }

  // Not inside any active period window — determine clear Arabic reason & next/today window label
  const todayIsWorkDay = shift.workDays.includes(getWeekdayIndex(localDate));
  if (!todayIsWorkDay) {
    return {
      hasShift: true,
      isOffDay: true,
      isInsideShiftWindow: false,
      workDate: localDate,
      periodIndex: 1,
      canCheckIn: false,
      canCheckOut: false,
      checkInBlockedReason: 'إجازة أسبوعية',
      checkOutBlockedReason: 'إجازة أسبوعية',
      alreadyCheckedIn: false,
      alreadyCheckedOut: false,
      recordedInTime: '',
      recordedOutTime: '',
      bannerMessage: 'اليوم إجازة أسبوعية وفق جدول دوامك — تسجيل الحضور والانصراف متاح في أيام العمل فقط.',
      allowedWindowLabel: '',
    };
  }

  const todayWindows = buildShiftWindows(shift, localDate);
  const nextWindow = todayWindows.find((w) => nowMin < w.startMin - EARLY_IN_BUFFER_MIN);

  let bannerMessage: string;
  let allowedWindowLabel = '';
  if (nextWindow) {
    const isSecondPeriod = todayWindows.length > 1 && nextWindow === todayWindows[1];
    const openAt = formatHHMMFromAbs(nextWindow.startMin - EARLY_IN_BUFFER_MIN);
    const startAt = formatHHMMFromAbs(nextWindow.startMin);
    const endAt = formatHHMMFromAbs(nextWindow.endMin);
    bannerMessage = isSecondPeriod
      ? `أنت خارج وقت الدوام حالياً — يبدأ تسجيل الفترة الثانية الساعة ${openAt}.`
      : `أنت خارج وقت الدوام حالياً — يبدأ التسجيل الساعة ${openAt} (الدوام من ${startAt} إلى ${endAt}).`;
    allowedWindowLabel = `الدوام: ${startAt} - ${endAt}`;
  } else {
    const lastWindow = todayWindows[todayWindows.length - 1];
    const endAt = formatHHMMFromAbs(lastWindow.endMin);
    const closeOutAt = formatHHMMFromAbs(lastWindow.endMin + LATE_OUT_BUFFER_MIN);
    bannerMessage = `انتهى وقت دوامك اليوم الساعة ${endAt} (أُغلق التسجيل الساعة ${closeOutAt}). لا يمكن تسجيل حضور أو انصراف جديد منعاً للتكرار.`;
    allowedWindowLabel = `الدوام: ${formatHHMMFromAbs(todayWindows[0].startMin)} - ${endAt}`;
  }

  const todayRec = findRecord(localDate);
  return {
    hasShift: true,
    isOffDay: false,
    isInsideShiftWindow: false,
    workDate: localDate,
    periodIndex: 1,
    canCheckIn: false,
    canCheckOut: false,
    checkInBlockedReason: 'خارج وقت الدوام',
    checkOutBlockedReason: 'خارج وقت الدوام',
    alreadyCheckedIn: Boolean(todayRec?.period1In),
    alreadyCheckedOut: Boolean(todayRec?.period1Out),
    recordedInTime: todayRec?.period1In || '',
    recordedOutTime: todayRec?.period1Out || '',
    bannerMessage,
    allowedWindowLabel,
  };
}

