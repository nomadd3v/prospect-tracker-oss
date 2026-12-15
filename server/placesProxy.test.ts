import { describe, it, expect } from "vitest";
import {
  isAllowedPlacesOp,
  buildPlacesUpstreamUrl,
  resolveFieldMask,
  DEFAULT_PLACES_FIELD_MASK,
} from "./placesProxy.js";

describe("isAllowedPlacesOp", () => {
  it("allows searchText and searchNearby", () => {
    expect(isAllowedPlacesOp("searchText")).toBe(true);
    expect(isAllowedPlacesOp("searchNearby")).toBe(true);
  });
  it("rejects other ops, case variants, and non-strings", () => {
    expect(isAllowedPlacesOp("autocomplete")).toBe(false);
    expect(isAllowedPlacesOp("searchtext")).toBe(false);
    expect(isAllowedPlacesOp("searchText/../x")).toBe(false);
    expect(isAllowedPlacesOp("")).toBe(false);
    expect(isAllowedPlacesOp(undefined)).toBe(false);
    expect(isAllowedPlacesOp(["searchText"])).toBe(false);
  });
});

describe("buildPlacesUpstreamUrl", () => {
  it("builds the places:op URL", () => {
    expect(buildPlacesUpstreamUrl("searchText")).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(buildPlacesUpstreamUrl("searchNearby")).toBe("https://places.googleapis.com/v1/places:searchNearby");
  });
});

describe("resolveFieldMask", () => {
  it("falls back to the default when absent or blank", () => {
    expect(resolveFieldMask(undefined)).toBe(DEFAULT_PLACES_FIELD_MASK);
    expect(resolveFieldMask("")).toBe(DEFAULT_PLACES_FIELD_MASK);
    expect(resolveFieldMask("   ")).toBe(DEFAULT_PLACES_FIELD_MASK);
  });
  it("passes a well-formed caller mask through (whitespace stripped)", () => {
    expect(resolveFieldMask("places.id, places.displayName")).toBe("places.id,places.displayName");
    expect(resolveFieldMask(["places.id", "places.location"])).toBe("places.id");
  });
  it("rejects malformed masks", () => {
    expect(resolveFieldMask("places.id\r\nX-Evil: 1")).toBe(DEFAULT_PLACES_FIELD_MASK);
    expect(resolveFieldMask("places.id;drop")).toBe(DEFAULT_PLACES_FIELD_MASK);
  });
});
