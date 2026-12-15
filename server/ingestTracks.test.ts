import { describe, it, expect } from "vitest";
import {
  parseLocations,
  toIngestPoint,
  mapPoints,
  localDateOf,
  groupByLocalDate,
  isAuthorized,
  type IngestPoint,
} from "./ingestTracks.js";

describe("parseLocations", () => {
  it("unwraps a single { location: obj }", () => {
    expect(parseLocations({ location: { lat: 1, lng: 2, ts: "x" } })).toHaveLength(1);
  });
  it("unwraps a batched { location: [obj, obj] }", () => {
    expect(parseLocations({ location: [{}, {}] })).toHaveLength(2);
  });
  it("accepts { locations: [...] } too", () => {
    expect(parseLocations({ locations: [{}] })).toHaveLength(1);
  });
  it("returns [] for garbage", () => {
    expect(parseLocations(null)).toEqual([]);
    expect(parseLocations("nope")).toEqual([]);
    expect(parseLocations({})).toEqual([]);
  });
});

describe("toIngestPoint — heartbeat / motion provenance", () => {
  it("tags a fix carrying extras.hb=true as a heartbeat point and keeps is_moving", () => {
    const p = toIngestPoint({
      coords: { latitude: 33.5, longitude: -79.0 },
      timestamp: "2026-08-25T14:00:00.000Z",
      is_moving: false,
      extras: { hb: true },
    });
    expect(p).toEqual({ lat: 33.5, lng: -79.0, ts: "2026-08-25T14:00:00.000Z", moving: false, hb: true });
  });
  it("omits hb/moving when absent (no schema noise on ordinary fixes)", () => {
    const p = toIngestPoint({ coords: { latitude: 1, longitude: 2 }, timestamp: "2026-08-25T14:00:00.000Z" });
    expect(p).toEqual({ lat: 1, lng: 2, ts: "2026-08-25T14:00:00.000Z" });
    expect(p && "hb" in p).toBe(false);
  });
  it("ignores a non-boolean hb (never trusts a truthy string)", () => {
    const p = toIngestPoint({ lat: 1, lng: 2, ts: "2026-08-25T14:00:00.000Z", extras: { hb: "yes" } });
    expect(p && "hb" in p).toBe(false);
  });
});

describe("toIngestPoint", () => {
  it("maps transistorsoft coords{} + timestamp", () => {
    const p = toIngestPoint({
      coords: { latitude: 33.5, longitude: -79.0 },
      timestamp: "2026-06-02T18:00:00.000Z",
    });
    expect(p).toEqual({ lat: 33.5, lng: -79.0, ts: "2026-06-02T18:00:00.000Z" });
  });
  it("accepts a pre-flattened {lat,lng,ts} (locationTemplate)", () => {
    expect(toIngestPoint({ lat: 1, lng: 2, ts: "2026-06-02T00:00:00Z" })).toEqual({
      lat: 1,
      lng: 2,
      ts: "2026-06-02T00:00:00.000Z",
    });
  });
  it("coerces numeric strings", () => {
    const p = toIngestPoint({ lat: "33.5", lng: "-79", ts: "2026-06-02T00:00:00Z" });
    expect(p?.lat).toBe(33.5);
  });
  it("rejects out-of-range coords", () => {
    expect(toIngestPoint({ lat: 91, lng: 0, ts: "2026-06-02T00:00:00Z" })).toBeNull();
    expect(toIngestPoint({ lat: 0, lng: 181, ts: "2026-06-02T00:00:00Z" })).toBeNull();
  });
  it("rejects missing / unparseable ts", () => {
    expect(toIngestPoint({ lat: 1, lng: 2 })).toBeNull();
    expect(toIngestPoint({ lat: 1, lng: 2, ts: "not-a-date" })).toBeNull();
  });
  it("rejects non-finite coords", () => {
    expect(toIngestPoint({ lat: "abc", lng: 2, ts: "2026-06-02T00:00:00Z" })).toBeNull();
  });
});

describe("mapPoints", () => {
  it("keeps valid, drops invalid, never throws", () => {
    const pts = mapPoints({
      location: [
        { coords: { latitude: 33, longitude: -79 }, timestamp: "2026-06-02T18:00:00Z" },
        { lat: 999, lng: 0, ts: "2026-06-02T18:01:00Z" }, // bad lat
        { lat: 34, lng: -80, ts: "bad" }, // bad ts
      ],
    });
    expect(pts).toHaveLength(1);
    expect(pts[0]?.lat).toBe(33);
  });
});

describe("localDateOf — TZ boundary (must match client localDateStr)", () => {
  it("a UTC ts after midnight is the PREVIOUS local day in Eastern", () => {
    // 03:30 UTC on 2026-06-03 = 23:30 EDT on 2026-06-02
    expect(localDateOf("2026-06-03T03:30:00.000Z", "America/New_York")).toBe("2026-06-02");
  });
  it("a midday UTC ts is the same local day", () => {
    expect(localDateOf("2026-06-02T18:00:00.000Z", "America/New_York")).toBe("2026-06-02");
  });
  it("honors an explicit tz", () => {
    expect(localDateOf("2026-06-03T03:30:00.000Z", "UTC")).toBe("2026-06-03");
  });
});

describe("groupByLocalDate", () => {
  it("splits a batch straddling local midnight into two date rows", () => {
    const pts: IngestPoint[] = [
      { lat: 1, lng: 1, ts: "2026-06-02T23:00:00.000Z" }, // 19:00 EDT → 06-02
      { lat: 2, lng: 2, ts: "2026-06-03T03:30:00.000Z" }, // 23:30 EDT → 06-02
      { lat: 3, lng: 3, ts: "2026-06-03T05:00:00.000Z" }, // 01:00 EDT → 06-03
    ];
    const g = groupByLocalDate(pts, "America/New_York");
    expect(g.get("2026-06-02")).toHaveLength(2);
    expect(g.get("2026-06-03")).toHaveLength(1);
  });
});

describe("isAuthorized", () => {
  it("accepts an exact match", () => {
    expect(isAuthorized("s3cret", "s3cret")).toBe(true);
  });
  it("rejects a mismatch", () => {
    expect(isAuthorized("nope", "s3cret")).toBe(false);
  });
  it("rejects when the header is missing", () => {
    expect(isAuthorized(undefined, "s3cret")).toBe(false);
  });
  it("rejects when the endpoint secret is unset (fail closed)", () => {
    expect(isAuthorized("anything", undefined)).toBe(false);
    expect(isAuthorized("anything", "")).toBe(false);
  });
  it("rejects a length mismatch without leaking via early compare", () => {
    expect(isAuthorized("short", "longersecret")).toBe(false);
  });
});
