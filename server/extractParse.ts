// Parses and normalises the model's JSON reply for transcript extraction into a typed structure.

import type {
  ExtractedFieldKey,
  ExtractedPriority,
  ExtractedVisitStatus,
  TranscriptExtraction,
} from "./types.js";

const MAX_PROBLEMS = 6;
const MAX_FIXES = 3;

const VALID_PRIORITIES: readonly ExtractedPriority[] = ["hot", "warm", "cold", ""];
const VALID_STATUSES: readonly ExtractedVisitStatus[] = [
  "come_back", "dmu_unavailable", "dropped_folder", "not_interested", "no_answer", "already_customer", "",
];
const VALID_FIELD_KEYS: readonly ExtractedFieldKey[] = [
  "contact", "phone", "email", "address", "website", "problems", "fixes", "decisionMaker", "priority", "followUpDate", "summary", "proposedStatus",
];

export function parseExtraction(text: string): TranscriptExtraction | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof obj !== "object" || obj === null) return null;
  const root = obj as Record<string, unknown>;

  const business = root["business"];
  const fields = root["fields"];
  if (
    typeof business !== "object" ||
    business === null ||
    typeof fields !== "object" ||
    fields === null
  ) {
    return null;
  }
  const b = business as Record<string, unknown>;
  const f = fields as Record<string, unknown>;

  const priorityRaw = str(f["priority"]).toLowerCase();
  const priority: ExtractedPriority = VALID_PRIORITIES.includes(
    priorityRaw as ExtractedPriority,
  )
    ? (priorityRaw as ExtractedPriority)
    : "";

  const statusRaw = str(root["proposedStatus"]).toLowerCase();
  const proposedStatus: ExtractedVisitStatus = VALID_STATUSES.includes(
    statusRaw as ExtractedVisitStatus,
  )
    ? (statusRaw as ExtractedVisitStatus)
    : "";

  const unsure = parseUnsure(root["unsure"]);

  return {
    business: { name: str(b["name"]), city: str(b["city"]) },
    fields: {
      contact: str(f["contact"]),
      phone: str(f["phone"]),
      email: str(f["email"]),
      currentPOS: "",
      address: str(f["address"]),
      website: str(f["website"]),
      problems: strList(f["problems"], MAX_PROBLEMS),
      fixes: strList(f["fixes"], MAX_FIXES),
      decisionMaker: str(f["decisionMaker"]),
      priority,
      followUpDate: str(f["followUpDate"]),
    },
    summary: str(root["summary"]),
    proposedStatus,
    unsure,
  };
}

/** Keep only well-formed, known field keys -- a model that hallucinates an
 * unknown key or sends a non-array is treated as "no flags" rather than
 * failing the whole extraction. */
function parseUnsure(raw: unknown): readonly ExtractedFieldKey[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<ExtractedFieldKey>();
  for (const v of raw) {
    const key = str(v) as ExtractedFieldKey;
    if (VALID_FIELD_KEYS.includes(key)) seen.add(key);
  }
  return [...seen];
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function strList(v: unknown, max: number): readonly string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const t = str(item);
    if (t !== "" && !out.includes(t)) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}
