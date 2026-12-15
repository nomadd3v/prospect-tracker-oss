// Unit tests for storage.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { loadFromStorage, saveToStorage, setStorageQuotaHandler, getStorageEstimate } from "./storage";

// ---------------------------------------------------------------------------
// Test setup notes
//
// happy-dom's `localStorage` bypasses `Storage.prototype` for property
// access (verified empirically — spying on `Storage.prototype.setItem` never
// intercepts calls made through the real `localStorage` instance here), so
// we swap in a fully synthetic in-memory Storage, mirroring the pattern
// `offlineQueue.test.ts` already uses in this repo. `throwOnSetItem` is a
// per-key failure injector so tests can simulate QuotaExceededError (and its
// legacy-browser variants) on specific writes while other keys behave
// normally — including the module's own internal trim-write to
// `bb-tracks`.
// ---------------------------------------------------------------------------

const mem = new Map<string, string>();
let throwOnSetItem: ((key: string, value: string) => Error | null) | null = null;
const setItemCalls: Array<{ key: string; value: string }> = [];

const fakeStorage: Storage = {
  get length() {
    return mem.size;
  },
  clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => {
    mem.delete(k);
  },
  setItem: (k: string, v: string) => {
    setItemCalls.push({ key: k, value: v });
    if (throwOnSetItem) {
      const err = throwOnSetItem(k, v);
      if (err) throw err;
    }
    mem.set(k, v);
  },
};

Object.defineProperty(globalThis, "localStorage", { value: fakeStorage, writable: true });

function quotaError(name = "QuotaExceededError"): Error {
  const e = new Error("The quota has been exceeded.");
  e.name = name;
  return e;
}

function quotaErrorWithCode(code: number): Error {
  const e = new Error("quota exceeded") as Error & { code?: number };
  e.code = code;
  return e;
}

beforeEach(() => {
  mem.clear();
  throwOnSetItem = null;
  setItemCalls.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Default quota handler (must run before any test reassigns it — module
// state for `quotaHandler` is a singleton shared across this whole file).
// ---------------------------------------------------------------------------

describe("default quota handler", () => {
  it("logs to console.error when no custom handler has been registered", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    throwOnSetItem = (key) => (key === "default-handler-key" ? quotaError() : null);

    saveToStorage("default-handler-key", { a: 1 });

    // Both the initial write and the post-trim retry failed.
    expect(setItemCalls.filter((c) => c.key === "default-handler-key")).toHaveLength(2);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Quota exceeded; could not save key "default-handler-key"'),
    );
  });
});

describe("loadFromStorage / saveToStorage round trip", () => {
  it("round-trips an object through save then load", () => {
    saveToStorage("k1", { a: 1, b: [1, 2, 3], c: "text" });
    expect(loadFromStorage("k1", null)).toEqual({ a: 1, b: [1, 2, 3], c: "text" });
  });

  it("returns the fallback when the key is missing", () => {
    expect(loadFromStorage("missing-key", "fallback")).toBe("fallback");
  });

  it("returns the fallback on corrupt JSON rather than throwing", () => {
    localStorage.setItem("corrupt", "{not valid json");
    expect(loadFromStorage("corrupt", "fallback")).toBe("fallback");
  });

  it("KNOWN-ODDITY: an empty-string stored value is treated as 'missing' (falsy check), not parsed", () => {
    // saveToStorage would never write "" for a JSON.stringify'd value, but a
    // caller (or a previous app version) could still leave "" in storage —
    // loadFromStorage's `if (!raw) return fallback` treats "" the same as a
    // missing key rather than attempting to JSON.parse it.
    localStorage.setItem("empty-string-key", "");
    expect(loadFromStorage("empty-string-key", "fallback")).toBe("fallback");
  });

  it("round-trips primitive and null payloads", () => {
    saveToStorage("num", 42);
    saveToStorage("nullish", null);
    expect(loadFromStorage("num", 0)).toBe(42);
    expect(loadFromStorage("nullish", "fallback")).toBe(null);
  });
});

describe("saveToStorage — non-quota errors", () => {
  it("logs a warning, does not retry, and does not persist on a non-quota error", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    throwOnSetItem = (key) => (key === "k2" ? new Error("some unrelated storage failure") : null);

    saveToStorage("k2", { x: 1 });

    expect(setItemCalls.filter((c) => c.key === "k2")).toHaveLength(1); // no retry attempted
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Failed to save key "k2"'));
    expect(loadFromStorage("k2", "unset")).toBe("unset");
  });
});

describe("saveToStorage — quota exceeded path (setStorageQuotaHandler wiring + retry/trim)", () => {
  it("trims bb-tracks to the last 14 days and retries once, persisting on retry success", () => {
    const now = Date.now();
    const points = Array.from({ length: 20 }, (_, i) => ({
      lat: 1,
      lng: 2,
      ts: new Date(now - i * 24 * 60 * 60 * 1000).toISOString(), // day 0 (newest) .. day 19 (oldest)
    }));
    localStorage.setItem("bb-tracks", JSON.stringify(points));

    let attemptsForTarget = 0;
    throwOnSetItem = (key) => {
      if (key !== "k3") return null;
      attemptsForTarget++;
      return attemptsForTarget === 1 ? quotaError() : null; // only the first attempt fails
    };

    saveToStorage("k3", { hello: "world" });

    // Retry succeeded — payload persisted.
    expect(loadFromStorage("k3", null)).toEqual({ hello: "world" });
    expect(attemptsForTarget).toBe(2); // initial + retry

    // bb-tracks was trimmed: oldest point dropped, newest retained.
    const trimmed = JSON.parse(localStorage.getItem("bb-tracks")!) as Array<{ ts: string }>;
    expect(trimmed.length).toBeLessThan(20);
    expect(trimmed.some((p) => p.ts === points[0].ts)).toBe(true); // newest kept
    expect(trimmed.some((p) => p.ts === points[19].ts)).toBe(false); // oldest (19 days back) dropped
  });

  it("fires the registered onQuotaExceeded callback when the retry after trim also fails", () => {
    const handler = vi.fn();
    setStorageQuotaHandler(handler);
    throwOnSetItem = (key) => (key === "k4" ? quotaError() : null); // fails on every attempt

    saveToStorage("k4", { big: "data" });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith("k4");
    expect(loadFromStorage("k4", "unset")).toBe("unset"); // never persisted
  });

  it("catches exceptions thrown by the registered quota handler without propagating", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    setStorageQuotaHandler(() => {
      throw new Error("handler blew up");
    });
    throwOnSetItem = (key) => (key === "k5" ? quotaError() : null);

    expect(() => saveToStorage("k5", { a: 1 })).not.toThrow();
    expect(errorSpy).toHaveBeenCalledWith("[storage] quotaHandler threw:", expect.any(Error));
  });

  it("treats the legacy Firefox NS_ERROR_DOM_QUOTA_REACHED name as a quota error and retries", () => {
    let attemptsForTarget = 0;
    throwOnSetItem = (key) => {
      if (key !== "k6") return null;
      attemptsForTarget++;
      return attemptsForTarget === 1 ? quotaError("NS_ERROR_DOM_QUOTA_REACHED") : null;
    };

    saveToStorage("k6", { ok: true });

    expect(attemptsForTarget).toBe(2); // retried, so it was recognized as a quota error
    expect(loadFromStorage("k6", null)).toEqual({ ok: true });
  });

  it("treats a legacy Safari/iOS DOMException code 22 as a quota error and retries", () => {
    let attemptsForTarget = 0;
    throwOnSetItem = (key) => {
      if (key !== "k7") return null;
      attemptsForTarget++;
      return attemptsForTarget === 1 ? quotaErrorWithCode(22) : null;
    };

    saveToStorage("k7", { ok: true });

    expect(attemptsForTarget).toBe(2);
    expect(loadFromStorage("k7", null)).toEqual({ ok: true });
  });

  it("treats DOMException code 1014 as a quota error and retries", () => {
    let attemptsForTarget = 0;
    throwOnSetItem = (key) => {
      if (key !== "k8") return null;
      attemptsForTarget++;
      return attemptsForTarget === 1 ? quotaErrorWithCode(1014) : null;
    };

    saveToStorage("k8", { ok: true });

    expect(attemptsForTarget).toBe(2);
    expect(loadFromStorage("k8", null)).toEqual({ ok: true });
  });

  it("KNOWN-ODDITY: trimLocationTracks silently no-ops on corrupt bb-tracks JSON, but the retry still proceeds", () => {
    localStorage.setItem("bb-tracks", "{not valid json");

    let attemptsForTarget = 0;
    throwOnSetItem = (key) => {
      if (key !== "k9") return null;
      attemptsForTarget++;
      return attemptsForTarget === 1 ? quotaError() : null;
    };

    // Should not throw despite bb-tracks being corrupt JSON — trim's
    // parse failure is caught internally and the retry still proceeds.
    expect(() => saveToStorage("k9", { ok: true })).not.toThrow();
    expect(loadFromStorage("k9", null)).toEqual({ ok: true });
    // bb-tracks is left untouched (trim gave up on the parse error).
    expect(localStorage.getItem("bb-tracks")).toBe("{not valid json");
  });
});

describe("getStorageEstimate", () => {
  it("returns a number and never throws against a populated store", () => {
    localStorage.setItem("a", "12345");
    localStorage.setItem("b", "67890");
    const estimate = getStorageEstimate();
    expect(typeof estimate).toBe("number");
    expect(Number.isFinite(estimate)).toBe(true);
  });

  it("returns 0 when JSON.stringify(localStorage) throws (defensive fallback)", () => {
    // Simulate an engine where stringifying the Storage object itself blows
    // up (e.g. a circular/hostile getter) — getStorageEstimate must not
    // propagate that.
    const originalStringify = JSON.stringify;
    vi.spyOn(JSON, "stringify").mockImplementation((v, ...rest) => {
      if (v === localStorage) throw new Error("stringify blew up");
      return originalStringify(v, ...(rest as []));
    });
    expect(getStorageEstimate()).toBe(0);
  });
});
