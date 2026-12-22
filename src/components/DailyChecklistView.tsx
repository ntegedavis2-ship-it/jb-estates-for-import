import React, { useEffect, useMemo, useState } from 'react';
import { addDays, format, parseISO, subDays } from 'date-fns';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Wrench,
} from 'lucide-react';
import type { ScreenId } from '../App';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  saveDailyChecklistDetails,
  toggleDailyChecklistTask,
} from '../lib/vismaService';
import {
  DailyChecklist,
  formatDateGroupHeader,
  formatFriendlySaveError,
  getDailyChecklistSections,
  getDailyChecklistTasks,
  isManagerOrAdmin,
} from '../types/visma';

interface DailyChecklistViewProps {
  onNavigate?: (screen: ScreenId) => void;
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return format(d, 'HH:mm');
  } catch {
    return '';
  }
}

function countCompletedTasks(
  checklist: DailyChecklist | null | undefined,
  tasks: ReturnType<typeof getDailyChecklistTasks>,
): number {
  if (!checklist?.tasks) return 0;
  let count = 0;
  for (const task of tasks) {
    if (checklist.tasks[task.id]?.done) count += 1;
  }
  return count;
}

export function DailyChecklistView({ onNavigate }: DailyChecklistViewProps) {
  const { staffProfile } = useAuth();
  const {
    activePropertyId,
    jacuzziEnabled,
    dailyChecklists,
    bookings,
    hotTubBookings,
    maintenanceTickets,
  } = useVismaData();

  const checklistSections = useMemo(
    () => getDailyChecklistSections(jacuzziEnabled),
    [jacuzziEnabled],
  );
  const checklistTasks = useMemo(
    () => getDailyChecklistTasks(jacuzziEnabled),
    [jacuzziEnabled],
  );

  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [optimisticTasks, setOptimisticTasks] = useState<Record<string, boolean>>({});
  const [yakaInput, setYakaInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canEditPastDays = isManagerOrAdmin(staffProfile);
  const isToday = selectedDate === todayIso;
  const canEditSelectedDate = isToday || canEditPastDays;

  const staffName =
    staffProfile?.displayName?.trim() ||
    staffProfile?.username?.trim() ||
    staffProfile?.email ||
    'Staff';

  const checklistByDate = useMemo(() => {
    const map = new Map<string, DailyChecklist>();
    for (const item of dailyChecklists) {
      map.set(item.date || item.id, item);
    }
    return map;
  }, [dailyChecklists]);

  const activeChecklist = checklistByDate.get(selectedDate) || null;

  useEffect(() => {
    setOptimisticTasks({});
    setYakaInput(activeChecklist?.yakaUnits || '');
    setNoteInput(activeChecklist?.managementNote || '');
    setSavedBanner(false);
    setErrorMsg(null);
  }, [selectedDate, activeChecklist?.yakaUnits, activeChecklist?.managementNote]);

  const totalTasks = checklistTasks.length;

  const getTaskDone = (taskId: string): boolean => {
    if (taskId in optimisticTasks) return optimisticTasks[taskId];
    return Boolean(activeChecklist?.tasks?.[taskId]?.done);
  };

  const completedCount = useMemo(() => {
    let count = 0;
    for (const task of checklistTasks) {
      if (task.id in optimisticTasks) {
        if (optimisticTasks[task.id]) count += 1;
      } else if (activeChecklist?.tasks?.[task.id]?.done) {
        count += 1;
      }
    }
    return count;
  }, [activeChecklist, optimisticTasks, checklistTasks]);

  const progressPct = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;

  // Compact operational context for the selected date
  const dayContextItems = useMemo(() => {
    const activeBookings = bookings.filter((b) => !b.isDeleted && b.status !== 'cancelled');
    const arrivals = activeBookings.filter((b) => b.checkIn === selectedDate).length;
    const departures = activeBookings.filter((b) => b.checkOut === selectedDate).length;
    const jacuzziSlots = jacuzziEnabled
      ? hotTubBookings.filter(
          (h) => !h.isDeleted && h.status !== 'cancelled' && h.date === selectedDate,
        ).length
      : 0;
    const openRepairs = isToday
      ? maintenanceTickets.filter((t) => !t.isDeleted && t.status !== 'resolved').length
      : 0;

    const parts: string[] = [];
    if (arrivals > 0) parts.push(`${arrivals} ${arrivals === 1 ? 'arrival' : 'arrivals'}`);
    if (departures > 0) parts.push(`${departures} ${departures === 1 ? 'departure' : 'departures'}`);
    if (jacuzziSlots > 0) parts.push(`${jacuzziSlots} Jacuzzi`);
    if (openRepairs > 0) {
      parts.push(`${openRepairs} open ${openRepairs === 1 ? 'repair' : 'repairs'}`);
    }
    return parts;
  }, [bookings, hotTubBookings, maintenanceTickets, selectedDate, isToday, jacuzziEnabled]);

  const handleToggleTask = async (taskId: string) => {
    if (!canEditSelectedDate || busyTaskId === taskId || !activePropertyId) return;
    setErrorMsg(null);
    const nextDone = !getTaskDone(taskId);
    setOptimisticTasks((prev) => ({ ...prev, [taskId]: nextDone }));
    setBusyTaskId(taskId);
    try {
      await toggleDailyChecklistTask(activePropertyId, selectedDate, taskId, nextDone, staffName);
    } catch (err) {
      setOptimisticTasks((prev) => {
        const copy = { ...prev };
        delete copy[taskId];
        return copy;
      });
      setErrorMsg(formatFriendlySaveError(err));
    } finally {
      setBusyTaskId(null);
    }
  };

  const detailsDirty =
    yakaInput.trim() !== (activeChecklist?.yakaUnits || '').trim() ||
    noteInput.trim() !== (activeChecklist?.managementNote || '').trim();

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSelectedDate || savingDetails || !activePropertyId) return;
    setErrorMsg(null);
    setSavingDetails(true);
    setSavedBanner(false);
    try {
      await saveDailyChecklistDetails(activePropertyId, selectedDate, {
        yakaUnits: yakaInput.trim(),
        managementNote: noteInput.trim(),
        staffName,
      });
      setSavedBanner(true);
    } catch (err) {
      setErrorMsg(formatFriendlySaveError(err));
    } finally {
      setSavingDetails(false);
    }
  };

  const goPrevDay = () => {
    try {
      setSelectedDate(format(subDays(parseISO(selectedDate), 1), 'yyyy-MM-dd'));
    } catch {
      setSelectedDate(todayIso);
    }
  };

  const goNextDay = () => {
    if (selectedDate >= todayIso) return;
    try {
      const next = format(addDays(parseISO(selectedDate), 1), 'yyyy-MM-dd');
      setSelectedDate(next > todayIso ? todayIso : next);
    } catch {
      setSelectedDate(todayIso);
    }
  };

  // Recent 14 days history (always include Today + any logged days in the last 30 days, up to 14 rows)
  const recentHistory = useMemo(() => {
    const byDate = new Map<string, DailyChecklist | null>();
    byDate.set(todayIso, checklistByDate.get(todayIso) || null);
    for (const c of dailyChecklists) {
      const key = c.date || c.id;
      if (key <= todayIso) {
        byDate.set(key, c);
      }
    }
    return Array.from(byDate.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 14)
      .map(([date, record]) => ({
        date,
        record,
        doneCount: countCompletedTasks(record, checklistTasks),
        hasNote: Boolean(record?.managementNote?.trim()),
      }));
  }, [dailyChecklists, checklistByDate, todayIso, checklistTasks]);

  return (
    <div className="space-y-4">
      {errorMsg && (
        <div className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-xl">
          {errorMsg}
        </div>
      )}

      {/* Date Switcher & Daily Progress */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={goPrevDay}
              aria-label="Previous day"
              className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0 px-1">
              <p className="text-sm font-bold text-[#111827] truncate">
                {formatDateGroupHeader(selectedDate, todayIso)}
              </p>
              {!canEditSelectedDate && (
                <p className="text-[11px] text-slate-500">Past day · View only</p>
              )}
            </div>
            <button
              type="button"
              onClick={goNextDay}
              disabled={selectedDate >= todayIso}
              aria-label="Next day"
              className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35 shrink-0"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isToday && (
              <button
                type="button"
                onClick={() => setSelectedDate(todayIso)}
                className="px-2.5 min-h-[32px] text-xs font-semibold text-[#0E5A45] bg-white border border-[#0E5A45]/30 hover:bg-[#0E5A45]/5 rounded-lg"
              >
                Today
              </button>
            )}
            <span
              className={`tabular-nums text-sm font-bold whitespace-nowrap ${
                completedCount === totalTasks ? 'text-[#0E5A45]' : 'text-[#111827]'
              }`}
            >
              {completedCount}/{totalTasks}
            </span>
          </div>
        </div>

        {/* Clean thin progress bar */}
        <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-[#0E5A45] transition-all duration-200 rounded-full"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {dayContextItems.length > 0 && (
          <p className="text-xs text-slate-500 leading-snug">
            {isToday ? 'Today: ' : 'Day activity: '}
            {dayContextItems.join(' · ')}
          </p>
        )}
      </section>

      {/* Main Checklist Table Card */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 bg-[#0E5A45] text-white flex items-center justify-between gap-3">
          <span className="text-xs font-bold uppercase tracking-wider">Daily Task</span>
          <span className="text-xs font-bold uppercase tracking-wider shrink-0">Done</span>
        </div>

        <div>
          {checklistSections.map((section) => (
            <div key={section.id}>
              <div className="px-4 sm:px-5 py-2 bg-slate-50 border-y border-slate-100 first:border-t-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {section.title}
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {section.tasks.map((task) => {
                  const done = getTaskDone(task.id);
                  const entry = activeChecklist?.tasks?.[task.id];
                  const isBusy = busyTaskId === task.id;
                  const timeStr = entry?.done ? formatShortTime(entry.at) : '';
                  return (
                    <button
                      key={task.id}
                      type="button"
                      disabled={!canEditSelectedDate || isBusy}
                      onClick={() => handleToggleTask(task.id)}
                      className={`w-full text-left px-4 sm:px-5 py-3.5 min-h-[52px] flex items-center justify-between gap-4 transition-colors ${
                        canEditSelectedDate
                          ? 'hover:bg-slate-50 active:bg-slate-100/70'
                          : 'cursor-default'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm leading-snug break-words ${
                            done
                              ? 'text-slate-500 line-through decoration-slate-300'
                              : 'text-[#111827] font-medium'
                          }`}
                        >
                          {task.label}
                        </p>
                        {done && entry?.by && (
                          <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                            {entry.by}
                            {timeStr ? ` · ${timeStr}` : ''}
                          </p>
                        )}
                      </div>

                      <span
                        aria-hidden="true"
                        className={`w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                          done
                            ? 'bg-[#0E5A45] border-[#0E5A45] text-white'
                            : 'bg-white border-slate-400 text-transparent'
                        } ${isBusy ? 'opacity-60' : ''}`}
                      >
                        <Check className="w-4 h-4 stroke-[2.75]" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Yaka Reading & Issues Requiring Management Attention */}
      <form
        onSubmit={handleSaveDetails}
        className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
      >
        <div className="min-w-0">
          <label
            htmlFor="checklist-yaka"
            className="block text-xs font-semibold text-slate-700 mb-1.5"
          >
            Yaka Balance (Optional)
          </label>
          <input
            id="checklist-yaka"
            type="text"
            maxLength={40}
            disabled={!canEditSelectedDate}
            placeholder="e.g. 48.5 units"
            value={yakaInput}
            onChange={(e) => {
              setYakaInput(e.target.value);
              setSavedBanner(false);
            }}
            className="w-full max-w-full min-w-0 min-h-[42px] px-3 text-sm bg-white border border-slate-200 rounded-lg disabled:bg-slate-50 disabled:text-slate-600"
          />
        </div>

        <div className="min-w-0">
          <label
            htmlFor="checklist-management-note"
            className="block text-xs font-bold uppercase tracking-wider text-[#0E5A45] mb-1.5"
          >
            Issues / Items Requiring Management Attention
          </label>
          <textarea
            id="checklist-management-note"
            rows={3}
            maxLength={2000}
            disabled={!canEditSelectedDate}
            placeholder="Note any issues, low supplies, guest concerns, or handover items for management…"
            value={noteInput}
            onChange={(e) => {
              setNoteInput(e.target.value);
              setSavedBanner(false);
            }}
            className="w-full max-w-full min-w-0 p-3 text-sm bg-white border border-slate-200 rounded-lg leading-relaxed disabled:bg-slate-50 disabled:text-slate-600"
          />
          {activeChecklist?.managementNoteBy && activeChecklist.managementNote && (
            <p className="text-[11px] text-slate-500 mt-1.5 tabular-nums">
              Logged by {activeChecklist.managementNoteBy}
              {formatShortTime(activeChecklist.managementNoteAt)
                ? ` · ${formatShortTime(activeChecklist.managementNoteAt)}`
                : ''}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {onNavigate ? (
            <button
              type="button"
              onClick={() => onNavigate('maintenance')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              <Wrench className="w-3.5 h-3.5 text-slate-500" />
              <span>Log a Repair</span>
            </button>
          ) : (
            <div />
          )}

          {canEditSelectedDate && (
            <div className="flex items-center gap-2.5">
              {savedBanner && !detailsDirty && (
                <span className="text-xs font-semibold text-[#0E5A45]">Saved</span>
              )}
              <button
                type="submit"
                disabled={savingDetails || !detailsDirty}
                className="px-5 min-h-[40px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {savingDetails ? 'Saving…' : 'Save Notes'}
              </button>
            </div>
          )}
        </div>
      </form>

      {/* Recent Days History */}
      {recentHistory.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3 border-b border-slate-100">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Recent Days
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {recentHistory.map((day) => {
              const isSelected = day.date === selectedDate;
              const isComplete = day.doneCount === totalTasks;
              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => {
                    setSelectedDate(day.date);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className={`w-full text-left px-4 sm:px-5 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isSelected ? 'bg-[#0E5A45]/[0.05]' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-semibold truncate ${
                        isSelected ? 'text-[#0E5A45]' : 'text-[#111827]'
                      }`}
                    >
                      {formatDateGroupHeader(day.date, todayIso)}
                    </p>
                    <div className="text-xs text-slate-500 mt-0.5 space-y-0.5">
                      {day.record?.yakaUnits && <p>Yaka: {day.record.yakaUnits}</p>}
                      {day.hasNote && (
                        <p className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Management attention note</span>
                        </p>
                      )}
                      {!day.record?.yakaUnits && !day.hasNote && day.record?.lastUpdatedBy && (
                        <p>Updated by {day.record.lastUpdatedBy}</p>
                      )}
                    </div>
                  </div>
                  <span
                    className={`tabular-nums text-xs font-bold shrink-0 whitespace-nowrap ${
                      isComplete
                        ? 'text-[#0E5A45]'
                        : day.doneCount > 0
                          ? 'text-[#111827]'
                          : 'text-slate-400'
                    }`}
                  >
                    {day.doneCount}/{totalTasks}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
