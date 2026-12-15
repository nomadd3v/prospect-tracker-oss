/**
 * Outscraper API integration for business data scraping.
 *
 * Architecture notes:
 * - API key stays in localStorage (third-party cred, never synced — per Phase B1 plan).
 * - OsConfig stays in localStorage (device-local UI preference).
 * - OsTask list moves to os_tasks (Supabase) so task history survives
 *   device switches. localStorage is used as optimistic local state only.
 * - Raw scrape rows are archived to raw_scrapes (one row per place).
 */

// ---------------------------------------------------------------------------
// Config persistence (localStorage — API key + config never synced)
// ---------------------------------------------------------------------------

const LS_KEY = "bb-outscraper-key";
const LS_CONFIG = "bb-outscraper-config";
// LS_TASKS kept for backward compat / offline fallback only; canonical store is Supabase.
const LS_TASKS = "bb-outscraper-tasks";

export interface OsConfig {
  categories: string;
  zipBatchSize: number;
  useEnrichments: boolean;
  exactMatch: boolean;
  minRating: number;
  minReviews: number;
  usePhoneEnricher: boolean;
  useCompanyData: boolean;
  autoImport: boolean;
}

/** Default scrape settings. */
export const DEFAULT_OS_CONFIG: OsConfig = {
  categories: "restaurants,contractors,hair salons,landscaping,churches,auto repair",
  zipBatchSize: 5,
  useEnrichments: false,
  exactMatch: false,
  minRating: 0,
  minReviews: 0,
  usePhoneEnricher: false,
  useCompanyData: false,
  autoImport: false,
};

/** Read the scraper API key from local storage. */
export function loadOsApiKey(): string {
  return localStorage.getItem(LS_KEY) ?? "";
}

/** Store the scraper API key in local storage. */
export function saveOsApiKey(key: string): void {
  localStorage.setItem(LS_KEY, key);
}

/** Load saved scrape settings (merged over the defaults). */
export function loadOsConfig(): OsConfig {
  try {
    const raw = localStorage.getItem(LS_CONFIG);
    return raw ? { ...DEFAULT_OS_CONFIG, ...JSON.parse(raw) } : DEFAULT_OS_CONFIG;
  } catch {
    return DEFAULT_OS_CONFIG;
  }
}

/** Save scrape settings. */
export function saveOsConfig(cfg: OsConfig): void {
  localStorage.setItem(LS_CONFIG, JSON.stringify(cfg));
}

// ---------------------------------------------------------------------------
// Task types
// ---------------------------------------------------------------------------

export interface OsTask {
  taskId: string;
  queueTaskId: string;
  city: string;
  state: string;
  zips: string;
  queryCount: number;
  submittedAt: string;
  status: "pending" | "completed" | "failed" | "expired";
  resultData: Record<string, unknown>[] | null;
  recordCount: number;
  imported: boolean;
  importCounts: { added: number; updated: number; dupes: number } | null;
  error: string;
}

/** Load the list of submitted scrape tasks. */
export function loadOsTasks(): OsTask[] {
  try {
    const raw = localStorage.getItem(LS_TASKS);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/** Save the list of submitted scrape tasks. */
export function saveOsTasks(tasks: OsTask[]): void {
  localStorage.setItem(LS_TASKS, JSON.stringify(tasks));
}

// ---------------------------------------------------------------------------
// Supabase os_tasks — persistent task store (device-switch safe)
// ---------------------------------------------------------------------------

import { getSupabase } from "./supabase";
import type { OsTaskRow } from "./supabase";

/** Map app OsTask → DB row shape. */
function taskToRow(t: OsTask): OsTaskRow {
  return {
    task_id: t.taskId,
    city: t.city,
    state: t.state,
    zips: t.zips.split(", ").filter(Boolean),
    query_count: t.queryCount,
    status: t.status,
    result_data: t.resultData,
    record_count: t.recordCount,
    created_at: t.submittedAt,
    updated_at: new Date().toISOString(),
  };
}

/** Map DB row → app OsTask. */
function rowToTask(r: OsTaskRow): OsTask {
  return {
    taskId: r.task_id,
    queueTaskId: r.task_id,
    city: r.city,
    state: r.state,
    zips: Array.isArray(r.zips) ? r.zips.join(", ") : String(r.zips ?? ""),
    queryCount: r.query_count,
    submittedAt: r.created_at,
    status: r.status as OsTask["status"],
    resultData: r.result_data,
    recordCount: r.record_count,
    imported: false, // derived from context; not stored in DB
    importCounts: null,
    error: "",
  };
}

/**
 * Load tasks from Supabase. Returns null when Supabase is unavailable;
 * caller should fall back to loadOsTasks() (localStorage).
 */
export async function fetchOsTasksFromDb(): Promise<OsTask[] | null> {
  const client = getSupabase();
  if (!client) return null;
  const { data, error } = await client
    .from("os_tasks")
    .select("task_id, city, state, zips, query_count, status, result_data, record_count, created_at")
    .order("created_at", { ascending: false });
  if (error) {
    console.warn("[OsTask] fetch from Supabase failed:", error.message);
    return null;
  }
  return (data as OsTaskRow[]).map(rowToTask);
}

/**
 * Upsert a single task into Supabase (conflict key: task_id).
 * Best-effort — failure is logged but does not throw.
 */
export async function upsertOsTaskToDb(task: OsTask): Promise<void> {
  const client = getSupabase();
  if (!client) return;
  const { error } = await client
    .from("os_tasks")
    .upsert(taskToRow(task), { onConflict: "task_id" });
  if (error) {
    console.warn("[OsTask] upsert to Supabase failed:", error.message);
  }
}

// ---------------------------------------------------------------------------
// Raw scrape archiver
// ---------------------------------------------------------------------------


export interface ArchiveSummary {
  supabaseInserted: number;
  localForwarded: boolean;
  errors: string[];
}

/**
 * Archive raw Outscraper place records to bb_prospect.raw_scrapes (one row per place).
 *
 * This never blocks the import flow: a failure here is logged + surfaced in
 * the returned summary, but never throws.
 */
export async function archiveRawScrape(
  taskId: string,
  places: Record<string, unknown>[],
): Promise<ArchiveSummary> {
  const errors: string[] = [];

  // ── (a) Supabase: one INSERT row per place ────────────────────────────────
  const supabaseLeg = (async (): Promise<number> => {
    const client = getSupabase();
    if (!client || places.length === 0) return 0;

    const rows = places.map((p) => ({
      task_id: taskId,
      place_id: String(p.place_id ?? p.google_id ?? ""),
      payload: p,
    }));

    const { error } = await client.from("raw_scrapes").insert(rows);
    if (error) {
      const msg = `raw_scrapes insert failed: ${error.message}`;
      console.warn("[archiveRawScrape]", msg);
      errors.push(msg);
      return 0;
    }
    return rows.length;
  })();


  const [supabaseResult] = await Promise.allSettled([supabaseLeg]);

  const supabaseInserted = supabaseResult.status === "fulfilled" ? supabaseResult.value : 0;
  const localForwarded = false;

  if (supabaseResult.status === "rejected") {
    errors.push(`Supabase leg threw: ${String(supabaseResult.reason)}`);
  }

  return { supabaseInserted, localForwarded, errors };
}

// ---------------------------------------------------------------------------
// ZIP lookup via Zippopotam.us (free, no key)
// ---------------------------------------------------------------------------

/** Look up ZIP codes for a city using the free Zippopotam.us service. */
export async function lookupZips(city: string, stateAbbr: string): Promise<string[]> {
  const url = `https://api.zippopotam.us/us/${stateAbbr.toLowerCase()}/${encodeURIComponent(city.toLowerCase())}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.places ?? []).map((p: { "post code": string }) => p["post code"]);
}

// ---------------------------------------------------------------------------
// Query building
// ---------------------------------------------------------------------------

/** Build the search queries (one per ZIP and category) for a scrape. */
export function buildQueries(
  zips: string[],
  city: string,
  state: string,
  categoriesStr: string,
): string[] {
  const cats = categoriesStr.split(",").map((c) => c.trim()).filter(Boolean);
  const queries: string[] = [];
  for (const zip of zips) {
    for (const cat of cats) {
      queries.push(`${cat}, ${zip}, ${city}, ${state}, US`);
    }
  }
  return queries;
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------

const API_BASE = "https://api.outscraper.cloud";

/** Submit a scrape job. */
export async function submitScrape(
  apiKey: string,
  _title: string,
  queries: string[],
  config: OsConfig,
): Promise<{ taskId: string; queryCount: number }> {
  const body: Record<string, unknown> = {
    query: queries,
    async: true,
    language: "en",
    region: "US",
    organizationsPerQueryLimit: 100,
    limit: 500,
  };

  if (config.exactMatch) body.exactMatch = true;
  if (config.minRating > 0) body.minRating = config.minRating;
  if (config.minReviews > 0) body.minReviews = config.minReviews;
  if (config.useEnrichments) body.enrichments = ["emails_and_contacts"];
  if (config.usePhoneEnricher) body.phonEnricher = true;
  if (config.useCompanyData) body.companyData = true;

  const res = await fetch(`${API_BASE}/maps/search-v3`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY": apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Outscraper API error: ${res.status} — ${text}`);
  }

  const data = await res.json();
  return { taskId: data.id, queryCount: queries.length };
}

/** Fetch the status (and results when done) of a scrape job. */
export async function getTaskStatus(
  apiKey: string,
  taskId: string,
): Promise<{ status: string; data?: Record<string, unknown>[]; error?: string }> {
  const res = await fetch(`${API_BASE}/requests/${taskId}`, {
    headers: { "X-API-KEY": apiKey },
  });

  if (!res.ok) {
    if (res.status === 404) return { status: "expired" };
    throw new Error(`Status check failed: ${res.status}`);
  }

  const body = await res.json();
  if (body.status === "Pending") return { status: "pending" };
  if (body.status === "Error") return { status: "failed", error: body.error ?? "Unknown error" };

  // Flatten nested arrays
  const rows = (body.data ?? []).flat();
  return { status: "completed", data: rows };
}

// ---------------------------------------------------------------------------
// Data processing — Outscraper row → DbRecord fields
// ---------------------------------------------------------------------------

import type { DbRecord, RecordMetadata } from "../types/prospect";
import { calcScore, scoreToPriority } from "../types/prospect";
import { generateId } from "./uuid";

export interface ProcessResult {
  records: DbRecord[];
  added: number;
  updated: number;
  dupes: number;
}

/** Turn scraped rows into database records: new rows are added, existing ones updated, duplicates and blocklisted names skipped. */
export function processOutscraperRows(
  rows: Record<string, unknown>[],
  area: string,
  existing: DbRecord[],
  blocklist: string[],
): ProcessResult {
  const now = new Date().toISOString();
  const existingByName = new Map(existing.map((r) => [r.businessName.toLowerCase(), r]));
  const blockSet = new Set(blocklist.map((b) => b.toLowerCase()));

  const newRecords: DbRecord[] = [];
  let added = 0;
  let dupes = 0;

  for (const row of rows) {
    const name = String(row.name ?? row.title ?? "").trim();
    if (!name) continue;
    if (blockSet.has(name.toLowerCase())) continue;
    // Partial blocklist match
    if ([...blockSet].some((b) => name.toLowerCase().includes(b))) continue;

    const existing = existingByName.get(name.toLowerCase());
    if (existing) {
      dupes++;
      continue;
    }

    const phone = String(row.phone ?? row.phone_number ?? "");
    const rec: DbRecord = {
      id: generateId(),
      businessName: name,
      address: String(row.full_address ?? row.address ?? row.street ?? ""),
      city: String(row.city ?? ""),
      zip: String(row.postal_code ?? row.zip ?? ""),
      area,
      scrapedPhone: phone,
      verifiedPhone: "",
      scrapedEmail: String(row.email ?? row.email_1 ?? ""),
      verifiedEmail: "",
      website: String(row.site ?? row.website ?? ""),
      type: String(row.type ?? row.category ?? ""),
      rating: Number(row.rating ?? 0),
      reviews: Number(row.reviews ?? row.reviews_count ?? 0),
      score: 0,
      priority: "cold",
      status: "unworked",
      dayAssigned: "",
      scrapedContactName: String(row.full_name ?? row.contact_name ?? ""),
      verifiedContactName: "",
      scrapedContactTitle: String(row.title_contact ?? ""),
      verifiedContactTitle: "",
      notes: "",
      menuLink: String(row.menu_link ?? row.menu ?? ""),
      cooldownDate: "",
      droppedCount: 0,
      tags: [],
      lat: Number(row.latitude ?? 0),
      lng: Number(row.longitude ?? 0),
      referralSource: "",
      createdAt: now,
      updatedAt: now,
    };

    // Curated-import passthrough: a curated-import JSON row nests its enrichment
    // signals under a `metadata` object. Live Outscraper-API rows
    // have no `metadata` key, so this is a no-op for them.
    if (row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)) {
      rec.metadata = { ...(row.metadata as RecordMetadata) };
    }

    rec.score = calcScore(rec);
    rec.priority = scoreToPriority(rec.score);
    newRecords.push(rec);
    existingByName.set(name.toLowerCase(), rec);
    added++;
  }

  return { records: newRecords, added, updated: 0, dupes };
}
