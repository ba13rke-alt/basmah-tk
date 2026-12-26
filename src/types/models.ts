import { z } from 'zod';

export type UserRole = 'owner' | 'hr_admin' | 'viewer' | 'employee' | 'none';
export type OrgMemberRole = 'owner' | 'hr_admin' | 'viewer' | 'employee';
export type SubscriptionStatus = 'pending' | 'trial' | 'active' | 'expired' | 'suspended';
export type ShiftMode = 'single' | 'split';
export type AttendanceStatus = 'present' | 'late' | 'absent' | 'incomplete' | 'off_day' | 'corrected';
export type PunchType = 'check_in' | 'check_out' | 'auto';
export type PunchSource = 'zkteco_import' | 'manual' | 'correction' | 'mobile_gps';
export type CorrectionRequestStatus = 'pending' | 'approved' | 'rejected';
export type OwnerNotificationType = 'check_in' | 'check_out' | 'correction_request';
export type AdminLoginMethod = 'google' | 'email_password';
export type AdminLoginStatus = 'success' | 'unauthorized_attempt';
export type DeviceProtocol = 'file_import_only' | 'zkteco_push_adms' | 'zkteco_tcp_bridge';
export type DeviceIntegrationStatus = 'file_import_only' | 'pending_hardware_test' | 'agent_required';

export const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const PLATFORM_ADMIN_EMAIL = 'ba10rke@gmail.com';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  organizationId?: string;
  role: UserRole;
  notificationsEnabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Plan {
  id: string;
  name: string;
  code: string;
  priceMonthly: number;
  currency: string;
  maxEmployees: number;
  maxDevices: number;
  durationDays: number;
  description?: string;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const UNLIMITED_EMPLOYEES = 100000;
export const UNLIMITED_DEVICES = 5000;

export function formatEmployeeLimit(max: number): string {
  return max >= UNLIMITED_EMPLOYEES ? 'بدون حد' : `${max}`;
}

export function formatDeviceLimit(max: number): string {
  return max >= UNLIMITED_DEVICES ? 'بدون حد' : `${max}`;
}

export const OFFICIAL_PLANS: Plan[] = [
  {
    id: 'plan_basic',
    name: 'الباقة الأساسية',
    code: 'BASIC',
    priceMonthly: 125,
    currency: 'SAR',
    maxEmployees: 4,
    maxDevices: 2,
    durationDays: 30,
    description: 'أقل من 5 موظفين',
    isActive: true,
  },
  {
    id: 'plan_secondary',
    name: 'الباقة الثانوية',
    code: 'SECONDARY',
    priceMonthly: 250,
    currency: 'SAR',
    maxEmployees: 25,
    maxDevices: 5,
    durationDays: 30,
    description: 'إلى حد 25 موظفًا',
    isActive: true,
  },
  {
    id: 'plan_platinum',
    name: 'الباقة البلاتينية',
    code: 'PLATINUM',
    priceMonthly: 550,
    currency: 'SAR',
    maxEmployees: UNLIMITED_EMPLOYEES,
    maxDevices: UNLIMITED_DEVICES,
    durationDays: 30,
    description: 'عدد موظفين بدون حد',
    isActive: true,
  },
];

export interface Organization {
  id: string;
  name: string;
  code: string;
  industry?: string;
  timezone: string;
  ownerId: string;
  ownerEmail: string;
  contactPhone?: string;
  planId: string;
  planName: string;
  maxEmployees: number;
  maxDevices: number;
  subscriptionStatus: SubscriptionStatus;
  subscriptionEndsAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Department {
  id: string;
  name: string;
  code: string;
  managerName?: string;
  description?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Shift {
  id: string;
  name: string;
  mode: ShiftMode;
  period1Start: string;
  period1End: string;
  period2Start?: string;
  period2End?: string;
  crossesMidnight: boolean;
  graceMinutes: number;
  earlyLeaveToleranceMinutes: number;
  overtimeAfterMinutes: number;
  deductGraceFromLate: boolean;
  dedupeMinutes: number;
  workDays: number[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Employee {
  id: string;
  employeeCode: string;
  deviceUserId?: string;
  fullName: string;
  departmentId: string;
  shiftId: string;
  geofenceId?: string;
  jobTitle?: string;
  phone?: string;
  email?: string;
  hireDate?: string;
  status: 'active' | 'inactive';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgMember {
  userId: string;
  email: string;
  displayName: string;
  role: OrgMemberRole;
  status: 'active' | 'revoked';
  employeeId?: string;
  employeeCode?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgCodeEntry {
  orgId: string;
  orgName: string;
  code: string;
  updatedAt?: unknown;
}

export interface EmployeeInvite {
  id?: string;
  orgId: string;
  employeeId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  status: 'active' | 'revoked';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GeofenceLocation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  addressNote?: string;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CorrectionRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  workDate: string;
  requestedTime: string;
  punchType: 'check_in' | 'check_out';
  reason: string;
  isOfflineSubmission: boolean;
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
  status: CorrectionRequestStatus;
  ownerNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OwnerNotification {
  id: string;
  type: OwnerNotificationType;
  employeeId: string;
  employeeName: string;
  employeeCode?: string;
  summary: string;
  distanceMeters?: number;
  relatedId?: string;
  isRead: boolean;
  createdBy: string;
  createdAt?: unknown;
}

export interface AttendancePunch {
  id: string;
  employeeId: string;
  employeeCode: string;
  deviceUserId?: string;
  localDateTime: string;
  localDate: string;
  punchTime: string;
  punchType: PunchType;
  source: PunchSource;
  deviceSerial?: string;
  importBatchId?: string;
  note?: string;
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
  geofenceName?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  departmentId: string;
  shiftId: string;
  shiftName?: string;
  workDate: string;
  isOvernight: boolean;
  period1In?: string;
  period1Out?: string;
  period2In?: string;
  period2Out?: string;
  scheduledMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  status: AttendanceStatus;
  isCorrected: boolean;
  correctionReason?: string;
  correctedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Device {
  id: string;
  name: string;
  brand?: string;
  model: string;
  serialNumber: string;
  ipAddress?: string;
  port?: number;
  location?: string;
  protocol: DeviceProtocol;
  integrationStatus: DeviceIntegrationStatus;
  lastSyncAt?: string;
  lastSyncSource?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ImportBatch {
  id: string;
  fileName: string;
  totalRows: number;
  newCount: number;
  duplicateCount: number;
  unmatchedCount: number;
  errorCount: number;
  deviceSerial?: string;
  importedBy: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  reason?: string;
  performedBy: string;
  performedByEmail?: string;
  createdAt?: unknown;
}

// Validation schemas synced verbatim with firebase-blueprint.json and firestore.rules
export const orgSchema = z.object({
  name: z.string().trim().min(2, 'اسم المؤسسة يجب أن يكون حرفين على الأقل').max(140),
  code: z.string().trim().min(2, 'رمز المؤسسة قصير جدًا').max(40).regex(ID_REGEX, 'استخدم أحرفًا إنجليزية وأرقامًا وشرطة فقط'),
  contactPhone: z.string().trim().max(30).optional().default(''),
  industry: z.string().trim().max(80).optional().default(''),
  timezone: z.string().trim().min(2).max(64).default('Asia/Riyadh'),
});

export const departmentSchema = z.object({
  name: z.string().trim().min(2, 'اسم القسم مطلوب (حرفان على الأقل)').max(100),
  code: z.string().trim().min(1, 'رمز القسم مطلوب').max(32).regex(ID_REGEX, 'رمز القسم يقبل أحرفًا إنجليزية وأرقامًا فقط'),
  managerName: z.string().trim().max(100).optional().default(''),
  description: z.string().trim().max(300).optional().default(''),
});

export const shiftSchema = z.object({
  name: z.string().trim().min(2, 'اسم الجدول مطلوب').max(100),
  mode: z.enum(['single', 'split']),
  period1Start: z.string().regex(TIME_HHMM_REGEX, 'صيغة الوقت HH:MM غير صحيحة'),
  period1End: z.string().regex(TIME_HHMM_REGEX, 'صيغة الوقت HH:MM غير صحيحة'),
  period2Start: z.string().optional().default(''),
  period2End: z.string().optional().default(''),
  graceMinutes: z.number().int().min(0).max(180),
  earlyLeaveToleranceMinutes: z.number().int().min(0).max(180),
  overtimeAfterMinutes: z.number().int().min(0).max(240),
  deductGraceFromLate: z.boolean(),
  dedupeMinutes: z.number().int().min(0).max(30),
  workDays: z.array(z.number().int().min(0).max(6)).min(1, 'اختر يوم عمل واحدًا على الأقل').max(7),
});

export const employeeSchema = z.object({
  employeeCode: z.string().trim().min(1, 'الرقم الوظيفي مطلوب').max(40).regex(ID_REGEX, 'الرقم الوظيفي يقبل أحرفًا إنجليزية وأرقامًا فقط'),
  deviceUserId: z.string().trim().max(40).optional().default(''),
  fullName: z.string().trim().min(2, 'اسم الموظف مطلوب').max(120),
  departmentId: z.string().max(128).default(''),
  shiftId: z.string().max(128).default(''),
  geofenceId: z.string().max(128).optional().default(''),
  jobTitle: z.string().trim().max(100).optional().default(''),
  phone: z.string().trim().max(30).optional().default(''),
  email: z.string().trim().max(180).optional().default(''),
  hireDate: z.string().trim().max(20).optional().default(''),
  status: z.enum(['active', 'inactive']).default('active'),
});

export const deviceSchema = z.object({
  name: z.string().trim().min(2, 'اسم الجهاز مطلوب').max(100),
  brand: z.string().trim().max(60).optional().default('ZKTeco'),
  model: z.string().trim().min(1, 'الموديل مطلوب').max(80),
  serialNumber: z.string().trim().min(1, 'الرقم التسلسلي مطلوب').max(80).regex(ID_REGEX, 'الرقم التسلسلي يقبل أحرفًا إنجليزية وأرقامًا فقط'),
  ipAddress: z.string().trim().max(80).optional().default(''),
  port: z.number().int().min(1).max(65535).optional().default(4370),
  location: z.string().trim().max(120).optional().default(''),
  protocol: z.enum(['file_import_only', 'zkteco_push_adms', 'zkteco_tcp_bridge']),
  notes: z.string().trim().max(300).optional().default(''),
});

export const planSchema = z.object({
  name: z.string().trim().min(2, 'اسم الباقة مطلوب').max(80),
  code: z.string().trim().min(2, 'رمز الباقة مطلوب').max(40).regex(ID_REGEX, 'رمز الباقة يقبل أحرفًا إنجليزية وأرقامًا فقط'),
  priceMonthly: z.number().min(0).max(1000000),
  currency: z.string().trim().min(2).max(10).default('SAR'),
  maxEmployees: z.number().int().min(1).max(100000),
  maxDevices: z.number().int().min(1).max(5000),
  durationDays: z.number().int().min(1).max(3650),
  description: z.string().trim().max(300).optional().default(''),
  isActive: z.boolean().default(true),
});

export const geofenceSchema = z.object({
  name: z.string().trim().min(2, 'اسم الموقع أو الفرع مطلوب').max(100),
  latitude: z.number().min(-90, 'خط العرض غير صحيح').max(90, 'خط العرض غير صحيح'),
  longitude: z.number().min(-180, 'خط الطول غير صحيح').max(180, 'خط الطول غير صحيح'),
  radiusMeters: z.number().int().min(20, 'أقل نطاق مسموح 20 متر').max(5000, 'أقصى نطاق مسموح 5000 متر'),
  addressNote: z.string().trim().max(200).optional().default(''),
  isActive: z.boolean().default(true),
});

export const correctionRequestSchema = z.object({
  workDate: z.string().regex(DATE_REGEX, 'تاريخ اليوم غير صحيح'),
  requestedTime: z.string().regex(TIME_HHMM_REGEX, 'الوقت المطلوب يجب أن يكون بصيغة HH:MM'),
  punchType: z.enum(['check_in', 'check_out']),
  reason: z.string().trim().min(4, 'اكتب سبب الطلب باختصار (4 أحرف على الأقل)').max(300),
});

export function sanitizeId(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 100);
}

export interface AdminLoginLog {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  method: AdminLoginMethod;
  status: AdminLoginStatus;
  path: string;
  userAgentSummary?: string;
  createdAt?: unknown;
}

export function sanitizeEmailKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 120);
}

