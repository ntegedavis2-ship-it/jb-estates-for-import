/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Building2,
  CalendarDays,
  ClipboardCheck,
  Globe,
  HardDriveDownload,
  Home,
  LayoutGrid,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
  Waves,
  Wrench,
} from 'lucide-react';
import { AuditReviewView } from './components/AuditReviewView';
import { AuthGate } from './components/AuthGate';
import { BackupsView } from './components/BackupsView';
import { BookingsCalendarView } from './components/BookingsCalendarView';
import { CustomersView } from './components/CustomersView';
import { DailyChecklistView } from './components/DailyChecklistView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FinancesView } from './components/FinancesView';
import { HotTubView } from './components/HotTubView';
import { MaintenanceView } from './components/MaintenanceView';
import { PropertySettingsView } from './components/PropertySettingsView';
import { ReportsView } from './components/ReportsView';
import { TeamPermissionsView } from './components/TeamPermissionsView';
import { WebsiteSyncView } from './components/WebsiteSyncView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { useVismaData, VismaDataProvider } from './context/VismaDataContext';
import {
  initializeStarterPropertiesAndUnits,
  updateMyDisplayName,
} from './lib/vismaService';
import {
  buildBookingDuplicateMap,
  buildExpenseDuplicateMap,
  buildHotTubDuplicateMap,
  canManageTeam,
  canViewReports,
  formatFriendlySaveError,
  getDailyChecklistTasks,
  getRoleLabel,
  isAdminProfile,
  isManagerOrAdmin,
  STARTER_PROPERTIES,
  TOTAL_STARTER_UNITS_COUNT,
} from './types/visma';

export type ScreenId =
  | 'home'
  | 'bookings'
  | 'money'
  | 'reports'
  | 'more'
  | 'hottub'
  | 'customers'
  | 'maintenance'
  | 'checklist'
  | 'backups'
  | 'team'
  | 'review'
  | 'website'
  | 'properties';

export type MoneyViewId = 'overview' | 'sales' | 'profit' | 'cashflow' | 'expenses';
export interface MoneySubHeader {
  title: string;
  backLabel?: string;
  onBack: () => void;
}
export type QuickIntent =
  | 'add_expense'
  | 'add_repair_expense'
  | 'add_hottub'
  | 'view_sales'
  | 'view_room_sales'
  | 'view_profit'
  | 'view_cashflow'
  | 'view_expenses';

const SUB_SCREEN_TITLES: Partial<Record<ScreenId, string>> = {
  hottub: 'Jacuzzi',
  customers: 'Guest List',
  maintenance: 'Repairs & Contacts',
  checklist: 'Daily Checklist',
  backups: 'Save Backup',
  team: 'Staff & Logins',
  review: 'Flags & Deletions',
  website: 'Website Sync',
  properties: 'Property Settings',
};

function WorkspaceShell() {
  const { staffProfile, logout } = useAuth();
  const {
    properties,
    accessibleProperties,
    activeProperty,
    activePropertyId,
    setActivePropertyId,
    canSwitchProperties,
    jacuzziEnabled,
    propertiesLoaded,
    accessRequests,
    maintenanceTickets,
    bookings,
    expenses,
    hotTubBookings,
    customers,
    keyContacts,
    dailyChecklists,
  } = useVismaData();

  const [screen, setScreen] = useState<ScreenId>('home');
  const [returnScreen, setReturnScreen] = useState<ScreenId>('home');
  const [quickIntent, setQuickIntent] = useState<
    'add_expense' | 'add_repair_expense' | 'add_hottub' | null
  >(null);
  const [moneyInitialView, setMoneyInitialView] = useState<MoneyViewId>('overview');
  const [moneySalesFilter, setMoneySalesFilter] = useState<'all' | 'rooms'>('all');
  const [moneyResetKey, setMoneyResetKey] = useState(0);
  const [moneySubHeader, setMoneySubHeader] = useState<MoneySubHeader | null>(null);
  const [bookingsAddSignal, setBookingsAddSignal] = useState(0);

  // Edit own display name state on More tab
  const [editingMyName, setEditingMyName] = useState(false);
  const [myNameInput, setMyNameInput] = useState('');
  const [savingMyName, setSavingMyName] = useState(false);

  // One-click starter setup state when no properties exist yet
  const [initializingStarter, setInitializingStarter] = useState(false);
  const [starterError, setStarterError] = useState<string | null>(null);

  const isAdmin = isAdminProfile(staffProfile);
  const canSeeReports = canViewReports(staffProfile);
  const canSeeAudit = isManagerOrAdmin(staffProfile);
  const canSeeBackups = isManagerOrAdmin(staffProfile);
  const canSeeTeam = canManageTeam(staffProfile);
  const canSeeWebsiteSync = isAdmin;
  const canSeePropertySettings = isAdmin;
  const roleLabel = getRoleLabel(staffProfile?.role);

  const pendingReqCount = canSeeTeam
    ? accessRequests.filter((r) => r.status === 'pending').length
    : 0;

  const openRepairsCount = useMemo(
    () => maintenanceTickets.filter((t) => !t.isDeleted && t.status !== 'resolved').length,
    [maintenanceTickets],
  );

  const todayChecklistSummary = useMemo(() => {
    const todayIso = format(new Date(), 'yyyy-MM-dd');
    const todayDoc = dailyChecklists.find((c) => (c.date || c.id) === todayIso);
    const activeTasks = getDailyChecklistTasks(jacuzziEnabled);
    const total = activeTasks.length;
    let done = 0;
    if (todayDoc?.tasks) {
      for (const task of activeTasks) {
        if (todayDoc.tasks[task.id]?.done) done += 1;
      }
    }
    return {
      done,
      total,
      hasNote: Boolean(todayDoc?.managementNote?.trim()),
    };
  }, [dailyChecklists, jacuzziEnabled]);

  const auditAlertCount = useMemo(() => {
    if (!canSeeAudit) return 0;
    const deletedCount =
      bookings.filter((b) => b.isDeleted).length +
      expenses.filter((e) => e.isDeleted).length +
      (jacuzziEnabled ? hotTubBookings.filter((h) => h.isDeleted).length : 0) +
      customers.filter((c) => c.isDeleted).length +
      maintenanceTickets.filter((t) => t.isDeleted).length +
      keyContacts.filter((k) => k.isDeleted).length;

    const dupCount =
      buildExpenseDuplicateMap(expenses).size +
      buildBookingDuplicateMap(bookings).size +
      (jacuzziEnabled ? buildHotTubDuplicateMap(hotTubBookings).size : 0);

    const editCount =
      bookings.filter((b) => !b.isDeleted && b.editFlag).length +
      expenses.filter((e) => !e.isDeleted && e.editFlag).length +
      (jacuzziEnabled ? hotTubBookings.filter((h) => !h.isDeleted && h.editFlag).length : 0) +
      customers.filter((c) => !c.isDeleted && c.editFlag).length +
      maintenanceTickets.filter((t) => !t.isDeleted && t.editFlag).length +
      keyContacts.filter((k) => !k.isDeleted && k.editFlag).length;

    return deletedCount + dupCount + editCount;
  }, [
    canSeeAudit,
    bookings,
    expenses,
    hotTubBookings,
    customers,
    maintenanceTickets,
    keyContacts,
    jacuzziEnabled,
  ]);

  const handleSaveMyName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = myNameInput.trim();
    if (!trimmed) return;
    setSavingMyName(true);
    try {
      await updateMyDisplayName(trimmed);
      setEditingMyName(false);
    } finally {
      setSavingMyName(false);
    }
  };

  const handleQuickInitStarter = async () => {
    if (initializingStarter) return;
    setInitializingStarter(true);
    setStarterError(null);
    try {
      await initializeStarterPropertiesAndUnits();
    } catch (err) {
      setStarterError(formatFriendlySaveError(err));
    } finally {
      setInitializingStarter(false);
    }
  };

  const primaryTabs: {
    id: ScreenId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'bookings', label: 'Bookings', icon: CalendarDays },
    { id: 'money', label: 'Money', icon: Wallet },
    ...(canSeeReports ? [{ id: 'reports' as ScreenId, label: 'Reports', icon: BarChart3 }] : []),
    { id: 'more', label: 'More', icon: LayoutGrid },
  ];

  const effectiveScreen: ScreenId =
    (screen === 'reports' && !canSeeReports) ||
    (screen === 'review' && !canSeeAudit) ||
    (screen === 'backups' && !canSeeBackups) ||
    (screen === 'team' && !canSeeTeam) ||
    (screen === 'website' && !canSeeWebsiteSync) ||
    (screen === 'properties' && !canSeePropertySettings) ||
    (screen === 'hottub' && !jacuzziEnabled)
      ? 'home'
      : screen;

  const isSubScreen = Boolean(SUB_SCREEN_TITLES[effectiveScreen]);

  const navigateTo = (target: ScreenId, intent?: QuickIntent) => {
    if (target === 'reports' && !canSeeReports) return;
    if (target === 'review' && !canSeeAudit) return;
    if (target === 'backups' && !canSeeBackups) return;
    if (target === 'team' && !canSeeTeam) return;
    if (target === 'website' && !canSeeWebsiteSync) return;
    if (target === 'properties' && !canSeePropertySettings) return;
    if (target === 'hottub' && !jacuzziEnabled) return;

    if (SUB_SCREEN_TITLES[target] && !SUB_SCREEN_TITLES[effectiveScreen]) {
      setReturnScreen(effectiveScreen);
    }

    if (target === 'money') {
      if (intent === 'view_room_sales') {
        setMoneyInitialView('sales');
        setMoneySalesFilter('rooms');
        setMoneyResetKey((k) => k + 1);
      } else if (intent === 'view_sales') {
        setMoneyInitialView('sales');
        setMoneySalesFilter('all');
        setMoneyResetKey((k) => k + 1);
      } else if (intent === 'view_profit') {
        setMoneyInitialView(isManagerOrAdmin(staffProfile) ? 'profit' : 'overview');
        setMoneySalesFilter('all');
        setMoneyResetKey((k) => k + 1);
      } else if (intent === 'view_cashflow') {
        setMoneyInitialView(isManagerOrAdmin(staffProfile) ? 'cashflow' : 'overview');
        setMoneySalesFilter('all');
        setMoneyResetKey((k) => k + 1);
      } else if (intent === 'view_expenses') {
        setMoneyInitialView('expenses');
        setMoneySalesFilter('all');
        setMoneyResetKey((k) => k + 1);
      } else if (intent !== 'add_expense' && intent !== 'add_repair_expense') {
        setMoneyInitialView('overview');
        setMoneySalesFilter('all');
        setMoneyResetKey((k) => k + 1);
        setMoneySubHeader(null);
      }
    } else {
      setMoneySubHeader(null);
    }

    setQuickIntent(
      intent === 'add_expense' || intent === 'add_repair_expense' || intent === 'add_hottub'
        ? intent
        : null,
    );
    setScreen(target);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const activePrimaryId: ScreenId = isSubScreen ? returnScreen : effectiveScreen;
  const backLabel =
    returnScreen === 'home'
      ? 'Home'
      : returnScreen === 'bookings'
        ? 'Bookings'
        : returnScreen === 'money'
          ? 'Money'
          : returnScreen === 'reports'
            ? 'Reports'
            : 'More';

  const pageTitle =
    effectiveScreen === 'home'
      ? 'JB Estates'
      : effectiveScreen === 'bookings'
        ? 'Bookings'
        : effectiveScreen === 'money'
          ? 'Money'
          : effectiveScreen === 'reports'
            ? 'Reports'
            : effectiveScreen === 'more'
              ? 'More'
              : SUB_SCREEN_TITLES[effectiveScreen] || 'JB Estates';

  const needsPropertyToViewScreen =
    effectiveScreen !== 'more' &&
    effectiveScreen !== 'team' &&
    effectiveScreen !== 'properties';

  const hasNoAccessibleProperties =
    propertiesLoaded && accessibleProperties.length === 0;

  return (
    <div className="min-h-screen bg-white text-[#111827] flex flex-col">
      {/* Desktop Top Bar — Pure white, neutral active underline + 1-tap Property Switcher */}
      <header className="no-print hidden lg:block sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-6 h-14 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => navigateTo('home')}
            className="flex items-center gap-2 shrink-0 whitespace-nowrap"
          >
            <span className="text-base font-bold tracking-tight text-[#111827]">
              JB Estates
            </span>
          </button>

          <nav className="flex items-center gap-7">
            {primaryTabs.map((item) => {
              const active = activePrimaryId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`relative py-4 text-sm font-semibold whitespace-nowrap shrink-0 ${
                    active ? 'text-[#111827]' : 'text-slate-500 hover:text-[#111827]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#111827]" />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {effectiveScreen === 'bookings' && activePropertyId && (
              <button
                type="button"
                onClick={() => setBookingsAddSignal((n) => n + 1)}
                className="inline-flex items-center gap-1 px-3.5 min-h-[36px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Book</span>
              </button>
            )}
            <button
              type="button"
              onClick={logout}
              className="px-3.5 min-h-[36px] text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
            >
              Sign Out
            </button>
          </div>
        </div>

        {/* Desktop 1-Tap Property Switcher Strip */}
        {accessibleProperties.length > 0 && (
          <div className="border-t border-slate-100 bg-slate-50/70">
            <div className="max-w-5xl mx-auto px-6 py-2 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 shrink-0">
                  {canSwitchProperties ? 'Property' : 'Assigned Property'}
                </span>
                {canSwitchProperties ? (
                  <div
                    role="tablist"
                    aria-label="Switch property"
                    className="inline-flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5"
                  >
                    {accessibleProperties.map((prop) => {
                      const active = prop.id === activePropertyId;
                      return (
                        <button
                          key={prop.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setActivePropertyId(prop.id)}
                          className={`px-3 py-1 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                            active
                              ? 'bg-[#111827] text-white'
                              : 'text-slate-600 hover:text-[#111827] hover:bg-slate-50'
                          }`}
                        >
                          {prop.name}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#111827] bg-white border border-slate-200 rounded-md">
                    <Building2 className="w-3.5 h-3.5 text-slate-500" />
                    <span>{activeProperty?.name}</span>
                  </span>
                )}
              </div>

              {canSeePropertySettings && (
                <button
                  type="button"
                  onClick={() => navigateTo('properties')}
                  className="text-xs font-semibold text-slate-500 hover:text-[#111827] whitespace-nowrap shrink-0"
                >
                  Property Settings
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Mobile Clean Header — Sticky with 1-tap Property Switcher */}
      {(() => {
        const activeMoneySub = effectiveScreen === 'money' ? moneySubHeader : null;
        const showSubNav = isSubScreen || Boolean(activeMoneySub);
        const headerTitle = activeMoneySub ? activeMoneySub.title : pageTitle;
        const handleHeaderBack = activeMoneySub
          ? activeMoneySub.onBack
          : () => navigateTo(returnScreen);

        return (
          <div className="no-print lg:hidden sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              {showSubNav ? (
                <button
                  type="button"
                  onClick={handleHeaderBack}
                  className="inline-flex items-center gap-1.5 min-h-[36px] pr-2 text-sm font-semibold text-[#111827] shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{activeMoneySub?.backLabel || 'Back'}</span>
                </button>
              ) : (
                <div className="flex flex-col min-w-0">
                  <h1 className="text-lg font-bold tracking-tight text-[#111827] leading-tight">
                    {pageTitle}
                  </h1>
                  {!canSwitchProperties && activeProperty && (
                    <span className="text-[11px] font-medium text-slate-500 truncate">
                      {activeProperty.name}
                    </span>
                  )}
                </div>
              )}

              {showSubNav ? (
                <div className="text-right min-w-0">
                  <h1 className="text-base font-bold text-[#111827] leading-tight truncate">
                    {headerTitle}
                  </h1>
                  {activeProperty && effectiveScreen !== 'team' && effectiveScreen !== 'properties' && (
                    <p className="text-[11px] font-medium text-slate-500 truncate">
                      {activeProperty.name}
                    </p>
                  )}
                </div>
              ) : effectiveScreen === 'bookings' && activePropertyId ? (
                <button
                  type="button"
                  onClick={() => setBookingsAddSignal((n) => n + 1)}
                  className="inline-flex items-center gap-1 px-3 min-h-[34px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Book</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => navigateTo('more')}
                  className="text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 px-3 min-h-[34px] max-w-[120px] truncate rounded-lg shrink-0"
                >
                  {staffProfile?.displayName}
                </button>
              )}
            </div>

            {/* Mobile 1-Tap Property Switcher Bar */}
            {!showSubNav && canSwitchProperties && (
              <div className="px-4 pb-2.5 pt-0.5 flex items-center gap-1.5 overflow-x-auto">
                {accessibleProperties.map((prop) => {
                  const active = prop.id === activePropertyId;
                  return (
                    <button
                      key={prop.id}
                      type="button"
                      onClick={() => setActivePropertyId(prop.id)}
                      className={`px-3 min-h-[32px] text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 border transition-colors ${
                        active
                          ? 'bg-[#111827] border-[#111827] text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:text-[#111827]'
                      }`}
                    >
                      {prop.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* Main Content */}
      <main className="flex-1 px-4 pt-5 pb-28 lg:px-6 lg:py-7 max-w-5xl w-full mx-auto">
        {(isSubScreen || (effectiveScreen === 'money' && Boolean(moneySubHeader))) && (
          <div className="no-print hidden lg:flex sticky top-[98px] z-20 bg-white/95 backdrop-blur-md border-b border-slate-100 -mx-6 px-6 py-3 mb-5 items-center justify-between">
            <button
              type="button"
              onClick={
                effectiveScreen === 'money' && moneySubHeader
                  ? moneySubHeader.onBack
                  : () => navigateTo(returnScreen)
              }
              className="inline-flex items-center gap-2 px-3.5 min-h-[36px] bg-white border border-slate-200 hover:bg-slate-50 text-sm font-semibold text-[#111827] rounded-lg"
            >
              <ArrowLeft className="w-4 h-4 text-slate-600" />
              <span>
                {effectiveScreen === 'money' && moneySubHeader
                  ? moneySubHeader.backLabel || 'Back'
                  : `Back to ${backLabel}`}
              </span>
            </button>
            <h1 className="text-lg font-bold text-[#111827]">
              {effectiveScreen === 'money' && moneySubHeader ? moneySubHeader.title : pageTitle}
            </h1>
          </div>
        )}

        {/* First-time Starter Setup Card (Admin) or Unassigned Notice (Staff/Manager) */}
        {needsPropertyToViewScreen && hasNoAccessibleProperties ? (
          isAdmin && properties.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 max-w-xl mx-auto space-y-5">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E5A45]">
                  <Sparkles className="w-4 h-4" />
                  <span>JB Estates Starter Setup</span>
                </div>
                <h2 className="text-xl font-bold tracking-tight text-[#111827]">
                  Initialize your {STARTER_PROPERTIES.length} properties &amp; {TOTAL_STARTER_UNITS_COUNT} units
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Click once to create Terracourts (12 units), Josen Bunga (10 units), and
                  Hillcrest (13 units) inside your JB Estates database with all exact Apartments
                  and Rentals ready to book.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {STARTER_PROPERTIES.map((sp) => {
                  const apartments = sp.units.filter((u) => u.unitType === 'serviced').length;
                  const rentals = sp.units.filter((u) => u.unitType === 'unfurnished').length;
                  return (
                    <div
                      key={sp.id}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/70"
                    >
                      <p className="text-sm font-bold text-[#111827]">{sp.name}</p>
                      <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                        {apartments} {apartments === 1 ? 'Apartment' : 'Apartments'} · {rentals} Rentals
                      </p>
                    </div>
                  );
                })}
              </div>

              {starterError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800">
                  {starterError}
                </div>
              )}

              <button
                type="button"
                onClick={handleQuickInitStarter}
                disabled={initializingStarter}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 min-h-[46px] bg-[#0E5A45] hover:bg-[#094434] disabled:opacity-60 text-white text-sm font-semibold rounded-xl"
              >
                {initializingStarter ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Building2 className="w-4 h-4" />
                )}
                <span>
                  {initializingStarter
                    ? 'Creating Properties & Units…'
                    : 'Initialize All 3 Properties & 35 Units'}
                </span>
              </button>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md mx-auto space-y-3 text-center">
              <Building2 className="w-7 h-7 text-slate-400 mx-auto" />
              <h2 className="text-base font-bold text-[#111827]">No property assigned yet</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Ask an Admin to assign your account to Terracourts, Josen Bunga, or Hillcrest under{' '}
                <strong>Staff &amp; Logins</strong>.
              </p>
            </div>
          )
        ) : (
          <>
            {effectiveScreen === 'home' && <DashboardView onNavigate={navigateTo} />}
            {effectiveScreen === 'bookings' && (
              <BookingsCalendarView onNavigate={navigateTo} openNewSignal={bookingsAddSignal} />
            )}
            {effectiveScreen === 'money' && (
              <FinancesView
                openAddOnMount={
                  quickIntent === 'add_expense' || quickIntent === 'add_repair_expense'
                }
                initialExpenseCategory={
                  quickIntent === 'add_repair_expense' ? 'maintenance' : undefined
                }
                onQuickIntentHandled={() => setQuickIntent(null)}
                resetSignal={moneyResetKey}
                initialView={moneyInitialView}
                initialSalesFilter={moneySalesFilter}
                onSubHeaderChange={setMoneySubHeader}
              />
            )}
            {effectiveScreen === 'reports' && canSeeReports && <ReportsView />}
            {effectiveScreen === 'hottub' && jacuzziEnabled && (
              <HotTubView
                openAddOnMount={quickIntent === 'add_hottub'}
                onQuickIntentHandled={() => setQuickIntent(null)}
              />
            )}
            {effectiveScreen === 'customers' && <CustomersView />}
            {effectiveScreen === 'maintenance' && <MaintenanceView />}
            {effectiveScreen === 'checklist' && <DailyChecklistView onNavigate={navigateTo} />}
            {effectiveScreen === 'backups' && canSeeBackups && <BackupsView />}
            {effectiveScreen === 'review' && canSeeAudit && <AuditReviewView />}
            {effectiveScreen === 'website' && canSeeWebsiteSync && <WebsiteSyncView />}
          </>
        )}

        {effectiveScreen === 'team' && canSeeTeam && <TeamPermissionsView />}
        {effectiveScreen === 'properties' && canSeePropertySettings && <PropertySettingsView />}

        {/* MORE HUB */}
        {effectiveScreen === 'more' && (
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">
                    Signed in as · {roleLabel}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                    <p className="text-lg font-bold text-[#111827] break-words">
                      {staffProfile?.displayName}
                    </p>
                    {!editingMyName && (
                      <button
                        type="button"
                        onClick={() => {
                          setMyNameInput(staffProfile?.displayName || '');
                          setEditingMyName(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[28px] text-xs font-semibold text-slate-600 hover:text-[#111827] bg-white border border-slate-200 hover:border-slate-400 rounded-md"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Change Name</span>
                      </button>
                    )}
                  </div>
                  <p className="text-xs font-medium text-slate-500 mt-0.5 break-words">
                    {staffProfile?.username || staffProfile?.email}
                    {activeProperty ? ` · ${activeProperty.name}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-2 px-4 min-h-[40px] bg-white border border-red-200 hover:bg-red-50 text-red-700 text-sm font-semibold rounded-lg shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
              </div>

              {editingMyName && (
                <form
                  onSubmit={handleSaveMyName}
                  className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    required
                    autoFocus
                    maxLength={120}
                    placeholder="Enter your name"
                    value={myNameInput}
                    onChange={(e) => setMyNameInput(e.target.value)}
                    className="flex-1 min-w-[180px] min-h-[40px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={savingMyName || !myNameInput.trim()}
                      className="px-4 min-h-[40px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
                    >
                      {savingMyName ? 'Saving…' : 'Save Name'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingMyName(false)}
                      className="px-3 min-h-[40px] bg-white border border-slate-200 text-slate-600 text-xs font-semibold rounded-lg"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white overflow-hidden">
              {canSeePropertySettings && (
                <button
                  type="button"
                  onClick={() => navigateTo('properties')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span className="w-9 h-9 rounded-lg border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <Building2 className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">
                      Property Settings ({properties.length})
                    </p>
                    <p className="text-xs text-slate-500">
                      Starter setup, property names &amp; optional Jacuzzi toggle
                    </p>
                  </div>
                </button>
              )}

              {activePropertyId && (
                <button
                  type="button"
                  onClick={() => navigateTo('checklist')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                      todayChecklistSummary.done === todayChecklistSummary.total
                        ? 'border-[#0E5A45]/30 bg-[#0E5A45]/10 text-[#0E5A45]'
                        : 'border-slate-200 text-slate-700'
                    }`}
                  >
                    <ClipboardCheck className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">
                      Daily Checklist ({todayChecklistSummary.done}/{todayChecklistSummary.total})
                    </p>
                    <p className="text-xs text-slate-500">
                      Daily property checks &amp; handover notes
                    </p>
                    {todayChecklistSummary.hasNote && (
                      <p className="text-xs font-medium text-amber-700 mt-0.5">
                        Management attention note logged today
                      </p>
                    )}
                  </div>
                </button>
              )}

              {activePropertyId && jacuzziEnabled && (
                <button
                  type="button"
                  onClick={() => navigateTo('hottub')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span className="w-9 h-9 rounded-lg border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <Waves className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">Jacuzzi</p>
                    <p className="text-xs text-slate-500">
                      Schedule &amp; track Jacuzzi sessions for {activeProperty?.name}
                    </p>
                  </div>
                </button>
              )}

              {activePropertyId && canSeeAudit && (
                <button
                  type="button"
                  onClick={() => navigateTo('review')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                      auditAlertCount > 0
                        ? 'border-amber-300 bg-amber-50 text-amber-700'
                        : 'border-slate-200 text-slate-700'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">
                      Flags &amp; Deletions
                      {auditAlertCount > 0 ? ` (${auditAlertCount})` : ''}
                    </p>
                    <p className="text-xs text-slate-500">
                      Review edits, double entries &amp; deleted items
                    </p>
                  </div>
                </button>
              )}

              {activePropertyId && (
                <button
                  type="button"
                  onClick={() => navigateTo('customers')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span className="w-9 h-9 rounded-lg border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">Guest List</p>
                    <p className="text-xs text-slate-500">Saved guest names &amp; phones</p>
                  </div>
                </button>
              )}

              {activePropertyId && (
                <button
                  type="button"
                  onClick={() => navigateTo('maintenance')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span className="w-9 h-9 rounded-lg border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <Wrench className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">
                      Repairs &amp; Contacts
                      {openRepairsCount > 0 ? ` (${openRepairsCount})` : ''}
                    </p>
                    <p className="text-xs text-slate-500">
                      Log repairs, track fixes &amp; emergency numbers
                    </p>
                  </div>
                </button>
              )}

              {canSeeTeam && (
                <button
                  type="button"
                  onClick={() => navigateTo('team')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span className="w-9 h-9 rounded-lg border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">
                      Staff &amp; Logins
                      {pendingReqCount > 0 ? ` (${pendingReqCount})` : ''}
                    </p>
                    <p className="text-xs text-slate-500">
                      Add &amp; manage team logins, roles &amp; assigned properties
                    </p>
                  </div>
                </button>
              )}

              {activePropertyId && canSeeWebsiteSync && (
                <button
                  type="button"
                  onClick={() => navigateTo('website')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span className="w-9 h-9 rounded-lg border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <Globe className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">
                      Website Sync ({activeProperty?.name || 'Property'})
                    </p>
                    <p className="text-xs text-slate-500">
                      Live availability feed &amp; website integration prompt
                    </p>
                  </div>
                </button>
              )}

              {activePropertyId && canSeeBackups && (
                <button
                  type="button"
                  onClick={() => navigateTo('backups')}
                  className="w-full p-4 hover:bg-slate-50 active:bg-slate-100/70 transition-colors text-left flex items-center gap-3.5"
                >
                  <span className="w-9 h-9 rounded-lg border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <HardDriveDownload className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827]">Save Backup</p>
                    <p className="text-xs text-slate-500">
                      Download or restore a copy for {activeProperty?.name || 'this property'}
                    </p>
                  </div>
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation — Raised cleanly above iPhone home swipe bar */}
      <nav
        aria-label="Main navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-1.5 pt-1 pb-[max(18px,calc(env(safe-area-inset-bottom)+10px))]"
      >
        <div
          className="grid items-center h-[56px]"
          style={{
            gridTemplateColumns: `repeat(${primaryTabs.length}, minmax(0, 1fr))`,
          }}
        >
          {primaryTabs.map((item) => {
            const Icon = item.icon;
            const active = activePrimaryId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`flex flex-col items-center justify-center min-h-[46px] rounded-lg px-1 ${
                  active ? 'text-[#111827] font-bold' : 'text-slate-400 font-medium'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] mt-1 whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AuthGate>
          <VismaDataProvider>
            <WorkspaceShell />
          </VismaDataProvider>
        </AuthGate>
      </AuthProvider>
    </ErrorBoundary>
  );
}
