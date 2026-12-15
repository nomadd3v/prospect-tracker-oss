// Metadata-only enrichment backfill.
//
// Refreshes improved curated-import signals (rv_/sos_/abc_/enriched_*) onto
// records ALREADY in the corpus, matched by business name. Unlike the curated
// import (insert-only, skips existing records), this UPDATES existing records —
// but ONLY their enrichment keys, never status/notes/verified or any other
// metadata key. Pure logic; the reducer applies the patches.

import type { DbRecord, RecordMetadata } from "../types/prospect";

/** Metadata keys the backfill may write: the curated-import enrichment signals. */
const ENRICH_PREFIXES = ["rv_", "sos_", "abc_"] as const;
const ENRICH_EXTRA = new Set(["enriched_at", "enrichment_version"]);

function isEnrichmentKey(k: string): boolean {
  return ENRICH_PREFIXES.some((p) => k.startsWith(p)) || ENRICH_EXTRA.has(k);
}

/** Pick only the enrichment keys from a source metadata object. */
function pickEnrichment(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (isEnrichmentKey(k)) out[k] = v;
  }
  return out;
}

/** True if applying `patch` would change at least one value vs `current`. */
function patchChangesAnything(current: RecordMetadata | undefined, patch: Record<string, unknown>): boolean {
  const cur = (current ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (cur[k] !== v) return true;
  }
  return false;
}

/** Did the record have no usable SoS tenure match before, but gains one now? */
function gainsSos(current: RecordMetadata | undefined, patch: Record<string, unknown>): boolean {
  const had = current?.sos_match_confidence;
  const hadSos = had === "HIGH" || had === "MEDIUM";
  const next = patch["sos_match_confidence"];
  const getsSos = next === "HIGH" || next === "MEDIUM";
  return !hadSos && getsSos;
}

/** Did the record have no ABC license type before, but gains one now? */
function gainsAbc(current: RecordMetadata | undefined, patch: Record<string, unknown>): boolean {
  const hadAbc = !!current?.abc_license_type;
  const getsAbc = !!patch["abc_license_type"];
  return !hadAbc && getsAbc;
}

export interface BackfillPatch {
  id: string;
  name: string;
  /** Enrichment-only metadata patch to spread-merge onto the record. */
  patch: Partial<RecordMetadata>;
  gainsSos: boolean;
  gainsAbc: boolean;
}

export interface BackfillPlan {
  /** Records that match an existing one AND have a changed enrichment patch. */
  patches: BackfillPatch[];
  /** Count of file rows whose name matched an existing record. */
  matched: number;
  /** Count of file rows with a name that matched nothing in the corpus. */
  unmatched: number;
  /** Of the patches, how many newly gain SoS tenure / ABC license. */
  newSos: number;
  newAbc: number;
  /** Up to a few sample names for the preview. */
  sampleNames: string[];
}

/**
 * Build the backfill plan from parsed curated rows + the existing corpus.
 * Matches by lowercased business name (same join key as the curated import).
 * Returns only records whose enrichment values actually change.
 */
export function buildMetadataBackfill(
  rows: readonly Record<string, unknown>[],
  existing: readonly DbRecord[],
): BackfillPlan {
  const byName = new Map<string, DbRecord>();
  for (const r of existing) byName.set(r.businessName.toLowerCase(), r);

  const patches: BackfillPatch[] = [];
  let matched = 0;
  let unmatched = 0;
  let newSos = 0;
  let newAbc = 0;

  for (const row of rows) {
    const name = String(row["name"] ?? row["title"] ?? "").trim();
    if (!name) continue;
    const rec = byName.get(name.toLowerCase());
    if (!rec) {
      unmatched++;
      continue;
    }
    matched++;
    const meta = row["metadata"];
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) continue;
    const patch = pickEnrichment(meta as Record<string, unknown>);
    if (Object.keys(patch).length === 0) continue;
    if (!patchChangesAnything(rec.metadata, patch)) continue;

    const gSos = gainsSos(rec.metadata, patch);
    const gAbc = gainsAbc(rec.metadata, patch);
    if (gSos) newSos++;
    if (gAbc) newAbc++;
    patches.push({ id: rec.id, name: rec.businessName, patch: patch as Partial<RecordMetadata>, gainsSos: gSos, gainsAbc: gAbc });
  }

  return {
    patches,
    matched,
    unmatched,
    newSos,
    newAbc,
    sampleNames: patches.slice(0, 5).map((p) => p.name),
  };
}
