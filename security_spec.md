# Basmah Tech Security Specification (Phase 0)

## 1. Data Invariants
1. Every tenant record (`departments`, `shifts`, `employees`, `attendancePunches`, `attendanceRecords`, `devices`, `importBatches`, `auditLogs`) belongs strictly under `/organizations/{orgId}/...` and requires active membership in `/organizations/{orgId}/members/{request.auth.uid}` (or Platform Admin).
2. Creating an organization requires atomically creating the owner's member record in `/organizations/{orgId}/members/{request.auth.uid}` (enforced via `existsAfter`).
3. Only the verified Platform Admin (`request.auth.token.email == 'ba10rke@gmail.com' && request.auth.token.email_verified == true`) may list all organizations, mutate subscription statuses/plans/expiration dates, or write to `/plans`.
4. Organization owners may update only `name`, `industry`, `timezone`, and `updatedAt` on their own organization document — never `planId`, `subscriptionStatus`, `subscriptionEndsAt`, `maxEmployees`, `maxDevices`, or `ownerId`.
5. Every `create` and `update` must validate exact allowed/required fields (`hasAll` / `hasOnly` / `affectedKeys().hasOnly`), types, numeric bounds, regex IDs, and server timestamps (`request.time`).
6. Audit logs and raw punches prevent unauthorized tampering and require `createdBy == request.auth.uid` on creation.
7. User profiles contain PII (`email`) and are strictly readable only by the owner (`uid == userId`) or Platform Admin.
8. Unverified email tokens (`email_verified != true`) are rejected for all writes and privileged reads.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read**: User A attempts `get` on `/organizations/orgB/employees/emp1` → `PERMISSION_DENIED`.
2. **Self-Role Escalation**: Org owner attempts `update` on `/organizations/orgA/members/{uid}` changing `role` or `status` → `PERMISSION_DENIED`.
3. **Free Plan Bypass**: Org owner attempts `update` on `/organizations/orgA` setting `subscriptionStatus: "active"`, `maxEmployees: 99999` → `PERMISSION_DENIED`.
4. **Unverified Admin Spoof**: Token has `email: "ba10rke@gmail.com"` with `email_verified: false` attempting `list` on `/organizations` → `PERMISSION_DENIED`.
5. **Shadow Field Injection**: Creating a department with extra field `{ "isVerified": true }` → `PERMISSION_DENIED`.
6. **ID Poisoning**: Creating a shift with a 500-character ID or spaces/symbols → `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Creating an attendance punch with client-chosen `createdAt` in 2020 instead of `request.time` → `PERMISSION_DENIED`.
8. **Audit Log Tampering**: Updating or deleting an existing `/auditLogs/{logId}` document → `PERMISSION_DENIED`.
9. **Punch Author Spoofing**: Creating an attendance punch with `createdBy: "someone-else"` → `PERMISSION_DENIED`.
10. **PII Blanket Read**: Non-owner user attempts `get` or `list` on `/userProfiles` → `PERMISSION_DENIED`.
11. **Value Poisoning on Update**: Updating `employee.fullName` with a boolean `true` or 1000-character string → `PERMISSION_DENIED`.
12. **Unbounded WorkDays Array**: Creating a shift with `workDays` containing 100 elements or non-integer values → `PERMISSION_DENIED`.
