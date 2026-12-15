/**
 * trackQueue — durable local queue for GPS fixes captured by the JS (web /
 * fallback) path, with exponential-backoff retry and NO drop-on-failure.
 *
 * Why this exists: `flushToSupabase` used to fire-and-forget a debounced upsert
 * and, on error, push the whole day row into the generic offline queue — which
 * dead-letters after 10 retries. Mileage is paycheck-affecting; a fix must never
 * evaporate because the network was bad ten times in a row.
 *
 * On native Android the transistorsoft SQLite store + autoSync is the durable
 * queue (see `useLocationTracking`); this module is the web-path equivalent and
 * the single place the health indicator reads "queue depth" from on web.
 *
 * Storage: localStorage (Capacitor Preferences resolves to the same WebView
 * storage on Android and adds an async hop — not worth it here).
 */

import type { TrackPoint } from "../hooks/useLocationTracking";

/** Local-storage key for queued GPS points. */
export const TRACK_QUEUE_KEY = "bb-track-queue";
/** Local-storage key for upload retry metadata. */
export const TRACK_QUEUE_META_KEY = "bb-track-queue-meta";

/** Backoff schedule: 5s, 10s, 20s, … capped at 5 min. Never gives up. */
export const BACKOFF_BASE_MS = 5_000;
/** Upper bound (ms) on the upload retry backoff. */
export const BACKOFF_MAX_MS = 5 * 60 * 1000;

export interface TrackQueueMeta {
  /** Consecutive failed flushes. Reset to 0 on success. */
  failures: number;
  /** Epoch ms before which flush() is a no-op (backoff gate). */
  nextAttemptAt: number;
  /** Epoch ms of the last successful flush, or null. */
  lastSuccessAt: number | null;
  /** Last error message, for the health indicator. */
  lastError: string | null;
}

const DEFAULT_META: TrackQueueMeta = { failures: 0, nextAttemptAt: 0, lastSuccessAt: null, lastError: null };

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    // Quota — keep what we can. Do NOT silently drop; surface loudly.
    console.error("[trackQueue] persist failed:", e);
  }
}

/** Read GPS points waiting for upload. */
export function loadTrackQueue(): TrackPoint[] {
  const q = load<TrackPoint[]>(TRACK_QUEUE_KEY, []);
  return Array.isArray(q) ? q : [];
}

/** Read upload retry metadata (attempts, next try, last result). */
export function getTrackQueueMeta(): TrackQueueMeta {
  return { ...DEFAULT_META, ...load<Partial<TrackQueueMeta>>(TRACK_QUEUE_META_KEY, {}) };
}

/** Number of GPS points waiting for upload. */
export function getTrackQueueDepth(): number {
  return loadTrackQueue().length;
}

/** Append fixes to the durable queue (dedup by ts). Idempotent. */
export function enqueueTrackPoints(points: TrackPoint[]): number {
  if (points.length === 0) return getTrackQueueDepth();
  const q = loadTrackQueue();
  const seen = new Set(q.map((p) => p.ts));
  for (const p of points) {
    if (!seen.has(p.ts)) {
      q.push(p);
      seen.add(p.ts);
    }
  }
  save(TRACK_QUEUE_KEY, q);
  return q.length;
}

/** Backoff delay for the Nth consecutive failure (N ≥ 1). */
export function backoffMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failures - 1));
}

export type TrackUploader = (points: TrackPoint[]) => Promise<void>;

export interface FlushResult {
  /** "skipped" = backoff gate not yet open or queue empty. */
  outcome: "skipped" | "ok" | "failed";
  uploaded: number;
  remaining: number;
  meta: TrackQueueMeta;
}

/**
 * Try to upload everything in the queue. On success the queue is cleared and
 * backoff resets; on failure the points STAY queued and the next attempt is
 * pushed out by `backoffMs(failures)`. Pass `force` to ignore the backoff gate
 * (e.g. the rep tapped "retry now").
 */
export async function flushTrackQueue(
  upload: TrackUploader,
  opts: { now?: number; force?: boolean } = {},
): Promise<FlushResult> {
  const now = opts.now ?? Date.now();
  const meta = getTrackQueueMeta();
  const q = loadTrackQueue();
  if (q.length === 0) return { outcome: "skipped", uploaded: 0, remaining: 0, meta };
  if (!opts.force && now < meta.nextAttemptAt) {
    return { outcome: "skipped", uploaded: 0, remaining: q.length, meta };
  }
  try {
    await upload(q);
    // Only drop what we uploaded — points enqueued during the await survive.
    const after = loadTrackQueue();
    const sent = new Set(q.map((p) => p.ts));
    const remaining = after.filter((p) => !sent.has(p.ts));
    save(TRACK_QUEUE_KEY, remaining);
    const next: TrackQueueMeta = { failures: 0, nextAttemptAt: 0, lastSuccessAt: now, lastError: null };
    save(TRACK_QUEUE_META_KEY, next);
    return { outcome: "ok", uploaded: q.length, remaining: remaining.length, meta: next };
  } catch (e) {
    const failures = meta.failures + 1;
    const next: TrackQueueMeta = {
      failures,
      nextAttemptAt: now + backoffMs(failures),
      lastSuccessAt: meta.lastSuccessAt,
      lastError: e instanceof Error ? e.message : String(e),
    };
    save(TRACK_QUEUE_META_KEY, next);
    return { outcome: "failed", uploaded: 0, remaining: q.length, meta: next };
  }
}

/** Test/support helper. */
export function clearTrackQueue(): void {
  save(TRACK_QUEUE_KEY, []);
  save(TRACK_QUEUE_META_KEY, DEFAULT_META);
}
