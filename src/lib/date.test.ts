// Unit tests for date.
import { describe, it, expect } from "vitest";
import { addDays, weekStartMonday, weekDates, parseLocalDate, localDateStr } from "./date";

describe("date helpers", () => {
  it("addDays shifts across month/year boundaries", () => {
    expect(addDays("2026-09-24", 1)).toBe("2026-09-25");
    expect(addDays("2026-09-30", 1)).toBe("2026-10-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("weekStartMonday returns the Monday of the containing week (Sunday rolls forward)", () => {
    expect(weekStartMonday("2026-09-21")).toBe("2026-09-21"); // Monday
    expect(weekStartMonday("2026-09-24")).toBe("2026-09-21"); // Thursday
    expect(weekStartMonday("2026-09-26")).toBe("2026-09-21"); // Saturday
    expect(weekStartMonday("2026-09-27")).toBe("2026-09-28"); // Sunday -> next Monday
  });

  it("weekDates maps Mon..Fri to ISO strings of that week, normalising to Monday", () => {
    const expected = {
      Mon: "2026-09-21",
      Tue: "2026-09-22",
      Wed: "2026-09-23",
      Thu: "2026-09-24",
      Fri: "2026-09-25",
    };
    expect(weekDates("2026-09-21")).toEqual(expected);
    expect(weekDates("2026-09-24")).toEqual(expected);
  });

  it("parseLocalDate/localDateStr round-trip without UTC drift", () => {
    expect(localDateStr(parseLocalDate("2026-01-05"))).toBe("2026-01-05");
  });
});
