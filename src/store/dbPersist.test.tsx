// Tests for the db_records dirty-only write ledger and persist planner.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

// ---------------------------------------------------------------------------
// Dirty-only writes: the reducer ledger (dirtyDbIds / evictedDbIds),
// the pure persist planner, and — end to end through ProspectProvider — that
// a single UPDATE_DB_RECORD upserts exactly ONE row (not the whole array).
// ---------------------------------------------------------------------------

const { mockDb, storageData } = vi.hoisted(() => {
  const storageData: Record<string, unknown> = {};
  const mockDb = {
    leads: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
    canvass: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
    dbRecords: {
      fetchAll: vi.fn(async () => null),
      fetchWorkingSet: vi.fn(async (_opts: unknown) => null as unknown[] | null),
      upsert: vi.fn(async (_rows: unknown) => {}),
      delete: vi.fn(async (_ids: unknown) => {}),
    },
    dayLogs: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
    blocklist: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
    lists: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn(), updateRecordListIds: vi.fn() },
    followUps: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
  };
  return { mockDb, storageData };
});

vi.mock("../lib/supabase", () => ({
  isSupabaseEnabled: () => true,
  notifySyncError: vi.fn(),
  db: mockDb,
  rowToLead: (r: unknown) => r,
  rowToCanvass: (r: unknown) => r,
  rowToDbRecord: (r: unknown) => r,
  rowToDayLog: (r: unknown) => r,
  rowToListRow: (r: unknown) => r,
}));
vi.mock("../lib/storage", () => ({
  loadFromStorage: (key: string, fallback: unknown) => storageData[key] ?? fallback,
  saveToStorage: vi.fn(),
}));
vi.mock("../lib/clustering", () => ({ haversine: () => 999 }));

import { reducer, ProspectProvider, useProspects } from "./ProspectStore";
import { planDbRecordPersist } from "./dbPersist";
import type { DbRecord } from "../types/prospect";

function makeRecord(over: Partial<DbRecord> = {}): DbRecord {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    id: "rec-1", businessName: "Sunrise Cantina", address: "", city: "", zip: "", area: "Metro Area",
    scrapedPhone: "", verifiedPhone: "", scrapedEmail: "", verifiedEmail: "", website: "", type: "",
    rating: 0, reviews: 0, score: 50, priority: "cold", status: "unworked", dayAssigned: "",
    scrapedContactName: "", verifiedContactName: "", scrapedContactTitle: "", verifiedContactTitle: "",
    notes: "", menuLink: "", cooldownDate: "", droppedCount: 0, tags: [], lat: 0, lng: 0,
    currentPOS: "", contractExpiresDate: "", referralSource: "", createdAt: now, updatedAt: now,
    metadata: {}, ...over,
  } as DbRecord;
}

function baseState(records: DbRecord[]) {
  return {
    leads: [], canvassStops: [], dbRecords: records, dayLogs: [], blocklist: [], lists: [],
    activeListId: null, followUps: [], dirtyDbIds: new Set<string>(), evictedDbIds: new Set<string>(),
  };
}

const THREE = [makeRecord({ id: "a" }), makeRecord({ id: "b" }), makeRecord({ id: "c" })];

describe("reducer db_records write ledger", () => {
  it("UPDATE_DB_RECORD dirties only the touched id", () => {
    const next = reducer(baseState(THREE), { type: "UPDATE_DB_RECORD", id: "b", updates: { notes: "x" } });
    expect([...next.dirtyDbIds]).toEqual(["b"]);
    expect(next.evictedDbIds.size).toBe(0);
  });

  it("bulk cases dirty only ids that actually exist in state", () => {
    const next = reducer(baseState(THREE), { type: "BULK_UPDATE_DB_STATUS", ids: ["a", "zzz"], status: "lead" });
    expect([...next.dirtyDbIds]).toEqual(["a"]);
  });

  it("dirty ids accumulate across actions until flushed", () => {
    let s = reducer(baseState(THREE), { type: "UPDATE_DB_RECORD", id: "a", updates: { notes: "1" } });
    s = reducer(s, { type: "UPDATE_DB_RECORD", id: "c", updates: { notes: "2" } });
    expect([...s.dirtyDbIds].sort()).toEqual(["a", "c"]);
    s = reducer(s, { type: "DB_WRITES_FLUSHED", dirty: ["a"], evicted: [] });
    expect([...s.dirtyDbIds]).toEqual(["c"]);
  });

  it("ADD_DB_RECORDS dirties net-new rows unless pristine (already server-side)", () => {
    const fresh = makeRecord({ id: "d" });
    expect([...reducer(baseState(THREE), { type: "ADD_DB_RECORDS", records: [fresh, THREE[0]] }).dirtyDbIds]).toEqual(["d"]);
    expect(reducer(baseState(THREE), { type: "ADD_DB_RECORDS", records: [fresh], pristine: true }).dirtyDbIds.size).toBe(0);
  });

  it("HYDRATE clears dirty and EVICTS (never deletes) rows the fetch did not return", () => {
    const dirty = { ...baseState(THREE), dirtyDbIds: new Set(["a"]) };
    const next = reducer(dirty, { type: "HYDRATE", data: { dbRecords: [THREE[1]] } });
    expect(next.dbRecords.map((r) => r.id)).toEqual(["b"]);
    expect(next.dirtyDbIds.size).toBe(0);
    expect([...next.evictedDbIds].sort()).toEqual(["a", "c"]);
  });

  it("RELEASE_DB_RECORDS drops rows locally and marks them evicted", () => {
    const next = reducer(baseState(THREE), { type: "RELEASE_DB_RECORDS", ids: ["c", "nope"] });
    expect(next.dbRecords.map((r) => r.id)).toEqual(["a", "b"]);
    expect([...next.evictedDbIds]).toEqual(["c"]);
  });

  it("DELETE_DB_RECORDS does not evict — the ref diff still drives the remote delete", () => {
    const next = reducer(baseState(THREE), { type: "DELETE_DB_RECORDS", ids: ["a"] });
    expect(next.evictedDbIds.size).toBe(0);
    expect(next.dirtyDbIds.size).toBe(0);
  });
});

describe("planDbRecordPersist", () => {
  it("upserts only dirty rows", () => {
    const state = reducer(baseState(THREE), { type: "UPDATE_DB_RECORD", id: "b", updates: { notes: "x" } });
    const plan = planDbRecordPersist({
      records: state.dbRecords, dirtyIds: state.dirtyDbIds, evictedIds: state.evictedDbIds,
      prevIds: new Set(["a", "b", "c"]),
    });
    expect(plan.upsert.map((r) => r.id)).toEqual(["b"]);
    expect(plan.upsert[0].notes).toBe("x");
    expect(plan.delete).toEqual([]);
  });

  it("deletes vanished ids EXCEPT evicted ones (working-set trim / release)", () => {
    const plan = planDbRecordPersist({
      records: [THREE[0]], dirtyIds: new Set(), evictedIds: new Set(["b"]),
      prevIds: new Set(["a", "b", "c"]),
    });
    expect(plan.delete).toEqual(["c"]);
    expect(plan.upsert).toEqual([]);
  });

  it("keeps the 25% safety brake and the RESET_ALL skip", () => {
    const prev = new Set(Array.from({ length: 200 }, (_, i) => `r${i}`));
    const braked = planDbRecordPersist({ records: [makeRecord({ id: "r0" })], dirtyIds: new Set(), evictedIds: new Set(), prevIds: prev });
    expect(braked.brakeTripped).toBe(true);
    expect(braked.delete).toEqual([]);
    const reset = planDbRecordPersist({ records: [], dirtyIds: new Set(), evictedIds: new Set(), prevIds: prev });
    expect(reset.resetSkipped).toBe(true);
    expect(reset.delete).toEqual([]);
  });

  it("a working-set hydrate that trims a cached full corpus deletes nothing remotely", () => {
    const cachedFull = Array.from({ length: 50 }, (_, i) => makeRecord({ id: `r${i}` }));
    const s0 = baseState(cachedFull);
    const s1 = reducer(s0, { type: "HYDRATE", data: { dbRecords: cachedFull.slice(0, 5) } });
    const plan = planDbRecordPersist({
      records: s1.dbRecords, dirtyIds: s1.dirtyDbIds, evictedIds: s1.evictedDbIds,
      prevIds: new Set(cachedFull.map((r) => r.id)),
    });
    expect(plan.delete).toEqual([]);
    expect(plan.upsert).toEqual([]);
    expect(plan.brakeTripped).toBe(false);
  });
});

describe("ProspectProvider persist effect (end to end)", () => {
  beforeEach(() => {
    for (const k of Object.keys(storageData)) delete storageData[k];
    storageData["bb-db-records"] = THREE;
    mockDb.dbRecords.upsert.mockClear();
    mockDb.dbRecords.delete.mockClear();
    mockDb.dbRecords.fetchAll.mockClear();
    mockDb.dbRecords.fetchWorkingSet.mockClear();
  });

  const wrapper = ({ children }: { children: ReactNode }) => <ProspectProvider>{children}</ProspectProvider>;

  it("a single UPDATE_DB_RECORD results in an upsert of exactly one row, and mount writes nothing back", async () => {
    const { result } = renderHook(() => useProspects(), { wrapper });
    await waitFor(() => expect(result.current.hydrated).toBe(true));
    // Previously the mount effect upserted the whole localStorage cache.
    expect(mockDb.dbRecords.upsert).not.toHaveBeenCalled();

    act(() => { result.current.dispatch({ type: "UPDATE_DB_RECORD", id: "b", updates: { notes: "edited" } }); });

    await waitFor(() => expect(mockDb.dbRecords.upsert).toHaveBeenCalledTimes(1));
    const rows = mockDb.dbRecords.upsert.mock.calls[0][0] as DbRecord[];
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("b");
    expect(rows[0].notes).toBe("edited");
    expect(mockDb.dbRecords.delete).not.toHaveBeenCalled();
    // Ledger cleared after the flush.
    await waitFor(() => expect(result.current.dirtyDbIds.size).toBe(0));
  });

  it("RELEASE_DB_RECORDS never issues a remote delete", async () => {
    const { result } = renderHook(() => useProspects(), { wrapper });
    await waitFor(() => expect(result.current.hydrated).toBe(true));
    act(() => { result.current.dispatch({ type: "RELEASE_DB_RECORDS", ids: ["c"] }); });
    await waitFor(() => expect(result.current.dbRecords.map((r) => r.id)).toEqual(["a", "b"]));
    await waitFor(() => expect(result.current.evictedDbIds.size).toBe(0));
    expect(mockDb.dbRecords.delete).not.toHaveBeenCalled();
    expect(mockDb.dbRecords.upsert).not.toHaveBeenCalled();
  });

  it("DELETE_DB_RECORDS still deletes remotely (semantics unchanged)", async () => {
    const { result } = renderHook(() => useProspects(), { wrapper });
    await waitFor(() => expect(result.current.hydrated).toBe(true));
    act(() => { result.current.dispatch({ type: "DELETE_DB_RECORDS", ids: ["a"] }); });
    await waitFor(() => expect(mockDb.dbRecords.delete).toHaveBeenCalledWith(["a"]));
    expect(mockDb.dbRecords.upsert).not.toHaveBeenCalled();
  });

  it('hydrationScope="working" calls fetchWorkingSet with the [-7, +14] day window and replaces the cache', async () => {
    mockDb.dbRecords.fetchWorkingSet.mockResolvedValueOnce([THREE[1]]);
    const workingWrapper = ({ children }: { children: ReactNode }) => (
      <ProspectProvider hydrationScope="working">{children}</ProspectProvider>
    );
    const { result } = renderHook(() => useProspects(), { wrapper: workingWrapper });
    await waitFor(() => expect(result.current.hydrated).toBe(true));
    expect(mockDb.dbRecords.fetchAll).not.toHaveBeenCalled();
    const opts = mockDb.dbRecords.fetchWorkingSet.mock.calls[0][0] as { fromDate: string; toDate: string };
    const days = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
    expect(days(opts.fromDate, opts.toDate)).toBe(21);
    await waitFor(() => expect(result.current.dbRecords.map((r) => r.id)).toEqual(["b"]));
    // Trimmed rows are evicted, not deleted, and nothing is written back.
    await waitFor(() => expect(result.current.evictedDbIds.size).toBe(0));
    expect(mockDb.dbRecords.delete).not.toHaveBeenCalled();
    expect(mockDb.dbRecords.upsert).not.toHaveBeenCalled();
  });
});
