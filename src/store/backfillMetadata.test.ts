// Tests for the metadata backfill reducer action.
import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/supabase", () => ({ isSupabaseEnabled: () => false, db: {} }));
vi.mock("../lib/storage", () => ({ loadFromStorage: () => [], saveToStorage: () => {} }));
vi.mock("../lib/clustering", () => ({ haversine: () => 999 }));

import { reducer } from "./ProspectStore";
import type { DbRecord } from "../types/prospect";

function makeRecord(over?: Partial<DbRecord>): DbRecord {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    id: "rec-1", businessName: "Sunrise Cantina",
    address: "", city: "Riverton", zip: "", area: "Metro Area",
    scrapedPhone: "", verifiedPhone: "555-VERIFIED", scrapedEmail: "", verifiedEmail: "",
    website: "", type: "", rating: 4.4, reviews: 600, score: 50, priority: "cold",
    status: "in_canvass", dayAssigned: "", scrapedContactName: "", verifiedContactName: "Real Person",
    scrapedContactTitle: "", verifiedContactTitle: "", notes: "field note — keep", menuLink: "",
    cooldownDate: "", droppedCount: 0, tags: [], lat: 0, lng: 0, currentPOS: "",
    contractExpiresDate: "", referralSource: "", createdAt: now, updatedAt: now,
    metadata: { rv_revenue_tier: "MID", grp: "ai-seed", rankBand: "warm", rankScore: 72 },
    ...over,
  } as DbRecord;
}

function baseState(records: DbRecord[]) {
  return { leads: [], canvassStops: [], dbRecords: records, dayLogs: [], blocklist: [], lists: [], activeListId: null, followUps: [], dirtyDbIds: new Set<string>(), evictedDbIds: new Set<string>() };
}

describe("BACKFILL_METADATA reducer", () => {
  it("merges the patch but preserves other metadata (grp, rank*)", () => {
    const next = reducer(baseState([makeRecord()]), {
      type: "BACKFILL_METADATA",
      patches: [{ id: "rec-1", patch: { rv_revenue_tier: "HIGH", sos_tenure_years: 12, sos_match_confidence: "HIGH" } }],
    });
    const m = next.dbRecords[0]!.metadata!;
    expect(m.rv_revenue_tier).toBe("HIGH"); // patched
    expect(m.sos_tenure_years).toBe(12); // new
    expect(m.grp).toBe("ai-seed"); // preserved
    expect(m.rankBand).toBe("warm"); // hybrid channel preserved
    expect(m.rankScore).toBe(72);
  });

  it("NEVER touches top-level fields (status/notes/verified/score/priority)", () => {
    const next = reducer(baseState([makeRecord()]), {
      type: "BACKFILL_METADATA",
      patches: [{ id: "rec-1", patch: { rv_revenue_tier: "HIGH" } }],
    });
    const r = next.dbRecords[0]!;
    expect(r.status).toBe("in_canvass");
    expect(r.notes).toBe("field note — keep");
    expect(r.verifiedPhone).toBe("555-VERIFIED");
    expect(r.verifiedContactName).toBe("Real Person");
    expect(r.score).toBe(50);
    expect(r.priority).toBe("cold");
  });

  it("only updates records named in the patches", () => {
    const a = makeRecord({ id: "a" });
    const b = makeRecord({ id: "b", metadata: { rv_revenue_tier: "MID" } });
    const next = reducer(baseState([a, b]), {
      type: "BACKFILL_METADATA",
      patches: [{ id: "a", patch: { rv_revenue_tier: "HIGH" } }],
    });
    expect(next.dbRecords.find((r) => r.id === "a")!.metadata!.rv_revenue_tier).toBe("HIGH");
    expect(next.dbRecords.find((r) => r.id === "b")!.metadata!.rv_revenue_tier).toBe("MID");
  });
});
