import { describe, it, expect, vi, afterEach } from "vitest";
import { filterValidActions } from "./actionGate.js";

// filterValidActions decides which Claude-proposed mutations reach the client
// (SET_CANVASS_ROUTE writes a route to real prospect records). Pure; no mocks.

const ids = new Set(["a", "b", "c"]);
const good = { type: "SET_CANVASS_ROUTE", label: "Tomorrow", payload: { recordIds: ["a", "b"], date: "2026-09-18" } };

afterEach(() => vi.restoreAllMocks());

describe("actionGate", () => {
  it("passes a well-formed action with known ids, copying only known fields", () => {
    const out = filterValidActions([{ ...good, extra: "dropped" }], ids);
    expect(out).toEqual([good]);
    expect(out[0]).not.toHaveProperty("extra");
  });
  it("returns [] for non-array / garbage input and never throws", () => {
    for (const bad of [null, undefined, "x", 1, {}, [null, 1, "s", []]]) {
      expect(filterValidActions(bad, ids)).toEqual([]);
    }
  });
  it("drops unknown action types", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(filterValidActions([{ ...good, type: "DELETE_ALL" }], ids)).toEqual([]);
  });
  it("filters out recordIds that are not in validIds (prompt-injected ids)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = filterValidActions(
      [{ ...good, payload: { recordIds: ["a", "zzz", 42, "c"], date: "2026-09-18" } }],
      ids,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.payload.recordIds).toEqual(["a", "c"]);
  });
  it("drops the action entirely when no recordId survives", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(filterValidActions([{ ...good, payload: { recordIds: ["zzz"], date: "d" } }], ids)).toEqual([]);
  });
  it.each([
    [{ ...good, label: "" }],
    [{ ...good, label: "   " }],
    [{ ...good, label: 5 }],
    [{ ...good, payload: null }],
    [{ ...good, payload: { recordIds: "a", date: "d" } }],
    [{ ...good, payload: { recordIds: ["a"], date: "" } }],
    [{ ...good, payload: { recordIds: ["a"] } }],
  ])("drops structurally malformed action %#", (bad) => {
    expect(filterValidActions([bad], ids)).toEqual([]);
  });
  it("yields nothing when validIds is empty (no context rows → no mutations)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(filterValidActions([good], new Set())).toEqual([]);
  });
});
