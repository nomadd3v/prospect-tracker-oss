// Unit tests for supabase helpers.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import type {
  ProspectLead,
  CanvassStop,
  DbRecord,
  DayLog,
  Rep,
  AccountFollowUp,
} from "../types/prospect";

// ---------------------------------------------------------------------------
// Mock the Supabase client (same approach as supabase.dedupeById.test.ts)
// plus a controllable `.from().upsert()` chain so the write-helper
// enqueue-on-failure contract is exercisable, and a mocked offlineQueue so
// we can assert what gets queued without touching real localStorage.
// ---------------------------------------------------------------------------

const { mockUpsert, mockFrom, mockClient, mockEnqueue } = vi.hoisted(() => {
  const mockUpsert = vi.fn();
  const mockFrom = vi.fn(() => ({ upsert: mockUpsert }));
  const mockClient = { from: mockFrom };
  const mockEnqueue = vi.fn();
  return { mockUpsert, mockFrom, mockClient, mockEnqueue };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => mockClient),
}));

vi.mock("./offlineQueue", () => ({ enqueue: mockEnqueue }));

import {
  getSupabase,
  isSupabaseEnabled,
  leadToRow,
  rowToLead,
  canvassToRow,
  rowToCanvass,
  dbRecordToRow,
  rowToDbRecord,
  rowToListRow,
  repToRow,
  rowToRep,
  followUpToRow,
  rowToFollowUp,
  rowToAiNote,
  dayLogToRow,
  rowToDayLog,
  db,
  type ListDbRow,
  type AiNoteDbRow,
} from "./supabase";

// ---------------------------------------------------------------------------
// isSupabaseEnabled gating
// ---------------------------------------------------------------------------

describe("isSupabaseEnabled", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is false when the env vars are unset", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    expect(isSupabaseEnabled()).toBe(false);
  });

  it("is true when both URL and anon key are set", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
    expect(isSupabaseEnabled()).toBe(true);
  });

  it("is false when only one of the two env vars is set", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    expect(isSupabaseEnabled()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Row mapper round-trip fidelity — DB row (snake_case) <-> app type (camelCase)
// ---------------------------------------------------------------------------

function makeLead(overrides: Partial<ProspectLead> = {}): ProspectLead {
  return {
    id: "lead-1",
    name: "Test Diner",
    contact: "Jane Owner",
    phone: "555-1234",
    email: "jane@test.com",
    address: "123 Main St",
    city: "Anytown",
    state: "IL",
    zip: "29401",
    type: "Restaurant",
    value: 5000,
    monthlyRecurring: 150,
    source: "canvass",
    priority: "hot",
    stage: "new",
    notes: "some notes",
    website: "https://testdiner.com",
    menuLink: "https://testdiner.com/menu",
    owner: "rep-1",
    followUpDate: "2026-08-20",
    lastContact: "2026-08-15",
    lostReason: "",
    referredBy: "",
    tags: ["tag1", "tag2"],
    activities: [],
    followUps: [],
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-15T00:00:00.000Z",
    ...overrides,
  };
}

describe("lead row mapper round trip", () => {
  it("survives leadToRow -> rowToLead unchanged", () => {
    const lead = makeLead();
    expect(rowToLead(leadToRow(lead))).toEqual(lead);
  });

  it("converts snake_case DB fields to camelCase app fields", () => {
    const row = leadToRow(makeLead());
    expect(row.monthly_recurring).toBe(150);
    expect(row.follow_up_date).toBe("2026-08-20");
  });

  it("defaults tags/activities/followUps to [] when the row has them null/undefined", () => {
    const row = leadToRow(makeLead());
    // Simulate a row fetched from a schema-relaxed / legacy write where
    // these array columns came back null.
    const lead = rowToLead({ ...row, tags: null as unknown as string[], activities: null as unknown as ProspectLead["activities"], follow_ups: null as unknown as ProspectLead["followUps"] });
    expect(lead.tags).toEqual([]);
    expect(lead.activities).toEqual([]);
    expect(lead.followUps).toEqual([]);
  });
});

function makeCanvassStop(overrides: Partial<CanvassStop> = {}): CanvassStop {
  return {
    id: "stop-1",
    name: "Test Cafe",
    address: "456 Oak Ave",
    city: "Anytown",
    state: "IL",
    zip: "29401",
    phone: "555-5678",
    email: "cafe@test.com",
    website: "https://testcafe.com",
    decisionMaker: "",
    placeId: "",
    status: "not_visited",
    date: "2026-08-18",
    priority: 1,
    notes: "notes here",
    notesLog: [],
    history: [{ status: "not_visited", timestamp: "2026-08-18T00:00:00.000Z" }],
    followUpDate: "",
    fromDbId: "db-1",
    convertedLeadId: "",
    lat: 34.5,
    lng: -80.1,
    createdAt: "2026-08-18T00:00:00.000Z",
    updatedAt: "2026-08-18T00:00:00.000Z",
    ...overrides,
  };
}

describe("canvass row mapper round trip", () => {
  it("survives canvassToRow -> rowToCanvass unchanged", () => {
    const stop = makeCanvassStop();
    expect(rowToCanvass(canvassToRow(stop))).toEqual(stop);
  });

  it("defaults lat/lng to undefined (not null) coming back through rowToCanvass when the row has them null", () => {
    const row = canvassToRow(makeCanvassStop({ lat: undefined, lng: undefined }));
    expect(row.lat).toBeNull();
    expect(row.lng).toBeNull();
    const stop = rowToCanvass(row);
    expect(stop.lat).toBeUndefined();
    expect(stop.lng).toBeUndefined();
  });

});

function makeDbRecord(overrides: Partial<DbRecord> = {}): DbRecord {
  return {
    id: "rec-1",
    businessName: "Test Business",
    address: "789 Pine Rd",
    city: "Anytown",
    zip: "29401",
    area: "downtown",
    scrapedPhone: "555-0001",
    verifiedPhone: "",
    scrapedEmail: "biz@test.com",
    verifiedEmail: "",
    website: "https://testbiz.com",
    type: "Restaurant",
    rating: 4.5,
    reviews: 120,
    score: 80,
    priority: "hot",
    status: "unworked",
    dayAssigned: "Mon",
    scrapedContactName: "",
    verifiedContactName: "",
    scrapedContactTitle: "",
    verifiedContactTitle: "",
    notes: "",
    menuLink: "",
    cooldownDate: "",
    droppedCount: 0,
    tags: ["seed"],
    lat: 34.1,
    lng: -80.5,
    metadata: { grp: "ai-seed", fb: "https://facebook.com/testbiz", isChain: false },
    listIds: ["list-1"],
    inactive: false,
    aiScore: 72,
    aiRationale: "good fit",
    aiTier: "tier1",
    referralSource: "google",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-15T00:00:00.000Z",
    ...overrides,
  };
}

describe("db_records row mapper round trip", () => {
  it("survives dbRecordToRow -> rowToDbRecord unchanged, including metadata JSONB passthrough", () => {
    const record = makeDbRecord();
    const roundTripped = rowToDbRecord(dbRecordToRow(record));
    expect(roundTripped).toEqual(record);
    // Explicitly assert metadata survives as a nested object, not stringified.
    expect(roundTripped.metadata).toEqual({ grp: "ai-seed", fb: "https://facebook.com/testbiz", isChain: false });
  });

  it("defaults optional enrichment fields (aiScore/aiRationale/aiTier) to undefined when the row has them null", () => {
    const row = dbRecordToRow(makeDbRecord({ aiScore: undefined, aiRationale: undefined, aiTier: undefined }));
    expect(row.ai_score).toBeNull();
    expect(row.ai_rationale).toBeNull();
    expect(row.ai_tier).toBeNull();
    const record = rowToDbRecord(row);
    expect(record.aiScore).toBeUndefined();
    expect(record.aiRationale).toBeUndefined();
    expect(record.aiTier).toBeUndefined();
  });

  it("coerces rating/lat/lng through Number() on the read path (characterization)", () => {
    // PostgREST can return numeric columns as strings over the wire; rowToDbRecord
    // defensively wraps them in Number(). Pin that behavior explicitly.
    const row = dbRecordToRow(makeDbRecord());
    const rowWithStrings = { ...row, rating: "4.5" as unknown as number, lat: "34.1" as unknown as number, lng: "-80.5" as unknown as number };
    const record = rowToDbRecord(rowWithStrings);
    expect(record.rating).toBe(4.5);
    expect(record.lat).toBe(34.1);
    expect(record.lng).toBe(-80.5);
  });

  it("clones listIds (does not share array reference) on the write path", () => {
    const listIds = ["a", "b"];
    const record = makeDbRecord({ listIds });
    const row = dbRecordToRow(record);
    expect(row.list_ids).toEqual(listIds);
    expect(row.list_ids).not.toBe(listIds); // spread copy, not the same array
  });
});

describe("misc row mappers", () => {
  it("rowToListRow maps snake_case timestamps to camelCase", () => {
    const row: ListDbRow = { id: "list-1", name: "My List", created_at: "2026-08-01T00:00:00.000Z", updated_at: "2026-08-02T00:00:00.000Z" };
    expect(rowToListRow(row)).toEqual({
      id: "list-1",
      name: "My List",
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-02T00:00:00.000Z",
    });
  });

  it("rep round trips id/name/initials (repToRow stamps a fresh created_at, not tested for equality)", () => {
    const rep: Rep = { id: "rep-1", name: "Alex", initials: "AN", role: "rep" };
    const row = repToRow(rep);
    expect(row.id).toBe("rep-1");
    expect(row.name).toBe("Alex");
    expect(row.initials).toBe("AN");
    expect(rowToRep(row)).toEqual(rep);
  });

  it("rowToAiNote maps record_id/record_name and defaults webSearches to [] when null", () => {
    const row: AiNoteDbRow = {
      id: "note-1",
      record_id: "rec-1",
      record_name: "Test Business",
      question: "what pos?",
      note: "uses Square",
      session_id: "sess-1",
      web_searches: null,
      created_at: "2026-08-01T00:00:00.000Z",
    };
    expect(rowToAiNote(row)).toEqual({
      id: "note-1",
      recordId: "rec-1",
      recordName: "Test Business",
      question: "what pos?",
      note: "uses Square",
      sessionId: "sess-1",
      webSearches: [],
      createdAt: "2026-08-01T00:00:00.000Z",
    });
  });

  it("day log round trips through dayLogToRow -> rowToDayLog", () => {
    const log: DayLog = {
      id: "log-1",
      date: "2026-08-18",
      stopsVisited: 12,
      conversions: 2,
      noAnswers: 3,
      notInterested: 4,
      comeBack: 3,
      notes: "good day",
      createdAt: "2026-08-18T00:00:00.000Z",
    };
    expect(rowToDayLog(dayLogToRow(log))).toEqual(log);
  });
});

describe("follow-up row mapper round trip", () => {
  it("survives followUpToRow -> rowToFollowUp unchanged", () => {
    const fu: AccountFollowUp = {
      id: "fu-1",
      dbRecordId: "rec-1",
      leadId: "lead-1",
      canvassStopId: undefined,
      type: "call",
      date: "2026-08-20",
      note: "call back",
      completed: false,
      completedAt: undefined,
      agingWarnedAt: undefined,
      createdAt: "2026-08-18T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
    };
    expect(rowToFollowUp(followUpToRow(fu))).toEqual(fu);
  });

  it("defaults optional FKs to null on write, then back to undefined on read", () => {
    const fu: AccountFollowUp = {
      id: "fu-2",
      dbRecordId: "rec-2",
      type: "text",
      date: "2026-08-21",
      note: "",
      completed: true,
      createdAt: "2026-08-18T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
    };
    const row = followUpToRow(fu);
    expect(row.lead_id).toBeNull();
    expect(row.canvass_stop_id).toBeNull();
    expect(row.completed_at).toBeNull();
    expect(row.aging_warned_at).toBeNull();
    const roundTripped = rowToFollowUp(row);
    expect(roundTripped.leadId).toBeUndefined();
    expect(roundTripped.canvassStopId).toBeUndefined();
    expect(roundTripped.completedAt).toBeUndefined();
    expect(roundTripped.agingWarnedAt).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Write-helper offline enqueue (no Supabase client configured). Must run
// BEFORE the client is primed below — getSupabase() caches its result in
// module-level state after the first successful createClient() call, and
// there's no way to un-cache it within a single test file/module instance
// (same constraint documented in supabase.delete.test.ts).
// ---------------------------------------------------------------------------

describe("write helpers — no Supabase client configured (offline)", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    mockEnqueue.mockReset();
    mockFrom.mockClear();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("db.leads.upsertOne (generic upsertRows) now enqueues when there is no client, instead of silently dropping the write", async () => {
    // Previously upsertRows's offline branch was just `if (!client) return;`
    // — no enqueue call, unlike db.blocklist.upsert/db.lists.upsert (which
    // always enqueued offline). Fixed to match: every table routed through
    // the shared upsertRows/deleteRows helpers now enqueues uniformly.
    const lead = makeLead();

    await db.leads.upsertOne(lead);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).toHaveBeenCalledWith("leads", "upsert", [leadToRow(lead)]);
  });

  it("db.leads.upsert (bulk) dedupes by id before enqueueing offline", async () => {
    const leadA = makeLead({ id: "dup-id", name: "First" });
    const leadB = makeLead({ id: "dup-id", name: "Second" });

    await db.leads.upsert([leadA, leadB]);

    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    const [, , enqueuedRows] = mockEnqueue.mock.calls[0];
    expect(enqueuedRows).toHaveLength(1);
    expect((enqueuedRows as ReturnType<typeof leadToRow>[])[0].name).toBe("Second");
  });

  it("db.dbRecords.upsertOne enqueues offline the same way (multi-table sanity check)", async () => {
    const record = makeDbRecord();

    await db.dbRecords.upsertOne(record);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockEnqueue).toHaveBeenCalledWith("db_records", "upsert", [dbRecordToRow(record)]);
  });
});

// ---------------------------------------------------------------------------
// Write-helper enqueue-on-failure contract (db.leads.upsertOne -> upsertRows)
// ---------------------------------------------------------------------------

describe("write helpers — enqueue-on-failure contract", () => {
  beforeAll(() => {
    // Prime the module's singleton Supabase client with our mock — getSupabase()
    // only calls createClient() once (result is cached in module state), so
    // env vars must be present for this first call.
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
    getSupabase();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    mockUpsert.mockReset();
    mockEnqueue.mockReset();
    mockFrom.mockClear();
  });

  it("enqueues the row for offline retry when the upsert call returns an error", async () => {
    mockUpsert.mockResolvedValueOnce({ error: { message: "network unreachable" } });
    const lead = makeLead();

    await db.leads.upsertOne(lead);

    expect(mockFrom).toHaveBeenCalledWith("leads");
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).toHaveBeenCalledWith("leads", "upsert", [leadToRow(lead)]);
  });

  it("does not enqueue when the upsert succeeds", async () => {
    mockUpsert.mockResolvedValueOnce({ error: null });

    await db.leads.upsertOne(makeLead());

    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("dedupes rows by id before enqueueing on failure (upsertRows -> dedupeById)", async () => {
    mockUpsert.mockResolvedValueOnce({ error: { message: "boom" } });
    const leadA = makeLead({ id: "dup-id", name: "First" });
    const leadB = makeLead({ id: "dup-id", name: "Second" });

    await db.leads.upsert([leadA, leadB]);

    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    const [, , enqueuedRows] = mockEnqueue.mock.calls[0];
    expect(enqueuedRows).toHaveLength(1);
    expect((enqueuedRows as ReturnType<typeof leadToRow>[])[0].name).toBe("Second"); // last occurrence wins
  });

  it("enqueues db_records rows the same way (multi-table sanity check)", async () => {
    mockUpsert.mockResolvedValueOnce({ error: { message: "boom" } });
    const record = makeDbRecord();

    await db.dbRecords.upsertOne(record);

    expect(mockFrom).toHaveBeenCalledWith("db_records");
    expect(mockEnqueue).toHaveBeenCalledWith("db_records", "upsert", [dbRecordToRow(record)]);
  });
});
