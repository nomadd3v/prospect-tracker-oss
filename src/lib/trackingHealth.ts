/**
 * trackingHealth — pure helpers behind the "tracking health" indicator, the
 * heartbeat tagging, and the weekday auto-arm prompt.
 *
 * Everything here is side-effect free so it can be unit-tested without the
 * native stack.  Typical failure
 * modes each helper exists to make visible.
 */

import type { TrackPoint } from "../hooks/useLocationTracking";

// ---------------------------------------------------------------------------
// Heartbeat
// ---------------------------------------------------------------------------

/** Native heartbeat cadence (seconds). transistorsoft minimum is 60. */
export const HEARTBEAT_INTERVAL_S = 15 * 60;

/** `extras` attached to every heartbeat fix — rides through autoSync into the row. */
export const HEARTBEAT_EXTRAS = { hb: true } as const;

/** A point is a heartbeat fix when it carries `hb: true`. */
export function isHeartbeatPoint(p: { hb?: boolean }): boolean {
  return p.hb === true;
}

/**
 * Normalize a transistorsoft-shaped location into a TrackPoint, tagging
 * heartbeat fixes with `hb: true` (read from `extras.hb`). Returns null when the
 * coords are unusable.
 */
export function toTrackPoint(raw: unknown): TrackPoint | null {
  const l = raw as {
    coords?: { latitude?: number; longitude?: number };
    timestamp?: string | number;
    is_moving?: boolean;
    extras?: { hb?: unknown };
  } | null;
  const c = l?.coords;
  if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return null;
  if (l.timestamp === undefined || l.timestamp === null) return null;
  const d = new Date(l.timestamp);
  if (Number.isNaN(d.getTime())) return null;
  const pt: TrackPoint = { lat: c.latitude as number, lng: c.longitude as number, ts: d.toISOString() };
  if (typeof l.is_moving === "boolean") pt.moving = l.is_moving;
  if (l.extras?.hb === true) pt.hb = true;
  return pt;
}

// ---------------------------------------------------------------------------
// Health status
// ---------------------------------------------------------------------------

/** Age after which an enabled tracker with no fix is considered dead (ms). */
export const DEAD_AFTER_MS = 20 * 60 * 1000;

export type HealthStatus = "off" | "ok" | "dead" | "unknown";

export interface HealthInput {
  /** The rep's intent: the toggle is on. */
  enabled: boolean;
  /** ISO ts of the newest fix we know about (native or web), or null. */
  lastFixTs: string | null;
  /** Fixes still sitting in the local/native queue, not yet on the server. */
  queueDepth: number;
  /** Result of the most recent upload attempt, null if none this session. */
  lastUploadOk: boolean | null;
  now?: number;
}

export interface Health {
  status: HealthStatus;
  /** Minutes since the last fix, or null when unknown. */
  lastFixAgeMin: number | null;
  queueDepth: number;
  lastUploadOk: boolean | null;
  /** One-line human summary for the badge / banner. */
  label: string;
}

/** Summarise whether tracking is healthy from the last fix age, queue depth and last upload result. */
export function computeHealth(input: HealthInput): Health {
  const now = input.now ?? Date.now();
  const ageMs = input.lastFixTs ? now - Date.parse(input.lastFixTs) : null;
  const lastFixAgeMin = ageMs === null || Number.isNaN(ageMs) ? null : Math.max(0, Math.round(ageMs / 60_000));
  const base = { lastFixAgeMin, queueDepth: input.queueDepth, lastUploadOk: input.lastUploadOk };

  if (!input.enabled) {
    return { ...base, status: "off", label: "Tracking off" };
  }
  if (lastFixAgeMin === null) {
    // Enabled but no fix seen yet — give the GPS a chance before calling it dead.
    return { ...base, status: "unknown", label: "Waiting for first fix…" };
  }
  if (ageMs !== null && ageMs > DEAD_AFTER_MS) {
    return {
      ...base,
      status: "dead",
      label: `No fix for ${lastFixAgeMin} min — tracking may be dead`,
    };
  }
  const queued = input.queueDepth > 0 ? ` · ${input.queueDepth} queued` : "";
  return { ...base, status: "ok", label: `Last fix ${lastFixAgeMin} min ago${queued}` };
}

// ---------------------------------------------------------------------------
// Weekday auto-arm prompt
// ---------------------------------------------------------------------------

/** Time zone of the weekday working-hours window that triggers the tracking prompt. */
export const AUTO_ARM_TZ = "America/New_York";
/** First hour (local, inclusive) of the working window. */
export const AUTO_ARM_START_HOUR = 8; // inclusive, ET
/** Hour (local, exclusive) when the working window ends. */
export const AUTO_ARM_END_HOUR = 19; // exclusive, ET

/** {weekday: 0..6 (Sun=0), hour: 0..23, date: YYYY-MM-DD} of `now` in `tz`. */
export function zonedParts(now: Date, tz: string = AUTO_ARM_TZ): { weekday: number; hour: number; date: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    hour: "numeric",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  // Some engines format hour 0 as "24" with hour12:false — normalize.
  const hour = Number(get("hour")) % 24;
  return {
    weekday: weekdayMap[get("weekday")] ?? -1,
    hour,
    date: `${get("year")}-${get("month")}-${get("day")}`,
  };
}

/** True when `now` is Mon–Fri, 08:00–18:59 ET. */
export function isFieldWindow(now: Date, tz: string = AUTO_ARM_TZ): boolean {
  const { weekday, hour } = zonedParts(now, tz);
  return weekday >= 1 && weekday <= 5 && hour >= AUTO_ARM_START_HOUR && hour < AUTO_ARM_END_HOUR;
}

/**
 * Should we show the "Start tracking for today?" prompt?
 * Never enables silently — this only decides whether to ASK. Once per ET day.
 *
 * @param lastPromptedDate the ET date (YYYY-MM-DD) the prompt was last shown, or null.
 */
export function shouldPromptAutoArm(
  args: { tracking: boolean; lastPromptedDate: string | null; now?: Date; tz?: string },
): { prompt: boolean; today: string } {
  const now = args.now ?? new Date();
  const tz = args.tz ?? AUTO_ARM_TZ;
  const { date } = zonedParts(now, tz);
  if (args.tracking) return { prompt: false, today: date };
  if (args.lastPromptedDate === date) return { prompt: false, today: date };
  return { prompt: isFieldWindow(now, tz), today: date };
}
