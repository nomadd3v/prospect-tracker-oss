import { describe, it, expect, vi, afterEach } from "vitest";
import { tryConsume } from "./rateLimit.js";

// Token bucket in front of the Anthropic-backed /api/ask (money path: every
// accepted call spends API credit). Time is the only boundary — fake it.

afterEach(() => vi.useRealTimers());

describe("rateLimit.tryConsume", () => {
  it("allows exactly CAPACITY (10) calls then refuses", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const ip = "10.0.0.1";
    const results = Array.from({ length: 11 }, () => tryConsume(ip));
    expect(results.slice(0, 10).every(Boolean)).toBe(true);
    expect(results[10]).toBe(false);
  });
  it("refills at 10 tokens/minute — 6s later exactly one more call is allowed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    const ip = "10.0.0.2";
    for (let i = 0; i < 10; i++) tryConsume(ip);
    expect(tryConsume(ip)).toBe(false);
    vi.setSystemTime(2_000_000 + 6_000);
    expect(tryConsume(ip)).toBe(true);
    expect(tryConsume(ip)).toBe(false);
  });
  it("never refills above capacity after a long idle", () => {
    vi.useFakeTimers();
    vi.setSystemTime(3_000_000);
    const ip = "10.0.0.3";
    tryConsume(ip);
    vi.setSystemTime(3_000_000 + 60 * 60_000);
    const results = Array.from({ length: 11 }, () => tryConsume(ip));
    expect(results.filter(Boolean)).toHaveLength(10);
  });
  it("buckets are per-IP", () => {
    vi.useFakeTimers();
    vi.setSystemTime(4_000_000);
    for (let i = 0; i < 10; i++) tryConsume("10.0.0.4");
    expect(tryConsume("10.0.0.4")).toBe(false);
    expect(tryConsume("10.0.0.5")).toBe(true);
  });
});
