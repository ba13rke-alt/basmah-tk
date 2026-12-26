import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  addDays,
  buildShiftWindows,
  computeDailyAttendance,
  evaluateShiftPunchAccess,
  makeRecordDocId,
  parseLocalDateTimeToMinutes,
  resolvePunchWorkDate,
} from './attendanceEngine';
import { db, handleFirestoreError, OperationType } from './firebase';
import { triggerOwnerPushNotification } from './webPush';
import type {
  AdminLoginLog,
  AdminLoginMethod,
  AdminLoginStatus,
  AttendancePunch,
  AttendanceRecord,
  AuditLog,
  CorrectionRequest,
  Department,
  Device,
  Employee,
  GeofenceLocation,
  ImportBatch,
  OrgCodeEntry,
  Organization,
  OrgMember,
  OwnerNotification,
  Plan,
  Shift,
  UserProfile,
} from '../types/models';
import { sanitizeEmailKey, sanitizeId } from '../types/models';

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `userProfiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'userProfiles', uid));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function ensureUserProfile(user: {
  uid: string;
  email: string;
  displayName: string;
}): Promise<UserProfile> {
  const existing = await getUserProfile(user.uid);
  if (existing) return existing;

  const fallbackName = (user.displayName || user.email.split('@')[0] || 'مستخدم').slice(0, 120);
  const profile: UserProfile = {
    uid: user.uid,
    email: user.email,
    displayName: fallbackName,
    organizationId: '',
    role: 'none',
    notificationsEnabled: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'userProfiles', user.uid), profile);
    return { ...profile, createdAt: new Date(), updatedAt: new Date() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `userProfiles/${user.uid}`);
  }
}

export async function updateNotificationPreference(uid: string, enabled: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'userProfiles', uid), {
      notificationsEnabled: enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `userProfiles/${uid}`);
  }
}

export async function registerOrganization(params: {
  uid: string;
  email: string;
  displayName: string;
  name: string;
  code: string;
  contactPhone?: string;
  industry: string;
  timezone: string;
  planId?: string;
  planName?: string;
}): Promise<string> {
  const cleanCode = params.code
    .trim()
    .replace(/[\u2010-\u2015]/g, '-')
    .toUpperCase();
  const codeKey = cleanCode.toLowerCase();
  if (!/^[a-z0-9_-]{2,40}$/.test(codeKey)) {
    throw new Error('رمز الشركة غير صالح. استخدم أحرفاً إنجليزية وأرقاماً فقط (مثل BT-7K4M9Q).');
  }

  try {
    const existingCodeSnap = await getDoc(doc(db, 'orgCodes', codeKey));
    if (existingCodeSnap.exists()) {
      throw new Error(
        `رمز الشركة (${cleanCode}) مستخدم بالفعل لمؤسسة أخرى. اضغط «توليد رمز فريد» لاختيار رمز خاص بشركتك.`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('مستخدم بالفعل')) {
      throw err;
    }
  }

  const orgId = `org_${sanitizeId(cleanCode).toLowerCase()}_${Date.now().toString(36)}`;
  const requestedAt = new Date().toISOString().slice(0, 10);
  const batch = writeBatch(db);

  batch.set(doc(db, 'organizations', orgId), {
    name: params.name.trim(),
    code: cleanCode,
    industry: params.industry.trim(),
    contactPhone: (params.contactPhone || '').trim().slice(0, 30),
    timezone: params.timezone,
    ownerId: params.uid,
    ownerEmail: params.email,
    planId: (params.planId || 'pending_selection').slice(0, 64),
    planName: (params.planName || 'تحديد الباقة مع الإدارة').slice(0, 80),
    maxEmployees: 25,
    maxDevices: 5,
    subscriptionStatus: 'pending',
    subscriptionEndsAt: requestedAt,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'organizations', orgId, 'members', params.uid), {
    userId: params.uid,
    email: params.email,
    displayName: params.displayName.slice(0, 120),
    role: 'owner',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'userProfiles', params.uid), {
    organizationId: orgId,
    role: 'owner',
    displayName: params.displayName.slice(0, 120),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'orgCodes', codeKey), {
    orgId,
    orgName: params.name.trim().length >= 2 ? params.name.trim().slice(0, 140) : cleanCode.slice(0, 140),
    code: cleanCode.slice(0, 40),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return orgId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${orgId}`);
  }
}

export async function fetchOrganization(orgId: string): Promise<Organization | null> {
  try {
    const snap = await getDoc(doc(db, 'organizations', orgId));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as Organization) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `organizations/${orgId}`);
  }
}

export async function fetchOrgDepartments(orgId: string): Promise<Department[]> {
  const path = `organizations/${orgId}/departments`;
  try {
    const q = query(collection(db, path), orderBy('name'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as Department));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveDepartment(
  orgId: string,
  dept: Omit<Department, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const id = existingId || `dept_${sanitizeId(dept.code)}_${Date.now().toString(36)}`;
  const path = `organizations/${orgId}/departments/${id}`;
  try {
    if (existingId) {
      await updateDoc(doc(db, 'organizations', orgId, 'departments', id), {
        name: dept.name,
        code: dept.code,
        managerName: dept.managerName || '',
        description: dept.description || '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'organizations', orgId, 'departments', id), {
        name: dept.name,
        code: dept.code,
        managerName: dept.managerName || '',
        description: dept.description || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteDepartment(orgId: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'organizations', orgId, 'departments', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `organizations/${orgId}/departments/${id}`);
  }
}

export async function fetchOrgShifts(orgId: string): Promise<Shift[]> {
  const path = `organizations/${orgId}/shifts`;
  try {
    const q = query(collection(db, path), orderBy('name'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as Shift));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveShift(
  orgId: string,
  shift: Omit<Shift, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const id = existingId || `shift_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const path = `organizations/${orgId}/shifts/${id}`;
  const payload = {
    name: shift.name,
    mode: shift.mode,
    period1Start: shift.period1Start,
    period1End: shift.period1End,
    period2Start: shift.mode === 'split' ? (shift.period2Start || '') : '',
    period2End: shift.mode === 'split' ? (shift.period2End || '') : '',
    crossesMidnight: shift.crossesMidnight,
    graceMinutes: shift.graceMinutes,
    earlyLeaveToleranceMinutes: shift.earlyLeaveToleranceMinutes,
    overtimeAfterMinutes: shift.overtimeAfterMinutes,
    deductGraceFromLate: shift.deductGraceFromLate,
    dedupeMinutes: shift.dedupeMinutes,
    workDays: shift.workDays,
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'organizations', orgId, 'shifts', id), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'organizations', orgId, 'shifts', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteShift(orgId: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'organizations', orgId, 'shifts', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `organizations/${orgId}/shifts/${id}`);
  }
}

export async function fetchOrgEmployees(orgId: string): Promise<Employee[]> {
  const path = `organizations/${orgId}/employees`;
  try {
    const q = query(collection(db, path), orderBy('fullName'), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as Employee));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveEmployee(
  orgId: string,
  emp: Omit<Employee, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
  previousEmail?: string,
): Promise<string> {
  const id = existingId || `emp_${sanitizeId(emp.employeeCode)}_${Date.now().toString(36)}`;
  const path = `organizations/${orgId}/employees/${id}`;
  const cleanEmail = (emp.email || '').trim().toLowerCase();
  const payload = {
    employeeCode: emp.employeeCode,
    deviceUserId: emp.deviceUserId || '',
    fullName: emp.fullName,
    departmentId: emp.departmentId,
    shiftId: emp.shiftId,
    geofenceId: emp.geofenceId || '',
    jobTitle: emp.jobTitle || '',
    phone: emp.phone || '',
    email: cleanEmail,
    hireDate: emp.hireDate || '',
    status: emp.status,
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'organizations', orgId, 'employees', id), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'organizations', orgId, 'employees', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Keep zero-trust employee email invite allowlist in sync
    await syncEmployeeInvite(
      orgId,
      id,
      {
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        email: cleanEmail,
        status: emp.status,
      },
      previousEmail,
    );

    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteEmployee(orgId: string, id: string, email?: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'organizations', orgId, 'employees', id));
    if (email?.trim()) {
      const inviteKey = sanitizeEmailKey(email);
      if (inviteKey) {
        await deleteDoc(doc(db, 'organizations', orgId, 'employeeInvites', inviteKey)).catch(() => undefined);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `organizations/${orgId}/employees/${id}`);
  }
}

export async function fetchOrgDevices(orgId: string): Promise<Device[]> {
  const path = `organizations/${orgId}/devices`;
  try {
    const q = query(collection(db, path), orderBy('name'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as Device));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveDevice(
  orgId: string,
  device: Omit<Device, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const id = existingId || `dev_${sanitizeId(device.serialNumber)}_${Date.now().toString(36)}`;
  const path = `organizations/${orgId}/devices/${id}`;
  const integrationStatus =
    device.protocol === 'file_import_only'
      ? 'file_import_only'
      : device.protocol === 'zkteco_tcp_bridge'
        ? 'agent_required'
        : 'pending_hardware_test';

  const payload = {
    name: device.name,
    brand: device.brand || 'ZKTeco',
    model: device.model,
    serialNumber: device.serialNumber,
    ipAddress: device.ipAddress || '',
    port: device.port ?? 4370,
    location: device.location || '',
    protocol: device.protocol,
    integrationStatus,
    lastSyncAt: device.lastSyncAt || '',
    lastSyncSource: device.lastSyncSource || '',
    notes: device.notes || '',
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'organizations', orgId, 'devices', id), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'organizations', orgId, 'devices', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteDevice(orgId: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'organizations', orgId, 'devices', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `organizations/${orgId}/devices/${id}`);
  }
}

export async function fetchOrgPunchesByDateRange(
  orgId: string,
  fromDate: string,
  toDate: string,
): Promise<AttendancePunch[]> {
  const path = `organizations/${orgId}/attendancePunches`;
  try {
    const q = query(
      collection(db, path),
      where('localDate', '>=', fromDate),
      where('localDate', '<=', toDate),
      limit(1500),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as AttendancePunch));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchOrgRecordsByDateRange(
  orgId: string,
  fromDate: string,
  toDate: string,
): Promise<AttendanceRecord[]> {
  const path = `organizations/${orgId}/attendanceRecords`;
  try {
    const q = query(
      collection(db, path),
      where('workDate', '>=', fromDate),
      where('workDate', '<=', toDate),
      limit(2000),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as AttendanceRecord));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchExistingPunchIds(
  orgId: string,
  fromDate: string,
  toDate: string,
): Promise<Set<string>> {
  const punches = await fetchOrgPunchesByDateRange(orgId, fromDate, toDate);
  return new Set(punches.map((p) => p.id));
}

export async function fetchImportBatches(orgId: string): Promise<ImportBatch[]> {
  const path = `organizations/${orgId}/importBatches`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as ImportBatch));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAuditLogs(orgId: string): Promise<AuditLog[]> {
  const path = `organizations/${orgId}/auditLogs`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as AuditLog));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function commitImportAndRecalculate(params: {
  orgId: string;
  uid: string;
  userEmail: string;
  fileName: string;
  device?: Device | null;
  totalRows: number;
  duplicateCount: number;
  unmatchedCount: number;
  errorCount: number;
  newPunches: Array<{
    docId: string;
    employee: Employee;
    deviceUserId: string;
    localDateTime: string;
    localDate: string;
    punchTime: string;
    punchType: 'check_in' | 'check_out' | 'auto';
  }>;
  employees: Employee[];
  shifts: Shift[];
}): Promise<{ savedPunches: number; updatedRecords: number }> {
  const batchId = `imp_${Date.now().toString(36)}`;
  const shiftMap = new Map(params.shifts.map((s) => [s.id, s]));

  // Group affected (employeeId, workDate) pairs
  const affectedDatesByEmp = new Map<string, Set<string>>();
  let minDate = '9999-12-31';
  let maxDate = '0000-01-01';

  for (const p of params.newPunches) {
    if (p.localDate < minDate) minDate = p.localDate;
    if (p.localDate > maxDate) maxDate = p.localDate;
    const shift = shiftMap.get(p.employee.shiftId);
    const workDate = shift ? resolvePunchWorkDate(shift, p.localDateTime) : p.localDate;
    if (!affectedDatesByEmp.has(p.employee.id)) {
      affectedDatesByEmp.set(p.employee.id, new Set());
    }
    affectedDatesByEmp.get(p.employee.id)!.add(workDate);
    if (workDate < minDate) minDate = workDate;
    if (workDate > maxDate) maxDate = workDate;
  }

  // Write punches in chunks of 350
  const chunkSize = 350;
  for (let i = 0; i < params.newPunches.length; i += chunkSize) {
    const slice = params.newPunches.slice(i, i + chunkSize);
    const wb = writeBatch(db);
    for (const p of slice) {
      wb.set(doc(db, 'organizations', params.orgId, 'attendancePunches', p.docId), {
        employeeId: p.employee.id,
        employeeCode: p.employee.employeeCode,
        deviceUserId: p.deviceUserId,
        localDateTime: p.localDateTime,
        localDate: p.localDate,
        punchTime: p.punchTime,
        punchType: p.punchType,
        source: 'zkteco_import',
        deviceSerial: params.device?.serialNumber || '',
        importBatchId: batchId,
        note: '',
        createdBy: params.uid,
        createdAt: serverTimestamp(),
      });
    }
    try {
      await wb.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/attendancePunches`);
    }
  }

  // Write batch audit metadata + update device lastSyncAt (honestly labeled as file import!)
  const metaBatch = writeBatch(db);
  metaBatch.set(doc(db, 'organizations', params.orgId, 'importBatches', batchId), {
    fileName: params.fileName.slice(0, 180),
    totalRows: params.totalRows,
    newCount: params.newPunches.length,
    duplicateCount: params.duplicateCount,
    unmatchedCount: params.unmatchedCount,
    errorCount: params.errorCount,
    deviceSerial: params.device?.serialNumber || '',
    importedBy: params.uid,
    createdAt: serverTimestamp(),
  });

  if (params.device && params.newPunches.length > 0) {
    metaBatch.update(doc(db, 'organizations', params.orgId, 'devices', params.device.id), {
      lastSyncAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      lastSyncSource: `استيراد ملف (${params.fileName.slice(0, 30)})`,
      updatedAt: serverTimestamp(),
    });
  }

  metaBatch.set(doc(db, 'organizations', params.orgId, 'auditLogs', `log_${batchId}`), {
    action: 'zkteco_import',
    entityType: 'importBatch',
    entityId: batchId,
    summary: `استيراد ملف حضور ${params.fileName.slice(0, 80)} (${params.newPunches.length} بصمة جديدة، ${params.duplicateCount} مكررة)`,
    reason: '',
    performedBy: params.uid,
    performedByEmail: params.userEmail,
    createdAt: serverTimestamp(),
  });

  try {
    await metaBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/importBatches/${batchId}`);
  }

  // Recalculate attendance records for all affected employee/date pairs
  let updatedRecords = 0;
  if (params.newPunches.length > 0 && minDate !== '9999-12-31') {
    const queryFrom = addDays(minDate, -1);
    const queryTo = addDays(maxDate, 1);
    const allPunches = await fetchOrgPunchesByDateRange(params.orgId, queryFrom, queryTo);
    const existingRecords = await fetchOrgRecordsByDateRange(params.orgId, minDate, maxDate);
    const existingRecordMap = new Map(existingRecords.map((r) => [r.id, r]));
    const punchesByEmp = new Map<string, AttendancePunch[]>();
    for (const p of allPunches) {
      if (!punchesByEmp.has(p.employeeId)) punchesByEmp.set(p.employeeId, []);
      punchesByEmp.get(p.employeeId)!.push(p);
    }

    const empMap = new Map(params.employees.map((e) => [e.id, e]));
    const updates: Array<{ id: string; isNew: boolean; data: Record<string, unknown> }> = [];

    for (const [empId, dates] of affectedDatesByEmp.entries()) {
      const emp = empMap.get(empId);
      if (!emp) continue;
      const shift = shiftMap.get(emp.shiftId);
      if (!shift) continue;
      const empPunches = punchesByEmp.get(empId) || [];

      for (const workDate of dates) {
        const recId = makeRecordDocId(empId, workDate);
        const existingRec = existingRecordMap.get(recId);
        // Never overwrite a manually corrected record during auto import
        if (existingRec?.isCorrected) continue;

        const computed = computeDailyAttendance(shift, workDate, empPunches);
        const data: Record<string, unknown> = {
          employeeId: emp.id,
          employeeName: emp.fullName,
          employeeCode: emp.employeeCode,
          departmentId: emp.departmentId || '',
          shiftId: shift.id,
          shiftName: shift.name,
          workDate,
          isOvernight: computed.isOvernight,
          period1In: computed.period1In,
          period1Out: computed.period1Out,
          period2In: computed.period2In,
          period2Out: computed.period2Out,
          scheduledMinutes: computed.scheduledMinutes,
          workedMinutes: computed.workedMinutes,
          lateMinutes: computed.lateMinutes,
          earlyLeaveMinutes: computed.earlyLeaveMinutes,
          overtimeMinutes: computed.overtimeMinutes,
          status: computed.status,
          isCorrected: false,
          correctionReason: '',
          correctedBy: '',
          updatedAt: serverTimestamp(),
        };
        if (!existingRec) {
          data.createdAt = serverTimestamp();
        }
        updates.push({ id: recId, isNew: !existingRec, data });
      }
    }

    for (let i = 0; i < updates.length; i += chunkSize) {
      const wb = writeBatch(db);
      for (const u of updates.slice(i, i + chunkSize)) {
        const ref = doc(db, 'organizations', params.orgId, 'attendanceRecords', u.id);
        if (u.isNew) wb.set(ref, u.data);
        else wb.update(ref, u.data);
      }
      try {
        await wb.commit();
        updatedRecords += updates.slice(i, i + chunkSize).length;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/attendanceRecords`);
      }
    }
  }

  return { savedPunches: params.newPunches.length, updatedRecords };
}

export async function addManualPunchAndRecalculate(params: {
  orgId: string;
  uid: string;
  employee: Employee;
  shift: Shift;
  localDate: string;
  punchTime: string; // HH:mm
  punchType: 'check_in' | 'check_out' | 'auto';
  note: string;
}): Promise<AttendanceRecord> {
  const localDateTime = `${params.localDate} ${params.punchTime}:00`;
  const punchId = `p_${sanitizeId(params.employee.employeeCode)}_${localDateTime.replace(/[^0-9]/g, '')}`;
  const punchRef = doc(db, 'organizations', params.orgId, 'attendancePunches', punchId);

  try {
    await setDoc(punchRef, {
      employeeId: params.employee.id,
      employeeCode: params.employee.employeeCode,
      deviceUserId: params.employee.deviceUserId || '',
      localDateTime,
      localDate: params.localDate,
      punchTime: `${params.punchTime}:00`,
      punchType: params.punchType,
      source: 'manual',
      deviceSerial: '',
      importBatchId: '',
      note: params.note.slice(0, 250),
      createdBy: params.uid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `organizations/${params.orgId}/attendancePunches/${punchId}`);
  }

  const workDate = resolvePunchWorkDate(params.shift, localDateTime);
  const allPunches = await fetchOrgPunchesByDateRange(
    params.orgId,
    addDays(workDate, -1),
    addDays(workDate, 1),
  );
  const empPunches = allPunches.filter((p) => p.employeeId === params.employee.id);
  const computed = computeDailyAttendance(params.shift, workDate, empPunches);
  const recId = makeRecordDocId(params.employee.id, workDate);
  const recRef = doc(db, 'organizations', params.orgId, 'attendanceRecords', recId);
  const existingSnap = await getDoc(recRef);

  const payload: Record<string, unknown> = {
    employeeId: params.employee.id,
    employeeName: params.employee.fullName,
    employeeCode: params.employee.employeeCode,
    departmentId: params.employee.departmentId || '',
    shiftId: params.shift.id,
    shiftName: params.shift.name,
    workDate,
    isOvernight: computed.isOvernight,
    period1In: computed.period1In,
    period1Out: computed.period1Out,
    period2In: computed.period2In,
    period2Out: computed.period2Out,
    scheduledMinutes: computed.scheduledMinutes,
    workedMinutes: computed.workedMinutes,
    lateMinutes: computed.lateMinutes,
    earlyLeaveMinutes: computed.earlyLeaveMinutes,
    overtimeMinutes: computed.overtimeMinutes,
    status: computed.status,
    isCorrected: false,
    correctionReason: '',
    correctedBy: '',
    updatedAt: serverTimestamp(),
  };

  try {
    if (existingSnap.exists()) {
      await updateDoc(recRef, payload);
    } else {
      await setDoc(recRef, { ...payload, createdAt: serverTimestamp() });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/attendanceRecords/${recId}`);
  }

  return { id: recId, ...payload } as AttendanceRecord;
}

export async function correctAttendanceRecord(params: {
  orgId: string;
  uid: string;
  userEmail: string;
  record: AttendanceRecord;
  updates: {
    period1In: string;
    period1Out: string;
    period2In: string;
    period2Out: string;
    workedMinutes: number;
    lateMinutes: number;
    earlyLeaveMinutes: number;
    overtimeMinutes: number;
    status: AttendanceRecord['status'];
    reason: string;
  };
}): Promise<void> {
  const recRef = doc(db, 'organizations', params.orgId, 'attendanceRecords', params.record.id);
  const logId = `log_corr_${Date.now().toString(36)}`;
  const wb = writeBatch(db);

  wb.update(recRef, {
    period1In: params.updates.period1In.slice(0, 24),
    period1Out: params.updates.period1Out.slice(0, 24),
    period2In: params.updates.period2In.slice(0, 24),
    period2Out: params.updates.period2Out.slice(0, 24),
    workedMinutes: Math.max(0, Math.min(1440, Math.round(params.updates.workedMinutes))),
    lateMinutes: Math.max(0, Math.min(1440, Math.round(params.updates.lateMinutes))),
    earlyLeaveMinutes: Math.max(0, Math.min(1440, Math.round(params.updates.earlyLeaveMinutes))),
    overtimeMinutes: Math.max(0, Math.min(1440, Math.round(params.updates.overtimeMinutes))),
    status: params.updates.status,
    isCorrected: true,
    correctionReason: params.updates.reason.trim().slice(0, 300),
    correctedBy: params.userEmail.slice(0, 180),
    updatedAt: serverTimestamp(),
  });

  wb.set(doc(db, 'organizations', params.orgId, 'auditLogs', logId), {
    action: 'attendance_correction',
    entityType: 'attendanceRecord',
    entityId: params.record.id,
    summary: `تصحيح سجل ${params.record.employeeName} ليوم ${params.record.workDate}`,
    reason: params.updates.reason.trim().slice(0, 300),
    performedBy: params.uid,
    performedByEmail: params.userEmail,
    createdAt: serverTimestamp(),
  });

  try {
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/attendanceRecords/${params.record.id}`);
  }
}

export async function generateAbsentRecordsForDate(params: {
  orgId: string;
  date: string;
  employees: Employee[];
  shifts: Shift[];
  existingRecords: AttendanceRecord[];
  punches: AttendancePunch[];
}): Promise<number> {
  const shiftMap = new Map(params.shifts.map((s) => [s.id, s]));
  const existingMap = new Map(params.existingRecords.map((r) => [r.id, r]));
  const punchesByEmp = new Map<string, AttendancePunch[]>();
  for (const p of params.punches) {
    if (!punchesByEmp.has(p.employeeId)) punchesByEmp.set(p.employeeId, []);
    punchesByEmp.get(p.employeeId)!.push(p);
  }

  const wb = writeBatch(db);
  let count = 0;

  for (const emp of params.employees) {
    if (emp.status !== 'active') continue;
    const shift = shiftMap.get(emp.shiftId);
    if (!shift) continue;
    const recId = makeRecordDocId(emp.id, params.date);
    if (existingMap.has(recId)) continue;

    const computed = computeDailyAttendance(shift, params.date, punchesByEmp.get(emp.id) || []);
    wb.set(doc(db, 'organizations', params.orgId, 'attendanceRecords', recId), {
      employeeId: emp.id,
      employeeName: emp.fullName,
      employeeCode: emp.employeeCode,
      departmentId: emp.departmentId || '',
      shiftId: shift.id,
      shiftName: shift.name,
      workDate: params.date,
      isOvernight: computed.isOvernight,
      period1In: computed.period1In,
      period1Out: computed.period1Out,
      period2In: computed.period2In,
      period2Out: computed.period2Out,
      scheduledMinutes: computed.scheduledMinutes,
      workedMinutes: computed.workedMinutes,
      lateMinutes: computed.lateMinutes,
      earlyLeaveMinutes: computed.earlyLeaveMinutes,
      overtimeMinutes: computed.overtimeMinutes,
      status: computed.status,
      isCorrected: false,
      correctionReason: '',
      correctedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    count++;
    if (count >= 400) break;
  }

  if (count === 0) return 0;
  try {
    await wb.commit();
    return count;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/attendanceRecords`);
  }
}

// ---------- Platform Admin Operations ----------
export async function fetchAllOrganizations(): Promise<Organization[]> {
  try {
    const q = query(collection(db, 'organizations'), orderBy('createdAt', 'desc'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as Organization));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'organizations');
  }
}

export async function fetchAllPlans(onlyActive = false): Promise<Plan[]> {
  try {
    const q = onlyActive
      ? query(collection(db, 'plans'), where('isActive', '==', true), limit(50))
      : query(collection(db, 'plans'), orderBy('priceMonthly'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as Plan));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'plans');
  }
}

export async function savePlan(
  plan: Omit<Plan, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const id = existingId || `plan_${sanitizeId(plan.code).toLowerCase()}`;
  const path = `plans/${id}`;
  const payload = {
    name: plan.name,
    code: plan.code,
    priceMonthly: plan.priceMonthly,
    currency: plan.currency,
    maxEmployees: plan.maxEmployees,
    maxDevices: plan.maxDevices,
    durationDays: plan.durationDays,
    description: plan.description || '',
    isActive: plan.isActive,
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'plans', id), { ...payload, updatedAt: serverTimestamp() });
    } else {
      await setDoc(doc(db, 'plans', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveOfficialPlans(plans: Plan[]): Promise<void> {
  const existingSnaps = await Promise.all(plans.map((p) => getDoc(doc(db, 'plans', p.id))));
  const wb = writeBatch(db);
  plans.forEach((plan, index) => {
    const ref = doc(db, 'plans', plan.id);
    const payload = {
      name: plan.name,
      code: plan.code,
      priceMonthly: plan.priceMonthly,
      currency: plan.currency,
      maxEmployees: plan.maxEmployees,
      maxDevices: plan.maxDevices,
      durationDays: plan.durationDays,
      description: plan.description || '',
      isActive: plan.isActive,
      updatedAt: serverTimestamp(),
    };
    if (existingSnaps[index].exists()) {
      wb.update(ref, payload);
    } else {
      wb.set(ref, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  });
  try {
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'plans');
  }
}

export async function updateOrganizationSubscription(params: {
  orgId: string;
  planId: string;
  planName: string;
  maxEmployees: number;
  maxDevices: number;
  subscriptionStatus: Organization['subscriptionStatus'];
  subscriptionEndsAt: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'organizations', params.orgId), {
      planId: params.planId,
      planName: params.planName,
      maxEmployees: params.maxEmployees,
      maxDevices: params.maxDevices,
      subscriptionStatus: params.subscriptionStatus,
      subscriptionEndsAt: params.subscriptionEndsAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `organizations/${params.orgId}`);
  }
}

export async function commitOnlinePunchesToFirestore(params: {
  orgId: string;
  uid: string;
  userEmail: string;
  device: Device;
  punches: Array<{
    key: string;
    deviceUserId: string;
    localDateTime: string;
    localDate: string;
    punchTime: string;
    punchType: 'check_in' | 'check_out' | 'auto';
  }>;
  employees: Employee[];
  shifts: Shift[];
}): Promise<{ savedCount: number; unmatchedCount: number; ackKeys: string[]; updatedRecords: number }> {
  const empByDeviceId = new Map<string, Employee>();
  for (const emp of params.employees) {
    if (emp.deviceUserId?.trim()) empByDeviceId.set(emp.deviceUserId.trim().toLowerCase(), emp);
    empByDeviceId.set(emp.employeeCode.trim().toLowerCase(), emp);
  }

  const matched = params.punches
    .map((p) => ({
      ...p,
      employee: empByDeviceId.get(p.deviceUserId.trim().toLowerCase()),
    }))
    .filter((p): p is typeof p & { employee: Employee } => !!p.employee);

  const unmatchedCount = params.punches.length - matched.length;
  const ackKeys = matched.map((p) => p.key);

  if (matched.length === 0) {
    return { savedCount: 0, unmatchedCount, ackKeys: [], updatedRecords: 0 };
  }

  const dedupedNew = matched.map((p) => ({
    docId: `p_${sanitizeId(p.employee.employeeCode)}_${p.localDateTime.replace(/[^0-9]/g, '').slice(0, 14)}`,
    employee: p.employee,
    deviceUserId: p.deviceUserId,
    localDateTime: p.localDateTime,
    localDate: p.localDate,
    punchTime: p.punchTime,
    punchType: p.punchType,
  }));

  const result = await commitImportAndRecalculate({
    orgId: params.orgId,
    uid: params.uid,
    userEmail: params.userEmail,
    fileName: `online_sync_${params.device.serialNumber}`,
    device: params.device,
    totalRows: params.punches.length,
    duplicateCount: 0,
    unmatchedCount,
    errorCount: 0,
    newPunches: dedupedNew,
    employees: params.employees,
    shifts: params.shifts,
  });

  // Relabel lastSyncSource honestly as online sync
  try {
    await updateDoc(doc(db, 'organizations', params.orgId, 'devices', params.device.id), {
      lastSyncAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      lastSyncSource: 'مزامنة أونلاين (ADMS / Bridge)',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `organizations/${params.orgId}/devices/${params.device.id}`);
  }

  return {
    savedCount: result.savedPunches,
    unmatchedCount,
    ackKeys,
    updatedRecords: result.updatedRecords,
  };
}

// =========================================================================
// Employee Onboarding, Geofencing, Correction Requests & Live Owner Alerts
// =========================================================================

export interface OrgCodeSyncResult {
  ok: boolean;
  code: string;
  error?: string;
}

export async function syncOrgCode(
  org: Pick<Organization, 'id' | 'name' | 'code'>,
): Promise<OrgCodeSyncResult> {
  const cleanCode = (org.code || '').trim().replace(/[\u2010-\u2015]/g, '-').toUpperCase();
  const codeKey = cleanCode.toLowerCase();
  if (!/^[a-z0-9_-]{2,40}$/.test(codeKey)) {
    return { ok: false, code: cleanCode, error: 'رمز الشركة غير صالح (يجب أن يكون أحرفاً إنجليزية وأرقاماً فقط).' };
  }
  const safeOrgName = (org.name || '').trim().length >= 2
    ? org.name.trim().slice(0, 140)
    : cleanCode.slice(0, 140);
  const ref = doc(db, 'orgCodes', codeKey);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = snap.data() as OrgCodeEntry;
      if (existing.orgId !== org.id) {
        return {
          ok: false,
          code: cleanCode,
          error: `رمز الشركة (${cleanCode}) مستخدم حالياً لمؤسسة أخرى.`,
        };
      }
      if (existing.orgName === safeOrgName && existing.code === cleanCode) {
        return { ok: true, code: cleanCode };
      }
      await updateDoc(ref, {
        orgName: safeOrgName,
        code: cleanCode,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        orgId: org.id,
        orgName: safeOrgName,
        code: cleanCode,
        updatedAt: serverTimestamp(),
      });
    }
    return { ok: true, code: cleanCode };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'تعذّر تفعيل رمز الشركة.';
    return { ok: false, code: cleanCode, error: message };
  }
}

export async function syncAllOrgCodes(
  orgs: Pick<Organization, 'id' | 'name' | 'code'>[],
): Promise<{
  synced: number;
  failed: number;
  failedItems: { code: string; name: string; error: string }[];
  results: Record<string, OrgCodeSyncResult>;
}> {
  let synced = 0;
  let failed = 0;
  const failedItems: { code: string; name: string; error: string }[] = [];
  const results: Record<string, OrgCodeSyncResult> = {};
  for (const org of orgs) {
    const res = await syncOrgCode(org);
    results[org.id] = res;
    if (res.ok) {
      synced += 1;
    } else {
      failed += 1;
      failedItems.push({
        code: res.code || org.code || '—',
        name: org.name || '—',
        error: res.error || 'تعذّر تفعيل رمز الشركة.',
      });
    }
  }
  return { synced, failed, failedItems, results };
}

export function generateOrgCodeCandidate(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let body = '';
  for (let i = 0; i < 6; i += 1) {
    body += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `BT-${body}`;
}

export async function findAvailableOrgCode(
  reservedKeys?: Set<string>,
  checkServer = true,
): Promise<string> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = generateOrgCodeCandidate();
    const key = candidate.toLowerCase();
    if (reservedKeys?.has(key)) continue;
    if (!checkServer) return candidate;
    try {
      const snap = await getDoc(doc(db, 'orgCodes', key));
      if (!snap.exists()) return candidate;
    } catch {
      return candidate;
    }
  }
  return `BT-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

export async function assignOrgCode(params: {
  org: Pick<Organization, 'id' | 'name' | 'code'>;
  newCode?: string;
  reservedKeys?: Set<string>;
}): Promise<string> {
  const { org } = params;
  const oldClean = (org.code || '').trim().replace(/[\u2010-\u2015]/g, '-').toUpperCase();
  const oldKey = oldClean.toLowerCase();

  const targetCode = params.newCode
    ? params.newCode.trim().replace(/[\u2010-\u2015]/g, '-').toUpperCase()
    : await findAvailableOrgCode(params.reservedKeys, true);
  const newKey = targetCode.toLowerCase();

  if (!/^[a-z0-9_-]{2,40}$/.test(newKey)) {
    throw new Error('رمز الشركة غير صالح. استخدم أحرفاً إنجليزية وأرقاماً فقط (مثل BT-7K4M9Q).');
  }

  const safeOrgName = (org.name || '').trim().length >= 2
    ? org.name.trim().slice(0, 140)
    : targetCode.slice(0, 140);

  const newRef = doc(db, 'orgCodes', newKey);
  const newSnap = await getDoc(newRef);
  if (newSnap.exists()) {
    const existing = newSnap.data() as OrgCodeEntry;
    if (existing.orgId !== org.id) {
      throw new Error(`رمز الشركة (${targetCode}) مستخدم بالفعل لمؤسسة أخرى. اختر رمزاً مختلفاً.`);
    }
  }

  let shouldDeleteOld = false;
  if (oldKey && oldKey !== newKey && /^[a-z0-9_-]{2,40}$/.test(oldKey)) {
    try {
      const oldSnap = await getDoc(doc(db, 'orgCodes', oldKey));
      if (oldSnap.exists() && (oldSnap.data() as OrgCodeEntry).orgId === org.id) {
        shouldDeleteOld = true;
      }
    } catch {
      shouldDeleteOld = false;
    }
  }

  const wb = writeBatch(db);
  wb.update(doc(db, 'organizations', org.id), {
    code: targetCode,
    updatedAt: serverTimestamp(),
  });
  wb.set(newRef, {
    orgId: org.id,
    orgName: safeOrgName,
    code: targetCode,
    updatedAt: serverTimestamp(),
  });
  if (shouldDeleteOld) {
    wb.delete(doc(db, 'orgCodes', oldKey));
  }

  try {
    await wb.commit();
    return targetCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${org.id}`);
  }
}

export async function ensureUniqueOrgCodesForAll(
  orgs: Pick<Organization, 'id' | 'name' | 'code'>[],
): Promise<{
  assigned: number;
  kept: number;
  failed: number;
  failedItems: { code: string; name: string; error: string }[];
  results: Record<string, OrgCodeSyncResult>;
  updatedCodes: Record<string, string>;
}> {
  const claimedKeys = new Set<string>();
  const results: Record<string, OrgCodeSyncResult> = {};
  const updatedCodes: Record<string, string> = {};
  const failedItems: { code: string; name: string; error: string }[] = [];
  let assigned = 0;
  let kept = 0;
  let failed = 0;

  for (const org of orgs) {
    const clean = (org.code || '').trim().replace(/[\u2010-\u2015]/g, '-').toUpperCase();
    const key = clean.toLowerCase();
    const isValidFormat = /^[a-z0-9_-]{2,40}$/.test(key);
    const isDuplicateInList = !isValidFormat || claimedKeys.has(key);

    if (!isDuplicateInList) {
      const res = await syncOrgCode(org);
      if (res.ok) {
        claimedKeys.add(key);
        results[org.id] = res;
        kept += 1;
        continue;
      }
    }

    try {
      const nextCode = await assignOrgCode({ org, reservedKeys: claimedKeys });
      claimedKeys.add(nextCode.toLowerCase());
      updatedCodes[org.id] = nextCode;
      results[org.id] = { ok: true, code: nextCode };
      assigned += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذّر توليد رمز فريد.';
      results[org.id] = { ok: false, code: clean, error: message };
      failedItems.push({ code: clean || '—', name: org.name || '—', error: message });
      failed += 1;
    }
  }

  return { assigned, kept, failed, failedItems, results, updatedCodes };
}

export async function syncEmployeeInvite(
  orgId: string,
  employeeId: string,
  emp: {
    employeeCode: string;
    fullName: string;
    email?: string;
    status: 'active' | 'inactive';
  },
  previousEmail?: string,
): Promise<void> {
  const cleanPrev = (previousEmail || '').trim().toLowerCase();
  const cleanNext = (emp.email || '').trim().toLowerCase();

  if (cleanPrev && cleanPrev !== cleanNext) {
    const prevKey = sanitizeEmailKey(cleanPrev);
    if (prevKey) {
      await deleteDoc(doc(db, 'organizations', orgId, 'employeeInvites', prevKey)).catch(() => undefined);
    }
  }

  if (!cleanNext || !cleanNext.includes('@')) return;
  const inviteKey = sanitizeEmailKey(cleanNext);
  if (!inviteKey) return;

  const ref = doc(db, 'organizations', orgId, 'employeeInvites', inviteKey);
  const path = `organizations/${orgId}/employeeInvites/${inviteKey}`;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        employeeId,
        employeeCode: emp.employeeCode.slice(0, 40),
        fullName: emp.fullName.slice(0, 120),
        email: cleanNext.slice(0, 180),
        status: emp.status === 'active' ? 'active' : 'revoked',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        orgId,
        employeeId,
        employeeCode: emp.employeeCode.slice(0, 40),
        fullName: emp.fullName.slice(0, 120),
        email: cleanNext.slice(0, 180),
        status: emp.status === 'active' ? 'active' : 'revoked',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function joinOrganizationAsEmployee(params: {
  uid: string;
  email: string;
  displayName: string;
  orgCode: string;
}): Promise<{ orgId: string; employeeId: string; orgName: string }> {
  const normalized = params.orgCode
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, '')
    .trim();
  const codeKey = normalized.toLowerCase();
  if (!/^[a-z0-9_-]{2,40}$/.test(codeKey)) {
    throw new Error('رمز الشركة غير صحيح. تأكد من الرمز الإنجليزي الذي زوّدك به صاحب الشركة.');
  }

  let codeSnap;
  try {
    codeSnap = await getDoc(doc(db, 'orgCodes', codeKey));
  } catch {
    throw new Error('تعذّر التحقق من رمز الشركة. تأكد من اتصال الإنترنت وتوثيق بريدك الإلكتروني ثم حاول مجدداً.');
  }
  if (!codeSnap.exists()) {
    throw new Error(
      `لم يتم العثور على شركة بالرمز (${normalized.toUpperCase()}). تأكد من الرمز الصحيح أو اطلب من صاحب الشركة فتح صفحة الموظفين لتفعيل رمز الدخول.`,
    );
  }

  const codeData = codeSnap.data() as OrgCodeEntry;
  const orgId = codeData.orgId;
  const cleanEmail = params.email.trim().toLowerCase();
  const inviteKey = sanitizeEmailKey(cleanEmail);
  const inviteRef = doc(db, 'organizations', orgId, 'employeeInvites', inviteKey);

  let inviteSnap;
  try {
    inviteSnap = await getDoc(inviteRef);
  } catch {
    throw new Error(
      `هذا البريد الإلكتروني (${cleanEmail}) غير مسجّل كموظف في شركة «${codeData.orgName}». اطلب من صاحب الشركة إضافة بريدك في خانة الموظفين أولاً.`,
    );
  }

  if (!inviteSnap.exists()) {
    throw new Error(
      `لم يُعثر على بريدك (${cleanEmail}) ضمن موظفي شركة «${codeData.orgName}». اطلب من صاحب الشركة إضافته في صفحة الموظفين.`,
    );
  }

  const invite = inviteSnap.data() as {
    employeeId: string;
    employeeCode: string;
    fullName: string;
    email: string;
    status: 'active' | 'revoked';
  };

  if (invite.status !== 'active') {
    throw new Error('حسابك الوظيفي غير نشط حالياً. يرجى مراجعة صاحب الشركة.');
  }

  const wb = writeBatch(db);
  wb.set(doc(db, 'organizations', orgId, 'members', params.uid), {
    userId: params.uid,
    email: params.email,
    displayName: (invite.fullName || params.displayName || cleanEmail.split('@')[0]).slice(0, 120),
    role: 'employee',
    status: 'active',
    employeeId: invite.employeeId,
    employeeCode: invite.employeeCode,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  wb.update(doc(db, 'userProfiles', params.uid), {
    organizationId: orgId,
    role: 'employee',
    displayName: (invite.fullName || params.displayName || cleanEmail.split('@')[0]).slice(0, 120),
    updatedAt: serverTimestamp(),
  });

  try {
    await wb.commit();
    return { orgId, employeeId: invite.employeeId, orgName: codeData.orgName };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${orgId}/members/${params.uid}`);
  }
}

export async function fetchOrgMember(orgId: string, uid: string): Promise<OrgMember | null> {
  const path = `organizations/${orgId}/members/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'organizations', orgId, 'members', uid));
    return snap.exists() ? (snap.data() as OrgMember) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchEmployeeById(orgId: string, empId: string): Promise<Employee | null> {
  const path = `organizations/${orgId}/employees/${empId}`;
  try {
    const snap = await getDoc(doc(db, 'organizations', orgId, 'employees', empId));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as Employee) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchShiftById(orgId: string, shiftId: string): Promise<Shift | null> {
  if (!shiftId) return null;
  const path = `organizations/${orgId}/shifts/${shiftId}`;
  try {
    const snap = await getDoc(doc(db, 'organizations', orgId, 'shifts', shiftId));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as Shift) : null;
  } catch {
    return null;
  }
}

export async function fetchOrgGeofences(orgId: string): Promise<GeofenceLocation[]> {
  const path = `organizations/${orgId}/geofences`;
  try {
    const q = query(collection(db, path), orderBy('name'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as GeofenceLocation));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveGeofence(
  orgId: string,
  geo: Omit<GeofenceLocation, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const id = existingId || `geo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const path = `organizations/${orgId}/geofences/${id}`;
  const payload = {
    name: geo.name.trim().slice(0, 100),
    latitude: Number(geo.latitude.toFixed(6)),
    longitude: Number(geo.longitude.toFixed(6)),
    radiusMeters: Math.round(Math.max(20, Math.min(5000, geo.radiusMeters))),
    addressNote: (geo.addressNote || '').trim().slice(0, 200),
    isActive: Boolean(geo.isActive),
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'organizations', orgId, 'geofences', id), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'organizations', orgId, 'geofences', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteGeofence(orgId: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'organizations', orgId, 'geofences', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `organizations/${orgId}/geofences/${id}`);
  }
}

export async function fetchEmployeePunchesByDateRange(
  orgId: string,
  employeeId: string,
  fromDate: string,
  toDate: string,
): Promise<AttendancePunch[]> {
  const path = `organizations/${orgId}/attendancePunches`;
  try {
    const q = query(
      collection(db, path),
      where('employeeId', '==', employeeId),
      where('localDate', '>=', fromDate),
      where('localDate', '<=', toDate),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as AttendancePunch));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchEmployeeAttendanceRecords(
  orgId: string,
  employeeId: string,
  fromDate: string,
  toDate: string,
): Promise<AttendanceRecord[]> {
  const path = `organizations/${orgId}/attendanceRecords`;
  try {
    const q = query(
      collection(db, path),
      where('employeeId', '==', employeeId),
      where('workDate', '>=', fromDate),
      where('workDate', '<=', toDate),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as AttendanceRecord))
      .sort((a, b) => (a.workDate < b.workDate ? 1 : -1));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function parseHHMMToMinutes(timeStr: string): number {
  const [hStr = '0', mStr = '0'] = timeStr.slice(0, 5).split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

function buildFallbackFromDayPunches(dayPunches: AttendancePunch[]): {
  period1In: string;
  period1Out: string;
  workedMinutes: number;
  status: 'present' | 'incomplete';
} {
  const sorted = [...dayPunches].sort((a, b) => a.punchTime.localeCompare(b.punchTime));
  const checkIns = sorted.filter((p) => p.punchType === 'check_in');
  const checkOuts = sorted.filter((p) => p.punchType === 'check_out');

  let period1In = checkIns[0]?.punchTime.slice(0, 5) || '';
  let period1Out = checkOuts.length > 0 ? checkOuts[checkOuts.length - 1].punchTime.slice(0, 5) : '';

  if (!period1In && !period1Out && sorted.length > 0) {
    period1In = sorted[0].punchTime.slice(0, 5);
    if (sorted.length > 1) {
      period1Out = sorted[sorted.length - 1].punchTime.slice(0, 5);
    }
  }

  let workedMinutes = 0;
  if (period1In && period1Out) {
    const diff = parseHHMMToMinutes(period1Out) - parseHHMMToMinutes(period1In);
    if (diff > 0 && diff <= 1440) workedMinutes = diff;
  }

  return {
    period1In,
    period1Out,
    workedMinutes,
    status: period1In && period1Out ? 'present' : 'incomplete',
  };
}

function buildRecordPayloadFromPunches(params: {
  employee: Employee;
  shift: Shift | null;
  workDate: string;
  empPunches: AttendancePunch[];
  localDate: string;
}): Record<string, unknown> {
  const { employee, shift, workDate, empPunches, localDate } = params;
  const sameDayPunches = empPunches.filter((p) => p.localDate === localDate || p.localDate === workDate);
  const fallback = buildFallbackFromDayPunches(sameDayPunches.length > 0 ? sameDayPunches : empPunches);

  if (shift) {
    const computed = computeDailyAttendance(shift, workDate, empPunches);
    if (computed.matchedPunchCount > 0) {
      return {
        employeeId: employee.id,
        employeeName: employee.fullName.slice(0, 120),
        employeeCode: employee.employeeCode.slice(0, 40),
        departmentId: employee.departmentId || '',
        shiftId: shift.id,
        shiftName: (shift.name || '').slice(0, 100),
        workDate,
        isOvernight: Boolean(computed.isOvernight),
        period1In: computed.period1In || '',
        period1Out: computed.period1Out || '',
        period2In: computed.period2In || '',
        period2Out: computed.period2Out || '',
        scheduledMinutes: Math.min(1440, Math.max(0, Math.round(computed.scheduledMinutes || 0))),
        workedMinutes: Math.min(1440, Math.max(0, Math.round(computed.workedMinutes || 0))),
        lateMinutes: Math.min(1440, Math.max(0, Math.round(computed.lateMinutes || 0))),
        earlyLeaveMinutes: Math.min(1440, Math.max(0, Math.round(computed.earlyLeaveMinutes || 0))),
        overtimeMinutes: Math.min(1440, Math.max(0, Math.round(computed.overtimeMinutes || 0))),
        status: computed.status,
        isCorrected: false,
        correctionReason: '',
        correctedBy: '',
        updatedAt: serverTimestamp(),
      };
    }
  }

  return {
    employeeId: employee.id,
    employeeName: employee.fullName.slice(0, 120),
    employeeCode: employee.employeeCode.slice(0, 40),
    departmentId: employee.departmentId || '',
    shiftId: shift?.id || employee.shiftId || '',
    shiftName: (shift?.name || '').slice(0, 100),
    workDate,
    isOvernight: false,
    period1In: fallback.period1In,
    period1Out: fallback.period1Out,
    period2In: '',
    period2Out: '',
    scheduledMinutes: 0,
    workedMinutes: Math.min(1440, Math.max(0, Math.round(fallback.workedMinutes))),
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    overtimeMinutes: 0,
    status: fallback.status,
    isCorrected: false,
    correctionReason: '',
    correctedBy: '',
    updatedAt: serverTimestamp(),
  };
}

export async function submitEmployeeGpsPunchAndNotify(params: {
  orgId: string;
  uid: string;
  employee: Employee;
  shift: Shift | null;
  punchType: 'check_in' | 'check_out';
  latitude: number;
  longitude: number;
  distanceMeters: number;
  geofenceName: string;
  now?: Date;
}): Promise<{ workDate: string; punchTime: string; recordId: string }> {
  const now = params.now || new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const localDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const punchTime = `${hhmm}:${pad(now.getSeconds())}`;
  const localDateTime = `${localDate} ${punchTime}`;

  const punchId = `pgps_${sanitizeId(params.employee.employeeCode)}_${localDateTime.replace(/[^0-9]/g, '')}`;
  const notifId = `ntf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const actionLabel = params.punchType === 'check_in' ? 'حضور' : 'انصراف';

  // Defense-in-depth check: prevent out-of-shift and duplicate punches even from stale tabs
  const [recentRecords, recentPunches] = await Promise.all([
    fetchEmployeeAttendanceRecords(
      params.orgId,
      params.employee.id,
      addDays(localDate, -1),
      localDate,
    ),
    fetchEmployeePunchesByDateRange(
      params.orgId,
      params.employee.id,
      addDays(localDate, -1),
      addDays(localDate, 1),
    ),
  ]);

  const access = evaluateShiftPunchAccess({
    shift: params.shift,
    now,
    records: recentRecords,
  });
  if (params.punchType === 'check_in' && !access.canCheckIn) {
    throw new Error(
      access.bannerMessage || access.checkInBlockedReason || 'لا يمكن تسجيل الحضور حالياً.',
    );
  }
  if (params.punchType === 'check_out' && !access.canCheckOut) {
    throw new Error(
      access.bannerMessage || access.checkOutBlockedReason || 'لا يمكن تسجيل الانصراف حالياً.',
    );
  }

  // Also reject duplicate same-type punch inside the active shift period directly from attendancePunches
  const hasDuplicatePunch = recentPunches.some((p) => {
    if (p.punchType !== params.punchType) return false;
    if (params.shift) {
      const pWorkDate = resolvePunchWorkDate(params.shift, p.localDateTime);
      if (pWorkDate !== access.workDate) return false;
      if (params.shift.mode === 'split') {
        const windows = buildShiftWindows(params.shift, access.workDate);
        if (windows.length >= 2) {
          const splitBoundary = Math.floor((windows[0].endMin + windows[1].startMin) / 2);
          const pMin = parseLocalDateTimeToMinutes(p.localDateTime);
          const pPeriod = pMin <= splitBoundary ? 1 : 2;
          return pPeriod === access.periodIndex;
        }
      }
      return true;
    }
    return p.localDate === localDate;
  });

  if (hasDuplicatePunch) {
    const label = params.punchType === 'check_in' ? 'الحضور' : 'الانصراف';
    throw new Error(`تم تسجيل ${label} مسبقاً لهذه الفترة — الزر مقفل لمنع التكرار.`);
  }

  const punchDoc: AttendancePunch = {
    id: punchId,
    employeeId: params.employee.id,
    employeeCode: params.employee.employeeCode,
    deviceUserId: params.employee.deviceUserId || '',
    localDateTime,
    localDate,
    punchTime,
    punchType: params.punchType,
    source: 'mobile_gps',
    deviceSerial: '',
    importBatchId: '',
    note: `تسجيل جوال داخل نطاق ${params.geofenceName}`.slice(0, 250),
    latitude: Number(params.latitude.toFixed(6)),
    longitude: Number(params.longitude.toFixed(6)),
    distanceMeters: Math.max(0, Math.round(params.distanceMeters)),
    geofenceName: params.geofenceName.slice(0, 100),
    createdBy: params.uid,
  };

  const wb = writeBatch(db);
  wb.set(doc(db, 'organizations', params.orgId, 'attendancePunches', punchId), {
    employeeId: punchDoc.employeeId,
    employeeCode: punchDoc.employeeCode,
    deviceUserId: punchDoc.deviceUserId,
    localDateTime: punchDoc.localDateTime,
    localDate: punchDoc.localDate,
    punchTime: punchDoc.punchTime,
    punchType: punchDoc.punchType,
    source: punchDoc.source,
    deviceSerial: punchDoc.deviceSerial,
    importBatchId: punchDoc.importBatchId,
    note: punchDoc.note,
    latitude: punchDoc.latitude,
    longitude: punchDoc.longitude,
    distanceMeters: punchDoc.distanceMeters,
    geofenceName: punchDoc.geofenceName,
    createdBy: punchDoc.createdBy,
    createdAt: serverTimestamp(),
  });

  const notifSummary = `سجّل ${params.employee.fullName} ${actionLabel} الساعة ${hhmm} داخل نطاق ${params.geofenceName} (${Math.round(params.distanceMeters)} م)`.slice(0, 240);

  wb.set(doc(db, 'organizations', params.orgId, 'ownerNotifications', notifId), {
    type: params.punchType,
    employeeId: params.employee.id,
    employeeName: params.employee.fullName.slice(0, 120),
    employeeCode: params.employee.employeeCode.slice(0, 40),
    summary: notifSummary,
    distanceMeters: Math.max(0, Math.round(params.distanceMeters)),
    relatedId: punchId,
    isRead: false,
    createdBy: params.uid,
    createdAt: serverTimestamp(),
  });

  try {
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/attendancePunches/${punchId}`);
  }

  void triggerOwnerPushNotification({
    orgId: params.orgId,
    title: `بصمة تك — ${actionLabel}`,
    body: notifSummary,
    tag: `basmah-${notifId}`,
    url: '/',
  });

  // Recalculate daily attendance record using list query (never getDoc on potentially missing doc,
  // because firestore.rules checks resource.data.employeeId which rejects get() when doc doesn't exist).
  const workDate = params.shift ? resolvePunchWorkDate(params.shift, localDateTime) : localDate;
  const recId = makeRecordDocId(params.employee.id, workDate);

  try {
    const [fetchedPunches, existingRecords] = await Promise.all([
      fetchEmployeePunchesByDateRange(
        params.orgId,
        params.employee.id,
        addDays(workDate, -1),
        addDays(workDate, 1),
      ),
      fetchEmployeeAttendanceRecords(params.orgId, params.employee.id, workDate, workDate),
    ]);

    const empPunches = fetchedPunches.some((p) => p.id === punchId)
      ? fetchedPunches
      : [...fetchedPunches, punchDoc];

    const existingRec = existingRecords.find((r) => r.id === recId || r.workDate === workDate);
    if (!existingRec?.isCorrected) {
      const targetRef = doc(
        db,
        'organizations',
        params.orgId,
        'attendanceRecords',
        existingRec?.id || recId,
      );
      const recPayload = buildRecordPayloadFromPunches({
        employee: params.employee,
        shift: params.shift,
        workDate,
        empPunches,
        localDate,
      });
      if (existingRec) {
        await updateDoc(targetRef, recPayload);
      } else {
        await setDoc(targetRef, { ...recPayload, createdAt: serverTimestamp() });
      }
    }
  } catch (err) {
    console.error('Failed to sync daily attendance record after mobile punch:', err);
  }

  return { workDate, punchTime: hhmm, recordId: recId };
}

export async function syncMissingAttendanceFromPunches(params: {
  orgId: string;
  fromDate: string;
  toDate: string;
  employees: Employee[];
  shifts: Shift[];
  existingRecords: AttendanceRecord[];
  forceRecalculate?: boolean;
}): Promise<number> {
  const { orgId, fromDate, toDate, employees, shifts, existingRecords, forceRecalculate = false } = params;
  if (employees.length === 0) return 0;

  const punches = await fetchOrgPunchesByDateRange(
    orgId,
    addDays(fromDate, -1),
    addDays(toDate, 1),
  );
  if (punches.length === 0) return 0;

  const empMap = new Map(employees.map((e) => [e.id, e]));
  const shiftMap = new Map(shifts.map((s) => [s.id, s]));
  const recMap = new Map(existingRecords.map((r) => [`${r.employeeId}__${r.workDate}`, r]));

  // Keep all punches per employee so overnight morning checkouts match cleanly
  const allPunchesByEmp = new Map<string, AttendancePunch[]>();
  const targetKeys = new Map<string, { employeeId: string; workDate: string }>();
  for (const p of punches) {
    const emp = empMap.get(p.employeeId);
    if (!emp) continue;
    const empArr = allPunchesByEmp.get(p.employeeId);
    if (empArr) empArr.push(p);
    else allPunchesByEmp.set(p.employeeId, [p]);

    const shift = shiftMap.get(emp.shiftId) || null;
    const workDate = shift ? resolvePunchWorkDate(shift, p.localDateTime) : p.localDate;
    if (workDate >= fromDate && workDate <= toDate) {
      const key = `${p.employeeId}__${workDate}`;
      if (!targetKeys.has(key)) {
        targetKeys.set(key, { employeeId: p.employeeId, workDate });
      }
    }
  }

  let synced = 0;
  for (const { employeeId, workDate } of targetKeys.values()) {
    const emp = empMap.get(employeeId);
    if (!emp) continue;
    const shift = shiftMap.get(emp.shiftId) || null;
    const empPunches = allPunchesByEmp.get(employeeId) || [];
    const existingRec = recMap.get(`${emp.id}__${workDate}`);
    if (existingRec?.isCorrected) continue;

    const recPayload = buildRecordPayloadFromPunches({
      employee: emp,
      shift,
      workDate,
      empPunches,
      localDate: workDate,
    });

    const isDifferent =
      !existingRec ||
      existingRec.period1In !== recPayload.period1In ||
      existingRec.period1Out !== recPayload.period1Out ||
      (existingRec.period2In || '') !== recPayload.period2In ||
      (existingRec.period2Out || '') !== recPayload.period2Out ||
      existingRec.workedMinutes !== recPayload.workedMinutes ||
      existingRec.lateMinutes !== recPayload.lateMinutes ||
      existingRec.earlyLeaveMinutes !== recPayload.earlyLeaveMinutes ||
      existingRec.overtimeMinutes !== recPayload.overtimeMinutes ||
      existingRec.scheduledMinutes !== recPayload.scheduledMinutes ||
      existingRec.status !== recPayload.status;

    if (!isDifferent) continue;

    const recId = existingRec?.id || makeRecordDocId(emp.id, workDate);
    const targetRef = doc(db, 'organizations', orgId, 'attendanceRecords', recId);

    try {
      if (existingRec) {
        await updateDoc(targetRef, recPayload);
      } else {
        await setDoc(targetRef, { ...recPayload, createdAt: serverTimestamp() });
      }
      synced += 1;
    } catch (err) {
      console.error('Failed to sync/recalculate attendance record from punch:', recId, err);
    }
  }

  return synced;
}

export async function recalculateAttendanceForDateRange(params: {
  orgId: string;
  fromDate: string;
  toDate: string;
  employees: Employee[];
  shifts: Shift[];
  existingRecords: AttendanceRecord[];
}): Promise<number> {
  return syncMissingAttendanceFromPunches({ ...params, forceRecalculate: true });
}

export async function submitCorrectionRequest(params: {
  orgId: string;
  uid: string;
  employee: Pick<Employee, 'id' | 'fullName' | 'employeeCode'>;
  workDate: string;
  requestedTime: string;
  punchType: 'check_in' | 'check_out';
  reason: string;
  isOfflineSubmission: boolean;
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
}): Promise<string> {
  const reqId = `crq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const notifId = `ntf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const actionLabel = params.punchType === 'check_in' ? 'حضور' : 'انصراف';

  const reqData: Record<string, unknown> = {
    employeeId: params.employee.id,
    employeeName: params.employee.fullName.slice(0, 120),
    employeeCode: params.employee.employeeCode.slice(0, 40),
    workDate: params.workDate,
    requestedTime: params.requestedTime,
    punchType: params.punchType,
    reason: params.reason.trim().slice(0, 300),
    isOfflineSubmission: Boolean(params.isOfflineSubmission),
    status: 'pending',
    ownerNote: '',
    reviewedBy: '',
    reviewedAt: '',
    createdBy: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof params.latitude === 'number' && Number.isFinite(params.latitude)) {
    reqData.latitude = Number(params.latitude.toFixed(6));
  }
  if (typeof params.longitude === 'number' && Number.isFinite(params.longitude)) {
    reqData.longitude = Number(params.longitude.toFixed(6));
  }
  if (typeof params.distanceMeters === 'number' && Number.isFinite(params.distanceMeters)) {
    reqData.distanceMeters = Math.max(0, Math.round(params.distanceMeters));
  }

  const notifData: Record<string, unknown> = {
    type: 'correction_request',
    employeeId: params.employee.id,
    employeeName: params.employee.fullName.slice(0, 120),
    employeeCode: params.employee.employeeCode.slice(0, 40),
    summary: `طلب تصحيح ${actionLabel} من ${params.employee.fullName} ليوم ${params.workDate} الساعة ${params.requestedTime}${params.isOfflineSubmission ? ' (أرسل بدون نت)' : ''}`.slice(0, 240),
    relatedId: reqId,
    isRead: false,
    createdBy: params.uid,
    createdAt: serverTimestamp(),
  };
  if (typeof params.distanceMeters === 'number' && Number.isFinite(params.distanceMeters)) {
    notifData.distanceMeters = Math.max(0, Math.round(params.distanceMeters));
  }

  const wb = writeBatch(db);
  wb.set(doc(db, 'organizations', params.orgId, 'correctionRequests', reqId), reqData);
  wb.set(doc(db, 'organizations', params.orgId, 'ownerNotifications', notifId), notifData);

  try {
    await wb.commit();
    void triggerOwnerPushNotification({
      orgId: params.orgId,
      title: 'بصمة تك — طلب تصحيح جديد',
      body: String(notifData.summary || ''),
      tag: `basmah-${notifId}`,
      url: '/',
    });
    return reqId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/correctionRequests/${reqId}`);
  }
}

export async function fetchEmployeeCorrectionRequests(
  orgId: string,
  employeeId: string,
): Promise<CorrectionRequest[]> {
  const path = `organizations/${orgId}/correctionRequests`;
  try {
    const q = query(
      collection(db, path),
      where('employeeId', '==', employeeId),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as CorrectionRequest))
      .sort((a, b) => {
        const aTime = (a.createdAt as { seconds?: number } | undefined)?.seconds || 0;
        const bTime = (b.createdAt as { seconds?: number } | undefined)?.seconds || 0;
        return bTime - aTime;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeOwnerCorrectionRequests(
  orgId: string,
  onData: (items: CorrectionRequest[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = `organizations/${orgId}/correctionRequests`;
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CorrectionRequest)));
    },
    (err) => {
      if (onError) onError(err);
      else console.error('Correction requests listener error:', err);
    },
  );
}

export async function reviewCorrectionRequest(params: {
  orgId: string;
  uid: string;
  userEmail: string;
  request: CorrectionRequest;
  decision: 'approved' | 'rejected';
  ownerNote: string;
  employee?: Employee | null;
  shift?: Shift | null;
}): Promise<void> {
  const reqRef = doc(db, 'organizations', params.orgId, 'correctionRequests', params.request.id);
  const reviewedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const logId = `log_crq_${Date.now().toString(36)}`;
  const actionLabel = params.request.punchType === 'check_in' ? 'حضور' : 'انصراف';

  const wb = writeBatch(db);
  wb.update(reqRef, {
    status: params.decision,
    ownerNote: params.ownerNote.trim().slice(0, 300),
    reviewedBy: params.userEmail.slice(0, 180),
    reviewedAt,
    updatedAt: serverTimestamp(),
  });

  if (params.decision === 'approved') {
    const localDateTime = `${params.request.workDate} ${params.request.requestedTime}:00`;
    const punchId = `pcorr_${sanitizeId(params.request.employeeCode)}_${localDateTime.replace(/[^0-9]/g, '')}`;
    const punchPayload: Record<string, unknown> = {
      employeeId: params.request.employeeId,
      employeeCode: params.request.employeeCode,
      deviceUserId: params.employee?.deviceUserId || '',
      localDateTime,
      localDate: params.request.workDate,
      punchTime: `${params.request.requestedTime}:00`,
      punchType: params.request.punchType,
      source: 'correction',
      deviceSerial: '',
      importBatchId: '',
      note: `موافقة على طلب تصحيح: ${params.request.reason}`.slice(0, 250),
      createdBy: params.uid,
      createdAt: serverTimestamp(),
    };
    if (typeof params.request.latitude === 'number') punchPayload.latitude = params.request.latitude;
    if (typeof params.request.longitude === 'number') punchPayload.longitude = params.request.longitude;
    if (typeof params.request.distanceMeters === 'number') {
      punchPayload.distanceMeters = Math.max(0, Math.round(params.request.distanceMeters));
    }
    wb.set(doc(db, 'organizations', params.orgId, 'attendancePunches', punchId), punchPayload);
  }

  wb.set(doc(db, 'organizations', params.orgId, 'auditLogs', logId), {
    action: params.decision === 'approved' ? 'correction_approved' : 'correction_rejected',
    entityType: 'correctionRequest',
    entityId: params.request.id,
    summary: `${params.decision === 'approved' ? 'الموافقة على' : 'رفض'} طلب تصحيح ${actionLabel} للموظف ${params.request.employeeName} (${params.request.workDate} ${params.request.requestedTime})`.slice(0, 240),
    reason: (params.ownerNote.trim() || params.request.reason).slice(0, 300),
    performedBy: params.uid,
    performedByEmail: params.userEmail.slice(0, 180),
    createdAt: serverTimestamp(),
  });

  try {
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/correctionRequests/${params.request.id}`);
  }

  // Recalculate daily attendance record on approval
  if (params.decision === 'approved' && params.employee && params.shift) {
    const localDateTime = `${params.request.workDate} ${params.request.requestedTime}:00`;
    const workDate = resolvePunchWorkDate(params.shift, localDateTime);
    const allPunches = await fetchOrgPunchesByDateRange(
      params.orgId,
      addDays(workDate, -1),
      addDays(workDate, 1),
    );
    const empPunches = allPunches.filter((p) => p.employeeId === params.employee!.id);
    const computed = computeDailyAttendance(params.shift, workDate, empPunches);
    const recId = makeRecordDocId(params.employee.id, workDate);
    const recRef = doc(db, 'organizations', params.orgId, 'attendanceRecords', recId);
    const existingSnap = await getDoc(recRef);

    const recPayload: Record<string, unknown> = {
      employeeId: params.employee.id,
      employeeName: params.employee.fullName,
      employeeCode: params.employee.employeeCode,
      departmentId: params.employee.departmentId || '',
      shiftId: params.shift.id,
      shiftName: params.shift.name,
      workDate,
      isOvernight: computed.isOvernight,
      period1In: computed.period1In,
      period1Out: computed.period1Out,
      period2In: computed.period2In,
      period2Out: computed.period2Out,
      scheduledMinutes: computed.scheduledMinutes,
      workedMinutes: computed.workedMinutes,
      lateMinutes: computed.lateMinutes,
      earlyLeaveMinutes: computed.earlyLeaveMinutes,
      overtimeMinutes: computed.overtimeMinutes,
      status: 'corrected',
      isCorrected: true,
      correctionReason: `طلب موظف مقبول: ${params.request.reason}`.slice(0, 300),
      correctedBy: params.userEmail.slice(0, 180),
      updatedAt: serverTimestamp(),
    };

    try {
      if (existingSnap.exists()) {
        await updateDoc(recRef, recPayload);
      } else {
        await setDoc(recRef, { ...recPayload, createdAt: serverTimestamp() });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/attendanceRecords/${recId}`);
    }
  }
}

export function subscribeOwnerNotifications(
  orgId: string,
  onData: (items: OwnerNotification[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = `organizations/${orgId}/ownerNotifications`;
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(25));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() } as OwnerNotification)));
    },
    (err) => {
      if (onError) onError(err);
      else console.error('Owner notifications listener error:', err);
    },
  );
}

export async function markNotificationRead(orgId: string, notifId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'organizations', orgId, 'ownerNotifications', notifId), {
      isRead: true,
    });
  } catch {
    // Non-critical UI state update
  }
}

export async function markAllNotificationsRead(orgId: string, unreadIds: string[]): Promise<void> {
  if (unreadIds.length === 0) return;
  const wb = writeBatch(db);
  for (const id of unreadIds.slice(0, 100)) {
    wb.update(doc(db, 'organizations', orgId, 'ownerNotifications', id), { isRead: true });
  }
  try {
    await wb.commit();
  } catch {
    // Non-critical UI state update
  }
}

export async function recordAdminLoginEvent(params: {
  uid: string;
  email: string;
  displayName: string;
  method: AdminLoginMethod;
  status: AdminLoginStatus;
  path: string;
}): Promise<void> {
  const email = params.email.trim();
  if (!params.uid || email.length < 3) return;
  const logId = `adm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const rawUa = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const userAgentSummary = rawUa ? rawUa.replace(/\s+/g, ' ').trim().slice(0, 180) : undefined;
  const safePath = (params.path || '/admin').trim().slice(0, 120) || '/admin';
  const safeDisplayName = (params.displayName || email.split('@')[0] || 'Admin').trim().slice(0, 120);

  const payload: Record<string, unknown> = {
    uid: params.uid,
    email: email.slice(0, 180),
    displayName: safeDisplayName,
    method: params.method,
    status: params.status,
    path: safePath,
    createdAt: serverTimestamp(),
  };
  if (userAgentSummary) {
    payload.userAgentSummary = userAgentSummary;
  }

  try {
    await setDoc(doc(db, 'adminLoginLogs', logId), payload);
  } catch {
    // Best-effort audit write: never block administrator sign-in if logging fails
  }
}

export async function fetchAdminLoginLogs(maxRows = 50): Promise<AdminLoginLog[]> {
  const safeLimit = Math.min(Math.max(1, maxRows), 100);
  const path = 'adminLoginLogs';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(safeLimit));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as AdminLoginLog));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}


