// Tests for prospect score calculation and score-to-priority mapping.
import { describe, it, expect } from "vitest";
import { calcScore, scoreToPriority } from "./prospect";

describe("calcScore", () => {
  it("returns baseline 70 for minimal record", () => {
    // No email (-10), no website (-5), no phone (-10) = 70-10-5-10 = 45
    const score = calcScore({ businessName: "Test Place" });
    expect(score).toBe(45);
  });

  it("boosts for high rating and reviews", () => {
    const score = calcScore({
      businessName: "Great Place",
      rating: 4.5,
      reviews: 200,
      scrapedEmail: "test@test.com",
      scrapedPhone: "555-1234",
      website: "test.com",
    });
    // 70 + 15 (rating 4.5) + 15 (200+ reviews) + 5 (email) + 0 (website) + 0 (phone) = 105 -> clamped to 100
    expect(score).toBe(100);
  });

  it("penalizes chain restaurants", () => {
    const score = calcScore({
      businessName: "McDonald's",
      scrapedEmail: "test@test.com",
      scrapedPhone: "555",
      website: "w.com",
    });
    // 70 - 30 (chain) + 5 (email) = 45
    expect(score).toBe(45);
  });

  it("penalizes blocklisted names", () => {
    const score = calcScore(
      { businessName: "Bob's Burgers", scrapedEmail: "test@test.com", scrapedPhone: "555", website: "w.com" },
      ["bob's burgers"],
    );
    // 70 - 30 (blocklist) + 5 (email) = 45
    expect(score).toBe(45);
  });

  it("penalizes low rating", () => {
    const score = calcScore({
      businessName: "Bad Place",
      rating: 2.5,
      reviews: 50,
      scrapedEmail: "e@e.com",
      scrapedPhone: "555",
      website: "w.com",
    });
    // 70 - 20 (rating < 3) + 5 (email) = 55
    expect(score).toBe(55);
  });

  it("clamps to 0-100 range", () => {
    expect(calcScore({ businessName: "McDonald's" })).toBeGreaterThanOrEqual(0);
    expect(calcScore({
      businessName: "Perfect Place",
      rating: 5.0,
      reviews: 500,
      scrapedEmail: "e@e.com",
      scrapedPhone: "555",
      website: "w.com",
      verifiedContactName: "John",
      menuLink: "menu.com",
    })).toBeLessThanOrEqual(100);
  });

  it("boosts for contact name and menu link", () => {
    const base = calcScore({ businessName: "Test", scrapedEmail: "e@e.com", scrapedPhone: "555", website: "w.com" });
    const withExtras = calcScore({
      businessName: "Test",
      scrapedEmail: "e@e.com",
      scrapedPhone: "555",
      website: "w.com",
      verifiedContactName: "John",
      menuLink: "link.com",
    });
    expect(withExtras - base).toBe(8); // +5 contact + +3 menu
  });
});

describe("scoreToPriority", () => {
  it("maps scores to correct priorities", () => {
    expect(scoreToPriority(100)).toBe("fire");
    expect(scoreToPriority(95)).toBe("fire");
    expect(scoreToPriority(80)).toBe("hot");
    expect(scoreToPriority(60)).toBe("warm");
    expect(scoreToPriority(40)).toBe("cold");
    expect(scoreToPriority(10)).toBe("dead");
  });
});
