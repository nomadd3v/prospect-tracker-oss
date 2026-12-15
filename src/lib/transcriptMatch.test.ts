// Unit tests for transcriptMatch.
import { describe, it, expect } from "vitest";
import {
  normalize,
  nameSimilarity,
  matchStop,
  MATCH_CONFIDENCE_THRESHOLD,
} from "./transcriptMatch";
import { buildExtractUrl } from "./askApi";

describe("normalize", () => {
  it("lowercases, strips punctuation, and drops stopwords", () => {
    expect(normalize("The Sunrise Cantina's Grill!")).toBe("sunrise cantina s grill");
    expect(normalize("  A&W   Restaurant ")).toBe("w restaurant");
  });

  it("returns empty string for punctuation-only input", () => {
    expect(normalize("--- !!! ---")).toBe("");
  });
});

describe("nameSimilarity", () => {
  it("is 1 for identical (after normalization)", () => {
    expect(nameSimilarity("Sunrise Cantina", "sunrise cantina")).toBe(1);
    expect(nameSimilarity("The Crave", "Crave")).toBe(1);
  });

  it("scores substring containment high", () => {
    expect(
      nameSimilarity("Sunrise Cantina", "Sunrise Cantina Grill"),
    ).toBeGreaterThanOrEqual(0.85);
  });

  it("tolerates a transcription typo", () => {
    expect(nameSimilarity("Sunrise Cantina", "Sunrise Cantna")).toBeGreaterThan(0.7);
  });

  it("is 0 when either name is empty", () => {
    expect(nameSimilarity("", "Sunrise Cantina")).toBe(0);
    expect(nameSimilarity("Sunrise Cantina", "")).toBe(0);
  });

  it("scores unrelated names low", () => {
    expect(nameSimilarity("Sunrise Cantina", "Maple Griddle")).toBeLessThan(0.4);
  });
});

const stops = [
  { id: "1", name: "Sunrise Cantina Grill", city: "Riverton" },
  { id: "2", name: "Maple Griddle Pancake House", city: "Springfield North" },
  { id: "3", name: "Sunrise Cantina", city: "Fairview" },
];

describe("matchStop", () => {
  it("returns null for empty stop list", () => {
    expect(matchStop({ name: "Sunrise Cantina", city: "Fairview" }, [])).toBeNull();
  });

  it("returns null for an empty business name", () => {
    expect(matchStop({ name: "", city: "Fairview" }, stops)).toBeNull();
  });

  it("auto-matches a slate to the same-city stop above threshold", () => {
    const m = matchStop(
      { name: "Sunrise Cantina", city: "Riverton" },
      stops,
    );
    expect(m).not.toBeNull();
    expect(m?.stop.id).toBe("1");
    expect(m?.confidence).toBeGreaterThanOrEqual(MATCH_CONFIDENCE_THRESHOLD);
  });

  it("prefers the city-matching stop when two names tie", () => {
    // "Sunrise Cantina" matches both id 1 (containment) and id 3 (exact name),
    // but the slate city is Fairview → id 3 should win.
    const m = matchStop({ name: "Sunrise Cantina", city: "Fairview" }, stops);
    expect(m?.stop.id).toBe("3");
  });

  it("penalizes a conflicting city below threshold", () => {
    // Same name, wrong town → confidence halved, should fall to the picker.
    const m = matchStop(
      { name: "Maple Griddle", city: "Florence" },
      stops,
    );
    expect(m?.stop.id).toBe("2");
    expect(m?.confidence).toBeLessThan(MATCH_CONFIDENCE_THRESHOLD);
  });

  it("does not invent a match for an unknown business", () => {
    const m = matchStop({ name: "Joe's Crab Shack", city: "Lakeside" }, stops);
    // best score is low; caller would route to the picker
    expect((m?.confidence ?? 0)).toBeLessThan(MATCH_CONFIDENCE_THRESHOLD);
  });
});

describe("buildExtractUrl", () => {
  it("swaps /api/rank for /api/extract", () => {
    expect(buildExtractUrl("https://x.vercel.app/api/rank")).toBe(
      "https://x.vercel.app/api/extract",
    );
  });

  it("tolerates a trailing slash", () => {
    expect(buildExtractUrl("https://x.vercel.app/api/rank/")).toBe(
      "https://x.vercel.app/api/extract",
    );
  });
});
