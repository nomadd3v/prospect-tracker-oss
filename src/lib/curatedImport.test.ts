// Unit tests for curatedImport.
import { describe, it, expect } from "vitest";
import { parseCuratedJson, CuratedImportError } from "./curatedImport";
import { processOutscraperRows } from "./outscraper";

// A curated record: top-level Outscraper fields + nested metadata signals.
const sunrise = {
  name: "Sunrise Cantina Grill",
  full_address: "123 Main St, Riverton, IL 12346",
  city: "Riverton",
  postal_code: "12346",
  phone: "555-555-0147",
  email: "info@sunrise.example",
  site: "https://sunrise.example",
  type: "Mexican restaurant",
  rating: 4.4,
  reviews: 612,
  latitude: 33.55,
  longitude: -79.03,
  metadata: {
    rv_revenue_tier: "HIGH",
    rv_total_reviews: 612,
    rv_reviews_per_month_recent: 24.5,
    rv_first_review_date: "2019-03-01",
    rv_data_source: "per_review",
    sos_state: null,
    sos_match_confidence: "NONE",
    abc_license_type: null,
    enriched_at: "2026-05-29T12:00:00Z",
    enrichment_version: "0.2.0",
  },
};

const mapleGriddle = {
  title: "Maple Griddle Pancake House", // uses `title`, not `name`
  address: "456 Sample Blvd, Springfield North, IL 12347",
  city: "Springfield North",
  zip: "12347",
  rating: 4.5,
  reviews: 2655,
  metadata: { rv_revenue_tier: "MID", rv_total_reviews: 2655, enrichment_version: "0.2.0" },
};

const fileText = JSON.stringify([sunrise, mapleGriddle]);

describe("parseCuratedJson — validation", () => {
  it("parses a nested curated array and surfaces version + count", () => {
    const r = parseCuratedJson(fileText);
    expect(r.rows).toHaveLength(2);
    expect(r.nameableCount).toBe(2);
    expect(r.enrichmentVersion).toBe("0.2.0");
  });

  it("throws on invalid JSON", () => {
    expect(() => parseCuratedJson("{not json")).toThrow(CuratedImportError);
  });

  it("throws when top level is not an array", () => {
    expect(() => parseCuratedJson(JSON.stringify({ records: [sunrise] }))).toThrow(
      /array/i,
    );
  });

  it("throws on an empty array", () => {
    expect(() => parseCuratedJson("[]")).toThrow(/no records/i);
  });

  it("throws when no record has a business name", () => {
    const noNames = JSON.stringify([{ city: "Fairview", metadata: {} }]);
    expect(() => parseCuratedJson(noNames)).toThrow(/business name/i);
  });

  it("returns null version when no metadata carries one", () => {
    const r = parseCuratedJson(JSON.stringify([{ name: "X" }]));
    expect(r.enrichmentVersion).toBeNull();
  });
});

describe("curated import → processOutscraperRows pipeline", () => {
  it("maps top-level fields and tucks nested metadata into rec.metadata", () => {
    const { rows } = parseCuratedJson(fileText);
    const res = processOutscraperRows(rows, "Metro Area", [], []);

    expect(res.added).toBe(2);
    expect(res.dupes).toBe(0);

    const hab = res.records.find((r) => r.businessName === "Sunrise Cantina Grill");
    expect(hab).toBeDefined();
    // top-level Outscraper mapping
    expect(hab!.city).toBe("Riverton");
    expect(hab!.scrapedPhone).toBe("555-555-0147");
    expect(hab!.reviews).toBe(612);
    // nested metadata passthrough
    expect(hab!.metadata?.rv_revenue_tier).toBe("HIGH");
    expect(hab!.metadata?.rv_reviews_per_month_recent).toBe(24.5);
    expect(hab!.metadata?.sos_match_confidence).toBe("NONE");
    expect(hab!.metadata?.enrichment_version).toBe("0.2.0");
    // null signal stored as-is
    expect(hab!.metadata?.abc_license_type).toBeNull();
  });

  it("dedupes by name on re-import (idempotent — re-running is a no-op)", () => {
    const { rows } = parseCuratedJson(fileText);
    const first = processOutscraperRows(rows, "Metro Area", [], []);
    const second = processOutscraperRows(rows, "Metro Area", first.records, []);
    expect(second.added).toBe(0);
    expect(second.dupes).toBe(2);
  });

  it("maps the Outscraper `street` field to address (curated exports use street)", () => {
    const row = { name: "Sample Bar & Grill", street: "200 Sample St", city: "Riverton", metadata: { rv_revenue_tier: "HIGH" } };
    const res = processOutscraperRows([row], "Metro Area", [], []);
    expect(res.records[0]!.address).toBe("200 Sample St");
  });

  it("honors the blocklist during curated import", () => {
    const { rows } = parseCuratedJson(fileText);
    const res = processOutscraperRows(rows, "Metro Area", [], ["maple griddle"]);
    expect(res.added).toBe(1);
    expect(res.records.some((r) => r.businessName.includes("Maple Griddle"))).toBe(false);
  });
});
