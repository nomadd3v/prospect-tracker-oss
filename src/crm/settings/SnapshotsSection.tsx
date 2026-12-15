// "Snapshots" settings section (save/restore point-in-time backups) — part of SettingsTab. Presentational
// only: snapshot state/handlers + corpus arrays + dispatch stay in SettingsTab.

import { Camera, Clock, RotateCcw, Trash2 } from "lucide-react";
import { Section } from "./shared";
import { relativeTime } from "./helpers";
import type { Snapshot } from "../../hooks/useSnapshots";
import type { useProspects } from "../../store/ProspectStore";
import type { useToast } from "../../components/ui/Toast";
import type { ProspectLead, CanvassStop, DbRecord, DayLog } from "../../types/prospect";

/** Save and restore point-in-time backups. */
export default function SnapshotsSection({
  snapshots,
  snapshotLabel,
  setSnapshotLabel,
  restoreIdx,
  setRestoreIdx,
  takeSnapshot,
  deleteSnapshot,
  refreshSnapshots,
  dispatch,
  leads,
  canvassStops,
  dbRecords,
  dayLogs,
  blocklist,
  toast,
}: {
  snapshots: Snapshot[];
  snapshotLabel: string;
  setSnapshotLabel: (v: string) => void;
  restoreIdx: number | null;
  setRestoreIdx: (v: number | null) => void;
  takeSnapshot: (label: string, data: { leads: ProspectLead[]; canvassStops: CanvassStop[]; dbRecords: DbRecord[]; dayLogs: DayLog[]; blocklist: string[] }) => void;
  deleteSnapshot: (idx: number) => void;
  refreshSnapshots: () => void;
  dispatch: ReturnType<typeof useProspects>["dispatch"];
  leads: ProspectLead[];
  canvassStops: CanvassStop[];
  dbRecords: DbRecord[];
  dayLogs: DayLog[];
  blocklist: string[];
  toast: ReturnType<typeof useToast>["toast"];
}) {
  return (
    <Section title="Snapshots" icon={Camera}>
      <div className="space-y-4">
        {/* Save snapshot */}
        <div className="flex gap-2">
          <input
            value={snapshotLabel}
            onChange={(e) => setSnapshotLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && snapshotLabel.trim()) {
                takeSnapshot(snapshotLabel.trim(), { leads, canvassStops, dbRecords, dayLogs, blocklist });
                setSnapshotLabel("");
                refreshSnapshots();
                toast("success", "Snapshot saved");
              }
            }}
            placeholder="Snapshot label (optional)"
            className="flex-1 px-3 py-1.5 text-sm bg-page border border-line rounded text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
          <button
            onClick={() => {
              takeSnapshot(snapshotLabel.trim() || `Snapshot ${new Date().toLocaleString()}`, {
                leads, canvassStops, dbRecords, dayLogs, blocklist,
              });
              setSnapshotLabel("");
              refreshSnapshots();
              toast("success", "Snapshot saved");
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-accent hover:bg-accent-strong text-accent-on transition-colors whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" />
            Save Snapshot
          </button>
        </div>

        {/* Snapshot list */}
        {snapshots.length === 0 ? (
          <div className="text-center py-8">
            <Camera className="w-8 h-8 text-fg-subtle mx-auto mb-2" />
            <p className="text-sm text-fg-subtle">No snapshots yet</p>
            <p className="text-xs text-fg-subtle mt-1">Snapshots let you save and restore your data at any point</p>
          </div>
        ) : (
          <div className="space-y-2">
            {snapshots.map((snap, idx) => (
              <div
                key={snap.ts}
                className="flex items-center justify-between rounded-lg border border-line bg-page px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-fg truncate">{snap.label}</span>
                    <span className="text-xs text-fg-subtle flex items-center gap-1 flex-shrink-0">
                      <Clock className="w-3 h-3" />
                      {relativeTime(snap.ts)}
                    </span>
                  </div>
                  <div className="flex gap-3 mt-1 text-xs text-fg-subtle">
                    <span>{snap.counts.leads} leads</span>
                    <span>{snap.counts.canvass} canvass</span>
                    <span>{snap.counts.dbRecords} db</span>
                    <span>{snap.counts.dayLogs} logs</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 ml-3 flex-shrink-0">
                  {restoreIdx === idx ? (
                    <>
                      <span className="text-xs text-warn-fg">Restore?</span>
                      <button
                        onClick={() => {
                          dispatch({ type: "RESTORE_SNAPSHOT", data: snap.data });
                          setRestoreIdx(null);
                          toast("success", `Restored snapshot: ${snap.label}`);
                        }}
                        className="px-2 py-1 text-xs font-medium rounded bg-warn hover:bg-warn-strong text-warn-on transition-colors"
                      >
                        Confirm
                      </button>
                      <button
                        onClick={() => setRestoreIdx(null)}
                        className="px-2 py-1 text-xs font-medium rounded border border-line text-fg-subtle hover:text-fg-2 transition-colors"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => setRestoreIdx(idx)}
                        className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-line hover:bg-accent-soft text-fg-muted hover:text-fg transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore
                      </button>
                      <button
                        onClick={() => {
                          deleteSnapshot(idx);
                          refreshSnapshots();
                          toast("info", "Snapshot deleted");
                        }}
                        className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-line hover:bg-danger/10 text-fg-subtle hover:text-danger-fg transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
            <p className="text-xs text-fg-subtle text-right">Max 5 snapshots stored</p>
          </div>
        )}
      </div>
    </Section>
  );
}
