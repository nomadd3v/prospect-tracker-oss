// Unit tests for supabase realtime.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// Characterization tests for subscribeToTable (realtime fan-out) and the
// onSyncError/onSyncOk listener wiring in src/lib/supabase.ts. Same
// client-mock approach as the other supabase.*.test.ts files, extended with
// a `.channel().on().subscribe()` chain.
// ---------------------------------------------------------------------------

const { mockOn, mockSubscribe, mockChannel, mockClient } = vi.hoisted(() => {
  const mockSubscribe = vi.fn(() => "subscribed-channel");
  const mockOn = vi.fn();
  const mockChannel = vi.fn();
  return { mockOn, mockSubscribe, mockChannel, mockClient: { channel: mockChannel, from: vi.fn() } };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => mockClient),
}));

vi.mock("./offlineQueue", () => ({ enqueue: vi.fn() }));

import { getSupabase, subscribeToTable, onSyncError, onSyncOk, db } from "./supabase";

describe("subscribeToTable — no client configured", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("returns null and never touches the client when Supabase isn't configured", () => {
    const cb = vi.fn();
    const result = subscribeToTable("leads", cb);
    expect(result).toBeNull();
    expect(mockChannel).not.toHaveBeenCalled();
  });
});

describe("subscribeToTable — client configured", () => {
  beforeAll(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
    getSupabase();
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    mockOn.mockReset();
    mockSubscribe.mockClear();
    mockChannel.mockReset();
    // Rebuild the chainable channel object fresh each test so we can inspect
    // the handler passed to .on() per test.
    mockChannel.mockImplementation(() => ({ on: mockOn.mockReturnValue({ subscribe: mockSubscribe }) }));
  });

  it("subscribes to `realtime_<table>` with a postgres_changes filter scoped to the bb_prospect schema and given table", () => {
    const cb = vi.fn();
    const result = subscribeToTable("leads", cb);

    expect(mockChannel).toHaveBeenCalledWith("realtime_leads");
    expect(mockOn).toHaveBeenCalledWith(
      "postgres_changes",
      { event: "*", schema: "bb_prospect", table: "leads" },
      expect.any(Function),
    );
    expect(mockSubscribe).toHaveBeenCalledTimes(1);
    expect(result).toBe("subscribed-channel");
  });

  it("dispatches INSERT/UPDATE payloads using payload.new", () => {
    const cb = vi.fn();
    subscribeToTable("db_records", cb);
    const handler = mockOn.mock.calls[0][2];

    handler({ eventType: "INSERT", new: { id: "rec-1", name: "Acme" }, old: {} });
    expect(cb).toHaveBeenCalledWith("db_records", "INSERT", { id: "rec-1", name: "Acme" });

    handler({ eventType: "UPDATE", new: { id: "rec-1", name: "Acme Updated" }, old: { id: "rec-1", name: "Acme" } });
    expect(cb).toHaveBeenCalledWith("db_records", "UPDATE", { id: "rec-1", name: "Acme Updated" });
  });

  it("dispatches DELETE payloads using payload.old, not payload.new", () => {
    const cb = vi.fn();
    subscribeToTable("canvass_stops", cb);
    const handler = mockOn.mock.calls[0][2];

    handler({ eventType: "DELETE", new: {}, old: { id: "stop-1" } });
    expect(cb).toHaveBeenCalledWith("canvass_stops", "DELETE", { id: "stop-1" });
  });

  it("KNOWN-ODDITY: a non-DELETE payload with no `new` falls back to `old`, then to {} — never surfaces undefined", () => {
    const cb = vi.fn();
    subscribeToTable("leads", cb);
    const handler = mockOn.mock.calls[0][2];

    // payload.new missing/undefined, falls back to payload.old.
    handler({ eventType: "UPDATE", old: { id: "lead-1" } });
    expect(cb).toHaveBeenCalledWith("leads", "UPDATE", { id: "lead-1" });

    // Both missing -> empty object, not undefined/null.
    handler({ eventType: "UPDATE" });
    expect(cb).toHaveBeenLastCalledWith("leads", "UPDATE", {});
  });
});

describe("onSyncError / onSyncOk listener wiring", () => {
  it("onSyncError registers a listener that receives the message passed by a failed write, and the returned unsubscribe removes it", async () => {
    mockChannel.mockImplementation(() => ({ on: mockOn.mockReturnValue({ subscribe: mockSubscribe }) }));
    const heardMessages: string[] = [];
    const unsubscribe = onSyncError((msg) => heardMessages.push(msg));

    // Drive notifySyncError indirectly via a failing upsert (module-private,
    // no direct export) — db.leads.upsertOne triggers it on error.
    // Reuse the already-primed client from the previous describe block's
    // beforeAll (module singleton) by mocking `.from().upsert()`.
    const mockUpsert = vi.fn().mockResolvedValueOnce({ error: { message: "boom" } });
    mockClient.from = vi.fn(() => ({ upsert: mockUpsert }));

    await db.leads.upsertOne({
      id: "lead-1", name: "Acme", contact: "", phone: "", email: "",
      address: "", city: "", state: "", zip: "", type: "", stations: 0,
      value: 0, monthlyRecurring: 0, source: "canvass", priority: "hot",
      stage: "new", notes: "", currentPOS: "", website: "", menuLink: "",
      owner: "", followUpDate: "", lastContact: "", lostReason: "",
      referredBy: "", tags: [], activities: [], followUps: [],
      createdAt: "", updatedAt: "",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    expect(heardMessages).toEqual(["Sync failed for leads — queued for retry"]);

    unsubscribe();
    heardMessages.length = 0;

    const mockUpsert2 = vi.fn().mockResolvedValueOnce({ error: { message: "boom again" } });
    mockClient.from = vi.fn(() => ({ upsert: mockUpsert2 }));
    await db.leads.upsertOne({
      id: "lead-2", name: "Acme2", contact: "", phone: "", email: "",
      address: "", city: "", state: "", zip: "", type: "", stations: 0,
      value: 0, monthlyRecurring: 0, source: "canvass", priority: "hot",
      stage: "new", notes: "", currentPOS: "", website: "", menuLink: "",
      owner: "", followUpDate: "", lastContact: "", lostReason: "",
      referredBy: "", tags: [], activities: [], followUps: [],
      createdAt: "", updatedAt: "",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    expect(heardMessages).toEqual([]); // unsubscribed — heard nothing
  });

  it("onSyncOk registers a listener that receives the table name on a successful write", async () => {
    const heardTables: string[] = [];
    const unsubscribe = onSyncOk((table) => heardTables.push(table));

    const mockUpsert = vi.fn().mockResolvedValueOnce({ error: null });
    mockClient.from = vi.fn(() => ({ upsert: mockUpsert }));

    await db.leads.upsertOne({
      id: "lead-3", name: "Acme3", contact: "", phone: "", email: "",
      address: "", city: "", state: "", zip: "", type: "", stations: 0,
      value: 0, monthlyRecurring: 0, source: "canvass", priority: "hot",
      stage: "new", notes: "", currentPOS: "", website: "", menuLink: "",
      owner: "", followUpDate: "", lastContact: "", lostReason: "",
      referredBy: "", tags: [], activities: [], followUps: [],
      createdAt: "", updatedAt: "",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    expect(heardTables).toEqual(["leads"]);
    unsubscribe();
  });
});
