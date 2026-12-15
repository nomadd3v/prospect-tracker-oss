// Field media — voice memos + storefront photos.
//
// Captures land in the private `bb-field-media` Storage bucket under
// `<rep_id>/<kind>/<media_id>.<ext>` and get a bb_prospect.field_media row
// (GPS + capture time, stop/lead link, and for voice the transcript).
// All of this goes through the rep's authenticated session — the bucket is
// private and every policy requires current_rep_id().

import { getSupabase } from "./supabase";
import { haversine } from "./clustering";

/** Name of the private Storage bucket for field media. */
export const FIELD_MEDIA_BUCKET = "bb-field-media";

export type MediaKind = "voice" | "photo";
export type MediaStatus = "uploaded" | "transcribing" | "transcribed" | "error" | "applied";

export interface GeoFix {
  lat: number;
  lng: number;
  accuracyM?: number;
}

/** A field_media row, camelCased. */
export interface FieldMedia {
  id: string;
  repId: string;
  kind: MediaKind;
  storagePath: string;
  mime: string;
  bytes: number | null;
  durationMs: number | null;
  capturedAt: string;
  fix: GeoFix | null;
  stopId: string | null;
  leadId: string | null;
  status: MediaStatus;
  transcript: string | null;
  sttEngine: string | null;
  error: string | null;
  createdAt: string;
}

export interface FieldMediaRow {
  id: string;
  rep_id: string;
  kind: MediaKind;
  storage_path: string;
  mime: string;
  bytes: number | null;
  duration_ms: number | null;
  captured_at: string;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  stop_id: string | null;
  lead_id: string | null;
  status: MediaStatus;
  transcript?: string | null;
  stt_engine?: string | null;
  error?: string | null;
  created_at?: string;
}

/** Map a database row to the app's media model. */
export function rowToMedia(r: FieldMediaRow): FieldMedia {
  return {
    id: r.id,
    repId: r.rep_id,
    kind: r.kind,
    storagePath: r.storage_path,
    mime: r.mime,
    bytes: r.bytes,
    durationMs: r.duration_ms,
    capturedAt: r.captured_at,
    fix: r.lat != null && r.lng != null
      ? { lat: r.lat, lng: r.lng, ...(r.accuracy_m != null ? { accuracyM: r.accuracy_m } : {}) }
      : null,
    stopId: r.stop_id,
    leadId: r.lead_id,
    status: r.status,
    transcript: r.transcript ?? null,
    sttEngine: r.stt_engine ?? null,
    error: r.error ?? null,
    createdAt: r.created_at ?? r.captured_at,
  };
}

const EXT_BY_MIME: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Strip codec params: "audio/webm;codecs=opus" → "audio/webm". */
export function baseMime(mime: string): string {
  return mime.split(";")[0].trim().toLowerCase();
}

/** File extension for a MIME type. */
export function extForMime(mime: string): string {
  return EXT_BY_MIME[baseMime(mime)] ?? "bin";
}

/** `<rep_id>/<kind>/<id>.<ext>` — the first folder is what the storage policy checks. */
export function mediaPath(repId: string, kind: MediaKind, id: string, mime: string): string {
  return `${repId}/${kind}/${id}.${extForMime(mime)}`;
}

/** What the capture side knows before a rep id / upload exists. */
export interface CaptureMeta {
  id: string;
  kind: MediaKind;
  mime: string;
  bytes: number;
  capturedAt: string;
  durationMs?: number;
  fix?: GeoFix | null;
  stopId?: string | null;
  leadId?: string | null;
  /**
   * Who captured this, stamped at capture time (never at upload time).
   * `repId` = bb_prospect.current_rep_id() of the capturing session; `userId` =
   * its auth user id (known offline even when the rep lookup was not).
   * Absent on legacy items queued before stamping existed.
   */
  repId?: string | null;
  userId?: string | null;
}

/** Map a local capture to a database row stamped with the rep id. */
export function captureToRow(meta: CaptureMeta, repId: string): FieldMediaRow {
  return {
    id: meta.id,
    rep_id: repId,
    kind: meta.kind,
    storage_path: mediaPath(repId, meta.kind, meta.id, meta.mime),
    mime: baseMime(meta.mime),
    bytes: meta.bytes,
    duration_ms: meta.durationMs ?? null,
    captured_at: meta.capturedAt,
    lat: meta.fix?.lat ?? null,
    lng: meta.fix?.lng ?? null,
    accuracy_m: meta.fix?.accuracyM ?? null,
    stop_id: meta.stopId ?? null,
    lead_id: meta.leadId ?? null,
    status: "uploaded",
  };
}

// ---------------------------------------------------------------------------
// Network (thin wrappers — the queue in mediaQueue.ts owns retry/durability)
// ---------------------------------------------------------------------------

/**
 * The WebView's own fetch. Capacitor's CapacitorHttp patch (enabled in
 * capacitor.config.json) re-encodes request bodies through the native bridge;
 * binary Blob bodies are a known weak spot there, so uploads use the original
 * WebView fetch Capacitor keeps on `window.CapacitorWebFetch`. Supabase Storage
 * answers CORS for the https://localhost WebView origin.
 */
function rawFetch(): typeof fetch {
  const w = globalThis as unknown as { CapacitorWebFetch?: typeof fetch };
  return w.CapacitorWebFetch ?? fetch;
}

import { touchSignIn } from "./signInWindows";

const REP_MAP_STORAGE_NAME = "bb.repByUid.v1";

function readRepMap(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(REP_MAP_STORAGE_NAME) ?? "{}") as Record<string, string>; } catch { return {}; }
}

/** Auth user id of the signed-in session (works offline: read from stored session). */
export async function currentUserId(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data: sess } = await sb.auth.getSession();
  const uid = sess.session?.user.id ?? null;
  if (uid) touchSignIn(uid);
  return uid;
}

/** Persisted uid -> rep lookup, usable offline. */
export function knownRepForUser(uid: string | null): string | null {
  return uid ? readRepMap()[uid] ?? null : null;
}

/**
 * bb_prospect.current_rep_id() for the signed-in session. The uid -> rep map is
 * persisted in localStorage so a capture made offline can still be stamped with
 * the rep (the mapping is stable; RLS re-checks it server-side on upload).
 */
export async function currentRepId(opts: { fresh?: boolean } = {}): Promise<string | null> {
  const uid = await currentUserId();
  if (!uid) return null;
  const sb = getSupabase();
  if (!sb) return null;
  const known = readRepMap()[uid];
  if (known && !opts.fresh) return known;
  const { data, error } = await sb.rpc("current_rep_id");
  if (error) {
    // Fresh lookup failed (offline): fall back to the cached entry rather than throw.
    if (known && opts.fresh) return known;
    throw new Error(`rep lookup failed: ${error.message}`);
  }
  const rep = (data as string | null) ?? null;
  try {
    const map = readRepMap();
    // Server is the authority: replace a stale entry, drop it if the user is no longer a rep.
    if (rep) map[uid] = rep; else delete map[uid];
    localStorage.setItem(REP_MAP_STORAGE_NAME, JSON.stringify(map));
  } catch { /* quota */ }
  return rep;
}

/** Re-resolve the uid -> rep cache entry from the server (updates bb.repByUid.v1). */
export function refreshRepId(): Promise<string | null> {
  return currentRepId({ fresh: true });
}

/** Subscribe to sign-in / sign-out / user-switch. Returns an unsubscribe fn. */
export function onIdentityChange(cb: () => void): () => void {
  const sb = getSupabase();
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange(() => { cb(); });
  return () => data.subscription.unsubscribe();
}

/** Upload one object. A duplicate (retry after a lost response) counts as success. */
export async function uploadObject(path: string, blob: Blob, mime: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) throw new Error("Supabase not configured");
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Not signed in");
  const url = `${import.meta.env.VITE_SUPABASE_URL as string}/storage/v1/object/${FIELD_MEDIA_BUCKET}/${path
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
  const res = await rawFetch()(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      "Content-Type": baseMime(mime),
      "x-upsert": "false",
      "cache-control": "max-age=3600",
    },
    body: blob,
  });
  if (res.ok) return;
  const text = await res.text().catch(() => "");
  if (isDuplicateUpload(res.status, text)) return;
  throw new Error(`upload ${res.status}: ${text.slice(0, 200)}`);
}

/** Storage reports an existing object as 409, or 400 with a "Duplicate" body. */
export function isDuplicateUpload(status: number, body: string): boolean {
  return status === 409 || (status === 400 && /duplicate|already exists/i.test(body));
}

/** Insert a media row (idempotent: an existing id is left untouched). */
export async function insertMediaRow(row: FieldMediaRow): Promise<void> {
  const sb = getSupabase();
  if (!sb) throw new Error("Supabase not configured");
  const { error } = await sb
    .from("field_media")
    .upsert(row, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw new Error(`field_media insert: ${error.message}`);
}

/** Update the stop/lead link or status of a media row. */
export async function updateMedia(
  id: string,
  updates: Partial<Pick<FieldMediaRow, "stop_id" | "lead_id" | "status">>,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  const { error } = await sb
    .from("field_media")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`field_media update: ${error.message}`);
}

const SELECT_COLS =
  "id, rep_id, kind, storage_path, mime, bytes, duration_ms, captured_at, lat, lng, accuracy_m, stop_id, lead_id, status, transcript, stt_engine, error, created_at";

/** Media attached to any of these stops / leads, newest first. One query. */
export async function fetchMediaFor(target: { stopIds?: string[]; leadIds?: string[] }): Promise<FieldMedia[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const ors: string[] = [];
  const stopIds = (target.stopIds ?? []).filter(Boolean);
  const leadIds = (target.leadIds ?? []).filter(Boolean);
  if (stopIds.length) ors.push(`stop_id.in.(${stopIds.map(quoteIn).join(",")})`);
  if (leadIds.length) ors.push(`lead_id.in.(${leadIds.map(quoteIn).join(",")})`);
  if (ors.length === 0) return [];
  const { data, error } = await sb
    .from("field_media")
    .select(SELECT_COLS)
    .or(ors.join(","))
    .order("captured_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return ((data ?? []) as FieldMediaRow[]).map(rowToMedia);
}

/**
 * The signed-in rep's OWN recent voice memos (default: last 3 days), newest
 * first. RLS lets any rep read all media, so the rep filter is load-bearing:
 * reviewing another rep's memo would write to their stop (own-rep RLS denies).
 */
export async function fetchRecentVoiceMemos(sinceIso?: string): Promise<FieldMedia[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const rep = await currentRepId();
  if (!rep) return [];
  const since = sinceIso ?? new Date(Date.now() - 3 * 86_400_000).toISOString();
  const { data, error } = await sb
    .from("field_media")
    .select(SELECT_COLS)
    .eq("kind", "voice")
    .eq("rep_id", rep)
    .gte("captured_at", since)
    .order("captured_at", { ascending: false })
    .limit(30);
  if (error) throw new Error(error.message);
  return ((data ?? []) as FieldMediaRow[]).map(rowToMedia);
}

/**
 * Every voice memo of this rep that still needs a decision (memo triage):
 * transcribed but never applied, or failed transcription. Any age.
 */
export async function fetchUntriagedVoiceMemos(limit = 200): Promise<FieldMedia[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const rep = await currentRepId();
  if (!rep) return [];
  const { data, error } = await sb
    .from("field_media")
    .select(SELECT_COLS)
    .eq("kind", "voice")
    .eq("rep_id", rep)
    .in("status", ["transcribed", "error"])
    .order("captured_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as FieldMediaRow[]).map(rowToMedia);
}

/** PostgREST `in.(…)` value quoting — ids are uuids/text, never contain quotes in practice. */
function quoteIn(v: string): string {
  return `"${v.replace(/"/g, "")}"`;
}

const signedCache = new Map<string, { url: string; exp: number }>();

/** Short-lived signed URLs for private objects (cached until 5 min before expiry). */
export async function signedUrls(paths: string[], ttlSec = 3600): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const need: string[] = [];
  const now = Date.now();
  for (const p of paths) {
    const hit = signedCache.get(p);
    if (hit && hit.exp > now + 5 * 60_000) out[p] = hit.url;
    else need.push(p);
  }
  const sb = getSupabase();
  if (!sb || need.length === 0) return out;
  const { data, error } = await sb.storage.from(FIELD_MEDIA_BUCKET).createSignedUrls(need, ttlSec);
  if (error) throw new Error(error.message);
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) {
      out[item.path] = item.signedUrl;
      signedCache.set(item.path, { url: item.signedUrl, exp: now + ttlSec * 1000 });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Geo helpers
// ---------------------------------------------------------------------------

/**
 * One GPS fix, never throwing and never blocking capture: resolves null on
 * denial / timeout / no geolocation. Callers start it concurrently with the
 * recording or shutter and stamp whatever arrives.
 */
export function captureFix(timeoutMs = 12_000): Promise<GeoFix | null> {
  return new Promise((resolve) => {
    const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
    if (!geo) return resolve(null);
    let settled = false;
    const done = (v: GeoFix | null) => { if (!settled) { settled = true; resolve(v); } };
    const timer = setTimeout(() => done(null), timeoutMs + 500);
    geo.getCurrentPosition(
      (pos) => {
        clearTimeout(timer);
        done({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: Math.round(pos.coords.accuracy),
        });
      },
      () => { clearTimeout(timer); done(null); },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

/** Stops with coordinates within `maxMi` of a fix, nearest first. */
export function stopsNearFix<T extends { id: string; lat?: number | null; lng?: number | null }>(
  fix: GeoFix,
  stops: readonly T[],
  maxMi = 0.1,
  limit = 5,
): { stop: T; distanceMi: number }[] {
  const out: { stop: T; distanceMi: number }[] = [];
  for (const s of stops) {
    if (!Number.isFinite(s.lat as number) || !Number.isFinite(s.lng as number) || !s.lat || !s.lng) continue;
    const d = haversine(fix.lat, fix.lng, s.lat as number, s.lng as number);
    if (d <= maxMi) out.push({ stop: s, distanceMi: Math.round(d * 100) / 100 });
  }
  return out.sort((a, b) => a.distanceMi - b.distanceMi).slice(0, limit);
}

/** "10:32a" — local clock label. */
export function clockLabel(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h >= 12 ? "p" : "a"}`;
}

/** Format a duration in ms as m:ss ("0:00" when unknown). */
export function durationLabel(ms: number | null | undefined): string {
  if (!ms || ms < 0) return "0:00";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
