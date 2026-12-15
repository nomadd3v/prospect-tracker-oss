import { describe, it, expect, vi } from "vitest";

// Module-level mocks must precede the reducer import (mirrors the other store tests).
vi.mock("../lib/supabase", () => ({ isSupabaseEnabled: () => false, db: {} }));
vi.mock("../lib/storage", () => ({ loadFromStorage: () => [], saveToStorage: () => {} }));
vi.mock("../lib/clustering", () => ({ haversine: () => 999 }));

import { reducer } from "./ProspectStore";
import type { DbRecord } from "../types/prospect";

function makeRecord(overrides?: Partial<DbRecord>): DbRecord {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    id: "rec-1",
    businessName: "Sunrise Cantina",
    address: "", city: "Riverton", zip: "", area: "Metro Area",
    scrapedPhone: "", verifiedPhone: "", scrapedEmail: "", verifiedEmail: "",
    website: "", type: "", rating: 4.4, reviews: 600,
    score: 50, priority: "cold", status: "unworked", dayAssigned: "",
    scrapedContactName: "", verifiedContactName: "", scrapedContactTitle: "", verifiedContactTitle: "",
    notes: "field note — do not clobber", menuLink: "", cooldownDate: "", droppedCount: 0,
    tags: [], lat: 0, lng: 0, referralSource: "",
    createdAt: now, updatedAt: now,
    ...overrides,
  };
}

function baseState(records: DbRecord[]) {
  return {
    leads: [], canvassStops: [], dbRecords: records, dayLogs: [],
    blocklist: [], lists: [], activeListId: null, followUps: [],
    dirtyDbIds: new Set<string>(), evictedDbIds: new Set<string>(),
  };
}

describe("APPLY_RERANK reducer", () => {
  it("writes only metadata.rank* and preserves rv_/sos_/abc_ signals", () => {
    const rec = makeRecord({
      metadata: { rv_revenue_tier: "HIGH", rv_total_reviews: 600, sos_entity_name: "HAB LLC" },
    });
    const next = reducer(baseState([rec]), {
      type: "APPLY_RERANK",
      ranks: [{ id: "rec-1", rankScore: 88, rankBand: "hot", rankVersion: "hybrid-v1" }],
    });
    const out = next.dbRecords[0]!;

    // rank* written
    expect(out.metadata?.rankScore).toBe(88);
    expect(out.metadata?.rankBand).toBe("hot");
    expect(out.metadata?.rankVersion).toBe("hybrid-v1");
    // other metadata signals preserved (the spread invariant)
    expect(out.metadata?.rv_revenue_tier).toBe("HIGH");
    expect(out.metadata?.rv_total_reviews).toBe(600);
    expect(out.metadata?.sos_entity_name).toBe("HAB LLC");
  });

  it("never touches the legacy channel (score/priority/status/notes)", () => {
    const rec = makeRecord({ metadata: { rv_revenue_tier: "HIGH" } });
    const next = reducer(baseState([rec]), {
      type: "APPLY_RERANK",
      ranks: [{ id: "rec-1", rankScore: 88, rankBand: "hot", rankVersion: "hybrid-v1" }],
    });
    const out = next.dbRecords[0]!;
    expect(out.score).toBe(50);
    expect(out.priority).toBe("cold");
    expect(out.status).toBe("unworked");
    expect(out.notes).toBe("field note — do not clobber");
  });

  it("only updates records named in the ranks payload", () => {
    const a = makeRecord({ id: "a", metadata: { rv_revenue_tier: "HIGH" } });
    const b = makeRecord({ id: "b", metadata: { rv_revenue_tier: "MID" } });
    const next = reducer(baseState([a, b]), {
      type: "APPLY_RERANK",
      ranks: [{ id: "a", rankScore: 90, rankBand: "hot", rankVersion: "hybrid-v1" }],
    });
    expect(next.dbRecords.find((r) => r.id === "a")?.metadata?.rankBand).toBe("hot");
    expect(next.dbRecords.find((r) => r.id === "b")?.metadata?.rankBand).toBeUndefined();
  });

  it("is idempotent — re-applying the same ranks yields the same result", () => {
    const rec = makeRecord({ metadata: { rv_revenue_tier: "HIGH" } });
    const ranks = [{ id: "rec-1", rankScore: 88, rankBand: "hot" as const, rankVersion: "hybrid-v1" }];
    const once = reducer(baseState([rec]), { type: "APPLY_RERANK", ranks });
    const twice = reducer(once, { type: "APPLY_RERANK", ranks });
    expect(twice.dbRecords[0]!.metadata).toEqual(once.dbRecords[0]!.metadata);
  });
});
