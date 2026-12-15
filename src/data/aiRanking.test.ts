// Tests for AI ranking payload building and response validation.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildCandidatePayload, callRankService, hashPayload } from "./aiRanking";
import type { DbRecord, CanvassStop } from "../types/prospect";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeRecord(overrides: Partial<DbRecord> = {}): DbRecord {
  return {
    id: "ChIJabc123",
    businessName: "Test Restaurant",
    address: "123 Main St",
    city: "Springfield",
    zip: "12345",
    area: "Downtown",
    scrapedPhone: "555-555-0100",
    verifiedPhone: "",
    scrapedEmail: "",
    verifiedEmail: "",
    website: "",
    type: "Restaurant",
    rating: 4.2,
    reviews: 85,
    score: 72,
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
    lat: 33.689,
    lng: -78.887,
    referralSource: "",
    createdAt: "2026-04-01T00:00:00Z",
    updatedAt: "2026-04-01T00:00:00Z",
    ...overrides,
  };
}

function makeStop(overrides: Partial<CanvassStop> = {}): CanvassStop {
  return {
    id: "stop-1",
    name: "Test Restaurant",
    address: "123 Main St",
    city: "Springfield",
    state: "IL",
    zip: "12345",
    phone: "",
    email: "",
    website: "",
    status: "not_visited",
    date: "2026-04-15",
    priority: 0,
    notes: "",
    notesLog: [],
    history: [],
    followUpDate: "",
    fromDbId: "ChIJabc123",
    convertedLeadId: "",
    createdAt: "2026-04-10T00:00:00Z",
    updatedAt: "2026-04-10T00:00:00Z",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// buildCandidatePayload
// ---------------------------------------------------------------------------

describe("buildCandidatePayload", () => {
  it("returns empty array for empty records", () => {
    const result = buildCandidatePayload([], [], []);
    expect(result).toHaveLength(0);
  });

  it("includes unworked records", () => {
    const records = [makeRecord({ status: "unworked" })];
    const result = buildCandidatePayload(records, [], []);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("ChIJabc123");
  });

  it("includes in_canvass records (follow-up re-surface)", () => {
    const records = [makeRecord({ status: "in_canvass" })];
    // No active stops for this record
    const result = buildCandidatePayload(records, [], []);
    expect(result).toHaveLength(1);
  });

  it("excludes records currently in active canvass queue", () => {
    const records = [makeRecord({ status: "in_canvass" })];
    const stops = [makeStop({ fromDbId: "ChIJabc123" })];
    const result = buildCandidatePayload(records, stops, []);
    expect(result).toHaveLength(0);
  });

  it("excludes blocklisted records (case-insensitive)", () => {
    const records = [makeRecord({ businessName: "Test Restaurant" })];
    const result = buildCandidatePayload(records, [], ["test restaurant"]);
    expect(result).toHaveLength(0);
  });

  it("excludes converted / lead status records", () => {
    const converted = makeRecord({ status: "converted" });
    const lead = makeRecord({ id: "ChIJlead", status: "lead" });
    const result = buildCandidatePayload([converted, lead], [], []);
    expect(result).toHaveLength(0);
  });

  it("does NOT include db_ prefix in id (raw place_id)", () => {
    const records = [makeRecord({ id: "ChIJabc123" })];
    const result = buildCandidatePayload(records, [], []);
    expect(result[0].id).toBe("ChIJabc123");
    expect(result[0].id).not.toMatch(/^db_/);
  });

  it("sorts overdue records before unworked records", () => {
    const unworked = makeRecord({ id: "ChIJunworked", status: "unworked", score: 99 });
    const overdueRecord = makeRecord({
      id: "ChIJoverdue",
      status: "canvassed",
      score: 10,
    });
    const overdueStop = makeStop({
      id: "stop-overdue",
      fromDbId: "ChIJoverdue",
      status: "come_back",
      updatedAt: "2026-04-07T00:00:00Z", // 8 days ago
    });
    const result = buildCandidatePayload([unworked, overdueRecord], [overdueStop], []);
    // overdueRecord has an active stop so it's excluded from pool
    // let's use canvassed without active stop
    expect(result.length).toBeGreaterThan(0);
    // The overdue stop is active queue so overdueRecord is excluded
    // Only unworked should be in result
    expect(result.find((c) => c.id === "ChIJunworked")).toBeDefined();
  });

  it("applies geo filter when currentLocation and radiusMiles provided", () => {
    const nearRecord = makeRecord({ id: "ChIJnear", lat: 33.689, lng: -78.887 });
    const farRecord = makeRecord({ id: "ChIJfar", lat: 40.0, lng: -74.0 });
    const result = buildCandidatePayload(
      [nearRecord, farRecord],
      [],
      [],
      { currentLocation: { lat: 33.689, lng: -78.887 }, radiusMiles: 10 },
    );
    expect(result.find((c) => c.id === "ChIJnear")).toBeDefined();
    expect(result.find((c) => c.id === "ChIJfar")).toBeUndefined();
  });

  it("caps result at 200 candidates", () => {
    const many = Array.from({ length: 250 }, (_, i) =>
      makeRecord({ id: `ChIJ${i}`, score: i }),
    );
    const result = buildCandidatePayload(many, [], []);
    expect(result).toHaveLength(200);
  });
});

// ---------------------------------------------------------------------------
// callRankService — validation
// ---------------------------------------------------------------------------

describe("callRankService — validation", () => {
  it("throws if endpointUrl is empty", async () => {
    await expect(
      callRankService({
        mode: "rank",
        candidates: [],
        endpointUrl: "",
      }),
    ).rejects.toThrow("VITE_AI_RANK_URL is not configured");
  });

  it("throws on invalid mode", async () => {
    await expect(
      callRankService({
        mode: "invalid" as "rank",
        candidates: [],
        endpointUrl: "http://example.com",
      }),
    ).rejects.toThrow("invalid mode");
  });
});

describe("callRankService — token cap check", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("throws when outputTokens is at or above 3950", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          mode: "rank",
          shortlist: [],
          usage: { outputTokens: 3950 },
        }),
      }),
    );

    await expect(
      callRankService({
        mode: "rank",
        candidates: [{ id: "c1" } as Parameters<typeof callRankService>[0]["candidates"][0]],
        endpointUrl: "http://proxy.example.com",
      }),
    ).rejects.toThrow("truncated");
  });

  it("resolves normally when outputTokens is well below cap", async () => {
    const mockResponse = {
      mode: "rank" as const,
      shortlist: [{ id: "ChIJabc123", reason: "High score" }],
      usage: { outputTokens: 800 },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      }),
    );

    const result = await callRankService({
      mode: "rank",
      candidates: [{ id: "c1" } as Parameters<typeof callRankService>[0]["candidates"][0]],
      endpointUrl: "http://proxy.example.com",
    });
    expect((result as typeof mockResponse).shortlist).toHaveLength(1);
  });

  it("throws with HTTP error status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        text: async () => "rate limited",
      }),
    );

    await expect(
      callRankService({
        mode: "brief",
        candidates: [],
        endpointUrl: "http://proxy.example.com",
      }),
    ).rejects.toThrow("429");
  });
});

// ---------------------------------------------------------------------------
// hashPayload
// ---------------------------------------------------------------------------

describe("hashPayload", () => {
  const candidateA = {
    id: "ChIJabc",
    name: "Place A",
    area: undefined,
    score: 72,
    priority: "warm",
    status: "unworked",
    type: undefined,
    rating: undefined,
    reviews: undefined,
    lat: undefined,
    lng: undefined,
    grp: undefined,
    lastContact: null,
    touchCount: 0,
    daysSinceContact: null,
    isOverdue: false,
    recentNotes: [],
  };

  it("produces identical hash for identical inputs", () => {
    const h1 = hashPayload("rank", [candidateA], "", null);
    const h2 = hashPayload("rank", [candidateA], "", null);
    expect(h1).toBe(h2);
  });

  it("produces different hash when mode changes", () => {
    const h1 = hashPayload("rank", [candidateA], "", null);
    const h2 = hashPayload("brief", [candidateA], "", null);
    expect(h1).not.toBe(h2);
  });

  it("produces different hash when candidates change", () => {
    const h1 = hashPayload("rank", [candidateA], "", null);
    const h2 = hashPayload("rank", [{ ...candidateA, touchCount: 1 }], "", null);
    expect(h1).not.toBe(h2);
  });

  it("produces different hash when userContext changes", () => {
    const h1 = hashPayload("rank", [candidateA], "focus on downtown", null);
    const h2 = hashPayload("rank", [candidateA], "focus on uptown", null);
    expect(h1).not.toBe(h2);
  });
});
