// Unit tests for fieldWorkingSet.
import { describe, it, expect } from "vitest";
import { releasablePulls, releasableCheckouts, referencedDbIds, hasRepInput, WORKING_SET_STOP_WINDOW, PULL_COUNTS } from "./fieldWorkingSet";
import type { DbRecord } from "../types/prospect";

const rec = (id: string, over: Partial<DbRecord> = {}) =>
  ({ id, status: "unworked", metadata: { fieldPull: "2026-09-24" }, ...over }) as DbRecord;

describe("releasablePulls", () => {
  it("keeps only pulled + still-unworked + unreferenced records", () => {
    const records = [
      rec("pulled-free"),
      rec("pulled-on-stop"),
      rec("pulled-worked", { status: "in_canvass" }),
      rec("never-pulled", { metadata: {} }),
      rec("no-metadata", { metadata: undefined }),
    ];
    const out = releasablePulls(records, new Set(["pulled-on-stop"]));
    expect(out.map((r) => r.id)).toEqual(["pulled-free"]);
  });

  it("pins the working-set window and pull sizes", () => {
    expect(WORKING_SET_STOP_WINDOW).toEqual({ pastDays: 7, futureDays: 14 });
    expect([...PULL_COUNTS]).toEqual([10, 25, 50]);
  });
});

describe("releasableCheckouts", () => {
  const full = (id: string, over: Partial<DbRecord> = {}): DbRecord =>
    ({
      id, businessName: id, address: "", city: "", zip: "", area: "", scrapedPhone: "", verifiedPhone: "",
      scrapedEmail: "", verifiedEmail: "", website: "", type: "", rating: 0, reviews: 0, score: 0,
      priority: "cold", status: "unworked", dayAssigned: "", scrapedContactName: "", verifiedContactName: "",
      scrapedContactTitle: "", verifiedContactTitle: "", notes: "", menuLink: "", cooldownDate: "",
      droppedCount: 0, tags: [], lat: 0, lng: 0, metadata: { fieldPull: "2026-09-24" },
      referralSource: "", createdAt: "", updatedAt: "", ...over,
    }) as DbRecord;

  it("drops records with rep input, references, or non-unworked status", () => {
    const records = [
      full("clean"),
      full("has-notes", { notes: "talked to owner" }),
      full("verified-phone", { verifiedPhone: "8035551212" }),
      full("verified-email", { verifiedEmail: "a@b.c" }),
      full("verified-contact", { verifiedContactName: "Sam" }),
      full("day-assigned", { dayAssigned: "Mon" }),
      full("tagged", { tags: ["x"] }),
      full("listed", { listIds: ["l1"] }),
      full("on-stop"),
      full("on-followup"),
      full("worked", { status: "in_canvass" }),
      full("not-pulled", { metadata: {} }),
      full("universe-clean", { metadata: { fieldPull: "2026-09-24", source: "universe", rv_revenue_tier: "HIGH" } }),
    ];
    const refs = referencedDbIds([{ fromDbId: "on-stop" }], [{ dbRecordId: "on-followup" }]);
    expect(releasableCheckouts(records, refs).map((r) => r.id)).toEqual(["clean", "universe-clean"]);
  });

  it("hasRepInput ignores scraped-only data", () => {
    expect(hasRepInput(full("s", { scrapedPhone: "1", scrapedEmail: "e", scrapedContactName: "n" }))).toBe(false);
    expect(hasRepInput(full("n", { notes: "  " }))).toBe(false);
    expect(hasRepInput(full("p", { referralSource: "Matt" }))).toBe(true);
  });
});
