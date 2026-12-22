import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Check, Phone, Plus, Receipt, RotateCcw, Trash2, Wrench } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  createExpense,
  createKeyContact,
  createMaintenanceTicket,
  permanentlyClearRecord,
  restoreDeletedRecord,
  softDeleteRecord,
  updateKeyContact,
  updateMaintenanceTicket,
} from '../lib/vismaService';
import {
  buildEditDiffSummary,
  canClearAudit,
  canStaff,
  compareUnitsNaturally,
  CONTACT_TRADES,
  ContactTrade,
  ExpensePaymentStatus,
  findDuplicateExpenseMatch,
  formatCurrency,
  formatFriendlySaveError,
  KeyContact,
  MaintenancePriority,
  MaintenanceStatus,
  MaintenanceTicket,
} from '../types/visma';
import { ModalSheet } from './ModalSheet';
import { UgxInput } from './UgxInput';

type Tab = 'issues' | 'contacts';

const STATUS_LABELS: Record<MaintenanceStatus, string> = {
  open: 'Not Fixed Yet',
  in_progress: 'Being Fixed',
  waiting_parts: 'Waiting for Parts',
  resolved: 'Fixed',
};

const PRIORITY_LABELS: Record<MaintenancePriority, string> = {
  low: 'Low',
  medium: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

export function MaintenanceView() {
  const { staffProfile } = useAuth();
  const {
    activePropertyId,
    activeCurrency,
    jacuzziEnabled,
    units,
    maintenanceTickets,
    keyContacts,
    expenses,
  } = useVismaData();

  const canManage = canStaff(staffProfile, 'canManageMaintenance');
  const canExpenses = canStaff(staffProfile, 'canManageExpenses');
  const canClear = canClearAudit(staffProfile);
  const [tab, setTab] = useState<Tab>('issues');
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [busyAuditId, setBusyAuditId] = useState<string | null>(null);
  const [markingFixedId, setMarkingFixedId] = useState<string | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);

  const [ticketModal, setTicketModal] = useState(false);
  const [editingTicket, setEditingTicket] = useState<MaintenanceTicket | null>(null);
  const [confirmDeleteTicket, setConfirmDeleteTicket] = useState(false);
  const [savingTicket, setSavingTicket] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [ticketForm, setTicketForm] = useState({
    title: '',
    location: '',
    priority: 'medium' as MaintenancePriority,
    status: 'open' as MaintenanceStatus,
    assignedContact: '',
    estimatedCost: 0,
    notes: '',
  });

  // Pull Repair into Expenses modal state
  const [pullTicket, setPullTicket] = useState<MaintenanceTicket | null>(null);
  const [savingPull, setSavingPull] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);
  const [pullForm, setPullForm] = useState({
    title: '',
    amount: 0,
    date: format(new Date(), 'yyyy-MM-dd'),
    paymentStatus: 'paid' as ExpensePaymentStatus,
    vendor: '',
    notes: '',
  });

  const [contactModal, setContactModal] = useState(false);
  const [editingContact, setEditingContact] = useState<KeyContact | null>(null);
  const [confirmDeleteContact, setConfirmDeleteContact] = useState(false);
  const [savingContact, setSavingContact] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactForm, setContactForm] = useState({
    name: '',
    company: '',
    trade: 'plumbing' as ContactTrade,
    phone: '',
    email: '',
    isEmergency: false,
    notes: '',
  });

  const sortedUnits = useMemo(
    () => [...units].sort(compareUnitsNaturally),
    [units],
  );

  const sortedTickets = useMemo(() => {
    const order: Record<MaintenanceStatus, number> = {
      open: 0,
      in_progress: 1,
      waiting_parts: 2,
      resolved: 3,
    };
    return [...maintenanceTickets].sort((a, b) => {
      if (Boolean(a.isDeleted) !== Boolean(b.isDeleted)) return a.isDeleted ? 1 : -1;
      return order[a.status] - order[b.status];
    });
  }, [maintenanceTickets]);

  const sortedContacts = useMemo(
    () =>
      [...keyContacts].sort((a, b) => {
        if (a.isEmergency !== b.isEmergency) return a.isEmergency ? -1 : 1;
        return a.name.localeCompare(b.name);
      }),
    [keyContacts],
  );

  const activeContacts = useMemo(
    () => sortedContacts.filter((c) => !c.isDeleted),
    [sortedContacts],
  );

  const linkedTicketIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of expenses) {
      if (!e.isDeleted && e.maintenanceTicketId) {
        ids.add(e.maintenanceTicketId);
      }
    }
    return ids;
  }, [expenses]);

  const currentLoggedByName =
    staffProfile?.displayName?.trim() ||
    staffProfile?.username?.trim() ||
    staffProfile?.email ||
    'Staff';

  const openNewTicket = () => {
    setEditingTicket(null);
    setConfirmDeleteTicket(false);
    setTicketError(null);
    setTicketForm({
      title: '',
      location: '',
      priority: 'medium',
      status: 'open',
      assignedContact: '',
      estimatedCost: 0,
      notes: '',
    });
    setTicketModal(true);
  };

  const openEditTicket = (t: MaintenanceTicket) => {
    if (t.isDeleted) return;
    setEditingTicket(t);
    setConfirmDeleteTicket(false);
    setTicketError(null);
    setTicketForm({
      title: t.title,
      location: t.location,
      priority: t.priority,
      status: t.status,
      assignedContact: t.assignedContact || '',
      estimatedCost: t.estimatedCost || 0,
      notes: t.notes || '',
    });
    setTicketModal(true);
  };

  const handleSaveTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingTicket || !activePropertyId) return;
    if (!ticketForm.title.trim()) return;
    setTicketError(null);
    setSavingTicket(true);
    try {
      const nextTicket = {
        title: ticketForm.title.trim(),
        location: ticketForm.location.trim() || 'Property',
        priority: ticketForm.priority,
        status: ticketForm.status,
        assignedContact: ticketForm.assignedContact.trim(),
        estimatedCost: Math.max(0, ticketForm.estimatedCost || 0),
        notes: ticketForm.notes.trim(),
      };
      if (editingTicket) {
        const diffSummary = buildEditDiffSummary([
          { label: 'Title', before: editingTicket.title, after: nextTicket.title },
          { label: 'Location', before: editingTicket.location, after: nextTicket.location },
          {
            label: 'Status',
            before: STATUS_LABELS[editingTicket.status],
            after: STATUS_LABELS[nextTicket.status],
          },
          {
            label: 'Priority',
            before: PRIORITY_LABELS[editingTicket.priority],
            after: PRIORITY_LABELS[nextTicket.priority],
          },
          {
            label: 'Cost',
            before: formatCurrency(editingTicket.estimatedCost || 0),
            after: formatCurrency(nextTicket.estimatedCost),
          },
          {
            label: 'Technician',
            before: editingTicket.assignedContact || '',
            after: nextTicket.assignedContact,
          },
          { label: 'Notes', before: editingTicket.notes || '', after: nextTicket.notes },
        ]);
        await updateMaintenanceTicket(
          activePropertyId,
          editingTicket.id,
          nextTicket,
          diffSummary
            ? { editedBy: staffProfile?.displayName || 'Staff', summary: diffSummary }
            : undefined,
        );
      } else {
        await createMaintenanceTicket(activePropertyId, nextTicket);
      }
      setTicketModal(false);
    } catch (err) {
      setTicketError(formatFriendlySaveError(err));
    } finally {
      setSavingTicket(false);
    }
  };

  const handleDeleteTicket = async () => {
    if (!editingTicket || savingTicket || !activePropertyId) return;
    if (!confirmDeleteTicket) {
      setConfirmDeleteTicket(true);
      return;
    }
    setTicketError(null);
    setSavingTicket(true);
    try {
      await softDeleteRecord(
        activePropertyId,
        'maintenanceTickets',
        editingTicket.id,
        staffProfile?.displayName || 'Staff',
      );
      setConfirmDeleteTicket(false);
      setTicketModal(false);
    } catch (err) {
      setTicketError(formatFriendlySaveError(err));
      setConfirmDeleteTicket(false);
    } finally {
      setSavingTicket(false);
    }
  };

  const handleQuickMarkFixed = async (t: MaintenanceTicket) => {
    if (!canManage || !activePropertyId || t.isDeleted || t.status === 'resolved' || markingFixedId)
      return;
    setQuickError(null);
    setMarkingFixedId(t.id);
    try {
      await updateMaintenanceTicket(activePropertyId, t.id, { status: 'resolved' });
      if (editingTicket?.id === t.id) {
        setTicketModal(false);
      }
    } catch (err) {
      setQuickError(formatFriendlySaveError(err));
    } finally {
      setMarkingFixedId(null);
    }
  };

  const openPullToExpense = (t: MaintenanceTicket) => {
    setPullError(null);
    setPullTicket(t);
    const defaultTitle =
      t.location && t.location !== 'Property' ? `${t.title} (${t.location})` : t.title;
    setPullForm({
      title: defaultTitle,
      amount: t.estimatedCost || 0,
      date: format(new Date(), 'yyyy-MM-dd'),
      paymentStatus: 'paid',
      vendor: t.assignedContact || '',
      notes: t.notes || '',
    });
  };

  const handleConfirmPullToExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pullTicket || savingPull || !activePropertyId) return;
    setPullError(null);
    const title = pullForm.title.trim();
    const amount = Math.max(0, pullForm.amount || 0);
    if (!title) {
      setPullError('Please enter a description for the expense.');
      return;
    }
    if (amount <= 0) {
      setPullError(`Please enter the amount in ${activeCurrency}.`);
      return;
    }
    setSavingPull(true);
    try {
      const payload = {
        title,
        category: 'maintenance' as const,
        amount,
        date: pullForm.date,
        paymentMethod: (pullForm.paymentStatus === 'unpaid_credit'
          ? 'credit_account'
          : 'cash') as 'cash' | 'credit_account',
        paymentStatus: pullForm.paymentStatus,
        vendor: pullForm.vendor.trim(),
        repairDuration: '',
        maintenanceTicketId: pullTicket.id,
        loggedBy: currentLoggedByName,
        notes: pullForm.notes.trim(),
      };
      const dup = findDuplicateExpenseMatch(
        { title: payload.title, category: 'maintenance', amount, date: payload.date },
        expenses,
      );
      await createExpense(
        activePropertyId,
        dup ? { ...payload, duplicateFlag: true, duplicateReason: dup.reason } : payload,
      );
      if ((pullTicket.estimatedCost || 0) === 0 && amount > 0) {
        await updateMaintenanceTicket(activePropertyId, pullTicket.id, { estimatedCost: amount });
      }
      setPullTicket(null);
    } catch (err) {
      setPullError(formatFriendlySaveError(err));
    } finally {
      setSavingPull(false);
    }
  };

  const openNewContact = () => {
    setEditingContact(null);
    setConfirmDeleteContact(false);
    setContactError(null);
    setContactForm({
      name: '',
      company: '',
      trade: 'plumbing',
      phone: '',
      email: '',
      isEmergency: false,
      notes: '',
    });
    setContactModal(true);
  };

  const openEditContact = (c: KeyContact) => {
    if (c.isDeleted) return;
    setEditingContact(c);
    setConfirmDeleteContact(false);
    setContactError(null);
    setContactForm({
      name: c.name,
      company: c.company || '',
      trade: c.trade,
      phone: c.phone,
      email: c.email || '',
      isEmergency: c.isEmergency,
      notes: c.notes || '',
    });
    setContactModal(true);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingContact || !activePropertyId) return;
    if (!contactForm.name.trim() || !contactForm.phone.trim()) return;
    setContactError(null);
    setSavingContact(true);
    try {
      const payload = {
        ...contactForm,
        name: contactForm.name.trim(),
        company: contactForm.company.trim(),
        phone: contactForm.phone.trim(),
        email: contactForm.email.trim(),
        notes: contactForm.notes.trim(),
      };
      if (editingContact) {
        const diffSummary = buildEditDiffSummary([
          { label: 'Name', before: editingContact.name, after: payload.name },
          { label: 'Phone', before: editingContact.phone, after: payload.phone },
          {
            label: 'Trade',
            before: tradeLabel(editingContact.trade),
            after: tradeLabel(payload.trade),
          },
          {
            label: '24/7',
            before: editingContact.isEmergency ? 'Yes' : 'No',
            after: payload.isEmergency ? 'Yes' : 'No',
          },
        ]);
        await updateKeyContact(
          activePropertyId,
          editingContact.id,
          payload,
          diffSummary
            ? { editedBy: staffProfile?.displayName || 'Staff', summary: diffSummary }
            : undefined,
        );
      } else {
        await createKeyContact(activePropertyId, payload);
      }
      setContactModal(false);
    } catch (err) {
      setContactError(formatFriendlySaveError(err));
    } finally {
      setSavingContact(false);
    }
  };

  const handleDeleteContact = async () => {
    if (!editingContact || savingContact || !activePropertyId) return;
    if (!confirmDeleteContact) {
      setConfirmDeleteContact(true);
      return;
    }
    setContactError(null);
    setSavingContact(true);
    try {
      await softDeleteRecord(
        activePropertyId,
        'keyContacts',
        editingContact.id,
        staffProfile?.displayName || 'Staff',
      );
      setConfirmDeleteContact(false);
      setContactModal(false);
    } catch (err) {
      setContactError(formatFriendlySaveError(err));
      setConfirmDeleteContact(false);
    } finally {
      setSavingContact(false);
    }
  };

  const handleRestoreItem = async (col: 'maintenanceTickets' | 'keyContacts', id: string) => {
    if (!activePropertyId) return;
    setBusyAuditId(id);
    try {
      await restoreDeletedRecord(activePropertyId, col, id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handlePermanentClearItem = async (col: 'maintenanceTickets' | 'keyContacts', id: string) => {
    if (!activePropertyId) return;
    if (confirmClearId !== id) {
      setConfirmClearId(id);
      return;
    }
    setBusyAuditId(id);
    try {
      await permanentlyClearRecord(activePropertyId, col, id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const tradeLabel = (t: ContactTrade) =>
    CONTACT_TRADES.find((item) => item.value === t)?.label || t;

  const activeRepairsCount = sortedTickets.filter((t) => !t.isDeleted).length;
  const openRepairsCount = sortedTickets.filter(
    (t) => !t.isDeleted && t.status !== 'resolved',
  ).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex bg-white border border-slate-200 rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => setTab('issues')}
            className={`px-3.5 min-h-[34px] text-xs font-semibold rounded-md tabular-nums ${
              tab === 'issues'
                ? 'bg-[#111827] text-white'
                : 'text-slate-600 hover:text-[#111827]'
            }`}
          >
            Repairs ({activeRepairsCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('contacts')}
            className={`px-3.5 min-h-[34px] text-xs font-semibold rounded-md tabular-nums ${
              tab === 'contacts'
                ? 'bg-[#111827] text-white'
                : 'text-slate-600 hover:text-[#111827]'
            }`}
          >
            Key Contacts ({activeContacts.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canManage && tab === 'issues' && (
            <button
              type="button"
              onClick={openNewTicket}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs sm:text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>Log Repair</span>
            </button>
          )}
          {canManage && tab === 'contacts' && (
            <button
              type="button"
              onClick={openNewContact}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs sm:text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>Add Contact</span>
            </button>
          )}
        </div>
      </div>

      {tab === 'issues' && (
        <div className="space-y-2.5">
          {quickError && (
            <div className="p-3 text-xs sm:text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {quickError}
            </div>
          )}

          {activeRepairsCount > 0 && (
            <p className="text-xs text-slate-500 tabular-nums px-0.5">
              {openRepairsCount > 0
                ? `${openRepairsCount} open · ${activeRepairsCount - openRepairsCount} fixed`
                : `All ${activeRepairsCount} repairs fixed`}
            </p>
          )}

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            {sortedTickets.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <Wrench className="w-6 h-6 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-600">No repairs logged yet.</p>
                <p className="text-xs text-slate-500">
                  Log maintenance issues here and pull them into Expenses whenever a cost is paid.
                </p>
              </div>
            ) : (
              sortedTickets.map((t) => {
                const isBusy = busyAuditId === t.id;
                const isInExpenses = linkedTicketIds.has(t.id);
                return (
                  <div
                    key={t.id}
                    className={`px-4 sm:px-5 py-3.5 space-y-2 ${
                      t.isDeleted ? 'bg-red-50/35' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <button
                        type="button"
                        disabled={!canManage || Boolean(t.isDeleted)}
                        onClick={() => openEditTicket(t)}
                        className="flex-1 min-w-0 text-left disabled:cursor-default"
                      >
                        <p
                          className={`text-sm font-semibold leading-snug break-words ${
                            t.isDeleted ? 'line-through text-slate-400' : 'text-[#111827]'
                          }`}
                        >
                          {t.title}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5 break-words tabular-nums">
                          {t.location}
                          {t.assignedContact ? ` · ${t.assignedContact}` : ''}
                          {t.estimatedCost > 0 ? ` · ${formatCurrency(t.estimatedCost)}` : ''}
                        </p>
                        {t.notes && !t.isDeleted && (
                          <p className="text-xs text-slate-400 mt-0.5 break-words line-clamp-2">
                            {t.notes}
                          </p>
                        )}
                      </button>

                      {!t.isDeleted && (
                        <div className="flex flex-wrap items-center sm:flex-col sm:items-end justify-between gap-1.5 shrink-0">
                          <span
                            className={`text-xs font-semibold ${
                              t.status === 'resolved'
                                ? 'text-[#0E5A45]'
                                : t.priority === 'urgent'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {STATUS_LABELS[t.status]}
                          </span>

                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {canManage && t.status !== 'resolved' && (
                              <button
                                type="button"
                                disabled={markingFixedId === t.id}
                                onClick={() => handleQuickMarkFixed(t)}
                                className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-[11px] font-semibold bg-[#0E5A45] hover:bg-[#094434] text-white rounded-md disabled:opacity-60"
                              >
                                <Check className="w-3 h-3" />
                                <span>{markingFixedId === t.id ? 'Saving…' : 'Mark Fixed'}</span>
                              </button>
                            )}

                            {canExpenses &&
                              (isInExpenses ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E5A45]">
                                  <Check className="w-3 h-3" />
                                  <span>In Expenses</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openPullToExpense(t)}
                                  className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-[11px] font-semibold text-[#111827] bg-white border border-slate-200 hover:border-[#111827] rounded-md"
                                >
                                  <Receipt className="w-3 h-3 text-slate-500" />
                                  <span>Add to Expenses</span>
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {t.isDeleted && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-red-100/80">
                        <p className="text-xs font-medium text-red-700">
                          Deleted by {t.deletedBy || 'Staff'}
                        </p>
                        {canClear ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRestoreItem('maintenanceTickets', t.id)}
                              className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#111827] bg-white border border-slate-200 hover:border-slate-400 rounded-lg disabled:opacity-60"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Restore
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handlePermanentClearItem('maintenanceTickets', t.id)}
                              className={`inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold rounded-lg disabled:opacity-60 ${
                                confirmClearId === t.id
                                  ? 'bg-red-700 text-white'
                                  : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                              }`}
                            >
                              <Trash2 className="w-3 h-3" />
                              {confirmClearId === t.id ? 'Tap Again' : 'Clear'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">Awaiting admin clearance</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === 'contacts' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
          {sortedContacts.length === 0 ? (
            <p className="text-sm text-slate-500 py-14 text-center">
              No key contacts saved yet.
            </p>
          ) : (
            sortedContacts.map((c) => {
              const isBusy = busyAuditId === c.id;
              return (
                <div
                  key={c.id}
                  className={`px-4 sm:px-5 py-3.5 space-y-2 ${
                    c.isDeleted ? 'bg-red-50/35' : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={!canManage || Boolean(c.isDeleted)}
                      onClick={() => openEditContact(c)}
                      className="flex-1 min-w-0 text-left disabled:cursor-default"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm font-semibold leading-snug break-words ${
                            c.isDeleted ? 'line-through text-slate-400' : 'text-[#111827]'
                          }`}
                        >
                          {c.name}
                        </span>
                        {!c.isDeleted && c.isEmergency && (
                          <span className="text-xs font-semibold text-red-700 shrink-0">24/7</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 tabular-nums mt-0.5 break-words">
                        {tradeLabel(c.trade)} · {c.phone}
                      </p>
                    </button>

                    {!c.isDeleted && (
                      <a
                        href={`tel:${c.phone}`}
                        aria-label={`Call ${c.name}`}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white border border-slate-200 hover:border-slate-400 text-[#111827] text-xs font-semibold shrink-0"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Call</span>
                      </a>
                    )}
                  </div>

                  {c.isDeleted && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-red-100/80">
                      <p className="text-xs font-medium text-red-700">
                        Deleted by {c.deletedBy || 'Staff'}
                      </p>
                      {canClear ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRestoreItem('keyContacts', c.id)}
                            className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#111827] bg-white border border-slate-200 hover:border-slate-400 rounded-lg disabled:opacity-60"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handlePermanentClearItem('keyContacts', c.id)}
                            className={`inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold rounded-lg disabled:opacity-60 ${
                              confirmClearId === c.id
                                ? 'bg-red-700 text-white'
                                : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                            }`}
                          >
                            <Trash2 className="w-3 h-3" />
                            {confirmClearId === c.id ? 'Tap Again' : 'Clear'}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500">Awaiting admin clearance</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* LOG / EDIT REPAIR SHEET */}
      <ModalSheet
        open={ticketModal}
        onClose={() => setTicketModal(false)}
        title={editingTicket ? 'Edit Repair' : 'Log Repair'}
      >
        {ticketError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {ticketError}
          </div>
        )}

        {editingTicket && editingTicket.status !== 'resolved' && canManage && (
          <button
            type="button"
            disabled={markingFixedId === editingTicket.id}
            onClick={() => handleQuickMarkFixed(editingTicket)}
            className="w-full mb-4 inline-flex items-center justify-center gap-2 min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            <span>{markingFixedId === editingTicket.id ? 'Marking Fixed…' : 'Mark as Fixed'}</span>
          </button>
        )}

        <form onSubmit={handleSaveTicket} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              What Needs Fixing?
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Leaking kitchen tap, AC not cooling"
              value={ticketForm.title}
              onChange={(e) => setTicketForm((p) => ({ ...p, title: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">Unit or Area</label>
            <input
              type="text"
              required
              placeholder="e.g. A1 or Compound"
              value={ticketForm.location}
              onChange={(e) => setTicketForm((p) => ({ ...p, location: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
            <div className="flex flex-wrap gap-1.5">
              {[
                ...sortedUnits.map((u) => u.code),
                ...(jacuzziEnabled ? ['Jacuzzi'] : []),
                'Compound',
                'Common Area',
              ].map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => setTicketForm((p) => ({ ...p, location: loc }))}
                  className={`px-2.5 min-h-[30px] text-xs font-semibold rounded-md border ${
                    ticketForm.location === loc
                      ? 'bg-[#111827] text-white border-[#111827]'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  {loc}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Status</label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'open', label: 'Not Fixed Yet' },
                  { id: 'in_progress', label: 'Being Fixed' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setTicketForm((p) => ({ ...p, status: st.id }))}
                  className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold border ${
                    ticketForm.status === st.id
                      ? 'bg-[#111827] text-white border-[#111827]'
                      : 'bg-white text-[#111827] border-slate-200'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Priority</label>
            <div className="grid grid-cols-4 gap-1.5">
              {(['low', 'medium', 'high', 'urgent'] as const).map((pr) => (
                <button
                  key={pr}
                  type="button"
                  onClick={() => setTicketForm((p) => ({ ...p, priority: pr }))}
                  className={`min-h-[36px] px-2 rounded-lg text-xs font-semibold border ${
                    ticketForm.priority === pr
                      ? pr === 'urgent'
                        ? 'bg-red-700 text-white border-red-700'
                        : 'bg-[#111827] text-white border-[#111827]'
                      : 'bg-white text-[#111827] border-slate-200'
                  }`}
                >
                  {PRIORITY_LABELS[pr]}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Technician (Optional)
            </label>
            <input
              type="text"
              placeholder="Name of plumber / electrician"
              value={ticketForm.assignedContact}
              onChange={(e) => setTicketForm((p) => ({ ...p, assignedContact: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
            {activeContacts.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {activeContacts.slice(0, 6).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setTicketForm((p) => ({ ...p, assignedContact: c.name }))}
                    className={`px-2.5 min-h-[30px] text-xs font-medium rounded-md border ${
                      ticketForm.assignedContact === c.name
                        ? 'bg-[#111827] text-white border-[#111827]'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Cost ({activeCurrency}, Optional)
            </label>
            <UgxInput
              value={ticketForm.estimatedCost}
              onChange={(v) => setTicketForm((p) => ({ ...p, estimatedCost: v }))}
              placeholder="Leave blank if unknown"
              ariaLabel={`Repair cost in ${activeCurrency}`}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <input
              type="text"
              placeholder="Optional"
              value={ticketForm.notes}
              onChange={(e) => setTicketForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            {editingTicket ? (
              <button
                type="button"
                onClick={handleDeleteTicket}
                className={`inline-flex items-center gap-1.5 px-3.5 min-h-[44px] text-xs font-semibold rounded-xl ${
                  confirmDeleteTicket
                    ? 'bg-red-700 text-white'
                    : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                {confirmDeleteTicket ? 'Tap Again' : 'Delete'}
              </button>
            ) : (
              <div />
            )}

            <button
              type="submit"
              disabled={savingTicket}
              className="px-6 min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
            >
              {savingTicket ? 'Saving…' : editingTicket ? 'Save Repair' : 'Log Repair'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* PULL REPAIR INTO EXPENSES SHEET */}
      <ModalSheet
        open={Boolean(pullTicket)}
        onClose={() => setPullTicket(null)}
        title="Add Repair to Expenses"
      >
        {pullError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {pullError}
          </div>
        )}

        <form onSubmit={handleConfirmPullToExpense} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Expense Item
            </label>
            <input
              type="text"
              required
              value={pullForm.title}
              onChange={(e) => setPullForm((p) => ({ ...p, title: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Amount ({activeCurrency})
              </label>
              <UgxInput
                value={pullForm.amount}
                onChange={(v) => setPullForm((p) => ({ ...p, amount: v }))}
                required
                placeholder={activeCurrency === 'ZAR' ? 'e.g. 500' : 'e.g. 50,000'}
                ariaLabel={`Repair expense amount in ${activeCurrency}`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Date</label>
              <input
                type="date"
                required
                value={pullForm.date}
                onChange={(e) => setPullForm((p) => ({ ...p, date: e.target.value }))}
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
                onClick={() => setPullForm((p) => ({ ...p, paymentStatus: 'paid' }))}
                className={`min-h-[40px] rounded-lg text-xs font-semibold border ${
                  pullForm.paymentStatus === 'paid'
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#111827] border-slate-200'
                }`}
              >
                Paid Now
              </button>
              <button
                type="button"
                onClick={() => setPullForm((p) => ({ ...p, paymentStatus: 'unpaid_credit' }))}
                className={`min-h-[40px] rounded-lg text-xs font-semibold border ${
                  pullForm.paymentStatus === 'unpaid_credit'
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#111827] border-slate-200'
                }`}
              >
                Not Paid Yet
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Technician / Vendor (Optional)
            </label>
            <input
              type="text"
              placeholder="Optional"
              value={pullForm.vendor}
              onChange={(e) => setPullForm((p) => ({ ...p, vendor: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPullTicket(null)}
              className="px-4 min-h-[44px] bg-white border border-slate-200 text-slate-600 text-sm font-semibold rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingPull}
              className="px-6 min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
            >
              {savingPull ? 'Saving…' : 'Save Expense'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* ADD / EDIT KEY CONTACT SHEET */}
      <ModalSheet
        open={contactModal}
        onClose={() => setContactModal(false)}
        title={editingContact ? 'Edit Contact' : 'Add Key Contact'}
      >
        {contactError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {contactError}
          </div>
        )}

        <form onSubmit={handleSaveContact} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Name</label>
            <input
              type="text"
              required
              placeholder="e.g. Moses the Plumber"
              value={contactForm.name}
              onChange={(e) => setContactForm((p) => ({ ...p, name: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Phone Number
            </label>
            <input
              type="tel"
              required
              placeholder="e.g. 0772 123 456"
              value={contactForm.phone}
              onChange={(e) => setContactForm((p) => ({ ...p, phone: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              What Do They Fix?
            </label>
            <select
              value={contactForm.trade}
              onChange={(e) =>
                setContactForm((p) => ({ ...p, trade: e.target.value as ContactTrade }))
              }
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            >
              {CONTACT_TRADES.filter(
                (tr) => jacuzziEnabled || tr.value !== 'hot_tub' || contactForm.trade === 'hot_tub',
              ).map((tr) => (
                <option key={tr.value} value={tr.value}>
                  {tr.label}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-3 min-h-[42px] px-3 rounded-lg bg-white border border-slate-200 text-xs font-medium text-[#111827]">
            <input
              type="checkbox"
              checked={contactForm.isEmergency}
              onChange={(e) => setContactForm((p) => ({ ...p, isEmergency: e.target.checked }))}
              className="w-4 h-4 accent-[#111827]"
            />
            24/7 Emergency Number
          </label>

          <div className="flex items-center justify-between gap-3 pt-2">
            {editingContact ? (
              <button
                type="button"
                onClick={handleDeleteContact}
                className={`inline-flex items-center gap-1.5 px-3.5 min-h-[44px] text-xs font-semibold rounded-xl ${
                  confirmDeleteContact
                    ? 'bg-red-700 text-white'
                    : 'text-red-700 bg-white border border-red-200 hover:bg-red-50'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                {confirmDeleteContact ? 'Tap Again' : 'Delete'}
              </button>
            ) : (
              <div />
            )}

            <button
              type="submit"
              disabled={savingContact}
              className="px-6 min-h-[44px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
            >
              {savingContact ? 'Saving…' : 'Save Contact'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}
