// "Failed Writes" settings section (dead-letter recovery surface) — part of SettingsTab. Presentational
// only: queue counters + toast are owned by SettingsTab.

import { AlertTriangle, RotateCcw, FileJson, Trash2 } from "lucide-react";
import { Section } from "./shared";
import { retryDeadQueue, clearDeadQueue, exportDeadQueueJson } from "../../lib/offlineQueue";
import type { useToast } from "../../components/ui/Toast";

/** Recovery view for writes that exhausted their retries. */
export default function FailedWritesSection({
  queueLen,
  deadLen,
  toast,
}: {
  queueLen: number;
  deadLen: number;
  toast: ReturnType<typeof useToast>["toast"];
}) {
  return (
    <Section title="Failed Writes" icon={AlertTriangle} danger={deadLen > 0}>
      <div className="space-y-3 text-sm">
        <p className="text-fg-muted">
          Pending: <span className="text-fg font-mono">{queueLen}</span>
          {" · "}
          Dead-lettered: <span className={deadLen > 0 ? "text-danger-fg font-mono" : "text-fg font-mono"}>{deadLen}</span>
        </p>
        {deadLen === 0 ? (
          <p className="text-xs text-fg-subtle">
            Writes that fail 10 retries land here for manual recovery. Normal operation shows zero.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => {
                const n = retryDeadQueue();
                toast("info", `Re-queued ${n} write${n !== 1 ? "s" : ""}`);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-accent hover:bg-accent-strong text-accent-on transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retry all
            </button>
            <button
              onClick={() => {
                const blob = new Blob([exportDeadQueueJson()], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `failed-writes-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-line hover:bg-accent-soft text-fg-2 hover:text-fg-strong transition-colors"
            >
              <FileJson className="w-3.5 h-3.5" />
              Export JSON
            </button>
            <button
              onClick={() => {
                if (confirm(`Permanently discard ${deadLen} failed write${deadLen !== 1 ? "s" : ""}?`)) {
                  clearDeadQueue();
                  toast("info", "Dead queue cleared");
                }
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-danger/30 hover:bg-danger/10 text-danger-fg transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Discard
            </button>
          </div>
        )}
      </div>
    </Section>
  );
}
