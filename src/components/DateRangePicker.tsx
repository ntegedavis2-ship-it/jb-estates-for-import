import React, { useMemo, useState } from 'react';
import {
  addMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

interface DateRangePickerProps {
  checkIn: string;
  checkOut: string;
  onChange: (next: { checkIn: string; checkOut: string }) => void;
  bookedDates?: Set<string>;
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function safeFormatDate(iso: string, pattern = 'EEE, d MMM yyyy'): string {
  if (!iso) return 'Select date';
  try {
    return format(parseISO(iso), pattern);
  } catch {
    return iso;
  }
}

/**
 * Clean 2-tap inline date range picker:
 * Tap 1 sets Check-in, Tap 2 sets Check-out without leaving the mini calendar.
 */
export function DateRangePicker({
  checkIn,
  checkOut,
  onChange,
  bookedDates,
}: DateRangePickerProps) {
  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const [open, setOpen] = useState(false);
  const [pendingStart, setPendingStart] = useState<string | null>(null);
  const [viewMonth, setViewMonth] = useState<Date>(() => {
    try {
      return startOfMonth(checkIn ? parseISO(checkIn) : new Date());
    } catch {
      return startOfMonth(new Date());
    }
  });

  const nights =
    checkIn && checkOut
      ? Math.max(0, differenceInCalendarDays(parseISO(checkOut), parseISO(checkIn)))
      : 0;

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(viewMonth), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(viewMonth), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end });
  }, [viewMonth]);

  const openPicker = () => {
    if (!open) {
      try {
        setViewMonth(startOfMonth(checkIn ? parseISO(checkIn) : new Date()));
      } catch {
        setViewMonth(startOfMonth(new Date()));
      }
      setPendingStart(null);
      setOpen(true);
    } else {
      setPendingStart(null);
      setOpen(false);
    }
  };

  const handleDayTap = (day: Date) => {
    const iso = format(day, 'yyyy-MM-dd');
    if (!isSameMonth(day, viewMonth)) {
      setViewMonth(startOfMonth(day));
    }

    if (!pendingStart) {
      // 1st tap: Check-in
      setPendingStart(iso);
      return;
    }

    if (iso > pendingStart) {
      // 2nd tap: Check-out — complete range and close
      onChange({ checkIn: pendingStart, checkOut: iso });
      setPendingStart(null);
      setOpen(false);
    } else {
      // Tapped same or earlier date — restart Check-in from here
      setPendingStart(iso);
    }
  };

  const activeStart = pendingStart || checkIn;
  const activeEnd = pendingStart ? '' : checkOut;

  return (
    <div className="space-y-2 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700">Stay Dates</label>
        <span className="text-xs font-medium text-slate-500 tabular-nums">
          {pendingStart
            ? 'Now tap departure date'
            : nights > 0
              ? `${nights} ${nights === 1 ? 'night' : 'nights'}`
              : 'Tap to pick dates'}
        </span>
      </div>

      {/* Combined Check-in / Check-out Trigger */}
      <button
        type="button"
        onClick={openPicker}
        className={`w-full grid grid-cols-2 divide-x divide-slate-200 bg-white border rounded-lg text-left transition-colors ${
          open ? 'border-[#111827]' : 'border-slate-200 hover:border-slate-400'
        }`}
      >
        <div className="px-3 py-2.5 min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Arrival
          </p>
          <p className="text-xs sm:text-sm font-semibold text-[#111827] tabular-nums truncate mt-0.5">
            {safeFormatDate(pendingStart || checkIn, 'd MMM yyyy')}
          </p>
        </div>

        <div className="px-3 py-2.5 min-w-0 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Departure
            </p>
            <p
              className={`text-xs sm:text-sm font-semibold tabular-nums truncate mt-0.5 ${
                pendingStart ? 'text-[#0E5A45]' : 'text-[#111827]'
              }`}
            >
              {pendingStart ? 'Select date…' : safeFormatDate(checkOut, 'd MMM yyyy')}
            </p>
          </div>
          <CalendarDays className="w-4 h-4 text-slate-400 shrink-0" />
        </div>
      </button>

      {/* Inline 2-Tap Mini Calendar */}
      {open && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setViewMonth((m) => subMonths(m, 1))}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-[#111827] touch-manipulation"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="text-center">
              <p className="text-sm font-bold text-[#111827]">
                {format(viewMonth, 'MMMM yyyy')}
              </p>
              <p className="text-[11px] font-medium text-[#0E5A45]">
                {pendingStart
                  ? `Arrival ${safeFormatDate(pendingStart, 'd MMM')} · Tap departure`
                  : 'Tap arrival date, then departure date'}
              </p>
            </div>

            <button
              type="button"
              aria-label="Next month"
              onClick={() => setViewMonth((m) => addMonths(m, 1))}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-[#111827] touch-manipulation"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS.map((wd) => (
              <div
                key={wd}
                className="text-[11px] font-semibold text-slate-400 py-0.5"
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {days.map((day) => {
              const iso = format(day, 'yyyy-MM-dd');
              const inMonth = isSameMonth(day, viewMonth);
              const isStart = iso === activeStart;
              const isEnd = Boolean(activeEnd && iso === activeEnd);
              const inRange = Boolean(activeStart && activeEnd && iso > activeStart && iso < activeEnd);
              const isToday = iso === todayIso;
              const isBookedNight = Boolean(bookedDates?.has(iso));

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => handleDayTap(day)}
                  className={`relative min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold tabular-nums flex flex-col items-center justify-center transition-colors touch-manipulation ${
                    isStart || isEnd
                      ? 'bg-[#111827] text-white'
                      : inRange
                        ? 'bg-slate-100 text-[#111827]'
                        : isToday
                          ? 'bg-white text-[#111827] border border-[#111827]'
                          : inMonth
                            ? 'bg-white text-[#111827] hover:bg-slate-50'
                            : 'bg-white text-slate-300'
                  }`}
                >
                  <span>{format(day, 'd')}</span>
                  {isBookedNight && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full mt-0.5 ${
                        isStart || isEnd ? 'bg-amber-300' : 'bg-amber-500'
                      }`}
                      title="Room booked this night"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              {bookedDates && bookedDates.size > 0 && (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                  <span>Booked night</span>
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                setPendingStart(null);
                setOpen(false);
              }}
              className="font-semibold text-slate-600 hover:text-[#111827] px-2 py-1"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
