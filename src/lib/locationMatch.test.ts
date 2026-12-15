// Unit tests for locationMatch.
import { describe, it, expect } from "vitest";
import { deriveDwellClusters, dwellCandidates, type TrackPt } from "./locationMatch";

// Two real Metro Area spots, ~0.5 mi apart.
const SUNRISE = { lat: 33.5510, lng: -79.0440 };
const GOLDEN = { lat: 33.5575, lng: -79.0510 };

/** Build N points clustered at a location over `mins` minutes starting at `startIso`. */
function dwell(loc: { lat: number; lng: number }, startIso: string, mins: number, n = 6): TrackPt[] {
  const start = new Date(startIso).getTime();
  const out: TrackPt[] = [];
  for (let i = 0; i < n; i++) {
    const jitter = 0.0002 * (i % 2 ? 1 : -1); // ~70ft GPS wobble, within radius
    out.push({
      lat: loc.lat + jitter,
      lng: loc.lng + jitter,
      ts: new Date(start + (mins * 60_000 * i) / (n - 1)).toISOString(),
    });
  }
  return out;
}

/** A driving leg: points moving away, none dwelling. */
function drive(from: { lat: number; lng: number }, to: { lat: number; lng: number }, startIso: string, n = 5): TrackPt[] {
  const start = new Date(startIso).getTime();
  const out: TrackPt[] = [];
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    out.push({
      lat: from.lat + (to.lat - from.lat) * f,
      lng: from.lng + (to.lng - from.lng) * f,
      ts: new Date(start + i * 90_000).toISOString(), // 90s apart
    });
  }
  return out;
}

describe("deriveDwellClusters", () => {
  it("returns [] for an empty trail", () => {
    expect(deriveDwellClusters([])).toEqual([]);
  });

  it("finds one cluster for a clear ~8-min dwell", () => {
    const clusters = deriveDwellClusters(dwell(SUNRISE, "2026-05-30T14:30:00Z", 8));
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.durationMin).toBeGreaterThanOrEqual(4);
    expect(Math.abs(clusters[0]!.lat - SUNRISE.lat)).toBeLessThan(0.001);
  });

  it("ignores a drive-through (no dwell)", () => {
    expect(deriveDwellClusters(drive(SUNRISE, GOLDEN, "2026-05-30T15:00:00Z"))).toEqual([]);
  });

  it("ignores a too-short stop (< minDwellMin)", () => {
    expect(deriveDwellClusters(dwell(SUNRISE, "2026-05-30T14:30:00Z", 2))).toEqual([]);
  });

  it("splits two separated dwells, time-ordered", () => {
    const trail = [
      ...dwell(SUNRISE, "2026-05-30T14:30:00Z", 6),
      ...drive(SUNRISE, GOLDEN, "2026-05-30T14:40:00Z"),
      ...dwell(GOLDEN, "2026-05-30T14:50:00Z", 6),
    ];
    const clusters = deriveDwellClusters(trail);
    expect(clusters).toHaveLength(2);
    expect(clusters[0]!.startTs < clusters[1]!.startTs).toBe(true);
  });

  it("sorts unsorted input by ts internally", () => {
    const t = dwell(SUNRISE, "2026-05-30T14:30:00Z", 6);
    const shuffled = [t[3]!, t[0]!, t[5]!, t[1]!, t[4]!, t[2]!];
    expect(deriveDwellClusters(shuffled)).toHaveLength(1);
  });

  // The movement-filtered real trail often logs just an arrival point and a
  // near-departure point — duration must extend to the departure timestamp.
  it("detects a sparse 2-point dwell (arrival + near departure 10 min later)", () => {
    const trail: TrackPt[] = [
      { lat: SUNRISE.lat, lng: SUNRISE.lng, ts: "2026-05-30T14:30:00Z" }, // arrival
      // departure ~0.07 mi away (pulled out of the lot), 10 min later
      { lat: SUNRISE.lat + 0.001, lng: SUNRISE.lng + 0.0005, ts: "2026-05-30T14:40:00Z" },
    ];
    const clusters = deriveDwellClusters(trail);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.durationMin).toBeGreaterThanOrEqual(4);
  });

  it("does NOT invent a dwell from a far jump (drive-by, lone arrival point)", () => {
    const trail: TrackPt[] = [
      { lat: SUNRISE.lat, lng: SUNRISE.lng, ts: "2026-05-30T14:30:00Z" },
      // next point 2 mi away 10 min later → traveled, not dwelled
      { lat: SUNRISE.lat + 0.03, lng: SUNRISE.lng + 0.03, ts: "2026-05-30T14:40:00Z" },
    ];
    expect(deriveDwellClusters(trail)).toEqual([]);
  });
});

const stops = [
  { id: "hab", name: "Sunrise Cantina", lat: SUNRISE.lat, lng: SUNRISE.lng },
  { id: "gg", name: "Maple Griddle", lat: GOLDEN.lat, lng: GOLDEN.lng },
  { id: "nocoord", name: "Mystery Diner", lat: undefined, lng: undefined },
];

describe("rankStopsByDwell / dwellCandidates", () => {
  it("matches a dwell to the nearest stop", () => {
    const cands = dwellCandidates(dwell(SUNRISE, "2026-05-30T14:30:00Z", 8), stops);
    expect(cands).toHaveLength(1);
    expect(cands[0]!.stop.id).toBe("hab");
    expect(cands[0]!.distanceMi).toBeLessThan(0.15);
  });

  it("orders multiple matched dwells by arrival time", () => {
    const trail = [
      ...dwell(SUNRISE, "2026-05-30T14:30:00Z", 6),
      ...drive(SUNRISE, GOLDEN, "2026-05-30T14:40:00Z"),
      ...dwell(GOLDEN, "2026-05-30T14:50:00Z", 6),
    ];
    const cands = dwellCandidates(trail, stops);
    expect(cands.map((c) => c.stop.id)).toEqual(["hab", "gg"]);
  });

  it("omits a dwell with no stop within maxMatchMi", () => {
    const far = { lat: 34.2, lng: -77.9 }; // Wilmington, far from both stops
    expect(dwellCandidates(dwell(far, "2026-05-30T14:30:00Z", 8), stops)).toEqual([]);
  });

  it("ignores stops without coordinates (they stay in name search)", () => {
    const cands = dwellCandidates(dwell(SUNRISE, "2026-05-30T14:30:00Z", 8), stops);
    expect(cands.some((c) => c.stop.id === "nocoord")).toBe(false);
  });

  it("returns [] when there are no located stops", () => {
    const noCoordStops = [{ id: "x", name: "X", lat: null, lng: null }];
    expect(dwellCandidates(dwell(SUNRISE, "2026-05-30T14:30:00Z", 8), noCoordStops)).toEqual([]);
  });

  it("de-dupes to one entry per stop (earliest dwell wins)", () => {
    // Visit Sunrise Cantina, leave, come back later — one candidate, earliest time.
    const trail = [
      ...dwell(SUNRISE, "2026-05-30T14:30:00Z", 6),
      ...drive(SUNRISE, GOLDEN, "2026-05-30T14:40:00Z"),
      ...dwell(SUNRISE, "2026-05-30T16:00:00Z", 6),
    ];
    const cands = dwellCandidates(trail, stops);
    expect(cands.filter((c) => c.stop.id === "hab")).toHaveLength(1);
    expect(cands.find((c) => c.stop.id === "hab")!.startTs).toContain("14:30");
  });
});

/** A transistorsoft-style trail: arrival flag, heartbeat, departure flag. */
function flagged(loc: { lat: number; lng: number }, arriveIso: string, mins: number): TrackPt[] {
  const t = new Date(arriveIso).getTime();
  return [
    { ...loc, ts: new Date(t).toISOString(), moving: false },
    { lat: loc.lat + 0.0001, lng: loc.lng, ts: new Date(t + (mins / 2) * 60_000).toISOString(), hb: true },
    { lat: loc.lat + 0.0004, lng: loc.lng, ts: new Date(t + mins * 60_000).toISOString(), moving: true },
  ];
}

describe("motion-flagged trails", () => {
  it("reads a dwell from arrival → departure flags", () => {
    const c = deriveDwellClusters(flagged(SUNRISE, "2026-09-10T14:30:00Z", 3));
    expect(c).toHaveLength(1);
    expect(c[0]!.startTs).toBe("2026-09-10T14:30:00.000Z");
    expect(c[0]!.durationMin).toBe(3);
    expect(c[0]!.pointCount).toBe(2); // departure fix excluded from the centroid
  });

  it("does not infer dwells from geometry when flags are present", () => {
    // A slow unflagged crawl that geometry alone would call a dwell.
    const trail = [
      ...dwell(GOLDEN, "2026-09-10T13:00:00Z", 10),
      ...flagged(SUNRISE, "2026-09-10T14:30:00Z", 5),
    ];
    const c = deriveDwellClusters(trail);
    expect(c).toHaveLength(1);
    expect(c[0]!.startTs).toContain("14:30");
  });

  it("keeps a dwell still open at trail end", () => {
    const [arrive, hb] = flagged(SUNRISE, "2026-09-10T14:30:00Z", 10);
    const c = deriveDwellClusters([arrive!, hb!]);
    expect(c).toHaveLength(1);
    expect(c[0]!.durationMin).toBe(5);
  });

  it("ranks the stop spanning the recording start first", () => {
    const trail = [
      ...flagged(SUNRISE, "2026-09-10T14:30:00Z", 6),
      ...flagged(GOLDEN, "2026-09-10T15:00:00Z", 8),
    ];
    const cands = dwellCandidates(trail, stops, { recordedAt: "2026-09-10T15:03:00Z" });
    expect(cands.map((c) => c.stop.id)).toEqual(["gg", "hab"]);
    expect(cands[0]!.atRecording).toBe(true);
    expect(cands[1]!.atRecording).toBeUndefined();
  });

  it("tolerates a recording started just before the arrival flag", () => {
    const cands = dwellCandidates(flagged(GOLDEN, "2026-09-10T15:00:00Z", 8), stops, {
      recordedAt: "2026-09-10T14:57:00Z",
    });
    expect(cands[0]!.atRecording).toBe(true);
  });

  it("prefers the revisit the recording was made at", () => {
    const trail = [
      ...flagged(SUNRISE, "2026-09-10T14:30:00Z", 6),
      ...flagged(SUNRISE, "2026-09-10T16:00:00Z", 6),
    ];
    const cands = dwellCandidates(trail, stops, { recordedAt: "2026-09-10T16:02:00Z" });
    expect(cands).toHaveLength(1);
    expect(cands[0]!.startTs).toContain("16:00");
  });
});
