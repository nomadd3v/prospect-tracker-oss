// POST /api/rank: asks Claude to shortlist and order candidate prospects for the day.

import Anthropic from "@anthropic-ai/sdk";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  MAX_CANDIDATES,
  MODEL_FOR_BRIEF,
  MODEL_FOR_RANK,
  SYSTEM_BLOCK,
  buildUserBlock,
} from "../server/prompts.js";
import { tryConsume } from "../server/rateLimit.js";
import { guardRepPost, sendError } from "../server/http.js";
import type {
  CandidateSummary,
  RankRequest,
  RankResponse,
  RankShortlistEntry,
  UsageSummary,
} from "../server/types.js";

const MAX_OUTPUT_TOKENS_RANK = 4000;
const MAX_OUTPUT_TOKENS_BRIEF = 10000;

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  if (!(await guardRepPost(req, res, { rateLimit: tryConsume }))) return;

  const body = req.body as Partial<RankRequest> | undefined;
  const parseError = validate(body);
  if (parseError) {
    sendError(res, 400, "invalid_request", parseError);
    return;
  }
  const request = body as RankRequest;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    sendError(res, 500, "missing_api_key");
    return;
  }

  try {
    const response = await callClaude(apiKey, request);
    res.status(200).json(response);
  } catch (err) {
    console.error("rank", err instanceof Error ? err.message : err);
    sendError(res, 502, "upstream_failed");
  }
}

function validate(body: Partial<RankRequest> | undefined): string | null {
  if (!body || typeof body !== "object") return "body must be JSON object";
  if (body.mode !== "rank" && body.mode !== "brief") {
    return "mode must be 'rank' or 'brief'";
  }
  if (!Array.isArray(body.candidates)) return "candidates must be an array";
  if (body.candidates.length === 0) return "candidates must not be empty";
  if (body.candidates.length > MAX_CANDIDATES) {
    return `candidates exceeds cap of ${MAX_CANDIDATES}`;
  }
  if (typeof body.todayIso !== "string" || !body.todayIso) {
    return "todayIso required";
  }
  if (body.userContext !== undefined && typeof body.userContext !== "string") {
    return "userContext must be a string";
  }
  if (body.userContext && body.userContext.length > 1000) {
    return "userContext must be <= 1000 chars";
  }
  if (body.currentLocation !== undefined && body.currentLocation !== null) {
    const loc = body.currentLocation as { lat?: unknown; lng?: unknown };
    if (typeof loc.lat !== "number" || typeof loc.lng !== "number") {
      return "currentLocation must be { lat: number, lng: number } or null";
    }
  }
  return null;
}

async function callClaude(
  apiKey: string,
  request: RankRequest,
): Promise<RankResponse> {
  const client = new Anthropic({ apiKey });
  const userBlock = buildUserBlock({
    mode: request.mode,
    todayIso: request.todayIso,
    userContext: request.userContext ?? null,
    currentLocation: request.currentLocation ?? null,
    candidates: request.candidates as readonly CandidateSummary[],
  });

  // The stable SYSTEM_BLOCK carries cache_control so repeat calls reuse the cached prefix;
  // the per-request userBlock does not.
  const systemParam = [
    {
      type: "text" as const,
      text: SYSTEM_BLOCK,
      cache_control: { type: "ephemeral" as const },
    },
  ];

  if (request.mode === "rank") {
    const msg = await client.messages.create({
      model: MODEL_FOR_RANK,
      max_tokens: MAX_OUTPUT_TOKENS_RANK,
      thinking: { type: "disabled" }, // plain JSON out; keep latency and cost down
      system: systemParam,
      messages: [{ role: "user", content: userBlock }],
    });
    const parsed = parseShortlist(extractText(msg));
    return {
      mode: "rank",
      shortlist: parsed,
      usage: extractUsage(msg),
    };
  }

  const msg = await client.messages.create({
    model: MODEL_FOR_BRIEF,
    max_tokens: MAX_OUTPUT_TOKENS_BRIEF,
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    system: systemParam,
    messages: [{ role: "user", content: userBlock }],
  });
  const parsed = parseBriefing(extractText(msg));
  return {
    mode: "brief",
    brief: parsed.brief,
    highlights: parsed.highlights,
    usage: extractUsage(msg),
  };
}

function extractText(msg: Anthropic.Message): string {
  const textBlocks = msg.content.filter(
    (b): b is Anthropic.TextBlock => b.type === "text",
  );
  return textBlocks.map((b) => b.text).join("\n");
}

function extractUsage(msg: Anthropic.Message): UsageSummary {
  return {
    inputTokens: msg.usage.input_tokens,
    outputTokens: msg.usage.output_tokens,
    cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
    cacheCreationTokens: msg.usage.cache_creation_input_tokens ?? 0,
  };
}

function parseShortlist(text: string): readonly RankShortlistEntry[] {
  const json = extractJsonObject(text);
  const list = json && typeof json === "object" ? (json as { shortlist?: unknown }).shortlist : null;
  if (!Array.isArray(list)) return [];
  return list
    .filter((e): e is { id: string; reason: string } =>
      typeof e === "object" && e !== null &&
      typeof (e as { id?: unknown }).id === "string" &&
      typeof (e as { reason?: unknown }).reason === "string",
    )
    .map((e) => ({ id: e.id, reason: e.reason }));
}

function parseBriefing(text: string): {
  brief: string;
  highlights: readonly RankShortlistEntry[];
} {
  const json = extractJsonObject(text);
  const obj = (json ?? {}) as { brief?: unknown; highlights?: unknown };
  const brief = typeof obj.brief === "string" ? obj.brief : "";
  const highlights = Array.isArray(obj.highlights)
    ? obj.highlights
        .filter((e): e is { id: string; reason: string } =>
          typeof e === "object" && e !== null &&
          typeof (e as { id?: unknown }).id === "string" &&
          typeof (e as { reason?: unknown }).reason === "string",
        )
        .map((e) => ({ id: e.id, reason: e.reason }))
    : [];
  return { brief, highlights };
}

function extractJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

