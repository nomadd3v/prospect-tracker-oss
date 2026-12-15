// Live GPS tracking start/stop + today's stats. Extracted from MileagePanel.tsx
// so both the field and desk surfaces can compose mileage UI independently.

import { MapPin, Play, Square, Radio } from "lucide-react";
import { getMileageByDay, isLocalDay } from "../../hooks/useLocationTracking";
import { useTracking } from "../../store/TrackingContext";
import { localTodayStr } from "../../lib/date";
import TrackingHealthBadge from "./TrackingHealthBadge";
import { useFeature } from "../../hooks/useFeature";

function formatMiles(miles: number): string {
  return miles < 0.1 ? `${Math.round(miles * 5280)} ft` : `${miles.toFixed(1)} mi`;
}

/** Start/stop tracking and today's live stats. */
export default function MileageControls() {
  const { tracking, startTracking, stopTracking, todayMiles, allTracks, currentPos } =
    useTracking();

  const debug = useFeature("tracking_debug");
  const days = getMileageByDay(allTracks);
  const totalMiles = days.reduce((sum, d) => sum + d.miles, 0);
  const todayKey = localTodayStr();

  return (
    <div className="bg-surface border border-line rounded-xl p-4">
      <div className="flex items-center gap-2 mb-1">
        <MapPin className="w-4 h-4 text-accent-fg" />
        <h3 className="text-sm font-semibold text-fg-strong">Location Tracking</h3>
      </div>
      <p className="text-xs text-fg-subtle mb-3">
        {tracking
          ? "GPS is active — tracking your route in the background."
          : "Start tracking to log mileage for today's canvass route."}
      </p>

      <div className="flex items-center gap-3 mb-3">
        {tracking ? (
          <button
            onClick={() => void stopTracking()}
            className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-danger-fg bg-danger-soft border border-danger/20 rounded-lg hover:bg-danger/20 transition-colors"
          >
            <Square className="w-4 h-4" />
            Stop Tracking
          </button>
        ) : (
          <button
            onClick={() => void startTracking()}
            className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-ok-fg bg-ok-soft border border-ok/20 rounded-lg hover:bg-ok/20 transition-colors"
          >
            <Play className="w-4 h-4" />
            Start Tracking
          </button>
        )}
        {tracking && (
          <div className="flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5 text-ok-fg animate-pulse" />
            <span className="text-xs text-ok-fg font-medium">Recording</span>
          </div>
        )}
      </div>

      {/* Health: last-fix age + queue depth. Red when enabled but silent >20 min. */}
      <div className="mb-3">
        <TrackingHealthBadge />
      </div>

      {/* Today's Stats */}
      <div className={`grid ${debug ? "grid-cols-3" : "grid-cols-1"} gap-3`}>
        <StatCard label="Today" value={formatMiles(todayMiles)} />
        {debug && <StatCard label="Points" value={String(allTracks.filter((t) => isLocalDay(t.ts, todayKey)).length)} />}
        {debug && <StatCard label="All Time" value={formatMiles(totalMiles)} />}
      </div>

      {debug && currentPos && (
        <p className="text-[11px] text-fg-subtle mt-2 font-mono">
          Last: {currentPos.lat.toFixed(5)}, {currentPos.lng.toFixed(5)}
        </p>
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-page border border-line rounded-lg px-3 py-2">
      <p className="text-[11px] text-fg-subtle mb-0.5">{label}</p>
      <p className="text-lg font-semibold text-fg-strong font-mono">{value}</p>
    </div>
  );
}
