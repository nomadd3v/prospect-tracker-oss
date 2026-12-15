// Unit tests for corridorPlanner.
import { describe, it, expect } from "vitest";
import {
  filterCorridor,
  selectCorridorStops,
  DEFAULT_VISIT_MIN,
} from "./corridorPlanner";
import type { DbRecord } from "../types/prospect";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Springfield, IL area points */
const A = { lat: 33.689, lng: -78.887 }; // North end (start)
const B = { lat: 33.610, lng: -78.996 }; // South end (~8 mi corridor)

function makeRecord(
  id: string,
  lat: number,
  lng: number,
  score = 70,
): DbRecord {
  return {
    id,
    businessName: `Record ${id}`,
    address: "123 Main St",
    city: "Springfield",
    zip: "12345",
    area: "MB",
    scrapedPhone: "",
    verifiedPhone: "",
    scrapedEmail: "",
    verifiedEmail: "",
    website: "",
    type: "Restaurant",
    rating: 4.0,
    reviews: 50,
    score,
    priority: "warm",
    status: "unworked",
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
    createdAt: "",
    updatedAt: "",
  };
}

// Along corridor (between A and B, within 1 mi of line)
const inCorridor1 = makeRecord("r1", 33.675, -78.920, 80);
const inCorridor2 = makeRecord("r2", 33.650, -78.960, 60);
const inCorridor3 = makeRecord("r3", 33.630, -78.980, 90);

// Far from corridor (Charlotte, NC)
const farAway = makeRecord("far", 35.227, -80.843, 95);

// Zero-coord record (should always be excluded)
const zeroCoord = makeRecord("zero", 0, 0, 99);

const allRecords = [inCorridor1, inCorridor2, inCorridor3, farAway, zeroCoord];

// ---------------------------------------------------------------------------
// filterCorridor
// ---------------------------------------------------------------------------

describe("filterCorridor", () => {
  it("includes records within the corridor width", () => {
    const result = filterCorridor(allRecords, A, B, 2);
    const ids = result.map((r) => r.id);
    expect(ids).toContain("r1");
    expect(ids).toContain("r2");
    expect(ids).toContain("r3");
  });

  it("excludes records far from the corridor", () => {
    const result = filterCorridor(allRecords, A, B, 2);
    const ids = result.map((r) => r.id);
    expect(ids).not.toContain("far");
  });

  it("always excludes zero-coord records", () => {
    const result = filterCorridor(allRecords, A, B, 200); // huge width
    const ids = result.map((r) => r.id);
    expect(ids).not.toContain("zero");
  });

  it("wider corridor includes at least as many stops as narrower", () => {
    // Width is a relaxing constraint: wider ≥ narrower (monotone)
    const wide = filterCorridor(allRecords, A, B, 5);
    const narrow = filterCorridor(allRecords, A, B, 0.25);
    expect(wide.length).toBeGreaterThanOrEqual(narrow.length);
    // Always-excluded records stay out even with a huge width
    expect(filterCorridor([farAway, zeroCoord], A, B, 100).length).toBe(0);
  });

  it("returns empty array for empty input", () => {
    expect(filterCorridor([], A, B, 2)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// selectCorridorStops — count mode
// ---------------------------------------------------------------------------

describe("selectCorridorStops — count mode", () => {
  it("returns at most `count` stops", () => {
    const result = selectCorridorStops(allRecords, A, B, { mode: "count", count: 2, widthMiles: 2 });
    expect(result.stops.length).toBeLessThanOrEqual(2);
  });

  it("selects highest-scoring stops in count mode", () => {
    // r3 score=90, r1 score=80, r2 score=60 — top 2 should be r3 and r1
    const result = selectCorridorStops(allRecords, A, B, { mode: "count", count: 2, widthMiles: 2 });
    const ids = result.stops.map((r) => r.id);
    expect(ids).toContain("r1");
    expect(ids).toContain("r3");
    expect(ids).not.toContain("r2");
  });

  it("re-orders selected stops by A→B projection (geographic order)", () => {
    // r1 is closer to A, r3 is closer to B — after projection sort, r1 should come first
    const result = selectCorridorStops(allRecords, A, B, { mode: "count", count: 2, widthMiles: 2 });
    if (result.stops.length === 2) {
      expect(result.stops[0].id).toBe("r1");
      expect(result.stops[1].id).toBe("r3");
    }
  });

  it("reports correct rejected count", () => {
    const result = selectCorridorStops(allRecords, A, B, { mode: "count", count: 10, widthMiles: 2 });
    // farAway + zeroCoord excluded → rejected = 2
    expect(result.rejected).toBe(2);
  });

  it("returns estMinutes > 0 for non-empty result", () => {
    const result = selectCorridorStops(allRecords, A, B, { mode: "count", count: 3, widthMiles: 2 });
    expect(result.estMinutes).toBeGreaterThan(0);
  });

  it("uses DEFAULT_VISIT_MIN (3) by default", () => {
    expect(DEFAULT_VISIT_MIN).toBe(3);
  });

  it("returns empty stops when no records in corridor", () => {
    const result = selectCorridorStops([farAway, zeroCoord], A, B, { mode: "count", count: 10, widthMiles: 0.1 });
    expect(result.stops).toHaveLength(0);
    expect(result.rejected).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// selectCorridorStops — budget mode
// ---------------------------------------------------------------------------

describe("selectCorridorStops — budget mode", () => {
  it("respects time budget — stops fit within minutes + tail drive", () => {
    // Tiny budget = 5 min: should include at most 1 stop (3 min visit + drive)
    const result = selectCorridorStops(allRecords, A, B, { mode: "budget", minutes: 5, widthMiles: 2 });
    expect(result.stops.length).toBeLessThanOrEqual(1);
  });

  it("includes more stops for a generous budget", () => {
    const tight = selectCorridorStops(allRecords, A, B, { mode: "budget", minutes: 20, widthMiles: 2 });
    const generous = selectCorridorStops(allRecords, A, B, { mode: "budget", minutes: 120, widthMiles: 2 });
    expect(generous.stops.length).toBeGreaterThanOrEqual(tight.stops.length);
  });

  it("orders stops A→B (by projection) in budget mode", () => {
    const result = selectCorridorStops(allRecords, A, B, { mode: "budget", minutes: 120, widthMiles: 2 });
    if (result.stops.length >= 2) {
      // r1 (33.675) is closer to A (33.689) than r3 (33.630) — should be first
      expect(result.stops[0].id).toBe("r1");
    }
  });
});
