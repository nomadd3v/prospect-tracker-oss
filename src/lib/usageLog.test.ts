// Unit tests for usageLog.
import { describe, it, expect, vi, beforeEach } from "vitest";

const insertMock = vi.fn();
const enqueueMock = vi.fn();
let supabaseClient: { from: () => { insert: typeof insertMock } } | null;

vi.mock("./supabase", () => ({ getSupabase: () => supabaseClient }));
vi.mock("./offlineQueue", () => ({ enqueue: (...a: unknown[]) => enqueueMock(...a) }));

import { logUsage, flushUsage, setUsageRep } from "./usageLog";

beforeEach(() => {
  insertMock.mockReset().mockResolvedValue({ error: null });
  enqueueMock.mockReset();
  supabaseClient = { from: () => ({ insert: insertMock }) };
  setUsageRep(null);
});

describe("usageLog", () => {
  it("buffers events and flushes them as one insert", async () => {
    logUsage("tab", "canvass");
    logUsage("action", "rerank", { count: 3 });
    expect(insertMock).not.toHaveBeenCalled(); // buffered, not yet flushed
    await flushUsage();
    expect(insertMock).toHaveBeenCalledTimes(1);
    const rows = insertMock.mock.calls[0]![0] as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.name)).toEqual(["canvass", "rerank"]);
    expect(rows[1]!.meta).toEqual({ count: 3 });
  });

  it("attributes events to the current rep", async () => {
    setUsageRep("rep-123");
    logUsage("tab", "database");
    await flushUsage();
    expect((insertMock.mock.calls[0]![0] as Array<Record<string, unknown>>)[0]!.rep_id).toBe("rep-123");
  });

  it("falls back to the offline queue when Supabase is unavailable", async () => {
    supabaseClient = null;
    logUsage("tab", "route");
    await flushUsage();
    expect(insertMock).not.toHaveBeenCalled();
    expect(enqueueMock).toHaveBeenCalledWith("usage_events", "upsert", expect.any(Array));
  });

  it("falls back to the queue when the insert errors", async () => {
    insertMock.mockResolvedValue({ error: { message: "boom" } });
    logUsage("action", "curated_import");
    await flushUsage();
    expect(enqueueMock).toHaveBeenCalledWith("usage_events", "upsert", expect.any(Array));
  });

  it("never logs customer content — only the names/meta the caller passes", async () => {
    // contract guard: the row shape carries exactly event/name/meta/rep_id/created_at
    logUsage("action", "transcript_extract", { matched: true });
    await flushUsage();
    const row = (insertMock.mock.calls[0]![0] as Array<Record<string, unknown>>)[0]!;
    expect(Object.keys(row).sort()).toEqual(["created_at", "event", "meta", "name", "rep_id"]);
  });
});
