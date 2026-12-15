/**
 * Supabase client + typed database helpers.
 * Tables: leads, canvass_stops, db_records, day_logs, blocklist
 *
 * Gracefully returns null client when env vars are missing (offline/dev mode).
 */

import { createClient, type SupabaseClient, type RealtimeChannel } from "@supabase/supabase-js";
import type { ProspectLead, CanvassStop, DbRecord, DayLog, RecordMetadata, ListRow, AiNoteRow, Rep, AccountFollowUp, FollowUpType } from "../types/prospect";

// ---------------------------------------------------------------------------
// Database row types (snake_case, matching SQL schema)
// ---------------------------------------------------------------------------

export interface LeadRow {
  [key: string]: unknown;
  id: string;
  name: string;
  contact: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  type: string;
  value: number;
  monthly_recurring: number;
  source: string;
  priority: string;
  stage: string;
  notes: string;
  website: string;
  menu_link: string;
  owner: string;
  follow_up_date: string;
  last_contact: string;
  lost_reason: string;
  referred_by: string;
  tags: string[];
  activities: ProspectLead["activities"];
  follow_ups: ProspectLead["followUps"];
  created_at: string;
  updated_at: string;
  fixes?: string[] | null;
  quote_amount?: number | null;
}

export interface CanvassRow {
  [key: string]: unknown;
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  email: string;
  website: string;
  status: string;
  date: string;
  priority: number;
  notes: string;
  notes_log: CanvassStop["notesLog"];
  history: CanvassStop["history"];
  follow_up_date: string;
  from_db_id: string;
  converted_lead_id: string;
  decision_maker?: string;
  place_id?: string;
  lat: number | null;
  lng: number | null;
  created_at: string;
  updated_at: string;
}

export interface DbRecordRow {
  [key: string]: unknown;
  id: string;
  business_name: string;
  address: string;
  city: string;
  zip: string;
  area: string;
  scraped_phone: string;
  verified_phone: string;
  scraped_email: string;
  verified_email: string;
  website: string;
  type: string;
  rating: number;
  reviews: number;
  score: number;
  priority: string;
  status: string;
  day_assigned: string;
  scraped_contact_name: string;
  verified_contact_name: string;
  scraped_contact_title: string;
  verified_contact_title: string;
  notes: string;
  menu_link: string;
  cooldown_date: string;
  dropped_count: number;
  tags: string[];
  lat: number;
  lng: number;
  /** Enrichment fields imported from earlier data. Typed as RecordMetadata. */
  metadata?: RecordMetadata;
  /** Active list membership — array of list IDs. */
  list_ids?: string[];
  /** Soft-delete flag. */
  inactive?: boolean;
  /** Tier 1 Haiku score. */
  ai_score?: number | null;
  /** Tier 1 Haiku rationale. */
  ai_rationale?: string | null;
  /** Funnel bucket. */
  ai_tier?: string | null;
  /** Referral source. */
  referral_source?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ListDbRow {
  [key: string]: unknown;
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface AiNoteDbRow {
  [key: string]: unknown;
  id: string;
  record_id: string;
  record_name: string | null;
  question: string;
  note: string;
  session_id: string | null;
  web_searches: Array<{ query: string; resultCount: number }> | null;
  created_at: string;
}

export interface DayLogRow {
  [key: string]: unknown;
  id: string;
  date: string;
  stops_visited: number;
  conversions: number;
  no_answers: number;
  not_interested: number;
  come_back: number;
  notes: string;
  created_at: string;
}

export interface RepRow {
  [key: string]: unknown;
  id: string;
  name: string;
  initials: string;
  created_at: string;
  role?: string | null;
}

export interface FollowUpRow {
  [key: string]: unknown;
  id: string;
  db_record_id: string;
  lead_id: string | null;
  canvass_stop_id: string | null;
  type: string;
  date: string;
  note: string;
  completed: boolean;
  completed_at: string | null;
  aging_warned_at: string | null;
  created_at: string;
  updated_at: string;
}

// Additional tables

export interface RawScrapeRow {
  id: number;
  task_id: string;
  place_id: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface LocationTrackRow {
  date: string;
  /** Track points stored as ISO-8601 timestamp strings (ts is a string, not epoch ms). */
  points: Array<{ lat: number; lng: number; ts: string; moving?: boolean; hb?: boolean }>;
  miles: number;
  updated_at: string;
}

/** A Plaud ingestion draft. `extraction` is a TranscriptExtraction. */
export interface PlaudDraftRow {
  id: string;
  source_recording_id: string;
  recording_name: string | null;
  recorded_at: string | null;
  extraction: import("../types/prospect").TranscriptExtraction;
  status: "pending" | "resolved" | "dismissed";
  rep_id: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface OsTaskRow {
  task_id: string;
  city: string;
  state: string;
  zips: string[];
  query_count: number;
  status: string;
  /** JSONB column — Outscraper returns an array of place objects per task. */
  result_data: Record<string, unknown>[] | null;
  record_count: number;
  created_at: string;
  updated_at: string;
}

export interface AppConfigRow {
  /** Always 1 — singleton row enforced by CHECK (id = 1). */
  id: 1;
  rxl_start_choice: string;
  rxl_end_choice: string;
  rxl_home_addr: string;
  rxl_work_addr: string;
  fill_near_count: number;
  fill_near_radius: number;
  /** Feature keys (src/lib/features.ts) switched on for reps. */
  rep_features: string[];
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Singleton client
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _client: SupabaseClient<any, any, any> | null = null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getSupabase(): SupabaseClient<any, any, any> | null {
  if (_client) return _client;
  const url = import.meta.env.VITE_SUPABASE_URL as string;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
  if (!url || !key) return null;
  _client = createClient(url, key, {
    db: { schema: "bb_prospect" },
    auth: {
      // Persist session in localStorage so users don't re-sign-in every load
      persistSession: true,
      autoRefreshToken: true,
      // Parse auth callback fragments on landing
      detectSessionInUrl: true,
    },
  });
  return _client;
}

/** True when the Supabase environment variables are configured. */
export function isSupabaseEnabled(): boolean {
  return !!(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY);
}

// ---------------------------------------------------------------------------
// Converters: app types ↔ database rows
// ---------------------------------------------------------------------------

/** Map a lead to its database row. */
export function leadToRow(l: ProspectLead): LeadRow {
  return {
    id: l.id,
    name: l.name,
    contact: l.contact,
    phone: l.phone,
    email: l.email,
    address: l.address,
    city: l.city,
    state: l.state,
    zip: l.zip,
    type: l.type,
    value: l.value,
    monthly_recurring: l.monthlyRecurring,
    source: l.source,
    priority: l.priority,
    stage: l.stage,
    notes: l.notes,
    website: l.website,
    menu_link: l.menuLink,
    owner: l.owner,
    follow_up_date: l.followUpDate,
    last_contact: l.lastContact,
    lost_reason: l.lostReason,
    referred_by: l.referredBy,
    tags: l.tags,
    activities: l.activities,
    follow_ups: l.followUps,
    created_at: l.createdAt,
    updated_at: l.updatedAt,
    ...(l.fixes !== undefined ? { fixes: l.fixes.slice(0, 3) } : {}),
    ...(l.quoteAmount !== undefined ? { quote_amount: l.quoteAmount } : {}),
  };
}

/** Map a database row to a lead. */
export function rowToLead(r: LeadRow): ProspectLead {
  return {
    id: r.id,
    name: r.name,
    contact: r.contact,
    phone: r.phone,
    email: r.email,
    address: r.address,
    city: r.city,
    state: r.state,
    zip: r.zip,
    type: r.type,
    value: r.value,
    monthlyRecurring: r.monthly_recurring,
    source: r.source,
    priority: r.priority as ProspectLead["priority"],
    stage: r.stage as ProspectLead["stage"],
    notes: r.notes,
    website: r.website,
    menuLink: r.menu_link,
    owner: r.owner,
    followUpDate: r.follow_up_date,
    lastContact: r.last_contact,
    lostReason: r.lost_reason,
    referredBy: r.referred_by,
    tags: r.tags ?? [],
    activities: r.activities ?? [],
    followUps: r.follow_ups ?? [],
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    ...(r.fixes != null ? { fixes: r.fixes } : {}),
    ...(r.quote_amount !== undefined ? { quoteAmount: r.quote_amount } : {}),
  };
}

/** Map a canvass stop to its database row. */
export function canvassToRow(s: CanvassStop): CanvassRow {
  return {
    id: s.id,
    name: s.name,
    address: s.address,
    city: s.city,
    state: s.state,
    zip: s.zip,
    phone: s.phone,
    email: s.email,
    website: s.website,
    status: s.status,
    date: s.date,
    priority: s.priority,
    notes: s.notes,
    notes_log: s.notesLog,
    history: s.history,
    follow_up_date: s.followUpDate,
    from_db_id: s.fromDbId,
    converted_lead_id: s.convertedLeadId,
    decision_maker: s.decisionMaker ?? "",
    place_id: s.placeId ?? "",
    lat: s.lat ?? null,
    lng: s.lng ?? null,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
  };
}

/** Map a database row to a canvass stop. */
export function rowToCanvass(r: CanvassRow): CanvassStop {
  return {
    id: r.id,
    name: r.name,
    address: r.address,
    city: r.city,
    state: r.state,
    zip: r.zip,
    phone: r.phone,
    email: r.email,
    website: r.website,
    status: r.status as CanvassStop["status"],
    date: r.date,
    priority: r.priority,
    notes: r.notes,
    notesLog: r.notes_log ?? [],
    history: r.history ?? [],
    followUpDate: r.follow_up_date,
    fromDbId: r.from_db_id,
    convertedLeadId: r.converted_lead_id,
    decisionMaker: r.decision_maker ?? "",
    placeId: r.place_id ?? "",
    lat: r.lat ?? undefined,
    lng: r.lng ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Map a database record to its row. */
export function dbRecordToRow(r: DbRecord): DbRecordRow {
  return {
    id: r.id,
    business_name: r.businessName,
    address: r.address,
    city: r.city,
    zip: r.zip,
    area: r.area,
    scraped_phone: r.scrapedPhone,
    verified_phone: r.verifiedPhone,
    scraped_email: r.scrapedEmail,
    verified_email: r.verifiedEmail,
    website: r.website,
    type: r.type,
    rating: r.rating,
    reviews: r.reviews,
    score: r.score,
    priority: r.priority,
    status: r.status,
    day_assigned: r.dayAssigned,
    scraped_contact_name: r.scrapedContactName,
    verified_contact_name: r.verifiedContactName,
    scraped_contact_title: r.scrapedContactTitle,
    verified_contact_title: r.verifiedContactTitle,
    notes: r.notes,
    menu_link: r.menuLink,
    cooldown_date: r.cooldownDate,
    dropped_count: r.droppedCount,
    tags: r.tags,
    lat: r.lat,
    lng: r.lng,
    metadata: r.metadata,
    list_ids: r.listIds ? [...r.listIds] : [],
    inactive: r.inactive ?? false,
    ai_score: r.aiScore ?? null,
    ai_rationale: r.aiRationale ?? null,
    ai_tier: r.aiTier ?? null,
    referral_source: r.referralSource ?? '',
    created_at: r.createdAt,
    updated_at: r.updatedAt,
  };
}

/** Map a database row to a database record. */
export function rowToDbRecord(r: DbRecordRow): DbRecord {
  return {
    id: r.id,
    businessName: r.business_name,
    address: r.address,
    city: r.city,
    zip: r.zip,
    area: r.area,
    scrapedPhone: r.scraped_phone,
    verifiedPhone: r.verified_phone,
    scrapedEmail: r.scraped_email,
    verifiedEmail: r.verified_email,
    website: r.website,
    type: r.type,
    rating: Number(r.rating),
    reviews: r.reviews,
    score: r.score,
    priority: r.priority as DbRecord["priority"],
    status: r.status as DbRecord["status"],
    dayAssigned: r.day_assigned,
    scrapedContactName: r.scraped_contact_name,
    verifiedContactName: r.verified_contact_name,
    scrapedContactTitle: r.scraped_contact_title,
    verifiedContactTitle: r.verified_contact_title,
    notes: r.notes,
    menuLink: r.menu_link,
    cooldownDate: r.cooldown_date,
    droppedCount: r.dropped_count,
    tags: r.tags ?? [],
    lat: Number(r.lat),
    lng: Number(r.lng),
    metadata: r.metadata,
    listIds: r.list_ids ?? [],
    inactive: r.inactive ?? false,
    aiScore: r.ai_score ?? undefined,
    aiRationale: r.ai_rationale ?? undefined,
    aiTier: r.ai_tier ?? undefined,
    referralSource: r.referral_source ?? "",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Map a list row to the app model. */
export function rowToListRow(r: ListDbRow): ListRow {
  return {
    id: r.id,
    name: r.name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Map a rep to its row. */
export function repToRow(r: Rep): RepRow {
  return { id: r.id, name: r.name, initials: r.initials, created_at: new Date().toISOString() };
}

/** Map a rep row to the app model. */
export function rowToRep(r: RepRow): Rep {
  return { id: r.id, name: r.name, initials: r.initials, role: (r.role as Rep["role"]) ?? "rep" };
}

/** Map a follow-up to its row. */
export function followUpToRow(fu: AccountFollowUp): FollowUpRow {
  return {
    id: fu.id,
    db_record_id: fu.dbRecordId,
    lead_id: fu.leadId ?? null,
    canvass_stop_id: fu.canvassStopId ?? null,
    type: fu.type,
    date: fu.date,
    note: fu.note,
    completed: fu.completed,
    completed_at: fu.completedAt ?? null,
    aging_warned_at: fu.agingWarnedAt ?? null,
    created_at: fu.createdAt,
    updated_at: fu.updatedAt,
  };
}

/** Map a follow-up row to the app model. */
export function rowToFollowUp(r: FollowUpRow): AccountFollowUp {
  return {
    id: r.id,
    dbRecordId: r.db_record_id,
    leadId: r.lead_id ?? undefined,
    canvassStopId: r.canvass_stop_id ?? undefined,
    type: r.type as FollowUpType,
    date: r.date,
    note: r.note,
    completed: r.completed,
    completedAt: r.completed_at ?? undefined,
    agingWarnedAt: r.aging_warned_at ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Map an AI-note row to the app model. */
export function rowToAiNote(r: AiNoteDbRow): AiNoteRow {
  return {
    id: r.id,
    recordId: r.record_id,
    recordName: r.record_name,
    question: r.question,
    note: r.note,
    sessionId: r.session_id,
    webSearches: r.web_searches ?? [],
    createdAt: r.created_at,
  };
}

/** Map a day log to its row. */
export function dayLogToRow(l: DayLog): DayLogRow {
  return {
    id: l.id,
    date: l.date,
    stops_visited: l.stopsVisited,
    conversions: l.conversions,
    no_answers: l.noAnswers,
    not_interested: l.notInterested,
    come_back: l.comeBack,
    notes: l.notes,
    created_at: l.createdAt,
  };
}

/** Map a day-log row to the app model. */
export function rowToDayLog(r: DayLogRow): DayLog {
  return {
    id: r.id,
    date: r.date,
    stopsVisited: r.stops_visited,
    conversions: r.conversions,
    noAnswers: r.no_answers,
    notInterested: r.not_interested,
    comeBack: r.come_back,
    notes: r.notes,
    createdAt: r.created_at,
  };
}

// ---------------------------------------------------------------------------
// CRUD helpers — errors are caught, logged, and queued for offline retry
// ---------------------------------------------------------------------------

import { enqueue } from "./offlineQueue";

// Sync error listeners (for toast notifications in UI)
type SyncErrorListener = (msg: string) => void;
const syncErrorListeners = new Set<SyncErrorListener>();

/** Subscribe to sync errors; returns an unsubscribe function. */
export function onSyncError(fn: SyncErrorListener) {
  syncErrorListeners.add(fn);
  return () => { syncErrorListeners.delete(fn); };
}

/**
 * Fire a generic sync-failure message to every `onSyncError` listener (the
 * channel `useOfflineSync` wires to a toast). Exported so UI-layer callers
 * that sit above `ToastProvider` in the tree (e.g. `ProspectProvider`, which
 * is deliberately mounted OUTSIDE `ToastProvider` — see App.tsx — so
 * `useToast()` isn't reachable there) can still surface a single
 * deduplicated, user-facing signal instead of only logging to console.
 * Callers MUST NOT include internal identifiers (table names, row counts,
 * error codes) in `msg` — this is user-facing copy.
 */
export function notifySyncError(msg: string) {
  for (const fn of syncErrorListeners) fn(msg);
}

// Sync-OK listeners (for the header status dot)
type SyncOkListener = (table: string) => void;
const syncOkListeners = new Set<SyncOkListener>();

/** Subscribe to successful syncs; returns an unsubscribe function. */
export function onSyncOk(fn: SyncOkListener) {
  syncOkListeners.add(fn);
  return () => { syncOkListeners.delete(fn); };
}

function notifySyncOk(table: string) {
  for (const fn of syncOkListeners) fn(table);
}

/**
 * Deduplicate an array by the `id` field, keeping the last occurrence.
 * PostgreSQL rejects ON CONFLICT DO UPDATE when the input contains the same
 * primary key twice — this guard prevents that across all upsert paths.
 */
export function dedupeById<T extends Record<string, unknown>>(rows: T[]): T[] {
  const seen = new Map<unknown, T>();
  for (const row of rows) seen.set(row["id"], row);
  return [...seen.values()];
}

/**
 * Upsert one or many rows into a table.
 *
 * Offline (no client configured) now enqueues instead of silently dropping
 * the write — this used to be inconsistent with `db.blocklist.upsert` /
 * `db.lists.upsert` (which always enqueued offline) while every table
 * routed through this shared helper (leads, canvass_stops, db_records,
 * day_logs, follow_ups) just no-op'd. A rep working a dead zone would lose
 * writes to those tables with zero signal.
 */
async function upsertRows<T extends Record<string, unknown>>(
  table: string,
  rows: T | T[],
): Promise<void> {
  const arr = dedupeById(Array.isArray(rows) ? rows : [rows]);
  const client = getSupabase();
  if (!client) {
    enqueue(table, "upsert", arr);
    return;
  }
  const { error } = await client.from(table).upsert(arr as T[]);
  if (error) {
    console.error(`[supabase] upsert ${table}:`, error.message);
    enqueue(table, "upsert", arr);
    notifySyncError(`Sync failed for ${table} — queued for retry`);
  } else {
    notifySyncOk(table);
  }
}

/**
 * INSERT-only: rows whose id already exists are left untouched (ON CONFLICT
 * DO NOTHING via `ignoreDuplicates`), so this can never clobber a worked
 * record. Used by the universe checkout. Throws on error — the
 * caller decides what to tell the user; nothing is enqueued because the
 * offline queue only knows upsert/delete and an upsert replay would defeat
 * the insert-only guarantee.
 */
async function insertRowsIgnoreDuplicates<T extends Record<string, unknown>>(
  table: string,
  rows: T[],
): Promise<void> {
  const arr = dedupeById(rows);
  if (arr.length === 0) return;
  const client = getSupabase();
  if (!client) throw new Error(`[supabase] insert ${table}: cloud is not configured`);
  const { error } = await client.from(table).upsert(arr, { onConflict: "id", ignoreDuplicates: true });
  if (error) {
    notifySyncError(`Insert failed for ${table}`);
    throw new Error(`[supabase] insert ${table}: ${error.message}`);
  }
  notifySyncOk(table);
}

/**
 * Delete rows by IDs (keyed on "id" — matches every table routed through
 * this shared helper). See `upsertRows` above for why the offline branch
 * now enqueues instead of no-op'ing.
 */
async function deleteRows(table: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const client = getSupabase();
  if (!client) {
    enqueue(table, "delete", ids);
    return;
  }
  const { error } = await client.from(table).delete().in("id", ids);
  if (error) {
    console.error(`[supabase] delete ${table}:`, error.message);
    enqueue(table, "delete", ids);
    notifySyncError(`Delete failed for ${table} — queued for retry`);
  } else {
    notifySyncOk(table);
  }
}

/**
 * Thrown by `fetchAllPaginated` when it cannot vouch for the completeness of
 * a fetch. Two kinds:
 *  - `"error"` — a page request itself errored mid-fetch. Carries the rows
 *    already collected from prior pages (`partialRows`, a COUNT only) purely
 *    for diagnostics/logging.
 *  - `"truncated"` — the MAX_PAGES cap was hit with the final page still
 *    full, meaning there is very likely more data than was fetched.
 *
 * In BOTH cases the caller gets nothing usable — no rows are returned to it,
 * only this error. Earlier revisions of this fix returned the truncated
 * array as if it were a complete, authoritative result on cap-hit (with only
 * a console.warn); that meant a corpus above 50,000 rows would still
 * hydrate app state from the truncated set, and the per-table persist
 * effects in ProspectStore.tsx would then diff prev (local, full) vs curr
 * (truncated remote) and drive a delete-sweep off the difference — the
 * silent-truncation shape this type exists to prevent, just with a
 * higher row-count trigger. `db_records`' 25%-of-corpus safety brake does
 * NOT close this gap (a single row over the cap already exceeds it at any
 * realistic corpus size), and `leads`/`canvassStops`/`dayLogs`/`followUps`
 * have no brake at all. Treating BOTH failure kinds identically — throw,
 * never return partial/truncated data as real — closes it uniformly.
 *
 * Callers MUST catch this and either keep their existing local data
 * untouched or surface the failure to the user — never fabricate an
 * empty/partial table from `partialRows`.
 */
export class FetchAllError extends Error {
  readonly table: string;
  readonly page: number;
  readonly partialRows: number;
  readonly kind: "error" | "truncated";

  constructor(table: string, page: number, partialRows: number, message: string, kind: "error" | "truncated" = "error") {
    super(message);
    this.name = "FetchAllError";
    this.table = table;
    this.page = page;
    this.partialRows = partialRows;
    this.kind = kind;
  }
}

/** Fetch all rows from a table. Paginates in 1000-row chunks because Supabase
 *  PostgREST on this project has a server-side max-rows cap of 1000 — a single
 *  .range(0, 49999) still returns only 1000 rows (the cap applies to response
 *  body regardless of client-requested range). This truncation, combined with
 *  the state-sync effect's delete-sweep, would erode the db_records corpus
 *  silently.
 *
 *  Error handling: a page-level error THROWS `FetchAllError` (`kind: "error"`)
 *  rather than discarding already-fetched pages and returning null — null
 *  used to be indistinguishable from "table is genuinely empty" at every
 *  call site, which is exactly how silent truncation happens. Callers
 *  MUST catch this and handle it explicitly (see ProspectStore.tsx
 *  hydration effect for the real call site).
 *
 *  MAX_PAGES cap: if the loop hits MAX_PAGES with the final page still full,
 *  this ALSO throws `FetchAllError` (`kind: "truncated"`) rather than
 *  returning the (large, but possibly incomplete) partial result — see the
 *  class doc above for why returning it was still unsafe. Known
 *  false-positive: this also fires on a corpus of exactly MAX_PAGES*1000
 *  rows, since there's no cheap way to distinguish "exactly at the cap"
 *  from "more than the cap" without a separate count query. */
async function fetchAllPaginated<T>(
  query: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
  label: string,
): Promise<T[]> {
  const PAGE = 1000;
  const MAX_PAGES = 50;
  const all: T[] = [];
  let page = 0;
  let lastPageLength = 0;
  for (; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const to = from + PAGE - 1;
    const { data, error } = await query(from, to);
    if (error) {
      throw new FetchAllError(
        label,
        page,
        all.length,
        `[supabase] fetch ${label} (page ${page}) failed after ${all.length} rows already fetched: ${error.message}`,
        "error",
      );
    }
    if (!data || data.length === 0) {
      lastPageLength = 0;
      break;
    }
    all.push(...data);
    lastPageLength = data.length;
    if (data.length < PAGE) break;
  }
  if (page === MAX_PAGES && lastPageLength === PAGE) {
    const msg = `[supabase] fetch ${label}: hit MAX_PAGES=${MAX_PAGES} cap (${all.length} rows fetched) with the final page still full — treating as a failed fetch rather than returning truncated data`;
    console.warn(msg);
    throw new FetchAllError(label, page, all.length, msg, "truncated");
  }
  return all;
}

/**
 * `columns` must list every column the caller's row-conversion function
 * reads (see the `rowTo*` functions below, each of which maps every field
 * of its Row interface) — this is a shared multi-table fetcher, so the
 * projection is supplied per call site rather than hardcoded here.
 *
 * Returns `null` only when no Supabase client is configured (offline/dev
 * mode) — a real fetch failure now throws `FetchAllError` instead (see
 * `fetchAllPaginated`).
 */
async function fetchAll<T>(table: string, columns: string): Promise<T[] | null> {
  const client = getSupabase();
  if (!client) return null;
  return fetchAllPaginated<T>(
    async (from, to) => {
      const res = await client.from(table).select(columns).range(from, to);
      return { data: res.data as T[] | null, error: res.error };
    },
    table,
  );
}

// --- Lists ---
async function fetchListRows(): Promise<ListDbRow[] | null> {
  const client = getSupabase();
  if (!client) return null;
  return fetchAllPaginated<ListDbRow>(
    async (from, to) => {
      const res = await client.from("lists").select("id, name, created_at, updated_at").range(from, to);
      return { data: res.data as ListDbRow[] | null, error: res.error };
    },
    "lists",
  );
}

async function upsertListRow(row: ListDbRow): Promise<void> {
  const client = getSupabase();
  if (!client) {
    enqueue("lists", "upsert", [row]);
    return;
  }
  const { error } = await client.from("lists").upsert(row);
  if (error) {
    console.error("[supabase] upsert lists:", error.message);
    enqueue("lists", "upsert", [row]);
    notifySyncError("Sync failed for lists — queued for retry");
  }
}

async function deleteListRow(id: string): Promise<void> {
  const client = getSupabase();
  if (!client) {
    enqueue("lists", "delete", [id]);
    return;
  }
  const { error } = await client.from("lists").delete().eq("id", id);
  if (error) {
    console.error("[supabase] delete lists:", error.message);
    enqueue("lists", "delete", [id]);
    notifySyncError("Delete failed for lists — queued for retry");
  }
}

/** Update list_ids on a single db_records row. */
async function updateRecordListIds(recordId: string, listIds: string[]): Promise<void> {
  const client = getSupabase();
  if (!client) {
    enqueue("db_records", "upsert", [{ id: recordId, list_ids: listIds }]);
    return;
  }
  const { error } = await client
    .from("db_records")
    .update({ list_ids: listIds })
    .eq("id", recordId);
  if (error) {
    console.error("[supabase] updateRecordListIds:", error.message);
    enqueue("db_records", "upsert", [{ id: recordId, list_ids: listIds }]);
  }
}

// --- AI notes ---
async function fetchAiNotesByRecord(recordId: string): Promise<AiNoteDbRow[] | null> {
  const client = getSupabase();
  if (!client) return null;
  const { data, error } = await client
    .from("ai_notes")
    .select("id, record_id, record_name, question, note, session_id, web_searches, created_at")
    .eq("record_id", recordId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) { console.error("[supabase] fetch ai_notes:", error.message); return null; }
  return data as AiNoteDbRow[];
}

async function countAiNotesByRecord(recordId: string): Promise<number | null> {
  const client = getSupabase();
  if (!client) return null;
  const { count, error } = await client
    .from("ai_notes")
    .select("id", { count: "exact", head: true })
    .eq("record_id", recordId);
  if (error) { console.error("[supabase] count ai_notes:", error.message); return null; }
  return count;
}

async function insertAiNote(row: Omit<AiNoteDbRow, "id" | "created_at">): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = getSupabase();
  if (!client) return { ok: false, error: "Supabase not configured" };
  const { error } = await client.from("ai_notes").insert(row);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

async function deleteAiNote(id: string): Promise<void> {
  const client = getSupabase();
  if (!client) {
    enqueue("ai_notes", "delete", [id]);
    return;
  }
  const { error } = await client.from("ai_notes").delete().eq("id", id);
  if (error) {
    console.error("[supabase] delete ai_note:", error.message);
    enqueue("ai_notes", "delete", [id]);
    notifySyncError("Delete failed for ai_notes — queued for retry");
  }
}

// ---------------------------------------------------------------------------
// Column projections for fetchAll<T> — kept 1:1 with the fields each
// rowTo* converter above reads off its Row interface (all fields, in every
// case checked) so the shared fetcher never falls back to `select("*")`.
// ---------------------------------------------------------------------------

const REP_COLUMNS = "id, name, initials, created_at, role";
const LEAD_COLUMNS =
  "id, name, contact, phone, email, address, city, state, zip, type, value, monthly_recurring, source, priority, stage, notes, website, menu_link, owner, follow_up_date, last_contact, lost_reason, referred_by, tags, activities, follow_ups, created_at, updated_at, fixes, quote_amount";
const CANVASS_COLUMNS =
  "id, name, address, city, state, zip, phone, email, website, status, date, priority, notes, notes_log, history, follow_up_date, from_db_id, converted_lead_id, decision_maker, place_id, lat, lng, created_at, updated_at";
const DB_RECORD_COLUMNS =
  "id, business_name, address, city, zip, area, scraped_phone, verified_phone, scraped_email, verified_email, website, type, rating, reviews, score, priority, status, day_assigned, scraped_contact_name, verified_contact_name, scraped_contact_title, verified_contact_title, notes, menu_link, cooldown_date, dropped_count, tags, lat, lng, metadata, list_ids, inactive, ai_score, ai_rationale, ai_tier, referral_source, created_at, updated_at";
const DAY_LOG_COLUMNS = "id, date, stops_visited, conversions, no_answers, not_interested, come_back, notes, created_at";
const FOLLOW_UP_COLUMNS =
  "id, db_record_id, lead_id, canvass_stop_id, type, date, note, completed, completed_at, aging_warned_at, created_at, updated_at";

// --- Leads ---
/**
 * Read one local day's GPS trail from location_tracks, keeping the motion and
 * heartbeat flags. Feeds the transcript location picker. Returns [] when
 * Supabase is unconfigured or the day has no row.
 */
async function fetchTrackPointsByDate(date: string): Promise<LocationTrackRow["points"]> {
  const client = getSupabase();
  if (!client) return [];
  const { data, error } = await client
    .from("location_tracks")
    .select("points")
    .eq("date", date)
    .maybeSingle();
  if (error) {
    console.error("[supabase] fetch location_tracks:", error.message);
    return [];
  }
  const points = (data as Pick<LocationTrackRow, "points"> | null)?.points;
  if (!Array.isArray(points)) return [];
  return points.map((p) => ({
    lat: Number(p.lat),
    lng: Number(p.lng),
    ts: String(p.ts),
    ...(typeof p.moving === "boolean" ? { moving: p.moving } : {}),
    ...(p.hb === true ? { hb: true } : {}),
  }));
}

// ---------------------------------------------------------------------------
// Field working set
// ---------------------------------------------------------------------------

/**
 * db_records statuses that mean "in play" — always part of the field working
 * set regardless of any other rule.
 */
export const WORKING_SET_STATUSES: readonly DbRecord["status"][] = ["in_canvass", "lead", "converted"];

/** PostgREST `in (...)` URL budget: keep id chunks small (Place IDs are ~27 chars). */
export const WORKING_SET_ID_CHUNK = 200;

export interface WorkingSetOptions {
  /** Inclusive YYYY-MM-DD window for canvass_stops.date (rule 2). */
  fromDate: string;
  toDate: string;
  /**
   * Extra record ids the caller already knows it needs (e.g. `from_db_id` of
   * stops held locally that have not synced yet). Unioned with the stop query.
   */
  stopIds?: readonly string[];
}

function chunk<T>(arr: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Fetch the field working subset of db_records instead of the whole corpus.
 * Returns the union (deduped by id) of four rules, each fetched through
 * `fetchAllPaginated` so completeness semantics match `fetchAll` (a page
 * error or cap-hit THROWS `FetchAllError`; partial data is never returned):
 *
 *  1. status in ('in_canvass', 'lead', 'converted')
 *  2. id in from_db_id of canvass_stops dated [fromDate, toDate] (stops are
 *     queried first, ids unioned with `stopIds`, then fetched `.in('id', …)`
 *     in chunks of WORKING_SET_ID_CHUNK)
 *  3. day_assigned <> ''
 *  4. metadata->>'fieldPull' is not null (pulled via the phone's picker)
 *
 * Returns `null` only when no client is configured (offline/dev), mirroring
 * `fetchAll`. Inactive rows are NOT filtered here — same as the full fetch.
 */
async function fetchWorkingSet(opts: WorkingSetOptions): Promise<DbRecordRow[] | null> {
  const client = getSupabase();
  if (!client) return null;

  // Rule 2, step 1: which records do this window's stops point at?
  const stopRows = await fetchAllPaginated<{ from_db_id: string }>(
    async (from, to) => {
      const res = await client
        .from("canvass_stops")
        .select("from_db_id")
        .gte("date", opts.fromDate)
        .lte("date", opts.toDate)
        .neq("from_db_id", "")
        .range(from, to);
      return { data: res.data as { from_db_id: string }[] | null, error: res.error };
    },
    "canvass_stops(working-set)",
  );
  const stopIds = new Set<string>(opts.stopIds ?? []);
  for (const r of stopRows) if (r.from_db_id) stopIds.add(r.from_db_id);

  const byId = new Map<string, DbRecordRow>();
  const collect = (rows: DbRecordRow[]) => { for (const r of rows) byId.set(r.id, r); };

  // Rule 1: in-play statuses.
  collect(await fetchAllPaginated<DbRecordRow>(
    async (from, to) => {
      const res = await client
        .from("db_records")
        .select(DB_RECORD_COLUMNS)
        .in("status", [...WORKING_SET_STATUSES])
        .range(from, to);
      return { data: res.data as DbRecordRow[] | null, error: res.error };
    },
    "db_records(status)",
  ));

  // Rule 2, step 2: records the window's stops reference, in id chunks.
  for (const ids of chunk([...stopIds], WORKING_SET_ID_CHUNK)) {
    collect(await fetchAllPaginated<DbRecordRow>(
      async (from, to) => {
        const res = await client
          .from("db_records")
          .select(DB_RECORD_COLUMNS)
          .in("id", ids)
          .range(from, to);
        return { data: res.data as DbRecordRow[] | null, error: res.error };
      },
      "db_records(stop-ids)",
    ));
  }

  // Rule 3: day-assigned (Build Run reads these).
  collect(await fetchAllPaginated<DbRecordRow>(
    async (from, to) => {
      const res = await client
        .from("db_records")
        .select(DB_RECORD_COLUMNS)
        .neq("day_assigned", "")
        .range(from, to);
      return { data: res.data as DbRecordRow[] | null, error: res.error };
    },
    "db_records(day-assigned)",
  ));

  // Rule 4: explicitly pulled onto the phone.
  collect(await fetchAllPaginated<DbRecordRow>(
    async (from, to) => {
      const res = await client
        .from("db_records")
        .select(DB_RECORD_COLUMNS)
        .not("metadata->>fieldPull", "is", null)
        .range(from, to);
      return { data: res.data as DbRecordRow[] | null, error: res.error };
    },
    "db_records(field-pull)",
  ));

  return [...byId.values()];
}

/** Distinct, non-empty `area` values across db_records, sorted. Lightweight (one column). */
async function distinctAreas(): Promise<string[] | null> {
  const client = getSupabase();
  if (!client) return null;
  const rows = await fetchAllPaginated<{ area: string | null }>(
    async (from, to) => {
      const res = await client.from("db_records").select("area").range(from, to);
      return { data: res.data as { area: string | null }[] | null, error: res.error };
    },
    "db_records(areas)",
  );
  const set = new Set<string>();
  for (const r of rows) if (r.area && r.area.trim()) set.add(r.area.trim());
  return [...set].sort((a, b) => a.localeCompare(b));
}

export interface PullFilters {
  area?: string;
  zip?: string;
  priority?: DbRecord["priority"] | "any";
  count: number;
  /** status = 'unworked' only (default on in the UI). */
  onlyUnworked: boolean;
}

/**
 * Pull up to `count` matching records onto the phone: the highest-scored
 * active rows matching the filters that are NOT already pulled, stamped with
 * `metadata.fieldPull = <today ISO>` and upserted so they satisfy working-set
 * rule 4 on every later hydrate. Returns the stamped records (app shape).
 * Returns `null` when no client is configured.
 */
async function pullRecords(filters: PullFilters, pulledOn: string): Promise<DbRecord[] | null> {
  const client = getSupabase();
  if (!client) return null;
  let q = client
    .from("db_records")
    .select(DB_RECORD_COLUMNS)
    .eq("inactive", false)
    .is("metadata->>fieldPull", null);
  if (filters.onlyUnworked) q = q.eq("status", "unworked");
  if (filters.area) q = q.eq("area", filters.area);
  if (filters.zip) q = q.eq("zip", filters.zip);
  if (filters.priority && filters.priority !== "any") q = q.eq("priority", filters.priority);
  const { data, error } = await q.order("score", { ascending: false }).limit(filters.count);
  if (error) throw new Error(`[supabase] pull db_records: ${error.message}`);
  const records = ((data ?? []) as DbRecordRow[]).map(rowToDbRecord).map((r) => ({
    ...r,
    metadata: { ...r.metadata, fieldPull: pulledOn },
  }));
  if (records.length) await upsertRows("db_records", records.map(dbRecordToRow));
  return records;
}

/**
 * Clear `metadata.fieldPull` on the given records (the caller has already
 * decided they are still unworked and unreferenced) so they drop out of
 * working-set rule 4. Writes the full row via the shared upsert path (offline
 * queue on failure). Returns the cleared records.
 */
async function releasePulls(records: readonly DbRecord[]): Promise<DbRecord[]> {
  const cleared = records.map((r) => {
    const { fieldPull: _drop, ...rest } = r.metadata ?? {};
    void _drop;
    return { ...r, metadata: rest as RecordMetadata };
  });
  if (cleared.length) await upsertRows("db_records", cleared.map(dbRecordToRow));
  return cleared;
}

/** Typed data-access facade: one namespace per table, each with fetch/upsert/delete helpers. */
export const db = {
  locationTracks: {
    fetchByDate: fetchTrackPointsByDate,
  },
  reps: {
    fetchAll: () => fetchAll<RepRow>("reps", REP_COLUMNS),
    upsert: async (rep: Rep): Promise<void> => {
      const client = getSupabase();
      if (!client) return;
      const { error } = await client.from("reps").upsert(repToRow(rep));
      if (error) console.error("[supabase] upsert reps:", error.message);
    },
  },
  lists: {
    fetchAll: fetchListRows,
    upsert: upsertListRow,
    delete: deleteListRow,
    updateRecordListIds,
  },
  aiNotes: {
    fetchByRecord: fetchAiNotesByRecord,
    countByRecord: countAiNotesByRecord,
    insert: insertAiNote,
    delete: deleteAiNote,
  },
  leads: {
    fetchAll: () => fetchAll<LeadRow>("leads", LEAD_COLUMNS),
    upsert: (leads: ProspectLead[]) => upsertRows("leads", leads.map(leadToRow)),
    upsertOne: (lead: ProspectLead) => upsertRows("leads", leadToRow(lead)),
    delete: (ids: string[]) => deleteRows("leads", ids),
  },
  canvass: {
    fetchAll: () => fetchAll<CanvassRow>("canvass_stops", CANVASS_COLUMNS),
    upsert: (stops: CanvassStop[]) => upsertRows("canvass_stops", stops.map(canvassToRow)),
    upsertOne: (stop: CanvassStop) => upsertRows("canvass_stops", canvassToRow(stop)),
    delete: (ids: string[]) => deleteRows("canvass_stops", ids),
  },
  dbRecords: {
    fetchAll: () => fetchAll<DbRecordRow>("db_records", DB_RECORD_COLUMNS),
    /** Field working subset — see `fetchWorkingSet` above. */
    fetchWorkingSet,
    distinctAreas,
    pull: pullRecords,
    releasePulls,
    upsert: (records: DbRecord[]) => upsertRows("db_records", records.map(dbRecordToRow)),
    upsertOne: (record: DbRecord) => upsertRows("db_records", dbRecordToRow(record)),
    /** Insert-only (existing ids untouched) — the universe checkout path. */
    insertNew: (records: DbRecord[]) => insertRowsIgnoreDuplicates("db_records", records.map(dbRecordToRow)),
    delete: (ids: string[]) => deleteRows("db_records", ids),
  },
  dayLogs: {
    fetchAll: () => fetchAll<DayLogRow>("day_logs", DAY_LOG_COLUMNS),
    upsert: (logs: DayLog[]) => upsertRows("day_logs", logs.map(dayLogToRow)),
    upsertOne: (log: DayLog) => upsertRows("day_logs", dayLogToRow(log)),
    delete: (ids: string[]) => deleteRows("day_logs", ids),
  },
  followUps: {
    fetchAll: async (): Promise<AccountFollowUp[] | null> => {
      const rows = await fetchAll<FollowUpRow>("follow_ups", FOLLOW_UP_COLUMNS);
      return rows ? rows.map(rowToFollowUp) : null;
    },
    upsertOne: (fu: AccountFollowUp) => upsertRows("follow_ups", followUpToRow(fu)),
    upsert: (fus: AccountFollowUp[]) => upsertRows("follow_ups", fus.map(followUpToRow)),
    delete: (ids: string[]) => deleteRows("follow_ups", ids),
  },
  blocklist: {
    fetchAll: async (): Promise<string[] | null> => {
      const client = getSupabase();
      if (!client) return null;
      const { data, error } = await client.from("blocklist").select("name");
      if (error) return null;
      return (data as { name: string }[]).map((r) => r.name);
    },
    upsert: async (names: string[]) => {
      const rows = names.map((name) => ({ name }));
      const client = getSupabase();
      if (!client) {
        enqueue("blocklist", "upsert", rows);
        return;
      }
      const { error } = await client.from("blocklist").upsert(rows);
      if (error) {
        console.error("[supabase] upsert blocklist:", error.message);
        enqueue("blocklist", "upsert", rows);
        notifySyncError("Sync failed for blocklist — queued for retry");
      }
    },
    delete: async (names: string[]) => {
      const client = getSupabase();
      if (names.length === 0) return;
      if (!client) {
        enqueue("blocklist", "delete", names, "name");
        return;
      }
      const { error } = await client.from("blocklist").delete().in("name", names);
      if (error) {
        console.error("[supabase] delete blocklist:", error.message);
        enqueue("blocklist", "delete", names, "name");
        notifySyncError("Delete failed for blocklist — queued for retry");
      }
    },
  },
};

// ---------------------------------------------------------------------------
// Realtime subscriptions
// ---------------------------------------------------------------------------

export type RealtimeCallback = (table: string, eventType: string, row: Record<string, unknown>) => void;

/** Subscribe to realtime changes on a table; returns an unsubscribe function. */
export function subscribeToTable(
  table: string,
  callback: RealtimeCallback,
): RealtimeChannel | null {
  const client = getSupabase();
  if (!client) return null;

  return client
    .channel(`realtime_${table}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "bb_prospect", table },
      (payload) => {
        const record = payload.eventType === "DELETE"
          ? (payload.old ?? {})
          : (payload.new ?? payload.old ?? {});
        callback(table, payload.eventType, record as Record<string, unknown>);
      },
    )
    .subscribe();
}
