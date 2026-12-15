// Unit tests for lookupMerge.
import { describe, it, expect } from "vitest";
import { diffCandidate } from "./lookupMerge";
import type { PlaceCandidate } from "./placeLookup";

const cand: PlaceCandidate = {
  source: "google",
  name: "Joe's Pizza",
  street: "123 Main St",
  city: "Springfield",
  state: "IL",
  zip: "12345",
  phone: "(555) 555-0100",
  website: "https://joespizza.example",
  type: "Retail",
  placeId: "p1",
  lat: 33.6891,
  lng: -78.8867,
};

describe("diffCandidate", () => {
  it("fills blank fields, checked by default", () => {
    const rows = diffCandidate({ name: "Joe's Pizza", address: "", city: "", phone: "" }, cand);
    const address = rows.find((r) => r.key === "address");
    expect(address).toMatchObject({ mode: "fill", current: "", proposed: "123 Main St", value: "123 Main St" });
    expect(rows.find((r) => r.key === "city")?.mode).toBe("fill");
    expect(rows.find((r) => r.key === "name")).toBeUndefined();
  });

  it("marks differing non-blank fields as replace", () => {
    const rows = diffCandidate({ address: "9 Elm Ave", website: "http://old.example" }, cand);
    expect(rows.find((r) => r.key === "address")).toMatchObject({ mode: "replace", current: "9 Elm Ave", proposed: "123 Main St" });
    expect(rows.find((r) => r.key === "website")?.mode).toBe("replace");
  });

  it("hides fields that are equal after whitespace/case normalisation", () => {
    const rows = diffCandidate(
      { name: "  joe's   PIZZA ", address: "123 main st", city: "  springfield ", state: "il", zip: "12345", website: "HTTPS://joespizza.example" },
      cand,
    );
    expect(rows.map((r) => r.key)).not.toEqual(expect.arrayContaining(["name", "address", "city", "state", "zip", "website"]));
  });

  it("compares phones on digits only", () => {
    expect(diffCandidate({ phone: "555-555-0100" }, cand).find((r) => r.key === "phone")).toBeUndefined();
    expect(diffCandidate({ phone: "5555550100" }, cand).find((r) => r.key === "phone")).toBeUndefined();
    expect(diffCandidate({ phone: "555-555-0199" }, cand).find((r) => r.key === "phone")?.mode).toBe("replace");
    expect(diffCandidate({ phone: "" }, cand).find((r) => r.key === "phone")?.mode).toBe("fill");
  });

  it("ignores a null candidate type and proposes a differing one as replace", () => {
    expect(diffCandidate({ type: "Restaurant" }, { ...cand, type: null }).find((r) => r.key === "type")).toBeUndefined();
    expect(diffCandidate({ type: "Restaurant" }, { ...cand, type: undefined }).find((r) => r.key === "type")).toBeUndefined();
    expect(diffCandidate({ type: "Restaurant" }, cand).find((r) => r.key === "type")).toMatchObject({ mode: "replace", value: "Retail" });
    expect(diffCandidate({ type: "Retail" }, cand).find((r) => r.key === "type")).toBeUndefined();
  });

  it("skips empty candidate fields and only emits lat/lng when the form carries them", () => {
    const rows = diffCandidate({ website: "" }, { ...cand, website: "" });
    expect(rows.find((r) => r.key === "website")).toBeUndefined();
    expect(rows.find((r) => r.key === "lat")).toBeUndefined();

    const withCoords = diffCandidate({ lat: undefined, lng: -78.8867 }, cand);
    expect(withCoords.find((r) => r.key === "lat")).toMatchObject({ mode: "fill", value: 33.6891 });
    expect(withCoords.find((r) => r.key === "lng")).toBeUndefined();
  });
});
