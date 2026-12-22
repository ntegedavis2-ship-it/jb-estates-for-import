import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  List,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { QuickIntent, ScreenId } from '../App';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  createBooking,
  ensureCustomerForBooking,
  permanentlyClearRecord,
  restoreDeletedRecord,
  softDeleteRecord,
  updateBooking,
} from '../lib/vismaService';
import {
  Booking,
  BookingPaymentStatus,
  buildBookingDuplicateMap,
  buildEditDiffSummary,
  calculateStayPricing,
  canClearAudit,
  canStaff,
  compareUnitsNaturally,
  deriveUnitRateFromTotal,
  findDuplicateBookingMatch,
  formatCurrency,
  formatFriendlySaveError,
  formatUnitDisplayLabel,
  getBookingStayLabel,
  getBookingTransferFrom,
  getBookingTransferTo,
  getDefaultCheckOutForUnit,
  getUnitTypeLabel,
  getUnitTypePluralLabel,
  getWeekBoundsIso,
  isExtensionBooking,
  isManagerOrAdmin,
  UnitType,
} from '../types/visma';
import { BookingSummarySheet } from './BookingSummarySheet';
import { DateRangePicker } from './DateRangePicker';
import { GuestEntryMode, GuestSelector } from './GuestSelector';
import { ModalSheet } from './ModalSheet';
import { UgxInput } from './UgxInput';

function derivePaymentStatus(total: number, paid: number): BookingPaymentStatus {
  if (total > 0 && paid >= total) return 'paid';
  if (paid > 0 && paid < total) return 'partial';
  return 'pending_credit';
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface BookingsCalendarViewProps {
  onNavigate?: (target: ScreenId, intent?: QuickIntent) => void;
  openNewSignal?: number;
}

export function BookingsCalendarView({
  onNavigate,
  openNewSignal = 0,
}: BookingsCalendarViewProps) {
  const { staffProfile } = useAuth();
  const { activePropertyId, activeCurrency, units, bookings, customers } = useVismaData();

  const canManage = canStaff(staffProfile, 'canManageBookings');
  const canClear = canClearAudit(staffProfile);
  const isLimitedStaff = !isManagerOrAdmin(staffProfile);
  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const { start: thisWeekStartIso } = getWeekBoundsIso();
  const minStaffMonthIso = format(startOfMonth(parseISO(thisWeekStartIso)), 'yyyy-MM-dd');

  const [selectedDay, setSelectedDay] = useState(todayIso);
  const [currentMonth, setCurrentMonth] = useState(() => startOfMonth(new Date()));
  const effectiveSelectedDay =
    isLimitedStaff && selectedDay < thisWeekStartIso ? todayIso : selectedDay;
  const currentMonthIso = format(startOfMonth(currentMonth), 'yyyy-MM-dd');
  const isPrevMonthLocked = isLimitedStaff && currentMonthIso <= minStaffMonthIso;

  // Calendar filter: room type scope + optional specific room within that scope
  const [roomTypeScope, setRoomTypeScope] = useState<'all' | 'serviced' | 'unfurnished'>('all');
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [roomPickerOpen, setRoomPickerOpen] = useState(false);
  const roomPickerRef = useRef<HTMLDivElement | null>(null);
  const lastOpenSignalRef = useRef<number>(openNewSignal);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Booking | null>(null);
  const [guestMode, setGuestMode] = useState<GuestEntryMode>('new');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [busyAuditId, setBusyAuditId] = useState<string | null>(null);
  const [showDeletedSection, setShowDeletedSection] = useState(false);

  // Booking Summary Sheet state
  const [summaryBookingId, setSummaryBookingId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    unitId: '',
    customerId: '',
    guestName: '',
    guestEmail: '',
    guestPhone: '',
    checkIn: todayIso,
    checkOut: format(addDays(new Date(), 2), 'yyyy-MM-dd'),
    guestCount: '2',
    nightlyRate: 0,
    amountPaid: 0,
    notes: '',
  });

  const currentLoggedByName =
    staffProfile?.displayName?.trim() ||
    staffProfile?.username?.trim() ||
    staffProfile?.email ||
    'Staff';

  const sortedUnits = useMemo(
    () => [...units].sort(compareUnitsNaturally),
    [units],
  );

  const typeFilteredUnits = useMemo(() => {
    if (roomTypeScope === 'all') return sortedUnits;
    return sortedUnits.filter((u) => (u.unitType || 'serviced') === (roomTypeScope as UnitType));
  }, [sortedUnits, roomTypeScope]);

  const singleRoomSelected = useMemo(
    () => typeFilteredUnits.find((u) => u.id === selectedRoomId) || null,
    [typeFilteredUnits, selectedRoomId],
  );

  const scopedUnits = useMemo(() => {
    if (singleRoomSelected) return [singleRoomSelected];
    return typeFilteredUnits;
  }, [typeFilteredUnits, singleRoomSelected]);

  const activeBookings = useMemo(
    () => bookings.filter((b) => !b.isDeleted && b.status !== 'cancelled'),
    [bookings],
  );

  const deletedBookings = useMemo(
    () =>
      bookings
        .filter((b) => b.isDeleted)
        .sort((a, b) => b.checkIn.localeCompare(a.checkIn)),
    [bookings],
  );

  const bookingDuplicateMap = useMemo(() => buildBookingDuplicateMap(bookings), [bookings]);

  const activeCustomers = useMemo(
    () => customers.filter((c) => !c.isDeleted),
    [customers],
  );

  // Full 7-column Mon–Sun grid covering the visible month
  const calendarDays = useMemo(() => {
    const monthStart = startOfMonth(currentMonth);
    const monthEnd = endOfMonth(currentMonth);
    const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
    const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
    return eachDayOfInterval({ start: gridStart, end: gridEnd });
  }, [currentMonth]);

  const findBooking = (unitId: string, dayIso: string) =>
    activeBookings.find((b) => b.unitId === unitId && b.checkIn <= dayIso && b.checkOut > dayIso);

  const dayOccupancyMap = useMemo(() => {
    const scopedIds = new Set(scopedUnits.map((u) => u.id));
    const map = new Map<string, Booking[]>();
    for (const day of calendarDays) {
      const iso = format(day, 'yyyy-MM-dd');
      const matches = activeBookings.filter(
        (b) => scopedIds.has(b.unitId) && b.checkIn <= iso && b.checkOut > iso,
      );
      map.set(iso, matches);
    }
    return map;
  }, [calendarDays, activeBookings, scopedUnits]);

  const selectedDayBoard = useMemo(() => {
    const occupied: { unit: (typeof sortedUnits)[number]; booking: Booking }[] = [];
    const transfersOut: {
      unit: (typeof sortedUnits)[number];
      booking: Booking;
      toRoom: string;
    }[] = [];
    const available: (typeof sortedUnits)[number][] = [];

    for (const unit of scopedUnits) {
      const b = findBooking(unit.id, effectiveSelectedDay);
      if (b) {
        occupied.push({ unit, booking: b });
      } else {
        available.push(unit);
      }

      const leavingTransfer = activeBookings.find(
        (bk) =>
          bk.unitId === unit.id &&
          bk.checkOut === effectiveSelectedDay &&
          Boolean(getBookingTransferTo(bk)),
      );
      if (leavingTransfer) {
        const toRoom = getBookingTransferTo(leavingTransfer);
        if (toRoom) {
          transfersOut.push({ unit, booking: leavingTransfer, toRoom });
        }
      }
    }
    return { occupied, transfersOut, available };
  }, [scopedUnits, activeBookings, effectiveSelectedDay]);

  // Live map of rooms that already have an active (non-cancelled) booking overlapping the form dates
  const bookedUnitsForFormDates = useMemo(() => {
    const map = new Map<string, Booking>();
    if (!form.checkIn || !form.checkOut || form.checkOut <= form.checkIn) return map;
    for (const b of activeBookings) {
      if (b.id === editing?.id) continue;
      if (b.checkIn < form.checkOut && b.checkOut > form.checkIn) {
        map.set(b.unitId, b);
      }
    }
    return map;
  }, [activeBookings, form.checkIn, form.checkOut, editing?.id]);

  const formConflictBooking = form.unitId
    ? bookedUnitsForFormDates.get(form.unitId) || null
    : null;

  // Set of booked nights (YYYY-MM-DD) for the currently selected unit in the booking form
  const bookedDatesForFormUnit = useMemo(() => {
    const dates = new Set<string>();
    if (!form.unitId) return dates;
    for (const b of activeBookings) {
      if (b.id === editing?.id || b.unitId !== form.unitId) continue;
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
  }, [activeBookings, form.unitId, editing?.id]);

  const openNew = (unitId?: string, date?: string) => {
    const start = date || effectiveSelectedDay;
    const oneNightEnd = format(addDays(parseISO(start), 1), 'yyyy-MM-dd');
    const isFreeRange = (u: (typeof sortedUnits)[number], rangeEnd: string) =>
      !activeBookings.some((b) => b.unitId === u.id && b.checkIn < rangeEnd && b.checkOut > start);

    const requestedUnit = sortedUnits.find((u) => u.id === unitId) || null;
    const unit =
      requestedUnit ||
      (singleRoomSelected && isFreeRange(singleRoomSelected, oneNightEnd)
        ? singleRoomSelected
        : null) ||
      selectedDayBoard.available.find((u) => isFreeRange(u, oneNightEnd)) ||
      sortedUnits.find((u) => isFreeRange(u, oneNightEnd)) ||
      singleRoomSelected ||
      sortedUnits[0] ||
      null;

    const defaultEnd = getDefaultCheckOutForUnit(start, unit?.unitType);
    const end =
      unit && !isFreeRange(unit, defaultEnd) && isFreeRange(unit, oneNightEnd)
        ? oneNightEnd
        : defaultEnd;

    setEditing(null);
    setGuestMode('new');
    setConfirmDelete(false);
    setFormError(null);
    setForm({
      unitId: unit?.id || '',
      customerId: '',
      guestName: '',
      guestEmail: '',
      guestPhone: '',
      checkIn: start,
      checkOut: end,
      guestCount: '2',
      nightlyRate: 0,
      amountPaid: 0,
      notes: '',
    });
    setModalOpen(true);
  };

  const summaryBooking = useMemo(
    () =>
      summaryBookingId
        ? bookings.find((b) => b.id === summaryBookingId && !b.isDeleted) || null
        : null,
    [bookings, summaryBookingId],
  );

  const openSummary = (b: Booking) => {
    setSummaryBookingId(b.id);
  };

  const openEdit = (b: Booking) => {
    const unit =
      units.find((u) => u.id === b.unitId) ||
      units.find((u) => u.code.toLowerCase() === (b.unitName || '').trim().toLowerCase()) ||
      sortedUnits[0];
    const derivedRate =
      b.nights > 0
        ? deriveUnitRateFromTotal(b.checkIn, b.checkOut, b.totalAmount || 0, unit?.unitType)
        : 0;
    setSummaryBookingId(null);
    setEditing(b);
    setGuestMode(b.customerId ? 'returning' : 'new');
    setConfirmDelete(false);
    setFormError(null);
    setForm({
      unitId: unit?.id || b.unitId,
      customerId: b.customerId || '',
      guestName: b.guestName,
      guestEmail: b.guestEmail || '',
      guestPhone: b.guestPhone || '',
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      guestCount: String(Math.max(1, Number(b.guestCount) || 1)),
      nightlyRate: derivedRate,
      amountPaid: b.amountPaid || 0,
      notes: b.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError(null);
    if (!form.unitId) {
      setFormError('Please choose a room.');
      return;
    }
    if (!form.guestName.trim()) {
      setFormError('Please enter the guest name.');
      return;
    }
    const nights = differenceInCalendarDays(parseISO(form.checkOut), parseISO(form.checkIn));
    if (nights < 1) {
      setFormError('Departure date must be after arrival date.');
      return;
    }

    const overlap = activeBookings.find(
      (b) =>
        b.id !== editing?.id &&
        b.unitId === form.unitId &&
        b.checkIn < form.checkOut &&
        b.checkOut > form.checkIn,
    );
    if (overlap) {
      setFormError(
        `Already booked by ${overlap.guestName} (${overlap.checkIn} to ${overlap.checkOut}). Pick another room or dates.`,
      );
      return;
    }

    const unit = units.find((u) => u.id === form.unitId);
    const stayPricing = calculateStayPricing(
      form.checkIn,
      form.checkOut,
      form.nightlyRate || 0,
      unit?.unitType,
    );
    const totalAmount = Math.max(0, stayPricing.total);
    const amountPaid = Math.max(0, form.amountPaid || 0);
    const paymentStatus = derivePaymentStatus(totalAmount, amountPaid);

    if (!activePropertyId) {
      setFormError('Please select a property first.');
      return;
    }

    setSaving(true);
    try {
      let resolvedCustomerId = form.customerId;
      if (!resolvedCustomerId) {
        resolvedCustomerId = await ensureCustomerForBooking(activePropertyId, {
          fullName: form.guestName.trim(),
          phone: form.guestPhone.trim(),
          email: form.guestEmail.trim(),
          existingCustomers: activeCustomers,
        });
      }

      const payload = {
        unitId: form.unitId,
        unitName: unit?.code || 'Unit',
        customerId: resolvedCustomerId,
        guestName: form.guestName.trim(),
        guestEmail: form.guestEmail.trim(),
        guestPhone: form.guestPhone.trim(),
        checkIn: form.checkIn,
        checkOut: form.checkOut,
        nights,
        guestCount: Number(form.guestCount) || 1,
        totalAmount,
        amountPaid,
        paymentMethod: (amountPaid <= 0 ? 'credit_tab' : 'cash') as Booking['paymentMethod'],
        paymentStatus,
        status: 'confirmed' as Booking['status'],
        loggedBy: editing ? editing.loggedBy || currentLoggedByName : currentLoggedByName,
        notes: form.notes.trim(),
      };
      if (editing) {
        const diffSummary = buildEditDiffSummary([
          { label: 'Unit', before: editing.unitName, after: payload.unitName },
          { label: 'Guest', before: editing.guestName, after: payload.guestName },
          {
            label: 'Dates',
            before: `${editing.checkIn} to ${editing.checkOut}`,
            after: `${payload.checkIn} to ${payload.checkOut}`,
          },
          {
            label: 'Total',
            before: formatCurrency(editing.totalAmount),
            after: formatCurrency(payload.totalAmount),
          },
          {
            label: 'Paid',
            before: formatCurrency(editing.amountPaid),
            after: formatCurrency(payload.amountPaid),
          },
          { label: 'Notes', before: editing.notes || '', after: payload.notes },
        ]);
        await updateBooking(
          activePropertyId,
          editing.id,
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
      setModalOpen(false);
    } catch (err) {
      setFormError(formatFriendlySaveError(err));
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
    setFormError(null);
    setSaving(true);
    try {
      await softDeleteRecord(
        activePropertyId,
        'bookings',
        editing.id,
        staffProfile?.displayName || 'Staff',
      );
      setConfirmDelete(false);
      setModalOpen(false);
    } catch (err) {
      setFormError(formatFriendlySaveError(err));
      setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreBooking = async (id: string) => {
    if (!activePropertyId) return;
    setBusyAuditId(id);
    try {
      await restoreDeletedRecord(activePropertyId, 'bookings', id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handlePermanentClearBooking = async (id: string) => {
    if (!activePropertyId) return;
    if (confirmClearId !== id) {
      setConfirmClearId(id);
      return;
    }
    setBusyAuditId(id);
    try {
      await permanentlyClearRecord(activePropertyId, 'bookings', id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handleSelectCalendarDay = (day: Date) => {
    const iso = format(day, 'yyyy-MM-dd');
    if (isLimitedStaff && iso < thisWeekStartIso) return;
    setSelectedDay(iso);
    if (!isSameMonth(day, currentMonth)) {
      setCurrentMonth(startOfMonth(day));
    }
  };

  const jumpToToday = () => {
    setSelectedDay(todayIso);
    setCurrentMonth(startOfMonth(new Date()));
  };

  const chosenUnit = units.find((u) => u.id === form.unitId);
  const nightsCount =
    form.checkIn && form.checkOut
      ? Math.max(0, differenceInCalendarDays(parseISO(form.checkOut), parseISO(form.checkIn)))
      : 0;
  const formStayPricing = calculateStayPricing(
    form.checkIn,
    form.checkOut,
    form.nightlyRate || 0,
    chosenUnit?.unitType,
  );
  const computedTotal = nightsCount > 0 ? Math.max(0, formStayPricing.total) : 0;
  const formPaidNum = form.amountPaid || 0;
  const formDueNum = Math.max(0, computedTotal - formPaidNum);
  const formOverpaidNum = Math.max(0, formPaidNum - computedTotal);
  const isBlockedByConflict = Boolean(formConflictBooking);

  const modalDuplicateMatch = useMemo(() => {
    if (editing || !modalOpen || !form.guestName.trim() || !form.checkIn) return null;
    return findDuplicateBookingMatch(
      {
        guestName: form.guestName.trim(),
        checkIn: form.checkIn,
        checkOut: form.checkOut,
        unitId: form.unitId,
      },
      bookings,
    );
  }, [editing, modalOpen, form.guestName, form.checkIn, form.checkOut, form.unitId, bookings]);

  useEffect(() => {
    if (openNewSignal > lastOpenSignalRef.current) {
      lastOpenSignalRef.current = openNewSignal;
      if (canManage) {
        openNew();
      }
    }
  }, [openNewSignal, canManage]);

  useEffect(() => {
    if (!roomPickerOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (roomPickerRef.current && !roomPickerRef.current.contains(ev.target as Node)) {
        setRoomPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [roomPickerOpen]);

  const totalScopedCount = scopedUnits.length;

  return (
    <div className="space-y-4">
      {/* Clean Top Bar: Room Type Filter + All Bookings */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex border border-slate-200 rounded-lg p-0.5 bg-white min-w-0">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'serviced', label: getUnitTypePluralLabel('serviced') },
              { id: 'unfurnished', label: getUnitTypePluralLabel('unfurnished') },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setRoomTypeScope(f.id);
                setSelectedRoomId('');
                setRoomPickerOpen(false);
              }}
              className={`px-2.5 sm:px-3 min-h-[32px] text-xs font-semibold rounded-md whitespace-nowrap ${
                roomTypeScope === f.id
                  ? 'bg-[#111827] text-white'
                  : 'text-slate-600 hover:text-[#111827]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {onNavigate && !isLimitedStaff && canStaff(staffProfile, 'canViewFinances') && (
          <button
            type="button"
            onClick={() => onNavigate('money', 'view_room_sales')}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 min-h-[36px] bg-white border border-slate-200 hover:border-[#111827] text-[#111827] text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <List className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span>All Bookings</span>
          </button>
        )}
      </div>

      {/* Calendar Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3.5">
        {/* Row 1: Month Stepper + Today */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Previous month"
              disabled={isPrevMonthLocked}
              onClick={() => !isPrevMonthLocked && setCurrentMonth((m) => subMonths(m, 1))}
              className="min-h-[34px] min-w-[34px] flex items-center justify-center bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-[#111827] disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-white"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <h2 className="text-sm sm:text-base font-bold text-[#111827] min-w-[120px] sm:min-w-[144px] text-center whitespace-nowrap">
              {format(currentMonth, 'MMMM yyyy')}
            </h2>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setCurrentMonth((m) => addMonths(m, 1))}
              className="min-h-[34px] min-w-[34px] flex items-center justify-center bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-[#111827]"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={jumpToToday}
            className="px-3 min-h-[34px] bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-[#111827] shrink-0"
          >
            Today
          </button>
        </div>

        {/* Row 2: Compact Filter by Room Dropdown */}
        <div className="flex items-center justify-between gap-2">
          <div ref={roomPickerRef} className="relative">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={roomPickerOpen}
              onClick={() => setRoomPickerOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 min-h-[32px] text-xs font-semibold rounded-lg border transition-colors ${
                singleRoomSelected
                  ? 'bg-[#111827] text-white border-[#111827]'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
              }`}
            >
              <span>
                {singleRoomSelected ? formatUnitDisplayLabel(singleRoomSelected) : 'Filter by unit'}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${
                  roomPickerOpen ? 'rotate-180' : ''
                } ${singleRoomSelected ? 'text-white/80' : 'text-slate-400'}`}
              />
            </button>

            {roomPickerOpen && (
              <div
                role="listbox"
                aria-label="Filter by unit"
                className="absolute left-0 mt-1.5 w-52 max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg z-30 py-1"
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={!singleRoomSelected}
                  onClick={() => {
                    setSelectedRoomId('');
                    setRoomPickerOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 hover:bg-slate-50 ${
                    !singleRoomSelected ? 'text-[#111827] bg-slate-50/70' : 'text-slate-600'
                  }`}
                >
                  <span>All units</span>
                  {!singleRoomSelected && <Check className="w-3.5 h-3.5 text-[#0E5A45]" />}
                </button>
                {typeFilteredUnits.map((u) => {
                  const active = singleRoomSelected?.id === u.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        setSelectedRoomId(u.id);
                        setRoomPickerOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center justify-between gap-2 hover:bg-slate-50 ${
                        active ? 'text-[#111827] font-semibold bg-slate-50/70' : 'text-slate-700'
                      }`}
                    >
                      <span>{formatUnitDisplayLabel(u)}</span>
                      {active && <Check className="w-3.5 h-3.5 text-[#0E5A45]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {singleRoomSelected && (
            <button
              type="button"
              onClick={() => setSelectedRoomId('')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-[#111827]"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>

        {/* 7-Column Weekday Header */}
        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAY_LABELS.map((wd) => (
            <div
              key={wd}
              className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 py-1"
            >
              {wd}
            </div>
          ))}
        </div>

        {/* 7-Column Monthly Grid — Zero clipping on mobile */}
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {calendarDays.map((day) => {
            const iso = format(day, 'yyyy-MM-dd');
            const inMonth = isSameMonth(day, currentMonth);
            const isPastLocked = isLimitedStaff && iso < thisWeekStartIso;
            const isSelected = !isPastLocked && iso === effectiveSelectedDay;
            const isToday = iso === todayIso;
            const dayBookings = dayOccupancyMap.get(iso) || [];
            const bookedCount = dayBookings.length;
            const fillRatio =
              totalScopedCount > 0 ? Math.min(1, bookedCount / totalScopedCount) : 0;

            return (
              <button
                key={iso}
                type="button"
                disabled={isPastLocked}
                onClick={() => handleSelectCalendarDay(day)}
                className={`relative px-1.5 py-2 sm:p-2 rounded-lg min-h-[54px] sm:min-h-[64px] flex flex-col items-center justify-between transition-colors border ${
                  isPastLocked
                    ? 'bg-slate-50/50 text-slate-300 border-transparent cursor-not-allowed'
                    : isSelected
                      ? 'bg-[#111827] text-white border-[#111827]'
                      : isToday
                        ? 'bg-white text-[#111827] border-[#111827]'
                        : inMonth
                          ? 'bg-white text-[#111827] border-slate-200/80 hover:border-slate-400'
                          : 'bg-white text-slate-300 border-transparent'
                }`}
              >
                <span
                  className={`text-xs sm:text-sm font-semibold tabular-nums leading-none ${
                    isPastLocked
                      ? 'text-slate-300'
                      : isSelected
                        ? 'text-white'
                        : inMonth
                          ? 'text-[#111827]'
                          : 'text-slate-300'
                  }`}
                >
                  {format(day, 'd')}
                </span>

                {isPastLocked ? (
                  <div className="h-3" />
                ) : singleRoomSelected ? (
                  <div className="mt-1.5 flex items-center justify-center">
                    {bookedCount > 0 ? (
                      <span
                        title="Booked"
                        className={`w-2.5 h-2.5 rounded-full ${
                          isSelected ? 'bg-white' : 'bg-[#0E5A45]'
                        }`}
                      />
                    ) : (
                      <span
                        title="Available"
                        className={`w-2 h-2 rounded-full border ${
                          isSelected ? 'border-white/40' : 'border-slate-300'
                        }`}
                      />
                    )}
                  </div>
                ) : (
                  <div className="w-full space-y-1 mt-1">
                    <span
                      className={`block text-center text-[10px] sm:text-[11px] font-semibold tabular-nums leading-none ${
                        isSelected
                          ? 'text-white/90'
                          : bookedCount > 0
                            ? 'text-[#0E5A45]'
                            : 'text-slate-300'
                      }`}
                    >
                      {bookedCount}/{totalScopedCount}
                    </span>
                    <div
                      className={`h-1 w-full rounded-full overflow-hidden ${
                        isSelected ? 'bg-white/25' : 'bg-slate-100'
                      }`}
                    >
                      {bookedCount > 0 && (
                        <div
                          className={`h-full rounded-full ${
                            isSelected ? 'bg-white' : 'bg-[#0E5A45]'
                          }`}
                          style={{ width: `${Math.max(15, Math.round(fillRatio * 100))}%` }}
                        />
                      )}
                    </div>
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Brief Legend */}
        {singleRoomSelected && (
          <div className="flex items-center justify-end gap-3 pt-1 text-xs font-medium">
            <span className="inline-flex items-center gap-1.5 text-[#111827]">
              <span className="w-2.5 h-2.5 rounded-full bg-[#0E5A45]" />
              Booked
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <span className="w-2 h-2 rounded-full border border-slate-400" />
              Available
            </span>
          </div>
        )}
      </section>

      {/* SELECTED DAY SUMMARY — Clean, compact & scannable */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-[#111827]">
            {format(parseISO(effectiveSelectedDay), 'EEE, d MMM yyyy')}
          </h3>
          <p className="text-xs font-medium text-slate-500 tabular-nums">
            {selectedDayBoard.occupied.length}{' '}
            {effectiveSelectedDay > todayIso ? 'booked' : 'occupied'} ·{' '}
            {selectedDayBoard.available.length} available
            {singleRoomSelected ? ` · Room ${singleRoomSelected.code}` : ''}
          </p>
        </div>

        {/* Occupied / Booked stays & Transfer-day departures — tap any row to open Booking Summary */}
        {selectedDayBoard.occupied.length > 0 || selectedDayBoard.transfersOut.length > 0 ? (
          <div className="divide-y divide-slate-100">
            {selectedDayBoard.occupied.map(({ unit, booking }) => {
              const due = Math.max(0, booking.totalAmount - booking.amountPaid);
              const overpaid = Math.max(0, booking.amountPaid - booking.totalAmount);
              const dupInfo = bookingDuplicateMap.get(booking.id);
              const stayLabel = getBookingStayLabel(booking, todayIso);
              const fromRoom = getBookingTransferFrom(booking);
              const toRoom = getBookingTransferTo(booking);
              const showTransferFrom = effectiveSelectedDay === booking.checkIn && Boolean(fromRoom);
              const showTransferOutLater =
                effectiveSelectedDay < booking.checkOut && Boolean(toRoom);
              const showExtensionBadge = isExtensionBooking(booking) && !fromRoom;
              const nextSameRoomExt =
                booking.extendedToBookingId && !toRoom
                  ? activeBookings.find(
                      (x) =>
                        x.id === booking.extendedToBookingId &&
                        x.unitId === booking.unitId &&
                        x.checkIn === booking.checkOut,
                    ) || null
                  : null;
              return (
                <button
                  key={booking.id}
                  type="button"
                  onClick={() => openSummary(booking)}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors ${
                    dupInfo ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827] break-words leading-snug">
                      Room {unit.code} · {booking.guestName}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5 flex flex-wrap items-center gap-x-1">
                      <span>
                        {format(parseISO(booking.checkIn), 'd MMM')}–
                        {format(parseISO(booking.checkOut), 'd MMM')}
                      </span>
                      {showTransferFrom && (
                        <span className="font-medium text-[#0E5A45]">
                          · Transfer from Room {fromRoom}
                        </span>
                      )}
                      {showExtensionBadge && (
                        <span className="font-medium text-[#0E5A45]">· Extension</span>
                      )}
                      {showTransferOutLater && (
                        <span className="font-medium text-amber-800">
                          · Transfers {format(parseISO(booking.checkOut), 'd MMM')}
                        </span>
                      )}
                      {nextSameRoomExt && (
                        <span className="font-medium text-[#0E5A45]">
                          · Extended to {format(parseISO(nextSameRoomExt.checkOut), 'd MMM')}
                        </span>
                      )}
                      {dupInfo && <span>· Double entry</span>}
                      {booking.editFlag && <span>· Edited</span>}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <p
                      className={`text-xs font-semibold tabular-nums ${
                        due > 0 || overpaid > 0 ? 'text-amber-700' : 'text-[#0E5A45]'
                      }`}
                    >
                      {due > 0
                        ? `Unpaid ${formatCurrency(due)}`
                        : overpaid > 0
                          ? `Overpaid +${formatCurrency(overpaid)}`
                          : 'Paid'}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{stayLabel}</p>
                  </div>
                </button>
              );
            })}

            {selectedDayBoard.transfersOut.map(({ unit, booking, toRoom }) => {
              const due = Math.max(0, booking.totalAmount - booking.amountPaid);
              const overpaid = Math.max(0, booking.amountPaid - booking.totalAmount);
              return (
                <button
                  key={`xfer_${booking.id}`}
                  type="button"
                  onClick={() => openSummary(booking)}
                  className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 bg-white hover:bg-slate-50 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827] break-words leading-snug">
                      Room {unit.code} · {booking.guestName}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5 flex flex-wrap items-center gap-x-1">
                      <span>
                        {format(parseISO(booking.checkIn), 'd MMM')}–
                        {format(parseISO(booking.checkOut), 'd MMM')}
                      </span>
                      <span className="font-medium text-amber-700">
                        · Transfers to Room {toRoom}
                      </span>
                      {booking.editFlag && <span>· Edited</span>}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <p
                      className={`text-xs font-semibold tabular-nums ${
                        due > 0 || overpaid > 0 ? 'text-amber-700' : 'text-[#0E5A45]'
                      }`}
                    >
                      {due > 0
                        ? `Unpaid ${formatCurrency(due)}`
                        : overpaid > 0
                          ? `Overpaid +${formatCurrency(overpaid)}`
                          : 'Paid'}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Transfer</p>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="px-4 py-5 text-sm text-slate-500">
            No bookings on {format(parseISO(effectiveSelectedDay), 'd MMMM')}.
          </p>
        )}

        {/* Compact Available Rooms Strip — single calm row instead of heavy cards */}
        {selectedDayBoard.available.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/50 flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-slate-500 mr-1">
              Available ({selectedDayBoard.available.length}):
            </span>
            {selectedDayBoard.available.map((unit) => (
              <button
                key={unit.id}
                type="button"
                disabled={!canManage}
                onClick={() => openNew(unit.id, effectiveSelectedDay)}
                className="px-2.5 min-h-[30px] rounded-md bg-white hover:border-[#0E5A45] hover:text-[#0E5A45] border border-slate-200 text-xs font-bold text-[#111827] transition-colors disabled:opacity-60"
              >
                {unit.code}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* DELETED BOOKINGS — Collapsed quietly at the bottom for Managers & Admins */}
      {isManagerOrAdmin(staffProfile) && deletedBookings.length > 0 && (
        <section className="bg-white border border-red-200/80 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowDeletedSection((v) => !v)}
            className="w-full px-4 py-3 bg-red-50/35 hover:bg-red-50/60 flex items-center justify-between gap-2 text-left"
          >
            <span className="text-xs sm:text-sm font-semibold text-red-900">
              {deletedBookings.length} deleted {deletedBookings.length === 1 ? 'booking' : 'bookings'}{' '}
              awaiting clearance
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 shrink-0">
              {showDeletedSection ? 'Hide' : 'Show'}
              {showDeletedSection ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </span>
          </button>

          {showDeletedSection && (
            <div className="divide-y divide-slate-100 border-t border-red-100">
              {deletedBookings.map((b) => {
                const isBusy = busyAuditId === b.id;
                return (
                  <div key={b.id} className="px-4 py-3 space-y-2 bg-red-50/20">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold line-through text-slate-400 break-words">
                        Room {b.unitName} · {b.guestName}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                        {b.checkIn} to {b.checkOut} · {formatCurrency(b.totalAmount)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-red-100/70">
                      <p className="text-xs font-medium text-red-700">
                        Deleted by {b.deletedBy || 'Staff'}
                      </p>
                      {canClear ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRestoreBooking(b.id)}
                            className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#111827] bg-white border border-slate-200 hover:border-slate-400 rounded-lg disabled:opacity-60"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handlePermanentClearBooking(b.id)}
                            className={`inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold rounded-lg disabled:opacity-60 ${
                              confirmClearId === b.id
                                ? 'bg-red-700 text-white'
                                : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                            }`}
                          >
                            <Trash2 className="w-3 h-3" />
                            {confirmClearId === b.id ? 'Tap Again' : 'Clear'}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500">Awaiting admin clearance</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* UNIFIED BOOKING SUMMARY SHEET */}
      <BookingSummarySheet
        booking={summaryBooking}
        unit={
          summaryBooking
            ? units.find((u) => u.id === summaryBooking.unitId) ||
              units.find(
                (u) =>
                  u.code.toLowerCase() === (summaryBooking.unitName || '').trim().toLowerCase(),
              ) ||
              null
            : null
        }
        duplicateInfo={summaryBooking ? bookingDuplicateMap.get(summaryBooking.id) || null : null}
        canManage={canManage}
        canClear={canClear}
        staffDisplayName={staffProfile?.displayName || 'Staff'}
        onClose={() => setSummaryBookingId(null)}
        onEdit={(b) => openEdit(b)}
      />

      {/* BOOKING FORM SHEET — Nightly Rate right after Room + Automatic Read-Only Total Cost */}
      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Booking' : 'Book a Room'}
        maxWidth="lg"
      >
        {formError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {formError}
          </div>
        )}

        {isBlockedByConflict && formConflictBooking && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            Room {chosenUnit?.code || formConflictBooking.unitName} is already booked by{' '}
            <strong>{formConflictBooking.guestName}</strong> (
            {format(parseISO(formConflictBooking.checkIn), 'd MMM')}–
            {format(parseISO(formConflictBooking.checkOut), 'd MMM')}), which overlaps your
            selected dates ({format(parseISO(form.checkIn), 'd MMM')}–
            {format(parseISO(form.checkOut), 'd MMM')}). Adjust the dates below or pick another
            room.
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

        <form onSubmit={handleSave} className="space-y-4">
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Which Room?
            </label>
            <select
              value={form.unitId}
              onChange={(e) => {
                const id = e.target.value;
                const nextUnit = units.find((u) => u.id === id);
                setForm((p) => {
                  let nextCheckOut = p.checkOut;
                  if (!editing && nextUnit && p.checkIn) {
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
                {formStayPricing.rateTitle} ({activeCurrency})
              </label>
            </div>
            <UgxInput
              value={form.nightlyRate}
              min={0}
              onChange={(nextRate) => {
                setFormError(null);
                setForm((p) => ({ ...p, nightlyRate: nextRate }));
              }}
              placeholder={
                formStayPricing.isMonthly ? 'Enter rate per month' : 'Enter rate per night'
              }
              ariaLabel={`${formStayPricing.rateTitle} in ${activeCurrency}`}
            />
          </div>

          <GuestSelector
            customers={activeCustomers}
            mode={guestMode}
            onModeChange={(nextMode) => {
              setGuestMode(nextMode);
              if (nextMode === 'new') {
                setForm((p) => ({ ...p, customerId: '' }));
              }
            }}
            selectedCustomerId={form.customerId}
            guestName={form.guestName}
            guestPhone={form.guestPhone}
            onSelectReturning={(c) =>
              setForm((p) => ({
                ...p,
                customerId: c.id,
                guestName: c.fullName,
                guestPhone: c.phone || '',
                guestEmail: c.email || '',
              }))
            }
            onClearSelectedCustomer={() => setForm((p) => ({ ...p, customerId: '' }))}
            onGuestNameChange={(name) => setForm((p) => ({ ...p, guestName: name }))}
            onGuestPhoneChange={(phone) => setForm((p) => ({ ...p, guestPhone: phone }))}
          />

          <DateRangePicker
            checkIn={form.checkIn}
            checkOut={form.checkOut}
            bookedDates={bookedDatesForFormUnit}
            onChange={({ checkIn, checkOut }) =>
              setForm((p) => ({ ...p, checkIn, checkOut }))
            }
          />

          {/* Read-only Automatic Total Room Cost */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-700">Total Room Cost</p>
              <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                {nightsCount > 0 && form.nightlyRate > 0
                  ? `${formatCurrency(form.nightlyRate)} × ${formStayPricing.unitLabel}`
                  : nightsCount > 0
                    ? `${formStayPricing.unitLabel} · Set ${
                        formStayPricing.isMonthly ? 'monthly' : 'nightly'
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
                  onClick={() => setForm((p) => ({ ...p, amountPaid: computedTotal }))}
                  className="text-xs font-semibold text-[#0E5A45] hover:underline shrink-0"
                >
                  Full amount
                </button>
              )}
            </div>
            <UgxInput
              value={form.amountPaid}
              onChange={(v) => setForm((p) => ({ ...p, amountPaid: v }))}
              placeholder="Amount paid"
              ariaLabel={`Amount paid in ${activeCurrency}`}
            />
            {computedTotal > 0 && (
              <p
                className={`text-xs font-semibold tabular-nums mt-1 ${
                  formOverpaidNum > 0 || formDueNum > 0 ? 'text-amber-700' : 'text-[#0E5A45]'
                }`}
              >
                {formOverpaidNum > 0
                  ? `Overpaid by ${formatCurrency(formOverpaidNum)} — tap Full amount to match`
                  : formDueNum === 0
                    ? 'Paid'
                    : `Unpaid: ${formatCurrency(formDueNum)}`}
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
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          {formError && (
            <div className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {formError}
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
              disabled={saving || isBlockedByConflict || !form.unitId || nightsCount < 1}
              className="px-6 min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save Booking'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}
