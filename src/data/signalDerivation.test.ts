// Tests for behavioural signal derivation from canvass history.
import { describe, it, expect } from "vitest";
import { deriveSignals } from "./signalDerivation";
import type { CanvassStop } from "../types/prospect";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NOW = new Date("2026-04-15T12:00:00Z");
const EIGHT_DAYS_AGO = "2026-04-07T12:00:00Z";
const THREE_DAYS_AGO = "2026-04-12T12:00:00Z";

function makeStop(overrides: Partial<CanvassStop>): CanvassStop {
  return {
    id: "stop-1",
    name: "Test Stop",
    address: "123 Main St",
    city: "Springfield",
    state: "IL",
    zip: "12345",
    phone: "",
    email: "",
    website: "",
    status: "not_visited",
    date: "2026-04-15",
    priority: 0,
    notes: "",
    notesLog: [],
    history: [],
    followUpDate: "",
    fromDbId: "ChIJabc123",
    convertedLeadId: "",
    createdAt: "2026-04-10T00:00:00Z",
    updatedAt: "2026-04-10T00:00:00Z",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// deriveSignals — no related stops
// ---------------------------------------------------------------------------

describe("deriveSignals — no related stops", () => {
  it("returns zero-state when stops array is empty", () => {
    const result = deriveSignals("ChIJabc123", []);
    expect(result.lastContact).toBeNull();
    expect(result.touchCount).toBe(0);
    expect(result.daysSinceContact).toBeNull();
    expect(result.isOverdue).toBe(false);
    expect(result.recentNotes).toHaveLength(0);
  });

  it("ignores stops that belong to a different record", () => {
    const stop = makeStop({ fromDbId: "ChIJother" });
    const result = deriveSignals("ChIJabc123", [stop]);
    expect(result.touchCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// deriveSignals — touchCount
// ---------------------------------------------------------------------------

describe("deriveSignals — touchCount", () => {
  it("counts non-system notes as human touches", () => {
    const stop = makeStop({
      notesLog: [
        { id: "n1", text: "Spoke to owner", timestamp: THREE_DAYS_AGO },
        { id: "n2", text: "System: status updated", timestamp: THREE_DAYS_AGO, system: true },
      ],
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.touchCount).toBe(1);
  });

  it("sums touches across multiple stops for the same record", () => {
    const stop1 = makeStop({ id: "stop-1", notesLog: [{ id: "n1", text: "First", timestamp: THREE_DAYS_AGO }] });
    const stop2 = makeStop({ id: "stop-2", notesLog: [{ id: "n2", text: "Second", timestamp: THREE_DAYS_AGO }] });
    const result = deriveSignals("ChIJabc123", [stop1, stop2], NOW);
    expect(result.touchCount).toBe(2);
  });

  it("counts zero touches when all notes are system-generated", () => {
    const stop = makeStop({
      notesLog: [{ id: "n1", text: "AI: auto note", timestamp: THREE_DAYS_AGO, system: true }],
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.touchCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// deriveSignals — isOverdue
// ---------------------------------------------------------------------------

describe("deriveSignals — isOverdue", () => {
  it("marks come_back stop as overdue when > 7 days old", () => {
    const stop = makeStop({
      status: "come_back",
      updatedAt: EIGHT_DAYS_AGO,
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.isOverdue).toBe(true);
  });

  it("does NOT mark come_back stop as overdue when < 7 days old", () => {
    const stop = makeStop({
      status: "come_back",
      updatedAt: THREE_DAYS_AGO,
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.isOverdue).toBe(false);
  });

  it("does NOT mark not_visited stop as overdue regardless of age", () => {
    const stop = makeStop({
      status: "not_visited",
      updatedAt: EIGHT_DAYS_AGO,
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.isOverdue).toBe(false);
  });

  it("marks dmu_unavailable as overdue when > 7 days old", () => {
    const stop = makeStop({
      status: "dmu_unavailable",
      updatedAt: EIGHT_DAYS_AGO,
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.isOverdue).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// deriveSignals — recentNotes
// ---------------------------------------------------------------------------

describe("deriveSignals — recentNotes", () => {
  it("returns at most 2 recent notes", () => {
    const stop = makeStop({
      notesLog: [
        { id: "n1", text: "Note 1", timestamp: "2026-04-13T10:00:00Z" },
        { id: "n2", text: "Note 2", timestamp: "2026-04-14T10:00:00Z" },
        { id: "n3", text: "Note 3", timestamp: "2026-04-15T10:00:00Z" },
      ],
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.recentNotes).toHaveLength(2);
  });

  it("sorts notes newest-first", () => {
    const stop = makeStop({
      notesLog: [
        { id: "n1", text: "Older", timestamp: "2026-04-13T10:00:00Z" },
        { id: "n2", text: "Newer", timestamp: "2026-04-14T10:00:00Z" },
      ],
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.recentNotes[0].text).toBe("Newer");
  });

  it("truncates long notes to 200 chars", () => {
    const longText = "x".repeat(300);
    const stop = makeStop({
      notesLog: [{ id: "n1", text: longText, timestamp: THREE_DAYS_AGO }],
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.recentNotes[0].text).toHaveLength(200);
  });

  it("excludes system notes from recentNotes", () => {
    const stop = makeStop({
      notesLog: [
        { id: "n1", text: "System note", timestamp: THREE_DAYS_AGO, system: true },
        { id: "n2", text: "Human note", timestamp: "2026-04-10T00:00:00Z" },
      ],
    });
    const result = deriveSignals("ChIJabc123", [stop], NOW);
    expect(result.recentNotes).toHaveLength(1);
    expect(result.recentNotes[0].text).toBe("Human note");
  });
});
