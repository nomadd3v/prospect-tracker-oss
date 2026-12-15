// Unit tests for fieldMedia repfilter.
import { describe, it, expect, vi } from "vitest";

const eqCalls: [string, unknown][] = [];
const builder: Record<string, unknown> = {};
for (const m of ["select", "eq", "gte", "order"]) {
  builder[m] = (...a: unknown[]) => { if (m === "eq") eqCalls.push([a[0] as string, a[1]]); return builder; };
}
builder.limit = async () => ({ data: [], error: null });
vi.mock("./supabase", () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: "auth-1" } } } }) },
    rpc: async () => ({ data: "rep-A", error: null }),
    from: () => builder,
  }),
}));

import { fetchRecentVoiceMemos } from "./fieldMedia";

describe("fetchRecentVoiceMemos", () => {
  it("lists only the signed-in rep's memos (RLS reads are any-rep)", async () => {
    await fetchRecentVoiceMemos();
    expect(eqCalls).toContainEqual(["rep_id", "rep-A"]);
    expect(eqCalls).toContainEqual(["kind", "voice"]);
  });
});
