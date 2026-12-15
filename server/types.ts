// Shared request/response types for the serverless API endpoints.

export type RankMode = "rank" | "brief";

export interface RecentNote {
  readonly ts: string;
  readonly text: string;
}

export interface CandidateSummary {
  readonly id: string;
  readonly n: string;
  readonly ar?: string;
  readonly sc: number;
  readonly pr: string;
  readonly st?: string;
  readonly rt?: number;
  readonly rv?: number;
  readonly ch?: 0 | 1;
  readonly es?: string;
  readonly lt?: number;
  readonly lg?: number;
  readonly lastContact: string | null;
  readonly touchCount: number;
  readonly daysSinceContact: number | null;
  readonly isOverdue: boolean;
  readonly recentNotes: readonly RecentNote[];
}

export interface RankRequest {
  readonly mode: RankMode;
  readonly candidates: readonly CandidateSummary[];
  readonly todayIso: string;
  readonly userContext?: string;
  readonly currentLocation?: { readonly lat: number; readonly lng: number } | null;
}

export interface RankShortlistEntry {
  readonly id: string;
  readonly reason: string;
}

export type RankResponse =
  | {
      readonly mode: "rank";
      readonly shortlist: readonly RankShortlistEntry[];
      readonly usage: UsageSummary;
    }
  | {
      readonly mode: "brief";
      readonly brief: string;
      readonly highlights: readonly RankShortlistEntry[];
      readonly usage: UsageSummary;
    };

export interface UsageSummary {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
}

export interface ApiErrorBody {
  readonly error: string;
  readonly detail?: string;
}

// --- Ingest tracks (native HTTP auto-sync) ---

export interface TrackPoint {
  readonly lat: number;
  readonly lng: number;
  readonly ts: string; // UTC ISO-8601
  /** transistorsoft is_moving at capture (arrival/departure signal). */
  readonly moving?: boolean;
  /** Heartbeat fix (15-min "still alive" sample). Not counted toward miles. */
  readonly hb?: true;
}

export interface IngestTracksResponse {
  readonly ok: true;
  readonly appended: number;
  readonly dates: readonly string[];
}

// --- Ask (stealth AI chat) ---

export type AskScope =
  | "canvass"
  | "leads"
  | "database"
  | "route"
  | "analytics"
  | "settings";

export interface ActiveList {
  readonly id: string;
  readonly name: string;
}

export interface PerRecordNote {
  readonly recordId: string;
  readonly name: string;
  readonly note: string;
}

export interface AskRequest {
  readonly question: string;
  readonly scope?: AskScope;
  readonly activeList?: ActiveList;
}

export type ProposedAction =
  | {
      readonly type: "SET_CANVASS_ROUTE";
      readonly label: string;
      readonly payload: {
        readonly recordIds: readonly string[];
        readonly date: string; // YYYY-MM-DD
      };
    };

export interface WebSearchSummary {
  readonly query: string;
  readonly resultCount: number;
}

// --- Extract (visit note / transcript → lead fields) ---

export interface ExtractRequest {
  readonly transcript: string;
}

export type ExtractedPriority = "hot" | "warm" | "cold" | "";

/** Mirrors the client's VISIT_STATUSES (src/lib/visitApply.ts) -- the visit
 * outcomes a rep can log for a stop they just left. "" means the transcript
 * gives no signal either way; the client's own default applies. */
export type ExtractedVisitStatus =
  | "come_back"
  | "dmu_unavailable"
  | "dropped_folder"
  | "not_interested"
  | "no_answer"
  | "already_customer"
  | "";

/** Field keys the extractor can flag in `unsure` (field-capture-ship review
 * sheet). Kept in sync with ExtractedFields + the two top-level fields the
 * sheet also reviews (summary, proposedStatus). */
export type ExtractedFieldKey =
  | "contact"
  | "phone"
  | "email"
  | "address"
  | "website"
  | "problems"
  | "fixes"
  | "currentPOS" // legacy key: older clients still list it; never flagged by the extractor
  | "decisionMaker"
  | "priority"
  | "followUpDate"
  | "summary"
  | "proposedStatus";

export interface ExtractedFields {
  readonly contact: string;
  readonly phone: string;
  readonly email: string;
  /** Legacy key kept so older client builds that read it keep working; always "". */
  readonly currentPOS: string;
  /** Street address of the business if spoken, else "". */
  readonly address: string;
  /** Website URL or domain if one was mentioned, else "". */
  readonly website: string;
  /** Problems seen with their online presence, short phrases (max 6). */
  readonly problems: readonly string[];
  /** Fixes the rep promised or offered, short phrases (max 3, matches leads.fixes). */
  readonly fixes: readonly string[];
  /** The person with authority to decide (owner/GM/manager), when named
   * separately from `contact` -- e.g. "talked to the shift lead but the
   * owner Sam decides". Often the same person as `contact`; "" when the
   * transcript gives no read on who actually decides. */
  readonly decisionMaker: string;
  readonly priority: ExtractedPriority;
  readonly followUpDate: string; // YYYY-MM-DD or ""
}

export interface TranscriptExtraction {
  readonly business: { readonly name: string; readonly city: string };
  readonly fields: ExtractedFields;
  readonly summary: string;
  /** The visit outcome the transcript supports, for the review sheet's
   * status dropdown to preselect. "" when the transcript doesn't clearly
   * support one of the fixed outcomes. */
  readonly proposedStatus: ExtractedVisitStatus;
  /** Field keys the model could not confidently extract -- rendered as an
   * "Unsure" flag per row in the review sheet, in addition to the blank-value
   * case the client already treats as unsure on its own. */
  readonly unsure: readonly ExtractedFieldKey[];
}

export interface ExtractResponse extends TranscriptExtraction {
  readonly usage: UsageSummary;
}

export interface AskResponse {
  readonly answer: string;
  readonly sql: string;
  readonly rowCount: number;
  readonly sampleRows: readonly unknown[];
  readonly usage: UsageSummary;
  readonly proposedActions?: readonly ProposedAction[];
  readonly webSearches?: readonly WebSearchSummary[];
  readonly perRecordNotes?: readonly PerRecordNote[];
}
