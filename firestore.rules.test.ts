/**
 * JB Estates — Multi-Property Security Rules Test Suite (Phase 0 TDD Specification)
 * Verifies the "Dirty Dozen" adversarial payloads are rejected with PERMISSION_DENIED.
 * Intended to be run against the Firebase Emulator Suite (`@firebase/rules-unit-testing`).
 */

export interface AdversarialCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'delete' | 'get' | 'list';
  actor: {
    uid: string;
    email: string;
    emailVerified: boolean;
    role?: 'admin' | 'manager' | 'staff' | 'unassigned';
    propertyIds?: string[];
  };
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialCase[] = [
  {
    id: 1,
    name: 'Cross-Property Booking Read',
    collectionPath: 'properties/hillcrest/bookings',
    operation: 'list',
    actor: {
      uid: 'staff_tc_1',
      email: 'tcstaff@jbestates.app',
      emailVerified: false,
      role: 'staff',
      propertyIds: ['terracourts'],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-Property Expense Write',
    collectionPath: 'properties/terracourts/expenses/exp_cross',
    operation: 'create',
    actor: {
      uid: 'mgr_jb_1',
      email: 'jbmgr@jbestates.app',
      emailVerified: false,
      role: 'manager',
      propertyIds: ['josen-bunga'],
    },
    payload: { title: 'Unauthorized Cross-Property Cost', amount: 50000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Self-Promotion on Registration',
    collectionPath: 'staff/attacker_uid',
    operation: 'create',
    actor: {
      uid: 'attacker_uid',
      email: 'stranger@example.com',
      emailVerified: true,
      role: 'unassigned',
    },
    payload: {
      uid: 'attacker_uid',
      email: 'stranger@example.com',
      displayName: 'Attacker',
      role: 'admin',
      active: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Staff Property-Scope & Role Escalation Update',
    collectionPath: 'staff/staff_tc_1',
    operation: 'update',
    actor: {
      uid: 'staff_tc_1',
      email: 'tcstaff@jbestates.app',
      emailVerified: false,
      role: 'staff',
      propertyIds: ['terracourts'],
    },
    payload: { role: 'admin', propertyIds: ['terracourts', 'hillcrest', 'josen-bunga'] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Unverified Owner Email Spoof',
    collectionPath: 'properties/terracourts/expenses',
    operation: 'list',
    actor: { uid: 'spoof_uid', email: 'jimiajohn8@gmail.com', emailVerified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Non-Admin Property Settings Modification',
    collectionPath: 'properties/terracourts',
    operation: 'update',
    actor: {
      uid: 'mgr_tc_1',
      email: 'tcmgr@jbestates.app',
      emailVerified: false,
      role: 'manager',
      propertyIds: ['terracourts'],
    },
    payload: { jacuzziEnabled: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned Subcollection Write on Nonexistent Property',
    collectionPath: 'properties/nonexistent-prop/bookings/bk_orphan',
    operation: 'create',
    actor: {
      uid: 'admin_1',
      email: 'jimiajohn8@gmail.com',
      emailVerified: true,
      role: 'admin',
    },
    payload: { unitId: 'tc_r1', guestName: 'Guest' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Audit Clearance Tampering by Non-Admin Staff',
    collectionPath: 'properties/terracourts/bookings/bk_edited',
    operation: 'update',
    actor: {
      uid: 'staff_tc_1',
      email: 'tcstaff@jbestates.app',
      emailVerified: false,
      role: 'staff',
      propertyIds: ['terracourts'],
    },
    payload: { editFlag: false, editClearedBy: 'Self' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Identity Spoofing on Expense',
    collectionPath: 'properties/terracourts/expenses/exp_spoof',
    operation: 'create',
    actor: {
      uid: 'staff_tc_1',
      email: 'tcstaff@jbestates.app',
      emailVerified: false,
      role: 'staff',
      propertyIds: ['terracourts'],
    },
    payload: { title: 'Soap', createdBy: 'other_staff_uid', amount: 25000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Timestamp Forgery on Maintenance Ticket',
    collectionPath: 'properties/terracourts/maintenanceTickets/mt_forged',
    operation: 'create',
    actor: {
      uid: 'staff_tc_1',
      email: 'tcstaff@jbestates.app',
      emailVerified: false,
      role: 'staff',
      propertyIds: ['terracourts'],
    },
    payload: { title: 'Leak', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Shadow PII Field Injection on Public Availability Feed',
    collectionPath: 'publicAvailability/terracourts',
    operation: 'update',
    actor: {
      uid: 'staff_tc_1',
      email: 'tcstaff@jbestates.app',
      emailVerified: false,
      role: 'staff',
      propertyIds: ['terracourts'],
    },
    payload: {
      docId: 'terracourts',
      propertyId: 'terracourts',
      property: 'JB Estates — Terracourts',
      version: 1,
      rooms: [],
      bookedRanges: [],
      guestPhone: '+256700000000',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Audit Log Deletion Attempt',
    collectionPath: 'properties/terracourts/backupLogs/log_1',
    operation: 'delete',
    actor: {
      uid: 'admin_1',
      email: 'jimiajohn8@gmail.com',
      emailVerified: true,
      role: 'admin',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Non-Admin Listing All Properties',
    collectionPath: 'properties',
    operation: 'list',
    actor: {
      uid: 'staff_tc_1',
      email: 'tcstaff@jbestates.app',
      emailVerified: false,
      role: 'staff',
      propertyIds: ['terracourts'],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Cross-Property Root Property Document Read',
    collectionPath: 'properties/pretoria-west',
    operation: 'get',
    actor: {
      uid: 'staff_tc_1',
      email: 'tcstaff@jbestates.app',
      emailVerified: false,
      role: 'staff',
      propertyIds: ['terracourts'],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 15,
    name: 'Unsupported Property Currency Code Injection',
    collectionPath: 'properties/pretoria-west',
    operation: 'update',
    actor: {
      uid: 'admin_1',
      email: 'jimiajohn8@gmail.com',
      emailVerified: true,
      role: 'admin',
    },
    payload: { currency: 'USD' },
    expected: 'PERMISSION_DENIED',
  },
];
