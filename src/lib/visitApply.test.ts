// Unit tests for visitApply.
import { describe, it, expect } from "vitest";
import { pickPlaceByName, defaultVisitStatus, addStopCollision, resolvePlacePick, placeFill } from "./visitApply";
import type { PlaceCandidate } from "./placeLookup";

const place = (name: string): PlaceCandidate => ({ source: "google", name, street: "1 Main", city: "Riverton", state: "IL", zip: "", phone: "", website: "" });

describe("visitApply", () => {
  it("fills a new stop only from a convincing name match", () => {
    expect(pickPlaceByName("Riverside Grill", [place("Inlet Coffee"), place("Riverside Grill & Bar")])?.name).toBe("Riverside Grill & Bar");
    expect(pickPlaceByName("Riverside Grill", [place("Inlet Coffee")])).toBeNull();
    expect(pickPlaceByName("", [place("Anything")])).toBeNull();
  });
  it("defaults a visit to come_back, keeps an already-worked status", () => {
    expect(defaultVisitStatus(undefined)).toBe("come_back");
    expect(defaultVisitStatus("not_visited")).toBe("come_back");
    expect(defaultVisitStatus("dropped_folder")).toBe("dropped_folder");
  });
  it("predicts the ADD_STOP 50 ft same-day dedup", () => {
    const stops = [{ id: "a", date: "2026-10-15", lat: 33.581, lng: -79.0216 }, { id: "b", date: "2026-10-14", lat: 33.6, lng: -79.0 }];
    expect(addStopCollision(stops, "2026-10-15", 33.58101, -79.0216)?.id).toBe("a");
    expect(addStopCollision(stops, "2026-10-15", 33.5815, -79.0216)).toBeNull(); // ~180 ft
    expect(addStopCollision(stops, "2026-10-16", 33.581, -79.0216)).toBeNull();
    expect(addStopCollision(stops, "2026-10-15", undefined, undefined)).toBeNull();
  });
});

describe("review-pane place pick", () => {
  const g = (o: Partial<PlaceCandidate>): PlaceCandidate => ({ ...place("Sample Market Tienda"), ...o });
  const stop = (o: Record<string, unknown>) => ({ name: "X", fromDbId: "", lat: null as number | null, lng: null as number | null, ...o });

  it("routes to the stop already linked to that place_id", () => {
    const s = stop({ name: "Anything", fromDbId: "pid1" });
    expect(resolvePlacePick(g({ placeId: "pid1" }), [s], [])).toEqual({ kind: "stop", stop: s });
    const t = stop({ name: "Anything", placeId: "pid2" });
    expect(resolvePlacePick(g({ placeId: "pid2" }), [t], [])).toEqual({ kind: "stop", stop: t });
  });
  it("routes to a nearby same-name stop on any date, not a neighbour", () => {
    const here = stop({ name: "Tortilleria Sample Market", lat: 33.6925, lng: -78.89 });
    const neighbour = stop({ name: "Dollar General", lat: 33.6925, lng: -78.89 });
    expect(resolvePlacePick(g({ name: "Tortillería Sample Market", lat: 33.6925, lng: -78.89 }), [neighbour, here], []).kind).toBe("stop");
    expect(resolvePlacePick(g({ name: "Pizza Hut", lat: 33.6925, lng: -78.89 }), [neighbour], []).kind).toBe("new");
  });
  it("links a memo-made bare stop with the same name", () => {
    const bare = stop({ name: "Sample Market and Buffet" });
    expect(resolvePlacePick(g({ name: "Sample Market & Buffet", lat: 33.7, lng: -78.9 }), [bare], [])).toEqual({ kind: "stop", stop: bare });
  });
  it("new stop carries the database link only when the place_id is a db record", () => {
    expect(resolvePlacePick(g({ placeId: "pid9" }), [], [{ id: "pid9" }])).toMatchObject({ kind: "new", dbId: "pid9" });
    expect(resolvePlacePick(g({ placeId: "pid9" }), [], [])).toMatchObject({ kind: "new", dbId: "" });
  });
  it("fills only empty stop fields", () => {
    const s = { address: "", city: "Fairview", state: "", zip: "", phone: "555-1", website: "", lat: undefined, lng: undefined, fromDbId: "" } as never;
    expect(placeFill(s, g({ street: "9 Main", city: "Springfield", zip: "12345", phone: "555-2", lat: 1, lng: 2, placeId: "gp" }), "pid")).toEqual({
      address: "9 Main", state: "IL", zip: "12345", lat: 1, lng: 2, fromDbId: "pid", placeId: "gp",
    });
  });
});
