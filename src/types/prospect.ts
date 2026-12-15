// ---------------------------------------------------------------------------
// Prospect CRM — Core Types
// ---------------------------------------------------------------------------

// BuildBridge pipeline: walk in, hand over 3 fixes, interest, quote, close.
export type Stage = "new" | "visited" | "fixes" | "interested" | "quoted" | "won" | "lost";
export type Priority = "hot" | "warm" | "cold";
export const BUSINESS_SEGMENTS = [
  "Restaurant", "Contractor / Trades", "Salon / Beauty", "Landscaping", "Church",
  "Auto Repair", "Retail", "Professional Services", "Other",
] as const;
export type BusinessSegment = (typeof BUSINESS_SEGMENTS)[number];
export type ActivityType = "call" | "sms" | "email" | "note" | "stage_change" | "meeting" | "site_visit" | "follow_up" | "task";

export const STAGES: { key: Stage; label: string; color: string }[] = [
  { key: "new", label: "New", color: "blue" },
  { key: "visited", label: "Visited", color: "purple" },
  { key: "fixes", label: "Fixes Handed Over", color: "yellow" },
  { key: "interested", label: "Interested", color: "orange" },
  { key: "quoted", label: "Quoted", color: "orange" },
  { key: "won", label: "Won", color: "green" },
  { key: "lost", label: "Lost", color: "red" },
];

export interface Activity {
  id: string;
  type: ActivityType;
  text: string;
  timestamp: string;
}

export interface FollowUp {
  id: string;
  leadId: string;
  date: string;
  note: string;
  completed: boolean;
  createdAt: string;
}

export interface ProspectLead {
  id: string;
  name: string;
  contact: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  /** Free text; the pickers offer BUSINESS_SEGMENTS. */
  type: string;
  value: number;
  monthlyRecurring: number;
  source: string;
  priority: Priority;
  stage: Stage;
  notes: string;
  website: string;
  menuLink: string;
  owner: string;
  followUpDate: string;
  lastContact: string;
  lostReason: string;
  referredBy: string;
  tags: string[];
  activities: Activity[];
  followUps: FollowUp[];
  createdAt: string;
  updatedAt: string;
  /** The 3 fixes handed over on the walk-in card (max 3). */
  fixes?: string[];
  /** Quoted price in dollars, once quoted. */
  quoteAmount?: number | null;
}

// ---------------------------------------------------------------------------
// Canvass — Field Work Tracking
// ---------------------------------------------------------------------------

export type CanvassStatus =
  | "not_visited"
  | "no_answer"
  | "not_interested"
  | "come_back"
  | "dmu_unavailable"    // decision maker unavailable
  | "dropped_folder"
  | "converted"
  | "wrong_type"
  | "permanently_closed"
  | "duplicate"
  | "already_customer";

export const CANVASS_ACTIVE_STATUSES: CanvassStatus[] = [
  "not_visited", "no_answer", "come_back", "dmu_unavailable", "dropped_folder",
];
export const CANVASS_COMPLETED_STATUSES: CanvassStatus[] = [
  "converted", "not_interested", "wrong_type", "permanently_closed", "duplicate", "already_customer",
];
export const CANVASS_FOLLOWUP_STATUSES: CanvassStatus[] = [
  "come_back", "dmu_unavailable",
];

export const CANVASS_STATUS_LABELS: Record<CanvassStatus, string> = {
  not_visited: "Not Visited",
  no_answer: "No Answer / Closed",
  not_interested: "Not Interested",
  come_back: "Come Back Later",
  dmu_unavailable: "Decision Maker Unavailable",
  dropped_folder: "Dropped Folder",
  converted: "Converted to Lead",
  wrong_type: "Wrong Business Type",
  permanently_closed: "Permanently Closed",
  duplicate: "Duplicate",
  already_customer: "Already a Customer",
};

export interface CanvassNote {
  id: string;
  text: string;
  timestamp: string;
  system?: boolean;
}

export interface CanvassStop {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  email: string;
  website: string;
  /** Separate menu link (distinct from website) */
  menuLink?: string;
  /** Opening time in 24h HH:MM for hours chip */
  openTime?: string;
  /** Closing time in 24h HH:MM for hours chip */
  closeTime?: string;
  /** Prospect group tag (e.g. "ai-seed") */
  grp?: string;
  /** ISO date of last contact — drives the "Nd ago" label */
  lastContact?: string;
  status: CanvassStatus;
  date: string; // YYYY-MM-DD
  priority: number; // sort order for the day
  notes: string;
  notesLog: CanvassNote[];
  history: { status: CanvassStatus; timestamp: string }[];
  followUpDate: string;
  fromDbId: string;
  convertedLeadId: string;
  lat?: number;
  lng?: number;
  /** Who actually decides (owner/GM/manager), when distinct from whoever the
   * rep happened to talk to. "" when unknown. Persisted. */
  decisionMaker?: string;
  /** Google place_id the stop was linked to (review-pane place search). "" when unknown. Persisted. */
  placeId?: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Transcript extraction (field-visit voice transcript → CRM fields)
// ---------------------------------------------------------------------------

/** Field keys the voice-review sheet can flag as unverified / low-confidence.
 * Mirrors the API's ExtractedFieldKey (prospect-tracker-api/lib/types.ts). */
export type ExtractedFieldKey =
  | "contact"
  | "phone"
  | "email"
  | "decisionMaker"
  | "priority"
  | "followUpDate"
  | "summary"
  | "proposedStatus";

/** CRM fields the extractor pulls from a visit transcript. */
export interface ExtractedFields {
  contact: string;
  phone: string;
  email: string;
  /** Who actually decides, when the transcript names them separately from
   * contact. "" most of the time (same person, or unknown) -- optional so a
   * response from an API build that predates this field still parses. */
  decisionMaker?: string;
  /** Business website and street address when spoken, else "" (optional for older API builds). */
  website?: string;
  address?: string;
  /** Problems seen and fixes offered, short phrases (max 3 each). */
  problems?: string[];
  fixes?: string[];
  /** Buyer-interest read, or "" when the transcript gives no signal. */
  priority: Priority | "";
  /** YYYY-MM-DD, or "" when no concrete follow-up was named. */
  followUpDate: string;
}

/**
 * Structured result of the `/api/extract` proxy call. The proxy does extraction
 * only — matching the business to a canvass stop happens client-side
 * (see `transcriptMatch.ts`).
 */
export interface TranscriptExtraction {
  business: { name: string; city: string };
  fields: ExtractedFields;
  summary: string;
  /** The extractor's read of how the visit ended, for the review sheet's
   * outcome dropdown to preselect. Optional: an older deployed /api/extract
   * (pre field-capture-ship) never sends this. */
  proposedStatus?: CanvassStatus | "";
  /** Field keys the extractor filled from a shaky/low-confidence read.
   * Optional for the same reason as proposedStatus; the review sheet treats
   * a missing array the same as an empty one. */
  unsure?: ExtractedFieldKey[];
}

// ---------------------------------------------------------------------------
// Prospect Database — Large Dataset Management
// ---------------------------------------------------------------------------

export type DbPriority = "fire" | "hot" | "warm" | "cold" | "dead";
export type DbStatus = "unworked" | "in_canvass" | "canvassed" | "converted" | "lead";

export const DB_PRIORITY_ORDER: DbPriority[] = ["fire", "hot", "warm", "cold", "dead"];
export const DB_STATUS_LABELS: Record<DbStatus, string> = {
  unworked: "Unworked",
  in_canvass: "In Canvass",
  canvassed: "Canvassed",
  converted: "Converted",
  lead: "Lead",
};

/**
 * Optional enrichment fields stored in the `metadata` JSONB column.
 * All fields are optional — records imported without enrichment have no metadata.
 */
export interface RecordMetadata {
  /** Group tag e.g. "ai-seed", "priority-a", any user-defined label */
  grp?: string;
  /** Facebook page URL */
  fb?: string;
  /** Instagram profile URL */
  ig?: string;
  /** NAICS industry code */
  naics?: string;
  /** NAICS industry description */
  naicsDesc?: string;
  /** Raw working-hours string from Outscraper */
  hours?: string;
  /** Menu URL (separate from website) — PT's `mn` field */
  mn?: string;
  /** Phone carrier */
  carrier?: string;
  /** Phone type */
  phoneType?: string;
  /** Email deliverability status */
  emailStatus?: string;
  /** Is chain flag */
  isChain?: boolean;
  /**
   * ISO date the record was pulled onto a phone's working set from the field
   * "Pull records" picker. Present = the record rides along in every
   * field hydrate until released; absent/undefined = not pulled.
   */
  fieldPull?: string;
  /**
   * Where the record was checked out from — `"universe"` when pulled from
   * `the curated source universe`. Absent for scrapes/imports.
   */
  source?: string;
  /** Employee count */
  employees?: string;
  /** Annual revenue estimate */
  revenue?: string;

  // ---------------------------------------------------------------------------
  // curated-import enrichment signals (curated import).
  // All nullable; a module that didn't run for a row leaves its fields null.
  // ---------------------------------------------------------------------------

  // Review velocity (rv_*) — revenue tier from Google review *velocity*.
  /** The curation gate. Imports are pre-filtered to HIGH/MID upstream. */
  rv_revenue_tier?: "LOW" | "MID" | "HIGH" | "UNKNOWN" | null;
  rv_total_reviews?: number | null;
  rv_avg_rating?: number | null;
  rv_reviews_last_90d?: number | null;
  rv_reviews_prior_90d?: number | null;
  rv_reviews_per_month_recent?: number | null;
  rv_reviews_per_month_lifetime?: number | null;
  rv_velocity_acceleration?: number | null;
  /** ISO yyyy-mm-dd */
  rv_first_review_date?: string | null;
  /** ISO yyyy-mm-dd */
  rv_last_review_date?: string | null;
  rv_data_source?: "per_review" | "lifetime_estimate" | "none" | null;

  // SC Secretary-of-State tenure (sos_*).
  sos_state?: "IL" | "NC" | null;
  sos_entity_name?: string | null;
  /** ISO yyyy-mm-dd — business formation date (a real tenure signal). */
  sos_formation_date?: string | null;
  sos_tenure_years?: number | null;
  sos_match_confidence?: "HIGH" | "MEDIUM" | "LOW" | "NONE" | null;
  sos_entity_status?: string | null;

  // ABC license (abc_*) — value is PRESENCE + TYPE, not tenure.
  abc_license_number?: string | null;
  /**
   * ISO yyyy-mm-dd — CURRENT license-term start (renewal cycle), NOT original
   * licensure. Do NOT surface as "years in business".
   */
  abc_issue_date?: string | null;
  /** e.g. "On-Premises Beer & Wine", "Business Liquor by the Drink". */
  abc_license_type?: string | null;
  /**
   * Years on the CURRENT license term — renewal-cycle, NOT business tenure.
   * NEVER feed into any tenure/longevity ranking; label as license-term if shown.
   */
  abc_years_licensed?: number | null;

  // Enrichment provenance.
  /** ISO timestamp the enrichment ran. */
  enriched_at?: string;
  /** curated-import enrichment schema version, e.g. "0.2.0". */
  enrichment_version?: string;

  // ---------------------------------------------------------------------------
  // Hybrid ranking channel. Parallel + non-destructive — never
  // overwrites the legacy score/priority. Lives in metadata (JSONB) so it
  // round-trips with no migration. Written only by the preview-then-commit
  // re-rank (APPLY_RERANK); read via effectiveBand()/effectiveScore().
  // ---------------------------------------------------------------------------
  /** Tier-aware score (computeRank); review-count buckets neutralized vs tier. */
  rankScore?: number;
  /** Tier-seeded priority band (HIGH→hot-floor, MID→warm-floor). */
  rankBand?: DbPriority;
  /** Ranking algorithm version stamp, e.g. "hybrid-v1". */
  rankVersion?: string;
}

export interface DbRecord {
  id: string;
  businessName: string;
  address: string;
  city: string;
  zip: string;
  area: string;
  scrapedPhone: string;
  verifiedPhone: string;
  scrapedEmail: string;
  verifiedEmail: string;
  website: string;
  type: string;
  rating: number;
  reviews: number;
  score: number;
  priority: DbPriority;
  status: DbStatus;
  dayAssigned: string; // Mon/Tue/Wed/Thu/Fri
  scrapedContactName: string;
  verifiedContactName: string;
  scrapedContactTitle: string;
  verifiedContactTitle: string;
  notes: string;
  menuLink: string;
  cooldownDate: string;
  droppedCount: number;
  tags: string[];
  lat: number;
  lng: number;
  /** Optional enrichment fields. See RecordMetadata. */
  metadata?: RecordMetadata;
  /** Active list membership — array of list IDs this record belongs to. */
  listIds?: readonly string[];
  /** Soft-delete: hidden from all default views but retained in DB. */
  inactive?: boolean;
  /** Tier 1 Haiku score 0-100 — parallel to calcScore(). */
  aiScore?: number;
  /** Tier 1 Haiku rationale — 15-20 word explanation. */
  aiRationale?: string;
  /** Funnel bucket — 'skip' | 'tier2' | 'tier3'. Drives Tier 2/3 selection. */
  aiTier?: string;
  /** How this account was sourced / referred. */
  referralSource: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Active Lists
// ---------------------------------------------------------------------------

export interface ListRow {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// ---------------------------------------------------------------------------
// Field Reps — multiuser identity
// ---------------------------------------------------------------------------

/** owner > admin > rep . "owner" is the owner's personal tier,
 * set directly in the DB -- never grantable from the UI.
 * Optional client-side: a session whose reps row predates the role column,
 * or that hasn't synced yet, has no opinion -- useRole() treats a missing
 * role as "rep" (least privilege). */
export type Role = "owner" | "admin" | "rep";

export interface Rep {
  id: string;
  name: string;
  initials: string;
  role?: Role;
}

/** Stable UUID for the owner — seed rep; all pre-multiuser data is backfilled to this. */
export const SEED_REP: Rep = {
  id: "00000000-0000-4000-a000-000000000001",
  name: "Alex",
  initials: "AN",
};

// ---------------------------------------------------------------------------
// AI Notes
// ---------------------------------------------------------------------------

export interface AiNoteRow {
  readonly id: string;
  readonly recordId: string;
  readonly recordName: string | null;
  readonly question: string;
  readonly note: string;
  readonly sessionId: string | null;
  readonly webSearches: ReadonlyArray<{ query: string; resultCount: number }>;
  readonly createdAt: string;
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export interface DayLog {
  id: string;
  date: string;
  stopsVisited: number;
  conversions: number;
  noAnswers: number;
  notInterested: number;
  comeBack: number;
  notes: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Scoring (from original app)
// ---------------------------------------------------------------------------

/** Default chains — score penalty applied if name matches */
export const CHAIN_NAMES = [
  "mcdonald", "burger king", "wendy", "taco bell", "chick-fil-a", "popeye",
  "subway", "domino", "pizza hut", "papa john", "little caesars",
  "starbucks", "dunkin", "tim horton", "panera", "chipotle",
  "five guys", "sonic", "arby", "jack in the box", "whataburger",
  "panda express", "raising cane", "wingstop", "jersey mike",
  "firehouse sub", "jimmy john", "culver", "zaxby", "cook out",
  "waffle house", "ihop", "denny", "cracker barrel", "applebee",
  "chili", "olive garden", "outback", "red lobster", "longhorn",
  "buffalo wild wing", "hooters", "golden corral", "bob evans",
  "hotel", "marriott", "hilton", "holiday inn", "hampton inn",
  "best western", "comfort inn", "courtyard", "residence inn",
  "kroger", "walmart", "target", "costco", "sam's club", "publix",
  "whole foods", "trader joe", "aldi", "food lion", "winn-dixie",
  "7-eleven", "circle k", "sheetz", "wawa", "racetrac",
];

function isChain(name: string): boolean {
  const lower = name.toLowerCase();
  return CHAIN_NAMES.some((c) => lower.includes(c));
}

/**
 * Heuristic lead score 0–100.
 *
 * `tierAware` (default FALSE) is the only behavioral switch, and it exists solely
 * for `computeRank` (the hybrid ranking channel). When TRUE *and* the
 * record carries a calibrated `rv_revenue_tier` (≠ UNKNOWN), the raw review-COUNT
 * buckets are skipped — the tier already encodes that review-volume signal, so
 * counting it again would double-count. The rating (quality) buckets are kept.
 *
 * Default (`tierAware` omitted/false) is byte-identical to the original and is
 * what every legacy caller uses (`processOutscraperRows`, `legacyImport`, seed) —
 * so the legacy `score`/`priority` channel is never touched by the ranking work.
 */
export function calcScore(
  rec: Partial<DbRecord>,
  blocklist?: string[],
  opts?: { tierAware?: boolean },
): number {
  let score = 70;
  // Chain penalty
  if (rec.businessName && isChain(rec.businessName)) score -= 30;
  if (rec.businessName && blocklist?.some((b) => rec.businessName!.toLowerCase().includes(b.toLowerCase()))) score -= 30;
  const r = rec.rating ?? 0;
  const rv = rec.reviews ?? 0;
  if (r >= 4.5) score += 15;
  else if (r >= 4.0) score += 5;
  else if (r < 3.0 && r > 0) score -= 20;
  else if (r < 4.0 && r > 0) score -= 10;
  // Raw review-COUNT buckets — neutralized only when ranking a tiered record
  // (the calibrated rv_revenue_tier already captures this signal). The default
  // path keeps them, so all legacy callers are unaffected.
  const tier = rec.metadata?.rv_revenue_tier;
  const neutralizeReviewCount =
    opts?.tierAware === true && tier != null && tier !== "UNKNOWN";
  if (!neutralizeReviewCount) {
    if (rv >= 200) score += 15;
    else if (rv >= 100) score += 10;
    else if (rv < 10 && rv > 0) score -= 20;
    else if (rv < 30 && rv > 0) score -= 10;
  }
  if (rec.scrapedEmail || rec.verifiedEmail) score += 5;
  else score -= 10;
  if (rec.website) score += 0;
  else score -= 5;
  if (!rec.scrapedPhone && !rec.verifiedPhone) score -= 10;
  if (rec.menuLink) score += 3;
  if (rec.verifiedContactName || rec.scrapedContactName) score += 5;
  return Math.max(0, Math.min(100, score));
}

export function scoreToPriority(score: number): DbPriority {
  if (score >= 95) return "fire";
  if (score >= 75) return "hot";
  if (score >= 55) return "warm";
  if (score >= 35) return "cold";
  return "dead";
}

// ---------------------------------------------------------------------------
// Hybrid ranking — tier seeds the band, score modulates within it.
// ---------------------------------------------------------------------------

export type RevenueTier = NonNullable<RecordMetadata["rv_revenue_tier"]>;

/** Current ranking algorithm version stamp. */
export const RANK_VERSION = "hybrid-v1";

/** Band order, hottest → coldest (index = rank, lower is hotter). */
const BAND_ORDER: DbPriority[] = ["fire", "hot", "warm", "cold", "dead"];

/** Returns the hotter of two bands (the one earlier in BAND_ORDER). */
function hotterBand(a: DbPriority, b: DbPriority): DbPriority {
  return BAND_ORDER.indexOf(a) <= BAND_ORDER.indexOf(b) ? a : b;
}

/**
 * Tier-seeded priority band: start from the score's band, then apply the tier
 * FLOOR — HIGH floors at "hot", MID floors at "warm". The floor only ever raises
 * a band, never lowers it (a strong score can still reach "fire"). No tier /
 * UNKNOWN / LOW → plain scoreToPriority(score), unchanged.
 */
export function rankBand(score: number, tier?: RevenueTier | null): DbPriority {
  const base = scoreToPriority(score);
  if (tier === "HIGH") return hotterBand(base, "hot");
  if (tier === "MID") return hotterBand(base, "warm");
  return base;
}

export interface RankResult {
  rankScore: number;
  rankBand: DbPriority;
  rankVersion: string;
}

/**
 * Compute the hybrid rank for a record: the tier-aware score (review-count
 * buckets neutralized when a tier is present) seeded into the tier band, stamped
 * with RANK_VERSION. Callers should only invoke this for tiered records
 * (rv_revenue_tier present and ≠ UNKNOWN); no-tier records need no rank row —
 * effectiveBand()/effectiveScore() already fall back to their legacy values.
 */
export function computeRank(rec: Partial<DbRecord>, blocklist?: string[]): RankResult {
  const rankScore = calcScore(rec, blocklist, { tierAware: true });
  return {
    rankScore,
    rankBand: rankBand(rankScore, rec.metadata?.rv_revenue_tier),
    rankVersion: RANK_VERSION,
  };
}

/** Display/sort band: the hybrid rank band if present, else the legacy priority. */
export function effectiveBand(rec: Pick<DbRecord, "priority" | "metadata">): DbPriority {
  return rec.metadata?.rankBand ?? rec.priority;
}

/** Display/sort score: the hybrid rank score if present, else the legacy score. */
export function effectiveScore(rec: Pick<DbRecord, "score" | "metadata">): number {
  return rec.metadata?.rankScore ?? rec.score;
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Follow-Up Pipeline — account-anchored tasks (separate from leads.followUps)
// ---------------------------------------------------------------------------

export type FollowUpType =
  | 'call'
  | 'text'
  | 'visit'
  | 'call_text'   // legacy — retained for existing records; do not emit for new ones
  | 'email'
  | 'social'
  | 'research'
  | 'demo'
  | 'proposal';

export const FOLLOW_UP_TYPE_LABELS: Record<FollowUpType, string> = {
  call: 'Call',
  text: 'Text',
  visit: 'In-Person Visit',
  call_text: 'Call / Text',
  email: 'Email',
  social: 'Social',
  research: 'Research',
  demo: 'Demo',
  proposal: 'Proposal',
};

/** Follow-up task anchored to the permanent account (db_records row). */
export interface AccountFollowUp {
  id: string;
  /** Always set — FK to db_records.id */
  dbRecordId: string;
  /** Optional — FK to leads.id when deal-specific */
  leadId?: string;
  /** Optional — FK to canvass_stops.id when visit-originated */
  canvassStopId?: string;
  type: FollowUpType;
  date: string; // YYYY-MM-DD
  note: string;
  completed: boolean;
  completedAt?: string;
  agingWarnedAt?: string;
  createdAt: string;
  updatedAt: string;
}

