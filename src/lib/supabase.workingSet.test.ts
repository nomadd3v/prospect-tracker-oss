// Unit tests for supabase workingSet.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// Query-composition tests for the field working set:
//   db.dbRecords.fetchWorkingSet / distinctAreas / pull / releasePulls.
//
// Same client-mock approach as supabase.pagination.test.ts, but with a
// recording query builder: every filter method appends to `ops` and returns
// the builder, and the terminal calls (.range / .limit / .upsert) resolve
// through a per-test `responder` that can look at the recorded ops to decide
// what "the server" returns. That lets each test assert the exact filter
// chain each rule composes, and feed rule-specific rows back.
// ---------------------------------------------------------------------------

type Op = [string, unknown[]];
interface RecordedQuery { table: string; ops: Op[] }

const { queries, responder, mockFrom, mockClient, mockEnqueue } = vi.hoisted(() => {
  const queries: RecordedQuery[] = [];
  const responder: { fn: (q: RecordedQuery) => { data: unknown[] | null; error: { message: string } | null } } = {
    fn: () => ({ data: [], error: null }),
  };
  const CHAIN = ["select", "in", "neq", "gte", "lte", "not", "eq", "is", "order"] as const;
  function makeBuilder(table: string) {
    const q: RecordedQuery = { table, ops: [] };
    queries.push(q);
    const b: Record<string, (...args: unknown[]) => unknown> = {};
    for (const m of CHAIN) b[m] = (...args) => { q.ops.push([m, args]); return b; };
    b.range = async (...args) => { q.ops.push(["range", args]); return responder.fn(q); };
    b.limit = async (...args) => { q.ops.push(["limit", args]); return responder.fn(q); };
    b.upsert = async (...args) => { q.ops.push(["upsert", args]); return responder.fn(q); };
    return b;
  }
  const mockFrom = vi.fn((table: string) => makeBuilder(table));
  const mockClient = { from: mockFrom };
  const mockEnqueue = vi.fn();
  return { queries, responder, mockFrom, mockClient, mockEnqueue };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => mockClient),
}));
vi.mock("./offlineQueue", () => ({ enqueue: mockEnqueue }));

import { getSupabase, db, WORKING_SET_ID_CHUNK, WORKING_SET_STATUSES, type DbRecordRow } from "./supabase";
import type { DbRecord } from "../types/prospect";

const op = (q: RecordedQuery, name: string) => q.ops.find(([n]) => n === name);
const ops = (q: RecordedQuery, name: string) => q.ops.filter(([n]) => n === name);
const dbQueries = () => queries.filter((q) => q.table === "db_records");

function row(id: string, extra: Partial<DbRecordRow> = {}): DbRecordRow {
  return {
    id, business_name: id, address: "", city: "", zip: "", area: "", scraped_phone: "", verified_phone: "",
    scraped_email: "", verified_email: "", website: "", type: "", rating: 0, reviews: 0, score: 0,
    priority: "cold", status: "unworked", day_assigned: "", scraped_contact_name: "", verified_contact_name: "",
    scraped_contact_title: "", verified_contact_title: "", notes: "", menu_link: "", cooldown_date: "",
    dropped_count: 0, tags: [], lat: 0, lng: 0, metadata: {}, created_at: "", updated_at: "", ...extra,
  };
}

describe("db.dbRecords.fetchWorkingSet — query composition", () => {
  beforeAll(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
    getSupabase();
  });
  afterAll(() => { vi.unstubAllEnvs(); });
  beforeEach(() => {
    queries.length = 0;
    mockFrom.mockClear();
    mockEnqueue.mockReset();
    responder.fn = () => ({ data: [], error: null });
  });

  it("queries the stop window first, then the four record rules, and unions by id", async () => {
    responder.fn = (q) => {
      if (q.table === "canvass_stops") return { data: [{ from_db_id: "S1" }, { from_db_id: "S2" }, { from_db_id: "S1" }], error: null };
      if (op(q, "in")?.[1][0] === "status") return { data: [row("A", { status: "lead" }), row("S1", { status: "in_canvass" })], error: null };
      if (op(q, "in")?.[1][0] === "id") return { data: [row("S1"), row("S2")], error: null };
      if (op(q, "neq")?.[1][0] === "day_assigned") return { data: [row("D1", { day_assigned: "Mon" })], error: null };
      if (op(q, "not")) return { data: [row("P1", { metadata: { fieldPull: "2026-09-24" } })], error: null };
      return { data: [], error: null };
    };

    const rows = await db.dbRecords.fetchWorkingSet({ fromDate: "2026-09-17", toDate: "2026-10-08" });

    // Rule 2 step 1 — the stop window query runs FIRST and is date-bounded,
    // ignoring stops with no record link.
    const stops = queries[0];
    expect(stops.table).toBe("canvass_stops");
    expect(op(stops, "select")?.[1]).toEqual(["from_db_id"]);
    expect(op(stops, "gte")?.[1]).toEqual(["date", "2026-09-17"]);
    expect(op(stops, "lte")?.[1]).toEqual(["date", "2026-10-08"]);
    expect(op(stops, "neq")?.[1]).toEqual(["from_db_id", ""]);

    const recs = dbQueries();
    // Rule 1 — in-play statuses.
    const statusQ = recs.find((q) => op(q, "in")?.[1][0] === "status")!;
    expect(op(statusQ, "in")?.[1]).toEqual(["status", [...WORKING_SET_STATUSES]]);
    expect(WORKING_SET_STATUSES).toEqual(["in_canvass", "lead", "converted"]);
    // Rule 2 step 2 — deduped stop ids, one chunk here.
    const idQs = recs.filter((q) => op(q, "in")?.[1][0] === "id");
    expect(idQs).toHaveLength(1);
    expect(op(idQs[0], "in")?.[1]).toEqual(["id", ["S1", "S2"]]);
    // Rule 3 — day-assigned.
    const dayQ = recs.find((q) => op(q, "neq")?.[1][0] === "day_assigned")!;
    expect(op(dayQ, "neq")?.[1]).toEqual(["day_assigned", ""]);
    // Rule 4 — fieldPull stamped.
    const pullQ = recs.find((q) => op(q, "not"))!;
    expect(op(pullQ, "not")?.[1]).toEqual(["metadata->>fieldPull", "is", null]);
    // Every record query is paginated via .range (fetchAllPaginated semantics).
    for (const q of recs) expect(op(q, "range")?.[1]).toEqual([0, 999]);

    // Union deduped by id: S1 came back from two rules, present once.
    const ids = rows!.map((r) => r.id).sort();
    expect(ids).toEqual(["A", "D1", "P1", "S1", "S2"]);
  });

  it("chunks stop ids into groups of WORKING_SET_ID_CHUNK and unions caller-supplied stopIds", async () => {
    const serverIds = Array.from({ length: 450 }, (_, i) => `R${i}`);
    responder.fn = (q) => {
      if (q.table === "canvass_stops") return { data: serverIds.map((id) => ({ from_db_id: id })), error: null };
      if (op(q, "in")?.[1][0] === "id") return { data: (op(q, "in")![1][1] as string[]).map((id) => row(id)), error: null };
      return { data: [], error: null };
    };

    const rows = await db.dbRecords.fetchWorkingSet({ fromDate: "2026-09-17", toDate: "2026-10-08", stopIds: ["LOCAL", "R0"] });

    const idQs = dbQueries().filter((q) => op(q, "in")?.[1][0] === "id");
    const sizes = idQs.map((q) => (op(q, "in")![1][1] as string[]).length);
    expect(WORKING_SET_ID_CHUNK).toBe(200);
    // 450 server ids + LOCAL (R0 dedups) = 451 -> 200 / 200 / 51.
    expect(sizes).toEqual([200, 200, 51]);
    expect(rows).toHaveLength(451);
    expect(rows!.some((r) => r.id === "LOCAL")).toBe(true);
  });

  it("skips the id-chunk queries entirely when the window has no linked stops", async () => {
    await db.dbRecords.fetchWorkingSet({ fromDate: "2026-09-17", toDate: "2026-10-08" });
    const idQs = dbQueries().filter((q) => op(q, "in")?.[1][0] === "id");
    expect(idQs).toHaveLength(0);
    // Still runs the three non-stop rules.
    expect(dbQueries()).toHaveLength(3);
  });

  it("throws FetchAllError (never partial data) when any rule's page errors", async () => {
    responder.fn = (q) =>
      op(q, "neq")?.[1][0] === "day_assigned" ? { data: null, error: { message: "boom" } } : { data: [row("A")], error: null };
    await expect(db.dbRecords.fetchWorkingSet({ fromDate: "2026-09-17", toDate: "2026-10-08" })).rejects.toThrow(/day-assigned/);
  });
});

describe("db.dbRecords.distinctAreas", () => {
  beforeEach(() => { queries.length = 0; responder.fn = () => ({ data: [], error: null }); });

  it("selects only the area column and returns sorted, trimmed, non-empty uniques", async () => {
    responder.fn = () => ({ data: [{ area: "Springfield" }, { area: " Fairview " }, { area: "" }, { area: null }, { area: "Springfield" }], error: null });
    const areas = await db.dbRecords.distinctAreas();
    expect(op(queries[0], "select")?.[1]).toEqual(["area"]);
    expect(areas).toEqual(["Fairview", "Springfield"]);
  });
});

describe("db.dbRecords.pull — filter -> query", () => {
  beforeEach(() => { queries.length = 0; mockEnqueue.mockReset(); responder.fn = () => ({ data: [], error: null }); });

  it("composes every filter, orders by score desc, limits to count, and stamps fieldPull via upsert", async () => {
    responder.fn = (q) => (op(q, "limit") ? { data: [row("X", { score: 90 }), row("Y", { score: 80 })], error: null } : { data: [], error: null });

    const pulled = await db.dbRecords.pull(
      { area: "Fairview", zip: "12348", priority: "hot", count: 25, onlyUnworked: true },
      "2026-09-24",
    );

    const q = queries[0];
    expect(q.table).toBe("db_records");
    expect(ops(q, "eq").map(([, a]) => a)).toEqual([
      ["inactive", false],
      ["status", "unworked"],
      ["area", "Fairview"],
      ["zip", "12348"],
      ["priority", "hot"],
    ]);
    // Never re-pull rows already on a phone.
    expect(op(q, "is")?.[1]).toEqual(["metadata->>fieldPull", null]);
    expect(op(q, "order")?.[1]).toEqual(["score", { ascending: false }]);
    expect(op(q, "limit")?.[1]).toEqual([25]);

    // Stamp + upsert of exactly the pulled rows.
    const up = queries.find((x) => op(x, "upsert"))!;
    const rows = op(up, "upsert")![1][0] as DbRecordRow[];
    expect(rows.map((r) => r.id)).toEqual(["X", "Y"]);
    expect(rows.every((r) => r.metadata?.fieldPull === "2026-09-24")).toBe(true);
    expect(pulled!.map((r) => r.metadata?.fieldPull)).toEqual(["2026-09-24", "2026-09-24"]);
  });

  it("omits optional filters when unset / priority any / onlyUnworked off, and skips the upsert when nothing matched", async () => {
    await db.dbRecords.pull({ priority: "any", count: 10, onlyUnworked: false }, "2026-09-24");
    const q = queries[0];
    expect(ops(q, "eq").map(([, a]) => a)).toEqual([["inactive", false]]);
    expect(op(q, "limit")?.[1]).toEqual([10]);
    expect(queries.some((x) => op(x, "upsert"))).toBe(false);
  });
});

describe("db.dbRecords.releasePulls", () => {
  beforeEach(() => { queries.length = 0; responder.fn = () => ({ data: [], error: null }); });

  it("upserts the rows with fieldPull removed and other metadata intact", async () => {
    const rec = {
      ...(await import("./supabase")).rowToDbRecord(row("P1", { metadata: { fieldPull: "2026-09-24", grp: "seed" } })),
    } as DbRecord;
    const cleared = await db.dbRecords.releasePulls([rec]);
    const up = queries.find((x) => op(x, "upsert"))!;
    const rows = op(up, "upsert")![1][0] as DbRecordRow[];
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toEqual({ grp: "seed" });
    expect(cleared[0].metadata?.fieldPull).toBeUndefined();
  });
});
