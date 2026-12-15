// Thin fetch wrapper for the /api/ask proxy endpoint.
// The ask URL is derived from VITE_AI_RANK_URL by stripping the /api/rank
// suffix — both endpoints live on the same Vercel proxy.

import { getSupabase } from "./supabase";
import { rankUrl as defaultRankUrl } from "./apiBase";
import { proxyAuthHeaders } from "./proxyAuth";
import type { TranscriptExtraction } from "../types/prospect";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type AskErrorCode = "RATE_LIMIT" | "QUOTA_EXCEEDED";

/**
 * Thrown when the upstream Anthropic call returns 429 (rate limit) or
 * 402 (quota exhausted). Carries a stable `code` so the UI can branch on
 * it without parsing the message string.
 */
export class AskApiError extends Error {
  readonly code: AskErrorCode;
  readonly status: number;
  constructor(code: AskErrorCode, status: number, message: string) {
    super(message);
    this.name = "AskApiError";
    this.code = code;
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface UsageSummary {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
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

export interface ActiveList {
  readonly id: string;
  readonly name: string;
}

export interface PerRecordNote {
  readonly recordId: string;
  readonly name: string;
  readonly note: string;
}

export interface AskResponse {
  answer: string;
  sql: string;
  rowCount: number;
  sampleRows: unknown[];
  usage: UsageSummary;
  proposedActions?: readonly ProposedAction[];
  webSearches?: readonly WebSearchSummary[];
  perRecordNotes?: readonly PerRecordNote[];
}

export type AskScope =
  | "canvass"
  | "leads"
  | "today"
  | "database"
  | "route"
  | "analytics"
  | "settings";

// ---------------------------------------------------------------------------
// URL derivation
// ---------------------------------------------------------------------------

/** Strips /api/rank (with optional trailing slash) and appends /api/ask. */
function buildAskUrl(rankUrl: string): string {
  const base = rankUrl.replace(/\/api\/rank\/?$/, "");
  return `${base}/api/ask`;
}

/** Strips /api/rank (with optional trailing slash) and appends /api/extract. */
export function buildExtractUrl(rankUrl: string): string {
  const base = rankUrl.replace(/\/api\/rank\/?$/, "");
  return `${base}/api/extract`;
}

// ---------------------------------------------------------------------------
// API call
// ---------------------------------------------------------------------------

/**
 * POST a single question to the ask proxy. Returns a structured response
 * with the NL answer, generated SQL, row count, and sample rows.
 *
 * @throws {Error} when VITE_AI_RANK_URL is unset or the server returns non-2xx.
 */
export async function askQuestion(
  question: string,
  options?: { scope?: AskScope; signal?: AbortSignal; activeList?: ActiveList },
): Promise<AskResponse> {
  const rankUrl = defaultRankUrl();

  const askUrl = buildAskUrl(rankUrl);
  const body: { question: string; scope?: AskScope; activeList?: ActiveList } = { question };
  if (options?.scope) body.scope = options.scope;
  if (options?.activeList) body.activeList = options.activeList;

  const res = await fetch(askUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await proxyAuthHeaders()) },
    body: JSON.stringify(body),
    signal: options?.signal,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    if (res.status === 429) {
      throw new AskApiError("RATE_LIMIT", 429, detail || "Rate limited");
    }
    if (res.status === 402) {
      throw new AskApiError("QUOTA_EXCEEDED", 402, detail || "Quota exhausted");
    }
    throw new Error(detail || `ask failed: ${res.status} ${res.statusText}`);
  }

  return res.json() as Promise<AskResponse>;
}

export interface ExtractResponse extends TranscriptExtraction {
  usage: UsageSummary;
}

/**
 * POST a field-visit transcript to the extract proxy. Returns the structured
 * extraction (business name+city, CRM fields, summary). The proxy does
 * extraction only — matching the business to a stop happens client-side
 * (see transcriptMatch.ts).
 *
 * @throws {AskApiError} on 429 (rate limit) / 402 (quota).
 * @throws {Error} when VITE_AI_RANK_URL is unset or the server returns non-2xx.
 */
export async function extractTranscript(
  transcript: string,
  options?: { signal?: AbortSignal },
): Promise<ExtractResponse> {
  const rankUrl = defaultRankUrl();

  const res = await fetch(buildExtractUrl(rankUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await proxyAuthHeaders()) },
    body: JSON.stringify({ transcript }),
    signal: options?.signal,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    if (res.status === 429) {
      throw new AskApiError("RATE_LIMIT", 429, detail || "Rate limited");
    }
    if (res.status === 402) {
      throw new AskApiError("QUOTA_EXCEEDED", 402, detail || "Quota exhausted");
    }
    throw new Error(detail || `extract failed: ${res.status} ${res.statusText}`);
  }

  return res.json() as Promise<ExtractResponse>;
}

/**
 * Direct Supabase INSERT of a per-record AI note. No server round-trip —
 * the AI proxy stays read-only; the client writes directly.
 */
export async function appendAiNote(args: {
  recordId: string;
  recordName: string | null;
  question: string;
  note: string;
  sessionId?: string | null;
  webSearches?: ReadonlyArray<{ query: string; resultCount: number }>;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = getSupabase();
  if (!client) return { ok: false, error: "Supabase not configured" };

  const { error } = await client.from("ai_notes").insert({
    record_id: args.recordId,
    record_name: args.recordName ?? null,
    question: args.question,
    note: args.note,
    session_id: args.sessionId ?? null,
    web_searches: args.webSearches ? [...args.webSearches] : [],
  });

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
