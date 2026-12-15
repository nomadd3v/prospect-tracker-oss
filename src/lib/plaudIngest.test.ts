// Unit tests for plaudIngest.
import { describe, it, expect } from "vitest";
import {
  selectRecaps,
  toDraftVisit,
  selectIngestable,
  FIELD_VISIT_TEMPLATE_TAB,
  type PlaudNoteItem,
  type PlaudRecording,
} from "./plaudIngest";
import type { TranscriptExtraction } from "../types/prospect";

const rec = (over: Partial<PlaudRecording> & { id: string }): PlaudRecording => ({
  name: "visit", start_at: "2026-05-28T16:55:45", created_at: "2026-05-28T19:53:02", duration: 1000, ...over,
});

describe("selectRecaps", () => {
  const templateInline: PlaudNoteItem = { data_tab_name: FIELD_VISIT_TEMPLATE_TAB, data_content: "Business: Cafe\nCity: Town" };
  const templateLinkOnly: PlaudNoteItem = { data_tab_name: FIELD_VISIT_TEMPLATE_TAB, data_content: "", data_link: "https://s3/presigned" };
  const summary: PlaudNoteItem = { data_type: "auto_sum_note", data_title: "Summary", data_content: "Prose overview…" };

  it("ranks template first, summary second", () => {
    const c = selectRecaps([summary, templateInline]);
    expect(c.map((x) => x.source)).toEqual(["template", "summary"]);
    expect(c[0]!.text).toContain("Business: Cafe");
  });

  it("surfaces the presigned link when template content is empty (no silent drop)", () => {
    const c = selectRecaps([templateLinkOnly, summary]);
    expect(c[0]).toMatchObject({ source: "template", text: "", link: "https://s3/presigned" });
    // summary still offered as the fallback the caller uses if the link fails
    expect(c[1]).toMatchObject({ source: "summary" });
    expect(c[1]!.text).toBe("Prose overview…");
  });

  it("returns only the summary when no template note exists", () => {
    expect(selectRecaps([summary]).map((x) => x.source)).toEqual(["summary"]);
  });

  it("returns empty when neither source has content or a link", () => {
    expect(selectRecaps([{ data_tab_name: FIELD_VISIT_TEMPLATE_TAB, data_content: "" }])).toEqual([]);
    expect(selectRecaps([])).toEqual([]);
  });
});

describe("toDraftVisit", () => {
  const extraction: TranscriptExtraction = {
    business: { name: "Milk and Honey Coffee Cafe", city: "" },
    fields: { contact: "", phone: "", email: "", priority: "warm", followUpDate: "" },
    summary: "brief unsolicited visit",
  };

  it("bundles provenance + carries start_at VERBATIM (UTC, not shifted)", () => {
    const d = toDraftVisit(rec({ id: "abc", name: "Milk and Honey", start_at: "2026-05-28T16:55:45" }), extraction);
    expect(d.sourceRecordingId).toBe("abc");
    expect(d.recordingName).toBe("Milk and Honey");
    expect(d.recordedAt).toBe("2026-05-28T16:55:45"); // UTC, unchanged — not 12:55 local
    expect(d.extraction.business.name).toBe("Milk and Honey Coffee Cafe");
  });
});

describe("selectIngestable", () => {
  const recs = [
    rec({ id: "old", start_at: "2026-05-20T10:00:00" }),
    rec({ id: "mid", start_at: "2026-05-28T16:55:45" }),
    rec({ id: "new", start_at: "2026-05-29T20:25:04" }),
    rec({ id: "notime", start_at: "" }),
  ];

  it("filters by `since` and sorts oldest-first", () => {
    const out = selectIngestable(recs, { since: "2026-05-25T00:00:00" });
    expect(out.map((r) => r.id)).toEqual(["mid", "new"]);
  });

  it("excludes already-seen recordings (idempotency)", () => {
    const out = selectIngestable(recs, { seenIds: new Set(["mid"]) });
    expect(out.map((r) => r.id)).toEqual(["old", "new"]); // notime dropped (no start_at)
  });

  it("drops recordings with no start_at", () => {
    expect(selectIngestable(recs).map((r) => r.id)).not.toContain("notime");
  });
});
