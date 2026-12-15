// Day-by-day mileage log + CSV export. Extracted from MileagePanel.tsx
// — the "history/review/export" half, used by the desk Analytics tab only.

import { useState } from "react";
import { Trash2, Download } from "lucide-react";
import { getMileageByDay } from "../../hooks/useLocationTracking";
import { useTracking } from "../../store/TrackingContext";

interface TrackPoint {
  lat: number;
  lng: number;
  ts: string;
}

function formatDuration(points: TrackPoint[]): string {
  if (points.length < 2) return "--";
  const start = new Date(points[0].ts).getTime();
  const end = new Date(points[points.length - 1].ts).getTime();
  const mins = Math.round((end - start) / 60000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  return `${h}h ${mins % 60}m`;
}

function formatTime(ts: string): string {
  return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00");
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function exportMileageCSV(
  days: { date: string; points: TrackPoint[]; miles: number }[],
) {
  const rows = days.map((d) => ({
    Date: d.date,
    Miles: d.miles.toFixed(1),
    Points: String(d.points.length),
    Start: d.points.length >= 1 ? formatTime(d.points[0].ts) : "",
    End: d.points.length >= 2 ? formatTime(d.points[d.points.length - 1].ts) : "",
    Duration: formatDuration(d.points),
  }));
  const cols = Object.keys(rows[0]) as (keyof (typeof rows)[0])[];
  const esc = (v: string) => '"' + v.replace(/"/g, '""') + '"';
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: "mileage-log.csv" });
  a.click();
  URL.revokeObjectURL(url);
}

/** Per-day mileage list with review and CSV export. */
export default function MileageHistory() {
  const { allTracks, clearTracks } = useTracking();
  const [showConfirm, setShowConfirm] = useState<string | null>(null);
  const days = getMileageByDay(allTracks);

  return (
    <>
      {/* Mileage Log */}
      <div className="bg-surface border border-line rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-semibold text-fg-strong">Mileage Log</h3>
            <p className="text-xs text-fg-subtle">
              {days.length} day{days.length !== 1 ? "s" : ""} recorded
            </p>
          </div>
          {days.length > 0 &&
            (showConfirm === "all" ? (
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    clearTracks();
                    setShowConfirm(null);
                  }}
                  className="px-3 py-1 text-xs text-danger-fg bg-danger-soft border border-danger/20 rounded-lg"
                >
                  Confirm Clear All
                </button>
                <button onClick={() => setShowConfirm(null)} className="px-3 py-1 text-xs text-fg-muted bg-raised rounded-lg">
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowConfirm("all")}
                className="flex items-center gap-1.5 px-3 py-1 text-xs text-danger-fg hover:text-danger-fg transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear All
              </button>
            ))}
        </div>

        {days.length === 0 ? (
          <p className="text-center text-xs text-fg-subtle py-8">No tracking data yet. Start tracking to log mileage.</p>
        ) : (
          <div className="space-y-2">
            {days.map((day) => (
              <div
                key={day.date}
                className="flex items-center justify-between bg-page border border-line rounded-lg px-3 py-2"
              >
                <div>
                  <p className="text-sm font-medium text-fg">{formatDate(day.date)}</p>
                  <p className="text-[11px] text-fg-subtle">
                    {day.points.length} points
                    {day.points.length >= 2 && (
                      <>
                        {" "}
                        &middot; {formatTime(day.points[0].ts)} - {formatTime(day.points[day.points.length - 1].ts)}{" "}
                        &middot; {formatDuration(day.points)}
                      </>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-semibold text-fg-strong font-mono">{day.miles.toFixed(1)} mi</span>
                  {showConfirm === day.date ? (
                    <div className="flex gap-1">
                      <button
                        onClick={() => {
                          clearTracks(day.date);
                          setShowConfirm(null);
                        }}
                        className="px-2 py-0.5 text-xs text-danger-fg bg-danger-soft rounded"
                      >
                        Delete
                      </button>
                      <button onClick={() => setShowConfirm(null)} className="px-2 py-0.5 text-xs text-fg-muted bg-raised rounded">
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setShowConfirm(day.date)}
                      className="text-fg-subtle hover:text-fg-muted text-sm"
                      title="Delete this day"
                    >
                      &times;
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Export */}
      {days.length > 0 && (
        <div className="bg-surface border border-line rounded-xl p-4">
          <h3 className="text-sm font-semibold text-fg-strong mb-1">Export Mileage</h3>
          <p className="text-xs text-fg-subtle mb-3">Download your mileage log as CSV for expense reporting.</p>
          <button
            onClick={() => exportMileageCSV(days)}
            className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-accent-fg bg-accent-soft border border-accent/20 rounded-lg hover:bg-accent/20 transition-colors"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        </div>
      )}
    </>
  );
}
