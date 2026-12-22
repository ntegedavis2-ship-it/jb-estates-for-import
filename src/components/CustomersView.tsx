import React, { useMemo, useState } from 'react';
import { Phone, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  createCustomer,
  permanentlyClearRecord,
  restoreDeletedRecord,
  softDeleteRecord,
  updateCustomerAndSync,
} from '../lib/vismaService';
import {
  buildEditDiffSummary,
  canClearAudit,
  canStaff,
  Customer,
  formatFriendlySaveError,
} from '../types/visma';
import { ModalSheet } from './ModalSheet';

export function CustomersView() {
  const { staffProfile } = useAuth();
  const { activePropertyId, customers, bookings, hotTubBookings } = useVismaData();

  const canManage = canStaff(staffProfile, 'canManageCustomers');
  const canClear = canClearAudit(staffProfile);
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [busyAuditId, setBusyAuditId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    idNumber: '',
    address: '',
    preferences: '',
    vip: false,
    notes: '',
  });

  const stayCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of bookings) {
      if (!b.isDeleted && b.status !== 'cancelled' && b.customerId) {
        map.set(b.customerId, (map.get(b.customerId) || 0) + 1);
      }
    }
    return map;
  }, [bookings]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter((c) => {
        if (!q) return true;
        return (
          c.fullName.toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [customers, search]);

  const openNew = () => {
    setEditing(null);
    setConfirmDelete(false);
    setFormError(null);
    setForm({
      fullName: '',
      phone: '',
      email: '',
      idNumber: '',
      address: '',
      preferences: '',
      vip: false,
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    if (c.isDeleted) return;
    setEditing(c);
    setConfirmDelete(false);
    setFormError(null);
    setForm({
      fullName: c.fullName,
      phone: c.phone || '',
      email: c.email || '',
      idNumber: c.idNumber || '',
      address: c.address || '',
      preferences: c.preferences || '',
      vip: c.vip,
      notes: c.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim() || !activePropertyId) return;
    setSaving(true);
    try {
      const payload = {
        ...form,
        vip: false,
        fullName: form.fullName.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        idNumber: form.idNumber.trim(),
        address: form.address.trim(),
        preferences: form.preferences.trim(),
        notes: form.notes.trim(),
      };
      if (editing) {
        const diffSummary = buildEditDiffSummary([
          { label: 'Name', before: editing.fullName, after: payload.fullName },
          { label: 'Phone', before: editing.phone || '', after: payload.phone },
          { label: 'Email', before: editing.email || '', after: payload.email },
          { label: 'ID', before: editing.idNumber || '', after: payload.idNumber },
          { label: 'Notes', before: editing.notes || '', after: payload.notes },
        ]);
        await updateCustomerAndSync(activePropertyId, {
          customerId: editing.id,
          previousFullName: editing.fullName,
          updates: payload,
          bookings,
          hotTubBookings,
          auditEdit: diffSummary
            ? { editedBy: staffProfile?.displayName || 'Staff', summary: diffSummary }
            : undefined,
        });
      } else {
        await createCustomer(activePropertyId, payload);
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
        'customers',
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

  const handleRestoreCustomer = async (id: string) => {
    if (!activePropertyId) return;
    setBusyAuditId(id);
    try {
      await restoreDeletedRecord(activePropertyId, 'customers', id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  const handlePermanentClearCustomer = async (id: string) => {
    if (!activePropertyId) return;
    if (confirmClearId !== id) {
      setConfirmClearId(id);
      return;
    }
    setBusyAuditId(id);
    try {
      await permanentlyClearRecord(activePropertyId, 'customers', id);
      setConfirmClearId(null);
    } finally {
      setBusyAuditId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search guest name or phone…"
            className="w-full min-h-[40px] pl-9 pr-3 text-sm bg-white border border-slate-200 rounded-lg"
          />
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs sm:text-sm font-semibold rounded-lg shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Guest</span>
          </button>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
        {filtered.length === 0 ? (
          <p className="text-sm text-slate-500 py-14 text-center">No guests saved yet.</p>
        ) : (
          filtered.map((c) => {
            const stays = stayCounts.get(c.id) || 0;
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
                    onClick={() => openEdit(c)}
                    className="flex-1 min-w-0 text-left disabled:cursor-default"
                  >
                    <p
                      className={`text-sm font-semibold leading-snug break-words ${
                        c.isDeleted ? 'line-through text-slate-400' : 'text-[#111827]'
                      }`}
                    >
                      {c.fullName}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5 break-words">
                      {c.phone || c.email || 'No phone saved'}
                      {stays > 0 ? ` · ${stays} stays` : ''}
                    </p>
                  </button>

                  {!c.isDeleted && c.phone && (
                    <a
                      href={`tel:${c.phone}`}
                      aria-label={`Call ${c.fullName}`}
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
                          onClick={() => handleRestoreCustomer(c.id)}
                          className="inline-flex items-center gap-1 px-2.5 min-h-[30px] text-xs font-semibold text-[#111827] bg-white border border-slate-200 hover:border-slate-400 rounded-lg disabled:opacity-60"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handlePermanentClearCustomer(c.id)}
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

      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Guest' : 'Add Guest'}
      >
        {formError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {formError}
          </div>
        )}

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="Guest full name"
                  value={form.fullName}
                  onChange={(e) => setForm((p) => ({ ...p, fullName: e.target.value }))}
                  className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Phone Number
                </label>
                <input
                  type="tel"
                  placeholder="e.g. 0772 123 456"
                  value={form.phone}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  placeholder="Optional"
                  value={form.email}
                  onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                  className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  ID or Passport Number (Optional)
                </label>
                <input
                  type="text"
                  placeholder="Optional"
                  value={form.idNumber}
                  onChange={(e) => setForm((p) => ({ ...p, idNumber: e.target.value }))}
                  className="w-full min-h-[44px] px-3 text-sm tabular-nums bg-white border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  placeholder="Any helpful note"
                  value={form.notes}
                  onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                />
              </div>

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
                  {saving ? 'Saving…' : 'Save Guest'}
                </button>
              </div>
            </form>
      </ModalSheet>
    </div>
  );
}
