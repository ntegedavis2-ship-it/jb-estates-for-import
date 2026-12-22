import React, { useEffect, useMemo, useState } from 'react';
import { endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import { AlertTriangle, Check, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  clearDuplicateFlag,
  clearEditFlag,
  createHotTubBooking,
  permanentlyClearRecord,
  restoreDeletedRecord,
  revertEditedRecord,
  softDeleteRecord,
  updateHotTubBooking,
} from '../lib/vismaService';
import {
  buildEditDiffSummary,
  buildHotTubDuplicateMap,
  canClearAudit,
  canStaff,
  canViewMoreDurations,
  compareUnitsNaturally,
  findDuplicateHotTubMatch,
  formatCurrency,
  formatDateGroupHeader,
  formatFriendlySaveError,
  formatTimestamp,
  formatUnitDisplayLabel,
  getWeekBoundsIso,
  HotTubBooking,
  HotTubPaymentStatus,
  HotTubStatus,
} from '../types/visma';
import { ModalSheet } from './ModalSheet';
import { UgxInput } from './UgxInput';

type FilterTab = 'today' | 'this_week' | 'this_month' | 'upcoming' | 'all';

interface HotTubViewProps {
  openAddOnMount?: boolean;
  onQuickIntentHandled?: () => void;
}

export function HotTubView({ openAddOnMount, onQuickIntentHandled }: HotTubViewProps) {
  const { staffProfile } = useAuth();
  const { activePropertyId, activeCurrency, hotTubBookings, units, bookings } = useVismaData();

  const canSeeMoreDurations = canViewMoreDurations(staffProfile);
  const canClear = canClearAudit(staffProfile);
  const canManage = canStaff(staffProfile, 'canManageHotTub');
  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const weekBounds = useMemo(() => getWeekBoundsIso(new Date()), []);
  const monthStartIso = format(startOfMonth(new Date()), 'yyyy-MM-dd');
  const monthEndIso = format(endOfMonth(new Date()), 'yyyy-MM-dd');

  const [filter, setFilter] = useState<FilterTab>(canSeeMoreDurations ? 'this_month' : 'today');
  const effectiveFilter: FilterTab = canSeeMoreDurations
    ? filter
    : filter === 'today' || filter === 'this_week'
      ? filter
      : 'today';

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<HotTubBooking | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [busyAuditId, setBusyAuditId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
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

  const sortedUnits = useMemo(
    () => [...units].sort(compareUnitsNaturally),
    [units],
  );

  const hotTubDuplicateMap = useMemo(
    () => buildHotTubDuplicateMap(hotTubBookings),
    [hotTubBookings],
  );

  const selectedSlot = useMemo(
    () => (selectedId ? hotTubBookings.find((h) => h.id === selectedId) || null : null),
    [selectedId, hotTubBookings],
  );

  const findGuestForRoomOnDate = (unitId: string, date: string): string => {
    if (!unitId || !date) return '';
    const match = bookings.find(
      (b) =>
        !b.isDeleted &&
        b.status !== 'cancelled' &&
        b.unitId === unitId &&
        b.checkIn <= date &&
        b.checkOut > date,
    );
    return match ? match.guestName : '';
  };

  const matchedGuestForForm = useMemo(
    () => findGuestForRoomOnDate(form.unitId, form.date),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form.unitId, form.date, bookings],
  );

  const openNew = () => {
    setEditing(null);
    setConfirmDelete(false);
    setFormError(null);
    setForm({
      date: todayIso,
      startTime: '18:00',
      endTime: '19:30',
      unitId: '',
      unitName: '',
      guestName: '',
      guestCount: '2',
      fee: 0,
      paymentStatus: 'paid',
      status: 'booked',
      sanitized: false,
      notes: '',
    });
    setModalOpen(true);
  };

  useEffect(() => {
    if (openAddOnMount && canManage) {
      openNew();
      onQuickIntentHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAddOnMount]);

  const filteredBookings = useMemo(() => {
    const list = hotTubBookings.filter((b) => {
      if (b.status === 'cancelled') return false;
      if (effectiveFilter === 'today') return b.date === todayIso;
      if (effectiveFilter === 'this_week') {
        return b.date >= weekBounds.start && b.date <= weekBounds.end;
      }
      if (effectiveFilter === 'upcoming') return b.date >= todayIso;
      if (effectiveFilter === 'this_month') return b.date >= monthStartIso && b.date <= monthEndIso;
      return true;
    });
    return [...list].sort((a, b) =>
      `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`),
    );
  }, [hotTubBookings, effectiveFilter, todayIso, weekBounds, monthStartIso, monthEndIso]);

  const groupedBookings = useMemo(() => {
    const groups: { date: string; items: HotTubBooking[] }[] = [];
    for (const item of filteredBookings) {
      const last = groups[groups.length - 1];
      if (last && last.date === item.date) {
        last.items.push(item);
      } else {
        groups.push({ date: item.date, items: [item] });
      }
    }
    return groups;
  }, [filteredBookings]);

  const summary = useMemo(() => {
    const active = filteredBookings.filter((h) => !h.isDeleted);
    const totalSales = active
      .filter((h) => h.paymentStatus !== 'complimentary')
      .reduce((s, h) => s + (h.fee || 0), 0);
    const collected = active
      .filter((h) => h.paymentStatus === 'paid')
      .reduce((s, h) => s + (h.fee || 0), 0);
    const owed = active
      .filter((h) => h.paymentStatus === 'pending_credit')
      .reduce((s, h) => s + (h.fee || 0), 0);
    const todayCount = hotTubBookings.filter(
      (h) => !h.isDeleted && h.status !== 'cancelled' && h.date === todayIso,
    ).length;
    return { totalSales, collected, owed, todayCount, count: active.length };
  }, [filteredBookings, hotTubBookings, todayIso]);

  const modalDuplicateMatch = useMemo(() => {
    if (editing || !modalOpen || !form.date || !form.startTime) return null;
    if (!form.guestName.trim() && (form.fee || 0) <= 0) return null;
    return findDuplicateHotTubMatch(
      {
        date: form.date,
        startTime: form.startTime,
        guestName: form.guestName.trim(),
        unitId: form.unitId,
        fee: form.fee || 0,
      },
      hotTubBookings,
    );
  }, [
    editing,
    modalOpen,
    form.date,
    form.startTime,
    form.guestName,
    form.unitId,
    form.fee,
    hotTubBookings,
  ]);

  const openSummary = (b: HotTubBooking) => {
    if (b.isDeleted) return;
    setConfirmDeleteSelected(false);
    setSelectedId(b.id);
  };

  const openEdit = (b: HotTubBooking) => {
    if (b.isDeleted) return;
    setSelectedId(null);
    setEditing(b);
    setConfirmDelete(false);
    setFormError(null);
    setForm({
      date: b.date,
      startTime: b.startTime,
      endTime: b.endTime,
      unitId: b.unitId || '',
      unitName: b.unitName,
      guestName: b.guestName,
      guestCount: String(b.guestCount || 2),
      fee: b.fee || 0,
      paymentStatus: b.paymentStatus === 'complimentary' ? 'paid' : b.paymentStatus,
      status: b.status,
      sanitized: b.sanitized,
      notes: b.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.guestName.trim()) {
      setFormError('Please enter the guest name.');
      return;
    }
    if (form.endTime <= form.startTime) {
      setFormError('End time must be after start time.');
      return;
    }
    const fee = Math.max(0, form.fee || 0);
    if (fee <= 0) {
      setFormError(`Please enter the amount in ${activeCurrency}.`);
      return;
    }

    if (!activePropertyId) {
      setFormError('Please select a property first.');
      return;
    }

    setSaving(true);
    try {
      const unit = units.find((u) => u.id === form.unitId);
      const payload = {
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        unitId: form.unitId,
        unitName: unit?.code || 'Walk-in Guest',
        guestName: form.guestName.trim(),
        guestCount: Number(form.guestCount) || 2,
        fee,
        paymentMethod: (form.paymentStatus === 'pending_credit'
          ? 'credit_tab'
          : 'cash') as HotTubBooking['paymentMethod'],
        paymentStatus: form.paymentStatus,
        status: form.status,
        sanitized: form.sanitized,
        notes: form.notes.trim(),
      };
      if (editing) {
        const diffSummary = buildEditDiffSummary([
          { label: 'Guest', before: editing.guestName, after: payload.guestName },
          { label: 'Unit', before: editing.unitName || 'Walk-in Guest', after: payload.unitName },
          { label: 'Date', before: editing.date, after: payload.date },
          {
            label: 'Time',
            before: `${editing.startTime}–${editing.endTime}`,
            after: `${payload.startTime}–${payload.endTime}`,
          },
          {
            label: 'Amount',
            before: formatCurrency(editing.fee),
            after: formatCurrency(payload.fee),
          },
          {
            label: 'Payment',
            before: editing.paymentStatus === 'paid' ? 'Paid' : 'Unpaid',
            after: payload.paymentStatus === 'paid' ? 'Paid' : 'Unpaid',
          },
          {
            label: 'Cleaned',
            before: editing.sanitized ? 'Yes' : 'No',
            after: payload.sanitized ? 'Yes' : 'No',
          },
          { label: 'Notes', before: editing.notes || '', after: payload.notes },
        ]);
        await updateHotTubBooking(activePropertyId, editing.id, payload, {
          editedBy: staffProfile?.displayName || 'Staff',
          summary: diffSummary || 'Updated jacuzzi entry',
        });
      } else {
        const dup = findDuplicateHotTubMatch(
          {
            date: payload.date,
            startTime: payload.startTime,
            guestName: payload.guestName,
            unitId: payload.unitId,
            fee: payload.fee,
          },
          hotTubBookings,
        );
        await createHotTubBooking(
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

  const handleDeleteFromEdit = async () => {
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
        'hotTubBookings',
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

  const handleDeleteFromSummary = async (b: HotTubBooking) => {
    if (!activePropertyId) return;
    if (!confirmDeleteSelected) {
      setConfirmDeleteSelected(true);
      return;
    }
    setSummaryError(null);
    try {
      await softDeleteRecord(
        activePropertyId,
        'hotTubBookings',
        b.id,
        staffProfile?.displayName || 'Staff',
      );
      setConfirmDeleteSelected(false);
      setSelectedId(null);
    } catch (err) {
      setSummaryError(formatFriendlySaveError(err));
      setConfirmDeleteSelected(false);
    }
  };

  const handleRestore = async (id: string) => {
    if (!activePropertyId) return;
    setBusyAuditId(id);
    try {
      await restoreDeletedRecord(activePropertyId, 'hotTubBookings', id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handlePermanentClear = async (id: string) => {
    if (!activePropertyId) return;
    if (confirmClearId !== id) {
      setConfirmClearId(id);
      return;
    }
    setBusyAuditId(id);
    try {
      await permanentlyClearRecord(activePropertyId, 'hotTubBookings', id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handleClearDuplicate = async (id: string, siblingIds: string[]) => {
    if (!activePropertyId) return;
    setBusyAuditId(id);
    setSummaryError(null);
    try {
      await clearDuplicateFlag(
        activePropertyId,
        'hotTubBookings',
        [id, ...siblingIds],
        staffProfile?.displayName || 'Admin',
      );
    } catch (err) {
      setSummaryError(formatFriendlySaveError(err));
    } finally {
      setBusyAuditId(null);
    }
  };

  const [confirmRevertEditId, setConfirmRevertEditId] = useState<string | null>(null);

  const handleClearEdit = async (id: string) => {
    if (!activePropertyId) return;
    setConfirmRevertEditId(null);
    setBusyAuditId(id);
    setSummaryError(null);
    try {
      await clearEditFlag(activePropertyId, 'hotTubBookings', id, staffProfile?.displayName || 'Admin');
    } catch (err) {
      setSummaryError(formatFriendlySaveError(err));
    } finally {
      setBusyAuditId(null);
    }
  };

  const handleRevertEdit = async (id: string) => {
    if (!activePropertyId) return;
    if (confirmRevertEditId !== id) {
      setConfirmRevertEditId(id);
      return;
    }
    setBusyAuditId(id);
    setSummaryError(null);
    try {
      await revertEditedRecord(
        activePropertyId,
        'hotTubBookings',
        id,
        staffProfile?.displayName || 'Admin',
      );
      setConfirmRevertEditId(null);
    } catch (err) {
      setSummaryError(formatFriendlySaveError(err));
      setConfirmRevertEditId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const toggleSanitized = async (b: HotTubBooking) => {
    if (!canManage || !activePropertyId) return;
    setSummaryError(null);
    try {
      await updateHotTubBooking(activePropertyId, b.id, { sanitized: !b.sanitized });
    } catch (err) {
      setSummaryError(formatFriendlySaveError(err));
    }
  };

  const markPaid = async (b: HotTubBooking) => {
    if (!canManage || !activePropertyId) return;
    setSummaryError(null);
    try {
      await updateHotTubBooking(activePropertyId, b.id, {
        paymentStatus: 'paid',
        paymentMethod: 'cash',
      });
    } catch (err) {
      setSummaryError(formatFriendlySaveError(err));
    }
  };

  const filterTabs: { id: FilterTab; label: string }[] = canSeeMoreDurations
    ? [
        { id: 'today', label: 'Today' },
        { id: 'this_week', label: 'Week' },
        { id: 'this_month', label: 'Month' },
        { id: 'upcoming', label: 'Upcoming' },
        { id: 'all', label: 'All' },
      ]
    : [
        { id: 'today', label: 'Today' },
        { id: 'this_week', label: 'Week' },
      ];

  const periodLabel =
    effectiveFilter === 'today'
      ? 'today'
      : effectiveFilter === 'this_week'
        ? 'this week'
        : effectiveFilter === 'this_month'
          ? 'this month'
          : effectiveFilter === 'upcoming'
            ? 'upcoming'
            : 'all time';

  return (
    <div className="space-y-4">
      {/* Filter Bar + Record Action */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          className={`grid ${
            canSeeMoreDurations ? 'grid-cols-5' : 'grid-cols-2'
          } sm:inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 w-full sm:w-fit`}
        >
          {filterTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-1.5 sm:px-3 min-h-[34px] text-[11px] sm:text-xs font-semibold rounded-md whitespace-nowrap text-center ${
                effectiveFilter === t.id
                  ? 'bg-[#111827] text-white'
                  : 'text-slate-600 hover:text-[#111827]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs sm:text-sm font-semibold rounded-lg shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Record Jacuzzi</span>
          </button>
        )}
      </div>

      {/* Summary Box (Stacked banking style, zero redundant settled values) */}
      <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
        <div className="px-4 sm:px-5 py-4 flex items-baseline justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Jacuzzi Sales ({periodLabel})
            </p>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {summary.count} {summary.count === 1 ? 'session' : 'sessions'}
              {summary.todayCount > 0 ? ` · ${summary.todayCount} today` : ''}
            </p>
          </div>
          <p className="tabular-nums text-xl font-bold text-[#111827]">
            {formatCurrency(summary.totalSales)}
          </p>
        </div>

        {summary.totalSales === 0 ? (
          <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm">
            <span className="text-slate-600">Payments</span>
            <span className="text-xs text-slate-500">No sales yet</span>
          </div>
        ) : summary.owed === 0 ? (
          <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm">
            <span className="text-slate-600">Payments</span>
            <span className="font-bold text-[#0E5A45]">All paid</span>
          </div>
        ) : (
          <>
            <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm">
              <span className="text-slate-600">Paid</span>
              <span className="tabular-nums font-bold text-[#0E5A45]">
                {formatCurrency(summary.collected)}
              </span>
            </div>

            <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm">
              <span className="text-slate-600">Unpaid</span>
              <span className="tabular-nums font-bold text-amber-700">
                {formatCurrency(summary.owed)}
              </span>
            </div>
          </>
        )}
      </section>

      {/* Date-Grouped Jacuzzi Sessions List */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {groupedBookings.length === 0 ? (
          <p className="text-sm text-slate-500 py-14 text-center">No jacuzzi entries found.</p>
        ) : (
          groupedBookings.map((group) => (
            <div key={group.date}>
              <div className="px-4 sm:px-5 py-2 bg-slate-50 border-y border-slate-100 first:border-t-0">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 tabular-nums">
                  {formatDateGroupHeader(group.date, todayIso)}
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {group.items.map((b) => {
                  const dupInfo = !b.isDeleted ? hotTubDuplicateMap.get(b.id) : undefined;
                  const isBusy = busyAuditId === b.id;
                  return (
                    <div
                      key={b.id}
                      className={`px-4 sm:px-5 py-3.5 space-y-2 ${
                        b.isDeleted
                          ? 'bg-red-50/35'
                          : dupInfo
                            ? 'bg-amber-50/35'
                            : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          disabled={Boolean(b.isDeleted)}
                          onClick={() => openSummary(b)}
                          className="flex-1 min-w-0 text-left disabled:cursor-default"
                        >
                          <p
                            className={`text-sm font-semibold leading-snug break-words ${
                              b.isDeleted ? 'line-through text-slate-400' : 'text-[#111827]'
                            }`}
                          >
                            {b.guestName} ·{' '}
                            <span className="font-normal text-slate-500">
                              {b.unitName || 'Walk-in'}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                            {b.startTime}–{b.endTime}
                            {b.sanitized ? ' · Cleaned' : ''}
                            {!b.isDeleted && b.editFlag ? ' · Edited' : ''}
                          </p>
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(b.isDeleted)}
                          onClick={() => openSummary(b)}
                          className="text-right shrink-0 disabled:cursor-default"
                        >
                          <p
                            className={`tabular-nums text-sm font-bold ${
                              b.isDeleted ? 'line-through text-slate-400' : 'text-[#111827]'
                            }`}
                          >
                            {formatCurrency(b.fee)}
                          </p>
                          {!b.isDeleted &&
                            (b.paymentStatus === 'complimentary' ? (
                              <p className="text-xs text-slate-500">Complimentary</p>
                            ) : b.paymentStatus === 'pending_credit' ? (
                              <p className="text-xs font-semibold text-amber-700">Unpaid</p>
                            ) : (
                              <p className="text-xs font-semibold text-[#0E5A45]">Paid</p>
                            ))}
                        </button>
                      </div>

                      {b.isDeleted && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-red-100/80">
                          <p className="text-xs font-medium text-red-700">
                            Deleted by {b.deletedBy || 'Staff'} · Excluded from totals
                          </p>
                          {canClear ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRestore(b.id)}
                                className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#111827] bg-white border border-slate-200 hover:border-slate-400 rounded-lg disabled:opacity-60"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Restore
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handlePermanentClear(b.id)}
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
                      )}

                      {dupInfo && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-amber-200/70">
                          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>Possible double entry · {dupInfo.reason}</span>
                          </p>
                          {canClear ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleClearDuplicate(b.id, dupInfo.siblingIds)}
                              className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#0E5A45] bg-white border border-slate-200 hover:border-[#0E5A45] rounded-lg disabled:opacity-60 shrink-0"
                            >
                              <Check className="w-3 h-3" />
                              Clear Flag
                            </button>
                          ) : (
                            <span className="text-xs text-amber-700">Awaiting admin clearance</span>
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

      {/* JACUZZI SUMMARY SHEET */}
      <ModalSheet
        open={Boolean(selectedSlot)}
        onClose={() => {
          setSelectedId(null);
          setConfirmDeleteSelected(false);
        }}
        title="Jacuzzi Session"
      >
        {selectedSlot &&
          (() => {
            const h = selectedSlot;
            const dupInfo = hotTubDuplicateMap.get(h.id);
            const isComp = h.paymentStatus === 'complimentary';
            const isUnpaid = h.paymentStatus === 'pending_credit';
            const dateFmt = (() => {
              try {
                return format(parseISO(h.date), 'EEE, d MMM yyyy');
              } catch {
                return h.date;
              }
            })();

            return (
              <div className="space-y-4">
                {summaryError && (
                  <div className="p-3 text-xs sm:text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                    {summaryError}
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
                        disabled={busyAuditId === h.id}
                        onClick={() => handleClearDuplicate(h.id, dupInfo.siblingIds)}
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
                          onClick={() => handleClearEdit(h.id)}
                          className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-white bg-[#0E5A45] hover:bg-[#094434] rounded-lg shrink-0 disabled:opacity-50"
                        >
                          <Check className="w-3 h-3" />
                          Approve
                        </button>
                        {h.previousSnapshot && (
                          <button
                            type="button"
                            disabled={busyAuditId === h.id}
                            onClick={() => handleRevertEdit(h.id)}
                            className={`inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold rounded-lg border shrink-0 disabled:opacity-50 ${
                              confirmRevertEditId === h.id
                                ? 'bg-amber-700 text-white border-amber-700'
                                : 'text-amber-800 bg-white border-slate-200 hover:border-amber-700'
                            }`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            {confirmRevertEditId === h.id ? 'Tap to Restore' : 'Restore'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 text-sm">
                  <div className="px-4 py-3 flex items-baseline justify-between gap-3">
                    <span className="text-xs text-slate-500">Session Fee</span>
                    <span className="tabular-nums text-lg font-bold text-[#111827]">
                      {formatCurrency(h.fee)}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Payment</span>
                    <span
                      className={`font-semibold ${
                        isComp
                          ? 'text-slate-600'
                          : isUnpaid
                            ? 'text-amber-700'
                            : 'text-[#0E5A45]'
                      }`}
                    >
                      {isComp ? 'Complimentary' : isUnpaid ? 'Unpaid' : 'Paid'}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Guest</span>
                    <span className="font-semibold text-[#111827] text-right break-words">
                      {h.guestName}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Room / Source</span>
                    <span className="font-medium text-[#111827] text-right">
                      {h.unitName || 'Walk-in Guest'}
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
                    <span className="text-xs text-slate-500">Cleaned After Use</span>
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

                {canManage && (
                  <div className="space-y-2.5 pt-1">
                    {isUnpaid && (
                      <button
                        type="button"
                        onClick={() => markPaid(h)}
                        className="w-full min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl"
                      >
                        Mark Paid ({formatCurrency(h.fee)})
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleSanitized(h)}
                      className="w-full min-h-[42px] bg-white border border-slate-200 hover:border-[#111827] text-[#111827] text-xs font-semibold rounded-xl"
                    >
                      {h.sanitized ? 'Mark as Not Cleaned' : 'Mark as Cleaned'}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(h)}
                        className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-[#111827] hover:bg-slate-800 text-white text-xs font-semibold rounded-xl"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFromSummary(h)}
                        className={`flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl ${
                          confirmDeleteSelected
                            ? 'bg-red-700 text-white'
                            : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{confirmDeleteSelected ? 'Tap Again' : 'Delete'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
      </ModalSheet>

      {/* RECORD / EDIT JACUZZI SHEET */}
      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Jacuzzi Entry' : 'Record Jacuzzi Sale'}
      >
        {formError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {formError}
          </div>
        )}

        {modalDuplicateMatch && (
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
              Amount ({activeCurrency})
            </label>
            <UgxInput
              value={form.fee}
              onChange={(v) => setForm((p) => ({ ...p, fee: v }))}
              required
              placeholder={activeCurrency === 'ZAR' ? 'e.g. 500' : 'e.g. 100,000'}
              ariaLabel={`Jacuzzi fee in ${activeCurrency}`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Date</label>
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  const autoGuest = findGuestForRoomOnDate(form.unitId, nextDate);
                  setForm((p) => ({
                    ...p,
                    date: nextDate,
                    guestName: form.unitId ? autoGuest : p.guestName,
                  }));
                }}
                className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Which Room?
              </label>
              <select
                value={form.unitId}
                onChange={(e) => {
                  const nextUnitId = e.target.value;
                  const u = units.find((item) => item.id === nextUnitId);
                  const autoGuest = findGuestForRoomOnDate(nextUnitId, form.date);
                  setForm((p) => ({
                    ...p,
                    unitId: nextUnitId,
                    unitName: u?.code || 'Walk-in Guest',
                    guestName: nextUnitId ? autoGuest : '',
                  }));
                }}
                className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="">Walk-in Guest (Not staying)</option>
                {sortedUnits.map((u) => {
                  const stayingName = findGuestForRoomOnDate(u.id, form.date);
                  return (
                    <option key={u.id} value={u.id}>
                      {formatUnitDisplayLabel(u)}
                      {stayingName ? ` · ${stayingName}` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-700">Guest Name</label>
              {matchedGuestForForm && form.guestName === matchedGuestForForm && (
                <span className="text-[11px] font-medium text-[#0E5A45]">
                  Auto-filled from room booking
                </span>
              )}
            </div>
            <input
              type="text"
              required
              placeholder={
                form.unitId
                  ? 'No booking found on this date — type guest name'
                  : 'Type guest name'
              }
              value={form.guestName}
              onChange={(e) => setForm((p) => ({ ...p, guestName: e.target.value }))}
              className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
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
                value={form.startTime}
                onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
                className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                End Time
              </label>
              <input
                type="time"
                required
                value={form.endTime}
                onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
                className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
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
                onClick={() => setForm((p) => ({ ...p, paymentStatus: 'paid' }))}
                className={`min-h-[40px] rounded-lg text-xs font-semibold border ${
                  form.paymentStatus === 'paid'
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#111827] border-slate-200'
                }`}
              >
                Paid
              </button>
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, paymentStatus: 'pending_credit' }))}
                className={`min-h-[40px] rounded-lg text-xs font-semibold border ${
                  form.paymentStatus === 'pending_credit'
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
              placeholder="Optional"
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <label className="flex items-center gap-3 min-h-[42px] px-3 rounded-lg bg-white border border-slate-200 text-xs font-medium text-[#111827]">
            <input
              type="checkbox"
              checked={form.sanitized}
              onChange={(e) => setForm((p) => ({ ...p, sanitized: e.target.checked }))}
              className="w-4 h-4 accent-[#111827]"
            />
            Cleaned after use
          </label>

          <div className="flex items-center justify-between gap-3 pt-2">
            {editing ? (
              <button
                type="button"
                onClick={handleDeleteFromEdit}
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
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}
