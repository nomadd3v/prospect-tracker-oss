import { describe, it, expect, vi } from "vitest";

// Module-level mocks must precede imports that depend on them
vi.mock("../lib/supabase", () => ({
  isSupabaseEnabled: () => false,
  db: {},
}));
vi.mock("../lib/storage", () => ({
  loadFromStorage: () => [],
  saveToStorage: () => {},
}));
vi.mock("../lib/clustering", () => ({
  haversine: () => 999, // always far apart (no dedup trigger)
}));

import { reducer } from "./ProspectStore";
import type { CanvassStop, AccountFollowUp } from "../types/prospect";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

// Use local date to match localTodayStr() in the store — UTC date diverges after 19:00 CDT
const _d = new Date();
const today = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, "0")}-${String(_d.getDate()).padStart(2, "0")}`;

function makeStop(overrides?: Partial<CanvassStop>): CanvassStop {
  return {
    id: "stop-1",
    name: "Test Restaurant",
    address: "123 Main St",
    city: "Nashville",
    state: "TN",
    zip: "37201",
    phone: "615-555-0101",
    email: "",
    website: "",
    status: "not_visited",
    date: today,
    priority: 0,
    notes: "",
    notesLog: [],
    history: [],
    followUpDate: "",
    fromDbId: "db-1",
    convertedLeadId: "",
    createdAt: today,
    updatedAt: today,
    ...overrides,
  };
}

function baseState() {
  return {
    leads: [],
    canvassStops: [makeStop()],
    dbRecords: [],
    dayLogs: [],
    blocklist: [],
    lists: [],
    activeListId: null,
    followUps: [] as AccountFollowUp[],
    dirtyDbIds: new Set<string>(),
    evictedDbIds: new Set<string>(),
  };
}

// ---------------------------------------------------------------------------
// UPDATE_STOP_STATUS → auto follow-up
// ---------------------------------------------------------------------------

describe("UPDATE_STOP_STATUS auto-follow-up creation", () => {
  it("creates a call follow-up when status → come_back", () => {
    const next = reducer(baseState(), {
      type: "UPDATE_STOP_STATUS",
      id: "stop-1",
      status: "come_back",
    });
    expect(next.followUps).toHaveLength(1);
    const fu = next.followUps[0];
    expect(fu.type).toBe("call");
    expect(fu.dbRecordId).toBe("db-1");
    expect(fu.canvassStopId).toBe("stop-1");
    expect(fu.completed).toBe(false);
    // Date should be +1 day from today
    const expectedDate = new Date(today + "T00:00:00");
    expectedDate.setDate(expectedDate.getDate() + 1);
    const expected = expectedDate.toISOString().slice(0, 10);
    expect(fu.date).toBe(expected);
  });

  it("creates a call follow-up when status → dmu_unavailable", () => {
    const next = reducer(baseState(), {
      type: "UPDATE_STOP_STATUS",
      id: "stop-1",
      status: "dmu_unavailable",
    });
    expect(next.followUps).toHaveLength(1);
    expect(next.followUps[0].type).toBe("call");
  });

  it("creates an email follow-up (+3 days) when status → dropped_folder", () => {
    const next = reducer(baseState(), {
      type: "UPDATE_STOP_STATUS",
      id: "stop-1",
      status: "dropped_folder",
    });
    expect(next.followUps).toHaveLength(1);
    const fu = next.followUps[0];
    expect(fu.type).toBe("email");
    const expectedDate = new Date(today + "T00:00:00");
    expectedDate.setDate(expectedDate.getDate() + 3);
    expect(fu.date).toBe(expectedDate.toISOString().slice(0, 10));
  });

  it("does NOT create a follow-up for non-triggering statuses", () => {
    for (const status of ["no_answer", "not_interested", "wrong_type", "permanently_closed"] as const) {
      const next = reducer(baseState(), { type: "UPDATE_STOP_STATUS", id: "stop-1", status });
      expect(next.followUps).toHaveLength(0);
    }
  });

  it("skips auto-create when an open follow-up of the same type+stop already exists", () => {
    const existing: AccountFollowUp = {
      id: "fu-existing",
      dbRecordId: "db-1",
      canvassStopId: "stop-1",
      type: "call",
      date: today,
      note: "",
      completed: false,
      createdAt: today,
      updatedAt: today,
    };
    const stateWithFu = { ...baseState(), followUps: [existing] };
    const next = reducer(stateWithFu, {
      type: "UPDATE_STOP_STATUS",
      id: "stop-1",
      status: "come_back",
    });
    // Should still be 1 (no duplicate added)
    expect(next.followUps).toHaveLength(1);
    expect(next.followUps[0].id).toBe("fu-existing");
  });

  it("does NOT create a follow-up when the stop has no fromDbId", () => {
    const stopWithoutDb = makeStop({ fromDbId: "" });
    const state = { ...baseState(), canvassStops: [stopWithoutDb] };
    const next = reducer(state, {
      type: "UPDATE_STOP_STATUS",
      id: "stop-1",
      status: "come_back",
    });
    expect(next.followUps).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// CONVERT_STOP_TO_LEAD → auto follow-up
// ---------------------------------------------------------------------------

describe("CONVERT_STOP_TO_LEAD auto-follow-up creation", () => {
  it("creates a call_text follow-up linked to both lead and db_record", () => {
    const next = reducer(baseState(), {
      type: "CONVERT_STOP_TO_LEAD",
      stopId: "stop-1",
      lead: {
        name: "Test Restaurant",
        contact: "",
        phone: "615-555-0101",
        email: "",
        address: "123 Main St",
        city: "Nashville",
        state: "TN",
        zip: "37201",
        type: "Restaurant",
        value: 0,
        monthlyRecurring: 0,
        source: "canvass",
        priority: "warm",
        stage: "new",
        notes: "",
        website: "",
        menuLink: "",
        owner: "",
        followUpDate: "",
        lastContact: "",
        lostReason: "",
        referredBy: "",
        tags: [],
      },
    });
    expect(next.followUps).toHaveLength(1);
    const fu = next.followUps[0];
    expect(fu.type).toBe("call");
    expect(fu.dbRecordId).toBe("db-1");
    expect(fu.canvassStopId).toBe("stop-1");
    expect(fu.leadId).toBe(next.leads[0].id);
    expect(fu.note).toContain("Converted from canvass");
    expect(fu.completed).toBe(false);
  });

  it("marks the canvass stop as converted", () => {
    const next = reducer(baseState(), {
      type: "CONVERT_STOP_TO_LEAD",
      stopId: "stop-1",
      lead: {
        name: "Test Restaurant",
        contact: "", phone: "", email: "",
        address: "", city: "", state: "", zip: "",
        type: "Restaurant", value: 0, monthlyRecurring: 0,
        source: "canvass", priority: "warm", stage: "new", notes: "",
        website: "", menuLink: "", owner: "",
        followUpDate: "", lastContact: "", lostReason: "", referredBy: "",
        tags: [],
      },
    });
    const convertedStop = next.canvassStops.find((s) => s.id === "stop-1");
    expect(convertedStop?.status).toBe("converted");
    expect(convertedStop?.convertedLeadId).toBe(next.leads[0].id);
  });
});

// ---------------------------------------------------------------------------
// ADD_ACCOUNT_FOLLOW_UP / COMPLETE / RESCHEDULE / DELETE
// ---------------------------------------------------------------------------

describe("account follow-up CRUD actions", () => {
  const seedFu: AccountFollowUp = {
    id: "fu-1",
    dbRecordId: "db-1",
    type: "email",
    date: today,
    note: "check in",
    completed: false,
    createdAt: today,
    updatedAt: today,
  };

  it("ADD_ACCOUNT_FOLLOW_UP inserts a new follow-up", () => {
    const next = reducer(baseState(), {
      type: "ADD_ACCOUNT_FOLLOW_UP",
      followUp: { dbRecordId: "db-1", type: "social", date: today, note: "", completed: false },
    });
    expect(next.followUps).toHaveLength(1);
    expect(next.followUps[0].type).toBe("social");
    expect(next.followUps[0].id).toBeDefined();
  });

  it("COMPLETE_ACCOUNT_FOLLOW_UP marks completed and sets completedAt", () => {
    const state = { ...baseState(), followUps: [seedFu] };
    const next = reducer(state, { type: "COMPLETE_ACCOUNT_FOLLOW_UP", id: "fu-1" });
    expect(next.followUps[0].completed).toBe(true);
    expect(next.followUps[0].completedAt).toBeDefined();
  });

  it("RESCHEDULE_ACCOUNT_FOLLOW_UP updates the date", () => {
    const state = { ...baseState(), followUps: [seedFu] };
    const next = reducer(state, { type: "RESCHEDULE_ACCOUNT_FOLLOW_UP", id: "fu-1", date: "2099-12-31" });
    expect(next.followUps[0].date).toBe("2099-12-31");
  });

  it("DELETE_ACCOUNT_FOLLOW_UP removes the follow-up", () => {
    const state = { ...baseState(), followUps: [seedFu] };
    const next = reducer(state, { type: "DELETE_ACCOUNT_FOLLOW_UP", id: "fu-1" });
    expect(next.followUps).toHaveLength(0);
  });

  it("STAMP_AGING_WARNED sets agingWarnedAt", () => {
    const state = { ...baseState(), followUps: [seedFu] };
    const next = reducer(state, { type: "STAMP_AGING_WARNED", id: "fu-1" });
    expect(next.followUps[0].agingWarnedAt).toBeDefined();
    expect(next.followUps[0].completed).toBe(false);
  });

  it("UPDATE_FOLLOW_UP_NOTE appends to existing note", () => {
    const state = { ...baseState(), followUps: [seedFu] };
    const next = reducer(state, { type: "UPDATE_FOLLOW_UP_NOTE", id: "fu-1", note: "outcome added" });
    expect(next.followUps[0].note).toBe("check in\noutcome added");
  });
});
