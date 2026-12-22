import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  AuditableCollection,
  clearDuplicateFlag,
  clearEditFlag,
  DuplicateCheckCollection,
  permanentlyClearRecord,
  restoreDeletedRecord,
  revertEditedRecord,
  softDeleteRecord,
} from '../lib/vismaService';
import {
  buildBookingDuplicateMap,
  buildExpenseDuplicateMap,
  buildHotTubDuplicateMap,
  canClearAudit,
  formatCurrency,
  formatFriendlySaveError,
  formatTimestamp,
  getExpenseCategoryLabel,
} from '../types/visma';

interface FlaggedDuplicateItem {
  key: string;
  collection: DuplicateCheckCollection;
  id: string;
  siblingIds: string[];
  kind: string;
  title: string;
  subtitle: string;
  amountText: string;
  reason: string;
}

interface DeletedAuditItem {
  key: string;
  collection: AuditableCollection;
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  deletedBy: string;
  deletedAtText: string;
}

interface EditedAuditItem {
  key: string;
  collection: AuditableCollection;
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  editedBy: string;
  editedAtText: string;
  summary: string;
  hasSnapshot: boolean;
}

export function AuditReviewView() {
  const { staffProfile } = useAuth();
  const {
    activePropertyId,
    bookings,
    expenses,
    hotTubBookings,
    customers,
    maintenanceTickets,
    keyContacts,
    customExpenseCategories,
  } = useVismaData();

  const canClear = canClearAudit(staffProfile);
  const myName = staffProfile?.displayName || 'Admin';

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmClearKey, setConfirmClearKey] = useState<string | null>(null);
  const [confirmRevertKey, setConfirmRevertKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const duplicateItems = useMemo(() => {
    const items: FlaggedDuplicateItem[] = [];

    const expDupes = buildExpenseDuplicateMap(expenses);
    for (const e of expenses) {
      if (e.isDeleted) continue;
      const info = expDupes.get(e.id);
      if (!info) continue;
      items.push({
        key: `dup_exp_${e.id}`,
        collection: 'expenses',
        id: e.id,
        siblingIds: info.siblingIds,
        kind: 'Expense',
        title: e.title,
        subtitle: `${e.date} · ${getExpenseCategoryLabel(e.category, customExpenseCategories)}${e.loggedBy ? ` · ${e.loggedBy}` : ''}`,
        amountText: formatCurrency(e.amount),
        reason: info.reason,
      });
    }

    const bookingDupes = buildBookingDuplicateMap(bookings);
    for (const b of bookings) {
      if (b.isDeleted || b.status === 'cancelled') continue;
      const info = bookingDupes.get(b.id);
      if (!info) continue;
      items.push({
        key: `dup_book_${b.id}`,
        collection: 'bookings',
        id: b.id,
        siblingIds: info.siblingIds,
        kind: 'Booking',
        title: `Room ${b.unitName} · ${b.guestName}`,
        subtitle: `${b.checkIn} to ${b.checkOut}${b.loggedBy ? ` · ${b.loggedBy}` : ''}`,
        amountText: formatCurrency(b.totalAmount),
        reason: info.reason,
      });
    }

    const tubDupes = buildHotTubDuplicateMap(hotTubBookings);
    for (const h of hotTubBookings) {
      if (h.isDeleted || h.status === 'cancelled') continue;
      const info = tubDupes.get(h.id);
      if (!info) continue;
      items.push({
        key: `dup_tub_${h.id}`,
        collection: 'hotTubBookings',
        id: h.id,
        siblingIds: info.siblingIds,
        kind: 'Jacuzzi',
        title: `${h.guestName} · ${h.unitName}`,
        subtitle: `${h.date} · ${h.startTime}–${h.endTime}`,
        amountText: formatCurrency(h.fee),
        reason: info.reason,
      });
    }

    return items;
  }, [expenses, bookings, hotTubBookings, customExpenseCategories]);

  const deletedItems = useMemo(() => {
    const items: DeletedAuditItem[] = [];

    for (const b of bookings) {
      if (!b.isDeleted) continue;
      items.push({
        key: `del_book_${b.id}`,
        collection: 'bookings',
        id: b.id,
        kind: 'Booking',
        title: `Room ${b.unitName} · ${b.guestName}`,
        subtitle: `${b.checkIn} to ${b.checkOut} · ${formatCurrency(b.totalAmount)}`,
        deletedBy: b.deletedBy || 'Staff',
        deletedAtText: formatTimestamp(b.deletedAt),
      });
    }

    for (const e of expenses) {
      if (!e.isDeleted) continue;
      items.push({
        key: `del_exp_${e.id}`,
        collection: 'expenses',
        id: e.id,
        kind: 'Expense',
        title: e.title,
        subtitle: `${e.date} · ${getExpenseCategoryLabel(e.category, customExpenseCategories)} · ${formatCurrency(e.amount)}`,
        deletedBy: e.deletedBy || 'Staff',
        deletedAtText: formatTimestamp(e.deletedAt),
      });
    }

    for (const h of hotTubBookings) {
      if (!h.isDeleted) continue;
      items.push({
        key: `del_tub_${h.id}`,
        collection: 'hotTubBookings',
        id: h.id,
        kind: 'Jacuzzi',
        title: `${h.guestName} · ${h.unitName}`,
        subtitle: `${h.date} · ${h.startTime}–${h.endTime} · ${formatCurrency(h.fee)}`,
        deletedBy: h.deletedBy || 'Staff',
        deletedAtText: formatTimestamp(h.deletedAt),
      });
    }

    for (const c of customers) {
      if (!c.isDeleted) continue;
      items.push({
        key: `del_cust_${c.id}`,
        collection: 'customers',
        id: c.id,
        kind: 'Guest',
        title: c.fullName,
        subtitle: c.phone || c.email || 'Guest profile',
        deletedBy: c.deletedBy || 'Staff',
        deletedAtText: formatTimestamp(c.deletedAt),
      });
    }

    for (const t of maintenanceTickets) {
      if (!t.isDeleted) continue;
      items.push({
        key: `del_tick_${t.id}`,
        collection: 'maintenanceTickets',
        id: t.id,
        kind: 'Repair',
        title: t.title,
        subtitle: t.location,
        deletedBy: t.deletedBy || 'Staff',
        deletedAtText: formatTimestamp(t.deletedAt),
      });
    }

    for (const k of keyContacts) {
      if (!k.isDeleted) continue;
      items.push({
        key: `del_cont_${k.id}`,
        collection: 'keyContacts',
        id: k.id,
        kind: 'Contact',
        title: k.name,
        subtitle: k.phone,
        deletedBy: k.deletedBy || 'Staff',
        deletedAtText: formatTimestamp(k.deletedAt),
      });
    }

    return items;
  }, [
    bookings,
    expenses,
    hotTubBookings,
    customers,
    maintenanceTickets,
    keyContacts,
    customExpenseCategories,
  ]);

  const editedItems = useMemo(() => {
    const items: EditedAuditItem[] = [];

    for (const b of bookings) {
      if (b.isDeleted || !b.editFlag) continue;
      items.push({
        key: `edit_book_${b.id}`,
        collection: 'bookings',
        id: b.id,
        kind: 'Booking',
        title: `Room ${b.unitName} · ${b.guestName}`,
        subtitle: `${b.checkIn} to ${b.checkOut} · ${formatCurrency(b.totalAmount)}`,
        editedBy: b.lastEditedBy || 'Staff',
        editedAtText: formatTimestamp(b.lastEditedAt),
        summary: b.lastEditSummary || 'Details updated',
        hasSnapshot: Boolean(b.previousSnapshot && typeof b.previousSnapshot === 'object'),
      });
    }

    for (const e of expenses) {
      if (e.isDeleted || !e.editFlag) continue;
      items.push({
        key: `edit_exp_${e.id}`,
        collection: 'expenses',
        id: e.id,
        kind: 'Expense',
        title: e.title,
        subtitle: `${e.date} · ${getExpenseCategoryLabel(e.category, customExpenseCategories)} · ${formatCurrency(e.amount)}`,
        editedBy: e.lastEditedBy || 'Staff',
        editedAtText: formatTimestamp(e.lastEditedAt),
        summary: e.lastEditSummary || 'Details updated',
        hasSnapshot: Boolean(e.previousSnapshot && typeof e.previousSnapshot === 'object'),
      });
    }

    for (const h of hotTubBookings) {
      if (h.isDeleted || !h.editFlag) continue;
      items.push({
        key: `edit_tub_${h.id}`,
        collection: 'hotTubBookings',
        id: h.id,
        kind: 'Jacuzzi',
        title: `${h.guestName} · ${h.unitName}`,
        subtitle: `${h.date} · ${h.startTime}–${h.endTime} · ${formatCurrency(h.fee)}`,
        editedBy: h.lastEditedBy || 'Staff',
        editedAtText: formatTimestamp(h.lastEditedAt),
        summary: h.lastEditSummary || 'Details updated',
        hasSnapshot: Boolean(h.previousSnapshot && typeof h.previousSnapshot === 'object'),
      });
    }

    for (const c of customers) {
      if (c.isDeleted || !c.editFlag) continue;
      items.push({
        key: `edit_cust_${c.id}`,
        collection: 'customers',
        id: c.id,
        kind: 'Guest',
        title: c.fullName,
        subtitle: c.phone || c.email || 'Guest profile',
        editedBy: c.lastEditedBy || 'Staff',
        editedAtText: formatTimestamp(c.lastEditedAt),
        summary: c.lastEditSummary || 'Guest details updated',
        hasSnapshot: Boolean(c.previousSnapshot && typeof c.previousSnapshot === 'object'),
      });
    }

    for (const t of maintenanceTickets) {
      if (t.isDeleted || !t.editFlag) continue;
      items.push({
        key: `edit_tick_${t.id}`,
        collection: 'maintenanceTickets',
        id: t.id,
        kind: 'Repair',
        title: t.title,
        subtitle: t.location,
        editedBy: t.lastEditedBy || 'Staff',
        editedAtText: formatTimestamp(t.lastEditedAt),
        summary: t.lastEditSummary || 'Repair details updated',
        hasSnapshot: Boolean(t.previousSnapshot && typeof t.previousSnapshot === 'object'),
      });
    }

    for (const k of keyContacts) {
      if (k.isDeleted || !k.editFlag) continue;
      items.push({
        key: `edit_cont_${k.id}`,
        collection: 'keyContacts',
        id: k.id,
        kind: 'Contact',
        title: k.name,
        subtitle: k.phone,
        editedBy: k.lastEditedBy || 'Staff',
        editedAtText: formatTimestamp(k.lastEditedAt),
        summary: k.lastEditSummary || 'Contact updated',
        hasSnapshot: Boolean(k.previousSnapshot && typeof k.previousSnapshot === 'object'),
      });
    }

    return items;
  }, [
    bookings,
    expenses,
    hotTubBookings,
    customers,
    maintenanceTickets,
    keyContacts,
    customExpenseCategories,
  ]);

  const handleClearDuplicate = async (item: FlaggedDuplicateItem) => {
    if (!canClear || !activePropertyId) return;
    setActionError(null);
    setBusyKey(item.key);
    try {
      await clearDuplicateFlag(activePropertyId, item.collection, [item.id, ...item.siblingIds], myName);
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteDuplicate = async (item: FlaggedDuplicateItem) => {
    if (!activePropertyId) return;
    setActionError(null);
    setBusyKey(item.key);
    try {
      await softDeleteRecord(activePropertyId, item.collection, item.id, myName);
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearEdit = async (item: EditedAuditItem) => {
    if (!canClear || !activePropertyId) return;
    setActionError(null);
    setConfirmRevertKey(null);
    setBusyKey(item.key);
    try {
      await clearEditFlag(activePropertyId, item.collection, item.id, myName);
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevertEdit = async (item: EditedAuditItem) => {
    if (!canClear || !item.hasSnapshot || !activePropertyId) return;
    if (confirmRevertKey !== item.key) {
      setConfirmRevertKey(item.key);
      return;
    }
    setActionError(null);
    setBusyKey(item.key);
    try {
      await revertEditedRecord(activePropertyId, item.collection, item.id, myName);
      setConfirmRevertKey(null);
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestore = async (item: DeletedAuditItem) => {
    if (!canClear || !activePropertyId) return;
    setActionError(null);
    setBusyKey(item.key);
    try {
      await restoreDeletedRecord(activePropertyId, item.collection, item.id);
      setConfirmClearKey(null);
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handlePermanentClear = async (item: DeletedAuditItem) => {
    if (!canClear || !activePropertyId) return;
    if (confirmClearKey !== item.key) {
      setConfirmClearKey(item.key);
      return;
    }
    setActionError(null);
    setBusyKey(item.key);
    try {
      await permanentlyClearRecord(activePropertyId, item.collection, item.id);
      setConfirmClearKey(null);
    } catch (err) {
      setActionError(formatFriendlySaveError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const totalPending = editedItems.length + duplicateItems.length + deletedItems.length;

  return (
    <div className="space-y-5">
      {actionError && (
        <div className="p-3 text-xs sm:text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-xl">
          {actionError}
        </div>
      )}


      {totalPending === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-12 text-center space-y-1.5">
          <p className="text-sm font-semibold text-[#111827]">All clear</p>
          <p className="text-xs text-slate-500">
            No flagged edits, double entries, or pending deletions to review.
          </p>
        </div>
      ) : (
        <>
          {/* Flagged Edits */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-slate-700 shrink-0" />
                <h2 className="text-sm sm:text-base font-bold text-[#111827]">
                  Edited Items ({editedItems.length})
                </h2>
              </div>
            </div>

            {editedItems.length === 0 ? (
              <p className="text-xs text-slate-500 px-4 py-6 text-center">
                No edits waiting for review.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {editedItems.map((item) => {
                  const isBusy = busyKey === item.key;
                  const confirmingRevert = confirmRevertKey === item.key;
                  return (
                    <div
                      key={item.key}
                      className="px-4 sm:px-5 py-3.5 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                            {item.kind}
                          </span>
                          <span className="text-sm font-semibold text-[#111827] break-words">
                            {item.title}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 break-words">{item.subtitle}</p>
                        <p className="text-xs font-medium text-[#111827] break-words">
                          {item.summary}
                        </p>
                        <p className="text-xs text-slate-500">
                          Edited by {item.editedBy}
                          {item.editedAtText !== '—' ? ` · ${item.editedAtText}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canClear ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleClearEdit(item)}
                              className="inline-flex items-center gap-1 px-3 min-h-[34px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                            {item.hasSnapshot && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRevertEdit(item)}
                                className={`inline-flex items-center gap-1 px-3 min-h-[34px] text-xs font-semibold rounded-lg border disabled:opacity-50 ${
                                  confirmingRevert
                                    ? 'bg-amber-700 text-white border-amber-700'
                                    : 'bg-white border-slate-200 hover:border-amber-700 text-amber-800'
                                }`}
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>{confirmingRevert ? 'Tap to Restore' : 'Restore'}</span>
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-xs font-medium text-slate-500">
                            Awaiting admin clearance
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Flagged Double Entries */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <h2 className="text-sm sm:text-base font-bold text-[#111827]">
                  Flagged Double Entries ({duplicateItems.length})
                </h2>
              </div>
            </div>

            {duplicateItems.length === 0 ? (
              <p className="text-xs text-slate-500 px-4 py-6 text-center">
                No double entries flagged.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {duplicateItems.map((item) => {
                  const isBusy = busyKey === item.key;
                  return (
                    <div
                      key={item.key}
                      className="px-4 sm:px-5 py-3.5 bg-amber-50/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                            {item.kind}
                          </span>
                          <span className="text-sm font-semibold text-[#111827] break-words">
                            {item.title}
                          </span>
                          <span className="text-xs font-bold tabular-nums text-[#111827]">
                            {item.amountText}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 break-words">{item.subtitle}</p>
                        <p className="text-xs font-medium text-amber-800 break-words">
                          Double entry: {item.reason}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canClear ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleClearDuplicate(item)}
                              className="inline-flex items-center gap-1 px-3 min-h-[34px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Clear Flag</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteDuplicate(item)}
                              className="inline-flex items-center gap-1 px-3 min-h-[34px] bg-white border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold rounded-lg disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </>
                        ) : (
                          <span className="text-xs font-medium text-amber-800">
                            Awaiting admin clearance
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Deleted Items Pending Clearance */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-red-600 shrink-0" />
                <h2 className="text-sm sm:text-base font-bold text-[#111827]">
                  Deleted Items ({deletedItems.length})
                </h2>
              </div>
            </div>

            {deletedItems.length === 0 ? (
              <p className="text-xs text-slate-500 px-4 py-6 text-center">
                No deleted items waiting to be cleared.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {deletedItems.map((item) => {
                  const isBusy = busyKey === item.key;
                  const confirming = confirmClearKey === item.key;
                  return (
                    <div
                      key={item.key}
                      className="px-4 sm:px-5 py-3.5 bg-red-50/25 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-red-700">
                            {item.kind}
                          </span>
                          <span className="text-sm font-semibold text-slate-500 line-through break-words">
                            {item.title}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 break-words">{item.subtitle}</p>
                        <p className="text-xs font-medium text-red-700">
                          Deleted by {item.deletedBy}
                          {item.deletedAtText !== '—' ? ` · ${item.deletedAtText}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canClear ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRestore(item)}
                              className="inline-flex items-center gap-1 px-3 min-h-[34px] bg-white border border-slate-200 hover:border-[#111827] text-[#111827] text-xs font-semibold rounded-lg disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Restore</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handlePermanentClear(item)}
                              className={`inline-flex items-center gap-1 px-3 min-h-[34px] text-xs font-semibold rounded-lg border disabled:opacity-50 ${
                                confirming
                                  ? 'bg-red-700 text-white border-red-700'
                                  : 'bg-white border-red-200 hover:bg-red-50 text-red-700'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{confirming ? 'Tap to Clear' : 'Clear Permanently'}</span>
                            </button>
                          </>
                        ) : (
                          <span className="text-xs font-medium text-red-700">
                            Awaiting admin clearance
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
