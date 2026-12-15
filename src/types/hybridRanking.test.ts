// Tests for the hybrid (tier plus score) ranking calculation.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import {
  calcScore,
  scoreToPriority,
  rankBand,
  computeRank,
  effectiveBand,
  effectiveScore,
  RANK_VERSION,
} from "./prospect";
import type { DbRecord, RecordMetadata } from "./prospect";
import { parseCuratedJson } from "../lib/curatedImport";
import { processOutscraperRows } from "../lib/outscraper";

// rating 4.0 (+5) keeps the base off the 100-point clamp so the review-count
// bucket delta is observable: 70 +5 +15(reviews) +5(email) = 95 (no clamp).
const base: Partial<DbRecord> = {
  businessName: "Sunrise Cantina Grill",
  rating: 4.0,
  reviews: 612, // lands in the +15 (>=200) review-count bucket
  scrapedEmail: "x@y.com",
  website: "https://h.example",
  scrapedPhone: "555-555-0100",
};

function withTier(tier: RecordMetadata["rv_revenue_tier"]): Partial<DbRecord> {
  return { ...base, metadata: { rv_revenue_tier: tier } };
}

describe("calcScore — default path is byte-identical (tierAware off)", () => {
  it("ignores tier unless tierAware is explicitly true", () => {
    const noOpts = calcScore(base);
    expect(calcScore(withTier("HIGH"))).toBe(noOpts); // default: tier irrelevant
    expect(calcScore(withTier("HIGH"), [])).toBe(noOpts);
    expect(calcScore(withTier("HIGH"), [], { tierAware: false })).toBe(noOpts);
  });

  it("default path still rewards raw review count", () => {
    const many = calcScore({ ...base, reviews: 612 });
    const few = calcScore({ ...base, reviews: 5 }); // <10 → -20
    expect(many).toBeGreaterThan(few);
  });
});

describe("calcScore — tierAware neutralizes review-COUNT, keeps rating", () => {
  it("drops the +15 review-count bucket when a tier is present", () => {
    const legacy = calcScore(withTier("HIGH")); // counts reviews (+15)
    const aware = calcScore(withTier("HIGH"), [], { tierAware: true }); // skips it
    expect(legacy - aware).toBe(15);
  });

  it("keeps the rating bucket under tierAware (quality, not volume)", () => {
    const hi = calcScore({ ...withTier("HIGH"), rating: 4.6 }, [], { tierAware: true });
    const lo = calcScore({ ...withTier("HIGH"), rating: 3.5 }, [], { tierAware: true });
    expect(hi).toBeGreaterThan(lo); // rating still moves the score
  });

  it("UNKNOWN tier is treated as no tier (no neutralization)", () => {
    expect(calcScore(withTier("UNKNOWN"), [], { tierAware: true })).toBe(calcScore(base));
  });

  it("no-tier record under tierAware equals the default path", () => {
    expect(calcScore(base, [], { tierAware: true })).toBe(calcScore(base));
  });
});

describe("rankBand — tier floor only raises, never lowers", () => {
  it("HIGH floors at hot", () => {
    expect(rankBand(40, "HIGH")).toBe("hot"); // score alone → cold; floored to hot
    expect(rankBand(0, "HIGH")).toBe("hot");
  });

  it("MID floors at warm", () => {
    expect(rankBand(40, "MID")).toBe("warm"); // cold → warm
    expect(rankBand(0, "MID")).toBe("warm");
  });

  it("a strong score can still exceed the floor (HIGH → fire)", () => {
    expect(rankBand(96, "HIGH")).toBe("fire");
  });

  it("never lowers: HIGH with a hot score stays hot, not floored down", () => {
    expect(rankBand(80, "HIGH")).toBe("hot");
  });

  it("no tier / UNKNOWN / LOW → plain scoreToPriority", () => {
    for (const s of [10, 40, 60, 80, 96]) {
      expect(rankBand(s)).toBe(scoreToPriority(s));
      expect(rankBand(s, "UNKNOWN")).toBe(scoreToPriority(s));
      expect(rankBand(s, "LOW")).toBe(scoreToPriority(s));
    }
  });
});

describe("computeRank + effective* fallbacks", () => {
  it("stamps the version and produces a tier-seeded band", () => {
    const r = computeRank(withTier("HIGH"));
    expect(r.rankVersion).toBe(RANK_VERSION);
    expect(r.rankScore).toBe(calcScore(withTier("HIGH"), undefined, { tierAware: true }));
    expect(BANDS).toContain(r.rankBand);
  });

  it("effectiveBand/Score prefer rank* when present, else legacy", () => {
    const ranked = { priority: "cold", score: 50, metadata: { rankBand: "hot", rankScore: 88 } } as unknown as DbRecord;
    expect(effectiveBand(ranked)).toBe("hot");
    expect(effectiveScore(ranked)).toBe(88);

    const legacyOnly = { priority: "warm", score: 60, metadata: {} } as unknown as DbRecord;
    expect(effectiveBand(legacyOnly)).toBe("warm");
    expect(effectiveScore(legacyOnly)).toBe(60);
  });
});
const BANDS = ["fire", "hot", "warm", "cold", "dead"];

// ---------------------------------------------------------------------------
// LINCHPIN regression: importing the real curated file must NOT leak
// tier-awareness into the legacy score/priority channel, while computeRank still
// yields a tier-seeded band. Skips gracefully if the sample file isn't present.
// ---------------------------------------------------------------------------
describe("regression: curated import leaves the legacy channel untouched", () => {
  const SAMPLE = "/tmp/grand-strand-curated.json";
  const run = existsSync(SAMPLE) ? it : it.skip;

  run("score/priority == plain calcScore; computeRank is tier-aware & seeded", () => {
    const { rows } = parseCuratedJson(readFileSync(SAMPLE, "utf8"));
    const { records } = processOutscraperRows(rows, "Metro Area", [], []);
    expect(records.length).toBeGreaterThan(0);

    let tieredChecked = 0;
    for (const rec of records) {
      // Legacy channel: identical to the default (non-tier-aware) calcScore.
      const legacy = calcScore(rec);
      expect(rec.score).toBe(legacy);
      expect(rec.priority).toBe(scoreToPriority(legacy));

      const tier = rec.metadata?.rv_revenue_tier;
      if (tier && tier !== "UNKNOWN") {
        tieredChecked++;
        const rk = computeRank(rec);
        // rank band must respect the tier floor
        if (tier === "HIGH") {
          expect(BANDS.indexOf(rk.rankBand)).toBeLessThanOrEqual(BANDS.indexOf("hot"));
        } else if (tier === "MID") {
          expect(BANDS.indexOf(rk.rankBand)).toBeLessThanOrEqual(BANDS.indexOf("warm"));
        }
        expect(rk.rankVersion).toBe(RANK_VERSION);
      }
    }
    expect(tieredChecked).toBeGreaterThan(0); // the curated set IS tiered
  });
});
