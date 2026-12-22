import { Timestamp } from 'firebase/firestore';
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  endOfWeek,
  format,
  parseISO,
  startOfWeek,
  subDays,
} from 'date-fns';

export const BOOTSTRAP_ADMIN_EMAIL = 'jimiajohn8@gmail.com';
export const MIN_NIGHTLY_RATE = 0;

export type CurrencyCode = 'UGX' | 'ZAR';

export const BLUEPRINT_LIMITS = {
  idMax: 128,
  emailMax: 200,
  displayNameMax: 120,
  propertyNameMax: 80,
  propertySlugMax: 60,
  noteShortMax: 300,
  unitNameMax: 80,
  unitCodeMax: 20,
  unitNotesMax: 500,
  guestNameMax: 120,
  phoneMax: 40,
  bookingNotesMax: 1000,
  hotTubNotesMax: 500,
  expenseTitleMax: 140,
  vendorMax: 120,
  expenseNotesMax: 800,
  customerIdNumberMax: 60,
  addressMax: 240,
  preferencesMax: 500,
  customerNotesMax: 1000,
  ticketTitleMax: 140,
  locationMax: 100,
  ticketNotesMax: 1000,
  contactCompanyMax: 120,
  contactNotesMax: 500,
  backupNotesMax: 300,
  expenseCategoryMax: 60,
  repairDurationMax: 60,
  editSummaryMax: 300,
} as const;

export const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;
export const ISO_DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
export const TIME_24_PATTERN = /^[0-9]{2}:[0-9]{2}$/;

export function clampStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

// =========================================================
// PROPERTIES & STARTER PORTFOLIO (4 PROPERTIES, 64 UNITS)
// =========================================================
export interface PropertyRecord {
  id: string;
  name: string;
  slug: string;
  currency?: CurrencyCode;
  jacuzziEnabled: boolean;
  active: boolean;
  sortOrder?: number;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export interface StarterUnitSeed {
  id: string;
  code: string;
  name: string;
  unitType: UnitType; // 'serviced' = Apartment, 'unfurnished' = Rental
  floor: number;
  bedrooms: number;
  maxGuests: number;
  nightlyRate: number;
}

export interface StarterPropertySeed {
  id: string;
  name: string;
  slug: string;
  currency: CurrencyCode;
  jacuzziEnabled: boolean;
  sortOrder: number;
  units: StarterUnitSeed[];
}

export function getPropertyCurrency(
  prop?: Pick<PropertyRecord, 'id' | 'slug' | 'currency'> | null,
): CurrencyCode {
  if (!prop) return 'UGX';
  if (prop.currency === 'ZAR') return 'ZAR';
  if (prop.currency === 'UGX') return 'UGX';
  if (prop.id === 'pretoria-west' || prop.slug === 'pretoria-west') return 'ZAR';
  return 'UGX';
}

export function getCurrencyLabel(currency: CurrencyCode): string {
  return currency === 'ZAR' ? 'South African Rand (ZAR)' : 'Ugandan Shilling (UGX)';
}

const PRETORIA_WEST_UNITS: StarterUnitSeed[] = Array.from({ length: 29 }, (_, idx) => {
  const num = idx + 1;
  return {
    id: `pw_u${num}`,
    code: `Unit ${num}`,
    name: `Unit ${num}`,
    unitType: 'unfurnished',
    floor: 1,
    bedrooms: 1,
    maxGuests: 2,
    nightlyRate: 0,
  };
});

export const STARTER_PROPERTIES: StarterPropertySeed[] = [
  {
    id: 'terracourts',
    name: 'Terracourts',
    slug: 'terracourts',
    currency: 'UGX',
    jacuzziEnabled: false,
    sortOrder: 1,
    units: [
      // 5 Rentals (unfurnished/monthly): A1–A5
      { id: 'tc_a1', code: 'A1', name: 'A1', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'tc_a2', code: 'A2', name: 'A2', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'tc_a3', code: 'A3', name: 'A3', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'tc_a4', code: 'A4', name: 'A4', unitType: 'unfurnished', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'tc_a5', code: 'A5', name: 'A5', unitType: 'unfurnished', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      // 7 Apartments (serviced/nightly): R1–R7
      { id: 'tc_r1', code: 'R1', name: 'R1', unitType: 'serviced', floor: 1, bedrooms: 1, maxGuests: 2, nightlyRate: 0 },
      { id: 'tc_r2', code: 'R2', name: 'R2', unitType: 'serviced', floor: 1, bedrooms: 1, maxGuests: 2, nightlyRate: 0 },
      { id: 'tc_r3', code: 'R3', name: 'R3', unitType: 'serviced', floor: 1, bedrooms: 1, maxGuests: 2, nightlyRate: 0 },
      { id: 'tc_r4', code: 'R4', name: 'R4', unitType: 'serviced', floor: 2, bedrooms: 1, maxGuests: 2, nightlyRate: 0 },
      { id: 'tc_r5', code: 'R5', name: 'R5', unitType: 'serviced', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'tc_r6', code: 'R6', name: 'R6', unitType: 'serviced', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'tc_r7', code: 'R7', name: 'R7', unitType: 'serviced', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
    ],
  },
  {
    id: 'josen-bunga',
    name: 'Josen Bunga',
    slug: 'josen-bunga',
    currency: 'UGX',
    jacuzziEnabled: false,
    sortOrder: 2,
    units: [
      // 9 Rentals (unfurnished/monthly): Block A H1–H5, Block B H1–H4
      { id: 'jb_ba_h1', code: 'Block A H1', name: 'Block A H1', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'jb_ba_h2', code: 'Block A H2', name: 'Block A H2', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'jb_ba_h3', code: 'Block A H3', name: 'Block A H3', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'jb_ba_h4', code: 'Block A H4', name: 'Block A H4', unitType: 'unfurnished', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'jb_ba_h5', code: 'Block A H5', name: 'Block A H5', unitType: 'unfurnished', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'jb_bb_h1', code: 'Block B H1', name: 'Block B H1', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'jb_bb_h2', code: 'Block B H2', name: 'Block B H2', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'jb_bb_h3', code: 'Block B H3', name: 'Block B H3', unitType: 'unfurnished', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'jb_bb_h4', code: 'Block B H4', name: 'Block B H4', unitType: 'unfurnished', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      // 1 Apartment (serviced/nightly): A1
      { id: 'jb_a1', code: 'A1', name: 'A1', unitType: 'serviced', floor: 1, bedrooms: 1, maxGuests: 2, nightlyRate: 0 },
    ],
  },
  {
    id: 'hillcrest',
    name: 'Hillcrest',
    slug: 'hillcrest',
    currency: 'UGX',
    jacuzziEnabled: false,
    sortOrder: 3,
    units: [
      // 7 Rentals (unfurnished/monthly): H1–H7 named House 1–House 7
      { id: 'hc_h1', code: 'H1', name: 'House 1', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'hc_h2', code: 'H2', name: 'House 2', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'hc_h3', code: 'H3', name: 'House 3', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'hc_h4', code: 'H4', name: 'House 4', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'hc_h5', code: 'H5', name: 'House 5', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'hc_h6', code: 'H6', name: 'House 6', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'hc_h7', code: 'H7', name: 'House 7', unitType: 'unfurnished', floor: 1, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      // 6 Apartments (serviced/nightly): A1–A6
      { id: 'hc_a1', code: 'A1', name: 'A1', unitType: 'serviced', floor: 1, bedrooms: 1, maxGuests: 2, nightlyRate: 0 },
      { id: 'hc_a2', code: 'A2', name: 'A2', unitType: 'serviced', floor: 1, bedrooms: 1, maxGuests: 2, nightlyRate: 0 },
      { id: 'hc_a3', code: 'A3', name: 'A3', unitType: 'serviced', floor: 1, bedrooms: 1, maxGuests: 2, nightlyRate: 0 },
      { id: 'hc_a4', code: 'A4', name: 'A4', unitType: 'serviced', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'hc_a5', code: 'A5', name: 'A5', unitType: 'serviced', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
      { id: 'hc_a6', code: 'A6', name: 'A6', unitType: 'serviced', floor: 2, bedrooms: 2, maxGuests: 4, nightlyRate: 0 },
    ],
  },
  {
    id: 'pretoria-west',
    name: 'Pretoria West',
    slug: 'pretoria-west',
    currency: 'ZAR',
    jacuzziEnabled: false,
    sortOrder: 4,
    units: PRETORIA_WEST_UNITS,
  },
];

export const TOTAL_STARTER_UNITS_COUNT = STARTER_PROPERTIES.reduce(
  (sum, p) => sum + p.units.length,
  0,
);

export function getUnitTypeLabel(unitType?: UnitType | null): 'Apartment' | 'Rental' {
  return unitType === 'unfurnished' ? 'Rental' : 'Apartment';
}

export function getUnitTypePluralLabel(unitType?: UnitType | null): 'Apartments' | 'Rentals' {
  return unitType === 'unfurnished' ? 'Rentals' : 'Apartments';
}

export function formatUnitDisplayLabel(unit: Pick<ApartmentUnit, 'code' | 'name'>): string {
  const code = (unit.code || '').trim();
  const name = (unit.name || '').trim();
  if (name && name.toLowerCase() !== code.toLowerCase()) {
    return `${code} · ${name}`;
  }
  return code || name || 'Unit';
}

export function compareUnitsNaturally(a: Pick<ApartmentUnit, 'code'>, b: Pick<ApartmentUnit, 'code'>): number {
  return (a.code || '').localeCompare(b.code || '', undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

export interface StaffPermissions {
  canManageBookings: boolean;
  canManageHotTub: boolean;
  canViewFinances: boolean;
  canManageExpenses: boolean;
  canManageCustomers: boolean;
  canManageMaintenance: boolean;
  canExportBackups: boolean;
  canClearFlags?: boolean;
  canViewExtendedDurations?: boolean;
}

export const ALL_ADMIN_PERMISSIONS: StaffPermissions = {
  canManageBookings: true,
  canManageHotTub: true,
  canViewFinances: true,
  canManageExpenses: true,
  canManageCustomers: true,
  canManageMaintenance: true,
  canExportBackups: true,
  canClearFlags: true,
  canViewExtendedDurations: true,
};

export const DEFAULT_STAFF_PERMISSIONS: StaffPermissions = {
  canManageBookings: true,
  canManageHotTub: true,
  canViewFinances: true,
  canManageExpenses: true,
  canManageCustomers: true,
  canManageMaintenance: true,
  canExportBackups: false,
  canClearFlags: false,
  canViewExtendedDurations: false,
};

export const DEFAULT_WORKER_PERMISSIONS: StaffPermissions = DEFAULT_STAFF_PERMISSIONS;

export const DEFAULT_MANAGER_PERMISSIONS: StaffPermissions = {
  canManageBookings: true,
  canManageHotTub: true,
  canViewFinances: true,
  canManageExpenses: true,
  canManageCustomers: true,
  canManageMaintenance: true,
  canExportBackups: false,
  canClearFlags: false,
  canViewExtendedDurations: true,
};

export const PERMISSION_DEFINITIONS: {
  key: keyof StaffPermissions;
  label: string;
}[] = [
  { key: 'canManageBookings', label: 'Book Units' },
  { key: 'canManageHotTub', label: 'Jacuzzi' },
  { key: 'canViewFinances', label: 'See Money & Reports' },
  { key: 'canManageExpenses', label: 'Add Expenses' },
  { key: 'canManageCustomers', label: 'Guest List' },
  { key: 'canManageMaintenance', label: 'Key Contacts' },
  { key: 'canExportBackups', label: 'Save Backups' },
];

export type StaffRole = 'admin' | 'manager' | 'staff' | 'worker';

export function getRoleLabel(role?: StaffRole | null): string {
  if (role === 'admin') return 'Admin';
  if (role === 'manager') return 'Manager';
  return 'Staff';
}

export function isStaffRole(role?: StaffRole | null): boolean {
  return role === 'staff' || role === 'worker';
}

export interface SoftDeleteFields {
  isDeleted?: boolean;
  deletedBy?: string;
  deletedByUid?: string;
  deletedAt?: Timestamp | string | null;
}

export interface DuplicateFlagFields {
  duplicateFlag?: boolean;
  duplicateReason?: string;
  duplicateClearedBy?: string;
}

export interface EditFlagFields {
  editFlag?: boolean;
  lastEditedBy?: string;
  lastEditedByUid?: string;
  lastEditedAt?: Timestamp | string | null;
  lastEditSummary?: string;
  editClearedBy?: string;
  previousSnapshot?: Record<string, unknown> | null;
  editLinkedCreatedId?: string | null;
}

export interface StaffMember {
  id: string;
  uid: string;
  username?: string;
  email: string;
  displayName: string;
  role: StaffRole;
  active: boolean;
  permissions: StaffPermissions;
  propertyIds?: string[];
  inviteId?: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export interface StaffInvite {
  id: string;
  email: string;
  displayName: string;
  role: StaffRole;
  permissions: StaffPermissions;
  propertyIds?: string[];
  status: 'pending' | 'accepted' | 'revoked';
  invitedBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export interface AccessRequest {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  note: string;
  status: 'pending' | 'approved' | 'declined';
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export type UnitStatus = 'available' | 'occupied' | 'cleaning' | 'maintenance';
export type UnitType = 'serviced' | 'unfurnished';

export interface ApartmentUnit {
  id: string;
  name: string;
  code: string;
  unitType?: UnitType;
  floor: number;
  bedrooms: number;
  maxGuests: number;
  nightlyRate: number;
  status: UnitStatus;
  notes: string;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export type BookingPaymentMethod = 'cash' | 'credit_card' | 'bank_transfer' | 'credit_tab';
export type BookingPaymentStatus = 'paid' | 'partial' | 'pending_credit' | 'refunded';
export type BookingStatus = 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled';

export interface Booking extends SoftDeleteFields, DuplicateFlagFields, EditFlagFields {
  id: string;
  unitId: string;
  unitName: string;
  customerId: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guestCount: number;
  totalAmount: number;
  amountPaid: number;
  paymentMethod: BookingPaymentMethod;
  paymentStatus: BookingPaymentStatus;
  status: BookingStatus;
  loggedBy?: string;
  notes: string;
  transferredToUnitName?: string | null;
  transferredToBookingId?: string | null;
  transferredFromUnitName?: string | null;
  transferredFromBookingId?: string | null;
  saleDate?: string | null;
  extendedFromBookingId?: string | null;
  extendedToBookingId?: string | null;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export function getBookingSaleDate(b: Booking): string {
  const raw = (b.saleDate || '').trim();
  if (raw && ISO_DATE_PATTERN.test(raw)) return raw;
  return b.checkIn;
}

export function isExtensionBooking(b: Booking): boolean {
  return Boolean((b.extendedFromBookingId || '').trim());
}

export function getBookingTransferTo(b: Booking): string | null {
  const direct = (b.transferredToUnitName || '').trim();
  if (direct) return direct;
  const summaryMatch = (b.lastEditSummary || '').match(/Transferred to Room ([^\s·]+) from/i);
  return summaryMatch ? summaryMatch[1] : null;
}

export function getBookingTransferFrom(b: Booking): string | null {
  const direct = (b.transferredFromUnitName || '').trim();
  if (direct) return direct;
  const noteMatch = (b.notes || '').match(/^Transferred from Room ([^\s·]+)/i);
  return noteMatch ? noteMatch[1] : null;
}

export type HotTubPaymentMethod = 'complimentary' | 'cash' | 'credit_card' | 'credit_tab';
export type HotTubPaymentStatus = 'paid' | 'pending_credit' | 'complimentary';
export type HotTubStatus = 'booked' | 'in_use' | 'completed' | 'cancelled';

export interface HotTubBooking extends SoftDeleteFields, DuplicateFlagFields, EditFlagFields {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  unitId: string;
  unitName: string;
  guestName: string;
  guestCount: number;
  fee: number;
  paymentMethod: HotTubPaymentMethod;
  paymentStatus: HotTubPaymentStatus;
  status: HotTubStatus;
  sanitized: boolean;
  notes: string;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export type BuiltInExpenseCategory =
  | 'power'
  | 'water'
  | 'wifi'
  | 'maintenance'
  | 'housekeeping'
  | 'hot_tub'
  | 'staff'
  | 'taxes_insurance'
  | 'marketing'
  | 'other';

export type ExpenseCategory = BuiltInExpenseCategory | (string & {});

export interface CustomExpenseCategory {
  id: string;
  name: string;
  slug: string;
  createdBy: string;
  createdAt?: Timestamp | string | null;
}

export type ExpensePaymentMethod = 'cash' | 'credit_card' | 'bank_transfer' | 'credit_account';
export type ExpensePaymentStatus = 'paid' | 'unpaid_credit';

export interface ExpenseLineItem {
  description: string;
  amount: number;
}

export interface Expense extends SoftDeleteFields, DuplicateFlagFields, EditFlagFields {
  id: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  date: string;
  paymentMethod: ExpensePaymentMethod;
  paymentStatus: ExpensePaymentStatus;
  vendor: string;
  lineItems?: ExpenseLineItem[];
  repairDuration?: string;
  maintenanceTicketId?: string;
  loggedBy?: string;
  notes: string;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export function summarizeExpenseLineItems(items: ExpenseLineItem[]): string {
  const valid = items
    .map((item) => item.description.trim())
    .filter((desc) => desc.length > 0);
  if (valid.length === 0) return '';
  if (valid.length === 1) return clampStr(valid[0], BLUEPRINT_LIMITS.expenseTitleMax);
  if (valid.length === 2) return clampStr(`${valid[0]} & ${valid[1]}`, BLUEPRINT_LIMITS.expenseTitleMax);
  return clampStr(
    `${valid[0]}, ${valid[1]} & ${valid.length - 2} more`,
    BLUEPRINT_LIMITS.expenseTitleMax,
  );
}

export interface Customer extends SoftDeleteFields, EditFlagFields {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  idNumber: string;
  address: string;
  preferences: string;
  vip: boolean;
  notes: string;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export type MaintenancePriority = 'low' | 'medium' | 'high' | 'urgent';
export type MaintenanceStatus = 'open' | 'in_progress' | 'waiting_parts' | 'resolved';

export interface MaintenanceTicket extends SoftDeleteFields, EditFlagFields {
  id: string;
  title: string;
  location: string;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  assignedContact: string;
  estimatedCost: number;
  notes: string;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export type ContactTrade =
  | 'plumbing'
  | 'electrical'
  | 'hot_tub'
  | 'hvac'
  | 'locksmith'
  | 'housekeeping'
  | 'security'
  | 'general'
  | 'emergency';

export interface KeyContact extends SoftDeleteFields, EditFlagFields {
  id: string;
  name: string;
  company: string;
  trade: ContactTrade;
  phone: string;
  email: string;
  isEmergency: boolean;
  notes: string;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export interface BackupLog {
  id: string;
  type: 'local_json' | 'csv_export' | 'local_storage_sync' | 'json_restore';
  recordCount: number;
  performedBy: string;
  performedByName: string;
  notes: string;
  createdAt?: Timestamp | string | null;
}

export interface DailyChecklistTaskEntry {
  done: boolean;
  by: string;
  at: string;
}

export interface DailyChecklist {
  id: string;
  date: string;
  tasks: Record<string, DailyChecklistTaskEntry>;
  yakaUnits?: string;
  managementNote: string;
  managementNoteBy?: string;
  managementNoteAt?: string;
  lastUpdatedBy: string;
  lastUpdatedByUid: string;
  createdBy: string;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export interface DailyChecklistTaskDef {
  id: string;
  label: string;
  section: 'morning_property' | 'utilities_facilities' | 'guests_handover';
}

export const DAILY_CHECKLIST_SECTIONS: {
  id: DailyChecklistTaskDef['section'];
  title: string;
  tasks: { id: string; label: string; requiresJacuzzi?: boolean }[];
}[] = [
  {
    id: 'morning_property',
    title: 'Morning & Property',
    tasks: [
      { id: 'morning_security', label: 'Morning security inspection completed' },
      { id: 'gates_access', label: 'Gates & access points checked' },
      { id: 'stairs_corridors', label: 'Staircases, corridors & handrails cleaned' },
      { id: 'compound_parking', label: 'Compound & parking cleaned' },
      { id: 'plants_watered', label: 'Plants checked & watered' },
    ],
  },
  {
    id: 'utilities_facilities',
    title: 'Utilities & Facilities',
    tasks: [
      { id: 'water_yaka', label: 'Water leaks & Yaka balance checked' },
      { id: 'rooftop_jacuzzi', label: 'Jacuzzi checked & clean', requiresJacuzzi: true },
      { id: 'garbage_collection', label: 'Garbage collection checked' },
    ],
  },
  {
    id: 'guests_handover',
    title: 'Guests & Handover',
    tasks: [
      { id: 'checkins_checkouts', label: 'Check-ins & check-outs handled' },
      { id: 'guest_requests', label: 'Guest requests attended to' },
      { id: 'visitor_payments', label: 'Visitor register & payments updated' },
      { id: 'maintenance_reported', label: 'Maintenance issues reported' },
      { id: 'handover_complete', label: 'Outstanding matters handed over' },
    ],
  },
];

export function getDailyChecklistSections(jacuzziEnabled: boolean) {
  return DAILY_CHECKLIST_SECTIONS.map((section) => ({
    ...section,
    tasks: section.tasks.filter((t) => jacuzziEnabled || !t.requiresJacuzzi),
  })).filter((section) => section.tasks.length > 0);
}

export function getDailyChecklistTasks(jacuzziEnabled: boolean): DailyChecklistTaskDef[] {
  return getDailyChecklistSections(jacuzziEnabled).flatMap((section) =>
    section.tasks.map((task) => ({
      id: task.id,
      label: task.label,
      section: section.id,
    })),
  );
}

export const DAILY_CHECKLIST_TASKS: DailyChecklistTaskDef[] = getDailyChecklistTasks(true);

export const EXPENSE_CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: 'power', label: 'Power' },
  { value: 'water', label: 'Water' },
  { value: 'wifi', label: 'Wi-Fi' },
  { value: 'maintenance', label: 'Repairs & Maintenance' },
  { value: 'housekeeping', label: 'Cleaning & Laundry' },
  { value: 'staff', label: 'Staff Pay' },
  { value: 'hot_tub', label: 'Jacuzzi Supplies' },
  { value: 'taxes_insurance', label: 'Taxes & Insurance' },
  { value: 'marketing', label: 'Advertising' },
  { value: 'other', label: 'Other' },
];

export function normalizeExpenseCategory(category: string | undefined): ExpenseCategory {
  if (!category || category === 'utilities') return 'other';
  return category as ExpenseCategory;
}

export function slugifyExpenseCategory(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.expenseCategoryMax);
  return cleaned || 'custom_category';
}

export function getExpenseCategoryLabel(
  category: ExpenseCategory | string,
  customCategories: CustomExpenseCategory[] = [],
): string {
  const normalized = normalizeExpenseCategory(category);
  const found = EXPENSE_CATEGORIES.find((c) => c.value === normalized);
  if (found) return found.label;
  const custom = customCategories.find((c) => c.slug === normalized || c.name === normalized);
  if (custom) return custom.name;
  if (!normalized) return 'Other';
  return normalized
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export const CONTACT_TRADES: { value: ContactTrade; label: string }[] = [
  { value: 'emergency', label: 'Emergency (24/7)' },
  { value: 'plumbing', label: 'Plumber' },
  { value: 'electrical', label: 'Electrician' },
  { value: 'hot_tub', label: 'Jacuzzi Tech' },
  { value: 'hvac', label: 'AC & Cooling' },
  { value: 'locksmith', label: 'Keys & Locks' },
  { value: 'housekeeping', label: 'Cleaning' },
  { value: 'security', label: 'Security' },
  { value: 'general', label: 'Handyman' },
];

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  credit_card: 'Card',
  bank_transfer: 'Mobile Money / Bank',
  credit_tab: 'Pay Later',
  credit_account: 'Supplier Credit',
  complimentary: 'Free',
};

let activeCurrencyCode: CurrencyCode = 'UGX';

export function setActiveCurrencyCode(currency: CurrencyCode): void {
  activeCurrencyCode = currency === 'ZAR' ? 'ZAR' : 'UGX';
}

export function getActiveCurrencyCode(): CurrencyCode {
  return activeCurrencyCode;
}

export function formatCurrency(
  amount: number,
  currency: CurrencyCode = activeCurrencyCode,
): string {
  const code: CurrencyCode = currency === 'ZAR' ? 'ZAR' : 'UGX';
  const value = Math.round(amount || 0);
  const absFormatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(Math.abs(value));
  return value < 0 ? `-${code} ${absFormatted}` : `${code} ${absFormatted}`;
}

export function formatCompactUGX(
  amount: number,
  currency: CurrencyCode = activeCurrencyCode,
): string {
  const code: CurrencyCode = currency === 'ZAR' ? 'ZAR' : 'UGX';
  const value = Math.round(amount || 0);
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    const m = abs / 1_000_000;
    return `${sign}${code} ${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return formatCurrency(value, code);
}

export const formatCompactCurrency = formatCompactUGX;

export interface StayPricing {
  isMonthly: boolean;
  nights: number;
  billingUnits: number;
  unitLabel: string;
  rateLabel: string;
  rateTitle: string;
  total: number;
}

function getExactCalendarMonths(checkIn: string, checkOut: string): number | null {
  try {
    const start = parseISO(checkIn);
    if (Number.isNaN(start.getTime())) return null;
    for (let m = 1; m <= 60; m += 1) {
      if (format(addMonths(start, m), 'yyyy-MM-dd') === checkOut) {
        return m;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function getDefaultCheckOutForUnit(checkIn: string, unitType?: UnitType): string {
  try {
    const start = parseISO(checkIn);
    if (Number.isNaN(start.getTime())) return checkIn;
    if (unitType === 'unfurnished') {
      return format(addMonths(start, 1), 'yyyy-MM-dd');
    }
    return format(addDays(start, 1), 'yyyy-MM-dd');
  } catch {
    return checkIn;
  }
}

export function calculateStayPricing(
  checkIn: string,
  checkOut: string,
  rate: number,
  unitType?: UnitType,
): StayPricing {
  let nights = 1;
  try {
    const diff = differenceInCalendarDays(parseISO(checkOut), parseISO(checkIn));
    nights = Math.max(1, Number.isFinite(diff) ? diff : 1);
  } catch {
    nights = 1;
  }

  const safeRate = Math.max(0, Number(rate) || 0);
  if (unitType === 'unfurnished') {
    const exactMonths = getExactCalendarMonths(checkIn, checkOut);
    if (exactMonths !== null) {
      return {
        isMonthly: true,
        nights,
        billingUnits: exactMonths,
        unitLabel: exactMonths === 1 ? '1 month' : `${exactMonths} months`,
        rateLabel: '/month',
        rateTitle: 'Monthly Rate',
        total: Math.round(safeRate * exactMonths),
      };
    }
    const approxMonths = Math.max(0.1, Math.round((nights / 30) * 10) / 10);
    return {
      isMonthly: true,
      nights,
      billingUnits: approxMonths,
      unitLabel: approxMonths === 1 ? '1 month' : `${approxMonths} months`,
      rateLabel: '/month',
      rateTitle: 'Monthly Rate',
      total: Math.round((safeRate * nights) / 30),
    };
  }

  return {
    isMonthly: false,
    nights,
    billingUnits: nights,
    unitLabel: nights === 1 ? '1 night' : `${nights} nights`,
    rateLabel: '/night',
    rateTitle: 'Nightly Rate',
    total: Math.round(safeRate * nights),
  };
}

export function deriveUnitRateFromTotal(
  checkIn: string,
  checkOut: string,
  totalAmount: number,
  unitType?: UnitType,
): number {
  const safeTotal = Math.max(0, Number(totalAmount) || 0);
  let nights = 1;
  try {
    const diff = differenceInCalendarDays(parseISO(checkOut), parseISO(checkIn));
    nights = Math.max(1, Number.isFinite(diff) ? diff : 1);
  } catch {
    nights = 1;
  }

  if (unitType === 'unfurnished') {
    const exactMonths = getExactCalendarMonths(checkIn, checkOut);
    if (exactMonths !== null && exactMonths > 0) {
      return Math.round(safeTotal / exactMonths);
    }
    return Math.round((safeTotal * 30) / nights);
  }

  return Math.round(safeTotal / nights);
}

export function formatTimestamp(ts?: Timestamp | string | null): string {
  if (!ts) return '—';
  if (typeof ts === 'string') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? ts : d.toLocaleString();
  }
  if (typeof ts === 'object' && 'toDate' in ts && typeof ts.toDate === 'function') {
    return ts.toDate().toLocaleString();
  }
  return '—';
}

export function getWeekBoundsIso(referenceDate: Date = new Date()): { start: string; end: string } {
  const weekStart = startOfWeek(referenceDate, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(referenceDate, { weekStartsOn: 1 });
  return {
    start: format(weekStart, 'yyyy-MM-dd'),
    end: format(weekEnd, 'yyyy-MM-dd'),
  };
}

export function formatDateGroupHeader(isoDate: string, todayIso?: string): string {
  if (!isoDate) return 'No Date';
  const refToday = todayIso || format(new Date(), 'yyyy-MM-dd');
  try {
    const parsed = parseISO(isoDate);
    if (Number.isNaN(parsed.getTime())) return isoDate;
    const todayDate = parseISO(refToday);
    const yesterdayIso = format(subDays(todayDate, 1), 'yyyy-MM-dd');
    if (isoDate === refToday) return `Today · ${format(parsed, 'd MMM')}`;
    if (isoDate === yesterdayIso) return `Yesterday · ${format(parsed, 'd MMM')}`;
    const sameYear = parsed.getFullYear() === todayDate.getFullYear();
    return sameYear ? format(parsed, 'EEE, d MMM') : format(parsed, 'EEE, d MMM yyyy');
  } catch {
    return isoDate;
  }
}

export function buildEditDiffSummary(
  changes: { label: string; before: string; after: string }[],
): string {
  const parts: string[] = [];
  for (const item of changes) {
    const b = (item.before || '').trim();
    const a = (item.after || '').trim();
    if (b === a) continue;
    parts.push(`${item.label}: ${b || '-'} -> ${a || '-'}`);
  }
  return clampStr(parts.join(' | '), 240);
}

export function isOwnerProfile(staff: StaffMember | null): boolean {
  return Boolean(
    staff &&
      staff.active &&
      (staff.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL,
  );
}

export function isAdminProfile(staff: StaffMember | null): boolean {
  return Boolean(
    staff &&
      staff.active &&
      (staff.role === 'admin' || (staff.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL),
  );
}

export function isManagerOrAdmin(staff: StaffMember | null): boolean {
  return Boolean(
    staff &&
      staff.active &&
      (isAdminProfile(staff) || staff.role === 'manager'),
  );
}

export function canManageTeam(staff: StaffMember | null): boolean {
  return isOwnerProfile(staff);
}

export function getAssignedPropertyId(staff: StaffMember | null): string {
  if (!staff || !staff.active || isAdminProfile(staff)) return '';
  if (!Array.isArray(staff.propertyIds)) return '';
  const first = staff.propertyIds.find((id) => typeof id === 'string' && id.trim().length > 0);
  return first ? first.trim() : '';
}

export function canAccessProperty(staff: StaffMember | null, propertyId: string): boolean {
  if (!staff || !staff.active || !propertyId) return false;
  if (isAdminProfile(staff)) return true;
  const assignedId = getAssignedPropertyId(staff);
  return Boolean(assignedId && assignedId === propertyId);
}

export function getAccessibleProperties(
  staff: StaffMember | null,
  properties: PropertyRecord[],
): PropertyRecord[] {
  if (!staff || !staff.active) return [];
  const sorted = [...properties]
    .filter((p) => p.active !== false)
    .sort((a, b) => (a.sortOrder || 99) - (b.sortOrder || 99) || a.name.localeCompare(b.name));
  if (isAdminProfile(staff)) return sorted;
  const assignedId = getAssignedPropertyId(staff);
  if (!assignedId) return [];
  return sorted.filter((p) => p.id === assignedId).slice(0, 1);
}

export function getPermissionsForRole(role: StaffRole): StaffPermissions {
  if (role === 'admin') return { ...ALL_ADMIN_PERMISSIONS };
  if (role === 'manager') return { ...DEFAULT_MANAGER_PERMISSIONS };
  return { ...DEFAULT_STAFF_PERMISSIONS };
}

export function canViewReports(staff: StaffMember | null): boolean {
  return Boolean(staff && staff.active);
}

export function canStaff(
  staff: StaffMember | null,
  perm?: keyof StaffPermissions,
): boolean {
  if (!staff || !staff.active) return false;
  if (isAdminProfile(staff)) return true;

  if (staff.role === 'manager') {
    if (perm === 'canClearFlags') return false;
    return true;
  }

  // Staff (and legacy 'worker'): daily operations + Money/Expenses limited to Today & Week
  if (
    perm === 'canExportBackups' ||
    perm === 'canClearFlags' ||
    perm === 'canViewExtendedDurations'
  ) {
    return false;
  }
  return true;
}

export function canViewMoreDurations(staff: StaffMember | null): boolean {
  return isManagerOrAdmin(staff);
}

export function canClearAudit(staff: StaffMember | null): boolean {
  return isAdminProfile(staff);
}

// =========================================================
// DUPLICATE ENTRY DETECTION HELPERS
// =========================================================
function normText(s: string | undefined): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isoDayDiff(a: string, b: string): number {
  if (!a || !b) return 999;
  const da = new Date(`${a}T00:00:00Z`).getTime();
  const db = new Date(`${b}T00:00:00Z`).getTime();
  if (Number.isNaN(da) || Number.isNaN(db)) return 999;
  return Math.abs(Math.round((da - db) / 86_400_000));
}

export function findDuplicateExpenseMatch(
  candidate: { title: string; category: string; amount: number; date: string },
  existing: Expense[],
  ignoreId?: string,
): { matchId: string; reason: string } | null {
  const cTitle = normText(candidate.title);
  const cCat = normalizeExpenseCategory(candidate.category);
  const cAmt = Math.round(candidate.amount || 0);
  if (cAmt <= 0) return null;

  for (const e of existing) {
    if (e.isDeleted || e.id === ignoreId) continue;
    if (Math.round(e.amount || 0) !== cAmt) continue;
    const eTitle = normText(e.title);
    const eCat = normalizeExpenseCategory(e.category);
    const sameTitle =
      cTitle.length > 0 && (cTitle === eTitle || cTitle.includes(eTitle) || eTitle.includes(cTitle));

    if (e.date === candidate.date && (eCat === cCat || sameTitle)) {
      return {
        matchId: e.id,
        reason: `Matches "${e.title}" (${formatCurrency(e.amount)} on ${e.date})`,
      };
    }
    if (sameTitle && isoDayDiff(e.date, candidate.date) <= 1) {
      return {
        matchId: e.id,
        reason: `Matches "${e.title}" (${formatCurrency(e.amount)} on ${e.date})`,
      };
    }
  }
  return null;
}

export function findDuplicateBookingMatch(
  candidate: { guestName: string; checkIn: string; checkOut: string; unitId?: string },
  existing: Booking[],
  ignoreId?: string,
): { matchId: string; reason: string } | null {
  const cName = normText(candidate.guestName);
  if (!cName || !candidate.checkIn) return null;

  for (const b of existing) {
    if (b.isDeleted || b.status === 'cancelled' || b.id === ignoreId) continue;
    if (normText(b.guestName) === cName && b.checkIn === candidate.checkIn) {
      return {
        matchId: b.id,
        reason: `Same guest & check-in date as Unit ${b.unitName}`,
      };
    }
  }
  return null;
}

export function findDuplicateHotTubMatch(
  candidate: { date: string; startTime: string; guestName: string; unitId?: string; fee: number },
  existing: HotTubBooking[],
  ignoreId?: string,
): { matchId: string; reason: string } | null {
  const cName = normText(candidate.guestName);
  if (!candidate.date || !candidate.startTime) return null;

  for (const h of existing) {
    if (h.isDeleted || h.status === 'cancelled' || h.id === ignoreId) continue;
    if (h.date !== candidate.date || h.startTime !== candidate.startTime) continue;
    const sameGuest = cName.length > 0 && normText(h.guestName) === cName;
    const sameUnit = Boolean(candidate.unitId && h.unitId === candidate.unitId);
    const sameFee = candidate.fee > 0 && Math.round(h.fee || 0) === Math.round(candidate.fee);
    if (sameGuest || sameUnit || sameFee) {
      return {
        matchId: h.id,
        reason: `Matches ${h.guestName} on ${h.date} at ${h.startTime}`,
      };
    }
  }
  return null;
}

export interface DuplicateFlagInfo {
  reason: string;
  siblingIds: string[];
}

export function buildExpenseDuplicateMap(expenses: Expense[]): Map<string, DuplicateFlagInfo> {
  const map = new Map<string, DuplicateFlagInfo>();
  const active = expenses.filter((e) => !e.isDeleted && !e.duplicateClearedBy);
  const byAmount = new Map<number, Expense[]>();
  for (const e of active) {
    const amt = Math.round(e.amount || 0);
    if (amt <= 0) continue;
    const bucket = byAmount.get(amt);
    if (bucket) bucket.push(e);
    else byAmount.set(amt, [e]);
  }

  for (const e of active) {
    const siblings: string[] = [];
    let reason = e.duplicateFlag ? e.duplicateReason || 'Possible double entry' : '';
    const candidates = byAmount.get(Math.round(e.amount || 0)) || [];
    for (const other of candidates) {
      if (other.id === e.id) continue;
      const match = findDuplicateExpenseMatch(
        { title: e.title, category: e.category, amount: e.amount, date: e.date },
        [other],
        e.id,
      );
      if (match) {
        siblings.push(other.id);
        if (!reason) reason = match.reason;
      }
    }
    if (reason) {
      map.set(e.id, { reason, siblingIds: siblings });
    }
  }
  return map;
}

export function buildBookingDuplicateMap(bookings: Booking[]): Map<string, DuplicateFlagInfo> {
  const map = new Map<string, DuplicateFlagInfo>();
  const active = bookings.filter(
    (b) => !b.isDeleted && b.status !== 'cancelled' && !b.duplicateClearedBy,
  );
  const byGuestAndCheckIn = new Map<string, Booking[]>();
  for (const b of active) {
    const cName = normText(b.guestName);
    if (!cName || !b.checkIn) continue;
    const key = `${cName}|${b.checkIn}`;
    const bucket = byGuestAndCheckIn.get(key);
    if (bucket) bucket.push(b);
    else byGuestAndCheckIn.set(key, [b]);
  }

  for (const b of active) {
    const siblings: string[] = [];
    let reason = b.duplicateFlag ? b.duplicateReason || 'Possible double entry' : '';
    const cName = normText(b.guestName);
    const candidates =
      cName && b.checkIn ? byGuestAndCheckIn.get(`${cName}|${b.checkIn}`) || [] : [];
    for (const other of candidates) {
      if (other.id === b.id) continue;
      siblings.push(other.id);
      if (!reason) {
        reason = `Same guest & check-in date as Unit ${other.unitName}`;
      }
    }
    if (reason) {
      map.set(b.id, { reason, siblingIds: siblings });
    }
  }
  return map;
}

export function buildHotTubDuplicateMap(slots: HotTubBooking[]): Map<string, DuplicateFlagInfo> {
  const map = new Map<string, DuplicateFlagInfo>();
  const active = slots.filter(
    (h) => !h.isDeleted && h.status !== 'cancelled' && !h.duplicateClearedBy,
  );
  const bySlot = new Map<string, HotTubBooking[]>();
  for (const h of active) {
    if (!h.date || !h.startTime) continue;
    const key = `${h.date}|${h.startTime}`;
    const bucket = bySlot.get(key);
    if (bucket) bucket.push(h);
    else bySlot.set(key, [h]);
  }

  for (const h of active) {
    const siblings: string[] = [];
    let reason = h.duplicateFlag ? h.duplicateReason || 'Possible double entry' : '';
    const candidates = h.date && h.startTime ? bySlot.get(`${h.date}|${h.startTime}`) || [] : [];
    for (const other of candidates) {
      if (other.id === h.id) continue;
      const match = findDuplicateHotTubMatch(
        {
          date: h.date,
          startTime: h.startTime,
          guestName: h.guestName,
          unitId: h.unitId,
          fee: h.fee,
        },
        [other],
        h.id,
      );
      if (match) {
        siblings.push(other.id);
        if (!reason) reason = match.reason;
      }
    }
    if (reason) {
      map.set(h.id, { reason, siblingIds: siblings });
    }
  }
  return map;
}

export function formatFriendlySaveError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  let inner = raw;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.error === 'string') {
      inner = parsed.error;
    }
  } catch {
    // not JSON
  }
  const lower = inner.toLowerCase();
  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission_denied')
  ) {
    return 'Could not save changes — please check that all required fields (dates, unit, and amounts) are filled in correctly and that you have access to this property.';
  }
  if (lower.includes('network') || lower.includes('offline')) {
    return 'Could not reach the server. Please check your internet connection and try again.';
  }
  if (lower.includes('quota')) {
    return 'Daily database quota exceeded. Please try again after the quota resets.';
  }
  return inner.trim() || 'Could not save changes. Please check the fields and try again.';
}

export type DerivedStayStage =
  | 'cancelled'
  | 'booked'
  | 'arriving_today'
  | 'occupied'
  | 'leaving_today'
  | 'completed';

export function getBookingStayStage(
  booking: Pick<Booking, 'checkIn' | 'checkOut' | 'status'>,
  referenceDateIso: string = format(new Date(), 'yyyy-MM-dd'),
): DerivedStayStage {
  if (booking.status === 'cancelled') return 'cancelled';
  if (referenceDateIso < booking.checkIn) return 'booked';
  if (referenceDateIso === booking.checkIn) return 'arriving_today';
  if (referenceDateIso === booking.checkOut) return 'leaving_today';
  if (referenceDateIso > booking.checkOut) return 'completed';
  return 'occupied';
}

export function getBookingStayLabel(
  booking: Pick<
    Booking,
    | 'checkIn'
    | 'checkOut'
    | 'status'
    | 'extendedFromBookingId'
    | 'extendedToBookingId'
    | 'transferredFromUnitName'
    | 'transferredToUnitName'
    | 'notes'
    | 'lastEditSummary'
  >,
  referenceDateIso: string = format(new Date(), 'yyyy-MM-dd'),
): string {
  const stage = getBookingStayStage(booking, referenceDateIso);
  switch (stage) {
    case 'cancelled':
      return 'Cancelled';
    case 'booked':
      return 'Booked';
    case 'arriving_today':
      if ((booking.extendedFromBookingId || '').trim()) return 'Extended';
      if (getBookingTransferFrom(booking as Booking)) return 'Transfer';
      return 'Arriving today';
    case 'occupied':
      return 'Occupied';
    case 'leaving_today':
      if ((booking.extendedToBookingId || '').trim()) return 'Extended';
      if (getBookingTransferTo(booking as Booking)) return 'Transfer';
      return 'Leaving today';
    case 'completed':
      return 'Completed';
  }
}
