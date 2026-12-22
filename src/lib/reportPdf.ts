import { format, parseISO } from 'date-fns';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Booking, calculateStayPricing, CurrencyCode, formatCurrency as formatMoney } from '../types/visma';

export interface PdfRoomStatRow {
  code: string;
  occPct: number;
  nights: number;
  avgRate: number;
  billed: number;
  received: number;
  balance: number;
}

export interface PdfExpenseCategoryRow {
  label: string;
  count: number;
  share: number;
  paid: number;
  unpaid: number;
  total: number;
}

export interface PdfExpenseItemRow {
  date: string;
  title: string;
  categoryLabel: string;
  loggedBy: string;
  statusLabel: string;
  amount: number;
}

export interface PdfStaffActivityRow {
  name: string;
  bookingsCount: number;
  bookingValue: number;
  expensesCount: number;
  expenseValue: number;
}

export interface PdfTrendPoint {
  label: string;
  collected: number;
  expenses: number;
}

export interface PdfRoomChartPoint {
  code: string;
  collected: number;
  owed: number;
  billed: number;
}

export interface PdfOccupancyPoint {
  label: string;
  occupied: number;
}

export interface PdfSliceItem {
  name: string;
  value: number;
  share: number;
}

export interface ReportPdfInput {
  propertyName: string;
  propertySlug: string;
  currency?: CurrencyCode;
  jacuzziEnabled?: boolean;
  scope: 'full' | 'serviced' | 'unfurnished';
  periodId: string;
  daysCount: number;
  title: string;
  durationLabel: string;
  takeaways: string[];
  // Full-property headline metrics
  overallOccupancyPct: number;
  totalUnitNights: number;
  totalBilled: number;
  totalCashIn: number;
  collectionPct: number;
  totalGuestOwed: number;
  expensesTotal: number;
  expensesPaid: number;
  expensesUnpaid: number;
  profit: number;
  profitMarginPct: number;
  cashFlow: number;
  hotTubCount: number;
  hotTubBilled: number;
  openTicketsCount: number;
  resolvedTicketsCount: number;
  // Chart datasets
  trendData: PdfTrendPoint[];
  allRoomCollectionChart: PdfRoomChartPoint[];
  incomeSources: PdfSliceItem[];
  topExpenseSlices: PdfSliceItem[];
  // Category stats
  serviced: {
    rooms: PdfRoomStatRow[];
    stays: Booking[];
    occPct: number;
    nights: number;
    avgRate: number;
    billed: number;
    cashIn: number;
    balance: number;
    collectionPct: number;
    occupancyTrend: PdfOccupancyPoint[];
    roomChart: PdfRoomChartPoint[];
  };
  unfurnished: {
    rooms: PdfRoomStatRow[];
    stays: Booking[];
    occPct: number;
    nights: number;
    avgRate: number;
    billed: number;
    cashIn: number;
    balance: number;
    collectionPct: number;
    occupancyTrend: PdfOccupancyPoint[];
    roomChart: PdfRoomChartPoint[];
  };
  expenseByCategory: PdfExpenseCategoryRow[];
  expenseItems: PdfExpenseItemRow[];
  staffActivity: PdfStaffActivityRow[];
}

type RGB = [number, number, number];

const CHARCOAL: RGB = [17, 24, 39];
const EMERALD: RGB = [14, 90, 69];
const SLATE_600: RGB = [71, 85, 105];
const SLATE_500: RGB = [100, 116, 139];
const SLATE_400: RGB = [148, 163, 184];
const BORDER: RGB = [226, 232, 240];
const SURFACE: RGB = [248, 250, 252];
const WHITE: RGB = [255, 255, 255];
const AMBER: RGB = [217, 119, 6];
const AMBER_DARK: RGB = [180, 83, 9];
const RED: RGB = [185, 28, 28];

const PIE_PALETTE: RGB[] = [
  EMERALD,
  CHARCOAL,
  SLATE_500,
  SLATE_400,
  [203, 213, 225],
];

const EXPENSE_PIE_PALETTE: RGB[] = [
  CHARCOAL,
  EMERALD,
  SLATE_600,
  SLATE_400,
  [203, 213, 225],
];

function getLastTableY(doc: jsPDF, fallback: number): number {
  const typed = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return typeof typed.lastAutoTable?.finalY === 'number' ? typed.lastAutoTable.finalY : fallback;
}

function formatShortDate(iso: string): string {
  try {
    return format(parseISO(iso), 'd MMM yyyy');
  } catch {
    return iso;
  }
}

function compactAxisVal(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(Math.round(value));
}

function drawVectorDonut(
  doc: jsPDF,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  slices: PdfSliceItem[],
  palette: RGB[],
) {
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  if (total <= 0) {
    doc.setFillColor(...SURFACE);
    doc.setDrawColor(...BORDER);
    doc.circle(cx, cy, outerR, 'FD');
    doc.setFillColor(...WHITE);
    doc.circle(cx, cy, innerR, 'F');
    return;
  }

  let startAngle = -Math.PI / 2;
  slices.forEach((slice, idx) => {
    const ratio = Math.max(0, slice.value) / total;
    if (ratio <= 0) return;
    const sweep = ratio * Math.PI * 2;
    const endAngle = startAngle + sweep;
    const color = palette[idx % palette.length];
    doc.setFillColor(...color);

    const steps = Math.max(8, Math.ceil(sweep / 0.06));
    const stepAngle = sweep / steps;
    for (let i = 0; i < steps; i += 1) {
      const a1 = startAngle + i * stepAngle;
      const a2 = Math.min(endAngle, a1 + stepAngle + 0.008);
      const x1 = cx + outerR * Math.cos(a1);
      const y1 = cy + outerR * Math.sin(a1);
      const x2 = cx + outerR * Math.cos(a2);
      const y2 = cy + outerR * Math.sin(a2);
      doc.triangle(cx, cy, x1, y1, x2, y2, 'F');
    }

    startAngle = endAngle;
  });

  // Punch crisp inner white hole
  doc.setFillColor(...WHITE);
  doc.circle(cx, cy, innerR, 'F');
}

export function downloadReportPdf(input: ReportPdfInput): string {
  const formatCurrency = (amount: number) => formatMoney(amount, input.currency);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 16;

  let y = 14;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 16;
    }
  };

  const drawSectionHeading = (title: string, subtitle?: string) => {
    ensureSpace(16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.8);
    doc.setTextColor(...CHARCOAL);
    doc.text(title, marginX, y);
    y += 4.3;
    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(...SLATE_500);
      doc.text(subtitle, marginX, y);
      y += 3.8;
    }
  };

  const drawKpiGrid = (
    cards: {
      label: string;
      value: string;
      sub?: string;
      tone?: 'default' | 'emerald' | 'amber' | 'red';
    }[],
  ) => {
    const cols = Math.min(4, Math.max(1, cards.length));
    const gap = 3;
    const cardW = (contentWidth - gap * (cols - 1)) / cols;
    const cardH = 18.5;

    ensureSpace(cardH + 4);

    cards.forEach((card, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      if (col === 0 && row > 0) {
        y += cardH + gap;
        ensureSpace(cardH + 4);
      }
      const x = marginX + col * (cardW + gap);

      doc.setFillColor(...SURFACE);
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.25);
      doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(...SLATE_500);
      doc.text(card.label, x + 3, y + 5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.8);
      if (card.tone === 'emerald') doc.setTextColor(...EMERALD);
      else if (card.tone === 'amber') doc.setTextColor(...AMBER_DARK);
      else if (card.tone === 'red') doc.setTextColor(...RED);
      else doc.setTextColor(...CHARCOAL);
      doc.text(card.value, x + 3, y + 10.8, { maxWidth: cardW - 6 });

      if (card.sub) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.9);
        doc.setTextColor(...SLATE_600);
        doc.text(card.sub, x + 3, y + 15.5, { maxWidth: cardW - 6 });
      }
    });

    y += cardH + 5;
  };

  const drawTakeaways = (lines: string[]) => {
    if (lines.length === 0) return;
    drawSectionHeading('Key Takeaways');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(...SLATE_600);

    for (const line of lines) {
      const wrapped = doc.splitTextToSize(`•  ${line}`, contentWidth - 2) as string[];
      ensureSpace(wrapped.length * 4.1 + 2);
      doc.text(wrapped, marginX + 1, y);
      y += wrapped.length * 4.1 + 1.4;
    }
    y += 3;
  };

  // Native Vector Grouped Bar Chart (Cash In vs Expenses)
  const drawTrendBarChart = (title: string, subtitle: string, data: PdfTrendPoint[]) => {
    const cardH = 56;
    ensureSpace(cardH + 5);

    doc.setFillColor(...WHITE);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX, y, contentWidth, cardH, 2.2, 2.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...CHARCOAL);
    doc.text(title, marginX + 4, y + 6.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(subtitle, marginX + 4, y + 10.2);

    // Legend top-right
    const legendY = y + 6.2;
    doc.setFillColor(...EMERALD);
    doc.rect(marginX + contentWidth - 42, legendY - 2.3, 2.6, 2.6, 'F');
    doc.setFontSize(7.4);
    doc.setTextColor(...SLATE_600);
    doc.text('Cash In', marginX + contentWidth - 38.4, legendY);

    doc.setFillColor(...SLATE_400);
    doc.rect(marginX + contentWidth - 22, legendY - 2.3, 2.6, 2.6, 'F');
    doc.text('Expenses', marginX + contentWidth - 18.4, legendY);

    const hasValues = data.some((d) => d.collected > 0 || d.expenses > 0);
    if (!hasValues) {
      doc.setFontSize(8.2);
      doc.setTextColor(...SLATE_500);
      doc.text('No cash or expense activity recorded in this period.', marginX + contentWidth / 2, y + 33, {
        align: 'center',
      });
      y += cardH + 5;
      return;
    }

    const plotX = marginX + 16;
    const plotY = y + 15;
    const plotW = contentWidth - 20;
    const plotH = 31;
    const maxVal = Math.max(1, ...data.map((d) => Math.max(d.collected, d.expenses)));

    // 4 horizontal gridlines
    const ticks = 3;
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.18);
    doc.setFontSize(6.8);
    doc.setTextColor(...SLATE_500);
    for (let t = 0; t <= ticks; t += 1) {
      const ratio = t / ticks;
      const gy = plotY + plotH - ratio * plotH;
      doc.line(plotX, gy, plotX + plotW, gy);
      doc.text(compactAxisVal(maxVal * ratio), plotX - 2, gy + 1.1, { align: 'right' });
    }

    const slotW = plotW / Math.max(1, data.length);
    const barW = Math.min(5.5, Math.max(1.2, slotW * 0.36));
    const labelStep = Math.max(1, Math.ceil(data.length / 10));

    data.forEach((pt, idx) => {
      const centerX = plotX + idx * slotW + slotW / 2;
      const hIn = (Math.max(0, pt.collected) / maxVal) * plotH;
      const hOut = (Math.max(0, pt.expenses) / maxVal) * plotH;

      if (hIn > 0.2) {
        doc.setFillColor(...EMERALD);
        doc.rect(centerX - barW - 0.3, plotY + plotH - hIn, barW, hIn, 'F');
      }
      if (hOut > 0.2) {
        doc.setFillColor(...SLATE_400);
        doc.rect(centerX + 0.3, plotY + plotH - hOut, barW, hOut, 'F');
      }

      if (idx % labelStep === 0 || idx === data.length - 1) {
        doc.setFontSize(6.5);
        doc.setTextColor(...SLATE_500);
        doc.text(pt.label, centerX, plotY + plotH + 4.3, { align: 'center' });
      }
    });

    y += cardH + 5;
  };

  // Native Vector Stacked Bar Chart (Paid vs Unpaid by Room)
  const drawStackedRoomChart = (title: string, subtitle: string, data: PdfRoomChartPoint[]) => {
    const cardH = 56;
    ensureSpace(cardH + 5);

    doc.setFillColor(...WHITE);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX, y, contentWidth, cardH, 2.2, 2.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...CHARCOAL);
    doc.text(title, marginX + 4, y + 6.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(subtitle, marginX + 4, y + 10.2);

    // Legend
    const legendY = y + 6.2;
    doc.setFillColor(...EMERALD);
    doc.rect(marginX + contentWidth - 36, legendY - 2.3, 2.6, 2.6, 'F');
    doc.setFontSize(7.4);
    doc.setTextColor(...SLATE_600);
    doc.text('Paid', marginX + contentWidth - 32.4, legendY);

    doc.setFillColor(...AMBER);
    doc.rect(marginX + contentWidth - 19, legendY - 2.3, 2.6, 2.6, 'F');
    doc.text('Unpaid', marginX + contentWidth - 15.4, legendY);

    const hasValues = data.some((d) => d.billed > 0 || d.collected > 0 || d.owed > 0);
    if (!hasValues) {
      doc.setFontSize(8.2);
      doc.setTextColor(...SLATE_500);
      doc.text('No room sales recorded in this period.', marginX + contentWidth / 2, y + 33, {
        align: 'center',
      });
      y += cardH + 5;
      return;
    }

    const plotX = marginX + 16;
    const plotY = y + 15;
    const plotW = contentWidth - 20;
    const plotH = 31;
    const maxVal = Math.max(1, ...data.map((d) => d.collected + d.owed));

    const ticks = 3;
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.18);
    doc.setFontSize(6.8);
    doc.setTextColor(...SLATE_500);
    for (let t = 0; t <= ticks; t += 1) {
      const ratio = t / ticks;
      const gy = plotY + plotH - ratio * plotH;
      doc.line(plotX, gy, plotX + plotW, gy);
      doc.text(compactAxisVal(maxVal * ratio), plotX - 2, gy + 1.1, { align: 'right' });
    }

    const slotW = plotW / Math.max(1, data.length);
    const barW = Math.min(9.5, Math.max(2.4, slotW * 0.56));
    const labelStep = Math.max(1, Math.ceil(data.length / 16));

    data.forEach((pt, idx) => {
      const centerX = plotX + idx * slotW + slotW / 2;
      const hPaid = (Math.max(0, pt.collected) / maxVal) * plotH;
      const hOwed = (Math.max(0, pt.owed) / maxVal) * plotH;

      if (hPaid > 0.2) {
        doc.setFillColor(...EMERALD);
        doc.rect(centerX - barW / 2, plotY + plotH - hPaid, barW, hPaid, 'F');
      }
      if (hOwed > 0.2) {
        doc.setFillColor(...AMBER);
        doc.rect(centerX - barW / 2, plotY + plotH - hPaid - hOwed, barW, hOwed, 'F');
      }

      if (idx % labelStep === 0) {
        doc.setFontSize(6.5);
        doc.setTextColor(...CHARCOAL);
        doc.text(pt.code, centerX, plotY + plotH + 4.3, { align: 'center' });
      }
    });

    y += cardH + 5;
  };

  // Native Vector Occupancy Bar Chart (for Serviced / Unfurnished reports)
  const drawOccupancyBarChart = (
    title: string,
    subtitle: string,
    data: PdfOccupancyPoint[],
    barColor: RGB,
  ) => {
    const cardH = 54;
    ensureSpace(cardH + 5);

    doc.setFillColor(...WHITE);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX, y, contentWidth, cardH, 2.2, 2.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...CHARCOAL);
    doc.text(title, marginX + 4, y + 6.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(subtitle, marginX + 4, y + 10.2);

    const hasValues = data.some((d) => d.occupied > 0);
    if (!hasValues) {
      doc.setFontSize(8.2);
      doc.setTextColor(...SLATE_500);
      doc.text('No occupied nights recorded in this period.', marginX + contentWidth / 2, y + 32, {
        align: 'center',
      });
      y += cardH + 5;
      return;
    }

    const plotX = marginX + 12;
    const plotY = y + 14.5;
    const plotW = contentWidth - 16;
    const plotH = 29.5;
    const maxVal = Math.max(1, ...data.map((d) => d.occupied));

    const ticks = Math.min(4, maxVal);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.18);
    doc.setFontSize(6.8);
    doc.setTextColor(...SLATE_500);
    for (let t = 0; t <= ticks; t += 1) {
      const ratio = t / ticks;
      const gy = plotY + plotH - ratio * plotH;
      doc.line(plotX, gy, plotX + plotW, gy);
      doc.text(String(Math.round(maxVal * ratio)), plotX - 2, gy + 1.1, { align: 'right' });
    }

    const slotW = plotW / Math.max(1, data.length);
    const barW = Math.min(8, Math.max(1.8, slotW * 0.56));
    const labelStep = Math.max(1, Math.ceil(data.length / 10));

    data.forEach((pt, idx) => {
      const centerX = plotX + idx * slotW + slotW / 2;
      const hBar = (Math.max(0, pt.occupied) / maxVal) * plotH;
      if (hBar > 0.2) {
        doc.setFillColor(...barColor);
        doc.rect(centerX - barW / 2, plotY + plotH - hBar, barW, hBar, 'F');
      }
      if (idx % labelStep === 0 || idx === data.length - 1) {
        doc.setFontSize(6.5);
        doc.setTextColor(...SLATE_500);
        doc.text(pt.label, centerX, plotY + plotH + 4.3, { align: 'center' });
      }
    });

    y += cardH + 5;
  };

  // Side-by-Side Vector Donut Charts (Sales Mix + Where Money Goes)
  const drawDonutPair = (
    left: { title: string; subtitle: string; slices: PdfSliceItem[]; palette: RGB[]; emptyText: string },
    right: { title: string; subtitle: string; slices: PdfSliceItem[]; palette: RGB[]; emptyText: string },
  ) => {
    const cardH = 56;
    const gap = 4;
    const cardW = (contentWidth - gap) / 2;
    ensureSpace(cardH + 5);

    const drawSingleDonutCard = (
      x: number,
      cfg: { title: string; subtitle: string; slices: PdfSliceItem[]; palette: RGB[]; emptyText: string },
    ) => {
      doc.setFillColor(...WHITE);
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.25);
      doc.roundedRect(x, y, cardW, cardH, 2.2, 2.2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.2);
      doc.setTextColor(...CHARCOAL);
      doc.text(cfg.title, x + 3.5, y + 6);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...SLATE_500);
      doc.text(cfg.subtitle, x + 3.5, y + 9.8, { maxWidth: cardW - 7 });

      if (cfg.slices.length === 0) {
        doc.setFontSize(8);
        doc.setTextColor(...SLATE_500);
        doc.text(cfg.emptyText, x + cardW / 2, y + 33, { align: 'center', maxWidth: cardW - 8 });
        return;
      }

      const cx = x + 17.5;
      const cy = y + 32.5;
      drawVectorDonut(doc, cx, cy, 13.5, 8, cfg.slices, cfg.palette);

      const legendX = x + 34.5;
      const legendW = cardW - 38;
      let ly = y + 17.5;

      cfg.slices.slice(0, 5).forEach((item, idx) => {
        const color = cfg.palette[idx % cfg.palette.length];
        doc.setFillColor(...color);
        doc.rect(legendX, ly - 2.1, 2.2, 2.2, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.3);
        doc.setTextColor(...CHARCOAL);
        const shortName = item.name.length > 16 ? `${item.name.slice(0, 15)}…` : item.name;
        doc.text(shortName, legendX + 3.4, ly);
        doc.text(`${item.share}%`, legendX + legendW, ly, { align: 'right' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.setTextColor(...SLATE_500);
        doc.text(formatCurrency(item.value), legendX + 3.4, ly + 3.2);
        ly += 7.5;
      });
    };

    drawSingleDonutCard(marginX, left);
    drawSingleDonutCard(marginX + cardW + gap, right);
    y += cardH + 6;
  };

  const drawRoomPerformanceTable = (
    heading: string,
    rooms: PdfRoomStatRow[],
    subtotal: {
      occPct: number;
      nights: number;
      avgRate: number;
      billed: number;
      cashIn: number;
      balance: number;
    },
    isMonthly: boolean,
  ) => {
    if (rooms.length === 0) return;
    drawSectionHeading(
      heading,
      `${rooms.length} ${rooms.length === 1 ? 'unit' : 'units'} · ${subtotal.occPct}% occupancy`,
    );

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [
        [
          'Unit',
          'Occ %',
          'Nights',
          isMonthly ? 'Avg / Month' : 'Avg / Night',
          'Sales',
          'Paid',
          'Unpaid',
        ],
      ],
      body: rooms.map((r) => [
        r.code,
        `${r.occPct}%`,
        String(r.nights),
        r.avgRate > 0 ? formatCurrency(r.avgRate) : '—',
        formatCurrency(r.billed),
        formatCurrency(r.received),
        formatCurrency(r.balance),
      ]),
      foot: [
        [
          'Subtotal',
          `${subtotal.occPct}%`,
          String(subtotal.nights),
          subtotal.avgRate > 0 ? formatCurrency(subtotal.avgRate) : '—',
          formatCurrency(subtotal.billed),
          formatCurrency(subtotal.cashIn),
          formatCurrency(subtotal.balance),
        ],
      ],
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.1,
        cellPadding: 2.3,
        textColor: CHARCOAL,
        lineColor: BORDER,
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: SURFACE,
        textColor: SLATE_600,
        fontStyle: 'bold',
        halign: 'right',
      },
      footStyles: {
        fillColor: SURFACE,
        textColor: CHARCOAL,
        fontStyle: 'bold',
        halign: 'right',
      },
      columnStyles: {
        0: { halign: 'left', fontStyle: 'bold' },
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', textColor: EMERALD },
        6: { halign: 'right' },
      },
      didParseCell: (data) => {
        if ((data.section === 'head' || data.section === 'foot') && data.column.index === 0) {
          data.cell.styles.halign = 'left';
        }
      },
    });

    y = getLastTableY(doc, y + 20) + 7;
  };

  // =========================================================
  // DOCUMENT HEADER BANNER
  // =========================================================
  doc.setFillColor(...EMERALD);
  doc.rect(0, 0, pageWidth, 3, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.8);
  doc.setTextColor(...CHARCOAL);
  doc.text(input.title, marginX, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...SLATE_500);
  doc.text(`Generated ${format(new Date(), 'd MMM yyyy, HH:mm')}`, pageWidth - marginX, y, {
    align: 'right',
  });

  y += 5.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.4);
  doc.setTextColor(...EMERALD);
  doc.text(`Duration: ${input.durationLabel}`, marginX, y);

  y += 3.5;
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.35);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 5.5;

  // =========================================================
  // DEDICATED CATEGORY REPORT (APARTMENTS OR RENTALS)
  // =========================================================
  if (input.scope === 'serviced' || input.scope === 'unfurnished') {
    const isServiced = input.scope === 'serviced';
    const cat = isServiced ? input.serviced : input.unfurnished;
    const catLabel = isServiced ? 'Apartments' : 'Rentals';

    drawKpiGrid([
      {
        label: 'Occupancy',
        value: `${cat.occPct}%`,
        sub: `${cat.nights} nights · ${cat.rooms.length} units`,
      },
      {
        label: 'Sales',
        value: formatCurrency(cat.billed),
        sub:
          cat.avgRate > 0
            ? `Avg ${formatCurrency(cat.avgRate)}/${isServiced ? 'night' : 'mo'}`
            : `${cat.stays.length} stays`,
      },
      {
        label: 'Paid',
        value: formatCurrency(cat.cashIn),
        sub: cat.billed > 0 ? `${cat.collectionPct}% paid` : 'No sales yet',
        tone: 'emerald',
      },
      {
        label: 'Unpaid',
        value: cat.balance > 0 ? formatCurrency(cat.balance) : 'All paid',
        sub: cat.balance > 0 ? 'Balance due' : 'No unpaid balances',
        tone: cat.balance > 0 ? 'amber' : 'emerald',
      },
    ]);

    drawTakeaways(input.takeaways);

    if (input.periodId !== 'today') {
      drawOccupancyBarChart(
        input.periodId === 'all_time' || input.daysCount > 31
          ? 'Room-Nights Sold by Month'
          : 'Rooms Occupied Each Day',
        `Booking demand across ${catLabel.toLowerCase()}`,
        cat.occupancyTrend,
        isServiced ? EMERALD : CHARCOAL,
      );
    }

    drawStackedRoomChart(
      'Paid vs Unpaid by Room',
      'Paid and unpaid sales for each room',
      cat.roomChart,
    );

    drawRoomPerformanceTable(
      `${catLabel} Performance`,
      cat.rooms,
      {
        occPct: cat.occPct,
        nights: cat.nights,
        avgRate: cat.avgRate,
        billed: cat.billed,
        cashIn: cat.cashIn,
        balance: cat.balance,
      },
      !isServiced,
    );

    if (cat.stays.length > 0) {
      drawSectionHeading(`Stays Logged (${cat.stays.length})`);
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        head: [['Room', 'Guest', 'Check-in', 'Check-out', 'Stay', 'Sales', 'Paid', 'Unpaid']],
        body: cat.stays.map((b) => {
          const due = Math.max(0, (b.totalAmount || 0) - (b.amountPaid || 0));
          const stayLabel = calculateStayPricing(
            b.checkIn,
            b.checkOut,
            1,
            isServiced ? 'serviced' : 'unfurnished',
          ).unitLabel;
          return [
            b.unitName,
            b.guestName,
            formatShortDate(b.checkIn),
            formatShortDate(b.checkOut),
            stayLabel,
            formatCurrency(b.totalAmount || 0),
            formatCurrency(b.amountPaid || 0),
            formatCurrency(due),
          ];
        }),
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 7.8,
          cellPadding: 2.1,
          textColor: CHARCOAL,
          lineColor: BORDER,
          lineWidth: 0.2,
        },
        headStyles: {
          fillColor: SURFACE,
          textColor: SLATE_600,
          fontStyle: 'bold',
        },
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 14 },
          5: { halign: 'right' },
          6: { halign: 'right', textColor: EMERALD },
          7: { halign: 'right' },
        },
      });
      y = getLastTableY(doc, y + 20) + 6;
    }
  } else {
    // =========================================================
    // FULL PROPERTY REPORT — COMPLETE WITH CHARTS & EXPENSES
    // =========================================================
    drawKpiGrid([
      {
        label: 'Sales',
        value: formatCurrency(input.totalBilled),
        sub: `${input.collectionPct}% paid`,
      },
      {
        label: 'Expenses',
        value: formatCurrency(input.expensesTotal),
        sub:
          input.expensesUnpaid > 0
            ? `${formatCurrency(input.expensesUnpaid)} unpaid`
            : 'All paid',
        tone: input.expensesTotal > 0 ? 'red' : 'default',
      },
      {
        label: 'Profit',
        value: formatCurrency(input.profit),
        sub: input.totalBilled > 0 ? `${input.profitMarginPct}% margin` : 'Sales minus expenses',
        tone: input.profit < 0 ? 'red' : 'emerald',
      },
      {
        label: 'Cash Flow',
        value: formatCurrency(input.cashFlow),
        sub: `Paid sales ${formatCurrency(input.totalCashIn)}`,
        tone: input.cashFlow < 0 ? 'red' : 'default',
      },
    ]);

    drawKpiGrid([
      {
        label: 'Occupancy',
        value: `${input.overallOccupancyPct}%`,
        sub: `${input.totalUnitNights} room-nights sold`,
      },
      {
        label: 'Paid Sales',
        value: formatCurrency(input.totalCashIn),
        sub: `${input.collectionPct}% of sales`,
        tone: 'emerald',
      },
      {
        label: 'Unpaid Sales',
        value: input.totalGuestOwed > 0 ? formatCurrency(input.totalGuestOwed) : 'All paid',
        sub: input.totalGuestOwed > 0 ? 'Owed by guests' : 'No unpaid sales',
        tone: input.totalGuestOwed > 0 ? 'amber' : 'emerald',
      },
      {
        label: input.jacuzziEnabled ? 'Jacuzzi & Repairs' : 'Maintenance & Repairs',
        value: input.jacuzziEnabled
          ? `${input.hotTubCount} Jacuzzi`
          : `${input.openTicketsCount} pending`,
        sub: input.jacuzziEnabled
          ? `${input.openTicketsCount} pending · ${input.resolvedTicketsCount} fixed`
          : `${input.resolvedTicketsCount} fixed`,
      },
    ]);

    drawTakeaways(input.takeaways);

    // Chart 1: Cash In vs Expenses Trend
    if (input.periodId !== 'today') {
      drawTrendBarChart(
        input.periodId === 'all_time' || input.daysCount > 31
          ? 'Monthly Performance Trend'
          : 'Daily Cash In vs Expenses',
        'When money came in and went out across this period',
        input.trendData,
      );
    }

    // Chart 2: Unit Sales & Payments
    drawStackedRoomChart(
      'Unit Sales & Payments',
      'Paid vs unpaid sales per unit',
      input.allRoomCollectionChart,
    );

    // Charts 3 & 4: Sales Mix & Where Money Goes Vector Donuts
    drawDonutPair(
      {
        title: 'Sales Mix',
        subtitle: `Total sales: ${formatCurrency(input.totalBilled)}`,
        slices: input.incomeSources,
        palette: PIE_PALETTE,
        emptyText: input.jacuzziEnabled
          ? 'No unit or jacuzzi sales in this period.'
          : 'No unit sales in this period.',
      },
      {
        title: 'Where Money Goes',
        subtitle: `Total expenses: ${formatCurrency(input.expensesTotal)}${input.expensesTotal > 0 && input.expensesUnpaid === 0 ? ' · All paid' : ''}`,
        slices: input.topExpenseSlices,
        palette: EXPENSE_PIE_PALETTE,
        emptyText: 'No expenses logged in this period.',
      },
    );

    // Apartments vs Rentals comparison
    drawSectionHeading('Apartments vs. Rentals Overview');
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['Category', 'Units', 'Occ %', 'Nights', 'Sales', 'Paid', 'Unpaid']],
      body: [
        [
          'Apartments',
          String(input.serviced.rooms.length),
          `${input.serviced.occPct}%`,
          String(input.serviced.nights),
          formatCurrency(input.serviced.billed),
          formatCurrency(input.serviced.cashIn),
          formatCurrency(input.serviced.balance),
        ],
        [
          'Rentals',
          String(input.unfurnished.rooms.length),
          `${input.unfurnished.occPct}%`,
          String(input.unfurnished.nights),
          formatCurrency(input.unfurnished.billed),
          formatCurrency(input.unfurnished.cashIn),
          formatCurrency(input.unfurnished.balance),
        ],
      ],
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        cellPadding: 2.4,
        textColor: CHARCOAL,
        lineColor: BORDER,
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: SURFACE,
        textColor: SLATE_600,
        fontStyle: 'bold',
        halign: 'right',
      },
      columnStyles: {
        0: { halign: 'left', fontStyle: 'bold' },
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', textColor: EMERALD },
        6: { halign: 'right' },
      },
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 0) {
          data.cell.styles.halign = 'left';
        }
      },
    });
    y = getLastTableY(doc, y + 20) + 7;

    drawRoomPerformanceTable(
      'Apartments Performance',
      input.serviced.rooms,
      {
        occPct: input.serviced.occPct,
        nights: input.serviced.nights,
        avgRate: input.serviced.avgRate,
        billed: input.serviced.billed,
        cashIn: input.serviced.cashIn,
        balance: input.serviced.balance,
      },
      false,
    );

    drawRoomPerformanceTable(
      'Rentals Performance',
      input.unfurnished.rooms,
      {
        occPct: input.unfurnished.occPct,
        nights: input.unfurnished.nights,
        avgRate: input.unfurnished.avgRate,
        billed: input.unfurnished.billed,
        cashIn: input.unfurnished.cashIn,
        balance: input.unfurnished.balance,
      },
      true,
    );

    // Expenses by Category Summary Table
    drawSectionHeading(
      'Expenses by Category',
      input.expenseByCategory.length > 0
        ? `${input.expenseItems.length} ${input.expenseItems.length === 1 ? 'expense' : 'expenses'} totaling ${formatCurrency(input.expensesTotal)}`
        : 'No expenses logged in this period',
    );
    if (input.expenseByCategory.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        head: [['Category', 'Entries', 'Share', 'Paid', 'Unpaid', 'Total']],
        body: input.expenseByCategory.map((c) => [
          c.label,
          String(c.count),
          `${c.share}%`,
          formatCurrency(c.paid),
          c.unpaid > 0 ? formatCurrency(c.unpaid) : 'All paid',
          formatCurrency(c.total),
        ]),
        foot: [
          [
            'Total Expenses',
            String(input.expenseByCategory.reduce((s, c) => s + c.count, 0)),
            '100%',
            formatCurrency(input.expensesPaid),
            input.expensesUnpaid > 0 ? formatCurrency(input.expensesUnpaid) : 'All paid',
            formatCurrency(input.expensesTotal),
          ],
        ],
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 8.1,
          cellPadding: 2.3,
          textColor: CHARCOAL,
          lineColor: BORDER,
          lineWidth: 0.2,
        },
        headStyles: {
          fillColor: SURFACE,
          textColor: SLATE_600,
          fontStyle: 'bold',
          halign: 'right',
        },
        footStyles: {
          fillColor: SURFACE,
          textColor: CHARCOAL,
          fontStyle: 'bold',
          halign: 'right',
        },
        columnStyles: {
          0: { halign: 'left', fontStyle: 'bold' },
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right', textColor: EMERALD },
          4: { halign: 'right' },
          5: { halign: 'right', fontStyle: 'bold' },
        },
        didParseCell: (data) => {
          if ((data.section === 'head' || data.section === 'foot') && data.column.index === 0) {
            data.cell.styles.halign = 'left';
          }
        },
      });
      y = getLastTableY(doc, y + 20) + 7;
    } else {
      y += 4;
    }

    // Full Itemized Expenses Log
    if (input.expenseItems.length > 0) {
      drawSectionHeading(`Itemized Expenses (${input.expenseItems.length})`);
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        head: [['Date', 'Expense', 'Category', 'Logged By', 'Status', 'Amount']],
        body: input.expenseItems.map((e) => [
          formatShortDate(e.date),
          e.title,
          e.categoryLabel,
          e.loggedBy || '—',
          e.statusLabel,
          formatCurrency(e.amount),
        ]),
        foot: [
          [
            '',
            'Total',
            '',
            '',
            input.expensesUnpaid > 0 ? `${formatCurrency(input.expensesUnpaid)} unpaid` : 'All paid',
            formatCurrency(input.expensesTotal),
          ],
        ],
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 7.8,
          cellPadding: 2.1,
          textColor: CHARCOAL,
          lineColor: BORDER,
          lineWidth: 0.2,
        },
        headStyles: {
          fillColor: SURFACE,
          textColor: SLATE_600,
          fontStyle: 'bold',
        },
        footStyles: {
          fillColor: SURFACE,
          textColor: CHARCOAL,
          fontStyle: 'bold',
        },
        columnStyles: {
          0: { cellWidth: 22 },
          4: { halign: 'right' },
          5: { halign: 'right', fontStyle: 'bold' },
        },
        didParseCell: (data) => {
          if ((data.section === 'head' || data.section === 'foot') && (data.column.index === 4 || data.column.index === 5)) {
            data.cell.styles.halign = 'right';
          }
        },
      });
      y = getLastTableY(doc, y + 20) + 7;
    }

    // Property Operations Summary Table
    drawSectionHeading('Property Operations');
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['Operational Area', 'Summary']],
      body: [
        ...(input.jacuzziEnabled
          ? [['Jacuzzi Sessions', `${input.hotTubCount} (${formatCurrency(input.hotTubBilled)})`]]
          : []),
        [
          'Unpaid Sales',
          input.totalGuestOwed > 0 ? formatCurrency(input.totalGuestOwed) : 'All paid',
        ],
        [
          'Unpaid Expenses',
          input.expensesUnpaid > 0 ? formatCurrency(input.expensesUnpaid) : 'All paid',
        ],
        [
          'Maintenance & Repairs',
          `${input.openTicketsCount} pending · ${input.resolvedTicketsCount} fixed`,
        ],
      ],
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        cellPadding: 2.4,
        textColor: CHARCOAL,
        lineColor: BORDER,
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: SURFACE,
        textColor: SLATE_600,
        fontStyle: 'bold',
      },
      columnStyles: {
        0: { fontStyle: 'bold' },
        1: { halign: 'right' },
      },
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 1) {
          data.cell.styles.halign = 'right';
        }
      },
    });
    y = getLastTableY(doc, y + 20) + 7;

    if (input.staffActivity.length > 0) {
      drawSectionHeading('Staff Activity');
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        head: [['Staff Member', 'Bookings', 'Sales Value', 'Expenses', 'Expense Value']],
        body: input.staffActivity.map((s) => [
          s.name,
          String(s.bookingsCount),
          formatCurrency(s.bookingValue),
          String(s.expensesCount),
          formatCurrency(s.expenseValue),
        ]),
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 8.1,
          cellPadding: 2.3,
          textColor: CHARCOAL,
          lineColor: BORDER,
          lineWidth: 0.2,
        },
        headStyles: {
          fillColor: SURFACE,
          textColor: SLATE_600,
          fontStyle: 'bold',
          halign: 'right',
        },
        columnStyles: {
          0: { halign: 'left', fontStyle: 'bold' },
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right' },
          4: { halign: 'right' },
        },
        didParseCell: (data) => {
          if (data.section === 'head' && data.column.index === 0) {
            data.cell.styles.halign = 'left';
          }
        },
      });
      y = getLastTableY(doc, y + 20) + 6;
    }
  }

  // Clean footer with page numbers on every page
  const totalPages = doc.getNumberOfPages();
  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    doc.setPage(pageNum);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(...SLATE_500);
    doc.text(
      `JB Estates — ${input.propertyName} · ${input.durationLabel}`,
      marginX,
      pageHeight - 7.5,
    );
    doc.text(`Page ${pageNum} of ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, {
      align: 'right',
    });
  }

  const scopeLabel =
    input.scope === 'serviced'
      ? 'apartments'
      : input.scope === 'unfurnished'
        ? 'rentals'
        : 'full';
  const slug = input.propertySlug || 'property';
  const filename = `jb-estates-${slug}-${scopeLabel}-report-${input.periodId}-${format(new Date(), 'yyyy-MM-dd')}.pdf`;
  doc.save(filename);
  return filename;
}
