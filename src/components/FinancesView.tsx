import React, { useEffect, useMemo, useState } from 'react';
import { endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import {
  AlertTriangle,
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { MoneySubHeader, MoneyViewId } from '../App';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  clearDuplicateFlag,
  clearEditFlag,
  createCustomExpenseCategory,
  createExpense,
  deleteCustomExpenseCategory,
  permanentlyClearRecord,
  restoreDeletedRecord,
  revertEditedRecord,
  softDeleteRecord,
  updateBooking,
  updateExpense,
  updateHotTubBooking,
  updateMaintenanceTicket,
} from '../lib/vismaService';
import {
  Booking,
  BookingPaymentMethod,
  buildBookingDuplicateMap,
  buildEditDiffSummary,
  buildExpenseDuplicateMap,
  buildHotTubDuplicateMap,
  calculateStayPricing,
  canClearAudit,
  canStaff,
  canViewMoreDurations,
  compareUnitsNaturally,
  isAdminProfile,
  deriveUnitRateFromTotal,
  Expense,
  EXPENSE_CATEGORIES,
  ExpenseCategory,
  ExpenseLineItem,
  ExpensePaymentStatus,
  findDuplicateExpenseMatch,
  formatCurrency,
  formatDateGroupHeader,
  formatFriendlySaveError,
  formatTimestamp,
  formatUnitDisplayLabel,
  getBookingSaleDate,
  getBookingTransferFrom,
  getExpenseCategoryLabel,
  getWeekBoundsIso,
  HotTubBooking,
  HotTubPaymentStatus,
  HotTubStatus,
  isExtensionBooking,
  isManagerOrAdmin,
  MaintenanceTicket,
  normalizeExpenseCategory,
  slugifyExpenseCategory,
  summarizeExpenseLineItems,
} from '../types/visma';
import { BookingSummarySheet } from './BookingSummarySheet';
import { ModalSheet } from './ModalSheet';
import { UgxInput } from './UgxInput';

type DurationId = 'today' | 'this_week' | 'this_month' | 'all_time' | 'custom';
type SalesFilterId = 'all' | 'rooms' | 'serviced' | 'unfurnished' | 'hottub';
type SalesCategoryFilter = 'all' | 'serviced' | 'unfurnished' | 'jacuzzi' | 'unpaid';
type ExpensesDrillView = 'summary' | 'all' | 'unpaid' | 'category';

interface SaleLedgerRow {
  key: string;
  kind: 'room' | 'hottub';
  id: string;
  date: string;
  guestName: string;
  unitLabel: string;
  roomType?: 'serviced' | 'unfurnished';
  amount: number;
  paid: number;
  owed: number;
  isComplimentary: boolean;
  metaLine: string;
  loggedBy: string;
  hasEditFlag: boolean;
  searchHaystack: string;
  booking?: Booking;
  hotTub?: HotTubBooking;
}

interface CashLedgerRow {
  id: string;
  sourceKind: 'room' | 'hottub' | 'expense';
  sourceId: string;
  date: string;
  label: string;
  meta: string;
  metaSecondary?: string;
  amount: number;
  direction: 'in' | 'out';
}

function groupByDateDesc<T>(items: T[], getDate: (item: T) => string): { date: string; items: T[] }[] {
  const sorted = [...items].sort((a, b) => (getDate(b) || '').localeCompare(getDate(a) || ''));
  const groups: { date: string; items: T[] }[] = [];
  for (const item of sorted) {
    const d = getDate(item) || '';
    const last = groups[groups.length - 1];
    if (last && last.date === d) {
      last.items.push(item);
    } else {
      groups.push({ date: d, items: [item] });
    }
  }
  return groups;
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  credit_card: 'Card / Mobile Money',
  bank_transfer: 'Bank Transfer',
  credit_tab: 'Pay Later',
  complimentary: 'Complimentary',
};

interface FinancesViewProps {
  openAddOnMount?: boolean;
  initialExpenseCategory?: ExpenseCategory;
  onQuickIntentHandled?: () => void;
  resetSignal?: number;
  initialView?: MoneyViewId;
  initialSalesFilter?: SalesFilterId;
  onSubHeaderChange?: (header: MoneySubHeader | null) => void;
}

export function FinancesView({
  openAddOnMount,
  initialExpenseCategory,
  onQuickIntentHandled,
  resetSignal = 0,
  initialView = 'overview',
  initialSalesFilter = 'all',
  onSubHeaderChange,
}: FinancesViewProps) {
  const { staffProfile } = useAuth();
  const {
    activePropertyId,
    activeCurrency,
    jacuzziEnabled,
    units,
    bookings,
    hotTubBookings,
    expenses,
    maintenanceTickets,
    customExpenseCategories,
  } = useVismaData();

  const isAdmin = isAdminProfile(staffProfile);
  const canSeeProfitAndCashFlow = isManagerOrAdmin(staffProfile);
  const canSeeMoreDurations = canViewMoreDurations(staffProfile);
  const canClear = canClearAudit(staffProfile);
  const canManageExpenses = canStaff(staffProfile, 'canManageExpenses');
  const canManageBookings = canStaff(staffProfile, 'canManageBookings');
  const canManageHotTub = canStaff(staffProfile, 'canManageHotTub') || canManageBookings;
  const canSeeExpenses = canStaff(staffProfile, 'canViewFinances') || canManageExpenses;

  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const monthStartIso = format(startOfMonth(new Date()), 'yyyy-MM-dd');

  const [duration, setDuration] = useState<DurationId>(
    canSeeMoreDurations ? 'this_month' : 'today',
  );
  const [customStart, setCustomStart] = useState(monthStartIso);
  const [customEnd, setCustomEnd] = useState(todayIso);
  const effectiveDuration: DurationId = canSeeMoreDurations
    ? duration
    : duration === 'today' || duration === 'this_week'
      ? duration
      : 'today';

  const [view, setView] = useState<MoneyViewId>(initialView);
  const [salesFilter, setSalesFilter] = useState<SalesCategoryFilter>(
    initialSalesFilter === 'serviced'
      ? 'serviced'
      : initialSalesFilter === 'unfurnished'
        ? 'unfurnished'
        : initialSalesFilter === 'hottub'
          ? 'jacuzzi'
          : 'all',
  );
  const [salesSearch, setSalesSearch] = useState('');
  const [selectedSale, setSelectedSale] = useState<
    { kind: 'room'; id: string } | { kind: 'hottub'; id: string } | null
  >(null);
  const [savingSalePay, setSavingSalePay] = useState(false);
  const [confirmDeleteSale, setConfirmDeleteSale] = useState(false);
  const [saleActionError, setSaleActionError] = useState<string | null>(null);

  // Edit Room Sale modal state
  const [editingRoomSale, setEditingRoomSale] = useState<Booking | null>(null);
  const [roomEditError, setRoomEditError] = useState<string | null>(null);
  const [savingRoomEdit, setSavingRoomEdit] = useState(false);
  const [roomEditForm, setRoomEditForm] = useState({
    unitId: '',
    guestName: '',
    guestPhone: '',
    checkIn: todayIso,
    checkOut: todayIso,
    unitRate: 0,
    amountPaid: 0,
    paymentMethod: 'cash' as BookingPaymentMethod,
    notes: '',
  });

  // Edit Jacuzzi Sale modal state
  const [editingJacuzziSale, setEditingJacuzziSale] = useState<HotTubBooking | null>(null);
  const [jacuzziEditError, setJacuzziEditError] = useState<string | null>(null);
  const [savingJacuzziEdit, setSavingJacuzziEdit] = useState(false);
  const [jacuzziEditForm, setJacuzziEditForm] = useState({
    date: todayIso,
    startTime: '18:00',
    endTime: '19:30',
    unitId: '',
    unitName: '',
    guestName: '',
    guestCount: '2',
    fee: 0,
    paymentStatus: 'paid' as HotTubPaymentStatus,
    status: 'booked' as HotTubStatus,
    sanitized: false,
    notes: '',
  });

  // Selected Expense Summary Sheet
  const [selectedExpenseId, setSelectedExpenseId] = useState<string | null>(null);
  const [confirmDeleteExpenseSummary, setConfirmDeleteExpenseSummary] = useState(false);
  const [expenseSummaryError, setExpenseSummaryError] = useState<string | null>(null);

  const [expensesDrill, setExpensesDrill] = useState<ExpensesDrillView>('summary');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ExpenseCategory>('all');
  const [expenseSearch, setExpenseSearch] = useState('');
  const [cashFilter, setCashFilter] = useState<'all' | 'in' | 'out'>('all');
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [busyAuditId, setBusyAuditId] = useState<string | null>(null);

  // Add custom expense category inside Categories box
  const [addingCategoryInBox, setAddingCategoryInBox] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);

  // Add custom expense category inline inside Add Expense modal
  const [addingCategoryInModal, setAddingCategoryInModal] = useState(false);
  const [modalCategoryName, setModalCategoryName] = useState('');
  const [savingModalCategory, setSavingModalCategory] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [expenseFormError, setExpenseFormError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: '',
    category: 'power' as ExpenseCategory,
    lineItems: [{ description: '', amount: 0 }] as ExpenseLineItem[],
    date: todayIso,
    paymentStatus: 'paid' as ExpensePaymentStatus,
    vendor: '',
    repairDuration: '',
    maintenanceTicketId: '',
    notes: '',
  });

  const sortedUnits = useMemo(
    () => [...units].sort(compareUnitsNaturally),
    [units],
  );

  useEffect(() => {
    setView(initialView);
    if (initialSalesFilter === 'serviced') {
      setSalesFilter('serviced');
    } else if (initialSalesFilter === 'unfurnished') {
      setSalesFilter('unfurnished');
    } else if (initialSalesFilter === 'hottub') {
      setSalesFilter('jacuzzi');
    } else {
      setSalesFilter('all');
    }
    if (initialView === 'sales' && initialSalesFilter === 'rooms' && canSeeMoreDurations) {
      setDuration('all_time');
    }
    setSalesSearch('');
    setSelectedSale(null);
    setSelectedExpenseId(null);
    setConfirmDeleteSale(false);
    setConfirmDeleteExpenseSummary(false);
    setExpensesDrill('summary');
    setCategoryFilter('all');
    setExpenseSearch('');
  }, [resetSignal, initialView, initialSalesFilter, canSeeMoreDurations]);

  const allCategoryOptions = useMemo(() => {
    const builtInSlugs = new Set<string>(EXPENSE_CATEGORIES.map((c) => c.value));
    const customs = customExpenseCategories
      .filter((c) => !builtInSlugs.has(c.slug))
      .map((c) => ({ value: c.slug as ExpenseCategory, label: c.name, isCustom: true, id: c.id }));

    return [
      ...EXPENSE_CATEGORIES.map((c) => ({
        value: c.value,
        label: c.label,
        isCustom: false,
        id: c.value,
      })),
      ...customs,
    ];
  }, [customExpenseCategories]);

  const currentLoggedByName =
    staffProfile?.displayName?.trim() ||
    staffProfile?.username?.trim() ||
    staffProfile?.email ||
    'Staff';

  const ticketById = useMemo(() => {
    const map = new Map<string, MaintenanceTicket>();
    for (const t of maintenanceTickets) {
      map.set(t.id, t);
    }
    return map;
  }, [maintenanceTickets]);

  const openNew = (presetCategory?: ExpenseCategory) => {
    setEditing(null);
    setExpenseFormError(null);
    setConfirmDelete(false);
    setAddingCategoryInModal(false);
    setModalCategoryName('');
    setForm({
      title: '',
      category: presetCategory || 'power',
      lineItems: [{ description: '', amount: 0 }],
      date: format(new Date(), 'yyyy-MM-dd'),
      paymentStatus: 'paid',
      vendor: '',
      repairDuration: '',
      maintenanceTicketId: '',
      notes: '',
    });
    setModalOpen(true);
  };

  useEffect(() => {
    if (openAddOnMount && canManageExpenses) {
      setView('expenses');
      openNew(initialExpenseCategory);
      onQuickIntentHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAddOnMount, initialExpenseCategory]);

  const dateRange = useMemo(() => {
    const now = new Date();
    const tIso = format(now, 'yyyy-MM-dd');
    if (effectiveDuration === 'today') {
      return {
        shortLabel: 'today',
        titleLabel: 'Today',
        startIso: tIso,
        endIso: tIso,
      };
    }
    if (effectiveDuration === 'this_week') {
      const wb = getWeekBoundsIso(now);
      return {
        shortLabel: 'this week',
        titleLabel: 'This week',
        startIso: wb.start,
        endIso: wb.end,
      };
    }
    if (effectiveDuration === 'this_month') {
      const monthName = format(now, 'MMMM');
      return {
        shortLabel: monthName,
        titleLabel: monthName,
        startIso: format(startOfMonth(now), 'yyyy-MM-dd'),
        endIso: format(endOfMonth(now), 'yyyy-MM-dd'),
      };
    }
    if (effectiveDuration === 'custom') {
      const start = customStart <= customEnd ? customStart : customEnd;
      const end = customStart <= customEnd ? customEnd : customStart;
      return {
        shortLabel: 'selected dates',
        titleLabel: 'Selected dates',
        startIso: start,
        endIso: end,
      };
    }
    return {
      shortLabel: 'all time',
      titleLabel: 'All time',
      startIso: '',
      endIso: '',
    };
  }, [effectiveDuration, customStart, customEnd]);

  const inRange = (iso: string) => {
    if (effectiveDuration === 'all_time') return true;
    return iso >= dateRange.startIso && iso <= dateRange.endIso;
  };

  const expenseDuplicateMap = useMemo(() => buildExpenseDuplicateMap(expenses), [expenses]);
  const bookingDuplicateMap = useMemo(() => buildBookingDuplicateMap(bookings), [bookings]);
  const hotTubDuplicateMap = useMemo(
    () => buildHotTubDuplicateMap(hotTubBookings),
    [hotTubBookings],
  );

  const periodData = useMemo(() => {
    const unitTypeById = new Map<string, 'serviced' | 'unfurnished'>();
    for (const u of units) {
      unitTypeById.set(u.id, u.unitType === 'unfurnished' ? 'unfurnished' : 'serviced');
    }

    const periodBookings = bookings.filter(
      (b) => !b.isDeleted && b.status !== 'cancelled' && inRange(getBookingSaleDate(b)),
    );
    const periodHotTub = hotTubBookings.filter(
      (h) => !h.isDeleted && h.status !== 'cancelled' && inRange(h.date),
    );
    const visibleExpenses = expenses.filter((e) => inRange(e.date));
    const periodExpenses = visibleExpenses.filter((e) => !e.isDeleted);

    let servicedBilled = 0;
    let unfurnishedBilled = 0;
    let servicedCount = 0;
    let unfurnishedCount = 0;
    let servicedOwed = 0;
    let unfurnishedOwed = 0;
    let roomCashIn = 0;
    let guestOwed = 0;
    let guestOverpaid = 0;

    for (const b of periodBookings) {
      const uType = unitTypeById.get(b.unitId) || 'serviced';
      const billed = b.totalAmount || 0;
      const paid = b.amountPaid || 0;
      const due = Math.max(0, billed - paid);
      if (uType === 'unfurnished') {
        unfurnishedBilled += billed;
        unfurnishedCount += 1;
        unfurnishedOwed += due;
      } else {
        servicedBilled += billed;
        servicedCount += 1;
        servicedOwed += due;
      }
      roomCashIn += paid;
      guestOwed += due;
      guestOverpaid += Math.max(0, paid - billed);
    }
    const roomBilled = servicedBilled + unfurnishedBilled;

    let hotTubBilled = 0;
    let hotTubCashIn = 0;
    let hotTubOwed = 0;
    for (const h of periodHotTub) {
      if (h.paymentStatus !== 'complimentary') {
        hotTubBilled += h.fee || 0;
      }
      if (h.paymentStatus === 'paid') hotTubCashIn += h.fee || 0;
      else if (h.paymentStatus === 'pending_credit') {
        guestOwed += h.fee || 0;
        hotTubOwed += h.fee || 0;
      }
    }

    let expensesPaid = 0;
    let supplierOwed = 0;
    let unpaidExpensesCount = 0;
    const catTotals = new Map<ExpenseCategory, { amount: number; count: number }>();
    for (const e of periodExpenses) {
      if (e.paymentStatus === 'unpaid_credit') {
        supplierOwed += e.amount || 0;
        unpaidExpensesCount += 1;
      } else {
        expensesPaid += e.amount || 0;
      }
      const cat = normalizeExpenseCategory(e.category);
      const cur = catTotals.get(cat) || { amount: 0, count: 0 };
      cur.amount += e.amount || 0;
      cur.count += 1;
      catTotals.set(cat, cur);
    }

    const totalBilled = roomBilled + hotTubBilled;
    const totalExpenses = expensesPaid + supplierOwed;
    const profit = totalBilled - totalExpenses;

    const totalCashIn = roomCashIn + hotTubCashIn;
    const cashFlow = totalCashIn - expensesPaid;

    const categoryBreakdown = Array.from(catTotals.entries())
      .map(([cat, stats]) => ({
        category: cat,
        label: getExpenseCategoryLabel(cat, customExpenseCategories),
        amount: stats.amount,
        count: stats.count,
      }))
      .sort((a, b) => b.amount - a.amount);

    const guestBalances = periodBookings
      .filter((b) => Math.max(0, b.totalAmount - b.amountPaid) > 0)
      .sort((a, b) => getBookingSaleDate(b).localeCompare(getBookingSaleDate(a)));

    const overpaidBookings = periodBookings
      .filter((b) => (b.amountPaid || 0) > (b.totalAmount || 0))
      .sort((a, b) => getBookingSaleDate(b).localeCompare(getBookingSaleDate(a)));

    const cashRows: CashLedgerRow[] = [];

    for (const b of periodBookings) {
      if (b.amountPaid > 0) {
        const isExt = isExtensionBooking(b);
        cashRows.push({
          id: `b_${b.id}`,
          sourceKind: 'room',
          sourceId: b.id,
          date: getBookingSaleDate(b),
          label: `Room ${b.unitName} · ${b.guestName}`,
          meta: isExt
            ? b.loggedBy
              ? `Extension · Logged by ${b.loggedBy}`
              : 'Stay extension'
            : b.loggedBy
              ? `Logged by ${b.loggedBy}`
              : 'Room payment',
          amount: b.amountPaid,
          direction: 'in',
        });
      }
    }
    for (const h of periodHotTub) {
      if (h.paymentStatus === 'paid' && h.fee > 0) {
        cashRows.push({
          id: `h_${h.id}`,
          sourceKind: 'hottub',
          sourceId: h.id,
          date: h.date,
          label: `Jacuzzi · ${h.guestName}`,
          meta: h.unitName || 'Walk-in',
          amount: h.fee,
          direction: 'in',
        });
      }
    }
    for (const e of periodExpenses) {
      if (e.paymentStatus === 'paid') {
        const catLabel = getExpenseCategoryLabel(e.category, customExpenseCategories);
        cashRows.push({
          id: `e_${e.id}`,
          sourceKind: 'expense',
          sourceId: e.id,
          date: e.date,
          label: e.title,
          meta: catLabel,
          metaSecondary: e.loggedBy || undefined,
          amount: e.amount,
          direction: 'out',
        });
      }
    }
    cashRows.sort((a, b) => b.date.localeCompare(a.date));

    const salesRows: SaleLedgerRow[] = [];
    for (const b of periodBookings) {
      const uType = unitTypeById.get(b.unitId) || 'serviced';
      const owed = Math.max(0, (b.totalAmount || 0) - (b.amountPaid || 0));
      const checkInLabel = (() => {
        try {
          return format(parseISO(b.checkIn), 'd MMM');
        } catch {
          return b.checkIn;
        }
      })();
      const checkOutLabel = (() => {
        try {
          return format(parseISO(b.checkOut), 'd MMM');
        } catch {
          return b.checkOut;
        }
      })();
      const derivedRate = deriveUnitRateFromTotal(b.checkIn, b.checkOut, b.totalAmount || 0, uType);
      const stayPricing = calculateStayPricing(b.checkIn, b.checkOut, derivedRate, uType);
      const saleDateIso = getBookingSaleDate(b);
      const isExt = isExtensionBooking(b);
      const matchedUnit = units.find((u) => u.id === b.unitId);
      const displayUnit = matchedUnit ? formatUnitDisplayLabel(matchedUnit) : b.unitName;
      salesRows.push({
        key: `room_${b.id}`,
        kind: 'room',
        id: b.id,
        date: saleDateIso,
        guestName: b.guestName || 'Guest',
        unitLabel: displayUnit,
        roomType: uType,
        amount: b.totalAmount || 0,
        paid: b.amountPaid || 0,
        owed,
        isComplimentary: false,
        metaLine: isExt
          ? `Extension · ${checkInLabel} – ${checkOutLabel} · ${stayPricing.unitLabel}`
          : `${checkInLabel} – ${checkOutLabel} · ${stayPricing.unitLabel}`,
        loggedBy: b.loggedBy || '',
        hasEditFlag: Boolean(b.editFlag),
        searchHaystack: `${b.guestName} ${b.unitName} ${displayUnit} ${b.guestPhone || ''} ${b.loggedBy || ''} ${uType} ${uType === 'unfurnished' ? 'rental rentals' : 'apartment apartments'} unit room ${isExt ? 'extension' : ''} ${b.notes || ''}`.toLowerCase(),
        booking: b,
      });
    }

    for (const h of periodHotTub) {
      const isComp = h.paymentStatus === 'complimentary';
      const paid = h.paymentStatus === 'paid' ? h.fee || 0 : 0;
      const owed = h.paymentStatus === 'pending_credit' ? h.fee || 0 : 0;
      const unitText = h.unitName && h.unitName.trim() ? h.unitName.trim() : 'Walk-in';
      salesRows.push({
        key: `hottub_${h.id}`,
        kind: 'hottub',
        id: h.id,
        date: h.date,
        guestName: h.guestName || 'Guest',
        unitLabel: `Jacuzzi · ${unitText}`,
        amount: isComp ? 0 : h.fee || 0,
        paid,
        owed,
        isComplimentary: isComp,
        metaLine: `${h.startTime}–${h.endTime}`,
        loggedBy: '',
        hasEditFlag: Boolean(h.editFlag),
        searchHaystack: `${h.guestName} ${unitText} jacuzzi hot tub hottub ${h.notes || ''}`.toLowerCase(),
        hotTub: h,
      });
    }
    salesRows.sort((a, b) => b.date.localeCompare(a.date));

    const unpaidSalesCount = salesRows.filter((s) => s.owed > 0).length;

    return {
      periodExpenses: [...periodExpenses].sort((a, b) => b.date.localeCompare(a.date)),
      visibleExpenses: [...visibleExpenses].sort((a, b) => b.date.localeCompare(a.date)),
      servicedBilled,
      unfurnishedBilled,
      servicedCount,
      unfurnishedCount,
      servicedOwed,
      unfurnishedOwed,
      roomBilled,
      hotTubBilled,
      hotTubOwed,
      roomCashIn,
      hotTubCashIn,
      roomSalesCount: periodBookings.length,
      hotTubSalesCount: periodHotTub.length,
      unpaidSalesCount,
      unpaidExpensesCount,
      salesRows,
      totalBilled,
      expensesPaid,
      supplierOwed,
      totalExpenses,
      profit,
      totalCashIn,
      cashFlow,
      guestOwed,
      guestOverpaid,
      overpaidBookings,
      categoryBreakdown,
      guestBalances,
      cashRows,
    };
  }, [units, bookings, hotTubBookings, expenses, customExpenseCategories, effectiveDuration, dateRange]);

  const allTimeCashBalance = useMemo(() => {
    let cashIn = 0;
    for (const b of bookings) {
      if (!b.isDeleted && b.status !== 'cancelled') {
        cashIn += b.amountPaid || 0;
      }
    }
    for (const h of hotTubBookings) {
      if (!h.isDeleted && h.status !== 'cancelled' && h.paymentStatus === 'paid') {
        cashIn += h.fee || 0;
      }
    }
    let cashOut = 0;
    for (const e of expenses) {
      if (!e.isDeleted && e.paymentStatus !== 'unpaid_credit') {
        cashOut += e.amount || 0;
      }
    }
    return cashIn - cashOut;
  }, [bookings, hotTubBookings, expenses]);

  const cashFlowPeriodLabel =
    effectiveDuration === 'today'
      ? 'Today'
      : effectiveDuration === 'this_week'
        ? 'This Week'
        : effectiveDuration === 'this_month'
          ? 'This Month'
          : effectiveDuration === 'all_time'
            ? 'All Time'
            : 'Selected Dates';

  const filteredSalesRows = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    return periodData.salesRows.filter((row) => {
      if (salesFilter === 'serviced') {
        if (row.kind !== 'room' || row.roomType !== 'serviced') return false;
      } else if (salesFilter === 'unfurnished') {
        if (row.kind !== 'room' || row.roomType !== 'unfurnished') return false;
      } else if (salesFilter === 'jacuzzi') {
        if (row.kind !== 'hottub') return false;
      } else if (salesFilter === 'unpaid') {
        if (row.owed <= 0) return false;
      }
      if (q && !row.searchHaystack.includes(q)) return false;
      return true;
    });
  }, [periodData.salesRows, salesFilter, salesSearch]);

  const filteredSalesTotals = useMemo(() => {
    const amount = filteredSalesRows.reduce((s, r) => s + r.amount, 0);
    const owed = filteredSalesRows.reduce((s, r) => s + r.owed, 0);
    return { amount, owed, count: filteredSalesRows.length };
  }, [filteredSalesRows]);

  const groupedSalesRows = useMemo(
    () => groupByDateDesc(filteredSalesRows, (r) => r.date),
    [filteredSalesRows],
  );

  const activeSelectedSale = useMemo(() => {
    if (!selectedSale) return null;
    if (selectedSale.kind === 'room') {
      const b = bookings.find((x) => x.id === selectedSale.id);
      if (!b) return null;
      const u = units.find((x) => x.id === b.unitId);
      return {
        kind: 'room' as const,
        booking: b,
        roomType: (u?.unitType === 'unfurnished' ? 'unfurnished' : 'serviced') as
          | 'serviced'
          | 'unfurnished',
      };
    }
    const h = hotTubBookings.find((x) => x.id === selectedSale.id);
    if (!h) return null;
    return { kind: 'hottub' as const, hotTub: h };
  }, [selectedSale, bookings, hotTubBookings, units]);

  const selectedExpense = useMemo(
    () => (selectedExpenseId ? expenses.find((x) => x.id === selectedExpenseId) || null : null),
    [selectedExpenseId, expenses],
  );

  const filteredExpenses = useMemo(() => {
    const q = expenseSearch.trim().toLowerCase();
    return periodData.visibleExpenses.filter((e) => {
      if (expensesDrill === 'category' && categoryFilter !== 'all') {
        if (normalizeExpenseCategory(e.category) !== categoryFilter) return false;
      }
      if (expensesDrill === 'unpaid' && (e.isDeleted || e.paymentStatus !== 'unpaid_credit')) {
        return false;
      }
      if (q) {
        const lineItemsText = (e.lineItems || []).map((li) => li.description).join(' ');
        const hay = `${e.title} ${lineItemsText} ${e.vendor} ${e.repairDuration || ''} ${e.loggedBy || ''} ${e.deletedBy || ''} ${getExpenseCategoryLabel(e.category, customExpenseCategories)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    periodData.visibleExpenses,
    expensesDrill,
    categoryFilter,
    expenseSearch,
    customExpenseCategories,
  ]);

  const filteredExpensesTotals = useMemo(() => {
    const active = filteredExpenses.filter((e) => !e.isDeleted);
    const total = active.reduce((s, e) => s + (e.amount || 0), 0);
    const unpaid = active
      .filter((e) => e.paymentStatus === 'unpaid_credit')
      .reduce((s, e) => s + (e.amount || 0), 0);
    return { total, unpaid, count: active.length };
  }, [filteredExpenses]);

  const groupedExpenses = useMemo(
    () => groupByDateDesc(filteredExpenses, (e) => e.date),
    [filteredExpenses],
  );

  const filteredCashRows = useMemo(() => {
    if (cashFilter === 'all') return periodData.cashRows;
    return periodData.cashRows.filter((r) => r.direction === cashFilter);
  }, [periodData.cashRows, cashFilter]);

  const groupedCashRows = useMemo(
    () => groupByDateDesc(filteredCashRows, (r) => r.date),
    [filteredCashRows],
  );

  const unusedCustomCategories = useMemo(() => {
    const usedSlugs = new Set(periodData.categoryBreakdown.map((c) => c.category));
    return customExpenseCategories.filter((c) => !usedSlugs.has(c.slug));
  }, [customExpenseCategories, periodData.categoryBreakdown]);

  // Room Sale edit derived pricing
  const roomEditUnit = useMemo(
    () => units.find((u) => u.id === roomEditForm.unitId) || null,
    [units, roomEditForm.unitId],
  );
  const roomEditPricing = useMemo(
    () =>
      calculateStayPricing(
        roomEditForm.checkIn,
        roomEditForm.checkOut,
        roomEditForm.unitRate,
        roomEditUnit?.unitType || 'serviced',
      ),
    [roomEditForm.checkIn, roomEditForm.checkOut, roomEditForm.unitRate, roomEditUnit?.unitType],
  );

  const handleAddCategoryFromBox = async (e: React.FormEvent) => {
    e.preventDefault();
    setCategoryError(null);
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;

    const slug = slugifyExpenseCategory(trimmed);
    const exists = allCategoryOptions.some(
      (opt) => opt.value === slug || opt.label.toLowerCase() === trimmed.toLowerCase(),
    );
    if (exists) {
      setCategoryError('That category already exists.');
      return;
    }

    if (!activePropertyId) return;
    setSavingCategory(true);
    try {
      await createCustomExpenseCategory(activePropertyId, trimmed);
      setNewCategoryName('');
      setAddingCategoryInBox(false);
    } catch {
      setCategoryError('Could not save category.');
    } finally {
      setSavingCategory(false);
    }
  };

  const handleAddCategoryInModal = async () => {
    const trimmed = modalCategoryName.trim();
    if (!trimmed) return;
    const slug = slugifyExpenseCategory(trimmed);
    const existing = allCategoryOptions.find(
      (opt) => opt.value === slug || opt.label.toLowerCase() === trimmed.toLowerCase(),
    );
    if (existing) {
      setForm((p) => ({ ...p, category: existing.value }));
      setModalCategoryName('');
      setAddingCategoryInModal(false);
      return;
    }

    if (!activePropertyId) return;
    setSavingModalCategory(true);
    try {
      const created = await createCustomExpenseCategory(activePropertyId, trimmed);
      if (created?.slug) {
        setForm((p) => ({ ...p, category: created.slug }));
      }
      setModalCategoryName('');
      setAddingCategoryInModal(false);
    } finally {
      setSavingModalCategory(false);
    }
  };

  const openExpenseSummary = (e: Expense) => {
    if (e.isDeleted) return;
    setConfirmDeleteExpenseSummary(false);
    setSelectedExpenseId(e.id);
  };

  const openEditExpense = (e: Expense) => {
    if (e.isDeleted) return;
    setSelectedExpenseId(null);
    setEditing(e);
    setExpenseFormError(null);
    setConfirmDelete(false);
    setAddingCategoryInModal(false);
    setModalCategoryName('');
    const hasMultiItems = Array.isArray(e.lineItems) && e.lineItems.length > 1;
    const initialItems: ExpenseLineItem[] = hasMultiItems
      ? e.lineItems!.map((item) => ({
          description: item.description || '',
          amount: Number(item.amount) || 0,
        }))
      : [{ description: e.title || '', amount: e.amount || 0 }];
    const autoSummary = hasMultiItems ? summarizeExpenseLineItems(initialItems) : '';
    setForm({
      title: hasMultiItems && e.title !== autoSummary ? e.title : '',
      category: normalizeExpenseCategory(e.category),
      lineItems: initialItems,
      date: e.date,
      paymentStatus: e.paymentStatus,
      vendor: e.vendor || '',
      repairDuration: e.repairDuration || '',
      maintenanceTicketId: e.maintenanceTicketId || '',
      notes: e.notes || '',
    });
    setModalOpen(true);
  };

  const openEditRoomSale = (b: Booking) => {
    const u =
      units.find((x) => x.id === b.unitId) ||
      units.find((x) => x.code.toLowerCase() === (b.unitName || '').trim().toLowerCase()) ||
      sortedUnits[0];
    const uType = u?.unitType === 'unfurnished' ? 'unfurnished' : 'serviced';
    const derivedRate = deriveUnitRateFromTotal(b.checkIn, b.checkOut, b.totalAmount || 0, uType);
    const safeMethod: Booking['paymentMethod'] = (
      ['cash', 'credit_card', 'bank_transfer', 'credit_tab'] as const
    ).includes(b.paymentMethod)
      ? b.paymentMethod
      : 'cash';
    setSelectedSale(null);
    setRoomEditError(null);
    setEditingRoomSale(b);
    setRoomEditForm({
      unitId: u?.id || b.unitId,
      guestName: b.guestName,
      guestPhone: b.guestPhone || '',
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      unitRate: derivedRate,
      amountPaid: b.amountPaid || 0,
      paymentMethod: safeMethod,
      notes: b.notes || '',
    });
  };

  const handleSaveRoomSaleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoomSale) return;
    setRoomEditError(null);

    if (!roomEditForm.unitId) {
      setRoomEditError('Please choose a room.');
      return;
    }
    if (!roomEditForm.guestName.trim()) {
      setRoomEditError('Please enter the guest name.');
      return;
    }
    if (!roomEditForm.checkIn || !roomEditForm.checkOut || roomEditForm.checkOut <= roomEditForm.checkIn) {
      setRoomEditError('Departure must be after arrival.');
      return;
    }

    const conflict = bookings.find(
      (b) =>
        !b.isDeleted &&
        b.status !== 'cancelled' &&
        b.id !== editingRoomSale.id &&
        b.unitId === roomEditForm.unitId &&
        b.checkIn < roomEditForm.checkOut &&
        b.checkOut > roomEditForm.checkIn,
    );
    if (conflict) {
      setRoomEditError(
        `Room ${roomEditUnit?.code || ''} is already booked by ${conflict.guestName} (${conflict.checkIn} to ${conflict.checkOut}).`,
      );
      return;
    }

    const totalAmount = Math.max(0, roomEditPricing.total);
    const amountPaid = Math.max(0, roomEditForm.amountPaid || 0);
    const paymentStatus: Booking['paymentStatus'] =
      amountPaid >= totalAmount && totalAmount > 0
        ? 'paid'
        : amountPaid > 0
          ? 'partial'
          : 'pending_credit';

    setSavingRoomEdit(true);
    try {
      const nextUnitName = roomEditUnit?.code || editingRoomSale.unitName;
      const diffSummary = buildEditDiffSummary([
        { label: 'Room', before: editingRoomSale.unitName, after: nextUnitName },
        { label: 'Guest', before: editingRoomSale.guestName, after: roomEditForm.guestName.trim() },
        { label: 'Phone', before: editingRoomSale.guestPhone || '', after: roomEditForm.guestPhone.trim() },
        {
          label: 'Dates',
          before: `${editingRoomSale.checkIn}–${editingRoomSale.checkOut}`,
          after: `${roomEditForm.checkIn}–${roomEditForm.checkOut}`,
        },
        {
          label: 'Total',
          before: formatCurrency(editingRoomSale.totalAmount),
          after: formatCurrency(totalAmount),
        },
        {
          label: 'Paid',
          before: formatCurrency(editingRoomSale.amountPaid),
          after: formatCurrency(amountPaid),
        },
        { label: 'Notes', before: editingRoomSale.notes || '', after: roomEditForm.notes.trim() },
      ]);

      if (!activePropertyId) return;
      await updateBooking(
        activePropertyId,
        editingRoomSale.id,
        {
          unitId: roomEditForm.unitId,
          unitName: nextUnitName,
          customerId: editingRoomSale.customerId || '',
          guestName: roomEditForm.guestName.trim(),
          guestEmail: editingRoomSale.guestEmail || '',
          guestPhone: roomEditForm.guestPhone.trim(),
          checkIn: roomEditForm.checkIn,
          checkOut: roomEditForm.checkOut,
          nights: Math.max(1, roomEditPricing.nights || 1),
          guestCount: Math.max(1, Number(editingRoomSale.guestCount) || 1),
          totalAmount,
          amountPaid,
          paymentMethod: roomEditForm.paymentMethod,
          paymentStatus,
          status: 'confirmed',
          notes: roomEditForm.notes.trim(),
        },
        {
          editedBy: staffProfile?.displayName || 'Staff',
          summary: diffSummary || 'Updated booking sale',
        },
      );
      setEditingRoomSale(null);
    } catch (err) {
      setRoomEditError(formatFriendlySaveError(err));
    } finally {
      setSavingRoomEdit(false);
    }
  };

  const openEditJacuzziSale = (h: HotTubBooking) => {
    setSelectedSale(null);
    setJacuzziEditError(null);
    setEditingJacuzziSale(h);
    setJacuzziEditForm({
      date: h.date,
      startTime: h.startTime,
      endTime: h.endTime,
      unitId: h.unitId || '',
      unitName: h.unitName,
      guestName: h.guestName,
      guestCount: String(h.guestCount || 2),
      fee: h.fee || 0,
      paymentStatus: h.paymentStatus === 'complimentary' ? 'paid' : h.paymentStatus,
      status: h.status,
      sanitized: h.sanitized,
      notes: h.notes || '',
    });
  };

  const handleSaveJacuzziSaleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingJacuzziSale) return;
    setJacuzziEditError(null);
    if (!jacuzziEditForm.guestName.trim()) {
      setJacuzziEditError('Please enter the guest name.');
      return;
    }
    if (jacuzziEditForm.endTime <= jacuzziEditForm.startTime) {
      setJacuzziEditError('End time must be after start time.');
      return;
    }
    const fee = Math.max(0, jacuzziEditForm.fee || 0);
    if (fee <= 0) {
      setJacuzziEditError(`Please enter the amount in ${activeCurrency}.`);
      return;
    }

    setSavingJacuzziEdit(true);
    try {
      const unit = units.find((u) => u.id === jacuzziEditForm.unitId);
      const nextUnitName = unit?.code || 'Walk-in Guest';
      const diffSummary = buildEditDiffSummary([
        {
          label: 'Guest',
          before: editingJacuzziSale.guestName,
          after: jacuzziEditForm.guestName.trim(),
        },
        {
          label: 'Room',
          before: editingJacuzziSale.unitName || 'Walk-in Guest',
          after: nextUnitName,
        },
        { label: 'Date', before: editingJacuzziSale.date, after: jacuzziEditForm.date },
        {
          label: 'Time',
          before: `${editingJacuzziSale.startTime}–${editingJacuzziSale.endTime}`,
          after: `${jacuzziEditForm.startTime}–${jacuzziEditForm.endTime}`,
        },
        {
          label: 'Amount',
          before: formatCurrency(editingJacuzziSale.fee),
          after: formatCurrency(fee),
        },
        {
          label: 'Payment',
          before: editingJacuzziSale.paymentStatus === 'paid' ? 'Paid' : 'Unpaid',
          after: jacuzziEditForm.paymentStatus === 'paid' ? 'Paid' : 'Unpaid',
        },
        {
          label: 'Cleaned',
          before: editingJacuzziSale.sanitized ? 'Yes' : 'No',
          after: jacuzziEditForm.sanitized ? 'Yes' : 'No',
        },
        {
          label: 'Notes',
          before: editingJacuzziSale.notes || '',
          after: jacuzziEditForm.notes.trim(),
        },
      ]);

      if (!activePropertyId) return;
      await updateHotTubBooking(
        activePropertyId,
        editingJacuzziSale.id,
        {
          date: jacuzziEditForm.date,
          startTime: jacuzziEditForm.startTime,
          endTime: jacuzziEditForm.endTime,
          unitId: jacuzziEditForm.unitId,
          unitName: nextUnitName,
          guestName: jacuzziEditForm.guestName.trim(),
          guestCount: Number(jacuzziEditForm.guestCount) || 2,
          fee,
          paymentMethod:
            jacuzziEditForm.paymentStatus === 'pending_credit' ? 'credit_tab' : 'cash',
          paymentStatus: jacuzziEditForm.paymentStatus,
          status: jacuzziEditForm.status,
          sanitized: jacuzziEditForm.sanitized,
          notes: jacuzziEditForm.notes.trim(),
        },
        {
          editedBy: staffProfile?.displayName || 'Staff',
          summary: diffSummary || 'Updated jacuzzi sale',
        },
      );
      setEditingJacuzziSale(null);
    } catch (err) {
      setJacuzziEditError(formatFriendlySaveError(err));
    } finally {
      setSavingJacuzziEdit(false);
    }
  };

  const isRepairExpenseCategory = useMemo(() => {
    if (form.category === 'maintenance') return true;
    const label = getExpenseCategoryLabel(form.category, customExpenseCategories).toLowerCase();
    return label.includes('repair') || label.includes('maint');
  }, [form.category, customExpenseCategories]);

  const formComputed = useMemo(() => {
    const cleanRows = form.lineItems
      .map((item) => ({
        description: item.description.trim(),
        amount: Math.max(0, Number(item.amount) || 0),
      }))
      .filter((item) => item.description.length > 0 || item.amount > 0);
    const totalAmount = form.lineItems.reduce(
      (sum, item) => sum + Math.max(0, Number(item.amount) || 0),
      0,
    );
    const autoTitle = summarizeExpenseLineItems(cleanRows);
    const resolvedTitle =
      form.lineItems.length > 1
        ? form.title.trim() || autoTitle
        : form.lineItems[0]?.description.trim() || '';
    return {
      cleanRows,
      totalAmount,
      autoTitle,
      resolvedTitle,
    };
  }, [form.lineItems, form.title]);

  const modalDuplicateMatch = useMemo(() => {
    if (editing || !modalOpen) return null;
    if (!formComputed.resolvedTitle || formComputed.totalAmount <= 0) return null;
    return findDuplicateExpenseMatch(
      {
        title: formComputed.resolvedTitle,
        category: form.category,
        amount: formComputed.totalAmount,
        date: form.date,
      },
      expenses,
    );
  }, [
    editing,
    modalOpen,
    formComputed.resolvedTitle,
    formComputed.totalAmount,
    form.category,
    form.date,
    expenses,
  ]);

  const updateLineItem = (index: number, patch: Partial<ExpenseLineItem>) => {
    setForm((prev) => ({
      ...prev,
      lineItems: prev.lineItems.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    }));
  };

  const addLineItemRow = () => {
    setForm((prev) => {
      if (prev.lineItems.length >= 30) return prev;
      return {
        ...prev,
        lineItems: [...prev.lineItems, { description: '', amount: 0 }],
      };
    });
  };

  const removeLineItemRow = (index: number) => {
    setForm((prev) => {
      if (prev.lineItems.length <= 1) return prev;
      const next = prev.lineItems.filter((_, idx) => idx !== index);
      return {
        ...prev,
        lineItems: next,
        title: next.length <= 1 ? '' : prev.title,
      };
    });
  };

  const handleSave = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (saving) return;
    setExpenseFormError(null);

    const populatedRows = formComputed.cleanRows;
    if (populatedRows.length === 0) {
      setExpenseFormError('Please enter what was paid for.');
      return;
    }
    const missingDescRow = populatedRows.find((r) => !r.description);
    if (missingDescRow) {
      setExpenseFormError('Please enter a description for every item row with an amount.');
      return;
    }
    if (formComputed.totalAmount <= 0) {
      setExpenseFormError('Please enter an amount greater than 0.');
      return;
    }

    setSaving(true);
    try {
      const normalizedCat = normalizeExpenseCategory(form.category);
      const amount = Math.max(0, formComputed.totalAmount);
      const savedLineItems = populatedRows.length > 1 ? populatedRows : [];
      const resolvedTitle =
        populatedRows.length > 1
          ? form.title.trim() || summarizeExpenseLineItems(populatedRows)
          : populatedRows[0].description;

      const payload = {
        title: resolvedTitle,
        category: normalizedCat,
        amount,
        date: form.date,
        paymentMethod: (form.paymentStatus === 'unpaid_credit'
          ? 'credit_account'
          : 'cash') as Expense['paymentMethod'],
        paymentStatus: form.paymentStatus,
        vendor: form.vendor.trim(),
        lineItems: savedLineItems,
        repairDuration: isRepairExpenseCategory ? form.repairDuration.trim() : '',
        maintenanceTicketId: form.maintenanceTicketId || '',
        loggedBy: editing ? editing.loggedBy || currentLoggedByName : currentLoggedByName,
        notes: form.notes.trim(),
      };
      if (editing) {
        const prevItemCount = editing.lineItems?.length || 1;
        const nextItemCount = savedLineItems.length || 1;
        const diffSummary = buildEditDiffSummary([
          { label: 'Item', before: editing.title, after: payload.title },
          ...(prevItemCount !== nextItemCount || nextItemCount > 1
            ? [
                {
                  label: 'Items',
                  before: `${prevItemCount}`,
                  after: `${nextItemCount}`,
                },
              ]
            : []),
          {
            label: 'Category',
            before: getExpenseCategoryLabel(editing.category, customExpenseCategories),
            after: getExpenseCategoryLabel(payload.category, customExpenseCategories),
          },
          { label: 'Date', before: editing.date, after: payload.date },
          {
            label: 'Amount',
            before: formatCurrency(editing.amount),
            after: formatCurrency(payload.amount),
          },
          {
            label: 'Payment',
            before: editing.paymentStatus === 'unpaid_credit' ? 'Unpaid' : 'Paid',
            after: payload.paymentStatus === 'unpaid_credit' ? 'Unpaid' : 'Paid',
          },
          { label: 'Vendor', before: editing.vendor || '', after: payload.vendor },
          {
            label: 'Duration',
            before: editing.repairDuration || '',
            after: payload.repairDuration,
          },
          { label: 'Notes', before: editing.notes || '', after: payload.notes },
        ]);
        if (!activePropertyId) return;
        await updateExpense(activePropertyId, editing.id, payload, {
          editedBy: staffProfile?.displayName || 'Staff',
          summary: diffSummary || 'Updated expense',
        });
      } else {
        if (!activePropertyId) return;
        const dup = findDuplicateExpenseMatch(
          { title: payload.title, category: normalizedCat, amount, date: payload.date },
          expenses,
        );
        await createExpense(
          activePropertyId,
          dup ? { ...payload, duplicateFlag: true, duplicateReason: dup.reason } : payload,
        );
        if (form.maintenanceTicketId && amount > 0) {
          const linkedTicket = ticketById.get(form.maintenanceTicketId);
          if (linkedTicket && (linkedTicket.estimatedCost || 0) === 0) {
            await updateMaintenanceTicket(activePropertyId, linkedTicket.id, { estimatedCost: amount });
          }
        }
      }
      setModalOpen(false);
    } catch (err) {
      setExpenseFormError(formatFriendlySaveError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editing || !activePropertyId) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setExpenseFormError(null);
    setSaving(true);
    try {
      await softDeleteRecord(activePropertyId, 'expenses', editing.id, staffProfile?.displayName || 'Staff');
      setConfirmDelete(false);
      setModalOpen(false);
    } catch (err) {
      setExpenseFormError(formatFriendlySaveError(err));
      setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteFromExpenseSummary = async (e: Expense) => {
    if (!activePropertyId) return;
    if (!confirmDeleteExpenseSummary) {
      setConfirmDeleteExpenseSummary(true);
      return;
    }
    setExpenseSummaryError(null);
    try {
      await softDeleteRecord(activePropertyId, 'expenses', e.id, staffProfile?.displayName || 'Staff');
      setConfirmDeleteExpenseSummary(false);
      setSelectedExpenseId(null);
    } catch (err) {
      setExpenseSummaryError(formatFriendlySaveError(err));
      setConfirmDeleteExpenseSummary(false);
    }
  };

  const handleRestoreExpense = async (id: string) => {
    if (!activePropertyId) return;
    setBusyAuditId(id);
    try {
      await restoreDeletedRecord(activePropertyId, 'expenses', id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handlePermanentClearExpense = async (id: string) => {
    if (!activePropertyId) return;
    if (confirmClearId !== id) {
      setConfirmClearId(id);
      return;
    }
    setBusyAuditId(id);
    try {
      await permanentlyClearRecord(activePropertyId, 'expenses', id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handleClearDuplicateRecord = async (
    collection: 'bookings' | 'expenses' | 'hotTubBookings',
    id: string,
    siblingIds: string[],
  ) => {
    if (!activePropertyId) return;
    setBusyAuditId(id);
    setSaleActionError(null);
    setExpenseSummaryError(null);
    try {
      await clearDuplicateFlag(activePropertyId, collection, [id, ...siblingIds], staffProfile?.displayName || 'Admin');
    } catch (err) {
      const msg = formatFriendlySaveError(err);
      if (collection === 'expenses') setExpenseSummaryError(msg);
      else setSaleActionError(msg);
    } finally {
      setBusyAuditId(null);
    }
  };

  const [confirmRevertEditKey, setConfirmRevertEditKey] = useState<string | null>(null);

  const handleClearEditRecord = async (
    collection: 'bookings' | 'expenses' | 'hotTubBookings',
    id: string,
  ) => {
    if (!activePropertyId) return;
    setConfirmRevertEditKey(null);
    setBusyAuditId(id);
    setSaleActionError(null);
    setExpenseSummaryError(null);
    try {
      await clearEditFlag(activePropertyId, collection, id, staffProfile?.displayName || 'Admin');
    } catch (err) {
      const msg = formatFriendlySaveError(err);
      if (collection === 'expenses') setExpenseSummaryError(msg);
      else setSaleActionError(msg);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handleRevertEditRecord = async (
    collection: 'bookings' | 'expenses' | 'hotTubBookings',
    id: string,
  ) => {
    if (!activePropertyId) return;
    const key = `${collection}_${id}`;
    if (confirmRevertEditKey !== key) {
      setConfirmRevertEditKey(key);
      return;
    }
    setBusyAuditId(id);
    setSaleActionError(null);
    setExpenseSummaryError(null);
    try {
      await revertEditedRecord(activePropertyId, collection, id, staffProfile?.displayName || 'Admin');
      setConfirmRevertEditKey(null);
    } catch (err) {
      const msg = formatFriendlySaveError(err);
      if (collection === 'expenses') setExpenseSummaryError(msg);
      else setSaleActionError(msg);
      setConfirmRevertEditKey(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const settleSupplierBill = async (e: Expense) => {
    if (!canManageExpenses || !activePropertyId) return;
    setExpenseSummaryError(null);
    try {
      await updateExpense(activePropertyId, e.id, {
        paymentStatus: 'paid',
        paymentMethod: 'cash',
      });
    } catch (err) {
      setExpenseSummaryError(formatFriendlySaveError(err));
    }
  };

  const handleMarkHotTubPaid = async (hotTub: HotTubBooking) => {
    if (!canManageHotTub || !activePropertyId) return;
    setSaleActionError(null);
    setSavingSalePay(true);
    try {
      await updateHotTubBooking(activePropertyId, hotTub.id, {
        paymentStatus: 'paid',
        paymentMethod: 'cash',
      });
    } catch (err) {
      setSaleActionError(formatFriendlySaveError(err));
    } finally {
      setSavingSalePay(false);
    }
  };

  const openSalesView = (filter: SalesCategoryFilter = 'all') => {
    setSalesFilter(filter);
    setSalesSearch('');
    setView('sales');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const openExpensesDrill = (drill: ExpensesDrillView = 'summary', cat: 'all' | ExpenseCategory = 'all') => {
    setExpensesDrill(drill);
    setCategoryFilter(cat);
    setExpenseSearch('');
    setView('expenses');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const openSaleDetail = (kind: 'room' | 'hottub', id: string) => {
    setConfirmDeleteSale(false);
    setSaleActionError(null);
    setSelectedSale({ kind, id });
  };

  const handleDeleteSale = async (kind: 'room' | 'hottub', id: string) => {
    if (!activePropertyId) return;
    if (!confirmDeleteSale) {
      setConfirmDeleteSale(true);
      return;
    }
    setSaleActionError(null);
    try {
      await softDeleteRecord(
        activePropertyId,
        kind === 'room' ? 'bookings' : 'hotTubBookings',
        id,
        staffProfile?.displayName || 'Staff',
      );
      setConfirmDeleteSale(false);
      setSelectedSale(null);
    } catch (err) {
      setSaleActionError(formatFriendlySaveError(err));
      setConfirmDeleteSale(false);
    }
  };

  const effectiveView: MoneyViewId =
    (view === 'expenses' && !canSeeExpenses) ||
    ((view === 'profit' || view === 'cashflow') && !canSeeProfitAndCashFlow)
      ? 'overview'
      : view;

  const showJacuzzi =
    jacuzziEnabled || periodData.hotTubSalesCount > 0 || hotTubBookings.length > 0;

  // Sync active sub-screen title & back action into sticky App header so users always know where they are while scrolling
  useEffect(() => {
    if (!onSubHeaderChange) return;
    if (effectiveView === 'overview') {
      onSubHeaderChange(null);
      return;
    }
    if (effectiveView === 'sales') {
      const salesTitle =
        salesFilter === 'serviced'
          ? 'Sales · Apartments'
          : salesFilter === 'unfurnished'
            ? 'Sales · Rentals'
            : salesFilter === 'jacuzzi'
              ? 'Sales · Jacuzzi'
              : salesFilter === 'unpaid'
                ? 'Sales · Unpaid'
                : 'Sales';
      onSubHeaderChange({
        title: salesTitle,
        backLabel: 'Money',
        onBack: () => setView('overview'),
      });
      return;
    }
    if (effectiveView === 'expenses') {
      if (expensesDrill === 'summary') {
        onSubHeaderChange({
          title: 'Expenses',
          backLabel: 'Money',
          onBack: () => setView('overview'),
        });
      } else {
        const drillTitle =
          expensesDrill === 'all'
            ? 'All Expenses'
            : expensesDrill === 'unpaid'
              ? 'Unpaid Expenses'
              : categoryFilter !== 'all'
                ? `Expenses · ${getExpenseCategoryLabel(categoryFilter, customExpenseCategories)}`
                : 'Expenses';
        onSubHeaderChange({
          title: drillTitle,
          backLabel: 'Expenses',
          onBack: () => {
            setExpensesDrill('summary');
            setCategoryFilter('all');
            setExpenseSearch('');
          },
        });
      }
      return;
    }
    if (effectiveView === 'profit') {
      onSubHeaderChange({
        title: 'Profit',
        backLabel: 'Money',
        onBack: () => setView('overview'),
      });
      return;
    }
    if (effectiveView === 'cashflow') {
      onSubHeaderChange({
        title: 'Cash Flow',
        backLabel: 'Money',
        onBack: () => setView('overview'),
      });
    }
  }, [
    onSubHeaderChange,
    effectiveView,
    salesFilter,
    expensesDrill,
    categoryFilter,
    customExpenseCategories,
  ]);

  useEffect(() => {
    return () => {
      onSubHeaderChange?.(null);
    };
  }, [onSubHeaderChange]);

  const cashVsProfitDiff = periodData.cashFlow - periodData.profit;
  const hasCashFlowDifferences =
    cashVsProfitDiff !== 0 ||
    periodData.guestOwed > 0 ||
    periodData.supplierOwed > 0 ||
    periodData.guestOverpaid > 0;

  return (
    <div className="space-y-4">
      {/* 1. Period Switcher — Clean single-line duration bar */}
      <div className="space-y-2">
        <div
          className={`grid ${
            canSeeMoreDurations ? 'grid-cols-5' : 'grid-cols-2'
          } sm:inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 w-full sm:w-fit`}
        >
          {(canSeeMoreDurations
            ? ([
                { id: 'today', label: 'Today' },
                { id: 'this_week', label: 'Week' },
                { id: 'this_month', label: 'Month' },
                { id: 'all_time', label: 'All' },
                { id: 'custom', label: 'Select' },
              ] as const)
            : ([
                { id: 'today', label: 'Today' },
                { id: 'this_week', label: 'Week' },
              ] as const)
          ).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDuration(d.id)}
              className={`px-1.5 sm:px-3 min-h-[34px] text-[11px] sm:text-xs font-semibold rounded-md whitespace-nowrap text-center ${
                effectiveDuration === d.id
                  ? 'bg-[#111827] text-white'
                  : 'text-slate-600 hover:text-[#111827]'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>

        {canSeeMoreDurations && duration === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <span>From</span>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="min-h-[34px] px-2 text-xs tabular-nums bg-white border border-slate-200 rounded-lg text-[#111827]"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <span>To</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="min-h-[34px] px-2 text-xs tabular-nums bg-white border border-slate-200 rounded-lg text-[#111827]"
              />
            </label>
          </div>
        )}
      </div>

      {/* 2. MAIN MONEY PAGE — Evenly Spaced Vertical List: Sales → Expenses → Profit → Cash Flow */}
      {effectiveView === 'overview' && (
        <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
          {/* 1. Sales */}
          <button
            type="button"
            onClick={() => openSalesView('all')}
            className="w-full min-h-[74px] px-4 sm:px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50/70 active:bg-slate-100/70 transition-colors"
          >
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#111827]">Sales</p>
              <p className="text-xs text-slate-500 mt-0.5">
                {showJacuzzi ? 'Units & Jacuzzi' : 'Apartments & Rentals'}
              </p>
            </div>
            <p className="tabular-nums text-lg sm:text-xl font-bold text-[#111827] shrink-0 whitespace-nowrap">
              {formatCurrency(periodData.totalBilled)}
            </p>
          </button>

          {/* 2. Expenses */}
          {canSeeExpenses && (
            <button
              type="button"
              onClick={() => openExpensesDrill('summary')}
              className="w-full min-h-[74px] px-4 sm:px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50/70 active:bg-slate-100/70 transition-colors"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#111827]">Expenses</p>
                {periodData.supplierOwed > 0 ? (
                  <p className="text-xs mt-0.5 tabular-nums text-red-700 font-medium">
                    {formatCurrency(periodData.supplierOwed)} unpaid
                  </p>
                ) : periodData.periodExpenses.length > 0 ? (
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {periodData.periodExpenses.length}{' '}
                    {periodData.periodExpenses.length === 1 ? 'entry' : 'entries'}
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 mt-0.5">Bills &amp; property costs</p>
                )}
              </div>
              <p className="tabular-nums text-lg sm:text-xl font-bold text-[#111827] shrink-0 whitespace-nowrap">
                {formatCurrency(periodData.totalExpenses)}
              </p>
            </button>
          )}

          {/* 3. Profit (Managers & Admins only) */}
          {canSeeProfitAndCashFlow && (
            <button
              type="button"
              onClick={() => setView('profit')}
              className="w-full min-h-[74px] px-4 sm:px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50/70 active:bg-slate-100/70 transition-colors"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#111827]">Profit</p>
                <p className="text-xs text-slate-500 mt-0.5">Sales minus expenses</p>
              </div>
              <p
                className={`tabular-nums text-lg sm:text-xl font-bold shrink-0 whitespace-nowrap ${
                  periodData.profit < 0 ? 'text-red-700' : 'text-[#0E5A45]'
                }`}
              >
                {formatCurrency(periodData.profit)}
              </p>
            </button>
          )}

          {/* 4. Cash Flow (Managers & Admins only) */}
          {canSeeProfitAndCashFlow && (
            <button
              type="button"
              onClick={() => {
                setCashFilter('all');
                setView('cashflow');
              }}
              className="w-full min-h-[74px] px-4 sm:px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50/70 active:bg-slate-100/70 transition-colors"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#111827]">Cash Flow</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {effectiveDuration === 'all_time'
                    ? 'All-time cash in minus cash out'
                    : 'Cash in minus cash out'}
                </p>
              </div>
              <p
                className={`tabular-nums text-lg sm:text-xl font-bold shrink-0 whitespace-nowrap ${
                  periodData.cashFlow < 0 ? 'text-red-700' : 'text-[#111827]'
                }`}
              >
                {formatCurrency(periodData.cashFlow)}
              </p>
            </button>
          )}
        </section>
      )}

      {/* VIEW 0: SALES — Highlight → Segmented Category Bar (Serviced / Unfurnished / Jacuzzi) → Direct Sales List */}
      {effectiveView === 'sales' && (
        <div className="space-y-3.5">
          {/* 1. Sales Highlight Card */}
          <section className="bg-white border border-slate-200 rounded-xl px-4 sm:px-5 py-4 space-y-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#111827]">Sales</h3>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums space-y-0.5">
                  <p>
                    {periodData.salesRows.length}{' '}
                    {periodData.salesRows.length === 1 ? 'sale' : 'sales'}
                  </p>
                  <p>{dateRange.titleLabel}</p>
                </div>
              </div>
              <span className="tabular-nums text-xl sm:text-2xl font-bold text-[#111827] shrink-0 whitespace-nowrap">
                {formatCurrency(periodData.totalBilled)}
              </span>
            </div>

            {periodData.totalBilled > 0 && (
              <div className="pt-1 border-t border-slate-100">
                {periodData.guestOwed === 0 ? (
                  <p className="text-xs font-semibold text-[#0E5A45] inline-flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    <span>All paid</span>
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="tabular-nums text-slate-600">
                      Paid{' '}
                      <strong className="font-semibold text-[#111827]">
                        {formatCurrency(periodData.totalCashIn)}
                      </strong>
                    </span>

                    <button
                      type="button"
                      onClick={() =>
                        setSalesFilter((prev) => (prev === 'unpaid' ? 'all' : 'unpaid'))
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 min-h-[30px] rounded-lg font-semibold tabular-nums transition-colors ${
                        salesFilter === 'unpaid'
                          ? 'bg-amber-700 text-white'
                          : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      <span>
                        Unpaid ({periodData.unpaidSalesCount}) ·{' '}
                        {formatCurrency(periodData.guestOwed)}
                      </span>
                      {salesFilter === 'unpaid' && <X className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 2. Category Selector Bar — Apartments / Rentals (/ Jacuzzi when enabled) */}
          <div className="flex flex-wrap items-center justify-center bg-white border border-slate-200 rounded-lg p-0.5 w-fit max-w-full">
            {[
              {
                id: 'serviced' as const,
                label: 'Apartments',
                count: periodData.servicedCount,
              },
              {
                id: 'unfurnished' as const,
                label: 'Rentals',
                count: periodData.unfurnishedCount,
              },
              ...(showJacuzzi
                ? [
                    {
                      id: 'jacuzzi' as const,
                      label: 'Jacuzzi',
                      count: periodData.hotTubSalesCount,
                    },
                  ]
                : []),
            ].map((cat) => {
              const active = salesFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSalesFilter((prev) => (prev === cat.id ? 'all' : cat.id))}
                  className={`px-3 min-h-[34px] text-xs font-semibold rounded-md whitespace-nowrap tabular-nums ${
                    active
                      ? 'bg-[#111827] text-white'
                      : 'text-slate-600 hover:text-[#111827]'
                  }`}
                >
                  {cat.label} ({cat.count})
                </button>
              );
            })}
          </div>

          {/* Active filter strip when narrowed down */}
          {salesFilter !== 'all' && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
              <span className="font-semibold text-[#111827] tabular-nums">
                Showing{' '}
                {salesFilter === 'serviced'
                  ? 'Apartments'
                  : salesFilter === 'unfurnished'
                    ? 'Rentals'
                    : salesFilter === 'jacuzzi'
                      ? 'Jacuzzi'
                      : 'Unpaid'}{' '}
                ({filteredSalesTotals.count}) ·{' '}
                {formatCurrency(
                  salesFilter === 'unpaid'
                    ? filteredSalesTotals.owed
                    : filteredSalesTotals.amount,
                )}
              </span>
              <button
                type="button"
                onClick={() => setSalesFilter('all')}
                className="inline-flex items-center gap-1 font-semibold text-[#0E5A45] hover:underline shrink-0"
              >
                <span>Show All</span>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 3. Search Bar */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search guest, room, phone, or staff…"
              value={salesSearch}
              onChange={(e) => setSalesSearch(e.target.value)}
              className="w-full min-h-[40px] pl-9 pr-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          {/* 4. Date-Grouped Sales List Directly Below */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {groupedSalesRows.length === 0 ? (
              <p className="text-sm text-slate-500 py-10 text-center">
                No matching sales for {dateRange.shortLabel}.
              </p>
            ) : (
              groupedSalesRows.map((group) => (
                <div key={group.date}>
                  <div className="px-4 sm:px-5 py-2 bg-slate-50 border-y border-slate-100 first:border-t-0">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 tabular-nums">
                      {formatDateGroupHeader(group.date, todayIso)}
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {group.items.map((row) => {
                      const dupInfo =
                        row.kind === 'room'
                          ? bookingDuplicateMap.get(row.id)
                          : hotTubDuplicateMap.get(row.id);
                      const isExtRoom =
                        row.kind === 'room' &&
                        Boolean(row.booking && isExtensionBooking(row.booking));
                      const isTransferInRoom =
                        row.kind === 'room' &&
                        !isExtRoom &&
                        Boolean(row.booking && getBookingTransferFrom(row.booking));
                      const bookingCheckIn = row.booking?.checkIn || row.date;
                      const isUpcomingRoom =
                        row.kind === 'room' &&
                        !isExtRoom &&
                        !isTransferInRoom &&
                        bookingCheckIn >= todayIso;
                      const isArrivingToday = isUpcomingRoom && bookingCheckIn === todayIso;
                      const showRoomAccent =
                        isUpcomingRoom || (isExtRoom && row.date >= todayIso) || (isTransferInRoom && bookingCheckIn >= todayIso);
                      const roomTagLabel = isExtRoom
                        ? 'Extension'
                        : isTransferInRoom && bookingCheckIn >= todayIso
                          ? 'Transfer'
                          : isUpcomingRoom
                            ? isArrivingToday
                              ? 'Arriving today'
                              : 'Upcoming'
                            : null;

                      return (
                        <button
                          key={row.key}
                          type="button"
                          onClick={() => openSaleDetail(row.kind, row.id)}
                          className={`w-full px-4 sm:px-5 py-3.5 text-left flex items-start justify-between gap-3 transition-colors ${
                            showRoomAccent
                              ? 'border-l-[3px] border-l-[#0E5A45] bg-emerald-50/35 hover:bg-emerald-50/60 active:bg-emerald-50'
                              : 'hover:bg-slate-50 active:bg-slate-100/70'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <p className="text-sm font-semibold text-[#111827] break-words leading-snug">
                                {row.guestName}
                              </p>
                              {roomTagLabel && (
                                <span className="text-[11px] font-semibold text-[#0E5A45] shrink-0">
                                  {roomTagLabel}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5 break-words">
                              {row.unitLabel}
                              {row.roomType
                                ? ` · ${row.roomType === 'unfurnished' ? 'Rental' : 'Apartment'}`
                                : ''}
                            </p>
                            <div className="text-xs text-slate-500 mt-0.5 tabular-nums space-y-0.5">
                              <p>{row.metaLine}</p>
                              {row.loggedBy && <p>{row.loggedBy}</p>}
                              {row.hasEditFlag && <p className="text-slate-600 font-medium">Edited</p>}
                            </div>
                            {dupInfo && (
                              <p className="text-xs text-amber-700 font-medium mt-1 inline-flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>Possible double entry</span>
                              </p>
                            )}
                          </div>

                          <div className="text-right shrink-0 whitespace-nowrap">
                            <p className="tabular-nums text-sm font-bold text-[#111827]">
                              {formatCurrency(row.amount)}
                            </p>
                            {row.isComplimentary ? (
                              <p className="text-xs font-medium text-slate-500 mt-0.5">
                                Complimentary
                              </p>
                            ) : row.owed > 0 ? (
                              <p className="tabular-nums text-xs font-semibold text-amber-700 mt-0.5">
                                Unpaid {formatCurrency(row.owed)}
                              </p>
                            ) : row.kind === 'room' && row.paid > row.amount ? (
                              <p className="tabular-nums text-xs font-semibold text-amber-700 mt-0.5">
                                Overpaid +{formatCurrency(row.paid - row.amount)}
                              </p>
                            ) : (
                              <p className="text-xs font-semibold text-[#0E5A45] mt-0.5">Paid</p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {/* VIEW 1: PROFIT — One Single Crystal-Clear Card */}
      {effectiveView === 'profit' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex items-baseline justify-between gap-3">
            <h3 className="text-base font-bold text-[#111827] min-w-0">Profit</h3>
            <span
              className={`tabular-nums text-xl font-bold shrink-0 whitespace-nowrap ${
                periodData.profit < 0 ? 'text-red-700' : 'text-[#0E5A45]'
              }`}
            >
              {formatCurrency(periodData.profit)}
            </span>
          </div>

          <div className="divide-y divide-slate-100 text-sm">
            <button
              type="button"
              onClick={() => openSalesView('all')}
              className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
            >
              <div className="min-w-0">
                <p className="font-semibold text-[#111827]">Units</p>
                <div className="text-xs text-slate-500 tabular-nums mt-0.5 space-y-0.5">
                  <p>Apartments {formatCurrency(periodData.servicedBilled)}</p>
                  <p>Rentals {formatCurrency(periodData.unfurnishedBilled)}</p>
                </div>
              </div>
              <span className="tabular-nums font-bold text-[#111827] shrink-0 whitespace-nowrap">
                +{formatCurrency(periodData.roomBilled)}
              </span>
            </button>

            {showJacuzzi && (
              <button
                type="button"
                onClick={() => openSalesView('jacuzzi')}
                className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#111827]">Jacuzzi</p>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                    {periodData.hotTubSalesCount}{' '}
                    {periodData.hotTubSalesCount === 1 ? 'session' : 'sessions'}
                  </p>
                </div>
                <span className="tabular-nums font-bold text-[#111827] shrink-0 whitespace-nowrap">
                  +{formatCurrency(periodData.hotTubBilled)}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={!canSeeExpenses}
              onClick={() => openExpensesDrill('summary')}
              className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors disabled:hover:bg-white"
            >
              <div className="min-w-0">
                <p className="font-semibold text-[#111827]">Expenses</p>
                <div className="text-xs text-slate-500 tabular-nums mt-0.5 space-y-0.5">
                  <p>
                    {periodData.periodExpenses.length}{' '}
                    {periodData.periodExpenses.length === 1 ? 'entry' : 'entries'}
                  </p>
                  {periodData.supplierOwed > 0 && (
                    <p className="text-red-700 font-medium">
                      {formatCurrency(periodData.supplierOwed)} unpaid
                    </p>
                  )}
                </div>
              </div>
              <span className="tabular-nums font-bold text-red-700 shrink-0 whitespace-nowrap">
                -{formatCurrency(periodData.totalExpenses)}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* VIEW 2: CASH FLOW — Box 1: Cash Summary → Box 2: Pending & Profit Differences → Box 3: Cash Ledger */}
      {effectiveView === 'cashflow' && (
        <div className="space-y-4">
          {/* BOX 1: PERIOD CASH SUMMARY */}
          <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            <div className="px-4 sm:px-5 py-4 flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#111827]">
                  Cash Flow · {cashFlowPeriodLabel}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {effectiveDuration === 'all_time'
                    ? 'Total cash received minus paid expenses'
                    : 'Cash received minus paid expenses'}
                </p>
              </div>
              <span
                className={`tabular-nums text-xl font-bold shrink-0 whitespace-nowrap ${
                  periodData.cashFlow < 0 ? 'text-red-700' : 'text-[#0E5A45]'
                }`}
              >
                {formatCurrency(periodData.cashFlow)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => openSalesView('all')}
              className="w-full text-left px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
            >
              <span className="text-sm font-semibold text-[#111827] min-w-0">Money In</span>
              <span className="tabular-nums text-sm font-bold text-[#0E5A45] shrink-0 whitespace-nowrap">
                +{formatCurrency(periodData.totalCashIn)}
              </span>
            </button>

            <button
              type="button"
              disabled={!canSeeExpenses}
              onClick={() => openExpensesDrill('summary')}
              className="w-full text-left px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors disabled:hover:bg-white"
            >
              <span className="text-sm font-semibold text-[#111827] min-w-0">Money Out</span>
              <span className="tabular-nums text-sm font-bold text-red-700 shrink-0 whitespace-nowrap">
                -{formatCurrency(periodData.expensesPaid)}
              </span>
            </button>

            {canSeeMoreDurations && effectiveDuration !== 'all_time' && (
              <div className="px-4 sm:px-5 py-3 bg-slate-50/70 flex items-center justify-between gap-3 text-xs">
                <span className="font-medium text-slate-600 min-w-0">
                  All-Time Cash Balance (to date)
                </span>
                <span
                  className={`tabular-nums font-bold shrink-0 whitespace-nowrap ${
                    allTimeCashBalance < 0 ? 'text-red-700' : 'text-[#111827]'
                  }`}
                >
                  {formatCurrency(allTimeCashBalance)}
                </span>
              </div>
            )}
          </section>

          {/* BOX 2: PROFIT VS CASH FLOW & PENDING ITEMS (Text on left, amount on right) */}
          {hasCashFlowDifferences && (
            <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
              <div className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <span className="font-medium text-slate-600 min-w-0">Profit</span>
                <span
                  className={`tabular-nums font-semibold shrink-0 whitespace-nowrap ${
                    periodData.profit < 0 ? 'text-red-700' : 'text-[#111827]'
                  }`}
                >
                  {formatCurrency(periodData.profit)}
                </span>
              </div>

              <div className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <span className="font-medium text-slate-600 min-w-0">Cash Flow</span>
                <span
                  className={`tabular-nums font-semibold shrink-0 whitespace-nowrap ${
                    periodData.cashFlow < 0 ? 'text-red-700' : 'text-[#111827]'
                  }`}
                >
                  {formatCurrency(periodData.cashFlow)}
                </span>
              </div>

              {periodData.guestOwed > 0 ? (
                <button
                  type="button"
                  onClick={() => openSalesView('unpaid')}
                  className="w-full px-4 sm:px-5 py-2.5 bg-slate-50/70 hover:bg-slate-100/70 flex items-center justify-between gap-3 text-left text-xs transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#111827]">Difference from Profit</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      (Cash not yet paid · {periodData.unpaidSalesCount}{' '}
                      {periodData.unpaidSalesCount === 1 ? 'sale' : 'sales'})
                    </p>
                  </div>
                  <span
                    className={`tabular-nums font-bold shrink-0 whitespace-nowrap ${
                      cashVsProfitDiff < 0
                        ? 'text-amber-700'
                        : cashVsProfitDiff > 0
                          ? 'text-[#0E5A45]'
                          : 'text-[#111827]'
                    }`}
                  >
                    {cashVsProfitDiff > 0 ? '+' : ''}
                    {formatCurrency(cashVsProfitDiff)}
                  </span>
                </button>
              ) : (
                <div className="px-4 sm:px-5 py-2.5 bg-slate-50/70 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#111827]">Difference from Profit</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {periodData.supplierOwed > 0
                        ? `(Unpaid expenses · ${periodData.unpaidExpensesCount} ${periodData.unpaidExpensesCount === 1 ? 'bill' : 'bills'})`
                        : periodData.guestOverpaid > 0
                          ? `(Overpaid bookings · ${periodData.overpaidBookings.length})`
                          : `(${cashVsProfitDiff < 0 ? 'Cash not yet paid' : 'Cash received ahead of Profit'})`}
                    </p>
                  </div>
                  <span
                    className={`tabular-nums font-bold shrink-0 whitespace-nowrap ${
                      cashVsProfitDiff < 0
                        ? 'text-amber-700'
                        : cashVsProfitDiff > 0
                          ? 'text-[#0E5A45]'
                          : 'text-[#111827]'
                    }`}
                  >
                    {cashVsProfitDiff > 0 ? '+' : ''}
                    {formatCurrency(cashVsProfitDiff)}
                  </span>
                </div>
              )}

              {periodData.supplierOwed > 0 && (
                <button
                  type="button"
                  disabled={!canSeeExpenses}
                  onClick={() => openExpensesDrill('unpaid')}
                  className="w-full px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors disabled:hover:bg-white"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#111827]">Unpaid Expenses</p>
                    <div className="text-[11px] text-slate-500 mt-0.5 space-y-0.5">
                      <p>(Deducted from Profit, not yet paid)</p>
                      <p className="tabular-nums">
                        {periodData.unpaidExpensesCount}{' '}
                        {periodData.unpaidExpensesCount === 1 ? 'bill' : 'bills'}
                      </p>
                    </div>
                  </div>
                  <span className="tabular-nums text-xs font-semibold text-red-700 shrink-0 whitespace-nowrap">
                    {formatCurrency(periodData.supplierOwed)}
                  </span>
                </button>
              )}

              {periodData.overpaidBookings.map((b) => {
                const extra = (b.amountPaid || 0) - (b.totalAmount || 0);
                const stayLabel = (() => {
                  try {
                    return `${format(parseISO(b.checkIn), 'd MMM')} – ${format(parseISO(b.checkOut), 'd MMM yyyy')}`;
                  } catch {
                    return `${b.checkIn} – ${b.checkOut}`;
                  }
                })();
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => openSaleDetail('room', b.id)}
                    className="w-full text-left px-4 sm:px-5 py-2.5 flex items-start justify-between gap-3 hover:bg-amber-50/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#111827] break-words">
                        Overpaid — Room {b.unitName} ({b.guestName})
                      </p>
                      <div className="text-[11px] text-slate-500 tabular-nums mt-0.5 space-y-0.5">
                        <p>{stayLabel}</p>
                        <p>Total {formatCurrency(b.totalAmount)}</p>
                        <p>Paid {formatCurrency(b.amountPaid)}</p>
                      </div>
                    </div>
                    <div className="text-right shrink-0 whitespace-nowrap">
                      <p className="text-xs font-semibold text-amber-700 tabular-nums">
                        +{formatCurrency(extra)}
                      </p>
                      <p className="text-[11px] font-semibold text-[#0E5A45]">Tap to fix</p>
                    </div>
                  </button>
                );
              })}
            </section>
          )}

          <div className="inline-flex bg-white border border-slate-200 rounded-lg p-0.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'in', label: 'Money In' },
                { id: 'out', label: 'Money Out' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setCashFilter(f.id)}
                className={`px-3 min-h-[32px] text-xs font-semibold rounded-md ${
                  cashFilter === f.id
                    ? 'bg-[#111827] text-white'
                    : 'text-slate-600 hover:text-[#111827]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {groupedCashRows.length === 0 ? (
              <p className="text-sm text-slate-500 py-10 text-center">
                No cash recorded for {dateRange.shortLabel}.
              </p>
            ) : (
              groupedCashRows.map((group) => (
                <div key={group.date}>
                  <div className="px-4 sm:px-5 py-2 bg-slate-50 border-y border-slate-100 first:border-t-0">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 tabular-nums">
                      {formatDateGroupHeader(group.date, todayIso)}
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {group.items.map((row) => (
                      <button
                        key={row.id}
                        type="button"
                        onClick={() => {
                          if (row.sourceKind === 'expense') {
                            const exp = expenses.find((x) => x.id === row.sourceId);
                            if (exp) openExpenseSummary(exp);
                          } else {
                            openSaleDetail(row.sourceKind, row.sourceId);
                          }
                        }}
                        className="w-full text-left px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#111827] break-words">
                            {row.label}
                          </p>
                          <div className="text-xs text-slate-500 mt-0.5 space-y-0.5">
                            <p className="break-words">{row.meta}</p>
                            {row.metaSecondary && <p className="break-words">{row.metaSecondary}</p>}
                          </div>
                        </div>
                        <span
                          className={`tabular-nums text-sm font-bold shrink-0 whitespace-nowrap ${
                            row.direction === 'in' ? 'text-[#0E5A45]' : 'text-red-700'
                          }`}
                        >
                          {row.direction === 'in' ? '+' : '-'}
                          {formatCurrency(row.amount)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {/* VIEW 3A: EXPENSES OVERVIEW — Box 1: Summary + Box 2: Categories (Tap into any category, All Expenses, or Unpaid) */}
      {effectiveView === 'expenses' && canSeeExpenses && expensesDrill === 'summary' && (
        <div className="space-y-4">
          {canManageExpenses && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => openNew()}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs sm:text-sm font-semibold rounded-lg"
              >
                <Plus className="w-4 h-4" />
                <span>Add Expense</span>
              </button>
            </div>
          )}

          {/* BOX 1: SUMMARY (Compact — amount never wraps, multi-line subtitle) */}
          <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            <div className="px-4 sm:px-5 py-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#111827]">Expenses</h3>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums space-y-0.5">
                  {periodData.periodExpenses.length === 0 ? (
                    <>
                      <p>No expenses logged</p>
                      <p>{dateRange.titleLabel}</p>
                    </>
                  ) : (
                    <>
                      <p>{dateRange.titleLabel}</p>
                      {periodData.supplierOwed === 0 && (
                        <p className="text-[#0E5A45] font-medium">All paid</p>
                      )}
                    </>
                  )}
                </div>
              </div>
              <span className="tabular-nums text-xl font-bold text-[#111827] shrink-0 whitespace-nowrap">
                {formatCurrency(periodData.totalExpenses)}
              </span>
            </div>

            {periodData.supplierOwed > 0 && (
              <>
                <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-[#111827] min-w-0">Paid</span>
                  <span className="tabular-nums text-sm font-bold text-[#111827] shrink-0 whitespace-nowrap">
                    {formatCurrency(periodData.expensesPaid)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => openExpensesDrill('unpaid')}
                  className="w-full text-left px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">Unpaid</p>
                    <p className="text-xs text-red-700 font-medium tabular-nums mt-0.5">
                      {periodData.unpaidExpensesCount}{' '}
                      {periodData.unpaidExpensesCount === 1 ? 'bill' : 'bills'} unpaid
                    </p>
                  </div>
                  <span className="tabular-nums text-sm font-bold text-red-700 shrink-0 whitespace-nowrap">
                    {formatCurrency(periodData.supplierOwed)}
                  </span>
                </button>
              </>
            )}

            {periodData.visibleExpenses.length > 0 && (
              <button
                type="button"
                onClick={() => openExpensesDrill('all')}
                className="w-full text-left px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100/70 transition-colors"
              >
                <span className="text-sm font-semibold text-[#111827] tabular-nums">
                  All Expenses
                  <span className="font-normal text-slate-400 ml-1.5">
                    ({periodData.periodExpenses.length})
                  </span>
                </span>
                <span className="text-xs font-semibold text-slate-500 tabular-nums shrink-0 whitespace-nowrap">
                  View by date
                </span>
              </button>
            )}
          </section>

          {/* BOX 2: CATEGORIES (Tap any category to open its list) */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <h3 className="text-sm sm:text-base font-bold text-[#111827]">Categories</h3>

              {canManageExpenses && !addingCategoryInBox && (
                <button
                  type="button"
                  onClick={() => {
                    setCategoryError(null);
                    setNewCategoryName('');
                    setAddingCategoryInBox(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[32px] bg-white border border-slate-200 hover:border-[#111827] text-xs font-semibold text-[#111827] rounded-lg shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Category</span>
                </button>
              )}
            </div>

            {addingCategoryInBox && (
              <form
                onSubmit={handleAddCategoryFromBox}
                className="px-4 py-3 border-b border-slate-100 bg-slate-50/60 space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    autoFocus
                    required
                    maxLength={60}
                    placeholder="e.g. Security, Generator Fuel, Garden"
                    value={newCategoryName}
                    onChange={(e) => {
                      setNewCategoryName(e.target.value);
                      setCategoryError(null);
                    }}
                    className="flex-1 min-w-[180px] min-h-[38px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="submit"
                      disabled={savingCategory || !newCategoryName.trim()}
                      className="px-3.5 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-60"
                    >
                      {savingCategory ? 'Saving…' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingCategoryInBox(false);
                        setCategoryError(null);
                      }}
                      className="px-3 min-h-[38px] bg-white border border-slate-200 text-slate-600 text-xs font-semibold rounded-lg"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
                {categoryError && (
                  <p className="text-xs font-medium text-red-700">{categoryError}</p>
                )}
              </form>
            )}

            {periodData.categoryBreakdown.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {periodData.categoryBreakdown.map((item) => (
                  <button
                    key={item.category}
                    type="button"
                    onClick={() => openExpensesDrill('category', item.category)}
                    className="w-full text-left px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm bg-white hover:bg-slate-50 active:bg-slate-100/70 transition-colors"
                  >
                    <span className="font-semibold text-[#111827] min-w-0 break-words">
                      {item.label}
                      <span className="font-normal text-slate-400 ml-1.5">({item.count})</span>
                    </span>
                    <span className="tabular-nums font-bold text-[#111827] shrink-0 whitespace-nowrap">
                      {formatCurrency(item.amount)}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500 px-4 py-6 text-center">
                No expenses logged for {dateRange.shortLabel}.
              </p>
            )}

            {unusedCustomCategories.length > 0 && (
              <div className="px-4 sm:px-5 py-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Custom:
                </span>
                {unusedCustomCategories.map((cat) => (
                  <span
                    key={cat.id}
                    className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md"
                  >
                    <span>{cat.name}</span>
                    {isAdmin && (
                      <button
                        type="button"
                        aria-label={`Remove ${cat.name}`}
                        onClick={() => {
                          if (activePropertyId) deleteCustomExpenseCategory(activePropertyId, cat.id);
                        }}
                        className="p-0.5 text-slate-400 hover:text-red-700 rounded"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* VIEW 3B: DRILLED-IN EXPENSES LIST (All Expenses / Unpaid Expenses / Category) */}
      {effectiveView === 'expenses' && canSeeExpenses && expensesDrill !== 'summary' && (
        <div className="space-y-3.5">
          {/* Focused Subtotal Bar + Contextual Add Expense */}
          <section className="bg-white border border-slate-200 rounded-xl px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#111827]">
                {expensesDrill === 'all'
                  ? 'All Expenses'
                  : expensesDrill === 'unpaid'
                    ? 'Unpaid Expenses'
                    : categoryFilter !== 'all'
                      ? getExpenseCategoryLabel(categoryFilter, customExpenseCategories)
                      : 'Expenses'}
              </p>
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums space-y-0.5">
                <p>
                  {filteredExpensesTotals.count}{' '}
                  {filteredExpensesTotals.count === 1 ? 'entry' : 'entries'}
                </p>
                {expensesDrill !== 'unpaid' && filteredExpensesTotals.total > 0 && (
                  <p
                    className={
                      filteredExpensesTotals.unpaid > 0
                        ? 'text-red-700 font-medium'
                        : 'text-[#0E5A45] font-medium'
                    }
                  >
                    {filteredExpensesTotals.unpaid > 0
                      ? `${formatCurrency(filteredExpensesTotals.unpaid)} unpaid`
                      : 'All paid'}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span
                className={`tabular-nums text-lg font-bold whitespace-nowrap ${
                  expensesDrill === 'unpaid' ? 'text-red-700' : 'text-[#111827]'
                }`}
              >
                {formatCurrency(
                  expensesDrill === 'unpaid'
                    ? filteredExpensesTotals.unpaid
                    : filteredExpensesTotals.total,
                )}
              </span>
              {canManageExpenses && (
                <button
                  type="button"
                  onClick={() =>
                    openNew(
                      expensesDrill === 'category' && categoryFilter !== 'all'
                        ? categoryFilter
                        : undefined,
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 min-h-[34px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              )}
            </div>
          </section>

          {/* Search */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search expenses…"
              value={expenseSearch}
              onChange={(e) => setExpenseSearch(e.target.value)}
              className="w-full min-h-[40px] pl-9 pr-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          {/* Date-Grouped Expense Entries */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {groupedExpenses.length === 0 ? (
              <p className="text-sm text-slate-500 py-10 text-center">No expenses found.</p>
            ) : (
              groupedExpenses.map((group) => (
                <div key={group.date}>
                  <div className="px-4 sm:px-5 py-2 bg-slate-50 border-y border-slate-100 first:border-t-0">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 tabular-nums">
                      {formatDateGroupHeader(group.date, todayIso)}
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {group.items.map((e) => {
                      const dupInfo = !e.isDeleted ? expenseDuplicateMap.get(e.id) : undefined;
                      const isBusy = busyAuditId === e.id;
                      return (
                        <div
                          key={e.id}
                          className={`px-4 sm:px-5 py-3 space-y-2 ${
                            e.isDeleted
                              ? 'bg-red-50/35'
                              : dupInfo
                                ? 'bg-amber-50/35'
                                : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <button
                              type="button"
                              disabled={Boolean(e.isDeleted)}
                              onClick={() => openExpenseSummary(e)}
                              className="text-left min-w-0 flex-1 disabled:cursor-default"
                            >
                              <p
                                className={`text-sm font-semibold leading-snug break-words ${
                                  e.isDeleted ? 'line-through text-slate-400' : 'text-[#111827]'
                                }`}
                              >
                                {e.title}
                              </p>
                              <div className="text-xs text-slate-500 mt-0.5 leading-snug space-y-0.5 break-words">
                                <p>{getExpenseCategoryLabel(e.category, customExpenseCategories)}</p>
                                {e.lineItems && e.lineItems.length > 1 && (
                                  <p>{e.lineItems.length} items</p>
                                )}
                                {e.repairDuration && <p>{e.repairDuration}</p>}
                                {e.loggedBy && <p>{e.loggedBy}</p>}
                                {!e.isDeleted && e.editFlag && (
                                  <p className="text-slate-600 font-medium">Edited</p>
                                )}
                              </div>
                            </button>

                            <button
                              type="button"
                              disabled={Boolean(e.isDeleted)}
                              onClick={() => openExpenseSummary(e)}
                              className="text-right shrink-0 whitespace-nowrap disabled:cursor-default"
                            >
                              <p
                                className={`tabular-nums text-sm font-bold whitespace-nowrap ${
                                  e.isDeleted ? 'line-through text-slate-400' : 'text-[#111827]'
                                }`}
                              >
                                {formatCurrency(e.amount)}
                              </p>
                              {!e.isDeleted && (
                                <p
                                  className={`text-xs font-semibold ${
                                    e.paymentStatus === 'unpaid_credit'
                                      ? 'text-red-700'
                                      : 'text-[#0E5A45]'
                                  }`}
                                >
                                  {e.paymentStatus === 'unpaid_credit' ? 'Unpaid' : 'Paid'}
                                </p>
                              )}
                            </button>
                          </div>

                          {e.isDeleted && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-red-100/80">
                              <p className="text-xs font-medium text-red-700">
                                Deleted by {e.deletedBy || 'Staff'} · Excluded from totals
                              </p>
                              {canClear ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleRestoreExpense(e.id)}
                                    className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#111827] bg-white border border-slate-200 hover:border-slate-400 rounded-lg disabled:opacity-60"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Restore
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handlePermanentClearExpense(e.id)}
                                    className={`inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold rounded-lg disabled:opacity-60 ${
                                      confirmClearId === e.id
                                        ? 'bg-red-700 text-white'
                                        : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                                    }`}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    {confirmClearId === e.id ? 'Tap Again' : 'Clear'}
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-500">
                                  Awaiting admin clearance
                                </span>
                              )}
                            </div>
                          )}

                          {dupInfo && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-amber-200/70">
                              <p className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>Possible double entry · {dupInfo.reason}</span>
                              </p>
                              {canClear ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleClearDuplicateRecord('expenses', e.id, dupInfo.siblingIds)
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#0E5A45] bg-white border border-slate-200 hover:border-[#0E5A45] rounded-lg disabled:opacity-60 shrink-0"
                                >
                                  <Check className="w-3 h-3" />
                                  Clear Flag
                                </button>
                              ) : (
                                <span className="text-xs text-amber-700">
                                  Awaiting admin clearance
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {/* EXPENSE SUMMARY SHEET */}
      <ModalSheet
        open={Boolean(selectedExpense)}
        onClose={() => {
          setSelectedExpenseId(null);
          setConfirmDeleteExpenseSummary(false);
        }}
        title="Expense Summary"
      >
        {selectedExpense &&
          (() => {
            const e = selectedExpense;
            const dupInfo = expenseDuplicateMap.get(e.id);
            const dateFmt = (() => {
              try {
                return format(parseISO(e.date), 'EEE, d MMM yyyy');
              } catch {
                return e.date;
              }
            })();

            return (
              <div className="space-y-4">
                {expenseSummaryError && (
                  <div className="p-3 text-xs sm:text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                    {expenseSummaryError}
                  </div>
                )}

                {dupInfo && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                    <span className="inline-flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>{dupInfo.reason || 'Possible double entry.'}</span>
                    </span>
                    {canClear && (
                      <button
                        type="button"
                        disabled={busyAuditId === e.id}
                        onClick={() =>
                          handleClearDuplicateRecord('expenses', e.id, dupInfo.siblingIds)
                        }
                        className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#0E5A45] bg-white border border-slate-200 hover:border-[#0E5A45] rounded-lg shrink-0"
                      >
                        <Check className="w-3 h-3" />
                        Clear Flag
                      </button>
                    )}
                  </div>
                )}

                {e.editFlag && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#111827]">
                        Edited by {e.lastEditedBy || 'Staff'}
                        {e.lastEditedAt ? ` · ${formatTimestamp(e.lastEditedAt)}` : ''}
                      </p>
                      {e.lastEditSummary && (
                        <p className="text-slate-600 mt-0.5 break-words">{e.lastEditSummary}</p>
                      )}
                    </div>
                    {canClear && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyAuditId === e.id}
                          onClick={() => handleClearEditRecord('expenses', e.id)}
                          className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-white bg-[#0E5A45] hover:bg-[#094434] rounded-lg shrink-0 disabled:opacity-50"
                        >
                          <Check className="w-3 h-3" />
                          Approve
                        </button>
                        {e.previousSnapshot && (
                          <button
                            type="button"
                            disabled={busyAuditId === e.id}
                            onClick={() => handleRevertEditRecord('expenses', e.id)}
                            className={`inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold rounded-lg border shrink-0 disabled:opacity-50 ${
                              confirmRevertEditKey === `expenses_${e.id}`
                                ? 'bg-amber-700 text-white border-amber-700'
                                : 'text-amber-800 bg-white border-slate-200 hover:border-amber-700'
                            }`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            {confirmRevertEditKey === `expenses_${e.id}`
                              ? 'Tap to Restore'
                              : 'Restore'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 text-sm">
                  <div className="px-4 py-3 flex items-baseline justify-between gap-3">
                    <span className="text-xs text-slate-500">Amount</span>
                    <span className="tabular-nums text-lg font-bold text-[#111827]">
                      {formatCurrency(e.amount)}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Status</span>
                    <span
                      className={`font-semibold ${
                        e.paymentStatus === 'unpaid_credit' ? 'text-red-700' : 'text-[#0E5A45]'
                      }`}
                    >
                      {e.paymentStatus === 'unpaid_credit' ? 'Unpaid' : 'Paid'}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Item</span>
                    <span className="font-semibold text-[#111827] text-right break-words">
                      {e.title}
                    </span>
                  </div>
                  {e.lineItems && e.lineItems.length > 1 && (
                    <div className="px-4 py-3 space-y-2 bg-slate-50/60">
                      <p className="text-xs font-semibold text-slate-500">
                        Items Paid For ({e.lineItems.length})
                      </p>
                      <div className="space-y-1.5">
                        {e.lineItems.map((item, idx) => (
                          <div
                            key={`${item.description}-${idx}`}
                            className="flex items-baseline justify-between gap-3 text-xs"
                          >
                            <span className="text-[#111827] min-w-0 break-words">
                              {item.description}
                            </span>
                            <span className="tabular-nums font-semibold text-[#111827] shrink-0 whitespace-nowrap">
                              {formatCurrency(item.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Category</span>
                    <span className="font-medium text-[#111827] text-right">
                      {getExpenseCategoryLabel(e.category, customExpenseCategories)}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Date</span>
                    <span className="font-medium text-[#111827] tabular-nums">{dateFmt}</span>
                  </div>
                  {e.vendor && (
                    <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-500">Vendor / Person</span>
                      <span className="font-medium text-[#111827] text-right break-words">
                        {e.vendor}
                      </span>
                    </div>
                  )}
                  {e.repairDuration && (
                    <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-500">Repair Duration</span>
                      <span className="font-medium text-[#111827] text-right">
                        {e.repairDuration}
                      </span>
                    </div>
                  )}
                  {e.maintenanceTicketId && ticketById.get(e.maintenanceTicketId) && (
                    <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-500">Linked Repair</span>
                      <span className="font-medium text-[#111827] text-right break-words">
                        {ticketById.get(e.maintenanceTicketId)?.title}
                      </span>
                    </div>
                  )}
                  {e.loggedBy && (
                    <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-500">Logged By</span>
                      <span className="font-medium text-[#111827]">{e.loggedBy}</span>
                    </div>
                  )}
                  {e.notes && (
                    <div className="px-4 py-2.5 space-y-1">
                      <p className="text-xs text-slate-500">Notes</p>
                      <p className="text-xs text-[#111827] leading-relaxed break-words">
                        {e.notes}
                      </p>
                    </div>
                  )}
                </div>

                {canManageExpenses && (
                  <div className="space-y-2.5 pt-1">
                    {e.paymentStatus === 'unpaid_credit' && (
                      <button
                        type="button"
                        onClick={() => settleSupplierBill(e)}
                        className="w-full min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl"
                      >
                        Mark Paid ({formatCurrency(e.amount)})
                      </button>
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditExpense(e)}
                        className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-[#111827] hover:bg-slate-800 text-white text-xs font-semibold rounded-xl"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFromExpenseSummary(e)}
                        className={`flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl ${
                          confirmDeleteExpenseSummary
                            ? 'bg-red-700 text-white'
                            : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{confirmDeleteExpenseSummary ? 'Tap Again' : 'Delete'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
      </ModalSheet>

      {/* ADD / EDIT EXPENSE SHEET */}
      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Expense' : 'Add Expense'}
      >
        {expenseFormError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {expenseFormError}
          </div>
        )}
        {modalDuplicateMatch && (
          <div className="mb-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs font-medium text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Possible double entry detected</p>
              <p className="mt-0.5">
                {modalDuplicateMatch.reason}. If you still save this, it will be flagged for admin
                review.
              </p>
            </div>
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-4">
          <div className="min-w-0 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                What was paid for?
              </label>
              {form.lineItems.length < 30 && (
                <button
                  type="button"
                  onClick={addLineItemRow}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E5A45] hover:underline shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add row
                </button>
              )}
            </div>

            <div className="space-y-2">
              {form.lineItems.map((item, idx) => (
                <div
                  key={idx}
                  className={
                    form.lineItems.length > 1
                      ? 'p-2.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2'
                      : 'space-y-2'
                  }
                >
                  {form.lineItems.length > 1 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Item {idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeLineItemRow(idx)}
                        aria-label={`Remove item ${idx + 1}`}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-red-700"
                      >
                        <X className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_150px] gap-2">
                    <input
                      type="text"
                      required={idx === 0}
                      placeholder={
                        idx === 0
                          ? 'e.g. Yaka electricity, soap, bulbs'
                          : `Item ${idx + 1} description`
                      }
                      value={item.description}
                      onChange={(e) => updateLineItem(idx, { description: e.target.value })}
                      className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                    />
                    <UgxInput
                      value={item.amount}
                      onChange={(v) => updateLineItem(idx, { amount: v })}
                      required={idx === 0}
                      placeholder={`Amount (${activeCurrency})`}
                      ariaLabel={`Item ${idx + 1} amount in ${activeCurrency}`}
                    />
                  </div>
                </div>
              ))}
            </div>

            {form.lineItems.length > 1 && (
              <div className="space-y-2.5 pt-0.5">
                <div className="px-3.5 py-2.5 rounded-xl bg-slate-100/80 border border-slate-200 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-700">
                    Total ({form.lineItems.length} rows)
                  </span>
                  <span className="tabular-nums text-sm font-bold text-[#111827] shrink-0 whitespace-nowrap">
                    {formatCurrency(formComputed.totalAmount)}
                  </span>
                </div>

                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Summary Label (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    placeholder={formComputed.autoTitle || 'e.g. Cleaning supplies run'}
                    value={form.title}
                    onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                    className="w-full max-w-full min-w-0 min-h-[42px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-semibold text-slate-700">Category</label>
                {!addingCategoryInModal && (
                  <button
                    type="button"
                    onClick={() => setAddingCategoryInModal(true)}
                    className="text-xs font-semibold text-[#0E5A45] hover:underline shrink-0"
                  >
                    + New
                  </button>
                )}
              </div>
              <select
                value={form.category}
                onChange={(e) =>
                  setForm((p) => ({ ...p, category: e.target.value as ExpenseCategory }))
                }
                className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
              >
                {allCategoryOptions
                  .filter((c) => jacuzziEnabled || c.value !== 'hot_tub' || form.category === 'hot_tub')
                  .map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
              </select>
            </div>

            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Date</label>
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          {addingCategoryInModal && (
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
              <p className="text-xs font-semibold text-slate-700">Add new expense category</p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={60}
                  placeholder="Category name"
                  value={modalCategoryName}
                  onChange={(e) => setModalCategoryName(e.target.value)}
                  className="flex-1 min-w-0 min-h-[38px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                />
                <button
                  type="button"
                  disabled={savingModalCategory || !modalCategoryName.trim()}
                  onClick={handleAddCategoryInModal}
                  className="px-3 min-h-[38px] bg-[#0E5A45] text-white text-xs font-semibold rounded-lg disabled:opacity-60 shrink-0"
                >
                  {savingModalCategory ? '…' : 'Add'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingCategoryInModal(false);
                    setModalCategoryName('');
                  }}
                  className="px-2.5 min-h-[38px] bg-white border border-slate-200 text-slate-600 text-xs font-semibold rounded-lg shrink-0"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {isRepairExpenseCategory && (
            <div className="min-w-0 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Repair Duration (Optional)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {['1 hour', 'Half day', '1 day', '2 days', '1 week'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, repairDuration: preset }))}
                    className={`px-2.5 min-h-[32px] text-xs font-semibold rounded-lg border ${
                      form.repairDuration === preset
                        ? 'bg-[#111827] text-white border-[#111827]'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="text"
                maxLength={60}
                placeholder="e.g. 3 hours, 2 days"
                value={form.repairDuration}
                onChange={(e) => setForm((p) => ({ ...p, repairDuration: e.target.value }))}
                className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Payment Status
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, paymentStatus: 'paid' }))}
                className={`min-h-[40px] rounded-lg text-xs font-semibold border ${
                  form.paymentStatus === 'paid'
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#111827] border-slate-200'
                }`}
              >
                Paid Now
              </button>
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, paymentStatus: 'unpaid_credit' }))}
                className={`min-h-[40px] rounded-lg text-xs font-semibold border ${
                  form.paymentStatus === 'unpaid_credit'
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#111827] border-slate-200'
                }`}
              >
                Not Paid Yet
              </button>
            </div>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Shop or Person Paid (Optional)
            </label>
            <input
              type="text"
              placeholder="Optional"
              value={form.vendor}
              onChange={(e) => setForm((p) => ({ ...p, vendor: e.target.value }))}
              className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <input
              type="text"
              placeholder="Optional"
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          {expenseFormError && (
            <div className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {expenseFormError}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2">
            {editing ? (
              <button
                type="button"
                onClick={handleDelete}
                className={`inline-flex items-center gap-1.5 px-3.5 min-h-[44px] text-xs font-semibold rounded-xl ${
                  confirmDelete
                    ? 'bg-red-700 text-white'
                    : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                {confirmDelete ? 'Tap Again' : 'Delete'}
              </button>
            ) : (
              <div />
            )}

            <button
              type="submit"
              disabled={saving}
              className="px-6 min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save Expense'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* UNIFIED ROOM BOOKING / SALE SUMMARY SHEET */}
      <BookingSummarySheet
        booking={activeSelectedSale?.kind === 'room' ? activeSelectedSale.booking : null}
        unit={
          activeSelectedSale?.kind === 'room'
            ? units.find((u) => u.id === activeSelectedSale.booking.unitId) ||
              units.find(
                (u) =>
                  u.code.toLowerCase() ===
                  (activeSelectedSale.booking.unitName || '').trim().toLowerCase(),
              ) ||
              null
            : null
        }
        duplicateInfo={
          activeSelectedSale?.kind === 'room'
            ? bookingDuplicateMap.get(activeSelectedSale.booking.id) || null
            : null
        }
        canManage={canManageBookings}
        canClear={canClear}
        staffDisplayName={staffProfile?.displayName || 'Staff'}
        onClose={() => {
          setSelectedSale(null);
          setConfirmDeleteSale(false);
          setSaleActionError(null);
        }}
        onEdit={(b) => openEditRoomSale(b)}
      />

      {/* JACUZZI SALE SUMMARY SHEET */}
      <ModalSheet
        open={activeSelectedSale?.kind === 'hottub'}
        onClose={() => {
          setSelectedSale(null);
          setConfirmDeleteSale(false);
          setSaleActionError(null);
        }}
        title="Jacuzzi Sale"
      >
        {activeSelectedSale?.kind === 'hottub' &&
          (() => {
            const h = activeSelectedSale.hotTub;
            const isComp = h.paymentStatus === 'complimentary';
            const paid = h.paymentStatus === 'paid' ? h.fee || 0 : 0;
            const owed = h.paymentStatus === 'pending_credit' ? h.fee || 0 : 0;
            const dupInfo = hotTubDuplicateMap.get(h.id);
            const dateFmt = (() => {
              try {
                return format(parseISO(h.date), 'EEE, d MMM yyyy');
              } catch {
                return h.date;
              }
            })();

            return (
              <div className="space-y-4">
                {saleActionError && (
                  <div className="p-3 text-xs sm:text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                    {saleActionError}
                  </div>
                )}

                {dupInfo && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                    <span className="inline-flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>{dupInfo.reason || 'Flagged as a possible double entry.'}</span>
                    </span>
                    {canClear && (
                      <button
                        type="button"
                        disabled={busyAuditId === h.id}
                        onClick={() =>
                          handleClearDuplicateRecord('hotTubBookings', h.id, dupInfo.siblingIds)
                        }
                        className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#0E5A45] bg-white border border-slate-200 hover:border-[#0E5A45] rounded-lg shrink-0"
                      >
                        <Check className="w-3 h-3" />
                        Clear Flag
                      </button>
                    )}
                  </div>
                )}

                {h.editFlag && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#111827]">
                        Edited by {h.lastEditedBy || 'Staff'}
                        {h.lastEditedAt ? ` · ${formatTimestamp(h.lastEditedAt)}` : ''}
                      </p>
                      {h.lastEditSummary && (
                        <p className="text-slate-600 mt-0.5 break-words">{h.lastEditSummary}</p>
                      )}
                    </div>
                    {canClear && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyAuditId === h.id}
                          onClick={() => handleClearEditRecord('hotTubBookings', h.id)}
                          className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-white bg-[#0E5A45] hover:bg-[#094434] rounded-lg shrink-0 disabled:opacity-50"
                        >
                          <Check className="w-3 h-3" />
                          Approve
                        </button>
                        {h.previousSnapshot && (
                          <button
                            type="button"
                            disabled={busyAuditId === h.id}
                            onClick={() => handleRevertEditRecord('hotTubBookings', h.id)}
                            className={`inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold rounded-lg border shrink-0 disabled:opacity-50 ${
                              confirmRevertEditKey === `hotTubBookings_${h.id}`
                                ? 'bg-amber-700 text-white border-amber-700'
                                : 'text-amber-800 bg-white border-slate-200 hover:border-amber-700'
                            }`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            {confirmRevertEditKey === `hotTubBookings_${h.id}`
                              ? 'Tap to Restore'
                              : 'Restore'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden text-sm">
                  <div className="px-4 py-3 flex items-baseline justify-between gap-3">
                    <span className="text-xs font-medium text-slate-500">Session Fee</span>
                    <span className="tabular-nums text-lg font-bold text-[#111827]">
                      {isComp ? 'Complimentary' : formatCurrency(h.fee)}
                    </span>
                  </div>
                  {!isComp &&
                    (owed > 0 ? (
                      <>
                        <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                          <span className="text-xs text-slate-500">Paid</span>
                          <span className="tabular-nums font-bold text-[#0E5A45]">
                            {formatCurrency(paid)}
                          </span>
                        </div>
                        <div className="px-4 py-2.5 flex items-center justify-between gap-3 bg-amber-50/40">
                          <span className="text-xs font-medium text-amber-800">Unpaid</span>
                          <span className="tabular-nums font-bold text-amber-800">
                            {formatCurrency(owed)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <span className="text-xs text-slate-500">Payment</span>
                        <span className="font-semibold text-[#0E5A45]">Paid</span>
                      </div>
                    ))}
                </div>

                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 text-sm">
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Guest</span>
                    <span className="font-semibold text-[#111827] text-right break-words">
                      {h.guestName}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Room / Source</span>
                    <span className="font-semibold text-[#111827] text-right">
                      {h.unitName || 'Walk-in'}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Date</span>
                    <span className="font-medium text-[#111827] tabular-nums">{dateFmt}</span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Time Slot</span>
                    <span className="font-medium text-[#111827] tabular-nums">
                      {h.startTime} – {h.endTime}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Guests</span>
                    <span className="font-medium text-[#111827] tabular-nums">
                      {h.guestCount}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Payment Method</span>
                    <span className="font-medium text-[#111827]">
                      {PAYMENT_METHOD_LABELS[h.paymentMethod] || h.paymentMethod}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Cleaned</span>
                    <span className="font-medium text-[#111827]">
                      {h.sanitized ? 'Yes' : 'Not yet'}
                    </span>
                  </div>
                  {h.notes && (
                    <div className="px-4 py-2.5 space-y-1">
                      <p className="text-xs text-slate-500">Notes</p>
                      <p className="text-xs text-[#111827] leading-relaxed break-words">
                        {h.notes}
                      </p>
                    </div>
                  )}
                </div>

                {canManageHotTub && (
                  <div className="space-y-2.5 pt-1">
                    {owed > 0 && (
                      <button
                        type="button"
                        disabled={savingSalePay}
                        onClick={() => handleMarkHotTubPaid(h)}
                        className="w-full min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-50"
                      >
                        {savingSalePay ? 'Updating…' : `Mark Paid (${formatCurrency(owed)})`}
                      </button>
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditJacuzziSale(h)}
                        className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-[#111827] hover:bg-slate-800 text-white text-xs font-semibold rounded-xl"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSale('hottub', h.id)}
                        className={`flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl ${
                          confirmDeleteSale
                            ? 'bg-red-700 text-white'
                            : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{confirmDeleteSale ? 'Tap Again' : 'Delete'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
      </ModalSheet>

      {/* EDIT ROOM SALE MODAL */}
      <ModalSheet
        open={Boolean(editingRoomSale)}
        onClose={() => setEditingRoomSale(null)}
        title="Edit Room Sale"
      >
        {roomEditError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {roomEditError}
          </div>
        )}
        <form onSubmit={handleSaveRoomSaleEdit} className="space-y-4">
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Room</label>
            <select
              value={roomEditForm.unitId}
              onChange={(e) => {
                const nextId = e.target.value;
                setRoomEditForm((p) => ({
                  ...p,
                  unitId: nextId,
                }));
              }}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            >
              {sortedUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {formatUnitDisplayLabel(u)} ({u.unitType === 'unfurnished' ? 'Rental' : 'Apartment'})
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {roomEditUnit?.unitType === 'unfurnished'
                ? `Monthly Rate (${activeCurrency})`
                : `Nightly Rate (${activeCurrency})`}
            </label>
            <UgxInput
              value={roomEditForm.unitRate}
              min={0}
              onChange={(v) => {
                setRoomEditError(null);
                setRoomEditForm((p) => ({ ...p, unitRate: v }));
              }}
              ariaLabel={`Room rate in ${activeCurrency}`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Arrival</label>
              <input
                type="date"
                required
                value={roomEditForm.checkIn}
                onChange={(e) => setRoomEditForm((p) => ({ ...p, checkIn: e.target.value }))}
                className="w-full min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Departure</label>
              <input
                type="date"
                required
                value={roomEditForm.checkOut}
                onChange={(e) => setRoomEditForm((p) => ({ ...p, checkOut: e.target.value }))}
                className="w-full min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-700">Total Room Cost</p>
              <p className="text-[11px] text-slate-500 tabular-nums">
                {roomEditPricing.unitLabel} · Auto-calculated
              </p>
            </div>
            <p className="tabular-nums text-base font-bold text-[#111827]">
              {formatCurrency(roomEditPricing.total)}
            </p>
          </div>

          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Amount Paid ({activeCurrency})
              </label>
              {roomEditPricing.total > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setRoomEditForm((p) => ({ ...p, amountPaid: roomEditPricing.total }))
                  }
                  className="text-xs font-semibold text-[#0E5A45] hover:underline shrink-0"
                >
                  Full amount
                </button>
              )}
            </div>
            <UgxInput
              value={roomEditForm.amountPaid}
              onChange={(v) => setRoomEditForm((p) => ({ ...p, amountPaid: v }))}
              ariaLabel={`Amount paid in ${activeCurrency}`}
            />
            {roomEditPricing.total > 0 && (
              <p
                className={`text-xs font-semibold tabular-nums mt-1 ${
                  (roomEditForm.amountPaid || 0) === roomEditPricing.total
                    ? 'text-[#0E5A45]'
                    : 'text-amber-700'
                }`}
              >
                {(roomEditForm.amountPaid || 0) > roomEditPricing.total
                  ? `Overpaid by ${formatCurrency(
                      (roomEditForm.amountPaid || 0) - roomEditPricing.total,
                    )} — tap Full amount to match`
                  : (roomEditForm.amountPaid || 0) === roomEditPricing.total
                    ? 'Paid'
                    : `Unpaid: ${formatCurrency(
                        roomEditPricing.total - (roomEditForm.amountPaid || 0),
                      )}`}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Guest Name
              </label>
              <input
                type="text"
                required
                value={roomEditForm.guestName}
                onChange={(e) => setRoomEditForm((p) => ({ ...p, guestName: e.target.value }))}
                className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Phone (Optional)
              </label>
              <input
                type="tel"
                value={roomEditForm.guestPhone}
                onChange={(e) => setRoomEditForm((p) => ({ ...p, guestPhone: e.target.value }))}
                className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Payment Method
            </label>
            <select
              value={roomEditForm.paymentMethod}
              onChange={(e) =>
                setRoomEditForm((p) => ({
                  ...p,
                  paymentMethod: e.target.value as BookingPaymentMethod,
                }))
              }
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            >
              <option value="cash">Cash</option>
              <option value="credit_card">Card / Mobile Money</option>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="credit_tab">Pay Later</option>
            </select>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <input
              type="text"
              value={roomEditForm.notes}
              onChange={(e) => setRoomEditForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          {roomEditError && (
            <div className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {roomEditError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingRoomSale(null)}
              className="px-4 min-h-[44px] bg-white border border-slate-200 text-slate-600 text-sm font-semibold rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingRoomEdit}
              className="px-6 min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
            >
              {savingRoomEdit ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* EDIT JACUZZI SALE MODAL */}
      <ModalSheet
        open={Boolean(editingJacuzziSale)}
        onClose={() => setEditingJacuzziSale(null)}
        title="Edit Jacuzzi Sale"
      >
        {jacuzziEditError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {jacuzziEditError}
          </div>
        )}
        <form onSubmit={handleSaveJacuzziSaleEdit} className="space-y-4">
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Amount ({activeCurrency})
            </label>
            <UgxInput
              value={jacuzziEditForm.fee}
              onChange={(v) => setJacuzziEditForm((p) => ({ ...p, fee: v }))}
              ariaLabel={`Jacuzzi fee in ${activeCurrency}`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Date</label>
              <input
                type="date"
                required
                value={jacuzziEditForm.date}
                onChange={(e) => setJacuzziEditForm((p) => ({ ...p, date: e.target.value }))}
                className="w-full min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Room</label>
              <select
                value={jacuzziEditForm.unitId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const u = units.find((item) => item.id === nextId);
                  setJacuzziEditForm((p) => ({
                    ...p,
                    unitId: nextId,
                    unitName: u?.code || 'Walk-in Guest',
                  }));
                }}
                className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="">Walk-in Guest</option>
                {sortedUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    {formatUnitDisplayLabel(u)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Guest Name</label>
            <input
              type="text"
              required
              value={jacuzziEditForm.guestName}
              onChange={(e) => setJacuzziEditForm((p) => ({ ...p, guestName: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Start Time
              </label>
              <input
                type="time"
                required
                value={jacuzziEditForm.startTime}
                onChange={(e) => setJacuzziEditForm((p) => ({ ...p, startTime: e.target.value }))}
                className="w-full min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">End Time</label>
              <input
                type="time"
                required
                value={jacuzziEditForm.endTime}
                onChange={(e) => setJacuzziEditForm((p) => ({ ...p, endTime: e.target.value }))}
                className="w-full min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Payment Status
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setJacuzziEditForm((p) => ({ ...p, paymentStatus: 'paid' }))}
                className={`min-h-[40px] rounded-lg text-xs font-semibold border ${
                  jacuzziEditForm.paymentStatus === 'paid'
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#111827] border-slate-200'
                }`}
              >
                Paid
              </button>
              <button
                type="button"
                onClick={() =>
                  setJacuzziEditForm((p) => ({ ...p, paymentStatus: 'pending_credit' }))
                }
                className={`min-h-[40px] rounded-lg text-xs font-semibold border ${
                  jacuzziEditForm.paymentStatus === 'pending_credit'
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#111827] border-slate-200'
                }`}
              >
                Unpaid
              </button>
            </div>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <input
              type="text"
              value={jacuzziEditForm.notes}
              onChange={(e) => setJacuzziEditForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <label className="flex items-center gap-3 min-h-[42px] px-3 rounded-lg bg-white border border-slate-200 text-xs font-medium text-[#111827]">
            <input
              type="checkbox"
              checked={jacuzziEditForm.sanitized}
              onChange={(e) => setJacuzziEditForm((p) => ({ ...p, sanitized: e.target.checked }))}
              className="w-4 h-4 accent-[#111827]"
            />
            Cleaned after use
          </label>

          {jacuzziEditError && (
            <div className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {jacuzziEditError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingJacuzziSale(null)}
              className="px-4 min-h-[44px] bg-white border border-slate-200 text-slate-600 text-sm font-semibold rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingJacuzziEdit}
              className="px-6 min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
            >
              {savingJacuzziEdit ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}
