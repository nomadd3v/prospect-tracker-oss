import { useState, useMemo } from "react";
import { X, ChevronDown, ChevronUp, Trash2, CalendarDays, AlertTriangle } from "lucide-react";
import { useIsMobile } from "../hooks/useIsMobile";
import { autoFillWeek } from "../lib/weekPlanner";
import { weekStartMonday, weekDates, addDays } from "../lib/date";
import { useSelectedDate } from "../store/SelectedDateContext";
import type { DbRecord } from "../types/prospect";

// ---------------------------------------------------------------------------
import { LOCAL_DAYS, todayISO, scoreColor } from "./dbShared";
import { PriorityBadge } from "./DatabasePriorityBadge";
import type { PanelProps } from "./dbShared";

// ===========================================================================

export function WeekPlanner({ records, dispatch, toast }: PanelProps) {
  const isMobile = useIsMobile();
  // "Week starting" — Mon..Fri columns map onto the real dates of this week
  // when loaded to canvass. Defaults to the Monday of the selected planning
  // date's week (desk) / this week (field has no provider).
  const { date: selectedDate } = useSelectedDate();
  const [weekStart, setWeekStart] = useState(() => weekStartMonday(selectedDate));
  const dates = useMemo(() => weekDates(weekStart), [weekStart]);
  const [stopsPerDay, setStopsPerDay] = useState(8);
  const [autoFillArea, setAutoFillArea] = useState("all");
  const [skippedCount, setSkippedCount] = useState<number | null>(null);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const areas = useMemo(
    () => [...new Set(records.map((r) => r.area).filter(Boolean))].sort(),
    [records],
  );

  const dayRecords = useMemo(() => {
    const map: Record<string, DbRecord[]> = {};
    for (const d of LOCAL_DAYS) map[d] = [];
    for (const r of records) {
      if (r.dayAssigned && map[r.dayAssigned]) {
        map[r.dayAssigned].push(r);
      }
    }
    // Sort each day by score descending
    for (const d of LOCAL_DAYS) map[d].sort((a, b) => b.score - a.score);
    return map;
  }, [records]);

  const removeFromDay = (id: string) => {
    dispatch({ type: "BULK_ASSIGN_DAY", ids: [id], day: "" });
    toast("info", "Removed from day");
  };

  const clearDay = (day: string) => {
    const ids = dayRecords[day].map((r) => r.id);
    if (ids.length === 0) return;
    dispatch({ type: "BULK_ASSIGN_DAY", ids, day: "" });
    toast("info", `Cleared ${day}`);
  };

  const loadDayToCanvass = (day: string) => {
    const ids = dayRecords[day].map((r) => r.id);
    if (ids.length === 0) { toast("warning", `No records assigned to ${day}`); return; }
    const target = dates[day as keyof typeof dates] ?? todayISO();
    dispatch({ type: "DB_TO_CANVASS", ids, date: target });
    toast("success", `Loaded ${ids.length} ${day} records to canvass for ${target}`);
  };

  const handleAutoFillWeek = () => {
    const result = autoFillWeek(records, stopsPerDay, autoFillArea);
    if (result.assignments.length === 0) {
      toast("warning", "No unworked records with coordinates available to assign");
      setSkippedCount(result.skippedNoCoords);
      return;
    }
    for (const a of result.assignments) {
      dispatch({ type: "BULK_ASSIGN_DAY", ids: [a.id], day: a.day });
    }
    setSkippedCount(result.skippedNoCoords);
    toast("success", `Auto-filled ${result.assignments.length} records across the week`);
  };

  const handleClearAllAssignments = () => {
    const allAssignedIds = records.filter((r) => r.dayAssigned).map((r) => r.id);
    if (allAssignedIds.length === 0) { toast("info", "No assignments to clear"); return; }
    dispatch({ type: "BULK_ASSIGN_DAY", ids: allAssignedIds, day: "" });
    setSkippedCount(null);
    toast("info", `Cleared all ${allAssignedIds.length} day assignments`);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Auto-fill controls */}
      <div className="px-4 py-3 border-b border-line bg-page">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <label className="text-xs text-fg-muted">Week starting</label>
            <button
              type="button"
              onClick={() => setWeekStart((w) => addDays(w, -7))}
              className="px-1.5 py-1 rounded text-fg-muted hover:text-fg bg-surface border border-line text-xs"
              aria-label="Previous week"
            >
              ‹
            </button>
            <input
              type="date"
              value={weekStart}
              onChange={(e) => { if (e.target.value) setWeekStart(weekStartMonday(e.target.value)); }}
              className="bg-surface border border-line rounded px-2 py-1 text-xs text-fg focus:outline-none focus:border-accent/50 [color-scheme:dark]"
              aria-label="Week starting (Monday)"
            />
            <button
              type="button"
              onClick={() => setWeekStart((w) => addDays(w, 7))}
              className="px-1.5 py-1 rounded text-fg-muted hover:text-fg bg-surface border border-line text-xs"
              aria-label="Next week"
            >
              ›
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-fg-muted">Stops per day</label>
            <input
              type="number"
              min={1}
              max={20}
              value={stopsPerDay || ""}
              onChange={(e) => setStopsPerDay(Number(e.target.value))}
              onBlur={() => setStopsPerDay((v) => Math.max(1, Math.min(20, v || 8)))}
              className="w-16 px-2 py-1 bg-surface border border-line rounded text-xs text-fg text-center focus:outline-none focus:border-accent/50"
            />
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-fg-muted">Area</label>
            <select
              value={autoFillArea}
              onChange={(e) => setAutoFillArea(e.target.value)}
              className="bg-surface border border-line rounded px-2 py-1 text-xs text-fg-2 focus:outline-none focus:border-accent/50"
            >
              <option value="all">All Areas</option>
              {areas.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>

          <button
            onClick={handleAutoFillWeek}
            className="px-3 py-1.5 rounded-md bg-accent text-xs text-accent-on font-medium hover:bg-accent-strong transition-colors flex items-center gap-1.5"
          >
            <CalendarDays size={13} /> Auto-Fill Week
          </button>

          <button
            onClick={handleClearAllAssignments}
            className="px-3 py-1.5 rounded-md bg-surface border border-line text-xs text-fg-muted hover:text-danger-fg hover:border-danger/30 transition-colors flex items-center gap-1.5"
          >
            <Trash2 size={13} /> Clear All Assignments
          </button>

          {skippedCount !== null && skippedCount > 0 && (
            <span className="flex items-center gap-1 text-xs text-warn-fg">
              <AlertTriangle size={12} /> {skippedCount} records skipped (no coordinates)
            </span>
          )}
        </div>
      </div>

      {/* Day columns */}
      {isMobile ? (
        /* ---- Mobile: Vertical accordion ---- */
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {LOCAL_DAYS.map((day) => {
            const recs = dayRecords[day];
            const avgScore = recs.length > 0 ? Math.round(recs.reduce((s, r) => s + r.score, 0) / recs.length) : 0;
            const isOpen = expandedDay === day;
            return (
              <div key={day} className="bg-surface border border-line rounded-lg overflow-hidden">
                <button
                  onClick={() => setExpandedDay(isOpen ? null : day)}
                  className="w-full px-3 py-2.5 flex items-center justify-between bg-page"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-fg-strong">{day}</span>
                    <span className="text-[10px] text-fg-subtle">{dates[day].slice(5)}</span>
                    <span className="text-xs px-1.5 py-0.5 rounded-full bg-raised text-fg-muted">{recs.length}</span>
                    {recs.length > 0 && (
                      <span className={`text-xs font-bold ${scoreColor(avgScore)}`}>avg {avgScore}</span>
                    )}
                  </div>
                  {isOpen ? <ChevronUp size={14} className="text-fg-subtle" /> : <ChevronDown size={14} className="text-fg-subtle" />}
                </button>
                {isOpen && (
                  <div className="p-2 space-y-1.5">
                    {recs.length === 0 && (
                      <p className="text-xs text-fg-subtle text-center py-4">No records</p>
                    )}
                    {recs.map((r) => (
                      <div key={r.id} className="bg-page border border-line rounded-md px-2.5 py-2 flex items-center justify-between">
                        <div className="min-w-0">
                          <span className="text-xs font-medium text-fg leading-tight block truncate">{r.businessName}</span>
                          <div className="flex items-center gap-2 mt-1">
                            <PriorityBadge priority={r.priority} />
                            <span className={`text-xs font-bold ${scoreColor(r.score)}`}>{r.score}</span>
                          </div>
                        </div>
                        <button
                          onClick={() => removeFromDay(r.id)}
                          className="text-fg-subtle hover:text-danger-fg transition-all shrink-0 ml-2"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => loadDayToCanvass(day)}
                        className="flex-1 py-1.5 rounded bg-accent text-[11px] text-accent-on font-medium hover:bg-accent-strong transition-colors"
                      >
                        Load to Canvass
                      </button>
                      <button
                        onClick={() => clearDay(day)}
                        className="py-1.5 px-3 rounded bg-page text-[11px] text-fg-subtle hover:text-danger-fg hover:bg-danger/10 transition-colors"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* ---- Desktop: 5-column grid ---- */
        <div className="flex-1 overflow-x-auto p-4">
          <div className="grid grid-cols-5 gap-3 h-full min-w-[900px]">
            {LOCAL_DAYS.map((day) => {
              const recs = dayRecords[day];
              const avgScore = recs.length > 0 ? Math.round(recs.reduce((s, r) => s + r.score, 0) / recs.length) : 0;
              return (
                <div key={day} className="flex flex-col bg-surface border border-line rounded-lg overflow-hidden">
                  {/* Day header */}
                  <div className="px-3 py-2 border-b border-line bg-page">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-fg-strong">
                        {day} <span className="text-[10px] font-normal text-fg-subtle">{dates[day].slice(5)}</span>
                      </span>
                      <span className="text-xs text-fg-subtle">{recs.length} stops</span>
                    </div>
                    {recs.length > 0 && (
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[10px] text-fg-subtle">Avg score:</span>
                        <span className={`text-xs font-bold ${scoreColor(avgScore)}`}>{avgScore}</span>
                      </div>
                    )}
                  </div>

                  {/* Cards */}
                  <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                    {recs.length === 0 && (
                      <p className="text-xs text-fg-subtle text-center py-4">No records</p>
                    )}
                    {recs.map((r) => (
                      <div key={r.id} className="bg-page border border-line rounded-md px-2.5 py-2 group">
                        <div className="flex items-start justify-between gap-1">
                          <span className="text-xs font-medium text-fg leading-tight">{r.businessName}</span>
                          <button
                            onClick={() => removeFromDay(r.id)}
                            className="opacity-0 group-hover:opacity-100 text-fg-subtle hover:text-danger-fg transition-all shrink-0"
                          >
                            <X size={12} />
                          </button>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <PriorityBadge priority={r.priority} />
                          <span className={`text-xs font-bold ${scoreColor(r.score)}`}>{r.score}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Day actions */}
                  <div className="px-2 py-2 border-t border-line flex flex-col gap-1">
                    <button
                      onClick={() => loadDayToCanvass(day)}
                      className="w-full py-1.5 rounded bg-accent text-[11px] text-accent-on font-medium hover:bg-accent-strong transition-colors"
                    >
                      Load to Canvass
                    </button>
                    <button
                      onClick={() => clearDay(day)}
                      className="w-full py-1 rounded bg-page text-[11px] text-fg-subtle hover:text-danger-fg hover:bg-danger/10 transition-colors"
                    >
                      Clear Day
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
