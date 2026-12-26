/**
 * Security rules specification checklist matching security_spec.md Dirty Dozen.
 * Run against the Firebase Emulator Suite (`@firebase/rules-unit-testing`) when testing locally.
 */
export const dirtyDozenCases = [
  { id: 1, name: 'Cross-tenant read denied', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Self-role escalation in members denied', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Org owner subscription plan bypass denied', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Unverified platform admin spoof denied', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow field injection on department denied', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'ID poisoning on shift document denied', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Client-forged createdAt timestamp denied', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Audit log update or delete denied', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Attendance punch createdBy spoofing denied', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Blanket read on userProfiles denied', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Value poisoning on employee fullName denied', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Unbounded workDays array on shift denied', expected: 'PERMISSION_DENIED' },
] as const;
