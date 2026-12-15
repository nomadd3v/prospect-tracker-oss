/**
 * Corridor-based candidate selection.
 *
 * Given a start A and end B (lat/lng), picks DbRecord rows that lie along the
 * A→B corridor (ellipse with foci at A/B and semi-minor axis = widthMiles),
 * then returns the top N or as many as fit inside a time budget.
 *
 * The Route tab does the actual sequencing via RouteXL — this module only
 * *selects* stops.
 *
 * Business rule: default per-stop visit time is 3 min (cold door-knock,
 * not a B2B meeting).
 */

import { haversine } from "./clustering";
import type { DbRecord } from "../types/prospect";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Cold door-knock: most stops under 3 min. See feedback_canvass_visit_duration.md. */
export const DEFAULT_VISIT_MIN = 3;
/** Assumed average driving speed (mph) used when estimating route time. */
export const DEFAULT_AVG_MPH = 25;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LatLng {
  lat: number;
  lng: number;
}

export interface CorridorOpts {
  widthMiles?: number;
  mode?: "count" | "budget";
  count?: number;
  minutes?: number;
  visitMin?: number;
  avgMph?: number;
}

export interface CorridorResult {
  stops: DbRecord[];
  estMinutes: number;
  rejected: number;
  a: LatLng;
  b: LatLng;
}

// ---------------------------------------------------------------------------
// Core functions
// ---------------------------------------------------------------------------

/**
 * Ellipse test: a point is in the corridor iff
 *   dist(a, p) + dist(b, p) ≤ dist(a, b) + 2·width
 *
 * This catches points between A and B within `widthMiles` of the line,
 * plus points slightly past either endpoint.
 */
export function filterCorridor(
  records: DbRecord[],
  a: LatLng,
  b: LatLng,
  widthMiles: number,
): DbRecord[] {
  const baseLine = haversine(a.lat, a.lng, b.lat, b.lng);
  const maxSum = baseLine + 2 * Math.max(0.1, widthMiles);
  return records.filter((r) => {
    if (typeof r.lat !== "number" || typeof r.lng !== "number") return false;
    if (!r.lat && !r.lng) return false; // skip zero-coord records
    const da = haversine(a.lat, a.lng, r.lat, r.lng);
    const db = haversine(b.lat, b.lng, r.lat, r.lng);
    return da + db <= maxSum;
  });
}

/**
 * Scalar projection of record p onto the A→B line, in miles from A.
 * Uses law-of-cosines inversion — no planar approximation, stays accurate
 * within a single city/region.
 */
function projectOnLine(a: LatLng, b: LatLng, r: DbRecord): number {
  const total = haversine(a.lat, a.lng, b.lat, b.lng);
  if (total === 0) return 0;
  const da = haversine(a.lat, a.lng, r.lat, r.lng);
  const db = haversine(b.lat, b.lng, r.lat, r.lng);
  const cosA = (da * da + total * total - db * db) / (2 * da * total);
  return da * Math.max(-1, Math.min(1, cosA));
}

function driveMinutes(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  avgMph: number,
): number {
  const miles = haversine(fromLat, fromLng, toLat, toLng);
  return (miles / avgMph) * 60;
}

function estimateTotal(
  a: LatLng,
  b: LatLng,
  stops: DbRecord[],
  visitMin: number,
  avgMph: number,
): number {
  if (stops.length === 0) {
    return Math.round(driveMinutes(a.lat, a.lng, b.lat, b.lng, avgMph));
  }
  let total = 0;
  let prev: LatLng = a;
  for (const r of stops) {
    total += driveMinutes(prev.lat, prev.lng, r.lat, r.lng, avgMph) + visitMin;
    prev = { lat: r.lat, lng: r.lng };
  }
  total += driveMinutes(prev.lat, prev.lng, b.lat, b.lng, avgMph);
  return Math.round(total);
}

/**
 * Select corridor stops. Returns `{ stops, estMinutes, rejected }`.
 *
 * `mode === 'count'`: Sort by score desc, take top N, then re-order by
 *   projection so the time estimate reflects a sensible traversal.
 *
 * `mode === 'budget'`: Sort by projection (A→B order), greedy-pick until the
 *   minute budget is exhausted (including a reserved tail-drive to B).
 */
export function selectCorridorStops(
  records: DbRecord[],
  a: LatLng,
  b: LatLng,
  opts: CorridorOpts = {},
): Omit<CorridorResult, "a" | "b"> {
  const {
    widthMiles = 2,
    mode = "count",
    count = 10,
    minutes = 120,
    visitMin = DEFAULT_VISIT_MIN,
    avgMph = DEFAULT_AVG_MPH,
  } = opts;

  const inCorridor = filterCorridor(records, a, b, widthMiles);
  const rejected = records.length - inCorridor.length;

  if (mode === "count") {
    const ranked = [...inCorridor]
      .sort((x, y) => (y.score ?? 0) - (x.score ?? 0))
      .slice(0, count);
    const ordered = ranked
      .map((r) => ({ r, proj: projectOnLine(a, b, r) }))
      .sort((x, y) => x.proj - y.proj)
      .map((e) => e.r);
    return {
      stops: ordered,
      estMinutes: estimateTotal(a, b, ordered, visitMin, avgMph),
      rejected,
    };
  }

  // budget mode: pick in corridor order, stop when time budget is exceeded
  const ordered = inCorridor
    .map((r) => ({ r, proj: projectOnLine(a, b, r) }))
    .sort((x, y) => x.proj - y.proj)
    .map((e) => e.r);

  const picked: DbRecord[] = [];
  let totalMin = 0;
  let prev: LatLng = a;

  for (const r of ordered) {
    const cost = driveMinutes(prev.lat, prev.lng, r.lat, r.lng, avgMph) + visitMin;
    const tailDrive = driveMinutes(r.lat, r.lng, b.lat, b.lng, avgMph);
    // Reserve the tail drive so we don't exceed the budget including the
    // trip back to the end waypoint.
    if (totalMin + cost + tailDrive > minutes) break;
    picked.push(r);
    totalMin += cost;
    prev = { lat: r.lat, lng: r.lng };
  }

  return {
    stops: picked,
    estMinutes: estimateTotal(a, b, picked, visitMin, avgMph),
    rejected,
  };
}
