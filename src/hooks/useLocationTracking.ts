/**
 * useLocationTracking — records GPS points while the rep drives.
 *
 * Persistence layer: bb_prospect.location_tracks (keyed by date).
 *   - Hydrates the last 30 days from the table on mount so device-switching
 *     doesn't lose the day's mileage.
 *   - NATIVE (Android): capture + upload are owned by transistorsoft — its
 *     SQLite store is the durable queue and native HTTP autoSync POSTs to the
 *     ingest endpoint. JS only mirrors the store for display.
 *   - WEB: points go into `trackQueue` (localStorage, exponential backoff,
 *     never dropped) and are merge-upserted into the day row.
 *
 * Reliability:
 *   - 15-min heartbeat fix tagged `hb:true`, so "tracking on but stationary"
 *     and "tracking dead" are distinguishable rows-vs-no-rows.
 *   - Survives relaunch: the rep's intent is persisted (`bb-tracking-enabled`);
 *     on mount the hook re-attaches to a still-running native service, or
 *     restarts one that died, and logs WHY as a `tracking:*` usage event.
 *   - `health` exposes last-fix age + queue depth for the UI indicator.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { API_ORIGIN } from "../lib/apiBase";
import { isNative } from "../lib/platform";
import { haversine } from "../lib/clustering";
import { getSupabase } from "../lib/supabase";
import type { LocationTrackRow } from "../lib/supabase";
import { useToast } from "../components/ui/Toast";
import { localTodayStr, localDateStr } from "../lib/date";
import {
  computeHealth,
  DEAD_AFTER_MS,
  HEARTBEAT_EXTRAS,
  HEARTBEAT_INTERVAL_S,
  isHeartbeatPoint,
  toTrackPoint,
  type Health,
} from "../lib/trackingHealth";
import { enqueueTrackPoints, flushTrackQueue, getTrackQueueDepth } from "../lib/trackQueue";
import { logTrackingStatus } from "../lib/trackingStatus";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TrackPoint {
  lat: number;
  lng: number;
  /** ISO-8601 timestamp string (UTC) */
  ts: string;
  /**
   * transistorsoft `is_moving` at capture (native pull only). false on a
   * motionchange→stationary = ARRIVAL (dwell start); true = DEPARTURE. Preserved
   * so dwell detection reads the flag instead of re-inferring stops from geometry.
   */
  moving?: boolean;
  /**
   * Heartbeat fix: captured on the 15-min timer while tracking is enabled,
   * regardless of motion. Proves "tracking was alive at this time"; excluded
   * from mileage so GPS jitter while parked doesn't inflate the total.
   */
  hb?: boolean;
}

interface MileageDay {
  date: string;
  points: TrackPoint[];
  miles: number;
}

// Minimal structural type for the transistorsoft plugin surface we touch —
// keeps the dynamic import untyped-safe without pulling the whole SDK type.
interface BgGeoLike {
  ready(config: Record<string, unknown>): Promise<{ enabled: boolean; didDeviceReboot?: boolean }>;
  start(): Promise<unknown>;
  stop(): Promise<unknown>;
  sync(): Promise<unknown>;
  getState(): Promise<{ enabled: boolean }>;
  getCount(): Promise<number>;
  getLocations(): Promise<unknown[]>;
  getCurrentPosition(opts: Record<string, unknown>): Promise<unknown>;
  requestPermission(): Promise<number>;
  onLocation(cb: (loc: unknown) => void, onErr?: (e: unknown) => void): { remove: () => void };
  onMotionChange(cb: (e: unknown) => void): { remove: () => void };
  onHeartbeat(cb: (e: unknown) => void): { remove: () => void };
  onHttp(cb: (e: { success: boolean; status: number; responseText?: string }) => void): { remove: () => void };
  onEnabledChange(cb: (enabled: boolean) => void): { remove: () => void };
  onProviderChange(cb: (e: { enabled?: boolean; status?: number }) => void): { remove: () => void };
  /** Runtime config patch — used to rotate the ingest token's HTTP header without a full ready(). */
  setConfig?(config: Record<string, unknown>): Promise<unknown>;
  deviceSettings?: {
    isIgnoringBatteryOptimizations?: () => Promise<boolean>;
    showIgnoreBatteryOptimizations?: () => Promise<unknown>;
  };
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SETTINGS_KEY = "bb-mileage-settings";
const WEB_FLUSH_DEBOUNCE_MS = 30_000; // coalesce web fixes into one upload
const WEB_RETRY_TICK_MS = 60_000; // how often the web queue re-checks its backoff gate
const PERMISSION_POLL_MS = 30_000; // 30-second permission revocation poll
const NATIVE_SYNC_MS = 45_000; // mirror transistorsoft's native store every 45s
const HEALTH_TICK_MS = 30_000; // re-evaluate last-fix age for the indicator
const UPLOAD_FAIL_LOG_THROTTLE_MS = 10 * 60_000;
// Native autoSync: transistorsoft's OWN native HTTP client POSTs locations
// straight to the ingest endpoint (→ append RPC), surviving a dead/backgrounded
// WebView — no JS pull needed. Auth used to be a build-time-baked shared secret
// (VITE_INGEST_SECRET), which shipped in every bundle — a real leak, not just a
// weak gate. It is now a short-lived HMAC token minted
// per signed-in rep session by this repo's /api/ingest-token — see
// fetchIngestToken() below. The endpoint reads `tz` from the body params to
// bucket points into the client's local date.
const INGEST_URL = `${API_ORIGIN}/api/ingest-tracks`;
const INGEST_TOKEN_URL = `${API_ORIGIN}/api/ingest-token`;
const INGEST_TOKEN_REFRESH_MS = 12 * 60 * 60 * 1000; // refresh well inside the server's 24h TTL
const INGEST_TZ = "America/New_York";

/** Mint a short-lived ingest token for the current signed-in rep session, or null if unavailable. */
async function fetchIngestToken(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) return null;
    const res = await fetch(INGEST_TOKEN_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { token?: unknown };
    return typeof body.token === "string" ? body.token : null;
  } catch {
    return null;
  }
}
// Set ONLY once the OS confirms the battery-opt exemption (not merely "asked").
const BATT_OPT_FLAG = "bb-batt-opt-exempt";
/** The rep's intent — "1" while tracking should be on. Survives relaunch. */
export const TRACKING_ENABLED_KEY = "bb-tracking-enabled";
/** ISO ts of the newest fix seen on this device (any path). */
export const LAST_FIX_KEY = "bb-tracking-last-fix";

/**
 * Decide what the battery-optimization prompt should do on a tracking Start,
 * given the OS exemption state. Pure so the fix is regression-tested without the
 * native stack. The bug this guards: the old code persisted the "resolved" flag
 * unconditionally, so a dismissed/missed prompt on a NOT-exempt device suppressed
 * the nag forever and the app ran un-exempt → OEM kill → tracking gap.
 *
 * @param isExempt OS report from isIgnoringBatteryOptimizations(). `null`/
 *   `undefined` = unknown (e.g. flaky/absent API) → treated as exempt so it never
 *   nags forever.
 */
export function decideBatteryOptPrompt(isExempt: boolean | null | undefined): {
  shouldPrompt: boolean;
  shouldPersist: boolean;
} {
  // Not exempt → prompt, and stay UNRESOLVED so the next Start re-asks.
  if (isExempt === false) return { shouldPrompt: true, shouldPersist: false };
  // Exempt (or unknown) → mark resolved, no prompt.
  return { shouldPrompt: false, shouldPersist: true };
}
const REVOKED_TOAST = "Location permission revoked — tracking stopped";

const DEFAULTS = {
  minDistanceMiles: 0.01, // ~50 ft — skip points closer than this
};

/**
 * transistorsoft config. Single source so mount-recovery and Start apply the
 * same thing. Every key here is verified against the installed
 * @transistorsoft/background-geolocation-types declarations.
 *
 * `ingestToken` is the short-lived token from fetchIngestToken() — null until
 * one has been minted (e.g. the very first ready() on mount, before any
 * Supabase session resolves). Callers refresh it later via bg.setConfig().
 */
export function buildNativeConfig(ingestToken: string | null = null): Record<string, unknown> {
  return {
    geolocation: {
      desiredAccuracy: -1, // DesiredAccuracy.High
      distanceFilter: 16, // ~50 ft, matches the JS minDistanceMiles throttle
      stopTimeout: 2, // minutes of stillness before the stationary state
    },
    app: {
      stopOnTerminate: false, // keep the native service alive after swipe-away
      startOnBoot: true, // resume after a reboot
      enableHeadless: true, // BackgroundGeolocationHeadlessTask.java handles events with no WebView
      heartbeatInterval: HEARTBEAT_INTERVAL_S, // 15 min "still alive" fix (onHeartbeat below)
      notification: {
        title: "Prospect Tracker",
        text: "Recording route — keep this notification so tracking survives",
        sticky: true,
        priority: 1, // NotificationPriority.High — resists OEM notification demotion
        channelName: "Route tracking",
      },
      backgroundPermissionRationale: {
        title: "Allow Prospect Tracker to access location in the background?",
        message: "Records your canvass route and visit stops while you work.",
        positiveAction: "Allow",
        negativeAction: "Cancel",
      },
    },
    // native HTTP autoSync OWNS upload. transistorsoft POSTs batches to
    // the ingest endpoint → atomic append RPC, then deletes synced records from
    // its own store — so a killed/backgrounded WebView never strands the trail.
    http: {
      url: INGEST_URL,
      method: "POST",
      autoSync: true,
      autoSyncThreshold: 5,
      batchSync: true,
      maxBatchSize: 250,
      headers: ingestToken ? { "X-Ingest-Secret": ingestToken } : {},
      params: { tz: INGEST_TZ },
    },
    // Durable local queue. Defaults are maxDaysToPersist=1 / maxRecordsToPersist=-1:
    // a day of failed uploads (e.g. the Aug-3→18 undeployed endpoint) silently PURGED
    // the unsynced fixes. Keep two weeks; unlimited records.
    persistence: {
      maxDaysToPersist: 14,
      maxRecordsToPersist: -1,
    },
  };
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function loadSettings(): typeof DEFAULTS {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
  } catch {
    return DEFAULTS;
  }
}

function todayKey(): string {
  return localTodayStr();
}

/**
 * True if a point's timestamp falls on the given LOCAL date. Point timestamps are
 * UTC ISO strings (`new Date().toISOString()`), but the `location_tracks.date` key
 * is the LOCAL date — so a naive `ts.startsWith(date)` drops every point captured
 * between UTC-midnight and local-midnight (e.g. 8pm–midnight EDT), silently losing
 * evening drives. Convert the UTC timestamp back to its local date to compare.
 */
export function isLocalDay(ts: string, date: string): boolean {
  return localDateStr(new Date(ts)) === date;
}

/** Haversine sum over consecutive NON-heartbeat points (in given order). */
export function computeMileage(points: TrackPoint[]): number {
  if (!points || points.length < 2) return 0;
  const pts = points.filter((p) => !isHeartbeatPoint(p));
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += haversine(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng);
  }
  return total;
}

export function getMileageByDay(tracks: TrackPoint[]): MileageDay[] {
  const byDay: Record<string, TrackPoint[]> = {};
  for (const t of tracks) {
    const day = localDateStr(new Date(t.ts));
    if (!byDay[day]) byDay[day] = [];
    byDay[day].push(t);
  }
  return Object.entries(byDay)
    .map(([date, points]) => {
      const sorted = [...points].sort((a, b) => a.ts.localeCompare(b.ts));
      return { date, points: sorted, miles: computeMileage(sorted) };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

function readLastFix(): string | null {
  try {
    return localStorage.getItem(LAST_FIX_KEY);
  } catch {
    return null;
  }
}

function readEnabledIntent(): boolean {
  try {
    return localStorage.getItem(TRACKING_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeEnabledIntent(on: boolean): void {
  try {
    if (on) localStorage.setItem(TRACKING_ENABLED_KEY, "1");
    else localStorage.removeItem(TRACKING_ENABLED_KEY);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Supabase persistence helpers
// ---------------------------------------------------------------------------

/**
 * WEB upload: merge-upsert queued points into their day rows. Reads the current
 * row first and unions by ts so a JS upsert never clobbers points the native
 * append RPC (or another device) already landed. Throws on any failure so the
 * trackQueue keeps the points and backs off.
 */
async function uploadWebPoints(points: TrackPoint[]): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error("supabase not configured");
  const byDate = new Map<string, TrackPoint[]>();
  for (const p of points) {
    const d = localDateStr(new Date(p.ts));
    const b = byDate.get(d);
    if (b) b.push(p);
    else byDate.set(d, [p]);
  }
  for (const [date, pts] of byDate) {
    const { data, error: readErr } = await client
      .from("location_tracks")
      .select("date, points")
      .eq("date", date)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    const existing = (data as Pick<LocationTrackRow, "points"> | null)?.points;
    const seen = new Set<string>();
    const merged: TrackPoint[] = [];
    for (const p of [...(Array.isArray(existing) ? (existing as TrackPoint[]) : []), ...pts]) {
      if (seen.has(p.ts)) continue;
      seen.add(p.ts);
      merged.push(p);
    }
    merged.sort((a, b) => a.ts.localeCompare(b.ts));
    const row: LocationTrackRow = {
      date,
      points: merged,
      miles: computeMileage(merged),
      updated_at: new Date().toISOString(),
    };
    const { error } = await client.from("location_tracks").upsert([row]);
    if (error) throw new Error(error.message);
  }
}

/**
 * Load the last `windowDays` of points from Supabase. Hydrating a window (not
 * just today) means the Mileage Log panel shows historical days even on a
 * fresh launch, and tomorrow's hydrate still picks up yesterday's row.
 */
async function hydrateFromSupabase(windowDays: number = 30): Promise<TrackPoint[]> {
  const client = getSupabase();
  if (!client) return [];
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - windowDays);
  const { data, error } = await client
    .from("location_tracks")
    .select("date, points")
    .gte("date", localDateStr(cutoff))
    .order("date", { ascending: true });
  if (error) {
    console.error("[useLocationTracking] hydrate:", error.message);
    return [];
  }
  const rows = (data as Pick<LocationTrackRow, "date" | "points">[] | null) ?? [];
  const out: TrackPoint[] = [];
  for (const row of rows) {
    if (!Array.isArray(row.points)) continue;
    for (const p of row.points as Array<TrackPoint>) {
      const pt: TrackPoint = { lat: Number(p.lat), lng: Number(p.lng), ts: String(p.ts) };
      if (typeof p.moving === "boolean") pt.moving = p.moving;
      if (p.hb === true) pt.hb = true;
      out.push(pt);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useLocationTracking() {
  const [tracking, setTracking] = useState(false);
  const [tracks, setTracks] = useState<TrackPoint[]>([]);
  const [currentPos, setCurrentPos] = useState<{ lat: number; lng: number } | null>(null);
  const [lastFixTs, setLastFixTs] = useState<string | null>(() => readLastFix());
  const [queueDepth, setQueueDepth] = useState(0);
  const [lastUploadOk, setLastUploadOk] = useState<boolean | null>(null);
  const [batteryExempt, setBatteryExempt] = useState<boolean | null>(null);
  const [healthNow, setHealthNow] = useState(() => Date.now());
  const watchIdRef = useRef<number | string | null>(null);
  // Transistorsoft event subscriptions — attached ONCE on mount, removed on unmount.
  const subsRef = useRef<Array<{ remove: () => void }>>([]);
  const bgRef = useRef<BgGeoLike | null>(null);
  const readyRef = useRef<Promise<{ enabled: boolean; didDeviceReboot?: boolean }> | null>(null);
  const ingestTokenRef = useRef<string | null>(null);
  const ingestTokenRefreshRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stoppingRef = useRef(false);
  const lastPointRef = useRef<TrackPoint | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const webRetryRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const permissionPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const syncIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isSyncingRef = useRef(false);
  const revokedToastFiredRef = useRef(false);
  const handleRevokedRef = useRef<() => void>(() => {});
  const lastUploadFailLogRef = useRef(0);
  const deadLoggedRef = useRef(false);
  const tracksRef = useRef<TrackPoint[]>([]);
  const settings = loadSettings();
  const { toast } = useToast();

  const noteFix = useCallback((ts: string) => {
    setLastFixTs(ts);
    try {
      localStorage.setItem(LAST_FIX_KEY, ts);
    } catch {
      /* ignore */
    }
  }, []);

  // Hydrate the last 30 days of points from Supabase on mount.
  useEffect(() => {
    hydrateFromSupabase(30).then((pts) => {
      if (pts.length > 0) {
        setTracks(pts);
        tracksRef.current = pts;
        const todayPts = pts.filter((p) => isLocalDay(p.ts, todayKey()));
        lastPointRef.current = todayPts.length > 0 ? todayPts[todayPts.length - 1] : null;
      }
    });
  }, []);

  // ---- WEB path: durable queue + backoff ---------------------------------

  const flushWebQueue = useCallback(async (force = false) => {
    if (isNative) return;
    const r = await flushTrackQueue(uploadWebPoints, { force });
    setQueueDepth(r.remaining);
    if (r.outcome === "ok") setLastUploadOk(true);
    else if (r.outcome === "failed") {
      setLastUploadOk(false);
      console.warn("[useLocationTracking] web upload failed:", r.meta.lastError, "retry in", r.meta.nextAttemptAt - Date.now(), "ms");
    }
  }, []);

  const scheduleWebFlush = useCallback(() => {
    if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current);
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      void flushWebQueue();
    }, WEB_FLUSH_DEBOUNCE_MS);
  }, [flushWebQueue]);

  const addPoint = useCallback(
    (lat: number, lng: number, opts: { hb?: boolean } = {}) => {
      const last = lastPointRef.current;
      if (!opts.hb && last) {
        const dist = haversine(last.lat, last.lng, lat, lng);
        if (dist < settings.minDistanceMiles) return;
      }
      const point: TrackPoint = { lat, lng, ts: new Date().toISOString() };
      if (opts.hb) point.hb = true;
      lastPointRef.current = point;
      setCurrentPos({ lat, lng });
      noteFix(point.ts);
      setTracks((prev) => {
        const next = [...prev, point];
        tracksRef.current = next;
        return next;
      });
      setQueueDepth(enqueueTrackPoints([point]));
      scheduleWebFlush();
    },
    [settings.minDistanceMiles, scheduleWebFlush, noteFix],
  );

  // ---- NATIVE path -------------------------------------------------------

  const loadBg = useCallback(async (): Promise<BgGeoLike> => {
    if (bgRef.current) return bgRef.current;
    const mod = await import("@transistorsoft/capacitor-background-geolocation");
    bgRef.current = mod.default as unknown as BgGeoLike;
    return bgRef.current;
  }, []);

  /** ready() once per launch; later callers share the same promise. */
  const ensureReady = useCallback(async () => {
    const bg = await loadBg();
    if (!readyRef.current) readyRef.current = bg.ready(buildNativeConfig(ingestTokenRef.current));
    return readyRef.current;
  }, [loadBg]);

  /**
   * Mint (or re-mint) the ingest token and push it into the already-ready
   * native config via setConfig — needed because ready() only runs once per
   * launch (often before a Supabase session exists yet on cold start).
   */
  const refreshIngestToken = useCallback(async () => {
    const token = await fetchIngestToken();
    if (!token) return;
    ingestTokenRef.current = token;
    if (!isNative) return;
    try {
      const bg = await loadBg();
      await bg.setConfig?.({ http: { headers: { "X-Ingest-Secret": token } } });
    } catch (e) {
      console.warn("[useLocationTracking] ingest token setConfig failed:", e);
    }
  }, [loadBg]);

  /**
   * Native store read for the LIVE display. Upload + persistence are
   * owned by transistorsoft's native HTTP autoSync; this only mirrors what is
   * still in the store into the panel and refreshes the queue depth.
   */
  const syncFromNative = useCallback(async (): Promise<number> => {
    if (!isNative || isSyncingRef.current) return 0;
    isSyncingRef.current = true;
    try {
      const bg = await loadBg();
      const raw = await bg.getLocations();
      const arr = Array.isArray(raw) ? raw : [];
      const newPts: TrackPoint[] = [];
      for (const item of arr) {
        const pt = toTrackPoint(item);
        if (pt) newPts.push(pt);
      }
      setQueueDepth(arr.length);
      if (newPts.length > 0) {
        const prev = tracksRef.current;
        const seen = new Set(prev.map((p) => p.ts));
        const fresh = newPts.filter((p) => !seen.has(p.ts));
        if (fresh.length > 0) {
          const merged = [...prev, ...fresh].sort((a, b) => a.ts.localeCompare(b.ts));
          tracksRef.current = merged;
          setTracks(merged);
          const last = merged[merged.length - 1];
          setCurrentPos({ lat: last.lat, lng: last.lng });
          lastPointRef.current = last;
          noteFix(last.ts);
        }
      }
      return newPts.length;
    } catch (e) {
      console.warn("[useLocationTracking] syncFromNative:", e);
      return 0;
    } finally {
      isSyncingRef.current = false;
    }
  }, [loadBg, noteFix]);

  const startNativePolling = useCallback(() => {
    if (syncIntervalRef.current === null) {
      syncIntervalRef.current = setInterval(() => void syncFromNative(), NATIVE_SYNC_MS);
    }
  }, [syncFromNative]);

  const stopNativePolling = useCallback(() => {
    if (syncIntervalRef.current !== null) {
      clearInterval(syncIntervalRef.current);
      syncIntervalRef.current = null;
    }
  }, []);

  /** Check the OS battery-opt exemption; prompt when not exempt. Returns exempt state. */
  const requestBatteryExemption = useCallback(async (opts: { force?: boolean } = {}): Promise<boolean | null> => {
    if (!isNative) return null;
    try {
      const bg = await loadBg();
      const ds = bg.deviceSettings;
      if (!ds?.isIgnoringBatteryOptimizations) return null;
      if (!opts.force && localStorage.getItem(BATT_OPT_FLAG)) return true;
      // Default to exempt on error so a flaky API doesn't nag forever.
      const exempt = await ds.isIgnoringBatteryOptimizations().catch(() => true);
      setBatteryExempt(exempt);
      const { shouldPrompt, shouldPersist } = decideBatteryOptPrompt(exempt);
      if (shouldPrompt || opts.force) {
        toast("info", "Set battery to ‘Unrestricted’ so tracking survives in the background.");
        logTrackingStatus("battery-opt-prompted", { exempt });
        await ds.showIgnoreBatteryOptimizations?.().catch(() => {});
      }
      // Persist ONLY when the OS confirms exempt — otherwise stay unresolved
      // so the next Start re-checks and re-prompts.
      if (shouldPersist) localStorage.setItem(BATT_OPT_FLAG, "1");
      return exempt;
    } catch {
      return null;
    }
  }, [loadBg, toast]);

  const startTracking = useCallback(async () => {
    if (watchIdRef.current !== null) return;

    try {
      revokedToastFiredRef.current = false;
      if (isNative) {
        const bg = await loadBg();
        await ensureReady();
        await refreshIngestToken();
        if (!ingestTokenRef.current) {
          // Loud-fail guard: without a valid token, every autoSync POST 401s and
          // points pile in the native store (retained 14 days — but still not
          // landing). Surface it instead of failing silently.
          console.error("[useLocationTracking] ingest token unavailable — autoSync uploads will 401");
          toast("warning", "Tracking upload token unavailable — sign in again or tell the dev.");
        }
        if (ingestTokenRefreshRef.current === null) {
          ingestTokenRefreshRef.current = setInterval(() => void refreshIngestToken(), INGEST_TOKEN_REFRESH_MS);
        }

        const status = await bg.requestPermission().catch(() => null);
        if (status !== null && status <= 0) {
          // AuthorizationStatus.NOT_DETERMINED(0)/DENIED(-1)
          handleRevokedRef.current();
          return;
        }
        await bg.start();
        watchIdRef.current = "transistorsoft";
        writeEnabledIntent(true);
        deadLoggedRef.current = false;
        logTrackingStatus("start", { platform: "native" });
        startNativePolling();
        // Immediate first fix so the health indicator isn't "waiting" for 15 min
        // and the day has a row even if the rep never moves.
        bg.getCurrentPosition({ samples: 1, persist: true, timeout: 30, maximumAge: 5_000, extras: HEARTBEAT_EXTRAS })
          .then((loc) => {
            const pt = toTrackPoint(loc);
            if (pt) noteFix(pt.ts);
          })
          .catch((e) => console.warn("[useLocationTracking] first fix:", e));
        void requestBatteryExemption();
      } else {
        const id = navigator.geolocation.watchPosition(
          (position) => { addPoint(position.coords.latitude, position.coords.longitude); },
          (err) => {
            console.warn("Geo error:", err);
            // PERMISSION_DENIED === 1 in the W3C Geolocation spec.
            if (err && err.code === 1) handleRevokedRef.current();
          },
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 30_000 },
        );
        watchIdRef.current = id;
        writeEnabledIntent(true);
        deadLoggedRef.current = false;
        logTrackingStatus("start", { platform: "web" });
        // Web heartbeat: a fix every 15 min even when stationary, tagged hb.
        const hbTimer = setInterval(() => {
          navigator.geolocation.getCurrentPosition(
            (p) => addPoint(p.coords.latitude, p.coords.longitude, { hb: true }),
            () => {},
            { enableHighAccuracy: false, timeout: 20_000, maximumAge: 60_000 },
          );
        }, HEARTBEAT_INTERVAL_S * 1000);
        subsRef.current.push({ remove: () => clearInterval(hbTimer) });
        // Retry gate for the durable web queue.
        if (webRetryRef.current === null) {
          webRetryRef.current = setInterval(() => void flushWebQueue(), WEB_RETRY_TICK_MS);
        }
        // Poll the Permissions API as a backstop — some browsers don't fire
        // the watchPosition error when permission is revoked mid-session.
        if (permissionPollRef.current === null) {
          permissionPollRef.current = setInterval(() => {
            try {
              const perms = (navigator as Navigator & {
                permissions?: {
                  query: (d: { name: PermissionName }) => Promise<{ state: string }>;
                };
              }).permissions;
              if (!perms?.query) return;
              perms
                .query({ name: "geolocation" as PermissionName })
                .then((status) => {
                  if (status.state === "denied") handleRevokedRef.current();
                })
                .catch(() => {
                  // Safari and some browsers reject "geolocation" — ignore.
                });
            } catch {
              // navigator.permissions missing entirely — give up silently.
            }
          }, PERMISSION_POLL_MS);
        }
      }
      setTracking(true);
    } catch (e) {
      console.error("Failed to start tracking:", e);
      toast("error", `Couldn't start tracking: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [addPoint, toast, loadBg, ensureReady, refreshIngestToken, startNativePolling, requestBatteryExemption, noteFix, flushWebQueue]);

  const stopTracking = useCallback(async (opts: { reason?: string } = {}) => {
    if (watchIdRef.current === null) return;
    stoppingRef.current = true;
    try {
      if (isNative) {
        const bg = await loadBg();
        // autoSync owns upload. Force a final HTTP sync so the last
        // sub-threshold batch lands before we stop — don't strand the end of the drive.
        await bg.sync().catch((e) => {
          console.warn("[useLocationTracking] final sync:", e);
        });
        await syncFromNative(); // refresh the display from the (now-drained) store
        stopNativePolling();
        await bg.stop();
      } else {
        navigator.geolocation.clearWatch(watchIdRef.current as number);
        // web heartbeat timer(s)
        subsRef.current.forEach((s) => { try { s.remove(); } catch { /* noop */ } });
        subsRef.current = [];
        await flushWebQueue(true);
      }
    } catch (e) {
      console.warn("Error clearing watch:", e);
    }
    if (permissionPollRef.current !== null) {
      clearInterval(permissionPollRef.current);
      permissionPollRef.current = null;
    }
    if (ingestTokenRefreshRef.current !== null) {
      clearInterval(ingestTokenRefreshRef.current);
      ingestTokenRefreshRef.current = null;
    }
    revokedToastFiredRef.current = false;
    watchIdRef.current = null;
    writeEnabledIntent(false);
    logTrackingStatus("stop", { reason: opts.reason ?? "user" });
    // Preserve lastPointRef across stop→start cycles so an intra-day restart
    // doesn't emit a duplicate close-by point. clearTracks(undefined) handles
    // the full-reset case.
    setTracking(false);
    stoppingRef.current = false;
  }, [syncFromNative, loadBg, stopNativePolling, flushWebQueue]);

  // Stop tracking due to OS permission revocation. Toast at most once per cycle.
  const handlePermissionRevoked = useCallback(() => {
    if (revokedToastFiredRef.current) return;
    revokedToastFiredRef.current = true;
    toast("error", REVOKED_TOAST);
    logTrackingStatus("permission-revoked");
    void stopTracking({ reason: "permission-revoked" });
  }, [toast, stopTracking]);

  // Keep a ref to the latest handler so startTracking (declared earlier) can
  // invoke it without a temporal-dead-zone reference.
  useEffect(() => {
    handleRevokedRef.current = handlePermissionRevoked;
  }, [handlePermissionRevoked]);

  // ---- NATIVE mount: attach events once, recover a running/dead session ----
  useEffect(() => {
    if (!isNative) return;
    let cancelled = false;
    (async () => {
      try {
        const bg = await loadBg();
        const onPossiblePermissionError = (err: unknown) => {
          const s = String((err as { message?: string })?.message ?? err).toLowerCase();
          if (s.includes("permission") || s.includes("denied") || s.includes("authoriz")) {
            handleRevokedRef.current();
          }
        };
        const subs: Array<{ remove: () => void }> = [];
        subs.push(
          bg.onLocation((loc) => {
            const l = loc as { sample?: boolean };
            if (l?.sample) return; // intermediate samples aren't persisted
            const pt = toTrackPoint(loc);
            if (!pt) return;
            setCurrentPos({ lat: pt.lat, lng: pt.lng });
            noteFix(pt.ts);
          }, onPossiblePermissionError),
        );
        // A stationary↔moving transition (arrival/departure) — mirror promptly.
        subs.push(bg.onMotionChange(() => { void syncFromNative(); }));
        // 15-min heartbeat: take ONE persisted fix tagged hb:true. Fires in both
        // moving and stationary states on Android. When the WebView is dead the
        // Java headless task does the same thing.
        subs.push(
          bg.onHeartbeat(() => {
            bg.getCurrentPosition({ samples: 1, persist: true, timeout: 30, maximumAge: 60_000, extras: HEARTBEAT_EXTRAS })
              .then((loc) => {
                const pt = toTrackPoint(loc);
                if (pt) noteFix(pt.ts);
                void syncFromNative();
              })
              .catch((e) => console.warn("[useLocationTracking] heartbeat fix:", e));
          }),
        );
        subs.push(
          bg.onHttp((e) => {
            setLastUploadOk(e.success);
            if (!e.success) {
              const now = Date.now();
              if (now - lastUploadFailLogRef.current > UPLOAD_FAIL_LOG_THROTTLE_MS) {
                lastUploadFailLogRef.current = now;
                logTrackingStatus("upload-failed", { status: e.status });
                if (e.status === 401) toast("warning", "Tracking upload rejected (401) — points are queued on-device. Tell the dev.");
              }
            }
            void syncFromNative();
          }),
        );
        subs.push(
          bg.onEnabledChange((enabled) => {
            if (!enabled && !stoppingRef.current && readEnabledIntent()) {
              // Something other than our Stop button disabled the service.
              logTrackingStatus("stopped-externally");
              toast("warning", "Tracking stopped in the background — tap Start again.");
              watchIdRef.current = null;
              setTracking(false);
              stopNativePolling();
            }
          }),
        );
        subs.push(
          bg.onProviderChange((e) => {
            if (e && e.enabled === false) toast("warning", "Location services are off — tracking can't record.");
          }),
        );
        subsRef.current = subs;

        const state = await ensureReady();
        if (cancelled) return;
        // Cold-start ready() above almost never has a rep session yet (mints
        // async, ready() doesn't wait on it) — mint/push a token now so a
        // reattached or kill-recovered service isn't left running with the
        // empty headers {} that ready() shipped it with.
        void refreshIngestToken();
        if (ingestTokenRefreshRef.current === null) {
          ingestTokenRefreshRef.current = setInterval(() => void refreshIngestToken(), INGEST_TOKEN_REFRESH_MS);
        }
        const wanted = readEnabledIntent();
        if (state.enabled) {
          // Native service survived (stopOnTerminate:false / startOnBoot) — reattach.
          watchIdRef.current = "transistorsoft";
          setTracking(true);
          startNativePolling();
          if (!wanted) writeEnabledIntent(true);
          logTrackingStatus(state.didDeviceReboot ? "boot" : "recovered");
        } else if (wanted) {
          // Toggle was on but the service is gone (OS kill / force-stop / data clear).
          // Restoring the rep's explicit intent is not "silent enabling" — say so.
          await bg.start();
          watchIdRef.current = "transistorsoft";
          setTracking(true);
          startNativePolling();
          logTrackingStatus("kill-recovery");
          toast("info", "Tracking had stopped in the background — resumed.");
        }
        await syncFromNative();
      } catch (e) {
        console.warn("[useLocationTracking] native mount:", e);
      }
    })();
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncFromNative();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      subsRef.current.forEach((s) => { try { s.remove(); } catch { /* noop */ } });
      subsRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- WEB mount: pick up a queue left from a previous session ----
  useEffect(() => {
    if (isNative) return;
    setQueueDepth(getTrackQueueDepth());
    void flushWebQueue();
    const onOnline = () => void flushWebQueue(true);
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [flushWebQueue]);

  // ---- Health tick: age the last fix; log the first dead transition ----
  useEffect(() => {
    const t = setInterval(() => setHealthNow(Date.now()), HEALTH_TICK_MS);
    return () => clearInterval(t);
  }, []);
  const health: Health = computeHealth({ enabled: tracking, lastFixTs, queueDepth, lastUploadOk, now: healthNow });
  useEffect(() => {
    if (health.status === "dead" && !deadLoggedRef.current) {
      deadLoggedRef.current = true;
      logTrackingStatus("heartbeat-gap", { lastFixTs, ageMin: health.lastFixAgeMin, deadAfterMs: DEAD_AFTER_MS });
    } else if (health.status === "ok") {
      deadLoggedRef.current = false;
    }
  }, [health.status, health.lastFixAgeMin, lastFixTs]);

  // Clean up on unmount. NOTE: on native we deliberately do NOT stop the
  // service here — the rep's intent (localStorage flag) governs, and the
  // provider only unmounts when the whole app is torn down.
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && !isNative) {
        navigator.geolocation.clearWatch(watchIdRef.current as number);
        watchIdRef.current = null;
      }
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
        if (!isNative) void flushTrackQueue(uploadWebPoints, { force: true });
      }
      if (webRetryRef.current !== null) {
        clearInterval(webRetryRef.current);
        webRetryRef.current = null;
      }
      if (permissionPollRef.current !== null) {
        clearInterval(permissionPollRef.current);
        permissionPollRef.current = null;
      }
      if (syncIntervalRef.current !== null) {
        clearInterval(syncIntervalRef.current);
        syncIntervalRef.current = null;
      }
    };
  }, []);

  // Today's mileage (derived) — match by LOCAL date.
  const today = todayKey();
  const todayPoints = tracks.filter((t) => isLocalDay(t.ts, today));
  const todayMiles = computeMileage([...todayPoints].sort((a, b) => a.ts.localeCompare(b.ts)));

  const clearTracks = useCallback((date?: string) => {
    setTracks((prev) => {
      const next = date ? prev.filter((t) => !isLocalDay(t.ts, date)) : [];
      tracksRef.current = next;
      if (!date) lastPointRef.current = null;
      return next;
    });
  }, []);

  const replaceTracks = useCallback((incoming: TrackPoint[]) => {
    const pts = incoming || [];
    tracksRef.current = pts;
    setTracks(pts);
  }, []);

  /** Rep-initiated "retry uploads now": native forces an autoSync, web ignores backoff. */
  const retryUploads = useCallback(async () => {
    if (isNative) {
      try {
        const bg = await loadBg();
        await bg.sync();
        await syncFromNative();
      } catch (e) {
        toast("error", `Retry failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    } else {
      await flushWebQueue(true);
    }
  }, [loadBg, syncFromNative, flushWebQueue, toast]);

  return {
    tracking,
    startTracking,
    stopTracking,
    todayMiles,
    allTracks: tracks,
    currentPos,
    clearTracks,
    replaceTracks,
    getMileageByDay: () => getMileageByDay(tracks),
    // Reliability surface
    health,
    lastFixTs,
    queueDepth,
    lastUploadOk,
    batteryExempt,
    requestBatteryExemption,
    retryUploads,
  };
}
