/**
 * EndDayModal — End-of-Day summary and confirmation modal.
 *
 * Renders today's stop counts by disposition, an optional notes field,
 * and an "End Day" confirm button. Writes the day log to
 * bb_prospect.day_logs via the store's ADD_DAY_LOG action (which the
 * ProspectStore useEffect syncs to Supabase). Come-back / DMU stops
 * remain in canvass_stops with followUpDate set so they surface in the
 * Follow-Up panel on the next session.
 *
 * Extracted from CanvassTab.tsx so it can be tested in isolation and
 * keeps the parent file under the 300-line soft limit.
 */

import { useState } from "react";
import { Sunrise, X } from "lucide-react";
import type { CanvassStop, DbRecord } from "../types/prospect";
import { computeDaySummary, buildEndDayPlan } from "./endDay";
import { appendDaySummary } from "../lib/canvassLog";
import { useProspects } from "../store/ProspectStore";
import { useToast } from "../components/ui/Toast";

// ---------------------------------------------------------------------------
// Sub-component
// ---------------------------------------------------------------------------

function SummaryItem({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="bg-page border border-line rounded-lg px-3 py-2">
      <div className={`text-xl font-bold ${color}`}>{value}</div>
      <div className="text-xs text-fg-subtle">{label}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface EndDayModalProps {
  /** All stops that belong to today (any status — filtered internally). */
  stopsToday: CanvassStop[];
  /** ISO date string (YYYY-MM-DD) for today — injected so tests can control it. */
  today: string;
  onClose: () => void;
}

// ---------------------------------------------------------------------------
// EndDayModal
// ---------------------------------------------------------------------------

export default function EndDayModal({ stopsToday, today, onClose }: EndDayModalProps) {
  const [notes, setNotes] = useState("");
  const { dispatch } = useProspects();
  const { toast } = useToast();

  const summary = computeDaySummary(stopsToday);
  const { total, visited, converted, noAnswers, notInterested, comeBack, notVisited } = summary;

  function handleConfirm() {
    const plan = buildEndDayPlan(stopsToday, today);

    // Apply come-back / DMU → follow-up (stays in canvass_stops, date cleared)
    for (const { id, followUpDate } of plan.toFollowUp) {
      dispatch({ type: "UPDATE_STOP", id, updates: { followUpDate } });
    }

    // Apply DB record updates (unworked, cooldown, notes)
    for (const { id, updates } of plan.dbUpdates) {
      dispatch({ type: "UPDATE_DB_RECORD", id, updates: updates as Partial<DbRecord> });
    }

    // Remove stops that were processed out of the queue
    for (const id of plan.toDelete) {
      dispatch({ type: "DELETE_STOP", id });
    }

    // Write day log → store → Supabase (via ProspectStore useEffect)
    dispatch({
      type: "ADD_DAY_LOG",
      log: {
        date: today,
        stopsVisited: visited,
        conversions: converted,
        noAnswers,
        notInterested,
        comeBack,
        notes,
      },
    });

    // Also keep localStorage canvass log (analytics view reads it)
    appendDaySummary({
      date: today,
      total,
      notVis: notVisited,
      noAns: noAnswers,
      cbl: stopsToday.filter((s) => s.status === "come_back").length,
      dmu: stopsToday.filter((s) => s.status === "dmu_unavailable").length,
      notInt: notInterested,
      converted,
    });

    toast(
      "success",
      `Day ended — ${plan.toDelete.length} stops processed, ${plan.toFollowUp.length} moved to follow-up`,
    );
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm">
      <div className="bg-surface border border-line w-full max-h-full sm:max-w-md sm:rounded-xl overflow-y-auto p-4 sm:p-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-fg-strong flex items-center gap-2">
            <Sunrise size={20} className="text-hot-fg" />
            End of Day Summary
          </h3>
          <button onClick={onClose} className="text-fg-subtle hover:text-fg-2">
            <X size={18} />
          </button>
        </div>

        {/* Recap text */}
        <div className="text-sm text-fg-2 leading-relaxed mb-4 space-y-1">
          <p className="font-medium text-fg mb-2">Today&apos;s canvass recap:</p>
          <p>Total stops in queue: <strong>{total}</strong></p>
          {converted > 0 && <p className="text-ok-fg">Converted to lead: <strong>{converted}</strong></p>}
          {stopsToday.filter((s) => s.status === "dropped_folder").length > 0 && (
            <p className="text-ok-fg">
              Dropped folder: <strong>{stopsToday.filter((s) => s.status === "dropped_folder").length}</strong>
            </p>
          )}
          {comeBack > 0 && (
            <p>Come back / DMU: <strong>{comeBack}</strong> &rarr; moves to Follow Up</p>
          )}
          {noAnswers > 0 && (
            <p>No answer / closed: <strong>{noAnswers}</strong> &rarr; visit logged, returned to DB pool</p>
          )}
          {notInterested > 0 && (
            <p className="text-danger-fg">
              Not interested: <strong>{notInterested}</strong> &rarr; logged, 30-day cooldown, returned to DB
            </p>
          )}
          {notVisited > 0 && (
            <p className="text-warn-fg">
              Not visited yet: <strong>{notVisited}</strong> &rarr; remains unworked in database
            </p>
          )}
        </div>

        <p className="text-xs text-fg-subtle mb-4">
          Come back / DMU stops move to <strong>Follow Up</strong>. No answer / Not interested are
          logged and returned to the database pool. Not visited stops are reset to unworked.
        </p>

        {/* Stats grid */}
        <div className="grid grid-cols-3 gap-3 mb-4">
          <SummaryItem label="Visited" value={visited} color="text-accent-fg" />
          <SummaryItem label="Converted" value={converted} color="text-ok-fg" />
          <SummaryItem label="Follow Up" value={comeBack} color="text-hot-fg" />
        </div>

        {/* Daily notes */}
        <div className="mb-4">
          <label className="block text-xs text-fg-subtle mb-1">Daily Notes / Journal</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder="How did today go? Any notable interactions..."
            className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg resize-none placeholder:text-fg-subtle"
          />
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-fg-muted hover:text-fg"
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            className="px-4 py-2 text-sm bg-hot hover:bg-hot-strong text-hot-on rounded-lg transition-colors font-medium"
          >
            End Day
          </button>
        </div>
      </div>
    </div>
  );
}
