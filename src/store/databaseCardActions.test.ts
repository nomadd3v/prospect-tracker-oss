/**
 * Tests for BULK_SET_GROUP and REASSIGN_AREAS_FROM_ADDRESS reducer actions.
 */

import { describe, it, expect } from "vitest";
import type { DbRecord } from "../types/prospect";

// ---------------------------------------------------------------------------
// Minimal DbRecord factory for tests
// ---------------------------------------------------------------------------

function makeRecord(overrides: Partial<DbRecord> = {}): DbRecord {
  return {
    id: "rec_test",
    businessName: "Test Restaurant",
    address: "123 Main St, Austin, TX 78701",
    city: "Austin",
    zip: "78701",
    area: "Old Area",
    scrapedPhone: "555-1234",
    verifiedPhone: "",
    scrapedEmail: "",
    verifiedEmail: "",
    website: "",
    type: "Restaurant",
    rating: 4.0,
    reviews: 100,
    score: 70,
    priority: "warm",
    status: "unworked",
    dayAssigned: "",
    scrapedContactName: "",
    verifiedContactName: "",
    scrapedContactTitle: "",
    verifiedContactTitle: "",
    notes: "",
    menuLink: "",
    cooldownDate: "",
    droppedCount: 0,
    tags: [],
    lat: 30.27,
    lng: -97.74,
    metadata: {},
    referralSource: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Inline reducer logic (mirrors ProspectStore)
// ---------------------------------------------------------------------------

function bulkSetGroupReducer(records: DbRecord[], ids: string[], group: string): DbRecord[] {
  return records.map((r) =>
    ids.includes(r.id)
      ? { ...r, metadata: { ...r.metadata, grp: group || undefined } }
      : r
  );
}

function reassignAreasReducer(records: DbRecord[]): DbRecord[] {
  const updates: { id: string; area: string }[] = [];
  for (const r of records) {
    let city = r.city || "";
    let st = "";
    if (!city) {
      const m = (r.address || "").match(/,\s*([^,]+),\s*([A-Z]{2})\s+\d/);
      if (m) { city = m[1].trim(); st = m[2]; }
    }
    if (!city) continue;
    if (!st) {
      const m2 = (r.address || "").match(/,\s*([A-Z]{2})\s+\d/);
      if (m2) st = m2[1];
    }
    const area = st ? `${city}, ${st}` : city;
    if (r.area !== area) updates.push({ id: r.id, area });
  }
  const areaMap = new Map(updates.map((u) => [u.id, u.area]));
  return records.map((r) => {
    const newArea = areaMap.get(r.id);
    return newArea ? { ...r, area: newArea } : r;
  });
}

// ---------------------------------------------------------------------------
// Tests: BULK_SET_GROUP
// ---------------------------------------------------------------------------

describe("BULK_SET_GROUP", () => {
  it("sets group on selected records", () => {
    const records = [
      makeRecord({ id: "a" }),
      makeRecord({ id: "b" }),
      makeRecord({ id: "c" }),
    ];
    const result = bulkSetGroupReducer(records, ["a", "c"], "ai-seed");
    expect(result[0].metadata?.grp).toBe("ai-seed");
    expect(result[1].metadata?.grp).toBeUndefined();
    expect(result[2].metadata?.grp).toBe("ai-seed");
  });

  it("clears group when group is empty string", () => {
    const records = [makeRecord({ id: "a", metadata: { grp: "old-group" } })];
    const result = bulkSetGroupReducer(records, ["a"], "");
    expect(result[0].metadata?.grp).toBeUndefined();
  });

  it("preserves other metadata fields when setting group", () => {
    const records = [makeRecord({ id: "a", metadata: { fb: "fb.com/test", grp: "old" } })];
    const result = bulkSetGroupReducer(records, ["a"], "new-group");
    expect(result[0].metadata?.grp).toBe("new-group");
    expect(result[0].metadata?.fb).toBe("fb.com/test");
  });

  it("does not modify records not in ids list", () => {
    const records = [makeRecord({ id: "a" }), makeRecord({ id: "b" })];
    const result = bulkSetGroupReducer(records, ["a"], "grp1");
    expect(result[1].metadata?.grp).toBeUndefined();
    expect(result[1].id).toBe("b");
  });
});

// ---------------------------------------------------------------------------
// Tests: REASSIGN_AREAS_FROM_ADDRESS
// ---------------------------------------------------------------------------

describe("REASSIGN_AREAS_FROM_ADDRESS", () => {
  it("builds area from city + state parsed from address", () => {
    const records = [makeRecord({ id: "a", city: "", address: "123 Main St, Austin, TX 78701" })];
    const result = reassignAreasReducer(records);
    expect(result[0].area).toBe("Austin, TX");
  });

  it("uses existing city field when present", () => {
    const records = [makeRecord({ id: "a", city: "Austin", address: "123 Main St, Austin, TX 78701" })];
    const result = reassignAreasReducer(records);
    expect(result[0].area).toBe("Austin, TX");
  });

  it("skips records with no city in address or city field", () => {
    const records = [makeRecord({ id: "a", city: "", address: "No parseable address here" })];
    const result = reassignAreasReducer(records);
    expect(result[0].area).toBe("Old Area"); // unchanged
  });

  it("does not update records whose area already matches", () => {
    const records = [makeRecord({ id: "a", city: "Austin", address: "123 Main, Austin, TX 78701", area: "Austin, TX" })];
    const result = reassignAreasReducer(records);
    expect(result[0].area).toBe("Austin, TX");
  });
});
