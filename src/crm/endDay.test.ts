/**
 * endDay.test.ts — Unit tests for end-of-day business logic.
 *
 * Tests are pure (no React, no DOM, no Supabase) because all side effects
 * were extracted into endDay.ts helper functions.
 */

import { describe, it, expect } from "vitest";
import { buildEndDayPlan, computeDaySummary, isFollowUpStatus } from "./endDay";
import type { CanvassStop } from "../types/prospect";

// ---------------------------------------------------------------------------
// Fixture factory
// ---------------------------------------------------------------------------

const NOW = "2026-04-15T00:00:00.000Z";
const TODAY = "2026-04-15";

function makeStop(overrides: Partial<CanvassStop>): CanvassStop {
  return {
    id: `stop-${Math.random().toString(36).slice(2)}`,
    name: "Test Restaurant",
    address: "123 Main St",
    city: "Anytown",
    state: "TX",
    zip: "78701",
    phone: "512-555-0100",
    email: "",
    website: "",
    status: "not_visited",
    date: TODAY,
    priority: 0,
    notes: "",
    notesLog: [],
    history: [],
    followUpDate: "",
    fromDbId: "",
    convertedLeadId: "",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// computeDaySummary
// ---------------------------------------------------------------------------

describe("computeDaySummary", () => {
  it("returns zeroes for an empty stop list", () => {
    const s = computeDaySummary([]);
    expect(s).toEqual({
      total: 0, visited: 0, converted: 0,
      noAnswers: 0, notInterested: 0, comeBack: 0, notVisited: 0,
    });
  });

  it("counts each status bucket correctly", () => {
    const stops = [
      makeStop({ status: "not_visited" }),
      makeStop({ status: "no_answer" }),
      makeStop({ status: "not_interested" }),
      makeStop({ status: "come_back" }),
      makeStop({ status: "dmu_unavailable" }),
      makeStop({ status: "converted" }),
      makeStop({ status: "dropped_folder" }),
    ];
    const s = computeDaySummary(stops);
    expect(s.total).toBe(7);
    expect(s.visited).toBe(6); // everything except not_visited
    expect(s.converted).toBe(1);
    expect(s.noAnswers).toBe(1);
    expect(s.notInterested).toBe(1);
    expect(s.comeBack).toBe(2); // come_back + dmu_unavailable
    expect(s.notVisited).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// buildEndDayPlan — toFollowUp
// ---------------------------------------------------------------------------

describe("buildEndDayPlan — come-back stops", () => {
  it("only come_back and dmu_unavailable stops go into toFollowUp", () => {
    const cbl = makeStop({ status: "come_back" });
    const dmu = makeStop({ status: "dmu_unavailable" });
    const notVis = makeStop({ status: "not_visited" });
    const noAns = makeStop({ status: "no_answer" });
    const notInt = makeStop({ status: "not_interested" });

    const plan = buildEndDayPlan([cbl, dmu, notVis, noAns, notInt], TODAY);

    expect(plan.toFollowUp).toHaveLength(2);
    const followUpIds = plan.toFollowUp.map((f) => f.id);
    expect(followUpIds).toContain(cbl.id);
    expect(followUpIds).toContain(dmu.id);

    // Non-follow-up stops are NOT in toFollowUp
    expect(followUpIds).not.toContain(notVis.id);
    expect(followUpIds).not.toContain(noAns.id);
    expect(followUpIds).not.toContain(notInt.id);
  });

  it("sets followUpDate to today for follow-up stops", () => {
    const cbl = makeStop({ status: "come_back" });
    const plan = buildEndDayPlan([cbl], TODAY);
    expect(plan.toFollowUp[0].followUpDate).toBe(TODAY);
  });

  it("does NOT delete come_back / dmu_unavailable stops", () => {
    const cbl = makeStop({ status: "come_back" });
    const dmu = makeStop({ status: "dmu_unavailable" });
    const plan = buildEndDayPlan([cbl, dmu], TODAY);
    expect(plan.toDelete).not.toContain(cbl.id);
    expect(plan.toDelete).not.toContain(dmu.id);
  });
});

// ---------------------------------------------------------------------------
// buildEndDayPlan — toDelete
// ---------------------------------------------------------------------------

describe("buildEndDayPlan — stops to delete", () => {
  it("deletes not_visited, no_answer, and not_interested stops", () => {
    const notVis = makeStop({ status: "not_visited" });
    const noAns = makeStop({ status: "no_answer" });
    const notInt = makeStop({ status: "not_interested" });

    const plan = buildEndDayPlan([notVis, noAns, notInt], TODAY);

    expect(plan.toDelete).toContain(notVis.id);
    expect(plan.toDelete).toContain(noAns.id);
    expect(plan.toDelete).toContain(notInt.id);
  });

  it("does NOT delete converted or dropped_folder stops", () => {
    const converted = makeStop({ status: "converted" });
    const dropped = makeStop({ status: "dropped_folder" });

    const plan = buildEndDayPlan([converted, dropped], TODAY);

    expect(plan.toDelete).not.toContain(converted.id);
    expect(plan.toDelete).not.toContain(dropped.id);
  });
});

// ---------------------------------------------------------------------------
// buildEndDayPlan — dbUpdates
// ---------------------------------------------------------------------------

describe("buildEndDayPlan — DB record updates", () => {
  it("returns no dbUpdates when fromDbId is empty", () => {
    const stop = makeStop({ status: "not_visited", fromDbId: "" });
    const plan = buildEndDayPlan([stop], TODAY);
    expect(plan.dbUpdates).toHaveLength(0);
  });

  it("marks not_visited DB record as unworked and clears dayAssigned", () => {
    const stop = makeStop({ status: "not_visited", fromDbId: "place-abc" });
    const plan = buildEndDayPlan([stop], TODAY);
    const update = plan.dbUpdates.find((u) => u.id === "place-abc");
    expect(update).toBeDefined();
    expect(update?.updates.status).toBe("unworked");
    expect(update?.updates.dayAssigned).toBe("");
  });

  it("marks no_answer DB record as unworked and appends a note", () => {
    const stop = makeStop({
      status: "no_answer",
      fromDbId: "place-xyz",
      notes: "existing note",
    });
    const plan = buildEndDayPlan([stop], TODAY);
    const update = plan.dbUpdates.find((u) => u.id === "place-xyz");
    expect(update?.updates.status).toBe("unworked");
    expect(update?.updates.notes).toContain("No answer");
    expect(update?.updates.notes).toContain("existing note");
  });

  it("sets a 30-day cooldownDate for not_interested stops", () => {
    const stop = makeStop({ status: "not_interested", fromDbId: "place-ni" });
    const plan = buildEndDayPlan([stop], TODAY);
    const update = plan.dbUpdates.find((u) => u.id === "place-ni");
    expect(update?.updates.cooldownDate).toBeDefined();
    // Cooldown must be after today
    const cooldown = update?.updates.cooldownDate;
    expect(typeof cooldown === "string" && cooldown > TODAY).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// isFollowUpStatus
// ---------------------------------------------------------------------------

describe("isFollowUpStatus", () => {
  it("returns true for come_back and dmu_unavailable", () => {
    expect(isFollowUpStatus("come_back")).toBe(true);
    expect(isFollowUpStatus("dmu_unavailable")).toBe(true);
  });

  it("returns false for all other statuses", () => {
    const others = [
      "not_visited", "no_answer", "not_interested",
      "converted", "dropped_folder", "wrong_type",
      "permanently_closed", "duplicate", "already_customer",
    ] as const;
    for (const s of others) {
      expect(isFollowUpStatus(s)).toBe(false);
    }
  });
});
