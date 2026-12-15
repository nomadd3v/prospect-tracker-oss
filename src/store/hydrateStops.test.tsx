// Tests that hydrating from the server never drops locally created stops.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

// Regression: voice-memo stops vanished. HYDRATE replaced local
// canvass stops with a snapshot fetched BEFORE the stop was created, and the
// persist effect's prev-vs-curr diff then DELETED the stop remotely.

const { mockDb, storageData, gate } = vi.hoisted(() => {
  const storageData: Record<string, unknown> = {};
  const gate: { release: (rows: unknown[]) => void } = { release: () => {} };
  const mockDb = {
    leads: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
    canvass: {
      fetchAll: vi.fn(() => new Promise<unknown[]>((res) => { gate.release = res; })),
      upsert: vi.fn(async (_r: unknown) => {}),
      delete: vi.fn(async (_i: unknown) => {}),
    },
    dbRecords: {
      fetchAll: vi.fn(async () => null),
      fetchWorkingSet: vi.fn(async () => null),
      upsert: vi.fn(async () => {}),
      delete: vi.fn(async () => {}),
    },
    dayLogs: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
    blocklist: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
    lists: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn(), updateRecordListIds: vi.fn() },
    followUps: { fetchAll: vi.fn(async () => null), upsert: vi.fn(), delete: vi.fn() },
  };
  return { mockDb, storageData, gate };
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

import { mergeHydratedStops, ProspectProvider, useProspects } from "./ProspectStore";
import type { CanvassStop } from "../types/prospect";

function stop(over: Partial<CanvassStop> = {}): CanvassStop {
  return {
    id: "s1", name: "Old Stop", address: "", city: "", state: "", zip: "", phone: "", email: "", website: "",
    status: "not_visited", date: "2026-10-29", priority: 1, notes: "", notesLog: [], history: [],
    followUpDate: "", fromDbId: "", convertedLeadId: "", createdAt: "2026-10-29T10:00:00.000Z",
    updatedAt: "2026-10-29T10:00:00.000Z", ...over,
  } as CanvassStop;
}

describe("mergeHydratedStops", () => {
  it("keeps local-only stops that the snapshot does not have", () => {
    const merged = mergeHydratedStops([stop({ id: "new" })], [stop({ id: "old" })]);
    expect(merged.map((s) => s.id).sort()).toEqual(["new", "old"]);
  });
  it("remote wins on a tie, a newer local edit wins over an older snapshot", () => {
    const remote = stop({ name: "remote" });
    expect(mergeHydratedStops([stop({ name: "local" })], [remote])[0].name).toBe("remote");
    const newer = stop({ name: "local-newer", updatedAt: "2026-10-29T11:00:00.000Z" });
    expect(mergeHydratedStops([newer], [remote])[0].name).toBe("local-newer");
  });
});

describe("ProspectProvider hydration race (end to end)", () => {
  beforeEach(() => {
    for (const k of Object.keys(storageData)) delete storageData[k];
    mockDb.canvass.upsert.mockClear();
    mockDb.canvass.delete.mockClear();
    mockDb.canvass.fetchAll.mockClear();
  });
  const wrapper = ({ children }: { children: ReactNode }) => <ProspectProvider>{children}</ProspectProvider>;

  it("a stop added while the hydrate fetch is in flight survives and is never remotely deleted", async () => {
    const { result } = renderHook(() => useProspects(), { wrapper });
    act(() => {
      result.current.dispatch({
        type: "ADD_STOP",
        id: "memo-stop",
        stop: { name: "Querétanita", address: "", city: "", state: "", zip: "", phone: "", email: "", website: "",
          status: "not_visited", date: "2026-10-29", priority: 999, notes: "", followUpDate: "", fromDbId: "" },
      });
    });
    // Snapshot was taken before the stop existed.
    await act(async () => { gate.release([stop({ id: "other" })]); });
    await waitFor(() => expect(result.current.hydrated).toBe(true));
    expect(result.current.canvassStops.map((s) => s.id).sort()).toEqual(["memo-stop", "other"]);
    const deleted = mockDb.canvass.delete.mock.calls.flatMap((c) => c[0] as string[]);
    expect(deleted).not.toContain("memo-stop");
    // ...and the persist effect re-pushes it.
    const upserted = mockDb.canvass.upsert.mock.calls.flatMap((c) => (c[0] as CanvassStop[]).map((s) => s.id));
    expect(upserted).toContain("memo-stop");
  });
});
