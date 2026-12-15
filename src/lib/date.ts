// Local-calendar date helpers (YYYY-MM-DD in the device time zone, not UTC).
export function localDateStr(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Today's date (YYYY-MM-DD) in the device's local time zone. */
export function localTodayStr(): string {
  return localDateStr(new Date());
}

// ---------------------------------------------------------------------------
// Calendar arithmetic on YYYY-MM-DD strings (local-date semantics — the same
// convention as localDateStr above, so no UTC drift across midnight).
// ---------------------------------------------------------------------------

/** Parse a YYYY-MM-DD string into a local-time Date at midnight. */
export function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** Shift a YYYY-MM-DD string by `n` days (negative allowed). */
export function addDays(iso: string, n: number): string {
  const d = parseLocalDate(iso);
  d.setDate(d.getDate() + n);
  return localDateStr(d);
}

/** Monday (ISO week start) of the week containing `iso`. Sunday maps to the
 * FOLLOWING Monday — planning from a Sunday is about the coming week. */
export function weekStartMonday(iso: string): string {
  const d = parseLocalDate(iso);
  const dow = d.getDay(); // 0 = Sun … 6 = Sat
  const offset = dow === 0 ? 1 : 1 - dow;
  return addDays(iso, offset);
}

/** Working-week day keys, Monday to Friday. */
export const WEEKDAY_KEYS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;
export type WeekdayKey = (typeof WEEKDAY_KEYS)[number];

/** Map Mon..Fri to the real YYYY-MM-DD dates of the week starting `weekStart`.
 * `weekStart` is normalised to its Monday first, so any date in the week works. */
export function weekDates(weekStart: string): Record<WeekdayKey, string> {
  const mon = weekStartMonday(weekStart);
  return {
    Mon: mon,
    Tue: addDays(mon, 1),
    Wed: addDays(mon, 2),
    Thu: addDays(mon, 3),
    Fri: addDays(mon, 4),
  };
}

/** Short human label for a YYYY-MM-DD string, e.g. "Thu, Sep 24". */
export function formatShortDate(iso: string): string {
  return parseLocalDate(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}
