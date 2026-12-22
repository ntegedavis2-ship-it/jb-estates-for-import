import { updateProfile } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  ApartmentUnit,
  BackupLog,
  BLUEPRINT_LIMITS,
  Booking,
  clampNum,
  clampStr,
  CurrencyCode,
  Customer,
  Expense,
  ExpenseLineItem,
  HotTubBooking,
  ISO_DATE_PATTERN,
  KeyContact,
  MaintenanceTicket,
  slugifyExpenseCategory,
  StaffInvite,
  StaffPermissions,
  StaffRole,
  STARTER_PROPERTIES,
} from '../types/visma';

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('You must be signed in to perform this action.');
  return uid;
}

function requirePropertyId(propertyId: string): string {
  const clean = (propertyId || '').trim();
  if (!clean) throw new Error('Please select a property first.');
  return clean;
}

function propCol(propertyId: string, subcollection: string) {
  return collection(db, 'properties', requirePropertyId(propertyId), subcollection);
}

function propDoc(propertyId: string, subcollection: string, docId: string) {
  return doc(db, 'properties', requirePropertyId(propertyId), subcollection, docId);
}

function propPath(propertyId: string, subcollection: string, docId?: string): string {
  return docId
    ? `properties/${propertyId}/${subcollection}/${docId}`
    : `properties/${propertyId}/${subcollection}`;
}

function sanitizePropertyIds(role: StaffRole, propertyIds?: string[]): string[] {
  if (role === 'admin') return [];
  if (!Array.isArray(propertyIds)) return [];
  const unique = Array.from(
    new Set(
      propertyIds
        .map((id) => clampStr(String(id || ''), BLUEPRINT_LIMITS.propertySlugMax))
        .filter(Boolean),
    ),
  );
  // Staff & Managers are strictly assigned to a single property; only Admins see across properties.
  return unique.slice(0, 1);
}

export interface EditAuditMeta {
  editedBy: string;
  summary: string;
  linkedCreatedId?: string;
}

export type AuditableCollection =
  | 'bookings'
  | 'expenses'
  | 'hotTubBookings'
  | 'customers'
  | 'maintenanceTickets'
  | 'keyContacts';

export type DuplicateCheckCollection = 'bookings' | 'expenses' | 'hotTubBookings';

const AUDITABLE_SNAPSHOT_FIELDS: Record<AuditableCollection, string[]> = {
  bookings: [
    'unitId',
    'unitName',
    'customerId',
    'guestName',
    'guestEmail',
    'guestPhone',
    'checkIn',
    'checkOut',
    'nights',
    'guestCount',
    'totalAmount',
    'amountPaid',
    'paymentMethod',
    'paymentStatus',
    'status',
    'loggedBy',
    'notes',
    'transferredToUnitName',
    'transferredToBookingId',
    'transferredFromUnitName',
    'transferredFromBookingId',
    'saleDate',
    'extendedFromBookingId',
    'extendedToBookingId',
  ],
  hotTubBookings: [
    'date',
    'startTime',
    'endTime',
    'unitId',
    'unitName',
    'guestName',
    'guestCount',
    'fee',
    'paymentMethod',
    'paymentStatus',
    'status',
    'sanitized',
    'notes',
  ],
  expenses: [
    'title',
    'category',
    'amount',
    'date',
    'paymentMethod',
    'paymentStatus',
    'vendor',
    'lineItems',
    'repairDuration',
    'maintenanceTicketId',
    'loggedBy',
    'notes',
  ],
  customers: [
    'fullName',
    'email',
    'phone',
    'idNumber',
    'address',
    'preferences',
    'vip',
    'notes',
  ],
  maintenanceTickets: [
    'title',
    'location',
    'priority',
    'status',
    'assignedContact',
    'estimatedCost',
    'notes',
  ],
  keyContacts: [
    'name',
    'company',
    'trade',
    'phone',
    'email',
    'isEmergency',
    'notes',
  ],
};

const NULLABLE_SNAPSHOT_FIELDS = new Set<string>([
  'transferredToUnitName',
  'transferredToBookingId',
  'transferredFromUnitName',
  'transferredFromBookingId',
  'saleDate',
  'extendedFromBookingId',
  'extendedToBookingId',
  'lineItems',
  'repairDuration',
  'maintenanceTicketId',
]);

async function prepareEditAudit(
  propertyId: string,
  collectionName: AuditableCollection,
  recordId: string,
  payload: Record<string, unknown>,
  auditEdit?: EditAuditMeta,
) {
  if (!auditEdit || !auditEdit.summary.trim()) return;
  const uid = requireUid();
  const snap = await getDoc(propDoc(propertyId, collectionName, recordId));
  if (snap.exists()) {
    const existingData = snap.data() as Record<string, unknown>;
    const hasExistingSnapshot =
      existingData.editFlag === true &&
      existingData.previousSnapshot !== null &&
      typeof existingData.previousSnapshot === 'object';
    if (!hasExistingSnapshot) {
      const snapshot: Record<string, unknown> = {};
      for (const field of AUDITABLE_SNAPSHOT_FIELDS[collectionName]) {
        if (existingData[field] !== undefined) {
          snapshot[field] = existingData[field];
        } else if (NULLABLE_SNAPSHOT_FIELDS.has(field)) {
          snapshot[field] = null;
        }
      }
      payload.previousSnapshot = snapshot;
    }
    const hasExistingLinked =
      existingData.editFlag === true &&
      typeof existingData.editLinkedCreatedId === 'string' &&
      existingData.editLinkedCreatedId.length > 0;
    if (auditEdit.linkedCreatedId && !hasExistingLinked) {
      payload.editLinkedCreatedId = clampStr(auditEdit.linkedCreatedId, BLUEPRINT_LIMITS.idMax);
    }
  }
  payload.editFlag = true;
  payload.lastEditedBy = clampStr(auditEdit.editedBy || 'Staff', BLUEPRINT_LIMITS.displayNameMax);
  payload.lastEditedByUid = uid;
  payload.lastEditedAt = serverTimestamp();
  payload.lastEditSummary = clampStr(auditEdit.summary, BLUEPRINT_LIMITS.editSummaryMax);
}

// =========================================================
// PROPERTIES & ONE-CLICK STARTER PORTFOLIO INITIALIZATION
// =========================================================
export async function updatePropertySettings(
  propertyId: string,
  updates: {
    name?: string;
    currency?: CurrencyCode;
    jacuzziEnabled?: boolean;
    active?: boolean;
  },
) {
  requireUid();
  const pid = requirePropertyId(propertyId);
  const path = `properties/${pid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) {
      const clean = clampStr(updates.name, BLUEPRINT_LIMITS.propertyNameMax);
      if (clean) payload.name = clean;
    }
    if (updates.currency === 'UGX' || updates.currency === 'ZAR') {
      payload.currency = updates.currency;
    }
    if (updates.jacuzziEnabled !== undefined) {
      payload.jacuzziEnabled = Boolean(updates.jacuzziEnabled);
    }
    if (updates.active !== undefined) {
      payload.active = Boolean(updates.active);
    }
    await updateDoc(doc(db, 'properties', pid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * One-click Admin starter setup: creates all 4 JB Estates properties
 * (Terracourts, Josen Bunga, Hillcrest, Pretoria West) and all 64 exact units idempotently.
 * Existing properties and units are preserved untouched.
 */
export async function initializeStarterPropertiesAndUnits(): Promise<{
  propertiesCreated: number;
  unitsCreated: number;
}> {
  const uid = requireUid();
  let propertiesCreated = 0;
  let unitsCreated = 0;

  try {
    // Step 1: Create any missing property documents first so parent docs exist
    const existingPropsSnap = await getDocs(query(collection(db, 'properties'), limit(50)));
    const existingPropIds = new Set(existingPropsSnap.docs.map((d) => d.id));

    const propBatch = writeBatch(db);
    for (const prop of STARTER_PROPERTIES) {
      if (existingPropIds.has(prop.id)) continue;
      propBatch.set(doc(db, 'properties', prop.id), {
        name: prop.name,
        slug: prop.slug,
        currency: prop.currency,
        jacuzziEnabled: false,
        active: true,
        sortOrder: prop.sortOrder,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      propertiesCreated += 1;
    }
    if (propertiesCreated > 0) {
      await propBatch.commit();
    }

    // Step 2: Create any missing units under each property
    const unitBatch = writeBatch(db);
    for (const prop of STARTER_PROPERTIES) {
      const existingUnitsSnap = await getDocs(
        query(collection(db, 'properties', prop.id, 'units'), limit(100)),
      );
      const existingUnitIds = new Set(existingUnitsSnap.docs.map((d) => d.id));
      const existingCodes = new Set(
        existingUnitsSnap.docs.map((d) => String(d.data().code || '').trim().toUpperCase()),
      );

      for (const u of prop.units) {
        if (existingUnitIds.has(u.id) || existingCodes.has(u.code.toUpperCase())) continue;
        unitBatch.set(doc(db, 'properties', prop.id, 'units', u.id), {
          code: u.code,
          name: u.name,
          unitType: u.unitType,
          floor: u.floor,
          bedrooms: u.bedrooms,
          maxGuests: u.maxGuests,
          nightlyRate: u.nightlyRate,
          status: 'available',
          notes: '',
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        unitsCreated += 1;
      }
    }

    if (unitsCreated > 0) {
      await unitBatch.commit();
    }

    return { propertiesCreated, unitsCreated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'properties');
  }
}

// =========================================================
// UNITS (APARTMENTS & RENTALS)
// =========================================================
export async function createUnit(
  propertyId: string,
  input: {
    name: string;
    code: string;
    unitType: 'serviced' | 'unfurnished';
    floor: number;
    bedrooms: number;
    maxGuests: number;
    nightlyRate: number;
    status: ApartmentUnit['status'];
    notes: string;
  },
) {
  const uid = requireUid();
  const path = propPath(propertyId, 'units');
  try {
    return await addDoc(propCol(propertyId, 'units'), {
      name: clampStr(input.name, BLUEPRINT_LIMITS.unitNameMax) || 'Unit 1',
      code: clampStr(input.code, BLUEPRINT_LIMITS.unitCodeMax) || 'U1',
      unitType: input.unitType,
      floor: clampNum(input.floor, 0, 50),
      bedrooms: clampNum(input.bedrooms, 0, 10),
      maxGuests: clampNum(input.maxGuests, 1, 20),
      nightlyRate: clampNum(input.nightlyRate, 0, 1_000_000_000),
      status: input.status,
      notes: clampStr(input.notes, BLUEPRINT_LIMITS.unitNotesMax),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateUnit(
  propertyId: string,
  unitId: string,
  updates: Partial<
    Pick<
      ApartmentUnit,
      'name' | 'code' | 'unitType' | 'floor' | 'bedrooms' | 'maxGuests' | 'nightlyRate' | 'status' | 'notes'
    >
  >,
) {
  const path = propPath(propertyId, 'units', unitId);
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) payload.name = clampStr(updates.name, BLUEPRINT_LIMITS.unitNameMax);
    if (updates.code !== undefined) payload.code = clampStr(updates.code, BLUEPRINT_LIMITS.unitCodeMax);
    if (updates.unitType !== undefined) payload.unitType = updates.unitType;
    if (updates.floor !== undefined) payload.floor = clampNum(updates.floor, 0, 50);
    if (updates.bedrooms !== undefined) payload.bedrooms = clampNum(updates.bedrooms, 0, 10);
    if (updates.maxGuests !== undefined) payload.maxGuests = clampNum(updates.maxGuests, 1, 20);
    if (updates.nightlyRate !== undefined) payload.nightlyRate = clampNum(updates.nightlyRate, 0, 1_000_000_000);
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, BLUEPRINT_LIMITS.unitNotesMax);
    await updateDoc(propDoc(propertyId, 'units', unitId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUnit(propertyId: string, unitId: string) {
  const path = propPath(propertyId, 'units', unitId);
  try {
    await deleteDoc(propDoc(propertyId, 'units', unitId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================
// RESIDENT / GUEST BOOKINGS
// =========================================================
const VALID_BOOKING_PAYMENT_METHODS: Booking['paymentMethod'][] = [
  'cash',
  'credit_card',
  'bank_transfer',
  'credit_tab',
];
const VALID_BOOKING_PAYMENT_STATUSES: Booking['paymentStatus'][] = [
  'paid',
  'partial',
  'pending_credit',
  'refunded',
];
const VALID_BOOKING_STATUSES: Booking['status'][] = [
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
];

function normalizeBookingPaymentMethod(val: unknown): Booking['paymentMethod'] {
  return VALID_BOOKING_PAYMENT_METHODS.includes(val as Booking['paymentMethod'])
    ? (val as Booking['paymentMethod'])
    : 'cash';
}

function normalizeBookingPaymentStatus(val: unknown): Booking['paymentStatus'] {
  return VALID_BOOKING_PAYMENT_STATUSES.includes(val as Booking['paymentStatus'])
    ? (val as Booking['paymentStatus'])
    : 'pending_credit';
}

function normalizeBookingStatus(val: unknown): Booking['status'] {
  return VALID_BOOKING_STATUSES.includes(val as Booking['status'])
    ? (val as Booking['status'])
    : 'confirmed';
}

export async function createBooking(
  propertyId: string,
  input: Omit<Booking, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>,
) {
  const uid = requireUid();
  const path = propPath(propertyId, 'bookings');
  try {
    return await addDoc(propCol(propertyId, 'bookings'), {
      unitId: clampStr(input.unitId, BLUEPRINT_LIMITS.idMax),
      unitName: clampStr(input.unitName, BLUEPRINT_LIMITS.unitNameMax),
      customerId: clampStr(input.customerId || '', BLUEPRINT_LIMITS.idMax),
      guestName: clampStr(input.guestName, BLUEPRINT_LIMITS.guestNameMax),
      guestEmail: clampStr(input.guestEmail || '', BLUEPRINT_LIMITS.emailMax),
      guestPhone: clampStr(input.guestPhone || '', BLUEPRINT_LIMITS.phoneMax),
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      nights: clampNum(input.nights, 1, 3650),
      guestCount: clampNum(input.guestCount, 1, 20),
      totalAmount: clampNum(input.totalAmount, 0, 10_000_000_000),
      amountPaid: clampNum(input.amountPaid, 0, 10_000_000_000),
      paymentMethod: normalizeBookingPaymentMethod(input.paymentMethod),
      paymentStatus: normalizeBookingPaymentStatus(input.paymentStatus),
      status: normalizeBookingStatus(input.status),
      loggedBy: clampStr(input.loggedBy || '', BLUEPRINT_LIMITS.displayNameMax),
      notes: clampStr(input.notes || '', BLUEPRINT_LIMITS.bookingNotesMax),
      ...(input.transferredToUnitName
        ? { transferredToUnitName: clampStr(input.transferredToUnitName, BLUEPRINT_LIMITS.unitNameMax) }
        : {}),
      ...(input.transferredToBookingId
        ? { transferredToBookingId: clampStr(input.transferredToBookingId, BLUEPRINT_LIMITS.idMax) }
        : {}),
      ...(input.transferredFromUnitName
        ? { transferredFromUnitName: clampStr(input.transferredFromUnitName, BLUEPRINT_LIMITS.unitNameMax) }
        : {}),
      ...(input.transferredFromBookingId
        ? { transferredFromBookingId: clampStr(input.transferredFromBookingId, BLUEPRINT_LIMITS.idMax) }
        : {}),
      ...(input.saleDate && ISO_DATE_PATTERN.test(input.saleDate)
        ? { saleDate: input.saleDate }
        : {}),
      ...(input.extendedFromBookingId
        ? { extendedFromBookingId: clampStr(input.extendedFromBookingId, BLUEPRINT_LIMITS.idMax) }
        : {}),
      ...(input.extendedToBookingId
        ? { extendedToBookingId: clampStr(input.extendedToBookingId, BLUEPRINT_LIMITS.idMax) }
        : {}),
      ...(input.duplicateFlag
        ? {
            duplicateFlag: true,
            duplicateReason: clampStr(input.duplicateReason || 'Possible double entry', 200),
          }
        : {}),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBooking(
  propertyId: string,
  bookingId: string,
  updates: Partial<Omit<Booking, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>,
  auditEdit?: EditAuditMeta,
) {
  const path = propPath(propertyId, 'bookings', bookingId);
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.unitId !== undefined) payload.unitId = clampStr(updates.unitId, BLUEPRINT_LIMITS.idMax);
    if (updates.unitName !== undefined) payload.unitName = clampStr(updates.unitName, BLUEPRINT_LIMITS.unitNameMax);
    if (updates.customerId !== undefined) payload.customerId = clampStr(updates.customerId, BLUEPRINT_LIMITS.idMax);
    if (updates.guestName !== undefined) payload.guestName = clampStr(updates.guestName, BLUEPRINT_LIMITS.guestNameMax);
    if (updates.guestEmail !== undefined) payload.guestEmail = clampStr(updates.guestEmail, BLUEPRINT_LIMITS.emailMax);
    if (updates.guestPhone !== undefined) payload.guestPhone = clampStr(updates.guestPhone, BLUEPRINT_LIMITS.phoneMax);
    if (updates.checkIn !== undefined) payload.checkIn = updates.checkIn;
    if (updates.checkOut !== undefined) payload.checkOut = updates.checkOut;
    if (updates.nights !== undefined) payload.nights = clampNum(updates.nights, 1, 3650);
    if (updates.guestCount !== undefined) payload.guestCount = clampNum(updates.guestCount, 1, 20);
    if (updates.totalAmount !== undefined) payload.totalAmount = clampNum(updates.totalAmount, 0, 10_000_000_000);
    if (updates.amountPaid !== undefined) payload.amountPaid = clampNum(updates.amountPaid, 0, 10_000_000_000);
    if (updates.paymentMethod !== undefined) {
      payload.paymentMethod = normalizeBookingPaymentMethod(updates.paymentMethod);
    }
    if (updates.paymentStatus !== undefined) {
      payload.paymentStatus = normalizeBookingPaymentStatus(updates.paymentStatus);
    }
    if (updates.status !== undefined) {
      payload.status = normalizeBookingStatus(updates.status);
    }
    if (updates.loggedBy !== undefined) payload.loggedBy = clampStr(updates.loggedBy, BLUEPRINT_LIMITS.displayNameMax);
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, BLUEPRINT_LIMITS.bookingNotesMax);
    if (updates.transferredToUnitName !== undefined) {
      payload.transferredToUnitName = updates.transferredToUnitName
        ? clampStr(updates.transferredToUnitName, BLUEPRINT_LIMITS.unitNameMax)
        : null;
    }
    if (updates.transferredToBookingId !== undefined) {
      payload.transferredToBookingId = updates.transferredToBookingId
        ? clampStr(updates.transferredToBookingId, BLUEPRINT_LIMITS.idMax)
        : null;
    }
    if (updates.transferredFromUnitName !== undefined) {
      payload.transferredFromUnitName = updates.transferredFromUnitName
        ? clampStr(updates.transferredFromUnitName, BLUEPRINT_LIMITS.unitNameMax)
        : null;
    }
    if (updates.transferredFromBookingId !== undefined) {
      payload.transferredFromBookingId = updates.transferredFromBookingId
        ? clampStr(updates.transferredFromBookingId, BLUEPRINT_LIMITS.idMax)
        : null;
    }
    if (updates.saleDate !== undefined) {
      payload.saleDate =
        updates.saleDate && ISO_DATE_PATTERN.test(updates.saleDate) ? updates.saleDate : null;
    }
    if (updates.extendedFromBookingId !== undefined) {
      payload.extendedFromBookingId = updates.extendedFromBookingId
        ? clampStr(updates.extendedFromBookingId, BLUEPRINT_LIMITS.idMax)
        : null;
    }
    if (updates.extendedToBookingId !== undefined) {
      payload.extendedToBookingId = updates.extendedToBookingId
        ? clampStr(updates.extendedToBookingId, BLUEPRINT_LIMITS.idMax)
        : null;
    }
    await prepareEditAudit(propertyId, 'bookings', bookingId, payload, auditEdit);
    await updateDoc(propDoc(propertyId, 'bookings', bookingId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBooking(propertyId: string, bookingId: string) {
  const path = propPath(propertyId, 'bookings', bookingId);
  try {
    await deleteDoc(propDoc(propertyId, 'bookings', bookingId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================
// OPTIONAL JACUZZI BOOKINGS (PER PROPERTY)
// =========================================================
const VALID_HOTTUB_PAYMENT_METHODS: HotTubBooking['paymentMethod'][] = [
  'complimentary',
  'cash',
  'credit_card',
  'credit_tab',
];
const VALID_HOTTUB_PAYMENT_STATUSES: HotTubBooking['paymentStatus'][] = [
  'paid',
  'pending_credit',
  'complimentary',
];
const VALID_HOTTUB_STATUSES: HotTubBooking['status'][] = [
  'booked',
  'in_use',
  'completed',
  'cancelled',
];

function normalizeHotTubPaymentMethod(val: unknown): HotTubBooking['paymentMethod'] {
  return VALID_HOTTUB_PAYMENT_METHODS.includes(val as HotTubBooking['paymentMethod'])
    ? (val as HotTubBooking['paymentMethod'])
    : 'cash';
}

function normalizeHotTubPaymentStatus(val: unknown): HotTubBooking['paymentStatus'] {
  return VALID_HOTTUB_PAYMENT_STATUSES.includes(val as HotTubBooking['paymentStatus'])
    ? (val as HotTubBooking['paymentStatus'])
    : 'pending_credit';
}

function normalizeHotTubStatus(val: unknown): HotTubBooking['status'] {
  return VALID_HOTTUB_STATUSES.includes(val as HotTubBooking['status'])
    ? (val as HotTubBooking['status'])
    : 'booked';
}

export async function createHotTubBooking(
  propertyId: string,
  input: Omit<HotTubBooking, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>,
) {
  const uid = requireUid();
  const path = propPath(propertyId, 'hotTubBookings');
  try {
    return await addDoc(propCol(propertyId, 'hotTubBookings'), {
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      unitId: clampStr(input.unitId || '', BLUEPRINT_LIMITS.idMax),
      unitName: clampStr(input.unitName, BLUEPRINT_LIMITS.unitNameMax) || 'Walk-in Guest',
      guestName: clampStr(input.guestName, BLUEPRINT_LIMITS.guestNameMax),
      guestCount: clampNum(input.guestCount, 1, 12),
      fee: clampNum(input.fee, 0, 100_000_000),
      paymentMethod: normalizeHotTubPaymentMethod(input.paymentMethod),
      paymentStatus: normalizeHotTubPaymentStatus(input.paymentStatus),
      status: normalizeHotTubStatus(input.status),
      sanitized: Boolean(input.sanitized),
      notes: clampStr(input.notes || '', BLUEPRINT_LIMITS.hotTubNotesMax),
      ...(input.duplicateFlag
        ? {
            duplicateFlag: true,
            duplicateReason: clampStr(input.duplicateReason || 'Possible double entry', 200),
          }
        : {}),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateHotTubBooking(
  propertyId: string,
  slotId: string,
  updates: Partial<Omit<HotTubBooking, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>,
  auditEdit?: EditAuditMeta,
) {
  const path = propPath(propertyId, 'hotTubBookings', slotId);
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.date !== undefined) payload.date = updates.date;
    if (updates.startTime !== undefined) payload.startTime = updates.startTime;
    if (updates.endTime !== undefined) payload.endTime = updates.endTime;
    if (updates.unitId !== undefined) payload.unitId = clampStr(updates.unitId, BLUEPRINT_LIMITS.idMax);
    if (updates.unitName !== undefined) payload.unitName = clampStr(updates.unitName, BLUEPRINT_LIMITS.unitNameMax);
    if (updates.guestName !== undefined) payload.guestName = clampStr(updates.guestName, BLUEPRINT_LIMITS.guestNameMax);
    if (updates.guestCount !== undefined) payload.guestCount = clampNum(updates.guestCount, 1, 12);
    if (updates.fee !== undefined) payload.fee = clampNum(updates.fee, 0, 100_000_000);
    if (updates.paymentMethod !== undefined) {
      payload.paymentMethod = normalizeHotTubPaymentMethod(updates.paymentMethod);
    }
    if (updates.paymentStatus !== undefined) {
      payload.paymentStatus = normalizeHotTubPaymentStatus(updates.paymentStatus);
    }
    if (updates.status !== undefined) {
      payload.status = normalizeHotTubStatus(updates.status);
    }
    if (updates.sanitized !== undefined) payload.sanitized = Boolean(updates.sanitized);
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, BLUEPRINT_LIMITS.hotTubNotesMax);
    await prepareEditAudit(propertyId, 'hotTubBookings', slotId, payload, auditEdit);
    await updateDoc(propDoc(propertyId, 'hotTubBookings', slotId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteHotTubBooking(propertyId: string, slotId: string) {
  const path = propPath(propertyId, 'hotTubBookings', slotId);
  try {
    await deleteDoc(propDoc(propertyId, 'hotTubBookings', slotId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================
// EXPENSES (CASH & CREDIT)
// =========================================================
const VALID_EXPENSE_PAYMENT_METHODS: Expense['paymentMethod'][] = [
  'cash',
  'credit_card',
  'bank_transfer',
  'credit_account',
];
const VALID_EXPENSE_PAYMENT_STATUSES: Expense['paymentStatus'][] = ['paid', 'unpaid_credit'];

function normalizeExpensePaymentMethod(val: unknown): Expense['paymentMethod'] {
  return VALID_EXPENSE_PAYMENT_METHODS.includes(val as Expense['paymentMethod'])
    ? (val as Expense['paymentMethod'])
    : 'cash';
}

function normalizeExpensePaymentStatus(val: unknown): Expense['paymentStatus'] {
  return VALID_EXPENSE_PAYMENT_STATUSES.includes(val as Expense['paymentStatus'])
    ? (val as Expense['paymentStatus'])
    : 'paid';
}

function sanitizeExpenseLineItems(items?: ExpenseLineItem[]): ExpenseLineItem[] {
  if (!Array.isArray(items)) return [];
  const result: ExpenseLineItem[] = [];
  for (const item of items) {
    if (!item) continue;
    const description = clampStr(String(item.description || ''), BLUEPRINT_LIMITS.expenseTitleMax);
    const amount = clampNum(Number(item.amount) || 0, 0, 10_000_000_000);
    if (!description && amount <= 0) continue;
    result.push({ description: description || 'Item', amount });
    if (result.length >= 30) break;
  }
  return result;
}

export async function createExpense(
  propertyId: string,
  input: Omit<Expense, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>,
) {
  const uid = requireUid();
  const path = propPath(propertyId, 'expenses');
  const cleanLineItems = sanitizeExpenseLineItems(input.lineItems);
  try {
    return await addDoc(propCol(propertyId, 'expenses'), {
      title: clampStr(input.title, BLUEPRINT_LIMITS.expenseTitleMax),
      category: clampStr(String(input.category || 'other'), BLUEPRINT_LIMITS.expenseCategoryMax) || 'other',
      amount: clampNum(input.amount, 0, 10_000_000_000),
      date: input.date,
      paymentMethod: normalizeExpensePaymentMethod(input.paymentMethod),
      paymentStatus: normalizeExpensePaymentStatus(input.paymentStatus),
      vendor: clampStr(input.vendor || '', BLUEPRINT_LIMITS.vendorMax),
      ...(cleanLineItems.length > 0 ? { lineItems: cleanLineItems } : {}),
      ...(input.repairDuration !== undefined
        ? { repairDuration: clampStr(input.repairDuration, BLUEPRINT_LIMITS.repairDurationMax) }
        : {}),
      ...(input.maintenanceTicketId
        ? { maintenanceTicketId: clampStr(input.maintenanceTicketId, BLUEPRINT_LIMITS.idMax) }
        : {}),
      loggedBy: clampStr(input.loggedBy || '', BLUEPRINT_LIMITS.displayNameMax),
      notes: clampStr(input.notes || '', BLUEPRINT_LIMITS.expenseNotesMax),
      ...(input.duplicateFlag
        ? {
            duplicateFlag: true,
            duplicateReason: clampStr(input.duplicateReason || 'Possible double entry', 200),
          }
        : {}),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateExpense(
  propertyId: string,
  expenseId: string,
  updates: Partial<Omit<Expense, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>,
  auditEdit?: EditAuditMeta,
) {
  const path = propPath(propertyId, 'expenses', expenseId);
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) payload.title = clampStr(updates.title, BLUEPRINT_LIMITS.expenseTitleMax);
    if (updates.category !== undefined) {
      payload.category =
        clampStr(String(updates.category), BLUEPRINT_LIMITS.expenseCategoryMax) || 'other';
    }
    if (updates.amount !== undefined) payload.amount = clampNum(updates.amount, 0, 10_000_000_000);
    if (updates.date !== undefined) payload.date = updates.date;
    if (updates.paymentMethod !== undefined) {
      payload.paymentMethod = normalizeExpensePaymentMethod(updates.paymentMethod);
    }
    if (updates.paymentStatus !== undefined) {
      payload.paymentStatus = normalizeExpensePaymentStatus(updates.paymentStatus);
    }
    if (updates.vendor !== undefined) payload.vendor = clampStr(updates.vendor, BLUEPRINT_LIMITS.vendorMax);
    if (updates.lineItems !== undefined) {
      payload.lineItems = sanitizeExpenseLineItems(updates.lineItems);
    }
    if (updates.repairDuration !== undefined) {
      payload.repairDuration = clampStr(updates.repairDuration, BLUEPRINT_LIMITS.repairDurationMax);
    }
    if (updates.maintenanceTicketId !== undefined) {
      payload.maintenanceTicketId = clampStr(updates.maintenanceTicketId, BLUEPRINT_LIMITS.idMax);
    }
    if (updates.loggedBy !== undefined) payload.loggedBy = clampStr(updates.loggedBy, BLUEPRINT_LIMITS.displayNameMax);
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, BLUEPRINT_LIMITS.expenseNotesMax);
    await prepareEditAudit(propertyId, 'expenses', expenseId, payload, auditEdit);
    await updateDoc(propDoc(propertyId, 'expenses', expenseId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteExpense(propertyId: string, expenseId: string) {
  const path = propPath(propertyId, 'expenses', expenseId);
  try {
    await deleteDoc(propDoc(propertyId, 'expenses', expenseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createCustomExpenseCategory(
  propertyId: string,
  name: string,
): Promise<{ slug: string; name: string } | undefined> {
  const uid = requireUid();
  const cleanName = clampStr(name, BLUEPRINT_LIMITS.expenseCategoryMax);
  if (!cleanName) return undefined;
  const slug = slugifyExpenseCategory(cleanName);
  const path = propPath(propertyId, 'expenseCategories', slug);
  try {
    await setDoc(propDoc(propertyId, 'expenseCategories', slug), {
      name: cleanName,
      slug,
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    return { slug, name: cleanName };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCustomExpenseCategory(propertyId: string, categoryId: string) {
  const path = propPath(propertyId, 'expenseCategories', categoryId);
  try {
    await deleteDoc(propDoc(propertyId, 'expenseCategories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================
// CUSTOMERS (RESIDENT CRM)
// =========================================================
export async function createCustomer(
  propertyId: string,
  input: Omit<Customer, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>,
) {
  const uid = requireUid();
  const path = propPath(propertyId, 'customers');
  try {
    return await addDoc(propCol(propertyId, 'customers'), {
      fullName: clampStr(input.fullName, BLUEPRINT_LIMITS.displayNameMax),
      email: clampStr(input.email || '', BLUEPRINT_LIMITS.emailMax),
      phone: clampStr(input.phone || '', BLUEPRINT_LIMITS.phoneMax),
      idNumber: clampStr(input.idNumber || '', BLUEPRINT_LIMITS.customerIdNumberMax),
      address: clampStr(input.address || '', BLUEPRINT_LIMITS.addressMax),
      preferences: clampStr(input.preferences || '', BLUEPRINT_LIMITS.preferencesMax),
      vip: Boolean(input.vip),
      notes: clampStr(input.notes || '', BLUEPRINT_LIMITS.customerNotesMax),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomer(
  propertyId: string,
  customerId: string,
  updates: Partial<Omit<Customer, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>,
  auditEdit?: EditAuditMeta,
) {
  const path = propPath(propertyId, 'customers', customerId);
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.fullName !== undefined) payload.fullName = clampStr(updates.fullName, BLUEPRINT_LIMITS.displayNameMax);
    if (updates.email !== undefined) payload.email = clampStr(updates.email, BLUEPRINT_LIMITS.emailMax);
    if (updates.phone !== undefined) payload.phone = clampStr(updates.phone, BLUEPRINT_LIMITS.phoneMax);
    if (updates.idNumber !== undefined) payload.idNumber = clampStr(updates.idNumber, BLUEPRINT_LIMITS.customerIdNumberMax);
    if (updates.address !== undefined) payload.address = clampStr(updates.address, BLUEPRINT_LIMITS.addressMax);
    if (updates.preferences !== undefined) payload.preferences = clampStr(updates.preferences, BLUEPRINT_LIMITS.preferencesMax);
    if (updates.vip !== undefined) payload.vip = Boolean(updates.vip);
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, BLUEPRINT_LIMITS.customerNotesMax);
    await prepareEditAudit(propertyId, 'customers', customerId, payload, auditEdit);
    await updateDoc(propDoc(propertyId, 'customers', customerId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomer(propertyId: string, customerId: string) {
  const path = propPath(propertyId, 'customers', customerId);
  try {
    await deleteDoc(propDoc(propertyId, 'customers', customerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function normGuestKey(name: string | undefined): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export async function ensureCustomerForBooking(
  propertyId: string,
  input: {
    fullName: string;
    phone?: string;
    email?: string;
    existingCustomers: Customer[];
  },
): Promise<string> {
  const cleanName = clampStr(input.fullName, BLUEPRINT_LIMITS.displayNameMax);
  if (!cleanName) return '';
  const cleanPhone = clampStr(input.phone || '', BLUEPRINT_LIMITS.phoneMax);
  const cleanEmail = clampStr(input.email || '', BLUEPRINT_LIMITS.emailMax);

  const key = normGuestKey(cleanName);
  const existing = input.existingCustomers.find(
    (c) => !c.isDeleted && normGuestKey(c.fullName) === key,
  );

  if (existing) {
    const patch: Partial<Omit<Customer, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>> = {};
    if (cleanPhone && !existing.phone) patch.phone = cleanPhone;
    if (cleanEmail && !existing.email) patch.email = cleanEmail;
    if (Object.keys(patch).length > 0) {
      try {
        await updateCustomer(propertyId, existing.id, patch);
      } catch {
        // Non-blocking: booking still links to existing customer ID
      }
    }
    return existing.id;
  }

  try {
    const ref = await createCustomer(propertyId, {
      fullName: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      idNumber: '',
      address: '',
      preferences: '',
      vip: false,
      notes: '',
    });
    return ref?.id || '';
  } catch {
    return '';
  }
}

export async function updateCustomerAndSync(
  propertyId: string,
  input: {
    customerId: string;
    previousFullName: string;
    updates: Partial<Omit<Customer, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>;
    bookings: Booking[];
    hotTubBookings: HotTubBooking[];
    auditEdit?: EditAuditMeta;
  },
) {
  await updateCustomer(propertyId, input.customerId, input.updates, input.auditEdit);

  const prevKey = normGuestKey(input.previousFullName);
  const nextName =
    input.updates.fullName !== undefined
      ? clampStr(input.updates.fullName, BLUEPRINT_LIMITS.displayNameMax)
      : undefined;
  const nextPhone =
    input.updates.phone !== undefined
      ? clampStr(input.updates.phone, BLUEPRINT_LIMITS.phoneMax)
      : undefined;
  const nextEmail =
    input.updates.email !== undefined
      ? clampStr(input.updates.email, BLUEPRINT_LIMITS.emailMax)
      : undefined;

  if (nextName === undefined && nextPhone === undefined && nextEmail === undefined) {
    return;
  }

  const bookingTargets = input.bookings.filter(
    (b) =>
      !b.isDeleted &&
      (b.customerId === input.customerId ||
        (!b.customerId && prevKey !== '' && normGuestKey(b.guestName) === prevKey)),
  );

  const hotTubTargets =
    nextName !== undefined && prevKey !== ''
      ? input.hotTubBookings.filter((h) => !h.isDeleted && normGuestKey(h.guestName) === prevKey)
      : [];

  type PendingWrite = {
    collectionName: 'bookings' | 'hotTubBookings';
    id: string;
    payload: Record<string, unknown>;
  };
  const pendingWrites: PendingWrite[] = [];

  for (const b of bookingTargets) {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (!b.customerId) payload.customerId = input.customerId;
    if (nextName !== undefined && b.guestName !== nextName) payload.guestName = nextName;
    if (nextPhone !== undefined && b.guestPhone !== nextPhone) payload.guestPhone = nextPhone;
    if (nextEmail !== undefined && b.guestEmail !== nextEmail) payload.guestEmail = nextEmail;
    if (Object.keys(payload).length > 1) {
      pendingWrites.push({ collectionName: 'bookings', id: b.id, payload });
    }
  }

  for (const h of hotTubTargets) {
    if (nextName !== undefined && h.guestName !== nextName) {
      pendingWrites.push({
        collectionName: 'hotTubBookings',
        id: h.id,
        payload: { guestName: nextName, updatedAt: serverTimestamp() },
      });
    }
  }

  const chunkSize = 450;
  for (let i = 0; i < pendingWrites.length; i += chunkSize) {
    const chunk = pendingWrites.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.update(propDoc(propertyId, item.collectionName, item.id), item.payload);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        propPath(propertyId, chunk[0].collectionName, chunk[0].id),
      );
    }
  }
}

// =========================================================
// MAINTENANCE TICKETS & KEY CONTACTS
// =========================================================
export async function createMaintenanceTicket(
  propertyId: string,
  input: Omit<MaintenanceTicket, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>,
) {
  const uid = requireUid();
  const path = propPath(propertyId, 'maintenanceTickets');
  try {
    return await addDoc(propCol(propertyId, 'maintenanceTickets'), {
      title: clampStr(input.title, BLUEPRINT_LIMITS.ticketTitleMax),
      location: clampStr(input.location, BLUEPRINT_LIMITS.locationMax),
      priority: input.priority,
      status: input.status,
      assignedContact: clampStr(input.assignedContact || '', BLUEPRINT_LIMITS.displayNameMax),
      estimatedCost: clampNum(input.estimatedCost, 0, 10_000_000_000),
      notes: clampStr(input.notes || '', BLUEPRINT_LIMITS.ticketNotesMax),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMaintenanceTicket(
  propertyId: string,
  ticketId: string,
  updates: Partial<Omit<MaintenanceTicket, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>,
  auditEdit?: EditAuditMeta,
) {
  const path = propPath(propertyId, 'maintenanceTickets', ticketId);
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) payload.title = clampStr(updates.title, BLUEPRINT_LIMITS.ticketTitleMax);
    if (updates.location !== undefined) payload.location = clampStr(updates.location, BLUEPRINT_LIMITS.locationMax);
    if (updates.priority !== undefined) payload.priority = updates.priority;
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.assignedContact !== undefined) payload.assignedContact = clampStr(updates.assignedContact, BLUEPRINT_LIMITS.displayNameMax);
    if (updates.estimatedCost !== undefined) payload.estimatedCost = clampNum(updates.estimatedCost, 0, 10_000_000_000);
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, BLUEPRINT_LIMITS.ticketNotesMax);
    await prepareEditAudit(propertyId, 'maintenanceTickets', ticketId, payload, auditEdit);
    await updateDoc(propDoc(propertyId, 'maintenanceTickets', ticketId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMaintenanceTicket(propertyId: string, ticketId: string) {
  const path = propPath(propertyId, 'maintenanceTickets', ticketId);
  try {
    await deleteDoc(propDoc(propertyId, 'maintenanceTickets', ticketId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createKeyContact(
  propertyId: string,
  input: Omit<KeyContact, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>,
) {
  const uid = requireUid();
  const path = propPath(propertyId, 'keyContacts');
  try {
    return await addDoc(propCol(propertyId, 'keyContacts'), {
      name: clampStr(input.name, BLUEPRINT_LIMITS.displayNameMax),
      company: clampStr(input.company || '', BLUEPRINT_LIMITS.contactCompanyMax),
      trade: input.trade,
      phone: clampStr(input.phone, BLUEPRINT_LIMITS.phoneMax),
      email: clampStr(input.email || '', BLUEPRINT_LIMITS.emailMax),
      isEmergency: Boolean(input.isEmergency),
      notes: clampStr(input.notes || '', BLUEPRINT_LIMITS.contactNotesMax),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateKeyContact(
  propertyId: string,
  contactId: string,
  updates: Partial<Omit<KeyContact, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>,
  auditEdit?: EditAuditMeta,
) {
  const path = propPath(propertyId, 'keyContacts', contactId);
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) payload.name = clampStr(updates.name, BLUEPRINT_LIMITS.displayNameMax);
    if (updates.company !== undefined) payload.company = clampStr(updates.company, BLUEPRINT_LIMITS.contactCompanyMax);
    if (updates.trade !== undefined) payload.trade = updates.trade;
    if (updates.phone !== undefined) payload.phone = clampStr(updates.phone, BLUEPRINT_LIMITS.phoneMax);
    if (updates.email !== undefined) payload.email = clampStr(updates.email, BLUEPRINT_LIMITS.emailMax);
    if (updates.isEmergency !== undefined) payload.isEmergency = Boolean(updates.isEmergency);
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, BLUEPRINT_LIMITS.contactNotesMax);
    await prepareEditAudit(propertyId, 'keyContacts', contactId, payload, auditEdit);
    await updateDoc(propDoc(propertyId, 'keyContacts', contactId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteKeyContact(propertyId: string, contactId: string) {
  const path = propPath(propertyId, 'keyContacts', contactId);
  try {
    await deleteDoc(propDoc(propertyId, 'keyContacts', contactId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================
// STAFF, INVITES & ACCESS REQUESTS (GLOBAL RBAC)
// =========================================================
export async function createStaffInvite(input: {
  email: string;
  displayName: string;
  role: StaffRole;
  permissions: StaffPermissions;
  propertyIds?: string[];
}) {
  const uid = requireUid();
  const path = 'staffInvites';
  try {
    return await addDoc(collection(db, path), {
      email: clampStr(input.email.toLowerCase(), BLUEPRINT_LIMITS.emailMax),
      displayName: clampStr(input.displayName, BLUEPRINT_LIMITS.displayNameMax),
      role: input.role,
      permissions: input.permissions,
      propertyIds: sanitizePropertyIds(input.role, input.propertyIds),
      status: 'pending',
      invitedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStaffInvite(
  inviteId: string,
  updates: Partial<Pick<StaffInvite, 'displayName' | 'role' | 'permissions' | 'propertyIds' | 'status'>>,
) {
  const path = `staffInvites/${inviteId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) {
      payload.displayName = clampStr(updates.displayName, BLUEPRINT_LIMITS.displayNameMax);
    }
    if (updates.role !== undefined) payload.role = updates.role;
    if (updates.permissions !== undefined) payload.permissions = updates.permissions;
    if (updates.propertyIds !== undefined) {
      payload.propertyIds = sanitizePropertyIds(updates.role || 'staff', updates.propertyIds);
    }
    if (updates.status !== undefined) payload.status = updates.status;
    await updateDoc(doc(db, 'staffInvites', inviteId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStaffInvite(inviteId: string) {
  const path = `staffInvites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'staffInvites', inviteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createStaffAccountByAdmin(input: {
  displayName: string;
  username: string;
  password: string;
  role: StaffRole;
  permissions: StaffPermissions;
  propertyIds?: string[];
}) {
  requireUid();
  const { createAdminAssignedAuthAccount } = await import('./firebase');
  const created = await createAdminAssignedAuthAccount(input.username, input.password);
  const path = `staff/${created.uid}`;
  try {
    await setDoc(doc(db, 'staff', created.uid), {
      uid: created.uid,
      username: created.username,
      email: created.email,
      displayName: clampStr(input.displayName, BLUEPRINT_LIMITS.displayNameMax),
      role: input.role,
      active: true,
      permissions: input.permissions,
      propertyIds: sanitizePropertyIds(input.role, input.propertyIds),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStaffMember(
  targetUid: string,
  updates: {
    displayName?: string;
    username?: string;
    role?: StaffRole;
    active?: boolean;
    permissions?: StaffPermissions;
    propertyIds?: string[];
  },
) {
  const path = `staff/${targetUid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) {
      payload.displayName = clampStr(updates.displayName, BLUEPRINT_LIMITS.displayNameMax);
    }
    if (updates.username !== undefined) payload.username = updates.username;
    if (updates.role !== undefined) payload.role = updates.role;
    if (updates.active !== undefined) payload.active = updates.active;
    if (updates.permissions !== undefined) payload.permissions = updates.permissions;
    if (updates.propertyIds !== undefined) {
      payload.propertyIds = sanitizePropertyIds(updates.role || 'staff', updates.propertyIds);
    } else if (updates.role === 'admin') {
      payload.propertyIds = [];
    }
    await updateDoc(doc(db, 'staff', targetUid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateMyDisplayName(newDisplayName: string) {
  const uid = requireUid();
  const cleanName = clampStr(newDisplayName, BLUEPRINT_LIMITS.displayNameMax);
  if (!cleanName) return;
  const path = `staff/${uid}`;
  try {
    await updateDoc(doc(db, 'staff', uid), {
      displayName: cleanName,
      updatedAt: serverTimestamp(),
    });
    if (auth.currentUser) {
      try {
        await updateProfile(auth.currentUser, { displayName: cleanName });
      } catch {
        // Non-blocking Auth profile sync
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// =========================================================
// AUDIT CONTROLS (SOFT DELETE, RESTORE, DUPLICATES, EDITS)
// =========================================================
export async function softDeleteRecord(
  propertyId: string,
  collectionName: AuditableCollection,
  recordId: string,
  deletedByName: string,
) {
  const uid = requireUid();
  const path = propPath(propertyId, collectionName, recordId);
  try {
    await updateDoc(propDoc(propertyId, collectionName, recordId), {
      isDeleted: true,
      deletedBy: clampStr(deletedByName || 'Staff', BLUEPRINT_LIMITS.displayNameMax),
      deletedByUid: uid,
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function restoreDeletedRecord(
  propertyId: string,
  collectionName: AuditableCollection,
  recordId: string,
) {
  requireUid();
  const path = propPath(propertyId, collectionName, recordId);
  try {
    await updateDoc(propDoc(propertyId, collectionName, recordId), {
      isDeleted: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function permanentlyClearRecord(
  propertyId: string,
  collectionName: AuditableCollection,
  recordId: string,
) {
  requireUid();
  const path = propPath(propertyId, collectionName, recordId);
  try {
    await deleteDoc(propDoc(propertyId, collectionName, recordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearDuplicateFlag(
  propertyId: string,
  collectionName: DuplicateCheckCollection,
  recordIds: string[],
  clearedByName: string,
) {
  requireUid();
  const uniqueIds = Array.from(new Set(recordIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;
  const cleanName = clampStr(clearedByName || 'Admin', BLUEPRINT_LIMITS.displayNameMax);
  const path = propPath(propertyId, collectionName, uniqueIds[0]);
  try {
    const batch = writeBatch(db);
    for (const id of uniqueIds) {
      batch.update(propDoc(propertyId, collectionName, id), {
        duplicateFlag: false,
        duplicateClearedBy: cleanName,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function clearEditFlag(
  propertyId: string,
  collectionName: AuditableCollection,
  recordId: string,
  clearedByName: string,
) {
  requireUid();
  const cleanName = clampStr(clearedByName || 'Admin', BLUEPRINT_LIMITS.displayNameMax);
  const path = propPath(propertyId, collectionName, recordId);
  try {
    await updateDoc(propDoc(propertyId, collectionName, recordId), {
      editFlag: false,
      editClearedBy: cleanName,
      previousSnapshot: null,
      editLinkedCreatedId: null,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function revertEditedRecord(
  propertyId: string,
  collectionName: AuditableCollection,
  recordId: string,
  restoredByName: string,
) {
  requireUid();
  const cleanName = clampStr(restoredByName || 'Admin', BLUEPRINT_LIMITS.displayNameMax);
  const path = propPath(propertyId, collectionName, recordId);
  try {
    const ref = propDoc(propertyId, collectionName, recordId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error('Record no longer exists.');
    }
    const existingData = snap.data() as Record<string, unknown>;
    const snapshot = existingData.previousSnapshot as Record<string, unknown> | null | undefined;
    if (!snapshot || typeof snapshot !== 'object') {
      throw new Error('No previous version is saved for this edit.');
    }
    const payload: Record<string, unknown> = {
      editFlag: false,
      editClearedBy: cleanName,
      previousSnapshot: null,
      editLinkedCreatedId: null,
      updatedAt: serverTimestamp(),
    };
    for (const field of AUDITABLE_SNAPSHOT_FIELDS[collectionName]) {
      if (Object.prototype.hasOwnProperty.call(snapshot, field) && snapshot[field] !== undefined) {
        payload[field] = snapshot[field];
      }
    }
    await updateDoc(ref, payload);

    const linkedId =
      typeof existingData.editLinkedCreatedId === 'string'
        ? existingData.editLinkedCreatedId.trim()
        : '';
    if (collectionName === 'bookings' && linkedId) {
      try {
        await deleteDoc(propDoc(propertyId, 'bookings', linkedId));
      } catch {
        // Ignore if continuation booking was already removed
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStaffMember(targetUid: string) {
  const path = `staff/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'staff', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function approveAccessRequest(input: {
  uid: string;
  email: string;
  displayName: string;
  role: StaffRole;
  permissions: StaffPermissions;
  propertyIds?: string[];
}) {
  const path = `staff/${input.uid}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'staff', input.uid), {
      uid: input.uid,
      email: clampStr(input.email.toLowerCase(), BLUEPRINT_LIMITS.emailMax),
      displayName: clampStr(input.displayName, BLUEPRINT_LIMITS.displayNameMax),
      role: input.role,
      active: true,
      permissions: input.permissions,
      propertyIds: sanitizePropertyIds(input.role, input.propertyIds),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'accessRequests', input.uid), {
      status: 'approved',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function declineAccessRequest(uid: string) {
  const path = `accessRequests/${uid}`;
  try {
    await updateDoc(doc(db, 'accessRequests', uid), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function submitAccessRequest(note: string) {
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error('Signed-in account with verified email required.');
  const path = `accessRequests/${user.uid}`;
  try {
    await setDoc(doc(db, 'accessRequests', user.uid), {
      uid: user.uid,
      email: clampStr(user.email.toLowerCase(), BLUEPRINT_LIMITS.emailMax),
      displayName: clampStr(user.displayName || user.email.split('@')[0], BLUEPRINT_LIMITS.displayNameMax),
      note: clampStr(note, BLUEPRINT_LIMITS.noteShortMax),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// =========================================================
// BACKUP LOGS (PER PROPERTY)
// =========================================================
export async function logBackupAction(
  propertyId: string,
  input: {
    type: BackupLog['type'];
    recordCount: number;
    performedByName: string;
    notes: string;
  },
) {
  const uid = requireUid();
  const path = propPath(propertyId, 'backupLogs');
  try {
    await addDoc(propCol(propertyId, 'backupLogs'), {
      type: input.type,
      recordCount: clampNum(input.recordCount, 0, 100000),
      performedBy: uid,
      performedByName: clampStr(input.performedByName, BLUEPRINT_LIMITS.displayNameMax) || 'Staff',
      notes: clampStr(input.notes, BLUEPRINT_LIMITS.backupNotesMax),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// =========================================================
// OWNER-ONLY ENCRYPTED STAFF LOGIN VAULT (GLOBAL)
// =========================================================
export interface StaffVaultDoc {
  id: string;
  entryId: string;
  kind: 'meta' | 'credential';
  ownerUid: string;
  staffUid: string;
  ciphertext: string;
  iv: string;
  salt: string;
  version: number;
}

export async function loadOwnerStaffVault(ownerUid: string): Promise<StaffVaultDoc[]> {
  requireUid();
  const path = 'staffVault';
  try {
    const q = query(
      collection(db, 'staffVault'),
      where('ownerUid', '==', ownerUid),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        entryId: String(data.entryId || d.id),
        kind: data.kind === 'meta' ? 'meta' : 'credential',
        ownerUid: String(data.ownerUid || ownerUid),
        staffUid: String(data.staffUid || ''),
        ciphertext: String(data.ciphertext || ''),
        iv: String(data.iv || ''),
        salt: String(data.salt || ''),
        version: Number(data.version || 1),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function createVaultMeta(
  ownerUid: string,
  encrypted: { ciphertext: string; iv: string; salt: string },
) {
  requireUid();
  const entryId = 'vault_meta';
  const path = `staffVault/${entryId}`;
  try {
    await setDoc(doc(db, 'staffVault', entryId), {
      entryId,
      kind: 'meta',
      ownerUid,
      staffUid: '',
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      salt: encrypted.salt,
      version: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveVaultCredential(
  ownerUid: string,
  staffUid: string,
  encrypted: { ciphertext: string; iv: string; salt: string },
  existsAlready: boolean,
) {
  requireUid();
  const path = `staffVault/${staffUid}`;
  try {
    if (existsAlready) {
      await updateDoc(doc(db, 'staffVault', staffUid), {
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        salt: encrypted.salt,
        version: 1,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'staffVault', staffUid), {
        entryId: staffUid,
        kind: 'credential',
        ownerUid,
        staffUid,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        salt: encrypted.salt,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, existsAlready ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteVaultEntry(entryId: string) {
  requireUid();
  const path = `staffVault/${entryId}`;
  try {
    await deleteDoc(doc(db, 'staffVault', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function resetOwnerStaffVault(ownerUid: string) {
  requireUid();
  const path = 'staffVault';
  try {
    const q = query(
      collection(db, 'staffVault'),
      where('ownerUid', '==', ownerUid),
      limit(100),
    );
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================
// STAFF DAILY CHECKLISTS (PER PROPERTY, KEYED BY YYYY-MM-DD)
// =========================================================
export async function toggleDailyChecklistTask(
  propertyId: string,
  dateIso: string,
  taskId: string,
  done: boolean,
  staffName: string,
) {
  const uid = requireUid();
  if (!ISO_DATE_PATTERN.test(dateIso)) {
    throw new Error('Invalid checklist date.');
  }
  const cleanName = clampStr(staffName || 'Staff', BLUEPRINT_LIMITS.displayNameMax) || 'Staff';
  const nowIso = new Date().toISOString();
  const ref = propDoc(propertyId, 'dailyChecklists', dateIso);
  const path = propPath(propertyId, 'dailyChecklists', dateIso);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        [`tasks.${taskId}`]: {
          done: Boolean(done),
          by: cleanName,
          at: nowIso,
        },
        lastUpdatedBy: cleanName,
        lastUpdatedByUid: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        date: dateIso,
        tasks: {
          [taskId]: {
            done: Boolean(done),
            by: cleanName,
            at: nowIso,
          },
        },
        yakaUnits: '',
        managementNote: '',
        managementNoteBy: '',
        managementNoteAt: '',
        lastUpdatedBy: cleanName,
        lastUpdatedByUid: uid,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveDailyChecklistDetails(
  propertyId: string,
  dateIso: string,
  input: {
    managementNote?: string;
    yakaUnits?: string;
    staffName: string;
  },
) {
  const uid = requireUid();
  if (!ISO_DATE_PATTERN.test(dateIso)) {
    throw new Error('Invalid checklist date.');
  }
  const cleanName = clampStr(input.staffName || 'Staff', BLUEPRINT_LIMITS.displayNameMax) || 'Staff';
  const nowIso = new Date().toISOString();
  const ref = propDoc(propertyId, 'dailyChecklists', dateIso);
  const path = propPath(propertyId, 'dailyChecklists', dateIso);

  try {
    const snap = await getDoc(ref);
    const cleanNote = input.managementNote !== undefined ? clampStr(input.managementNote, 2000) : undefined;
    const cleanYaka = input.yakaUnits !== undefined ? clampStr(input.yakaUnits, 40) : undefined;

    if (snap.exists()) {
      const payload: Record<string, unknown> = {
        lastUpdatedBy: cleanName,
        lastUpdatedByUid: uid,
        updatedAt: serverTimestamp(),
      };
      if (cleanNote !== undefined) {
        payload.managementNote = cleanNote;
        payload.managementNoteBy = cleanNote ? cleanName : '';
        payload.managementNoteAt = cleanNote ? nowIso : '';
      }
      if (cleanYaka !== undefined) {
        payload.yakaUnits = cleanYaka;
      }
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        date: dateIso,
        tasks: {},
        yakaUnits: cleanYaka || '',
        managementNote: cleanNote || '',
        managementNoteBy: cleanNote ? cleanName : '',
        managementNoteAt: cleanNote ? nowIso : '',
        lastUpdatedBy: cleanName,
        lastUpdatedByUid: uid,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
