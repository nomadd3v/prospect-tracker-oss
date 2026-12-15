// "Danger Zone" settings section (clear all data, reset) — part of SettingsTab. Presentational
// only: confirm-step state, dispatch, and the corpus arrays stay in
// SettingsTab.

import { AlertTriangle, Trash2, RotateCcw } from "lucide-react";
import { Section } from "./shared";
import type { useProspects } from "../../store/ProspectStore";
import type { useToast } from "../../components/ui/Toast";
import type { ProspectLead, CanvassStop, DbRecord, DayLog } from "../../types/prospect";

/** Clear-all and reset actions behind a confirm step. */
export default function DangerZoneSection({
  clearConfirm,
  setClearConfirm,
  dispatch,
  toast,
  takeSnapshot,
  refreshSnapshots,
  leads,
  canvassStops,
  dbRecords,
  dayLogs,
  blocklist,
}: {
  clearConfirm: number;
  setClearConfirm: (v: number) => void;
  dispatch: ReturnType<typeof useProspects>["dispatch"];
  toast: ReturnType<typeof useToast>["toast"];
  takeSnapshot: (label: string, data: { leads: ProspectLead[]; canvassStops: CanvassStop[]; dbRecords: DbRecord[]; dayLogs: DayLog[]; blocklist: string[] }) => void;
  refreshSnapshots: () => void;
  leads: ProspectLead[];
  canvassStops: CanvassStop[];
  dbRecords: DbRecord[];
  dayLogs: DayLog[];
  blocklist: string[];
}) {
  return (
    <Section title="Danger Zone" icon={AlertTriangle} danger>
      <div className="space-y-4">
        <p className="text-xs text-danger-fg">
          These actions are irreversible. A snapshot will not be taken automatically.
          Consider saving one before proceeding.
        </p>

        <div className="flex flex-wrap gap-3">
          {/* Clear All Data */}
          {clearConfirm === 0 ? (
            <button
              onClick={() => setClearConfirm(1)}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded border border-danger/40 text-danger-fg hover:bg-danger/10 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All Data
            </button>
          ) : clearConfirm === 1 ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-danger-fg">Are you sure?</span>
              <button
                onClick={() => setClearConfirm(2)}
                className="px-3 py-1.5 text-xs font-medium rounded bg-danger hover:bg-danger-strong text-danger-on transition-colors"
              >
                Yes, clear everything
              </button>
              <button
                onClick={() => setClearConfirm(0)}
                className="px-3 py-1.5 text-xs font-medium rounded border border-line text-fg-subtle hover:text-fg-2 transition-colors"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-danger-fg font-medium">Last chance. This deletes everything.</span>
              <button
                onClick={() => {
                  dispatch({ type: "RESET_ALL" });
                  setClearConfirm(0);
                  toast("warning", "All data cleared");
                }}
                className="px-3 py-1.5 text-xs font-medium rounded bg-danger hover:bg-danger-strong text-danger-on transition-colors"
              >
                Confirm Delete
              </button>
              <button
                onClick={() => setClearConfirm(0)}
                className="px-3 py-1.5 text-xs font-medium rounded border border-line text-fg-subtle hover:text-fg-2 transition-colors"
              >
                Cancel
              </button>
            </div>
          )}

          {/* Reset all data -- dispatches RESET_ALL (empties the local app state) */}
          <button
            onClick={() => {
              takeSnapshot("Pre-reset backup", { leads, canvassStops, dbRecords, dayLogs, blocklist });
              dispatch({ type: "RESET_ALL" });
              toast("info", "Data reset. A snapshot was saved first.");
              refreshSnapshots();
            }}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded border border-danger/40 text-danger-fg hover:bg-danger/10 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset all data
          </button>
        </div>
      </div>
    </Section>
  );
}
