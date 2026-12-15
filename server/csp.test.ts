// Guards the Content-Security-Policy in vercel.json: it must be present, must not allow
// arbitrary script sources, and must carry the hash of the one inline script in index.html
// (the no-flash theme bootstrap), so editing that script without updating the policy fails here.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const csp =
  vercel.headers.find((h) => h.source === "/(.*)")?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";

function directive(name: string): string[] {
  const d = csp.split("; ").find((x) => x.startsWith(name + " "));
  return d ? d.split(" ").slice(1) : [];
}

describe("vercel.json Content-Security-Policy", () => {
  it("exists and locks down plugins, base tag and framing", () => {
    expect(csp).not.toBe("");
    expect(directive("object-src")).toEqual(["'none'"]);
    expect(directive("base-uri")).toEqual(["'self'"]);
    expect(directive("frame-ancestors")).toEqual(["'none'"]);
  });

  it("allows no remote or unsafe script sources", () => {
    const scripts = directive("script-src");
    expect(scripts).toContain("'self'");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
    expect(scripts.some((s) => s.startsWith("http"))).toBe(false);
  });

  it("carries the hash of every inline script in index.html", () => {
    const html = readFileSync("index.html", "utf8");
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(inline.length).toBeGreaterThan(0);
    for (const body of inline) {
      const hash = createHash("sha256").update(body ?? "").digest("base64");
      expect(directive("script-src")).toContain(`'sha256-${hash}'`);
    }
  });

  it("lets the app reach its own API origin (src/lib/apiBase.ts)", () => {
    const base = readFileSync("src/lib/apiBase.ts", "utf8");
    const origin = /API_ORIGIN = "([^"]+)"/.exec(base)?.[1];
    expect(origin).toBeTruthy();
    expect(directive("connect-src")).toContain(origin);
  });
});
