import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { syncPublicAvailability } from '../lib/publicAvailability';
import { useAuth } from './AuthContext';
import {
  AccessRequest,
  ApartmentUnit,
  BackupLog,
  Booking,
  canManageTeam,
  CurrencyCode,
  Customer,
  CustomExpenseCategory,
  DailyChecklist,
  Expense,
  getAccessibleProperties,
  getAssignedPropertyId,
  getPropertyCurrency,
  HotTubBooking,
  isAdminProfile,
  isManagerOrAdmin,
  KeyContact,
  MaintenanceTicket,
  PropertyRecord,
  setActiveCurrencyCode,
  StaffInvite,
  StaffMember,
} from '../types/visma';

export const ACTIVE_PROPERTY_PREF_KEY = 'jb_estates_active_property_v1';
export const LOCAL_AUTOBACKUP_PREF_KEY = 'jb_estates_autobackup_enabled';

export function getLocalBackupStorageKey(propertyId: string): string {
  return `jb_estates_local_backup_${propertyId || 'default'}_v1`;
}

export interface VismaSnapshotPayload {
  exportedAt: string;
  app: 'JB Estates';
  propertyId: string;
  propertyName: string;
  version: number;
  units: ApartmentUnit[];
  bookings: Booking[];
  hotTubBookings: HotTubBooking[];
  expenses: Expense[];
  customExpenseCategories?: CustomExpenseCategory[];
  customers: Customer[];
  maintenanceTickets: MaintenanceTicket[];
  keyContacts: KeyContact[];
  dailyChecklists?: DailyChecklist[];
}

interface VismaDataContextValue {
  properties: PropertyRecord[];
  accessibleProperties: PropertyRecord[];
  activeProperty: PropertyRecord | null;
  activePropertyId: string;
  activeCurrency: CurrencyCode;
  setActivePropertyId: (propertyId: string) => void;
  canSwitchProperties: boolean;
  jacuzziEnabled: boolean;
  propertiesLoaded: boolean;

  units: ApartmentUnit[];
  bookings: Booking[];
  hotTubBookings: HotTubBooking[];
  expenses: Expense[];
  customExpenseCategories: CustomExpenseCategory[];
  customers: Customer[];
  maintenanceTickets: MaintenanceTicket[];
  keyContacts: KeyContact[];
  dailyChecklists: DailyChecklist[];
  staffMembers: StaffMember[];
  staffInvites: StaffInvite[];
  accessRequests: AccessRequest[];
  backupLogs: BackupLog[];
  loading: boolean;
  autoLocalBackup: boolean;
  setAutoLocalBackup: (enabled: boolean) => void;
  lastLocalBackupAt: string | null;
  saveLocalStorageBackupNow: () => { savedAt: string; bytes: number; recordCount: number };
  buildExportPayload: () => VismaSnapshotPayload;
}

const VismaDataContext = createContext<VismaDataContextValue | null>(null);

export function VismaDataProvider({ children }: { children: React.ReactNode }) {
  const { authReady, status, staffProfile } = useAuth();

  const [properties, setProperties] = useState<PropertyRecord[]>([]);
  const [propertiesLoaded, setPropertiesLoaded] = useState(false);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(() => {
    try {
      return localStorage.getItem(ACTIVE_PROPERTY_PREF_KEY) || '';
    } catch {
      return '';
    }
  });

  const [units, setUnits] = useState<ApartmentUnit[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [hotTubBookings, setHotTubBookings] = useState<HotTubBooking[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [customExpenseCategories, setCustomExpenseCategories] = useState<CustomExpenseCategory[]>(
    [],
  );
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [maintenanceTickets, setMaintenanceTickets] = useState<MaintenanceTicket[]>([]);
  const [keyContacts, setKeyContacts] = useState<KeyContact[]>([]);
  const [dailyChecklists, setDailyChecklists] = useState<DailyChecklist[]>([]);
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [staffInvites, setStaffInvites] = useState<StaffInvite[]>([]);
  const [accessRequests, setAccessRequests] = useState<AccessRequest[]>([]);
  const [backupLogs, setBackupLogs] = useState<BackupLog[]>([]);
  const [propertyDataLoading, setPropertyDataLoading] = useState(false);
  const [availabilityReady, setAvailabilityReady] = useState(false);
  const [listenerError, setListenerError] = useState<Error | null>(null);

  if (listenerError) {
    throw listenerError;
  }

  const [autoLocalBackup, setAutoLocalBackupState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LOCAL_AUTOBACKUP_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const isActive = authReady && status === 'active_staff' && Boolean(staffProfile?.active);
  const canSeeFinancesAndBackups = isActive && isManagerOrAdmin(staffProfile);
  const canSeeTeamAdminLists = isActive && canManageTeam(staffProfile);
  const isAdminUser = isActive && isAdminProfile(staffProfile);

  // 1. Global subscriptions: properties + team admin lists (never subscribes to all 3 properties' subcollections)
  useEffect(() => {
    if (!isActive) {
      setProperties([]);
      setPropertiesLoaded(false);
      setStaffMembers([]);
      setStaffInvites([]);
      setAccessRequests([]);
      setListenerError(null);
      return;
    }

    let cancelled = false;
    setPropertiesLoaded(false);
    setListenerError(null);
    const unsubs: (() => void)[] = [];

    if (isAdminUser) {
      const propUnsub = onSnapshot(
        query(collection(db, 'properties'), limit(20)),
        (snap) => {
          if (cancelled) return;
          const rows = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }) as PropertyRecord)
            .sort(
              (a, b) =>
                (a.sortOrder || 99) - (b.sortOrder || 99) || a.name.localeCompare(b.name),
            );
          setProperties(rows);
          setPropertiesLoaded(true);
        },
        (error) => {
          if (cancelled || !auth.currentUser) return;
          try {
            handleFirestoreError(error, OperationType.LIST, 'properties');
          } catch (wrapped) {
            setListenerError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        },
      );
      unsubs.push(propUnsub);
    } else {
      const assignedId = getAssignedPropertyId(staffProfile);
      if (!assignedId) {
        setProperties([]);
        setPropertiesLoaded(true);
      } else {
        const propUnsub = onSnapshot(
          doc(db, 'properties', assignedId),
          (snap) => {
            if (cancelled) return;
            if (snap.exists()) {
              setProperties([{ id: snap.id, ...snap.data() } as PropertyRecord]);
            } else {
              setProperties([]);
            }
            setPropertiesLoaded(true);
          },
          (error) => {
            if (cancelled || !auth.currentUser) return;
            try {
              handleFirestoreError(error, OperationType.GET, `properties/${assignedId}`);
            } catch (wrapped) {
              setListenerError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
            }
          },
        );
        unsubs.push(propUnsub);
      }
    }

    if (canSeeTeamAdminLists || isAdminUser) {
      const staffUnsub = onSnapshot(
        query(collection(db, 'staff'), limit(100)),
        (snap) => {
          if (cancelled) return;
          setStaffMembers(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as StaffMember));
        },
        (error) => {
          if (cancelled || !auth.currentUser) return;
          try {
            handleFirestoreError(error, OperationType.LIST, 'staff');
          } catch (wrapped) {
            setListenerError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        },
      );
      unsubs.push(staffUnsub);
    } else {
      setStaffMembers([]);
    }

    if (canSeeTeamAdminLists) {
      const invUnsub = onSnapshot(
        query(collection(db, 'staffInvites'), limit(100)),
        (snap) => {
          if (cancelled) return;
          setStaffInvites(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as StaffInvite));
        },
        (error) => {
          if (cancelled || !auth.currentUser) return;
          try {
            handleFirestoreError(error, OperationType.LIST, 'staffInvites');
          } catch (wrapped) {
            setListenerError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        },
      );
      const reqUnsub = onSnapshot(
        query(collection(db, 'accessRequests'), limit(100)),
        (snap) => {
          if (cancelled) return;
          setAccessRequests(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AccessRequest));
        },
        (error) => {
          if (cancelled || !auth.currentUser) return;
          try {
            handleFirestoreError(error, OperationType.LIST, 'accessRequests');
          } catch (wrapped) {
            setListenerError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        },
      );
      unsubs.push(invUnsub, reqUnsub);
    } else {
      setStaffInvites([]);
      setAccessRequests([]);
    }

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [isActive, isAdminUser, canSeeTeamAdminLists, staffProfile?.propertyIds?.join(',')]);

  const accessibleProperties = useMemo(
    () => getAccessibleProperties(staffProfile, properties),
    [staffProfile, properties],
  );

  // Clamp active property strictly to an accessible property
  const activeProperty = useMemo(() => {
    if (accessibleProperties.length === 0) return null;
    if (!isAdminUser) return accessibleProperties[0];
    const match = accessibleProperties.find((p) => p.id === selectedPropertyId);
    return match || accessibleProperties[0];
  }, [accessibleProperties, selectedPropertyId, isAdminUser]);

  const activePropertyId = activeProperty?.id || '';
  const activeCurrency = getPropertyCurrency(activeProperty);
  setActiveCurrencyCode(activeCurrency);
  const jacuzziEnabled = Boolean(activeProperty?.jacuzziEnabled);
  const canSwitchProperties = isAdminUser && accessibleProperties.length > 1;

  const setActivePropertyId = (propertyId: string) => {
    if (!isAdminUser) return;
    if (!accessibleProperties.some((p) => p.id === propertyId)) return;
    setSelectedPropertyId(propertyId);
    try {
      localStorage.setItem(ACTIVE_PROPERTY_PREF_KEY, propertyId);
    } catch {
      // Ignore storage errors
    }
  };

  // Sync persisted choice if clamped to default
  useEffect(() => {
    if (!activePropertyId || activePropertyId === selectedPropertyId) return;
    setSelectedPropertyId(activePropertyId);
    try {
      localStorage.setItem(ACTIVE_PROPERTY_PREF_KEY, activePropertyId);
    } catch {
      // Ignore storage errors
    }
  }, [activePropertyId, selectedPropertyId]);

  const [lastLocalBackupAt, setLastLocalBackupAt] = useState<string | null>(null);

  useEffect(() => {
    if (!activePropertyId) {
      setLastLocalBackupAt(null);
      return;
    }
    try {
      const raw = localStorage.getItem(getLocalBackupStorageKey(activePropertyId));
      if (!raw) {
        setLastLocalBackupAt(null);
        return;
      }
      const parsed = JSON.parse(raw);
      setLastLocalBackupAt(typeof parsed?.exportedAt === 'string' ? parsed.exportedAt : null);
    } catch {
      setLastLocalBackupAt(null);
    }
  }, [activePropertyId]);

  const setAutoLocalBackup = (enabled: boolean) => {
    setAutoLocalBackupState(enabled);
    try {
      localStorage.setItem(LOCAL_AUTOBACKUP_PREF_KEY, String(enabled));
    } catch {
      // Ignore storage errors
    }
  };

  // 2. Single-Property Scoped Listeners (Free-Tier Optimal: ONLY subscribes to activePropertyId,
  //    and skips hotTubBookings completely when Jacuzzi is disabled on that property)
  useEffect(() => {
    if (!isActive || !activePropertyId) {
      setUnits([]);
      setBookings([]);
      setHotTubBookings([]);
      setExpenses([]);
      setCustomExpenseCategories([]);
      setCustomers([]);
      setMaintenanceTickets([]);
      setKeyContacts([]);
      setDailyChecklists([]);
      setBackupLogs([]);
      setPropertyDataLoading(false);
      setAvailabilityReady(false);
      return;
    }

    let cancelled = false;
    setPropertyDataLoading(true);
    setAvailabilityReady(false);
    setListenerError(null);
    const unsubs: (() => void)[] = [];

    const coreLoaded = {
      units: false,
      bookings: false,
      expenses: false,
      hotTubBookings: !jacuzziEnabled,
    };

    const checkAllCoreLoaded = () => {
      if (cancelled) return;
      if (coreLoaded.units && coreLoaded.bookings) {
        setAvailabilityReady(true);
      }
      if (
        coreLoaded.units &&
        coreLoaded.bookings &&
        coreLoaded.expenses &&
        coreLoaded.hotTubBookings
      ) {
        setPropertyDataLoading(false);
      }
    };

    const markCoreLoaded = (key: keyof typeof coreLoaded) => {
      if (cancelled || coreLoaded[key]) return;
      coreLoaded[key] = true;
      checkAllCoreLoaded();
    };

    const subscribeSub = <T extends { id: string }>(
      subcollection: string,
      maxDocs: number,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      options?: {
        newestFirst?: boolean;
        orderField?: string;
        onLoaded?: () => void;
      },
    ) => {
      const colRef = collection(db, 'properties', activePropertyId, subcollection);
      const q = options?.orderField
        ? query(colRef, orderBy(options.orderField, 'desc'), limit(maxDocs))
        : options?.newestFirst
          ? query(colRef, orderBy('createdAt', 'desc'), limit(maxDocs))
          : query(colRef, limit(maxDocs));
      const fullPath = `properties/${activePropertyId}/${subcollection}`;
      const unsub = onSnapshot(
        q,
        (snap) => {
          if (cancelled) return;
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
          setter(rows);
          if (options?.onLoaded) options.onLoaded();
        },
        (error) => {
          if (cancelled || !auth.currentUser) return;
          try {
            handleFirestoreError(error, OperationType.LIST, fullPath);
          } catch (wrapped) {
            setListenerError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        },
      );
      unsubs.push(unsub);
    };

    subscribeSub<ApartmentUnit>('units', 100, setUnits, {
      onLoaded: () => markCoreLoaded('units'),
    });
    subscribeSub<CustomExpenseCategory>('expenseCategories', 100, setCustomExpenseCategories);
    subscribeSub<MaintenanceTicket>('maintenanceTickets', 200, setMaintenanceTickets, {
      newestFirst: true,
    });
    subscribeSub<KeyContact>('keyContacts', 150, setKeyContacts);
    subscribeSub<Booking>('bookings', 1000, setBookings, {
      newestFirst: true,
      onLoaded: () => markCoreLoaded('bookings'),
    });
    subscribeSub<Expense>('expenses', 1000, setExpenses, {
      newestFirst: true,
      onLoaded: () => markCoreLoaded('expenses'),
    });
    subscribeSub<Customer>('customers', 1000, setCustomers, { newestFirst: true });
    subscribeSub<DailyChecklist>('dailyChecklists', 60, setDailyChecklists, {
      orderField: 'date',
    });

    if (jacuzziEnabled) {
      subscribeSub<HotTubBooking>('hotTubBookings', 1000, setHotTubBookings, {
        newestFirst: true,
        onLoaded: () => markCoreLoaded('hotTubBookings'),
      });
    } else {
      setHotTubBookings([]);
    }

    if (canSeeFinancesAndBackups) {
      subscribeSub<BackupLog>('backupLogs', 50, setBackupLogs, { newestFirst: true });
    } else {
      setBackupLogs([]);
    }

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [isActive, activePropertyId, jacuzziEnabled, canSeeFinancesAndBackups]);

  const loading = isActive && (!propertiesLoaded || (Boolean(activePropertyId) && propertyDataLoading));

  const buildExportPayload = (): VismaSnapshotPayload => ({
    exportedAt: new Date().toISOString(),
    app: 'JB Estates',
    propertyId: activePropertyId,
    propertyName: activeProperty?.name || activePropertyId || 'JB Estates',
    version: 3,
    units,
    bookings,
    hotTubBookings: jacuzziEnabled ? hotTubBookings : [],
    expenses,
    customExpenseCategories,
    customers,
    maintenanceTickets,
    keyContacts,
    dailyChecklists,
  });

  const saveLocalStorageBackupNow = () => {
    const payload = buildExportPayload();
    const serialized = JSON.stringify(payload);
    localStorage.setItem(getLocalBackupStorageKey(activePropertyId), serialized);
    setLastLocalBackupAt(payload.exportedAt);
    const recordCount =
      payload.units.length +
      payload.bookings.length +
      payload.hotTubBookings.length +
      payload.expenses.length +
      (payload.customExpenseCategories?.length || 0) +
      payload.customers.length +
      payload.maintenanceTickets.length +
      payload.keyContacts.length +
      (payload.dailyChecklists?.length || 0);
    return {
      savedAt: payload.exportedAt,
      bytes: new Blob([serialized]).size,
      recordCount,
    };
  };

  // Optional automatic localStorage snapshot (debounced 2s per active property)
  useEffect(() => {
    if (!isActive || !activePropertyId || !autoLocalBackup || loading) return;
    const timer = window.setTimeout(() => {
      try {
        saveLocalStorageBackupNow();
      } catch {
        // Ignore quota errors
      }
    }, 2000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isActive,
    activePropertyId,
    autoLocalBackup,
    loading,
    units,
    bookings,
    hotTubBookings,
    expenses,
    customExpenseCategories,
    customers,
    maintenanceTickets,
    keyContacts,
  ]);

  // Automatically keep the per-property anonymous public availability feed in sync
  useEffect(() => {
    if (!isActive || !activePropertyId || !activeProperty || !availabilityReady || units.length === 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      syncPublicAvailability(activePropertyId, activeProperty.name, units, bookings).catch(() => {
        // Silent background sync — Website Sync panel provides manual sync & status
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [isActive, activePropertyId, activeProperty, availabilityReady, units, bookings]);

  return (
    <VismaDataContext.Provider
      value={{
        properties,
        accessibleProperties,
        activeProperty,
        activePropertyId,
        activeCurrency,
        setActivePropertyId,
        canSwitchProperties,
        jacuzziEnabled,
        propertiesLoaded,
        units,
        bookings,
        hotTubBookings,
        expenses,
        customExpenseCategories,
        customers,
        maintenanceTickets,
        keyContacts,
        dailyChecklists,
        staffMembers,
        staffInvites,
        accessRequests,
        backupLogs,
        loading,
        autoLocalBackup,
        setAutoLocalBackup,
        lastLocalBackupAt,
        saveLocalStorageBackupNow,
        buildExportPayload,
      }}
    >
      {children}
    </VismaDataContext.Provider>
  );
}

export function useVismaData() {
  const ctx = useContext(VismaDataContext);
  if (!ctx) throw new Error('useVismaData must be used inside VismaDataProvider');
  return ctx;
}
