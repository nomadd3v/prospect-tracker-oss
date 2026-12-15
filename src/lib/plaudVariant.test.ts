// Regression: Plaud Inbox "same-day" variant must cut off drafts by their
// LOCAL calendar day, not the UTC date of `recorded_at` (verbatim UTC
// `start_at`, see plaudIngest.ts). Mirrors the fix pattern in
// locationTracking.timezone.test.ts — force a non-UTC zone so an evening
// local timestamp already reads as "tomorrow" in UTC, and the bug (a naive
// `startsWith`/slice on the UTC string) would manifest as a false negative.
process.env.TZ = "America/New_York";

import { describe, it, expect } from "vitest";
import { filterDraftsByVariant } from "./plaudIngest";

interface Draft {
  id: string;
  recorded_at: string | null;
}

describe("filterDraftsByVariant", () => {
  // "today" from the caller's perspective, expressed as a LOCAL date string.
  const today = "2026-06-01";

  it("keeps today's draft in both same-day and backlog", () => {
    const drafts: Draft[] = [{ id: "a", recorded_at: "2026-06-01T16:00:00.000Z" }]; // noon EDT
    expect(filterDraftsByVariant(drafts, "same-day", today).map((d) => d.id)).toEqual(["a"]);
    expect(filterDraftsByVariant(drafts, "backlog", today).map((d) => d.id)).toEqual(["a"]);
  });

  it("keeps yesterday's draft only in backlog, not same-day", () => {
    const drafts: Draft[] = [{ id: "b", recorded_at: "2026-05-31T18:00:00.000Z" }]; // 2pm EDT, prior day
    expect(filterDraftsByVariant(drafts, "same-day", today)).toEqual([]);
    expect(filterDraftsByVariant(drafts, "backlog", today).map((d) => d.id)).toEqual(["b"]);
  });

  it("never hides a null recorded_at draft in either variant", () => {
    const drafts: Draft[] = [{ id: "c", recorded_at: null }];
    expect(filterDraftsByVariant(drafts, "same-day", today).map((d) => d.id)).toEqual(["c"]);
    expect(filterDraftsByVariant(drafts, "backlog", today).map((d) => d.id)).toEqual(["c"]);
  });

  it("never hides an undefined-shaped recorded_at draft in either variant", () => {
    // Defensive: same falsy-guard path as null, in case a row arrives with "".
    const drafts: Draft[] = [{ id: "d", recorded_at: "" }];
    expect(filterDraftsByVariant(drafts, "same-day", today).map((d) => d.id)).toEqual(["d"]);
    expect(filterDraftsByVariant(drafts, "backlog", today).map((d) => d.id)).toEqual(["d"]);
  });

  it("TZ edge: evening local time already reads as tomorrow in UTC — still counts as today locally", () => {
    // 2026-05-31 22:15 EDT === 2026-06-01T02:15Z. UTC date is 06-01, LOCAL date is 05-31.
    // If "today" (local) is 05-31, this draft must show in same-day.
    const localToday = "2026-05-31";
    const drafts: Draft[] = [{ id: "e", recorded_at: "2026-06-01T02:15:00.000Z" }];
    expect(filterDraftsByVariant(drafts, "same-day", localToday).map((d) => d.id)).toEqual(["e"]);
    // And from the "next" local day's perspective, it must NOT show — it was yesterday.
    expect(filterDraftsByVariant(drafts, "same-day", "2026-06-01")).toEqual([]);
  });
});
