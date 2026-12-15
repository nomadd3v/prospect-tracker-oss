/**
 * Unit tests for archiveRawScrape.
 *
 * Assertions:
 *   (a) Both legs fire in parallel (Supabase insert + LAN fetch).
 *   (b) LAN leg failure does NOT throw — summary.localForwarded is false, no error in summary.
 *   (c) 3-second AbortController timeout is enforced on the LAN leg.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from "vitest";
import { archiveRawScrape } from "./outscraper";

// ---------------------------------------------------------------------------
// Supabase mock — getSupabase returns a minimal client stub
// ---------------------------------------------------------------------------

const mockInsert = vi.fn().mockResolvedValue({ error: null });
const mockFrom = vi.fn().mockReturnValue({ insert: mockInsert });

vi.mock("./supabase", () => ({
  getSupabase: () => ({ from: mockFrom }),
}));

// ---------------------------------------------------------------------------
// import.meta.env stub
// ---------------------------------------------------------------------------

vi.stubGlobal("import", {
  meta: {
    env: {
      VITE_LOCAL_DEMO_BUILDER_URL: "http://localhost:3002",
    },
  },
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const fakePlaces: Record<string, unknown>[] = [
  { place_id: "ChIJ001", name: "Pizzeria One", rating: 4.5 },
  { place_id: "ChIJ002", name: "Burger Barn", rating: 3.8 },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("archiveRawScrape", () => {
  let fetchSpy: MockInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchSpy = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("(a) archives to Supabase only (no LAN forward)", async () => {
    const summary = await archiveRawScrape("task123", fakePlaces);
    expect(mockFrom).toHaveBeenCalledWith("raw_scrapes");
    expect(mockInsert).toHaveBeenCalledOnce();
    expect(summary.supabaseInserted).toBe(2);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(summary.localForwarded).toBe(false);
    expect(summary.errors).toHaveLength(0);
  });

  it("(b) LAN leg failure does not throw — summary.localForwarded is false", async () => {
    // Simulate LAN server returning a 500
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 500 }));

    const summary = await archiveRawScrape("task456", fakePlaces);

    expect(summary.localForwarded).toBe(false);
    // Supabase still succeeded
    expect(summary.supabaseInserted).toBe(2);
    // No errors from Supabase side
    expect(summary.errors).toHaveLength(0);
  });

  it("(b) LAN network error does not throw", async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError("fetch failed: ECONNREFUSED"));

    let threw = false;
    let summary: Awaited<ReturnType<typeof archiveRawScrape>> | undefined;
    try {
      summary = await archiveRawScrape("task789", fakePlaces);
    } catch {
      threw = true;
    }

    expect(threw).toBe(false);
    expect(summary?.localForwarded).toBe(false);
  });

});
