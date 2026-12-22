import React, { useMemo, useState } from 'react';
import {
  addDays,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
} from 'date-fns';
import {
  AlertTriangle,
  BarChart3,
  BedDouble,
  Loader2,
  Phone,
  Receipt,
  Trash2,
  Waves,
} from 'lucide-react';
import type { QuickIntent, ScreenId } from '../App';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  createBooking,
  ensureCustomerForBooking,
  softDeleteRecord,
  updateBooking,
} from '../lib/vismaService';
import {
  ApartmentUnit,
  Booking,
  BookingPaymentStatus,
  buildBookingDuplicateMap,
  buildEditDiffSummary,
  buildExpenseDuplicateMap,
  buildHotTubDuplicateMap,
  calculateStayPricing,
  canClearAudit,
  canStaff,
  canViewMoreDurations,
  canViewReports,
  compareUnitsNaturally,
  deriveUnitRateFromTotal,
  findDuplicateBookingMatch,
  formatCurrency,
  formatFriendlySaveError,
  formatUnitDisplayLabel,
  getBookingSaleDate,
  getBookingTransferFrom,
  getBookingTransferTo,
  getDefaultCheckOutForUnit,
  getUnitTypeLabel,
  getUnitTypePluralLabel,
  getWeekBoundsIso,
  isManagerOrAdmin,
} from '../types/visma';
import { BookingSummarySheet } from './BookingSummarySheet';
import { DateRangePicker } from './DateRangePicker';
import { GuestEntryMode, GuestSelector } from './GuestSelector';
import { ModalSheet } from './ModalSheet';
import { UgxInput } from './UgxInput';

interface DashboardViewProps {
  onNavigate: (target: ScreenId, intent?: QuickIntent) => void;
}

function derivePaymentStatus(total: number, paid: number): BookingPaymentStatus {
  if (total > 0 && paid >= total) return 'paid';
  if (paid > 0 && paid < total) return 'partial';
  return 'pending_credit';
}

export function DashboardView({ onNavigate }: DashboardViewProps) {
  const { staffProfile } = useAuth();
  const {
    activePropertyId,
    activeProperty,
    activeCurrency,
    jacuzziEnabled,
    units,
    bookings,
    hotTubBookings,
    expenses,
    customers,
    maintenanceTickets,
    keyContacts,
    loading,
  } = useVismaData();

  const canBookings = canStaff(staffProfile, 'canManageBookings');
  const canFinances = canStaff(staffProfile, 'canViewFinances');
  const canExpenses = canStaff(staffProfile, 'canManageExpenses');
  const canHotTub = jacuzziEnabled && (canStaff(staffProfile, 'canManageHotTub') || canBookings);
  const canClear = canClearAudit(staffProfile);
  const canMoreDurations = canViewMoreDurations(staffProfile);
  const canSeeReports = canViewReports(staffProfile);
  const canSeeAudit = isManagerOrAdmin(staffProfile);

  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const { start: weekStartStr, end: weekEndStr } = getWeekBoundsIso();
  const monthStartStr = format(startOfMonth(new Date()), 'yyyy-MM-dd');
  const monthEndStr = format(endOfMonth(new Date()), 'yyyy-MM-dd');

  const [homeRange, setHomeRange] = useState<'today' | 'week' | 'month' | 'custom'>('today');
  const [customStart, setCustomStart] = useState(monthStartStr);
  const [customEnd, setCustomEnd] = useState(todayStr);

  // Happening Today Booking Summary Sheet
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);

  // Book / Edit Room Sheet
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [guestMode, setGuestMode] = useState<GuestEntryMode>('new');
  const [confirmDeleteBooking, setConfirmDeleteBooking] = useState(false);
  const [bookingForm, setBookingForm] = useState({
    unitId: '',
    customerId: '',
    guestName: '',
    guestPhone: '',
    checkIn: todayStr,
    checkOut: format(addDays(new Date(), 2), 'yyyy-MM-dd'),
    nightlyRate: 0,
    amountPaid: 0,
    notes: '',
  });
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [savingBooking, setSavingBooking] = useState(false);

  const currentLoggedByName =
    staffProfile?.displayName?.trim() ||
    staffProfile?.username?.trim() ||
    staffProfile?.email ||
    'Staff';

  const sortedUnits = useMemo(
    () => [...units].sort(compareUnitsNaturally),
    [units],
  );

  // Only active (non-deleted, non-cancelled) bookings block dates or show as active
  const activeBookings = useMemo(
    () => bookings.filter((b) => !b.isDeleted && b.status !== 'cancelled'),
    [bookings],
  );

  const activeCustomers = useMemo(
    () => customers.filter((c) => !c.isDeleted),
    [customers],
  );

  const bookingDuplicateMap = useMemo(() => buildBookingDuplicateMap(bookings), [bookings]);

  const auditCounts = useMemo(() => {
    const deletedCount =
      bookings.filter((b) => b.isDeleted).length +
      expenses.filter((e) => e.isDeleted).length +
      hotTubBookings.filter((h) => h.isDeleted).length +
      customers.filter((c) => c.isDeleted).length +
      maintenanceTickets.filter((t) => t.isDeleted).length +
      keyContacts.filter((k) => k.isDeleted).length;

    const duplicateCount =
      buildExpenseDuplicateMap(expenses).size +
      bookingDuplicateMap.size +
      buildHotTubDuplicateMap(hotTubBookings).size;

    const editCount =
      bookings.filter((b) => !b.isDeleted && b.editFlag).length +
      expenses.filter((e) => !e.isDeleted && e.editFlag).length +
      hotTubBookings.filter((h) => !h.isDeleted && h.editFlag).length +
      customers.filter((c) => !c.isDeleted && c.editFlag).length +
      maintenanceTickets.filter((t) => !t.isDeleted && t.editFlag).length +
      keyContacts.filter((k) => !k.isDeleted && k.editFlag).length;

    return { deletedCount, duplicateCount, editCount };
  }, [
    bookings,
    bookingDuplicateMap,
    expenses,
    hotTubBookings,
    customers,
    maintenanceTickets,
    keyContacts,
  ]);

  const occupiedMap = useMemo(() => {
    const map = new Map<string, Booking>();
    for (const b of activeBookings) {
      if (b.checkIn <= todayStr && b.checkOut > todayStr) {
        map.set(b.unitId, b);
      }
    }
    return map;
  }, [activeBookings, todayStr]);

  const selectedTodayBooking = useMemo(
    () =>
      selectedBookingId
        ? bookings.find((b) => b.id === selectedBookingId && !b.isDeleted) || null
        : null,
    [bookings, selectedBookingId],
  );

  // Live conflict map for the booking form's chosen check-in / check-out range
  const bookedUnitsForFormDates = useMemo(() => {
    const map = new Map<string, Booking>();
    if (!bookingForm.checkIn || !bookingForm.checkOut || bookingForm.checkOut <= bookingForm.checkIn) {
      return map;
    }
    for (const b of activeBookings) {
      if (b.id === editingBooking?.id) continue;
      if (b.checkIn < bookingForm.checkOut && b.checkOut > bookingForm.checkIn) {
        map.set(b.unitId, b);
      }
    }
    return map;
  }, [activeBookings, bookingForm.checkIn, bookingForm.checkOut, editingBooking?.id]);

  const formConflictBooking = bookingForm.unitId
    ? bookedUnitsForFormDates.get(bookingForm.unitId) || null
    : null;

  const summary = useMemo(() => {
    const totalUnits = units.length;
    const isUnitOccupied = (u: ApartmentUnit) => occupiedMap.has(u.id);

    const servicedUnits = units.filter((u) => (u.unitType || 'serviced') === 'serviced');
    const unfurnishedUnits = units.filter((u) => u.unitType === 'unfurnished');

    const servicedOccupied = servicedUnits.filter(isUnitOccupied).length;
    const unfurnishedOccupied = unfurnishedUnits.filter(isUnitOccupied).length;
    const occupiedCount = servicedOccupied + unfurnishedOccupied;

    const activeById = new Map<string, Booking>();
    for (const b of activeBookings) {
      activeById.set(b.id, b);
    }

    const getSameRoomNextExtension = (b: Booking): Booking | null => {
      if (!b.extendedToBookingId || getBookingTransferTo(b)) return null;
      const next = activeById.get(b.extendedToBookingId);
      if (!next || next.unitId !== b.unitId || next.checkIn !== b.checkOut) return null;
      return next;
    };

    const hasSameRoomPrevExtension = (b: Booking): boolean => {
      if (!b.extendedFromBookingId || getBookingTransferFrom(b)) return false;
      const prev = activeById.get(b.extendedFromBookingId);
      return Boolean(prev && prev.unitId === b.unitId && prev.checkOut === b.checkIn);
    };

    const getChainedFinal = (b: Booking): { checkOut: string; toRoom: string | null; isExtendedAhead: boolean } => {
      let cur = b;
      let hops = 0;
      while (hops < 10) {
        const next = getSameRoomNextExtension(cur);
        if (!next) break;
        cur = next;
        hops++;
      }
      return {
        checkOut: cur.checkOut,
        toRoom: getBookingTransferTo(cur),
        isExtendedAhead: hops > 0,
      };
    };

    const arrivals = activeBookings
      .filter((b) => b.checkIn === todayStr && !hasSameRoomPrevExtension(b))
      .sort((a, b) => a.unitName.localeCompare(b.unitName));
    const departures = activeBookings
      .filter((b) => b.checkOut === todayStr && !getSameRoomNextExtension(b))
      .sort((a, b) => a.unitName.localeCompare(b.unitName));
    const continuingOccupied = activeBookings
      .filter(
        (b) =>
          (b.checkIn < todayStr && b.checkOut > todayStr) ||
          (b.checkIn === todayStr && hasSameRoomPrevExtension(b)),
      )
      .sort((a, b) => a.unitName.localeCompare(b.unitName));
    const todayTub = jacuzziEnabled
      ? hotTubBookings.filter(
          (h) => !h.isDeleted && h.date === todayStr && h.status !== 'cancelled',
        )
      : [];

    const effectiveRange =
      !canMoreDurations && homeRange !== 'today' && homeRange !== 'week'
        ? 'today'
        : homeRange;
    const [rangeStart, rangeEnd] =
      customStart <= customEnd ? [customStart, customEnd] : [customEnd, customStart];

    const matchesRange = (iso: string) => {
      if (effectiveRange === 'today') return iso === todayStr;
      if (effectiveRange === 'week') return iso >= weekStartStr && iso <= weekEndStr;
      if (effectiveRange === 'custom') return iso >= rangeStart && iso <= rangeEnd;
      return iso >= monthStartStr && iso <= monthEndStr;
    };

    let totalBilled = 0;
    let cashReceived = 0;
    for (const b of activeBookings) {
      if (matchesRange(getBookingSaleDate(b))) {
        totalBilled += b.totalAmount || 0;
        cashReceived += b.amountPaid || 0;
      }
    }
    if (jacuzziEnabled) {
      for (const h of hotTubBookings.filter((s) => !s.isDeleted && s.status !== 'cancelled')) {
        if (matchesRange(h.date)) {
          if (h.paymentStatus !== 'complimentary') {
            totalBilled += h.fee || 0;
          }
          if (h.paymentStatus === 'paid') {
            cashReceived += h.fee || 0;
          }
        }
      }
    }

    const periodExpenses = expenses
      .filter((e) => !e.isDeleted && matchesRange(e.date))
      .reduce((sum, e) => sum + (e.amount || 0), 0);

    const profit = totalBilled - periodExpenses;

    return {
      totalUnits,
      occupiedCount,
      servicedTotal: servicedUnits.length,
      servicedOccupied,
      unfurnishedTotal: unfurnishedUnits.length,
      unfurnishedOccupied,
      arrivals,
      departures,
      continuingOccupied,
      hasSameRoomPrevExtension,
      getChainedFinal,
      todayTub,
      totalBilled,
      cashReceived,
      periodExpenses,
      profit,
    };
  }, [
    units,
    occupiedMap,
    activeBookings,
    hotTubBookings,
    expenses,
    todayStr,
    weekStartStr,
    weekEndStr,
    monthStartStr,
    monthEndStr,
    homeRange,
    canMoreDurations,
    customStart,
    customEnd,
    jacuzziEnabled,
  ]);

  const openTodayBookingSummary = (b: Booking) => {
    setSelectedBookingId(b.id);
  };

  const bookedDatesForFormUnit = useMemo(() => {
    const dates = new Set<string>();
    if (!bookingForm.unitId) return dates;
    for (const b of activeBookings) {
      if (b.id === editingBooking?.id || b.unitId !== bookingForm.unitId) continue;
      try {
        const start = parseISO(b.checkIn);
        const end = addDays(parseISO(b.checkOut), -1);
        if (end >= start) {
          for (const d of eachDayOfInterval({ start, end })) {
            dates.add(format(d, 'yyyy-MM-dd'));
          }
        }
      } catch {
        // Ignore malformed date strings
      }
    }
    return dates;
  }, [activeBookings, bookingForm.unitId, editingBooking?.id]);

  const openBookModal = (preselectedUnit?: ApartmentUnit) => {
    const start = todayStr;
    const oneNightEnd = format(addDays(parseISO(start), 1), 'yyyy-MM-dd');
    const isFreeRange = (u: ApartmentUnit, rangeEnd: string) =>
      !activeBookings.some((b) => b.unitId === u.id && b.checkIn < rangeEnd && b.checkOut > start);

    const chosen =
      preselectedUnit ||
      sortedUnits.find((u) => isFreeRange(u, oneNightEnd)) ||
      sortedUnits[0] ||
      null;
    const defaultEnd = getDefaultCheckOutForUnit(start, chosen?.unitType);
    const end =
      chosen && !isFreeRange(chosen, defaultEnd) && isFreeRange(chosen, oneNightEnd)
        ? oneNightEnd
        : defaultEnd;

    setSelectedBookingId(null);
    setEditingBooking(null);
    setGuestMode('new');
    setConfirmDeleteBooking(false);
    setBookingError(null);
    setBookingForm({
      unitId: chosen?.id || '',
      customerId: '',
      guestName: '',
      guestPhone: '',
      checkIn: start,
      checkOut: end,
      nightlyRate: 0,
      amountPaid: 0,
      notes: '',
    });
    setBookingModalOpen(true);
  };

  const openEditBookingModal = (b: Booking) => {
    const unit =
      units.find((u) => u.id === b.unitId) ||
      units.find((u) => u.code.toLowerCase() === (b.unitName || '').trim().toLowerCase()) ||
      units[0];
    const derivedRate =
      b.nights > 0
        ? deriveUnitRateFromTotal(b.checkIn, b.checkOut, b.totalAmount || 0, unit?.unitType)
        : 0;
    setSelectedBookingId(null);
    setEditingBooking(b);
    setGuestMode(b.customerId ? 'returning' : 'new');
    setConfirmDeleteBooking(false);
    setBookingError(null);
    setBookingForm({
      unitId: unit?.id || b.unitId,
      customerId: b.customerId || '',
      guestName: b.guestName,
      guestPhone: b.guestPhone || '',
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      nightlyRate: derivedRate,
      amountPaid: b.amountPaid || 0,
      notes: b.notes || '',
    });
    setBookingModalOpen(true);
  };

  const handleSaveBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingBooking) return;
    setBookingError(null);
    const chosenUnit = units.find((u) => u.id === bookingForm.unitId);
    if (!chosenUnit) {
      setBookingError('Please choose an available room.');
      return;
    }
    if (!bookingForm.guestName.trim()) {
      setBookingError('Please enter the guest name.');
      return;
    }
    const nights = differenceInCalendarDays(
      parseISO(bookingForm.checkOut),
      parseISO(bookingForm.checkIn),
    );
    if (nights < 1) {
      setBookingError('Departure date must be after arrival date.');
      return;
    }

    const overlap = activeBookings.find(
      (b) =>
        b.id !== editingBooking?.id &&
        b.unitId === chosenUnit.id &&
        b.checkIn < bookingForm.checkOut &&
        b.checkOut > bookingForm.checkIn,
    );
    if (overlap) {
      setBookingError(
        `Room ${chosenUnit.code} is already booked by ${overlap.guestName} (${overlap.checkIn} to ${overlap.checkOut}). Pick another room or dates.`,
      );
      return;
    }

    const stayPricing = calculateStayPricing(
      bookingForm.checkIn,
      bookingForm.checkOut,
      bookingForm.nightlyRate || 0,
      chosenUnit.unitType,
    );
    const total = Math.max(0, stayPricing.total);
    const paid = Math.max(0, bookingForm.amountPaid || 0);
    const paymentStatus = derivePaymentStatus(total, paid);

    if (!activePropertyId) {
      setBookingError('Please select a property first.');
      return;
    }

    setSavingBooking(true);
    try {
      let resolvedCustomerId = bookingForm.customerId;
      if (!resolvedCustomerId) {
        resolvedCustomerId = await ensureCustomerForBooking(activePropertyId, {
          fullName: bookingForm.guestName.trim(),
          phone: bookingForm.guestPhone.trim(),
          email: editingBooking?.guestEmail || '',
          existingCustomers: activeCustomers,
        });
      }

      const payload = {
        unitId: chosenUnit.id,
        unitName: chosenUnit.code,
        customerId: resolvedCustomerId,
        guestName: bookingForm.guestName.trim(),
        guestEmail: editingBooking?.guestEmail || '',
        guestPhone: bookingForm.guestPhone.trim(),
        checkIn: bookingForm.checkIn,
        checkOut: bookingForm.checkOut,
        nights,
        guestCount: Math.max(1, Number(editingBooking?.guestCount) || 2),
        totalAmount: total,
        amountPaid: paid,
        paymentMethod: (paid <= 0 ? 'credit_tab' : 'cash') as Booking['paymentMethod'],
        paymentStatus,
        status: 'confirmed' as Booking['status'],
        loggedBy: editingBooking ? editingBooking.loggedBy || currentLoggedByName : currentLoggedByName,
        notes: bookingForm.notes.trim(),
      };
      if (editingBooking) {
        const diffSummary = buildEditDiffSummary([
          { label: 'Unit', before: editingBooking.unitName, after: payload.unitName },
          { label: 'Guest', before: editingBooking.guestName, after: payload.guestName },
          {
            label: 'Dates',
            before: `${editingBooking.checkIn} to ${editingBooking.checkOut}`,
            after: `${payload.checkIn} to ${payload.checkOut}`,
          },
          {
            label: 'Total',
            before: formatCurrency(editingBooking.totalAmount),
            after: formatCurrency(payload.totalAmount),
          },
          {
            label: 'Paid',
            before: formatCurrency(editingBooking.amountPaid),
            after: formatCurrency(payload.amountPaid),
          },
          { label: 'Notes', before: editingBooking.notes || '', after: payload.notes },
        ]);
        await updateBooking(
          activePropertyId,
          editingBooking.id,
          payload,
          diffSummary
            ? { editedBy: staffProfile?.displayName || 'Staff', summary: diffSummary }
            : undefined,
        );
      } else {
        const dup = findDuplicateBookingMatch(
          {
            guestName: payload.guestName,
            checkIn: payload.checkIn,
            checkOut: payload.checkOut,
            unitId: payload.unitId,
          },
          bookings,
        );
        await createBooking(
          activePropertyId,
          dup ? { ...payload, duplicateFlag: true, duplicateReason: dup.reason } : payload,
        );
      }
      setBookingModalOpen(false);
    } catch (err) {
      setBookingError(formatFriendlySaveError(err));
    } finally {
      setSavingBooking(false);
    }
  };

  const handleDeleteBooking = async () => {
    if (!editingBooking || !activePropertyId) return;
    if (!confirmDeleteBooking) {
      setConfirmDeleteBooking(true);
      return;
    }
    setBookingError(null);
    setSavingBooking(true);
    try {
      await softDeleteRecord(
        activePropertyId,
        'bookings',
        editingBooking.id,
        staffProfile?.displayName || 'Staff',
      );
      setConfirmDeleteBooking(false);
      setBookingModalOpen(false);
    } catch (err) {
      setBookingError(formatFriendlySaveError(err));
      setConfirmDeleteBooking(false);
    } finally {
      setSavingBooking(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  const chosenBookingUnit = units.find((u) => u.id === bookingForm.unitId);
  const nightsCount =
    bookingForm.checkIn && bookingForm.checkOut
      ? Math.max(0, differenceInCalendarDays(parseISO(bookingForm.checkOut), parseISO(bookingForm.checkIn)))
      : 0;
  const bookingStayPricing = calculateStayPricing(
    bookingForm.checkIn,
    bookingForm.checkOut,
    bookingForm.nightlyRate || 0,
    chosenBookingUnit?.unitType,
  );
  const computedTotal = nightsCount > 0 ? Math.max(0, bookingStayPricing.total) : 0;
  const bookingPaidNum = bookingForm.amountPaid || 0;
  const bookingDueNum = Math.max(0, computedTotal - bookingPaidNum);
  const bookingOverpaidNum = Math.max(0, bookingPaidNum - computedTotal);
  const isBlockedByConflict = Boolean(formConflictBooking);

  const modalDuplicateMatch =
    !editingBooking && bookingModalOpen && bookingForm.guestName.trim() && bookingForm.checkIn
      ? findDuplicateBookingMatch(
          {
            guestName: bookingForm.guestName.trim(),
            checkIn: bookingForm.checkIn,
            checkOut: bookingForm.checkOut,
            unitId: bookingForm.unitId,
          },
          bookings,
        )
      : null;

  const hasTodayItems =
    summary.arrivals.length > 0 ||
    summary.departures.length > 0 ||
    summary.continuingOccupied.length > 0 ||
    summary.todayTub.length > 0;

  const canShowMoneyStrip = canFinances || canBookings || canExpenses;
  const showProfitMetric = isManagerOrAdmin(staffProfile);
  const showExpenseMetric = canFinances || canExpenses;
  const summaryCols =
    showProfitMetric && showExpenseMetric
      ? 'sm:grid-cols-3'
      : showExpenseMetric
        ? 'sm:grid-cols-2'
        : 'sm:grid-cols-1';

  const totalAuditItems =
    auditCounts.editCount + auditCounts.deletedCount + auditCounts.duplicateCount;

  return (
    <div className="space-y-6">
      {/* Quiet Audit Alert Strip — Visible to Managers & Admins when edits, deletions, or double entries await review */}
      {canSeeAudit && totalAuditItems > 0 && (
        <button
          type="button"
          onClick={() => onNavigate('review')}
          className="w-full px-4 py-3 rounded-xl bg-amber-50/70 border border-amber-200 hover:border-amber-400 text-left flex items-center justify-between gap-3 transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <p className="text-xs sm:text-sm font-medium text-amber-950 leading-snug">
              {[
                auditCounts.editCount > 0
                  ? `${auditCounts.editCount} edited ${auditCounts.editCount === 1 ? 'item' : 'items'}`
                  : '',
                auditCounts.duplicateCount > 0
                  ? `${auditCounts.duplicateCount} possible double ${auditCounts.duplicateCount === 1 ? 'entry' : 'entries'}`
                  : '',
                auditCounts.deletedCount > 0
                  ? `${auditCounts.deletedCount} deleted ${auditCounts.deletedCount === 1 ? 'item' : 'items'}`
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <span className="text-xs font-semibold text-amber-900 shrink-0">
            Review
          </span>
        </button>
      )}

      {/* Clean Overview Header */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {activeProperty ? `${activeProperty.name} · ` : ''}
              {format(new Date(), 'EEEE, d MMMM yyyy')}
            </p>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827] mt-0.5">
              {summary.occupiedCount > 0
                ? `${summary.occupiedCount} of ${summary.totalUnits} units occupied`
                : summary.totalUnits > 0
                  ? `All ${summary.totalUnits} units available`
                  : 'No units added yet'}
            </h2>
          </div>

          {summary.totalUnits > 0 && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs sm:text-sm text-slate-600 tabular-nums">
              <span>
                {getUnitTypePluralLabel('serviced')}:{' '}
                <strong className="text-[#111827]">
                  {summary.servicedOccupied}/{summary.servicedTotal}
                </strong>
              </span>
              <span>
                {getUnitTypePluralLabel('unfurnished')}:{' '}
                <strong className="text-[#111827]">
                  {summary.unfurnishedOccupied}/{summary.unfurnishedTotal}
                </strong>
              </span>
            </div>
          )}
        </div>

        {/* Today / Week / Month / Select Summary Strip */}
        {canShowMoneyStrip && (
          <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-500 shrink-0">Summary</p>
              <div className="inline-flex flex-nowrap items-center border border-slate-200 rounded-lg p-0.5 shrink-0">
                {(canMoreDurations
                  ? ([
                      { id: 'today', label: 'Today' },
                      { id: 'week', label: 'Week' },
                      { id: 'month', label: 'Month' },
                      { id: 'custom', label: 'Select' },
                    ] as const)
                  : ([
                      { id: 'today', label: 'Today' },
                      { id: 'week', label: 'Week' },
                    ] as const)
                ).map((item) => {
                  const activeRange =
                    !canMoreDurations && homeRange !== 'today' && homeRange !== 'week'
                      ? 'today'
                      : homeRange;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setHomeRange(item.id)}
                      className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-semibold rounded-md whitespace-nowrap ${
                        activeRange === item.id
                          ? 'bg-[#111827] text-white'
                          : 'text-slate-600 hover:text-[#111827]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {canMoreDurations && homeRange === 'custom' && (
              <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/60 grid grid-cols-2 gap-2.5">
                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    From
                  </label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="w-full min-w-0 min-h-[36px] px-2.5 text-xs tabular-nums bg-white border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    To
                  </label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="w-full min-w-0 min-h-[36px] px-2.5 text-xs tabular-nums bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            )}

            <div
              className={`grid grid-cols-1 ${summaryCols} divide-y sm:divide-y-0 sm:divide-x divide-slate-100`}
            >
              {canFinances ? (
                <button
                  type="button"
                  onClick={() => onNavigate('money', 'view_sales')}
                  className="text-left px-4 py-3.5 hover:bg-slate-50 transition-colors"
                >
                  <p className="text-xs font-medium text-slate-500">Sales</p>
                  <p className="tabular-nums text-base sm:text-lg font-bold text-[#111827] mt-0.5 break-words">
                    {formatCurrency(summary.totalBilled)}
                  </p>
                </button>
              ) : (
                <div className="text-left px-4 py-3.5">
                  <p className="text-xs font-medium text-slate-500">Sales</p>
                  <p className="tabular-nums text-base sm:text-lg font-bold text-[#111827] mt-0.5 break-words">
                    {formatCurrency(summary.totalBilled)}
                  </p>
                </div>
              )}

              {showExpenseMetric && (
                <button
                  type="button"
                  onClick={() => onNavigate('money', 'view_expenses')}
                  className="text-left px-4 py-3.5 hover:bg-slate-50 transition-colors"
                >
                  <p className="text-xs font-medium text-slate-500">Expenses</p>
                  <p className="tabular-nums text-base sm:text-lg font-bold text-[#111827] mt-0.5 break-words">
                    {formatCurrency(summary.periodExpenses)}
                  </p>
                </button>
              )}

              {showProfitMetric && (
                <button
                  type="button"
                  onClick={() => onNavigate('money', 'view_profit')}
                  className="text-left px-4 py-3.5 hover:bg-slate-50 transition-colors"
                >
                  <p className="text-xs font-medium text-slate-500">Profit</p>
                  <p
                    className={`tabular-nums text-base sm:text-lg font-bold mt-0.5 break-words ${
                      summary.profit < 0 ? 'text-red-700' : 'text-[#0E5A45]'
                    }`}
                  >
                    {formatCurrency(summary.profit)}
                  </p>
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Primary Quick Actions */}
      <section
        className={`grid grid-cols-2 ${canHotTub ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-2.5`}
      >
        {canBookings && (
          <button
            type="button"
            onClick={() => openBookModal()}
            className="bg-[#0E5A45] hover:bg-[#094434] text-white rounded-xl p-4 min-h-[76px] flex flex-col justify-between text-left active:scale-[0.98]"
          >
            <BedDouble className="w-5 h-5" />
            <span className="text-sm font-semibold mt-2">Book a Room</span>
          </button>
        )}

        {canExpenses && (
          <button
            type="button"
            onClick={() => onNavigate('money', 'add_expense')}
            className="bg-white border border-slate-200 hover:border-slate-400 text-[#111827] rounded-xl p-4 min-h-[76px] flex flex-col justify-between text-left active:scale-[0.98]"
          >
            <Receipt className="w-5 h-5 text-slate-600" />
            <span className="text-sm font-semibold mt-2">Add Expense</span>
          </button>
        )}

        {canHotTub && (
          <button
            type="button"
            onClick={() => onNavigate('hottub', 'add_hottub')}
            className="bg-white border border-slate-200 hover:border-slate-400 text-[#111827] rounded-xl p-4 min-h-[76px] flex flex-col justify-between text-left active:scale-[0.98]"
          >
            <Waves className="w-5 h-5 text-slate-600" />
            <span className="text-sm font-semibold mt-2">Jacuzzi</span>
          </button>
        )}

        {canSeeReports ? (
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="bg-white border border-slate-200 hover:border-slate-400 text-[#111827] rounded-xl p-4 min-h-[76px] flex flex-col justify-between text-left active:scale-[0.98]"
          >
            <BarChart3 className="w-5 h-5 text-slate-600" />
            <span className="text-sm font-semibold mt-2">Reports</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate('maintenance')}
            className="bg-white border border-slate-200 hover:border-slate-400 text-[#111827] rounded-xl p-4 min-h-[76px] flex flex-col justify-between text-left active:scale-[0.98]"
          >
            <Phone className="w-5 h-5 text-slate-600" />
            <span className="text-sm font-semibold mt-2">Repairs &amp; Contacts</span>
          </button>
        )}
      </section>

      {/* Happening Today — Unified live activity (Arriving today, Leaving today, Occupied & Jacuzzi) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#111827]">Happening Today</h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {summary.occupiedCount} occupied · {Math.max(0, summary.totalUnits - summary.occupiedCount)} available
          </span>
        </div>

        {!hasTodayItems ? (
          <p className="px-4 py-8 text-sm text-slate-500 text-center">
            No arrivals, departures, or occupied rooms today.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {summary.arrivals.map((b) => {
              const due = Math.max(0, b.totalAmount - b.amountPaid);
              const fromRoom = getBookingTransferFrom(b);
              const finalOut = summary.getChainedFinal(b);
              const outLabel = finalOut.toRoom
                ? `Transfers ${format(parseISO(finalOut.checkOut), 'd MMM')}`
                : finalOut.isExtendedAhead
                  ? `Extended to ${format(parseISO(finalOut.checkOut), 'd MMM')}`
                  : `Leaves ${format(parseISO(finalOut.checkOut), 'd MMM')}`;

              return (
                <button
                  key={`arr_${b.id}`}
                  type="button"
                  onClick={() => openTodayBookingSummary(b)}
                  className="w-full px-4 py-3 text-left hover:bg-slate-50 active:bg-slate-100/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827] break-words leading-snug">
                      Room {b.unitName} · {b.guestName}
                    </p>
                    <p className="text-xs mt-0.5 flex flex-wrap items-center gap-x-2">
                      <span className="font-medium text-[#0E5A45] tabular-nums">
                        {fromRoom ? `Transfer from Room ${fromRoom}` : 'Arriving today'} · {outLabel}
                      </span>
                      {due > 0 && (
                        <span className="text-amber-700 font-semibold tabular-nums">
                          · Unpaid {formatCurrency(due)}
                        </span>
                      )}
                      {b.editFlag && (
                        <span className="text-slate-500 font-medium">· Edited</span>
                      )}
                    </p>
                  </div>
                </button>
              );
            })}

            {summary.departures.map((b) => {
              const due = Math.max(0, b.totalAmount - b.amountPaid);
              const toRoom = getBookingTransferTo(b);

              return (
                <button
                  key={`dep_${b.id}`}
                  type="button"
                  onClick={() => openTodayBookingSummary(b)}
                  className="w-full px-4 py-3 text-left hover:bg-slate-50 active:bg-slate-100/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827] break-words leading-snug">
                      Room {b.unitName} · {b.guestName}
                    </p>
                    <p className="text-xs mt-0.5 flex flex-wrap items-center gap-x-2">
                      <span className="font-medium text-amber-700">
                        {toRoom ? `Transfers to Room ${toRoom}` : 'Leaving today'}
                      </span>
                      {due > 0 && (
                        <span className="text-amber-700 font-semibold tabular-nums">
                          · Unpaid {formatCurrency(due)}
                        </span>
                      )}
                      {b.editFlag && (
                        <span className="text-slate-500 font-medium">· Edited</span>
                      )}
                    </p>
                  </div>
                </button>
              );
            })}

            {summary.continuingOccupied.map((b) => {
              const due = Math.max(0, b.totalAmount - b.amountPaid);
              const isExtToday = b.checkIn === todayStr && summary.hasSameRoomPrevExtension(b);
              const finalOut = summary.getChainedFinal(b);
              const statusText = finalOut.toRoom
                ? `Occupied${isExtToday ? ' (Extended)' : ''} · Transfers ${format(parseISO(finalOut.checkOut), 'd MMM')}`
                : isExtToday
                  ? `Occupied (Extended) · Leaves ${format(parseISO(finalOut.checkOut), 'd MMM')}`
                  : finalOut.isExtendedAhead
                    ? `Occupied · Extended to ${format(parseISO(finalOut.checkOut), 'd MMM')}`
                    : `Occupied · Leaves ${format(parseISO(finalOut.checkOut), 'd MMM')}`;
              return (
                <button
                  key={`occ_${b.id}`}
                  type="button"
                  onClick={() => openTodayBookingSummary(b)}
                  className="w-full px-4 py-3 text-left hover:bg-slate-50 active:bg-slate-100/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827] break-words leading-snug">
                      Room {b.unitName} · {b.guestName}
                    </p>
                    <p className="text-xs mt-0.5 flex flex-wrap items-center gap-x-2">
                      <span
                        className={`font-medium tabular-nums ${
                          isExtToday ? 'text-[#0E5A45]' : 'text-slate-600'
                        }`}
                      >
                        {statusText}
                      </span>
                      {due > 0 && (
                        <span className="text-amber-700 font-semibold tabular-nums">
                          · Unpaid {formatCurrency(due)}
                        </span>
                      )}
                      {b.editFlag && (
                        <span className="text-slate-500 font-medium">· Edited</span>
                      )}
                    </p>
                  </div>
                </button>
              );
            })}

            {summary.todayTub.map((h) => (
              <button
                key={`tub_${h.id}`}
                type="button"
                onClick={() => onNavigate('hottub')}
                className="w-full px-4 py-3 text-left hover:bg-slate-50 active:bg-slate-100/70 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#111827] break-words leading-snug">
                    Jacuzzi · {h.guestName}
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                    {h.startTime}–{h.endTime} · {formatCurrency(h.fee)}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* UNIFIED BOOKING SUMMARY SHEET */}
      <BookingSummarySheet
        booking={selectedTodayBooking}
        unit={
          selectedTodayBooking
            ? units.find((u) => u.id === selectedTodayBooking.unitId) ||
              units.find(
                (u) =>
                  u.code.toLowerCase() ===
                  (selectedTodayBooking.unitName || '').trim().toLowerCase(),
              ) ||
              null
            : null
        }
        duplicateInfo={
          selectedTodayBooking ? bookingDuplicateMap.get(selectedTodayBooking.id) || null : null
        }
        canManage={canBookings}
        canClear={canClear}
        staffDisplayName={staffProfile?.displayName || 'Staff'}
        onClose={() => setSelectedBookingId(null)}
        onEdit={(b) => openEditBookingModal(b)}
      />

      {/* BOOK / EDIT ROOM SHEET — Prevents Double-Booking + Automatic Read-Only Total Cost */}
      <ModalSheet
        open={bookingModalOpen}
        onClose={() => setBookingModalOpen(false)}
        title={editingBooking ? 'Edit Booking' : 'Book a Room'}
        maxWidth="lg"
      >
        {bookingError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {bookingError}
          </div>
        )}

        {isBlockedByConflict && formConflictBooking && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            Room {chosenBookingUnit?.code || formConflictBooking.unitName} is already booked by{' '}
            <strong>{formConflictBooking.guestName}</strong> (
            {format(parseISO(formConflictBooking.checkIn), 'd MMM')}–
            {format(parseISO(formConflictBooking.checkOut), 'd MMM')}), which overlaps your
            selected dates ({format(parseISO(bookingForm.checkIn), 'd MMM')}–
            {format(parseISO(bookingForm.checkOut), 'd MMM')}). Adjust the dates below or pick
            another room.
          </div>
        )}

        {!isBlockedByConflict && modalDuplicateMatch && (
          <div className="mb-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs font-medium text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Possible double entry detected</p>
              <p className="mt-0.5">
                {modalDuplicateMatch.reason}. If saved, it will stay flagged until an admin clears
                it.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSaveBooking} className="space-y-4">
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Which Room?
            </label>
            <select
              value={bookingForm.unitId}
              onChange={(e) => {
                const id = e.target.value;
                const nextUnit = units.find((u) => u.id === id);
                setBookingForm((p) => {
                  let nextCheckOut = p.checkOut;
                  if (!editingBooking && nextUnit && p.checkIn) {
                    const currDays = differenceInCalendarDays(
                      parseISO(p.checkOut),
                      parseISO(p.checkIn),
                    );
                    if (nextUnit.unitType === 'unfurnished' && currDays < 28) {
                      nextCheckOut = getDefaultCheckOutForUnit(p.checkIn, 'unfurnished');
                    } else if (nextUnit.unitType !== 'unfurnished' && currDays >= 28) {
                      nextCheckOut = getDefaultCheckOutForUnit(p.checkIn, 'serviced');
                    }
                  }
                  return {
                    ...p,
                    unitId: id,
                    checkOut: nextCheckOut,
                  };
                });
              }}
              className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            >
              {sortedUnits.map((u) => {
                const conflict = bookedUnitsForFormDates.get(u.id);
                return (
                  <option key={u.id} value={u.id}>
                    {formatUnitDisplayLabel(u)} ({getUnitTypeLabel(u.unitType)}
                    {conflict
                      ? ` · Booked ${format(parseISO(conflict.checkIn), 'd MMM')}–${format(parseISO(conflict.checkOut), 'd MMM')}`
                      : ''}
                    )
                  </option>
                );
              })}
            </select>
          </div>

          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                {bookingStayPricing.rateTitle} ({activeCurrency})
              </label>
            </div>
            <UgxInput
              value={bookingForm.nightlyRate}
              min={0}
              onChange={(nextRate) => {
                setBookingError(null);
                setBookingForm((p) => ({ ...p, nightlyRate: nextRate }));
              }}
              placeholder={
                bookingStayPricing.isMonthly ? 'Enter rate per month' : 'Enter rate per night'
              }
              ariaLabel={`${bookingStayPricing.rateTitle} in ${activeCurrency}`}
            />
          </div>

          <GuestSelector
            customers={activeCustomers}
            mode={guestMode}
            onModeChange={(nextMode) => {
              setGuestMode(nextMode);
              if (nextMode === 'new') {
                setBookingForm((p) => ({ ...p, customerId: '' }));
              }
            }}
            selectedCustomerId={bookingForm.customerId}
            guestName={bookingForm.guestName}
            guestPhone={bookingForm.guestPhone}
            onSelectReturning={(c) =>
              setBookingForm((p) => ({
                ...p,
                customerId: c.id,
                guestName: c.fullName,
                guestPhone: c.phone || '',
              }))
            }
            onClearSelectedCustomer={() => setBookingForm((p) => ({ ...p, customerId: '' }))}
            onGuestNameChange={(name) => setBookingForm((p) => ({ ...p, guestName: name }))}
            onGuestPhoneChange={(phone) => setBookingForm((p) => ({ ...p, guestPhone: phone }))}
          />

          <DateRangePicker
            checkIn={bookingForm.checkIn}
            checkOut={bookingForm.checkOut}
            bookedDates={bookedDatesForFormUnit}
            onChange={({ checkIn, checkOut }) =>
              setBookingForm((p) => ({ ...p, checkIn, checkOut }))
            }
          />

          {/* Read-only Automatic Total Room Cost */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-700">Total Room Cost</p>
              <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                {nightsCount > 0 && bookingForm.nightlyRate > 0
                  ? `${formatCurrency(bookingForm.nightlyRate)} × ${bookingStayPricing.unitLabel}`
                  : nightsCount > 0
                    ? `${bookingStayPricing.unitLabel} · Set ${
                        bookingStayPricing.isMonthly ? 'monthly' : 'nightly'
                      } rate above`
                    : 'Choose arrival and departure dates'}
              </p>
            </div>
            <p className="tabular-nums text-base sm:text-lg font-bold text-[#111827] shrink-0">
              {formatCurrency(computedTotal)}
            </p>
          </div>

          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Amount Paid ({activeCurrency})
              </label>
              {computedTotal > 0 && (
                <button
                  type="button"
                  onClick={() => setBookingForm((p) => ({ ...p, amountPaid: computedTotal }))}
                  className="text-xs font-semibold text-[#0E5A45] hover:underline shrink-0"
                >
                  Full amount
                </button>
              )}
            </div>
            <UgxInput
              value={bookingForm.amountPaid}
              onChange={(v) => setBookingForm((p) => ({ ...p, amountPaid: v }))}
              placeholder="Amount paid"
              ariaLabel={`Amount paid in ${activeCurrency}`}
            />
            {computedTotal > 0 && (
              <p
                className={`text-xs font-semibold tabular-nums mt-1 ${
                  bookingOverpaidNum > 0 || bookingDueNum > 0
                    ? 'text-amber-700'
                    : 'text-[#0E5A45]'
                }`}
              >
                {bookingOverpaidNum > 0
                  ? `Overpaid by ${formatCurrency(bookingOverpaidNum)} — tap Full amount to match`
                  : bookingDueNum === 0
                    ? 'Paid'
                    : `Unpaid: ${formatCurrency(bookingDueNum)}`}
              </p>
            )}
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <input
              type="text"
              placeholder="Any extra note"
              value={bookingForm.notes}
              onChange={(e) => setBookingForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          {bookingError && (
            <div className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {bookingError}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2">
            {editingBooking ? (
              <button
                type="button"
                onClick={handleDeleteBooking}
                className={`inline-flex items-center gap-1.5 px-3.5 min-h-[44px] text-xs font-semibold rounded-xl ${
                  confirmDeleteBooking
                    ? 'bg-red-700 text-white'
                    : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                {confirmDeleteBooking ? 'Tap Again' : 'Delete'}
              </button>
            ) : (
              <div />
            )}

            <button
              type="submit"
              disabled={savingBooking || isBlockedByConflict || !bookingForm.unitId || nightsCount < 1}
              className="px-6 min-h-[46px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-50"
            >
              {savingBooking ? 'Saving…' : 'Save Booking'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}
