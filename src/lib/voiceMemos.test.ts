// Unit tests for voiceMemos.
import { describe, it, expect } from "vitest";
import { mergeMemos, fixCandidates } from "./voiceMemos";
import type { FieldMedia } from "./fieldMedia";
import type { QueuedMedia } from "./mediaQueue";
import { pickAudioMime } from "../hooks/useVoiceRecorder";

function remote(id: string, at: string, status: FieldMedia["status"] = "transcribed"): FieldMedia {
  return {
    id, repId: "r", kind: "voice", storagePath: `r/voice/${id}.webm`, mime: "audio/webm", bytes: 1, durationMs: 1000,
    capturedAt: at, fix: null, stopId: null, leadId: null, status, transcript: "hi", sttEngine: null, error: null, createdAt: at,
  };
}
function local(id: string, at: string, kind: "voice" | "photo" = "voice"): QueuedMedia {
  return { id, kind, mime: "audio/webm", bytes: 1, capturedAt: at, queuedAt: at, attempts: 0 };
}

describe("mergeMemos", () => {
  it("shows local + remote newest first, local wins while still queued, photos excluded", () => {
    const views = mergeMemos(
      [local("a", "2026-10-15T15:00:00Z"), local("p", "2026-10-15T16:00:00Z", "photo"), local("dup", "2026-10-15T13:00:00Z")],
      [remote("b", "2026-10-15T14:00:00Z"), remote("dup", "2026-10-15T13:00:00Z", "uploaded")],
    );
    expect(views.map((v) => (v.where === "local" ? `L:${v.item.id}` : `R:${v.media.id}`))).toEqual(["L:a", "R:b", "L:dup"]);
  });
});

describe("fixCandidates — the memo's own GPS stamp", () => {
  const stops = [
    { id: "sunrise", lat: 33.5500, lng: -79.0400 },
    { id: "next-door", lat: 33.5512, lng: -79.0400 }, // ~440 ft north
    { id: "far", lat: 33.70, lng: -79.00 },
  ];
  it("flags the nearest stop as recorded-here", () => {
    const c = fixCandidates({ lat: 33.5501, lng: -79.0400 }, "2026-10-15T14:00:00Z", stops);
    expect(c).toHaveLength(1);
    expect(c[0].stop.id).toBe("sunrise");
    expect(c[0].atRecording).toBe(true);
  });
  it("offers nothing without a fix or timestamp, or when no stop is close", () => {
    expect(fixCandidates(null, "2026-10-15T14:00:00Z", stops)).toEqual([]);
    expect(fixCandidates({ lat: 33.55, lng: -79.04 }, undefined, stops)).toEqual([]);
    expect(fixCandidates({ lat: 34.0, lng: -78.0 }, "2026-10-15T14:00:00Z", stops)).toEqual([]);
  });
});

describe("pickAudioMime", () => {
  it("prefers webm/opus, falls back to mp4 (iOS-style WebViews)", () => {
    expect(pickAudioMime(() => true)).toBe("audio/webm;codecs=opus");
    expect(pickAudioMime((m) => m === "audio/mp4")).toBe("audio/mp4");
    expect(pickAudioMime(() => false)).toBe("");
    expect(pickAudioMime(() => { throw new Error("x"); })).toBe("");
  });
});

describe("rawExtraction (Skip AI)", () => {
  it("files the transcript as the summary and guesses nothing", async () => {
    const { rawExtraction } = await import("./voiceMemos");
    const ex = rawExtraction("  Sunrise Cantina, talked to Sam  ");
    expect(ex.summary).toBe("Sunrise Cantina, talked to Sam");
    expect(ex.business).toEqual({ name: "", city: "" });
    expect(Object.values(ex.fields).every((v) => v === "")).toBe(true);
  });
});
