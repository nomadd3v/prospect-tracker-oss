// Tracking health indicator — makes "tracking dead" impossible to confuse with
// "not in the field". Green = fix within 20 min; red = enabled but no fix for
// >20 min; grey = off. Shows queue depth (fixes captured but not yet on the
// server) and the last upload result.

import { Activity, AlertTriangle, BatteryWarning, RefreshCw, UploadCloud } from "lucide-react";
import { useTracking } from "../../store/TrackingContext";

/** Badge showing whether background tracking is alive and uploading. */
export default function TrackingHealthBadge({ compact = false }: { compact?: boolean }) {
  const { health, queueDepth, lastUploadOk, batteryExempt, requestBatteryExemption, retryUploads } = useTracking();

  const tone =
    health.status === "ok"
      ? "text-ok-fg bg-ok-soft border-ok/20"
      : health.status === "dead"
        ? "text-danger-fg bg-danger-soft border-danger/30"
        : health.status === "unknown"
          ? "text-warn-fg bg-warn-soft border-warn/20"
          : "text-fg-muted bg-raised border-line";

  const Icon = health.status === "dead" ? AlertTriangle : Activity;

  if (compact) {
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium ${tone}`}
        title={health.label}
        data-testid="tracking-health-compact"
      >
        <Icon className="w-3 h-3" />
        {health.status === "off" ? "GPS off" : health.lastFixAgeMin === null ? "GPS …" : `GPS ${health.lastFixAgeMin}m`}
        {queueDepth > 0 && <span className="opacity-80">· {queueDepth}q</span>}
      </span>
    );
  }

  return (
    <div className={`rounded-lg border px-3 py-2 text-xs ${tone}`} data-testid="tracking-health">
      <div className="flex items-center gap-2">
        <Icon className={`w-4 h-4 ${health.status === "dead" ? "animate-pulse" : ""}`} />
        <span className="font-medium">{health.label}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] opacity-90">
        <span className="inline-flex items-center gap-1">
          <UploadCloud className="w-3 h-3" />
          {queueDepth} queued
          {lastUploadOk === false && <span className="text-danger-fg"> · last upload failed</span>}
          {lastUploadOk === true && <span> · uploads OK</span>}
        </span>
        {queueDepth > 0 && (
          <button
            onClick={() => void retryUploads()}
            className="inline-flex items-center gap-1 underline decoration-dotted"
          >
            <RefreshCw className="w-3 h-3" /> retry now
          </button>
        )}
        {batteryExempt === false && (
          <button
            onClick={() => void requestBatteryExemption({ force: true })}
            className="inline-flex items-center gap-1 text-warn-fg underline decoration-dotted"
          >
            <BatteryWarning className="w-3 h-3" /> battery not unrestricted — fix
          </button>
        )}
      </div>
      {health.status === "dead" && (
        <p className="mt-1 text-[11px] text-danger-fg">
          Tracking is on but nothing has been recorded. Check the persistent notification, location permission
          (“Allow all the time”), and battery “Unrestricted”. Stop and Start tracking to reset.
        </p>
      )}
    </div>
  );
}
