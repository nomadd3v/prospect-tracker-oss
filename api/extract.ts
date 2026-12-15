// POST /api/extract: turns a visit transcript or typed note into structured stop/lead fields
// (reviewed by the user before anything is written).

import Anthropic from "@anthropic-ai/sdk";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { parseExtraction } from "../server/extractParse.js";
import { EXTRACT_MODEL, EXTRACT_SYSTEM_BLOCK } from "../server/extractPrompts.js";
import { tryConsume } from "../server/rateLimit.js";
import { guardRepPost, sendError } from "../server/http.js";
import type {
  ExtractRequest,
  ExtractResponse,
  UsageSummary,
} from "../server/types.js";

const MAX_TRANSCRIPT_LENGTH = 20_000;
const MAX_OUTPUT_TOKENS = 1500;


export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  if (!(await guardRepPost(req, res, { rateLimit: tryConsume }))) return;

  const body = req.body as Partial<ExtractRequest> | undefined;
  const parseError = validate(body);
  if (parseError !== null) {
    sendError(res, 400, "invalid_request", parseError);
    return;
  }
  const transcript = (body as ExtractRequest).transcript;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    sendError(res, 500, "missing_api_key");
    return;
  }

  try {
    const response = await runExtract(apiKey, transcript);
    res.status(200).json(response);
  } catch (err) {
    console.error("extract", err instanceof Error ? err.message : err);
    sendError(res, 502, "upstream_failed");
  }
}

function validate(body: Partial<ExtractRequest> | undefined): string | null {
  if (!body || typeof body !== "object") return "body must be a JSON object";
  if (typeof body.transcript !== "string" || body.transcript.trim() === "") {
    return "transcript must be a non-empty string";
  }
  if (body.transcript.length > MAX_TRANSCRIPT_LENGTH) {
    return `transcript must be <= ${MAX_TRANSCRIPT_LENGTH} chars`;
  }
  return null;
}

async function runExtract(
  apiKey: string,
  transcript: string,
): Promise<ExtractResponse> {
  const client = new Anthropic({ apiKey });
  const today = new Date().toISOString().slice(0, 10);

  let usage: UsageSummary = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  };

  let userContent = `Today's date: ${today}.\n\nTranscript:\n${transcript}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const msg = await client.messages.create({
      model: EXTRACT_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      thinking: { type: "disabled" }, // short structured extraction
      system: [
        {
          type: "text",
          text: EXTRACT_SYSTEM_BLOCK,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [{ role: "user", content: userContent }],
    });

    usage = mergeUsage(usage, extractUsage(msg));
    const raw = extractText(msg);
    const parsed = parseExtraction(raw);

    if (parsed !== null) {
      return { ...parsed, usage };
    }

    if (attempt === 0) {
      userContent = `Today's date: ${today}.\n\nTranscript:\n${transcript}\n\n[Previous attempt did not return valid JSON. Output ONLY the strict JSON object with the exact keys specified — no prose, no code fences.]`;
      continue;
    }
    throw new Error(
      `Extraction failed to return valid JSON after retry. Raw: ${raw.slice(0, 200)}`,
    );
  }

  // Unreachable — the loop either returns or throws.
  throw new Error("Extraction loop exited unexpectedly");
}

function extractText(msg: Anthropic.Message): string {
  return msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

function extractUsage(msg: Anthropic.Message): UsageSummary {
  return {
    inputTokens: msg.usage.input_tokens,
    outputTokens: msg.usage.output_tokens,
    cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
    cacheCreationTokens: msg.usage.cache_creation_input_tokens ?? 0,
  };
}

function mergeUsage(a: UsageSummary, b: UsageSummary): UsageSummary {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheCreationTokens: a.cacheCreationTokens + b.cacheCreationTokens,
  };
}

