// Client glue for the AI prioritization layer. Builds a compact candidate
// payload from VPT records + canvass stops, POSTs to the Vercel proxy.
//
// IMPORTANT: No rank cache. The proxy uses Anthropic prompt caching for the
// system block, making the prefix cost negligible. Dropping the cache removes
// a stale-data footgun with zero meaningful cost impact.

import type { DbRecord, CanvassStop } from "../types/prospect";
import { deriveSignals, type DerivedSignals } from "./signalDerivation";
import { haversine } from "../lib/clustering";
import { proxyAuthHeaders } from "../lib/proxyAuth";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_CANDIDATES = 200;

/** Active-pipeline statuses. Records with these statuses are AI-eligible. */
const ELIGIBLE_STATUSES = new Set<string>([
  "unworked",
  "in_canvass",
  "canvassed",
  "",
]);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface BuildPayloadOpts {
  currentLocation?: GeoPoint | null;
  radiusMiles?: number;
}

export interface CandidateEntry {
  id: string;
  name: string;
  area: string | undefined;
  score: number;
  priority: string;
  status: string;
  type: string | undefined;
  rating: number | undefined;
  reviews: number | undefined;
  lat: number | undefined;
  lng: number | undefined;
  /** PT metadata.grp — AI-seed bias tag */
  grp: string | undefined;
  lastContact: string | null;
  touchCount: number;
  daysSinceContact: number | null;
  isOverdue: boolean;
  recentNotes: DerivedSignals["recentNotes"];
}

export interface RankShortlistEntry {
  id: string;
  reason: string;
}

export interface RankResponse {
  mode: "rank";
  shortlist?: RankShortlistEntry[];
  highlights?: RankShortlistEntry[];
  usage?: { outputTokens: number };
}

export interface BriefResponse {
  mode: "brief";
  brief?: string;
  usage?: { outputTokens: number };
}

export type AiResponse = RankResponse | BriefResponse;

export type AiMode = "rank" | "brief";

export interface CallRankServiceOpts {
  mode: AiMode;
  candidates: CandidateEntry[];
  endpointUrl: string;
  signal?: AbortSignal;
  userContext?: string;
  currentLocation?: GeoPoint | null;
}

// ---------------------------------------------------------------------------
// Payload builder
// ---------------------------------------------------------------------------

/**
 * Build the compact per-record payload sent to the rank proxy.
 *
 * Includes both fresh prospects and already-canvassed records — the AI uses
 * notes and follow-up signals to decide which touched records deserve a
 * re-visit. Records currently parked in the active canvass queue are excluded
 * (they're already visible to the rep there; re-surfacing them just makes
 * "Add to Queue" silently no-op due to stop dedup).
 */
export function buildCandidatePayload(
  records: DbRecord[],
  stops: CanvassStop[],
  blocklist: string[] = [],
  opts: BuildPayloadOpts = {},
): CandidateEntry[] {
  const { currentLocation, radiusMiles } = opts;
  const blocked = new Set(blocklist.map((s) => s.toLowerCase()));

  // VPT uses fromDbId (not fromDb). Active queue excludes the record from AI pool.
  const activeQueueIds = new Set(stops.map((s) => s.fromDbId).filter(Boolean));

  let eligible = records.filter(
    (r) =>
      r.id &&
      !r.cooldownDate &&
      ELIGIBLE_STATUSES.has(r.status ?? "") &&
      !blocked.has((r.businessName || "").toLowerCase()) &&
      !activeQueueIds.has(r.id),
  );

  // BUSINESS RULE: when the rep shares GPS + radius, restrict to nearby records
  // before taking the top 200. Without this, a citywide pool pushes nearby
  // candidates out and the model can't reason about proximity.
  if (currentLocation && typeof radiusMiles === "number" && radiusMiles > 0) {
    eligible = eligible.filter((r) => {
      if (typeof r.lat !== "number" || typeof r.lng !== "number") return false;
      if (r.lat === 0 && r.lng === 0) return false; // sentinel: ungeocoded Outscraper row
      return haversine(currentLocation.lat, currentLocation.lng, r.lat, r.lng) <= radiusMiles;
    });
  }

  const enriched = eligible.map((r) => ({
    record: r,
    sig: deriveSignals(r.id, stops),
  }));

  // Sort: overdue first (missed follow-ups are the most expensive miss),
  // then records with human-logged notes, then by static score.
  enriched.sort((a, b) => {
    const aOv = a.sig.isOverdue ? 1 : 0;
    const bOv = b.sig.isOverdue ? 1 : 0;
    if (aOv !== bOv) return bOv - aOv;
    const aTouched = a.sig.touchCount > 0 ? 1 : 0;
    const bTouched = b.sig.touchCount > 0 ? 1 : 0;
    if (aTouched !== bTouched) return bTouched - aTouched;
    return (b.record.score || 0) - (a.record.score || 0);
  });

  return enriched.slice(0, MAX_CANDIDATES).map(({ record: r, sig }) => ({
    id: r.id,
    name: r.businessName,
    area: r.area || undefined,
    score: r.score || 0,
    priority: r.priority || "cold",
    status: r.status || "unworked",
    type: r.type || undefined,
    rating: typeof r.rating === "number" ? r.rating : undefined,
    reviews: typeof r.reviews === "number" ? r.reviews : undefined,
    lat: typeof r.lat === "number" ? r.lat : undefined,
    lng: typeof r.lng === "number" ? r.lng : undefined,
    // metadata.grp holds origin bias tags. May be undefined for
    // records without metadata.
    grp: (r as DbRecord & { metadata?: Record<string, unknown> }).metadata?.grp as string | undefined,
    lastContact: sig.lastContact,
    touchCount: sig.touchCount,
    daysSinceContact: sig.daysSinceContact,
    isOverdue: sig.isOverdue,
    recentNotes: sig.recentNotes,
  }));
}

// ---------------------------------------------------------------------------
// Proxy call
// ---------------------------------------------------------------------------

/**
 * POST to the prospect-tracker-api /api/rank proxy. The proxy holds the
 * Anthropic key; clients never see it. Enforces `usage.outputTokens` check
 * before returning — a cap-hit (truncated JSON) is surfaced as an error
 * rather than silently returning an empty shortlist.
 *
 * Per memory feedback_ai_rank_vs_brief_context.md: if userContext includes
 * time/stop-count budgets, the proxy's RANK_PROMPT enforces them as hard
 * constraints (not soft hints).
 */
export async function callRankService({
  mode,
  candidates,
  endpointUrl,
  signal,
  userContext,
  currentLocation,
}: CallRankServiceOpts): Promise<AiResponse> {
  if (!endpointUrl) throw new Error("VITE_AI_RANK_URL is not configured");
  if (mode !== "rank" && mode !== "brief") throw new Error(`invalid mode: ${mode}`);

  const body: Record<string, unknown> = {
    mode,
    candidates,
    todayIso: new Date().toISOString(),
  };
  if (userContext && userContext.trim()) {
    body.userContext = userContext.trim().slice(0, 1000);
  }
  if (
    currentLocation &&
    typeof currentLocation.lat === "number" &&
    typeof currentLocation.lng === "number"
  ) {
    body.currentLocation = { lat: currentLocation.lat, lng: currentLocation.lng };
  }

  const res = await fetch(endpointUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await proxyAuthHeaders()) },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`rank service ${res.status}: ${detail || res.statusText}`);
  }

  const json = (await res.json()) as AiResponse;

  // BUSINESS RULE: check for output token cap hit before trusting the payload.
  // Haiku silently truncated mid-JSON, returning an empty shortlist with no
  // error (feedback_ai_output_token_cap.md). Threshold mirrors proxy's
  // MAX_OUTPUT_TOKENS_RANK (4000) — set ~50 below to flag near-cap runs.
  const outputTokens = json.usage?.outputTokens ?? 0;
  if (outputTokens > 0 && outputTokens >= 3950) {
    throw new Error(
      `AI output may be truncated (${outputTokens} output tokens — near cap). Please retry or switch to Briefing mode.`,
    );
  }

  return json;
}

// ---------------------------------------------------------------------------
// Payload fingerprint (used for change detection, not caching)
// ---------------------------------------------------------------------------

/** djb2. Not a security hash — a short stable fingerprint for change detection. */
function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Stable fingerprint of a payload + mode. Callers may use this to detect
 * when inputs have changed since the last run (e.g. to enable/disable a
 * "re-run" indicator). Not used for caching.
 */
export function hashPayload(
  mode: AiMode,
  candidates: CandidateEntry[],
  userContext: string | undefined,
  currentLocation: GeoPoint | null | undefined,
): string {
  const ids = candidates
    .map(
      (c) => `${c.id}:${c.touchCount}:${c.lastContact || ""}:${c.isOverdue ? 1 : 0}`,
    )
    .join("|");
  const ctx = (userContext || "").trim();
  const loc =
    currentLocation
      ? `${currentLocation.lat.toFixed(3)},${currentLocation.lng.toFixed(3)}`
      : "";
  return `${mode}:${candidates.length}:${hashString(ids)}:${hashString(ctx)}:${loc}`;
}
