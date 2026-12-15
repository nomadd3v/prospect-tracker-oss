// Plaud MCP ingestion — pure normalization.
//
// Turns Plaud `list_files` / `get_note` responses into the inputs the EXISTING
// transcript flow already consumes (a recap string → /api/extract → match →
// confirm → write). No app-runtime coupling (no React/store) — an agent, a
// worker, or the future in-app Plaud Inbox can all import this.
//
// Nothing here writes or fetches; `selectRecaps` is sync + pure and only ranks
// candidate sources. The caller resolves a candidate's `link` (a short-lived
// presigned URL) when its inline `text` is empty.

import type { TranscriptExtraction } from "../types/prospect";
import { localDateStr } from "./date";

// --- Plaud wire shapes (subset we rely on) --------------------------------

/** A recording from `list_files`. `start_at` is UTC ISO-8601. */
export interface PlaudRecording {
  id: string;
  name: string;
  /** Recording start, UTC ISO-8601 — compare DIRECTLY to location_tracks (also UTC). */
  start_at: string;
  created_at: string;
  duration: number;
}

/** One note object from `get_note`. */
export interface PlaudNoteItem {
  data_type?: string;
  data_tab_name?: string;
  data_title?: string;
  /** Inline content; may be "" with the real content behind `data_link`. */
  data_content?: string;
  /** Presigned S3 URL (short-lived, ~5 min) when content is not inline. */
  data_link?: string;
}

/** The custom Plaud template tab whose recap `/api/extract` was tuned for. */
export const FIELD_VISIT_TEMPLATE_TAB = "POS Field Visit → CRM";

// --- Recap source selection ------------------------------------------------

export type RecapKind = "template" | "summary";

export interface RecapCandidate {
  source: RecapKind;
  /** Inline recap text, or "" when it must be fetched from `link`. */
  text: string;
  /** Presigned URL to fetch the recap from when `text` is empty. */
  link?: string;
}

function toCandidate(note: PlaudNoteItem, source: RecapKind): RecapCandidate {
  const text = (note.data_content ?? "").trim();
  const link = note.data_link?.trim() || undefined;
  return link && !text ? { source, text: "", link } : { source, text };
}

/**
 * Rank recap sources for a recording, **template first, summary second**.
 * Pure: does not fetch. The caller resolves each candidate (use `text`, else
 * fetch `link`) and takes the first that yields content — so a template note
 * whose presigned link is empty/expired falls back to the inline AI summary.
 */
export function selectRecaps(notes: readonly PlaudNoteItem[]): RecapCandidate[] {
  const out: RecapCandidate[] = [];
  const template = notes.find((n) => n.data_tab_name === FIELD_VISIT_TEMPLATE_TAB);
  if (template && ((template.data_content ?? "").trim() || template.data_link)) {
    out.push(toCandidate(template, "template"));
  }
  const summary = notes.find(
    (n) => n.data_type === "auto_sum_note" || n.data_title === "Summary",
  );
  if (summary && ((summary.data_content ?? "").trim() || summary.data_link)) {
    out.push(toCandidate(summary, "summary"));
  }
  return out;
}

// --- Draft visit -----------------------------------------------------------

/**
 * An extracted-but-unconfirmed visit. `sourceRecordingId` is the idempotency
 * key; `recordedAt` is the verbatim UTC `start_at` for the GPS match.
 */
export interface PlaudDraftVisit {
  sourceRecordingId: string;
  recordingName: string;
  /** Verbatim `start_at` (UTC). Do NOT shift to local. */
  recordedAt: string;
  extraction: TranscriptExtraction;
}

/** Turn a recording plus its extraction into an inbox draft (timestamps kept as UTC). */
export function toDraftVisit(
  rec: PlaudRecording,
  extraction: TranscriptExtraction,
): PlaudDraftVisit {
  return {
    sourceRecordingId: rec.id,
    recordingName: rec.name,
    recordedAt: rec.start_at,
    extraction,
  };
}

// --- Which recordings to ingest -------------------------------------------

/**
 * Pick the recordings worth ingesting: `start_at >= since` (when given) and not
 * already seen, oldest-first so a batch ingests in chronological order.
 */
export function selectIngestable(
  recordings: readonly PlaudRecording[],
  opts?: { since?: string; seenIds?: ReadonlySet<string> },
): PlaudRecording[] {
  const since = opts?.since;
  const seen = opts?.seenIds;
  return recordings
    .filter((r) => !!r.start_at)
    .filter((r) => (since ? r.start_at >= since : true))
    .filter((r) => (seen ? !seen.has(r.id) : true))
    .sort((a, b) => a.start_at.localeCompare(b.start_at));
}

// --- Inbox variant filtering ---------------------------

/** Mirrors `PlaudInboxVariant` in `crm/PlaudInbox.tsx` (kept structural to
 * avoid a React-component import from this pure module). */
export type PlaudDraftVariant = "same-day" | "backlog";

/**
 * Pick which pending drafts a Plaud Inbox variant should show, by
 * `recorded_at` (verbatim UTC `start_at`, see `PlaudDraftVisit.recordedAt`).
 *
 * - `"backlog"` — every pending draft, regardless of age (unchanged).
 * - `"same-day"` — only drafts recorded on the caller's LOCAL calendar day.
 *   Uses `localDateStr`, the same local-day conversion as the
 *   `useLocationTracking` timezone fix (`isLocalDay`) — a draft recorded
 *   8pm EDT yesterday must NOT count as today even though its UTC date may
 *   already have rolled over. Do NOT `startsWith`/slice the UTC string.
 * - Drafts with a null/undefined `recorded_at` are never hidden: an agent
 *   run may not always populate the timestamp, and a same-day cutoff must
 *   not disappear a draft entirely — it stays visible in BOTH variants.
 *
 * `today` is injectable for tests; defaults to the caller's actual local day.
 */
export function filterDraftsByVariant<T extends { recorded_at: string | null }>(
  drafts: readonly T[],
  variant: PlaudDraftVariant,
  today: string = localDateStr(),
): T[] {
  if (variant === "backlog") return drafts.slice();
  return drafts.filter((d) => !d.recorded_at || localDateStr(new Date(d.recorded_at)) === today);
}
