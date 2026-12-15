// Unit tests for metadataBackfill.
import { describe, it, expect } from "vitest";
import { buildMetadataBackfill } from "./metadataBackfill";
import type { DbRecord } from "../types/prospect";

function rec(over: Partial<DbRecord> & { id: string; businessName: string }): DbRecord {
  return {
    address: "", city: "", zip: "", area: "", scrapedPhone: "", verifiedPhone: "",
    scrapedEmail: "", verifiedEmail: "", website: "", type: "", rating: 0, reviews: 0,
    score: 50, priority: "warm", status: "unworked", dayAssigned: "",
    scrapedContactName: "", verifiedContactName: "", scrapedContactTitle: "", verifiedContactTitle: "",
    notes: "", menuLink: "", cooldownDate: "", droppedCount: 0, tags: [], lat: 0, lng: 0,
    currentPOS: "", contractExpiresDate: "", referralSource: "",
    createdAt: "", updatedAt: "", ...over,
  } as DbRecord;
}

const existing: DbRecord[] = [
  rec({ id: "1", businessName: "Sunrise Cantina", metadata: { rv_revenue_tier: "MID", grp: "ai-seed", rankBand: "warm", sos_match_confidence: "NONE" } }),
  rec({ id: "2", businessName: "Maple Griddle", metadata: { rv_revenue_tier: "HIGH" } }),
];

describe("buildMetadataBackfill", () => {
  it("patches only enrichment keys, preserves grp + rank*", () => {
    const rows = [{ name: "Sunrise Cantina", metadata: { rv_revenue_tier: "HIGH", sos_tenure_years: 12, sos_match_confidence: "HIGH", grp: "SHOULD_NOT_LEAK", fb: "x" } }];
    const plan = buildMetadataBackfill(rows, existing);
    expect(plan.patches).toHaveLength(1);
    const patch = plan.patches[0]!.patch as Record<string, unknown>;
    // enrichment keys present
    expect(patch.rv_revenue_tier).toBe("HIGH");
    expect(patch.sos_tenure_years).toBe(12);
    // non-enrichment keys excluded (grp/fb never backfilled)
    expect(patch.grp).toBeUndefined();
    expect(patch.fb).toBeUndefined();
  });

  it("counts gainsSos / gainsAbc correctly", () => {
    const rows = [{ name: "Sunrise Cantina", metadata: { sos_match_confidence: "HIGH", sos_tenure_years: 9, abc_license_type: "On-Premises Beer & Wine" } }];
    const plan = buildMetadataBackfill(rows, existing);
    expect(plan.newSos).toBe(1); // was NONE → HIGH
    expect(plan.newAbc).toBe(1); // had no license → gains one
  });

  it("excludes no-op rows (no enrichment value changes)", () => {
    const rows = [{ name: "Maple Griddle", metadata: { rv_revenue_tier: "HIGH" } }]; // already HIGH
    const plan = buildMetadataBackfill(rows, existing);
    expect(plan.matched).toBe(1);
    expect(plan.patches).toHaveLength(0);
  });

  it("reports unmatched rows (name not in corpus)", () => {
    const rows = [{ name: "Brand New Diner", metadata: { rv_revenue_tier: "HIGH" } }];
    const plan = buildMetadataBackfill(rows, existing);
    expect(plan.unmatched).toBe(1);
    expect(plan.matched).toBe(0);
    expect(plan.patches).toHaveLength(0);
  });

  it("does not re-count an already-confident SoS as a gain", () => {
    const withSos = [rec({ id: "3", businessName: "Crave", metadata: { sos_match_confidence: "HIGH", sos_tenure_years: 5 } })];
    const rows = [{ name: "Crave", metadata: { sos_match_confidence: "HIGH", sos_tenure_years: 6 } }]; // tenure changed, but already had SoS
    const plan = buildMetadataBackfill(rows, withSos);
    expect(plan.patches).toHaveLength(1); // tenure changed → still a patch
    expect(plan.newSos).toBe(0); // not a NEW gain
  });

  it("matches by lowercased name, ignores nameless rows", () => {
    const rows = [{ name: "SUNRISE CANTINA", metadata: { rv_revenue_tier: "HIGH" } }, { metadata: { rv_revenue_tier: "LOW" } }];
    const plan = buildMetadataBackfill(rows, existing);
    expect(plan.patches.map((p) => p.id)).toEqual(["1"]);
  });
});
