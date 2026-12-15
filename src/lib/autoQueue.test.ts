/**
 * Guarantees pinned here:
 *  1. "never ran" is RED, not silently green — the 131-day starvation this whole
 *     feature exists to fix presented as an absence of signal.
 *  2. Staleness is measured on the newest run of ANY status, so a deliberate skip
 *     does not cry wolf and two consecutive skips cannot hide a dead scheduler.
 *  3. A run that "succeeds" at the RPC level but reports status:"failed" (the
 *     builder records failures instead of raising, so the job_runs row survives)
 *     is surfaced as a failure, not a success.
 *  4. The manual build calls the SAME rpc the cron calls, tagged triggered_by=manual.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRpc = vi.fn();
const mockMaybeSingle = vi.fn();
const mockSelect = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle });
const mockFrom = vi.fn().mockReturnValue({ select: mockSelect });
let clientPresent = true;

vi.mock("./supabase", () => ({
  getSupabase: () => (clientPresent ? { from: mockFrom, rpc: mockRpc } : null),
}));

import {
  agoLabel,
  autoQueueStatus,
  buildWeeklyListNow,
  fetchAutoQueueHealth,
  setAutoQueueSkip,
  skipUntilDate,
  STALE_AFTER_DAYS,
  type AutoQueueHealthRow,
} from "./autoQueue";

const NOW = new Date("2026-08-25T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000).toISOString();

function row(over: Partial<AutoQueueHealthRow> = {}): AutoQueueHealthRow {
  return {
    last_run_at: daysAgo(1),
    last_run_status: "built",
    last_run_error: null,
    last_run_considered: 246,
    last_built_at: daysAgo(1),
    last_built_queued: 40,
    last_built_list_id: "abc12345-0000",
    total_runs: 3,
    is_stale: false,
    ...over,
  };
}

beforeEach(() => {
  clientPresent = true;
  mockRpc.mockReset();
  mockMaybeSingle.mockReset();
});

describe("autoQueueStatus", () => {
  it("is RED when nothing has ever run", () => {
    const s = autoQueueStatus(null, NOW);
    expect(s.tone).toBe("bad");
    expect(s.headline).toContain("never");
  });

  it("is RED when the newest run of any status is older than the stale window", () => {
    const s = autoQueueStatus(row({ last_run_at: daysAgo(STALE_AFTER_DAYS + 1), is_stale: true }), NOW);
    expect(s.tone).toBe("bad");
    expect(s.detail).toContain("scheduler is not firing");
  });

  it("recomputes staleness client-side when the view flag is missing", () => {
    const s = autoQueueStatus(row({ last_run_at: daysAgo(30), is_stale: null }), NOW);
    expect(s.tone).toBe("bad");
  });

  it("surfaces when + how many on a clean build", () => {
    const s = autoQueueStatus(row(), NOW);
    expect(s.tone).toBe("ok");
    expect(s.headline).toBe("Last auto-queue: 1d ago, 40 queued");
  });

  it("a deliberate skip is amber, not red, and still reports the last real build", () => {
    const s = autoQueueStatus(
      row({ last_run_at: daysAgo(0.2), last_run_status: "skipped", last_built_at: daysAgo(9), last_built_queued: 40 }),
      NOW,
    );
    expect(s.tone).toBe("warn");
    expect(s.detail).toContain("9d ago, 40 queued");
  });

  it("two consecutive skips still go red once the scheduler window lapses", () => {
    const s = autoQueueStatus(
      row({ last_run_at: daysAgo(20), last_run_status: "skipped", is_stale: true }),
      NOW,
    );
    expect(s.tone).toBe("bad");
  });

  it("'ran but found nothing' is its own amber state, distinct from never-ran", () => {
    const s = autoQueueStatus(row({ last_run_status: "empty", last_run_considered: 0 }), NOW);
    expect(s.tone).toBe("warn");
    expect(s.headline).toContain("nothing eligible");
  });

  it("a recorded failure is red and shows the error text", () => {
    const s = autoQueueStatus(
      row({ last_run_status: "failed", last_run_error: "42501: permission denied" }),
      NOW,
    );
    expect(s.tone).toBe("bad");
    expect(s.detail).toContain("permission denied");
  });
});

describe("agoLabel", () => {
  it("degrades minutes -> hours -> days", () => {
    expect(agoLabel(new Date(NOW.getTime() - 30 * 1000).toISOString(), NOW)).toBe("just now");
    expect(agoLabel(new Date(NOW.getTime() - 5 * 60000).toISOString(), NOW)).toBe("5m ago");
    expect(agoLabel(new Date(NOW.getTime() - 3 * 3600000).toISOString(), NOW)).toBe("3h ago");
    expect(agoLabel(daysAgo(12), NOW)).toBe("12d ago");
    expect(agoLabel(null, NOW)).toBe("never");
  });
});

describe("buildWeeklyListNow", () => {
  it("calls the same rpc the cron calls, tagged manual", async () => {
    mockRpc.mockResolvedValue({ data: { status: "built", list_id: "L1", queued: 40, considered: 246 }, error: null });
    const res = await buildWeeklyListNow({ n: 40 });
    expect(mockRpc).toHaveBeenCalledWith("build_weekly_canvass_list", {
      p_n: 40,
      p_route: null,
      p_km: null,
      p_triggered_by: "manual",
    });
    expect(res).toEqual({ ok: true, data: { status: "built", list_id: "L1", queued: 40, considered: 246 } });
  });

  it("treats a recorded status:failed payload as a failure even though the rpc succeeded", async () => {
    mockRpc.mockResolvedValue({ data: { status: "failed", error: "42P01: relation does not exist" }, error: null });
    const res = await buildWeeklyListNow();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("42P01");
  });

  it("reports a transport error instead of throwing", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "PGRST202: function not found" } });
    const res = await buildWeeklyListNow();
    expect(res).toEqual({ ok: false, error: "PGRST202: function not found" });
  });

  it("fails closed when Supabase is not configured", async () => {
    clientPresent = false;
    expect(await buildWeeklyListNow()).toEqual({ ok: false, error: "Supabase not configured" });
  });
});

describe("fetchAutoQueueHealth", () => {
  it("reads the health view and returns the row", async () => {
    mockMaybeSingle.mockResolvedValue({ data: row(), error: null });
    const res = await fetchAutoQueueHealth();
    expect(mockFrom).toHaveBeenCalledWith("v_auto_queue_health");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data?.last_built_queued).toBe(40);
  });

  it("surfaces a missing view (migration not applied yet) as an error, not a false green", async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: { message: "relation does not exist" } });
    const res = await fetchAutoQueueHealth();
    expect(res.ok).toBe(false);
  });
});

describe("setAutoQueueSkip / skipUntilDate", () => {
  it("skips through the next cron Sunday", () => {
    // 2026-08-25 is a Tuesday -> next Sunday is 2026-08-30
    expect(skipUntilDate(new Date(2026, 7, 25))).toBe("2026-08-30");
    // on a Sunday, skip today's run
    expect(skipUntilDate(new Date(2026, 7, 30))).toBe("2026-08-30");
  });

  it("passes null through to clear the override", async () => {
    mockRpc.mockResolvedValue({ data: { skip_until: null }, error: null });
    const res = await setAutoQueueSkip(null);
    expect(mockRpc).toHaveBeenCalledWith("set_auto_queue_skip", { p_until: null });
    expect(res).toEqual({ ok: true, data: null });
  });
});
