// POST /api/ask: natural-language question about the pipeline data. Claude writes one SELECT,
// the SQL gate validates it, a read-only role runs it, and a second call summarises the rows.

import Anthropic from "@anthropic-ai/sdk";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  ASK_SQL_MODEL,
  ASK_SUMMARIZE_MODEL,
  ASK_SCHEMA_BLOCK,
  ASK_SUMMARIZE_BLOCK,
} from "../server/askPrompts.js";
import { runReadOnlyQuery } from "../server/pgClient.js";
import { validateReadOnlySql } from "../server/sqlGate.js";
import { tryConsume } from "../server/rateLimit.js";
import { guardRepPost, sendError } from "../server/http.js";
import { filterValidActions } from "../server/actionGate.js";
import type {
  ActiveList,
  AskRequest,
  AskResponse,
  AskScope,
  PerRecordNote,
  ProposedAction,
  UsageSummary,
  WebSearchSummary,
} from "../server/types.js";

const VALID_SCOPES: readonly AskScope[] = [
  "canvass",
  "leads",
  "database",
  "route",
  "analytics",
  "settings",
];

function scopeHint(scope: AskScope | undefined, activeList?: ActiveList): string {
  let hint = "";
  if (scope) {
    switch (scope) {
      case "canvass":
        hint = "User is currently on the Canvass tab. Default vague/follow-up questions to TODAY's bb_prospect.canvass_stops (join to bb_prospect.leads on name and city for research notes). Only widen to all leads if the user explicitly says 'all leads', 'the whole pipeline', 'everything', etc.";
        break;
      case "route":
        hint = "User is currently on the Route tab. Default queries to TODAY's bb_prospect.canvass_stops ordered by priority. Same widening rule as Canvass.";
        break;
      case "leads":
        hint = "User is currently on the Leads tab. Default queries to bb_prospect.leads (the pipeline). Widen to canvass_stops only if explicitly requested.";
        break;
      case "database":
        hint = "User is currently on the Database tab. Default queries to bb_prospect.db_records (the scraped corpus). It is currently empty; if the question is really about the pipeline, use bb_prospect.leads.";
        break;
      case "analytics":
        hint = "User is currently on the Analytics tab. Aggregate/statistical questions across bb_prospect.leads are the default.";
        break;
      case "settings":
        hint = "";
        break;
    }
  }

  if (
    activeList !== undefined &&
    (scope === "canvass" || scope === "database" || scope === "route" || scope === undefined)
  ) {
    const safeId = activeList.id.replace(/'/g, "''");
    const listHint = `User's active list is "${activeList.name}" (id: ${safeId}). Default to db_records where list_ids @> ARRAY['${safeId}']::text[]. Only widen if user explicitly says 'all records' / 'the whole database'.`;
    hint = hint ? `${hint} ${listHint}` : listHint;
  }

  return hint;
}

const MAX_QUESTION_LENGTH = 1000;
const MAX_SQL_GEN_TOKENS = 600;
const MAX_SUMMARIZE_TOKENS = 8000;
const MAX_SAMPLE_ROWS = 20;
const MAX_ROWS_FOR_SUMMARY = 500;

function stripCitations(text: string): string {
  return text.replace(/<\/?cite[^>]*>/g, "");
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  if (!(await guardRepPost(req, res, { rateLimit: tryConsume }))) return;

  const body = req.body as Partial<AskRequest> | undefined;
  const parseError = validateBody(body);
  if (parseError !== null) {
    sendError(res, 400, "invalid_request", parseError);
    return;
  }
  const question = (body as AskRequest).question;
  const scope = (body as AskRequest).scope;
  const activeList = (body as AskRequest).activeList;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    sendError(res, 500, "missing_api_key");
    return;
  }

  try {
    const response = await runAsk(apiKey, question, scope, activeList);
    res.status(200).json(response);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const status =
      err instanceof Error && typeof (err as Error & { statusCode?: number }).statusCode === "number"
        ? (err as Error & { statusCode: number }).statusCode
        : 502;
    const code = status === 422 ? "sql_gate_rejected" : "upstream_failed";
    // Only the gate's rejection reason is safe to show; upstream/database errors stay in the logs.
    if (status !== 422) console.error("ask", detail);
    sendError(res, status, code, status === 422 ? detail : undefined);
  }
}

function validateBody(body: Partial<AskRequest> | undefined): string | null {
  if (!body || typeof body !== "object") return "body must be a JSON object";
  if (typeof body.question !== "string" || body.question.trim() === "") {
    return "question must be a non-empty string";
  }
  if (body.question.length > MAX_QUESTION_LENGTH) {
    return `question must be <= ${MAX_QUESTION_LENGTH} chars`;
  }
  if (body.scope !== undefined && !VALID_SCOPES.includes(body.scope as AskScope)) {
    return `scope must be one of ${VALID_SCOPES.join(", ")}`;
  }
  if (body.activeList !== undefined) {
    const al: unknown = body.activeList;
    if (
      typeof al !== "object" ||
      al === null ||
      typeof (al as Record<string, unknown>)["id"] !== "string" ||
      ((al as Record<string, unknown>)["id"] as string).trim() === "" ||
      ((al as Record<string, unknown>)["id"] as string).length > 100 ||
      typeof (al as Record<string, unknown>)["name"] !== "string" ||
      ((al as Record<string, unknown>)["name"] as string).trim() === "" ||
      ((al as Record<string, unknown>)["name"] as string).length > 100
    ) {
      return "activeList must be an object with non-empty string id and name (max 100 chars each)";
    }
  }
  return null;
}

interface SqlGenResult {
  readonly sql: string;
  readonly rationale: string;
}

interface SummarizeResult {
  readonly answer: string;
  readonly proposedActions?: readonly unknown[];
  readonly perRecordNotes?: readonly unknown[];
}

function parseSummarize(text: string): SummarizeResult | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (
      typeof obj === "object" &&
      obj !== null &&
      typeof (obj as { answer?: unknown }).answer === "string"
    ) {
      const typed = obj as { answer: string; proposedActions?: unknown; perRecordNotes?: unknown };
      return {
        answer: typed.answer,
        proposedActions: Array.isArray(typed.proposedActions)
          ? (typed.proposedActions as readonly unknown[])
          : undefined,
        perRecordNotes: Array.isArray(typed.perRecordNotes)
          ? (typed.perRecordNotes as readonly unknown[])
          : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function parseSqlGen(text: string): SqlGenResult | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (
      typeof obj === "object" &&
      obj !== null &&
      typeof (obj as { sql?: unknown }).sql === "string" &&
      typeof (obj as { rationale?: unknown }).rationale === "string"
    ) {
      return {
        sql: (obj as { sql: string }).sql,
        rationale: (obj as { rationale: string }).rationale,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function mergeUsage(a: UsageSummary, b: UsageSummary): UsageSummary {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheCreationTokens: a.cacheCreationTokens + b.cacheCreationTokens,
  };
}

function extractUsage(msg: Anthropic.Message): UsageSummary {
  return {
    inputTokens: msg.usage.input_tokens,
    outputTokens: msg.usage.output_tokens,
    cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
    cacheCreationTokens: msg.usage.cache_creation_input_tokens ?? 0,
  };
}

function extractWebSearches(
  content: readonly Anthropic.ContentBlock[],
): WebSearchSummary[] {
  const resultsByToolUseId = new Map<string, number>();
  for (const block of content) {
    if (block.type !== "web_search_tool_result") continue;
    const result = block as Anthropic.WebSearchToolResultBlock;
    const count = Array.isArray(result.content) ? result.content.length : 0;
    resultsByToolUseId.set(result.tool_use_id, count);
  }

  const searches: WebSearchSummary[] = [];
  for (const block of content) {
    if (block.type !== "server_tool_use") continue;
    const use = block as Anthropic.ServerToolUseBlock;
    if (use.name !== "web_search") continue;
    const input = use.input as { query?: unknown } | null;
    const query =
      input !== null && typeof input === "object" && typeof input.query === "string"
        ? input.query
        : "";
    if (query === "") continue;
    searches.push({
      query,
      resultCount: resultsByToolUseId.get(use.id) ?? 0,
    });
  }
  return searches;
}

async function generateSql(
  client: Anthropic,
  question: string,
  scope: AskScope | undefined,
  activeList: ActiveList | undefined,
): Promise<{ result: SqlGenResult; usage: UsageSummary; raw: string } | { error: string; usage: UsageSummary }> {
  const hint = scopeHint(scope, activeList);
  const userContent = hint ? `[Context: ${hint}]\n\n${question}` : question;

  const msg = await client.messages.create({
    model: ASK_SQL_MODEL,
    max_tokens: MAX_SQL_GEN_TOKENS,
    thinking: { type: "disabled" }, // short structured JSON
    system: [
      {
        type: "text",
        text: ASK_SCHEMA_BLOCK,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [{ role: "user", content: userContent }],
  });

  const usage = extractUsage(msg);
  const textBlocks = msg.content.filter(
    (b): b is Anthropic.TextBlock => b.type === "text",
  );
  const raw = textBlocks.map((b) => b.text).join("\n");
  const parsed = parseSqlGen(raw);

  if (parsed === null) {
    return { error: `SQL generation failed to return valid JSON. Raw: ${raw.slice(0, 200)}`, usage };
  }

  return { result: parsed, usage, raw };
}

async function runAsk(
  apiKey: string,
  question: string,
  scope: AskScope | undefined,
  activeList: ActiveList | undefined,
): Promise<AskResponse> {
  const client = new Anthropic({ apiKey });

  // Attempt SQL generation — retry once on parse or gate failure
  let sqlGenUsage: UsageSummary = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  };

  let generatedSql = "";
  let retryMessage = question;

  for (let attempt = 0; attempt < 2; attempt++) {
    const genOut = await generateSql(client, retryMessage, scope, activeList);
    sqlGenUsage = mergeUsage(sqlGenUsage, genOut.usage);

    if ("error" in genOut) {
      if (attempt === 0) {
        retryMessage = `${question}\n\n[Previous attempt failed: ${genOut.error}. Please output only strict JSON: {"sql":"...","rationale":"..."}]`;
        continue;
      }
      throw new Error(`SQL generation failed after retry: ${genOut.error}`);
    }

    const gateResult = validateReadOnlySql(genOut.result.sql);
    if (gateResult.ok === false) {
      if (attempt === 0) {
        retryMessage = `${question}\n\n[Previous SQL was rejected: ${gateResult.reason}. Please fix and try again.]`;
        continue;
      }
      // Second failure — return 422 via a typed error with a marker
      const err = new Error(`SQL gate rejected after retry: ${gateResult.reason}`);
      (err as Error & { statusCode?: number }).statusCode = 422;
      throw err;
    }

    generatedSql = genOut.result.sql;
    break;
  }

  // Execute the validated SQL
  const queryResult = await runReadOnlyQuery(generatedSql);
  const rows = queryResult.rows;
  const rowCount = queryResult.rowCount;

  // Summarize with second Claude call
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const summaryUserContent = `Today: ${today}. Tomorrow: ${tomorrow}.\n\nQuestion: ${question}\n\nRows returned (${rowCount} total):\n${JSON.stringify(rows.slice(0, MAX_ROWS_FOR_SUMMARY))}`;

  const summaryMsg = await client.messages.create({
    model: ASK_SUMMARIZE_MODEL,
    max_tokens: MAX_SUMMARIZE_TOKENS,
    output_config: { effort: "low" },
    system: [
      {
        type: "text",
        text: ASK_SUMMARIZE_BLOCK,
        cache_control: { type: "ephemeral" },
      },
    ],
    tools: [
      {
        type: "web_search_20260209",
        name: "web_search",
        max_uses: 2,
      },
    ],
    messages: [{ role: "user", content: summaryUserContent }],
  });

  const summarizeUsage = extractUsage(summaryMsg);
  const answerBlocks = summaryMsg.content.filter(
    (b): b is Anthropic.TextBlock => b.type === "text",
  );
  const rawSummarize = answerBlocks.map((b) => b.text).join("\n").trim();

  // Parse JSON from summarize pass — gracefully degrade to raw text if it fails
  const summarizeParsed = parseSummarize(rawSummarize);
  const answer = stripCitations(
    summarizeParsed !== null ? summarizeParsed.answer : rawSummarize,
  );

  // Build a set of valid row IDs — used for both proposedActions and perRecordNotes
  const validIds = new Set(
    rows
      .map((r) => (r as Record<string, unknown>)["id"])
      .filter((id): id is string => typeof id === "string"),
  );

  // Build validated proposedActions
  let proposedActions: readonly ProposedAction[] | undefined;
  if (summarizeParsed?.proposedActions !== undefined) {
    const filtered = filterValidActions(summarizeParsed.proposedActions, validIds);
    if (filtered.length > 0) proposedActions = filtered;
  }

  // Build validated perRecordNotes
  let perRecordNotes: readonly PerRecordNote[] | undefined;
  if (
    summarizeParsed?.perRecordNotes !== undefined &&
    Array.isArray(summarizeParsed.perRecordNotes)
  ) {
    const filtered: PerRecordNote[] = [];
    for (const raw of summarizeParsed.perRecordNotes) {
      if (typeof raw !== "object" || raw === null) continue;
      const entry = raw as Record<string, unknown>;
      if (
        typeof entry["recordId"] === "string" &&
        typeof entry["name"] === "string" &&
        typeof entry["note"] === "string" &&
        validIds.has(entry["recordId"])
      ) {
        filtered.push({
          recordId: entry["recordId"],
          name: entry["name"],
          note: stripCitations(entry["note"]),
        });
      }
    }
    if (filtered.length > 0) perRecordNotes = filtered;
  }

  const webSearches = extractWebSearches(summaryMsg.content);

  const response: AskResponse = {
    answer,
    sql: generatedSql,
    rowCount,
    sampleRows: rows.slice(0, MAX_SAMPLE_ROWS),
    usage: mergeUsage(sqlGenUsage, summarizeUsage),
    ...(proposedActions !== undefined ? { proposedActions } : {}),
    ...(webSearches.length > 0 ? { webSearches } : {}),
    ...(perRecordNotes !== undefined ? { perRecordNotes } : {}),
  };

  return response;
}

