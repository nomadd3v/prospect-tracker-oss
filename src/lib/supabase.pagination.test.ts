// Unit tests for supabase pagination.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// Characterization tests for fetchAllPaginated / fetchAll (src/lib/supabase.ts).
//
// Context: PostgREST enforced a server-side
// 1000-row response cap regardless of the requested `.range()`, so an
// unpaginated fetch would silently truncate the db_records corpus. The fix
// paginates in 1000-row pages via `fetchAllPaginated` (module-private).
//
// `fetchAllPaginated` and `fetchAll` are not exported, so these tests drive
// them indirectly through `db.dbRecords.fetchAll` (mirrors every other
// fetchAll call site) — same client-mock approach as supabase.helpers.test.ts,
// but with a `.select().range()` chain instead of `.upsert()`.
// ---------------------------------------------------------------------------

const { mockRange, mockSelect, mockFrom, mockClient, mockEnqueue } = vi.hoisted(() => {
  const mockRange = vi.fn();
  const mockSelect = vi.fn(() => ({ range: mockRange }));
  const mockFrom = vi.fn(() => ({ select: mockSelect }));
  const mockClient = { from: mockFrom };
  const mockEnqueue = vi.fn();
  return { mockRange, mockSelect, mockFrom, mockClient, mockEnqueue };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => mockClient),
}));

vi.mock("./offlineQueue", () => ({ enqueue: mockEnqueue }));

import { getSupabase, db, FetchAllError } from "./supabase";

describe("fetchAllPaginated / fetchAll — via db.dbRecords.fetchAll", () => {
  beforeAll(() => {
    // Prime the module singleton client once (getSupabase caches after the
    // first successful createClient call — env vars must be present here).
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
    getSupabase();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    mockRange.mockReset();
    mockSelect.mockClear();
    mockFrom.mockClear();
    mockEnqueue.mockReset();
  });

  it("stitches multiple full pages in order without dropping rows", async () => {
    // Page 0: rows 0-999 tagged "a", page 1: rows 0-999 tagged "b" (1000 = full
    // page, so the loop does NOT stop — it must fetch a third page), page 2:
    // 500 rows tagged "c" (a partial page — loop stops here).
    mockRange.mockImplementation(async (from: number) => {
      if (from === 0) return { data: Array.from({ length: 1000 }, (_, i) => ({ id: `a-${i}` })), error: null };
      if (from === 1000) return { data: Array.from({ length: 1000 }, (_, i) => ({ id: `b-${i}` })), error: null };
      if (from === 2000) return { data: Array.from({ length: 500 }, (_, i) => ({ id: `c-${i}` })), error: null };
      return { data: [], error: null };
    });

    const all = await db.dbRecords.fetchAll();

    expect(all).toHaveLength(2500);
    // Order preserved: page a, then page b, then page c — not reordered/merged.
    expect((all as { id: string }[])[0].id).toBe("a-0");
    expect((all as { id: string }[])[999].id).toBe("a-999");
    expect((all as { id: string }[])[1000].id).toBe("b-0");
    expect((all as { id: string }[])[1999].id).toBe("b-999");
    expect((all as { id: string }[])[2000].id).toBe("c-0");
    expect((all as { id: string }[])[2499].id).toBe("c-499");

    // Exactly 3 pages requested, each range 1000 rows wide, no 4th call.
    expect(mockRange).toHaveBeenCalledTimes(3);
    expect(mockRange).toHaveBeenNthCalledWith(1, 0, 999);
    expect(mockRange).toHaveBeenNthCalledWith(2, 1000, 1999);
    expect(mockRange).toHaveBeenNthCalledWith(3, 2000, 2999);
  });

  it("page boundary: a page of exactly 1000 rows is treated as 'possibly more' and triggers another fetch", async () => {
    let calls = 0;
    mockRange.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return { data: Array.from({ length: 1000 }, (_, i) => ({ id: i })), error: null };
      return { data: [], error: null }; // page 2 empty -> stop
    });

    const all = await db.dbRecords.fetchAll();

    expect(all).toHaveLength(1000);
    expect(mockRange).toHaveBeenCalledTimes(2); // had to check for a second page
  });

  it("page boundary: a page of 999 rows (PAGE - 1) is treated as the final page — no extra fetch", async () => {
    mockRange.mockResolvedValueOnce({ data: Array.from({ length: 999 }, (_, i) => ({ id: i })), error: null });

    const all = await db.dbRecords.fetchAll();

    expect(all).toHaveLength(999);
    expect(mockRange).toHaveBeenCalledTimes(1); // stopped immediately, no second page requested
  });

  it("MAX_PAGES=50 hard-caps the fetch at 50,000 rows and now THROWS instead of returning the truncated array as authoritative", async () => {
    // Every page comes back completely full (1000 rows) forever — simulates
    // a corpus larger than 50,000 rows.
    //
    // An earlier revision of this fix returned the 50,000-row array as if it
    // were a complete result (only a console.warn + a table-named toast on
    // the side). That was still unsafe: ProspectStore's hydration effect
    // would hydrate state from the truncated set, and the per-table persist
    // effects would then diff prev (local, full) vs curr (truncated remote)
    // and drive a delete-sweep off the difference — the silent-truncation
    // shape, just requiring a bigger corpus to trigger. The `db_records`
    // 25%-of-corpus safety brake does NOT close this gap (any corpus over
    // ~50,001 rows already exceeds a 25% delta), and leads/canvassStops/
    // dayLogs/followUps have no brake at all. Fixed: cap-hit now throws
    // FetchAllError (kind: "truncated") like a page-level error, so no
    // caller ever receives truncated data as if it were real.
    mockRange.mockImplementation(async () => ({
      data: Array.from({ length: 1000 }, (_, i) => ({ id: i })),
      error: null,
    }));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      await expect(db.dbRecords.fetchAll()).rejects.toThrow(FetchAllError);
      await expect(db.dbRecords.fetchAll()).rejects.toMatchObject({
        table: "db_records",
        kind: "truncated",
        partialRows: 50_000,
      });

      // 2 fetchAll() calls above x 50 pages each.
      expect(mockRange).toHaveBeenCalledTimes(100);
      // Last requested range in each run is page 49: rows 49000-49999.
      expect(mockRange).toHaveBeenNthCalledWith(50, 49000, 49999);
      expect(mockRange).toHaveBeenNthCalledWith(100, 49000, 49999);

      // Still logged for diagnostics (with the table name/row count — this
      // channel is internal, not user-facing) even though nothing is
      // returned to the caller.
      expect(warnSpy).toHaveBeenCalledTimes(2);
      expect(warnSpy.mock.calls[0][0]).toMatch(/MAX_PAGES=50/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/50000|50,000/);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("an error on a later page throws FetchAllError instead of discarding already-fetched pages and returning null", async () => {
    mockRange.mockImplementation(async (from: number) => {
      if (from === 0) return { data: Array.from({ length: 1000 }, (_, i) => ({ id: i })), error: null };
      if (from === 1000) return { data: null, error: { message: "connection reset" } };
      throw new Error("should not be called after the error page");
    });

    // The caller now gets an explicit, typed failure signal instead of a
    // bare `null` that's indistinguishable from "table is empty" — this is
    // the fix for silent truncation of the corpus. The error
    // also carries how many rows had already been fetched (for diagnostics
    // only — callers must not treat this as usable data).
    await expect(db.dbRecords.fetchAll()).rejects.toThrow(FetchAllError);
    await expect(db.dbRecords.fetchAll()).rejects.toMatchObject({
      table: "db_records",
      page: 1,
      partialRows: 1000,
      message: expect.stringContaining("connection reset"),
    });
    expect(mockRange).toHaveBeenCalledTimes(4); // 2 calls per fetchAll() invocation above, stopped at the error each time
  });

  it("an empty first page returns an empty array, not null", async () => {
    mockRange.mockResolvedValueOnce({ data: [], error: null });

    const all = await db.dbRecords.fetchAll();

    expect(all).toEqual([]);
    expect(mockRange).toHaveBeenCalledTimes(1);
  });

  it("a null data with no error on the first page also stops the loop and returns an empty array", async () => {
    // Defensive case: PostgREST client typing allows `data: null, error: null`
    // (e.g. a HEAD-style response); `!data || data.length === 0` treats this
    // the same as an empty page rather than throwing on `data.length`.
    mockRange.mockResolvedValueOnce({ data: null, error: null });

    const all = await db.dbRecords.fetchAll();

    expect(all).toEqual([]);
    expect(mockRange).toHaveBeenCalledTimes(1);
  });
});
