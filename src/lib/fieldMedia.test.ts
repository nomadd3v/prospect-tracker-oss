// Unit tests for fieldMedia.
import { describe, it, expect } from "vitest";
import {
  baseMime, extForMime, mediaPath, captureToRow, rowToMedia, isDuplicateUpload, stopsNearFix, durationLabel,
} from "./fieldMedia";

const REP = "00000000-0000-4000-a000-000000000001";

describe("fieldMedia paths + rows", () => {
  it("strips codec params and maps extensions", () => {
    expect(baseMime("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(extForMime("audio/webm;codecs=opus")).toBe("webm");
    expect(extForMime("audio/mp4")).toBe("m4a");
    expect(extForMime("image/jpeg")).toBe("jpg");
    expect(extForMime("application/x-weird")).toBe("bin");
  });

  it("puts the rep id first — the folder the storage policy checks", () => {
    expect(mediaPath(REP, "voice", "abc", "audio/webm;codecs=opus")).toBe(`${REP}/voice/abc.webm`);
    expect(mediaPath(REP, "photo", "p1", "image/jpeg").split("/")[0]).toBe(REP);
  });

  it("builds an insert row carrying the start-of-capture stamp and fix", () => {
    const row = captureToRow({
      id: "m1", kind: "voice", mime: "audio/webm;codecs=opus", bytes: 1234,
      capturedAt: "2026-10-15T14:32:00.000Z", durationMs: 42_000,
      fix: { lat: 33.55, lng: -79.04, accuracyM: 8 }, stopId: null,
    }, REP);
    expect(row).toMatchObject({
      id: "m1", rep_id: REP, kind: "voice", mime: "audio/webm", bytes: 1234, duration_ms: 42_000,
      captured_at: "2026-10-15T14:32:00.000Z", lat: 33.55, lng: -79.04, accuracy_m: 8,
      stop_id: null, lead_id: null, status: "uploaded", storage_path: `${REP}/voice/m1.webm`,
    });
    const back = rowToMedia(row);
    expect(back.fix).toEqual({ lat: 33.55, lng: -79.04, accuracyM: 8 });
    expect(back.capturedAt).toBe("2026-10-15T14:32:00.000Z");
  });

  it("a capture without GPS stores null coords (never 0,0)", () => {
    const row = captureToRow({ id: "x", kind: "photo", mime: "image/jpeg", bytes: 1, capturedAt: "2026-10-15T00:00:00Z", fix: null }, REP);
    expect(row.lat).toBeNull();
    expect(rowToMedia(row).fix).toBeNull();
  });

  it("treats a duplicate object on retry as success", () => {
    expect(isDuplicateUpload(409, "")).toBe(true);
    expect(isDuplicateUpload(400, '{"error":"Duplicate","message":"The resource already exists"}')).toBe(true);
    expect(isDuplicateUpload(400, '{"error":"invalid mime"}')).toBe(false);
    expect(isDuplicateUpload(403, "Duplicate")).toBe(false);
  });

  it("finds stops near a fix, nearest first, skipping uncoordinated stops", () => {
    const stops = [
      { id: "far", lat: 33.60, lng: -79.04 },
      { id: "near", lat: 33.5501, lng: -79.0401 },
      { id: "none", lat: undefined, lng: undefined },
      { id: "zero", lat: 0, lng: 0 },
    ];
    const got = stopsNearFix({ lat: 33.55, lng: -79.04 }, stops, 0.1);
    expect(got.map((g) => g.stop.id)).toEqual(["near"]);
  });

  it("formats durations", () => {
    expect(durationLabel(65_000)).toBe("1:05");
    expect(durationLabel(null)).toBe("0:00");
  });
});
