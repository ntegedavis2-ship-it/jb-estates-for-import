import React, { useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { AlertTriangle, Check, Download, FileSpreadsheet, HardDrive, Upload, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getLocalBackupStorageKey,
  useVismaData,
  VismaSnapshotPayload,
} from '../context/VismaDataContext';
import { db } from '../lib/firebase';
import { logBackupAction } from '../lib/vismaService';
import {
  formatFriendlySaveError,
  formatTimestamp,
  getExpenseCategoryLabel,
  ID_PATTERN,
  isAdminProfile,
  slugifyExpenseCategory,
} from '../types/visma';

type NoticeState = { tone: 'success' | 'error'; text: string } | null;

type RestorableCollection =
  | 'units'
  | 'bookings'
  | 'hotTubBookings'
  | 'expenses'
  | 'customers'
  | 'maintenanceTickets'
  | 'keyContacts'
  | 'expenseCategories';

interface PendingRestorePlan {
  fileName: string;
  exportedAt?: string;
  totalItems: number;
  newCount: number;
  updateCount: number;
  skippedCount: number;
  payload: Partial<VismaSnapshotPayload>;
}

const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME_24_RE = /^[0-9]{2}:[0-9]{2}$/;
const SLUG_RE = /^[a-z0-9_-]+$/;

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  // UTF-8 BOM ensures Excel opens names/symbols cleanly without mojibake
  return (
    '\uFEFF' +
    [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n')
  );
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revokeObjectURL so Safari / mobile browsers finish reading the blob
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function isSerializedTimestampObject(val: unknown): boolean {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj);
  return (
    keys.length === 2 &&
    ((typeof obj.seconds === 'number' && typeof obj.nanoseconds === 'number') ||
      (typeof obj._seconds === 'number' && typeof obj._nanoseconds === 'number'))
  );
}

function stripUnsupportedValues(raw: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    if (isSerializedTimestampObject(v)) continue;
    clean[k] = v;
  }
  return clean;
}

function sanitizeForCreate(
  colName: RestorableCollection,
  raw: Record<string, unknown>,
  uid: string,
): Record<string, unknown> | null {
  const clean = stripUnsupportedValues(raw);

  if (colName === 'units') {
    const name = String(clean.name ?? '').trim().slice(0, 80);
    const code = String(clean.code ?? '').trim().slice(0, 20);
    if (!name || !code) return null;
    const status = ['available', 'occupied', 'cleaning', 'maintenance'].includes(
      String(clean.status),
    )
      ? String(clean.status)
      : 'available';
    const unitType = clean.unitType === 'unfurnished' ? 'unfurnished' : 'serviced';
    return {
      ...clean,
      name,
      code,
      unitType,
      floor: Math.min(50, Math.max(0, Number(clean.floor ?? 1) || 0)),
      bedrooms: Math.min(10, Math.max(0, Number(clean.bedrooms ?? 1) || 0)),
      maxGuests: Math.min(20, Math.max(1, Number(clean.maxGuests ?? 2) || 1)),
      nightlyRate: Math.min(1_000_000_000, Math.max(0, Number(clean.nightlyRate ?? 0) || 0)),
      status,
      notes: typeof clean.notes === 'string' ? clean.notes.slice(0, 1000) : '',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  if (colName === 'bookings') {
    const unitId = String(clean.unitId ?? '').trim().slice(0, 128);
    const unitName = String(clean.unitName ?? '').trim().slice(0, 80);
    const guestName = String(clean.guestName ?? '').trim().slice(0, 160);
    const checkIn = String(clean.checkIn ?? '');
    const checkOut = String(clean.checkOut ?? '');
    if (
      !unitId ||
      !unitName ||
      !guestName ||
      !ISO_DATE_RE.test(checkIn) ||
      !ISO_DATE_RE.test(checkOut) ||
      checkOut <= checkIn
    ) {
      return null;
    }
    const paymentMethod = ['cash', 'credit_card', 'bank_transfer', 'credit_tab'].includes(
      String(clean.paymentMethod),
    )
      ? String(clean.paymentMethod)
      : 'cash';
    const paymentStatus = ['paid', 'partial', 'pending_credit', 'refunded'].includes(
      String(clean.paymentStatus),
    )
      ? String(clean.paymentStatus)
      : 'paid';
    const status = ['confirmed', 'checked_in', 'checked_out', 'cancelled'].includes(
      String(clean.status),
    )
      ? String(clean.status)
      : 'confirmed';
    return {
      ...clean,
      unitId,
      unitName,
      guestName,
      checkIn,
      checkOut,
      nights: Math.min(3650, Math.max(1, Number(clean.nights ?? 1) || 1)),
      totalAmount: Math.min(10_000_000_000, Math.max(0, Number(clean.totalAmount ?? 0) || 0)),
      amountPaid: Math.min(10_000_000_000, Math.max(0, Number(clean.amountPaid ?? 0) || 0)),
      paymentMethod,
      paymentStatus,
      status,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  if (colName === 'hotTubBookings') {
    const date = String(clean.date ?? '');
    const startTime = String(clean.startTime ?? '');
    const endTime = String(clean.endTime ?? '');
    const unitName = String(clean.unitName ?? '').trim().slice(0, 80);
    const guestName = String(clean.guestName ?? '').trim().slice(0, 160);
    if (
      !ISO_DATE_RE.test(date) ||
      !TIME_24_RE.test(startTime) ||
      !TIME_24_RE.test(endTime) ||
      endTime <= startTime ||
      !unitName ||
      !guestName
    ) {
      return null;
    }
    const paymentMethod = ['complimentary', 'cash', 'credit_card', 'credit_tab'].includes(
      String(clean.paymentMethod),
    )
      ? String(clean.paymentMethod)
      : 'cash';
    const paymentStatus = ['paid', 'pending_credit', 'complimentary'].includes(
      String(clean.paymentStatus),
    )
      ? String(clean.paymentStatus)
      : 'paid';
    const status = ['booked', 'in_use', 'completed', 'cancelled'].includes(String(clean.status))
      ? String(clean.status)
      : 'booked';
    return {
      ...clean,
      date,
      startTime,
      endTime,
      unitName,
      guestName,
      fee: Math.min(100_000_000, Math.max(0, Number(clean.fee ?? 0) || 0)),
      paymentMethod,
      paymentStatus,
      status,
      sanitized: Boolean(clean.sanitized),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  if (colName === 'expenses') {
    const title = String(clean.title ?? '').trim().slice(0, 200);
    const category = String(clean.category ?? 'other').trim().slice(0, 80) || 'other';
    const date = String(clean.date ?? '');
    if (!title || !ISO_DATE_RE.test(date)) return null;
    const paymentMethod = ['cash', 'credit_card', 'bank_transfer', 'credit_account'].includes(
      String(clean.paymentMethod),
    )
      ? String(clean.paymentMethod)
      : 'cash';
    const paymentStatus = ['paid', 'unpaid_credit'].includes(String(clean.paymentStatus))
      ? String(clean.paymentStatus)
      : 'paid';
    return {
      ...clean,
      title,
      category,
      amount: Math.min(10_000_000_000, Math.max(0, Number(clean.amount ?? 0) || 0)),
      date,
      paymentMethod,
      paymentStatus,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  if (colName === 'customers') {
    const fullName = String(clean.fullName ?? '').trim().slice(0, 160);
    if (!fullName) return null;
    return {
      ...clean,
      fullName,
      vip: Boolean(clean.vip),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  if (colName === 'maintenanceTickets') {
    const title = String(clean.title ?? '').trim().slice(0, 200);
    const location = String(clean.location ?? 'Property').trim().slice(0, 120) || 'Property';
    if (!title) return null;
    const priority = ['low', 'medium', 'high', 'urgent'].includes(String(clean.priority))
      ? String(clean.priority)
      : 'medium';
    const status = ['open', 'in_progress', 'waiting_parts', 'resolved'].includes(
      String(clean.status),
    )
      ? String(clean.status)
      : 'open';
    return {
      ...clean,
      title,
      location,
      priority,
      status,
      estimatedCost: Math.min(10_000_000_000, Math.max(0, Number(clean.estimatedCost ?? 0) || 0)),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  if (colName === 'keyContacts') {
    const name = String(clean.name ?? '').trim().slice(0, 160);
    const phone = String(clean.phone ?? '').trim().slice(0, 60);
    if (!name || !phone) return null;
    const trade = [
      'plumbing',
      'electrical',
      'hot_tub',
      'hvac',
      'locksmith',
      'housekeeping',
      'security',
      'general',
      'emergency',
    ].includes(String(clean.trade))
      ? String(clean.trade)
      : 'general';
    return {
      ...clean,
      name,
      phone,
      trade,
      isEmergency: Boolean(clean.isEmergency),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  if (colName === 'expenseCategories') {
    const name = String(clean.name ?? '').trim().slice(0, 80);
    const slug = String(clean.slug ?? slugifyExpenseCategory(name)).trim().slice(0, 80);
    if (!name || !slug || !SLUG_RE.test(slug)) return null;
    return {
      name,
      slug,
      createdBy: uid,
      createdAt: serverTimestamp(),
    };
  }

  return null;
}

export function BackupsView() {
  const { user, staffProfile } = useAuth();
  const {
    activePropertyId,
    activeProperty,
    activeCurrency,
    units,
    bookings,
    hotTubBookings,
    expenses,
    customExpenseCategories,
    customers,
    maintenanceTickets,
    keyContacts,
    backupLogs,
    autoLocalBackup,
    setAutoLocalBackup,
    lastLocalBackupAt,
    saveLocalStorageBackupNow,
    buildExportPayload,
  } = useVismaData();

  const propertySlug = activeProperty?.slug || activePropertyId || 'property';
  const propertyName = activeProperty?.name || 'Property';
  const localBackupKey = getLocalBackupStorageKey(activePropertyId || 'default');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestorePlan | null>(null);

  const isAdmin = isAdminProfile(staffProfile);
  const totalRecords =
    units.length +
    bookings.length +
    hotTubBookings.length +
    expenses.length +
    customExpenseCategories.length +
    customers.length +
    maintenanceTickets.length +
    keyContacts.length;

  const localBackupInfo = useMemo(() => {
    try {
      const raw = localStorage.getItem(localBackupKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<VismaSnapshotPayload>;
      const count =
        (parsed.units?.length || 0) +
        (parsed.bookings?.length || 0) +
        (parsed.hotTubBookings?.length || 0) +
        (parsed.expenses?.length || 0) +
        (parsed.customExpenseCategories?.length || 0) +
        (parsed.customers?.length || 0) +
        (parsed.maintenanceTickets?.length || 0) +
        (parsed.keyContacts?.length || 0);
      return {
        bytes: new Blob([raw]).size,
        recordCount: count,
      };
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastLocalBackupAt, localBackupKey]);

  const logBackupSafely = async (input: {
    type: 'local_json' | 'csv_export' | 'local_storage_sync' | 'json_restore';
    recordCount: number;
    notes: string;
  }) => {
    if (!activePropertyId) return;
    try {
      await logBackupAction(activePropertyId, {
        type: input.type,
        recordCount: input.recordCount,
        performedByName: staffProfile?.displayName || 'Staff',
        notes: input.notes,
      });
    } catch {
      // Non-fatal: the backup download or local save has already succeeded
    }
  };

  const handleDownloadJson = async () => {
    if (busyAction || !activePropertyId) return;
    setBusyAction('json');
    setNotice(null);
    try {
      const payload = buildExportPayload();
      const dateStamp = format(new Date(), 'yyyy-MM-dd');
      downloadFile(
        `jb-estates-${propertySlug}-backup-${dateStamp}.json`,
        JSON.stringify(payload, null, 2),
        'application/json',
      );
      await logBackupSafely({
        type: 'local_json',
        recordCount: totalRecords,
        notes: `Full backup for ${propertyName} (${totalRecords} items)`,
      });
      setNotice({
        tone: 'success',
        text: `Backup file downloaded for ${propertyName} (${totalRecords} items saved).`,
      });
    } catch (err) {
      setNotice({ tone: 'error', text: formatFriendlySaveError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPhoneCopy = () => {
    try {
      const raw = localStorage.getItem(localBackupKey);
      if (!raw) {
        setNotice({ tone: 'error', text: `No copy for ${propertyName} is saved on this device yet.` });
        return;
      }
      const dateStamp = format(new Date(), 'yyyy-MM-dd');
      downloadFile(`jb-estates-${propertySlug}-device-backup-${dateStamp}.json`, raw, 'application/json');
      setNotice({ tone: 'success', text: `Downloaded ${propertyName} backup copy from this device.` });
    } catch {
      setNotice({ tone: 'error', text: 'Could not read the saved copy on this device.' });
    }
  };

  const handleDownloadCsv = async (kind: 'bookings' | 'expenses' | 'customers') => {
    if (busyAction) return;
    setBusyAction(`csv_${kind}`);
    setNotice(null);
    try {
      const stamp = format(new Date(), 'yyyy-MM-dd');
      let count = 0;

      if (kind === 'bookings') {
        const activeBookings = bookings.filter((b) => !b.isDeleted);
        if (activeBookings.length === 0) {
          setNotice({ tone: 'error', text: 'No bookings to export yet.' });
          return;
        }
        count = activeBookings.length;
        downloadFile(
          `jb-estates-${propertySlug}-bookings-${stamp}.csv`,
          toCsv(
            activeBookings.map((b) => ({
              unit: b.unitName,
              guest: b.guestName,
              phone: b.guestPhone || '',
              checkIn: b.checkIn,
              checkOut: b.checkOut,
              nights: b.nights,
              [`total${activeCurrency}`]: b.totalAmount,
              [`paid${activeCurrency}`]: b.amountPaid,
              [`balanceDue${activeCurrency}`]: Math.max(0, (b.totalAmount || 0) - (b.amountPaid || 0)),
              loggedBy: b.loggedBy || '',
              status: b.status,
            })),
          ),
          'text/csv;charset=utf-8',
        );
      } else if (kind === 'expenses') {
        const activeExpenses = expenses.filter((e) => !e.isDeleted);
        if (activeExpenses.length === 0) {
          setNotice({ tone: 'error', text: 'No expenses to export yet.' });
          return;
        }
        count = activeExpenses.length;
        downloadFile(
          `jb-estates-${propertySlug}-expenses-${stamp}.csv`,
          toCsv(
            activeExpenses.map((e) => ({
              date: e.date,
              item: e.title,
              category: getExpenseCategoryLabel(e.category, customExpenseCategories),
              [`amount${activeCurrency}`]: e.amount,
              status: e.paymentStatus === 'unpaid_credit' ? 'Unpaid' : 'Paid',
              vendor: e.vendor || '',
              repairDuration: e.repairDuration || '',
              loggedBy: e.loggedBy || '',
            })),
          ),
          'text/csv;charset=utf-8',
        );
      } else {
        const activeCustomers = customers.filter((c) => !c.isDeleted);
        if (activeCustomers.length === 0) {
          setNotice({ tone: 'error', text: 'No guests to export yet.' });
          return;
        }
        count = activeCustomers.length;
        downloadFile(
          `jb-estates-${propertySlug}-guests-${stamp}.csv`,
          toCsv(
            activeCustomers.map((c) => ({
              name: c.fullName,
              phone: c.phone || '',
              email: c.email || '',
              notes: c.notes || '',
            })),
          ),
          'text/csv;charset=utf-8',
        );
      }

      await logBackupSafely({
        type: 'csv_export',
        recordCount: count,
        notes: `Spreadsheet ${kind} (${count} rows)`,
      });
      setNotice({ tone: 'success', text: `Downloaded ${kind} spreadsheet (${count} rows).` });
    } catch (err) {
      setNotice({ tone: 'error', text: formatFriendlySaveError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleLocalSave = async () => {
    if (busyAction) return;
    setBusyAction('local');
    setNotice(null);
    try {
      const res = saveLocalStorageBackupNow();
      await logBackupSafely({
        type: 'local_storage_sync',
        recordCount: res.recordCount,
        notes: `Saved on device (${Math.max(1, Math.round(res.bytes / 1024))} KB)`,
      });
      setNotice({
        tone: 'success',
        text: `Saved ${res.recordCount} items (${Math.max(1, Math.round(res.bytes / 1024))} KB) to this device.`,
      });
    } catch {
      setNotice({
        tone: 'error',
        text: 'Could not save to this browser (storage may be full or in private mode). Use Download Backup instead.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const existingIdSets = useMemo<Record<RestorableCollection, Set<string>>>(
    () => ({
      units: new Set(units.map((x) => x.id)),
      bookings: new Set(bookings.map((x) => x.id)),
      hotTubBookings: new Set(hotTubBookings.map((x) => x.id)),
      expenses: new Set(expenses.map((x) => x.id)),
      customers: new Set(customers.map((x) => x.id)),
      maintenanceTickets: new Set(maintenanceTickets.map((x) => x.id)),
      keyContacts: new Set(keyContacts.map((x) => x.id)),
      expenseCategories: new Set(customExpenseCategories.map((x) => x.id)),
    }),
    [
      units,
      bookings,
      hotTubBookings,
      expenses,
      customers,
      maintenanceTickets,
      keyContacts,
      customExpenseCategories,
    ],
  );

  const handlePickRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file || !user || !isAdmin) return;
    setNotice(null);

    let parsed: Partial<VismaSnapshotPayload>;
    try {
      parsed = JSON.parse(await file.text()) as Partial<VismaSnapshotPayload>;
    } catch {
      setNotice({
        tone: 'error',
        text: 'That file is not a valid JB Estates backup JSON file.',
      });
      return;
    }

    if (!parsed || typeof parsed !== 'object') {
      setNotice({ tone: 'error', text: 'That file is not a valid JB Estates backup.' });
      return;
    }

    const collections: [RestorableCollection, Record<string, unknown>[] | undefined][] = [
      ['units', parsed.units as unknown as Record<string, unknown>[]],
      ['bookings', parsed.bookings as unknown as Record<string, unknown>[]],
      ['hotTubBookings', parsed.hotTubBookings as unknown as Record<string, unknown>[]],
      ['expenses', parsed.expenses as unknown as Record<string, unknown>[]],
      [
        'expenseCategories',
        parsed.customExpenseCategories as unknown as Record<string, unknown>[],
      ],
      ['customers', parsed.customers as unknown as Record<string, unknown>[]],
      ['maintenanceTickets', parsed.maintenanceTickets as unknown as Record<string, unknown>[]],
      ['keyContacts', parsed.keyContacts as unknown as Record<string, unknown>[]],
    ];

    const hasAnyCollection = collections.some(([, items]) => Array.isArray(items));
    if (!hasAnyCollection) {
      setNotice({
        tone: 'error',
        text: 'That file does not contain any JB Estates backup records.',
      });
      return;
    }

    let newCount = 0;
    let updateCount = 0;
    let skippedCount = 0;

    for (const [colName, items] of collections) {
      if (!Array.isArray(items)) continue;
      const existingIds = existingIdSets[colName];
      for (const item of items) {
        if (!item || typeof item.id !== 'string' || !ID_PATTERN.test(item.id)) {
          skippedCount++;
          continue;
        }
        if (existingIds.has(item.id)) {
          if (colName === 'expenseCategories') {
            skippedCount++;
          } else {
            updateCount++;
          }
        } else {
          const valid = sanitizeForCreate(colName, item, user.uid);
          if (valid) newCount++;
          else skippedCount++;
        }
      }
    }

    if (newCount + updateCount === 0) {
      setNotice({ tone: 'error', text: 'No restorable records were found in that file.' });
      return;
    }

    setPendingRestore({
      fileName: file.name,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : undefined,
      totalItems: newCount + updateCount,
      newCount,
      updateCount,
      skippedCount,
      payload: parsed,
    });
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore || !user || !isAdmin || busyAction || !activePropertyId) return;
    setBusyAction('restore');
    setNotice(null);
    try {
      const parsed = pendingRestore.payload;
      const collections: [RestorableCollection, Record<string, unknown>[] | undefined][] = [
        ['units', parsed.units as unknown as Record<string, unknown>[]],
        ['bookings', parsed.bookings as unknown as Record<string, unknown>[]],
        ['hotTubBookings', parsed.hotTubBookings as unknown as Record<string, unknown>[]],
        ['expenses', parsed.expenses as unknown as Record<string, unknown>[]],
        [
          'expenseCategories',
          parsed.customExpenseCategories as unknown as Record<string, unknown>[],
        ],
        ['customers', parsed.customers as unknown as Record<string, unknown>[]],
        ['maintenanceTickets', parsed.maintenanceTickets as unknown as Record<string, unknown>[]],
        ['keyContacts', parsed.keyContacts as unknown as Record<string, unknown>[]],
      ];

      let restored = 0;
      let batch = writeBatch(db);
      let ops = 0;

      for (const [colName, items] of collections) {
        if (!Array.isArray(items)) continue;
        const existingIds = existingIdSets[colName];
        for (const item of items) {
          if (!item || typeof item.id !== 'string' || !ID_PATTERN.test(item.id)) continue;
          const {
            id,
            createdBy: _cb,
            createdAt: _c,
            updatedAt: _u,
            deletedAt: _da,
            lastEditedAt: _lea,
            ...rest
          } = item;

          if (existingIds.has(id)) {
            // expenseCategories rules disallow updates (immutable once created)
            if (colName === 'expenseCategories') continue;
            // Preserve immutable createdBy/createdAt on existing documents to satisfy preservesAuditMeta()
            batch.set(
              doc(db, 'properties', activePropertyId, colName, id),
              {
                ...stripUnsupportedValues(rest),
                updatedAt: serverTimestamp(),
              },
              { merge: true },
            );
          } else {
            const createPayload = sanitizeForCreate(colName, rest, user.uid);
            if (!createPayload) continue;
            batch.set(doc(db, 'properties', activePropertyId, colName, id), createPayload);
          }
          restored++;
          ops++;
          if (ops >= 400) {
            await batch.commit();
            batch = writeBatch(db);
            ops = 0;
          }
        }
      }
      if (ops > 0) await batch.commit();

      await logBackupSafely({
        type: 'json_restore',
        recordCount: restored,
        notes: `Restored ${restored} items from ${pendingRestore.fileName}`,
      });
      setPendingRestore(null);
      setNotice({ tone: 'success', text: `Restored ${restored} items successfully.` });
    } catch (err) {
      setNotice({ tone: 'error', text: formatFriendlySaveError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const restoring = busyAction === 'restore';

  return (
    <div className="space-y-5">
      {notice && (
        <div
          className={`px-4 py-3 text-xs sm:text-sm font-semibold rounded-xl border flex items-center justify-between gap-2 ${
            notice.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-white border-[#0E5A45] text-[#0E5A45]'
          }`}
        >
          <span className="break-words">{notice.text}</span>
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => setNotice(null)}
            className="p-1 opacity-70 hover:opacity-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {pendingRestore && isAdmin && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#111827]">Confirm Backup Restore</p>
              <p className="text-xs text-slate-700 mt-0.5 break-words tabular-nums">
                <strong>{pendingRestore.fileName}</strong>
                {pendingRestore.exportedAt
                  ? ` · Saved ${formatTimestamp(pendingRestore.exportedAt)}`
                  : ''}
              </p>
              <p className="text-xs text-slate-600 mt-1 tabular-nums">
                Ready to restore <strong>{pendingRestore.totalItems}</strong> items (
                {pendingRestore.newCount} new, {pendingRestore.updateCount} updated). Existing
                records with matching IDs will be updated.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={restoring}
              onClick={() => setPendingRestore(null)}
              className="px-3.5 min-h-[38px] text-xs font-semibold bg-white border border-slate-200 text-slate-700 rounded-lg disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={restoring}
              onClick={handleConfirmRestore}
              className="inline-flex items-center gap-1.5 px-4 min-h-[38px] text-xs font-semibold bg-[#0E5A45] hover:bg-[#094434] text-white rounded-lg disabled:opacity-60"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{restoring ? 'Restoring…' : `Restore ${pendingRestore.totalItems} Items`}</span>
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#111827]">Full Backup File</h3>
            <span className="tabular-nums text-xs font-medium text-slate-500">
              {totalRecords} items
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={handleDownloadJson}
              className="flex-1 inline-flex items-center justify-center gap-2 min-h-[42px] px-4 bg-[#0E5A45] hover:bg-[#094434] text-white text-xs sm:text-sm font-semibold rounded-lg disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              {busyAction === 'json' ? 'Preparing…' : 'Download Backup'}
            </button>
            {isAdmin && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handlePickRestoreFile}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 bg-white border border-slate-200 hover:border-slate-400 text-[#111827] text-xs sm:text-sm font-semibold rounded-lg disabled:opacity-60"
                >
                  <Upload className="w-4 h-4" />
                  {restoring ? 'Restoring…' : 'Restore'}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#111827]">Copy on This Phone</h3>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#111827]">
              <input
                type="checkbox"
                checked={autoLocalBackup}
                onChange={(e) => setAutoLocalBackup(e.target.checked)}
                className="w-4 h-4 accent-[#111827]"
              />
              Auto-save
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-slate-600 tabular-nums break-words">
                {lastLocalBackupAt ? formatTimestamp(lastLocalBackupAt) : 'Not saved yet'}
              </p>
              {localBackupInfo && (
                <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                  {localBackupInfo.recordCount} items ·{' '}
                  {Math.max(1, Math.round(localBackupInfo.bytes / 1024))} KB
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {localBackupInfo && (
                <button
                  type="button"
                  onClick={handleDownloadPhoneCopy}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 bg-white border border-slate-200 hover:border-slate-400 text-[#111827] text-xs font-semibold rounded-lg"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600" />
                  Export
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleLocalSave}
                className="inline-flex items-center gap-2 min-h-[40px] px-4 bg-white border border-slate-200 hover:border-slate-400 text-[#111827] text-xs sm:text-sm font-semibold rounded-lg disabled:opacity-60"
              >
                <HardDrive className="w-4 h-4 text-slate-600" />
                {busyAction === 'local' ? 'Saving…' : 'Save Now'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
        <h3 className="text-base font-bold text-[#111827]">Download Spreadsheets</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => handleDownloadCsv('bookings')}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 bg-white border border-slate-200 hover:border-slate-400 text-xs sm:text-sm font-semibold text-[#111827] rounded-lg disabled:opacity-60"
          >
            <FileSpreadsheet className="w-4 h-4 text-slate-600 shrink-0" />
            Bookings List
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => handleDownloadCsv('expenses')}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 bg-white border border-slate-200 hover:border-slate-400 text-xs sm:text-sm font-semibold text-[#111827] rounded-lg disabled:opacity-60"
          >
            <FileSpreadsheet className="w-4 h-4 text-slate-600 shrink-0" />
            Expenses List
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => handleDownloadCsv('customers')}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 bg-white border border-slate-200 hover:border-slate-400 text-xs sm:text-sm font-semibold text-[#111827] rounded-lg disabled:opacity-60"
          >
            <FileSpreadsheet className="w-4 h-4 text-slate-600 shrink-0" />
            Guest List
          </button>
        </div>
      </div>

      {backupLogs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
          {backupLogs.slice(0, 6).map((log) => (
            <div
              key={log.id}
              className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs sm:text-sm"
            >
              <span className="font-medium text-[#111827] break-words">
                {log.notes} · {log.performedByName}
              </span>
              <span className="tabular-nums text-xs text-slate-500 shrink-0">
                {formatTimestamp(log.createdAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
