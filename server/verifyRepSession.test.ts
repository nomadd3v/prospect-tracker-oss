import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { verifyRepSession, _clearRepSessionCache, bearerFrom } from "./verifyRepSession.js";

const ENV = { ...process.env };

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  _clearRepSessionCache();
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_ANON_KEY = "anon";
});
afterEach(() => {
  process.env = { ...ENV };
  vi.unstubAllGlobals();
});

describe("bearerFrom", () => {
  it("extracts a Bearer token", () => {
    expect(bearerFrom("Bearer t")).toBe("t");
    expect(bearerFrom("Basic t")).toBeUndefined();
    expect(bearerFrom(undefined)).toBeUndefined();
  });
});

describe("verifyRepSession", () => {
  it("accepts a live session that maps to a rep, using the bb_prospect profile", async () => {
    const f = vi.fn().mockResolvedValueOnce(jsonRes(200, { id: "u" })).mockResolvedValueOnce(jsonRes(200, "rep-uuid"));
    expect(await verifyRepSession("tok", f as unknown as typeof fetch)).toBe(true);
    expect(f.mock.calls[1]?.[0]).toContain("/rest/v1/rpc/current_rep_id");
    const init = f.mock.calls[1]?.[1] as { headers: Record<string, string> };
    expect(init.headers["Content-Profile"]).toBe("bb_prospect");
    expect(init.headers["Accept-Profile"]).toBe("bb_prospect");
  });
  it("rejects an authenticated non-rep (open signup)", async () => {
    const f = vi.fn().mockResolvedValueOnce(jsonRes(200, { id: "u" })).mockResolvedValueOnce(jsonRes(200, null));
    expect(await verifyRepSession("tok", f as unknown as typeof fetch)).toBe(false);
  });
  it("rejects an invalid session without asking for the rep", async () => {
    const f = vi.fn().mockResolvedValueOnce(jsonRes(401, {}));
    expect(await verifyRepSession("tok", f as unknown as typeof fetch)).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("fails closed when Supabase env is missing", async () => {
    delete process.env.SUPABASE_ANON_KEY;
    const f = vi.fn();
    expect(await verifyRepSession("tok", f as unknown as typeof fetch)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it("caches positive results", async () => {
    const f = vi.fn().mockResolvedValueOnce(jsonRes(200, { id: "u" })).mockResolvedValueOnce(jsonRes(200, "rep"));
    await verifyRepSession("tok", f as unknown as typeof fetch);
    expect(await verifyRepSession("tok", f as unknown as typeof fetch)).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
  });
});
