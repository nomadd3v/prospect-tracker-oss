// Unit tests for trackingHealth.
import { describe, it, expect } from "vitest";
import {
  computeHealth,
  DEAD_AFTER_MS,
  isFieldWindow,
  isHeartbeatPoint,
  shouldPromptAutoArm,
  toTrackPoint,
  zonedParts,
} from "./trackingHealth";

const NOW = Date.parse("2026-08-25T14:00:00.000Z"); // Tue 10:00 EDT

describe("heartbeat tagging", () => {
  it("tags a fix carrying extras.hb as a heartbeat point", () => {
    const pt = toTrackPoint({
      coords: { latitude: 33.7, longitude: -79.0 },
      timestamp: "2026-08-25T13:45:00.000Z",
      is_moving: false,
      extras: { hb: true },
    });
    expect(pt).not.toBeNull();
    expect(pt!.hb).toBe(true);
    expect(pt!.moving).toBe(false);
    expect(isHeartbeatPoint(pt!)).toBe(true);
  });

  it("does NOT tag an ordinary motion fix", () => {
    const pt = toTrackPoint({ coords: { latitude: 1, longitude: 2 }, timestamp: 1_756_000_000_000 });
    expect(pt!.hb).toBeUndefined();
    expect(isHeartbeatPoint(pt!)).toBe(false);
    expect(pt!.ts).toBe(new Date(1_756_000_000_000).toISOString());
  });

  it("rejects unusable coords / timestamps", () => {
    expect(toTrackPoint({ coords: { latitude: NaN, longitude: 1 }, timestamp: "x" })).toBeNull();
    expect(toTrackPoint({ coords: { latitude: 1, longitude: 1 } })).toBeNull();
    expect(toTrackPoint(null)).toBeNull();
  });
});

describe("computeHealth", () => {
  it("is 'off' when the toggle is off, regardless of fix age", () => {
    const h = computeHealth({ enabled: false, lastFixTs: null, queueDepth: 3, lastUploadOk: null, now: NOW });
    expect(h.status).toBe("off");
  });

  it("is 'unknown' when enabled with no fix yet", () => {
    const h = computeHealth({ enabled: true, lastFixTs: null, queueDepth: 0, lastUploadOk: null, now: NOW });
    expect(h.status).toBe("unknown");
  });

  it("is 'ok' within 20 min and reports queue depth", () => {
    const h = computeHealth({
      enabled: true,
      lastFixTs: new Date(NOW - 5 * 60_000).toISOString(),
      queueDepth: 4,
      lastUploadOk: true,
      now: NOW,
    });
    expect(h.status).toBe("ok");
    expect(h.lastFixAgeMin).toBe(5);
    expect(h.label).toContain("4 queued");
  });

  it("is 'dead' (red) once the last fix is older than 20 min while enabled", () => {
    const h = computeHealth({
      enabled: true,
      lastFixTs: new Date(NOW - DEAD_AFTER_MS - 60_000).toISOString(),
      queueDepth: 0,
      lastUploadOk: true,
      now: NOW,
    });
    expect(h.status).toBe("dead");
    expect(h.lastFixAgeMin).toBe(21);
  });
});

describe("auto-arm window (ET, weekdays 08:00–18:59)", () => {
  it("resolves ET parts from a UTC instant", () => {
    const p = zonedParts(new Date("2026-08-25T14:00:00.000Z"));
    expect(p).toEqual({ weekday: 2, hour: 10, date: "2026-08-25" });
  });

  it("is inside the window on a Tuesday at 10:00 EDT", () => {
    expect(isFieldWindow(new Date("2026-08-25T14:00:00.000Z"))).toBe(true);
  });

  it("is outside at 07:59 EDT and at 19:00 EDT", () => {
    expect(isFieldWindow(new Date("2026-08-25T11:59:00.000Z"))).toBe(false);
    expect(isFieldWindow(new Date("2026-08-25T23:00:00.000Z"))).toBe(false);
  });

  it("is outside on Saturday even at noon", () => {
    expect(isFieldWindow(new Date("2026-08-29T16:00:00.000Z"))).toBe(false);
  });

  it("prompts once per ET day, only when tracking is off", () => {
    const now = new Date("2026-08-25T14:00:00.000Z");
    expect(shouldPromptAutoArm({ tracking: false, lastPromptedDate: null, now })).toEqual({ prompt: true, today: "2026-08-25" });
    expect(shouldPromptAutoArm({ tracking: false, lastPromptedDate: "2026-08-25", now }).prompt).toBe(false);
    expect(shouldPromptAutoArm({ tracking: false, lastPromptedDate: "2026-08-24", now }).prompt).toBe(true);
    expect(shouldPromptAutoArm({ tracking: true, lastPromptedDate: null, now }).prompt).toBe(false);
  });

  it("evening in ET is still the same ET date (UTC rollover does not double-prompt)", () => {
    // 2026-08-25 21:30 EDT === 2026-08-26T01:30Z — outside window, and date stays 08-25.
    const r = shouldPromptAutoArm({ tracking: false, lastPromptedDate: "2026-08-25", now: new Date("2026-08-26T01:30:00.000Z") });
    expect(r.today).toBe("2026-08-25");
    expect(r.prompt).toBe(false);
  });
});
