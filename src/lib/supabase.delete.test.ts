// Unit tests for supabase delete.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// Characterization tests for deleteRows / the db.* delete sub-modules
// (src/lib/supabase.ts). Same client-mock approach as supabase.helpers.test.ts
// and supabase.pagination.test.ts, extended with a `.delete().in()/.eq()`
// chain.
//
// Two delete key shapes exist in this file:
//  - the generic `deleteRows(table, ids)` helper (leads, canvass_stops,
//    db_records, day_logs, follow_ups) — always keys on `id` via `.in("id", ids)`.
//  - `db.blocklist.delete(names)` — a hand-rolled delete that keys on `name`
//    via `.in("name", names)`, matching the offline-queue keyCol work
//    (CLAUDE.md: "blocklist is name-keyed").
// ---------------------------------------------------------------------------

const { mockIn, mockEq, mockDelete, mockFrom, mockClient, mockEnqueue } = vi.hoisted(() => {
  const mockIn = vi.fn();
  const mockEq = vi.fn();
  const mockDelete = vi.fn(() => ({ in: mockIn, eq: mockEq }));
  const mockFrom = vi.fn(() => ({ delete: mockDelete }));
  const mockClient = { from: mockFrom };
  const mockEnqueue = vi.fn();
  return { mockIn, mockEq, mockDelete, mockFrom, mockClient, mockEnqueue };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => mockClient),
}));

vi.mock("./offlineQueue", () => ({ enqueue: mockEnqueue }));

import { getSupabase, db } from "./supabase";

// ---------------------------------------------------------------------------
// Offline path (no client configured) — must run BEFORE the client is primed
// below, since getSupabase() caches its result in module-level state after
// the first successful createClient() call and there is no way to un-cache
// it within a single test file/module instance.
// ---------------------------------------------------------------------------
describe("delete helpers — no Supabase client configured (offline)", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    mockEnqueue.mockReset();
    mockFrom.mockClear();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("db.leads.delete (generic deleteRows) now enqueues when there is no client, matching blocklist/lists", async () => {
    // Previously the shared `deleteRows` helper's offline branch was just
    // `if (!client || ids.length === 0) return;` — no enqueue call, unlike
    // db.blocklist.delete/upsert and db.lists.upsert/delete (which always
    // enqueued offline). A delete issued while offline was silently dropped
    // and never reached Supabase, even after the offline queue later
    // drained for other tables. Fixed to enqueue uniformly across all
    // tables routed through the generic deleteRows/upsertRows helpers.
    await db.leads.delete(["lead-1", "lead-2"]);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).toHaveBeenCalledWith("leads", "delete", ["lead-1", "lead-2"]);
  });

  it("db.dbRecords.delete (generic deleteRows) also enqueues offline now (multi-table sanity check)", async () => {
    await db.dbRecords.delete(["rec-1"]);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).toHaveBeenCalledWith("db_records", "delete", ["rec-1"]);
  });

  it("db.leads.delete with an empty array is a no-op offline too (no enqueue, no client call)", async () => {
    await db.leads.delete([]);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("by contrast, db.blocklist.delete DOES enqueue offline, keyed on 'name'", async () => {
    await db.blocklist.delete(["Acme Diner"]);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).toHaveBeenCalledWith("blocklist", "delete", ["Acme Diner"], "name");
  });

  it("db.blocklist.delete with an empty array is a no-op (no enqueue, no client call)", async () => {
    await db.blocklist.delete([]);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockEnqueue).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Online path (client configured) — enqueue-on-failure contract.
// ---------------------------------------------------------------------------
describe("delete helpers — Supabase client configured", () => {
  beforeAll(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
    getSupabase();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    mockIn.mockReset();
    mockEq.mockReset();
    mockDelete.mockClear();
    mockFrom.mockClear();
    mockEnqueue.mockReset();
  });

  it("db.leads.delete keys the delete on 'id' via .in()", async () => {
    mockIn.mockResolvedValueOnce({ error: null });

    await db.leads.delete(["lead-1", "lead-2"]);

    expect(mockFrom).toHaveBeenCalledWith("leads");
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(mockIn).toHaveBeenCalledWith("id", ["lead-1", "lead-2"]);
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("db.leads.delete enqueues (3-arg, default 'id' keyCol) when the delete call errors", async () => {
    mockIn.mockResolvedValueOnce({ error: { message: "network unreachable" } });

    await db.leads.delete(["lead-1", "lead-2"]);

    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).toHaveBeenCalledWith("leads", "delete", ["lead-1", "lead-2"]);
  });

  it("db.dbRecords.delete enqueues on failure the same way (multi-table sanity check)", async () => {
    mockIn.mockResolvedValueOnce({ error: { message: "boom" } });

    await db.dbRecords.delete(["rec-1"]);

    expect(mockFrom).toHaveBeenCalledWith("db_records");
    expect(mockIn).toHaveBeenCalledWith("id", ["rec-1"]);
    expect(mockEnqueue).toHaveBeenCalledWith("db_records", "delete", ["rec-1"]);
  });

  it("db.canvass.delete and db.dayLogs.delete and db.followUps.delete all key on 'id' via .in()", async () => {
    mockIn.mockResolvedValue({ error: null });

    await db.canvass.delete(["stop-1"]);
    expect(mockIn).toHaveBeenLastCalledWith("id", ["stop-1"]);

    await db.dayLogs.delete(["day-1"]);
    expect(mockIn).toHaveBeenLastCalledWith("id", ["day-1"]);

    await db.followUps.delete(["fu-1"]);
    expect(mockIn).toHaveBeenLastCalledWith("id", ["fu-1"]);

    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("deleteRows is a no-op (no client call at all) when called with an empty id array, even though a client is configured", async () => {
    await db.leads.delete([]);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("db.blocklist.delete keys the delete on 'name' via .in(), not 'id'", async () => {
    mockIn.mockResolvedValueOnce({ error: null });

    await db.blocklist.delete(["Acme Diner", "Bad Pizza"]);

    expect(mockFrom).toHaveBeenCalledWith("blocklist");
    expect(mockIn).toHaveBeenCalledWith("name", ["Acme Diner", "Bad Pizza"]);
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("db.blocklist.delete enqueues with the 'name' keyCol (4-arg) when the delete call errors", async () => {
    mockIn.mockResolvedValueOnce({ error: { message: "boom" } });

    await db.blocklist.delete(["Acme Diner"]);

    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).toHaveBeenCalledWith("blocklist", "delete", ["Acme Diner"], "name");
  });

  it("db.aiNotes.delete keys on 'id' via .eq() (single-row delete, not .in())", async () => {
    mockEq.mockResolvedValueOnce({ error: null });

    await db.aiNotes.delete("note-1");

    expect(mockFrom).toHaveBeenCalledWith("ai_notes");
    expect(mockEq).toHaveBeenCalledWith("id", "note-1");
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("db.aiNotes.delete enqueues a single-element array on failure", async () => {
    mockEq.mockResolvedValueOnce({ error: { message: "boom" } });

    await db.aiNotes.delete("note-1");

    expect(mockEnqueue).toHaveBeenCalledWith("ai_notes", "delete", ["note-1"]);
  });

  it("db.lists.delete keys on 'id' via .eq()", async () => {
    mockEq.mockResolvedValueOnce({ error: null });

    await db.lists.delete("list-1");

    expect(mockFrom).toHaveBeenCalledWith("lists");
    expect(mockEq).toHaveBeenCalledWith("id", "list-1");
    expect(mockEnqueue).not.toHaveBeenCalled();
  });
});
