// Dwell-cluster location matching (transcript-to-stop matching).
//
// Derives "where the rep dwelled" from the day's timestamped GPS trail and
// ranks canvass stops by proximity to those dwells — so the transcript no-match
// branch can offer "Stopped today — 10:32a · Sunrise Cantina (0.1 mi)" instead of a
// blank name search. Pure logic over location_tracks + haversine; no I/O.
// Native trails carry transistorsoft arrival/departure flags, which are read
// directly; older/web trails fall back to geometric clustering. A Plaud
// recording's start time pins the stop the rep was parked at.

import { haversine } from "./clustering";

export interface TrackPt {
  lat: number;
  lng: number;
  /** ISO-8601 timestamp. */
  ts: string;
  /** transistorsoft `is_moving` at capture: false = arrival, true = departure. */
  moving?: boolean;
  /** 15-min heartbeat fix — proves tracking was alive, not a motion event. */
  hb?: boolean;
}

export interface DwellCluster {
  /** Centroid of the dwell. */
  lat: number;
  lng: number;
  startTs: string;
  endTs: string;
  durationMin: number;
  /** Number of trail points in the cluster. */
  pointCount: number;
}

export interface DwellOpts {
  /** A point within this distance of the running centroid extends the dwell. */
  radiusMi?: number;
  /** Minimum total duration to count as a dwell (filters drive-bys / red lights). */
  minDwellMin?: number;
  /**
   * Minimum dwell when the trail carries motion flags. transistorsoft only flags
   * an arrival after `stopTimeout` (2 min) of stillness, so the flagged dwell
   * already starts late and a red light never produces one.
   */
  minMotionDwellMin?: number;
}

const DEFAULT_DWELL: Required<DwellOpts> = {
  radiusMi: 0.05, // ~265 ft — tight enough to separate adjacent businesses
  minDwellMin: 4,
  minMotionDwellMin: 1,
};

function minutesBetween(aTs: string, bTs: string): number {
  return Math.abs(new Date(bTs).getTime() - new Date(aTs).getTime()) / 60_000;
}

/**
 * Group a day's trail into dwell clusters: maximal runs of consecutive points
 * that stay within `radiusMi` of the run's centroid. A dwell's duration runs
 * from the run's first point until the point that *breaks* the run (i.e. when
 * the rep moved away) — NOT just the last in-radius point. This matters because
 * the real trail is movement-filtered (`useLocationTracking` skips points <~50ft
 * apart; capgo adds a native distance filter), so a parked phone often logs just
 * an arrival point and a departure point. Bounding the dwell by the departure
 * timestamp makes a sparse "arrival … (10 min) … departure-far" pair register as
 * a 10-min dwell instead of being dropped as a 0-min single point.
 * Input need not be pre-sorted; it is sorted by ts internally.
 */
export function deriveDwellClusters(points: readonly TrackPt[], opts?: DwellOpts): DwellCluster[] {
  const { radiusMi, minDwellMin, minMotionDwellMin } = { ...DEFAULT_DWELL, ...opts };
  const pts = [...points]
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.ts)
    .sort((a, b) => a.ts.localeCompare(b.ts));
  if (pts.length === 0) return [];
  // Native trails record the arrival/departure itself — read it, don't infer it.
  if (pts.some((p) => p.moving === false)) return motionDwells(pts, minMotionDwellMin);

  const clusters: DwellCluster[] = [];
  let run: TrackPt[] = [];
  let sumLat = 0;
  let sumLng = 0;

  // `endTs`: when the rep left the dwell. The departure (break) point bounds it
  // when present; otherwise the last in-run point (trail ended while still here).
  const flush = (endTs: string) => {
    if (run.length === 0) return;
    const first = run[0]!;
    const durationMin = minutesBetween(first.ts, endTs);
    if (durationMin >= minDwellMin) {
      clusters.push({
        lat: sumLat / run.length,
        lng: sumLng / run.length,
        startTs: first.ts,
        endTs,
        durationMin: Math.round(durationMin * 10) / 10,
        pointCount: run.length,
      });
    }
    run = [];
    sumLat = 0;
    sumLng = 0;
  };

  for (const p of pts) {
    if (run.length === 0) {
      run = [p];
      sumLat = p.lat;
      sumLng = p.lng;
      continue;
    }
    const cLat = sumLat / run.length;
    const cLng = sumLng / run.length;
    const dist = haversine(p.lat, p.lng, cLat, cLng);
    if (dist <= radiusMi) {
      run.push(p);
      sumLat += p.lat;
      sumLng += p.lng;
    } else {
      // Moved away. If the departure point is still LOCAL (just pulled out of the
      // lot), attribute the dwell up to its timestamp — this captures the sparse
      // "arrival … long gap … near departure" case the movement filter produces.
      // If it jumped FAR, the rep traveled, so we can't credit that gap as dwell:
      // fall back to the last in-run point (a lone arrival point → 0 min → dropped,
      // which correctly avoids inventing a dwell out of a drive-by).
      const endTs = dist <= radiusMi * 3 ? p.ts : run[run.length - 1]!.ts;
      flush(endTs);
      run = [p];
      sumLat = p.lat;
      sumLng = p.lng;
    }
  }
  flush(run[run.length - 1]!.ts);
  return clusters;
}

/**
 * Dwells from transistorsoft motion flags: each `moving:false` fix opens a dwell
 * that runs until the next `moving:true` fix (or the trail's last point). Fixes
 * in between (heartbeats, jitter) refine the centroid; the departure fix does not.
 */
function motionDwells(pts: readonly TrackPt[], minDwellMin: number): DwellCluster[] {
  const clusters: DwellCluster[] = [];
  let run: TrackPt[] | null = null;
  const close = (endTs: string) => {
    if (!run) return;
    const durationMin = minutesBetween(run[0]!.ts, endTs);
    if (durationMin >= minDwellMin) {
      clusters.push({
        lat: run.reduce((a, p) => a + p.lat, 0) / run.length,
        lng: run.reduce((a, p) => a + p.lng, 0) / run.length,
        startTs: run[0]!.ts,
        endTs,
        durationMin: Math.round(durationMin * 10) / 10,
        pointCount: run.length,
      });
    }
    run = null;
  };
  for (const p of pts) {
    if (run) {
      if (p.moving === true) close(p.ts);
      else if (p.moving === false || p.hb) run.push(p);
      // An unflagged fix while parked is a stray location update — ignore it.
    } else if (p.moving === false) {
      run = [p];
    }
  }
  const open: TrackPt[] | null = run;
  if (open) close(open[open.length - 1]!.ts);
  return clusters;
}

export interface DwellCandidate<T> {
  stop: T;
  /** When the rep arrived at the dwell this stop matched. */
  startTs: string;
  durationMin: number;
  distanceMi: number;
  /** The rep was parked here when the recording started. */
  atRecording?: boolean;
}

export interface RankOpts {
  /** A stop must be within this distance of a dwell centroid to be a candidate. */
  maxMatchMi?: number;
  /**
   * Recording start (UTC ISO-8601). The stop whose dwell spans it is flagged
   * `atRecording` and ranked first; the rest keep time order.
   */
  recordedAt?: string;
}

/** Recordings often start just before the arrival flag or run past departure. */
const RECORDING_SLACK_MIN = 5;

function spans(c: DwellCluster, iso: string): boolean {
  const t = new Date(iso).getTime();
  const slack = RECORDING_SLACK_MIN * 60_000;
  return t >= new Date(c.startTs).getTime() - slack && t <= new Date(c.endTs).getTime() + slack;
}

const DEFAULT_MATCH_MI = 0.15; // ~790 ft — generous vs GPS jitter + parking-lot offset

/** A stop usable for location matching: has finite coordinates. */
function hasCoords<T extends { lat?: number | null; lng?: number | null }>(
  s: T,
): s is T & { lat: number; lng: number } {
  return Number.isFinite(s.lat as number) && Number.isFinite(s.lng as number) &&
    (s.lat as number) !== 0 && (s.lng as number) !== 0;
}

/**
 * Rank stops by proximity to the day's dwells. For each dwell (earliest first),
 * pick the nearest stop within `maxMatchMi`; return a time-ordered list with one
 * entry per stop (its earliest/closest dwell). Stops without coords are ignored
 * (they remain reachable via name search). Pure + deterministic.
 */
export function rankStopsByDwell<T extends { id: string; lat?: number | null; lng?: number | null }>(
  clusters: readonly DwellCluster[],
  stops: readonly T[],
  opts?: RankOpts,
): DwellCandidate<T>[] {
  const maxMatchMi = opts?.maxMatchMi ?? DEFAULT_MATCH_MI;
  const located = stops.filter(hasCoords);
  if (located.length === 0) return [];

  const ordered = [...clusters].sort((a, b) => a.startTs.localeCompare(b.startTs));
  const bestById = new Map<string, DwellCandidate<T>>();

  for (const c of ordered) {
    let nearest: T | null = null;
    let nearestD = Infinity;
    for (const s of located) {
      const d = haversine(s.lat, s.lng, c.lat, c.lng);
      if (d <= maxMatchMi && d < nearestD) {
        nearest = s;
        nearestD = d;
      }
    }
    if (!nearest) continue;
    const existing = bestById.get(nearest.id);
    const atRecording = opts?.recordedAt ? spans(c, opts.recordedAt) : false;
    // keep the earliest dwell for a given stop (clusters are time-ordered),
    // unless a later visit is the one the recording was made at
    if (!existing || (atRecording && !existing.atRecording)) {
      bestById.set(nearest.id, {
        stop: nearest,
        startTs: c.startTs,
        durationMin: c.durationMin,
        distanceMi: Math.round(nearestD * 100) / 100,
        ...(atRecording ? { atRecording } : {}),
      });
    }
  }

  return [...bestById.values()].sort(
    (a, b) => Number(!!b.atRecording) - Number(!!a.atRecording) || a.startTs.localeCompare(b.startTs),
  );
}

/** Convenience: trail points + stops → ranked "stopped today" candidates. */
export function dwellCandidates<T extends { id: string; lat?: number | null; lng?: number | null }>(
  points: readonly TrackPt[],
  stops: readonly T[],
  opts?: DwellOpts & RankOpts,
): DwellCandidate<T>[] {
  return rankStopsByDwell(deriveDwellClusters(points, opts), stops, opts);
}
