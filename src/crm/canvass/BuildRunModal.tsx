// "Build Run" panel, used by CanvassTab. Presentational + local selection
// state only; dbRecords/dispatch/toast stay with the parent (CanvassTab).

import { useState, useMemo } from "react";
import { Package, X } from "lucide-react";
import type { useProspects } from "../../store/ProspectStore";
import { useSelectedDate } from "../../store/SelectedDateContext";
import { parseLocalDate } from "../../lib/date";

/** Lets the rep pick database records and queue them as canvass stops. */
export default function BuildRunModal({
  onClose,
  dbRecords,
  dispatch,
  toast,
}: {
  onClose: () => void;
  dbRecords: import("../../types/prospect").DbRecord[];
  dispatch: ReturnType<typeof useProspects>["dispatch"];
  toast: (type: "success" | "error" | "warning" | "info", msg: string) => void;
}) {
  // Build the run for the shared selected planning date (desk) / today (field).
  const { date: runDate } = useSelectedDate();
  const todayDayName = parseLocalDate(runDate).toLocaleDateString("en-US", { weekday: "short" }); // Mon, Tue, etc.
  const matchingRecords = useMemo(
    () =>
      dbRecords
        .filter((r) => !r.inactive && r.dayAssigned === todayDayName)
        .sort((a, b) => b.score - a.score),
    [dbRecords, todayDayName]
  );

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  function toggleId(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selectedIds.size === matchingRecords.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(matchingRecords.map((r) => r.id)));
    }
  }

  function handleAdd() {
    if (selectedIds.size === 0) return;
    dispatch({ type: "DB_TO_CANVASS", ids: Array.from(selectedIds), date: runDate });
    toast("success", `${selectedIds.size} stop${selectedIds.size !== 1 ? "s" : ""} added to the ${runDate} queue`);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm">
      <div className="bg-surface border border-line w-full max-h-full sm:max-w-lg sm:max-h-[85vh] sm:rounded-xl overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-line">
          <div>
            <h3 className="text-lg font-semibold text-fg-strong flex items-center gap-2">
              <Package size={20} className="text-accent-fg" />
              Build Run
            </h3>
            <p className="text-xs text-fg-subtle mt-0.5">
              {todayDayName} follow-ups from database ({matchingRecords.length} records)
            </p>
          </div>
          <button onClick={onClose} className="text-fg-subtle hover:text-fg-2">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {matchingRecords.length === 0 ? (
            <div className="text-center py-12 text-fg-subtle">
              <p className="text-sm">No records assigned to {todayDayName}.</p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between mb-3">
                <button
                  onClick={toggleAll}
                  className="text-xs text-accent-fg hover:text-accent-fg transition-colors"
                >
                  {selectedIds.size === matchingRecords.length ? "Deselect All" : "Select All"}
                </button>
                <span className="text-xs text-fg-subtle">
                  {selectedIds.size} of {matchingRecords.length} selected
                </span>
              </div>
              <div className="space-y-1.5">
                {matchingRecords.map((rec) => (
                  <label
                    key={rec.id}
                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      selectedIds.has(rec.id)
                        ? "bg-accent-soft border-accent/30"
                        : "bg-page border-line hover:border-accent/30"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIds.has(rec.id)}
                      onChange={() => toggleId(rec.id)}
                      className="accent-accent"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-fg-strong truncate">{rec.businessName}</span>
                        <span className="text-[10px] text-fg-subtle bg-raised px-1.5 py-0.5 rounded">
                          Score: {rec.score}
                        </span>
                      </div>
                      <div className="text-xs text-fg-muted truncate">
                        {rec.address}{rec.city ? `, ${rec.city}` : ""} {rec.zip}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between px-6 py-4 border-t border-line">
          <button onClick={onClose} className="px-4 py-2 text-sm text-fg-muted hover:text-fg transition-colors">
            Cancel
          </button>
          <button
            onClick={handleAdd}
            disabled={selectedIds.size === 0}
            className="px-4 py-2 text-sm bg-accent hover:bg-accent-strong text-accent-on rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Add {selectedIds.size} to Today's Queue
          </button>
        </div>
      </div>
    </div>
  );
}
