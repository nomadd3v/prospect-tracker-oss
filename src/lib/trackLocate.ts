/**
 * Where was the rep at a given instant, per the day's GPS breadcrumbs?
 * Pure: nearest point in time, linearly interpolated between the bracketing
 * points when both sit within `maxGapMs` of the target.
 */

export interface LocatePoint {
  lat: number;
  lng: number;
  /** ISO-8601 string or epoch ms. */
  ts: string | number;
}

export interface LocateResult {
  lat: number;
  lng: number;
  /** Distance in time from `at` to the breadcrumb(s) the fix is based on. */
  gapMs: number;
  /**
   * True when the fix comes from the last breadcrumb before a tracking
   * silence (the phone stops reporting while parked at a stop), rather than
   * from points bracketing `at`.
   */
  dwell?: boolean;
}

function toMs(ts: string | number): number {
  return typeof ts === "number" ? ts : Date.parse(ts);
}

/** Estimate where the rep was at time `at` from the nearest GPS fixes; null when the fixes are too far apart in time. */
export function locateAt(
  points: readonly LocatePoint[],
  at: Date,
  maxGapMs = 15 * 60_000,
  maxDwellMs = 90 * 60_000,
): LocateResult | null {
  const target = at.getTime();
  if (!Number.isFinite(target)) return null;

  const pts = points
    .map((p) => ({ lat: p.lat, lng: p.lng, t: toMs(p.ts) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .sort((a, b) => a.t - b.t);
  if (pts.length === 0) return null;

  // First point at or after the target.
  let after = pts.findIndex((p) => p.t >= target);
  let before = after === -1 ? pts.length - 1 : after - 1;
  if (after === -1) after = -1;
  if (before < 0) before = -1;

  const b = before >= 0 ? pts[before] : null;
  const a = after >= 0 ? pts[after] : null;
  const gapB = b ? target - b.t : Infinity;
  const gapA = a ? a.t - target : Infinity;

  if (b && a && gapB <= maxGapMs && gapA <= maxGapMs) {
    const span = a.t - b.t;
    const f = span === 0 ? 0 : (target - b.t) / span;
    return {
      lat: b.lat + (a.lat - b.lat) * f,
      lng: b.lng + (a.lng - b.lng) * f,
      gapMs: Math.min(gapB, gapA),
    };
  }
  const nearest = gapB <= gapA ? b : a;
  const gap = Math.min(gapB, gapA);
  if (nearest && gap <= maxGapMs) return { lat: nearest.lat, lng: nearest.lng, gapMs: gap };

  // Dwell: tracking went quiet before `at` and stayed quiet well past it —
  // the phone stops reporting while parked, so the rep was most likely at
  // the last breadcrumb. Trust that point for up to maxDwellMs.
  const silentAfter = !a || gapA > 2 * maxGapMs;
  if (b && silentAfter && gapB <= maxDwellMs) {
    return { lat: b.lat, lng: b.lng, gapMs: gapB, dwell: true };
  }
  return null;
}
