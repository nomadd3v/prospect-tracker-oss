// Unit tests for supabase dedupeById.
import { describe, it, expect, vi } from "vitest";

// Mock the Supabase client so the module loads without real credentials
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => null,
}));

import { dedupeById } from "./supabase";

describe("dedupeById", () => {
  it("returns all rows when there are no duplicates", () => {
    const rows = [
      { id: "a", name: "Alice" },
      { id: "b", name: "Bob" },
    ];
    expect(dedupeById(rows)).toEqual(rows);
  });

  it("keeps the last occurrence when the same id appears multiple times", () => {
    const rows = [
      { id: "x", name: "first" },
      { id: "y", name: "other" },
      { id: "x", name: "last" },
    ];
    const result = dedupeById(rows);
    expect(result).toHaveLength(2);
    expect(result.find((r) => r.id === "x")?.name).toBe("last");
  });

  it("handles an empty array", () => {
    expect(dedupeById([])).toEqual([]);
  });

  it("deduplicates a 1884-row-style payload with 241 dupes down to unique ids", () => {
    const rows: { id: string; v: number }[] = [];
    for (let i = 0; i < 1643; i++) rows.push({ id: `id-${i}`, v: 1 });
    for (let i = 0; i < 241; i++) rows.push({ id: `id-${i}`, v: 2 }); // dupes
    const result = dedupeById(rows);
    expect(result).toHaveLength(1643);
    // Last-write-wins: the duped entries should have v=2
    expect(result.find((r) => r.id === "id-0")?.v).toBe(2);
  });
});
