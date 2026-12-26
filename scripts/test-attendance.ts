import assert from 'node:assert/strict';
import {
  computeDailyAttendance,
  deduplicatePunches,
  detectCrossesMidnight,
  formatMinutesAr,
  resolvePunchWorkDate,
} from '../src/lib/attendanceEngine';
import { parseZKTecoContent } from '../src/lib/zktecoParser';
import type { Employee, Shift } from '../src/types/models';

const dayShift: Shift = {
  id: 's_day',
  name: 'الدوام الصباحي',
  mode: 'single',
  period1Start: '08:00',
  period1End: '16:00',
  crossesMidnight: false,
  graceMinutes: 15,
  earlyLeaveToleranceMinutes: 5,
  overtimeAfterMinutes: 30,
  deductGraceFromLate: false,
  dedupeMinutes: 2,
  workDays: [0, 1, 2, 3, 4], // Sun-Thu
};

const nightShift: Shift = {
  id: 's_night',
  name: 'الشيفت الليلي',
  mode: 'single',
  period1Start: '22:00',
  period1End: '06:00',
  crossesMidnight: true,
  graceMinutes: 10,
  earlyLeaveToleranceMinutes: 5,
  overtimeAfterMinutes: 15,
  deductGraceFromLate: false,
  dedupeMinutes: 2,
  workDays: [0, 1, 2, 3, 4, 5, 6],
};

const splitShift: Shift = {
  id: 's_split',
  name: 'دوام فترتين',
  mode: 'split',
  period1Start: '09:00',
  period1End: '13:00',
  period2Start: '17:00',
  period2End: '21:00',
  crossesMidnight: false,
  graceMinutes: 10,
  earlyLeaveToleranceMinutes: 5,
  overtimeAfterMinutes: 20,
  deductGraceFromLate: true, // deduct grace after exceeding tolerance
  dedupeMinutes: 2,
  workDays: [0, 1, 2, 3, 4, 6],
};

const splitMidnightShift: Shift = {
  id: 's_split_night',
  name: 'فترتين ممتد لمنتصف الليل',
  mode: 'split',
  period1Start: '10:00',
  period1End: '14:00',
  period2Start: '20:00',
  period2End: '01:00',
  crossesMidnight: true,
  graceMinutes: 5,
  earlyLeaveToleranceMinutes: 5,
  overtimeAfterMinutes: 15,
  deductGraceFromLate: false,
  dedupeMinutes: 2,
  workDays: [0, 1, 2, 3, 4, 5, 6],
};

// 1. Grace boundary test (exactly 15m -> 0 late, 16m -> 16 late)
{
  const r1 = computeDailyAttendance(dayShift, '2026-12-22', [
    { localDateTime: '2026-12-22 08:15:00' },
    { localDateTime: '2026-12-22 16:00:00' },
  ]);
  assert.equal(r1.status, 'present');
  assert.equal(r1.lateMinutes, 0);
  assert.equal(r1.workedMinutes, 465);

  const r2 = computeDailyAttendance(dayShift, '2026-12-22', [
    { localDateTime: '2026-12-22 08:16:00' },
    { localDateTime: '2026-12-22 16:00:00' },
  ]);
  assert.equal(r2.status, 'late');
  assert.equal(r2.lateMinutes, 16);
  assert.equal(r2.workedMinutes, 464);
  console.log('✓ Test 1: Single shift grace boundary (08:15 vs 08:16)');
}

// 2. Overtime threshold & early leave minute accuracy
{
  const r = computeDailyAttendance(dayShift, '2026-12-22', [
    { localDateTime: '2026-12-22 08:00:00' },
    { localDateTime: '2026-12-22 16:47:00' },
  ]);
  assert.equal(r.overtimeMinutes, 47);
  assert.equal(r.workedMinutes, 527);
  assert.equal(r.earlyLeaveMinutes, 0);

  const rBelowOt = computeDailyAttendance(dayShift, '2026-12-22', [
    { localDateTime: '2026-12-22 08:00:00' },
    { localDateTime: '2026-12-22 16:29:00' },
  ]);
  assert.equal(rBelowOt.overtimeMinutes, 0);
  assert.equal(rBelowOt.workedMinutes, 509);

  const rEarly = computeDailyAttendance(dayShift, '2026-12-22', [
    { localDateTime: '2026-12-22 08:00:00' },
    { localDateTime: '2026-12-22 15:48:00' },
  ]);
  assert.equal(rEarly.earlyLeaveMinutes, 12);
  assert.equal(rEarly.workedMinutes, 468);
  console.log('✓ Test 2: Single shift overtime threshold & early leave exact minutes');
}

// 3. Night shift crossing midnight (22:00 -> 06:00 next day)
{
  assert.equal(detectCrossesMidnight(nightShift), true);
  assert.equal(resolvePunchWorkDate(nightShift, '2026-12-23 06:23:00'), '2026-12-22');
  assert.equal(resolvePunchWorkDate(nightShift, '2026-12-22 22:18:00'), '2026-12-22');

  const r = computeDailyAttendance(nightShift, '2026-12-22', [
    { localDateTime: '2026-12-22 22:18:00' },
    { localDateTime: '2026-12-23 06:23:00' },
  ]);
  assert.equal(r.isOvernight, true);
  assert.equal(r.lateMinutes, 18);
  assert.equal(r.overtimeMinutes, 23);
  // 22:18 to 06:23 = 1h42m + 6h23m = 8h05m = 485 minutes
  assert.equal(r.workedMinutes, 485);
  assert.equal(r.status, 'late');
  assert.equal(formatMinutesAr(r.workedMinutes), '8 س 5 د');
  assert.ok(r.period1Out.includes('(23/12)'), 'Expected next-day date marker on overnight checkout');
  console.log('✓ Test 3: Overnight night shift (22:18 -> 06:23 next day = 485 min, late 18, OT 23)');
}

// 4. Night shift where check-in itself happens just after midnight
{
  const lateNightShift: Shift = {
    ...nightShift,
    period1Start: '23:30',
    period1End: '07:30',
  };
  assert.equal(resolvePunchWorkDate(lateNightShift, '2026-12-23 00:05:00'), '2026-12-22');
  const r = computeDailyAttendance(lateNightShift, '2026-12-22', [
    { localDateTime: '2026-12-23 00:05:00' },
    { localDateTime: '2026-12-23 07:30:00' },
  ]);
  assert.equal(r.lateMinutes, 35);
  assert.equal(r.workedMinutes, 445);
  console.log('✓ Test 4: Post-midnight check-in mapped to previous night shift (23:30 -> 07:30)');
}

// 5. Two-period (split) shift with 4 punches, grace deduction, overtime on period 2
{
  const r = computeDailyAttendance(splitShift, '2026-12-22', [
    { localDateTime: '2026-12-22 09:08:00' }, // within 10m grace -> 0 late
    { localDateTime: '2026-12-22 13:02:00' }, // 234 min worked
    { localDateTime: '2026-12-22 17:22:00' }, // 22m late - 10m grace (deductGraceFromLate=true) -> 12m late
    { localDateTime: '2026-12-22 21:35:00' }, // 253 min worked, 35m OT
  ]);
  assert.equal(r.scheduledMinutes, 480);
  assert.equal(r.workedMinutes, 234 + 253); // 487 min
  assert.equal(r.lateMinutes, 12);
  assert.equal(r.overtimeMinutes, 35);
  assert.equal(r.status, 'late');
  console.log('✓ Test 5: Split two-period shift (234 + 253 = 487 min, net late 12, OT 35)');
}

// 6. Split shift where Period 2 crosses midnight (10:00-14:00 & 20:00-01:00)
{
  assert.equal(detectCrossesMidnight(splitMidnightShift), true);
  const r = computeDailyAttendance(splitMidnightShift, '2026-12-22', [
    { localDateTime: '2026-12-22 10:00:00' },
    { localDateTime: '2026-12-22 14:00:00' }, // 240 min
    { localDateTime: '2026-12-22 20:00:00' },
    { localDateTime: '2026-12-23 01:20:00' }, // 320 min, 20m OT
  ]);
  assert.equal(r.scheduledMinutes, 540);
  assert.equal(r.workedMinutes, 560);
  assert.equal(r.overtimeMinutes, 20);
  assert.equal(r.status, 'present');
  console.log('✓ Test 6: Split shift crossing midnight (240 + 320 = 560 min, OT 20)');
}

// 7. Incomplete shift (missing checkout) & double-tap deduplication
{
  const deduped = deduplicatePunches(
    [
      { localDateTime: '2026-12-22 08:00:00' },
      { localDateTime: '2026-12-22 08:01:00' },
      { localDateTime: '2026-12-22 08:02:00' },
    ],
    2,
  );
  assert.equal(deduped.length, 1);

  const r = computeDailyAttendance(dayShift, '2026-12-22', [
    { localDateTime: '2026-12-22 08:00:00' },
    { localDateTime: '2026-12-22 08:01:00' },
  ]);
  assert.equal(r.status, 'incomplete');
  assert.equal(r.workedMinutes, 0);
  console.log('✓ Test 7: Double-tap suppression & incomplete punch detection');
}

// 8. Weekend / off_day vs absent
{
  // 2026-12-25 is Friday (index 5) -> off_day for Sun-Thu shift
  const rOff = computeDailyAttendance(dayShift, '2026-12-25', []);
  assert.equal(rOff.status, 'off_day');
  assert.equal(rOff.scheduledMinutes, 0);

  // 2026-12-22 is Tuesday (index 2) -> absent
  const rAbsent = computeDailyAttendance(dayShift, '2026-12-22', []);
  assert.equal(rAbsent.status, 'absent');
  assert.equal(rAbsent.scheduledMinutes, 480);
  console.log('✓ Test 8: Absent vs off-day classification');
}

// 9. ZKTeco .dat parser & duplicate prevention
{
  const employees: Employee[] = [
    {
      id: 'emp1',
      employeeCode: 'E101',
      deviceUserId: '1001',
      fullName: 'أحمد العتيبي',
      departmentId: 'd1',
      shiftId: 's_day',
      status: 'active',
    },
  ];
  const dat = [
    '1001\t2026-12-22 08:05:00\t1\t0\t0\t0',
    '1001\t2026-12-22 08:05:00\t1\t0\t0\t0', // duplicate inside file
    '1001\t2026-12-22 16:10:00\t1\t1\t0\t0', // already in DB
    '9999\t2026-12-22 09:00:00\t1\t0\t0\t0', // unmatched
    'BADLINE',                                  // malformed
  ].join('\n');

  const existingIds = new Set<string>(['p_E101_20261222161000']);
  const summary = parseZKTecoContent(dat, employees, existingIds);
  assert.equal(summary.totalRows, 5);
  assert.equal(summary.newCount, 1);
  assert.equal(summary.duplicateCount, 2);
  assert.equal(summary.unmatchedCount, 1);
  assert.equal(summary.errorCount, 1);
  console.log('✓ Test 9: ZKTeco attlog.dat parsing, in-file & DB deduplication, unmatched/error reporting');
}

console.log('\nAll 9 attendance & ZKTeco calculation tests passed with 100% minute precision!');
