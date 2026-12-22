import React, { useMemo, useState } from 'react';
import {
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  max as maxDate,
  min as minDate,
  parseISO,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { Check, Download, FileDown } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import { downloadReportPdf } from '../lib/reportPdf';
import {
  ApartmentUnit,
  Booking,
  calculateStayPricing,
  canViewMoreDurations,
  compareUnitsNaturally,
  ExpenseCategory,
  formatCurrency,
  getBookingSaleDate,
  getExpenseCategoryLabel,
  isExtensionBooking,
  normalizeExpenseCategory,
} from '../types/visma';

type PeriodId = 'today' | 'this_week' | 'this_month' | 'all_time' | 'custom';
type ReportScope = 'full' | 'serviced' | 'unfurnished';

const PIE_COLORS = ['#0E5A45', '#111827', '#64748B', '#94A3B8', '#CBD5E1'];
const EXPENSE_PIE_COLORS = ['#111827', '#0E5A45', '#475569', '#94A3B8', '#CBD5E1'];

function compactAxisAmount(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

interface RoomStatRow {
  unit: ApartmentUnit;
  stayCount: number;
  nights: number;
  occPct: number;
  avgRate: number;
  billed: number;
  received: number;
  balance: number;
}

export function ReportsView() {
  const { staffProfile } = useAuth();
  const {
    activeProperty,
    activePropertyId,
    activeCurrency,
    jacuzziEnabled,
    units,
    bookings,
    hotTubBookings,
    expenses,
    maintenanceTickets,
    customExpenseCategories,
  } = useVismaData();

  const canSeeMoreDurations = canViewMoreDurations(staffProfile);
  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const monthStartIso = format(startOfMonth(new Date()), 'yyyy-MM-dd');

  const [period, setPeriod] = useState<PeriodId>(() =>
    canViewMoreDurations(staffProfile) ? 'this_month' : 'today',
  );
  const [reportScope, setReportScope] = useState<ReportScope>('full');
  const [pdfSaved, setPdfSaved] = useState(false);
  const [customStart, setCustomStart] = useState(monthStartIso);
  const [customEnd, setCustomEnd] = useState(todayIso);
  const effectivePeriod: PeriodId = canSeeMoreDurations
    ? period
    : period === 'today' || period === 'this_week'
      ? period
      : 'today';

  const dateRange = useMemo(() => {
    const now = new Date();
    const tIso = format(now, 'yyyy-MM-dd');
    if (effectivePeriod === 'today') {
      return {
        label: `Today · ${format(now, 'EEE, d MMM yyyy')}`,
        shortLabel: `Today (${format(now, 'd MMM')})`,
        start: now,
        end: now,
        startIso: tIso,
        endIso: tIso,
        daysCount: 1,
      };
    }
    if (effectivePeriod === 'this_week') {
      const start = startOfWeek(now, { weekStartsOn: 1 });
      const end = endOfWeek(now, { weekStartsOn: 1 });
      const label = `${format(start, 'd MMM')} – ${format(end, 'd MMM yyyy')}`;
      return {
        label: `This Week · ${label}`,
        shortLabel: `This Week (${format(start, 'd MMM')}–${format(end, 'd MMM')})`,
        start,
        end,
        startIso: format(start, 'yyyy-MM-dd'),
        endIso: format(end, 'yyyy-MM-dd'),
        daysCount: 7,
      };
    }
    if (effectivePeriod === 'this_month') {
      const start = startOfMonth(now);
      const end = endOfMonth(now);
      return {
        label: `This Month · ${format(start, 'd MMM')} – ${format(end, 'd MMM yyyy')}`,
        shortLabel: format(now, 'MMMM yyyy'),
        start,
        end,
        startIso: format(start, 'yyyy-MM-dd'),
        endIso: format(end, 'yyyy-MM-dd'),
        daysCount: differenceInCalendarDays(end, start) + 1,
      };
    }
    if (effectivePeriod === 'custom') {
      const startIso = customStart <= customEnd ? customStart : customEnd;
      const endIso = customStart <= customEnd ? customEnd : customStart;
      const sDate = parseISO(startIso);
      const eDate = parseISO(endIso);
      const rangeText =
        startIso === endIso
          ? format(sDate, 'd MMM yyyy')
          : `${format(sDate, 'd MMM yyyy')} – ${format(eDate, 'd MMM yyyy')}`;
      return {
        label: `Custom Range · ${rangeText}`,
        shortLabel: rangeText,
        start: sDate,
        end: eDate,
        startIso,
        endIso,
        daysCount: Math.max(1, differenceInCalendarDays(eDate, sDate) + 1),
      };
    }
    const allDates: string[] = [];
    for (const b of bookings) {
      if (!b.isDeleted && b.status !== 'cancelled') {
        const dt = getBookingSaleDate(b);
        if (dt) allDates.push(dt);
      }
    }
    for (const h of hotTubBookings) {
      if (!h.isDeleted && h.status !== 'cancelled' && h.date) allDates.push(h.date);
    }
    for (const e of expenses) {
      if (!e.isDeleted && e.date) allDates.push(e.date);
    }
    allDates.sort();

    let allTimeLabel = 'All Time';
    let allTimeShort = 'All Time';
    if (allDates.length > 0) {
      const firstIso = allDates[0];
      const lastIso = allDates[allDates.length - 1];
      const rangeText =
        firstIso === lastIso
          ? format(parseISO(firstIso), 'd MMM yyyy')
          : `${format(parseISO(firstIso), 'd MMM yyyy')} – ${format(parseISO(lastIso), 'd MMM yyyy')}`;
      allTimeLabel = `All Time · ${rangeText}`;
      allTimeShort = rangeText;
    }

    return {
      label: allTimeLabel,
      shortLabel: allTimeShort,
      start: null as Date | null,
      end: null as Date | null,
      startIso: allDates[0] || '',
      endIso: allDates[allDates.length - 1] || '',
      daysCount: 0,
    };
  }, [effectivePeriod, customStart, customEnd, bookings, hotTubBookings, expenses]);

  const inPeriod = (iso: string) => {
    if (effectivePeriod === 'all_time') return true;
    return iso >= dateRange.startIso && iso <= dateRange.endIso;
  };

  const report = useMemo(() => {
    const activeBookings = bookings.filter((b) => !b.isDeleted && b.status !== 'cancelled');
    const tIso = format(new Date(), 'yyyy-MM-dd');

    const periodFinancialBookings = activeBookings.filter((b) =>
      inPeriod(getBookingSaleDate(b)),
    );
    const periodStayBookings = activeBookings.filter((b) => {
      if (effectivePeriod === 'all_time') return true;
      if (effectivePeriod === 'today') {
        return b.checkIn <= tIso && b.checkOut > tIso;
      }
      return b.checkIn <= dateRange.endIso && b.checkOut > dateRange.startIso;
    });

    const periodHotTub = hotTubBookings.filter(
      (h) => !h.isDeleted && h.status !== 'cancelled' && inPeriod(h.date),
    );
    const periodExpenses = expenses.filter((e) => !e.isDeleted && inPeriod(e.date));

    const unitTypeById = new Map<string, 'serviced' | 'unfurnished'>();
    for (const u of units) {
      unitTypeById.set(u.id, u.unitType === 'unfurnished' ? 'unfurnished' : 'serviced');
    }

    let servicedBilled = 0;
    let servicedCashIn = 0;
    let servicedFinNights = 0;
    let unfurnishedBilled = 0;
    let unfurnishedCashIn = 0;
    let unfurnishedFinNights = 0;

    const servicedBookings: Booking[] = [];
    const unfurnishedBookings: Booking[] = [];

    for (const b of periodFinancialBookings) {
      const uType = unitTypeById.get(b.unitId) || 'serviced';
      if (uType === 'unfurnished') {
        unfurnishedBilled += b.totalAmount || 0;
        unfurnishedCashIn += b.amountPaid || 0;
        unfurnishedFinNights += b.nights || 0;
        unfurnishedBookings.push(b);
      } else {
        servicedBilled += b.totalAmount || 0;
        servicedCashIn += b.amountPaid || 0;
        servicedFinNights += b.nights || 0;
        servicedBookings.push(b);
      }
    }

    servicedBookings.sort((a, b) => getBookingSaleDate(b).localeCompare(getBookingSaleDate(a)));
    unfurnishedBookings.sort((a, b) =>
      getBookingSaleDate(b).localeCompare(getBookingSaleDate(a)),
    );

    const roomBilled = servicedBilled + unfurnishedBilled;
    const roomCashIn = servicedCashIn + unfurnishedCashIn;
    const roomOwed = periodFinancialBookings.reduce(
      (sum, b) => sum + Math.max(0, (b.totalAmount || 0) - (b.amountPaid || 0)),
      0,
    );

    const hotTubBilled = periodHotTub
      .filter((h) => h.paymentStatus !== 'complimentary')
      .reduce((sum, h) => sum + (h.fee || 0), 0);
    const hotTubCashIn = periodHotTub
      .filter((h) => h.paymentStatus === 'paid')
      .reduce((sum, h) => sum + (h.fee || 0), 0);
    const hotTubOwed = periodHotTub
      .filter((h) => h.paymentStatus === 'pending_credit')
      .reduce((sum, h) => sum + (h.fee || 0), 0);

    const expensesPaid = periodExpenses
      .filter((e) => e.paymentStatus === 'paid')
      .reduce((sum, e) => sum + (e.amount || 0), 0);
    const expensesUnpaid = periodExpenses
      .filter((e) => e.paymentStatus === 'unpaid_credit')
      .reduce((sum, e) => sum + (e.amount || 0), 0);
    const expensesTotal = expensesPaid + expensesUnpaid;

    const totalBilled = roomBilled + hotTubBilled;
    const profit = totalBilled - expensesTotal;
    const totalCashIn = roomCashIn + hotTubCashIn;
    const cashFlow = totalCashIn - expensesPaid;
    const totalGuestOwed = roomOwed + hotTubOwed;
    const collectionPct =
      totalBilled > 0 ? Math.min(100, Math.round((totalCashIn / totalBilled) * 100)) : 0;
    const profitMarginPct =
      totalBilled > 0 ? Math.round((profit / totalBilled) * 100) : 0;
    const expenseRatioPct =
      totalBilled > 0 ? Math.round((expensesTotal / totalBilled) * 100) : 0;

    let effectiveDays = dateRange.daysCount;
    if (effectivePeriod === 'all_time') {
      const dates: string[] = [];
      for (const b of activeBookings) {
        const dt = getBookingSaleDate(b);
        if (dt) dates.push(dt);
      }
      for (const e of expenses) if (!e.isDeleted && e.date) dates.push(e.date);
      dates.sort();
      if (dates.length > 0) {
        effectiveDays = Math.max(1, differenceInCalendarDays(new Date(), parseISO(dates[0])) + 1);
      } else {
        effectiveDays = 1;
      }
    }

    const unitStats: RoomStatRow[] = [...units]
      .sort(compareUnitsNaturally)
      .map((u) => {
        const stayList = periodStayBookings.filter((b) => b.unitId === u.id);
        const finList = periodFinancialBookings.filter((b) => b.unitId === u.id);
        let nights = 0;
        for (const b of stayList) {
          if (effectivePeriod === 'today') {
            nights += 1;
          } else if (dateRange.start && dateRange.end) {
            const bStart = parseISO(b.checkIn);
            const bEnd = parseISO(b.checkOut);
            const overlapStart = maxDate([bStart, dateRange.start]);
            const overlapEnd = minDate([bEnd, new Date(dateRange.end.getTime() + 86400000)]);
            const n = differenceInCalendarDays(overlapEnd, overlapStart);
            if (n > 0) nights += n;
          } else {
            nights += b.nights || 0;
          }
        }
        const cappedNights = effectiveDays > 0 ? Math.min(nights, effectiveDays) : nights;
        const occPct =
          effectiveDays > 0 ? Math.min(100, Math.round((cappedNights / effectiveDays) * 100)) : 0;
        const billed = finList.reduce((sum, b) => sum + (b.totalAmount || 0), 0);
        const received = finList.reduce((sum, b) => sum + (b.amountPaid || 0), 0);
        const balance = Math.max(0, billed - received);
        const isUnfurnishedUnit = u.unitType === 'unfurnished';
        const finBillingUnits = finList.reduce(
          (sum, b) =>
            sum +
            calculateStayPricing(b.checkIn, b.checkOut, 1, u.unitType).billingUnits,
          0,
        );
        const avgRate =
          finBillingUnits > 0
            ? Math.round(billed / finBillingUnits)
            : isUnfurnishedUnit
              ? 0
              : 0;

        return {
          unit: u,
          stayCount: finList.length,
          nights,
          occPct,
          avgRate,
          billed,
          received,
          balance,
        };
      });

    const servicedRooms = unitStats.filter(
      (r) => (r.unit.unitType || 'serviced') === 'serviced',
    );
    const unfurnishedRooms = unitStats.filter((r) => r.unit.unitType === 'unfurnished');

    const servicedNights = servicedRooms.reduce((s, r) => s + r.nights, 0);
    const unfurnishedNights = unfurnishedRooms.reduce((s, r) => s + r.nights, 0);
    const totalUnitNights = servicedNights + unfurnishedNights;

    const servicedOccPct =
      servicedRooms.length > 0 && effectiveDays > 0
        ? Math.min(100, Math.round((servicedNights / (servicedRooms.length * effectiveDays)) * 100))
        : 0;
    const unfurnishedOccPct =
      unfurnishedRooms.length > 0 && effectiveDays > 0
        ? Math.min(
            100,
            Math.round((unfurnishedNights / (unfurnishedRooms.length * effectiveDays)) * 100),
          )
        : 0;
    const totalAvailableRoomNights = units.length * Math.max(1, effectiveDays);
    const overallOccupancyPct =
      totalAvailableRoomNights > 0
        ? Math.min(100, Math.round((totalUnitNights / totalAvailableRoomNights) * 100))
        : 0;

    const servicedAvgRate =
      servicedFinNights > 0 ? Math.round(servicedBilled / servicedFinNights) : 0;
    const unfurnishedBillingMonths = unfurnishedBookings.reduce(
      (sum, b) => sum + calculateStayPricing(b.checkIn, b.checkOut, 1, 'unfurnished').billingUnits,
      0,
    );
    const unfurnishedAvgRate =
      unfurnishedBillingMonths > 0 ? Math.round(unfurnishedBilled / unfurnishedBillingMonths) : 0;
    const totalFinNights = servicedFinNights + unfurnishedFinNights;
    const avgNightlyRate = totalFinNights > 0 ? Math.round(roomBilled / totalFinNights) : 0;

    const servicedBalance = Math.max(0, servicedBilled - servicedCashIn);
    const unfurnishedBalance = Math.max(0, unfurnishedBilled - unfurnishedCashIn);

    const servicedCollectionPct =
      servicedBilled > 0 ? Math.min(100, Math.round((servicedCashIn / servicedBilled) * 100)) : 0;
    const unfurnishedCollectionPct =
      unfurnishedBilled > 0
        ? Math.min(100, Math.round((unfurnishedCashIn / unfurnishedBilled) * 100))
        : 0;

    const topRoom = [...unitStats]
      .filter((r) => r.billed > 0 || r.nights > 0)
      .sort((a, b) => b.billed - a.billed || b.nights - a.nights)[0];

    // Performance Trend Over Time (Replaces redundant 4-bar Money Overview chart!)
    // - For This Week / This Month / Custom (2–31 days): Daily Cash Collected vs Expenses
    // - For All Time / Custom > 31 days: Monthly Cash Collected vs Expenses
    // - For Today: Stacked Collected vs Still Owed across active rooms
    const trendData: { label: string; collected: number; expenses: number }[] = [];
    const occupancyTrendByScope = {
      serviced: [] as { label: string; occupied: number }[],
      unfurnished: [] as { label: string; occupied: number }[],
    };

    const servicedUnitIds = new Set(servicedRooms.map((r) => r.unit.id));
    const unfurnishedUnitIds = new Set(unfurnishedRooms.map((r) => r.unit.id));

    if (
      dateRange.start &&
      dateRange.end &&
      dateRange.daysCount >= 2 &&
      dateRange.daysCount <= 31
    ) {
      const days = eachDayOfInterval({ start: dateRange.start, end: dateRange.end });
      const labelFmt = dateRange.daysCount <= 7 ? 'EEE d' : 'd MMM';
      for (const d of days) {
        const iso = format(d, 'yyyy-MM-dd');
        const label = format(d, labelFmt);
        let dayCollected = 0;
        for (const b of periodFinancialBookings) {
          if (getBookingSaleDate(b) === iso) dayCollected += b.amountPaid || 0;
        }
        for (const h of periodHotTub) {
          if (h.date === iso && h.paymentStatus === 'paid') dayCollected += h.fee || 0;
        }
        const dayExpenses = periodExpenses
          .filter((e) => e.date === iso)
          .reduce((s, e) => s + (e.amount || 0), 0);

        trendData.push({ label, collected: dayCollected, expenses: dayExpenses });

        let sOcc = 0;
        let uOcc = 0;
        for (const b of periodStayBookings) {
          if (b.checkIn <= iso && b.checkOut > iso) {
            if (servicedUnitIds.has(b.unitId)) sOcc += 1;
            else if (unfurnishedUnitIds.has(b.unitId)) uOcc += 1;
          }
        }
        occupancyTrendByScope.serviced.push({ label, occupied: sOcc });
        occupancyTrendByScope.unfurnished.push({ label, occupied: uOcc });
      }
    } else if (effectivePeriod === 'all_time' || dateRange.daysCount > 31) {
      const monthMap = new Map<
        string,
        { collected: number; expenses: number; sNights: number; uNights: number }
      >();
      const ensureMonth = (ym: string) => {
        if (!monthMap.has(ym)) {
          monthMap.set(ym, { collected: 0, expenses: 0, sNights: 0, uNights: 0 });
        }
        return monthMap.get(ym)!;
      };
      for (const b of periodFinancialBookings) {
        const saleDt = getBookingSaleDate(b);
        if (!saleDt) continue;
        const m = ensureMonth(saleDt.slice(0, 7));
        m.collected += b.amountPaid || 0;
        if (servicedUnitIds.has(b.unitId)) m.sNights += b.nights || 0;
        else if (unfurnishedUnitIds.has(b.unitId)) m.uNights += b.nights || 0;
      }
      for (const h of periodHotTub) {
        if (!h.date || h.paymentStatus !== 'paid') continue;
        const m = ensureMonth(h.date.slice(0, 7));
        m.collected += h.fee || 0;
      }
      for (const e of periodExpenses) {
        if (!e.date) continue;
        const m = ensureMonth(e.date.slice(0, 7));
        m.expenses += e.amount || 0;
      }
      const sortedMonths = Array.from(monthMap.entries()).sort(([a], [b]) => a.localeCompare(b));
      for (const [ym, vals] of sortedMonths) {
        const label = format(parseISO(`${ym}-01`), 'MMM yy');
        trendData.push({ label, collected: vals.collected, expenses: vals.expenses });
        occupancyTrendByScope.serviced.push({ label, occupied: vals.sNights });
        occupancyTrendByScope.unfurnished.push({ label, occupied: vals.uNights });
      }
    }

    // Stacked Unit Earnings & Collection (Cash Collected vs Still Owed per Unit)
    const buildRoomCollectionChart = (rows: RoomStatRow[]) =>
      rows.map((r) => ({
        code: r.unit.code,
        collected: r.received,
        owed: r.balance,
        billed: r.billed,
        type: r.unit.unitType === 'unfurnished' ? 'Rental' : 'Apartment',
      }));

    const allRoomCollectionChart = buildRoomCollectionChart(unitStats);
    const servicedRoomCollectionChart = buildRoomCollectionChart(servicedRooms);
    const unfurnishedRoomCollectionChart = buildRoomCollectionChart(unfurnishedRooms);

    // Income sources for Donut Chart
    const incomeSources = [
      { name: 'Apartments', value: servicedBilled },
      { name: 'Rentals', value: unfurnishedBilled },
      ...(jacuzziEnabled || hotTubBilled > 0 ? [{ name: 'Jacuzzi', value: hotTubBilled }] : []),
    ]
      .filter((s) => s.value > 0)
      .map((s) => ({
        ...s,
        share: totalBilled > 0 ? Math.round((s.value / totalBilled) * 100) : 0,
      }))
      .sort((a, b) => b.value - a.value);

    // Expenses by category (includes custom categories!)
    const catMap = new Map<
      ExpenseCategory,
      { count: number; paid: number; unpaid: number; total: number }
    >();
    for (const e of periodExpenses) {
      const cat = normalizeExpenseCategory(e.category);
      const cur = catMap.get(cat) || { count: 0, paid: 0, unpaid: 0, total: 0 };
      cur.count += 1;
      if (e.paymentStatus === 'unpaid_credit') cur.unpaid += e.amount || 0;
      else cur.paid += e.amount || 0;
      cur.total += e.amount || 0;
      catMap.set(cat, cur);
    }
    const expenseByCategory = Array.from(catMap.entries())
      .map(([cat, stats]) => ({
        category: cat,
        label: getExpenseCategoryLabel(cat, customExpenseCategories),
        ...stats,
        share: expensesTotal > 0 ? Math.round((stats.total / expensesTotal) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    // Top 4 expense categories individually + combined "Others" slice for clean visual breakdown
    const topExpenseSlices = (() => {
      if (expenseByCategory.length <= 4) {
        return expenseByCategory.map((c) => ({
          name: c.label,
          value: c.total,
          share: c.share,
        }));
      }
      const top4 = expenseByCategory.slice(0, 4).map((c) => ({
        name: c.label,
        value: c.total,
        share: c.share,
      }));
      const rest = expenseByCategory.slice(4);
      const restTotal = rest.reduce((sum, c) => sum + c.total, 0);
      if (restTotal > 0) {
        top4.push({
          name: `Others (${rest.length})`,
          value: restTotal,
          share: expensesTotal > 0 ? Math.round((restTotal / expensesTotal) * 100) : 0,
        });
      }
      return top4;
    })();

    const openTicketsCount = maintenanceTickets.filter(
      (t) => !t.isDeleted && t.status !== 'resolved',
    ).length;
    const resolvedTicketsCount = maintenanceTickets.filter(
      (t) => !t.isDeleted && t.status === 'resolved',
    ).length;

    // Staff activity
    const staffMap = new Map<
      string,
      { bookingsCount: number; bookingValue: number; expensesCount: number; expenseValue: number }
    >();
    const ensureStaff = (name: string) => {
      const key = name.trim() || 'Not recorded';
      if (!staffMap.has(key)) {
        staffMap.set(key, {
          bookingsCount: 0,
          bookingValue: 0,
          expensesCount: 0,
          expenseValue: 0,
        });
      }
      return staffMap.get(key)!;
    };
    for (const b of periodFinancialBookings) {
      const s = ensureStaff(b.loggedBy || '');
      s.bookingsCount += 1;
      s.bookingValue += b.totalAmount || 0;
    }
    for (const e of periodExpenses) {
      const s = ensureStaff(e.loggedBy || '');
      s.expensesCount += 1;
      s.expenseValue += e.amount || 0;
    }
    const staffActivity = Array.from(staffMap.entries())
      .map(([name, stats]) => ({ name, ...stats }))
      .sort((a, b) => b.bookingsCount + b.expensesCount - (a.bookingsCount + a.expensesCount));

    // Plain-English takeaways for Full Property
    const fullTakeaways: string[] = [];
    if (units.length > 0) {
      fullTakeaways.push(
        `Overall occupancy is ${overallOccupancyPct}% (${totalUnitNights} unit-nights sold).`,
      );
      fullTakeaways.push(
        `Apartments are at ${servicedOccPct}% occupancy (${formatCurrency(servicedBilled)} sales) and Rentals are at ${unfurnishedOccPct}% (${formatCurrency(unfurnishedBilled)} sales).`,
      );
    }
    if (totalBilled > 0) {
      const topNote = topRoom
        ? ` Top-earning room is ${topRoom.unit.code} (${formatCurrency(topRoom.billed)}).`
        : '';
      fullTakeaways.push(
        totalGuestOwed === 0
          ? `All sales (${formatCurrency(totalBilled)}) are paid.${topNote}`
          : `${collectionPct}% of sales paid, with ${formatCurrency(totalGuestOwed)} still unpaid.${topNote}`,
      );
    }
    if (expensesTotal > 0) {
      const biggestCost = expenseByCategory[0];
      const expenseSettleNote =
        expensesUnpaid === 0
          ? 'All expenses are paid.'
          : `${formatCurrency(expensesUnpaid)} remains unpaid.`;
      fullTakeaways.push(
        `Largest expense category is ${biggestCost.label} at ${formatCurrency(biggestCost.total)} (${biggestCost.share}% of expenses). ${expenseSettleNote}`,
      );
    }
    if (totalBilled > 0 || expensesTotal > 0) {
      const cashNote =
        cashFlow === profit
          ? 'Cash flow matches profit.'
          : `Cash flow is ${formatCurrency(cashFlow)}.`;
      fullTakeaways.push(
        `Profit is ${formatCurrency(profit)}${totalBilled > 0 ? ` (${profitMarginPct}% margin)` : ''}. ${cashNote}`,
      );
    }

    const buildScopeTakeaways = (
      label: string,
      singularLabel: string,
      rows: RoomStatRow[],
      occ: number,
      nights: number,
      billed: number,
      cashIn: number,
      balance: number,
      collPct: number,
      avgRate: number,
      rateUnit: 'night' | 'month',
    ) => {
      const lines: string[] = [];
      lines.push(
        `${label} achieved ${occ}% occupancy across ${rows.length} ${rows.length === 1 ? singularLabel.toLowerCase() : label.toLowerCase()} (${nights} unit-nights sold).`,
      );
      if (billed > 0) {
        const best = [...rows].sort((a, b) => b.billed - a.billed || b.nights - a.nights)[0];
        lines.push(
          balance === 0
            ? `Total sales were ${formatCurrency(billed)}${avgRate > 0 ? ` (average ${formatCurrency(avgRate)}/${rateUnit})` : ''}, all paid.`
            : `Total sales were ${formatCurrency(billed)}${avgRate > 0 ? ` (average ${formatCurrency(avgRate)}/${rateUnit})` : ''}, with ${formatCurrency(cashIn)} paid (${collPct}%) and ${formatCurrency(balance)} unpaid.`,
        );
        if (best && best.billed > 0) {
          lines.push(
            `Highest-earning ${singularLabel.toLowerCase()} was ${best.unit.code} at ${formatCurrency(best.billed)} (${best.nights} nights).`,
          );
        }
      } else {
        lines.push(`No sales recorded for ${label.toLowerCase()} in this period.`);
      }
      return lines;
    };

    const servicedTakeaways = buildScopeTakeaways(
      'Apartments',
      'Apartment',
      servicedRooms,
      servicedOccPct,
      servicedNights,
      servicedBilled,
      servicedCashIn,
      servicedBalance,
      servicedCollectionPct,
      servicedAvgRate,
      'night',
    );

    const unfurnishedTakeaways = buildScopeTakeaways(
      'Rentals',
      'Rental',
      unfurnishedRooms,
      unfurnishedOccPct,
      unfurnishedNights,
      unfurnishedBilled,
      unfurnishedCashIn,
      unfurnishedBalance,
      unfurnishedCollectionPct,
      unfurnishedAvgRate,
      'month',
    );

    return {
      servicedRooms,
      unfurnishedRooms,
      servicedBookings,
      unfurnishedBookings,
      servicedBilled,
      servicedCashIn,
      servicedBalance,
      servicedNights,
      servicedOccPct,
      servicedAvgRate,
      servicedCollectionPct,
      unfurnishedBilled,
      unfurnishedCashIn,
      unfurnishedBalance,
      unfurnishedNights,
      unfurnishedOccPct,
      unfurnishedAvgRate,
      unfurnishedCollectionPct,
      roomBilled,
      roomCashIn,
      hotTubBilled,
      hotTubCount: periodHotTub.length,
      expensesPaid,
      expensesUnpaid,
      expensesTotal,
      expensesCount: periodExpenses.length,
      periodExpenses: [...periodExpenses].sort((a, b) => b.date.localeCompare(a.date)),
      totalBilled,
      profit,
      profitMarginPct,
      expenseRatioPct,
      totalCashIn,
      cashFlow,
      totalGuestOwed,
      collectionPct,
      overallOccupancyPct,
      avgNightlyRate,
      trendData,
      occupancyTrendByScope,
      allRoomCollectionChart,
      servicedRoomCollectionChart,
      unfurnishedRoomCollectionChart,
      incomeSources,
      expenseByCategory,
      topExpenseSlices,
      unitStats,
      totalUnitNights,
      openTicketsCount,
      resolvedTicketsCount,
      staffActivity,
      fullTakeaways,
      servicedTakeaways,
      unfurnishedTakeaways,
    };
  }, [
    units,
    bookings,
    hotTubBookings,
    expenses,
    maintenanceTickets,
    customExpenseCategories,
    effectivePeriod,
    dateRange,
    jacuzziEnabled,
  ]);

  const propertyLabel = activeProperty?.name || 'Property';
  const propertySlug = activeProperty?.slug || activePropertyId || 'property';

  const reportDocTitle =
    reportScope === 'serviced'
      ? `JB Estates — ${propertyLabel} · Apartments Report`
      : reportScope === 'unfurnished'
        ? `JB Estates — ${propertyLabel} · Rentals Report`
        : `JB Estates — ${propertyLabel} · Property Report`;

  const exportReportCsv = () => {
    let rows: (string | number)[][];

    if (reportScope === 'serviced' || reportScope === 'unfurnished') {
      const isServiced = reportScope === 'serviced';
      const roomRows = isServiced ? report.servicedRooms : report.unfurnishedRooms;
      const stayRows = isServiced ? report.servicedBookings : report.unfurnishedBookings;
      const occ = isServiced ? report.servicedOccPct : report.unfurnishedOccPct;
      const nights = isServiced ? report.servicedNights : report.unfurnishedNights;
      const billed = isServiced ? report.servicedBilled : report.unfurnishedBilled;
      const cashIn = isServiced ? report.servicedCashIn : report.unfurnishedCashIn;
      const balance = isServiced ? report.servicedBalance : report.unfurnishedBalance;
      const avgRate = isServiced ? report.servicedAvgRate : report.unfurnishedAvgRate;

      rows = [
        [reportDocTitle, `Duration: ${dateRange.label}`],
        [],
        ['SUMMARY', 'VALUE'],
        [isServiced ? 'Apartments' : 'Rentals', roomRows.length],
        ['Occupancy Rate', `${occ}%`],
        ['Unit-Nights Sold', nights],
        [
          isServiced
            ? `Average Nightly Rate (${activeCurrency})`
            : `Average Monthly Rate (${activeCurrency})`,
          avgRate,
        ],
        [`Sales (${activeCurrency})`, billed],
        [`Paid (${activeCurrency})`, cashIn],
        [`Unpaid (${activeCurrency})`, balance],
        [],
        [isServiced ? 'APARTMENTS BREAKDOWN' : 'RENTALS BREAKDOWN'],
        [
          'Unit',
          'Occupancy %',
          'Nights',
          isServiced ? `Avg/Night (${activeCurrency})` : `Avg/Month (${activeCurrency})`,
          `Sales (${activeCurrency})`,
          `Paid (${activeCurrency})`,
          `Unpaid (${activeCurrency})`,
        ],
        ...roomRows.map((r) => [
          r.unit.code,
          `${r.occPct}%`,
          r.nights,
          r.avgRate,
          r.billed,
          r.received,
          r.balance,
        ]),
        [],
        ['STAYS IN PERIOD'],
        [
          'Room',
          'Guest',
          'Arrival',
          'Departure',
          'Nights',
          `Sales (${activeCurrency})`,
          `Paid (${activeCurrency})`,
          `Unpaid (${activeCurrency})`,
        ],
        ...stayRows.map((b) => [
          b.unitName,
          b.guestName,
          b.checkIn,
          b.checkOut,
          b.nights,
          b.totalAmount,
          b.amountPaid,
          Math.max(0, b.totalAmount - b.amountPaid),
        ]),
      ];
    } else {
      rows = [
        [reportDocTitle, `Duration: ${dateRange.label}`],
        [],
        ['OVERALL METRICS', 'VALUE'],
        ['Occupancy Rate', `${report.overallOccupancyPct}%`],
        ['Total Room-Nights', report.totalUnitNights],
        [`Sales (${activeCurrency})`, report.totalBilled],
        [`Paid (${activeCurrency})`, report.totalCashIn],
        ['Payment Rate', `${report.collectionPct}%`],
        [`Expenses (${activeCurrency})`, report.expensesTotal],
        [`Profit (${activeCurrency})`, report.profit],
        [`Cash Flow (${activeCurrency})`, report.cashFlow],
        [],
        [
          'APARTMENTS VS RENTALS',
          'Units',
          'Occupancy %',
          'Nights',
          `Sales (${activeCurrency})`,
          `Paid (${activeCurrency})`,
          `Unpaid (${activeCurrency})`,
        ],
        [
          'Apartments',
          report.servicedRooms.length,
          `${report.servicedOccPct}%`,
          report.servicedNights,
          report.servicedBilled,
          report.servicedCashIn,
          report.servicedBalance,
        ],
        [
          'Rentals',
          report.unfurnishedRooms.length,
          `${report.unfurnishedOccPct}%`,
          report.unfurnishedNights,
          report.unfurnishedBilled,
          report.unfurnishedCashIn,
          report.unfurnishedBalance,
        ],
        [],
        ['EXPENSES BY CATEGORY'],
        [
          'Category',
          'Entries',
          'Share',
          `Paid (${activeCurrency})`,
          `Unpaid (${activeCurrency})`,
          `Total (${activeCurrency})`,
        ],
        ...report.expenseByCategory.map((c) => [
          c.label,
          c.count,
          `${c.share}%`,
          c.paid,
          c.unpaid,
          c.total,
        ]),
        [],
        ['STAFF ACTIVITY'],
        [
          'Staff Member',
          'Bookings',
          `Sales Value (${activeCurrency})`,
          'Expenses',
          `Expense Value (${activeCurrency})`,
        ],
        ...report.staffActivity.map((s) => [
          s.name,
          s.bookingsCount,
          s.bookingValue,
          s.expensesCount,
          s.expenseValue,
        ]),
      ];
    }

    const csv = rows
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jb-estates-${propertySlug}-${reportScope === 'serviced' ? 'apartments' : reportScope === 'unfurnished' ? 'rentals' : 'full'}-report-${effectivePeriod}-${format(new Date(), 'yyyy-MM-dd')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const exportReportPdf = () => {
    const mapRooms = (rows: RoomStatRow[]) =>
      rows.map((r) => ({
        code: r.unit.code,
        occPct: r.occPct,
        nights: r.nights,
        avgRate: r.avgRate,
        billed: r.billed,
        received: r.received,
        balance: r.balance,
      }));

    downloadReportPdf({
      propertyName: propertyLabel,
      propertySlug,
      currency: activeCurrency,
      jacuzziEnabled,
      scope: reportScope,
      periodId: effectivePeriod,
      daysCount: dateRange.daysCount,
      title: reportDocTitle,
      durationLabel: dateRange.label,
      takeaways:
        reportScope === 'serviced'
          ? report.servicedTakeaways
          : reportScope === 'unfurnished'
            ? report.unfurnishedTakeaways
            : report.fullTakeaways,
      overallOccupancyPct: report.overallOccupancyPct,
      totalUnitNights: report.totalUnitNights,
      totalBilled: report.totalBilled,
      totalCashIn: report.totalCashIn,
      collectionPct: report.collectionPct,
      totalGuestOwed: report.totalGuestOwed,
      expensesTotal: report.expensesTotal,
      expensesPaid: report.expensesPaid,
      expensesUnpaid: report.expensesUnpaid,
      profit: report.profit,
      profitMarginPct: report.profitMarginPct,
      cashFlow: report.cashFlow,
      hotTubCount: report.hotTubCount,
      hotTubBilled: report.hotTubBilled,
      openTicketsCount: report.openTicketsCount,
      resolvedTicketsCount: report.resolvedTicketsCount,
      trendData: report.trendData,
      allRoomCollectionChart: report.allRoomCollectionChart,
      incomeSources: report.incomeSources,
      topExpenseSlices: report.topExpenseSlices,
      serviced: {
        rooms: mapRooms(report.servicedRooms),
        stays: report.servicedBookings,
        occPct: report.servicedOccPct,
        nights: report.servicedNights,
        avgRate: report.servicedAvgRate,
        billed: report.servicedBilled,
        cashIn: report.servicedCashIn,
        balance: report.servicedBalance,
        collectionPct: report.servicedCollectionPct,
        occupancyTrend: report.occupancyTrendByScope.serviced,
        roomChart: report.servicedRoomCollectionChart,
      },
      unfurnished: {
        rooms: mapRooms(report.unfurnishedRooms),
        stays: report.unfurnishedBookings,
        occPct: report.unfurnishedOccPct,
        nights: report.unfurnishedNights,
        avgRate: report.unfurnishedAvgRate,
        billed: report.unfurnishedBilled,
        cashIn: report.unfurnishedCashIn,
        balance: report.unfurnishedBalance,
        collectionPct: report.unfurnishedCollectionPct,
        occupancyTrend: report.occupancyTrendByScope.unfurnished,
        roomChart: report.unfurnishedRoomCollectionChart,
      },
      expenseByCategory: report.expenseByCategory.map((c) => ({
        label: c.label,
        count: c.count,
        share: c.share,
        paid: c.paid,
        unpaid: c.unpaid,
        total: c.total,
      })),
      expenseItems: report.periodExpenses.map((e) => ({
        date: e.date,
        title: e.title,
        categoryLabel: getExpenseCategoryLabel(e.category, customExpenseCategories),
        loggedBy: e.loggedBy || '',
        statusLabel: e.paymentStatus === 'unpaid_credit' ? 'Unpaid' : 'Paid',
        amount: e.amount || 0,
      })),
      staffActivity: report.staffActivity,
    });

    setPdfSaved(true);
    window.setTimeout(() => setPdfSaved(false), 2500);
  };

  const renderRoomTable = (
    title: string,
    rows: RoomStatRow[],
    subtotal: {
      occPct: number;
      nights: number;
      avgRate: number;
      billed: number;
      received: number;
      balance: number;
    },
    isMonthly = false,
  ) => (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100">
        <h3 className="text-sm sm:text-base font-bold text-[#111827]">{title}</h3>
        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
          {rows.length}{' '}
          {isMonthly
            ? rows.length === 1
              ? 'rental'
              : 'rentals'
            : rows.length === 1
              ? 'apartment'
              : 'apartments'}{' '}
          · {subtotal.occPct}% occupancy
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-slate-500 py-8 text-center">No rooms in this category.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[540px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-2.5 px-4">Room</th>
                <th className="py-2.5 px-3 text-right">Occ %</th>
                <th className="py-2.5 px-3 text-right">Nights</th>
                <th className="py-2.5 px-3 text-right">
                  {isMonthly ? 'Avg / Month' : 'Avg / Night'}
                </th>
                <th className="py-2.5 px-3 text-right">Sales</th>
                <th className="py-2.5 px-3 text-right">Paid</th>
                <th className="py-2.5 px-4 text-right">Unpaid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm tabular-nums">
              {rows.map((r) => (
                <tr key={r.unit.id} className="hover:bg-slate-50/60">
                  <td className="py-2.5 px-4 font-bold text-[#111827]">{r.unit.code}</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#111827]">
                    {r.occPct}%
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-700">{r.nights}</td>
                  <td className="py-2.5 px-3 text-right text-slate-600">
                    {r.avgRate > 0 ? formatCurrency(r.avgRate) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-medium text-[#111827]">
                    {formatCurrency(r.billed)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#0E5A45]">
                    {formatCurrency(r.received)}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-right font-semibold ${
                      r.balance > 0 ? 'text-amber-700' : 'text-slate-400'
                    }`}
                  >
                    {formatCurrency(r.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50/60 text-xs sm:text-sm font-bold tabular-nums text-[#111827]">
                <td className="py-3 px-4">Subtotal</td>
                <td className="py-3 px-3 text-right">{subtotal.occPct}%</td>
                <td className="py-3 px-3 text-right">{subtotal.nights}</td>
                <td className="py-3 px-3 text-right">
                  {subtotal.avgRate > 0 ? formatCurrency(subtotal.avgRate) : '—'}
                </td>
                <td className="py-3 px-3 text-right">{formatCurrency(subtotal.billed)}</td>
                <td className="py-3 px-3 text-right text-[#0E5A45]">
                  {formatCurrency(subtotal.received)}
                </td>
                <td className="py-3 px-4 text-right text-amber-700">
                  {formatCurrency(subtotal.balance)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );

  const renderDedicatedCategoryReport = (category: 'serviced' | 'unfurnished') => {
    const isServiced = category === 'serviced';
    const label = isServiced ? 'Apartments' : 'Rentals';
    const rooms = isServiced ? report.servicedRooms : report.unfurnishedRooms;
    const stays = isServiced ? report.servicedBookings : report.unfurnishedBookings;
    const occPct = isServiced ? report.servicedOccPct : report.unfurnishedOccPct;
    const nights = isServiced ? report.servicedNights : report.unfurnishedNights;
    const avgRate = isServiced ? report.servicedAvgRate : report.unfurnishedAvgRate;
    const billed = isServiced ? report.servicedBilled : report.unfurnishedBilled;
    const cashIn = isServiced ? report.servicedCashIn : report.unfurnishedCashIn;
    const balance = isServiced ? report.servicedBalance : report.unfurnishedBalance;
    const collPct = isServiced ? report.servicedCollectionPct : report.unfurnishedCollectionPct;
    const takeaways = isServiced ? report.servicedTakeaways : report.unfurnishedTakeaways;
    const occTrend = isServiced
      ? report.occupancyTrendByScope.serviced
      : report.occupancyTrendByScope.unfurnished;
    const roomChart = isServiced
      ? report.servicedRoomCollectionChart
      : report.unfurnishedRoomCollectionChart;
    const hasRoomChart = roomChart.some((r) => r.billed > 0);
    const hasOccTrend = occTrend.some((p) => p.occupied > 0);
    const unpaidStaysCount = stays.filter((b) => Math.max(0, b.totalAmount - b.amountPaid) > 0).length;

    return (
      <div className="space-y-6">
        {/* Category Scorecard — Zero redundant settled repetition */}
        <section className="print-avoid-break bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
            <div className="p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">Occupancy</p>
              <p className="tabular-nums text-xl font-bold text-[#111827]">{occPct}%</p>
              <p className="text-xs text-slate-500 tabular-nums">
                {nights} room-nights · {rooms.length} units
              </p>
            </div>

            <div className="p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">Sales</p>
              <p className="tabular-nums text-xl font-bold text-[#111827] break-words">
                {formatCurrency(billed)}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                {avgRate > 0
                  ? `Avg ${formatCurrency(avgRate)}/${isServiced ? 'night' : 'month'}`
                  : `${stays.length} stays`}
              </p>
            </div>

            <div className="p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">Payments</p>
              {billed === 0 ? (
                <>
                  <p className="text-xl font-bold text-slate-400">—</p>
                  <p className="text-xs text-slate-500">No sales yet</p>
                </>
              ) : balance === 0 ? (
                <>
                  <p className="text-xl font-bold text-[#0E5A45]">All paid</p>
                  <p className="text-xs text-slate-500">No unpaid balances</p>
                </>
              ) : (
                <>
                  <p className="tabular-nums text-xl font-bold text-amber-700 break-words">
                    {formatCurrency(balance)} unpaid
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {collPct}% paid · {unpaidStaysCount}{' '}
                    {unpaidStaysCount === 1 ? 'stay' : 'stays'} unpaid
                  </p>
                </>
              )}
            </div>
          </div>
        </section>

        {/* Key Takeaways */}
        <section className="print-avoid-break bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <h3 className="text-sm sm:text-base font-bold text-[#111827]">Key Takeaways</h3>
          <ul className="space-y-2.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
            {takeaways.map((line, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#111827] mt-2 shrink-0" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Charts Row: Occupancy Trend + Apartment Collected vs Owed */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="print-avoid-break bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-[#111827]">
                {effectivePeriod === 'all_time' || dateRange.daysCount > 31
                  ? 'Room-Nights Sold by Month'
                  : effectivePeriod === 'today'
                    ? "Today's Room Status"
                    : 'Rooms Occupied Each Day'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {effectivePeriod === 'today'
                  ? `${label} occupancy snapshot for today`
                  : `Booking demand across ${label.toLowerCase()}`}
              </p>
            </div>

            {effectivePeriod === 'today' ? (
              <div className="py-6 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-4 rounded-xl border border-slate-200">
                    <p className="text-xs text-slate-500">Occupied Today</p>
                    <p className="tabular-nums text-2xl font-bold text-[#0E5A45] mt-1">
                      {rooms.filter((r) => r.nights > 0).length}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl border border-slate-200">
                    <p className="text-xs text-slate-500">Available Today</p>
                    <p className="tabular-nums text-2xl font-bold text-[#111827] mt-1">
                      {rooms.filter((r) => r.nights === 0).length}
                    </p>
                  </div>
                </div>
              </div>
            ) : hasOccTrend ? (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={occTrend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                      width={32}
                    />
                    <Tooltip
                      formatter={(val: unknown) => [
                        Number(val) || 0,
                        effectivePeriod === 'all_time' || dateRange.daysCount > 31
                          ? 'Room-Nights'
                          : 'Rooms Occupied',
                      ]}
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#E2E8F0',
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      dataKey="occupied"
                      fill={isServiced ? '#0E5A45' : '#111827'}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-sm text-slate-500 py-10 text-center">
                No occupied nights recorded in this period.
              </p>
            )}
          </section>

          <section className="print-avoid-break bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-[#111827]">
                  Paid vs Unpaid by Room
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Paid and unpaid sales for each room
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#0E5A45]" />
                  Paid
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#D97706]" />
                  Unpaid
                </span>
              </div>
            </div>

            {hasRoomChart ? (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={roomChart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="code"
                      tick={{ fontSize: 11, fill: '#111827' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={compactAxisAmount}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                      width={48}
                    />
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [
                        formatCurrency(Number(val) || 0),
                        name === 'collected' ? 'Paid' : 'Unpaid',
                      ]}
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#E2E8F0',
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      dataKey="collected"
                      stackId="a"
                      fill="#0E5A45"
                      radius={[0, 0, 0, 0]}
                      maxBarSize={32}
                    />
                    <Bar
                      dataKey="owed"
                      stackId="a"
                      fill="#D97706"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-sm text-slate-500 py-10 text-center">
                No revenue billed for {label.toLowerCase()} in this period.
              </p>
            )}
          </section>
        </div>

        {/* Full Room Performance Table */}
        {renderRoomTable(
          `${label} Performance`,
          rooms,
          {
            occPct,
            nights,
            avgRate,
            billed,
            received: cashIn,
            balance,
          },
          !isServiced,
        )}

        {/* Stays Breakdown Table for This Category */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100">
            <h3 className="text-sm sm:text-base font-bold text-[#111827]">
              Stays Logged ({stays.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Bookings arriving during {dateRange.shortLabel.toLowerCase()}
            </p>
          </div>
          {stays.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No stays logged for {label.toLowerCase()} in this period.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[560px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-2.5 px-4">Room</th>
                    <th className="py-2.5 px-3">Guest</th>
                    <th className="py-2.5 px-3">Dates</th>
                    <th className="py-2.5 px-3 text-right">Sales</th>
                    <th className="py-2.5 px-3 text-right">Paid</th>
                    <th className="py-2.5 px-4 text-right">Unpaid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs sm:text-sm tabular-nums">
                  {stays.map((b) => {
                    const due = Math.max(0, b.totalAmount - b.amountPaid);
                    return (
                      <tr key={b.id} className="hover:bg-slate-50/60">
                        <td className="py-2.5 px-4 font-bold text-[#111827]">{b.unitName}</td>
                        <td className="py-2.5 px-3 font-medium text-[#111827]">{b.guestName}</td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {isExtensionBooking(b) ? 'Ext · ' : ''}
                          {format(parseISO(b.checkIn), 'd MMM')} –{' '}
                          {format(parseISO(b.checkOut), 'd MMM')} (
                          {
                            calculateStayPricing(
                              b.checkIn,
                              b.checkOut,
                              1,
                              isServiced ? 'serviced' : 'unfurnished',
                            ).unitLabel
                          }
                          )
                        </td>
                        <td className="py-2.5 px-3 text-right font-medium text-[#111827]">
                          {formatCurrency(b.totalAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-[#0E5A45]">
                          {formatCurrency(b.amountPaid)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-semibold ${
                            due > 0 ? 'text-amber-700' : 'text-slate-400'
                          }`}
                        >
                          {formatCurrency(due)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  };

  const hasTrendData = report.trendData.some((d) => d.collected > 0 || d.expenses > 0);
  const hasAllRoomRevenue = report.allRoomCollectionChart.some((r) => r.billed > 0);

  return (
    <div className="print-report space-y-5">
      {/* Duration Controls + Report Type Switcher + Share / Export Bar */}
      <div className="no-print space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            className={`grid ${
              canSeeMoreDurations ? 'grid-cols-5' : 'grid-cols-2'
            } sm:inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 w-full sm:w-fit`}
          >
            {(canSeeMoreDurations
              ? ([
                  { id: 'today', label: 'Today' },
                  { id: 'this_week', label: 'Week' },
                  { id: 'this_month', label: 'Month' },
                  { id: 'all_time', label: 'All' },
                  { id: 'custom', label: 'Select' },
                ] as const)
              : ([
                  { id: 'today', label: 'Today' },
                  { id: 'this_week', label: 'Week' },
                ] as const)
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-1.5 sm:px-3 min-h-[34px] text-[11px] sm:text-xs font-semibold rounded-md whitespace-nowrap text-center ${
                  effectivePeriod === p.id
                    ? 'bg-[#111827] text-white'
                    : 'text-slate-600 hover:text-[#111827]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={exportReportCsv}
              className="inline-flex items-center gap-1.5 px-3 min-h-[34px] bg-white border border-slate-200 hover:border-slate-400 text-[#111827] text-xs font-semibold rounded-lg"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={exportReportPdf}
              className="inline-flex items-center gap-1.5 px-3 min-h-[34px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
            >
              {pdfSaved ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>PDF Saved</span>
                </>
              ) : (
                <>
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Dedicated Report Selector: Full Property | Apartments | Rentals */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex flex-wrap bg-white border border-slate-200 rounded-lg p-0.5">
            {(
              [
                { id: 'full', label: 'Full Property' },
                { id: 'serviced', label: 'Apartments' },
                { id: 'unfurnished', label: 'Rentals' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setReportScope(s.id)}
                className={`px-3 min-h-[34px] text-xs font-semibold rounded-md whitespace-nowrap ${
                  reportScope === s.id
                    ? 'bg-[#0E5A45] text-white'
                    : 'text-slate-600 hover:text-[#111827]'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {canSeeMoreDurations && period === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <span>From</span>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="min-h-[34px] px-2 text-xs tabular-nums bg-white border border-slate-200 rounded-lg text-[#111827]"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <span>To</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="min-h-[34px] px-2 text-xs tabular-nums bg-white border border-slate-200 rounded-lg text-[#111827]"
                />
              </label>
            </div>
          )}
        </div>
      </div>

      {/* Report Document Title Header — Explicitly states generated report duration */}
      <div className="pb-3 border-b border-slate-200 space-y-1">
        <h2 className="text-lg sm:text-xl font-bold text-[#111827]">{reportDocTitle}</h2>
        <p className="text-sm font-semibold text-[#0E5A45] tabular-nums">
          Duration: {dateRange.label}
        </p>
        <p className="text-xs text-slate-400 tabular-nums">
          Generated {format(new Date(), 'd MMM yyyy, HH:mm')}
        </p>
      </div>

      {/* SEPARATE SERVICED OR UNFURNISHED REPORT */}
      {reportScope === 'serviced' && renderDedicatedCategoryReport('serviced')}
      {reportScope === 'unfurnished' && renderDedicatedCategoryReport('unfurnished')}

      {/* FULL PROPERTY REPORT */}
      {reportScope === 'full' && (
        <div className="space-y-6">
          {/* 1. PROPERTY HEALTH SCORECARD — Zero redundant repetition when settled */}
          <section className="print-avoid-break bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-100">
              <div className="p-4 space-y-1">
                <p className="text-xs font-medium text-slate-500">Occupancy</p>
                <p className="tabular-nums text-xl font-bold text-[#111827]">
                  {report.overallOccupancyPct}%
                </p>
                <p className="text-xs text-slate-500 tabular-nums">
                  {report.totalUnitNights} room-nights sold
                </p>
                {report.avgNightlyRate > 0 && (
                  <p className="text-xs text-slate-500 tabular-nums">
                    Avg {formatCurrency(report.avgNightlyRate)}/night
                  </p>
                )}
              </div>

              <div className="p-4 space-y-1">
                <p className="text-xs font-medium text-slate-500">Sales</p>
                <p className="tabular-nums text-xl font-bold text-[#111827] break-words">
                  {formatCurrency(report.totalBilled)}
                </p>
                {report.totalBilled === 0 ? (
                  <p className="text-xs text-slate-500">No sales yet</p>
                ) : report.totalGuestOwed === 0 ? (
                  <p className="text-xs text-[#0E5A45] font-semibold">All paid</p>
                ) : (
                  <>
                    <p className="text-xs text-amber-700 font-semibold tabular-nums">
                      Unpaid: {formatCurrency(report.totalGuestOwed)}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {report.collectionPct}% paid
                    </p>
                  </>
                )}
              </div>

              <div className="p-4 space-y-1">
                <p className="text-xs font-medium text-slate-500">Expenses</p>
                <p className="tabular-nums text-xl font-bold text-red-700 break-words">
                  {formatCurrency(report.expensesTotal)}
                </p>
                {report.expensesTotal === 0 ? (
                  <p className="text-xs text-slate-500">No expenses logged</p>
                ) : report.expensesUnpaid === 0 ? (
                  <>
                    <p className="text-xs text-[#0E5A45] font-semibold">All paid</p>
                    {report.totalBilled > 0 && (
                      <p className="text-xs text-slate-500 tabular-nums">
                        {report.expenseRatioPct}% of sales
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-xs text-red-700 font-semibold tabular-nums">
                      Unpaid: {formatCurrency(report.expensesUnpaid)}
                    </p>
                    {report.totalBilled > 0 && (
                      <p className="text-xs text-slate-500 tabular-nums">
                        {report.expenseRatioPct}% of sales
                      </p>
                    )}
                  </>
                )}
              </div>

              <div className="p-4 space-y-1">
                <p className="text-xs font-medium text-slate-500">Profit</p>
                <p
                  className={`tabular-nums text-xl font-bold break-words ${
                    report.profit < 0 ? 'text-red-700' : 'text-[#0E5A45]'
                  }`}
                >
                  {formatCurrency(report.profit)}
                </p>
                {report.totalBilled > 0 && (
                  <p className="text-xs text-slate-500 tabular-nums">
                    Margin: {report.profitMarginPct}%
                  </p>
                )}
                <p className="text-xs text-slate-500 tabular-nums">
                  {report.cashFlow === report.profit
                    ? 'Matches cash flow'
                    : `Cash Flow: ${formatCurrency(report.cashFlow)}`}
                </p>
              </div>
            </div>
          </section>

          {/* 2. APARTMENTS VS RENTALS SUMMARY CARDS — Tap Directly Into Dedicated Report */}
          <section className="print-avoid-break grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => setReportScope('serviced')}
              className="w-full text-left bg-white border border-slate-200 hover:border-[#111827] active:scale-[0.99] transition-all rounded-xl overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-[#111827]">
                    Apartments
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {report.servicedRooms.length}{' '}
                    {report.servicedRooms.length === 1 ? 'apartment' : 'apartments'}
                  </p>
                </div>
                <span className="no-print text-xs font-semibold text-[#0E5A45] shrink-0">
                  Full Report
                </span>
              </div>
              <div className="divide-y divide-slate-100 text-xs sm:text-sm">
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-500">Occupancy</span>
                  <span className="font-bold tabular-nums text-[#111827]">
                    {report.servicedOccPct}% ({report.servicedNights} nights)
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-500">Sales</span>
                  <span className="font-bold tabular-nums text-[#111827]">
                    {formatCurrency(report.servicedBilled)}
                  </span>
                </div>
                {report.servicedBilled === 0 ? (
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Payments</span>
                    <span className="text-slate-400 font-medium">No sales yet</span>
                  </div>
                ) : report.servicedBalance === 0 ? (
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Payments</span>
                    <span className="font-semibold text-[#0E5A45]">All paid</span>
                  </div>
                ) : (
                  <>
                    <div className="px-4 py-2.5 flex items-center justify-between">
                      <span className="text-slate-500">Paid</span>
                      <span className="font-bold tabular-nums text-[#0E5A45]">
                        {formatCurrency(report.servicedCashIn)}
                      </span>
                    </div>
                    <div className="px-4 py-2.5 flex items-center justify-between">
                      <span className="text-slate-500">Unpaid</span>
                      <span className="font-semibold tabular-nums text-amber-700">
                        {formatCurrency(report.servicedBalance)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setReportScope('unfurnished')}
              className="w-full text-left bg-white border border-slate-200 hover:border-[#111827] active:scale-[0.99] transition-all rounded-xl overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-[#111827]">
                    Rentals
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {report.unfurnishedRooms.length}{' '}
                    {report.unfurnishedRooms.length === 1 ? 'rental' : 'rentals'}
                  </p>
                </div>
                <span className="no-print text-xs font-semibold text-[#0E5A45] shrink-0">
                  Full Report
                </span>
              </div>
              <div className="divide-y divide-slate-100 text-xs sm:text-sm">
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-500">Occupancy</span>
                  <span className="font-bold tabular-nums text-[#111827]">
                    {report.unfurnishedOccPct}% ({report.unfurnishedNights} nights)
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-500">Sales</span>
                  <span className="font-bold tabular-nums text-[#111827]">
                    {formatCurrency(report.unfurnishedBilled)}
                  </span>
                </div>
                {report.unfurnishedBilled === 0 ? (
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Payments</span>
                    <span className="text-slate-400 font-medium">No sales yet</span>
                  </div>
                ) : report.unfurnishedBalance === 0 ? (
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Payments</span>
                    <span className="font-semibold text-[#0E5A45]">All paid</span>
                  </div>
                ) : (
                  <>
                    <div className="px-4 py-2.5 flex items-center justify-between">
                      <span className="text-slate-500">Paid</span>
                      <span className="font-bold tabular-nums text-[#0E5A45]">
                        {formatCurrency(report.unfurnishedCashIn)}
                      </span>
                    </div>
                    <div className="px-4 py-2.5 flex items-center justify-between">
                      <span className="text-slate-500">Unpaid</span>
                      <span className="font-semibold tabular-nums text-amber-700">
                        {formatCurrency(report.unfurnishedBalance)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </button>
          </section>

          {/* 3. KEY TAKEAWAYS */}
          <section className="print-avoid-break bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm sm:text-base font-bold text-[#111827]">Key Takeaways</h3>
            <ul className="space-y-2.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
              {report.fullTakeaways.map((line, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#111827] mt-2 shrink-0" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* 4. MEANINGFUL CHARTS: PERFORMANCE OVER TIME + COLLECTED VS OWED BY ROOM */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Chart 1: Performance Over Time (Replaces redundant Money Overview) */}
            <section className="print-avoid-break bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-[#111827]">
                    {effectivePeriod === 'today'
                      ? "Today's Payment Status"
                      : effectivePeriod === 'all_time' || dateRange.daysCount > 31
                        ? 'Monthly Performance Trend'
                        : 'Daily Cash In vs Expenses'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {effectivePeriod === 'today'
                      ? 'Paid sales versus remaining unpaid balances today'
                      : 'When money came in and went out across this period'}
                  </p>
                </div>
                {effectivePeriod !== 'today' && (
                  <div className="flex items-center gap-3 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#0E5A45]" />
                      Cash In
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#94A3B8]" />
                      Expenses
                    </span>
                  </div>
                )}
              </div>

              {effectivePeriod === 'today' ? (
                <div className="py-5 space-y-3 text-xs sm:text-sm">
                  <div className="flex items-center justify-between py-2 border-b border-slate-100">
                    <span className="text-slate-600">Sales Paid</span>
                    <span className="font-bold tabular-nums text-[#0E5A45]">
                      {formatCurrency(report.totalCashIn)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-slate-100">
                    <span className="text-slate-600">Unpaid Sales</span>
                    {report.totalGuestOwed > 0 ? (
                      <span className="font-bold tabular-nums text-amber-700">
                        {formatCurrency(report.totalGuestOwed)}
                      </span>
                    ) : (
                      <span className="font-semibold text-[#0E5A45]">All paid</span>
                    )}
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-slate-100">
                    <span className="text-slate-600">Expenses</span>
                    <span className="font-bold tabular-nums text-red-700">
                      {formatCurrency(report.expensesTotal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="font-semibold text-[#111827]">Cash Flow</span>
                    <span className="font-bold tabular-nums text-[#111827]">
                      {formatCurrency(report.cashFlow)}
                    </span>
                  </div>
                </div>
              ) : hasTrendData ? (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={report.trendData}
                      margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={{ stroke: '#E2E8F0' }}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={compactAxisAmount}
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                        width={48}
                      />
                      <Tooltip
                        formatter={(val: unknown, name: unknown) => [
                          formatCurrency(Number(val) || 0),
                          name === 'collected' ? 'Cash Collected' : 'Expenses',
                        ]}
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderColor: '#E2E8F0',
                          borderRadius: '10px',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="collected" fill="#0E5A45" radius={[4, 4, 0, 0]} maxBarSize={20} />
                      <Bar dataKey="expenses" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={20} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-slate-500 py-10 text-center">
                  No cash or expense activity recorded in this period.
                </p>
              )}
            </section>

            {/* Chart 2: Apartment Earnings & Collection (Stacked Collected vs Still Owed) */}
            <section className="print-avoid-break bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-[#111827]">
                    Room Sales &amp; Payments
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Paid vs unpaid sales per room
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#0E5A45]" />
                    Paid
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#D97706]" />
                    Unpaid
                  </span>
                </div>
              </div>

              {hasAllRoomRevenue ? (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={report.allRoomCollectionChart}
                      margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="code"
                        tick={{ fontSize: 11, fill: '#111827' }}
                        axisLine={{ stroke: '#E2E8F0' }}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={compactAxisAmount}
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                        width={48}
                      />
                      <Tooltip
                        formatter={(val: unknown, name: unknown) => [
                          formatCurrency(Number(val) || 0),
                          name === 'collected' ? 'Paid' : 'Unpaid',
                        ]}
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderColor: '#E2E8F0',
                          borderRadius: '10px',
                          fontSize: '12px',
                        }}
                      />
                      <Bar
                        dataKey="collected"
                        stackId="a"
                        fill="#0E5A45"
                        radius={[0, 0, 0, 0]}
                        maxBarSize={28}
                      />
                      <Bar
                        dataKey="owed"
                        stackId="a"
                        fill="#D97706"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={28}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-slate-500 py-10 text-center">
                  No room revenue billed in this period.
                </p>
              )}
            </section>
          </div>

          {/* 5. CHARTS: SALES MIX + WHERE MONEY GOES (Top 4 + Others Donut) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="print-avoid-break bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-[#111827]">Sales Mix</h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Total sales: {formatCurrency(report.totalBilled)}
                </p>
              </div>

              {report.incomeSources.length === 0 ? (
                <p className="text-sm text-slate-500 py-10 text-center">
                  {jacuzziEnabled
                    ? 'No apartment, rental, or jacuzzi sales in this period.'
                    : 'No apartment or rental sales in this period.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-4">
                  <div className="h-[185px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={report.incomeSources}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={46}
                          outerRadius={74}
                          paddingAngle={2}
                        >
                          {report.incomeSources.map((entry, idx) => (
                            <Cell
                              key={entry.name}
                              fill={PIE_COLORS[idx % PIE_COLORS.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val: unknown) => [formatCurrency(Number(val) || 0), 'Sales']}
                          contentStyle={{
                            backgroundColor: '#FFFFFF',
                            borderColor: '#E2E8F0',
                            borderRadius: '10px',
                            fontSize: '12px',
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="space-y-3">
                    {report.incomeSources.map((item, idx) => (
                      <div key={item.name} className="space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-2 font-semibold text-[#111827]">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                            />
                            {item.name}
                          </span>
                          <span className="tabular-nums font-bold text-[#111827]">
                            {item.share}%
                          </span>
                        </div>
                        <p className="tabular-nums text-xs text-slate-500 pl-4.5">
                          {formatCurrency(item.value)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="print-avoid-break bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-[#111827]">Where Money Goes</h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Total expenses: {formatCurrency(report.expensesTotal)}
                  {report.expensesTotal > 0 && report.expensesUnpaid === 0 ? ' · All paid' : ''}
                </p>
              </div>

              {report.topExpenseSlices.length === 0 ? (
                <p className="text-sm text-slate-500 py-10 text-center">
                  No expenses logged in this period.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-4">
                  <div className="h-[185px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={report.topExpenseSlices}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={46}
                          outerRadius={74}
                          paddingAngle={2}
                        >
                          {report.topExpenseSlices.map((entry, idx) => (
                            <Cell
                              key={entry.name}
                              fill={EXPENSE_PIE_COLORS[idx % EXPENSE_PIE_COLORS.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val: unknown) => [formatCurrency(Number(val) || 0), 'Spent']}
                          contentStyle={{
                            backgroundColor: '#FFFFFF',
                            borderColor: '#E2E8F0',
                            borderRadius: '10px',
                            fontSize: '12px',
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="space-y-2.5">
                    {report.topExpenseSlices.map((item, idx) => (
                      <div key={item.name} className="space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-2 font-semibold text-[#111827] min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{
                                backgroundColor:
                                  EXPENSE_PIE_COLORS[idx % EXPENSE_PIE_COLORS.length],
                              }}
                            />
                            <span className="truncate">{item.name}</span>
                          </span>
                          <span className="tabular-nums font-bold text-[#111827] shrink-0">
                            {item.share}%
                          </span>
                        </div>
                        <p className="tabular-nums text-xs text-slate-500 pl-4.5">
                          {formatCurrency(item.value)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* 6. EXPENSES BY CATEGORY TABLE */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100">
              <h3 className="text-sm sm:text-base font-bold text-[#111827]">
                Expenses by Category
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {report.expensesCount} entries · {formatCurrency(report.expensesTotal)} total
                {report.expensesTotal > 0 && report.expensesUnpaid === 0 ? ' · All paid' : ''}
              </p>
            </div>
            {report.expenseByCategory.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                No expenses recorded for this period.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[500px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-3 text-right">Entries</th>
                      <th className="py-2.5 px-3 text-right">Share</th>
                      <th className="py-2.5 px-3 text-right">Paid</th>
                      <th className="py-2.5 px-3 text-right">Unpaid</th>
                      <th className="py-2.5 px-4 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs sm:text-sm tabular-nums">
                    {report.expenseByCategory.map((c) => (
                      <tr key={c.category} className="hover:bg-slate-50/60">
                        <td className="py-2.5 px-4 font-semibold text-[#111827]">{c.label}</td>
                        <td className="py-2.5 px-3 text-right text-slate-600">{c.count}</td>
                        <td className="py-2.5 px-3 text-right text-slate-600">{c.share}%</td>
                        <td className="py-2.5 px-3 text-right text-[#111827]">
                          {formatCurrency(c.paid)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-medium ${
                            c.unpaid > 0 ? 'text-red-700' : 'text-slate-400'
                          }`}
                        >
                          {c.unpaid > 0 ? formatCurrency(c.unpaid) : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-bold text-[#111827]">
                          {formatCurrency(c.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 bg-slate-50/60 text-xs sm:text-sm font-bold tabular-nums text-[#111827]">
                      <td className="py-3 px-4">Total</td>
                      <td className="py-3 px-3 text-right">{report.expensesCount}</td>
                      <td className="py-3 px-3 text-right">100%</td>
                      <td className="py-3 px-3 text-right">
                        {formatCurrency(report.expensesPaid)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right ${
                          report.expensesUnpaid > 0 ? 'text-red-700' : 'text-slate-400'
                        }`}
                      >
                        {report.expensesUnpaid > 0
                          ? formatCurrency(report.expensesUnpaid)
                          : 'All paid'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {formatCurrency(report.expensesTotal)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          {/* 7. OPERATIONS & STAFF ACTIVITY */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="print-avoid-break bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100">
                <h3 className="text-sm sm:text-base font-bold text-[#111827]">
                  Property Operations
                </h3>
              </div>
              <div className="divide-y divide-slate-100 text-xs sm:text-sm">
                {(jacuzziEnabled || report.hotTubCount > 0) && (
                  <div className="px-4 py-3 flex items-center justify-between gap-2">
                    <span className="text-slate-600">Jacuzzi Sessions</span>
                    <span className="tabular-nums font-bold text-[#111827]">
                      {report.hotTubCount} ({formatCurrency(report.hotTubBilled)})
                    </span>
                  </div>
                )}
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-600">Unpaid Sales</span>
                  <span
                    className={`tabular-nums font-bold ${
                      report.totalGuestOwed > 0 ? 'text-amber-700' : 'text-[#0E5A45]'
                    }`}
                  >
                    {report.totalGuestOwed > 0
                      ? formatCurrency(report.totalGuestOwed)
                      : 'All paid'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-600">Unpaid Expenses</span>
                  <span
                    className={`tabular-nums font-bold ${
                      report.expensesUnpaid > 0 ? 'text-red-700' : 'text-[#0E5A45]'
                    }`}
                  >
                    {report.expensesUnpaid > 0
                      ? formatCurrency(report.expensesUnpaid)
                      : 'All paid'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-600">Pending Repairs</span>
                  <span
                    className={`tabular-nums font-bold ${
                      report.openTicketsCount > 0 ? 'text-amber-700' : 'text-[#0E5A45]'
                    }`}
                  >
                    {report.openTicketsCount} pending · {report.resolvedTicketsCount} fixed
                  </span>
                </div>
              </div>
            </section>

            <section className="print-avoid-break bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100">
                <h3 className="text-sm sm:text-base font-bold text-[#111827]">Staff Activity</h3>
              </div>
              {report.staffActivity.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  No staff entries logged in this period.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <th className="py-2.5 px-4">Staff</th>
                        <th className="py-2.5 px-3 text-right">Bookings</th>
                        <th className="py-2.5 px-4 text-right">Expenses</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs sm:text-sm tabular-nums">
                      {report.staffActivity.map((s) => (
                        <tr key={s.name}>
                          <td className="py-2.5 px-4 font-semibold text-[#111827]">{s.name}</td>
                          <td className="py-2.5 px-3 text-right text-slate-700">
                            {s.bookingsCount}
                          </td>
                          <td className="py-2.5 px-4 text-right text-slate-700">
                            {s.expensesCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
