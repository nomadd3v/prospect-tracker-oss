/**
 * trackingStatus — records WHY location data is absent.
 *
 * Every tracking lifecycle transition (start / stop / kill-recovery / heartbeat
 * gap / permission revoked / upload failure) lands as a `usage_events` row with
 * `event = 'action'` and `name = 'tracking:<kind>'` (see the schema).
 * Goes through `logUsage`, which buffers, flushes, and falls back to the
 * offline queue — so the status trail survives the same conditions the GPS
 * trail does.
 *
 * Query: select created_at, name, meta from bb_prospect.usage_events
 *        where name like 'tracking:%' order by created_at;
 */

import { logUsage } from "./usageLog";

export type TrackingStatusKind =
  | "start" // rep tapped Start (or auto-arm prompt accepted)
  | "stop" // rep tapped Stop
  | "recovered" // app relaunched and found the native service still running
  | "kill-recovery" // app relaunched, native service was NOT running but the toggle was on → restarted
  | "boot" // native startOnBoot brought tracking back after a reboot
  | "heartbeat-gap" // enabled, but no fix for > DEAD_AFTER_MS
  | "permission-revoked"
  | "stopped-externally" // onEnabledChange(false) without a Stop tap
  | "upload-failed" // native autoSync HTTP non-2xx
  | "battery-opt-prompted"
  | "auto-arm-prompted"
  | "auto-arm-declined";

const LS_KEY = "bb-tracking-status-last";

/** Log a tracking status transition. Never throws. */
export function logTrackingStatus(kind: TrackingStatusKind, meta?: Record<string, unknown>): void {
  try {
    logUsage("action", `tracking:${kind}`, meta);
    localStorage.setItem(LS_KEY, JSON.stringify({ kind, at: new Date().toISOString() }));
  } catch {
    /* telemetry must never break tracking */
  }
}

/** Last status written on this device (for the health badge tooltip). */
export function getLastTrackingStatus(): { kind: TrackingStatusKind; at: string } | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? (JSON.parse(raw) as { kind: TrackingStatusKind; at: string }) : null;
  } catch {
    return null;
  }
}
