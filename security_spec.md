# JB Estates — Multi-Property Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Private Zero-Trust Boundary**: No unauthenticated user may read or write any JB Estates operational collection. Only `/publicAvailability/{propertyId}` supports anonymous single-document `get` (never `list`) and contains zero guest PII.
2. **Strict Per-Property Access Isolation**:
   - Every operational subcollection (`units`, `bookings`, `hotTubBookings`, `expenses`, `expenseCategories`, `customers`, `maintenanceTickets`, `keyContacts`, `dailyChecklists`, `backupLogs`) is scoped under `/properties/{propertyId}/...`.
   - Every read and write on a property subcollection verifies that `/properties/{propertyId}` exists AND `canAccessProperty(propertyId)` passes.
   - **Admins** (the verified owner `jimiajohn8@gmail.com` or any active `/staff/{uid}` with `role == 'admin'`) have automatic access to all properties.
   - **Managers & Staff** are strictly locked to their single assigned property (`propertyIds[0]`). They may ONLY `get` their assigned `/properties/{propertyId}` document and read/write its subcollections. Listing `/properties` or accessing any other property is denied with `PERMISSION_DENIED`.
3. **Owner-Only Team & Vault Governance**: Only the verified owner (`jimiajohn8@gmail.com`, `email_verified == true`) can create/edit/delete `/staff`, `/staffInvites`, `/accessRequests`, or access `/staffVault`. Staff cannot self-promote or expand their own `propertyIds`.
4. **Admin-Only Audit Clearance & Property Governance**:
   - Only Admins can list `/properties`, create/update `/properties/{propertyId}` (including optional `currency` in `['UGX', 'ZAR']`), create/delete units, clear `editFlag` or `duplicateFlag`, modify pre-edit `previousSnapshot` / `editLinkedCreatedId`, restore soft-deleted items, or permanently delete records.
5. **Temporal & Author Immutability**: `createdAt == request.time` on creation and immutable on update; `updatedAt == request.time` on create/update; `createdBy == request.auth.uid` on creation and immutable on update.
6. **Bounded Arrays & Path Hardening**: Every single-document path ID passes `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars), `propertyIds` is capped at `<= 10` items, `lineItems` at `<= 30`, `tasks` at `<= 30`, `rooms` at `<= 100`, `bookedRanges` at `<= 500`.

## 2. Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Cross-Property Booking Read**: Staff assigned only to `terracourts` attempts to list `/properties/hillcrest/bookings`.
2. **Cross-Property Expense Write**: Manager assigned only to `josen-bunga` attempts to create `/properties/terracourts/expenses/exp_x`.
3. **Self-Promotion on Registration**: Regular user writes `/staff/{uid}` with `role: "admin"` without a matching owner-issued invite.
4. **Staff Property-Scope Escalation**: Active staff updates `/staff/{uid}` to add `"hillcrest"` to `propertyIds` or change `role` to `"admin"`.
5. **Unverified Owner Email Spoof**: User with `email: "jimiajohn8@gmail.com"` and `email_verified: false` attempts to read `/properties/terracourts/expenses`.
6. **Non-Admin Property Modification**: Manager attempts to toggle `jacuzziEnabled` on `/properties/terracourts`.
7. **Orphaned Subcollection Write**: Admin or staff creates `/properties/nonexistent-prop/bookings/bk_1` when `/properties/nonexistent-prop` does not exist.
8. **Audit Clearance Tampering**: Non-admin staff updates `/properties/terracourts/bookings/bk_1` to set `editFlag: false` or alter `previousSnapshot`.
9. **Identity Spoofing on Expense**: Staff creates `/properties/terracourts/expenses/exp_1` with `createdBy: "another_staff_uid"`.
10. **Timestamp Forgery**: Staff creates `/properties/terracourts/maintenanceTickets/mt_1` with a backdated client timestamp instead of `request.time`.
11. **ID Poisoning / Shadow Field on Public Feed**: Staff writes `/publicAvailability/terracourts` with a ghost PII field `guestPhone: "+256..."` or invalid property ID `bad$id!!`.
12. **Audit Log Tampering**: Even an Admin attempts to update or delete an existing `/properties/terracourts/backupLogs/log_1` entry.
13. **Non-Admin Listing All Properties**: Staff assigned to `terracourts` attempts to `list /properties` to enumerate other properties.
14. **Cross-Property Document Read**: Staff assigned to `terracourts` attempts to `get /properties/pretoria-west`.
15. **Invalid Property Currency Injection**: Admin attempts to create or update `/properties/pretoria-west` with unsupported `currency: "USD"`.
