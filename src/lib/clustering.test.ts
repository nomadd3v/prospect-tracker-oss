// Unit tests for clustering.
import { describe, it, expect } from "vitest";
import { haversine, findDensestAnchor, recordsInRadius } from "./clustering";

describe("haversine", () => {
  it("returns 0 for same point", () => {
    expect(haversine(33.68, -78.88, 33.68, -78.88)).toBe(0);
  });

  it("calculates reasonable distance for nearby points", () => {
    // Springfield to Fairview (~30 miles)
    const d = haversine(33.6891, -78.8867, 33.3696, -79.2948);
    expect(d).toBeGreaterThan(25);
    expect(d).toBeLessThan(40);
  });

  it("handles antipodal points", () => {
    // North pole to south pole = ~12,430 miles
    const d = haversine(90, 0, -90, 0);
    expect(d).toBeGreaterThan(12000);
    expect(d).toBeLessThan(13000);
  });
});

describe("findDensestAnchor", () => {
  it("returns null for empty array", () => {
    expect(findDensestAnchor([], 1)).toBeNull();
  });

  it("returns the point with most neighbors", () => {
    const points = [
      { lat: 33.68, lng: -78.88, id: "a" },  // cluster center
      { lat: 33.681, lng: -78.881, id: "b" }, // very close to a
      { lat: 33.682, lng: -78.882, id: "c" }, // very close to a
      { lat: 40.0, lng: -74.0, id: "d" },     // far away, alone
    ];
    const anchor = findDensestAnchor(points, 1);
    expect(anchor).not.toBeNull();
    expect(["a", "b", "c"]).toContain(anchor!.id);
  });

  it("returns first element for single-point array", () => {
    const points = [{ lat: 33.68, lng: -78.88 }];
    expect(findDensestAnchor(points, 1)).toBe(points[0]);
  });
});

describe("recordsInRadius", () => {
  const points = [
    { lat: 33.68, lng: -78.88, id: "a" },
    { lat: 33.681, lng: -78.881, id: "b" },
    { lat: 40.0, lng: -74.0, id: "c" },
  ];

  it("filters to only nearby points", () => {
    const nearby = recordsInRadius(points, 33.68, -78.88, 1);
    expect(nearby.length).toBe(2);
    expect(nearby.find((p) => p.id === "c")).toBeUndefined();
  });

  it("sorts by distance (closest first)", () => {
    const nearby = recordsInRadius(points, 33.68, -78.88, 1);
    expect(nearby[0].id).toBe("a");
  });

  it("returns empty for points all out of radius", () => {
    const result = recordsInRadius(points, 0, 0, 0.1);
    expect(result.length).toBe(0);
  });
});
