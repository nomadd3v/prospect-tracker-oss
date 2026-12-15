import { describe, it, expect, afterEach, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { allowedOrigins, guardRepPost } from "./http.js";
import { _clearRepSessionCache } from "./verifyRepSession.js";

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
  vi.unstubAllGlobals();
  _clearRepSessionCache();
});

function mkRes() {
  const headers: Record<string, string> = {};
  const out: { status?: number; body?: unknown } = {};
  const res = {
    setHeader: (k: string, v: string) => { headers[k] = v; },
    status(code: number) { out.status = code; return this; },
    json(b: unknown) { out.body = b; return this; },
    end() { return this; },
  } as unknown as VercelResponse;
  return { res, headers, out };
}
const req = (o: Partial<{ method: string; origin: string; auth: string }> = {}) =>
  ({
    method: o.method ?? "POST",
    headers: { ...(o.origin !== undefined ? { origin: o.origin } : {}), ...(o.auth ? { authorization: o.auth } : {}) },
    socket: { remoteAddress: "1.2.3.4" },
  }) as unknown as VercelRequest;

describe("allowedOrigins", () => {
  it("defaults include the BB deploy and the Capacitor/localhost origins", () => {
    delete process.env.ALLOWED_ORIGINS;
    expect(allowedOrigins()).toEqual(
      expect.arrayContaining(["https://prospects.example.com", "capacitor://localhost", "https://localhost", "http://localhost"]),
    );
  });
  it("env overrides the default", () => {
    process.env.ALLOWED_ORIGINS = "https://a.test, https://b.test";
    expect(allowedOrigins()).toEqual(["https://a.test", "https://b.test"]);
  });
});

describe("guardRepPost", () => {
  const ok = () => true;
  it("answers OPTIONS preflight with CORS headers incl. Authorization", async () => {
    delete process.env.ALLOWED_ORIGINS;
    const { res, headers, out } = mkRes();
    expect(await guardRepPost(req({ method: "OPTIONS", origin: "https://prospects.example.com" }), res, { rateLimit: ok })).toBe(false);
    expect(out.status).toBe(204);
    expect(headers["Access-Control-Allow-Headers"]).toContain("Authorization");
  });
  it("rejects non-POST, bad origin, rate limit and missing bearer", async () => {
    let m = mkRes();
    expect(await guardRepPost(req({ method: "GET" }), m.res, { rateLimit: ok })).toBe(false);
    expect(m.out.status).toBe(405);
    m = mkRes();
    await guardRepPost(req({ origin: "https://evil.test" }), m.res, { rateLimit: ok });
    expect(m.out.status).toBe(403);
    m = mkRes();
    await guardRepPost(req(), m.res, { rateLimit: () => false });
    expect(m.out.status).toBe(429);
    m = mkRes();
    await guardRepPost(req(), m.res, { rateLimit: ok });
    expect(m.out.status).toBe(401);
  });
  it("lets a signed-in rep through (no Origin = native app)", async () => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "anon";
    const j = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(j({ id: "u" })).mockResolvedValueOnce(j("rep")));
    const m = mkRes();
    expect(await guardRepPost(req({ auth: "Bearer tok" }), m.res, { rateLimit: ok })).toBe(true);
  });
});
