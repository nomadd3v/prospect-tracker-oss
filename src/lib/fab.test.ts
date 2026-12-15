// Unit tests for fab.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./proxyAuth", () => ({ proxyAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer t" })) }));
import { proxyAuthHeaders } from "./proxyAuth";
import {
  FAB_FEATURES_KEY,
  FAB_INSTALL_KEY,
  buildEnvelope,
  describeElement,
  fabUrl,
  fetchFabEnabled,
  getInstallId,
  sendReport,
} from "./fab";

const res = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

beforeEach(() => {
  localStorage.clear();
  vi.mocked(proxyAuthHeaders).mockResolvedValue({ Authorization: "Bearer t" });
});

describe("install id", () => {
  it("is minted once and then stable", () => {
    const a = getInstallId();
    expect(a.length).toBeGreaterThan(0);
    expect(getInstallId()).toBe(a);
    expect(localStorage.getItem(FAB_INSTALL_KEY)).toBe(a);
  });
  it("replaces an invalid stored id", () => {
    localStorage.setItem(FAB_INSTALL_KEY, "*");
    expect(getInstallId()).not.toBe("*");
  });
});

describe("fetchFabEnabled", () => {
  it("returns and caches the answer, derives the url from VITE_AI_RANK_URL", async () => {
    expect(fabUrl()).toBe("https://pt-api.test/api/fab");
    const f = vi.fn().mockResolvedValue(res({ enabled: true }));
    expect(await fetchFabEnabled(f as unknown as typeof fetch)).toBe(true);
    expect(localStorage.getItem(FAB_FEATURES_KEY)).toBe("1");
    const init = (f.mock.calls[0] as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t");
    expect(JSON.parse(init.body as string)).toMatchObject({ op: "features" });
  });
  it("falls back to the cached answer on failure, and null when there is none", async () => {
    const boom = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await fetchFabEnabled(boom as unknown as typeof fetch)).toBeNull();
    localStorage.setItem(FAB_FEATURES_KEY, "1");
    expect(await fetchFabEnabled(boom as unknown as typeof fetch)).toBe(true);
    expect(await fetchFabEnabled(vi.fn().mockResolvedValue(res({}, 500)) as unknown as typeof fetch)).toBe(true);
  });
  it("disabled answer is cached as off", async () => {
    expect(await fetchFabEnabled(vi.fn().mockResolvedValue(res({ enabled: false })) as unknown as typeof fetch)).toBe(false);
    expect(localStorage.getItem(FAB_FEATURES_KEY)).toBe("0");
  });
  it("does not call the server when signed out", async () => {
    vi.mocked(proxyAuthHeaders).mockResolvedValue({});
    const f = vi.fn();
    expect(await fetchFabEnabled(f as unknown as typeof fetch)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});

describe("describeElement", () => {
  const mk = (html: string) => {
    document.body.innerHTML = html;
    return document.body.firstElementChild as Element;
  };
  it("uses aria-label, then text, trimmed to 120 chars", () => {
    expect(describeElement(mk('<button aria-label="Save lead">x</button>'))).toBe("button: Save lead");
    expect(describeElement(mk("<button>  Save \n  lead </button>"))).toBe("button: Save lead");
    expect(describeElement(mk(`<p>${"a".repeat(300)}</p>`)).length).toBeLessThanOrEqual(120);
  });
  it("prefers an explicit role", () => {
    expect(describeElement(mk('<div role="tab">Leads</div>'))).toBe("tab(div): Leads");
  });
  it("never includes typed or selected values", () => {
    const input = mk('<input value="555-0100 secret" placeholder="Phone">') as HTMLInputElement;
    input.value = "typed-secret-1234";
    expect(describeElement(input)).toBe("input: Phone");
    const ta = mk("<textarea>private note</textarea>");
    expect(describeElement(ta)).not.toContain("private");
    expect(describeElement(mk("<select><option>Acme Corp</option></select>"))).not.toContain("Acme");
    const wrap = mk('<label>Phone <input value="555-0199"></label>') as HTMLElement;
    (wrap.querySelector("input") as HTMLInputElement).value = "555-0199";
    expect(describeElement(wrap)).not.toContain("555");
  });
});

describe("buildEnvelope", () => {
  it("has app, origin, surface, then lettered elements", () => {
    const e = buildEnvelope("  hi ", [{ label: "a" }, { label: "b" }], "/desk#leads", 5);
    expect(e.targets).toEqual([
      { role: "app", label: "bb-prospects" },
      { role: "origin", label: "bb-prospects" },
      { role: "surface", label: "/desk#leads" },
      { role: "element", label: "a", chainLabel: "A" },
      { role: "element", label: "b", chainLabel: "B" },
    ]);
    expect(e).toMatchObject({ text: "hi", profile: "chain", createdMs: 5 });
    expect("attachments" in e).toBe(false);
  });
});

describe("sendReport", () => {
  it("ok on queued", async () => {
    const f = vi.fn().mockResolvedValue(res({ ok: true, queued: "q" }));
    expect(await sendReport("t", [], f as unknown as typeof fetch)).toEqual({ ok: true });
    expect(JSON.parse((f.mock.calls[0] as [string, RequestInit])[1].body as string)).toMatchObject({ op: "report" });
  });
  it("plain reasons for known errors, generic for unknown, network error", async () => {
    const r1 = await sendReport("t", [], vi.fn().mockResolvedValue(res({ ok: false, error: "not_enabled" })) as unknown as typeof fetch);
    expect(r1).toEqual({ ok: false, reason: "Reporting is switched off for this device." });
    const r2 = await sendReport("t", [], vi.fn().mockResolvedValue(res({ ok: false, error: "weird" })) as unknown as typeof fetch);
    expect(r2).toEqual({ ok: false, reason: "Report failed (weird)." });
    const r3 = await sendReport("t", [], vi.fn().mockRejectedValue(new Error("x")) as unknown as typeof fetch);
    expect(r3.ok).toBe(false);
    const r4 = await sendReport("t", [], vi.fn().mockResolvedValue(res({ ok: false, error: "too_large" }, 413)) as unknown as typeof fetch);
    expect(r4).toEqual({ ok: false, reason: "That report is too large." });
  });
});
