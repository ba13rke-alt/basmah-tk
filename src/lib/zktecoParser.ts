import type { Employee, PunchType } from '../types/models';
import { makePunchDocId } from './attendanceEngine';

export type PreviewRowStatus = 'new' | 'duplicate_in_file' | 'duplicate_in_db' | 'unmatched' | 'error';

export interface ParsedPunchPreview {
  lineNumber: number;
  rawLine: string;
  deviceUserId: string;
  localDateTime: string;
  localDate: string;
  punchTime: string;
  punchType: PunchType;
  matchedEmployee?: Employee;
  punchDocId?: string;
  status: PreviewRowStatus;
  reason?: string;
}

export interface ZKTecoParseSummary {
  rows: ParsedPunchPreview[];
  totalRows: number;
  newCount: number;
  duplicateCount: number;
  unmatchedCount: number;
  errorCount: number;
}

function normalizeDateTime(raw: string): { localDateTime: string; localDate: string; punchTime: string } | null {
  const clean = raw.trim().replace('T', ' ').replace(/"/g, '');
  // YYYY-MM-DD HH:mm(:ss) or YYYY/MM/DD HH:mm(:ss)
  let m = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const yyyy = m[1];
    const mo = m[2].padStart(2, '0');
    const dd = m[3].padStart(2, '0');
    const hh = m[4].padStart(2, '0');
    const mm = m[5];
    const ss = (m[6] || '00').padStart(2, '0');
    if (Number(mo) < 1 || Number(mo) > 12 || Number(dd) < 1 || Number(dd) > 31 || Number(hh) > 23 || Number(mm) > 59) {
      return null;
    }
    const localDate = `${yyyy}-${mo}-${dd}`;
    const punchTime = `${hh}:${mm}:${ss}`;
    return { localDateTime: `${localDate} ${punchTime}`, localDate, punchTime };
  }

  // DD/MM/YYYY HH:mm(:ss) or DD-MM-YYYY HH:mm(:ss)
  m = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mo = m[2].padStart(2, '0');
    const yyyy = m[3];
    const hh = m[4].padStart(2, '0');
    const mm = m[5];
    const ss = (m[6] || '00').padStart(2, '0');
    if (Number(mo) < 1 || Number(mo) > 12 || Number(dd) < 1 || Number(dd) > 31 || Number(hh) > 23 || Number(mm) > 59) {
      return null;
    }
    const localDate = `${yyyy}-${mo}-${dd}`;
    const punchTime = `${hh}:${mm}:${ss}`;
    return { localDateTime: `${localDate} ${punchTime}`, localDate, punchTime };
  }

  return null;
}

function mapPunchState(rawState?: string): PunchType {
  if (!rawState) return 'auto';
  const s = rawState.trim().toLowerCase();
  if (['0', 'in', 'check_in', 'checkin', 'دخول', 'حضور', 'i'].includes(s)) return 'check_in';
  if (['1', 'out', 'check_out', 'checkout', 'خروج', 'انصراف', 'o'].includes(s)) return 'check_out';
  return 'auto';
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function looksLikeHeader(line: string): boolean {
  const lower = line.toLowerCase();
  return (
    lower.includes('user_id') ||
    lower.includes('emp_id') ||
    lower.includes('timestamp') ||
    lower.includes('datetime') ||
    lower.includes('ac-no') ||
    lower.includes('الرقم الوظيفي') ||
    lower.includes('وقت البصمة')
  );
}

/**
 * Parses ZKTeco attlog.dat, TSV, TXT, and CSV attendance exports with full duplicate detection
 * both within the uploaded file and against existing Firestore punch document IDs.
 */
export function parseZKTecoContent(
  content: string,
  employees: Employee[],
  existingPunchIds: Set<string>,
): ZKTecoParseSummary {
  const cleanContent = content.replace(/^\uFEFF/, '');
  const rawLines = cleanContent.split(/\r?\n/);

  const empMap = new Map<string, Employee>();
  for (const emp of employees) {
    if (emp.deviceUserId?.trim()) {
      empMap.set(emp.deviceUserId.trim().toLowerCase(), emp);
    }
    empMap.set(emp.employeeCode.trim().toLowerCase(), emp);
  }

  const seenInFile = new Set<string>();
  const rows: ParsedPunchPreview[] = [];

  let userCol = 0;
  let timeCol = 1;
  let stateCol = 3;
  let detectedDelimiter: string | null = null;
  let checkedHeader = false;

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i].trim();
    if (!rawLine) continue;

    if (!detectedDelimiter) {
      if (rawLine.includes('\t')) detectedDelimiter = '\t';
      else if (rawLine.includes(';')) detectedDelimiter = ';';
      else if (rawLine.includes(',')) detectedDelimiter = ',';
      else detectedDelimiter = 'WHITESPACE';
    }

    const parts =
      detectedDelimiter === 'WHITESPACE'
        ? rawLine.split(/\s+/)
        : splitCsvLine(rawLine, detectedDelimiter);

    if (!checkedHeader) {
      checkedHeader = true;
      if (looksLikeHeader(rawLine)) {
        const lowerCols = parts.map((c) => c.toLowerCase());
        const uIdx = lowerCols.findIndex((c) =>
          ['user_id', 'userid', 'emp_id', 'emp_code', 'employee_code', 'ac-no', 'pin', 'enrollnumber', 'الرقم الوظيفي', 'معرف الجهاز'].some((k) => c.includes(k)),
        );
        const tIdx = lowerCols.findIndex((c) =>
          ['timestamp', 'datetime', 'time', 'date', 'punch', 'الوقت', 'التاريخ'].some((k) => c.includes(k)),
        );
        const sIdx = lowerCols.findIndex((c) =>
          ['state', 'status', 'type', 'in_out', 'نوع', 'الحالة'].some((k) => c.includes(k)),
        );
        if (uIdx >= 0) userCol = uIdx;
        if (tIdx >= 0) timeCol = tIdx;
        if (sIdx >= 0) stateCol = sIdx;
        else stateCol = -1;
        continue;
      }
      // If whitespace separated ZKTeco .dat where date and time are separate columns
      if (detectedDelimiter === 'WHITESPACE' && parts.length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(parts[1])) {
        // handled per-row below
      }
    }

    let deviceUserId = '';
    let rawDateTime = '';
    let rawState = '';

    if (detectedDelimiter === 'WHITESPACE' && parts.length >= 3 && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(parts[1])) {
      deviceUserId = parts[0];
      rawDateTime = `${parts[1]} ${parts[2]}`;
      rawState = parts[4] || parts[3] || '';
    } else if (parts.length >= 2) {
      deviceUserId = (parts[userCol] ?? '').trim();
      rawDateTime = (parts[timeCol] ?? '').trim();
      // For standard 6-col ZKTeco attlog.dat (UID, Timestamp, VerifyMode, InOutState, WorkCode, Reserved)
      if (stateCol >= 0 && parts[stateCol] !== undefined) {
        rawState = parts[stateCol];
      } else if (detectedDelimiter === '\t' && parts.length >= 4) {
        rawState = parts[3];
      }
    } else {
      rows.push({
        lineNumber: i + 1,
        rawLine,
        deviceUserId: '',
        localDateTime: '',
        localDate: '',
        punchTime: '',
        punchType: 'auto',
        status: 'error',
        reason: 'عدد الأعمدة غير كافٍ (المطلوب: رقم المستخدم + التاريخ والوقت)',
      });
      continue;
    }

    if (!deviceUserId) {
      rows.push({
        lineNumber: i + 1,
        rawLine,
        deviceUserId: '',
        localDateTime: '',
        localDate: '',
        punchTime: '',
        punchType: 'auto',
        status: 'error',
        reason: 'رقم المستخدم في الجهاز فارغ',
      });
      continue;
    }

    const normalized = normalizeDateTime(rawDateTime);
    if (!normalized) {
      rows.push({
        lineNumber: i + 1,
        rawLine,
        deviceUserId,
        localDateTime: rawDateTime,
        localDate: '',
        punchTime: '',
        punchType: 'auto',
        status: 'error',
        reason: `صيغة التاريخ/الوقت غير مفهومة: ${rawDateTime}`,
      });
      continue;
    }

    const matchedEmployee = empMap.get(deviceUserId.toLowerCase());
    if (!matchedEmployee) {
      rows.push({
        lineNumber: i + 1,
        rawLine,
        deviceUserId,
        localDateTime: normalized.localDateTime,
        localDate: normalized.localDate,
        punchTime: normalized.punchTime,
        punchType: mapPunchState(rawState),
        status: 'unmatched',
        reason: 'لا يوجد موظف مرتبط بمعرف الجهاز أو الرقم الوظيفي هذا',
      });
      continue;
    }

    const docId = makePunchDocId(matchedEmployee.employeeCode, normalized.localDateTime);
    if (seenInFile.has(docId)) {
      rows.push({
        lineNumber: i + 1,
        rawLine,
        deviceUserId,
        localDateTime: normalized.localDateTime,
        localDate: normalized.localDate,
        punchTime: normalized.punchTime,
        punchType: mapPunchState(rawState),
        matchedEmployee,
        punchDocId: docId,
        status: 'duplicate_in_file',
        reason: 'سجل مكرر داخل نفس الملف',
      });
      continue;
    }
    seenInFile.add(docId);

    if (existingPunchIds.has(docId)) {
      rows.push({
        lineNumber: i + 1,
        rawLine,
        deviceUserId,
        localDateTime: normalized.localDateTime,
        localDate: normalized.localDate,
        punchTime: normalized.punchTime,
        punchType: mapPunchState(rawState),
        matchedEmployee,
        punchDocId: docId,
        status: 'duplicate_in_db',
        reason: 'هذه البصمة مستوردة مسبقًا في قاعدة البيانات',
      });
      continue;
    }

    rows.push({
      lineNumber: i + 1,
      rawLine,
      deviceUserId,
      localDateTime: normalized.localDateTime,
      localDate: normalized.localDate,
      punchTime: normalized.punchTime,
      punchType: mapPunchState(rawState),
      matchedEmployee,
      punchDocId: docId,
      status: 'new',
    });
  }

  let newCount = 0;
  let duplicateCount = 0;
  let unmatchedCount = 0;
  let errorCount = 0;
  for (const r of rows) {
    if (r.status === 'new') newCount++;
    else if (r.status === 'duplicate_in_file' || r.status === 'duplicate_in_db') duplicateCount++;
    else if (r.status === 'unmatched') unmatchedCount++;
    else errorCount++;
  }

  return {
    rows,
    totalRows: rows.length,
    newCount,
    duplicateCount,
    unmatchedCount,
    errorCount,
  };
}
