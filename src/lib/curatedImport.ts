// Curated enriched-JSON import.
//
// curated-import emits a JSON ARRAY where each record is nested:
//   - top level = the original Outscraper fields (name/title, full_address,
//     city, postal_code, phone, email, site/website, type, rating, reviews,
//     latitude, longitude, ...) exactly as processOutscraperRows reads them;
//   - all enrichment signals nested under a single `metadata` object.
//
// This module only parses + validates the file and surfaces provenance. The
// actual DbRecord mapping, name-dedup, blocklist, and the metadata passthrough
// all live in processOutscraperRows (outscraper.ts) — the safe INSERT-only path.

/** Thrown when a curated JSON file is malformed or has the wrong shape. */
export class CuratedImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CuratedImportError";
  }
}

export interface CuratedParseResult {
  /** Records to hand straight to processOutscraperRows. */
  readonly rows: Record<string, unknown>[];
  /** Records that carry a usable business name (name/title). */
  readonly nameableCount: number;
  /** enrichment_version from the file's metadata, or null if absent. */
  readonly enrichmentVersion: string | null;
}

function hasName(row: Record<string, unknown>): boolean {
  const name = String(row["name"] ?? row["title"] ?? "").trim();
  return name.length > 0;
}

/** First non-empty `metadata.enrichment_version` across the rows, else null. */
function detectVersion(rows: Record<string, unknown>[]): string | null {
  for (const row of rows) {
    const meta = row["metadata"];
    if (meta && typeof meta === "object" && !Array.isArray(meta)) {
      const v = (meta as Record<string, unknown>)["enrichment_version"];
      if (typeof v === "string" && v.trim() !== "") return v;
    }
  }
  return null;
}

/**
 * Parse + validate a curated JSON file's text. Throws CuratedImportError with a
 * user-facing message on any structural problem. Does NOT re-filter by tier —
 * the set is already curated upstream.
 */
export function parseCuratedJson(text: string): CuratedParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CuratedImportError("Not valid JSON — check the file is a .json export.");
  }

  if (!Array.isArray(parsed)) {
    throw new CuratedImportError(
      "Expected a JSON array of records at the top level (the curated export format).",
    );
  }
  if (parsed.length === 0) {
    throw new CuratedImportError("The file contains no records.");
  }

  const rows: Record<string, unknown>[] = [];
  for (const el of parsed) {
    if (el && typeof el === "object" && !Array.isArray(el)) {
      rows.push(el as Record<string, unknown>);
    }
  }
  if (rows.length === 0) {
    throw new CuratedImportError("No record objects found in the array.");
  }

  const nameableCount = rows.filter(hasName).length;
  if (nameableCount === 0) {
    throw new CuratedImportError(
      "No records have a business name (`name`/`title`) — is this an Outscraper-shaped export?",
    );
  }

  return { rows, nameableCount, enrichmentVersion: detectVersion(rows) };
}
