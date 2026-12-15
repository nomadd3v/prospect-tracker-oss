// Unit tests for trackLocate.
import { describe, it, expect } from "vitest";
import { locateAt } from "./trackLocate";

const T0 = Date.parse("2026-09-20T14:00:00Z");
const pts = [
  { lat: 33.70, lng: -78.90, ts: "2026-09-20T14:00:00Z" },
  { lat: 33.72, lng: -78.92, ts: "2026-09-20T14:10:00Z" },
  { lat: 33.80, lng: -79.00, ts: "2026-09-20T15:00:00Z" },
];

describe("locateAt", () => {
  it("returns null for an empty trail", () => {
    expect(locateAt([], new Date(T0))).toBeNull();
  });

  it("uses the first point when the target is before the trail (within the gap)", () => {
    const r = locateAt(pts, new Date(T0 - 5 * 60_000));
    expect(r).toEqual({ lat: 33.70, lng: -78.90, gapMs: 5 * 60_000 });
  });

  it("uses the last point when the target is after the trail (within the gap)", () => {
    const r = locateAt(pts, new Date(T0 + 62 * 60_000));
    expect(r).toEqual({ lat: 33.80, lng: -79.00, gapMs: 2 * 60_000 });
  });

  it("interpolates linearly between bracketing points within the gap", () => {
    const r = locateAt(pts, new Date(T0 + 5 * 60_000));
    expect(r).not.toBeNull();
    expect(r!.lat).toBeCloseTo(33.71, 6);
    expect(r!.lng).toBeCloseTo(-78.91, 6);
    expect(r!.gapMs).toBe(5 * 60_000);
  });

  it("snaps to the nearest point when only one bracket is within the gap", () => {
    // 14:12 — before = 14:10 (2 min), after = 15:00 (48 min > 15 min gap).
    const r = locateAt(pts, new Date(T0 + 12 * 60_000));
    expect(r).toEqual({ lat: 33.72, lng: -78.92, gapMs: 2 * 60_000 });
  });

  it("returns null when the nearest breadcrumb is beyond the gap", () => {
    // 14:35 — 25 min from 14:10 and 25 min from 15:00.
    expect(locateAt(pts, new Date(T0 + 35 * 60_000))).toBeNull();
    // Custom gap accepts it.
    expect(locateAt(pts, new Date(T0 + 35 * 60_000), 30 * 60_000)).not.toBeNull();
  });

  it("returns an exact point for an exact timestamp hit", () => {
    const r = locateAt(pts, new Date(T0 + 10 * 60_000));
    expect(r).toEqual({ lat: 33.72, lng: -78.92, gapMs: 0 });
  });

  it("accepts epoch-ms timestamps and unsorted input", () => {
    const shuffled = [
      { lat: 1, lng: 1, ts: T0 + 20_000 },
      { lat: 0, lng: 0, ts: T0 },
    ];
    const r = locateAt(shuffled, new Date(T0 + 10_000));
    expect(r!.lat).toBeCloseTo(0.5);
    expect(r!.lng).toBeCloseTo(0.5);
  });
});

describe("locateAt dwell", () => {
  const pts = [
    { lat: 33.7349, lng: -78.8336, ts: "2026-08-26T17:50:54Z" },
    { lat: 33.80, lng: -78.70, ts: "2026-08-26T18:45:00Z" },
  ];
  it("falls back to the last breadcrumb before a tracking silence", () => {
    const r = locateAt(pts, new Date("2026-08-26T18:06:46Z"));
    expect(r).toMatchObject({ lat: 33.7349, lng: -78.8336, dwell: true });
    expect(r?.gapMs).toBe(952_000);
  });
  it("gives up when the silence exceeds maxDwellMs", () => {
    expect(locateAt(pts, new Date("2026-08-26T20:00:00Z"), 15 * 60_000, 60 * 60_000)).toBeNull();
  });
  it("does not dwell before the first breadcrumb", () => {
    expect(locateAt(pts, new Date("2026-08-26T17:00:00Z"))).toBeNull();
  });
});
