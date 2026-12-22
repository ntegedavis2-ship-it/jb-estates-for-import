import React, { useEffect, useMemo, useState } from 'react';
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  format,
  parseISO,
} from 'date-fns';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarPlus,
  Check,
  Minus,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useVismaData } from '../context/VismaDataContext';
import {
  clearDuplicateFlag,
  clearEditFlag,
  createBooking,
  revertEditedRecord,
  softDeleteRecord,
  updateBooking,
} from '../lib/vismaService';
import {
  ApartmentUnit,
  Booking,
  BookingPaymentMethod,
  BookingPaymentStatus,
  calculateStayPricing,
  compareUnitsNaturally,
  deriveUnitRateFromTotal,
  DuplicateFlagInfo,
  formatCurrency,
  formatFriendlySaveError,
  formatTimestamp,
  formatUnitDisplayLabel,
  getBookingSaleDate,
  getBookingStayLabel,
  getBookingTransferFrom,
  getBookingTransferTo,
  getUnitTypeLabel,
  isExtensionBooking,
  PAYMENT_METHOD_LABELS,
} from '../types/visma';
import { ModalSheet } from './ModalSheet';
import { UgxInput } from './UgxInput';

function derivePaymentStatus(total: number, paid: number): BookingPaymentStatus {
  if (total > 0 && paid >= total) return 'paid';
  if (paid > 0 && paid < total) return 'partial';
  return 'pending_credit';
}

function formatFullDate(iso: string): string {
  try {
    return format(parseISO(iso), 'EEE, d MMM yyyy');
  } catch {
    return iso;
  }
}

function formatShortDate(iso: string): string {
  try {
    return format(parseISO(iso), 'd MMM');
  } catch {
    return iso;
  }
}

function sameUnitMatch(booking: Booking, other: Booking): boolean {
  if (booking.unitId && other.unitId && booking.unitId === other.unitId) return true;
  const a = (booking.unitName || '').trim().toLowerCase();
  const b = (other.unitName || '').trim().toLowerCase();
  return Boolean(a && b && a === b);
}

function bookingMatchesUnit(b: Booking, u: ApartmentUnit): boolean {
  if (b.unitId && b.unitId === u.id) return true;
  return (b.unitName || '').trim().toLowerCase() === (u.code || '').trim().toLowerCase();
}

export interface BookingSummarySheetProps {
  booking: Booking | null;
  unit?: ApartmentUnit | null;
  duplicateInfo?: DuplicateFlagInfo | null;
  canManage: boolean;
  canClear: boolean;
  staffDisplayName: string;
  onClose: () => void;
  onEdit: (booking: Booking) => void;
}

export function BookingSummarySheet({
  booking,
  unit,
  duplicateInfo,
  canManage,
  canClear,
  staffDisplayName,
  onClose,
  onEdit,
}: BookingSummarySheetProps) {
  const { activePropertyId, activeCurrency, bookings, units } = useVismaData();

  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [savingPay, setSavingPay] = useState(false);

  const [extendOpen, setExtendOpen] = useState(false);
  const [extraMonths, setExtraMonths] = useState(0);
  const [extraNights, setExtraNights] = useState(1);
  const [editingExtendRate, setEditingExtendRate] = useState(false);
  const [extendRate, setExtendRate] = useState(0);
  const [extendPayment, setExtendPayment] = useState(0);
  const [extendPaymentMethod, setExtendPaymentMethod] =
    useState<BookingPaymentMethod>('cash');
  const [moveToUnitId, setMoveToUnitId] = useState('');
  const [savingExtend, setSavingExtend] = useState(false);
  const [extendNotice, setExtendNotice] = useState<string | null>(null);

  const [transferOpen, setTransferOpen] = useState(false);
  const [transferDate, setTransferDate] = useState('');
  const [transferUnitId, setTransferUnitId] = useState('');
  const [savingTransfer, setSavingTransfer] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRevertEdit, setConfirmRevertEdit] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [clearingFlag, setClearingFlag] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const roomType = unit?.unitType || 'serviced';
  const isUnfurnished = roomType === 'unfurnished';

  const derivedRate = useMemo(() => {
    if (!booking) return 0;
    const rate = deriveUnitRateFromTotal(
      booking.checkIn,
      booking.checkOut,
      booking.totalAmount || 0,
      roomType,
    );
    return rate > 0 ? rate : 0;
  }, [booking, roomType]);

  useEffect(() => {
    setPayOpen(false);
    setExtendOpen(false);
    setTransferOpen(false);
    setTransferDate('');
    setTransferUnitId('');
    setEditingExtendRate(false);
    setExtendNotice(null);
    setMoveToUnitId('');
    setPayAmount(
      booking ? Math.max(0, (booking.totalAmount || 0) - (booking.amountPaid || 0)) : 0,
    );
    setConfirmDelete(false);
    setConfirmRevertEdit(false);
    setActionError(null);
  }, [booking?.id]);

  // Compute the resulting new departure date from extraMonths + extraNights
  const extendCheckOut = useMemo(() => {
    if (!booking) return '';
    const m = isUnfurnished ? Math.max(0, Math.floor(extraMonths || 0)) : 0;
    const d = Math.max(0, Math.floor(extraNights || 0));
    if (m === 0 && d === 0) return booking.checkOut;
    try {
      let target = parseISO(booking.checkOut);
      if (m > 0) target = addMonths(target, m);
      if (d > 0) target = addDays(target, d);
      return format(target, 'yyyy-MM-dd');
    } catch {
      return booking.checkOut;
    }
  }, [booking, isUnfurnished, extraMonths, extraNights]);

  const activeOtherBookings = useMemo(() => {
    if (!booking) return [];
    return bookings.filter(
      (b) => !b.isDeleted && b.status !== 'cancelled' && b.id !== booking.id,
    );
  }, [bookings, booking]);

  // Earliest upcoming booking in this same room starting on or after current checkOut
  const nextSameRoomBooking = useMemo(() => {
    if (!booking) return null;
    const candidates = activeOtherBookings
      .filter((b) => sameUnitMatch(booking, b) && b.checkIn >= booking.checkOut)
      .sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    return candidates[0] || null;
  }, [activeOtherBookings, booking]);

  const maxSameRoomFreeDays = useMemo(() => {
    if (!booking || !nextSameRoomBooking) return null;
    try {
      const diff = differenceInCalendarDays(
        parseISO(nextSameRoomBooking.checkIn),
        parseISO(booking.checkOut),
      );
      return Math.max(0, Number.isFinite(diff) ? diff : 0);
    } catch {
      return null;
    }
  }, [booking, nextSameRoomBooking]);

  // Conflict in the current room for [booking.checkOut, extendCheckOut)
  const sameRoomConflict = useMemo(() => {
    if (!booking || !extendCheckOut || extendCheckOut <= booking.checkOut) return null;
    return (
      activeOtherBookings.find(
        (b) =>
          sameUnitMatch(booking, b) &&
          b.checkIn < extendCheckOut &&
          b.checkOut > booking.checkOut,
      ) || null
    );
  }, [activeOtherBookings, booking, extendCheckOut]);

  // Alternative available rooms for [booking.checkOut, extendCheckOut) if current room is booked
  const availableOtherUnits = useMemo(() => {
    if (!booking || !extendCheckOut || extendCheckOut <= booking.checkOut) return [];
    return [...units]
      .filter((u) => {
        if (unit && u.id === unit.id) return false;
        if (!unit && u.code.toLowerCase() === (booking.unitName || '').trim().toLowerCase()) {
          return false;
        }
        return !activeOtherBookings.some(
          (b) =>
            bookingMatchesUnit(b, u) &&
            b.checkIn < extendCheckOut &&
            b.checkOut > booking.checkOut,
        );
      })
      .sort((a, b) => {
        const aSameType = (a.unitType || 'serviced') === roomType ? 0 : 1;
        const bSameType = (b.unitType || 'serviced') === roomType ? 0 : 1;
        if (aSameType !== bSameType) return aSameType - bSameType;
        return compareUnitsNaturally(a, b);
      });
  }, [units, unit, booking, activeOtherBookings, extendCheckOut, roomType]);

  // Keep moveToUnitId synced when a conflict appears or disappears
  useEffect(() => {
    if (!extendOpen) return;
    if (!sameRoomConflict) {
      if (moveToUnitId) setMoveToUnitId('');
      return;
    }
    const stillAvailable = availableOtherUnits.some((u) => u.id === moveToUnitId);
    if (!stillAvailable) {
      setMoveToUnitId(availableOtherUnits[0]?.id || '');
    }
  }, [extendOpen, sameRoomConflict, availableOtherUnits, moveToUnitId]);

  const targetMoveUnit = useMemo(() => {
    if (!sameRoomConflict || !moveToUnitId) return null;
    return availableOtherUnits.find((u) => u.id === moveToUnitId) || null;
  }, [sameRoomConflict, moveToUnitId, availableOtherUnits]);

  // Valid date bounds for transferring a booking (full booking or mid-stay from a selected date)
  const transferBounds = useMemo(() => {
    if (!booking || !booking.checkIn || !booking.checkOut) {
      return { minDate: '', maxDate: '', defaultDate: '', canSplit: false, totalNights: 1 };
    }
    try {
      const start = parseISO(booking.checkIn);
      const end = parseISO(booking.checkOut);
      const totalNights = Math.max(1, differenceInCalendarDays(end, start));
      const minDate = booking.checkIn;
      const maxDate =
        totalNights > 1 ? format(addDays(end, -1), 'yyyy-MM-dd') : booking.checkIn;
      const canSplit = totalNights > 1;
      const todayIso = format(new Date(), 'yyyy-MM-dd');
      const defaultDate =
        canSplit && todayIso > minDate && todayIso <= maxDate ? todayIso : minDate;
      return { minDate, maxDate, defaultDate, canSplit, totalNights };
    } catch {
      return {
        minDate: booking.checkIn,
        maxDate: booking.checkIn,
        defaultDate: booking.checkIn,
        canSplit: false,
        totalNights: Math.max(1, booking.nights || 1),
      };
    }
  }, [booking]);

  const effectiveTransferDate = useMemo(() => {
    if (!booking) return '';
    const candidate = transferDate || transferBounds.defaultDate || booking.checkIn;
    if (transferBounds.minDate && candidate < transferBounds.minDate) {
      return transferBounds.minDate;
    }
    if (transferBounds.maxDate && candidate > transferBounds.maxDate) {
      return transferBounds.maxDate;
    }
    return candidate;
  }, [booking, transferDate, transferBounds]);

  const isMidStayTransfer = Boolean(
    booking &&
      effectiveTransferDate &&
      effectiveTransferDate > booking.checkIn &&
      effectiveTransferDate < booking.checkOut,
  );

  // Available rooms for [effectiveTransferDate, booking.checkOut)
  const availableTransferUnits = useMemo(() => {
    if (!booking || !effectiveTransferDate || !booking.checkOut) return [];
    return [...units]
      .filter((u) => {
        if (unit && u.id === unit.id) return false;
        if (booking.unitId && u.id === booking.unitId) return false;
        if (!unit && u.code.toLowerCase() === (booking.unitName || '').trim().toLowerCase()) {
          return false;
        }
        return !activeOtherBookings.some(
          (b) =>
            bookingMatchesUnit(b, u) &&
            b.checkIn < booking.checkOut &&
            b.checkOut > effectiveTransferDate,
        );
      })
      .sort((a, b) => {
        const aSameType = (a.unitType || 'serviced') === roomType ? 0 : 1;
        const bSameType = (b.unitType || 'serviced') === roomType ? 0 : 1;
        if (aSameType !== bSameType) return aSameType - bSameType;
        return compareUnitsNaturally(a, b);
      });
  }, [units, unit, booking, effectiveTransferDate, activeOtherBookings, roomType]);

  useEffect(() => {
    if (!transferOpen) return;
    const stillAvailable = availableTransferUnits.some((u) => u.id === transferUnitId);
    if (!stillAvailable) {
      setTransferUnitId(availableTransferUnits[0]?.id || '');
    }
  }, [transferOpen, availableTransferUnits, transferUnitId]);

  const extensionSummary = useMemo(() => {
    if (!booking || !extendCheckOut || extendCheckOut <= booking.checkOut) return null;
    const safeRate = Math.max(0, Number(extendRate) || 0);
    const addedCalendarNights = (() => {
      try {
        const diff = differenceInCalendarDays(
          parseISO(extendCheckOut),
          parseISO(booking.checkOut),
        );
        return Math.max(1, Number.isFinite(diff) ? diff : 1);
      } catch {
        return 1;
      }
    })();

    if (isUnfurnished) {
      const m = Math.max(0, Math.floor(extraMonths || 0));
      const d = Math.max(0, Math.floor(extraNights || 0));
      const cost = Math.round(safeRate * m + (safeRate * d) / 30);
      const labelParts: string[] = [];
      if (m > 0) labelParts.push(m === 1 ? '1 month' : `${m} months`);
      if (d > 0) labelParts.push(d === 1 ? '1 night' : `${d} nights`);
      return {
        nights: addedCalendarNights,
        total: cost,
        unitLabel: labelParts.join(', ') || `${addedCalendarNights} nights`,
        rateSuffix: '/month',
      };
    }

    const d = Math.max(1, Math.floor(extraNights || 0));
    return {
      nights: addedCalendarNights,
      total: Math.round(safeRate * d),
      unitLabel: d === 1 ? '1 night' : `${d} nights`,
      rateSuffix: '/night',
    };
  }, [booking, extendCheckOut, extendRate, isUnfurnished, extraMonths, extraNights]);

  if (!booking) {
    return (
      <ModalSheet open={false} onClose={onClose} title="Booking Summary">
        <div />
      </ModalSheet>
    );
  }

  const owed = Math.max(0, (booking.totalAmount || 0) - (booking.amountPaid || 0));
  const overpaid = Math.max(0, (booking.amountPaid || 0) - (booking.totalAmount || 0));
  const stayStatusLabel = getBookingStayLabel(booking);
  const transferFromRoom = getBookingTransferFrom(booking);
  const transferToRoom = getBookingTransferTo(booking);
  const isExtBooking = isExtensionBooking(booking);
  const bookingSaleDate = getBookingSaleDate(booking);
  const linkedExtensionBooking = booking.extendedToBookingId
    ? bookings.find(
        (b) =>
          b.id === booking.extendedToBookingId && !b.isDeleted && b.status !== 'cancelled',
      ) || null
    : null;
  const stayPricing = calculateStayPricing(
    booking.checkIn,
    booking.checkOut,
    derivedRate,
    roomType,
  );

  const openExtendPanel = () => {
    setActionError(null);
    setExtendNotice(null);
    setPayOpen(false);
    setTransferOpen(false);
    setConfirmDelete(false);
    setEditingExtendRate(false);
    setExtraMonths(isUnfurnished ? 1 : 0);
    setExtraNights(isUnfurnished ? 0 : 1);
    setExtendRate(derivedRate);
    setExtendPayment(0);
    setExtendPaymentMethod(
      booking.paymentMethod === 'credit_tab' ? 'cash' : booking.paymentMethod || 'cash',
    );
    setMoveToUnitId('');
    setExtendOpen(true);
  };

  const openTransferPanel = () => {
    setActionError(null);
    setExtendNotice(null);
    setPayOpen(false);
    setExtendOpen(false);
    setConfirmDelete(false);
    setTransferDate(transferBounds.defaultDate || booking.checkIn);
    setTransferUnitId('');
    setTransferOpen(true);
  };

  const selectedTransferUnit =
    availableTransferUnits.find((u) => u.id === transferUnitId) || null;

  const transferSplit = (() => {
    if (!isMidStayTransfer) return null;
    try {
      const stay1Nights = Math.max(
        1,
        differenceInCalendarDays(parseISO(effectiveTransferDate), parseISO(booking.checkIn)),
      );
      const stay2Nights = Math.max(
        1,
        differenceInCalendarDays(parseISO(booking.checkOut), parseISO(effectiveTransferDate)),
      );
      const totalNights = stay1Nights + stay2Nights;
      const origTotal = Math.max(0, Math.round(booking.totalAmount || 0));
      const origPaid = Math.max(0, Math.round(booking.amountPaid || 0));
      const stay1Total = Math.round((origTotal * stay1Nights) / totalNights);
      const stay2Total = Math.max(0, origTotal - stay1Total);
      // Apply payments chronologically so earlier room settles first and remaining balance/credit sits on the active room
      const stay1Paid = Math.min(origPaid, stay1Total);
      const stay2Paid = Math.max(0, origPaid - stay1Paid);
      return { stay1Nights, stay2Nights, stay1Total, stay2Total, stay1Paid, stay2Paid };
    } catch {
      return null;
    }
  })();

  const handleSaveTransfer = async () => {
    if (!canManage || !selectedTransferUnit || savingTransfer || !activePropertyId) return;
    setActionError(null);

    const conflict = activeOtherBookings.find(
      (b) =>
        bookingMatchesUnit(b, selectedTransferUnit) &&
        b.checkIn < booking.checkOut &&
        b.checkOut > effectiveTransferDate,
    );
    if (conflict) {
      setActionError(
        `${formatUnitDisplayLabel(selectedTransferUnit)} is already booked by ${conflict.guestName} (${formatShortDate(conflict.checkIn)} – ${formatShortDate(conflict.checkOut)}).`,
      );
      return;
    }

    const fromRoom = booking.unitName;
    const baseMethod: BookingPaymentMethod =
      booking.paymentMethod === 'credit_tab' ? 'cash' : booking.paymentMethod || 'cash';
    setSavingTransfer(true);
    try {
      if (isMidStayTransfer && transferSplit) {
        const createdRef = await createBooking(activePropertyId, {
          unitId: selectedTransferUnit.id,
          unitName: selectedTransferUnit.code,
          customerId: booking.customerId || '',
          guestName: booking.guestName,
          guestEmail: booking.guestEmail || '',
          guestPhone: booking.guestPhone || '',
          checkIn: effectiveTransferDate,
          checkOut: booking.checkOut,
          nights: transferSplit.stay2Nights,
          guestCount: Math.max(1, Number(booking.guestCount) || 1),
          totalAmount: transferSplit.stay2Total,
          amountPaid: transferSplit.stay2Paid,
          paymentMethod: transferSplit.stay2Paid > 0 ? baseMethod : 'credit_tab',
          paymentStatus: derivePaymentStatus(
            transferSplit.stay2Total,
            transferSplit.stay2Paid,
          ),
          status: 'confirmed',
          loggedBy: staffDisplayName || 'Staff',
          notes: booking.notes
            ? `Transferred from ${fromRoom} · ${booking.notes}`
            : `Transferred from ${fromRoom}`,
          transferredFromUnitName: fromRoom,
          transferredFromBookingId: booking.id,
        });

        await updateBooking(
          activePropertyId,
          booking.id,
          {
            checkOut: effectiveTransferDate,
            nights: transferSplit.stay1Nights,
            totalAmount: transferSplit.stay1Total,
            amountPaid: transferSplit.stay1Paid,
            paymentMethod: transferSplit.stay1Paid > 0 ? baseMethod : 'credit_tab',
            paymentStatus: derivePaymentStatus(
              transferSplit.stay1Total,
              transferSplit.stay1Paid,
            ),
            transferredToUnitName: selectedTransferUnit.code,
            transferredToBookingId: createdRef?.id || null,
          },
          {
            editedBy: staffDisplayName || 'Staff',
            summary: `Transferred to ${selectedTransferUnit.code} from ${formatShortDate(effectiveTransferDate)} (${formatShortDate(booking.checkOut)} -> ${formatShortDate(effectiveTransferDate)})`,
            linkedCreatedId: createdRef?.id,
          },
        );

        setTransferOpen(false);
        setExtendNotice(
          `Transferred to ${selectedTransferUnit.code} from ${formatShortDate(effectiveTransferDate)} (${formatShortDate(effectiveTransferDate)} – ${formatShortDate(booking.checkOut)}).`,
        );
      } else {
        await updateBooking(
          activePropertyId,
          booking.id,
          {
            unitId: selectedTransferUnit.id,
            unitName: selectedTransferUnit.code,
          },
          {
            editedBy: staffDisplayName || 'Staff',
            summary: `Transferred unit: ${fromRoom} -> ${selectedTransferUnit.code}`,
          },
        );
        setTransferOpen(false);
        setExtendNotice(`Transferred from ${fromRoom} to ${selectedTransferUnit.code}.`);
      }
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setSavingTransfer(false);
    }
  };

  const isMoveExtension = Boolean(sameRoomConflict && targetMoveUnit);
  const extraCost = extensionSummary?.total || 0;
  const paidNowSafe = Math.max(0, extendPayment || 0);
  const amountDueBeforePay = Math.max(0, extraCost);
  const remainingAfterPay = Math.max(0, extraCost - paidNowSafe);
  const overpaidAfterPay = Math.max(0, paidNowSafe - extraCost);

  const isExtendBlocked =
    !extendCheckOut ||
    extendCheckOut <= booking.checkOut ||
    (Boolean(sameRoomConflict) && !targetMoveUnit);

  const handleSaveExtend = async () => {
    if (!canManage || isExtendBlocked || savingExtend || !extensionSummary || !activePropertyId) return;
    setActionError(null);

    setSavingExtend(true);
    try {
      const paidNow = Math.max(0, Math.round(extendPayment || 0));
      const todayIso = format(new Date(), 'yyyy-MM-dd');
      const moveUnit = sameRoomConflict && targetMoveUnit ? targetMoveUnit : null;
      const destUnitId = moveUnit ? moveUnit.id : booking.unitId;
      const destUnitName = moveUnit ? moveUnit.code : booking.unitName;
      const nextMethod: BookingPaymentMethod =
        paidNow > 0 ? extendPaymentMethod : 'credit_tab';

      const createdRef = await createBooking(activePropertyId, {
        unitId: destUnitId,
        unitName: destUnitName,
        customerId: booking.customerId || '',
        guestName: booking.guestName,
        guestEmail: booking.guestEmail || '',
        guestPhone: booking.guestPhone || '',
        checkIn: booking.checkOut,
        checkOut: extendCheckOut,
        nights: Math.max(1, extensionSummary.nights),
        guestCount: Math.max(1, Number(booking.guestCount) || 1),
        totalAmount: extraCost,
        amountPaid: paidNow,
        paymentMethod: nextMethod,
        paymentStatus: derivePaymentStatus(extraCost, paidNow),
        status: 'confirmed',
        loggedBy: staffDisplayName || 'Staff',
        notes: moveUnit
          ? `Extended from ${booking.unitName}`
          : `Extended stay (${formatShortDate(booking.checkIn)} – ${formatShortDate(booking.checkOut)})`,
        saleDate: todayIso,
        extendedFromBookingId: booking.id,
        ...(moveUnit
          ? {
              transferredFromUnitName: booking.unitName,
              transferredFromBookingId: booking.id,
            }
          : {}),
      });

      await updateBooking(
        activePropertyId,
        booking.id,
        {
          extendedToBookingId: createdRef?.id || null,
          ...(moveUnit
            ? {
                transferredToUnitName: moveUnit.code,
                transferredToBookingId: createdRef?.id || null,
              }
            : {}),
        },
        {
          editedBy: staffDisplayName || 'Staff',
          summary: moveUnit
            ? `Extended & transferred to ${moveUnit.code} (${formatShortDate(booking.checkOut)} – ${formatShortDate(extendCheckOut)}, +${extensionSummary.unitLabel}, ${formatCurrency(extraCost)})`
            : `Extended stay: ${formatShortDate(booking.checkOut)} – ${formatShortDate(extendCheckOut)} (+${extensionSummary.unitLabel}, ${formatCurrency(extraCost)})`,
          linkedCreatedId: createdRef?.id,
        },
      );

      setExtendOpen(false);
      setExtendNotice(
        moveUnit
          ? `Continuation booked in ${moveUnit.code} (${formatShortDate(booking.checkOut)} – ${formatShortDate(extendCheckOut)}).`
          : `Stay extended to ${formatFullDate(extendCheckOut)} (+${extensionSummary.unitLabel}). Sale recorded for today.`,
      );
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setSavingExtend(false);
    }
  };

  const handleSavePayment = async () => {
    if (!canManage || payAmount <= 0 || !activePropertyId) return;
    setActionError(null);
    setSavingPay(true);
    try {
      const nextPaid = (booking.amountPaid || 0) + payAmount;
      await updateBooking(activePropertyId, booking.id, {
        amountPaid: nextPaid,
        paymentStatus: derivePaymentStatus(booking.totalAmount || 0, nextPaid),
        paymentMethod:
          booking.paymentMethod === 'credit_tab' ? 'cash' : booking.paymentMethod,
      });
      setPayOpen(false);
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setSavingPay(false);
    }
  };

  const handleDelete = async () => {
    if (!canManage || !activePropertyId) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setActionError(null);
    setDeleting(true);
    try {
      await softDeleteRecord(activePropertyId, 'bookings', booking.id, staffDisplayName || 'Staff');
      setConfirmDelete(false);
      onClose();
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const handleClearDuplicate = async () => {
    if (!canClear || !duplicateInfo || !activePropertyId) return;
    setActionError(null);
    setClearingFlag(true);
    try {
      await clearDuplicateFlag(
        activePropertyId,
        'bookings',
        [booking.id, ...duplicateInfo.siblingIds],
        staffDisplayName || 'Admin',
      );
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setClearingFlag(false);
    }
  };

  const handleClearEdit = async () => {
    if (!canClear || !activePropertyId) return;
    setActionError(null);
    setConfirmRevertEdit(false);
    setClearingFlag(true);
    try {
      await clearEditFlag(activePropertyId, 'bookings', booking.id, staffDisplayName || 'Admin');
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setClearingFlag(false);
    }
  };

  const handleRevertEdit = async () => {
    if (!canClear || !booking.previousSnapshot || !activePropertyId) return;
    if (!confirmRevertEdit) {
      setConfirmRevertEdit(true);
      return;
    }
    setActionError(null);
    setClearingFlag(true);
    try {
      await revertEditedRecord(activePropertyId, 'bookings', booking.id, staffDisplayName || 'Admin');
      setConfirmRevertEdit(false);
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
      setConfirmRevertEdit(false);
    } finally {
      setClearingFlag(false);
    }
  };

  return (
    <ModalSheet
      open={Boolean(booking)}
      onClose={() => {
        setPayOpen(false);
        setExtendOpen(false);
        setTransferOpen(false);
        setEditingExtendRate(false);
        setExtendNotice(null);
        setConfirmDelete(false);
        setConfirmRevertEdit(false);
        setActionError(null);
        onClose();
      }}
      title={`Room ${booking.unitName} · ${booking.guestName}`}
    >
      <div className="space-y-4">
        {actionError && (
          <div className="p-3 text-xs sm:text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {actionError}
          </div>
        )}

        {extendNotice && (
          <div className="p-3 text-xs sm:text-sm font-medium text-[#0E5A45] bg-[#0E5A45]/10 border border-[#0E5A45]/25 rounded-lg flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{extendNotice}</span>
          </div>
        )}

        {duplicateInfo && (
          <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span className="inline-flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{duplicateInfo.reason || 'Flagged as a possible double entry.'}</span>
            </span>
            {canClear && (
              <button
                type="button"
                disabled={clearingFlag}
                onClick={handleClearDuplicate}
                className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#0E5A45] bg-white border border-slate-200 hover:border-[#0E5A45] rounded-lg shrink-0 disabled:opacity-50"
              >
                <Check className="w-3 h-3" />
                Clear Flag
              </button>
            )}
          </div>
        )}

        {booking.editFlag && (
          <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
            <div className="min-w-0">
              <p className="font-semibold text-[#111827]">
                Edited by {booking.lastEditedBy || 'Staff'}
                {booking.lastEditedAt ? ` · ${formatTimestamp(booking.lastEditedAt)}` : ''}
              </p>
              {booking.lastEditSummary && (
                <p className="text-slate-600 mt-0.5 break-words">{booking.lastEditSummary}</p>
              )}
            </div>
            {canClear && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={clearingFlag}
                  onClick={handleClearEdit}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-white bg-[#0E5A45] hover:bg-[#094434] rounded-lg shrink-0 disabled:opacity-50"
                >
                  <Check className="w-3 h-3" />
                  Approve
                </button>
                {booking.previousSnapshot && (
                  <button
                    type="button"
                    disabled={clearingFlag}
                    onClick={handleRevertEdit}
                    className={`inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold rounded-lg border shrink-0 disabled:opacity-50 ${
                      confirmRevertEdit
                        ? 'bg-amber-700 text-white border-amber-700'
                        : 'text-amber-800 bg-white border-slate-200 hover:border-amber-700'
                    }`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    {confirmRevertEdit ? 'Tap to Restore' : 'Restore'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Unified Total & Payment Summary */}
        <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden text-sm">
          <div className="px-4 py-3 flex items-baseline justify-between gap-3">
            <span className="text-xs font-medium text-slate-500">Total Sale</span>
            <span className="tabular-nums text-lg font-bold text-[#111827] shrink-0 whitespace-nowrap">
              {formatCurrency(booking.totalAmount)}
            </span>
          </div>
          {owed > 0 ? (
            <>
              <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500">Paid</span>
                <span className="tabular-nums font-bold text-[#0E5A45] shrink-0 whitespace-nowrap">
                  {formatCurrency(booking.amountPaid)}
                </span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between gap-3 bg-amber-50/40">
                <span className="text-xs font-medium text-amber-800">Unpaid</span>
                <span className="tabular-nums font-bold text-amber-800 shrink-0 whitespace-nowrap">
                  {formatCurrency(owed)}
                </span>
              </div>
            </>
          ) : overpaid > 0 ? (
            <>
              <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500">Paid</span>
                <span className="tabular-nums font-bold text-[#0E5A45] shrink-0 whitespace-nowrap">
                  {formatCurrency(booking.amountPaid)}
                </span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between gap-3 bg-amber-50/40">
                <span className="text-xs font-medium text-amber-800">Overpaid</span>
                <span className="tabular-nums font-bold text-amber-800 shrink-0 whitespace-nowrap">
                  +{formatCurrency(overpaid)}
                </span>
              </div>
            </>
          ) : (
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">Payment</span>
              <span className="font-semibold text-[#0E5A45]">Paid</span>
            </div>
          )}
        </div>

        {/* Inline Transfer Room Flow */}
        {canManage && transferOpen && (
          <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#111827]">Transfer Room</p>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Current: Room {booking.unitName} · {formatShortDate(booking.checkIn)} –{' '}
                  {formatShortDate(booking.checkOut)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTransferOpen(false);
                  setActionError(null);
                }}
                className="text-xs font-semibold text-slate-500 hover:text-[#111827] shrink-0"
              >
                Cancel
              </button>
            </div>

            {transferBounds.canSplit && (
              <div className="space-y-1.5">
                <label
                  htmlFor="transfer-from-date"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Transfer From
                </label>
                <input
                  id="transfer-from-date"
                  type="date"
                  min={transferBounds.minDate}
                  max={transferBounds.maxDate}
                  value={effectiveTransferDate}
                  onChange={(e) => {
                    setActionError(null);
                    setTransferDate(e.target.value);
                  }}
                  className="w-full max-w-full min-w-0 min-h-[42px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg text-[#111827]"
                />
              </div>
            )}

            {availableTransferUnits.length > 0 ? (
              <div className="space-y-2.5">
                <div className="space-y-1.5">
                  <label
                    htmlFor="transfer-room-select"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Move to Available Room
                  </label>
                  <select
                    id="transfer-room-select"
                    value={transferUnitId}
                    onChange={(e) => {
                      setActionError(null);
                      setTransferUnitId(e.target.value);
                    }}
                    className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg text-[#111827]"
                  >
                    {availableTransferUnits.map((u) => (
                      <option key={u.id} value={u.id}>
                        {formatUnitDisplayLabel(u)} · {getUnitTypeLabel(u.unitType)}
                      </option>
                    ))}
                  </select>
                </div>

                {isMidStayTransfer && transferSplit && selectedTransferUnit ? (
                  <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-600 tabular-nums">
                        Room {booking.unitName} ({formatShortDate(booking.checkIn)} –{' '}
                        {formatShortDate(effectiveTransferDate)})
                      </span>
                      <span className="font-semibold text-[#111827] tabular-nums shrink-0">
                        {formatCurrency(transferSplit.stay1Total)}
                      </span>
                    </div>
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-600 tabular-nums">
                        Room {selectedTransferUnit.code} ({formatShortDate(effectiveTransferDate)} –{' '}
                        {formatShortDate(booking.checkOut)})
                      </span>
                      <span className="font-semibold text-[#111827] tabular-nums shrink-0">
                        {formatCurrency(transferSplit.stay2Total)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Moves the full stay ({formatShortDate(booking.checkIn)} –{' '}
                    {formatShortDate(booking.checkOut)}). Total and payments stay the same.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                No other rooms are available for {formatShortDate(effectiveTransferDate)} –{' '}
                {formatShortDate(booking.checkOut)}.
              </p>
            )}

            {actionError && (
              <div className="p-2.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {actionError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setTransferOpen(false);
                  setActionError(null);
                }}
                className="px-3.5 min-h-[40px] text-xs font-semibold bg-white border border-slate-200 text-slate-600 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingTransfer || !selectedTransferUnit}
                onClick={handleSaveTransfer}
                className="px-4 min-h-[40px] text-xs font-semibold bg-[#0E5A45] hover:bg-[#094434] text-white rounded-lg disabled:opacity-50"
              >
                {savingTransfer
                  ? 'Transferring…'
                  : selectedTransferUnit
                    ? `Transfer to Room ${selectedTransferUnit.code}`
                    : 'Transfer'}
              </button>
            </div>
          </div>
        )}

        {/* Inline Extend Stay Flow */}
        {canManage && extendOpen && (
          <div className="border border-slate-200 rounded-xl p-4 space-y-3.5 bg-slate-50/50">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#111827]">Extend Stay</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Current departure: {formatFullDate(booking.checkOut)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setExtendOpen(false);
                  setActionError(null);
                }}
                className="text-xs font-semibold text-slate-500 hover:text-[#111827] shrink-0"
              >
                Cancel
              </button>
            </div>

            {nextSameRoomBooking && maxSameRoomFreeDays !== null && (
              <p className="text-xs text-slate-600 leading-snug">
                {maxSameRoomFreeDays === 0
                  ? `Room ${booking.unitName} is booked by ${nextSameRoomBooking.guestName} starting ${formatShortDate(nextSameRoomBooking.checkIn)}.`
                  : `Room ${booking.unitName} is free until ${formatShortDate(nextSameRoomBooking.checkIn)} (up to +${maxSameRoomFreeDays} ${maxSameRoomFreeDays === 1 ? 'night' : 'nights'}).`}
              </p>
            )}

            {/* Direct Number Input / Stepper for Extra Nights (and Months for Unfurnished) */}
            {isUnfurnished ? (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Extra Months
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Decrease months"
                      onClick={() => {
                        setActionError(null);
                        setExtraMonths((v) => Math.max(0, v - 1));
                      }}
                      className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      inputMode="numeric"
                      value={extraMonths}
                      onChange={(e) => {
                        setActionError(null);
                        const n = Math.max(0, Math.min(60, parseInt(e.target.value || '0', 10) || 0));
                        setExtraMonths(n);
                      }}
                      className="w-full min-w-0 h-10 px-2 text-center text-sm font-semibold tabular-nums bg-white border border-slate-200 rounded-lg"
                    />
                    <button
                      type="button"
                      aria-label="Increase months"
                      onClick={() => {
                        setActionError(null);
                        setExtraMonths((v) => Math.min(60, v + 1));
                      }}
                      className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Extra Nights
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Decrease extra nights"
                      onClick={() => {
                        setActionError(null);
                        setExtraNights((v) => Math.max(0, v - 1));
                      }}
                      className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      inputMode="numeric"
                      value={extraNights}
                      onChange={(e) => {
                        setActionError(null);
                        const n = Math.max(0, Math.min(365, parseInt(e.target.value || '0', 10) || 0));
                        setExtraNights(n);
                      }}
                      className="w-full min-w-0 h-10 px-2 text-center text-sm font-semibold tabular-nums bg-white border border-slate-200 rounded-lg"
                    />
                    <button
                      type="button"
                      aria-label="Increase extra nights"
                      onClick={() => {
                        setActionError(null);
                        setExtraNights((v) => Math.min(365, v + 1));
                      }}
                      className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-3 py-2">
                <label
                  htmlFor="extend-extra-nights"
                  className="text-xs font-semibold text-slate-700"
                >
                  Extra Nights
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Decrease nights"
                    onClick={() => {
                      setActionError(null);
                      setExtraNights((v) => Math.max(1, v - 1));
                    }}
                    className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    id="extend-extra-nights"
                    type="number"
                    min={1}
                    max={365}
                    inputMode="numeric"
                    value={extraNights}
                    onChange={(e) => {
                      setActionError(null);
                      const n = Math.max(1, Math.min(365, parseInt(e.target.value || '1', 10) || 1));
                      setExtraNights(n);
                    }}
                    className="w-16 h-9 px-2 text-center text-sm font-bold tabular-nums bg-white border border-slate-200 rounded-lg"
                  />
                  <button
                    type="button"
                    aria-label="Increase nights"
                    onClick={() => {
                      setActionError(null);
                      setExtraNights((v) => Math.min(365, v + 1));
                    }}
                    className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {extendCheckOut > booking.checkOut && (
              <p className="text-xs font-medium text-[#111827] tabular-nums">
                New departure:{' '}
                <span className="font-bold">{formatFullDate(extendCheckOut)}</span>
              </p>
            )}

            {/* Conflict Check + Available Room Move Option */}
            {sameRoomConflict && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 space-y-2.5 text-xs">
                <p className="font-medium text-red-800 leading-snug">
                  Room {booking.unitName} is booked by{' '}
                  <strong>{sameRoomConflict.guestName}</strong> (
                  {formatShortDate(sameRoomConflict.checkIn)} –{' '}
                  {formatShortDate(sameRoomConflict.checkOut)}).
                </p>

                {availableOtherUnits.length > 0 ? (
                  <div className="space-y-1.5">
                    <label className="block font-semibold text-[#111827]">
                      Move to an available room for {formatShortDate(booking.checkOut)} –{' '}
                      {formatShortDate(extendCheckOut)}
                    </label>
                    <select
                      value={moveToUnitId}
                      onChange={(e) => {
                        setMoveToUnitId(e.target.value);
                      }}
                      className="w-full max-w-full min-w-0 min-h-[40px] px-3 text-sm bg-white border border-slate-200 rounded-lg text-[#111827]"
                    >
                      {availableOtherUnits.map((u) => (
                        <option key={u.id} value={u.id}>
                          {formatUnitDisplayLabel(u)} · {getUnitTypeLabel(u.unitType)}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-600">
                      Creates a back-to-back booking for {booking.guestName} in the selected room.
                    </p>
                  </div>
                ) : (
                  <p className="text-red-700 font-medium">
                    No other rooms are available for those dates. Try fewer nights.
                  </p>
                )}
              </div>
            )}

            {/* Live Cost Breakdown (Retains Existing Rate Automatically) */}
            {extensionSummary && (
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs">
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-slate-600">
                      Rate ({formatCurrency(extendRate)}
                      {extensionSummary.rateSuffix})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingExtendRate((v) => !v)}
                    className="text-[11px] font-semibold text-[#0E5A45] hover:underline shrink-0"
                  >
                    {editingExtendRate ? 'Done' : 'Change'}
                  </button>
                </div>

                {editingExtendRate && (
                  <div className="px-3.5 py-2.5 bg-slate-50/70">
                    <UgxInput
                      value={extendRate}
                      min={0}
                      onChange={(v) => {
                        setActionError(null);
                        setExtendRate(v);
                      }}
                      placeholder={`Rate in ${activeCurrency}`}
                      ariaLabel={`Extension rate in ${activeCurrency}`}
                    />
                  </div>
                )}

                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <span className="text-slate-600">
                    {isMoveExtension && targetMoveUnit
                      ? `Extension in Room ${targetMoveUnit.code} (+${extensionSummary.unitLabel})`
                      : `Extension (+${extensionSummary.unitLabel})`}
                  </span>
                  <span className="tabular-nums font-bold text-[#111827] shrink-0 whitespace-nowrap">
                    {formatCurrency(extraCost)}
                  </span>
                </div>
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <span className="text-slate-600">Sale Recorded On</span>
                  <span className="font-semibold text-[#0E5A45] tabular-nums shrink-0">
                    Today, {format(new Date(), 'd MMM')}
                  </span>
                </div>
              </div>
            )}

            {/* Amount Paid Now — mirrors New Booking layout */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  Amount Paid Now ({activeCurrency})
                </label>
                {amountDueBeforePay > 0 && (
                  <button
                    type="button"
                    onClick={() => setExtendPayment(amountDueBeforePay)}
                    className="text-xs font-semibold text-[#0E5A45] hover:underline shrink-0"
                  >
                    Full amount
                  </button>
                )}
              </div>
              <UgxInput
                value={extendPayment}
                onChange={setExtendPayment}
                placeholder="Amount paid"
                ariaLabel={`Amount paid now in ${activeCurrency}`}
              />
              {extensionSummary && (
                <p
                  className={`text-xs font-semibold tabular-nums ${
                    overpaidAfterPay > 0 || remainingAfterPay > 0
                      ? 'text-amber-700'
                      : 'text-[#0E5A45]'
                  }`}
                >
                  {overpaidAfterPay > 0
                    ? amountDueBeforePay > 0
                      ? `Overpaid by ${formatCurrency(overpaidAfterPay)} — tap Full amount to match`
                      : `Overpaid by ${formatCurrency(overpaidAfterPay)}`
                    : remainingAfterPay === 0
                      ? 'Paid'
                      : `Unpaid: ${formatCurrency(remainingAfterPay)}`}
                </p>
              )}

              {extendPayment > 0 && (
                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  {(
                    [
                      { value: 'cash', label: 'Cash' },
                      { value: 'bank_transfer', label: 'MoMo / Bank' },
                      { value: 'credit_card', label: 'Card' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setExtendPaymentMethod(m.value)}
                      className={`min-h-[34px] px-2 text-xs font-semibold rounded-lg border ${
                        extendPaymentMethod === m.value
                          ? 'bg-[#111827] text-white border-[#111827]'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {actionError && (
              <div className="p-2.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {actionError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setExtendOpen(false);
                  setActionError(null);
                }}
                className="px-3.5 min-h-[40px] text-xs font-semibold bg-white border border-slate-200 text-slate-600 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingExtend || isExtendBlocked}
                onClick={handleSaveExtend}
                className="px-4 min-h-[40px] text-xs font-semibold bg-[#0E5A45] hover:bg-[#094434] text-white rounded-lg disabled:opacity-50"
              >
                {savingExtend
                  ? 'Saving…'
                  : sameRoomConflict && targetMoveUnit
                    ? `Move & Extend in Room ${targetMoveUnit.code}`
                    : 'Save Extension'}
              </button>
            </div>
          </div>
        )}

        {/* Unified Booking & Sale Details */}
        <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 text-sm">
          <div className="px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">Guest</span>
            <span className="font-semibold text-[#111827] text-right break-words">
              {booking.guestName}
            </span>
          </div>
          {booking.guestPhone && (
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">Phone</span>
              <a
                href={`tel:${booking.guestPhone}`}
                className="inline-flex items-center gap-1.5 font-semibold text-[#0E5A45] hover:underline tabular-nums"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>{booking.guestPhone}</span>
              </a>
            </div>
          )}
          <div className="px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">Unit</span>
            <span className="font-semibold text-[#111827] text-right">
              {unit ? formatUnitDisplayLabel(unit) : booking.unitName} · {getUnitTypeLabel(roomType)}
            </span>
          </div>
          <div className="px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">Arrival</span>
            <span className="font-medium text-[#111827] tabular-nums text-right">
              {formatFullDate(booking.checkIn)}
            </span>
          </div>
          <div className="px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">Departure</span>
            <span className="font-medium text-[#111827] tabular-nums text-right">
              {formatFullDate(booking.checkOut)}
            </span>
          </div>
          <div className="px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">Stay &amp; Rate</span>
            <span className="font-medium text-[#111827] tabular-nums text-right">
              {stayPricing.unitLabel} · {formatCurrency(derivedRate)}
              {stayPricing.rateLabel}
            </span>
          </div>
          <div className="px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">Stay</span>
            <span className="font-semibold text-[#111827]">{stayStatusLabel}</span>
          </div>
          {isExtBooking && (
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">Type</span>
              <span className="font-semibold text-[#0E5A45] text-right tabular-nums">
                Stay extension
                {bookingSaleDate !== booking.checkIn
                  ? ` · Recorded ${formatShortDate(bookingSaleDate)}`
                  : ''}
              </span>
            </div>
          )}
          {linkedExtensionBooking && !transferToRoom && (
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">Extension</span>
              <span className="font-semibold text-[#0E5A45] text-right tabular-nums">
                Extended to {formatShortDate(linkedExtensionBooking.checkOut)}
              </span>
            </div>
          )}
          {transferFromRoom && (
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">Transfer</span>
              <span className="font-semibold text-[#0E5A45] text-right">
                Transfer from Room {transferFromRoom}
              </span>
            </div>
          )}
          {transferToRoom && (
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">Transfer</span>
              <span className="font-semibold text-amber-800 text-right tabular-nums">
                Transfers to Room {transferToRoom} · {formatShortDate(booking.checkOut)}
              </span>
            </div>
          )}
          <div className="px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">Payment Method</span>
            <span className="font-medium text-[#111827]">
              {PAYMENT_METHOD_LABELS[booking.paymentMethod] || booking.paymentMethod}
            </span>
          </div>
          {booking.loggedBy && (
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">Logged By</span>
              <span className="font-medium text-[#111827]">{booking.loggedBy}</span>
            </div>
          )}
          {booking.notes && (
            <div className="px-4 py-2.5 space-y-1">
              <p className="text-xs text-slate-500">Notes</p>
              <p className="text-xs text-[#111827] leading-relaxed break-words">{booking.notes}</p>
            </div>
          )}
        </div>

        {/* Inline Payment Collector */}
        {canManage && payOpen && owed > 0 && (
          <div className="space-y-2.5 border border-slate-200 rounded-xl p-3.5">
            <label className="block text-xs font-semibold text-slate-700">
              Amount Received ({activeCurrency})
            </label>
            <UgxInput
              value={payAmount}
              onChange={setPayAmount}
              placeholder={`Amount received (${activeCurrency})`}
              ariaLabel={`Amount received in ${activeCurrency}`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayOpen(false)}
                className="px-3.5 min-h-[38px] text-xs font-semibold bg-white border border-slate-200 text-slate-600 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingPay || payAmount <= 0}
                onClick={handleSavePayment}
                className="px-4 min-h-[38px] text-xs font-semibold bg-[#0E5A45] hover:bg-[#094434] text-white rounded-lg disabled:opacity-50"
              >
                {savingPay ? 'Saving…' : 'Save Payment'}
              </button>
            </div>
          </div>
        )}

        {/* Unified Action Buttons */}
        {canManage && (
          <div className="space-y-2.5 pt-1">
            {owed > 0 && !payOpen && !extendOpen && !transferOpen && (
              <button
                type="button"
                onClick={() => {
                  setExtendOpen(false);
                  setTransferOpen(false);
                  setPayAmount(owed);
                  setPayOpen(true);
                }}
                className="w-full min-h-[44px] px-4 bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl"
              >
                Record Payment ({formatCurrency(owed)})
              </button>
            )}

            {booking.status !== 'cancelled' && !extendOpen && !transferOpen && !payOpen && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={openExtendPanel}
                  className="min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 bg-white border border-[#0E5A45] text-[#0E5A45] hover:bg-[#0E5A45]/5 text-xs sm:text-sm font-semibold rounded-xl"
                >
                  <CalendarPlus className="w-4 h-4 shrink-0" />
                  <span>Extend Stay</span>
                </button>
                <button
                  type="button"
                  onClick={openTransferPanel}
                  className="min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 bg-white border border-slate-300 text-[#111827] hover:border-[#111827] text-xs sm:text-sm font-semibold rounded-xl"
                >
                  <ArrowLeftRight className="w-4 h-4 shrink-0 text-slate-600" />
                  <span>Transfer Room</span>
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onEdit(booking)}
                className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-[#111827] hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-xl"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className={`flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-semibold rounded-xl disabled:opacity-50 ${
                  confirmDelete
                    ? 'bg-red-700 text-white'
                    : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deleting ? 'Deleting…' : confirmDelete ? 'Tap Again' : 'Delete'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalSheet>
  );
}
