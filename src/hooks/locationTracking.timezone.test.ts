// Regression: location points must group/flush by their LOCAL date, not the UTC
// date of their ISO timestamp. Before the fix, `p.ts.startsWith(localDate)` dropped
// every point captured between UTC-midnight and local-midnight (e.g. 8pm–midnight
// EDT) — silently losing evening drives. Force a negative-offset zone so UTC ≠ local
// in the evening and the bug would manifest.
process.env.TZ = "America/New_York";

import { describe, it, expect } from "vitest";
import { getMileageByDay } from "./useLocationTracking";
import { localDateStr } from "../lib/date";

describe("getMileageByDay — local-date grouping (timezone regression)", () => {
  it("groups an evening point by its LOCAL date, not its UTC date", () => {
    // 2026-05-31 22:15 EDT === 2026-06-01T02:15Z. UTC date = 06-01; LOCAL date = 05-31.
    const pts = [
      { lat: 33.6, lng: -79.0, ts: "2026-06-01T02:15:00.000Z" },
      { lat: 33.61, lng: -79.01, ts: "2026-06-01T02:20:00.000Z" },
    ];
    const days = getMileageByDay(pts);
    expect(days).toHaveLength(1);
    expect(days[0]!.date).toBe("2026-05-31"); // would be "2026-06-01" with the UTC-slice bug
  });

  it("groups each point by localDateStr(ts) — TZ-agnostic invariant", () => {
    const pts = [
      { lat: 1, lng: 1, ts: "2026-06-01T02:15:00.000Z" }, // evening 05-31 EDT
      { lat: 2, lng: 2, ts: "2026-05-31T16:00:00.000Z" }, // midday 05-31 EDT
    ];
    const days = getMileageByDay(pts);
    // every produced day key must be a real local date of one of the points
    const localDays = new Set(pts.map((p) => localDateStr(new Date(p.ts))));
    for (const d of days) expect(localDays.has(d.date)).toBe(true);
    // both points fall on the same LOCAL day → one bucket
    expect(days).toHaveLength(1);
    expect(days[0]!.date).toBe("2026-05-31");
  });
});
