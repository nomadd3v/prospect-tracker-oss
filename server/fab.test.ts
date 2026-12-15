import { afterEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import handler from "../api/fab.js";
import { readFabEnv, relayFeatures, relayReport, sanitizeEnvelope } from "./fab.js";
import { _clearRepSessionCache } from "./verifyRepSession.js";

const ENV = { ...process.env };
const env = { url: "https://mbx.test", publishableKey: "pub-key", key: "app-secret-key" };
const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const envelope = {
  targets: [{ role: "app", label: "bb-prospects" }, { role: "element", label: "button: Save", chainLabel: "A" }],
  text: "broken",
  profile: "chain",
  createdMs: 1,
};

afterEach(() => {
  process.env = { ...ENV };
  vi.unstubAllGlobals();
  _clearRepSessionCache();
});

describe("readFabEnv", () => {
  it("is null when any of the three vars is missing", () => {
    expect(readFabEnv({})).toBeNull();
    expect(readFabEnv({ FAB_MAILBOX_URL: "u", FAB_MAILBOX_PUBLISHABLE_KEY: "p" } as NodeJS.ProcessEnv)).toBeNull();
    expect(readFabEnv({ FAB_MAILBOX_URL: "u/", FAB_MAILBOX_PUBLISHABLE_KEY: "p", FAB_MAILBOX_KEY: "k" } as NodeJS.ProcessEnv)).toEqual({
      url: "u", publishableKey: "p", key: "k",
    });
  });
});

describe("relayFeatures", () => {
  it("missing env -> enabled:false without calling out", async () => {
    const f = vi.fn();
    expect((await relayFeatures(null, "inst", "h", f as unknown as typeof fetch)).body).toEqual({ enabled: false });
    expect(f).not.toHaveBeenCalled();
  });
  it("enabled when the mailbox says so, and sends key + publishable key correctly", async () => {
    const f = vi.fn().mockResolvedValue(j({ ok: true, status: "enrolled", features: { enabled: true }, rev: 1 }));
    const out = await relayFeatures(env, "inst-1", "hint", f as unknown as typeof fetch);
    expect(out.body).toEqual({ enabled: true, status: "enrolled" });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://mbx.test/rest/v1/rpc/fab_features");
    expect((init.headers as Record<string, string>).apikey).toBe("pub-key");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer pub-key");
    expect(JSON.parse(init.body as string)).toEqual({ p_app: "bb-prospects", p_key: "app-secret-key", p_install: "inst-1", p_hint: "hint" });
  });
  it("pending / blocked / bad_key / network error / http error all read as disabled", async () => {
    for (const r of [
      j({ ok: true, status: "pending", features: { enabled: false } }),
      j({ ok: true, status: "blocked", features: { enabled: false } }),
      j({ ok: false, error: "bad_key" }),
      j({}, 500),
    ]) {
      expect((await relayFeatures(env, "i", undefined, vi.fn().mockResolvedValue(r) as unknown as typeof fetch)).body).toEqual(
        expect.objectContaining({ enabled: false }),
      );
    }
    const boom = vi.fn().mockRejectedValue(new Error("down"));
    expect((await relayFeatures(env, "i", undefined, boom as unknown as typeof fetch)).body).toEqual({ enabled: false });
  });
  it("rejects bad install ids as disabled", async () => {
    for (const bad of ["", "*", "x".repeat(129), 5, undefined]) {
      expect((await relayFeatures(env, bad, "", vi.fn() as unknown as typeof fetch)).body).toEqual({ enabled: false });
    }
  });
});

describe("relayReport", () => {
  it("refuses with a clear error when not configured", async () => {
    const out = await relayReport(null, "i", envelope);
    expect(out).toEqual({ status: 503, body: { ok: false, error: "fab_not_configured" } });
  });
  it("relays success", async () => {
    const f = vi.fn().mockResolvedValue(j({ ok: true, queued: "uuid-1" }));
    const out = await relayReport(env, "i", envelope, f as unknown as typeof fetch);
    expect(out).toEqual({ status: 200, body: { ok: true, queued: "uuid-1" } });
    const body = JSON.parse((f.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.p_envelope.profile).toBe("chain");
    expect(body.p_envelope.attachments).toBeUndefined();
  });
  it.each(["not_enabled", "too_large", "rate_limited", "queue_full", "bad_envelope", "bad_install"])("passes %s through", async (error) => {
    const f = vi.fn().mockResolvedValue(j({ ok: false, error }));
    expect((await relayReport(env, "i", envelope, f as unknown as typeof fetch)).body).toEqual({ ok: false, error });
  });
  it("bad_key becomes mailbox_misconfigured (502) and never echoes the key", async () => {
    const f = vi.fn().mockResolvedValue(j({ ok: false, error: "bad_key" }));
    const out = await relayReport(env, "i", envelope, f as unknown as typeof fetch);
    expect(out.status).toBe(502);
    expect(JSON.stringify(out)).not.toContain("app-secret-key");
    expect(out.body.error).toBe("mailbox_misconfigured");
  });
  it("unreachable mailbox -> 502", async () => {
    const out = await relayReport(env, "i", envelope, vi.fn().mockRejectedValue(new Error("x")) as unknown as typeof fetch);
    expect(out.status).toBe(502);
  });
  it("400s on a bad install or envelope", async () => {
    expect((await relayReport(env, "*", envelope)).status).toBe(400);
    expect((await relayReport(env, "i", { text: "", targets: [] })).status).toBe(400);
  });
});

describe("sanitizeEnvelope", () => {
  it("drops unknown fields (incl. attachments) and forces profile chain", () => {
    const out = sanitizeEnvelope({ ...envelope, attachments: [{ base64: "xx" }], extra: 1, profile: "other" });
    expect(out).not.toBeNull();
    expect(out).not.toHaveProperty("attachments");
    expect(out).not.toHaveProperty("extra");
    expect(out?.profile).toBe("chain");
  });
  it("rejects empty text, oversize text and too many targets", () => {
    expect(sanitizeEnvelope({ ...envelope, text: "  " })).toBeNull();
    expect(sanitizeEnvelope({ ...envelope, text: "x".repeat(8001) })).toBeNull();
    expect(sanitizeEnvelope({ ...envelope, targets: Array.from({ length: 9 }, () => ({ role: "element" })) })).toBeNull();
  });
});

// ---- handler (auth, op routing, body cap) ----

function mkRes() {
  const out: { status?: number; body?: unknown } = {};
  const res = {
    setHeader: () => {},
    status(code: number) { out.status = code; return this; },
    json(b: unknown) { out.body = b; return this; },
    end() { return this; },
  } as unknown as VercelResponse;
  return { res, out };
}
const mkReq = (body: unknown, auth = "Bearer tok", method = "POST", extra: Record<string, string> = {}) =>
  ({
    method,
    headers: { ...(auth ? { authorization: auth } : {}), ...extra },
    body,
    socket: { remoteAddress: `9.9.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}` },
  }) as unknown as VercelRequest;

function stubFetch(mailbox: (url: string, init: RequestInit) => Response) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/auth/v1/user")) return j({ id: "u" });
    if (url.includes("current_rep_id")) return j("rep-1");
    return mailbox(url, init);
  }));
}
function setEnv(full = true) {
  process.env.SUPABASE_URL = "https://app.supabase.test";
  process.env.SUPABASE_ANON_KEY = "anon";
  delete process.env.FAB_MAILBOX_URL;
  delete process.env.FAB_MAILBOX_PUBLISHABLE_KEY;
  delete process.env.FAB_MAILBOX_KEY;
  if (full) {
    process.env.FAB_MAILBOX_URL = "https://mbx.test";
    process.env.FAB_MAILBOX_PUBLISHABLE_KEY = "pub";
    process.env.FAB_MAILBOX_KEY = "secret";
  }
}

describe("api/fab handler", () => {
  it("401 without a rep bearer; mailbox never called", async () => {
    setEnv();
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const { res, out } = mkRes();
    await handler(mkReq({ op: "features", install: "i" }, ""), res);
    expect(out.status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it("405 on GET (same front door as the other rep routes)", async () => {
    setEnv();
    const { res, out } = mkRes();
    await handler(mkReq(undefined, "Bearer tok", "GET"), res);
    expect(out.status).toBe(405);
  });
  it("features: enabled", async () => {
    setEnv();
    stubFetch(() => j({ ok: true, status: "enrolled", features: { enabled: true } }));
    const { res, out } = mkRes();
    await handler(mkReq({ op: "features", install: "i" }), res);
    expect(out).toEqual({ status: 200, body: { enabled: true, status: "enrolled" } });
  });
  it("features: disabled and missing env both answer enabled:false", async () => {
    setEnv();
    stubFetch(() => j({ ok: true, status: "pending", features: { enabled: false } }));
    let m = mkRes();
    await handler(mkReq({ op: "features", install: "i" }), m.res);
    expect((m.out.body as { enabled: boolean }).enabled).toBe(false);
    setEnv(false);
    _clearRepSessionCache();
    m = mkRes();
    await handler(mkReq({ op: "features", install: "i" }), m.res);
    expect(m.out.body).toEqual({ enabled: false });
  });
  it("report: missing env refuses clearly", async () => {
    setEnv(false);
    stubFetch(() => j({}));
    const { res, out } = mkRes();
    await handler(mkReq({ op: "report", install: "i", envelope }), res);
    expect(out).toEqual({ status: 503, body: { ok: false, error: "fab_not_configured" } });
  });
  it("report: queued, not_enabled and bad_key", async () => {
    setEnv();
    stubFetch(() => j({ ok: true, queued: "q1" }));
    let m = mkRes();
    await handler(mkReq({ op: "report", install: "i", envelope }), m.res);
    expect(m.out).toEqual({ status: 200, body: { ok: true, queued: "q1" } });
    stubFetch(() => j({ ok: false, error: "not_enabled" }));
    m = mkRes();
    await handler(mkReq({ op: "report", install: "i", envelope }), m.res);
    expect(m.out.body).toEqual({ ok: false, error: "not_enabled" });
    stubFetch(() => j({ ok: false, error: "bad_key" }));
    m = mkRes();
    await handler(mkReq({ op: "report", install: "i", envelope }), m.res);
    expect(m.out.status).toBe(502);
  });
  it("report: oversized body is 413 too_large before any mailbox call", async () => {
    setEnv();
    const f = vi.fn(async (url: string) => (url.includes("/auth/v1/user") ? j({ id: "u" }) : j("rep")));
    vi.stubGlobal("fetch", f);
    const { res, out } = mkRes();
    await handler(mkReq({ op: "report", install: "i", envelope: { ...envelope, text: "x".repeat(300 * 1024) } }), res);
    expect(out).toEqual({ status: 413, body: { ok: false, error: "too_large" } });
    expect(f.mock.calls.some((c) => String(c[0]).includes("mbx.test"))).toBe(false);
  });
  it("400 on unknown op", async () => {
    setEnv();
    stubFetch(() => j({}));
    const { res, out } = mkRes();
    await handler(mkReq({ op: "nope" }), res);
    expect(out.status).toBe(400);
  });
});

describe("secret hygiene", () => {
  it("no client source file under src/ mentions the server-only mailbox key", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && !n.includes(".test.") && /FAB_MAILBOX/.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    walk("src");
    expect(hits).toEqual([]);
  });
});
