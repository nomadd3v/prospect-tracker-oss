// Unit tests for bundleSecretScan.
import { describe, it, expect } from "vitest";
import {
  SENSITIVE_VITE_VAR_RE,
  ALLOWLISTED_VITE_VARS,
  selectSensitiveViteVars,
  findLeakedValues,
} from "../../scripts/lib/bundleSecretScan.mjs";

describe("SENSITIVE_VITE_VAR_RE", () => {
  it("matches the two vars that actually leaked", () => {
    expect(SENSITIVE_VITE_VAR_RE.test("VITE_INGEST_SECRET")).toBe(true);
    expect(SENSITIVE_VITE_VAR_RE.test("VITE_ADMIN_PIN_HASH")).toBe(true);
  });
  it("matches the allowlisted key too — allowlisting happens in selectSensitiveViteVars, not the regex", () => {
    expect(SENSITIVE_VITE_VAR_RE.test("VITE_SUPABASE_ANON_KEY")).toBe(true);
  });
  it("does not match a non-VITE_ or non-sensitive-suffix var", () => {
    expect(SENSITIVE_VITE_VAR_RE.test("VITE_TOOLS_URL")).toBe(false);
    expect(SENSITIVE_VITE_VAR_RE.test("SUPABASE_ANON_KEY")).toBe(false); // no VITE_ prefix
    expect(SENSITIVE_VITE_VAR_RE.test("VITE_AI_RANK_URL")).toBe(false);
  });
});

describe("FAB mailbox key", () => {
  it("would be caught if anyone ever exposed it as a VITE_ var, and the real name is server-only", () => {
    expect(SENSITIVE_VITE_VAR_RE.test("VITE_FAB_MAILBOX_KEY")).toBe(true);
    expect(selectSensitiveViteVars({ VITE_FAB_MAILBOX_KEY: "k" })).toEqual({ VITE_FAB_MAILBOX_KEY: "k" });
    // The server var has no VITE_ prefix, so Vite never inlines it into the client bundle.
    expect(SENSITIVE_VITE_VAR_RE.test("FAB_MAILBOX_KEY")).toBe(false);
  });
});

describe("selectSensitiveViteVars", () => {
  it("selects a secret-shaped var with a real value", () => {
    const out = selectSensitiveViteVars({ VITE_INGEST_SECRET: "abc123" });
    expect(out).toEqual({ VITE_INGEST_SECRET: "abc123" });
  });
  it("drops the allowlisted key even though it matches the pattern", () => {
    expect(ALLOWLISTED_VITE_VARS.has("VITE_SUPABASE_ANON_KEY")).toBe(true);
    const out = selectSensitiveViteVars({ VITE_SUPABASE_ANON_KEY: "public-anon-key" });
    expect(out).toEqual({});
  });
  it("drops empty/undefined values", () => {
    const out = selectSensitiveViteVars({ VITE_INGEST_SECRET: "", VITE_ADMIN_PIN_HASH: undefined as unknown as string });
    expect(out).toEqual({});
  });
  it("ignores non-sensitive vars entirely", () => {
    const out = selectSensitiveViteVars({ VITE_SUPABASE_URL: "https://x.supabase.co" });
    expect(out).toEqual({});
  });
});

describe("findLeakedValues", () => {
  it("flags a sensitive var whose value appears in a bundle file", () => {
    const leaks = findLeakedValues(
      { VITE_INGEST_SECRET: "test-leak-canary" },
      [{ path: "dist/assets/index-abc.js", content: "const x='test-leak-canary';" }],
    );
    expect(leaks).toEqual([{ key: "VITE_INGEST_SECRET", file: "dist/assets/index-abc.js" }]);
  });
  it("finds nothing when the value isn't present", () => {
    const leaks = findLeakedValues(
      { VITE_INGEST_SECRET: "test-leak-canary" },
      [{ path: "dist/assets/index-abc.js", content: "no secrets here" }],
    );
    expect(leaks).toEqual([]);
  });
  it("checks multiple files and multiple keys", () => {
    const leaks = findLeakedValues(
      { A: "secret-a", B: "secret-b" },
      [
        { path: "f1.js", content: "contains secret-a" },
        { path: "f2.js", content: "contains secret-b" },
      ],
    );
    expect(leaks).toEqual([
      { key: "A", file: "f1.js" },
      { key: "B", file: "f2.js" },
    ]);
  });
});
