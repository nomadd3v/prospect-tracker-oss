// Unit tests for weekPlanner.
import { describe, it, expect } from "vitest";
import { autoAssignDay, autoFillWeek } from "./weekPlanner";
import type { DbRecord } from "../types/prospect";

function makeRecord(id: string, lat: number, lng: number): DbRecord {
  return {
    id,
    businessName: `Test ${id}`,
    address: "",
    city: "Test",
    zip: "00000",
    area: "Test Area",
    scrapedPhone: "",
    verifiedPhone: "",
    scrapedEmail: "",
    verifiedEmail: "",
    website: "",
    type: "",
    rating: 4.0,
    reviews: 10,
    score: 70,
    priority: "warm" as const,
    status: "unworked" as const,
    dayAssigned: "",
    scrapedContactName: "",
    verifiedContactName: "",
    scrapedContactTitle: "",
    verifiedContactTitle: "",
    notes: "",
    menuLink: "",
    cooldownDate: "",
    droppedCount: 0,
    tags: [],
    lat,
    lng,
    referralSource: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

describe("autoAssignDay", () => {
  it("assigns up to n records from a pool", () => {
    const records = [
      makeRecord("a", 33.68, -78.88),
      makeRecord("b", 33.681, -78.881),
      makeRecord("c", 33.682, -78.882),
    ];
    const result = autoAssignDay(records, "Mon", 2, "all", new Set());
    expect(result.assignments.length).toBeLessThanOrEqual(2);
    expect(result.assignments.every((a) => a.day === "Mon")).toBe(true);
  });

  it("reports skipped records with no coordinates", () => {
    const records = [
      makeRecord("a", 0, 0),
      makeRecord("b", 0, 0),
      makeRecord("c", 33.68, -78.88),
    ];
    const result = autoAssignDay(records, "Mon", 5, "all", new Set());
    expect(result.skippedNoCoords).toBe(2);
  });

  it("respects excludeIds", () => {
    const records = [
      makeRecord("a", 33.68, -78.88),
      makeRecord("b", 33.681, -78.881),
    ];
    const result = autoAssignDay(records, "Mon", 5, "all", new Set(["a"]));
    expect(result.assignments.find((a) => a.id === "a")).toBeUndefined();
  });

  it("respects area filter", () => {
    const records = [
      makeRecord("a", 33.68, -78.88),
      { ...makeRecord("b", 33.681, -78.881), area: "Other Area" },
    ];
    const result = autoAssignDay(records, "Mon", 5, "Test Area", new Set());
    expect(result.assignments.every((a) => a.id !== "b")).toBe(true);
  });
});

describe("autoFillWeek", () => {
  it("accumulates skipped count across all days", () => {
    // 3 records with no coords + 15 with coords (enough for 3/day * 5 days)
    const records = [
      makeRecord("nocoord1", 0, 0),
      makeRecord("nocoord2", 0, 0),
      makeRecord("nocoord3", 0, 0),
      ...Array.from({ length: 15 }, (_, i) =>
        makeRecord(`r${i}`, 33.68 + i * 0.001, -78.88 + i * 0.001)
      ),
    ];

    const result = autoFillWeek(records, 3, "all");
    // Should accumulate skipped across 5 days. Since noCoords count is checked
    // against the same pool each day (minus excludes), the total should be > 3
    // because it's counted per-day and summed (not max).
    expect(result.skippedNoCoords).toBeGreaterThan(3);
  });

  it("assigns records across 5 days", () => {
    const records = Array.from({ length: 25 }, (_, i) =>
      makeRecord(`r${i}`, 33.68 + i * 0.001, -78.88 + i * 0.001)
    );
    const result = autoFillWeek(records, 5, "all");
    const days = new Set(result.assignments.map((a) => a.day));
    expect(days.size).toBe(5);
  });

  it("does not assign same record to multiple days", () => {
    const records = Array.from({ length: 10 }, (_, i) =>
      makeRecord(`r${i}`, 33.68 + i * 0.001, -78.88 + i * 0.001)
    );
    const result = autoFillWeek(records, 2, "all");
    const ids = result.assignments.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
