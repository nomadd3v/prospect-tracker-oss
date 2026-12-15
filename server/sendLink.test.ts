import { describe, expect, it } from "vitest";
import { buildMessage, normalizeEmail, safeRedirect } from "./sendLink";

describe("send-link helpers", () => {
  it("rejects LIKE wildcards so the reps lookup cannot match other addresses", () => {
    expect(normalizeEmail("%@example.com")).toBeNull();
    expect(normalizeEmail("a*@example.com")).toBeNull();
    expect(normalizeEmail("a\\b@example.com")).toBeNull();
  });

  it("keeps only allowed redirects", () => {
    expect(safeRedirect("https://prospects.example.com/desk")).toBe("https://prospects.example.com/desk");
    expect(safeRedirect("agency.buildbridge.prospects://callback")).toBe("agency.buildbridge.prospects://callback");
    expect(safeRedirect("http://localhost:4731/")).toBe("http://localhost:4731/");
    expect(safeRedirect("https://evil.example/")).toBe("https://prospects.example.com/");
    expect(safeRedirect(undefined)).toBe("https://prospects.example.com/");
  });
  it("normalizes emails and rejects junk", () => {
    expect(normalizeEmail("  owner@example.com ")).toBe("owner@example.com");
    expect(normalizeEmail("nope")).toBeNull();
    expect(normalizeEmail("a@b.c\r\nBcc: x@y.z")).toBeNull();
  });
  it("builds a BuildBridge-branded message with the link", () => {
    const raw = buildMessage("owner@example.com", "https://x.supabase.co/auth/v1/verify?token=t");
    expect(raw).toContain("From: Prospects <noreply@example.com>");
    expect(raw).toContain("https://x.supabase.co/auth/v1/verify?token=t");
    expect(raw).not.toMatch(/seminary|legacy-brand/i);
  });
});
